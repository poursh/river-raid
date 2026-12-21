// All art is original and generated in code: sprites from tiny ASCII maps, the
// pixel font from 5x7 bitmaps, terrain from the generator's row data.

import Phaser from 'phaser';
import { BIOMES, CHUNK_H, VIEW_W } from './config';
import type { Chunk } from './river/generator';
import { hash32 } from './rng';

// ---------------------------------------------------------------- palette
export const PAL = {
  water: '#08324a',
  waterHi: '#0f5a7a',
  cyan: 0x35e0ff,
  white: 0xffffff,
  magenta: 0xff3d81,
  yellow: 0xffd166,
  orange: 0xff8a3d,
  red: 0xff3d57,
  green: 0x5dff9a,
  dim: 0x7aa7c7,
  dark: 0x04121c,
} as const;

export function waterKey(biome: number): string {
  return `water${biome}`;
}

// ---------------------------------------------------------------- font
const GLYPHS: Record<string, string> = {
  A: '01110,10001,10001,11111,10001,10001,10001',
  B: '11110,10001,10001,11110,10001,10001,11110',
  C: '01110,10001,10000,10000,10000,10001,01110',
  D: '11110,10001,10001,10001,10001,10001,11110',
  E: '11111,10000,10000,11110,10000,10000,11111',
  F: '11111,10000,10000,11110,10000,10000,10000',
  G: '01110,10001,10000,10111,10001,10001,01111',
  H: '10001,10001,10001,11111,10001,10001,10001',
  I: '01110,00100,00100,00100,00100,00100,01110',
  J: '00111,00010,00010,00010,00010,10010,01100',
  K: '10001,10010,10100,11000,10100,10010,10001',
  L: '10000,10000,10000,10000,10000,10000,11111',
  M: '10001,11011,10101,10101,10001,10001,10001',
  N: '10001,11001,10101,10011,10001,10001,10001',
  O: '01110,10001,10001,10001,10001,10001,01110',
  P: '11110,10001,10001,11110,10000,10000,10000',
  Q: '01110,10001,10001,10001,10101,10010,01101',
  R: '11110,10001,10001,11110,10100,10010,10001',
  S: '01111,10000,10000,01110,00001,00001,11110',
  T: '11111,00100,00100,00100,00100,00100,00100',
  U: '10001,10001,10001,10001,10001,10001,01110',
  V: '10001,10001,10001,10001,10001,01010,00100',
  W: '10001,10001,10001,10101,10101,11011,10001',
  X: '10001,10001,01010,00100,01010,10001,10001',
  Y: '10001,10001,01010,00100,00100,00100,00100',
  Z: '11111,00001,00010,00100,01000,10000,11111',
  '0': '01110,10001,10011,10101,11001,10001,01110',
  '1': '00100,01100,00100,00100,00100,00100,01110',
  '2': '01110,10001,00001,00010,00100,01000,11111',
  '3': '11110,00001,00001,01110,00001,00001,11110',
  '4': '00010,00110,01010,10010,11111,00010,00010',
  '5': '11111,10000,11110,00001,00001,10001,01110',
  '6': '00110,01000,10000,11110,10001,10001,01110',
  '7': '11111,00001,00010,00100,01000,01000,01000',
  '8': '01110,10001,10001,01110,10001,10001,01110',
  '9': '01110,10001,10001,01111,00001,00010,01100',
  '.': '00000,00000,00000,00000,00000,00110,00110',
  ',': '00000,00000,00000,00000,00110,00100,01000',
  ':': '00000,00110,00110,00000,00110,00110,00000',
  '-': '00000,00000,00000,11111,00000,00000,00000',
  '+': '00000,00100,00100,11111,00100,00100,00000',
  '!': '00100,00100,00100,00100,00100,00000,00100',
  '?': '01110,10001,00001,00110,00100,00000,00100',
  '/': '00001,00001,00010,00100,01000,10000,10000',
  '%': '11001,11010,00010,00100,01000,01011,10011',
  "'": '00100,00100,01000,00000,00000,00000,00000',
  '(': '00010,00100,01000,01000,01000,00100,00010',
  ')': '01000,00100,00010,00010,00010,00100,01000',
  '<': '00010,00100,01000,10000,01000,00100,00010',
  '>': '01000,00100,00010,00001,00010,00100,01000',
  '=': '00000,00000,11111,00000,11111,00000,00000',
};

