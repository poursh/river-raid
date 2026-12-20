// Autopilot used by `?autoplay=1` and by the headless soak test.
//
// It reads only public simulation state (no cheating) and returns the same
// InputState a keyboard would. The steering core projects the river's safe
// lateral corridor forward from the jet, then layers bridge alignment, depot
// seeking, enemy avoidance and bullet dodging on top.

import { TUNING } from '../config';
import type { RowView } from '../river/generator';
import type { GameSim, InputState } from './sim';

const ROW: RowView = { left: 0, right: 0, islL: -1, islR: -1 };

const LOOKAHEAD = TUNING.bot.lookahead; // world px forward
const TARGET_DEPTH = Math.min(LOOKAHEAD, TUNING.bot.step * 12); // 36 px: branch horizon
const NEAR_DEPTH = TUNING.bot.step * 2; // 6 px: immediate steering horizon
const REACH = 1.62; // lateral px per world px forward (conservative at top speed)
const JET_MARGIN = TUNING.player.halfW + 2;
const BRIDGE_HALF = TUNING.bridge.passHalfW + 1;
const MAX_IV = 8;

const sLo = new Float32Array(MAX_IV);
const sHi = new Float32Array(MAX_IV);
const rLo = new Float32Array(MAX_IV);
const rHi = new Float32Array(MAX_IV);
const nLo = new Float32Array(MAX_IV);
const nHi = new Float32Array(MAX_IV);
const bLo = new Float32Array(MAX_IV);
const bHi = new Float32Array(MAX_IV);
const tLo = new Float32Array(MAX_IV);
const tHi = new Float32Array(MAX_IV);
const nearLo = new Float32Array(MAX_IV);
const nearHi = new Float32Array(MAX_IV);
let nearCount = 0;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Water (and bridge gap) intervals at world row y where x is safe for the jet. */
function safeIntervals(sim: GameSim, y: number): number {
  const wy = Math.floor(y);
  if (!sim.gen.rowAt(wy, ROW)) return 0;
  let count = 0;
  const push = (lo: number, hi: number): void => {
    if (lo <= hi && count < MAX_IV) {
      sLo[count] = lo;
      sHi[count] = hi;
      count++;
    }
  };
  if (ROW.islL < 0) {
    push(ROW.left + JET_MARGIN, ROW.right - JET_MARGIN);
  } else {
    push(ROW.left + JET_MARGIN, ROW.islL - 1 - JET_MARGIN);
    push(ROW.islR + 1 + JET_MARGIN, ROW.right - JET_MARGIN);
  }
  if (count === 0) return 0;

  // A bridge in this band only lets the jet through destroyed planks.
  for (const br of sim.bridges) {
    if (!br.active) continue;
    if (wy < br.y || wy >= br.y + br.h) continue;
    let dead = 0;
    for (let i = 0; i < br.segCount; i++) {
      if (!br.segAlive[i]) {
        bLo[dead] = br.segStart[i] + BRIDGE_HALF;
        bHi[dead] = br.segEnd[i] - BRIDGE_HALF;
        dead++;
      }
    }
    if (dead === 0) return 0;
    let out = 0;
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < dead; j++) {
        const lo = Math.max(sLo[i], bLo[j]);
        const hi = Math.min(sHi[i], bHi[j]);
        if (lo <= hi && out < MAX_IV) {
          nLo[out] = lo;
          nHi[out] = hi;
          out++;
        }
      }
    }
    for (let i = 0; i < out; i++) {
      sLo[i] = nLo[i];
      sHi[i] = nHi[i];
    }
    count = out;
    if (count === 0) return 0;
  }
  return count;
}

/** True if x is safe at every sampled row from y0 to y1. */
function clearPath(sim: GameSim, x: number, y0: number, y1: number): boolean {
  for (let y = Math.floor(y0); y <= y1; y += 2) {
    const n = safeIntervals(sim, y);
    let ok = false;
    for (let i = 0; i < n; i++) {
      if (x >= sLo[i] && x <= sHi[i]) {
        ok = true;
        break;
      }
    }
    if (!ok) return false;
  }
  return true;
}

/**
 * Project the safe corridor forward from the jet. Fills the `nearLo/nearHi`
 * reachable set for the immediate steering horizon and returns a desired x
 * at the branch-choice horizon.
 */
