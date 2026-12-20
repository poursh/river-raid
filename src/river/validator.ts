// River row storage + passability validation.
//
// A chunk is accepted only if, for every row, the jet (with a safety margin)
// can stay inside a contiguous water span, and that reachable set of lateral
// positions never goes empty across the chunk. This is the "no impossible
// section" invariant; the sweep tests re-run it independently from chunk 0.

import { VIEW_W } from '../config';

export const RULES = {
  minWidth: 90, // every row's river must be at least this wide (doubled from 45)
  minChannel: 32, // every island channel must be at least this wide
  maxRowStep: 2.5, // max centre shift between adjacent rows
  minSpan: 32, // widest contiguous water span per row
  bankMargin: 16,
  bridgeMinWidth: 113, // 2 * bridge.minHalf + 1
  jetHalf: 4.5, // half width used by the passability corridor
  step: 3, // px a jet centre may shift per world row
} as const;

export interface ChunkRows {
  left: Int16Array;
  right: Int16Array;
  islL: Int16Array;
  islR: Int16Array;
}

/** Reachable centre-x interval [l, r]. */
export type Interval = [number, number];

export interface ValidationResult {
  ok: boolean;
  reason: string;
  reachable: Interval[];
}

export function makeRows(n: number): ChunkRows {
  return {
    left: new Int16Array(n),
    right: new Int16Array(n),
    islL: new Int16Array(n).fill(-1),
    islR: new Int16Array(n).fill(-1),
  };
}

/** Water spans of row r written as [l0, r0, l1, r1]; returns span count (1 or 2). */
export function rowSpans(rows: ChunkRows, r: number, out: number[]): number {
  const l = rows.left[r];
  const rt = rows.right[r];
  const il = rows.islL[r];
  if (il < 0) {
    out[0] = l;
    out[1] = rt;
    return 1;
  }
  out[0] = l;
  out[1] = il - 1;
  out[2] = rows.islR[r] + 1;
  out[3] = rt;
  return 2;
}

function mergeIntervals(list: Interval[]): Interval[] {
  list.sort((a, b) => a[0] - b[0]);
  const out: Interval[] = [];
  for (const iv of list) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1] + 0.001) {
      if (iv[1] > last[1]) last[1] = iv[1];
    } else out.push([iv[0], iv[1]]);
  }
  return out;
}

export function validateChunkRows(
  rows: ChunkRows,
  rowCount: number,
  isBridge: boolean,
  prevCenter: number | null,
  prevReachable: Interval[],
): ValidationResult {
  let reachable: Interval[] = prevReachable.map((iv) => [iv[0], iv[1]] as Interval);
  let lastCenter = prevCenter;
  const span = [0, 0, 0, 0];
  const fail = (reason: string): ValidationResult => ({ ok: false, reason, reachable: [] });

  for (let r = 0; r < rowCount; r++) {
    const left = rows.left[r];
    const right = rows.right[r];
    const width = right - left + 1;

    if (left < RULES.bankMargin || right > VIEW_W - RULES.bankMargin - 1) {
      return fail(`row ${r}: bank margin`);
    }
    if (width < RULES.minWidth) return fail(`row ${r}: river too narrow (${width})`);
    if (isBridge && (left !== rows.left[0] || right !== rows.right[0])) {
      return fail(`row ${r}: bridge chunk not straight`);
    }
    if (isBridge && width < RULES.bridgeMinWidth) return fail(`row ${r}: bridge span too narrow`);

    const center = (left + right) / 2;
    if (lastCenter !== null && Math.abs(center - lastCenter) > RULES.maxRowStep) {
      return fail(`row ${r}: centre step ${Math.abs(center - lastCenter).toFixed(2)}`);
    }
    lastCenter = center;

    const n = rowSpans(rows, r, span);
    let widest = 0;
    for (let i = 0; i < n; i += 2) {
      const w = span[i + 1] - span[i] + 1;
      if (w > widest) widest = w;
    }
    if (widest < RULES.minSpan) return fail(`row ${r}: widest water span ${widest}`);

    if (rows.islL[r] >= 0) {
      const il = rows.islL[r];
      const ir = rows.islR[r];
      if (ir <= il || il <= left || ir >= right) return fail(`row ${r}: island outside river`);
      if (il - left < RULES.minChannel || right - ir < RULES.minChannel) {
        return fail(`row ${r}: island channel too narrow`);
      }
    }

    // Reachable centre positions: previous reachable set grown by the max
    // lateral step, intersected with this row's water shrunk by the jet half width.
    const next: Interval[] = [];
    for (let s = 0; s < n; s++) {
      const nl = span[s] + RULES.jetHalf;
      const nr = span[n + s] - RULES.jetHalf;
      if (nl > nr) continue;
      for (const prev of reachable) {
        const lo = Math.max(nl, prev[0] - RULES.step);
        const hi = Math.min(nr, prev[1] + RULES.step);
        if (lo <= hi) next.push([lo, hi]);
      }
    }
    if (next.length === 0) return fail(`row ${r}: corridor dead-ends`);
    reachable = mergeIntervals(next);
  }

  return { ok: true, reason: '', reachable };
}

export interface RiverViolation {
  chunk: number;
  reason: string;
}

/** Independent full-river pass over already generated chunks. */
export function analyzeRiver(gen: {
  chunks: Map<number, { rows: ChunkRows; isBridge: boolean; objects: { kind: string }[]; index: number }>;
  seed: number;
}, chunkCount: number): { violations: RiverViolation[]; corridorOk: boolean; depotGaps: number[] } {
  const violations: RiverViolation[] = [];
  let reachable: Interval[] = [[-1e9, 1e9]];
  let prevCenter: number | null = null;
  let lastDepotChunk = -1;
  const depotGaps: number[] = [];
  for (let i = 0; i < chunkCount; i++) {
    const chunk = gen.chunks.get(i);
    if (!chunk) {
      violations.push({ chunk: i, reason: 'missing chunk' });
      continue;
    }
    const res = validateChunkRows(chunk.rows, chunk.rows.left.length, chunk.isBridge, prevCenter, reachable);
    if (!res.ok) violations.push({ chunk: i, reason: res.reason });
    reachable = res.ok ? res.reachable : [[-1e9, 1e9]];
    prevCenter = (chunk.rows.left[chunk.rows.left.length - 1] + chunk.rows.right[chunk.rows.right.length - 1]) / 2;
    if (chunk.isBridge) {
      const hasBridge = chunk.objects.some((o) => o.kind === 'bridge');
      if (!hasBridge) violations.push({ chunk: i, reason: 'bridge chunk without bridge object' });
    }
    if (chunk.objects.some((o) => o.kind === 'depot')) {
      if (lastDepotChunk >= 0) depotGaps.push(i - lastDepotChunk);
      else if (i > 3) violations.push({ chunk: i, reason: `first depot too late at chunk ${i}` });
      lastDepotChunk = i;
    }
  }
  return { violations, corridorOk: violations.length === 0, depotGaps };
}
