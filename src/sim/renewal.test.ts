import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import {
  AGE_S,
  BUDGET_1080,
  createGrowth,
  deathInterval,
  type GrowthParams,
} from './growth';
import { assertGraph, base } from './test-utils';

const STEP = 1 / 60;
const MIN = 60 * 60; // steps per simulated minute
const soakP: GrowthParams = { ...base, width: 400, height: 300, renewal: 1 };

const fnv = (a: number[]) => {
  let h = 2166136261;
  for (const v of a) {
    const s = `${v.toFixed(6)},`;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h;
};

/** Grows `minutes`, checking invariants every step and recording what the soak bounds read. */
function soak(
  params: GrowthParams,
  seed: number,
  minutes: number,
  live?: (g: ReturnType<typeof createGrowth>, k: number) => void,
) {
  const g = createGrowth(
    params,
    createRandom(seed),
    createRandom(seed ^ 0x85ebca6b),
  );
  const r = {
    g,
    tDone: -1,
    L0: 0,
    segs0: 0,
    keys0: 0,
    maxSegs: 0,
    minL: Infinity,
    maxL: -Infinity,
    trunkDead: 0,
    undone: 0,
    nan: 0,
    lengthErr: 0,
    graphErrors: [] as string[],
    /** Cohort hyphae that were not eligible leaves at the cohort's start. */
    bad: [] as string[],
  };
  // hypha key → sim time it stopped growing
  const stop = new Map<number, number>();
  let cohorts = 0;
  for (let k = 0; k < minutes * MIN; k++) {
    live?.(g, k);
    g.step(STEP);
    if (r.tDone >= 0 && !g.done) r.undone++;
    if (r.tDone < 0 && g.done) {
      r.tDone = g.time;
      r.L0 = g.livingLength;
      r.segs0 = g.segA.length;
      r.keys0 = g.hyphaKey.length;
    }
    r.maxSegs = Math.max(r.maxSegs, g.segA.length);
    if (!Number.isFinite(g.livingLength)) r.nan++;
    if (k % 60 === 59) {
      let L = 0;
      for (let s = 0; s < g.segA.length; s++)
        if (g.segDeath[s] < 0) L += g.segLen[s];
      r.lengthErr = Math.max(r.lengthErr, Math.abs(L - g.livingLength));
    }
    if (g.cohortsStarted !== cohorts) {
      cohorts = g.cohortsStarted;
      for (let h = 0; h < g.hyphaKey.length; h++) {
        if (g.hyphaDeath[h] !== g.time) continue;
        const s = stop.get(g.hyphaKey[h]);
        const child = g.hyphaParentSeg.some(
          (ps, c) =>
            ps >= 0 &&
            g.segHypha[ps] === h &&
            g.hyphaDeath[c] !== g.time &&
            g.hyphaDeath[c] < 0,
        );
        if (
          g.hyphaOrder[h] < 1 ||
          s === undefined ||
          g.time - s < AGE_S ||
          child
        )
          r.bad.push(`t=${g.time.toFixed(2)} key=${g.hyphaKey[h]}`);
      }
    }
    for (let h = 0; h < g.hyphaKey.length; h++)
      if (!g.hyphaAlive[h] && g.hyphaDeath[h] < 0 && !stop.has(g.hyphaKey[h]))
        stop.set(g.hyphaKey[h], g.time);
    if (k % 60 === 59) {
      for (let s = 0; s < g.segA.length; s++)
        if (g.hyphaOrder[g.segHypha[s]] === 0 && g.segDeath[s] !== -1)
          r.trunkDead++;
      if (r.tDone >= 0 && g.time >= r.tDone + 60) {
        r.minL = Math.min(r.minL, g.livingLength);
        r.maxL = Math.max(r.maxL, g.livingLength);
      }
    }
    if (k % MIN === MIN - 1) {
      try {
        assertGraph(g);
      } catch (e) {
        r.graphErrors.push(String(e));
      }
      for (const v of g.nodeX) if (!Number.isFinite(v)) r.nan++;
    }
  }
  return r;
}

const cache = new Map<number, ReturnType<typeof soak>>();
const soaked = (seed: number) => {
  let r = cache.get(seed);
  if (!r) {
    r = soak(soakP, seed, 10);
    cache.set(seed, r);
  }
  return r;
};
const SEEDS = [1, 2, 3];

/**
 * Soak bounds vs first completion, worst of seeds 1-3 + ~15 %. Segments 1.32-1.40 (no compaction
 * 4.1–4.5); length band below/above the target 0.17 / 0.10 (no deaths +0.35); cohorts 26–49 in
 * 10 min (no regrowth 2–3).
 */
const SEG_K = 1.65;
const BAND_LO = 0.2;
const BAND_HI = 0.12;
const MIN_COHORTS = 10;
/** Living length / L0 after renewal 0 -> 1, target 0.65, seeds 1-4 0.618-0.636; stale target 0.8 */
const LIVE_MEAN1 = 0.72;

describe('renewal', () => {
  it('deathInterval pins the pace', () => {
    for (const u of [0, 0.5, 1]) {
      const d = deathInterval(0.5, BUDGET_1080, u);
      expect(d).toBeGreaterThanOrEqual(3);
      expect(d).toBeLessThanOrEqual(6);
    }
    expect(deathInterval(0, BUDGET_1080, 0.5)).toBe(Infinity);
  });

  it('soak: old side hyphae age out and the space regrows, bounded', () => {
    for (const seed of SEEDS) {
      const r = soaked(seed);
      const g = r.g;
      expect(r.tDone).toBeGreaterThan(0);
      expect(g.cohortsStarted).toBeGreaterThanOrEqual(MIN_COHORTS);
      expect(Math.max(...g.hyphaKey) + 1 - r.keys0).toBeGreaterThanOrEqual(5);
      expect(r.trunkDead).toBe(0);
      expect(r.graphErrors).toEqual([]);
      expect(r.nan).toBe(0);
      expect(r.lengthErr).toBeLessThan(1e-6);
      expect(r.maxSegs).toBeLessThanOrEqual(SEG_K * r.segs0);
      // target at renewal 1
      const target = 0.65 * r.L0;
      expect(r.minL).toBeGreaterThanOrEqual(target - BAND_LO * r.L0);
      expect(r.maxL).toBeLessThanOrEqual(target + BAND_HI * r.L0);
      expect(r.undone).toBe(0);
    }
  }, 20_000);

  it('soak: the same seed gives identical arrays', () => {
    const a = soaked(1).g;
    const b = soak(soakP, 1, 10).g;
    expect(b.segA).toEqual(a.segA);
    expect(b.nodeX).toEqual(a.nodeX);
    expect(b.segDeath).toEqual(a.segDeath);
    expect(b.hyphaKey).toEqual(a.hyphaKey);
  }, 20_000);

  it('only eligible leaves die', () => {
    for (const seed of SEEDS) {
      expect(soaked(seed).g.cohortsStarted).toBeGreaterThan(0);
      expect(soaked(seed).bad).toEqual([]);
    }
  }, 20_000);

  it('a hypha fused into a dead host dies once', () => {
    // a fusing hypha dies after its host; killing its fusion segment twice threw
    const g = createGrowth(
      { ...base, width: 1200, height: 800, fusion: 1 },
      createRandom(1),
    );
    for (let i = 0; i < 300 * 60 && !g.done; i++) g.step(STEP);
    const hasChild = (h: number) =>
      g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
    // a leaf host L with a fusion into it from a leaf F
    let L = -1;
    let F = -1;
    let q = -1;
    for (let f = 0; f < g.segA.length && q < 0; f++) {
      if (g.segFusion[f] < 0) continue;
      const host = g.nodeSegs[g.segB[f]]
        .map((x) => g.segHypha[x])
        .find((h) => h !== g.segHypha[f]);
      if (
        host !== undefined &&
        g.hyphaOrder[host] >= 1 &&
        !hasChild(host) &&
        !hasChild(g.segHypha[f])
      ) {
        [L, F, q] = [host, g.segHypha[f], f];
      }
    }
    expect(q).toBeGreaterThanOrEqual(0);
    const living = () =>
      g.segLen.reduce((a, l, s) => (g.segDeath[s] < 0 ? a + l : a), 0);
    g.kill([L]);
    expect(g.segDeath[q]).toBe(g.time);
    for (let i = 0; i < 60; i++) g.step(STEP);
    g.kill([F]);
    expect(g.dying[g.dying.length - 1].segs).not.toContain(q);
    expect(g.livingLength).toBeCloseTo(living(), 6);
    for (let i = 0; i < 20 * 60; i++) g.step(STEP);
    assertGraph(g);
  });

  it('renewal 0 never kills and grows as before', () => {
    const r = soak({ ...soakP, renewal: 0 }, 1, 10);
    expect(r.g.cohortsStarted).toBe(0);
    // snapshot: renewal 0 keeps this exact growth (seed 1, 600 s)
    expect([r.g.segA.length, fnv(r.g.segA)]).toEqual([623, 3989056480]);
    expect([r.g.nodeX.length, fnv(r.g.nodeX)]).toEqual([623, 508978938]);
  }, 20_000);

  it('branching 0: nothing dies, nothing regrows', () => {
    const r = soak({ ...soakP, branchSpacing: 1e9 }, 1, 10);
    expect(r.g.cohortsStarted).toBe(0);
    expect(r.g.hyphaKey).toHaveLength(soakP.tips);
    expect(r.undone).toBe(0);
  }, 20_000);

  it('live renewal changes stay healthy', () => {
    for (const [width, height] of [
      [400, 300],
      [40, 30],
    ]) {
      let at0 = -1;
      let during0 = 0;
      let at1 = -1;
      let keys1 = 0;
      let mean1 = 0;
      const r = soak(
        { ...soakP, width, height, renewal: 0.5 },
        2,
        6,
        (g, k) => {
          if (k === 2 * MIN) {
            g.setParams({ renewal: 0 });
            at0 = g.cohortsStarted;
          }
          if (k === 4 * MIN) {
            during0 = g.cohortsStarted - at0;
            at1 = g.cohortsStarted;
            keys1 = Math.max(...g.hyphaKey);
            g.setParams({ renewal: 1 });
          }
          if (k >= 5 * MIN) mean1 += g.livingLength / MIN;
        },
      );
      expect(during0).toBe(0);
      expect(r.nan).toBe(0);
      expect(r.trunkDead).toBe(0);
      expect(r.graphErrors).toEqual([]);
      expect(r.undone).toBe(0);
      if (width === 400) {
        // after 0 → 1: deaths and regrowth resume, around the recomputed target 0.65·L0
        expect(r.g.cohortsStarted).toBeGreaterThan(at1);
        expect(Math.max(...r.g.hyphaKey)).toBeGreaterThan(keys1);
        expect(mean1 / r.L0).toBeLessThan(LIVE_MEAN1);
      }
    }
  }, 20_000);

  /** Living length of the side hyphae (order >= 1). */
  const side = (g: ReturnType<typeof createGrowth>) => {
    let L = 0;
    for (let s = 0; s < g.segA.length; s++)
      if (g.segDeath[s] < 0 && g.hyphaOrder[g.segHypha[s]] >= 1)
        L += g.segLen[s];
    return L;
  };

  it('a shrink resize below the trunk stops deaths: side hyphae survive', () => {
    for (const seed of [1, 2]) {
      const r = soak(
        { ...soakP, width: 800, height: 600, renewal: 0.5 },
        seed,
        6.5,
        (g, k) => {
          if (k === 30 * 60) g.resize(400, 300);
        },
      );
      expect(r.tDone).toBeLessThan(30);
      expect(side(r.g)).toBeGreaterThan(0);
      expect(r.graphErrors).toEqual([]);
    }
  }, 20_000);

  it('live branching 0 stops deaths: side hyphae survive', () => {
    for (const seed of [1, 2]) {
      let at = -1;
      const r = soak(soakP, seed, 7, (g, k) => {
        if (k === MIN) {
          g.setParams({ branchSpacing: 1e9 });
          at = g.cohortsStarted;
        }
      });
      expect(r.g.cohortsStarted).toBe(at);
      expect(side(r.g)).toBeGreaterThan(0);
      expect(r.graphErrors).toEqual([]);
    }
  }, 20_000);
});