function corridorTarget(sim: GameSim, px: number, py: number): number {
  nearCount = 0;
  const startY = Math.floor(py + TUNING.player.halfH);
  const startCount = safeIntervals(sim, startY);
  if (startCount === 0) return px;

  // Start the reachable set at the jet's current x.
  let curCount = 0;
  for (let i = 0; i < startCount; i++) {
    if (px >= sLo[i] && px <= sHi[i]) {
      rLo[curCount] = px;
      rHi[curCount] = px;
      curCount++;
    }
  }
  if (curCount === 0) return px;

  let snapCount = 0;
  for (let d = 1; d <= LOOKAHEAD; d++) {
    const sc = safeIntervals(sim, startY + d);
    if (sc === 0) break;
    // Grow reachable intervals by REACH, then intersect with the safe rows.
    let out = 0;
    for (let i = 0; i < curCount; i++) {
      const lo = rLo[i] - REACH;
      const hi = rHi[i] + REACH;
      for (let j = 0; j < sc; j++) {
        const a = Math.max(lo, sLo[j]);
        const b = Math.min(hi, sHi[j]);
        if (a <= b && out < MAX_IV) {
          nLo[out] = a;
          nHi[out] = b;
          out++;
        }
      }
    }
    if (out === 0) break;
    // Insertion sort by lo, then merge overlapping intervals.
    for (let i = 1; i < out; i++) {
      const l = nLo[i];
      const h = nHi[i];
      let j = i - 1;
      while (j >= 0 && nLo[j] > l) {
        nLo[j + 1] = nLo[j];
        nHi[j + 1] = nHi[j];
        j--;
      }
      nLo[j + 1] = l;
      nHi[j + 1] = h;
    }
    let merged = 0;
    for (let i = 0; i < out; i++) {
      if (merged > 0 && nLo[i] <= nHi[merged - 1] + 1e-3) {
        if (nHi[i] > nHi[merged - 1]) nHi[merged - 1] = nHi[i];
      } else {
        nLo[merged] = nLo[i];
        nHi[merged] = nHi[i];
        merged++;
      }
    }
    for (let i = 0; i < merged; i++) {
      rLo[i] = nLo[i];
      rHi[i] = nHi[i];
    }
    curCount = merged;
    if (d === NEAR_DEPTH) {
      nearCount = merged;
      for (let i = 0; i < merged; i++) {
        nearLo[i] = nLo[i];
        nearHi[i] = nHi[i];
      }
    }
    if (d === TARGET_DEPTH) {
      snapCount = merged;
      for (let i = 0; i < merged; i++) {
        tLo[i] = nLo[i];
        tHi[i] = nHi[i];
      }
    }
  }

  if (nearCount === 0) {
    // Corridor shorter than the near horizon: steer using the last reachable set.
    nearCount = curCount;
    for (let i = 0; i < curCount; i++) {
      nearLo[i] = rLo[i];
      nearHi[i] = rHi[i];
    }
  }

  // Choose the feasible interval nearest the jet at the branch horizon.
  const useLo = snapCount > 0 ? tLo : rLo;
  const useHi = snapCount > 0 ? tHi : rHi;
  const useCount = snapCount > 0 ? snapCount : curCount;
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < useCount; i++) {
    const c = Math.max(useLo[i], Math.min(px, useHi[i]));
    const score = Math.abs(c - px) - (useHi[i] - useLo[i]) * 0.12;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  const lo = useLo[best];
  const hi = useHi[best];
  if (hi - lo <= 10) return (lo + hi) / 2;
  // Anticipate turns gently; never jump more than 12 px from the current line.
  const mid = (lo + hi) / 2;
  return clamp(clamp(mid, px - 12, px + 12), lo + 4, hi - 4);
}

