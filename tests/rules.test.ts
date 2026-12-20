// Hand-placed scenarios for the core rules. The sim is pure, so each test
// positions the jet/enemies directly instead of relying on the autopilot.
import { beforeEach, describe, expect, it } from 'vitest';
import { TUNING, VIEW_H } from '../src/config';
import { botInput } from '../src/sim/bot';
import { GameSim, type DeathCause, type EnemyKind, type InputState } from '../src/sim/sim';
import { clampVolume, loadSettings, musicLevel, saveSettings, stepVolume } from '../src/settings';

const IDLE: InputState = { left: false, right: false, fire: false };
const FIRE: InputState = { left: false, right: false, fire: true };
const OFFSET = VIEW_H - TUNING.player.screenY;

function fresh(seed = 1982): GameSim {
  const s = new GameSim(seed);
  s.reset(seed);
  return s;
}

function clearThreats(sim: GameSim): void {
  for (const e of sim.enemies) e.active = false;
  for (const b of sim.enemyBullets) b.active = false;
}

function riverCentre(sim: GameSim, wy: number): number {
  const r = { left: 0, right: 0, islL: -1, islR: -1 };
  expect(sim.gen.rowAt(Math.floor(wy), r)).toBe(true);
  return (r.left + r.right) / 2;
}

/** Jump the camera so the jet sits at world row `py`, then let the sim generate that area. */
function place(sim: GameSim, py: number, x: number): void {
  // Chunks spawn inside step(); make that one step harmless, then clear what spawned.
  const was = sim.invulnerable;
  sim.invulnerable = true;
  sim.camY = py - OFFSET;
  sim.playerX = x;
  sim.step(IDLE);
  sim.invulnerable = was;
  clearThreats(sim);
  sim.camY = py - OFFSET;
  sim.playerX = x;
}

/** Centre of the widest water span at world row `wy` (skips islands). */
function laneX(sim: GameSim, wy: number): number {
  const r = { left: 0, right: 0, islL: -1, islR: -1 };
  sim.gen.rowAt(Math.floor(wy), r);
  if (r.islL < 0) return (r.left + r.right) / 2;
  const a = r.islL - 1 - r.left;
  const b = r.right - (r.islR + 1);
  return a >= b ? (r.left + r.islL - 1) / 2 : (r.islR + 1 + r.right) / 2;
}

describe('fuel', () => {
  it('drains at drainPerSec and ends the run with cause fuel when empty', () => {
    const sim = fresh();
    sim.fuel = 3; // start low so the run ends in the straight, island-free opening stretch
    let t = 0;
    while (sim.mode === 'playing' && t < 60 * 20) {
      clearThreats(sim);
      for (const d of sim.depots) d.active = false;
      sim.playerX = laneX(sim, sim.playerY);
      sim.step(IDLE);
      t++;
    }
    expect(sim.mode).toBe('dying');
    expect(sim.deathCause).toBe('fuel');
    expect(sim.fuel).toBe(0);
    const expected = (3 / TUNING.fuel.drainPerSec) * 60;
    expect(Math.abs(t - expected)).toBeLessThanOrEqual(2);
  });

  it('starts full and drains continuously', () => {
    const sim = fresh();
    expect(sim.fuel).toBe(TUNING.fuel.max);
    for (let i = 0; i < 60; i++) {
      clearThreats(sim);
      for (const d of sim.depots) d.active = false;
      sim.playerX = laneX(sim, sim.playerY);
      sim.step(IDLE);
    }
    expect(sim.fuel).toBeCloseTo(TUNING.fuel.max - TUNING.fuel.drainPerSec, 1);
  });

  it('refuels at refuelPerSec only while over a depot, and drains again after leaving it', () => {
    const sim = fresh();
    place(sim, 300, 192);
    const depot = sim.depots.filter((d) => d.active).sort((a, b) => a.y - b.y)[0];
    expect(depot).toBeTruthy();
    place(sim, depot.y, depot.x);
    sim.fuel = 40;
    const ticks = 20;
    for (let i = 0; i < ticks; i++) {
      sim.step(IDLE);
      clearThreats(sim);
      sim.playerX = depot.x;
      sim.camY = depot.y - OFFSET; // hold the jet on the pad
      expect(sim.refueling).toBe(true);
    }
    expect(sim.mode).toBe('playing');
    const gained = sim.fuel - 40;
    expect(gained).toBeCloseTo((TUNING.fuel.refuelPerSec * ticks) / 60, 0);
    // Leave the pad: fuel drains.
    place(sim, depot.y + 200, riverCentre(sim, depot.y + 200));
    clearThreats(sim);
    const before = sim.fuel;
    sim.step(IDLE);
    expect(sim.refueling).toBe(false);
    expect(sim.fuel).toBeLessThan(before);
  });

  it('never exceeds the tank maximum', () => {
    const sim = fresh();
    place(sim, 300, 192);
    const depot = sim.depots.filter((d) => d.active).sort((a, b) => a.y - b.y)[0];
    place(sim, depot.y, depot.x);
    for (let i = 0; i < 30; i++) {
      sim.step(IDLE);
      clearThreats(sim);
      sim.playerX = depot.x;
      sim.camY = depot.y - OFFSET;
    }
    expect(sim.fuel).toBeLessThanOrEqual(TUNING.fuel.max);
  });
});

