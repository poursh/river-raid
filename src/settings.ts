// Persistent player settings and the local high score. Storage can throw
// (private mode, file://), so every access is guarded.

const KEY = 'riverraid.neon.v1';

export interface Settings {
  hi: number;
  /** SFX mute. */
  mute: boolean;
  musicMute: boolean;
  /** Music volume, 0..1 in steps of 0.1. */
  musicVolume: number;
  crt: boolean;
  reducedFlash: boolean;
}

const DEFAULTS: Settings = { hi: 0, mute: false, musicMute: false, musicVolume: 0.7, crt: true, reducedFlash: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<Settings>;
    return {
      hi: typeof p.hi === 'number' && p.hi >= 0 ? Math.floor(p.hi) : 0,
      mute: !!p.mute,
      musicMute: !!p.musicMute,
      musicVolume: p.musicVolume === undefined ? DEFAULTS.musicVolume : clampVolume(p.musicVolume),
      crt: p.crt === undefined ? true : !!p.crt,
      reducedFlash: !!p.reducedFlash,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

/** Clamp to 0..1 and snap to 0.1 steps. Non-numbers fall back to the default. */
export function clampVolume(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULTS.musicVolume;
  return Math.round(Math.min(1, Math.max(0, v)) * 10) / 10;
}

/** One volume step up (+1) or down (-1). */
export function stepVolume(v: number, dir: 1 | -1): number {
  return clampVolume(Math.round(v * 10) / 10 + dir * 0.1);
}

/** Effective music gain: 0 when music is muted, else volume times the master level. SFX mute is not involved. */
export function musicLevel(s: Pick<Settings, 'musicMute' | 'musicVolume'>, master: number): number {
  return s.musicMute ? 0 : clampVolume(s.musicVolume) * master;
}
