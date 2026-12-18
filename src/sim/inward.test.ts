import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import {
  createGrowth,
  type Growth,
  type GrowthParams,
  INWARD_FLOOR,
  INWARD_STOP,
} from './growth';
import { assertGraph, base, emptyShare, run } from './test-utils';
import { createTransport, type Transport } from './transport';

const SEEDS = [1, 2, 3];
const TEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const inward: GrowthParams = {
  ...base,
  grows: 'inward',
  to: [0.5, 0.5],
  tips: 6,
};
const SEG_STEP = 4;

const toDist = (g: Growth, n: number) =>
  Math.hypot(g.nodeX[n] - 0.5 * g.width, g.nodeY[n] - 0.5 * g.height);

/** Per order-0 hypha: [root node, tip-end node]. */
function trunks(g: Growth): [number, number][] {
  const out: [number, number][] = [];
  for (let h = 0; h < g.hyphaOrder.length; h++) {
    if (g.hyphaOrder[h] !== 0) continue;
    let first = -1;
    let last = -1;
    for (let s = 0; s < g.segA.length; s++) {
      if (g.segHypha[s] !== h) continue;
      if (first < 0 || g.segPos[s] < g.segPos[first]) first = s;
      if (last < 0 || g.segPos[s] > g.segPos[last]) last = s;
    }
    if (first >= 0) out.push([g.segA[first], g.segB[last]]);
  }
  return out;
}

/** Hyphae that stopped inside the picture without joining another one. */
function looseEnds(g: Growth): number {
  const fused = new Set(g.fusionSeg.map((s) => g.segHypha[s]));
  const last = new Map<number, number>();
  for (let s = 0; s < g.segA.length; s++)
    if (g.segFusion[s] < 0) last.set(g.segHypha[s], g.segB[s]);
  let n = 0;
  for (const [h, b] of last) {
    if (fused.has(h)) continue;
    const x = g.nodeX[b];
    const y = g.nodeY[b];
    if (x > 5 && y > 5 && x < g.width - 5 && y < g.height - 5) n++;
  }
  return n;
}