describe('one life: every collision ends the run', () => {
  const kinds: EnemyKind[] = ['tank', 'helicopter', 'ship', 'jet'];
  for (const kind of kinds) {
    it(`touching a ${kind} kills with cause ${kind}`, () => {
      const sim = fresh();
      clearThreats(sim);
      const x = riverCentre(sim, sim.playerY);
      const e = sim.enemies[0];
      const c = TUNING.enemies[kind];
      Object.assign(e, { active: true, kind, x, baseX: x, y: sim.playerY, halfW: c.halfW, halfH: c.halfH, fireInterval: 0, amp: 0, freq: 0, drift: 0, descendSpeed: 0 });
      sim.playerX = x;
      sim.step(IDLE);
      expect(sim.mode).toBe('dying');
      expect(sim.deathCause).toBe(kind as DeathCause);
    });
  }

  it('an enemy shell kills with cause shell', () => {
    const sim = fresh();
    clearThreats(sim);
    const b = sim.enemyBullets[0];
    Object.assign(b, { active: true, x: sim.playerX, y: sim.playerY, vx: 0, vy: 0, life: 3, nearMissed: false });
    sim.step(IDLE);
    expect(sim.deathCause).toBe('shell');
  });

  it('flying into the bank kills with cause bank', () => {
    const sim = fresh();
    clearThreats(sim);
    sim.playerX = TUNING.player.minX; // well inside the land margin
    sim.step(IDLE);
    expect(sim.deathCause).toBe('bank');
  });

  it('death is final: dying then gameover, no revival, input ignored', () => {
    const sim = fresh();
    sim.playerX = TUNING.player.minX;
    sim.step(IDLE);
    expect(sim.mode).toBe('dying');
    const score = sim.score;
    for (let i = 0; i < 60 * 3; i++) sim.step(FIRE);
    expect(sim.mode).toBe('gameover');
    expect(sim.score).toBe(score);
    expect(sim.deathCause).toBe('bank');
  });

  it('a near miss raises an event without killing', () => {
    const sim = fresh();
    clearThreats(sim);
    const b = sim.enemyBullets[0];
    Object.assign(b, { active: true, x: sim.playerX + TUNING.enemyBullets.nearMissX - 1, y: sim.playerY, vx: 0, vy: 0, life: 3, nearMissed: false });
    sim.step(IDLE);
    expect(sim.mode).toBe('playing');
    expect(sim.events.some((e) => e.type === 'nearMiss')).toBe(true);
  });
});

