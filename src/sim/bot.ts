// Autopilot used by `?bot=1` and by the headless soak test.
//
// It reads only public simulation state (no cheating) and returns the same
// InputState a keyboard would. The planner works backwards: for a horizon of
// rows ahead it marks which lateral positions are safe (water, open bridge
// planks, clear of enemies and predicted shells), then propagates "has a
// future" from the far rows to the jet, one lateral bin per layer. The jet
// steers to the best bin that still has a future.

import { TUNING } from '../config';
import type { RowView } from '../river/generator';
import type { GameSim, InputState } from './sim';

const ROW: RowView = { left: 0, right: 0, islL: -1, islR: -1 };

const BIN = 2; // px per lateral bin
const NB = 192; // 384 / 2
const LAYER_ROWS = 2; // world rows per planner layer
const LAYERS = 30; // 60 rows ahead
const BRIDGE_HALF = TUNING.bridge.passHalfW + 1;
const MAX_IV = 4;

const safe = new Uint8Array((LAYERS + 1) * NB);
const viable = new Uint8Array((LAYERS + 1) * NB);
const scratch = new Uint8Array(NB);
const ivLo = new Float32Array(MAX_IV);
const ivHi = new Float32Array(MAX_IV);

/** Fill `ivLo/ivHi` with the x intervals safe for the jet centre at world row `wy`. */
function intervalsAt(sim: GameSim, wy: number, margin: number): number {
  if (!sim.gen.rowAt(wy, ROW)) return 0;
  let n = 0;
  const push = (lo: number, hi: number): void => {
    if (lo <= hi && n < MAX_IV) {
      ivLo[n] = lo;
      ivHi[n] = hi;
      n++;
    }
  };
  if (ROW.islL < 0) push(ROW.left + margin, ROW.right - margin);
  else {
    push(ROW.left + margin, ROW.islL - 1 - margin);
    push(ROW.islR + 1 + margin, ROW.right - margin);
  }
  return n;
}

function fillRow(sim: GameSim, wy: number, margin: number, out: Uint8Array, base: number): void {
  for (let b = 0; b < NB; b++) out[base + b] = 0;
  const n = intervalsAt(sim, wy, margin);
  for (let i = 0; i < n; i++) {
    const b0 = Math.ceil((ivLo[i] - BIN / 2) / BIN);
    const b1 = Math.floor((ivHi[i] - BIN / 2) / BIN);
    for (let b = Math.max(0, b0); b <= Math.min(NB - 1, b1); b++) out[base + b] = 1;
  }
}

function blockRect(layerLo: number, layerHi: number, xLo: number, xHi: number): void {
  const b0 = Math.max(0, Math.floor(xLo / BIN));
  const b1 = Math.min(NB - 1, Math.floor(xHi / BIN));
  for (let l = Math.max(0, layerLo); l <= Math.min(LAYERS, layerHi); l++) {
    for (let b = b0; b <= b1; b++) safe[l * NB + b] = 0;
  }
}

const MAX_WIN = 8;
const winLo = new Float32Array(4 * MAX_WIN);
const winHi = new Float32Array(4 * MAX_WIN);
const winN = new Int32Array(4);

/** Fill the open lanes (x windows the jet centre may use) of bridge `bi`. */
function bridgeWindows(sim: GameSim, bi: number, px: number, margin: number): void {
  const br = sim.bridges[bi];
  winN[bi] = 0;
  if (!br.active) return;
  const n = intervalsAt(sim, Math.floor(br.y + br.h / 2), margin);
  const wl = new Float32Array(MAX_IV);
  const wh = new Float32Array(MAX_IV);
  for (let k = 0; k < n; k++) {
    wl[k] = ivLo[k];
    wh[k] = ivHi[k];
  }
  const collect = (pick: number): number => {
    let count = 0;
    let i = 0;
    while (i < br.segCount) {
      if (br.segAlive[i] && i !== pick) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < br.segCount && (!br.segAlive[j + 1] || j + 1 === pick)) j++;
      const lo = br.segStart[i] + BRIDGE_HALF;
      const hi = br.segEnd[j] - BRIDGE_HALF;
      for (let k = 0; k < n; k++) {
        const a = Math.max(lo, wl[k]);
        const b = Math.min(hi, wh[k]);
        if (b - a >= BIN && count < MAX_WIN) {
          winLo[bi * MAX_WIN + count] = a;
          winHi[bi * MAX_WIN + count] = b;
          count++;
        }
      }
      i = j + 1;
    }
    return count;
  };
  let count = collect(-1);
  if (count === 0) {
    // Nothing usable open yet: commit to the live plank nearest the jet and shoot it open.
    let best = -1;
    let bd = Infinity;
    for (let i = 0; i < br.segCount; i++) {
      if (!br.segAlive[i]) continue;
      const c = (br.segStart[i] + br.segEnd[i]) / 2;
      const d = Math.abs(c - px);
      if (d >= bd) continue;
      const saved = winN[bi];
      winN[bi] = 0;
      const test = collect(i);
      winN[bi] = saved;
      if (test > 0) {
        bd = d;
        best = i;
      }
    }
    count = best >= 0 ? collect(best) : 0;
  }
  winN[bi] = count;
}

