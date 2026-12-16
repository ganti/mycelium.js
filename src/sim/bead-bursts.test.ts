import { beforeAll, describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { FADE_S, type Growth } from './growth';
import { base, emptyShare, run } from './test-utils';
import {
  createTransport,
  type Transport,
  type TransportParams,
} from './transport';

// bursts, deaths and compaction with beads on the conveyor (beadShare 0.77)
const STEP = 1 / 60;
const BS = 0.77;
const FADE_STEPS = FADE_S * 60;
const SLOW = 60_000; // ms: the first caller pays for the shared runs

const onRoot = (g: Growth, s: number) => g.hyphaParentSeg[g.segHypha[s]] < 0;
const depthOf = (g: Growth, tr: Transport, i: number) => {
  const s = tr.seg[i];
  const a = g.nodeDepth[g.segA[s]];
  return a + (g.nodeDepth[g.segB[s]] - a) * tr.t[i];
};
const hasChild = (g: Growth, h: number) =>
  g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
/** The childless branch holding the most nuclei (drain.test.ts). */
function fullestLeaf(g: Growth, tr: Transport): number {
  const n = new Map<number, number>();
  for (let i = 0; i < tr.count; i++) {
    const h = g.segHypha[tr.seg[i]];
    n.set(h, (n.get(h) ?? 0) + 1);
  }
  let best = -1;
  for (const [h, c] of n)
    if (
      g.hyphaOrder[h] >= 1 &&
      !hasChild(g, h) &&
      (best < 0 || c > (n.get(best) as number))
    )
      best = h;
  return best;
}
/** Lane-slots held by two beads at once. */
function shared(g: Growth, tr: Transport): number {
  const seen = new Set<number>();
  let n = 0;
  for (let i = 0; i < tr.regulars(); i++) {
    if (tr.kind[i] !== 0 || tr.slot[i] < 0) continue;
    const key =
      (g.segHypha[tr.seg[i]] * 4 + tr.slotLane[i]) * 2 ** 31 + tr.slot[i];
    if (seen.has(key)) n++;
    seen.add(key);
  }
  return n;
}

const nets: Growth[] = [];
const net = (seed: number) => {
  nets[seed] ??= run(base, seed);
  return nets[seed];
};

type Packet = { peak: number; before: number; after: number };
type Settle = {
  lifted: number; // beads a front carried, still there at the window's end
  back: number; // of those, beads again at some step since (later they may leave as runners)
  empty: number; // emptyShare at the window's end
  shared: number; // steps with a lane-slot held twice
  bad: number; // non-finite positions
};
const packets: Packet[] = [];
const settles: Settle[] = [];
const WINDOW = 5; // s after burst(1): the ensemble settles within it

describe('bursts with beads', () => {
  beforeAll(() => {
    for (const seed of [1, 2, 3, 4]) {
      // the 'bright, dense packet' setup (bursts.test.ts), with beads
      const g = net(seed);
      const tr = createTransport(
        g,
        {
          density: 0.2,
          scale: 1,
          turnover: false,
          beadShare: BS,
        },
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      const d0: number[] = [];
      for (let i = 0; i < tr.count; i++)
        if (onRoot(g, tr.seg[i])) d0.push(depthOf(g, tr, i));
      tr.burst(1);
      const r: Packet = { peak: 0, before: 0, after: 0 };
      for (let k = 1; k <= 180; k++) {
        tr.step(STEP);
        let c = 0;
        for (let i = 0; i < tr.count; i++)
          if (tr.glow[i] >= 5 / 6 && tr.fade[i] > 0.5) c++;
        r.peak = Math.max(r.peak, c);
        if (k !== 60) continue;
        const D = tr.frontD[0];
        const W = tr.frontW[0];
        const inBand = (d: number) => d >= 0.5 * D && d <= D + W;
        r.before = d0.filter(inBand).length;
        for (let i = 0; i < tr.count; i++)
          if (onRoot(g, tr.seg[i]) && inBand(depthOf(g, tr, i))) r.after++;
      }
      packets.push(r);
    }
    for (const seed of [1, 2, 3]) {
      // a full conveyor at the stream density, settled 10 s, then burst(1)
      const g = net(seed);
      const tr = createTransport(
        g,
        {
          density: 0.5,
          scale: 1,
          beadShare: BS,
        },
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 600; k++) tr.step(STEP);
      tr.burst(1);
      const s: Settle = { lifted: 0, back: 0, empty: 0, shared: 0, bad: 0 };
      const wasBead = new Set<number>();
      for (let i = 0; i < tr.regulars(); i++)
        if (tr.kind[i] === 0) wasBead.add(tr.uid[i]);
      const lifted = new Set<number>();
      const back = new Set<number>();
      for (let k = 1; k <= WINDOW * 60; k++) {
        tr.step(STEP);
        if (shared(g, tr) > 0) s.shared++;
        for (let i = 0; i < tr.count; i++) {
          if (!Number.isFinite(tr.x[i] + tr.y[i] + tr.t[i])) s.bad++;
          if (i >= tr.regulars()) continue;
          const u = tr.uid[i];
          if (tr.carried[i] && wasBead.has(u)) lifted.add(u);
          if (tr.kind[i] === 0 && lifted.has(u)) back.add(u);
        }
      }
      for (let i = 0; i < tr.regulars(); i++)
        if (lifted.has(tr.uid[i])) {
          s.lifted++;
          if (back.has(tr.uid[i])) s.back++;
        }
      s.empty = emptyShare(g, tr);
      settles.push(s);
    }
  }, SLOW);

  it('bursts still read as a bright packet', () => {
    const peak = packets.reduce((a, r) => a + r.peak, 0);
    const before = packets.reduce((a, r) => a + r.before, 0);
    const after = packets.reduce((a, r) => a + r.after, 0);
    // bursts.test.ts bounds: ensemble peak 626-661, wake 1.50-1.79; no lift 208-213, 1.40-1.55
    expect(peak).toBeGreaterThanOrEqual(558);
    expect(after / before).toBeGreaterThanOrEqual(1.45);
  });

  it('a burst through a full conveyor re-settles', () => {
    // ensemble: 0.955–0.986 of lifted beads resettle in 5 s; worst unsettled 0.045 + 15 %
    for (const s of settles) {
      expect(s.bad).toBe(0);
      expect(s.shared).toBe(0);
      expect(s.lifted).toBeGreaterThan(0);
      expect(s.back / s.lifted).toBeGreaterThanOrEqual(0.945);
      expect(s.empty).toBeLessThanOrEqual(0.05);
    }
  });
});

const drainParams: TransportParams = {
  density: 0.5,
  scale: 1,
  turnover: true,
  beadShare: BS,
};

describe('deaths and compaction with beads', () => {
  it(
    'dying rows drain',
    () => {
      // the drain scenario (drain.test.ts): kill the fullest leaf, fade, compact, 1 s more
      for (const seed of [1, 2, 3]) {
        const g = run({ ...base, width: 1200, height: 800 }, seed);
        const tr = createTransport(
          g,
          drainParams,
          createRandom(seed ^ 0x9e3779b9),
        );
        for (let k = 0; k < 60; k++) {
          g.step(STEP);
          tr.step(STEP);
        }
        g.kill([fullestLeaf(g, tr)]);
        const cohort = new Set(g.dying[g.dying.length - 1].segs);
        const at = new Set<number>();
        for (let i = 0; i < tr.count; i++)
          if (cohort.has(tr.seg[i])) at.add(tr.uid[i]);
        let survived = 0;
        let leftOn = 0;
        let entered = 0; // steps × nuclei on the cohort that were not there at the kill
        for (let k = 0; k <= FADE_STEPS; k++) {
          g.step(STEP);
          tr.step(STEP);
          for (let i = 0; i < tr.count; i++)
            if (cohort.has(tr.seg[i]) && !at.has(tr.uid[i])) entered++;
        }
        for (let i = 0; i < tr.count; i++)
          if (cohort.has(tr.seg[i])) leftOn++;
          else if (at.has(tr.uid[i])) survived++;
        g.compactNow();
        for (let k = 0; k < 60; k++) {
          g.step(STEP);
          tr.step(STEP);
        }
        expect(at.size).toBeGreaterThan(0);
        expect(leftOn).toBe(0);
        // rows never carry beads onto a dying tail (a fusion into it); null (carried onto it) 492
        expect(entered).toBe(0);
        // per seed: ensemble 0.783–0.961; null (beads sink in place) 0.026
        expect(survived / at.size, `seed ${seed}`).toBeGreaterThanOrEqual(0.7);
      }
    },
    SLOW,
  );

  it(
    'compaction keeps the conveyor',
    () => {
      // twin runs (compact.test.ts): a leaf dies and fades, then one run compacts, the other not
      const twin = (compact: boolean) => {
        const g = run(base, 1);
        const tr = createTransport(
          g,
          drainParams,
          createRandom(1 ^ 0x9e3779b9),
        );
        for (let k = 0; k < 300; k++) {
          g.step(STEP);
          tr.step(STEP);
        }
        g.kill([fullestLeaf(g, tr)]);
        for (let k = 0; k <= FADE_STEPS; k++) {
          g.step(STEP);
          tr.step(STEP);
        }
        if (compact) g.compactNow();
        expect(g.compactions).toBe(compact ? 1 : 0);
        for (let k = 0; k < 180; k++) {
          g.step(STEP);
          tr.step(STEP);
        }
        const beads: number[][] = [];
        for (let i = 0; i < tr.regulars(); i++)
          if (tr.kind[i] === 0)
            beads.push([tr.uid[i], tr.x[i], tr.y[i], tr.slot[i]]);
        beads.sort((a, b) => a[0] - b[0]);
        const fills: number[][] = [];
        for (let h = 0; h < g.hyphaKey.length; h++)
          if (g.hyphaDeath[h] < 0)
            fills.push([g.hyphaKey[h], tr.conveyorFill(h)]);
        return { beads, fills };
      };
      const a = twin(true);
      const b = twin(false);
      expect(a.beads.length).toBeGreaterThan(50);
      expect(a.beads).toEqual(b.beads);
      expect(a.fills).toEqual(b.fills);
    },
    SLOW,
  );
});