describe('kills and scoring', () => {
  it('shooting a tank awards its score exactly once', () => {
    const sim = fresh();
    clearThreats(sim);
    const x = riverCentre(sim, sim.playerY);
    const e = sim.enemies[0];
    const c = TUNING.enemies.tank;
    Object.assign(e, { active: true, kind: 'tank', x, baseX: x, y: sim.playerY + 40, halfW: c.halfW, halfH: c.halfH, fireInterval: 0 });
    sim.playerX = x;
    const dist0 = sim.score;
    for (let i = 0; i < 40 && e.active; i++) {
      sim.playerX = x;
      sim.step(FIRE);
    }
    expect(e.active).toBe(false);
    expect(sim.killCounts.tank).toBe(1);
    expect(sim.scoreKill).toBe(TUNING.scoring.tank);
    expect(sim.score).toBeGreaterThanOrEqual(dist0 + TUNING.scoring.tank);
    for (let i = 0; i < 10; i++) sim.step(IDLE);
    expect(sim.killCounts.tank).toBe(1);
  });

  it('distance contributes to the score', () => {
    const sim = fresh();
    for (let i = 0; i < 120; i++) {
      clearThreats(sim);
      sim.playerX = riverCentre(sim, sim.playerY);
      sim.step(IDLE);
    }
    expect(sim.distance).toBeGreaterThan(100);
    expect(sim.score).toBe(Math.floor(sim.distance / TUNING.scoring.distanceUnit));
  });
});

describe('bridges gate the river', () => {
  function bridgeScene(seed: number): { sim: GameSim; br: GameSim['bridges'][number]; plank: number; cx: number } {
    const sim = fresh(seed);
    place(sim, 338, 192);
    const br = sim.bridges.find((b) => b.active)!;
    expect(br).toBeTruthy();
    // Pick the plank nearest the river centre whose lane (approach + bridge rows) is clear water.
    const mid = riverCentre(sim, br.y + br.h / 2);
    const r = { left: 0, right: 0, islL: -1, islR: -1 };
    const clear = (x: number): boolean => {
      for (let wy = Math.floor(br.y) - 50; wy <= br.y + br.h + 8; wy++) {
        sim.gen.rowAt(wy, r);
        if (x - 6 < r.left || x + 6 > r.right) return false;
        if (r.islL >= 0 && x + 6 > r.islL - 1 && x - 6 < r.islR + 1) return false;
      }
      return true;
    };
    let plank = -1;
    let bd = Infinity;
    for (let i = 0; i < br.segCount; i++) {
      const c = (br.segStart[i] + br.segEnd[i]) / 2;
      if (br.segEnd[i] - br.segStart[i] >= 12 && clear(c) && Math.abs(c - mid) < bd) {
        bd = Math.abs(c - mid);
        plank = i;
      }
    }
    expect(plank, `seed ${seed}: some plank lane must be clear`).toBeGreaterThanOrEqual(0);
    return { sim, br, plank, cx: (br.segStart[plank] + br.segEnd[plank]) / 2 };
  }

  it('flying into a live plank kills with cause bridge', () => {
    const { sim, br, cx } = bridgeScene(1982);
    clearThreats(sim);
    place(sim, br.y + 1, cx);
    clearThreats(sim);
    sim.step(IDLE);
    expect(sim.deathCause).toBe('bridge');
  });

  it('shooting a plank opens it, scores the bridge once, and the gap is flyable', () => {
    const { sim, br, plank, cx } = bridgeScene(1982);
    clearThreats(sim);
    place(sim, br.y - 32, cx);
    const alive0 = br.aliveCount;
    const events: string[] = [];
    for (let i = 0; i < 90 && sim.mode === 'playing'; i++) {
      clearThreats(sim);
      sim.playerX = cx;
      sim.step(FIRE);
      for (const e of sim.events) events.push(e.type);
      if (sim.playerY - TUNING.player.halfH > br.y + br.h) break;
    }
    expect(sim.mode).toBe('playing');
    expect(br.segAlive[plank]).toBe(0);
    expect(br.aliveCount).toBeLessThan(alive0);
    expect(br.opened).toBe(true);
    expect(sim.killCounts.bridge).toBe(1);
    expect(sim.scoreKill).toBe(TUNING.scoring.bridge);
    expect(events).toContain('bridgeDestroyed');
    expect(events).toContain('bridgePassed');
    expect(sim.sectionsPassed).toBe(1);
    expect(sim.section).toBe(2);
  });

  it('opening more planks does not score the bridge again', () => {
    const { sim, br, plank, cx } = bridgeScene(7);
    place(sim, br.y - 40, cx);
    const alive0 = br.aliveCount;
    const next = plank + 1 < br.segCount ? plank + 1 : plank - 1;
    const cx2 = (br.segStart[next] + br.segEnd[next]) / 2;
    for (let i = 0; i < 20; i++) {
      clearThreats(sim);
      sim.playerX = i < 8 ? cx : cx2; // fire cooldown is 8 ticks: one shot per plank
      sim.step(FIRE);
    }
    expect(sim.mode).toBe('playing');
    expect(br.aliveCount).toBeLessThanOrEqual(alive0 - 2);
    expect(sim.killCounts.bridge).toBe(1);
    expect(sim.scoreKill).toBe(TUNING.scoring.bridge);
  });

  it('every one of 25 seeds can open a central plank and fly through the first bridge', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const { sim, br, cx } = bridgeScene(seed);
      clearThreats(sim);
      place(sim, br.y - 32, cx);
      for (let i = 0; i < 120 && sim.mode === 'playing'; i++) {
        clearThreats(sim);
        sim.playerX = cx;
        sim.step(FIRE);
        if (br.passed) break;
      }
      expect(sim.mode, `seed ${seed}: ${sim.deathCause}`).toBe('playing');
      expect(br.passed, `seed ${seed} bridge passed`).toBe(true);
    }
  });
});

