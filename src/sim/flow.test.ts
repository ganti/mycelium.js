import { beforeAll, describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth } from './growth';
import { createModulation, type Modulation, NEUTRAL_STATE } from './modulation';
import { assertGraph, base, emptyShare, run } from './test-utils';
import { createTransport, type Transport } from './transport';

// flow (m) and pulse (P) on the transport, through a stub modulation; no bursts, so no recoil
const STEP = 1 / 60;
const SEEDS = [1, 2];

type Stub = { m: number; P: number };
const stub = (m = 1, P = 1) =>
  ({ m, P, state: NEUTRAL_STATE }) as unknown as Modulation & Stub;

const beadPos = (g: Growth, tr: Transport, i: number) => {
  const s = tr.seg[i];
  return g.segPos[s] - (1 - tr.t[i]) * g.segLen[s];
};

/** Grown live (as beads.test.ts) at m = P = 1. */
function grown(seed: number, density = 0.5, mod = stub()) {
  const g = createGrowth(base, createRandom(seed));
  const tr = createTransport(
    g,
    { density, scale: 1 },
    createRandom(seed ^ 0x9e3779b9),
    mod,
  );
  for (let s = 0; s < 60 * 300 && !g.done; s++) {
    g.step(STEP);
    tr.step(STEP);
  }
  return { g, tr, mod };
}

function stats(g: Growth, tr: Transport) {
  const n = tr.regulars();
  let beads = 0;
  for (let i = 0; i < n; i++) if (tr.kind[i] === 0) beads++;
  return {
    fill: n / tr.baseCount,
    beads: beads / n,
    empty: emptyShare(g, tr),
  };
}

const median = (v: number[]) => {
  const s = v.slice().sort((a, b) => a - b);
  return s[s.length >> 1];
};
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

/** Runner displacement over one step, by index (NaN for a nucleus not tracked). */
function stepDisp(tr: Transport, keep: (i: number) => boolean) {
  const n = tr.count;
  const x = tr.x.slice(0, n);
  const y = tr.y.slice(0, n);
  const uid = tr.uid.slice(0, n);
  const ok = Array.from({ length: n }, (_, i) => keep(i));
  tr.step(STEP);
  return Array.from({ length: n }, (_, i) =>
    ok[i] && tr.uid[i] === uid[i]
      ? Math.hypot(tr.x[i] - x[i], tr.y[i] - y[i])
      : Number.NaN,
  );
}

