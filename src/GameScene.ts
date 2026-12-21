// Browser scene: renders the pure GameSim, plays audio, handles UI states.
// Fixed 60 Hz sim steps, delta capped, camera/player interpolated for render.

import Phaser from 'phaser';
import { Sfx } from './audio';
import { Music } from './music';
import { PAL, bootArt, makeChunkCanvas, waterKey } from './art';
import { BIOMES, CHUNK_H, FX, TUNING, VIEW_H, VIEW_W, biomeIndexForSection } from './config';
import { CRT_KEY, ensureCrtPipeline } from './crt';
import { KeyboardInput, type InputSource } from './input';
import { Label } from './label';
import { botInput } from './sim/bot';
import { DEATH_TEXT, GameSim, type InputState } from './sim/sim';
import { loadSettings, saveSettings, stepVolume, type Settings } from './settings';

const STEP = 1 / 60;
const MAX_STEPS_PER_FRAME = 5;
const DEFAULT_SEED: number = TUNING.seed.defaultSeed;
const PLAYER_SCREEN_Y = TUNING.player.screenY;

type UiState = 'title' | 'play' | 'paused' | 'over';

const EXPLODE_COLORS = [0xffffff, 0xffd166, 0xffd166, 0xff8a3d, 0xff8a3d, 0xff3d57, 0x35e0ff];

interface FloatText {
  label: Label;
  life: number;
  x: number;
  y: number; // world y
}

export class GameScene extends Phaser.Scene {
  private sim!: GameSim;
  private sfx = new Sfx();
  private music = new Music(this.sfx);
  private settings!: Settings;
  private inputSrc!: InputSource;
  private inputState: InputState = { left: false, right: false, fire: false, up: false, down: false };
  private botMode = false;
  private godMode = false;
  private fixedSeed: number | null = null;

  private ui: UiState = 'title';
  private uiTime = 0;
  private acc = 0;
  private prevCam = 0;
  private prevPX = 0;
  private newHi = false;
  private runSeed: number = DEFAULT_SEED;

  // layers
  private world!: Phaser.GameObjects.Container;
  private water!: Phaser.GameObjects.TileSprite;
  private water2!: Phaser.GameObjects.TileSprite; // next biome's water, above the biome boundary
  private waterBiome = 0;
  private water2Biome = 0;
  private chunkImgs = new Map<number, Phaser.GameObjects.Image>();
  private depotImgs: Phaser.GameObjects.Image[] = [];
  private enemyImgs: Phaser.GameObjects.Image[] = [];
  private bridgeGfx!: Phaser.GameObjects.Graphics;
  private jet!: Phaser.GameObjects.Image;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private hudGfx!: Phaser.GameObjects.Graphics;
  private flashRect!: Phaser.GameObjects.Rectangle;

  // labels
  private lScore!: Label;
  private lHi!: Label;
  private lSpeed!: Label;
  private hudSpeed = -1;
  private lSec!: Label;
  private lFuel!: Label;
  private lTitle!: Label;
  private lSub!: Label;
  private lPrompt!: Label;
  private lHelp: Label[] = [];
  private lOverTitle!: Label;
  private lOverCause!: Label;
  private lOverScore!: Label;
  private lOverHi!: Label;
  private lOverSeed!: Label;
  private lOverKills!: Label;
  private lPaused!: Label;
  private lBanner!: Label;
  private lToast!: Label;
  private lFps!: Label;
  private floats: FloatText[] = [];

  // fx state
  private shakeAmp = 0;
  private flashA = 0;
  private bannerT = 0;
  private toastT = 0;
  private nearT = 0;
  private lowFuelT = 0;
  private refuelStep = 0;
  private refuelT = 0;
  private showFps = false;
  private hudScore = -1;
  private hudHi = -1;
  private hudSec = -1;
  private layoutUi: UiState | null = null;
  private overLabels: Label[] = [];

  // particles (struct of arrays, preallocated)
  private pn = FX.particles.pool;
  private pActive = new Uint8Array(this.pn);
  private pX = new Float32Array(this.pn);
  private pY = new Float32Array(this.pn);
  private pVX = new Float32Array(this.pn);
  private pVY = new Float32Array(this.pn);
  private pLife = new Float32Array(this.pn);
  private pMax = new Float32Array(this.pn);
  private pCol = new Uint32Array(this.pn);
  private pSize = new Uint8Array(this.pn);
  private pCursor = 0;

  constructor() {
    super('game');
  }

