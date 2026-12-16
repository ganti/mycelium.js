import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth } from './growth';
import { autoBursts, base } from './test-utils';
import { createTransport } from './transport';

// side branches thicken over time (own file for the sim time budget)
const STEP = 1 / 60;
const big = { ...base, width: 1200, height: 800 };
/** The thickening factor at `age` s: 1 + 0.3 (1 − e^(−age/20)). */
const grow = (age: number) => 1 + 0.3 * (1 - Math.exp(-age / 20));
/** The rule's width: w0·f(age), ≤ 0.95 of the parent's, ≥ w0; a commit lags it < 1.2 px. */
const rule = (g: Growth, s: number) => {
  const h = g.segHypha[s];
  const w0 = g.segWidth0[s];
  const pw = g.segWidth[g.hyphaParentSeg[h]];
  return Math.max(w0, Math.min(w0 * grow(g.time - g.hyphaBorn[h]), 0.95 * pw));
};

describe('thickening', () => {
  it('side branches widen monotonically within the cap; the trunk keeps its width', () => {
    const g = createGrowth(base, createRandom(1));
    let prev: number[] = [];
    const commits = new Map<number, number>();
    for (let k = 1; k <= 90 * 60; k++) {
      g.step(STEP);
      for (const h of g.widened)
        commits.set(g.hyphaKey[h], (commits.get(g.hyphaKey[h]) ?? 0) + 1);
      g.widened.length = 0;
      if (k % 30) continue;
      for (let s = 0; s < g.segA.length; s++) {
        const h = g.segHypha[s];
        const w = g.segWidth[s];
        const w0 = g.segWidth0[s];
        if (g.hyphaOrder[h] === 0) {
          expect(w).toBe(w0);
          continue;
        }
        expect(w).toBeGreaterThanOrEqual(prev[s] ?? w0);
        expect(w).toBeGreaterThanOrEqual(w0);
        expect(w).toBeLessThanOrEqual(rule(g, s) + 1e-9);
        expect(w).toBeGreaterThan(rule(g, s) - 1.2);
      }
      prev = g.segWidth.slice();
    }
    expect(g.done).toBe(true);
    let r = 0;
    let n = 0;
    for (let s = 0; s < g.segA.length; s++)
      if (g.hyphaOrder[g.segHypha[s]] >= 1) {
        r += g.segWidth[s] / g.segWidth0[s];
        n++;
      }
    // f ≈ 1.29 at 80 s, but order 1 is capped by the trunk (0.95 · 12 px against 10.5 px):
    // 1.13 (order 1) and 1.16 (order 2) here
    expect(r / n).toBeGreaterThan(1.08);
    // steps of >= 1 px over at most +30 % of a <= 10.8 px birth width (+15 % variation)
    expect(Math.max(...commits.values())).toBeLessThanOrEqual(4);
    expect(Math.max(...commits.values())).toBeGreaterThanOrEqual(3);
  }, 30000);

  it('a dying hypha keeps its width through the fade', () => {
    const grown = () => {
      const g = createGrowth(base, createRandom(1));
      while (!g.done) g.step(STEP);
      return g;
    };
    const g = grown();
    const twin = grown();
    // the youngest childless side branch: still widening
    let h = -1;
    for (let k = 0; k < g.hyphaKey.length; k++)
      if (
        g.hyphaOrder[k] >= 1 &&
        !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === k) &&
        (h < 0 || g.hyphaBorn[k] > g.hyphaBorn[h])
      )
        h = k;
    expect(h).toBeGreaterThan(0);
    g.kill([h]);
    expect(g.hyphaDeath[h]).toBeGreaterThanOrEqual(0);
    const segs = g.segHypha.flatMap((k, s) => (k === h ? [s] : []));
    const w = segs.map((s) => g.segWidth[s]);
    let twinCommits = 0;
    for (let k = 0; k < FADE_S * 60 - 1; k++) {
      g.widened.length = 0;
      twin.widened.length = 0;
      g.step(STEP);
      twin.step(STEP);
      expect(g.widened).not.toContain(h);
      if (twin.widened.includes(h)) twinCommits++;
    }
    expect(segs.map((s) => g.segWidth[s])).toEqual(w);
    // alive, the same hypha would have widened in that time
    expect(twinCommits).toBeGreaterThan(0);
  });

  it('regrown hyphae thicken from their own birth', () => {
    const g = createGrowth(
      { ...base, width: 800, height: 600, renewal: 1 },
      createRandom(1),
      createRandom(1 ^ 0x85ebca6b),
    );
    while (!g.done) g.step(STEP);
    const done = g.time;
    const young: number[] = [];
    for (let k = 1; k <= 150 * 60; k++) {
      g.step(STEP);
      if (k % 60) continue;
      for (let s = 0; s < g.segA.length; s++) {
        const h = g.segHypha[s];
        if (g.hyphaBorn[h] <= done || g.segDeath[s] >= 0) continue;
        const age = g.time - g.hyphaBorn[h];
        if (age < 2) young.push(g.segWidth[s] / g.segWidth0[s]);
      }
    }
    let old = 0;
    let wider = 0;
    for (let s = 0; s < g.segA.length; s++) {
      const h = g.segHypha[s];
      if (g.segDeath[s] >= 0 || g.hyphaBorn[h] <= done) continue;
      if (g.time - g.hyphaBorn[h] < 60) continue;
      old++;
      if (g.segWidth[s] > g.segWidth0[s]) wider++;
      expect(g.segWidth[s]).toBeGreaterThan(rule(g, s) - 1.2);
    }
    expect(young.length).toBeGreaterThan(0);
    expect(old).toBeGreaterThan(0);
    // born late, they start at their birth width: under one 1 px step at age < 2 s
    expect(Math.max(...young)).toBeLessThan(1.06);
    expect(wider / old).toBeGreaterThan(0.5);
  }, 30000);
});