describe('restart', () => {
  it('reset() returns to an identical fresh state, repeatedly', () => {
    const seed = 4242;
    const ref = fresh(seed);
    const sim = fresh(seed);
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 300; i++) sim.step(botInput(sim));
      sim.reset(seed);
      expect(sim.mode).toBe('playing');
      expect(sim.score).toBe(0);
      expect(sim.fuel).toBe(TUNING.fuel.start);
      expect(sim.camY).toBe(0);
      expect(sim.sectionsPassed).toBe(0);
      expect(sim.killCounts).toEqual({ tank: 0, helicopter: 0, ship: 0, jet: 0, bridge: 0 });
      expect(sim.enemies.some((e) => e.active && e.y < 0)).toBe(false);
      expect(sim.bullets.every((b) => !b.active)).toBe(true);
      expect(sim.enemyBullets.every((b) => !b.active)).toBe(true);
      for (let i = 0; i < 200; i++) {
        const a = botInput(sim);
        const b = botInput(ref);
        expect(a).toEqual(b);
        sim.step(a);
        ref.step(b);
      }
      expect(sim.playerX).toBe(ref.playerX);
      expect(sim.score).toBe(ref.score);
      expect(sim.camY).toBeCloseTo(ref.camY, 10);
      ref.reset(seed);
    }
  });

  it('a different seed produces a different run', () => {
    const a = fresh(1);
    const b = fresh(2);
    expect(a.gen.stats).not.toEqual(b.gen.stats);
  });
});

describe('pools and caps', () => {
  it('never exceeds the live enemy cap over a long invulnerable flight', () => {
    const sim = fresh(31337);
    sim.invulnerable = true;
    let peak = 0;
    for (let i = 0; i < 60 * 90; i++) {
      sim.step(botInput(sim));
      if (sim.fuel < 30) sim.fuel = TUNING.fuel.max;
      let n = 0;
      for (const e of sim.enemies) if (e.active) n++;
      if (n > peak) peak = n;
    }
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(TUNING.difficulty.maxEnemies);
    expect(sim.enemies.length).toBe(TUNING.sim.enemyPool);
  });

  it('enemies stay dormant (no movement, no shots) until they near the view', () => {
    const sim = fresh();
    clearThreats(sim);
    const e = sim.enemies[0];
    const c = TUNING.enemies.jet;
    const y = sim.camY + VIEW_H + 120;
    Object.assign(e, { active: true, kind: 'jet', x: 100, baseX: 100, y, halfW: c.halfW, halfH: c.halfH, descendSpeed: c.descend, fireInterval: 0 });
    for (let i = 0; i < 20; i++) sim.step(IDLE);
    expect(e.y).toBe(y);
  });
});