export const FONT_W = 6;
export const FONT_H = 8;
const FONT_FIRST = 32;
const FONT_COUNT = 96;

function buildFont(scene: Phaser.Scene): void {
  const cols = 16;
  const rows = Math.ceil(FONT_COUNT / cols);
  const c = document.createElement('canvas');
  c.width = cols * FONT_W;
  c.height = rows * FONT_H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  for (const [ch, def] of Object.entries(GLYPHS)) {
    const idx = ch.charCodeAt(0) - FONT_FIRST;
    const ox = (idx % cols) * FONT_W;
    const oy = Math.floor(idx / cols) * FONT_H;
    const lines = def.split(',');
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) if (lines[y][x] === '1') g.fillRect(ox + x, oy + y, 1, 1);
  }
  const tex = scene.textures.addCanvas('font', c)!;
  for (let i = 0; i < FONT_COUNT; i++) {
    tex.add(i, 0, (i % cols) * FONT_W, Math.floor(i / cols) * FONT_H, FONT_W, FONT_H);
  }
}

export function glyphFrame(ch: string): number {
  let code = ch.charCodeAt(0);
  if (code >= 97 && code <= 122) code -= 32; // upper-case only
  const i = code - FONT_FIRST;
  return i >= 0 && i < FONT_COUNT ? i : 0;
}

// ---------------------------------------------------------------- sprites
type Palette = Record<string, string>;

function sprite(scene: Phaser.Scene, key: string, rows: string[], pal: Palette): void {
  const w = rows[0].length;
  for (const r of rows) {
    if (r.length !== w) throw new Error(`sprite ${key}: ragged row "${r}" (${r.length} != ${w})`);
  }
  const c = document.createElement('canvas');
  c.width = w;
  c.height = rows.length;
  const g = c.getContext('2d')!;
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      if (ch === '.' || !pal[ch]) continue;
      g.fillStyle = pal[ch];
      g.fillRect(x, y, 1, 1);
    }
  }
  scene.textures.addCanvas(key, c);
}