/** Order >= 2 nuclei moving < 3 px in 1 s at done + 55..65 s (transport from + 45 s), shift `k`. */
function stuckLate(seed: number, k: number) {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(big, r);
  for (let s = 0; s < 60 * 300 && !g.done; s++) g.step(STEP);
  for (let s = 0; s < 45 * 60; s++) g.step(STEP);
  const tr = createTransport(
    g,
    {
      density: 0.5,
      scale: 1,
      turnover: true,
    },
    createRandom(seed ^ 0x9e3779b9),
  );
  const bursts = createRandom(seed ^ 0x27d4eb2f);
  const pos = new Map<number, { h: number; x: number; y: number }>();
  let stuck = 0;
  let side = 0;
  for (let s = 1; s <= 60 * 20; s++) {
    g.step(STEP);
    autoBursts(tr, bursts, 0.3, STEP);
    tr.step(STEP);
    if (s % 60 || s < 9 * 60) continue;
    for (let i = 0; i < tr.count; i++) {
      const h = g.segHypha[tr.seg[i]];
      const p = pos.get(tr.uid[i]);
      pos.set(tr.uid[i], { h, x: tr.x[i], y: tr.y[i] });
      if (!p || p.h !== h || g.hyphaOrder[h] < 2) continue;
      side++;
      if (Math.hypot(tr.x[i] - p.x, tr.y[i] - p.y) < 3) stuck++;
    }
  }
  return { stuck, side };
}

describe('thickening and the stream', () => {
  it('fewer nuclei stand stuck in order >= 2 hyphae once they widened', () => {
    let stuck = 0;
    let side = 0;
    for (const seed of [1, 2, 3]) {
      const m = stuckLate(seed, 0);
      stuck += m.stuck;
      side += m.side;
    }
    // seeds 1-3 pooled: ensemble 0.144–0.189, + 15 % = 0.217; null (no thickening) 0.252–0.287
    expect(stuck / side).toBeLessThanOrEqual(0.217);
  }, 60000);
});
