import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth } from './growth';
import { base } from './test-utils';
import { createTransport } from './transport';

// how evenly nuclei spread over the hyphae, live from the start (a primed network starts uniform)
const STEP = 1 / 60;
const SEEDS = [1, 2, 3, 4, 5, 6];

/**
 * One live run (growth shifted by `k`), sampled every 2 s from done + 40 s to + 60 s. Per hypha:
 * fill = nuclei / its width share of the target, and that fill over the sample's mean fill.
 */
function spread(seed: number, k: number) {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(base, r);
  const tr = createTransport(
    g,
    {
      density: 0.5,
      scale: 1,
      turnover: true,
    },
    createRandom(seed ^ 0x9e3779b9),
  );
  for (let s = 0; s < 60 * 300 && !g.done; s++) {
    g.step(STEP);
    tr.step(STEP);
  }
  const out = { fill: [] as number[], norm: [] as number[] };
  for (let s = 1; s <= 60 * 60; s++) {
    tr.step(STEP);
    if (s < 60 * 40 || s % 120 !== 0) continue;
    const H = g.hyphaLength.length;
    const area = new Array(H).fill(0);
    let total = 0;
    for (let q = 0; q < g.segA.length; q++) {
      area[g.segHypha[q]] += g.segWidth[q] * g.segLen[q];
      total += g.segWidth[q] * g.segLen[q];
    }
    const n = new Array(H).fill(0);
    for (let i = 0; i < tr.count; i++) n[g.segHypha[tr.seg[i]]]++;
    const per = tr.baseCount / total; // target nuclei per px² of tube
    const fills: number[] = [];
    for (let h = 0; h < H; h++) {
      const L = g.hyphaLength[h];
      const w = area[h] / L;
      if (!(L > 3 * w)) continue;
      fills.push(n[h] / (per * area[h]));
    }
    const mean = fills.reduce((a, b) => a + b, 0) / fills.length;
    for (const f of fills) {
      out.fill.push(f);
      out.norm.push(f / mean);
    }
  }
  return out;
}

const quantile = (v: number[], f: number) =>
  [...v].sort((a, b) => a - b)[
    Math.min(v.length - 1, Math.floor(f * v.length))
  ];

describe('nucleus distribution', () => {
  it('no starved branches, a moderate spread, no hypha far over its share', () => {
    const fill: number[] = [];
    const norm: number[] = [];
    for (const seed of SEEDS) {
      const m = spread(seed, 0);
      fill.push(...m.fill);
      norm.push(...m.norm);
    }
    const mean = norm.reduce((a, b) => a + b, 0) / norm.length;
    const cv =
      Math.sqrt(norm.reduce((a, b) => a + (b - mean) ** 2, 0) / norm.length) /
      mean;
    const starved = norm.filter((x) => x < 0.25).length / norm.length;
    // starved (< 25 % of the mean): ensemble 0.044–0.076, + 15 % = 0.087; null 0.106–0.166
    expect(starved).toBeLessThanOrEqual(0.087);
    // CV: ensemble 0.531–0.553, null 0.627–0.728; worst + 15 % would pass the null, so midway;
    // variation is wanted, not near 0
    expect(cv).toBeLessThanOrEqual(0.59);
    // fill p95: ensemble 1.837–2.078, null 2.166–2.327; midway again (thin: ±0.045)
    expect(quantile(fill, 0.95)).toBeLessThanOrEqual(2.12);
    // not asserted: the empty-run share 0.161–0.181 vs null 0.189–0.261 leaves no clean bound
  }, 60000);
});
