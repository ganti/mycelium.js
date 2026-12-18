import { describe, expect, it } from 'vitest';
import { resolveOptions, type Vec2 } from '../options';
import { createRandom } from '../random';
import {
  createGrowth,
  type Growth,
  type GrowthParams,
  isApical,
  junctionGap,
  STOP_MAX,
  widthVar,
} from './growth';
import { base, run } from './test-utils';

const angleBetween = (ax: number, ay: number, bx: number, by: number) =>
  Math.acos(
    Math.max(
      -1,
      Math.min(
        1,
        (ax * bx + ay * by) / Math.hypot(ax, ay) / Math.hypot(bx, by),
      ),
    ),
  ) *
  (180 / Math.PI);

/** Per segment: midpoint fraction along from→to (< 1), |offset|, angle from u (°), length. */
function along(g: Growth, p: GrowthParams) {
  const fx = p.from[0] * p.width;
  const fy = p.from[1] * p.height;
  const L = Math.hypot(p.to[0] * p.width - fx, p.to[1] * p.height - fy);
  const ux = (p.to[0] * p.width - fx) / L;
  const uy = (p.to[1] * p.height - fy) / L;
  const out: { f: number; lat: number; ang: number; len: number }[] = [];
  for (let s = 0; s < g.segA.length; s++) {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const dx = g.nodeX[g.segB[s]] - ax;
    const dy = g.nodeY[g.segB[s]] - ay;
    const mx = ax + dx / 2 - fx;
    const my = ay + dy / 2 - fy;
    out.push({
      f: Math.max(0, Math.min(0.999, (mx * ux + my * uy) / L)),
      lat: Math.abs(my * ux - mx * uy),
      ang: Math.atan2(dy * ux - dx * uy, dx * ux + dy * uy) * (180 / Math.PI),
      len: g.segLen[s],
    });
  }
  return out;
}

/** The default line from the bottom centre to the top edge, at 1920×1080, seeds 1-6. */
const HD = { ...base, width: 1920, height: 1080 };
const SEEDS6 = [1, 2, 3, 4, 5, 6];

/** [hypha, position, J] per connection point; J is the parent's width (bud) or host's (fusion). */
function connections(g: Growth): [number, number, number][] {
  const out: [number, number, number][] = [];
  const gap = (w: number) => junctionGap(w, base.branchSpacing);
  for (let c = 0; c < g.hyphaLength.length; c++) {
    const ps = g.hyphaParentSeg[c];
    if (ps < 0) continue;
    const parent = g.segHypha[ps];
    const node = g.segA[g.segHypha.indexOf(c)];
    // a later fusion split may shorten ps; its tail still ends at the bud node
    const s = g.nodeSegs[node].find(
      (k) => g.segHypha[k] === parent && g.segB[k] === node,
    ) as number;
    const J = gap(g.segWidth0[s]);
    out.push([parent, g.segPos[s], J], [c, 0, J]);
  }
  for (let i = 0; i < g.fusionNode.length; i++) {
    const j = g.fusionNode[i];
    const h = g.segHypha[g.segFusion.indexOf(i)];
    const J = gap(g.fusionWidth[i]);
    const seen: [number, number][] = [];
    for (const k of g.nodeSegs[j]) {
      const kh = g.segHypha[k];
      // the fusing segment (or the tail of a later split of it)
      if (kh === h && g.segB[k] === j && g.segPos[k] === g.hyphaLength[h])
        continue;
      const pos = g.segB[k] === j ? g.segPos[k] : g.segPos[k] - g.segLen[k];
      if (seen.some(([sh, sp]) => sh === kh && Math.abs(sp - pos) < 1e-6))
        continue;
      seen.push([kh, pos]);
      out.push([kh, pos, J]);
    }
    out.push([h, g.hyphaLength[h], J]);
  }
  return out;
}

function nests(g: Growth): number {
  const c = connections(g);
  let bad = 0;
  for (let a = 0; a < c.length; a++)
    for (let b = a + 1; b < c.length; b++)
      if (
        c[a][0] === c[b][0] &&
        Math.abs(c[a][1] - c[b][1]) < Math.min(c[a][2], c[b][2]) * (1 - 1e-9)
      )
        bad++;
  return bad;
}

const NEST_PARAMS = { ...base, width: 1200, height: 800, fusion: 1 };
const nestCache: Growth[] = [];
/** run(NEST_PARAMS, seed), shared by the junction and fusion tests. */
const nest = (seed: number) => {
  nestCache[seed] ??= run(NEST_PARAMS, seed);
  return nestCache[seed];
};

// avoidance off gives 8987 close order-0 pairs, on 2022 (mostly near the shared root)
const CLOSE_BOUND = 3000;

