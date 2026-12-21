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
| M | Mute sound effects |
| N | Mute music (separate from M) |
| [ / ] | Music volume down / up (10% steps) |
| C | CRT post pass on/off (off = low-quality path, no post effect) |
| F | Reduced flash (no white flashes or fuel blink, much lighter shake) |
| Up / W | Throttle up: faster flight (hold to ease up, release to hold speed) |
| Down / S | Throttle down: slower flight |

Music is a synthesized chiptune loop (Web Audio, no audio files): one calm track on the title screen, a faster one with drums while playing. It starts after the first key press, fades out on pause and resumes in place, and stops on game over. Tuning lives in `FX.audio` in `src/config.ts`, the song in `src/music.ts`.

Settings (SFX mute, music mute, music volume, CRT, reduced flash) and the high score persist in `localStorage`.

## Rules

- One life. Terrain, enemies and shells all end the run immediately.
- Fuel drains constantly. Fly over a depot to refuel. Empty tank ends the run.
- Bridges block the river. Shoot a plank open, then fly through the gap. Each bridge you pass starts a new section.
- Score = distance x throttle + kills (tank 25, ship 50, helicopter 60, jet 100, bridge 500). See Throttle below.
- Difficulty and scroll speed ramp with distance.

## Difficulty tuning (PSP-4)

Playtest feedback was a too-narrow river and too-twitchy steering. All values live in `TUNING` (`src/config.ts`) and `RULES` (`src/river/validator.ts`).

- **River width doubled** inside the same 384 px view (the jet sprite keeps its size): `river.startHalf` 76, `minHalf` 52, `maxHalf` 96 (was 38/26/48), bridges `bridge.minHalf/maxHalf` 56/80, island channels `river.minChannel` 32, islands `island.minHalf/maxHalf` 8/14. Validator: `RULES.minWidth` 90, `minChannel` 32, `minSpan` 32, `bridgeMinWidth` 113. The 100-seed sweep still shows zero impossible sections and zero fallbacks.
- **Smoothed steering** replaces instant full speed: `player.maxSpeed` 105 px/s (was 158), `accel` 520, `turnAccel` 900 (reversing), `damping` 640 (braking on release), all px/s^2. Velocity is `sim.playerVX`; hitting a bank edge zeroes it.
- Jet hitbox unchanged (`player.halfW/halfH`); wider river and smoothing were enough to ship, so the optional hitbox change was cut.

`npm run soak` runs the autopilot (always at the default speed) over 30 seeds for up to 120 s and prints survival. It is evidence only, not a gate.

## Throttle (PSP-7)

Up / Down change flight speed in flight. This replaces the PSP-4 slow mode (toggle, `hiSlow` setting and `SLOW` HUD are gone). All values are in `TUNING.throttle` (`src/config.ts`).

- `throttle` is a multiplier on the distance-ramped scroll speed. `min` 0.6, `default` 1 (the PSP-4 speed), `max` 1.3. The HUD shows `SPEED nnn%`.
- Easing matches the steering: holding Up/Down accelerates the rate of change (`accel` 1.4/s^2, top `maxRate` 0.45/s); on release `damping` 3.2/s^2 eases it to a stop, so speed holds. Clamped to `[min, max]`.
- **Fuel:** burn per second = `fuel.drainPerSec` x `throttle^fuelExp` (`fuelExp` 2). Fuel burned per distance flown scales with `throttle^(fuelExp - 1)`, so flying faster costs more fuel per distance: at max (1.3) a tank lasts about 59% as long as at default, and score per unit of fuel is the same at every speed. Max is therefore not free; it pays only if you can keep finding depots.
- **Score:** distance points = (distance / `scoring.distanceUnit`) x `throttle^scoreExp` (`scoreExp` 1), accumulated per tick. Kill points are not scaled.
- **Lateral speed** follows the throttle gently: top speed x `1 + lateralFollow x (throttle - 1)` (`lateralFollow` 0.5), so low speed is calmer and high speed snappier.
- **Spawns** are placed per distance in the generated chunks, so enemy and depot density per distance is the same at every speed.
- **Runs:** throttle resets to the default at the start of every run (and after game over). The autopilot never touches Up/Down.
- **High score:** one table. Distance score already scales with speed, so low-speed runs are not separated or flagged.
- Up no longer fires; fire is Space / Z / X / J.

## Biomes (PSP-9)

The river changes biome every `BIOMES.sectionsPerBiome` (2) bridges and cycles. The switch happens at the bridge: the banner shows the biome name, land and water colors change at the bridge row. All values are in `BIOMES` (`src/config.ts`). Jungle uses the original generator values, so section 0 of a seed is unchanged.

| Biome | Look | Hazard difference |
| --- | --- | --- |
| Jungle | green land, deep blue water | baseline |
| Glacier | icy blue land, pale ice floes | many more and wider islands (floes), fewer tanks |
| Volcano | dark rock with ember specks, magenta water | narrower river (max half width 78), 1.5x tanks, 1.35x helicopters |
| Toxic Marsh | purple land, green water | 2x ships, 1.3x jets |

Every biome goes through the same validator. `tests/generator.test.ts` sweeps 100 seeds x 220 chunks (all biomes appear) with zero impossible sections and zero fallbacks, and checks the per-biome hazard differences. `node scripts/biome-shots.mjs` screenshots each biome from the built bundle.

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

Gamepad, touch, multiple biomes, settings beyond mute/CRT/reduced-flash, online leaderboards, assist mode.