describe('settings persistence', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });

  it('round-trips high score and toggles', () => {
    saveSettings({ hi: 1234, mute: true, musicMute: true, musicVolume: 0.3, crt: false, reducedFlash: true });
    expect(loadSettings()).toEqual({ hi: 1234, mute: true, musicMute: true, musicVolume: 0.3, crt: false, reducedFlash: true });
  });

  it('falls back to defaults on missing or corrupt data', () => {
    expect(loadSettings()).toEqual({ hi: 0, mute: false, musicMute: false, musicVolume: 0.7, crt: true, reducedFlash: false });
    localStorage.setItem('riverraid.neon.v1', '{not json');
    expect(loadSettings().hi).toBe(0);
  });
});

describe('retune: wider river, smoothed steering', () => {
  const RIGHT: InputState = { left: false, right: true, fire: false };
  const LEFT: InputState = { left: true, right: false, fire: false };

  it('river is at least twice as wide as the original 52 px minimum on every row', () => {
    for (const seed of [1, 7, 1982, 31337]) {
      const sim = fresh(seed);
      sim.gen.ensureGenerated(60 * 48);
      const r = { left: 0, right: 0, islL: -1, islR: -1 };
      for (let y = 0; y < 60 * 48; y++) {
        expect(sim.gen.rowAt(y, r)).toBe(true);
        expect(r.right - r.left + 1, `seed ${seed} row ${y}`).toBeGreaterThanOrEqual(104);
        if (r.islL >= 0) {
          expect(r.islL - r.left).toBeGreaterThanOrEqual(32);
          expect(r.right - r.islR).toBeGreaterThanOrEqual(32);
        }
      }
    }
  });

  it('lateral velocity ramps up with acceleration instead of jumping to full speed', () => {
    const sim = fresh();
    place(sim, sim.playerY, riverCentre(sim, sim.playerY));
    sim.invulnerable = true;
    sim.step(RIGHT);
    expect(sim.playerVX).toBeGreaterThan(0);
    expect(sim.playerVX).toBeLessThan(TUNING.player.maxSpeed * 0.2);
    for (let i = 0; i < 20; i++) sim.step(RIGHT);
    expect(sim.playerVX).toBeCloseTo(TUNING.player.maxSpeed, 5);
  });

  it('damps to a stop after release, with a short glide', () => {
    const sim = fresh();
    sim.invulnerable = true;
    for (let i = 0; i < 60; i++) sim.step(RIGHT);
    const x0 = sim.playerX;
    sim.step(IDLE);
    expect(sim.playerVX).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) sim.step(IDLE);
    expect(sim.playerVX).toBe(0);
    const glide = sim.playerX - x0;
    expect(glide).toBeGreaterThan(1);
    expect(glide).toBeLessThan(15);
  });

  it('reversing brakes faster than coasting and never exceeds max speed', () => {
    const sim = fresh();
    sim.invulnerable = true;
    for (let i = 0; i < 60; i++) sim.step(RIGHT);
    let peak = 0;
    for (let i = 0; i < 10; i++) {
      sim.step(LEFT);
      peak = Math.max(peak, Math.abs(sim.playerVX));
    }
    expect(sim.playerVX).toBeLessThan(TUNING.player.maxSpeed - 1.5 * TUNING.player.turnAccel / 60 * 5);
    expect(peak).toBeLessThanOrEqual(TUNING.player.maxSpeed + 1e-9);
  });

});

