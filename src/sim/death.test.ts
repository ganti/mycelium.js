import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth } from './growth';
import { assertGraph, base, living, run } from './test-utils';
import { createTransport } from './transport';

const grow = (s: number) => run({ ...base, width: 400, height: 300 }, s);
// at 400×300 no fusion ends on a branch (order >= 1); at 1200×800 every seed has several
const growBig = (s: number) => run({ ...base, width: 1200, height: 800 }, s);
const segsOf = (g: Growth, h: number) =>
  g.segHypha.flatMap((k, s) => (k === h ? [s] : []));
const hasChild = (g: Growth, h: number) =>
  g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
/** Fusion segments of other hyphae that end on hypha x. */
const fusionsInto = (g: Growth, x: number) =>
  g.segFusion.flatMap((fi, f) =>
    fi >= 0 &&
    g.segHypha[f] !== x &&
    g.nodeSegs[g.segB[f]].some((q) => g.segHypha[q] === x)
      ? [f]
      : [],
  );
const leaves = (g: Growth) =>
  g.hyphaOrder.flatMap((o, h) => (o >= 1 && !hasChild(g, h) ? [h] : []));
/** A branch that a fusion ends on, childless if there is one. */
const fusedInto = (g: Growth) => {
  const xs = g.hyphaOrder.flatMap((o, h) =>
    o >= 1 && fusionsInto(g, h).length > 0 ? [h] : [],
  );
  return xs.find((h) => !hasChild(g, h)) ?? xs[0];
};
/** Steps past the end of a fade (one extra step absorbs float drift in the summed dts). */
const fade = (g: Growth) => {
  for (let i = 0; i <= FADE_S * 60; i++) g.step(1 / 60);
};

