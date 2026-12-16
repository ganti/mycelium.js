import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import type { Growth } from './growth';
import { autoBursts, base, PILE_MAX, pileMeter, run } from './test-utils';
import {
  createTransport,
  type Transport,
  type TransportParams,
  VMAX,
} from './transport';

// burst riding on the wide network (own file for the sim time budget)
const params: TransportParams = {
  density: 0.2,
  scale: 1,
  turnover: false, // index-tracking tests: sinks swap-remove, division appends
};

const STEP = 1 / 60;
const RUNNERS = 0.001; // almost every nucleus a runner: index tracking holds

const grownCache: Growth[] = [];
const grown = (seed: number) => {
  grownCache[seed] ??= run(base, seed);
  return grownCache[seed];
};

const R = 1.9; // nucleus half short axis at scale 1 and size 1

/** i and j are in the same tube: one hypha, or segments sharing a node. */
function sameTube(g: Growth, a: number, b: number): boolean {
  return (
    g.segHypha[a] === g.segHypha[b] ||
    g.segA[a] === g.segA[b] ||
    g.segA[a] === g.segB[b] ||
    g.segB[a] === g.segA[b] ||
    g.segB[a] === g.segB[b]
  );
}

/** Position along the hypha of nucleus i. */
const hyphaPos = (g: Growth, tr: Transport, i: number) =>
  g.segPos[tr.seg[i]] - (1 - tr.t[i]) * g.segLen[tr.seg[i]];

/** Spec contact: j ahead of i along i's motion within 1.6·(r_i + r_j), lateral gap < r_i + r_j. */
function inContact(tr: Transport, i: number, j: number): boolean {
  const mx = Math.cos(tr.angle[i]) * tr.dir[i];
  const my = Math.sin(tr.angle[i]) * tr.dir[i];
  const dx = tr.x[j] - tr.x[i];
  const dy = tr.y[j] - tr.y[i];
  const along = dx * mx + dy * my;
  const rs = R * (tr.size[i] + tr.size[j]);
  return along > 0 && along <= 1.6 * rs && Math.abs(dx * my - dy * mx) < rs;
}

/** Depth of nucleus i, interpolated on its segment. */
const depthOf = (g: Growth, tr: Transport, i: number) => {
  const s = tr.seg[i];
  const a = g.nodeDepth[g.segA[s]];
  return a + (g.nodeDepth[g.segB[s]] - a) * tr.t[i];
};

