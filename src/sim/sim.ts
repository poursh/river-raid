// Pure deterministic game simulation. No Phaser, no DOM: the browser scene
// and the headless tests/bot both drive this exact class at a fixed 60 Hz.

import { CHUNK_H, TUNING, VIEW_H, VIEW_W } from '../config';
import { RiverGenerator, type Chunk, type RiverObject, type RowView } from '../river/generator';
import { Rng, clamp01, hash32 } from '../rng';

export interface InputState {
  left: boolean;
  right: boolean;
  fire: boolean;
  /** Throttle up (Up / W). Optional so the autopilot stays at the default speed. */
  up?: boolean;
  /** Throttle down (Down / S). */
  down?: boolean;
}

export type SimMode = 'attract' | 'playing' | 'dying' | 'gameover';
export type DeathCause = 'bank' | 'bridge' | 'tank' | 'helicopter' | 'ship' | 'jet' | 'shell' | 'fuel';
export type EnemyKind = 'tank' | 'helicopter' | 'ship' | 'jet';

export const DEATH_TEXT: Record<DeathCause, string> = {
  bank: 'CRASHED INTO THE BANK',
  bridge: 'HIT THE BRIDGE',
  tank: 'RAMMED BY A TANK',
  helicopter: 'RAMMED BY A HELICOPTER',
  ship: 'RAMMED BY A SHIP',
  jet: 'COLLIDED WITH A JET',
  shell: 'SHOT DOWN BY ENEMY FIRE',
  fuel: 'OUT OF FUEL',
};

export type SimEvent =
  | { type: 'shoot' }
  | { type: 'enemyShoot' }
  | { type: 'explode'; x: number; y: number; size: number; enemy: boolean }
  | { type: 'bridgeHit'; x: number; y: number }
  | { type: 'bridgeDestroyed'; x: number; y: number }
  | { type: 'bridgePassed'; x: number; y: number }
  | { type: 'nearMiss'; x: number; y: number }
  | { type: 'crash'; x: number; y: number; cause: DeathCause }
  | { type: 'section'; section: number }
  | { type: 'refuelStart' };

export interface Bullet {
  active: boolean;
  x: number;
  y: number;
  py: number;
}

export interface EnemyBullet {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  nearMissed: boolean;
}

export interface Enemy {
  active: boolean;
  kind: EnemyKind;
  x: number;
  baseX: number;
  y: number;
  halfW: number;
  halfH: number;
  fireTimer: number;
  fireInterval: number;
  fireRange: number;
  aimError: number;
  bulletSpeed: number;
  phase: number;
  amp: number;
  freq: number;
  drift: number;
  descendSpeed: number;
  flash: number;
}

export interface Bridge {
  active: boolean;
  y: number;
  h: number;
  x0: number;
  x1: number;
  segCount: number;
  segStart: Float32Array;
  segEnd: Float32Array;
  segAlive: Uint8Array;
  aliveCount: number;
  opened: boolean;
  passed: boolean;
  hitFlash: number;
}

export interface Depot {
  active: boolean;
  x: number;
  y: number;
}

const STEP = 1 / 60;
const PLAYER_OFFSET = VIEW_H - TUNING.player.screenY;
const MAX_PLANKS = 16;
const BRIDGE_POOL = 4;
const DEPOT_POOL = 8;

export class GameSim {
  mode: SimMode = 'attract';
  seed: number;
  gen: RiverGenerator;
  camY = 0;
  time = 0;
  distance = 0;
  speed: number = TUNING.scroll.baseSpeed;
  fuel: number = TUNING.fuel.start;
  scoreKill = 0;
  sectionsPassed = 0;
  playerX: number = TUNING.river.startCenter;
  playerVX = 0;
  /** Flight speed multiplier (Up / Down). Resets to the default each run. */
  throttle: number = TUNING.throttle.default;
  /** Rate of change of throttle, for easing. */
  throttleV = 0;
  /** Fractional distance score, scaled by throttle. */
  scoreDist = 0;
  fireTimer = 0;
  dyingTimer = 0;
  deathCause: DeathCause | null = null;
  refueling = false;
  /** Dev/perf flag: ignore every death so long runs can be profiled. */
  invulnerable = false;
  events: SimEvent[] = [];
  readonly killCounts = { tank: 0, helicopter: 0, ship: 0, jet: 0, bridge: 0 };

