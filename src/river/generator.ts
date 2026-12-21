// Seeded procedural river generator.
//
// The river advances upward in world space: worldY increases as the jet flies
// forward (camera camY increases). Chunks are fixed-height bands of rows
// indexed 0, 1, 2, ... The generator is a stateful sequential stream: given a
// seed, chunk N is a pure function of (seed, N, retry attempt) plus the end
// state of chunk N-1 (centre, width, corridor). Every candidate is validated
// before acceptance; rejected candidates are retried with a derived stream and
// a guaranteed-safe straight fallback is used if all retries fail.

import { BIOMES, TUNING, VIEW_W, biomeIndexForSection, type BiomeDef } from '../config';
import { Rng, chunkRng } from '../rng';
import {
  ChunkRows,
  Interval,
  makeRows,
  rowSpans,
  validateChunkRows,
} from './validator';

export type RiverObject =
  | { kind: 'depot'; x: number; y: number }
  | { kind: 'bridge'; left: number; right: number; y: number; h: number }
  | { kind: 'tank'; x: number; y: number; side: -1 | 1 }
  | { kind: 'helicopter'; x: number; y: number; phase: number }
  | { kind: 'ship'; x: number; y: number }
  | { kind: 'jet'; x: number; y: number };

export interface Chunk {
  index: number;
  isBridge: boolean;
  island: boolean;
  biome: number; // index into BIOMES.list
  section: number; // sections already behind the player when this chunk was authored
  rows: ChunkRows;
  objects: RiverObject[];
  attempts: number;
  fallback: boolean;
}

export interface GeneratorStats {
  chunks: number;
  retries: number;
  fallbacks: number;
  bridges: number;
  depots: number;
  islands: number;
  tanks: number;
  helicopters: number;
  ships: number;
  jets: number;
}

export interface RowView {
  left: number;
  right: number;
  islL: number;
  islR: number;
}

const R = TUNING.river;
const CHUNK_H = R.chunkH;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smooth(u: number): number {
  return u * u * (3 - 2 * u);
}

function centerBounds(half: number, minHalf: number, maxHalf: number): [number, number] {
  // Never let the centre drift where a bridge (min half width) could not fit.
  const h = Math.max(clamp(half, minHalf, maxHalf), R.bridge.minHalf);
  return [R.bankMargin + Math.ceil(h) + 1, VIEW_W - R.bankMargin - Math.ceil(h) - 1];
}

export class RiverGenerator {
  readonly seed: number;
  readonly chunks = new Map<number, Chunk>();
  readonly stats: GeneratorStats = {
    chunks: 0,
    retries: 0,
    fallbacks: 0,
    bridges: 0,
    depots: 0,
    islands: 0,
    tanks: 0,
    helicopters: 0,
    ships: 0,
    jets: 0,
  };