  // ------------------------------------------------------------ create
  create(): void {
    this.settings = loadSettings();
    this.sfx.muted = this.settings.mute;
    const q = new URLSearchParams(window.location.search);
    const sq = q.get('seed');
    if (sq !== null && /^\d+$/.test(sq)) this.fixedSeed = Number(sq) >>> 0;
    this.botMode = q.get('bot') === '1';
    this.showFps = q.get('fps') === '1';
    this.godMode = q.get('god') === '1';

    bootArt(this);
    this.sim = new GameSim(DEFAULT_SEED);
    this.inputSrc = new KeyboardInput(this);

    this.water = this.add.tileSprite(0, 0, VIEW_W, VIEW_H, waterKey(0)).setOrigin(0, 0).setDepth(0);
    this.water2 = this.add.tileSprite(0, 0, VIEW_W, VIEW_H, waterKey(0)).setOrigin(0, 0).setDepth(0).setVisible(false);
    this.world = this.add.container(0, 0).setDepth(1);

    // Depots / enemies pools live in the shaking world container.
    for (let i = 0; i < this.sim.depots.length; i++) {
      const d = this.add.image(0, 0, 'depot').setVisible(false);
      this.depotImgs.push(d);
    }
    this.bridgeGfx = this.add.graphics();
    for (let i = 0; i < this.sim.enemies.length; i++) {
      this.enemyImgs.push(this.add.image(0, 0, 'tank').setVisible(false));
    }
    this.jet = this.add.image(0, 0, 'jet').setVisible(false);
    this.fxGfx = this.add.graphics();
    this.world.add([...this.depotImgs, this.bridgeGfx, ...this.enemyImgs, this.jet, this.fxGfx]);

    this.hudGfx = this.add.graphics().setDepth(9);
    this.flashRect = this.add.rectangle(0, 0, VIEW_W, VIEW_H, 0xffffff, 0).setOrigin(0, 0).setDepth(20);

    this.buildLabels();
    this.layoutLabels();
    this.applyCrt();

    this.input.keyboard!.on('keydown', () => this.sfx.unlock());
    this.input.on('pointerdown', () => this.sfx.unlock());

    // dev / test hook
    (window as unknown as { __rr: unknown }).__rr = {
      scene: this,
      get sim() {
        return (this as unknown as { scene: GameScene }).scene.sim;
      },
    };
  }

  private buildLabels(): void {
    const D = 10;
    this.lScore = new Label(this, 14, 1, PAL.white, D);
    this.lHi = new Label(this, 14, 1, PAL.yellow, D);
    this.lSec = new Label(this, 14, 1, PAL.cyan, D);
    this.lSpeed = new Label(this, 12, 1, PAL.orange, D);
    this.lFuel = new Label(this, 4, 1, PAL.white, D);
    this.lFps = new Label(this, 10, 1, PAL.green, D);
    this.lTitle = new Label(this, 12, 4, PAL.cyan, D + 1);
    this.lSub = new Label(this, 12, 2, PAL.magenta, D + 1);
    this.lPrompt = new Label(this, 24, 1, PAL.white, D + 1);
    const help = ['LEFT RIGHT  MOVE', 'UP DOWN  SPEED', 'SPACE OR Z  FIRE', 'FLY OVER DEPOTS TO REFUEL', 'SHOOT BRIDGES TO PASS', 'ONE LIFE'];
    for (let i = 0; i < help.length; i++) this.lHelp.push(new Label(this, 32, 1, PAL.dim, D + 1));
    help.forEach((t, i) => this.lHelp[i].setText(t));
    this.lOverTitle = new Label(this, 10, 3, PAL.red, D + 1);
    this.lOverCause = new Label(this, 30, 1, PAL.orange, D + 1);
    this.lOverScore = new Label(this, 20, 2, PAL.white, D + 1);
    this.lOverHi = new Label(this, 24, 1, PAL.yellow, D + 1);
    this.lOverSeed = new Label(this, 20, 1, PAL.dim, D + 1);
    this.lOverKills = new Label(this, 40, 1, PAL.dim, D + 1);
    this.lPaused = new Label(this, 6, 3, PAL.cyan, D + 1);
    this.lBanner = new Label(this, 12, 2, PAL.yellow, D);
    this.lToast = new Label(this, 24, 1, PAL.green, D + 1);
    for (let i = 0; i < 5; i++) {
      const parent = this.world;
      this.floats.push({ label: new Label(this, 8, 1, PAL.yellow, D, 0x000814, parent), life: 0, x: 0, y: 0 });
    }
    this.overLabels = [this.lOverTitle, this.lOverCause, this.lOverScore, this.lOverHi, this.lOverSeed, this.lOverKills];
    this.lPaused.setText('PAUSED');
    this.lTitle.setText('NEON STRIKE');
    this.lSub.setText('RIVER PATROL');
    this.lOverTitle.setText('GAME OVER');
    this.lFuel.setText('FUEL');
  }

