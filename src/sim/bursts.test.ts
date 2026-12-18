import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, type Growth } from './growth';
import { createModulation } from './modulation';
import {
  autoBursts,
  base,
  PILE_K,
  PILE_MAX,
  pileMeter,
  run,
} from './test-utils';
import {
  createTransport,
  MAX_BURSTS,
  MAX_NUCLEI,
  type Transport,
  type TransportParams,
} from './transport';

// transient burst nuclei (split from transport.test.ts for the time budget)
const params: TransportParams = {
  density: 0.4,
  scale: 1,
  turnover: false, // index-tracking tests: sinks swap-remove, division appends
};
const STEP = 1 / 60;
const SEEDS = [1, 2, 3];

const nets: Growth[] = [];
const net = (seed: number) => {
  nets[seed] ??= run({ ...base, width: 1200, height: 800 }, seed);
  return nets[seed];
};
const transport = (g: Growth, seed: number) =>
  createTransport(g, params, createRandom(seed ^ 0x9e3779b9));
/** Nearly all runners; turnover off keeps regulars in [0, baseCount), alpha 1 only there. */
const transportRunners = (g: Growth, seed: number) =>
  createTransport(
    g,
    { ...params, beadShare: 0.001 },
    createRandom(seed ^ 0x9e3779b9),
  );

const depthOf = (g: Growth, tr: Transport, i: number) => {
  const s = tr.seg[i];
  const a = g.nodeDepth[g.segA[s]];
  return a + (g.nodeDepth[g.segB[s]] - a) * tr.t[i];
};

/** A nucleus in contact ahead of i in its tube (1.6·(r_i + r_j) along, r_i + r_j across). */
function blocked(g: Growth, tr: Transport, i: number): boolean {
  const mx = Math.cos(tr.angle[i]) * tr.dir[i];
  const my = Math.sin(tr.angle[i]) * tr.dir[i];
  const a = tr.seg[i];
  for (let j = 0; j < tr.count; j++) {
    const b = tr.seg[j];
    if (
      j === i ||
      (g.segHypha[a] !== g.segHypha[b] &&
        g.segA[a] !== g.segA[b] &&
        g.segA[a] !== g.segB[b] &&
        g.segB[a] !== g.segA[b] &&
        g.segB[a] !== g.segB[b])
    )
      continue;
    const dx = tr.x[j] - tr.x[i];
    const dy = tr.y[j] - tr.y[i];
    const along = dx * mx + dy * my;
    const rs = 1.9 * (tr.size[i] + tr.size[j]);
    if (along > 0 && along <= 1.6 * rs && Math.abs(dx * my - dy * mx) < rs)
      return true;
  }
  return false;
}

/** Segment s is on a root hypha (one of the start tips' hyphae). */
const onRoot = (g: Growth, s: number) => g.hyphaParentSeg[g.segHypha[s]] < 0;

/** Peak glowing count (glow, fade > 0.5) in the 1st second after burst(1), growth shifted by k. */
function peakGlow(seed: number, k: number): number {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(base, r);
  for (let s = 0; s < 60 * 300 && !g.done; s++) g.step(STEP);
  const tr = createTransport(
    g,
    { ...params, density: 0.2 },
    createRandom(seed ^ 0x9e3779b9),
  );
  for (let q = 0; q < 60; q++) tr.step(STEP);
  tr.burst(1);
  let peak = 0;
  for (let q = 0; q < 60; q++) {
    tr.step(STEP);
    let c = 0;
    for (let i = 0; i < tr.count; i++)
      if (tr.glow[i] > 0.5 && tr.fade[i] > 0.5) c++;
    peak = Math.max(peak, c);
  }
  return peak;
}

