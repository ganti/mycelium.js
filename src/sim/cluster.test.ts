import { beforeAll, describe, expect, it } from 'vitest';
import { hash01 } from '../noise';
import { createRandom } from '../random';
import { createGrowth, type Growth } from './growth';
import { type Modulation, NEUTRAL_STATE } from './modulation';
import { base } from './test-utils';
import { createTransport, lateralRoom, type Transport } from './transport';

const HAND_S = 0.3; // s, transport.ts

// cluster through a stub modulation: a draw offset (ox, oy) along the tube, nothing else
const STEP = 1 / 60;

const stub = (cluster: number) =>
  ({
    m: 1,
    P: 1,
    state: { ...NEUTRAL_STATE, cluster },
  }) as unknown as Modulation;

function grown(cluster: number, seconds = 20) {
  const g = createGrowth(base, createRandom(1));
  const tr = createTransport(
    g,
    { density: 0.5, scale: 1 },
    createRandom(1 ^ 0x9e3779b9),
    stub(cluster),
  );
  for (let s = 0; s < 60 * seconds; s++) {
    g.step(STEP);
    tr.step(STEP);
  }
  return { g, tr };
}

const isBead = (tr: Transport, i: number) =>
  tr.kind[i] === 0 && tr.slot[i] >= 0;

/** Drawn position of nucleus i along its hypha: the simulated one plus ox, oy along the segment. */
function drawnAlong(g: Growth, tr: Transport, i: number) {
  const s = tr.seg[i];
  const dx = g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]];
  const dy = g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]];
  const len = Math.hypot(dx, dy);
  return (
    g.segPos[s] -
    (1 - tr.t[i]) * g.segLen[s] +
    (tr.ox[i] * dx + tr.oy[i] * dy) / len
  );
}

/** CV of the gaps between drawn beads, in slot spacings, per lane of the living hyphae. */
function gapCv(g: Growth, tr: Transport) {
  const c = tr.conveyor;
  const pos = new Map<number, number[]>();
  for (let i = 0; i < tr.regulars(); i++) {
    const h = g.segHypha[tr.seg[i]];
    if (!isBead(tr, i) || g.hyphaDeath[h] >= 0) continue;
    const key = 4 * h + tr.slotLane[i];
    pos.set(key, [...(pos.get(key) ?? []), drawnAlong(g, tr, i)]);
  }
  const gaps: number[] = [];
  for (const [key, x] of pos) {
    x.sort((a, b) => a - b);
    for (let j = 1; j < x.length; j++)
      gaps.push((x[j] - x[j - 1]) / c.d0[key >> 2]);
  }
  const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  const sd = Math.sqrt(
    gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length,
  );
  return sd / mean;
}

const runs: Record<number, { g: Growth; tr: Transport }> = {};