  readonly bullets: Bullet[] = [];
  readonly enemyBullets: EnemyBullet[] = [];
  readonly enemies: Enemy[] = [];
  readonly bridges: Bridge[] = [];
  readonly depots: Depot[] = [];

  private rng: Rng;
  private bulletCursor = 0;
  private ebCursor = 0;
  private nextSpawnChunk = 0;
  private stepCount = 0;
  private row: RowView = { left: 0, right: 0, islL: -1, islR: -1 };

  constructor(seed: number) {
    this.seed = seed >>> 0;
    this.gen = new RiverGenerator(this.seed);
    this.rng = new Rng(hash32(this.seed, 0x51f15e, 7));

    for (let i = 0; i < TUNING.bullets.pool; i++) this.bullets.push({ active: false, x: 0, y: 0, py: 0 });
    for (let i = 0; i < TUNING.enemyBullets.pool; i++) {
      this.enemyBullets.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, nearMissed: false });
    }
    const enemyPool = TUNING.sim.enemyPool;
    for (let i = 0; i < enemyPool; i++) {
      this.enemies.push(this.makeEnemy());
    }
    for (let i = 0; i < BRIDGE_POOL; i++) {
      this.bridges.push({
        active: false,
        y: 0,
        h: 0,
        x0: 0,
        x1: 0,
        segCount: 0,
        segStart: new Float32Array(MAX_PLANKS),
        segEnd: new Float32Array(MAX_PLANKS),
        segAlive: new Uint8Array(MAX_PLANKS),
        aliveCount: 0,
        opened: false,
        passed: false,
        hitFlash: 0,
      });
    }
    for (let i = 0; i < DEPOT_POOL; i++) this.depots.push({ active: false, x: 0, y: 0 });

    this.mode = 'attract';
    this.ensureChunks();
  }

  private makeEnemy(): Enemy {
    return {
      active: false,
      kind: 'tank',
      x: 0,
      baseX: 0,
      y: 0,
      halfW: 7,
      halfH: 5,
      fireTimer: 0,
      fireInterval: 0,
      fireRange: 0,
      aimError: 0,
      bulletSpeed: 0,
      phase: 0,
      amp: 0,
      freq: 0,
      drift: 0,
      descendSpeed: 0,
      flash: 0,
    };
  }

  get playerY(): number {
    return this.camY + PLAYER_OFFSET;
  }

  get score(): number {
    return Math.floor(this.scoreDist) + this.scoreKill;
  }

  get difficulty(): number {
    return clamp01(this.camY / TUNING.difficulty.rampDistance);
  }

  get section(): number {
    return this.sectionsPassed + 1;
  }

  /** Begin a fresh run on the given seed. */
  reset(seed: number): void {
    this.throttle = TUNING.throttle.default;
    this.throttleV = 0;
    this.scoreDist = 0;
    this.playerVX = 0;
    this.seed = seed >>> 0;
    this.mode = 'playing';
    this.gen = new RiverGenerator(this.seed);
    this.rng = new Rng(hash32(this.seed, 0x51f15e, 7));
    this.camY = 0;
    this.time = 0;
    this.distance = 0;
    this.speed = TUNING.scroll.baseSpeed;
    this.fuel = TUNING.fuel.start;
    this.scoreKill = 0;
    this.sectionsPassed = 0;
    this.playerX = TUNING.river.startCenter;
    this.fireTimer = 0;
    this.dyingTimer = 0;
    this.deathCause = null;
    this.refueling = false;
    this.bulletCursor = 0;
    this.ebCursor = 0;
    this.nextSpawnChunk = 0;
    this.stepCount = 0;
    this.events.length = 0;
    this.killCounts.tank = this.killCounts.helicopter = this.killCounts.ship = this.killCounts.jet = this.killCounts.bridge = 0;
    for (const b of this.bullets) b.active = false;
    for (const b of this.enemyBullets) b.active = false;
    for (const e of this.enemies) e.active = false;
    for (const b of this.bridges) b.active = false;
    for (const d of this.depots) d.active = false;
    this.ensureChunks();
  }

  /** Lateral top speed multiplier that follows the throttle. */
  get lateralScale(): number {
    return 1 + TUNING.throttle.lateralFollow * (this.throttle - 1);
  }

  /** Accelerate the throttle toward Up / Down, ease to a stop on release, clamp to [min, max]. */
  private stepThrottle(input: InputState, dt: number): void {
    const T = TUNING.throttle;
    const dir = (input.up ? 1 : 0) - (input.down ? 1 : 0);
    const target = dir * T.maxRate;
    const rate = dir === 0 ? T.damping : T.accel;
    const dv = rate * dt;
    if (this.throttleV < target) this.throttleV = Math.min(target, this.throttleV + dv);
    else if (this.throttleV > target) this.throttleV = Math.max(target, this.throttleV - dv);
    this.throttle += this.throttleV * dt;
    if (this.throttle < T.min) {
      this.throttle = T.min;
      this.throttleV = 0;
    } else if (this.throttle > T.max) {
      this.throttle = T.max;
      this.throttleV = 0;
    }
  }

  /** Step one fixed 60 Hz tick. Events from this tick are in `events`. */
  step(input: InputState): void {
    this.events.length = 0;
    const dt = STEP;

    if (this.mode === 'attract') {
      this.time += dt;
      this.camY += TUNING.scroll.baseSpeed * dt;
      this.ensureChunks();
      return;
    }
    if (this.mode === 'dying') {
      this.dyingTimer -= dt;
      if (this.dyingTimer <= 0) this.mode = 'gameover';
      return;
    }
    if (this.mode !== 'playing') return;

    this.time += dt;
    const sc = TUNING.scroll;
    this.stepThrottle(input, dt);
    this.speed = (sc.baseSpeed + (sc.maxSpeed - sc.baseSpeed) * clamp01(this.camY / sc.rampDistance)) * this.throttle;
    this.camY += this.speed * dt;
    this.scoreDist += (this.speed * dt / TUNING.scoring.distanceUnit) * Math.pow(this.throttle, TUNING.throttle.scoreExp);
    this.distance = this.camY;
    this.ensureChunks();

    const P = TUNING.player;
    const py = this.playerY;
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    // Accelerate toward the held direction; brake (damping) when none is held.
    const vmax = P.maxSpeed * this.lateralScale;
    const target = dir * vmax;
    let rate: number = P.accel;
    if (dir === 0) rate = P.damping;
    else if (this.playerVX * dir < 0) rate = P.turnAccel;
    const dv = rate * dt;
    if (this.playerVX < target) this.playerVX = Math.min(target, this.playerVX + dv);
    else if (this.playerVX > target) this.playerVX = Math.max(target, this.playerVX - dv);
    this.playerX += this.playerVX * dt;
    if (this.playerX < P.minX) {
      this.playerX = P.minX;
      this.playerVX = 0;
    } else if (this.playerX > P.maxX) {
      this.playerX = P.maxX;
      this.playerVX = 0;
    }

    // --- Fuel and depots
    let overDepot = false;
    const D = TUNING.depot;
    for (const d of this.depots) {
      if (!d.active) continue;
      if (d.y + D.halfH < this.camY - TUNING.sim.depotCullBehind) {
        d.active = false;
        continue;
      }
      if (Math.abs(this.playerX - d.x) <= D.halfW + TUNING.sim.depotPadX && Math.abs(py - d.y) <= D.halfH + TUNING.sim.depotPadY) overDepot = true;
    }
    const wasRefueling = this.refueling;
    this.refueling = overDepot && this.fuel < TUNING.fuel.max - 0.01;
    if (this.refueling && !wasRefueling) this.events.push({ type: 'refuelStart' });
    if (overDepot) this.fuel += TUNING.fuel.refuelPerSec * dt;
    else this.fuel -= TUNING.fuel.drainPerSec * Math.pow(this.throttle, TUNING.throttle.fuelExp) * dt;
    if (this.fuel > TUNING.fuel.max) this.fuel = TUNING.fuel.max;
    if (this.fuel <= 0) {
      this.fuel = 0;
      this.die('fuel');
      return;
    }

    // --- Firing
    this.fireTimer -= dt;
    if (input.fire && this.fireTimer <= 0) {
      this.fireTimer = P.fireCooldown;
      this.fireBullet(py);
    }

    this.updateBridges(py);
    if (this.mode !== 'playing') return;

    this.updatePlayerBullets();
    this.updateEnemies(py);
    if (this.mode !== 'playing') return;

    this.updateEnemyBullets(py);
    if (this.mode !== 'playing') return;

    if (this.hitsTerrain(py)) {
      this.die('bank');
      return;
    }

    this.stepCount++;
    if ((this.stepCount & 63) === 0) this.gen.pruneBelow(this.camY - CHUNK_H * 3);
  }

  private ensureChunks(): void {
    this.gen.ensureGenerated(this.camY + VIEW_H + CHUNK_H * 4);
    while (this.gen.chunks.has(this.nextSpawnChunk)) {
      this.spawnChunk(this.gen.chunks.get(this.nextSpawnChunk)!);
      this.nextSpawnChunk++;
    }
  }

  private spawnChunk(chunk: Chunk): void {
    const attract = this.mode === 'attract';
    const chunkY = chunk.index * CHUNK_H;
    for (const o of chunk.objects) {
      if (o.kind === 'depot') {
        let slot: Depot | null = null;
        for (const d of this.depots) if (!d.active) { slot = d; break; }
        if (!slot) slot = this.depots[0];
        slot.active = true;
        slot.x = o.x;
        slot.y = o.y;
      } else if (o.kind === 'bridge') {
        let br = this.bridges.find((b) => !b.active);
        if (!br) {
          br = this.bridges[0];
          for (const b of this.bridges) if (b.y < br.y) br = b;
        }
        br.active = true;
        br.y = o.y;
        br.h = o.h;
        br.x0 = o.left;
        br.x1 = o.right + 1;
        const total = br.x1 - br.x0;
        const sw = TUNING.bridge.segmentWidth;
        br.segCount = Math.min(MAX_PLANKS, Math.ceil(total / sw));
        for (let i = 0; i < br.segCount; i++) {
          br.segStart[i] = br.x0 + i * sw;
          br.segEnd[i] = Math.min(br.x1, br.x0 + (i + 1) * sw);
          br.segAlive[i] = 1;
        }
        br.aliveCount = br.segCount;
        br.opened = false;
        br.passed = false;
        br.hitFlash = 0;
      } else if (!attract) {
        this.spawnEnemy(o, chunkY);
      }
    }
  }

  private spawnEnemy(o: RiverObject, chunkY: number): void {
    if (o.kind === 'depot' || o.kind === 'bridge') return;
    let activeCount = 0;
    for (const e of this.enemies) if (e.active) activeCount++;
    if (activeCount >= TUNING.difficulty.maxEnemies) return;
    let e: Enemy | null = null;
    for (const slot of this.enemies) {
      if (!slot.active) {
        e = slot;
        break;
      }
    }
    if (!e) return;
    const E = TUNING.enemies;
    e.active = true;
    e.kind = o.kind;
    e.x = o.x;
    e.baseX = o.x;
    e.y = o.y;
    e.flash = 0;
    e.fireTimer = 0;
    e.phase = 0;
    e.amp = 0;
    e.freq = 0;
    e.drift = 0;
    e.descendSpeed = 0;
    switch (o.kind) {
      case 'tank': {
        const c = E.tank;
        e.halfW = c.halfW;
        e.halfH = c.halfH;
        e.fireInterval = c.fireMin + this.rng.next() * (c.fireMax - c.fireMin);
        e.fireTimer = e.fireInterval * (0.5 + this.rng.next() * 0.7);
        e.fireRange = c.fireRange;
        e.bulletSpeed = c.bulletSpeed;
        e.aimError = c.aimError;
        break;
      }
      case 'helicopter': {
        const c = E.helicopter;
        e.halfW = c.halfW;
        e.halfH = c.halfH;
        e.phase = o.phase;
        e.amp = c.hoverAmp * (0.6 + this.rng.next() * 0.7);
        e.freq = c.hoverSpeed * (0.7 + this.rng.next() * 0.6);
        e.fireInterval = c.fireMin + this.rng.next() * (c.fireMax - c.fireMin);
        e.fireTimer = e.fireInterval * (0.6 + this.rng.next() * 0.6);
        e.fireRange = c.fireRange;
        e.bulletSpeed = c.bulletSpeed;
        e.aimError = c.aimError;
        break;
      }
      case 'ship': {
        const c = E.ship;
        e.halfW = c.halfW;
        e.halfH = c.halfH;
        e.drift = c.drift;
        break;
      }
      case 'jet': {
        const c = E.jet;
        e.halfW = c.halfW;
        e.halfH = c.halfH;
        e.descendSpeed = c.descend + c.descendRamp * clamp01(chunkY / TUNING.difficulty.rampDistance);
        break;
      }
    }
  }

  private fireBullet(py: number): void {
    const pool = this.bullets;
    for (let k = 0; k < pool.length; k++) {
      const i = (this.bulletCursor + k) % pool.length;
      const b = pool[i];
      if (!b.active) {
        b.active = true;
        b.x = this.playerX;
        b.y = py + TUNING.player.muzzle;
        b.py = b.y;
        this.bulletCursor = i + 1;
        this.events.push({ type: 'shoot' });
        return;
      }
    }
  }

  private fireEnemyBullet(e: Enemy): void {
    const pool = this.enemyBullets;
    const py = this.playerY;
    let ang = Math.atan2(py - e.y, this.playerX - e.x);
    ang += (this.rng.next() * 2 - 1) * e.aimError;
    const spd = e.bulletSpeed;
    for (let k = 0; k < pool.length; k++) {
      const i = (this.ebCursor + k) % pool.length;
      const b = pool[i];
      if (!b.active) {
        b.active = true;
        b.x = e.x;
        b.y = e.y;
        b.vx = Math.cos(ang) * spd;
        b.vy = Math.sin(ang) * spd;
        b.life = TUNING.enemyBullets.lifetime;
        b.nearMissed = false;
        this.ebCursor = i + 1;
        this.events.push({ type: 'enemyShoot' });
        return;
      }
    }
  }

  private updateBridges(py: number): void {
    const P = TUNING.player;
    const halfW = TUNING.bridge.passHalfW;
    for (const br of this.bridges) {
      if (!br.active) continue;
      if (br.hitFlash > 0) br.hitFlash -= STEP;

      if (py + P.halfH > br.y && py - P.halfH < br.y + br.h) {
        for (let i = 0; i < br.segCount; i++) {
          if (!br.segAlive[i]) continue;
          if (this.playerX + halfW > br.segStart[i] && this.playerX - halfW < br.segEnd[i]) {
            this.die('bridge');
            return;
          }
        }
      }
      if (!br.passed && py - P.halfH > br.y + br.h) {
        br.passed = true;
        this.sectionsPassed++;
        this.events.push({ type: 'section', section: this.sectionsPassed + 1 });
        this.events.push({ type: 'bridgePassed', x: (br.x0 + br.x1) / 2, y: br.y + br.h / 2 });
      }
      if (br.y + br.h < this.camY - TUNING.sim.bridgeCullBehind) br.active = false;
    }
  }

  private updatePlayerBullets(): void {
    const spd = TUNING.player.bulletSpeed;
    const maxY = this.camY + VIEW_H + 6;
    for (const b of this.bullets) {
      if (!b.active) continue;
      b.py = b.y;
      b.y += spd * STEP;
      if (b.y > maxY) {
        b.active = false;
        continue;
      }
      let consumed = false;
      for (const br of this.bridges) {
        if (!br.active) continue;
        if (b.y >= br.y && b.py <= br.y + br.h) {
          for (let i = 0; i < br.segCount; i++) {
            if (br.segAlive[i] && b.x >= br.segStart[i] && b.x < br.segEnd[i]) {
              this.breakPlank(br, i);
              b.active = false;
              consumed = true;
              break;
            }
          }
          if (consumed) break;
        }
      }
      if (consumed) continue;
      for (const e of this.enemies) {
        if (!e.active) continue;
        if (b.x >= e.x - e.halfW - 1 && b.x <= e.x + e.halfW + 1 && b.y >= e.y - e.halfH && b.py <= e.y + e.halfH) {
          this.destroyEnemy(e);
          b.active = false;
          break;
        }
      }
    }
  }

  private breakPlank(br: Bridge, idx: number): void {
    br.segAlive[idx] = 0;
    br.aliveCount--;
    br.hitFlash = TUNING.sim.bridgeHitFlash;
    const cx = (br.segStart[idx] + br.segEnd[idx]) / 2;
    const cy = br.y + br.h / 2;
    this.events.push({ type: 'bridgeHit', x: cx, y: cy });
    this.events.push({ type: 'explode', x: cx, y: cy, size: 0.55, enemy: false });
    if (!br.opened) {
      br.opened = true;
      this.scoreKill += TUNING.scoring.bridge;
      this.killCounts.bridge++;
      this.events.push({ type: 'bridgeDestroyed', x: (br.x0 + br.x1) / 2, y: cy });
    }
  }

  private destroyEnemy(e: Enemy): void {
    e.active = false;
    e.flash = TUNING.sim.enemyHitFlash;
    this.scoreKill += TUNING.scoring[e.kind];
    this.killCounts[e.kind]++;
    this.events.push({ type: 'explode', x: e.x, y: e.y, size: 1, enemy: true });
  }

  private updateEnemies(py: number): void {
    const E = TUNING.enemies;
    const P = TUNING.player;
    const cullLo = this.camY - TUNING.sim.cullBehind;
    const cullHi = this.camY + VIEW_H + CHUNK_H * 5;
    for (const e of this.enemies) {
      if (!e.active) continue;
      if (e.flash > 0) e.flash -= STEP;
      if (e.y < cullLo || e.y > cullHi) {
        e.active = false;
        continue;
      }
      // Enemies stay dormant until they are about to enter the view.
      if (e.y > this.camY + VIEW_H + TUNING.sim.activateMargin) continue;
      switch (e.kind) {
        case 'helicopter': {
          let x = e.baseX + Math.sin(this.time * e.freq + e.phase) * e.amp;
          const hm = TUNING.sim.heliEdgeMargin;
          if (x < hm) x = hm;
          else if (x > VIEW_W - hm) x = VIEW_W - hm;
          e.x = x;
          break;
        }
        case 'ship': {
          const ny = e.y - e.drift * STEP;
          if (this.gen.rowAt(ny, this.row)) {
            const r = this.row;
            let inWater: boolean;
            if (r.islL < 0) inWater = e.x - 4 >= r.left && e.x + 4 <= r.right;
            else {
              inWater =
                (e.x - 4 >= r.left && e.x + 4 <= r.islL - 1) ||
                (e.x - 4 >= r.islR + 1 && e.x + 4 <= r.right);
            }
            if (inWater) e.y = ny;
          }
          break;
        }
        case 'jet': {
          e.y -= e.descendSpeed * STEP;
          const dx = this.playerX - e.x;
          if (dx > 1) e.x = Math.min(VIEW_W - TUNING.sim.jetEdgeMargin, e.x + E.jet.trackSpeed * STEP);
          else if (dx < -1) e.x = Math.max(TUNING.sim.jetEdgeMargin, e.x - E.jet.trackSpeed * STEP);
          break;
        }
        case 'tank':
          break;
      }

      if (e.fireInterval > 0) {
        const dy = e.y - py;
        if (dy > 4 && dy < e.fireRange) {
          e.fireTimer -= STEP;
          if (e.fireTimer <= 0) {
            e.fireTimer = e.fireInterval * (0.85 + this.rng.next() * 0.35);
            this.fireEnemyBullet(e);
          }
        }
      }

      if (
        Math.abs(e.x - this.playerX) < e.halfW + P.halfW + 1 &&
        Math.abs(e.y - py) < e.halfH + P.halfH + 1
      ) {
        const cause: DeathCause = e.kind;
        this.events.push({ type: 'explode', x: e.x, y: e.y, size: 0.8, enemy: true });
        e.active = false;
        this.die(cause);
        return;
      }
    }
  }

  private updateEnemyBullets(py: number): void {
    const B = TUNING.enemyBullets;
    const P = TUNING.player;
    const maxY = this.camY + VIEW_H + TUNING.sim.bulletCullAhead;
    const minY = this.camY - TUNING.sim.bulletCullBehind;
    for (const b of this.enemyBullets) {
      if (!b.active) continue;
      b.x += b.vx * STEP;
      b.y += b.vy * STEP;
      b.life -= STEP;
      if (b.life <= 0 || b.y < minY || b.y > maxY || b.x < -8 || b.x > VIEW_W + 8) {
        b.active = false;
        continue;
      }
      const dx = Math.abs(b.x - this.playerX);
      const dy = Math.abs(b.y - py);
      if (dx <= P.halfW + B.halfW + 0.5 && dy <= P.halfH + B.halfH + 0.5) {
        this.die('shell');
        return;
      }
      if (!b.nearMissed && dx <= B.nearMissX && dy <= B.nearMissY) {
        b.nearMissed = true;
        this.events.push({ type: 'nearMiss', x: b.x, y: b.y });
      }
    }
  }

  private hitsTerrain(py: number): boolean {
    const P = TUNING.player;
    const x0 = this.playerX - P.halfW;
    const x1 = this.playerX + P.halfW;
    const r0 = Math.floor(py - P.halfH);
    const r1 = Math.floor(py + P.halfH);
    for (let wy = r0; wy <= r1; wy++) {
      if (!this.gen.rowAt(wy, this.row)) continue;
      const r = this.row;
      let ok: boolean;
      if (r.islL < 0) ok = x0 >= r.left && x1 <= r.right;
      else ok = (x0 >= r.left && x1 <= r.islL - 1) || (x0 >= r.islR + 1 && x1 <= r.right);
      if (!ok) return true;
    }
    return false;
  }

  private die(cause: DeathCause): void {
    if (this.mode !== 'playing' || this.invulnerable) return;
    this.mode = 'dying';
    this.dyingTimer = TUNING.sim.dyingSecs;
    this.deathCause = cause;
    this.refueling = false;
    this.events.push({ type: 'crash', x: this.playerX, y: this.playerY, cause });
  }
}

export type { RiverObject };
