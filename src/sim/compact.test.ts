import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth } from './growth';
import { assertGraph, base, living } from './test-utils';

const STEP = 1 / 60;
const steps = (g: Growth, n: number) => {
  for (let i = 0; i < n; i++) g.step(STEP);
};
const hasChild = (g: Growth, h: number) =>
  g.hyphaParentSeg.some(
    (ps, k) => ps >= 0 && g.hyphaDeath[k] < 0 && g.segHypha[ps] === h,
  );
/** Living childless branches, in id order (= key order, so twin runs pick the same). */
const leaves = (g: Growth) =>
  g.hyphaOrder.flatMap((o, h) =>
    o >= 1 && g.hyphaDeath[h] < 0 && !hasChild(g, h) ? [h] : [],
  );
const fusing = (g: Growth, h: number) =>
  g.segHypha.some((k, s) => k === h && g.segFusion[s] >= 0);
/** Living fusion segments of other hyphae that end on hypha x. */
const fusionsInto = (g: Growth, x: number) =>
  g.segFusion.flatMap((fi, f) =>
    fi >= 0 &&
    g.segDeath[f] < 0 &&
    g.segHypha[f] !== x &&
    g.nodeSegs[g.segB[f]].some((q) => g.segHypha[q] === x)
      ? [f]
      : [],
  );

/** Thickening state by stable keys: birth widths, birth times and the repaint queue. */
const thickState = (g: Growth) => ({
  w0: g.segA.flatMap((_, s) =>
    g.segDeath[s] >= 0 ? [] : [[g.hyphaKey[g.segHypha[s]], g.segWidth0[s]]],
  ),
  born: g.hyphaKey.flatMap((k, h) =>
    g.hyphaDeath[h] < 0 ? [[k, g.hyphaBorn[h]]] : [],
  ),
  // the queue's dead entries are dropped by a compaction, and skipped by the renderer
  widened: g.widened.flatMap((h) =>
    g.hyphaDeath[h] < 0 ? [g.hyphaKey[h]] : [],
  ),
});

/**
 * Kills leaf A (fade skipped) and B (still dying), maybe compacts, then kills leaves above A.
 * Early (8 s) keeps budding past the compaction; late (30 s, a fusing A) shifts fusion ids.
 */
function twin(seed: number, compact: boolean, late: boolean) {
  const g = createGrowth(
    { ...base, width: 1200, height: 800, tipSpeed: 30 },
    createRandom(seed),
  );
  steps(g, (late ? 30 : 8) * 60);
  let a = -1;
  while (a < 0 && !g.done) {
    g.step(STEP);
    a = leaves(g).find((h) => !late || fusing(g, h)) ?? -1;
  }
  expect(a).toBeGreaterThan(0);
  const keyA = g.hyphaKey[a];
  g.kill([a]);
  // skip the fade (sim time alone drives death), so growth is still budding at the compaction
  g.time += FADE_S;
  steps(g, 1);
  expect(g.dying).toHaveLength(0);
  g.kill([leaves(g)[0]]);
  steps(g, 30);
  const fusions = Math.max(...g.fusionKey) + 1;
  if (compact) {
    expect(g.dying).toHaveLength(1); // B still fading
    g.compactNow();
    expect(g.hyphaMap.filter((v) => v < 0)).toHaveLength(1);
    assertGraph(g);
  }
  const hyphae = g.hyphaKey.length;
  steps(g, 2 * 60);
  const old = (f: number) => g.fusionKey[g.segFusion[f]] < fusions;
  // first alone, a renumbered host fused into before the compaction: its fusions are found
  // through their host id, and only it dies, so a stale id would point at a living hypha
  const x = leaves(g).find(
    (h) => g.hyphaKey[h] > keyA && fusionsInto(g, h).some(old),
  );
  if (late) expect(x).toBeDefined();
  if (x !== undefined) {
    const f = fusionsInto(g, x).filter(old);
    g.kill([x]);
    for (const q of f) expect(g.segDeath[q]).toBe(g.time);
    steps(g, 60);
  }
  // then every other leaf above A, with their own fusions and the fusions into them
  const xs = leaves(g).filter((h) => g.hyphaKey[h] > keyA);
  if (late)
    expect(
      xs.some((h) =>
        g.segHypha.some((k, f) => k === h && g.segFusion[f] >= 0 && old(f)),
      ),
    ).toBe(true);
  g.kill(xs);
  for (let i = 0; i < 60 * 300 && !g.done; i++) g.step(STEP);
  steps(g, FADE_S * 60 + 1);
  expect(g.done).toBe(true);
  assertGraph(g);
  return { g, budded: g.hyphaKey.length - hyphae };
}

describe('compaction twin run', () => {
  for (const late of [false, true])
    it(`growth, kills and burials after a compaction match a run without it (${late ? 'late' : 'early'})`, () => {
      const a = twin(1, true, late);
      const b = twin(1, false, late);
      if (!late) expect(a.budded).toBeGreaterThan(0); // budding goes on after the compaction
      expect(a.g.compactions).toBe(1);
      expect(b.g.compactions).toBe(0);
      expect(living(a.g)).toEqual(living(b.g));
      expect(thickState(a.g)).toEqual(thickState(b.g));
    }, 10_000);
});

describe('compaction twin run with renewal', () => {
  it('ageing and regrowth (hyphaStop, regrowLen) match a run without forced compactions', () => {
    const grow = (force: boolean) => {
      const g = createGrowth(
        { ...base, width: 400, height: 300, renewal: 1 },
        createRandom(1),
        createRandom(1 ^ 0x85ebca6b),
      );
      for (let k = 1; k <= 150 * 60; k++) {
        g.step(STEP);
        if (force && k % (10 * 60) === 0) g.compactNow();
      }
      return g;
    };
    const a = grow(true);
    const b = grow(false);
    expect(a.compactions).toBeGreaterThan(b.compactions);
    expect(b.cohortsStarted).toBeGreaterThan(5);
    expect(a.cohortsStarted).toBe(b.cohortsStarted);
    expect(Math.max(...a.hyphaKey)).toBe(Math.max(...b.hyphaKey));
    expect(living(a)).toEqual(living(b));
    // widths thickened through the compactions (segWidth is in living()), the queue remapped
    expect(a.widened.length).toBeGreaterThan(0);
    expect(thickState(a)).toEqual(thickState(b));
  }, 10_000);
});