describe('burst packets', () => {
  it('overlapping bursts: each share fades over its own 2 s', () => {
    const g = run({ ...base, width: 400, height: 300 }, 1);
    const tr = createTransport(
      g,
      {
        density: 0.5,
        scale: 1,
        turnover: false,
      },
      createRandom(7),
    );
    for (let k = 0; k < 120; k++) tr.step(STEP);
    const trans: number[] = [];
    for (let k = 0; k < 60 * 8; k++) {
      if (k === 0 || k === 60) tr.burst(1);
      tr.step(STEP);
      trans.push(tr.count - tr.regulars());
    }
    const peak = Math.max(...trans);
    const at = trans.findIndex(
      (n, k) => k > trans.indexOf(peak) && n <= 0.25 * peak,
    );
    const zero = trans.findIndex((n, k) => k > at && n === 0);
    expect(peak).toBeGreaterThan(20);
    expect(at).toBeGreaterThan(0);
    expect(zero).toBeGreaterThan(at);
    // the last quarter drains at one share's rate (~1 s), not two (~0.5 s)
    expect((zero - at) * STEP).toBeGreaterThanOrEqual(0.8);
  });
  it('more than 32 front ends within 2 s (fade queue overflow) still drain all transients', () => {
    const g = run({ ...base, width: 100, height: 80 }, 1);
    const tr = createTransport(
      g,
      {
        density: 0.5,
        scale: 1,
        turnover: false,
      },
      createRandom(7),
    );
    for (let k = 0; k < 120; k++) tr.step(STEP);
    const ends: number[] = [];
    let prev = tr.burstCount;
    const watch = () => {
      for (let d = prev - tr.burstCount; d > 0; d--) ends.push(ends.length);
      prev = tr.burstCount;
    };
    const stamp: number[] = [];
    for (let k = 0; k < 60 * 3; k++) {
      tr.burst(1);
      prev = tr.burstCount;
      tr.step(STEP);
      const before = ends.length;
      watch();
      for (let i = before; i < ends.length; i++) stamp.push(k);
    }
    let k = 0;
    while (tr.burstCount > 0 && k++ < 6000) {
      tr.step(STEP);
      const before = ends.length;
      watch();
      for (let i = before; i < ends.length; i++) stamp.push(180 + k);
    }
    // overflow needs more shares than END_CAP (32) fading at once
    let most = 0;
    for (let i = 0, j = 0; i < stamp.length; i++) {
      while (stamp[i] - stamp[j] >= 120) j++;
      most = Math.max(most, i - j + 1);
    }
    expect(most).toBeGreaterThan(32);
    for (let j = 0; j < 60 * 5; j++) tr.step(STEP);
    expect(tr.count - tr.regulars()).toBe(0);
  });
  it('a burst brings a dense packet from the trunk', () => {
    // trunk only: a round(40·s) packet is too few to triple a band over all hyphae
    let before = 0;
    let after = 0;
    let inBandT = 0;
    for (const seed of [1, 2, 3, 4]) {
      const g = run(base, seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.2 },
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      const n0 = tr.count;
      expect(n0).toBeLessThanOrEqual(tr.baseCount + 1);
      const d0: number[] = [];
      for (let i = 0; i < n0; i++)
        if (onRoot(g, tr.seg[i])) d0.push(depthOf(g, tr, i));
      let uid = 0; // first uid not seen yet
      for (let i = 0; i < tr.count; i++) uid = Math.max(uid, tr.uid[i] + 1);
      tr.burst(1);
      const trans = new Set<number>(); // transients: they sit above the regulars, at glow 1
      for (let k = 0; k < 60; k++) {
        tr.step(STEP);
        // new nuclei start in the trunk's first 150 px (regulars at the start node)
        let top = uid;
        for (let i = 0; i < tr.count; i++) {
          if (tr.uid[i] < uid) continue;
          if (i >= tr.baseCount && tr.glow[i] === 1) trans.add(tr.uid[i]);
          top = Math.max(top, tr.uid[i] + 1);
          expect(onRoot(g, tr.seg[i])).toBe(true);
          expect(depthOf(g, tr, i)).toBeLessThanOrEqual(150);
        }
        uid = top;
      }
      // round(40·s) = 40 enter in 1 s on every seed; null (start node not kept clear) 40 17 40 23
      expect(trans.size).toBeGreaterThanOrEqual(34);
      expect(trans.size).toBeLessThanOrEqual(40); // never more than the quota (float32 residue: 41)
      expect(tr.burstCount).toBe(1); // still travelling
      const D = tr.frontD[0];
      const W = tr.frontW[0];
      // the wake band: transients lag the front by design
      const inBand = (d: number) => d >= 0.5 * D && d <= D + W;
      const b0 = d0.filter(inBand).length;
      before += b0;
      let tIn = 0;
      for (let i = 0; i < tr.count; i++)
        if (onRoot(g, tr.seg[i]) && inBand(depthOf(g, tr, i))) {
          after++;
          if (trans.has(tr.uid[i])) tIn++;
        }
      inBandT += tIn;
    }
    // transients' share of the band, pooled: ensemble 0.10–0.18, − 15 % = 0.085; null (none) 0;
    // start-node blocking passes this floor, the entry bound catches it
    expect(inBandT).toBeGreaterThanOrEqual(0.085 * before);
    // seeds 1-4 pooled 1.64; nulls: no burst 1.06, no transients 1.29 (the share floor carries it)
    expect(after).toBeGreaterThanOrEqual(1.2 * before);
  });

  it('the start node stays clear while transients enter, early in growth with one tip', () => {
    // an inbound regular blocked at node 0 flips; the clear rule must not flip it back (pinned).
    // Longest inbound run within 8 px of the start: 0; null (rule before the flip) 60–67 steps
    let worst = 0;
    for (const grow of [120, 180])
      for (const seed of [1, 2, 3]) {
        const g = createGrowth({ ...base, tips: 1 }, createRandom(seed));
        for (let k = 0; k < grow; k++) g.step(STEP);
        const tr = createTransport(
          g,
          { ...params, density: 0.2 },
          createRandom(seed ^ 0x9e3779b9),
        );
        const step = () => {
          if (!g.done) g.step(STEP);
          tr.step(STEP);
        };
        for (let k = 0; k < 60; k++) step();
        tr.burst(1);
        const near = new Map<number, number>(); // uid → consecutive steps
        // the spawn window: 2 s, or until the front is gone (a young network ends it early)
        for (let k = 0; k < 120 && tr.burstCount > 0; k++) {
          step();
          for (let i = 0; i < tr.count; i++) {
            const u = tr.uid[i];
            if (tr.bound[i] > 0 || depthOf(g, tr, i) >= 8) near.delete(u);
            else {
              const n = (near.get(u) ?? 0) + 1;
              near.set(u, n);
              worst = Math.max(worst, n);
            }
          }
        }
      }
    expect(worst).toBeLessThanOrEqual(6); // 0.1 s
  });

  it('transients ride at their own speeds', () => {
    // per-step displacement of carried (glow 1), moving, unblocked transients, pooled over seeds
    const v: number[] = [];
    for (const seed of SEEDS) {
      const g = net(seed);
      const tr = transport(g, seed);
      for (let k = 0; k < 60; k++) tr.step(STEP);
      let uid = 0;
      for (let i = 0; i < tr.count; i++) uid = Math.max(uid, tr.uid[i] + 1);
      tr.burst(1);
      const last = new Map<number, { h: number; pos: number }>();
      const free = new Set<number>(); // transients with no nucleus in contact ahead
      for (let k = 0; k < 120; k++) {
        free.clear();
        for (let i = 0; i < tr.count; i++)
          if (tr.uid[i] >= uid && tr.glow[i] === 1 && !blocked(g, tr, i))
            free.add(tr.uid[i]);
        tr.step(STEP);
        for (let i = 0; i < tr.count; i++) {
          const u = tr.uid[i];
          if (u < uid) continue;
          const s = tr.seg[i];
          const h = g.segHypha[s];
          const pos = g.segPos[s] - (1 - tr.t[i]) * g.segLen[s];
          const prev = last.get(u);
          last.set(u, { h, pos });
          if (!prev || prev.h !== h || !free.has(u) || tr.glow[i] !== 1)
            continue;
          const d = Math.abs(pos - prev.pos);
          if (d > 0) v.push(d); // moving
        }
      }
    }
    expect(v.length).toBeGreaterThan(100);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    expect(sd / mean).toBeGreaterThanOrEqual(0.1); // measured 0.20; null (all at c) 0.012
  });

  it('transients are gone after the wave', () => {
    // a single burst on a grown network, and overlapping bursts on a growing one
    for (const seed of SEEDS)
      for (const growing of [false, true]) {
        const g = growing
          ? createGrowth(
              { ...base, width: 1200, height: 800 },
              createRandom(seed),
            )
          : net(seed);
        // growing: turnover on, since closed (no division) root entry alone can't keep up;
        // the transport starts (primes) on the half-grown network
        for (let k = 0; k < (growing ? 600 : 0); k++) g.step(STEP);
        const tr = createTransport(
          g,
          { ...params, turnover: growing },
          createRandom(seed ^ 0x9e3779b9),
        );
        const step = () => {
          if (!g.done) g.step(STEP);
          tr.step(STEP);
        };
        step();
        let peak = 0;
        for (let k = 0; k < 6000 && (k < 60 || tr.burstCount > 0); k++) {
          if (k === 0 || (growing && (k === 20 || k === 45)))
            tr.burst(k === 20 ? 0.5 : 1);
          step();
          peak = Math.max(peak, tr.count - tr.baseCount);
        }
        expect(tr.burstCount).toBe(0);
        expect(peak).toBeGreaterThan(20);
        for (let k = 0; k < 180; k++) step();
        expect(tr.count - tr.baseCount).toBeLessThanOrEqual(1);
        // the stream holds near its target; entry, division, sinks and row exits fade by design
        expect(tr.count).toBeGreaterThanOrEqual(0.95 * tr.baseCount);
      }
  });

  it('transients fade out linearly over 0.5 s', () => {
    for (const seed of SEEDS) {
      const g = net(seed);
      const tr = transportRunners(g, seed);
      tr.step(STEP);
      tr.burst(1);
      const prev = new Float32Array(MAX_NUCLEI);
      let faded = 0;
      // until the last transient is gone
      for (
        let k = 0;
        k < 900 && (k < 60 || tr.burstCount > 0 || tr.count > tr.baseCount);
        k++
      ) {
        const n = tr.count;
        prev.set(tr.fade.subarray(0, n));
        tr.step(STEP);
        for (let i = tr.baseCount; i < Math.min(n, tr.count); i++) {
          expect(prev[i] - tr.fade[i]).toBeLessThanOrEqual(STEP / 0.5 + 1e-6);
          if (tr.fade[i] < prev[i]) faded++;
        }
      }
      expect(faded).toBeGreaterThan(100);
    }
  });

  it('auto bursts keep the count near the target on a growing network', () => {
    let fired = 0;
    for (const seed of SEEDS) {
      const g = createGrowth(
        { ...base, width: 1200, height: 800 },
        createRandom(seed),
      );
      const tr = createTransport(
        g,
        // a growing network fills by division (turnover)
        { ...params, density: 0.2, turnover: true },
        createRandom(seed ^ 0x9e3779b9),
      );
      const bursts = createRandom(seed ^ 0x27d4eb2f);
      for (let k = 1; k <= 60 * 40; k++) {
        if (!g.done) g.step(STEP);
        autoBursts(tr, bursts, 0.3, STEP);
        tr.step(STEP);
        if (k >= 60 * 20 && k % 60 === 0) {
          // ensemble worst 0.866, − 15 % = 0.74; null (turnover off) 0.15–0.23
          expect(tr.count).toBeGreaterThanOrEqual(0.74 * tr.baseCount);
          expect(tr.count).toBeLessThanOrEqual(1.3 * tr.baseCount);
        }
      }
      // not saturated: the fronts end, so new bursts can start
      expect(tr.burstCount).toBeLessThan(MAX_BURSTS);
      fired += tr.burstsFired;
    }
    // pooled; Poisson at 0.3/s (12 in 40 s): ensemble worst 29, - 15 % = 24; null (no auto burst) 0
    expect(fired).toBeGreaterThanOrEqual(24);
  });

  it('transients fade in', () => {
    const g = net(1);
    const tr = transportRunners(g, 1);
    for (let k = 0; k < 60; k++) tr.step(STEP);
    for (let i = 0; i < tr.count; i++) expect(tr.fade[i]).toBe(1);
    const n0 = tr.count;
    tr.burst(1);
    // the first transient, whenever a free spot on the trunk turns up
    for (let k = 0; k < 30 && tr.count === n0; k++) tr.step(STEP);
    expect(tr.count).toBeGreaterThan(n0);
    for (let i = n0; i < tr.count; i++) expect(tr.fade[i]).toBeLessThan(0.5);
    for (let k = 0; k < 12; k++) tr.step(STEP); // 0.2 s after its first step
    expect(tr.fade[n0]).toBe(1);
  });

  it('no pile 5 s after a burst', () => {
    const pile = pileMeter();
    for (const s of SEEDS) {
      const g = run({ ...base, width: 1200, height: 800, fusion: 1 }, s);
      const tr = transport(g, s);
      tr.step(STEP);
      tr.burst(1);
      for (let k = 0; k < 300; k++) tr.step(STEP);
      pile.add(g, tr);
    }
    expect(pile.ratio()).toBeLessThanOrEqual(PILE_K);
    expect(pile.maxRatio()).toBeLessThanOrEqual(PILE_MAX);
  });

  it('transients spawned in one step keep a contact apart', () => {
    // long steps spawn several at once; null (not recorded for crowded()) 3 pairs in contact
    let bad = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const g = net(seed);
      for (const dt of [0.1, 0.25]) {
        const tr = createTransport(
          g,
          { ...params, density: 0 },
          createRandom(seed),
        );
        tr.step(STEP);
        tr.burst(1);
        for (let k = 0; k < 4; k++) {
          const c0 = tr.count; // density 0: no regulars, transients only append
          tr.step(dt);
          for (let i = c0; i < tr.count; i++)
            for (let j = i + 1; j < tr.count; j++)
              if (
                tr.seg[i] === tr.seg[j] &&
                Math.abs(tr.t[i] - tr.t[j]) * g.segLen[tr.seg[i]] <
                  1.6 * 1.9 * (tr.size[i] + tr.size[j])
              )
                bad++;
        }
      }
    }
    expect(bad).toBe(0);
  });

  it('overlapping bursts on a full network never exceed MAX_NUCLEI', () => {
    const g = net(2);
    // a density target just under the cap
    const density = (0.995 * MAX_NUCLEI) / (0.2 * g.totalLength);
    const tr = createTransport(
      g,
      { ...params, density },
      createRandom(2 ^ 0x9e3779b9),
    );
    for (let k = 0; k < 600; k++) {
      if (k < MAX_BURSTS * 5 && k % 5 === 0) tr.burst(1);
      tr.step(STEP);
      expect(tr.count).toBeLessThanOrEqual(MAX_NUCLEI);
    }
    for (let i = 0; i < tr.count; i++) {
      expect(Number.isFinite(tr.x[i] + tr.y[i] + tr.fade[i])).toBe(true);
      expect(tr.fade[i]).toBeGreaterThanOrEqual(0);
      expect(tr.fade[i]).toBeLessThanOrEqual(1);
    }
  });
  it('density is a share of the cap on a network past it', () => {
    const g = net(2);
    const target = (density: number) => {
      // a scale that puts the full count at twice the cap
      const scale = (0.2 * g.livingLength) / (2 * MAX_NUCLEI);
      const tr = createTransport(
        g,
        { ...params, density, scale },
        createRandom(2 ^ 0x9e3779b9),
      );
      tr.step(STEP);
      return tr.baseCount;
    };
    expect(target(1)).toBe(MAX_NUCLEI);
    expect(target(0.5)).toBe(MAX_NUCLEI / 2);
  });
  it('with a modulation attached, the density CV sets the count, not the option', () => {
    const g = net(2);
    const scale = (0.2 * g.livingLength) / (2 * MAX_NUCLEI);
    const mod = createModulation(1, false, () => false);
    mod.setDensity(0.5);
    const tr = createTransport(
      g,
      { ...params, density: 1, scale },
      createRandom(2 ^ 0x9e3779b9),
      mod,
    );
    mod.step(STEP);
    tr.step(STEP);
    expect(tr.baseCount).toBe(MAX_NUCLEI / 2);
  });
  it('a burst sends a bright, dense packet up the trunk', () => {
    // seeds 1-4 pooled; ensemble: top-level peak (glow >= 5/6, 3 s) 657–686, wake 1.551–1.662,
    // transient share 0.381-0.451; null (start-node entry, no carry glow) 376-397, 1.308-1.333,
    // 0.120–0.220. Peak and share floors are worst − 15 %; the wake floor 1.45 sits in between.
    // Glow ≥ 0.5 doesn't separate (714–755 vs 861–905), so the peak reads the top level
    let peak = 0;
    let before = 0;
    let after = 0;
    let tIn = 0;
    for (const seed of [1, 2, 3, 4]) {
      const g = run(base, seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.2 },
        createRandom(seed ^ 0x9e3779b9),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      const d0: number[] = [];
      let uid = 0;
      for (let i = 0; i < tr.count; i++) {
        if (onRoot(g, tr.seg[i])) d0.push(depthOf(g, tr, i));
        uid = Math.max(uid, tr.uid[i] + 1);
      }
      tr.burst(1);
      const trans = new Set<number>();
      let top = 0;
      for (let k = 1; k <= 180; k++) {
        tr.step(STEP);
        let c = 0;
        for (let i = 0; i < tr.count; i++) {
          if (tr.glow[i] >= 5 / 6 && tr.fade[i] > 0.5) c++;
          if (
            k <= 60 &&
            i >= tr.baseCount &&
            tr.uid[i] >= uid &&
            tr.glow[i] === 1
          )
            trans.add(tr.uid[i]);
        }
        top = Math.max(top, c);
        if (k !== 60) continue;
        const D = tr.frontD[0];
        const W = tr.frontW[0];
        const inBand = (d: number) => d >= 0.5 * D && d <= D + W;
        before += d0.filter(inBand).length;
        for (let i = 0; i < tr.count; i++)
          if (onRoot(g, tr.seg[i]) && inBand(depthOf(g, tr, i))) {
            after++;
            if (trans.has(tr.uid[i])) tIn++;
          }
      }
      peak += top;
    }
    expect(peak).toBeGreaterThanOrEqual(558);
    expect(after / before).toBeGreaterThanOrEqual(1.45);
    expect(tIn / before).toBeGreaterThanOrEqual(0.32);
  });
  it('the swept nuclei leave a glowing wake', () => {
    let sum = 0;
    for (const seed of [1, 2, 3, 4]) sum += peakGlow(seed, 0);
    // swept glow decays at 0.75/s: ensemble 666–722, null (1.5/s) 502–565; the bound is their
    // midpoint, since worst − 15 % would leave the null a margin of 1
    expect(sum).toBeGreaterThanOrEqual(615);
  });
});
