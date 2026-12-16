import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { FADE_S, type Growth } from './growth';
import { base, run, watch } from './test-utils';
import {
  createTransport,
  MAX_NUCLEI,
  type Transport,
  type TransportParams,
} from './transport';

// nuclei on a mutating graph (deaths, compaction); primed 1200×800 runs are slow, shared per seed
const params: TransportParams = {
  density: 0.5,
  scale: 1,
  turnover: true,
};
const SEEDS = [1, 2, 3];
const SLOW = 30000; // ms: the first caller pays for the cached runs
const FADE_STEPS = FADE_S * 60;
const big = { ...base, width: 1200, height: 800 };
const hasChild = (g: Growth, h: number) =>
  g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
const dead = (g: Growth, s: number) =>
  g.segDeath[s] >= 0 && g.time - g.segDeath[s] >= FADE_S;

/** A grown network with a primed transport, settled for 1 s. */
function primed(seed: number) {
  const g = run(big, seed);
  const tr = createTransport(g, params, createRandom(seed ^ 0x9e3779b9));
  for (let k = 0; k < 60; k++) {
    g.step(1 / 60);
    tr.step(1 / 60);
  }
  return { g, tr };
}

/** The childless branch holding the most nuclei. */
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

/** Steps g (always, even when done: death runs on sim time) and tr via watch(). */
function follow(
  g: Growth,
  tr: Transport,
  steps: number,
  each: (k: number, gone: number[]) => void,
  before?: (k: number) => void,
) {
  watch(
    g,
    tr,
    steps,
    (k, _born, gone) => {
      each(k, gone);
      return undefined;
    },
    (k) => {
      if (g.done) g.step(1 / 60);
      before?.(k);
    },
  );
}

interface Drain {
  atKill: number; // uids on the cohort at kill time
  survived: number; // of those, alive off the cohort after the fade
  leftOn: number; // nuclei on the cohort after the fade
  entered: number; // nuclei not on the cohort at kill time seen on it later
  vanished: number; // nuclei gone with a last fade >= 0.5
  base: number;
  want: number;
}
const drainCache: Drain[] = [];
/** Kill the fullest leaf, fade it, compact, and run 1 s more. */
function drain(seed: number): Drain {
  if (drainCache[seed]) return drainCache[seed];
  const { g, tr } = primed(seed);
  const x = fullestLeaf(g, tr);
  g.kill([x]);
  const cohort = new Set(g.dying[g.dying.length - 1].segs);
  const at = new Set<number>();
  for (let i = 0; i < tr.count; i++)
    if (cohort.has(tr.seg[i])) at.add(tr.uid[i]);
  const r: Drain = {
    atKill: at.size,
    survived: 0,
    leftOn: 0,
    entered: 0,
    vanished: 0,
    base: 0,
    want: 0,
  };
  follow(
    g,
    tr,
    FADE_STEPS + 60,
    (k, gone) => {
      for (const f of gone) if (!(f < 0.5)) r.vanished++;
      if (k > FADE_STEPS) return; // ids change at the compaction
      for (let i = 0; i < tr.count; i++)
        if (cohort.has(tr.seg[i]) && !at.has(tr.uid[i])) r.entered++;
      if (k < FADE_STEPS) return;
      for (let i = 0; i < tr.count; i++)
        if (cohort.has(tr.seg[i])) r.leftOn++;
        else if (at.has(tr.uid[i])) r.survived++;
      r.base = tr.baseCount;
      r.want = Math.floor(0.2 * params.density * g.livingLength);
    },
    (k) => {
      if (k === FADE_STEPS + 1) g.compactNow();
    },
  );
  drainCache[seed] = r;
  return r;
}

