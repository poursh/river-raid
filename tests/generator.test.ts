import { describe, expect, it } from 'vitest';
import { CHUNK_H, TUNING } from '../src/config';
import { RiverGenerator } from '../src/river/generator';
import { analyzeRiver, validateChunkRows, type Interval } from '../src/river/validator';

const SWEEP_SEEDS = 100;
const SWEEP_CHUNKS = 220;

function buildRiver(seed: number, chunks: number): RiverGenerator {
  const gen = new RiverGenerator(seed);
  gen.ensureGenerated(chunks * CHUNK_H - 1);
  return gen;
}

describe('seeded river generator', () => {
  it('sweeps 100 seeds with zero impossible sections and no fallbacks needed', () => {
    let totalChunks = 0;
    let totalRetries = 0;
    let totalFallbacks = 0;
    let totalDepots = 0;
    let totalBridges = 0;
    let totalEnemies = 0;
    const violations: string[] = [];
    let maxDepotGap = 0;

    for (let i = 0; i < SWEEP_SEEDS; i++) {
      // Mix small literal seeds, address-like seeds and large 31-bit seeds.
      const seed = i < 50 ? 1000 + i * 7 : (0x5f3759df * (i + 1)) >>> 0;
      const gen = buildRiver(seed, SWEEP_CHUNKS);
      const river = analyzeRiver(gen, SWEEP_CHUNKS);
      for (const v of river.violations) violations.push(`seed ${seed} chunk ${v.chunk}: ${v.reason}`);
      if (!river.corridorOk) violations.push(`seed ${seed}: corridor not ok`);
      for (const gap of river.depotGaps) if (gap > maxDepotGap) maxDepotGap = gap;

      totalChunks += gen.stats.chunks;
      totalRetries += gen.stats.retries;
      totalFallbacks += gen.stats.fallbacks;
      totalDepots += gen.stats.depots;
      totalBridges += gen.stats.bridges;
      totalEnemies += gen.stats.tanks + gen.stats.helicopters + gen.stats.ships + gen.stats.jets;

      // Every bridge chunk must contain a straight, wide bridge and a bridge object.
      for (let n = 0; n < SWEEP_CHUNKS; n++) {
        const c = gen.chunks.get(n)!;
        if (c.isBridge) {
          const br = c.objects.find((o) => o.kind === 'bridge');
          if (!br) violations.push(`seed ${seed} chunk ${n}: bridge chunk lacks bridge`);
          if (c.rows.left[0] !== c.rows.left[CHUNK_H - 1] || c.rows.right[0] !== c.rows.right[CHUNK_H - 1]) {
            violations.push(`seed ${seed} chunk ${n}: bridge chunk is not straight`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
    expect(totalChunks).toBe(SWEEP_SEEDS * SWEEP_CHUNKS);
    // The generator should never have to lean on the safe fallback on normal seeds.
    expect(totalFallbacks).toBe(0);
    expect(totalRetries).toBeLessThan(totalChunks * 0.5);
    // A healthy run always has fuel available and bridges to gate sections.
    expect(totalDepots).toBeGreaterThan(SWEEP_CHUNKS / 4);
    expect(totalBridges).toBeGreaterThan(SWEEP_CHUNKS / 4);
    expect(totalEnemies).toBeGreaterThan(SWEEP_SEEDS * 50);
    // Depots never leave the tank dry-prone: well under 55 s of flight at base speed.
    expect(maxDepotGap).toBeLessThanOrEqual(10);
  });

  it('every generated chunk passes the validator independently from chunk 0', () => {
    for (let s = 0; s < 12; s++) {
      const seed = 1982 + s * 101;
      const gen = buildRiver(seed, 120);
      let reachable: Interval[] = [[-1e9, 1e9]];
      let prevCenter: number | null = null;
      for (let n = 0; n < 120; n++) {
        const c = gen.chunks.get(n)!;
        const res = validateChunkRows(c.rows, CHUNK_H, c.isBridge, prevCenter, reachable);
        expect(res.ok, `seed ${seed} chunk ${n}: ${res.reason}`).toBe(true);
        reachable = res.reachable;
        prevCenter = (c.rows.left[CHUNK_H - 1] + c.rows.right[CHUNK_H - 1]) / 2;
      }
    }
  });

  it('is deterministic: same seed produces the same river and objects', () => {
    const a = buildRiver(424242, 80);
    const b = buildRiver(424242, 80);
    const c = buildRiver(424243, 80);
    let differences = 0;
    for (let n = 0; n < 80; n++) {
      const ca = a.chunks.get(n)!;
      const cb = b.chunks.get(n)!;
      const cc = c.chunks.get(n)!;
      expect(Array.from(ca.rows.left)).toEqual(Array.from(cb.rows.left));
      expect(Array.from(ca.rows.right)).toEqual(Array.from(cb.rows.right));
      expect(Array.from(ca.rows.islL)).toEqual(Array.from(cb.rows.islL));
      expect(ca.objects).toEqual(cb.objects);
      if (JSON.stringify(ca.objects) !== JSON.stringify(cc.objects)) differences++;
      if (ca.rows.left[10] !== cc.rows.left[10]) differences++;
    }
    expect(differences).toBeGreaterThan(20);
  });

  it('keeps depots, tanks, ships and ships-only-on-water honest', () => {
    for (let s = 0; s < 8; s++) {
      const gen = buildRiver(777 + s, 160);
      for (let n = 0; n < 160; n++) {
        const c = gen.chunks.get(n)!;
        for (const o of c.objects) {
          if (o.kind === 'depot') {
            const row = Math.round(o.y - n * CHUNK_H);
            expect(o.x - TUNING.depot.halfW).toBeGreaterThanOrEqual(c.rows.left[row]);
            expect(o.x + TUNING.depot.halfW).toBeLessThanOrEqual(c.rows.right[row]);
            expect(c.rows.islL[row]).toBe(-1);
          }
          if (o.kind === 'ship') {
            const row = Math.round(o.y - n * CHUNK_H);
            const spanL =
              c.rows.islL[row] >= 0 && o.x > (c.rows.islL[row] + c.rows.islR[row]) / 2
                ? c.rows.islR[row] + 1
                : c.rows.left[row];
            const spanR = c.rows.islL[row] >= 0 && o.x <= (c.rows.islL[row] + c.rows.islR[row]) / 2 ? c.rows.islL[row] - 1 : c.rows.right[row];
            expect(o.x).toBeGreaterThanOrEqual(spanL + 1);
            expect(o.x).toBeLessThanOrEqual(spanR - 1);
          }
        }
      }
    }
  });

  it('places the first bridge and first depot in the configured early chunks', () => {
    for (let s = 0; s < 20; s++) {
      const gen = new RiverGenerator(9000 + s * 13);
      gen.ensureGenerated(25 * CHUNK_H);
      const firstBridge = Array.from(gen.chunks.values()).find((c) => c.isBridge);
      const firstDepot = Array.from(gen.chunks.values()).find((c) => c.objects.some((o) => o.kind === 'depot'));
      expect(firstBridge, `seed ${9000 + s * 13}`).toBeDefined();
      expect(firstBridge!.index).toBe(TUNING.river.bridge.firstChunk);
      expect(firstDepot, `seed ${9000 + s * 13}`).toBeDefined();
      expect(firstDepot!.index).toBeLessThanOrEqual(TUNING.river.depot.firstChunk + 1);
    }
  });

  it('unlocks ships and jets only after their distance thresholds', () => {
    const gen = buildRiver(31337, 120);
    for (const c of gen.chunks.values()) {
      const y = c.index * CHUNK_H;
      for (const o of c.objects) {
        if (o.kind === 'ship') expect(y).toBeGreaterThanOrEqual(TUNING.spawn.shipAfterDistance);
        if (o.kind === 'jet') {
          expect(y).toBeGreaterThanOrEqual(TUNING.spawn.jetAfterDistance);
          expect(c.section).toBeGreaterThanOrEqual(1);
        }
      }
    }
  });
});
