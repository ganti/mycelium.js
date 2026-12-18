import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, type Growth, type GrowthParams } from './growth';
import { assertGraph, base, run } from './test-utils';

const SEEDS = [1, 2, 3];
const inward: GrowthParams = {
  ...base,
  grows: 'inward',
  to: [0.5, 0.5],
  tips: 6,
};
const SEG_STEP = 4;
const FLOOR = 4 * 12;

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
    for (const seed of SEEDS) {
      const g = run(inward, seed);
      for (const [root, end] of trunks(g))
        expect(toDist(g, end)).toBeLessThan(toDist(g, root));
    }
  });

  it('ring', () => {
    for (const seed of SEEDS) {
      const g = run(inward, seed);
      const d = trunks(g).map(([, end]) => toDist(g, end));
      for (const x of d) expect(x).toBeGreaterThanOrEqual(FLOOR - SEG_STEP);
      expect(Math.max(...d)).toBeGreaterThan(1.5 * Math.min(...d));
    }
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