describe('transport on a mutating graph', () => {
  it(
    'nuclei drain out of a dying hypha',
    () => {
      let at = 0;
      let survived = 0;
      for (const seed of SEEDS) {
        const r = drain(seed);
        expect(r.atKill).toBeGreaterThan(0);
        expect(r.leftOn).toBe(0);
        // per seed: without the squeeze-past rule a busy junction holds seeds 2, 3 at 8/96, 10/104
        expect(r.survived / r.atKill).toBeGreaterThanOrEqual(0.7);
        at += r.atKill;
        survived += r.survived;
      }
      // seeds 1-3 keep 96/96, 80/96, 86/104 (worst 0.83, x 0.85 -> 0.7); no death drain: <= 2/96
      expect(survived / at).toBeGreaterThanOrEqual(0.7);
    },
    SLOW,
  );

  it(
    'no nucleus enters a dying hypha',
    () => {
      for (const seed of SEEDS) expect(drain(seed).entered).toBe(0);
    },
    SLOW,
  );

  it(
    'deaths never make nuclei vanish instantly',
    () => {
      for (const seed of SEEDS) expect(drain(seed).vanished).toBe(0);
    },
    SLOW,
  );

  it(
    'the stream target follows the living length',
    () => {
      for (const seed of SEEDS) {
        const r = drain(seed);
        expect(r.base).toBe(r.want);
      }
    },
    SLOW,
  );

  it(
    'a burst across a death and a compaction stays healthy',
    () => {
      let carriedAtKill = 0; // the kill releases carried nuclei (pooled: the front must reach a leaf)
      for (const seed of SEEDS) {
        const { g, tr } = primed(seed);
        tr.burst(1);
        const KILL = 20; // mid-front: 0.33 s in, the front is ~130 px deep
        const SECOND = KILL + FADE_STEPS + 1;
        const COMPACT = SECOND + 15;
        let bad = 0;
        let x = -1;
        follow(
          g,
          tr,
          COMPACT + 120,
          () => {
            if (tr.count > MAX_NUCLEI) bad++;
            for (let i = 0; i < tr.count; i++) {
              const s = tr.seg[i];
              if (
                !(s >= 0 && s < g.segA.length) ||
                dead(g, s) ||
                !Number.isFinite(tr.x[i] + tr.y[i] + tr.t[i] + tr.vel[i]) ||
                !(tr.glow[i] >= 0 && tr.glow[i] <= 1)
              )
                bad++;
            }
          },
          (k) => {
            if (k === KILL) {
              x = fullestLeaf(g, tr);
              g.kill([x]);
              const cohort = new Set(g.dying[g.dying.length - 1].segs);
              for (let i = 0; i < tr.count; i++)
                if (cohort.has(tr.seg[i]) && tr.glow[i] >= 0.99)
                  carriedAtKill++;
            }
            if (k === SECOND) tr.burst(1);
            if (k === COMPACT) g.compactNow();
          },
        );
        expect(g.hyphaMap[x]).toBe(-1);
        expect(tr.burstsFired).toBe(2);
        expect(bad).toBe(0);
        // the routing fill counts stay exact through the compaction
        const n = new Array(g.hyphaKey.length).fill(0);
        for (let i = 0; i < tr.count; i++) n[g.segHypha[tr.seg[i]]]++;
        expect(tr.hyphaN.slice(0, n.length)).toEqual(n);
      }
      expect(carriedAtKill).toBeGreaterThan(0);
    },
    SLOW,
  );

  it(
    'a mass death under bursts finishes every fade before its compaction',
    () => {
      for (const seed of SEEDS) {
        const { g, tr } = primed(seed);
        tr.burst(1);
        const KILL = 40;
        // doomed at FADE_S − 1, faded over 0.5 s: nothing is left 0.4 s before the segment drops
        let late = 0;
        let vanished = 0;
        const c0 = g.compactions;
        follow(
          g,
          tr,
          KILL + FADE_STEPS + 120,
          (_k, gone) => {
            for (const f of gone) if (!(f < 0.5)) vanished++;
            for (let i = 0; i < tr.count; i++) {
              const d = g.segDeath[tr.seg[i]];
              if (d >= 0 && g.time - d > FADE_S - 0.4) late++;
            }
          },
          (k) => {
            // every branch: an automatic compaction follows the bury
            if (k === KILL)
              g.kill(g.hyphaOrder.flatMap((o, h) => (o >= 1 ? [h] : [])));
            if (k === KILL + 150 || k === KILL + 240) tr.burst(1);
          },
        );
        expect(g.compactions).toBe(c0 + 1);
        expect(late).toBe(0);
        expect(vanished).toBe(0);
      }
    },
    SLOW,
  );
});
