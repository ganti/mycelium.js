import { describe, expect, it, vi } from 'vitest';
import { hash01 } from '../noise';
import { createRandom } from '../random';
import {
  advance,
  createConveyor,
  hyphaSegAt,
  layout,
  slotCount,
  slotPos,
} from './conveyor';
import { createGrowth, type Growth } from './growth';
import { base, run } from './test-utils';

const small = { ...base, width: 400, height: 300 };
const DENSITY = 0.5;

/** The transport's target, perArea and each hypha's mean width over living segments. */
function area(g: Growth) {
  let a = 0;
  const wa: number[] = [];
  const wl: number[] = [];
  for (let s = 0; s < g.segA.length; s++) {
    if (g.segDeath[s] >= 0) continue;
    a += g.segWidth[s] * g.segLen[s];
    const h = g.segHypha[s];
    wa[h] = (wa[h] ?? 0) + g.segWidth[s] * g.segLen[s];
    wl[h] = (wl[h] ?? 0) + g.segLen[s];
  }
  const target = Math.floor((0.2 * DENSITY * g.livingLength) / 1);
  return {
    target,
    perArea: target / a,
    mean: (h: number) => (wa[h] ?? 0) / (wl[h] || 1),
  };
}

const hyphae = (g: Growth) => g.hyphaLength.length;

