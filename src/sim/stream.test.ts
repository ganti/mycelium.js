import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth } from './growth';
import {
  base,
  contact,
  dist,
  emptyShare,
  partnerOf,
  pileMeter,
  watch,
} from './test-utils';
import { createTransport, type TransportParams } from './transport';

// the stream (root entry, division, soft sinks), turnover on; busy runs in stream-busy.test.ts
const params: TransportParams = {
  density: 0.5,
  scale: 1,
  turnover: true,
};
const STEP = 1 / 60;
const SLOW = 30000; // ms: tests share cached runs, and the first caller pays for them
const SEEDS = [1, 2, 3];
const big = { ...base, width: 1200, height: 800 };
/** Nuclei per tube width, order-0: seeds 1.08-1.32, null (slower stream) 0.59; 0.8 sits between */
const FILL_MIN = 0.8;
/** Pairs ≥ 0.5 contact apart 0.4 s after a division: ensemble 0.979–0.989, misses + 15 %. */
const APART_MIN = 0.975;
/** Grows a fresh network with the transport running, to done, then `after` seconds more. */
function life(seed: number, extra: Partial<TransportParams> = {}) {
  const g = createGrowth(big, createRandom(seed));
  const tr = createTransport(
    g,
    { ...params, ...extra },
    createRandom(seed ^ 0x9e3779b9),
  );
  return { g, tr };
}

// the steady run: grow to done, then 40 s (trunk fill and piles at 30 s, count band, divisions)
type Steady = {
  occ: number; // nuclei on order-0 hyphae at done + 30 s
  tubes: number; // Σ segLen / segWidth over order-0 hyphae
  gaps: number[]; // gaps between neighbours along order-0 hyphae, in widths
  lo: number;
  hi: number;
  divisions: number;
  splitOut: number;
  splitJump: number; // largest per-step change of split, by uid
  velBad: number; // dividing steps where vel changed faster than the easing allows
  apart: number[]; // pair distance 0.4 s after a split, in contacts
  share: number[]; // runner share of the regulars, every 2 s from done + 20 s
  empty: number[]; // emptyShare, the same samples
};
const steadyCache: Steady[] = [];
const pile = pileMeter();
function steady(seed: number): Steady {
  if (steadyCache[seed]) return steadyCache[seed];
  const { g, tr } = life(seed);
  let done = -1;
  const out: Steady = {
    occ: 0,
    tubes: 0,
    gaps: [],
    lo: Infinity,
    hi: 0,
    divisions: 0,
    splitOut: 0,
    splitJump: 0,
    velBad: 0,
    apart: [],
    share: [],
    empty: [],
  };
  // per uid: step last seen, its split and vel then
  const seen = new Int32Array(1 << 20).fill(-2);
  const lastSplit = new Float32Array(1 << 20);
  const lastVel = new Float32Array(1 << 20);
  const pairs: { a: number; b: number; at: number }[] = [];
  const idx = new Map<number, number>();
  watch(g, tr, 60 * 300, (k, born) => {
    if (done < 0 && g.done) done = k;
    for (let i = 0; i < tr.count; i++) {
      if (!(tr.split[i] >= 0 && tr.split[i] <= 1)) out.splitOut++;
      const u = tr.uid[i];
      if (seen[u] === k - 1 && (tr.split[i] > 0 || lastSplit[u] > 0)) {
        out.splitJump = Math.max(
          out.splitJump,
          Math.abs(tr.split[i] - lastSplit[u]),
        );
        // the easing test's bound: at most |target − vel| · dt/τ, target 0 or speed
        const k1 = STEP / 0.4;
        const to = Math.max(Math.abs(lastVel[u]), tr.speed[i]);
        if (
          Math.abs(tr.vel[i] - lastVel[u]) >
          to * k1 + 1e-6 * Math.max(1, to) // float32 rounding
        )
          out.velBad++;
      }
      seen[u] = k;
      lastSplit[u] = tr.split[i];
      lastVel[u] = tr.vel[i];
    }
    if (done < 0) return;
    for (const i of born) {
      const j = partnerOf(g, tr, i);
      if (j >= 0) {
        out.divisions++;
        pairs.push({ a: tr.uid[i], b: tr.uid[j], at: k });
      }
    }
    if (pairs.length > 0 && pairs[0].at + 24 <= k) {
      idx.clear();
      for (let i = 0; i < tr.count; i++) idx.set(tr.uid[i], i);
      while (pairs.length > 0 && pairs[0].at + 24 <= k) {
        const p = pairs.shift() as { a: number; b: number };
        const a = idx.get(p.a);
        const b = idx.get(p.b);
        if (a !== undefined && b !== undefined)
          out.apart.push(dist(tr, a, b) / contact(tr, a, b));
      }
    }
    if (k >= done + 600) {
      const r = tr.count / tr.baseCount;
      out.lo = Math.min(out.lo, r);
      out.hi = Math.max(out.hi, r);
    }
    if (k >= done + 1200 && (k - done) % 120 === 0) {
      let r = 0;
      for (let i = 0; i < tr.regulars(); i++) if (tr.kind[i] === 1) r++;
      out.share.push(r / tr.regulars());
      out.empty.push(emptyShare(g, tr));
    }
    // piles: pooled over 5 snapshots, every 5 s from done + 20 s to done + 40 s
    if (k >= done + 1200 && (k - done) % 300 === 0) pile.add(g, tr);
    if (k === done + 1800) {
      const along: number[][] = [];
      for (let s = 0; s < g.segA.length; s++)
        if (g.hyphaParentSeg[g.segHypha[s]] < 0)
          out.tubes += g.segLen[s] / g.segWidth[s];
      for (let i = 0; i < tr.count; i++) {
        const s = tr.seg[i];
        const h = g.segHypha[s];
        if (g.hyphaParentSeg[h] >= 0) continue;
        out.occ++;
        along[h] ??= [];
        along[h].push(g.segPos[s] - (1 - tr.t[i]) * g.segLen[s], g.segWidth[s]);
      }
      for (const a of along) {
        if (!a) continue;
        const v: [number, number][] = [];
        for (let q = 0; q < a.length; q += 2) v.push([a[q], a[q + 1]]);
        v.sort((x, y) => x[0] - y[0]);
        for (let q = 1; q < v.length; q++)
          out.gaps.push((v[q][0] - v[q - 1][0]) / v[q][1]);
      }
    }
    return k < done + 2400;
  });
  steadyCache[seed] = out;
  return out;
}
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