  private nextChunk = 0;
  private center: number = R.startCenter;
  private half: number = R.startHalf;
  private reachable: Interval[] = [[-1e9, 1e9]];
  private nextBridgeChunk: number = R.bridge.firstChunk;
  private nextDepotChunk: number = R.depot.firstChunk;
  private section = 0;
  private bridgeScheduleRng: Rng;

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.bridgeScheduleRng = new Rng(this.seed ^ 0x9e3779b1);
  }

  get lastGeneratedIndex(): number {
    return this.nextChunk - 1;
  }

  get generatedUntilY(): number {
    return this.nextChunk * CHUNK_H;
  }

  /** Generate chunks until world Y `upToY` is covered. */
  ensureGenerated(upToY: number): void {
    let guard = 0;
    while (this.nextChunk * CHUNK_H <= upToY && guard++ < 10000) {
      this.generateNext();
    }
  }

  /** Drop chunk data far below the camera to keep memory flat on long runs. */
  pruneBelow(minY: number): void {
    const keepFrom = Math.floor(minY / CHUNK_H) - 1;
    for (const key of this.chunks.keys()) {
      if (key < keepFrom) this.chunks.delete(key);
    }
  }

  chunkAt(worldY: number): Chunk | undefined {
    return this.chunks.get(Math.floor(worldY / CHUNK_H));
  }

  /** Read the river bounds at integer world row `worldY` into `out`. */
  rowAt(worldY: number, out: RowView): boolean {
    const ci = Math.floor(worldY / CHUNK_H);
    const chunk = this.chunks.get(ci);
    if (!chunk) return false;
    const r = worldY - ci * CHUNK_H;
    out.left = chunk.rows.left[r];
    out.right = chunk.rows.right[r];
    out.islL = chunk.rows.islL[r];
    out.islR = chunk.rows.islR[r];
    return true;
  }

  /** Generate the next chunk index. Public for tests that want to step manually. */
  generateNext(): Chunk {
    const n = this.nextChunk;
    const isBridge = n === this.nextBridgeChunk;
    let isDepot = n === this.nextDepotChunk && !isBridge;
    if (isBridge && this.nextDepotChunk === n) {
      // Never share a chunk between a bridge and a depot; push the depot one chunk later.
      this.nextDepotChunk = n + 1;
      isDepot = false;
    }
    const isWarmup = n < R.warmupChunks;
    const section = this.section;
    const biome = BIOMES.list[biomeIndexForSection(section)];
    const chunkY = n * CHUNK_H;
    const diff = clamp(chunkY / TUNING.difficulty.rampDistance, 0, 1);

    for (let attempt = 0; attempt < R.maxAttempts; attempt++) {
      const rng = chunkRng(this.seed, n, attempt);
      const rows = makeRows(CHUNK_H);
      let targetCenter: number;
      let targetHalf: number;

      if (isBridge || isWarmup) {
        if (isWarmup && n === 0) {
          targetCenter = R.startCenter;
          targetHalf = R.startHalf;
        } else if (isBridge) {
          targetHalf = clamp(Math.round(this.half), R.bridge.minHalf, R.bridge.maxHalf);
          // Keep the incoming centre (no lateral jump) and shrink the span if the bank is close.
          targetCenter = this.center;
          const room = Math.floor(Math.min(targetCenter - R.bankMargin - 1, VIEW_W - R.bankMargin - 1 - targetCenter));
          targetHalf = clamp(Math.min(targetHalf, room), R.bridge.minHalf, R.bridge.maxHalf);
        } else {
          targetCenter = R.startCenter;
          targetHalf = R.startHalf;
        }
        const c = Math.round(targetCenter);
        const h = Math.round(targetHalf);
        for (let r = 0; r < CHUNK_H; r++) {
          rows.left[r] = c - h;
          rows.right[r] = c + h;
        }
      } else {
        const prevC = this.center;
        const prevH = this.half;
        const turn = (rng.next() * 2 - 1) * R.maxTurnPerChunk;
        targetHalf = Math.round(rng.range(R.minHalf, biome.maxHalf));
        const [lo, hi] = centerBounds(targetHalf, R.minHalf, biome.maxHalf);
        targetCenter = clamp(prevC + turn, lo, hi);
        for (let r = 0; r < CHUNK_H; r++) {
          const e = smooth((r + 1) / CHUNK_H);
          const c = Math.round(prevC + (targetCenter - prevC) * e);
          const h = Math.round(prevH + (targetHalf - prevH) * e);
          rows.left[r] = c - h;
          rows.right[r] = c + h;
        }
      }

      let island = false;
      if (!isBridge && !isDepot && !isWarmup && n >= R.island.startChunk && rng.chance(biome.islandChance)) {
        island = this.placeIsland(rows, rng, biome);
      }

      const res = validateChunkRows(
        rows,
        CHUNK_H,
        isBridge,
        n === 0 ? null : this.center,
        this.reachable,
      );
      if (!res.ok) {
        this.stats.retries++;
        continue;
      }

      const objects: RiverObject[] = [];
      if (isBridge) {
        const y = chunkY + TUNING.bridge.localRow;
        objects.push({
          kind: 'bridge',
          left: rows.left[0],
          right: rows.right[0],
          y,
          h: TUNING.bridge.bandHeight,
        });
      } else {
        if (isDepot) {
          const dx = this.placeDepot(rows);
          if (dx) objects.push({ kind: 'depot', x: dx, y: chunkY + CHUNK_H / 2 });
        }
        if (!isWarmup) this.placeEnemies(chunkY, rows, objects, rng, diff, section, isDepot, biome);
      }

      // Schedule the next special chunks from the accepted attempt's stream.
      if (isBridge) {
        this.nextBridgeChunk = n + this.bridgeScheduleRng.int(R.bridge.spacingMin, R.bridge.spacingMax);
        this.section++;
        this.stats.bridges++;
      }
      if (isDepot && objects.some((o) => o.kind === 'depot')) {
        this.nextDepotChunk = n + rng.int(R.depot.spacingMin, R.depot.spacingMax);
        this.stats.depots++;
      } else if (isDepot) {
        this.nextDepotChunk = n + 1;
      }
      if (island) this.stats.islands++;

      const chunk: Chunk = {
        index: n,
        isBridge,
        island,
        biome: biomeIndexForSection(section),
        section,
        rows,
        objects,
        attempts: attempt + 1,
        fallback: false,
      };
      this.center = targetCenter;
      this.half = targetHalf;
      this.reachable = res.reachable;
      this.commit(chunk);
      return chunk;
    }

    // Guaranteed-safe fallback: repeat the previous row bounds for the whole chunk.
    return this.fallbackChunk(n, chunkY, isBridge, isDepot, isWarmup, section);
  }

  private commit(chunk: Chunk): void {
    this.chunks.set(chunk.index, chunk);
    this.nextChunk = chunk.index + 1;
    this.stats.chunks++;
    this.countObjects(chunk);
  }

  private countObjects(chunk: Chunk): void {
    for (const o of chunk.objects) {
      if (o.kind === 'tank') this.stats.tanks++;
      else if (o.kind === 'helicopter') this.stats.helicopters++;
      else if (o.kind === 'ship') this.stats.ships++;
      else if (o.kind === 'jet') this.stats.jets++;
    }
  }

  private fallbackChunk(
    n: number,
    chunkY: number,
    isBridge: boolean,
    isDepot: boolean,
    isWarmup: boolean,
    section: number,
  ): Chunk {
    let fh = clamp(Math.round(this.half), R.minHalf, R.maxHalf);
    if (isBridge) fh = clamp(fh, R.bridge.minHalf, R.bridge.maxHalf);
    const [lo, hi] = centerBounds(fh, R.minHalf, R.maxHalf);
    let fc = clamp(Math.round(this.center), lo, hi);
    let rows = makeRows(CHUNK_H);
    const fill = () => {
      for (let r = 0; r < CHUNK_H; r++) {
        rows.left[r] = fc - fh;
        rows.right[r] = fc + fh;
      }
    };
    fill();
    let res = validateChunkRows(rows, CHUNK_H, isBridge, n === 0 ? null : this.center, this.reachable);
    if (!res.ok) {
      // Absolute last resort: wide straight river in the middle of the screen.
      fc = R.startCenter;
      fh = R.startHalf;
      rows = makeRows(CHUNK_H);
      fill();
      res = validateChunkRows(rows, CHUNK_H, isBridge, n === 0 ? null : this.center, this.reachable);
    }
    const objects: RiverObject[] = [];
    if (isBridge) {
      objects.push({
        kind: 'bridge',
        left: rows.left[0],
        right: rows.right[0],
        y: chunkY + TUNING.bridge.localRow,
        h: TUNING.bridge.bandHeight,
      });
      this.nextBridgeChunk = n + this.bridgeScheduleRng.int(R.bridge.spacingMin, R.bridge.spacingMax);
      this.section++;
      this.stats.bridges++;
    } else if (isDepot && !isWarmup) {
      const dx = this.placeDepot(rows);
      if (dx) {
        objects.push({ kind: 'depot', x: dx, y: chunkY + CHUNK_H / 2 });
        this.nextDepotChunk = n + R.depot.spacingMin;
        this.stats.depots++;
      } else {
        this.nextDepotChunk = n + 1;
      }
    } else if (isDepot) {
      this.nextDepotChunk = n + 1;
    }
    this.center = fc;
    this.half = fh;
    this.reachable = res.reachable;
    this.stats.fallbacks++;
    const chunk: Chunk = {
      index: n,
      isBridge,
      island: false,
      biome: biomeIndexForSection(section),
      section,
      rows,
      objects,
      attempts: R.maxAttempts,
      fallback: true,
    };
    this.commit(chunk);
    return chunk;
  }

  private placeIsland(rows: ChunkRows, rng: Rng, biome: BiomeDef): boolean {
    const I = R.island;
    const start = rng.int(8, 15);
    const len = rng.int(I.minLen, I.maxLen);
    const end = Math.min(CHUNK_H - 4, start + len);
    if (end - start < 6) return false;
    const maxHalf = rng.int(I.minHalf, Math.max(I.minHalf, biome.islandMaxHalf));
    const drift0 = rng.range(-5, 5);
    const slope = rng.range(-0.28, 0.28);
    let placed = false;
    for (let r = start; r < end; r++) {
      const t = (r - start + 0.5) / (end - start);
      const prof = Math.sin(Math.PI * t);
      let rad = Math.round(maxHalf * prof);
      if (rad < 1) rad = 1;
      const left = rows.left[r];
      const right = rows.right[r];
      const avail = Math.floor((right - left + 1 - 2 * R.minChannel) / 2);
      if (avail < 1) continue;
      if (rad > avail) rad = avail;
      const c = (left + right) / 2 + drift0 + slope * (r - start);
      const lo = left + R.minChannel + rad;
      const hi = right - R.minChannel - rad;
      if (lo > hi) continue;
      const ci = Math.round(clamp(c, lo, hi));
      rows.islL[r] = ci - rad;
      rows.islR[r] = ci + rad;
      placed = true;
    }
    return placed;
  }

  /** Depot x so that the full 2*halfW x 2*halfH pad stays over water. */
  private placeDepot(rows: ChunkRows): number | null {
    const D = TUNING.depot;
    const r0 = CHUNK_H / 2 - D.halfH;
    const r1 = CHUNK_H / 2 + D.halfH - 1;
    let maxLeft = -1e9;
    let minRight = 1e9;
    for (let r = r0; r <= r1; r++) {
      if (rows.left[r] > maxLeft) maxLeft = rows.left[r];
      if (rows.right[r] < minRight) minRight = rows.right[r];
    }
    const lo = maxLeft + D.halfW + 1;
    const hi = minRight - D.halfW - 1;
    if (lo > hi) return null;
    const midC = (rows.left[CHUNK_H / 2] + rows.right[CHUNK_H / 2]) / 2;
    return Math.round(clamp(midC, lo, hi));
  }

  private placeEnemies(
    chunkY: number,
    rows: ChunkRows,
    objects: RiverObject[],
    rng: Rng,
    diff: number,
    section: number,
    isDepot: boolean,
    biome: BiomeDef,
  ): void {
    const S = TUNING.spawn;
    const span = [0, 0, 0, 0];
    const tooClose = (y: number, gap: number): boolean => {
      for (const o of objects) {
        if (o.kind === 'depot' || o.kind === 'bridge') continue;
        if (Math.abs(o.y - y) < gap) return true;
      }
      return false;
    };
    const hasDepotNear = (y: number, pad: number): boolean => {
      for (const o of objects) {
        if (o.kind === 'depot' && Math.abs(o.y - y) < pad) return true;
      }
      return false;
    };

    // --- Tanks: sit on the bank, close to the water edge.
    const tryTank = (rowLo: number, rowHi: number, side: -1 | 1): void => {
      const r = rng.int(rowLo, rowHi);
      const y = chunkY + r;
      if (tooClose(y, S.minGapBetweenSpawns)) return;
      let minL = 1e9;
      let maxR = -1e9;
      for (let k = Math.max(0, r - 6); k <= Math.min(CHUNK_H - 1, r + 6); k++) {
        if (rows.left[k] < minL) minL = rows.left[k];
        if (rows.right[k] > maxR) maxR = rows.right[k];
      }
      const off = S.tankBankOffset;
      if (side < 0) {
        const x = minL - off;
        if (x - 7 < 2) return;
        objects.push({ kind: 'tank', x, y, side });
      } else {
        const x = maxR + off;
        if (x + 7 > VIEW_W - 2) return;
        objects.push({ kind: 'tank', x, y, side });
      }
    };
    if (rng.chance((S.tankBase + S.tankRamp * diff) * biome.tankMult)) {
      tryTank(10, 22, rng.chance(0.5) ? -1 : 1);
    }
    if (diff >= S.tankSecondAt && rng.chance((S.tankBase * 0.6 + S.tankRamp * 0.4) * biome.tankMult)) {
      tryTank(26, 38, rng.chance(0.5) ? -1 : 1);
    }

    // --- Helicopters: hover over the river and strafe the jet.
    const tryHeli = (p: number): void => {
      if (!rng.chance(p)) return;
      const r = rng.int(10, 36);
      const y = chunkY + r;
      if (tooClose(y, S.minGapBetweenSpawns)) return;
      const lo = rows.left[r] + 12;
      const hi = rows.right[r] - 12;
      const x = Math.round(rng.range(Math.min(lo, hi), Math.max(lo, hi)));
      objects.push({ kind: 'helicopter', x, y, phase: rng.range(0, Math.PI * 2) });
    };
    const heliP = (S.heliBase + S.heliRamp * diff) * biome.heliMult;
    tryHeli(heliP);
    tryHeli(heliP * 0.45);

    // --- Ships: on the water, after a short grace period.
    if (!isDepot && chunkY >= S.shipAfterDistance && rng.chance((S.shipBase + S.shipRamp * diff) * biome.shipMult)) {
      const r = rng.int(10, 34);
      const y = chunkY + r;
      if (!tooClose(y, S.minGapBetweenSpawns) && !hasDepotNear(y, 26)) {
        const n = rowSpans(rows, r, span);
        let bestL = 0;
        let bestR = 0;
        let bestW = 0;
        for (let i = 0; i < n; i += 2) {
          const w = span[i + 1] - span[i] + 1;
          if (w > bestW) {
            bestW = w;
            bestL = span[i];
            bestR = span[i + 1];
          }
        }
        if (bestW >= 22) {
          const x = Math.round((bestL + bestR) / 2 + rng.range(-4, 4));
          objects.push({ kind: 'ship', x: clamp(x, bestL + 6, bestR - 6), y });
        }
      }
    }

    // --- Jets: fast head-on attackers, unlocked after the first bridge.
    if (section >= 1 && chunkY >= S.jetAfterDistance && rng.chance((S.jetBase + S.jetRamp * diff) * biome.jetMult)) {
      const r = rng.int(12, 38);
      const y = chunkY + r;
      if (!tooClose(y, S.minGapBetweenSpawns)) {
        const n = rowSpans(rows, r, span);
        const idx = n === 4 && rng.chance(0.5) ? 2 : 0;
        const l = span[idx];
        const rr = span[idx + 1];
        const x = Math.round(rng.range(l + 12, rr - 12));
        objects.push({ kind: 'jet', x: clamp(x, 16, VIEW_W - 16), y });
      }
    }
  }
}
