import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, type GrowthParams } from './growth';
import { base, emptyShare } from './test-utils';
import { createTransport } from './transport';

// with radial growth the start node routes like a junction; an edge start keeps its root sink
const STEP = 1 / 60;
const SEEDS = [1, 2];
const radial: GrowthParams = { ...base, from: [0.5, 0.5], spread: 1, tips: 3 };

/** Grown live (as flow.test.ts). */
function grown(params: GrowthParams, seed: number, on: number) {
  const g = createGrowth(params, createRandom(seed));
  const tr = createTransport(
    g,
    { density: 0.5, scale: 1, radial: on },
    createRandom(seed ^ 0x9e3779b9),
  );
  for (let s = 0; s < 60 * 300 && !g.done; s++) {
    g.step(STEP);
    tr.step(STEP);
  }
  return { g, tr };
}

describe('radial start node', () => {
  it('radial: inbound runners pass through the start node', () => {
    for (const seed of SEEDS) {
      const { g, tr } = grown(radial, seed, 1);
      let starts = 0;
      for (const s of g.nodeSegs[0]) if (g.segA[s] === 0) starts++;
      expect(starts).toBeGreaterThanOrEqual(2);
      let arrivals = 0;
      let through = 0;
      let back = 0;
      tr.onRoute = (node, from, next, bound, leave) => {
        if (node !== 0 || bound >= 0) return;
        arrivals++;
        if (next < 0 || next === from) back++;
        else if (leave > 0) through++;
      };
      for (let s = 0; s < 60 * 30; s++) {
        g.step(STEP);
        tr.step(STEP);
      }
      expect(arrivals).toBeGreaterThan(50);
      expect(through / arrivals).toBeGreaterThanOrEqual(0.9);
      expect(back).toBe(0);
    }
  }, 60000);

  it('radial steady state', () => {
    for (const seed of SEEDS) {
      const { g, tr } = grown(radial, seed, 1);
      // as flow.test.ts: the mean of samples every 2 s over the last 20 s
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

  it('not radial: unchanged', () => {
    // guard: a seeded position checksum on the edge-start network, pinned before radial routing
    const { g, tr } = grown(base, 1, 0);
    for (let k = 0; k < 60 * 30; k++) {
      if (k === 200) tr.burst(0.8);
      g.step(STEP);
      tr.step(STEP);
    }
    let h = 2166136261;
    for (let i = 0; i < tr.count; i++) {
      const s = `${tr.x[i].toFixed(3)},${tr.y[i].toFixed(3)},${tr.bound[i]};`;
      for (let q = 0; q < s.length; q++) {
        h ^= s.charCodeAt(q);
        h = Math.imul(h, 16777619) >>> 0;
      }
    }
    expect([tr.count, h]).toEqual([491, 52945384]);
  }, 60000);
});
