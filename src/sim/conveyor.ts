import { hash01 } from '../noise';
import type { Growth } from './growth';

/**
 * Conveyor: evenly spaced slots per hypha that drift together. Slot k (absolute, never
 * wrapping) sits at `phase + (k - first)·d0` along the hypha. Flat typed arrays, one per hypha.
 */
export type Conveyor = {
  count: number; // hyphae laid out so far
  d0: Float64Array; // slot spacing (px)
  lanes: Uint8Array; // 1, 2 or 3
  len: Float64Array; // open length: hyphaLength minus the apex zone of a live tip
  phase: Float64Array; // px within [0, d0)
  u: Float64Array; // drift (px/s)
  first: Int32Array; // absolute id of the slot nearest the base
};

const APEX = 5; // tip widths closed to nuclei, as isApical
// a new hypha's first slot id: ids only fall (one per wrap), so they stay >= 0 and -1 can mean none
const FIRST = 2 ** 30;

export function createConveyor(): Conveyor {
  return {
    count: 0,
    d0: new Float64Array(0),
    lanes: new Uint8Array(0),
    len: new Float64Array(0),
    phase: new Float64Array(0),
    u: new Float64Array(0),
    first: new Int32Array(0),
  };
}

function grow(c: Conveyor, n: number): void {
  let cap = c.d0.length;
  if (n <= cap) return;
  cap = Math.max(16, cap);
  while (cap < n) cap *= 2;
  const f64 = (a: Float64Array) => {
    const b = new Float64Array(cap);
    b.set(a);
    return b;
  };
  c.d0 = f64(c.d0);
  c.len = f64(c.len);
  c.phase = f64(c.phase);
  c.u = f64(c.u);
  const l = new Uint8Array(cap);
  l.set(c.lanes);
  c.lanes = l;
  const f = new Int32Array(cap);
  f.set(c.first);
  c.first = f;
}

let sumA = new Float64Array(0);
let sumL = new Float64Array(0);
let tipPos = new Float64Array(0);
let apex = new Float64Array(0); // start of a live hypha's first apical segment (isApical)

export function layout(
  c: Conveyor,
  g: Growth,
  perArea: number,
  beadShare: number,
  scale: number,
): void {
  const H = g.hyphaLength.length;
  grow(c, H);
  if (sumA.length < H) {
    sumA = new Float64Array(c.d0.length);
    sumL = new Float64Array(c.d0.length);
    tipPos = new Float64Array(c.d0.length);
    apex = new Float64Array(c.d0.length);
  }
  sumA.fill(0, 0, H);
  sumL.fill(0, 0, H);
  tipPos.fill(-1, 0, H);
  for (let h = 0; h < H; h++) apex[h] = g.hyphaLength[h];
  for (let s = 0; s < g.segA.length; s++) {
    if (g.segDeath[s] >= 0) continue;
    const h = g.segHypha[s];
    sumA[h] += g.segWidth[s] * g.segLen[s];
    sumL[h] += g.segLen[s];
    if (g.segPos[s] > tipPos[h]) tipPos[h] = g.segPos[s];
    // per segment, as isApical: a wide base segment can be apical where the tip width is not
    if (
      g.hyphaAlive[h] &&
      g.hyphaLength[h] - g.segPos[s] < APEX * g.segWidth[s]
    )
      apex[h] = Math.min(apex[h], g.segPos[s] - g.segLen[s] - 1e-6); // off the shared node
  }
  const k = perArea * beadShare;
  for (let h = 0; h < H; h++) {
    // a dying row keeps its slots: it drains inbound until the fade ends (the caller empties it)
    if (h < c.count && g.hyphaDeath[h] >= 0) continue;
    const w = sumL[h] > 0 ? sumA[h] / sumL[h] : 0;
    const lanes = w > 12 * scale ? 3 : w > 6 * scale ? 2 : 1;
    c.lanes[h] = lanes;
    if (k > 0 && w > 0) {
      const d = (lanes * 0.85) / (k * w);
      // hysteresis: width drift must not re-space the slots on every layout
      if (h >= c.count || Math.abs(d - c.d0[h]) > 0.1 * c.d0[h]) c.d0[h] = d;
      // a dying tail (a fusion into a dying host) is closed: the row ends half a slot before it
      const end =
        tipPos[h] < g.hyphaLength[h] - 1e-6
          ? tipPos[h] - 0.5 * c.d0[h]
          : g.hyphaLength[h];
      c.len[h] = Math.max(0, Math.min(end, apex[h]));
    } else {
      c.d0[h] = 1;
      c.len[h] = 0;
    }
    if (h >= c.count) {
      const key = g.hyphaKey[h];
      c.phase[h] = hash01(key, 71) * c.d0[h];
      c.first[h] = FIRST;
    } else if (c.phase[h] >= c.d0[h]) {
      // the spacing shrank under the phase: wrap, keeping every slot id where it was
      const m = Math.floor(c.phase[h] / c.d0[h]);
      c.phase[h] -= m * c.d0[h];
      c.first[h] -= m;
    }
  }
  c.count = Math.max(c.count, H);
}