describe('death cohorts', () => {
  it('kill tombstones a leaf hypha and frees its space', () => {
    for (const seed of [1, 2, 3]) {
      const g = grow(seed);
      const h = leaves(g)[0];
      expect(h).toBeDefined();
      const own = segsOf(g, h);
      const foreign = fusionsInto(g, h);
      const before = g.livingLength;
      expect(before).toBeCloseTo(g.totalLength, 6);
      g.kill([h]);
      expect(g.cohortsStarted).toBe(1);
      expect(g.hyphaDeath[h]).toBe(g.time);
      for (const s of [...own, ...foreign]) expect(g.segDeath[s]).toBe(g.time);
      const xs = own.flatMap((s) => [g.nodeX[g.segA[s]], g.nodeX[g.segB[s]]]);
      const ys = own.flatMap((s) => [g.nodeY[g.segA[s]], g.nodeY[g.segB[s]]]);
      const out: number[] = [];
      const n = g.query(
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
        out,
      );
      expect(n).toBeGreaterThan(0); // neighbours stay
      for (const id of out.slice(0, n)) expect(g.segDeath[id]).toBe(-1);
      const lost =
        g.hyphaLength[h] + foreign.reduce((a, f) => a + g.segLen[f], 0);
      expect(before - g.livingLength).toBeCloseTo(lost, 6);
      expect(g.totalLength).toBeGreaterThanOrEqual(before);
      assertGraph(g);
    }
  });

  it('a fusion into a dying hypha becomes a capped dead end', () => {
    for (const seed of [1, 2, 3]) {
      const g = growBig(seed);
      const x = fusedInto(g);
      const f = fusionsInto(g, x)[0];
      const prev = g.segHypha.findIndex(
        (k, s) => k === g.segHypha[f] && g.segB[s] === g.segA[f],
      );
      const junctions = g.fusionSeg.filter((f) => g.segDeath[f] < 0).length;
      g.kill([x]);
      expect(g.segDeath[f]).toBeGreaterThanOrEqual(0);
      expect(g.hyphaDeath[g.segHypha[f]]).toBe(-1);
      expect(g.segCapAt[prev]).toBe(g.time + FADE_S);
      expect(g.fusionSeg.filter((f) => g.segDeath[f] < 0).length).toBeLessThan(
        junctions,
      );
      if (!hasChild(g, x)) assertGraph(g);
    }
  });

  it('killing any fusion host leaves no stale id in the hash', () => {
    // fusion splits shorten host segments; each must leave the hash by its inserted box.
    // One graph per seed: killing childless hyphae in turn keeps every other one reachable.
    for (const seed of [1, 2, 3]) {
      const g = growBig(seed);
      const hosts = g.hyphaOrder.flatMap((o, h) =>
        o >= 1 && !hasChild(g, h) && fusionsInto(g, h).length > 0 ? [h] : [],
      );
      expect(hosts.length).toBeGreaterThan(0);
      for (const h of hosts) {
        g.kill([h]);
        assertGraph(g);
      }
    }
  });

  it('dying segments leave nodeSegs after the fade', () => {
    for (const seed of [1, 2, 3]) {
      const g = grow(seed);
      const h = leaves(g)[0];
      g.kill([h]);
      const cohort = [...g.dying[0].segs];
      fade(g);
      expect(g.dying).toHaveLength(0);
      for (const list of g.nodeSegs)
        for (const s of cohort) expect(list).not.toContain(s);
      assertGraph(g);
    }
  });

  it('a dead junction frees its spot on the living hypha after the fade', () => {
    for (const [g, h] of [1, 2, 3].flatMap((seed) => {
      const a = grow(seed);
      const b = growBig(seed);
      return [
        [a, leaves(a)[0]],
        [b, fusedInto(b)],
      ] as const;
    })) {
      const parent = g.segHypha[g.hyphaParentSeg[h]];
      // the cohort's junction points on living hyphae: bud, fusion host points, foreign fusion ends
      const drop = new Map<number, number>([[parent, 1]]);
      const add = (k: number) => drop.set(k, (drop.get(k) ?? 0) + 1);
      for (const s of segsOf(g, h))
        if (g.segFusion[s] >= 0)
          add(
            g.segHypha[
              g.nodeSegs[g.segB[s]].find((q) => g.segHypha[q] !== h) as number
            ],
          );
      for (const f of fusionsInto(g, h)) add(g.segHypha[f]);
      const lens = g.conn.map((c) => c.length);
      g.kill([h]);
      expect(g.conn.map((c) => c.length)).toEqual(lens); // not before the fade ends
      fade(g);
      // the dead hypha's own list no longer matters
      expect(g.conn.map((c, k) => (k === h ? -1 : c.length))).toEqual(
        lens.map((n, k) => (k === h ? -1 : n - (drop.get(k) ?? 0))),
      );
    }
  });

  it('the trunk never dies', () => {
    const g = grow(1);
    const snap = () =>
      JSON.stringify([
        g.segDeath,
        g.hyphaDeath,
        g.segCapAt.map(String),
        g.livingLength,
        g.fusionSeg.filter((f) => g.segDeath[f] < 0).length,
        g.dying,
        g.cohortsStarted,
        g.nodeSegs,
      ]);
    const before = snap();
    g.kill([0]);
    g.kill([]);
    expect(snap()).toBe(before);
  });

  it('kill is leaf-first: a branch with living children dies only with its subtree', () => {
    // one seed: the sim test budget is tight
    for (const seed of [1]) {
      const g = growBig(seed); // at 400×300 no branch has children
      const p = g.hyphaOrder.findIndex((o, h) => o >= 1 && hasChild(g, h));
      expect(p).toBeGreaterThan(0);
      const before = JSON.stringify([g.segDeath, g.hyphaDeath, g.dying]);
      g.kill([p]);
      expect(JSON.stringify([g.segDeath, g.hyphaDeath, g.dying])).toBe(before);
      // the whole subtree (children have higher ids than parents)
      const sub = new Set([p]);
      for (let h = p + 1; h < g.hyphaKey.length; h++) {
        const ps = g.hyphaParentSeg[h];
        if (ps >= 0 && sub.has(g.segHypha[ps])) sub.add(h);
      }
      g.kill([...sub]);
      for (const h of sub) expect(g.hyphaDeath[h]).toBe(g.time);
      fade(g);
      g.compactNow();
      for (const h of sub) expect(g.hyphaMap[h]).toBe(-1);
      assertGraph(g);
    }
  });

  it('assertGraph catches a broken graph', () => {
    const g = grow(1);
    assertGraph(g);
    g.hyphaKey.push(g.hyphaKey[0]);
    expect(() => assertGraph(g)).toThrow();
    g.hyphaKey.pop();
    const h = leaves(g)[0];
    g.kill([h]);
    const s = g.dying[0].segs[0];
    fade(g);
    assertGraph(g);
    g.nodeSegs[0].push(s);
    expect(() => assertGraph(g)).toThrow();
  });

  it('a bud with no segment dies without a cohort and frees its spot', () => {
    const g = createGrowth(
      { ...base, width: 800, height: 600, renewal: 1 },
      createRandom(1),
      createRandom(1 ^ 0x85ebca6b),
    );
    const bud = () =>
      g.tips.find(
        (t) => g.hyphaOrder[t.hypha] >= 1 && g.hyphaLength[t.hypha] === 0,
      )?.hypha ?? -1;
    const findLeaf = (h: number) =>
      g.hyphaOrder.findIndex(
        (o, k) =>
          o >= 1 &&
          k !== h &&
          g.hyphaLength[k] > 0 &&
          g.hyphaDeath[k] < 0 &&
          !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === k),
      );
    const stepUntil = (ok: () => boolean) => {
      for (let i = 0; i < 7200 && !ok(); i++) g.step(1 / 60);
    };
    // 1. a lone bud starts no cohort and frees its spot
    stepUntil(() => bud() >= 0);
    const h = bud();
    expect(h).toBeGreaterThanOrEqual(0);
    const spot = g.segPos[g.hyphaParentSeg[h]];
    const parent = g.segHypha[g.hyphaParentSeg[h]];
    expect(g.conn[parent]).toContain(spot);
    const before = g.cohortsStarted;
    const dyingBefore = g.dying.length;
    g.kill([h]);
    expect(g.hyphaDeath[h]).toBe(g.time);
    expect(g.cohortsStarted).toBe(before);
    expect(g.dying.length).toBe(dyingBefore);
    expect(g.conn[parent]).not.toContain(spot);
    // 2. a cohort mixing a second empty bud with a living leaf that has segments
    let h2 = -1;
    let leaf = -1;
    stepUntil(() => {
      h2 = bud();
      leaf = h2 < 0 ? -1 : findLeaf(h2);
      return leaf >= 0;
    });
    expect(h2).toBeGreaterThanOrEqual(0);
    expect(leaf).toBeGreaterThanOrEqual(0);
    const parent2 = g.segHypha[g.hyphaParentSeg[h2]];
    const spot2 = g.segPos[g.hyphaParentSeg[h2]];
    expect(g.conn[parent2]).toContain(spot2);
    const before2 = g.cohortsStarted;
    const dying2 = g.dying.length;
    g.kill([h2, leaf]);
    expect(g.hyphaDeath[h2]).toBe(g.time);
    expect(g.hyphaDeath[leaf]).toBe(g.time);
    expect(g.cohortsStarted).toBe(before2 + 1);
    expect(g.dying.length).toBe(dying2 + 1);
    expect(g.conn[parent2]).not.toContain(spot2);
    for (const c of g.dying) {
      expect(c.segs.length).toBeGreaterThan(0);
      expect(Number.isFinite(c.x0) && Number.isFinite(c.x1)).toBe(true);
    }
  });
});