/** One bot decision for the current simulation state. */
export function botInput(sim: GameSim): InputState {
  const idle: InputState = { left: false, right: false, fire: false };
  if (sim.mode !== 'playing') return idle;

  const px = sim.playerX;
  const py = sim.playerY;

  // Long-range steering intent (also fills the near reachable set).
  let target = corridorTarget(sim, px, py);

  // Immediate corridor: near reachable interval nearest the jet intersected
  // with the current-row channel, so steering never overshoots a bank.
  let lo = px;
  let hi = px;
  let haveNear = false;
  if (nearCount > 0) {
    const ni = Math.max(nearLo[0], Math.min(px, nearHi[0])) - px;
    let pick = 0;
    let bestD = Math.abs(ni);
    for (let i = 1; i < nearCount; i++) {
      const d = Math.abs(Math.max(nearLo[i], Math.min(px, nearHi[i])) - px);
      if (d < bestD) {
        bestD = d;
        pick = i;
      }
    }
    lo = nearLo[pick];
    hi = nearHi[pick];
    haveNear = true;
  }
  // Tighten with the channel containing the jet at the current rows.
  let tightLo = -Infinity;
  let tightHi = Infinity;
  for (const dy of [-5, -3, -1, 0, 1, 3]) {
    const n = safeIntervals(sim, py + dy);
    for (let i = 0; i < n; i++) {
      if (px >= sLo[i] - 0.01 && px <= sHi[i] + 0.01) {
        if (sLo[i] > tightLo) tightLo = sLo[i];
        if (sHi[i] < tightHi) tightHi = sHi[i];
        break;
      }
    }
  }
  if (tightLo <= tightHi) {
    if (tightLo > lo) lo = tightLo;
    if (tightHi < hi) hi = tightHi;
  }
  if (!haveNear) {
    lo = tightLo <= tightHi ? tightLo : TUNING.player.minX;
    hi = tightLo <= tightHi ? tightHi : TUNING.player.maxX;
  }
  if (lo > hi) {
    const m = (lo + hi) / 2;
    lo = m;
    hi = m;
  }

  // Escape: if the current x is about to leave the water (island tip or a
  // sharp bend), commit to the nearest usable channel immediately.
  let escape: number | null = null;
  for (let dy = -3; dy <= 18; dy += 2) {
    const n = safeIntervals(sim, py + dy);
    let found = false;
    for (let i = 0; i < n; i++) {
      if (px >= sLo[i] - 1 && px <= sHi[i] + 1) {
        found = true;
        break;
      }
    }
    if (found) continue;
    let bestDist = Infinity;
    let bestX = px;
    for (let i = 0; i < n; i++) {
      if (sHi[i] - sLo[i] < 6) continue;
      let c: number;
      if (px < sLo[i]) c = sLo[i] + 5;
      else if (px > sHi[i]) c = sHi[i] - 5;
      else c = clamp(px, sLo[i] + 3, sHi[i] - 3);
      const dist = Math.abs(c - px);
      if (dist < bestDist) {
        bestDist = dist;
        bestX = c;
      }
    }
    escape = bestX;
    break;
  }

  if (escape !== null) {
    target = escape;
  } else {
    // Stay inside the immediate reachable corridor.
    target = clamp(target, lo, hi);
    // Nudge toward the middle of a wide corridor to stay clear of both edges.
    if (hi - lo > 16) {
      const mid = (lo + hi) / 2;
      target = clamp(target + (mid - target) * 0.1, lo, hi);
    }

    // --- Depot seeking when fuel is getting low (skipped under threat below).
    let depotTarget: number | null = null;
    if (sim.fuel < 62) {
      for (const d of sim.depots) {
        if (!d.active) continue;
        const dy = d.y - py;
        if (dy < 8 || dy > 170) continue;
        const dx = d.x - px;
        if (Math.abs(dx) > 1.5 * dy + 12) continue;
        let ok = true;
        for (let y = Math.floor(py) + 4; y <= d.y + TUNING.depot.halfH; y += 3) {
          const t = clamp((y - py) / dy, 0, 1);
          const x = px + dx * t;
          const n = safeIntervals(sim, y);
          let inside = false;
          for (let i = 0; i < n; i++) {
            if (x >= sLo[i] && x <= sHi[i]) {
              inside = true;
              break;
            }
          }
          if (!inside) {
            ok = false;
            break;
          }
        }
        if (ok) {
          depotTarget = d.x;
          break;
        }
      }
    }

    // --- Threat avoidance: push the aim point away from imminent danger.
    let offset = 0;
    for (const e of sim.enemies) {
      if (!e.active || e.kind === 'tank') continue; // tanks sit outside the water
      const dy = e.y - py;
      const reachY = e.kind === 'jet' ? 96 : 56;
      if (dy < -12 || dy > reachY) continue;
      let ex = e.x;
      if (e.kind === 'jet') ex += (px - e.x) * 0.18; // it tracks the jet
      const gap = e.halfW + TUNING.player.halfW + 12;
      const dx = px - ex;
      if (Math.abs(dx) < gap) {
        const side = dx !== 0 ? Math.sign(dx) : 1;
        const mag = Math.min(44, Math.max(14, gap - Math.abs(dx) + 6));
        offset += side * mag;
      }
    }
    for (const b of sim.enemyBullets) {
      if (!b.active) continue;
      const dy = b.y - py;
      if (dy < -6 || dy > 130) continue;
      const rel = sim.speed - b.vy;
      if (rel <= 5) continue;
      const t = dy / rel;
      const xAt = b.x + b.vx * t;
      const miss = xAt - px;
      if (Math.abs(miss) < 22) {
        const side = miss > 0 ? -1 : 1;
        const mag = Math.max(12, 27 - Math.abs(miss));
        offset += side * mag;
      }
    }

    if (Math.abs(offset) > 0.5) {
      const capped = clamp(offset, -40, 40);
      // Try the full dodge, then progressively gentler ones; only accept a
      // position that stays over water for the near future.
      for (const scale of [1, 0.66, 0.33]) {
        const cand = clamp(px + capped * scale, lo, hi);
        if (clearPath(sim, cand, py - 5, py + 24)) {
          target = cand;
          break;
        }
      }
    } else if (depotTarget !== null && clearPath(sim, depotTarget, py - 5, py + 24)) {
      target = clamp(depotTarget, lo, hi);
    }
  }

  target = clamp(target, TUNING.player.minX, TUNING.player.maxX);

  // Bang-bang lateral control with an overshoot guard: never step past the
  // corridor edge or past the target.
  const stepPx = TUNING.player.speed / 60;
  const dx = target - px;
  let dir = 0;
  if (dx > stepPx * 0.55) dir = 1;
  else if (dx < -stepPx * 0.55) dir = -1;
  if (escape === null) {
    if (dir > 0 && px + stepPx > hi) dir = 0;
    if (dir < 0 && px - stepPx < lo) dir = 0;
  }
  return {
    left: dir < 0,
    right: dir > 0,
    fire: true,
  };
}