function buildSprites(scene: Phaser.Scene): void {
  // Player jet, nose up. 9x11.
  sprite(
    scene,
    'jet',
    [
      '....1....',
      '....1....',
      '...121...',
      '...121...',
      '..32123..',
      '.3321233.',
      '333212333',
      '3.3.2.3.3',
      '..3.2.3..',
      '..4.3.4..',
      '....4....',
    ],
    { '1': '#f2fbff', '2': '#35e0ff', '3': '#1d7fb8', '4': '#ff3d81' },
  );

  // Tank, barrel pointing down (toward the jet). 15x10.
  sprite(
    scene,
    'tank',
    [
      'kkkkkkkkkkkkkkk',
      'kababababababak',
      'kabbbbbbbbbbbak',
      'kabbbcccccbbbak',
      'kabbcccdcccbbak',
      'kabbbcccccbbbak',
      'kabbbbbgbbbbbak',
      'kababababababak',
      'kkkkkkkgkkkkkkk',
      '.......g.......',
    ],
    { k: '#10161b', a: '#2d3a1f', b: '#58742f', c: '#8fb33f', d: '#d6f06a', g: '#9aa5ad' },
  );

  // Helicopter, two rotor frames. 17x9.
  const heliBody = [
    '.......mmm.......',
    '.......hhh.......',
    '.....bbbbbbb.....',
    '....bbwwwwbbb....',
    '.t..bbwwwwbbb..t.',
    '.tttbbbbbbbbbttt.',
    '.....bb...bb.....',
    '.....k.....k.....',
  ];
  const heliPal = { b: '#c24a6b', w: '#9ff0ff', h: '#e5ecf0', m: '#e5ecf0', t: '#8f2f4b', k: '#e5ecf0' };
  sprite(scene, 'heli0', ['ddddddddddddddddd', ...heliBody], { ...heliPal, d: '#e8f6ff' });
  sprite(scene, 'heli1', ['..ddd..ddd..ddd..', ...heliBody], { ...heliPal, d: '#e8f6ff' });

  // Ship, bow pointing down. 11x19.
  sprite(
    scene,
    'ship',
    [
      '...kkkkk...',
      '..ksssssk..',
      '..ksshssk..',
      '..ksssssk..',
      '.kssbbbssk.',
      '.ksbbtbbsk.',
      '.ksbbbbbsk.',
      '.kssbbbssk.',
      '.ksssssssk.',
      '.kssrrrssk.',
      '.ksssssssk.',
      '.kssrrrssk.',
      '.ksssssssk.',
      '.ksssssssk.',
      '..ksssssk..',
      '..ksssssk..',
      '...ksssk...',
      '....kwk....',
      '.....w.....',
    ],
    { k: '#101820', s: '#6b7f8f', h: '#cfe3ee', b: '#3e4f5c', t: '#ffd166', r: '#ff3d57', w: '#bdf6ff' },
  );

  // Enemy jet, nose pointing down. 13x13.
  sprite(
    scene,
    'ejet',
    [
      '......k......',
      '.....kck.....',
      '.....kck.....',
      '.....kmk.....',
      '....kmmmk....',
      '...kmmwmmk...',
      '..kmmmwmmmk..',
      '.kmmmmmmmmmk.',
      'kmmmmkmkmmmmk',
      'kmk.kmmmk.kmk',
      'k...kmmmk...k',
      '....kmmmk....',
      '....k.k.k....',
    ],
    { k: '#2a0f1f', m: '#ff3d81', c: '#ffd9e6', w: '#9ff0ff' },
  );

  // Fuel depot pad, 20x40. Tanks + pad + F markers.
  const c = document.createElement('canvas');
  c.width = 20;
  c.height = 40;
  const g = c.getContext('2d')!;
  g.fillStyle = '#10222f';
  g.fillRect(0, 0, 20, 40);
  g.fillStyle = '#1d3a4d';
  g.fillRect(1, 1, 18, 38);
  g.fillStyle = '#35e0ff';
  for (let y = 2; y < 38; y += 6) g.fillRect(0, y, 1, 3), g.fillRect(19, y, 1, 3);
  for (const [ty, th] of [
    [3, 14],
    [23, 14],
  ] as const) {
    g.fillStyle = '#7a1f2c';
    g.fillRect(3, ty, 14, th);
    g.fillStyle = '#ff3d57';
    g.fillRect(4, ty, 12, th - 1);
    g.fillStyle = '#ffffff';
    g.fillRect(4, ty + 5, 12, 3);
    g.fillStyle = '#ffd1d6';
    g.fillRect(5, ty + 1, 2, th - 3);
  }
  g.fillStyle = '#ff3d57';
  // "F" glyph on the white band
  g.fillRect(8, 8, 1, 3), g.fillRect(8, 8, 4, 1), g.fillRect(8, 9, 3, 1);
  g.fillRect(8, 28, 1, 3), g.fillRect(8, 28, 4, 1), g.fillRect(8, 29, 3, 1);
  scene.textures.addCanvas('depot', c);

  // Water tiles 64x64 with deterministic ripples, one per biome.
  for (let bi = 0; bi < BIOMES.list.length; bi++) {
    const B = BIOMES.list[bi];
    const w = document.createElement('canvas');
    w.width = 64;
    w.height = 64;
    const wg = w.getContext('2d')!;
    wg.fillStyle = B.water;
    wg.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 46; i++) {
      const h = hash32(i, 77, 3);
      const x = h & 63;
      const y = (h >>> 6) & 63;
      const len = 2 + ((h >>> 12) & 3);
      wg.fillStyle = i % 5 === 0 ? B.waterHi2 : B.waterHi;
      for (let k = 0; k < len; k++) wg.fillRect((x + k) & 63, y, 1, 1);
    }
    scene.textures.addCanvas(waterKey(bi), w);
  }

  // 1x1 white for tinted rect sprites.
  const p = document.createElement('canvas');
  p.width = 2;
  p.height = 2;
  const pg = p.getContext('2d')!;
  pg.fillStyle = '#fff';
  pg.fillRect(0, 0, 2, 2);
  scene.textures.addCanvas('px', p);
}

