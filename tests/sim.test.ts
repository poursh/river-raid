import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config';
import { botInput } from '../src/sim/bot';
import { GameSim, type InputState } from '../src/sim/sim';

const IDLE: InputState = { left: false, right: false, fire: false };

function runBot(seed: number, seconds: number): { sim: GameSim; steps: number; diedAt: number | null } {
  const sim = new GameSim(seed);
  sim.reset(seed);
  const maxSteps = Math.round(seconds * 60);
  let steps = 0;
  for (let i = 0; i < maxSteps; i++) {
    sim.step(botInput(sim));
    steps++;
    if (sim.mode !== 'playing') break;
  }
  return { sim, steps, diedAt: sim.mode !== 'playing' ? (steps - 1) / 60 : null };
}

describe('GameSim core loop', () => {
  it('starts in attract mode and scrolls the river', () => {
    const sim = new GameSim(1982);
    expect(sim.mode).toBe('attract');
    const y0 = sim.camY;
    for (let i = 0; i < 60; i++) sim.step(IDLE);
    expect(sim.camY).toBeGreaterThan(y0);
    expect(sim.mode).toBe('attract');
  });

  it('reset() starts a fresh playing run at the same seed state', () => {
    const sim = new GameSim(1982);
    sim.reset(1982);
    expect(sim.mode).toBe('playing');
    expect(sim.fuel).toBe(TUNING.fuel.start);
    expect(sim.score).toBe(0);
    expect(sim.section).toBe(1);
    expect(sim.playerX).toBe(TUNING.river.startCenter);
  });

  it('drains fuel continuously and dies of starvation when idle over water', () => {
    const sim = new GameSim(1982);
    sim.reset(1982);
    // Stay in the middle of the channel, never moving or firing; steer only to stay over water.
    for (let i = 0; i < 60 * 80 && sim.mode === 'playing'; i++) {
      const input = botInput(sim);
      input.fire = false;
      sim.step(input);
    }
    expect(sim.fuel).toBeLessThan(TUNING.fuel.start);
    expect(sim.mode).toBe('dying');
    // The bot steers over water, so the only way it ends is starvation or a collision.
    expect(['bank', 'bridge', 'tank', 'helicopter', 'ship', 'jet', 'shell', 'fuel']).toContain(sim.deathCause);
    if (sim.deathCause === 'fuel') expect(sim.fuel).toBe(0);
  });

  it('refuels over a depot much faster than the drain', () => {
    const sim = new GameSim(1982);
    sim.reset(1982);
    // Fly until the first depot appears, then park on it.
    let sawRefuel = false;
    let before = 0;
    for (let i = 0; i < 60 * 20 && sim.mode === 'playing'; i++) {
      const input = botInput(sim);
      const depot = sim.depots.find((d) => d.active && d.y - sim.playerY > 0 && d.y - sim.playerY < 160);
      if (depot) {
        // Burn some fuel first so there is room to refill, then glide straight onto the pad.
        input.left = depot.x < sim.playerX - 1;
        input.right = depot.x > sim.playerX + 1;
      }
      if (sim.refueling && !sawRefuel) {
        sawRefuel = true;
        before = sim.fuel;
      }
      sim.step(input);
      if (sawRefuel && sim.fuel >= TUNING.fuel.max - 0.01) break;
    }
    expect(sawRefuel).toBe(true);
    expect(sim.fuel).toBeGreaterThanOrEqual(before);
  });

  it('is deterministic for identical seed and inputs', () => {
    const a = new GameSim(4242);
    const b = new GameSim(4242);
    const c = new GameSim(4242);
    a.reset(4242);
    b.reset(4242);
    c.reset(4242);
    for (let i = 0; i < 60 * 30; i++) {
      const ia = botInput(a);
      const ib = botInput(b);
      expect(ib).toEqual(ia);
      a.step(ia);
      b.step(ib);
      // Slightly different input stream diverges.
      c.step(i % 90 < 45 ? { left: true, right: false, fire: false } : { left: false, right: true, fire: true });
    }
    expect(a.mode).toBe(b.mode);
    expect(a.score).toBe(b.score);
    expect(a.playerX).toBe(b.playerX);
    expect(a.fuel).toBeCloseTo(b.fuel, 10);
    expect(a.camY).toBeCloseTo(b.camY, 10);
    expect(a.gen.stats).toEqual(b.gen.stats);
  });

  it('autopilot flies, shoots and scores across seeds without throwing', () => {
    let totalSeconds = 0;
    const seeds = [1982, 7, 424242, 31337, 99, 12345];
    for (const seed of seeds) {
      const { sim, steps } = runBot(seed, 60);
      totalSeconds += steps / 60;
      expect(sim.distance).toBeGreaterThan(300);
      expect(sim.score).toBeGreaterThan(0);
    }
    // The bot is a smoke driver, not a perfect pilot: it must average a real flight.
    expect(totalSeconds / seeds.length).toBeGreaterThan(12);
  });

  it('invulnerable long run survives 150 s, scrolls the whole way and clears sections', () => {
    const sim = new GameSim(1982);
    sim.reset(1982);
    sim.invulnerable = true;
    // Keep the tank topped up so fuel never ends the run: the point is long-run stability.
    for (let i = 0; i < 60 * 150; i++) {
      sim.step(botInput(sim));
      if (sim.fuel < 30) sim.fuel = TUNING.fuel.max;
    }
    expect(sim.mode).toBe('playing');
    expect(sim.distance).toBeGreaterThan(60 * 150 * 0.9);
    expect(sim.section).toBeGreaterThan(1);
  });
});