describe('conveyor layout', () => {
  it('capacity matches the bead share of the target', () => {
    for (const seed of [1, 2, 3])
      for (const share of [1, 0.77]) {
        const g = run(small, seed);
        const { target, perArea } = area(g);
        const c = createConveyor();
        layout(c, g, perArea, share, 1);
        let cap = 0;
        for (let h = 0; h < hyphae(g); h++) cap += slotCount(c, h) * c.lanes[h];
        const want = (target * share) / 0.85;
        expect(
          Math.abs(cap / want - 1),
          `seed ${seed} share ${share}`,
        ).toBeLessThan(0.1);
      }
  }, 60000);

  it('wide tubes use lanes, not extra capacity', () => {
    const g = run(small, 1);
    const { perArea, mean } = area(g);
    const c = createConveyor();
    const scale = 1;
    layout(c, g, perArea, 1, scale);
    const seen = new Set<number>();
    for (let h = 0; h < hyphae(g); h++) {
      const w = mean(h);
      const lanes = w > 12 * scale ? 3 : w > 6 * scale ? 2 : 1;
      expect(c.lanes[h]).toBe(lanes);
      seen.add(lanes);
      // capacity per unit area is the same for every lane count
      expect((c.lanes[h] / c.d0[h] / w) * 0.85).toBeCloseTo(perArea, 9);
    }
    expect(seen.size).toBeGreaterThan(1);
  }, 60000);

  it('slots never enter the apex zone', () => {
    const g = createGrowth(small, createRandom(2));
    const c = createConveyor();
    let live = 0;
    for (let i = 0; i < 60 * 12; i++) {
      g.step(1 / 60);
      if (i % 30) continue;
      const { perArea } = area(g);
      layout(c, g, perArea, 1, 1);
      for (let h = 0; h < hyphae(g); h++) {
        const n = slotCount(c, h);
        if (g.hyphaAlive[h] && n > 0) live++;
        for (let k = 0; k < n; k++)
          expect(slotPos(c, h, c.first[h] + k)).toBeLessThanOrEqual(c.len[h]);
        if (g.hyphaAlive[h] && c.len[h] > 0)
          expect(c.len[h]).toBeLessThan(g.hyphaLength[h]);
      }
    }
    expect(live).toBeGreaterThan(0);
  }, 60000);

  it('slots appear at the base and leave at the end', () => {
    const g = run(small, 1);
    const { perArea } = area(g);
    const c = createConveyor();
    layout(c, g, perArea, 1, 1);
    let h = 0;
    while (slotCount(c, h) < 3) h++;
    c.u[h] = g.hyphaOrder[h] === 0 ? 10 : 4 + 4 * hash01(g.hyphaKey[h], 72);
    c.phase[h] = c.d0[h] * 0.5; // mid-way, so the last slot sits well inside
    const n = slotCount(c, h);
    const first = c.first[h];
    const before = Array.from({ length: n }, (_, i) =>
      slotPos(c, h, first + i),
    );
    const left = advance(c, h, c.d0[h] / c.u[h]);
    expect(left).toBeLessThanOrEqual(1);
    // the slot ids that remain moved by exactly d0; a new one sits at the base
    const kept = n - left;
    expect(c.first[h]).toBe(first - 1);
    for (let i = 0; i < kept; i++)
      expect(slotPos(c, h, first + i)).toBeCloseTo(before[i] + c.d0[h], 6);
    expect(slotPos(c, h, c.first[h])).toBeLessThan(c.d0[h]);
  }, 60000);

  it('exactly one slot leaves per d0 of drift on a long hypha', () => {
    const g = run(small, 1);
    const { perArea } = area(g);
    const c = createConveyor();
    layout(c, g, perArea, 1, 1);
    let h = 0;
    while (slotCount(c, h) < 3) h++;
    c.u[h] = g.hyphaOrder[h] === 0 ? 10 : 4 + 4 * hash01(g.hyphaKey[h], 72);
    let out = 0;
    const steps = 50;
    for (let i = 0; i < steps; i++) out += advance(c, h, c.d0[h] / c.u[h] / 10);
    expect(out).toBe(5);
  }, 60000);

  it('re-layout keeps phase and slot ids of unchanged hyphae', () => {
    const g = run(small, 1);
    const { perArea } = area(g);
    const c = createConveyor();
    layout(c, g, perArea, 1, 1);
    for (let i = 0; i < 37; i++)
      for (let h = 0; h < hyphae(g); h++) advance(c, h, 1 / 60);
    const phase = Float64Array.from(c.phase.subarray(0, hyphae(g)));
    const first = Int32Array.from(c.first.subarray(0, hyphae(g)));
    layout(c, g, perArea, 1, 1);
    for (let h = 0; h < hyphae(g); h++) {
      expect(c.phase[h]).toBe(phase[h]);
      expect(c.first[h]).toBe(first[h]);
    }
  }, 60000);

  it('hyphaSegAt maps positions across a fusion split', () => {
    let checks = 0;
    let fusions = 0;
    for (const seed of [1, 2, 3]) {
      const g = run({ ...small, fusion: 1 }, seed);
      fusions += g.fusionNode.length;
      const out = { seg: -1, t: 0 };
      for (let h = 0; h < hyphae(g); h++) {
        for (let f = 0.013; f < 1; f += 0.071) {
          const pos = f * g.hyphaLength[h];
          // brute force: every segment of this hypha whose [start, end] holds pos
          const want: number[] = [];
          for (let s = 0; s < g.segA.length; s++)
            if (
              g.segHypha[s] === h &&
              g.segPos[s] - g.segLen[s] - 1e-9 <= pos &&
              pos <= g.segPos[s] + 1e-9
            )
              want.push(s);
          if (want.length === 0) continue;
          hyphaSegAt(g, h, pos, out);
          expect(want, `seed ${seed} hypha ${h} pos ${pos}`).toContain(out.seg);
          const a = g.segPos[out.seg] - g.segLen[out.seg];
          expect(a + out.t * g.segLen[out.seg]).toBeCloseTo(pos, 4);
          checks++;
        }
      }
    }
    expect(fusions).toBeGreaterThan(0);
    expect(checks).toBeGreaterThan(100);
  }, 60000);

  it('re-layout moves surviving slots by at most 0.1 d0 unless d0 changed', () => {
    const g = createGrowth(small, createRandom(2));
    const c = createConveyor();
    // per hypha: d0 and the positions of the slot ids k = first .. first + n - 1
    let prev: { d0: number; first: number; pos: number[] }[] = [];
    let total = 0;
    let changed = 0;
    let compared = 0;
    for (let i = 0; i < 60 * 20; i++) {
      g.step(1 / 60);
      if (i % 30) continue;
      layout(c, g, area(g).perArea, 1, 1);
      const cur = [];
      for (let h = 0; h < hyphae(g); h++) {
        const n = slotCount(c, h);
        const e = {
          d0: c.d0[h],
          first: c.first[h],
          pos: Array.from({ length: n }, (_, j) =>
            slotPos(c, h, c.first[h] + j),
          ),
        };
        cur.push(e);
        const o = prev[h];
        if (!o || o.pos.length === 0) continue;
        total++;
        if (Math.abs(e.d0 - o.d0) > 0.1 * o.d0) {
          changed++;
          continue;
        }
        for (let j = 0; j < o.pos.length; j++) {
          const k = o.first + j;
          if (k < e.first || k >= e.first + e.pos.length) continue;
          expect(
            Math.abs(e.pos[k - e.first] - o.pos[j]),
            `hypha ${h} slot ${k} at step ${i}`,
          ).toBeLessThanOrEqual(0.1 * o.d0);
          compared++;
        }
      }
      prev = cur;
    }
    expect(compared).toBeGreaterThan(500);
    // measured: 6 of 284 (2.1 %) hypha re-layouts change d0 (seed 2, 20 s, every 0.5 s)
    expect(changed / total).toBeLessThan(0.1);
  }, 60000);

  it('allocates nothing per advance', () => {
    const g = run(small, 1);
    const { perArea } = area(g);
    const c = createConveyor();
    layout(c, g, perArea, 1, 1);
    const out = { seg: -1, t: 0 };
    hyphaSegAt(g, 0, 1, out); // builds the index, which is growth-time work
    let made = 0;
    // biome-ignore lint/suspicious/noExplicitAny: a mixin forwards any constructor arguments
    type Ctor = new (...a: any[]) => object;
    const count = (C: Ctor) =>
      class extends C {
        // biome-ignore lint/suspicious/noExplicitAny: forwards any constructor arguments
        constructor(...a: any[]) {
          super(...a);
          made++;
        }
      };
    for (const C of [Float32Array, Float64Array, Int32Array])
      vi.stubGlobal(C.name, count(C));
    try {
      for (let k = 0; k < 120; k++)
        for (let h = 0; h < hyphae(g); h++) {
          advance(c, h, 1 / 60);
          hyphaSegAt(g, h, 0.5 * g.hyphaLength[h], out);
        }
    } finally {
      vi.unstubAllGlobals();
    }
    expect(made).toBe(0);
  }, 60000);
});