describe('compaction', () => {
  const dead = (g: Growth, s: number) =>
    g.segDeath[s] >= 0 && g.time - g.segDeath[s] >= FADE_S;
  /** Two leaf cohorts, faded out. */
  const killed = (seed: number) => {
    const g = grow(seed);
    const [a, b] = leaves(g);
    g.kill([a]);
    g.kill([b]);
    fade(g);
    return g;
  };
  const arrays = (g: Growth) =>
    JSON.stringify(
      Object.entries(g).filter(
        ([, v]) => Array.isArray(v) || typeof v === 'number',
      ),
    );

  it('compaction keeps the living graph identical', () => {
    for (const seed of [1, 2, 3]) {
      const g = killed(seed);
      const before = living(g);
      const nS = g.segA.length;
      const nN = g.nodeX.length;
      const nH = g.hyphaKey.length;
      const nC = g.crossKey.length;
      const nF = g.fusionKey.length;
      const dS = g.segA.filter((_, s) => dead(g, s)).length;
      const dN = g.nodeSegs.filter((l, n) => n > 0 && l.length === 0).length;
      const dH = g.hyphaDeath.filter(
        (t, h) => t >= 0 && g.segHypha.every((k, s) => k !== h || dead(g, s)),
      ).length;
      const dC = g.crossOver.filter(
        (o, c) => dead(g, o) || dead(g, g.crossUnder[c]),
      ).length;
      const dF = g.fusionSeg.filter((f) => dead(g, f)).length;
      expect(dS).toBeGreaterThan(0);
      expect(dH).toBe(2);
      g.compactNow();
      expect(g.compactions).toBe(1);
      expect(living(g)).toEqual(before);
      assertGraph(g);
      for (const a of [
        g.segA,
        g.segB,
        g.segWidth,
        g.segLen,
        g.segHypha,
        g.segPos,
        g.segCross,
        g.segOverlay,
        g.segFusion,
        g.segDeath,
        g.segCapAt,
      ])
        expect(a).toHaveLength(nS - dS);
      for (const a of [g.nodeX, g.nodeY, g.nodeSegs, g.nodeDepth])
        expect(a).toHaveLength(nN - dN);
      for (const a of [
        g.hyphaLength,
        g.hyphaAlive,
        g.hyphaParentSeg,
        g.hyphaOrder,
        g.hyphaBright,
        g.hyphaKey,
        g.hyphaDeath,
        g.conn,
      ])
        expect(a).toHaveLength(nH - dH);
      for (const a of [
        g.crossOver,
        g.crossUnder,
        g.crossX,
        g.crossY,
        g.crossKey,
        g.crossNext,
        g.overlayNext,
      ])
        expect(a).toHaveLength(nC - dC);
      for (const a of [
        g.fusionNode,
        g.fusionWidth,
        g.fusionTime,
        g.fusionKey,
        g.fusionSeg,
      ])
        expect(a).toHaveLength(nF - dF);
      for (const [map, n, d] of [
        [g.segMap, nS, dS],
        [g.nodeMap, nN, dN],
        [g.hyphaMap, nH, dH],
      ] as const) {
        expect(map).toHaveLength(n);
        expect(map.filter((v) => v < 0)).toHaveLength(d);
        const kept = map.filter((v) => v >= 0);
        expect(kept).toEqual(kept.map((_, i) => i)); // order kept
      }
      // nothing left to drop
      g.compactNow();
      expect(g.segMap.every((v, i) => v === i)).toBe(true);
    }
  });

  it('compaction is deterministic', () => {
    const a = killed(2);
    const b = killed(2);
    a.compactNow();
    b.compactNow();
    expect(arrays(a)).toBe(arrays(b));
    expect(JSON.stringify(a.tips)).toBe(JSON.stringify(b.tips));
  });

  it('growth continues correctly after a compaction', () => {
    for (const seed of [1, 2, 3]) {
      // slow tips, so growth is still running after a fade
      const grown = (compact: boolean) => {
        const g = createGrowth(
          { ...base, width: 400, height: 300, tipSpeed: 30 },
          createRandom(seed),
        );
        let h = -1;
        while (h < 0 && !g.done) {
          g.step(1 / 60);
          h = leaves(g).find((k) => g.hyphaLength[k] > 20) ?? -1;
        }
        g.kill([h]);
        fade(g);
        expect(g.done).toBe(false);
        expect(g.tips.length).toBeGreaterThan(0);
        if (compact) {
          g.compactNow();
          expect(g.hyphaMap[h]).toBe(-1);
          assertGraph(g);
        }
        for (let i = 0; i < 60 * 300 && !g.done; i++) g.step(1 / 60);
        expect(g.done).toBe(true);
        assertGraph(g);
        return g;
      };
      // the hash keeps its cells and their order, so growth goes on exactly as without it
      expect(living(grown(true))).toEqual(living(grown(false)));
    }
  });

  it('step compacts once dead segments exceed half of all segments', () => {
    const g = grow(1);
    // every branch in one cohort: only the trunk stays
    g.kill(g.hyphaOrder.flatMap((o, h) => (o >= 1 ? [h] : [])));
    expect(g.segDeath.filter((t) => t >= 0).length * 2).toBeGreaterThan(
      g.segA.length,
    );
    const n = g.segA.length;
    expect(g.compactions).toBe(0);
    fade(g);
    expect(g.compactions).toBe(1);
    expect(g.segA.length).toBeLessThan(n / 2);
    assertGraph(g);
  });

  it('transport rides through a compaction', () => {
    for (const seed of [1, 2, 3]) {
      const g = killed(seed);
      const tr = createTransport(
        g,
        {
          density: 0.5,
          scale: 1,
          turnover: false,
        },
        createRandom(seed),
      );
      tr.step(0);
      const at = new Map<number, number[]>();
      for (let i = 0; i < tr.count; i++)
        if (!dead(g, tr.seg[i])) at.set(tr.uid[i], [tr.x[i], tr.y[i]]);
      const roads = (keep: (h: number) => boolean) =>
        g.hyphaKey.flatMap((key, h) =>
          keep(h) ? [[key, tr.hyphaFlow[h]]] : [],
        );
      const kept = roads((h) => g.hyphaDeath[h] < 0);
      g.compactNow();
      tr.step(0);
      // per-hypha state follows its hypha
      expect(roads((h) => g.hyphaDeath[h] < 0)).toEqual(kept);
      const seen = new Set<number>();
      for (let i = 0; i < tr.count; i++) {
        expect(tr.seg[i]).toBeLessThan(g.segA.length);
        expect(tr.seg[i]).toBeGreaterThanOrEqual(0);
        const p = at.get(tr.uid[i]);
        if (!p) continue;
        seen.add(tr.uid[i]);
        expect(Math.abs(tr.x[i] - p[0])).toBeLessThan(1e-6);
        expect(Math.abs(tr.y[i] - p[1])).toBeLessThan(1e-6);
      }
      expect(seen.size).toBe(at.size);
      // and the routing fill counts stay exact through real steps
      for (let k = 0; k < 30; k++) {
        g.step(1 / 60);
        tr.step(1 / 60);
      }
      const n = new Array(g.hyphaKey.length).fill(0);
      for (let i = 0; i < tr.count; i++) n[g.segHypha[tr.seg[i]]]++;
      expect(tr.hyphaN.slice(0, n.length)).toEqual(n);
    }
  });

  it('a compacted transport steps on exactly like its twin', () => {
    // per-hypha state and nuclei follow the remap: steps after compaction match an uncompacted twin
    const STEPS = 1500; // 25 s: long enough for road timers (10–30 s) and dead-end sinks to matter
    for (const seed of [1, 2, 3]) {
      const twin = (compact: boolean) => {
        const g = killed(seed);
        const tr = createTransport(
          g,
          { density: 0.5, scale: 1 },
          createRandom(seed),
        );
        for (let k = 0; k < STEPS; k++) {
          if (k === 60 && compact) g.compactNow();
          g.step(1 / 60);
          tr.step(1 / 60);
        }
        const hyphae = g.hyphaKey.flatMap((key, h) =>
          g.hyphaDeath[h] < 0 ? [[key, tr.hyphaFlow[h], tr.hyphaFeed[h]]] : [],
        );
        const nuclei = [...tr.uid.slice(0, tr.count)].map((u, i) => [
          u,
          tr.x[i],
          tr.y[i],
          tr.fade[i],
        ]);
        return { hyphae, nuclei };
      };
      expect(twin(true)).toEqual(twin(false));
    }
  });

  it('a front ends past the deepest living node', () => {
    const g = grow(1);
    const tr = createTransport(g, { density: 0.5, scale: 1 }, createRandom(1));
    tr.step(1 / 60);
    g.kill(g.hyphaOrder.flatMap((o, h) => (o >= 1 ? [h] : [])));
    let deepest = 0;
    g.nodeSegs.forEach((list, n) => {
      if (list.some((q) => g.segDeath[q] < 0))
        deepest = Math.max(deepest, g.nodeDepth[n]);
    });
    expect(deepest).toBeLessThan(Math.max(...g.nodeDepth) - 40);
    tr.burst(1); // 400 px/s, half width 90 px
    let steps = 0;
    while (tr.burstCount > 0 && steps < 6000) {
      g.step(1 / 60);
      tr.step(1 / 60);
      steps++;
    }
    expect(Math.abs(steps - ((deepest + 90) / 400) * 60)).toBeLessThan(1.5);
  });

  it('a primed transport that missed a compaction throws; an unprimed one follows', () => {
    const params = {
      density: 0.5,
      scale: 1,
    };
    const g = killed(1);
    const fresh = createTransport(g, params, createRandom(1));
    const tr = createTransport(g, params, createRandom(1));
    tr.step(1 / 60);
    g.compactNow();
    g.compactNow();
    // the reduced-motion settle: growth runs alone before the first transport step
    expect(() => fresh.step(0)).not.toThrow();
    expect(() => tr.step(1 / 60)).toThrow(/^mycelium\.js: /);
  });
});
