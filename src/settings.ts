// Persistent player settings and the local high score. Storage can throw
// (private mode, file://), so every access is guarded.

const KEY = 'riverraid.neon.v1';

export interface Settings {
  hi: number;
  mute: boolean;
  crt: boolean;
  reducedFlash: boolean;
}

const DEFAULTS: Settings = { hi: 0, mute: false, crt: true, reducedFlash: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw) as Partial<Settings>;
    return {
      hi: typeof p.hi === 'number' && p.hi >= 0 ? Math.floor(p.hi) : 0,
      mute: !!p.mute,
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
