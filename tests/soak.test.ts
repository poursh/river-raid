// Autopilot soak: evidence only, never a pass/fail gate. Run with `npm run soak`.
import { describe, it } from 'vitest';
import { botInput } from '../src/sim/bot';
import { GameSim } from '../src/sim/sim';

const SEEDS = Number(process.env.SOAK_SEEDS ?? 30);
const SECONDS = Number(process.env.SOAK_SECONDS ?? 120);

describe.skipIf(!process.env.SOAK)('autopilot soak (evidence)', () => {
  it('reports survival', () => {
    let survived = 0;
    let total = 0;
    const causes: Record<string, number> = {};
    for (let s = 1; s <= SEEDS; s++) {
      const sim = new GameSim(s);
      sim.reset(s, !!process.env.SOAK_SLOW);
      let t = 0;
      for (let i = 0; i < SECONDS * 60 && sim.mode === 'playing'; i++) {
        sim.step(botInput(sim));
        t++;
      }
      total += t / 60;
      if (sim.mode === 'playing') survived++;
      else causes[sim.deathCause ?? '?'] = (causes[sim.deathCause ?? '?'] ?? 0) + 1;
    }
    console.log(`SOAK seeds=${SEEDS} limit=${SECONDS}s survived=${survived}/${SEEDS} meanSeconds=${(total / SEEDS).toFixed(1)} deaths=${JSON.stringify(causes)}`);
  }, 600000);
});