  private layoutLabels(): void {
    this.lScore.setPos(4, 3, 'left');
    this.lHi.setPos(VIEW_W - 4, 3, 'right');
    this.lSec.setPos(VIEW_W / 2, 3, 'center');
    this.lSpeed.setPos(4, 195, 'left');
    this.lFuel.setPos(36, 205, 'left');
    this.lFps.setPos(4, 14, 'left');
    this.lTitle.setPos(VIEW_W / 2, 30, 'center');
    this.lSub.setPos(VIEW_W / 2, 66, 'center');
    this.lOverTitle.setPos(VIEW_W / 2, 44, 'center');
    this.lOverCause.setPos(VIEW_W / 2, 74, 'center');
    this.lOverScore.setPos(VIEW_W / 2, 92, 'center');
    this.lOverHi.setPos(VIEW_W / 2, 114, 'center');
    this.lOverKills.setPos(VIEW_W / 2, 130, 'center');
    this.lOverSeed.setPos(VIEW_W / 2, 144, 'center');
    this.lPaused.setPos(VIEW_W / 2, 80, 'center');
    this.lBanner.setPos(VIEW_W / 2, 64, 'center');
    this.lToast.setPos(VIEW_W / 2, 190, 'center');
  }

  // ------------------------------------------------------------ settings
  private applyCrt(): void {
    const cam = this.cameras.main;
    const gl = this.game.renderer.type === Phaser.WEBGL;
    if (!gl) return;
    ensureCrtPipeline(this.game.renderer);
    cam.resetPostPipeline();
    if (this.settings.crt) cam.setPostPipeline(CRT_KEY);
  }

  private toast(msg: string): void {
    this.lToast.setText(msg);
    this.toastT = 1.3;
  }

  private persist(): void {
    saveSettings(this.settings);
  }

  // ------------------------------------------------------------ main loop
  update(_time: number, delta: number): void {
    const dt = Math.min(delta / 1000, 0.1);
    this.handleActions();

    const stepping = this.ui === 'title' || this.ui === 'play' || this.ui === 'over';
    if (stepping) {
      this.acc += dt;
      let n = 0;
      while (this.acc >= STEP && n < MAX_STEPS_PER_FRAME) {
        this.acc -= STEP;
        n++;
        this.tick();
      }
      if (n === MAX_STEPS_PER_FRAME) this.acc = 0;
    }
    this.uiTime += dt;
    this.music.setMode(this.ui === 'play' ? 'play' : this.ui === 'paused' ? 'paused' : this.ui === 'title' ? 'title' : 'off');
    this.music.update(this.settings);
    this.decayFx(dt);
    this.render(dt);
  }

  private pollInput(): InputState {
    if (this.botMode && this.ui === 'play' && this.sim.mode === 'playing') {
      const b = botInput(this.sim);
      this.inputState.left = b.left;
      this.inputState.right = b.right;
      this.inputState.fire = b.fire;
      this.inputState.up = this.inputState.down = false; // autopilot flies at the default speed
      return this.inputState;
    }
    this.inputSrc.poll(this.inputState);
    return this.inputState;
  }

  private tick(): void {
    this.prevCam = this.sim.camY;
    this.prevPX = this.sim.playerX;
    const inp = this.ui === 'play' ? this.pollInput() : { left: false, right: false, fire: false };
    this.sim.step(inp);
    this.handleEvents();
    this.stepParticles();
    this.stepAudioLoops();

    if (this.ui === 'play' && this.sim.mode === 'gameover') this.endRun();
  }

  private handleActions(): void {
    const s = this.inputSrc;
    if (s.pressed('mute')) {
      this.sfx.unlock();
      this.settings.mute = !this.settings.mute;
      this.sfx.setMuted(this.settings.mute);
      this.persist();
      this.toast(this.settings.mute ? 'SOUND OFF' : 'SOUND ON');
    }
    if (s.pressed('musicMute')) {
      this.sfx.unlock();
      this.settings.musicMute = !this.settings.musicMute;
      this.persist();
      this.toast(this.settings.musicMute ? 'MUSIC OFF' : 'MUSIC ON');
    }
    const vd = s.pressed('volUp') ? 1 : s.pressed('volDown') ? -1 : 0;
    if (vd !== 0) {
      this.sfx.unlock();
      this.settings.musicVolume = stepVolume(this.settings.musicVolume, vd);
      this.persist();
      this.toast(`MUSIC VOLUME ${Math.round(this.settings.musicVolume * 100)}`);
    }
    if (s.pressed('crt')) {
      if (this.game.renderer.type !== Phaser.WEBGL) {
        this.toast('CRT NEEDS WEBGL');
      } else {
        this.settings.crt = !this.settings.crt;
        this.applyCrt();
        this.persist();
        this.toast(this.settings.crt ? 'CRT ON' : 'CRT OFF');
      }
    }
    if (s.pressed('flash')) {
      this.settings.reducedFlash = !this.settings.reducedFlash;
      this.persist();
      this.toast(this.settings.reducedFlash ? 'REDUCED FLASH ON' : 'REDUCED FLASH OFF');
    }
    const pause = s.pressed('pause');
    const start = s.pressed('start');
    if (pause) {
      if (this.ui === 'play') {
        this.ui = 'paused';
        this.uiTime = 0;
      } else if (this.ui === 'paused') {
        this.ui = 'play';
        this.acc = 0;
      }
    } else if (start) {
      this.sfx.unlock();
      if (this.ui === 'title' || (this.ui === 'over' && this.uiTime > 0.7)) this.startRun();
      else if (this.ui === 'paused') {
        this.ui = 'play';
        this.acc = 0;
      }
    }
  }

