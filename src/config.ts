// All gameplay tuning lives here. Nothing in the sim hardcodes a number a
// designer would want to tweak.

export const VIEW_W = 384;
export const VIEW_H = 216;
export const CHUNK_H = 48;

export const TUNING = {
  seed: {
    defaultSeed: 1982,
  },
  scroll: {
    baseSpeed: 62, // px / s at distance 0
    maxSpeed: 94, // px / s reached at rampDistance
    rampDistance: 9000, // world px (~2.5 min of flight)
  },
  player: {
    screenY: 178, // fixed screen row of the jet's centre
    halfW: 4,
    halfH: 5,
    maxSpeed: 105, // px / s lateral top speed (was 158 instant)
    accel: 520, // px / s^2 while a direction is held
    turnAccel: 900, // px / s^2 when reversing against current velocity
    damping: 640, // px / s^2 braking when no direction is held
    minX: 12,
    maxX: VIEW_W - 12,
    fireCooldown: 0.135,
    bulletSpeed: 270, // world px / s forward
    muzzle: 8,
  },
  // Throttle: Up / Down change flight speed in flight. Multiplies the distance-ramped scroll speed.
  throttle: {
    min: 0.6, // low end (replaces PSP-4 slow mode, which was 0.65)
    default: 1, // = the PSP-4 speed; runs and the autopilot start here
    max: 1.3, // conservative; tune after playtest
    accel: 1.4, // throttle units / s^2 while Up or Down is held
    damping: 3.2, // throttle units / s^2 easing the change to a stop on release (speed holds)
    maxRate: 0.45, // throttle units / s, top rate of change
    lateralFollow: 0.5, // lateral top speed = 1 + lateralFollow * (throttle - 1), so slow is calmer, fast is snappier
    fuelExp: 2, // fuel burn per second multiplies throttle^fuelExp (2 = score per fuel is flat across speeds, so max is not free; time to empty is 1/throttle^2)
    scoreExp: 1, // distance score multiplies throttle^scoreExp
  },
  bullets: {
    pool: 24,
    halfW: 1,
    halfH: 3,
  },
  enemyBullets: {
    pool: 64,
    halfW: 2,
    halfH: 2,
    lifetime: 4.5,
    nearMissX: 11,
    nearMissY: 12,
  },
  fuel: {
    max: 100,
    start: 100,
    drainPerSec: 1.8, // ~55 s from full
    refuelPerSec: 36, // while over a depot
    lowThreshold: 25,
  },
  scoring: {
    distanceUnit: 16, // 1 point per 16 px travelled
    tank: 25,
    ship: 50,
    helicopter: 60,
    jet: 100,
    bridge: 500,
  },
  difficulty: {
    rampDistance: 9000,
    maxEnemies: 14,
  },
  enemies: {
    tank: {
      halfW: 7,
      halfH: 5,
      fireMin: 1.5,
      fireMax: 2.4,
      fireRange: 195,
      bulletSpeed: 92,
      aimError: 0.07,
    },
    helicopter: {
      halfW: 8,
      halfH: 4,
      fireMin: 1.35,
      fireMax: 2.1,
      fireRange: 175,
      bulletSpeed: 88,
      aimError: 0.1,
      hoverAmp: 26,
      hoverSpeed: 1.1,
    },
    ship: {
      halfW: 5,
      halfH: 9,
      drift: 13, // world px / s downstream
    },
    jet: {
      halfW: 6,
      halfH: 6,
      descend: 106, // world px / s toward the player
      descendRamp: 34,
      trackSpeed: 26,
    },
  },
  spawn: {
    tankBase: 0.5,
    tankRamp: 0.32,
    tankSecondAt: 0.55,
    heliBase: 0.16,
    heliRamp: 0.3,
    shipBase: 0.12,
    shipRamp: 0.26,
    shipAfterDistance: 420,
    jetBase: 0.1,
    jetRamp: 0.26,
    jetAfterDistance: 1150,
    minGapBetweenSpawns: 15,
    tankBankOffset: 8,
  },
  river: {
    chunkH: 48,
    startCenter: 192,
    startHalf: 76, // river half width, doubled from 38 / 26 / 48
    minHalf: 52,
    maxHalf: 96,
    maxTurnPerChunk: 30,
    bankMargin: 22,
    minChannel: 32, // doubled from 16
    warmupChunks: 2,
    diffDistance: 9000,
    maxAttempts: 6,
    island: {
      startChunk: 3,
      chance: 0.42,
      minHalf: 8,
      maxHalf: 14,
      minLen: 14,
      maxLen: 26,
    },
    bridge: {
      firstChunk: 8,
      spacingMin: 9,
      spacingMax: 12,
      minHalf: 56,
      maxHalf: 80,
    },
    depot: {
      firstChunk: 2,
      spacingMin: 5,
      spacingMax: 8,
    },
  },
  bridge: {
    bandHeight: 12,
    segmentWidth: 12,
    passHalfW: 3, // hitbox half-width against bridge planks (slightly forgiving)
    localRow: 20, // row in the bridge chunk where the deck starts
  },
  depot: {
    halfW: 10,
    halfH: 20,
  },
  postfx: {
    scanlineStrength: 0.22,
    glowStrength: 0.55,
    chromaStrength: 0.9,
    vignetteStrength: 0.32,
  },
  sim: {
    enemyPool: 40,
    dyingSecs: 1.15,
    bridgeHitFlash: 0.12,
    enemyHitFlash: 0.15,
    cullBehind: 32, // enemies this far below the camera are dropped
    depotCullBehind: 24,
    bridgeCullBehind: 36,
    bulletCullBehind: 24,
    bulletCullAhead: 32,
    heliEdgeMargin: 12,
    jetEdgeMargin: 10,
    depotPadX: 3, // forgiving refuel overlap
    depotPadY: 2,
    activateMargin: 8, // enemies only start moving/firing once this close to the view top
  },
  bot: {
    lookahead: 84,
    step: 3,
    minClearance: 6,
  },
} as const;

// Presentation tuning (shake, particles, feel). Kept apart from the sim tuning
// so the headless sim never reads it.
export const FX = {
  shake: {
    explodeEnemy: 1.6,
    explodeBridge: 3.2,
    crash: 6,
    decay: 14, // amplitude units / s
    reducedScale: 0.25,
  },
  flash: {
    crashAlpha: 0.55,
    bridgeAlpha: 0.28,
    hitAlpha: 0.14,
    decay: 3.2,
  },
  particles: {
    pool: 320,
    perExplosion: 22,
    crashCount: 64,
  },
  hud: {
    sectionBannerSecs: 1.7,
    floatSecs: 0.9,
    nearMissLabelSecs: 0.5,
    lowFuelBeepSecs: 0.55,
  },
  audio: {
    master: 0.5,
    maxVoices: 24,
    music: 0.6,
    musicMaxVoices: 16,
    musicLookahead: 0.15,
  },
} as const;