describe('cluster', () => {
  beforeAll(() => {
    for (const c of [0, 0.5, 1]) runs[c] = grown(c);
  });

  it('cluster changes the drawing only', () => {
    const a = runs[0.5].tr;
    expect(a.ox.subarray(0, a.count).every((v) => v === 0)).toBe(true);
    expect(a.oy.subarray(0, a.count).every((v) => v === 0)).toBe(true);
    for (const c of [0, 1]) {
      const b = runs[c].tr;
      expect(b.count).toBe(a.count);
      for (const k of ['x', 'y', 'seg', 't', 'slot', 'slotLane'] as const)
        expect(b[k].subarray(0, b.count)).toEqual(a[k].subarray(0, a.count));
      expect(b.ox.subarray(0, b.count)).not.toEqual(a.ox.subarray(0, a.count));
    }
  });

  it('the offset adds no pop, and a runner sheds it within HAND_S', () => {
    const { g, tr } = grown(1);
    const c = tr.conveyor;
    let prev = new Map<number, number[]>(); // uid → x, y, ox, oy
    const since = new Map<number, number>(); // uid → steps as a runner with an offset
    let samples = 0;
    let pop = 0; // largest drawn move beyond the simulated move per step, in slot spacings
    let longest = 0;
    for (let s = 0; s < 600; s++) {
      g.step(STEP);
      tr.step(STEP);
      const now = new Map<number, number[]>();
      for (let i = 0; i < tr.count; i++) {
        const u = tr.uid[i];
        const v = [tr.x[i], tr.y[i], tr.ox[i], tr.oy[i]];
        now.set(u, v);
        const h = g.segHypha[tr.seg[i]];
        const was = prev.get(u);
        if (was && h < c.count && c.len[h] > 0) {
          samples++;
          const sim = Math.hypot(v[0] - was[0], v[1] - was[1]);
          const drawn = Math.hypot(
            v[0] + v[2] - was[0] - was[2],
            v[1] + v[3] - was[1] - was[3],
          );
          pop = Math.max(pop, (drawn - sim) / c.d0[h]);
        }
        const off = tr.ox[i] !== 0 || tr.oy[i] !== 0;
        if (tr.kind[i] === 1 && off) {
          const n = (since.get(u) ?? 0) + 1;
          since.set(u, n);
          longest = Math.max(longest, n);
        } else since.delete(u);
      }
      prev = now;
    }
    expect(samples).toBeGreaterThan(10000);
    expect(pop).toBeLessThan(0.15); // the full-step bunching eases a little faster
    // a full-step offset takes up to 1.5 × HAND_S to shed; shedding it faster pops
    expect(longest * STEP).toBeLessThanOrEqual(1.5 * HAND_S + 2 * STEP);
  });

  it('beads are drawn on the hypha, around bends too', () => {
    const { g, tr } = runs[1];
    let n = 0;
    let worst = 0; // drawn distance off the centreline beyond the lateral place, in widths
    for (let i = 0; i < tr.regulars(); i++) {
      const h = g.segHypha[tr.seg[i]];
      if (!isBead(tr, i) || g.hyphaDeath[h] >= 0) continue;
      if (tr.ox[i] === 0 && tr.oy[i] === 0) continue;
      const x = tr.x[i] + tr.ox[i];
      const y = tr.y[i] + tr.oy[i];
      let dist = Number.POSITIVE_INFINITY;
      for (let s = 0; s < g.segA.length; s++) {
        if (g.segHypha[s] !== h) continue;
        const ax = g.nodeX[g.segA[s]];
        const ay = g.nodeY[g.segA[s]];
        const dx = g.nodeX[g.segB[s]] - ax;
        const dy = g.nodeY[g.segB[s]] - ay;
        const l2 = dx * dx + dy * dy;
        const t =
          l2 > 0
            ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2))
            : 0;
        dist = Math.min(dist, Math.hypot(x - ax - t * dx, y - ay - t * dy));
      }
      const w = g.segWidth[tr.seg[i]];
      const lat = Math.abs(tr.lat[i]) * lateralRoom(w, tr.size[i], 1);
      worst = Math.max(worst, (dist - lat) / w);
      n++;
    }
    expect(n).toBeGreaterThan(50);
    expect(worst).toBeLessThan(0.05);
  });

  it('groups ride the conveyor', () => {
    const { g, tr } = grown(1, 30);
    const c = tr.conveyor;
    // uid → hypha, slot id and drawn position of the settled interior beads
    const beads = () => {
      const m = new Map<number, [number, number, number]>();
      for (let i = 0; i < tr.regulars(); i++) {
        const h = g.segHypha[tr.seg[i]];
        if (!isBead(tr, i) || g.hyphaDeath[h] >= 0 || tr.fade[i] < 1) continue;
        const x = drawnAlong(g, tr, i);
        if (x > c.d0[h] && x < c.len[h] - c.d0[h])
          m.set(tr.uid[i], [h, tr.slot[i], x]);
      }
      return m;
    };
    let checked = 0;
    let bad = 0;
    for (let rep = 0; rep < 60; rep++) {
      const before = beads();
      g.step(STEP);
      tr.step(STEP);
      const after = beads();
      const sum = new Map<string, { d: number; n: number; h: number }>();
      for (const [u, [h, k, x]] of before) {
        const w = after.get(u);
        if (!w || w[1] !== k) continue;
        const n = 3 + Math.floor(3 * hash01(g.hyphaKey[h], 83));
        const key = `${h}:${k - (((k % n) + n) % n)}`;
        const s = sum.get(key) ?? { d: 0, n: 0, h };
        s.d += w[2] - x;
        s.n++;
        sum.set(key, s);
      }
      for (const { d, n, h } of sum.values()) {
        if (n < 3) continue;
        checked++;
        if (Math.abs(d / n - c.u[h] * STEP) > 0.5) bad++;
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(bad / checked).toBeLessThan(0.02);
  });

  it('cluster 1 bunches, cluster 0 spreads', () => {
    const cv = [0, 0.5, 1].map((c) => gapCv(runs[c].g, runs[c].tr));
    expect(cv[2]).toBeGreaterThan(1.3 * cv[1]);
    expect(cv[0]).toBeLessThan(cv[1]);
  });
});
