import { describe, expect, it } from 'vitest';
import { BIOMES, CHUNK_H, TUNING, biomeIndexForSection } from '../src/config';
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

describe('biomes', () => {
  const sectionOf = (bi: number) => bi * BIOMES.sectionsPerBiome;

  it('cycles biomes by bridge section and tags every chunk', () => {
    const gen = buildRiver(1982, 220);
    const seen = new Set<number>();
    for (const c of gen.chunks.values()) {
      expect(c.biome).toBe(biomeIndexForSection(c.section));
      seen.add(c.biome);
    }
    expect(seen.size).toBe(BIOMES.list.length);
    expect(BIOMES.list.length).toBeGreaterThanOrEqual(4); // jungle + 3 new
    expect(biomeIndexForSection(sectionOf(BIOMES.list.length))).toBe(0);
  });

  it('bridge chunks end a biome: the biome only changes right after a bridge', () => {
    const gen = buildRiver(4242, 220);
    for (let n = 1; n < 220; n++) {
      const a = gen.chunks.get(n - 1)!;
      const b = gen.chunks.get(n)!;
      if (a.biome !== b.biome) expect(a.isBridge).toBe(true);
    }
  });

  // Force a generator into a fixed biome by starting it deep in the cycle is not possible, so
  // sweep 100 seeds over a long river and attribute chunks to their biome.
  it('every biome is passable across the 100-seed sweep', () => {
    const chunksPer = new Array(BIOMES.list.length).fill(0);
    const hazards = BIOMES.list.map(() => ({ islands: 0, tanks: 0, helis: 0, ships: 0, jets: 0, maxHalfSeen: 0 }));
    const violations: string[] = [];
    for (let i = 0; i < 100; i++) {
      const seed = i < 50 ? 2000 + i * 11 : (0x7f4a7c15 * (i + 1)) >>> 0;
      const gen = buildRiver(seed, 220);
      const river = analyzeRiver(gen, 220);
      for (const v of river.violations) violations.push(`seed ${seed} chunk ${v.chunk}: ${v.reason}`);
      expect(gen.stats.fallbacks, `seed ${seed}`).toBe(0);
      for (let n = 0; n < 220; n++) {
        const c = gen.chunks.get(n)!;
        chunksPer[c.biome]++;
        const h = hazards[c.biome];
        if (c.island) h.islands++;
        for (const o of c.objects) {
          if (o.kind === 'tank') h.tanks++;
          else if (o.kind === 'helicopter') h.helis++;
          else if (o.kind === 'ship') h.ships++;
          else if (o.kind === 'jet') h.jets++;
        }
        if (!c.isBridge) {
          for (let r = 0; r < CHUNK_H; r++) {
            const half = (c.rows.right[r] - c.rows.left[r] + 1) / 2;
            if (half > h.maxHalfSeen) h.maxHalfSeen = half;
          }
        }
      }
    }
    expect(violations).toEqual([]);
    for (let b = 0; b < BIOMES.list.length; b++) {
      expect(chunksPer[b], BIOMES.list[b].id).toBeGreaterThan(1000);
      expect(hazards[b].maxHalfSeen, BIOMES.list[b].id).toBeLessThanOrEqual(Math.max(BIOMES.list[b].maxHalf, TUNING.river.bridge.maxHalf) + 1);
    }
    // Hazard differences are real: glacier has more islands, volcano more tanks, marsh more ships.
    const rate = (b: number, k: 'islands' | 'tanks' | 'ships') => hazards[b][k] / chunksPer[b];
    const idx = (id: string) => BIOMES.list.findIndex((x) => x.id === id);
    expect(rate(idx('glacier'), 'islands')).toBeGreaterThan(rate(idx('jungle'), 'islands') * 1.3);
    expect(rate(idx('volcano'), 'tanks')).toBeGreaterThan(rate(idx('jungle'), 'tanks') * 1.2);
    expect(rate(idx('marsh'), 'ships')).toBeGreaterThan(rate(idx('jungle'), 'ships') * 1.5);
    // Volcano river is tighter than the others.
    expect(hazards[idx('volcano')].maxHalfSeen).toBeLessThanOrEqual(hazards[idx('jungle')].maxHalfSeen);
  });

  it('palettes differ per biome and satisfy basic sanity', () => {
    const waters = new Set(BIOMES.list.map((b) => b.water));
    const lands = new Set(BIOMES.list.map((b) => b.land[0].join(',')));
    expect(waters.size).toBe(BIOMES.list.length);
    expect(lands.size).toBe(BIOMES.list.length);
    for (const b of BIOMES.list) {
      expect(b.maxHalf).toBeGreaterThanOrEqual(TUNING.river.bridge.minHalf);
      expect(b.name.length).toBeLessThanOrEqual(12);
      expect(b.name).toMatch(/^[A-Z0-9 ]+$/);
    }
  });
});