  private startRun(): void {
    const seed = this.fixedSeed ?? ((Math.random() * 0xffffffff) >>> 0);
    this.runSeed = seed;
    this.sim.reset(seed);
    this.sim.invulnerable = this.godMode;
    this.ui = 'play';
    this.uiTime = 0;
    this.acc = 0;
    this.prevCam = 0;
    this.prevPX = this.sim.playerX;
    this.newHi = false;
    this.shakeAmp = 0;
    this.flashA = 0;
    this.bannerT = 0;
    this.pActive.fill(0);
    for (const f of this.floats) f.life = 0;
    this.sfx.select();
    this.clearChunks();
    this.prevCam = this.sim.camY;
  }

  private endRun(): void {
    this.ui = 'over';
    this.uiTime = 0;
    const sc = this.sim.score;
    if (sc > this.settings.hi && !this.botMode && !this.godMode) {
      this.settings.hi = sc;
      this.newHi = true;
      this.persist();
    }
    this.lOverCause.setText(DEATH_TEXT[this.sim.deathCause ?? 'bank']);
    this.lOverScore.setText(`SCORE ${sc}`);
    this.lOverHi.setText(this.newHi ? `NEW HIGH SCORE!` : `HIGH SCORE ${this.settings.hi}`);
    const k = this.sim.killCounts;
    this.lOverKills.setText(`TANK ${k.tank} HELI ${k.helicopter} SHIP ${k.ship} JET ${k.jet} BRIDGE ${k.bridge}`);
    this.lOverSeed.setText(`SEED ${this.runSeed}`);
    this.layoutLabels();
  }

  // ------------------------------------------------------------ events
  private handleEvents(): void {
    const ev = this.sim.events;
    const calm = this.settings.reducedFlash;
    for (let i = 0; i < ev.length; i++) {
      const e = ev[i];
      switch (e.type) {
        case 'shoot':
          this.sfx.shoot();
          break;
        case 'enemyShoot':
          this.sfx.enemyShoot();
          break;
        case 'explode':
          this.explode(e.x, e.y, e.size);
          this.sfx.explode(e.size);
          this.addShake(FX.shake.explodeEnemy * e.size);
          this.addFlash(FX.flash.hitAlpha * e.size);
          if (e.enemy) this.floatText(e.x, e.y + 8, '+', 0);
          break;
        case 'bridgeHit':
          this.sfx.bridgeHit();
          this.addShake(FX.shake.explodeEnemy);
          break;
        case 'bridgeDestroyed':
          this.sfx.bridgeDown();
          this.addShake(FX.shake.explodeBridge);
          this.addFlash(FX.flash.bridgeAlpha);
          this.floatText(e.x, e.y + 10, `+${TUNING.scoring.bridge}`, 0);
          break;
        case 'bridgePassed':
          break;
        case 'section':
          this.sfx.section();
          {
            const bi = biomeIndexForSection(e.section - 1);
            const changed = bi !== biomeIndexForSection(e.section - 2);
            this.lBanner.setText(changed ? BIOMES.list[bi].name : `SECTION ${e.section}`);
          }
          this.bannerT = FX.hud.sectionBannerSecs;
          break;
        case 'nearMiss':
          this.sfx.nearMiss();
          this.nearT = FX.hud.nearMissLabelSecs;
          this.spark(this.sim.playerX, this.sim.playerY, 6, 0x35e0ff);
          break;
        case 'crash':
          this.crashFx(e.x, e.y);
          this.sfx.crash();
          this.shakeAmp = Math.max(this.shakeAmp, FX.shake.crash);
          this.flashA = Math.max(this.flashA, calm ? 0 : FX.flash.crashAlpha);
          break;
        case 'refuelStart':
          this.refuelStep = 0;
          this.refuelT = 0;
          break;
      }
    }
  }