export function bootArt(scene: Phaser.Scene): void {
  buildFont(scene);
  buildSprites(scene);
}

// ---------------------------------------------------------------- terrain
function abgr(r: number, g: number, b: number, a = 255): number {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** Rasterize one generator chunk into a transparent-water canvas (land only). */
export function makeChunkCanvas(chunk: Chunk): HTMLCanvasElement {
  const W = VIEW_W;
  const H = CHUNK_H;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const px = new Uint32Array(img.data.buffer);
  const land = new Uint8Array(W * H);
  const { left, right, islL, islR } = chunk.rows;
  const B = BIOMES.list[chunk.biome];
  const C_FOAM = abgr(...B.foam);
  const C_RIM = abgr(...B.rim);
  const C_SHORE = abgr(...B.shore);
  const C_LAND0 = abgr(...B.land[0]);
  const C_LAND1 = abgr(...B.land[1]);
  const C_LAND2 = abgr(...B.land[2]);
  const C_TREE = abgr(...B.tree);
  const C_TREE_HI = abgr(...B.treeHi);
  const C_GLOW = abgr(B.glow[0], B.glow[1], B.glow[2], 70);
  const C_GLOW2 = abgr(B.glow[0], B.glow[1], B.glow[2], 32);

  for (let ty = 0; ty < H; ty++) {
    const r = H - 1 - ty;
    const l = left[r];
    const rt = right[r];
    const il = islL[r];
    const ir = islR[r];
    for (let x = 0; x < W; x++) {
      const isLand = x < l || x > rt || (il >= 0 && x >= il && x <= ir);
      land[ty * W + x] = isLand ? 1 : 0;
    }
  }

  const baseY = chunk.index * H;
  for (let ty = 0; ty < H; ty++) {
    const wy = baseY + (H - 1 - ty);
    for (let x = 0; x < W; x++) {
      const i = ty * W + x;
      if (!land[i]) {
        // Neon glow on water next to a shoreline.
        const a = x > 0 && land[i - 1];
        const b = x < W - 1 && land[i + 1];
        const a2 = x > 1 && land[i - 2];
        const b2 = x < W - 2 && land[i + 2];
        if (a || b) px[i] = C_GLOW;
        else if (a2 || b2) px[i] = C_GLOW2;
        continue;
      }
      // distance to water along the row, up to 4 px
      let d = 9;
      for (let k = 1; k <= 4; k++) {
        const wl = x - k < 0 || !land[i - k];
        const wr = x + k >= W || !land[i + k];
        if ((x - k >= 0 && wl) || (x + k < W && wr)) {
          d = k;
          break;
        }
      }
      const h = hash32(x, wy, 91);
      if (d === 1) px[i] = C_FOAM;
      else if (d === 2) px[i] = C_RIM;
      else if (d <= 4) px[i] = C_SHORE;
      else {
        const n = h & 15;
        px[i] = n < 9 ? C_LAND0 : n < 14 ? C_LAND1 : C_LAND2;
      }
    }
  }

  // Tree clumps deep inside land.
  for (let n = 0; n < 60; n++) {
    const h = hash32(chunk.index, n, 4242);
    const x = 2 + (h % (W - 6));
    const ty = 2 + ((h >>> 9) % (H - 5));
    let ok = true;
    for (let dy = -1; dy <= 3 && ok; dy++) {
      for (let dx = -6; dx <= 8; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= W) {
          ok = false;
          break;
        }
        const yy = ty + dy;
        if (yy < 0 || yy >= H || !land[yy * W + xx]) {
          ok = false;
          break;
        }
      }
    }
    if (!ok) continue;
    px[ty * W + x] = C_TREE;
    px[ty * W + x + 1] = C_TREE;
    px[(ty + 1) * W + x] = C_TREE;
    px[(ty + 1) * W + x + 1] = C_TREE;
    px[(ty + 2) * W + x] = C_TREE;
    px[ty * W + x] = C_TREE_HI;
  }

  g.putImageData(img, 0, 0);
  return c;
}