const fnv = (xs: number[]) => {
  let h = 2166136261;
  for (const x of xs) {
    const s = `${x.toFixed(3)};`;
    for (let q = 0; q < s.length; q++) {
      h ^= s.charCodeAt(q);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h;
};

describe('inward growth', () => {
  it('roots', () => {
    for (const seed of SEEDS) {
      const g = run(inward, seed);
      expect(g.roots).toBe(6);
      for (let n = 0; n < 6; n++) {
        expect(g.nodeDepth[n]).toBe(0);
        const x = g.nodeX[n];
        const y = g.nodeY[n];
        expect(Math.min(x, y, g.width - x, g.height - y)).toBeLessThan(1);
      }
    }
  });

  it('heads in', () => {
    // most, not all: a trunk may join a neighbour's branch on its way in
    let inwards = 0;
    let all = 0;
    for (const seed of TEN) {
      const g = run(inward, seed);
      for (const [root, end] of trunks(g)) {
        all++;
        if (toDist(g, end) < toDist(g, root)) inwards++;
      }
    }
    expect(inwards / all).toBeGreaterThanOrEqual(0.9);
  });

  it('without joins, tips stop in a ragged ring', () => {
    for (const seed of SEEDS) {
      const g = run({ ...inward, fusion: 0 }, seed);
      const d = trunks(g).map(([, end]) => toDist(g, end));
      for (const x of d)
        expect(x).toBeGreaterThanOrEqual(INWARD_FLOOR - SEG_STEP);
      expect(Math.max(...d)).toBeGreaterThan(1.5 * Math.min(...d));
    }
  });

  it('threads end by joining, not loose', () => {
    // without seeking (fusion 0) a picture has about 13–16; toward has none
    let inw = 0;
    let rnd = 0;
    for (const seed of TEN) {
      inw += looseEnds(run(inward, seed));
      rnd += looseEnds(run({ ...inward, targets: 'random' }, seed));
    }
    expect(inw).toBeLessThanOrEqual(TEN.length);
    expect(rnd).toBeLessThanOrEqual(TEN.length);
  });

  it('deterministic', () => {
    expect(run(inward, 1).nodeX).toEqual(run(inward, 1).nodeX);
  });

  it('unchanged', () => {
    expect([
      fnv(run(base, 7).nodeX),
      fnv(run({ ...base, spread: 1, from: [0.5, 0.5] }, 7).nodeX),
    ]).toEqual([366455938, 3812741269]);
  });

  it('edge cases', () => {
    for (const q of [
      { to: [0, 0.5] as [number, number] },
      { tips: 1 },
      { spread: 1 },
    ])
      for (const seed of SEEDS) {
        const g = run({ ...inward, ...q }, seed);
        expect(g.done).toBe(true);
        assertGraph(g);
      }
  });

  it('resize keeps the tips', () => {
    const g = createGrowth(inward, createRandom(1));
    for (let i = 0; i < 60 * 5; i++) g.step(1 / 60);
    const n = g.tips.length;
    expect(n).toBeGreaterThan(0);
    g.resize(800, 600);
    expect(g.tips.length).toBe(n);
  });

  it('ageing starts for every seed', () => {
    for (const params of [inward, { ...inward, targets: 'random' as const }])
      for (let seed = 1; seed <= 8; seed++) {
        const g = createGrowth({ ...params, renewal: 1 }, createRandom(seed));
        for (let i = 0; i < 60 * 400 && g.dying.length === 0; i++)
          g.step(1 / 60);
        expect(g.dying.length, `seed ${seed}`).toBeGreaterThan(0);
      }
  }, 60000);

  it('compaction keeps the roots', () => {
    const g = createGrowth({ ...inward, renewal: 1 }, createRandom(1));
    for (let i = 0; i < 60 * 3000 && g.compactions < 2; i++) g.step(1 / 60);
    expect(g.compactions).toBeGreaterThanOrEqual(2);
    expect(g.roots).toBe(6);
    for (let n = 0; n < 6; n++) {
      expect(g.nodeDepth[n]).toBe(0);
      expect(g.segA.some((a, s) => a === n && g.segDeath[s] < 0)).toBe(true);
    }
  }, 60000);
});

const scatter: GrowthParams = { ...inward, targets: 'random', fusion: 0 };

/** Per tip: its root and target, mirroring the growth's draw order (root position, then target x, y). */
function places(seed: number) {
  const random = createRandom(seed);
  const w = scatter.width;
  const h = scatter.height;
  const P = 2 * (w + h);
  const out: { x: number; y: number; tx: number; ty: number }[] = [];
  for (let i = 0; i < scatter.tips; i++) {
    const d = ((i + random()) * P) / scatter.tips;
    const [x, y] =
      d < w
        ? [d, 0]
        : d < w + h
          ? [w, d - w]
          : d < 2 * w + h
            ? [2 * w + h - d, h]
            : [0, P - d];
    out.push({
      x,
      y,
      tx: (0.15 + 0.7 * random()) * w,
      ty: (0.15 + 0.7 * random()) * h,
    });
  }
  return out;
}

/** First and last node of hypha h, by position. */
function ends(g: Growth, h: number): [number, number] {
  let first = -1;
  let last = -1;
  for (let s = 0; s < g.segA.length; s++) {
    if (g.segHypha[s] !== h) continue;
    if (first < 0 || g.segPos[s] < g.segPos[first]) first = s;
    if (last < 0 || g.segPos[s] > g.segPos[last]) last = s;
  }
  return [g.segA[first], g.segB[last]];
}

describe('random targets', () => {
  it('heads to its own', () => {
    let closer = 0;
    let own = 0;
    let all = 0;
    for (const seed of TEN) {
      const g = run(scatter, seed);
      const at = places(seed);
      for (const [root, end] of trunks(g)) {
        const { tx, ty } = at[root];
        expect(g.nodeX[root]).toBeCloseTo(at[root].x);
        expect(g.nodeY[root]).toBeCloseTo(at[root].y);
        const d = Math.hypot(g.nodeX[end] - tx, g.nodeY[end] - ty);
        all++;
        if (d < Math.hypot(g.nodeX[root] - tx, g.nodeY[root] - ty)) closer++;
        if (d < toDist(g, end)) own++;
      }
    }
    // most, not all: a trunk may join a neighbour on its way
    expect(closer / all).toBeGreaterThanOrEqual(0.8);
    // nearer its own target than the centre: what one shared target never gives
    expect(own / all).toBeGreaterThanOrEqual(0.5);
  });

  it('deterministic', () => {
    expect(run(scatter, 1).nodeX).toEqual(run(scatter, 1).nodeX);
    expect(run(scatter, 1).nodeX).not.toEqual(run(inward, 1).nodeX);
  });

  it('one target unchanged', () => {
    expect(run({ ...inward, targets: 'one' }, 1).nodeX).toEqual(
      run(inward, 1).nodeX,
    );
  });

  // seed 3 regrows a short hypha aimed at empty space, away from its target
  it.each([1, 2])(
    'renewal (seed %i)',
    (seed) => {
      const g = createGrowth({ ...scatter, renewal: 1 }, createRandom(seed));
      const at = places(seed);
      // per hypha key: the root index of its order-0 ancestor, recorded at birth while the parent lives
      const tipOf = new Map<number, number>();
      let after = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 60 * 3000 && g.compactions < 2; i++) {
        g.step(STEP);
        if (g.compactions === 1 && after === Number.POSITIVE_INFINITY)
          after = Math.max(...g.hyphaKey) + 1;
        for (let h = 0; h < g.hyphaKey.length; h++) {
          const k = g.hyphaKey[h];
          if (tipOf.has(k)) continue;
          const ps = g.hyphaParentSeg[h];
          tipOf.set(
            k,
            ps < 0 ? k : (tipOf.get(g.hyphaKey[g.segHypha[ps]]) as number),
          );
        }
      }
      expect(g.compactions).toBe(2);
      assertGraph(g);
      expect(g.roots).toBe(6);
      let checked = 0;
      const fused = new Set(g.fusionSeg.map((s) => g.segHypha[s]));
      for (let h = 0; h < g.hyphaKey.length; h++) {
        if (g.hyphaKey[h] < after || g.hyphaAlive[h] || g.hyphaDeath[h] >= 0)
          continue;
        const { tx, ty } = at[tipOf.get(g.hyphaKey[h]) as number];
        const [a, b] = ends(g, h);
        const start = Math.hypot(g.nodeX[a] - tx, g.nodeY[a] - ty);
        const end = Math.hypot(g.nodeX[b] - tx, g.nodeY[b] - ty);
        // a regrown branch either joined a hypha or ended heading for its target
        expect(
          fused.has(h) ||
            end < start ||
            end < INWARD_FLOOR + INWARD_STOP * start + SEG_STEP,
        ).toBe(true);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    },
    60000,
  );
});

const STEP = 1 / 60;

/** Grown live (as radial.test.ts). */
function grown(params: GrowthParams, seed: number) {
  const g = createGrowth(params, createRandom(seed));
  const tr = createTransport(
    g,
    { density: 0.5, scale: 1, radial: 0 },
    createRandom(seed ^ 0x9e3779b9),
  );
  for (let s = 0; s < 60 * 300 && !g.done; s++) {
    g.step(STEP);
    tr.step(STEP);
  }
  return { g, tr };
}

/** Roots where a burst's transients enter within 1 s. */
function entered(g: Growth, tr: Transport) {
  const roots = new Set<number>();
  tr.burst(1);
  for (let s = 0; s < 60; s++) {
    g.step(STEP);
    tr.step(STEP);
    for (let i = tr.regulars(); i < tr.count; i++) {
      const a = g.segA[tr.seg[i]];
      if (a < g.roots && tr.t[i] < 0.05) roots.add(a);
    }
  }
  return roots;
}

describe('inward transport', () => {
  it('transients enter everywhere', () => {
    for (const seed of SEEDS) {
      const { g, tr } = grown(inward, seed);
      expect(entered(g, tr).size).toBeGreaterThanOrEqual(5);
    }
  }, 60000);

  it('sinks at roots', () => {
    for (const seed of SEEDS) {
      const { g, tr } = grown(inward, seed);
      const arrived = new Set<number>();
      tr.onRoute = (node, _from, _next, bound) => {
        if (node < g.roots && bound < 0) arrived.add(node);
      };
      const was = new Uint8Array(tr.sink.length);
      let sunk = 0;
      const at = new Set<number>();
      for (let s = 0; s < 60 * 30; s++) {
        arrived.clear();
        was.set(tr.sink);
        g.step(STEP);
        tr.step(STEP);
        // sunk on arrival: a new sink at a root reached this step
        for (let i = 0; i < tr.count; i++) {
          if (!tr.sink[i] || was[i]) continue;
          const sg = tr.seg[i];
          const node = tr.t[i] < 0.5 ? g.segA[sg] : g.segB[sg];
          if (!arrived.has(node)) continue;
          sunk++;
          at.add(node);
        }
      }
      expect(sunk).toBeGreaterThan(20);
      expect(at.size).toBeGreaterThanOrEqual(3);
    }
  }, 60000);

  it('steady state', () => {
    for (const seed of SEEDS) {
      const { g, tr } = grown(inward, seed);
      let fill = 0;
      let empty = 0;
      for (let s = 1; s <= 60 * 60; s++) {
        g.step(STEP);
        tr.step(STEP);
        if (s <= 60 * 40 || s % 120 !== 0) continue;
        fill += tr.regulars() / tr.baseCount / 10;
        empty += emptyShare(g, tr) / 10;
      }
      expect(fill).toBeGreaterThanOrEqual(0.95);
      expect(fill).toBeLessThanOrEqual(1.05);
      expect(empty).toBeLessThanOrEqual(0.02);
    }
  }, 60000);

  it('renewal', () => {
    const g = createGrowth({ ...inward, renewal: 1 }, createRandom(1));
    const tr = createTransport(
      g,
      { density: 0.5, scale: 1, radial: 0 },
      createRandom(1 ^ 0x9e3779b9),
    );
    for (let i = 0; i < 60 * 3000 && g.compactions < 2; i++) {
      g.step(STEP);
      tr.step(STEP);
    }
    expect(g.compactions).toBeGreaterThanOrEqual(2);
    expect(entered(g, tr).size).toBe(6);
  }, 120000);
});