  private addShake(a: number): void {
    const k = this.settings.reducedFlash ? FX.shake.reducedScale : 1;
    this.shakeAmp = Math.max(this.shakeAmp, a * k);
  }

  private addFlash(a: number): void {
    if (this.settings.reducedFlash) return;
    this.flashA = Math.max(this.flashA, a);
  }

  private stepAudioLoops(): void {
    if (this.ui !== 'play' || this.sim.mode !== 'playing') return;
    if (this.sim.refueling) {
      this.refuelT -= STEP;
      if (this.refuelT <= 0) {
        this.refuelT = 0.07;
        this.sfx.refuel(this.refuelStep++);
      }
    }
    if (this.sim.fuel < TUNING.fuel.lowThreshold && !this.sim.refueling) {
      this.lowFuelT -= STEP;
      if (this.lowFuelT <= 0) {
        this.lowFuelT = FX.hud.lowFuelBeepSecs;
        this.sfx.lowFuel();
      }
    }
  }

  // ------------------------------------------------------------ particles
  private emit(x: number, y: number, vx: number, vy: number, life: number, col: number, size: number): void {
    const i = this.pCursor;
    this.pCursor = (this.pCursor + 1) % this.pn;
    this.pActive[i] = 1;
    this.pX[i] = x;
    this.pY[i] = y;
    this.pVX[i] = vx;
    this.pVY[i] = vy;
    this.pLife[i] = life;
    this.pMax[i] = life;
    this.pCol[i] = col;
    this.pSize[i] = size;
  }

