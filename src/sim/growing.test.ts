import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, isApical } from './growth';
import { autoBursts, base, partnerOf, watch } from './test-utils';
import { createTransport, type TransportParams } from './transport';

// the stream while the network grows (own file for the sim time budget)
const STEP = 1 / 60;
/** Stuck share bound: ensemble 0.228–0.271, + 15 % = 0.31; a 5 px branch floor: 0.318–0.355. */
const STUCK_MAX = 0.31;
const big = { ...base, width: 1200, height: 800 };
const params: TransportParams = {
  density: 0.5,
  scale: 1,
  turnover: true,
};

/** One growing run (growth shifted by `k`, transport offset `o`): depth halves, fill over time. */
function feed(seed: number, k: number, o: number) {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(big, r);
  const tr = createTransport(g, params, createRandom((seed ^ 0x9e3779b9) + o));
  const m = { nO: 0, nI: 0, lO: 0, lI: 0 };
  const fill: number[] = []; // per step
  for (let s = 1; s <= 60 * 120 && !g.done; s++) {
    g.step(STEP);
    tr.step(STEP);
    let L = 0;
    for (let q = 0; q < g.segA.length; q++)
      if (!isApical(g, q)) L += g.segLen[q];
    fill.push(
      L > 0 ? tr.count / ((0.2 * params.density * L) / params.scale) : 0,
    );
    if (s < 180 || s % 30 !== 0) continue;
    let D = 0;
    for (const d of g.nodeDepth) D = Math.max(D, d);
    for (let q = 0; q < g.segA.length; q++) {
      if (isApical(g, q)) continue;
      const mid = (g.nodeDepth[g.segA[q]] + g.nodeDepth[g.segB[q]]) / 2;
      if (mid > D / 2) m.lO += g.segLen[q];
      else m.lI += g.segLen[q];
    }
    for (let i = 0; i < tr.count; i++) {
      const q = tr.seg[i];
      const a = g.nodeDepth[g.segA[q]];
      if (a + (g.nodeDepth[g.segB[q]] - a) * tr.t[i] > D / 2) m.nO++;
      else m.nI++;
    }
  }
  return {
    ...m,
    fill: [0.25, 0.5, 0.75].map((f) => fill[Math.round(f * fill.length) - 1]),
  };
}

describe('growing network', () => {
  it('the stream keeps up with the growth and feeds the front', () => {
    const tot = { nO: 0, nI: 0, lO: 0, lI: 0 };
    const fill = [0, 0, 0];
    for (const seed of [1, 2, 3]) {
      const m = feed(seed, 0, 0);
      tot.nO += m.nO;
      tot.nI += m.nI;
      tot.lO += m.lO;
      tot.lI += m.lI;
      for (let j = 0; j < 3; j++) fill[j] += m.fill[j] / 3;
    }
    // nuclei per tube px, outer / inner half: ensemble 0.61–0.95, − 15 % = 0.52;
    // null (front not fed) 0.15–0.24
    expect(tot.nO / tot.lO / (tot.nI / tot.lI)).toBeGreaterThanOrEqual(0.52);
    // count vs grown length at 25/50/75 %: ensemble >= 0.76, - 15 %; null (front not fed) <= 0.38
    for (const f of fill) expect(f).toBeGreaterThanOrEqual(0.65);
  }, 30000);
});

/** Moving (> 10 px/s) nuclei out vs in on stopped side branches, auto bursts 0.3/s, 5–15 s. */
function sideFlow(seed: number, k: number) {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(big, r);
  for (let s = 0; s < 60 * 300 && !g.done; s++) g.step(STEP);
  const tr = createTransport(g, params, createRandom(seed ^ 0x9e3779b9));
  const bursts = createRandom(seed ^ 0x27d4eb2f);
  const depth = (i: number) => {
    const q = tr.seg[i];
    const a = g.nodeDepth[g.segA[q]];
    return a + (g.nodeDepth[g.segB[q]] - a) * tr.t[i];
  };
  const last = new Map<number, { h: number; d: number }>();
  let out = 0;
  let inb = 0;
  // stuck: on a side branch at both of two samples 1 s apart, moved < 3 px
  const pos = new Map<number, { h: number; x: number; y: number }>();
  let stuck = 0;
  let side = 0;
  for (let s = 1; s <= 60 * 15; s++) {
    autoBursts(tr, bursts, 0.3, STEP);
    tr.step(STEP);
    if (s % 60 === 0)
      for (let i = 0; i < tr.count; i++) {
        const h = g.segHypha[tr.seg[i]];
        const p = pos.get(tr.uid[i]);
        pos.set(tr.uid[i], { h, x: tr.x[i], y: tr.y[i] });
        if (s <= 300 || !p || p.h !== h || g.hyphaOrder[h] < 1) continue;
        side++;
        if (Math.hypot(tr.x[i] - p.x, tr.y[i] - p.y) < 3) stuck++;
      }
    if (s % 6 !== 0) continue;
    for (let i = 0; i < tr.count; i++) {
      const h = g.segHypha[tr.seg[i]];
      const d = depth(i);
      const p = last.get(tr.uid[i]);
      last.set(tr.uid[i], { h, d });
      if (s < 300 || !p || p.h !== h || g.hyphaOrder[h] < 1) continue;
      if (d - p.d > 1) out++;
      else if (d - p.d < -1) inb++;
    }
  }
  return { out, inb, stuck, side };
}

let flows: ReturnType<typeof sideFlow>[] | undefined;
/** sideFlow for seeds 1-3, shared by the side-branch tests. */
const sideFlows = () => {
  flows ??= [1, 2, 3].map((seed) => sideFlow(seed, 0));
  return flows;
};

describe('side branches', () => {
  it('the flow in stopped side branches is not mostly inbound', () => {
    let out = 0;
    let inb = 0;
    for (const m of sideFlows()) {
      out += m.out;
      inb += m.inb;
    }
    // outbound share: ensemble 0.595–0.638, − 15 % = 0.506; null (inbound recoil) 0.41–0.49
    expect(out / (out + inb)).toBeGreaterThanOrEqual(0.51);
  }, 30000);

  it('few nuclei stand stuck in side branches', () => {
    let stuck = 0;
    let side = 0;
    for (const m of sideFlows()) {
      stuck += m.stuck;
      side += m.side;
    }
    // side-branch nuclei that moved < 3 px in 1 s, pooled; narrow queue-only branches held a third
    expect(stuck / side).toBeLessThanOrEqual(STUCK_MAX);
  }, 30000);
});

describe('stream entry', () => {
  // moved from stream.test.ts (sim time budget)
  it('regular nuclei enter at the start node', () => {
    let entered = 0;
    let wrong = 0;
    let inbound = 0;
    for (const seed of [1, 2, 3]) {
      const g = createGrowth(big, createRandom(seed));
      const tr = createTransport(g, params, createRandom(seed ^ 0x9e3779b9));
      watch(g, tr, 1200, (_k, born) => {
        for (const i of born) {
          if (partnerOf(g, tr, i) >= 0) continue;
          entered++;
          const s = tr.seg[i];
          if (
            g.segA[s] !== 0 ||
            tr.t[i] > 0.05 ||
            g.hyphaParentSeg[g.segHypha[s]] >= 0
          )
            wrong++;
          if (tr.bound[i] !== 1) inbound++;
        }
      });
    }
    expect(entered).toBeGreaterThan(100);
    expect(wrong).toBe(0);
    expect(inbound).toBe(0);
  }, 30000);
});