describe('flow and pulse', () => {
  it('m reaches every runner within one step', () => {
    const { g, tr, mod } = grown(1, 0.05);
    const out = (i: number) =>
      tr.kind[i] === 1 &&
      tr.bound[i] > 0 &&
      !(tr.pause[i] > 0) &&
      g.segDeath[tr.seg[i]] < 0;
    const r: number[] = [];
    // few runners at this density: pool several switches, 1 s apart
    for (let k = 0; k < 5; k++) {
      mod.m = 1;
      for (let s = 0; s < 60; s++) tr.step(STEP);
      const before = stepDisp(tr, out);
      mod.m = 2;
      const after = stepDisp(tr, out);
      for (let i = 0; i < before.length; i++)
        if (before[i] > 0.3 && after[i] > 0) r.push(after[i] / before[i]);
    }
    expect(r.length).toBeGreaterThan(10);
    expect(Math.abs(median(r) - 2)).toBeLessThanOrEqual(0.1);
  });

  describe('steady state', () => {
    const res: Record<number, ReturnType<typeof stats>[]> = {
      0.5: [],
      1.5: [],
    };
    beforeAll(() => {
      // the ends of flow's range
      for (const m of [0.5, 1.5])
        for (const seed of SEEDS) {
          const { g, tr, mod } = grown(seed);
          mod.m = m;
          // the mean of samples every 2 s over the last 20 s
          const samples: ReturnType<typeof stats>[] = [];
          for (let s = 1; s <= 60 * 60; s++) {
            tr.step(STEP);
            if (s >= 60 * 40 && s % 120 === 0) samples.push(stats(g, tr));
          }
          const avg = {
            fill: mean(samples.map((x) => x.fill)),
            beads: mean(samples.map((x) => x.beads)),
            empty: mean(samples.map((x) => x.empty)),
          };
          res[m].push(avg);
        }
    }, 120000);

    for (const m of [0.5, 1.5])
      it(`at m = ${m}`, () => {
        for (const s of res[m]) {
          expect(s.fill).toBeGreaterThanOrEqual(0.95);
          expect(s.fill).toBeLessThanOrEqual(1.05);
          expect(s.empty).toBeLessThanOrEqual(0.02);
          expect(s.beads).toBeGreaterThanOrEqual(0.72);
          expect(s.beads).toBeLessThanOrEqual(0.85);
        }
      });
  });

  it('m·P ≥ 3 for 2 s keeps the fill and every nucleus on a living segment', () => {
    for (const seed of SEEDS)
      for (const P of [2, 2.5]) {
        const { g, tr, mod } = grown(seed);
        mod.m = 1.5;
        mod.P = P;
        let lo = Number.POSITIVE_INFINITY;
        let hi = 0;
        for (let s = 1; s <= 120; s++) {
          tr.step(STEP);
          const f = tr.regulars() / tr.baseCount;
          lo = Math.min(lo, f);
          hi = Math.max(hi, f);
          for (let i = 0; i < tr.count; i++) {
            const sg = tr.seg[i];
            expect(sg >= 0 && sg < g.segA.length && g.segDeath[sg] < 0).toBe(
              true,
            );
          }
        }
        expect(lo).toBeGreaterThanOrEqual(0.9);
        expect(hi).toBeLessThanOrEqual(1.05);
        assertGraph(g);
      }
  });

  it('pulse at flow 1 stays capped: m = 1.5 with P = 2.5 moves as m·P = 3', () => {
    const g = run(base, 1);
    const twin = (P: number) => {
      const mod = stub(1.5, P);
      const tr = createTransport(
        g,
        { density: 0.5, scale: 1 },
        createRandom(1 ^ 0x9e3779b9),
        mod,
      );
      for (let s = 0; s < 120; s++) tr.step(STEP);
      return tr;
    };
    const a = twin(2);
    const b = twin(2.5);
    expect(b.count).toBe(a.count);
    expect(Array.from(b.x.slice(0, b.count))).toEqual(
      Array.from(a.x.slice(0, a.count)),
    );
    expect(Array.from(b.y.slice(0, b.count))).toEqual(
      Array.from(a.y.slice(0, a.count)),
    );
  });

  it('pulse is outward only', () => {
    // twins on one finished graph: same seed, same steps, then one step apart
    const g = run(base, 1);
    const twin = () => {
      const mod = stub();
      const tr = createTransport(
        g,
        { density: 0.1, scale: 1 },
        createRandom(1 ^ 0x9e3779b9),
        mod,
      );
      for (let s = 0; s < 60 * 20; s++) tr.step(STEP);
      return { tr, mod };
    };
    const a = twin();
    const b = twin();
    const inbound = (i: number) => a.tr.kind[i] === 1 && a.tr.bound[i] < 0;
    const n = a.tr.count;
    const beadsBefore = Array.from({ length: n }, (_, i) =>
      a.tr.kind[i] === 0 ? beadPos(g, a.tr, i) : Number.NaN,
    );
    const u = Array.from(a.tr.conveyor.u);
    b.mod.P = 2;
    const da = stepDisp(a.tr, inbound);
    const db = stepDisp(b.tr, inbound);
    let same = 0;
    let tot = 0;
    for (let i = 0; i < n; i++)
      if (da[i] > 0) {
        tot++;
        if (Math.abs(db[i] - da[i]) < 1e-3) same++;
      }
    expect(tot).toBeGreaterThan(5);
    expect(same / tot).toBeGreaterThanOrEqual(0.9);
    // beads: B's extra travel over A is u·dt on their row
    const extra: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!(a.tr.kind[i] === 0 && b.tr.kind[i] === 0)) continue;
      if (a.tr.uid[i] !== b.tr.uid[i] || Number.isNaN(beadsBefore[i])) continue;
      const h = g.segHypha[a.tr.seg[i]];
      if (h !== g.segHypha[b.tr.seg[i]] || g.hyphaDeath[h] >= 0) continue;
      extra.push(
        beadPos(g, b.tr, i) - beadPos(g, a.tr, i) - (u[h] ?? 0) * STEP,
      );
    }
    expect(extra.length).toBeGreaterThan(20);
    const exact = extra.filter((e) => Math.abs(e) < 1e-3).length;
    expect(exact / extra.length).toBeGreaterThanOrEqual(0.9);
  });

  it('a pulse hit moves beads 3–7.5 px', () => {
    const g = run(base, 1);
    const twin = (mod?: Modulation) => {
      const tr = createTransport(
        g,
        { density: 0.5, scale: 1 },
        createRandom(1 ^ 0x9e3779b9),
        mod,
      );
      for (let s = 0; s < 60 * 20; s++) {
        mod?.step(STEP);
        tr.step(STEP);
      }
      return tr;
    };
    const ma = createModulation(1, false, () => true);
    const mb = createModulation(1, false, () => true);
    const a = twin(ma);
    const b = twin(mb);
    mb.latch({ pulse: 1 });
    for (let s = 0; s < 120; s++) {
      ma.step(STEP);
      mb.step(STEP);
      a.step(STEP);
      b.step(STEP);
    }
    const extra: number[] = [];
    for (let i = 0; i < Math.min(a.regulars(), b.regulars()); i++) {
      if (!(a.kind[i] === 0 && b.kind[i] === 0) || a.uid[i] !== b.uid[i])
        continue;
      if (g.segHypha[a.seg[i]] !== g.segHypha[b.seg[i]]) continue;
      extra.push(beadPos(g, b, i) - beadPos(g, a, i));
    }
    // the median: a bead re-slotted in one twin only reads hundreds of px
    const x = median(extra);
    const q = extra.slice().sort((a, b) => a - b);
    expect(extra.length).toBeGreaterThan(20);
    // ∫env ≈ 0.215 s × 1.5 (P = 1 + 1.5·env) × u 8–11 px/s
    expect(x).toBeGreaterThanOrEqual(3);
    expect(x).toBeLessThanOrEqual(7.5);
    expect(q[Math.floor(0.9 * q.length)]).toBeLessThanOrEqual(7.5);
  });

  it('the drain ignores m', () => {
    // drain.test.ts's core assertion: a dying leaf is empty when its fade ends
    const big = { ...base, width: 1200, height: 800 };
    const emptyAt: Record<number, number> = {};
    for (const m of [1, 0.5, 2]) {
      const g = run(big, 1);
      const mod = stub(m);
      const tr = createTransport(
        g,
        { density: 0.5, scale: 1, turnover: true },
        createRandom(1 ^ 0x9e3779b9),
        mod,
      );
      for (let k = 0; k < 60; k++) {
        g.step(STEP);
        tr.step(STEP);
      }
      const n = new Map<number, number>();
      for (let i = 0; i < tr.count; i++) {
        const h = g.segHypha[tr.seg[i]];
        n.set(h, (n.get(h) ?? 0) + 1);
      }
      const leaf = (h: number) =>
        g.hyphaOrder[h] >= 1 &&
        !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
      let x = -1;
      for (const [h, c] of n)
        if (leaf(h) && (x < 0 || c > (n.get(x) as number))) x = h;
      g.kill([x]);
      const cohort = new Set(g.dying[g.dying.length - 1].segs);
      const at = [...Array(tr.count).keys()].filter((i) =>
        cohort.has(tr.seg[i]),
      ).length;
      let t = -1;
      for (let k = 1; k <= FADE_S * 60; k++) {
        g.step(STEP);
        tr.step(STEP);
        let on = 0;
        for (let i = 0; i < tr.count; i++) if (cohort.has(tr.seg[i])) on++;
        if (on === 0 && t < 0) t = k / 60;
        if (on > 0) t = -1;
      }
      expect(at).toBeGreaterThan(0);
      expect(t).toBeGreaterThan(0);
      emptyAt[m] = t;
    }
    for (const m of [0.5, 2])
      expect(Math.abs(emptyAt[m] - emptyAt[1])).toBeLessThan(0.5);
  }, 60000);
});