describe('burst riding', () => {
  it('a burst packs nuclei into a travelling packet', () => {
    let before = 0;
    let after = 0;
    for (const seed of [1, 2, 3]) {
      const g = run({ ...base, width: 1200, height: 800 }, seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      tr.burst(1);
      const W = tr.frontW[0];
      const peak = (lo: number, hi: number) => {
        const bins = new Map<number, number>();
        for (let i = 0; i < tr.count; i++) {
          const d = depthOf(g, tr, i);
          if (d < lo || d > hi) continue;
          const k = Math.floor(d / W);
          bins.set(k, (bins.get(k) ?? 0) + 1);
        }
        return Math.max(0, ...bins.values());
      };
      const b = peak(0, Number.POSITIVE_INFINITY);
      for (let k = 0; k < 60; k++) tr.step(STEP);
      expect(tr.burstCount).toBe(1); // still travelling
      const D = tr.frontD[0];
      const a = peak(D - 2 * W, D + W);
      before += b;
      after += a;
    }
    // the packet smears: worst of 3 stream offsets 1.36, − 15 % = 1.18; null (no burst) 1.00
    expect(after).toBeGreaterThanOrEqual(1.18 * before);
  });

  const wideCache: Growth[] = [];
  const wide = (seed: number) => {
    wideCache[seed] ??= run({ ...base, width: 1200, height: 800 }, seed);
    return wideCache[seed];
  };
  type Ride = { r: number; big: boolean; rho: number };
  let rides: Ride[] | undefined;
  /** Regulars carried ≥ 0.3 s, k > 0.9, none in contact ahead: r = shift / (k·c·dt). */
  const rideSamples = () => {
    if (rides) return rides;
    rides = [];
    for (const seed of [1, 2, 3]) {
      const g = wide(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4, beadShare: RUNNERS }, // runners; index tracking (turnover off)
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      tr.burst(1);
      const n0 = tr.count; // regulars: indices below n0 stay put (turnover off)
      const uid0 = Array.from(tr.uid.subarray(0, n0));
      const pick = new Float64Array(n0).fill(-1);
      const on = new Uint8Array(n0); // outbound every step since pickup: still carried
      for (let k = 0; k < 90 && tr.burstCount > 0; k++) {
        const D = tr.frontD[0];
        const W = tr.frontW[0];
        const c = tr.frontC[0];
        const kb: number[] = [];
        const h0: number[] = [];
        const p0: number[] = [];
        const w0: number[] = [];
        const l0: number[] = [];
        for (let i = 0; i < n0; i++) {
          kb.push(1 - Math.abs(depthOf(g, tr, i) - D) / W);
          h0.push(g.segHypha[tr.seg[i]]);
          p0.push(hyphaPos(g, tr, i));
          w0.push(g.segWidth[tr.seg[i]]);
          l0.push(tr.lat[i]);
        }
        // candidates with a nucleus in contact ahead (queued or squeezing) are not riding freely
        const free = new Uint8Array(n0);
        for (let i = 0; i < n0; i++) {
          if (!on[i] || k * STEP - pick[i] < 0.3 || kb[i] <= 0.9) continue;
          free[i] = 1;
          for (let j = 0; j < tr.count && free[i]; j++)
            if (
              j !== i &&
              sameTube(g, tr.seg[i], tr.seg[j]) &&
              inContact(tr, i, j)
            )
              free[i] = 0;
        }
        tr.step(STEP);
        for (let i = 0; i < n0; i++) {
          expect(tr.uid[i]).toBe(uid0[i]);
          if (pick[i] < 0 && kb[i] > 0.3) {
            pick[i] = k * STEP;
            on[i] = 1;
          }
          if (tr.bound[i] !== 1) on[i] = 0;
          const h = g.segHypha[tr.seg[i]];
          if (!free[i] || tr.bound[i] !== 1 || h !== h0[i]) continue;
          const vf = Math.min(VMAX, tr.vel[i]) * (1 + 3 * kb[i]);
          rides.push({
            r: Math.abs(hyphaPos(g, tr, i) - p0[i]) / (kb[i] * c * STEP),
            big: vf > kb[i] * c,
            rho: tr.rho[i],
          });
        }
      }
    }
    return rides;
  };

  it('each nucleus rides the wave at its own speed', () => {
    const s = rideSamples();
    expect(s.length).toBeGreaterThan(50);
    // measured 36 % of 167; null (all at max(v, k·c)) 0 %; without the contact filter 61–64 %
    const slow = s.filter((x) => x.r < 0.8).length / s.length;
    // 11 % with every nucleus rolling a fast class, − 15 % = 9 %
    expect(slow).toBeGreaterThanOrEqual(0.09);
    for (const x of s) if (!x.big) expect(x.r).toBeLessThanOrEqual(1.05);
  });

  it('ride shares lie in [0.5, 1] and spread', () => {
    const rho = rideSamples().map((x) => x.rho);
    for (const v of rho) {
      expect(v).toBeGreaterThanOrEqual(0.5);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(Math.min(...rho)).toBeLessThan(0.6);
    expect(Math.max(...rho)).toBeGreaterThan(0.9);
  });

  it('carried distance at release lies in [W, 2W] and spreads', () => {
    // a regular is released at its carry cap U(1, 2)·W (drawn at pickup), or earlier once the
    // front has passed (k ≤ 0.3). Measured from outside: the path travelled from pickup until it
    // turns back (recoil), for turns while the front still covers it (k > 0.5)
    const d: number[] = [];
    for (const seed of [1, 2, 3]) {
      const g = wide(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4, beadShare: RUNNERS }, // runners; index tracking (turnover off)
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      tr.burst(1);
      const n0 = tr.count; // regulars: indices below n0 stay put (turnover off)
      const W = tr.frontW[0];
      const dist = new Float64Array(n0).fill(-1); // −1: not picked up yet; −2: done
      const lx = new Float64Array(n0); // its last step of at least 1 px
      const ly = new Float64Array(n0);
      for (let k = 0; k < 120 && tr.burstCount > 0; k++) {
        const D = tr.frontD[0];
        const kb: number[] = [];
        const x0 = Array.from(tr.x.subarray(0, n0));
        const y0 = Array.from(tr.y.subarray(0, n0));
        for (let i = 0; i < n0; i++)
          kb.push(1 - Math.abs(depthOf(g, tr, i) - D) / W);
        tr.step(STEP);
        for (let i = 0; i < n0; i++) {
          if (dist[i] === -1 && kb[i] > 0.3) dist[i] = 0;
          if (dist[i] < 0) continue;
          const mx = tr.x[i] - x0[i];
          const my = tr.y[i] - y0[i];
          const m = Math.hypot(mx, my);
          const l = Math.hypot(lx[i], ly[i]);
          // a turn: a step of ≥ 1 px against its last one
          if (l === 0 || m < 1 || mx * lx[i] + my * ly[i] > -0.5 * m * l) {
            dist[i] += m;
            if (m >= 1) {
              lx[i] = mx;
              ly[i] = my;
            }
            continue;
          }
          if (kb[i] > 0.5) d.push(dist[i] / W);
          dist[i] = -2;
        }
      }
    }
    const far = d.filter((x) => x >= 1);
    // + one step at c (0.07·W), the cap is checked before the move; worst 2.26 (runners, 18 runs)
    for (const x of d) expect(x).toBeLessThanOrEqual(2.3);
    expect(Math.min(...far)).toBeLessThan(1.3);
    // top-5 mean 1.67–1.86, − 15 % of the excess = 1.64; null (fixed 1.5·W cap) 1.59–1.60
    const top = [...d].sort((a, b) => b - a).slice(0, 5);
    expect(top.reduce((a, b) => a + b, 0) / 5).toBeGreaterThanOrEqual(1.64);
  });

  it('auto bursts leave no more piles than no bursts', () => {
    // the pile test's metric, pooled over seeds 1–3, 60 s
    const ratio = (rate: number) => {
      const pile = pileMeter();
      for (const seed of [1, 2, 3]) {
        const g = grown(seed);
        const tr = createTransport(
          g,
          // the conveyor needs its divisions (turnover off drains its rows)
          { ...params, turnover: true },
          createRandom(seed ^ 0x9e3779b9),
        );
        const bursts = createRandom(seed ^ 0x27d4eb2f);
        for (let k = 0; k < 3600; k++) {
          autoBursts(tr, bursts, rate, STEP);
          tr.step(STEP);
        }
        pile.add(g, tr);
      }
      expect(pile.maxRatio()).toBeLessThanOrEqual(PILE_MAX);
      return pile.ratio();
    };
    // ensemble ×1.14–1.79, + 15 % = 2.06 (piles are a hard limit); ratio(0) itself is 3.1–3.4
    expect(ratio(0.3)).toBeLessThanOrEqual(2.06 * ratio(0));
  }, 10000);
});