function plan(sim: GameSim, py: number, margin: number, enemies: boolean): void {
  const startY = Math.floor(py);
  for (let bi = 0; bi < sim.bridges.length && bi < 4; bi++) bridgeWindows(sim, bi, sim.playerX, margin);
  for (let l = 0; l <= LAYERS; l++) {
    const base = l * NB;
    // A layer is safe only if both of its rows are.
    fillRow(sim, startY + l * LAYER_ROWS, margin, safe, base);
    fillRow(sim, startY + l * LAYER_ROWS + 1, margin, scratch, 0);
    for (let b = 0; b < NB; b++) if (!scratch[b]) safe[base + b] = 0;

    // Bridges: only broken lanes are passable.
    for (let bi = 0; bi < sim.bridges.length && bi < 4; bi++) {
      const br = sim.bridges[bi];
      const wy = startY + l * LAYER_ROWS;
      if (!br.active || wy + 1 < br.y || wy >= br.y + br.h) continue;
      for (let b = 0; b < NB; b++) {
        if (!safe[base + b]) continue;
        const x = b * BIN + BIN / 2;
        let open = false;
        for (let k = 0; k < winN[bi]; k++) {
          if (x >= winLo[bi * MAX_WIN + k] && x <= winHi[bi * MAX_WIN + k]) {
            open = true;
            break;
          }
        }
        if (!open) safe[base + b] = 0;
      }
    }
  }

  const P = TUNING.player;
  // Enemies (tanks sit on land and never leave it).
  for (const e of sim.enemies) {
    if (!enemies || !e.active || e.kind === 'tank') continue;
    const dy = e.y - py;
    if (dy < -14 || dy > LAYERS * LAYER_ROWS + 10) continue;
    let pad = e.halfW + P.halfW + 6;
    let spread = 0;
    if (e.kind === 'helicopter') spread = e.amp + 3;
    if (e.kind === 'jet') {
      pad += 10;
      spread = 14;
    }
    if (e.kind === 'jet') {
      // It descends toward the jet: it meets us part way.
      const closing = sim.speed + e.descendSpeed;
      const meet = dy / closing; // seconds until level
      const ly = (sim.speed * meet) / LAYER_ROWS; // layers the jet will have flown
      blockRect(Math.floor(ly - 3), Math.ceil(ly + 3), e.x - pad - spread, e.x + pad + spread);
    } else {
      const lo = (dy - e.halfH - P.halfH - 3) / LAYER_ROWS;
      const hi = (dy + e.halfH + P.halfH + 3) / LAYER_ROWS;
      const cx = e.kind === 'helicopter' ? e.baseX : e.x;
      blockRect(Math.floor(lo), Math.ceil(hi), cx - pad - spread, cx + pad + spread);
    }
  }
  // Enemy shells: where each will be when the jet reaches its row.
  for (const b of sim.enemyBullets) {
    if (!enemies || !b.active) continue;
    const dy = b.y - py;
    if (dy < -4 || dy > LAYERS * LAYER_ROWS) continue;
    const rel = sim.speed - b.vy;
    if (rel <= 4) continue;
    const t = dy / rel;
    const xAt = b.x + b.vx * t;
    const layer = (sim.speed * t) / LAYER_ROWS;
    blockRect(Math.floor(layer - 2), Math.ceil(layer + 2), xAt - P.halfW - 6, xAt + P.halfW + 6);
  }

  // Backward propagation: bin b at layer l is viable if safe and a neighbour is viable at l+1.
  const top = LAYERS * NB;
  for (let b = 0; b < NB; b++) viable[top + b] = safe[top + b];
  for (let l = LAYERS - 1; l >= 0; l--) {
    const base = l * NB;
    const nxt = (l + 1) * NB;
    for (let b = 0; b < NB; b++) {
      if (!safe[base + b]) {
        viable[base + b] = 0;
        continue;
      }
      viable[base + b] = viable[nxt + b] | (b > 0 ? viable[nxt + b - 1] : 0) | (b < NB - 1 ? viable[nxt + b + 1] : 0);
    }
  }
}