  private explode(x: number, y: number, size: number): void {
    const n = Math.round(FX.particles.perExplosion * size);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = (20 + Math.random() * 70) * (0.6 + size * 0.5);
      this.emit(
        x,
        y,
        Math.cos(a) * s,
        Math.sin(a) * s,
        0.3 + Math.random() * 0.45,
        EXPLODE_COLORS[(Math.random() * EXPLODE_COLORS.length) | 0],
        Math.random() < 0.3 ? 2 : 1,
      );
    }
  }

  private crashFx(x: number, y: number): void {
    const n = FX.particles.crashCount;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 20 + Math.random() * 120;
      this.emit(
        x,
        y,
        Math.cos(a) * s,
        Math.sin(a) * s,
        0.5 + Math.random() * 0.8,
        EXPLODE_COLORS[(Math.random() * EXPLODE_COLORS.length) | 0],
        Math.random() < 0.4 ? 2 : 1,
      );
    }
  }

  private spark(x: number, y: number, n: number, col: number): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.emit(x, y, Math.cos(a) * 40, Math.sin(a) * 40, 0.25, col, 1);
    }
  }

  private stepParticles(): void {
    for (let i = 0; i < this.pn; i++) {
      if (!this.pActive[i]) continue;
      this.pLife[i] -= STEP;
      if (this.pLife[i] <= 0) {
        this.pActive[i] = 0;
        continue;
      }
      this.pX[i] += this.pVX[i] * STEP;
      this.pY[i] += this.pVY[i] * STEP;
      this.pVX[i] *= 0.96;
      this.pVY[i] *= 0.96;
    }
    for (const f of this.floats) if (f.life > 0) f.life -= STEP;
  }

  private floatText(x: number, y: number, text: string, _i: number): void {
    if (text === '+') return; // enemy score pops are drawn from the explosion itself
    for (const f of this.floats) {
      if (f.life <= 0) {
        f.life = FX.hud.floatSecs;
        f.x = x;
        f.y = y;
        f.label.setText(text);
        return;
      }
    }
  }

  private decayFx(dt: number): void {
    this.shakeAmp = Math.max(0, this.shakeAmp - FX.shake.decay * dt);
    this.flashA = Math.max(0, this.flashA - FX.flash.decay * dt);
    if (this.bannerT > 0) this.bannerT -= dt;
    if (this.toastT > 0) this.toastT -= dt;
    if (this.nearT > 0) this.nearT -= dt;
  }

  // ------------------------------------------------------------ chunks
  private clearChunks(): void {
    for (const [idx, img] of this.chunkImgs) {
      img.destroy();
      this.textures.remove(`chunk${idx}`);
    }
    this.chunkImgs.clear();
  }

  private makeChunkImage(ci: number): Phaser.GameObjects.Image | undefined {
    const chunk = this.sim.gen.chunks.get(ci);
    if (!chunk) return undefined;
    const key = `chunk${ci}`;
    if (!this.textures.exists(key)) this.textures.addCanvas(key, makeChunkCanvas(chunk));
    const img = this.add.image(0, -CHUNK_H * 2, key).setOrigin(0, 0);
    this.world.addAt(img, 0);
    this.chunkImgs.set(ci, img);
    return img;
  }

  private syncChunks(cam: number): void {
    const lo = Math.floor(cam / CHUNK_H);
    const hi = Math.floor((cam + VIEW_H) / CHUNK_H);
    // Visible chunks are mandatory; chunks just ahead are prebuilt one per frame
    // so the texture upload never lands in the frame that first shows them.
    let built = 0;
    for (let ci = lo; ci <= hi + 2; ci++) {
      let img = this.chunkImgs.get(ci);
      if (!img) {
        if (ci > hi && built > 0) continue;
        img = this.makeChunkImage(ci);
        if (!img) continue;
        if (ci > hi) built++;
      }
      img.setY(Math.round(VIEW_H - ((ci + 1) * CHUNK_H - cam)));
    }
    for (const [ci, img] of this.chunkImgs) {
      if (ci < lo - 1 || ci > hi + 3) {
        img.destroy();
        this.textures.remove(`chunk${ci}`);
        this.chunkImgs.delete(ci);
      }
    }
  }

  /** Water follows the biome of the chunks on screen; the next biome's water is revealed above the boundary. */
  private syncWater(cam: number): void {
    const lo = Math.floor(cam / CHUNK_H);
    const hi = Math.floor((cam + VIEW_H) / CHUNK_H);
    const gen = this.sim.gen;
    const first = gen.chunks.get(lo);
    const b0 = first ? first.biome : this.waterBiome;
    let nextBiome = -1;
    let boundary = 0;
    for (let ci = lo + 1; ci <= hi; ci++) {
      const c = gen.chunks.get(ci);
      if (c && c.biome !== b0) {
        nextBiome = c.biome;
        boundary = VIEW_H - (ci * CHUNK_H - cam);
        break;
      }
    }
    if (b0 !== this.waterBiome) {
      this.waterBiome = b0;
      this.water.setTexture(waterKey(b0));
    }
    if (nextBiome < 0) {
      this.water2.setVisible(false);
      return;
    }
    if (nextBiome !== this.water2Biome) {
      this.water2Biome = nextBiome;
      this.water2.setTexture(waterKey(nextBiome));
    }
    const h = Math.max(0, Math.min(VIEW_H, Math.round(boundary)));
    this.water2.setSize(VIEW_W, h);
    this.water2.tilePositionY = this.water.tilePositionY;
    this.water2.tilePositionX = this.water.tilePositionX;
    this.water2.setVisible(h > 0);
  }

  // ------------------------------------------------------------ render
  private render(_dt: number): void {
    const sim = this.sim;
    const smooth = (this.ui === 'play' && sim.mode === 'playing') || this.ui === 'title';
    const alpha = smooth ? Math.min(1, this.acc / STEP) : 1;
    const cam = this.prevCam + (sim.camY - this.prevCam) * alpha;
    const px = this.prevPX + (sim.playerX - this.prevPX) * alpha;
    const R = Math.round;

    // screen shake offsets the world layer only (HUD stays put)
    if (this.shakeAmp > 0.05) {
      this.world.setPosition(R((Math.random() * 2 - 1) * this.shakeAmp), R((Math.random() * 2 - 1) * this.shakeAmp));
    } else this.world.setPosition(0, 0);

    this.water.tilePositionY = -R(cam);
    this.water.tilePositionX = R(sim.time * 5);
    this.syncWater(cam);
    this.syncChunks(cam);

    // depots
    for (let i = 0; i < sim.depots.length; i++) {
      const d = sim.depots[i];
      const img = this.depotImgs[i];
      if (d.active) {
        img.setVisible(true).setPosition(R(d.x), R(VIEW_H - (d.y - cam)));
      } else img.setVisible(false);
    }

    // bridges
    const bg = this.bridgeGfx;
    bg.clear();
    for (const br of sim.bridges) {
      if (!br.active) continue;
      const top = R(VIEW_H - (br.y + br.h - cam));
      if (top > VIEW_H || top + br.h < 0) continue;
      const h = br.h;
      for (let i = 0; i < br.segCount; i++) {
        if (!br.segAlive[i]) continue;
        const x0 = R(br.segStart[i]);
        const w = R(br.segEnd[i]) - x0;
        const flash = br.hitFlash > 0;
        bg.fillStyle(flash ? 0xffffff : 0x2b3340, 1).fillRect(x0, top, w, h);
        bg.fillStyle(flash ? 0xffffff : 0x5a6577, 1).fillRect(x0, top + 2, w - 1, h - 4);
        bg.fillStyle(flash ? 0xffffff : 0x8a97a8, 1).fillRect(x0, top + 2, w - 1, 1);
        bg.fillStyle(i % 2 === 0 ? 0xff3d57 : 0xffd166, 1).fillRect(x0 + (w >> 1) - 1, top + 1, 2, 1);
        bg.fillStyle(0x10161b, 1).fillRect(x0 + w - 1, top, 1, h);
      }
    }

    // enemies
    const heliFrame = (R(sim.time * 16) & 1) === 0 ? 'heli0' : 'heli1';
    for (let i = 0; i < sim.enemies.length; i++) {
      const e = sim.enemies[i];
      const img = this.enemyImgs[i];
      if (!e.active) {
        img.setVisible(false);
        continue;
      }
      const key = e.kind === 'tank' ? 'tank' : e.kind === 'helicopter' ? heliFrame : e.kind === 'ship' ? 'ship' : 'ejet';
      img.setVisible(true).setTexture(key).setPosition(R(e.x), R(VIEW_H - (e.y - cam)));
    }

    // player
    const alive = sim.mode === 'playing' && this.ui !== 'title';
    this.jet.setVisible(alive).setPosition(R(px), PLAYER_SCREEN_Y);

    // dynamic fx
    const g = this.fxGfx;
    g.clear();
    for (const b of sim.bullets) {
      if (!b.active) continue;
      const sx = R(b.x);
      const sy = R(VIEW_H - (b.y - cam));
      g.fillStyle(0x35e0ff, 0.35).fillRect(sx - 1, sy - 3, 3, 7);
      g.fillStyle(0xffffff, 1).fillRect(sx, sy - 3, 1, 6);
    }
    for (const b of sim.enemyBullets) {
      if (!b.active) continue;
      const sx = R(b.x);
      const sy = R(VIEW_H - (b.y - cam));
      g.fillStyle(0xff8a3d, 0.5).fillRect(sx - 2, sy - 2, 5, 5);
      g.fillStyle(0xffd166, 1).fillRect(sx - 1, sy - 1, 3, 3);
      g.fillStyle(0xffffff, 1).fillRect(sx, sy, 1, 1);
    }
    if (alive) {
      // engine flame flicker
      const fl = (R(sim.time * 30) & 1) === 0 ? 3 : 2;
      g.fillStyle(0xffd166, 1).fillRect(R(px), PLAYER_SCREEN_Y + 6, 1, fl);
      g.fillStyle(0xff3d81, 0.8).fillRect(R(px) - 1, PLAYER_SCREEN_Y + 6, 3, 1);
    }
    for (let i = 0; i < this.pn; i++) {
      if (!this.pActive[i]) continue;
      const t = this.pLife[i] / this.pMax[i];
      g.fillStyle(this.pCol[i], t > 0.25 ? 1 : t * 4);
      const s = this.pSize[i];
      g.fillRect(R(this.pX[i]), R(VIEW_H - (this.pY[i] - cam)), s, s);
    }
    for (const f of this.floats) {
      const on = f.life > 0;
      f.label.setVisible(on);
      if (on) {
        const rise = (1 - f.life / FX.hud.floatSecs) * 14;
        f.label.setPos(R(f.x - f.label.width / 2), R(VIEW_H - (f.y - cam) - rise), 'left');
      }
    }

    this.renderHud();
    this.flashRect.setFillStyle(0xffffff, Math.min(1, this.flashA));
  }

  // ------------------------------------------------------------ hud
  /** Prompt and help text only move when the UI state changes. */
  private syncOverlayLayout(): void {
    if (this.ui === this.layoutUi) return;
    this.layoutUi = this.ui;
    const cx = VIEW_W / 2;
    if (this.ui === 'title') {
      this.lPrompt.setText('PRESS ENTER OR SPACE TO START').setPos(cx, 176, 'center');
      for (let i = 0; i < this.lHelp.length; i++) this.lHelp[i].setPos(cx, 98 + i * 11, 'center');
    } else if (this.ui === 'over') {
      this.lPrompt.setText('PRESS ENTER OR SPACE TO RESTART').setPos(cx, 176, 'center');
    } else if (this.ui === 'paused') {
      this.lPrompt.setText('PRESS P TO RESUME').setPos(cx, 150, 'center');
      for (let i = 0; i < this.lHelp.length; i++) this.lHelp[i].setPos(cx, 112 + i * 10, 'center');
    }
  }

  private renderHud(): void {
    const sim = this.sim;
    const h = this.hudGfx;
    h.clear();
    const playing = this.ui === 'play' || this.ui === 'paused' || this.ui === 'over';
    const title = this.ui === 'title';

    // top + bottom bars
    h.fillStyle(0x020a12, 0.62).fillRect(0, 0, VIEW_W, 13);
    h.fillStyle(0x020a12, 0.62).fillRect(0, VIEW_H - 18, VIEW_W, 18);
    h.fillStyle(0x35e0ff, 0.5).fillRect(0, 13, VIEW_W, 1);
    h.fillStyle(0x35e0ff, 0.5).fillRect(0, VIEW_H - 19, VIEW_W, 1);

    const sc = playing ? sim.score : 0;
    if (sc !== this.hudScore) {
      this.hudScore = sc;
      this.lScore.setText(`SCORE ${String(sc).padStart(6, '0')}`);
    }
    const hiShown = this.settings.hi;
    if (hiShown !== this.hudHi) {
      this.hudHi = hiShown;
      this.lHi.setText(`HI ${String(hiShown).padStart(6, '0')}`);
    }
    // Speed indicator: percent of the default speed, shown while a run is on screen.
    const spd = playing ? Math.round(sim.throttle * 100) : -1;
    if (spd !== this.hudSpeed) {
      this.hudSpeed = spd;
      this.lSpeed.setText(spd >= 0 ? `SPEED ${spd}%` : '');
    }
    const sec = playing ? sim.section : 0;
    if (sec !== this.hudSec) {
      this.hudSec = sec;
      this.lSec.setText(sec > 0 ? `SECTION ${sec}` : '');
    }
    this.lFps.setVisible(this.showFps);
    if (this.showFps) this.lFps.setText(`FPS ${Math.round(this.game.loop.actualFps)}`);

    // fuel gauge
    const bx = 62;
    const bw = 262;
    const by = 203;
    const bh = 8;
    const frac = playing ? Math.max(0, Math.min(1, sim.fuel / TUNING.fuel.max)) : 1;
    const low = playing && sim.fuel < TUNING.fuel.lowThreshold;
    const blinkOn = this.settings.reducedFlash || (Math.floor(this.uiTime * 6) & 1) === 0;
    h.fillStyle(0x10222f, 1).fillRect(bx - 1, by - 1, bw + 2, bh + 2);
    h.fillStyle(0x000814, 1).fillRect(bx, by, bw, bh);
    const col = frac > 0.5 ? 0x5dff9a : frac > 0.25 ? 0xffd166 : 0xff3d57;
    if (!low || blinkOn) h.fillStyle(col, 1).fillRect(bx, by, Math.round(bw * frac), bh);
    h.fillStyle(0xffffff, 0.25).fillRect(bx, by, Math.round(bw * frac), 1);
    for (let i = 1; i < 4; i++) h.fillStyle(0x000814, 1).fillRect(bx + Math.round((bw * i) / 4), by, 1, bh);
    if (sim.refueling) h.fillStyle(0xffffff, 0.4).fillRect(bx, by, Math.round(bw * frac), bh);

    // near-miss and banner
    this.lBanner.setVisible(this.bannerT > 0 && this.ui === 'play');

    // overlays
    const showTitle = title;
    const showOver = this.ui === 'over';
    const showPause = this.ui === 'paused';
    if (showTitle) h.fillStyle(0x020a12, 0.55).fillRect(0, 0, VIEW_W, VIEW_H);
    else if (showOver) h.fillStyle(0x020a12, Math.min(0.7, this.uiTime * 1.2)).fillRect(0, 0, VIEW_W, VIEW_H);
    else if (showPause) h.fillStyle(0x020a12, 0.6).fillRect(0, 0, VIEW_W, VIEW_H);
    this.syncOverlayLayout();

    this.lTitle.setVisible(showTitle);
    this.lSub.setVisible(showTitle);
    for (const l of this.lHelp) l.setVisible(showTitle || showPause);
    this.lPaused.setVisible(showPause);
    const overOn = showOver && this.uiTime > 0.15;
    for (let i = 0; i < this.overLabels.length; i++) this.overLabels[i].setVisible(overOn);

    const blink = this.settings.reducedFlash || (Math.floor(this.uiTime * 2.4) & 1) === 0;
    const promptOn = (showTitle || (showOver && this.uiTime > 0.7) || showPause) && blink;
    this.lPrompt.setVisible(promptOn);

    if (showTitle) {
      h.fillStyle(0x35e0ff, 0.8).fillRect(40, 62, VIEW_W - 80, 1);
      h.fillStyle(0xff3d81, 0.8).fillRect(60, 86, VIEW_W - 120, 1);
    }
    this.lToast.setVisible(this.toastT > 0);

    // low-fuel warning text and near miss
    if (this.nearT > 0 && this.ui === 'play') {
      this.lToast.setText('CLOSE CALL!');
      this.lToast.setVisible(true);
    }
  }
}
