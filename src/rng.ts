// Small deterministic PRNG helpers. Everything procedural flows from these so
// the same seed always rebuilds the same river.

export function hash32(a: number, b = 0, c = 0): number {
  let h = (a | 0) ^ Math.imul(b | 0, 0x9e3779b1) ^ Math.imul(c | 0, 0x85ebca6b);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

export function hash2i(x: number, y: number, seed = 0): number {
  return hash32(x | 0, y | 0, seed);
}

/** Integer in [0, 0xffffffff]. */
export function hashFloat(seed: number, index: number): number {
  return hash32(seed, index, 0x51ed27) / 4294967296;
}

/** mulberry32 stream. */
export class Rng {
  private s: number;

  constructor(seed: number) {
    this.s = (seed >>> 0) || 0x6d2b79f5;
  }

  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1 - 1e-9));
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(0, items.length - 1)];
  }
}

/** RNG stream dedicated to one chunk; independent of how many chunks were drawn before. */
export function chunkRng(seed: number, chunkIndex: number, attempt: number): Rng {
  return new Rng(hash32(seed, chunkIndex, 0x1000 + attempt));
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Random 31-bit seed for a fresh run. */
export function randomSeed(): number {
  return (Math.floor(Math.random() * 0x7fffffff) | 0) || TUNING_FALLBACK_SEED;
}

const TUNING_FALLBACK_SEED = 1982;

/** Parse a seed from a URL query value; returns null when invalid. */
export function parseSeed(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n >>> 0;
  }
  // Allow any short text seed, hashed deterministically.
  if (s.length <= 32) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  return null;
}
