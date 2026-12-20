# Neon Strike: River Patrol

An original top-down arcade shooter in the river-scroller genre: fly a jet up a seeded procedural river, shoot targets and bridges, and refuel from depots. One life. Web only, built with Phaser 3 + TypeScript + Vite. All art (sprites, pixel font, terrain) is generated in code and all sound is synthesized with WebAudio, so there are no external assets.

## Run

```
npm install
npm run dev        # http://localhost:5173
npm run build      # tsc + vite build -> dist/index.html (single self-contained file)
npm run preview    # serve the built bundle
npm test           # generator sweep + sim tests
```

`dist/index.html` has the JS inlined and also opens straight from disk.

## Controls

| Key | Action |
| --- | --- |
| Left / Right or A / D | Move |
| Space, Z, X, J, Up or W | Fire (hold) |
| Enter / Space | Start, restart |
| P / Esc | Pause |
| M | Mute |
| C | CRT post pass on/off (off = low-quality path, no post effect) |
| F | Reduced flash (no white flashes or fuel blink, much lighter shake) |
| S | Slow mode on/off. Only on the title or game-over screen; locked during a run |

Settings and the high score persist in `localStorage`.

## Rules

- One life. Terrain, enemies and shells all end the run immediately.
- Fuel drains constantly. Fly over a depot to refuel. Empty tank ends the run.
- Bridges block the river. Shoot a plank open, then fly through the gap. Each bridge you pass starts a new section.
- Score = distance + kills (tank 25, ship 50, helicopter 60, jet 100, bridge 500).
- Difficulty and scroll speed ramp with distance.

## Difficulty tuning (PSP-4)

Playtest feedback was a too-narrow river and too-twitchy steering. All values live in `TUNING` (`src/config.ts`) and `RULES` (`src/river/validator.ts`).

- **River width doubled** inside the same 384 px view (the jet sprite keeps its size): `river.startHalf` 76, `minHalf` 52, `maxHalf` 96 (was 38/26/48), bridges `bridge.minHalf/maxHalf` 56/80, island channels `river.minChannel` 32, islands `island.minHalf/maxHalf` 8/14. Validator: `RULES.minWidth` 90, `minChannel` 32, `minSpan` 32, `bridgeMinWidth` 113. The 100-seed sweep still shows zero impossible sections and zero fallbacks.
- **Smoothed steering** replaces instant full speed: `player.maxSpeed` 105 px/s (was 158), `accel` 520, `turnAccel` 900 (reversing), `damping` 640 (braking on release), all px/s^2. Velocity is `sim.playerVX`; hitting a bank edge zeroes it.
- **Slow mode** (`S`, title or game-over screen only): `slow.lateral` 0.7 x lateral top speed, `slow.scroll` 0.65 x scroll speed, `slow.fuelDrain` 0.65 x fuel drain (so depots stay as reachable in time). The HUD shows `SLOW MODE` and `SLOW HI`. Slow runs keep a separate high score (`hiSlow`); the choice persists in `localStorage`. It is locked mid-run so a run cannot mix scoring regimes.
- Jet hitbox unchanged (`player.halfW/halfH`); wider river and smoothing were enough to ship, so the optional hitbox change was cut.

`npm run soak` runs the autopilot over 30 seeds for up to 120 s and prints survival (`SOAK_SLOW=1` for slow mode). It is evidence only, not a gate.

## Layout

- `src/sim/sim.ts` pure deterministic 60 Hz simulation (no Phaser, no DOM)
- `src/river/` seeded chunk generator and the passability validator
- `src/GameScene.ts` rendering, UI states, fx; `src/art.ts` sprites/terrain; `src/crt.ts` post shader
- `src/config.ts` all tuning; `src/sim/bot.ts` autopilot used for tests and demos

## Determinism and tests

The same seed always produces the same river (`?seed=1234` in the URL pins it; otherwise each run picks a random seed, shown on the game-over screen). Every generated chunk is validated for a passable corridor; `tests/generator.test.ts` sweeps 100 seeds and fails on any impossible section.

Dev URL flags (they ship in the bundle; internal demo only): `?seed=N`, `?fps=1` (FPS readout), `?bot=1` (autopilot), `?god=1` (ignore deaths, for profiling). Bot and god runs never write the high score. The only `Math.random` is the scene's per-run seed pick; the sim and generator are fully seeded.

The autopilot (`src/sim/bot.ts`) is a smoke driver, not a good pilot: it dies within about 15-40 s (steering was adapted to the smoothed movement and bridge lanes, nothing more). Bridge solvability does not depend on it: `tests/rules.test.ts` opens a plank and flies through the first bridge on 25 seeds by hand-placing the jet.
`node scripts/browser-smoke.mjs 150` drives the built bundle in headless Chrome/Edge (needs a local Chrome or Edge; set `CHROME_PATH` otherwise).

## Cut for the demo

Music, gamepad, touch, multiple biomes, settings beyond mute/CRT/reduced-flash, online leaderboards, assist mode.