/** True if the jet body at x is over water on every row it occupies (with a hair of margin). */
function bodyClear(sim: GameSim, x: number, py: number): boolean {
  const hw = TUNING.player.halfW + 0.7;
  const hh = TUNING.player.halfH + 1;
  for (let wy = Math.floor(py - hh); wy <= Math.floor(py + hh); wy++) {
    if (!sim.gen.rowAt(wy, ROW)) continue;
    if (x - hw < ROW.left || x + hw > ROW.right) return false;
    if (ROW.islL >= 0 && x + hw > ROW.islL - 1 && x - hw < ROW.islR + 1) return false;
  }
  return true;
}

/** One bot decision for the current simulation state. */
export function botInput(sim: GameSim): InputState {
  if (sim.mode !== 'playing') return { left: false, right: false, fire: false };
  const px = sim.playerX;
  const py = sim.playerY;
  const bp = Math.max(0, Math.min(NB - 1, Math.floor(px / BIN)));
  const probe = 3;

  // Prefer comfortable clearance; fall back to tighter plans, then to terrain only.
  const tries: Array<[number, boolean]> = [
    [9, true],
    [6, true],
    [6, false],
  ];
  for (const [m, en] of tries) {
    plan(sim, py, m, en);
    let any = false;
    for (let b = Math.max(0, bp - 3); b <= Math.min(NB - 1, bp + 3); b++) if (viable[probe * NB + b]) any = true;
    if (any) break;
  }

  // Desired x: refuel when low, otherwise stay put.
  let want = px;
  if (sim.fuel < 70) {
    for (const d of sim.depots) {
      if (!d.active) continue;
      const dy = d.y - py;
      if (dy < 6 || dy > 150) continue;
      const bd = Math.max(0, Math.min(NB - 1, Math.floor(d.x / BIN)));
      const layer = Math.min(LAYERS, Math.floor(dy / LAYER_ROWS));
      if (viable[layer * NB + bd]) {
        want = d.x;
        break;
      }
    }
  }

  // Closed bridge ahead: aim for the middle of the nearest open lane early, so slow
  // lateral acceleration has time to line the jet up.
  let wantW = 0.6;
  for (let bi = 0; bi < sim.bridges.length && bi < 4; bi++) {
    const br = sim.bridges[bi];
    if (!br.active) continue;
    const dy = br.y - py;
    if (dy < 0 || dy > 110) continue;
    let bd = Infinity;
    for (let k = 0; k < winN[bi]; k++) {
      const mid = (winLo[bi * MAX_WIN + k] + winHi[bi * MAX_WIN + k]) / 2;
      if (Math.abs(mid - px) < bd) {
        bd = Math.abs(mid - px);
        want = mid;
        wantW = 2.5;
      }
    }
  }

  let best = -1;
  let bestScore = Infinity;
  for (let b = Math.max(0, bp - 3); b <= Math.min(NB - 1, bp + 3); b++) {
    if (!viable[probe * NB + b]) continue;
    // Prefer bins with viable neighbours (clearance) and closeness to `want`.
    let slack = 0;
    for (let k = 1; k <= 5 && b - k >= 0 && viable[probe * NB + b - k]; k++) slack++;
    for (let k = 1; k <= 5 && b + k < NB && viable[probe * NB + b + k]; k++) slack++;
    const x = b * BIN + BIN / 2;
    const score = Math.abs(x - want) * wantW + Math.abs(b - bp) * 0.8 - Math.min(slack, 6) * 1.2;
    if (score < bestScore) {
      bestScore = score;
      best = b;
    }
  }
  if (best < 0) {
    // Nothing viable nearby: run for the closest viable bin at a near layer.
    let bd = Infinity;
    for (let l = 1; l <= 8 && best < 0; l++) {
      for (let b = 0; b < NB; b++) {
        if (!viable[l * NB + b]) continue;
        const d = Math.abs(b - bp);
        if (d < bd) {
          bd = d;
          best = b;
        }
      }
    }
  }

  let dir = 0;
  const P = TUNING.player;
  const vmax = P.maxSpeed * (sim.slow ? TUNING.slow.lateral : 1);
  const stepPx = vmax / 60;
  if (best >= 0) {
    // Steer toward the target bin, braking early: where would we stop if we let go now?
    const vx = sim.playerVX;
    const stopX = px + (vx * Math.abs(vx)) / (2 * P.damping);
    const dx = best * BIN + BIN / 2 - stopX;
    if (dx > 1.5) dir = 1;
    else if (dx < -1.5) dir = -1;
  }
  // Never drift sideways into terrain beside or just behind the jet.
  const lookX = px + sim.playerVX * 0.12;
  if (!bodyClear(sim, lookX + (dir !== 0 ? dir * stepPx : 0), py)) dir = 0;
  return { left: dir < 0, right: dir > 0, fire: true };
}