describe('throttle (PSP-7)', () => {
  const UP: InputState = { left: false, right: false, fire: false, up: true };
  const DOWN: InputState = { left: false, right: false, fire: false, down: true };
  const T = TUNING.throttle;
  const mk = (): GameSim => {
    const s = new GameSim(1982);
    s.reset(1982);
    s.invulnerable = true;
    return s;
  };

  it('starts at the default speed with no input', () => {
    const s = mk();
    for (let i = 0; i < 30; i++) s.step(IDLE);
    expect(s.throttle).toBe(T.default);
    expect(Math.abs(s.speed - TUNING.scroll.baseSpeed)).toBeLessThan(0.5);
  });

  it('clamps to min and max', () => {
    const s = mk();
    for (let i = 0; i < 600; i++) s.step(UP);
    expect(s.throttle).toBe(T.max);
    for (let i = 0; i < 1200; i++) s.step(DOWN);
    expect(s.throttle).toBe(T.min);
  });

  it('eases: rate ramps up, speed holds after release', () => {
    const s = mk();
    s.step(UP);
    expect(s.throttleV).toBeGreaterThan(0);
    expect(s.throttleV).toBeLessThan(T.maxRate * 0.2);
    for (let i = 0; i < 25; i++) s.step(UP);
    expect(s.throttleV).toBeCloseTo(T.maxRate, 5);
    for (let i = 0; i < 60; i++) s.step(IDLE);
    expect(s.throttleV).toBe(0);
    const held = s.throttle;
    expect(held).toBeGreaterThan(T.default);
    for (let i = 0; i < 60; i++) s.step(IDLE);
    expect(s.throttle).toBe(held);
  });

  it('fuel burn and distance score scale with speed', () => {
    const fast = mk();
    const slow = mk();
    fast.throttle = T.max;
    slow.throttle = T.min;
    for (let i = 0; i < 120; i++) {
      fast.step(IDLE);
      slow.step(IDLE);
    }
    expect(TUNING.fuel.start - fast.fuel).toBeGreaterThan(TUNING.fuel.start - slow.fuel);
    expect(fast.camY).toBeGreaterThan(slow.camY);
    // per distance, score pays more at higher throttle
    expect(fast.scoreDist / fast.camY).toBeGreaterThan(slow.scoreDist / slow.camY);
    expect(fast.score).toBeGreaterThan(slow.score);
  });

  it('max throttle is not cheaper per unit of fuel than default (fuelExp makes speed cost fuel)', () => {
    const def = mk();
    const fast = mk();
    def.throttle = T.default;
    fast.throttle = T.max;
    for (let i = 0; i < 120; i++) {
      def.step(IDLE);
      fast.step(IDLE);
    }
    const defFuelPerDist = (TUNING.fuel.start - def.fuel) / def.camY;
    const fastFuelPerDist = (TUNING.fuel.start - fast.fuel) / fast.camY;
    expect(fastFuelPerDist).toBeGreaterThan(defFuelPerDist);
    const defScorePerFuel = def.scoreDist / (TUNING.fuel.start - def.fuel);
    const fastScorePerFuel = fast.scoreDist / (TUNING.fuel.start - fast.fuel);
    expect(fastScorePerFuel).toBeLessThanOrEqual(defScorePerFuel * 1.02);
  });

  it('a full tank lasts 1 / throttle^fuelExp as long at max as at default (README: about 59%)', () => {
    // Ticks from a low tank to fuel death at a held throttle, in the straight, island-free opening stretch.
    const ticksToEmpty = (throttle: number): number => {
      const sim = fresh();
      sim.fuel = 3;
      sim.throttle = throttle;
      let t = 0;
      while (sim.mode === 'playing' && t < 60 * 20) {
        clearThreats(sim);
        for (const d of sim.depots) d.active = false;
        sim.playerX = laneX(sim, sim.playerY);
        sim.step(IDLE);
        t++;
      }
      expect(sim.deathCause).toBe('fuel');
      return t;
    };
    const atDefault = ticksToEmpty(T.default);
    const atMax = ticksToEmpty(T.max);
    const expected = 1 / Math.pow(T.max / T.default, T.fuelExp);
    expect(expected).toBeCloseTo(0.59, 2); // the figure the README states, for fuelExp 2 and max 1.3
    expect(Math.abs(atMax / atDefault - expected)).toBeLessThan(0.02);
  });

  it('lateral top speed follows throttle', () => {
    const s = mk();
    s.throttle = T.min;
    for (let i = 0; i < 40; i++) s.step({ left: false, right: true, fire: false });
    expect(s.playerVX).toBeCloseTo(TUNING.player.maxSpeed * (1 + T.lateralFollow * (T.min - 1)), 5);
  });

  it('spawn layout per distance is independent of speed', () => {
    const a = mk();
    const b = mk();
    b.throttle = T.max;
    while (a.camY < 3000) a.step(IDLE);
    while (b.camY < 3000) b.step(IDLE);
    const idx = Math.floor(3000 / 48) + 2;
    expect(a.gen.chunks.get(idx)!.objects).toEqual(b.gen.chunks.get(idx)!.objects);
    // Enemies spawned so far sit at the same world rows (spawns are per distance, not per second).
    const rows = (s: GameSim) => s.enemies.filter((e) => e.active).map((e) => e.kind).sort().join(',');
    expect(rows(a)).toBe(rows(b));
  });

  it('resets to the default each run', () => {
    const s = mk();
    for (let i = 0; i < 100; i++) s.step(UP);
    expect(s.throttle).toBeGreaterThan(T.default);
    s.reset(1982);
    expect(s.throttle).toBe(T.default);
    expect(s.throttleV).toBe(0);
    expect(s.scoreDist).toBe(0);
  });
});

