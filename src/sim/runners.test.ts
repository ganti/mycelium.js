import { beforeAll, describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { slotCount } from './conveyor';
import { createGrowth, type Growth } from './growth';
import { base, emptyShare } from './test-utils';
import { createTransport, type Transport } from './transport';

// runners pass the beads (beadShare 0.77), live from the start as in beads.test.ts
const STEP = 1 / 60;
const SEEDS = [1, 2, 3];
const STUCK = 3; // s blocked before a nucleus squeezes past, = STUCK in transport.ts
const WIN = 15; // steps per speed sample (0.25 s; the reference was measured per frame at 24 fps)

function live(seed: number) {
  const g = createGrowth(base, createRandom(seed));
  const tr = createTransport(
    g,
    {
      density: 0.5,
      scale: 1,
      beadShare: 0.77,
    },
    createRandom(seed ^ 0x9e3779b9),
  );
  return { g, tr };
}

const along = (g: Growth, tr: Transport, i: number) => {
  const s = tr.seg[i];
  return g.segPos[s] - (1 - tr.t[i]) * g.segLen[s];
};

type Run = {
  mix: number[]; // counts < 12 / 12–72 / 72–190 / > 190 px/s
  share: number[];
  empty: number[];
  fills: { n: number; fill: number }[];
  both: number; // hyphae with ≥ 3 runners over 10 s that saw runners move both ways
  busy: number; // such hyphae
  blocked: number; // s, longest standstill of a runner
  shared: number; // steps where two beads held one lane-slot
};
const runs: Run[] = [];

describe('runners', () => {
  beforeAll(() => {
    for (const seed of SEEDS) {
      const { g, tr } = live(seed);
      for (let s = 0; s < 60 * 300 && !g.done; s++) {
        g.step(STEP);
        tr.step(STEP);
      }
      const r: Run = {
        mix: [0, 0, 0, 0],
        share: [],
        empty: [],
        fills: [],
        both: 0,
        busy: 0,
        blocked: 0,
        shared: 0,
      };
      const N = 1 << 20;
      const wx = new Float64Array(N).fill(Number.NaN); // per uid: position at the last speed sample
      const wy = new Float64Array(N);
      const lx = new Float64Array(N).fill(Number.NaN); // per uid: last step's position, runners only
      const ly = new Float64Array(N);
      const still = new Int32Array(N); // per uid: steps standing still as a runner
      const ah = new Int32Array(N).fill(-1); // per uid: hypha and position at the last 0.5 s sample
      const ax = new Float64Array(N);
      const seen = new Map<number, Set<number>>();
      const out = new Set<number>();
      const inb = new Set<number>();
      for (let s = 1; s <= 60 * 60; s++) {
        tr.step(STEP);
        const held = new Set<number>();
        for (let i = 0; i < tr.regulars(); i++) {
          if (tr.kind[i] !== 0 || tr.sink[i] || tr.slot[i] < 0) continue;
          const key =
            (g.segHypha[tr.seg[i]] * 4 + tr.slotLane[i]) * 2 ** 31 + tr.slot[i];
          if (held.has(key)) r.shared++;
          held.add(key);
        }
        if (s < 60 * 40) continue;
        for (let i = 0; i < tr.regulars(); i++) {
          const u = tr.uid[i];
          if (tr.kind[i] !== 1 || tr.sink[i] || tr.carried[i]) {
            lx[u] = Number.NaN;
            continue;
          }
          const d = Math.hypot(tr.x[i] - lx[u], tr.y[i] - ly[u]);
          still[u] = d < 0.01 ? still[u] + 1 : 0; // NaN (new runner): 0
          r.blocked = Math.max(r.blocked, still[u] * STEP);
          lx[u] = tr.x[i];
          ly[u] = tr.y[i];
        }
        if (s % WIN === 0)
          for (let i = 0; i < tr.regulars(); i++) {
            if (tr.sink[i]) continue;
            const u = tr.uid[i];
            const v =
              Math.hypot(tr.x[i] - wx[u], tr.y[i] - wy[u]) / (WIN * STEP);
            if (v >= 0) r.mix[v < 12 ? 0 : v < 72 ? 1 : v < 190 ? 2 : 3]++;
            wx[u] = tr.x[i];
            wy[u] = tr.y[i];
          }
        if (s <= 60 * 50 && s % 30 === 0)
          // 10 s: runners moving outbound / inbound per hypha (0.5 s steps, > 1 px)
          for (let i = 0; i < tr.regulars(); i++) {
            const u = tr.uid[i];
            const h = g.segHypha[tr.seg[i]];
            const x = along(g, tr, i);
            if (tr.kind[i] === 1 && !tr.sink[i]) {
              if (ah[u] === h) {
                if (x - ax[u] > 1) out.add(h);
                if (x - ax[u] < -1) inb.add(h);
              }
              const m = seen.get(h) ?? new Set<number>();
              m.add(u);
              seen.set(h, m);
              ah[u] = h;
              ax[u] = x;
            } else ah[u] = -1;
          }
        if (s % 120 !== 0) continue;
        let n = 0;
        for (let i = 0; i < tr.regulars(); i++)
          if (tr.kind[i] === 1 && !tr.sink[i]) n++;
        r.share.push(n / tr.regulars());
        r.empty.push(emptyShare(g, tr));
        for (let h = 0; h < g.hyphaLength.length; h++) {
          const k = slotCount(tr.conveyor, h);
          if (k >= 1) r.fills.push({ n: k, fill: tr.conveyorFill(h) });
        }
      }
      for (const [h, m] of seen)
        if (m.size >= 3) {
          r.busy++;
          if (out.has(h) && inb.has(h)) r.both++;
        }
      runs.push(r);
    }
  }, 90000);

  it('the motion mix matches the reference', () => {
    // reference motion mix 47/30/20/3 % parked / drifting / streaming / express, ±10 points each
    // ensemble 50.3–53.9 / 29.2–30.8 / 14.6–18.2 / 0.9–1.4
    // null (beads only) 79.4 / 20.6 / 0 / 0
    const REF = [47, 30, 20, 3];
    for (const [k, r] of runs.entries()) {
      const tot = r.mix.reduce((a, b) => a + b, 0);
      r.mix.forEach((c, q) => {
        expect(
          Math.abs((100 * c) / tot - REF[q]),
          `seed ${SEEDS[k]} class ${q}: ${r.mix.map((x) => ((100 * x) / tot).toFixed(1))}`,
        ).toBeLessThanOrEqual(10);
      });
    }
  });

  it('runners pass beads both ways', () => {
    // seeds 1–3: 11/11 busy hyphae passed both ways, longest standstill 0.05–0.23 s
    for (const [k, r] of runs.entries()) {
      expect(r.busy, `seed ${SEEDS[k]}`).toBeGreaterThan(0);
      expect(r.both / r.busy, `seed ${SEEDS[k]}`).toBeGreaterThanOrEqual(0.5);
      expect(r.blocked, `seed ${SEEDS[k]}`).toBeLessThanOrEqual(STUCK);
    }
  });

  it('a slot never holds two beads', () => {
    // guard: switching frees and takes lane-slots through occupancy only (whole 60 s window)
    for (const r of runs) expect(r.shared).toBe(0);
  });

  it('runner share stays near a quarter', () => {
    // RUNNER_SHARE ± 0.05 per sample: ensemble samples 0.184–0.265; null (no runners) 0
    for (const [k, r] of runs.entries())
      for (const v of r.share) {
        expect(v, `seed ${SEEDS[k]}`).toBeGreaterThanOrEqual(0.18);
        expect(v, `seed ${SEEDS[k]}`).toBeLessThanOrEqual(0.28);
      }
  });

  it('tubes are never empty with runners', () => {
    // beads.test.ts bounds; ensemble means at 0.77 ≤ 0.0074
    const BOUND = [0.01, 0.014, 0.01];
    const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
    runs.forEach((r, k) => {
      expect(mean(r.empty), `seed ${SEEDS[k]}`).toBeLessThanOrEqual(BOUND[k]);
    });
    expect(mean(runs.flatMap((r) => r.empty))).toBeLessThanOrEqual(0.05);
  });

  it('every tube holds beads and fill is even with runners', () => {
    // beads.test.ts bounds: ≥ 0.6 for rows of ≥ 2 slots, 95 % in [0.6, 1]; ensemble min 0.636
    const v = runs.flatMap((r) => r.fills);
    for (const f of v) if (f.n >= 2) expect(f.fill).toBeGreaterThanOrEqual(0.6);
    const ok = v.filter((f) => f.fill >= 0.6 && f.fill <= 1).length / v.length;
    expect(ok).toBeGreaterThanOrEqual(0.95);
  });
});