describe('growth', () => {
  it('stable keys are creation counters', () => {
    const g = run(base, 1);
    const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);
    expect(g.hyphaKey).toEqual(upTo(g.hyphaLength.length));
    expect(g.fusionKey).toEqual(upTo(g.fusionNode.length));
    expect(g.crossKey).toEqual(upTo(g.crossOver.length));
    expect(g.hyphaLength.length).toBeGreaterThan(1);
  });

  it('stamps each fusion with its simulation time', () => {
    const g = run(base, 1);
    expect(g.fusionTime).toHaveLength(g.fusionNode.length);
    expect(g.fusionTime.length).toBeGreaterThan(0);
    expect(g.fusionTime[0]).toBeGreaterThan(0);
    for (let i = 1; i < g.fusionTime.length; i++)
      expect(g.fusionTime[i]).toBeGreaterThanOrEqual(g.fusionTime[i - 1]);
    expect(g.fusionTime.at(-1)).toBeLessThanOrEqual(g.time);
  });

  it('is deterministic per seed', () => {
    const a = run(base, 7);
    const b = run(base, 7);
    const c = run(base, 8);
    expect([
      a.segA,
      a.segB,
      a.nodeX,
      a.nodeY,
      a.nodeDepth,
      a.crossUnder,
    ]).toEqual([b.segA, b.segB, b.nodeX, b.nodeY, b.nodeDepth, b.crossUnder]);
    expect(a.nodeX).not.toEqual(c.nodeX);
  });

  it('measures depth along the tubes', () => {
    const g = run(base, 4);
    const fused = new Set(g.fusionNode);
    expect(g.nodeDepth[0]).toBe(0);
    for (let s = 0; s < g.segA.length; s++)
      if (!fused.has(g.segB[s]))
        expect(
          Math.abs(
            g.nodeDepth[g.segB[s]] - g.nodeDepth[g.segA[s]] - g.segLen[s],
          ),
        ).toBeLessThan(1e-6);
    for (const j of g.fusionNode) {
      const hostEnds = g.nodeSegs[j].flatMap((s) => [g.segA[s], g.segB[s]]);
      const d = hostEnds.map((n) => g.nodeDepth[n]);
      expect(g.nodeDepth[j]).toBeGreaterThanOrEqual(Math.min(...d) - 1e-6);
      expect(g.nodeDepth[j]).toBeLessThanOrEqual(Math.max(...d) + 1e-6);
    }
  });

  it('going under changes no shape, only which tube is on top', () => {
    const p = { ...base, width: 1200, height: 800, fusion: 0.5, spread: 0.7 };
    let swapped = 0;
    let downs = 0;
    let total = 0;
    for (const seed of [1, 5, 17]) {
      const over = run({ ...p, under: 0 }, seed);
      const half = run(p, seed);
      const all = run({ ...p, under: 1 }, seed);
      for (const g of [half, all]) {
        for (const k of [
          'nodeX',
          'nodeY',
          'segA',
          'segB',
          'segWidth',
          'fusionNode',
          'crossKey',
          'crossX',
          'crossY',
        ] as const)
          expect(g[k]).toEqual(over[k]);
      }
      for (let c = 0; c < all.crossOver.length; c++) {
        const o = over.crossOver[c];
        const u = over.crossUnder[c];
        if (all.crossOver[c] === o) {
          expect(all.crossUnder[c]).toBe(u);
          continue;
        }
        // swapped: the tube that went over now lies under (a split may have moved either to its tail)
        swapped++;
        expect(all.segHypha[all.crossUnder[c]]).toBe(over.segHypha[o]);
        expect(all.segHypha[all.crossOver[c]]).toBe(over.segHypha[u]);
      }
      half.crossDown.forEach((d) => {
        downs += d;
      });
      total += half.crossDown.length;
    }
    expect(swapped).toBeGreaterThan(5);
    // a fair coin: about half the crossings go under
    expect(downs / total).toBeGreaterThan(0.4);
    expect(downs / total).toBeLessThan(0.6);
  });

  it('an over crossing waits for the hypha it crossed before its bridge is held', () => {
    // shapes on develop before the holder rule changed: [segments, nodes, hash]
    const shapes = [
      [4593, 4579, -1496567489],
      [5185, 5172, 1116312816],
      [4544, 4526, 1204772916],
    ];
    let late = 0;
    for (const seed of [1, 2, 3]) {
      const g = run(
        {
          ...base,
          width: 1200,
          height: 800,
          spread: 0.7,
          fusion: 0.5,
          under: 0,
        },
        seed,
      );
      let h = 0;
      for (let s = 0; s < g.segA.length; s++)
        h = (Math.imul(h, 31) + g.segA[s] * 7 + g.segB[s]) | 0;
      for (let n = 0; n < g.nodeX.length; n++)
        h =
          (Math.imul(h, 31) +
            Math.round(g.nodeX[n] * 100) * 3 +
            Math.round(g.nodeY[n] * 100)) |
          0;
      expect([g.segA.length, g.nodeX.length, h]).toEqual(shapes[seed - 1]);
      const first: number[] = [];
      for (let s = g.segA.length - 1; s >= 0; s--) first[g.segHypha[s]] = s;
      // a fusion split's tail starts at the fusion node; it is old hypha, not new growth
      const split = new Set(g.fusionNode);
      for (let by = 0; by < g.segA.length; by++)
        for (let c = g.segOverlay[by]; c >= 0; c = g.overlayNext[c]) {
          const u = g.crossUnder[c];
          const hit = g.segHypha[u];
          if (first[hit] > by) continue;
          const at =
            g.segPos[u] -
            Math.hypot(
              g.crossX[c] - g.nodeX[g.segB[u]],
              g.crossY[c] - g.nodeY[g.segB[u]],
            );
          const o = g.crossOver[c];
          const ux = g.nodeX[g.segB[u]] - g.nodeX[g.segA[u]];
          const uy = g.nodeY[g.segB[u]] - g.nodeY[g.segA[u]];
          const ox = g.nodeX[g.segB[o]] - g.nodeX[g.segA[o]];
          const oy = g.nodeY[g.segB[o]] - g.nodeY[g.segA[o]];
          const sin = Math.min(
            1,
            Math.abs(ux * oy - uy * ox) /
              Math.hypot(ux, uy) /
              Math.hypot(ox, oy),
          );
          // the bridge's reach along the hit hypha, shrunk by the most a width thickens since
          const reach =
            ((0.75 *
              (g.segWidth[o] + g.segWidth[u]) *
              (1 + Math.sqrt(1 - sin ** 2)) +
              3) /
              Math.max(sin, 0.3) +
              2) /
            1.3;
          for (let s = by + 1; s < g.segA.length; s++)
            if (
              g.segHypha[s] === hit &&
              !split.has(g.segA[s]) &&
              Math.abs(g.segPos[s] - g.segLen[s] - at) < reach
            )
              late++;
        }
    }
    expect(late).toBe(0);
  });

  it('records crossings', () => {
    const g = run({ ...base, fusion: 0, spread: 0.7, under: 0 }, 5);
    expect(g.crossOver.length).toBeGreaterThan(0);
    const dist = (s: number, x: number, y: number) => {
      const ax = g.nodeX[g.segA[s]];
      const ay = g.nodeY[g.segA[s]];
      const dx = g.nodeX[g.segB[s]] - ax;
      const dy = g.nodeY[g.segB[s]] - ay;
      return Math.abs((x - ax) * dy - (y - ay) * dx) / Math.hypot(dx, dy);
    };
    for (let c = 0; c < g.crossOver.length; c++) {
      expect(g.crossOver[c]).toBeGreaterThan(g.crossUnder[c]);
      expect(dist(g.crossOver[c], g.crossX[c], g.crossY[c])).toBeLessThan(1e-6);
      expect(dist(g.crossUnder[c], g.crossX[c], g.crossY[c])).toBeLessThan(
        1e-6,
      );
    }
    for (let s = 0; s < g.segA.length; s++) {
      const walked: number[] = [];
      for (let c = g.segCross[s]; c >= 0; c = g.crossNext[c]) walked.push(c);
      const want = g.crossUnder.flatMap((u, c) => (u === s ? [c] : []));
      expect(walked.sort((x, y) => x - y)).toEqual(want);
    }
  });

  it.each([false, true])(
    'hands each crossing overlay to one segment of the over hypha, at or past it (resized: %s)',
    (resized) => {
      const g = createGrowth(
        { ...base, fusion: 0.5, spread: 0.7 },
        createRandom(5),
      );
      for (let i = 0; i < 60 * 300 && !g.done; i++) {
        g.step(1 / 60);
        // shrinking kills tips without a new segment; their overlays must still land
        if (resized && i === 200) g.resize(300, 200);
      }
      expect(g.done).toBe(true);
      expect(g.crossOver.length).toBeGreaterThan(0);
      const at: number[] = [];
      for (let s = 0; s < g.segA.length; s++)
        for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c]) {
          expect(at[c]).toBeUndefined();
          at[c] = s;
          // a split of the under tube hands the overlay on to its tail piece
          expect([
            g.segHypha[g.crossOver[c]],
            g.segHypha[g.crossUnder[c]],
          ]).toContain(g.segHypha[s]);
          expect(s).toBeGreaterThanOrEqual(g.crossUnder[c]);
        }
      expect(at.filter((s) => s >= 0).length).toBe(g.crossOver.length);
    },
  );

  it('a fusion split moves the crossings past J onto the tail', () => {
    /** Fraction of (x, y) along segment s, A at 0, B at 1. */
    const frac = (g: Growth, s: number, x: number, y: number) => {
      const ax = g.nodeX[g.segA[s]];
      const ay = g.nodeY[g.segA[s]];
      const dx = g.nodeX[g.segB[s]] - ax;
      const dy = g.nodeY[g.segB[s]] - ay;
      return ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy);
    };
    let moved = 0;
    // seeds where a fusion splits a segment past one of its crossings (rare: 4 px segments)
    for (const seed of [17, 29, 36]) {
      const g = run(
        { ...base, width: 1200, height: 800, fusion: 1, spread: 0.7 },
        seed,
      );
      const holder: number[] = [];
      for (let s = 0; s < g.segA.length; s++) {
        for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c])
          holder[c] = s;
        for (let c = g.segCross[s]; c >= 0; c = g.crossNext[c])
          expect(g.crossUnder[c]).toBe(s);
      }
      for (let c = 0; c < g.crossOver.length; c++) {
        for (const s of [g.crossOver[c], g.crossUnder[c]]) {
          const f = frac(g, s, g.crossX[c], g.crossY[c]);
          expect(f).toBeGreaterThan(-1e-6);
          expect(f).toBeLessThan(1 + 1e-6);
        }
        expect(holder[c]).toBeGreaterThanOrEqual(g.crossUnder[c]);
        if (g.crossUnder[c] > g.crossOver[c]) moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
  });

  it('marks each fusion on its tip segment only', () => {
    const g = run({ ...base, fusion: 1, spread: 0.7 }, 6);
    expect(g.fusionNode.length).toBeGreaterThan(0);
    const marked = g.segFusion.flatMap((i, s) => (i >= 0 ? [[i, s]] : []));
    expect(marked.map(([i]) => i)).toEqual(g.fusionNode.map((_, i) => i));
    for (const [i, s] of marked) expect(g.segB[s]).toBe(g.fusionNode[i]);
  });

  it('handles a tiny container', () => {
    const g = run({ ...base, width: 50, height: 50 }, 1);
    expect(g.done).toBe(true);
    expect(g.nodeDepth.every(Number.isFinite)).toBe(true);
  });

  it('terminates with all tips gone, also on 4K and radial', () => {
    for (const p of [
      base,
      { ...base, width: 3840, height: 2160 },
      { ...base, from: [0.5, 0.5] as [number, number], spread: 1 },
    ]) {
      const g = run(p, 3);
      expect(g.done).toBe(true);
      expect(g.tips.length).toBe(0);
      expect(g.segA.length).toBeGreaterThan(0);
    }
  });

  it('grows along the main direction', () => {
    const g = run({ ...base, spread: 0.2 }, 11);
    let sx = 0;
    let sy = 0;
    for (let s = 0; s < g.segA.length; s++) {
      sx += g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]];
      sy += g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]];
    }
    expect(angleBetween(sx, sy, 0, -1)).toBeLessThan(20);
  });

  it('branches leave wide at the default angle', () => {
    // ensemble: bud angle 60.1-66.4°, chord 3 widths out 57.0-61.9° (at 43.75°: 41.6-44.9°)
    const P = { ...base, branchAngle: resolveOptions({}, 1).branchAngle };
    const bud: number[] = [];
    const chord: number[] = [];
    for (let seed = 1; seed <= 6; seed++) {
      const g = run(P, seed);
      for (let h = 0; h < g.hyphaLength.length; h++) {
        const ps = g.hyphaParentSeg[h];
        const first = g.segHypha.indexOf(h);
        if (ps < 0 || first < 0) continue;
        const px = g.nodeX[g.segB[ps]] - g.nodeX[g.segA[ps]];
        const py = g.nodeY[g.segB[ps]] - g.nodeY[g.segA[ps]];
        const n0 = g.segA[first];
        const at = (s: number) => [
          g.nodeX[g.segB[s]] - g.nodeX[n0],
          g.nodeY[g.segB[s]] - g.nodeY[n0],
        ];
        bud.push(angleBetween(px, py, ...(at(first) as [number, number])));
        const far = g.segHypha.findIndex(
          (hh, s) => hh === h && g.segPos[s] >= (3 * g.segWidth0[first]) / 0.75,
        );
        if (far >= 0)
          chord.push(angleBetween(px, py, ...(at(far) as [number, number])));
      }
    }
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
    expect(med(bud)).toBeGreaterThanOrEqual(55);
    expect(med(chord)).toBeGreaterThanOrEqual(50);
  });

  it('no grazing fusions', () => {
    // fusing vs host segment, NEST seeds 1-4; without the 30° refusal fusions go down to 4.5°
    let n = 0;
    for (const seed of [1, 2, 3, 4]) {
      const g = nest(seed);
      for (let i = 0; i < g.fusionNode.length; i++) {
        const j = g.fusionNode[i];
        const f = g.segFusion.indexOf(i);
        if (g.segLen[f] < 0.5) continue; // too short to give a direction
        const d = (s: number) => [
          g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]],
          g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]],
        ];
        const [fx, fy] = d(f);
        // the host is one of the other hyphae's segments at j (a bud there may also end at j)
        let a = 0;
        for (const s of g.nodeSegs[j]) {
          if (g.segHypha[s] === g.segHypha[f] || g.segLen[s] === 0) continue;
          const [hx, hy] = d(s);
          const b = angleBetween(fx, fy, hx, hy);
          a = Math.max(a, Math.min(b, 180 - b));
        }
        expect(a).toBeGreaterThanOrEqual(30 - 1e-6);
        n++;
      }
    }
    expect(n).toBeGreaterThan(30);
  });

  it('a tip meeting a hypha at 15° crosses it, at 60° fuses', () => {
    // a long branch tip moved 2 px before a trunk segment's middle, heading in: one step to fuse
    const fuses = (deg: number, pick: number, at: number) => {
      const g = createGrowth(
        { ...base, width: 1200, height: 800, fusion: 0 },
        createRandom(2),
      );
      for (let i = 0; i < 500; i++) g.step(1 / 60);
      const t = g.tips.filter(
        (q) =>
          g.hyphaOrder[q.hypha] >= 1 && g.hyphaLength[q.hypha] > 26 * q.width,
      )[pick];
      if (!t) return undefined;
      // a trunk segment of hypha 0
      const segs = g.segHypha.flatMap((h, s) => (h === 0 ? [s] : []));
      const s = segs[at];
      const ax = g.nodeX[g.segA[s]];
      const ay = g.nodeY[g.segA[s]];
      const dir = Math.atan2(g.nodeY[g.segB[s]] - ay, g.nodeX[g.segB[s]] - ax);
      const heading = dir + (deg * Math.PI) / 180;
      const mx = (ax + g.nodeX[g.segB[s]]) / 2;
      const my = (ay + g.nodeY[g.segB[s]]) / 2;
      // 2 px back from the hit point along the heading
      g.nodeX.push(mx - 2 * Math.cos(heading));
      g.nodeY.push(my - 2 * Math.sin(heading));
      g.nodeSegs.push([]);
      g.nodeDepth.push(0);
      t.node = g.nodeX.length - 1;
      t.heading = heading;
      (t as unknown as { acc: number }).acc = 4;
      // a tiny branchSpacing makes the junction gap negligible, so the angle decides
      g.setParams({ fusion: 1, tipSpeed: 0, branchSpacing: 1 });
      const h = t.hypha;
      const n = g.fusionNode.length;
      g.step(1e-9);
      // fused into s at the hit point
      return g.fusionNode.slice(n).some((j, i) => {
        const f = g.segFusion.indexOf(n + i);
        return (
          g.segHypha[f] === h &&
          Math.hypot(g.nodeX[j] - mx, g.nodeY[j] - my) < 0.02
        );
      });
    };
    // the first long branch tip and trunk segment 20 (found by a search over tips and segments)
    expect(fuses(60, 0, 20)).toBe(true);
    expect(fuses(15, 0, 20)).toBe(false);
  });

  it('branches forward at branchAngle ± 15° (base 47°) with spec widths', () => {
    const g = run(base, 4);
    let branches = 0;
    for (let h = 0; h < g.hyphaLength.length; h++) {
      const ps = g.hyphaParentSeg[h];
      if (ps < 0) continue;
      const first = g.segHypha.indexOf(h);
      if (first < 0) continue;
      branches++;
      const px = g.nodeX[g.segB[ps]] - g.nodeX[g.segA[ps]];
      const py = g.nodeY[g.segB[ps]] - g.nodeY[g.segA[ps]];
      const cx = g.nodeX[g.segB[first]] - g.nodeX[g.segA[first]];
      const cy = g.nodeY[g.segB[first]] - g.nodeY[g.segA[first]];
      const a = angleBetween(px, py, cx, cy);
      expect(a).toBeGreaterThanOrEqual(25);
      expect(a).toBeLessThanOrEqual(75);
      expect(px * cx + py * cy).toBeGreaterThan(0);
    }
    expect(branches).toBeGreaterThan(0);
    // the bud ramp starts at 0.75 of the 5 px minimum; times the ±15 % width variation
    for (const w of g.segWidth) {
      expect(w).toBeGreaterThanOrEqual(0.75 * 5 * 0.85);
      expect(w).toBeLessThanOrEqual(12 * 1.15);
    }
  });

  it('fuses only when allowed', () => {
    const g0 = run({ ...base, fusion: 0, spread: 0.7 }, 6);
    expect(g0.fusionSeg.filter((f) => g0.segDeath[f] < 0).length).toBe(0);
    const g = run({ ...base, fusion: 1, spread: 0.7 }, 6);
    expect(g.fusionSeg.filter((f) => g.segDeath[f] < 0).length).toBeGreaterThan(
      0,
    );
    // a fusion node has two incoming segment ends (hit A→J and tip →J); a bud node has one
    const fused = g.nodeSegs.some(
      (segs, n) =>
        segs.length >= 3 && segs.filter((s) => g.segB[s] === n).length >= 2,
    );
    expect(fused).toBe(true);
  });

  it('never exceeds 150 live tips', () => {
    const g = createGrowth(
      {
        ...base,
        width: 3840,
        height: 2160,
        tipSpeed: 150,
        branchSpacing: 35,
        branchAngle: 60,
      },
      createRandom(2),
    );
    let peak = 0;
    for (let i = 0; i < 60 * 300 && !g.done; i++) {
      g.step(1 / 60);
      expect(g.tips.length).toBeLessThanOrEqual(150);
      peak = Math.max(peak, g.tips.length);
    }
    expect(g.done).toBe(true);
    expect(peak).toBeGreaterThan(140); // near the cap; exact peak depends on meander
  });

  describe('destination', () => {
    const W = 800;
    const sz = { ...base, width: W, height: W };
    const deepMeanX = (g: ReturnType<typeof run>) => {
      const idx = g.nodeX
        .map((_, i) => i)
        .sort((a, b) => g.nodeDepth[b] - g.nodeDepth[a]);
      const top = idx.slice(0, Math.ceil(idx.length * 0.2));
      return top.reduce((a, i) => a + g.nodeX[i], 0) / top.length;
    };

    it('stops at the finish line', () => {
      for (const seed of [1, 2, 3]) {
        const g = run({ ...sz, to: [0.5, 0.4] }, seed);
        expect(g.done).toBe(true);
        // from (0.5,1) to (0.5,0.4): u = (0,-1)
        for (let i = 0; i < g.nodeX.length; i++)
          expect(-(g.nodeY[i] - 0.4 * W)).toBeLessThanOrEqual(4 + 12);
      }
    });

    it('stopping points spread before the line', () => {
      // from (0.5,1) to (0.5,0.4): u = (0,-1), L = 0.6 W
      const L = 0.6 * W;
      const ds: number[] = [];
      for (const seed of [1, 2, 3]) {
        const g = run({ ...sz, to: [0.5, 0.4] }, seed);
        const last = new Map<number, number>();
        // a fusion split appends a tail piece to its host, so take the max position
        for (let s = 0; s < g.segA.length; s++) {
          const o = last.get(g.segHypha[s]);
          if (o === undefined || g.segPos[s] > g.segPos[o])
            last.set(g.segHypha[s], s);
        }
        for (const [, s] of last) {
          if (g.segFusion[s] >= 0) continue;
          const b = g.segB[s];
          const x = g.nodeX[b];
          const y = g.nodeY[b];
          if (x < 0 || x > W || y < 0 || y > W) continue;
          ds.push(-(y - 0.4 * W));
        }
      }
      ds.sort((a, b) => a - b);
      const q = (f: number) => ds[Math.floor(f * (ds.length - 1))];
      expect(ds.length).toBeGreaterThan(20);
      expect(ds[ds.length - 1]).toBeLessThanOrEqual(4);
      expect(ds[0]).toBeGreaterThanOrEqual(-STOP_MAX * L - 4);
      expect(q(0.75) - q(0.25)).toBeGreaterThanOrEqual(0.02 * L);
    });

    it('heads along the direction, not to the point', () => {
      // median late angle from u, seeds 1-3 with the left run mirrored; ensemble -3.2° to -0.5°
      const late: number[] = [];
      for (const seed of [1, 2, 3]) {
        const pr = { ...sz, to: [0.8, 0.4] as Vec2 };
        const pl = { ...sz, to: [0.2, 0.4] as Vec2 };
        const r = run(pr, seed);
        const l = run(pl, seed);
        for (const s of along(r, pr)) if (s.f >= 0.8) late.push(s.ang);
        for (const s of along(l, pl)) if (s.f >= 0.8) late.push(-s.ang);
        expect(deepMeanX(r) - deepMeanX(l)).toBeGreaterThan(0.1 * W);
      }
      late.sort((a, b) => a - b);
      expect(Math.abs(late[late.length >> 1])).toBeLessThan(10);
    });

    it('keeps the lateral offset, not pulled back to the axis', () => {
      // last tenth's mean |offset| / the others' peak: ensemble 1.07-1.18; point-homing 0.64-0.85
      const len = new Float64Array(10);
      const off = new Float64Array(10);
      for (const seed of SEEDS6)
        for (const s of along(run(HD, seed), HD)) {
          const k = Math.floor(s.f * 10);
          len[k] += s.len;
          off[k] += s.lat * s.len;
        }
      const m = [...off].map((o, k) => o / len[k]);
      expect(m[9] / Math.max(...m.slice(0, 9))).toBeGreaterThanOrEqual(0.9);
    });

    it('no sideways tangle near the end', () => {
      // late length > 60° off u; ensemble 2.6–4.2 %; point-homing 12.9–16.7 %
      let all = 0;
      let off = 0;
      for (const seed of SEEDS6)
        for (const s of along(run(HD, seed), HD))
          if (s.f >= 0.8) {
            all += s.len;
            if (Math.abs(s.ang) > 60) off += s.len;
          }
      expect(off / all).toBeLessThan(0.06);
    });

    it('a finish line on the canvas edge moves off-canvas', () => {
      // to = [0.5, 0] lies on the top edge: the line moves out by M = STOP_MAX·L + 4·w₀
      const M = STOP_MAX * base.height + 4 * 12;
      let ends = 0;
      for (const seed of [1, 2, 3]) {
        const g = run(base, seed);
        for (let i = 0; i < g.nodeY.length; i++)
          expect(g.nodeY[i]).toBeGreaterThanOrEqual(-M - 4);
        const last = new Map<number, number>();
        for (let s = 0; s < g.segA.length; s++) {
          const o = last.get(g.segHypha[s]);
          if (o === undefined || g.segPos[s] > g.segPos[o])
            last.set(g.segHypha[s], s);
        }
        // the ends that reach the top tenth (fusion ends and side exits excluded) lie past the edge
        for (const [, s] of last) {
          const x = g.nodeX[g.segB[s]];
          const y = g.nodeY[g.segB[s]];
          if (g.segFusion[s] >= 0 || y >= 0.1 * base.height) continue;
          if (x < 0 || x > base.width) continue;
          ends++;
          expect(y).toBeLessThan(0);
        }
      }
      expect(ends).toBeGreaterThan(5);
    });

    it('stops at a diagonal finish line', () => {
      const g = run({ ...sz, from: [0.2, 1], to: [0.8, 0.4] }, 1);
      expect(g.done).toBe(true);
      const d = Math.hypot(0.6 * W, 0.6 * W);
      const ux = (0.6 * W) / d;
      const uy = (-0.6 * W) / d;
      for (let i = 0; i < g.nodeX.length; i++)
        expect(
          (g.nodeX[i] - 0.8 * W) * ux + (g.nodeY[i] - 0.4 * W) * uy,
        ).toBeLessThanOrEqual(4 + 12);
    });

    it('handles to a sub-pixel from from', () => {
      const g = run({ ...base, to: [0.5, 1 - 0.0005 / 400] }, 1);
      const h = run({ ...base, to: [0.5 + 0.0005 / 600, 1] }, 1);
      for (const x of [g, h]) {
        expect(x.done).toBe(true);
        expect(x.nodeX.every(Number.isFinite)).toBe(true);
      }
    });

    it('does not funnel into a point', () => {
      // mean over seeds 1-6 is 0.121 (sd/W); one seed alone can sit at 0.073
      let sum = 0;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const g = run({ ...sz, to: [0.8, 0.4] }, seed);
        const xs = g.nodeX.filter((_, i) => g.nodeSegs[i].length === 1);
        const m = xs.reduce((a, b) => a + b, 0) / xs.length;
        sum += Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
      }
      expect(sum / 6).toBeGreaterThan(0.08 * W);
    });

    it('handles to equal to from', () => {
      const g = run({ ...base, to: [0.5, 1] }, 1);
      expect(g.done).toBe(true);
      expect(
        g.nodeX.every(Number.isFinite) && g.nodeY.every(Number.isFinite),
      ).toBe(true);
    });

    it('radial spread ignores to', () => {
      const g = run({ ...sz, from: [0.5, 0.5], spread: 1, to: [0.5, 0.9] }, 1);
      expect(Math.max(...g.nodeY)).toBeGreaterThan(0.9 * W);
    });

    it('resize keeps the finish line', () => {
      const g = createGrowth({ ...sz, to: [0.5, 0.5] }, createRandom(1));
      for (let i = 0; i < 100; i++) g.step(1 / 60);
      const old = g.nodeX.length;
      g.resize(W, 1.5 * W);
      for (let i = 0; i < 60 * 300 && !g.done; i++) g.step(1 / 60);
      expect(g.done).toBe(true);
      // new line: y = 0.5 * 1.5W, u = (0,-1)
      for (let i = old; i < g.nodeX.length; i++)
        expect(0.75 * W - g.nodeY[i]).toBeLessThanOrEqual(4 + 12);
    });
  });

  it('keeps the graph on resize and kills tips outside', () => {
    const g = createGrowth(base, createRandom(1));
    for (let i = 0; i < 120; i++) g.step(1 / 60);
    const segs = g.segA.length;
    const before = g.tips.length;
    g.resize(300, 200);
    expect(g.tips.length).toBeLessThan(before);
    for (const t of g.tips) {
      expect(g.nodeX[t.node]).toBeGreaterThanOrEqual(-24);
      expect(g.nodeX[t.node]).toBeLessThanOrEqual(300 + 24);
      expect(g.nodeY[t.node]).toBeGreaterThanOrEqual(-24);
      expect(g.nodeY[t.node]).toBeLessThanOrEqual(200 + 24);
    }
    g.step(1 / 60);
    expect(g.segA.length).toBeGreaterThanOrEqual(segs);
  });

  it('survives zero size and non-positive speed or spacing without NaN', () => {
    const g = run(
      { ...base, width: 0, height: 0, tipSpeed: 0, branchSpacing: -5 },
      1,
    );
    expect(g.done).toBe(true);
    expect(
      g.nodeX.every(Number.isFinite) && g.nodeY.every(Number.isFinite),
    ).toBe(true);
  });

  it('connection points keep apart along every tube', () => {
    // null (no junction spacing): 89 violations over seeds 1-4
    let bad = 0;
    for (const seed of [1, 2, 3, 4]) bad += nests(nest(seed));
    expect(bad).toBe(0);
  });

  it('junctionGap pins the spec', () => {
    expect(junctionGap(10, 1000)).toBe(60);
    expect(junctionGap(10, 50)).toBe(35);
  });

  it('fusion still happens with spaced junctions', () => {
    // seeds 1-4, < 30° refused: ensemble 52-66 fusions, - 15 % = 44 (without the refusal 91-99)
    let fusions = 0;
    for (const seed of [1, 2, 3, 4]) {
      const g = nest(seed);
      fusions += g.fusionSeg.filter((f) => g.segDeath[f] < 0).length;
    }
    expect(fusions).toBeGreaterThanOrEqual(44);
  });

  it('buds at the configured spacing', () => {
    const g = run(
      { ...base, width: 1600, height: 1000, branchSpacing: 200, fusion: 0 },
      3,
    );
    const gaps: number[] = [];
    for (let h = 0; h < g.hyphaLength.length; h++) {
      if (g.hyphaOrder[h] !== 0) continue;
      const pos: number[] = [];
      for (let c = 0; c < g.hyphaLength.length; c++) {
        const ps = g.hyphaParentSeg[c];
        if (ps >= 0 && g.segHypha[ps] === h) pos.push(g.segPos[ps]);
      }
      pos.sort((a, b) => a - b);
      for (let i = 1; i < pos.length; i++) gaps.push(pos[i] - pos[i - 1]);
    }
    expect(gaps.length).toBeGreaterThan(3);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    expect(mean / 200).toBeGreaterThanOrEqual(0.75);
    expect(mean / 200).toBeLessThanOrEqual(1.25);
  });

  it('deeper orders bud less', () => {
    const g = run(
      { ...base, width: 1600, height: 1000, branchSpacing: 80, fusion: 0 },
      3,
    );
    const buds = [0, 0];
    const len = [0, 0];
    for (let h = 0; h < g.hyphaLength.length; h++) {
      const o = g.hyphaOrder[h];
      if (o < 2) len[o] += g.hyphaLength[h];
      const ps = g.hyphaParentSeg[h];
      if (ps >= 0 && g.hyphaOrder[g.segHypha[ps]] < 2)
        buds[g.hyphaOrder[g.segHypha[ps]]]++;
    }
    expect(len[1]).toBeGreaterThan(0);
    expect(buds[1] / len[1]).toBeLessThan(buds[0] / len[0]);
  });

  it('leading hyphae never fuse', () => {
    const g = run({ ...base, fusion: 1, spread: 0.7 }, 6);
    const ends = new Set(g.fusionNode);
    for (let h = 0; h < g.hyphaLength.length; h++) {
      if (g.hyphaOrder[h] !== 0) continue;
      const last = g.segHypha.lastIndexOf(h);
      expect(ends.has(g.segB[last])).toBe(false);
    }
  });

  it('fuses only grown branches away from their bud point', () => {
    const g = run({ ...base, fusion: 1, spread: 0.7 }, 6);
    expect(g.fusionNode.length).toBeGreaterThan(0);
    expect(g.fusionWidth.length).toBe(g.fusionNode.length);
    for (let i = 0; i < g.fusionNode.length; i++) {
      const j = g.fusionNode[i];
      const tail = g.nodeSegs[j].find((s) => g.segFusion[s] === i);
      expect(tail).toBeDefined();
      const h = g.segHypha[tail as number];
      expect(g.hyphaOrder[h]).toBeGreaterThanOrEqual(1);
      const full = g.segHypha
        .map((hh, s) =>
          hh === h
            ? g.segWidth0[s] / widthVar(g.hyphaKey[h], g.segPos[s], 1)
            : 0,
        )
        .reduce((a, b) => Math.max(a, b), 0);
      expect(g.hyphaLength[h]).toBeGreaterThanOrEqual(25 * full - 1e-6);
      // parent position of the junction vs the bud node
      const parent = g.segHypha[g.hyphaParentSeg[h]];
      const budNode = g.segA[g.segHypha.indexOf(h)];
      const posAt = (n: number) =>
        g.nodeSegs[n]
          .filter((s) => g.segHypha[s] === parent && g.segB[s] === n)
          .map((s) => g.segPos[s])[0];
      const pj = posAt(j);
      if (pj !== undefined)
        expect(Math.abs(pj - posAt(budNode))).toBeGreaterThanOrEqual(
          25 * full - 1e-6,
        );
    }
  });

  it('leading hyphae keep apart', () => {
    // seeds 1-4 measure 1798, 3950, 2176, 1953 (mean 2469)
    let close = 0;
    for (const seed of [1, 2, 3, 4]) {
      const g = run(
        { ...base, width: 1600, height: 1000, tips: 6, spread: 0.3, fusion: 0 },
        seed,
      );
      const lead: number[] = [];
      for (let s = 0; s < g.segA.length; s++)
        if (g.hyphaOrder[g.segHypha[s]] === 0) lead.push(s);
      const mx = (s: number) => (g.nodeX[g.segA[s]] + g.nodeX[g.segB[s]]) / 2;
      const my = (s: number) => (g.nodeY[g.segA[s]] + g.nodeY[g.segB[s]]) / 2;
      for (let i = 0; i < lead.length; i++)
        for (let k = i + 1; k < lead.length; k++) {
          const a = lead[i];
          const b = lead[k];
          if (g.segHypha[a] === g.segHypha[b]) continue;
          if (Math.hypot(mx(a) - mx(b), my(a) - my(b)) < 2 * g.segWidth[a])
            close++;
        }
    }
    expect(close / 4).toBeLessThanOrEqual(CLOSE_BOUND);
  });

  it('ramps new branches in', () => {
    const g = run(base, 4);
    let checked = 0;
    for (let h = 0; h < g.hyphaLength.length; h++) {
      if (g.hyphaParentSeg[h] < 0) continue;
      const segs: number[] = [];
      for (let s = 0; s < g.segHypha.length; s++)
        if (g.segHypha[s] === h) segs.push(s);
      if (segs.length === 0) continue;
      // the ramp, with the keyed width variation divided out
      const w = (s: number) =>
        g.segWidth0[s] / widthVar(g.hyphaKey[h], g.segPos[s], 1);
      const full = Math.max(...segs.map(w));
      const r = w(segs[0]) / full;
      if (g.hyphaLength[h] >= 4 * full) {
        checked++;
        expect(r).toBeGreaterThanOrEqual(0.75);
        expect(r).toBeLessThanOrEqual(0.84);
      }
      // 2 %: a fusion split shortens its host segment, which shifts its position by < 4 px
      for (const s of segs)
        if (g.segPos[s] >= 3 * full)
          expect(Math.abs(w(s) / full - 1)).toBeLessThan(0.02);
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('width varies slowly along a tube', () => {
    // leading hyphae (no ramp, one start width): each segment's width over the hypha's median
    const rel: number[] = [];
    let step = 0; // largest relative change between neighbouring segments
    for (const seed of [1, 2, 3]) {
      const g = run(base, seed);
      for (let h = 0; h < g.hyphaLength.length; h++) {
        if (g.hyphaOrder[h] !== 0) continue;
        const segs = g.segHypha.flatMap((hh, s) => (hh === h ? [s] : []));
        segs.sort((a, b) => g.segPos[a] - g.segPos[b]);
        const ws = segs.map((s) => g.segWidth[s]);
        const med = [...ws].sort((x, y) => x - y)[ws.length >> 1];
        for (const w of ws) rel.push(w / med);
        for (let i = 1; i < ws.length; i++)
          step = Math.max(step, Math.abs(ws[i] - ws[i - 1]) / ws[i - 1]);
      }
    }
    rel.sort((x, y) => x - y);
    const q = (f: number) => rel[Math.floor(f * (rel.length - 1))];
    // null (constant width): IQR 0
    expect(q(0.75) - q(0.25)).toBeGreaterThanOrEqual(0.05);
    expect(rel[0]).toBeGreaterThanOrEqual(0.8);
    expect(rel.at(-1)).toBeLessThanOrEqual(1.2);
    // slow: white noise of the same spread would jump by ~0.1 between segments
    expect(step).toBeLessThanOrEqual(0.02);
  });

  it('assigns order and brightness', () => {
    const g = run(base, 4);
    for (let h = 0; h < g.hyphaLength.length; h++) {
      const ps = g.hyphaParentSeg[h];
      if (ps < 0) {
        expect(g.hyphaOrder[h]).toBe(0);
        expect(g.hyphaBright[h]).toBe(1);
      } else {
        expect(g.hyphaOrder[h]).toBe(g.hyphaOrder[g.segHypha[ps]] + 1);
        expect(g.hyphaBright[h]).toBeGreaterThanOrEqual(0.6);
        expect(g.hyphaBright[h]).toBeLessThanOrEqual(1);
      }
    }
  });

  it('terminates at extreme branching', () => {
    for (const branchSpacing of [400, 60]) {
      const g = run({ ...base, branchSpacing }, 2);
      expect(g.done).toBe(true);
      expect(
        g.nodeX.every(Number.isFinite) && g.nodeY.every(Number.isFinite),
      ).toBe(true);
    }
  });

  it('marks segments near a live tip as apical', () => {
    const g = createGrowth(base, createRandom(1));
    for (let i = 0; i < 60; i++) g.step(1 / 60);
    expect(isApical(g, g.segA.length - 1)).toBe(true);
    expect(isApical(g, 0)).toBe(false);
  });

  it('tubes have occasional sudden bends', () => {
    let pairs = 0;
    let bends = 0;
    let calm = 0;
    for (const seed of [1, 2, 3]) {
      const g = run({ ...base, width: 1600, height: 1000 }, seed);
      const dir = (s: number) =>
        Math.atan2(
          g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]],
          g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]],
        );
      const last = new Map<number, number>();
      for (let s = 0; s < g.segA.length; s++) {
        const q = last.get(g.segHypha[s]);
        last.set(g.segHypha[s], s);
        if (q === undefined || g.segB[q] !== g.segA[s]) continue;
        if (g.segFusion[q] >= 0 || g.segFusion[s] >= 0) continue;
        if (g.segHypha.indexOf(g.segHypha[q]) === q) continue; // q is the first segment
        let d = Math.abs(dir(s) - dir(q));
        if (d > Math.PI) d = 2 * Math.PI - d;
        pairs++;
        if (d >= (7 * Math.PI) / 180) bends++;
        if (d < (3 * Math.PI) / 180) calm++;
      }
    }
    const per1000 = (bends * 1000) / (pairs * 4);
    expect(per1000).toBeGreaterThanOrEqual(3);
    expect(per1000).toBeLessThanOrEqual(12);
    expect(calm / pairs).toBeGreaterThanOrEqual(0.9);
  });

  it('kinks are deterministic', () => {
    const a = run({ ...base, width: 1600, height: 1000 }, 4);
    const b = run({ ...base, width: 1600, height: 1000 }, 4);
    expect(b.nodeX).toEqual(a.nodeX);
    expect(b.nodeY).toEqual(a.nodeY);
  });

  it('branching 0 grows one unbranched hypha per tip', () => {
    const one = run({ ...base, tips: 1, branchSpacing: 1e9 }, 1);
    expect(one.done).toBe(true);
    expect(one.hyphaLength.length).toBe(1);
    expect(
      run({ ...base, tips: 3, branchSpacing: 1e9 }, 1).hyphaLength.length,
    ).toBe(3);
  });
  it('no tip fuses into a fusion segment, even at branchSpacing 0', () => {
    let fusions = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const g = createGrowth(
        { ...base, width: 800, height: 600, fusion: 1, branchSpacing: 0 },
        createRandom(seed),
      );
      for (let i = 0; i < 60 * 120 && !g.done; i++) g.step(1 / 60);
      fusions += g.fusionSeg.length;
      for (let f = 0; f < g.fusionSeg.length; f++)
        expect(g.segB[g.fusionSeg[f]], `seed ${seed} fusion ${f}`).toBe(
          g.fusionNode[f],
        );
    }
    expect(fusions).toBeGreaterThan(0);
  });
});