describe('music settings and mute logic', () => {
  it('old saved settings without music keys get music defaults', () => {
    localStorage.setItem('riverraid.neon.v1', JSON.stringify({ hi: 5, mute: true, crt: true, reducedFlash: false }));
    const s = loadSettings();
    expect(s.musicMute).toBe(false);
    expect(s.musicVolume).toBe(0.7);
    expect(s.mute).toBe(true);
  });

  it('volume clamps to 0..1 and snaps to 0.1 steps; junk falls back to default', () => {
    expect(clampVolume(5)).toBe(1);
    expect(clampVolume(-2)).toBe(0);
    expect(clampVolume(0.34)).toBe(0.3);
    expect(clampVolume('x')).toBe(0.7);
    expect(clampVolume(NaN)).toBe(0.7);
    localStorage.setItem('riverraid.neon.v1', JSON.stringify({ musicVolume: 9 }));
    expect(loadSettings().musicVolume).toBe(1);
  });

  it('volume steps stop at both ends', () => {
    expect(stepVolume(0.7, 1)).toBe(0.8);
    expect(stepVolume(0.3, -1)).toBe(0.2);
    expect(stepVolume(1, 1)).toBe(1);
    expect(stepVolume(0, -1)).toBe(0);
    let v = 0;
    for (let i = 0; i < 10; i++) v = stepVolume(v, 1);
    expect(v).toBe(1);
  });

  it('music mute and SFX mute are independent', () => {
    const base = { musicMute: false, musicVolume: 0.5 };
    expect(musicLevel(base, 0.6)).toBeCloseTo(0.3);
    expect(musicLevel({ ...base, musicMute: true }, 0.6)).toBe(0);
    // SFX mute is a different field and does not enter the music level.
    expect(musicLevel({ ...base, mute: true } as typeof base, 0.6)).toBeCloseTo(0.3);
    expect(musicLevel({ musicMute: false, musicVolume: 0 }, 0.6)).toBe(0);
  });
});

describe('music pattern', () => {
  it('every step is valid and the loop has melody, bass and (play only) drums', async () => {
    const { TRACKS, LOOP_STEPS, notesAt, midiToHz } = await import('../src/music');
    expect(LOOP_STEPS).toBe(64);
    for (const t of [TRACKS.title, TRACKS.play]) {
      const kinds = new Set<string>();
      for (let i = 0; i < LOOP_STEPS * 2; i++) for (const n of notesAt(t, i)) {
        kinds.add(n.kind);
        if (n.kind !== 'kick' && n.kind !== 'hat') expect(midiToHz(n.midi)).toBeGreaterThan(20);
      }
      expect(kinds.has('lead') && kinds.has('bass') && kinds.has('arp')).toBe(true);
      expect(kinds.has('kick')).toBe(t.drums);
    }
    expect(notesAt(TRACKS.play, 0)).toEqual(notesAt(TRACKS.play, LOOP_STEPS));
  });
});