describe('stream', () => {
  it(
    'the stream fills the trunk',
    () => {
      let occ = 0;
      let tubes = 0;
      const gaps: number[] = [];
      for (const seed of SEEDS) {
        const st = steady(seed);
        occ += st.occ;
        tubes += st.tubes;
        gaps.push(...st.gaps);
      }
      expect(occ / tubes).toBeGreaterThanOrEqual(FILL_MIN);
      expect(median(gaps)).toBeLessThanOrEqual(2);
    },
    SLOW,
  );

  it(
    'the count holds near the target',
    () => {
      for (const seed of SEEDS) {
        const st = steady(seed);
        expect(st.lo).toBeGreaterThanOrEqual(0.85);
        expect(st.hi).toBeLessThanOrEqual(1.05);
      }
    },
    SLOW,
  );

  it(
    'division is visible and bounded',
    () => {
      for (const seed of SEEDS) {
        const st = steady(seed);
        expect(st.divisions).toBeGreaterThan(0);
        expect(st.splitOut).toBe(0);
        // no jump: the stretch rises over 0.1 s, the trailing half eases to a halt
        expect(st.splitJump).toBeLessThanOrEqual(STEP / 0.1 + 1e-6);
        expect(st.velBad).toBe(0);
        expect(st.apart.length).toBeGreaterThan(0);
        // a few pairs turn back toward each other (a dead end, a reversal): see APART_MIN
        const far = st.apart.filter((d) => d >= 0.5).length / st.apart.length;
        expect(far).toBeGreaterThanOrEqual(APART_MIN);
      }
    },
    SLOW,
  );

  it(
    'the conveyor holds its runner share and full tubes at canvas scale',
    () => {
      // ensemble: runner share 0.225-0.275, empty <= 0.0239 (+ 15 % = 0.028); ungated 0.38-0.42
      const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
      for (const seed of SEEDS) {
        const st = steady(seed);
        for (const v of st.share) expect(v).toBeLessThanOrEqual(0.28); // RUNNER_SHARE + 0.05
        expect(mean(st.empty), `seed ${seed}`).toBeLessThanOrEqual(0.028);
      }
    },
    SLOW,
  );

  it(
    'pooled piles stay within the recalibrated bounds with turnover on',
    () => {
      for (const seed of SEEDS) steady(seed);
      // ensemble worst 9.57 / 13.29, + 15 % = 11.0 / 15.3; null (turnover off) from 12.88 / 16.40;
      // k = 1 piles in every snapshot, so don't tighten toward 7.5 / 10.6
      expect(pile.ratio()).toBeLessThanOrEqual(11.0);
      expect(pile.maxRatio()).toBeLessThanOrEqual(15.3);
    },
    SLOW,
  );
});

describe('fill-in', () => {
  it('an unprimed grown network fills to its target within 10 s', () => {
    const g = createGrowth(big, createRandom(1));
    for (let i = 0; i < 60 * 300 && !g.done; i++) g.step(STEP);
    const tr = createTransport(
      g,
      { ...params, prime: false },
      createRandom(1 ^ 0x9e3779b9),
    );
    tr.step(STEP);
    expect(tr.count).toBeLessThan(0.1 * tr.baseCount);
    for (let i = 0; i < 60 * 10; i++) tr.step(STEP);
    expect(tr.count).toBeGreaterThanOrEqual(0.9 * tr.baseCount);
  });
});