/** Follows a growth compaction: surviving hyphae's rows move down to their new ids, in order. */
export function remap(c: Conveyor, hyphaMap: ArrayLike<number>): void {
  let k = 0;
  for (let h = 0; h < c.count; h++) {
    if (hyphaMap[h] < 0) continue;
    c.d0[k] = c.d0[h];
    c.lanes[k] = c.lanes[h];
    c.len[k] = c.len[h];
    c.phase[k] = c.phase[h];
    c.u[k] = c.u[h];
    c.first[k] = c.first[h];
    k++;
  }
  c.count = k;
}

export function slotCount(c: Conveyor, h: number): number {
  if (c.len[h] <= 0) return 0;
  return Math.max(0, Math.floor((c.len[h] - c.phase[h]) / c.d0[h]) + 1);
}

export function slotPos(c: Conveyor, h: number, k: number): number {
  return c.phase[h] + (k - c.first[h]) * c.d0[h];
}

/** Drifts hypha h by dt; returns how many slots left the end (to exit those beads). */
export function advance(c: Conveyor, h: number, dt: number): number {
  const last = c.first[h] + slotCount(c, h) - 1;
  c.phase[h] += c.u[h] * dt;
  // both ways: a dying hypha drifts inbound (u < 0)
  if (c.phase[h] >= c.d0[h] || c.phase[h] < 0) {
    const m = Math.floor(c.phase[h] / c.d0[h]);
    c.phase[h] -= m * c.d0[h];
    c.first[h] -= m;
  }
  const now = c.first[h] + slotCount(c, h) - 1;
  return Math.max(0, last - now);
}

// Per-hypha segments sorted by end position (CSR), rebuilt when the segment count or the
// compaction count changes (growth and every fusion split append one). Buffers grow by doubling.
type Index = {
  segs: number;
  compactions: number;
  off: Int32Array;
  ids: Int32Array;
  at: Int32Array;
};
const indexes = new WeakMap<Growth, Index>();

const sized = (a: Int32Array, n: number) => {
  if (a.length >= n) return a;
  return new Int32Array(Math.max(n, 2 * a.length));
};

/** The per-hypha segment index of g (valid until its next segment or compaction). */
export function segIndex(g: Growth): { off: Int32Array; ids: Int32Array } {
  const S = g.segA.length;
  let ix = indexes.get(g);
  if (ix && ix.segs === S && ix.compactions === g.compactions) return ix;
  const H = g.hyphaLength.length;
  if (!ix) {
    ix = {
      segs: 0,
      compactions: 0,
      off: new Int32Array(0),
      ids: new Int32Array(0),
      at: new Int32Array(0),
    };
    indexes.set(g, ix);
  }
  ix.off = sized(ix.off, H + 1);
  ix.ids = sized(ix.ids, S);
  ix.at = sized(ix.at, H);
  const { off, ids, at } = ix;
  off.fill(0, 0, H + 1);
  for (let s = 0; s < S; s++) off[g.segHypha[s] + 1]++;
  for (let h = 0; h < H; h++) off[h + 1] += off[h];
  for (let h = 0; h < H; h++) at[h] = off[h];
  for (let s = 0; s < S; s++) ids[at[g.segHypha[s]]++] = s;
  for (let h = 0; h < H; h++)
    for (let i = off[h] + 1; i < off[h + 1]; i++) {
      const s = ids[i];
      let j = i - 1;
      while (j >= off[h] && g.segPos[ids[j]] > g.segPos[s]) {
        ids[j + 1] = ids[j];
        j--;
      }
      ids[j + 1] = s;
    }
  ix.segs = S;
  ix.compactions = g.compactions;
  return ix;
}

/** The segment of hypha h holding position pos, and t in [0, 1] along it (A to B). */
export function hyphaSegAt(
  g: Growth,
  h: number,
  pos: number,
  out: { seg: number; t: number },
  ix: { off: Int32Array; ids: Int32Array } = segIndex(g),
): void {
  const { off, ids } = ix;
  let lo = off[h];
  let hi = off[h + 1] - 1;
  if (hi < lo) {
    out.seg = -1;
    out.t = 0;
    return;
  }
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (g.segPos[ids[mid]] >= pos) hi = mid;
    else lo = mid + 1;
  }
  const s = ids[lo];
  const len = g.segLen[s];
  out.seg = s;
  out.t = len > 0 ? Math.min(1, Math.max(0, 1 - (g.segPos[s] - pos) / len)) : 0;
}
