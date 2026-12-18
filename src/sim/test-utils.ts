import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth, type GrowthParams } from './growth';
import { MAX_NUCLEI, type Transport } from './transport';

export const base: GrowthParams = {
  width: 600,
  height: 400,
  from: [0.5, 1],
  to: [0.5, 0],
  spread: 0.35,
  tips: 3,
  tipSpeed: 90,
  branchSpacing: 88,
  branchAngle: 47,
  fusion: 0.5,
  scale: 1,
  renewal: 0,
};

// 'ensemble' in test comments: seeds × k = 0..3 dummy growth draws, the spread a bound must hold

/** Steps a growth at 1/60 s until done, capped at 300 simulated seconds. */
export function run(params: GrowthParams, seed: number): Growth {
  const g = createGrowth(params, createRandom(seed));
  for (let i = 0; i < 60 * 300 && !g.done; i++) g.step(1 / 60);
  return g;
}

/** Throws if the graph keeps a tombstoned entry where living code reads it. */
export function assertGraph(g: Growth): void {
  const fail = (m: string) => {
    throw new Error(`assertGraph: ${m}`);
  };
  const dying = (s: number) => g.segDeath[s] >= 0;
  const dead = (s: number) => dying(s) && g.time - g.segDeath[s] >= FADE_S;
  g.nodeSegs.forEach((list, n) => {
    for (const s of list) if (dead(s)) fail(`dead segment ${s} at node ${n}`);
  });
  const n = g.segA.length;
  for (let s = 0; s < n; s++) {
    if (dying(s)) continue;
    for (const [head, next] of [
      [g.segCross[s], g.crossNext],
      [g.segOverlay[s], g.overlayNext],
    ] as const)
      for (let c = head; c >= 0; c = next[c])
        if (dying(g.crossOver[c]) || dying(g.crossUnder[c]))
          fail(`dying crossing ${c} on segment ${s}`);
  }
  const out: number[] = [];
  const W = g.width;
  const H = g.height;
  const k = g.query(-W, -H, 2 * W, 2 * H, out);
  for (let i = 0; i < k; i++)
    if (dying(out[i])) fail(`query returns dying segment ${out[i]}`);
  // reachability from the roots (nodes 0..roots-1) through living segments
  const seen = new Uint8Array(g.nodeX.length);
  const stack: number[] = [];
  for (let r = 0; r < g.roots; r++) {
    seen[r] = 1;
    stack.push(r);
  }
  while (stack.length > 0) {
    const v = stack.pop() as number;
    for (const s of g.nodeSegs[v]) {
      if (dying(s)) continue;
      for (const w of [g.segA[s], g.segB[s]])
        if (!seen[w]) {
          seen[w] = 1;
          stack.push(w);
        }
    }
  }
  for (let s = 0; s < n; s++)
    if (!dying(s) && !seen[g.segA[s]]) fail(`segment ${s} is unreachable`);
  // leaf-first death: a living branch keeps its parent segment
  for (let h = 0; h < g.hyphaKey.length; h++)
    if (g.hyphaDeath[h] < 0 && g.hyphaOrder[h] >= 1) {
      const ps = g.hyphaParentSeg[h];
      if (ps < 0 || dying(ps)) fail(`living hypha ${h} lost its parent`);
    }
  for (const [name, keys] of [
    ['hyphaKey', g.hyphaKey],
    ['fusionKey', g.fusionKey],
    ['crossKey', g.crossKey],
  ] as const)
    if (new Set(keys).size !== keys.length) fail(`duplicate ${name}`);
}

/** The living graph by geometry and stable keys, independent of array ids. */
export function living(g: Growth) {
  const xy = (n: number) => [g.nodeX[n], g.nodeY[n]];
  const seg = (s: number) => [...xy(g.segA[s]), ...xy(g.segB[s])];
  const chain = (head: number, next: number[]) => {
    const keys: number[] = [];
    for (let c = head; c >= 0; c = next[c]) keys.push(g.crossKey[c]);
    return keys;
  };
  const segs = g.segA.flatMap((_, s) => {
    if (g.segDeath[s] >= 0) return [];
    const h = g.segHypha[s];
    return [
      [
        ...seg(s),
        g.segWidth[s],
        g.segPos[s],
        g.hyphaKey[h],
        g.hyphaOrder[h],
        g.hyphaBright[h],
      ],
    ];
  });
  const cross = g.crossOver.flatMap((o, c) =>
    g.segDeath[o] >= 0 || g.segDeath[g.crossUnder[c]] >= 0
      ? []
      : [[...seg(o), ...seg(g.crossUnder[c]), g.crossKey[c]]],
  );
  const fus = g.fusionSeg.flatMap((f, i) =>
    g.segDeath[f] >= 0 ? [] : [[...xy(g.fusionNode[i]), g.fusionKey[i]]],
  );
  const chains = g.segA.flatMap((_, s) =>
    g.segDeath[s] >= 0
      ? []
      : [
          [
            chain(g.segCross[s], g.crossNext),
            chain(g.segOverlay[s], g.overlayNext),
            String(g.segCapAt[s]),
          ],
        ],
  );
  const conn = g.conn.flatMap((c, h) =>
    g.hyphaDeath[h] < 0 ? [[g.hyphaKey[h], ...c]] : [],
  );
  return { segs, cross, fus, chains, conn };
}

/** pileMeter().ratio() bound: worst of 4 stream offsets 7.26 + 15 %; no crowding 12.6–15.5. */
export const PILE_K = 8.4;
/**
 * maxRatio() ceiling, so one big pile can't hide in the top-5 mean: worst of 4 stream offsets
 * 10.1 + 15 %; no crowding 14.4–28.7.
 */
export const PILE_MAX = 11.7;
/** Per seed the mean of the 5 largest node counts (within 2 widths) over the mean nonzero count. */
export function pileMeter() {
  let top = 0;
  let seeds = 0;
  let sum = 0;
  let n = 0;
  let max = 0;
  return {
    add(g: Growth, tr: Transport) {
      const counts: number[] = [];
      let wMax = 0;
      for (const w of g.segWidth) wMax = Math.max(wMax, w);
      // nuclei bucketed in cells of the largest radius (2·wMax): a node only checks its 3×3 cells
      const cell = Math.max(1, 2 * wMax);
      const key = (cx: number, cy: number) => cx * 65536 + cy;
      const bins = new Map<number, number[]>();
      for (let i = 0; i < tr.count; i++) {
        const k = key(Math.floor(tr.x[i] / cell), Math.floor(tr.y[i] / cell));
        const b = bins.get(k);
        if (b) b.push(i);
        else bins.set(k, [i]);
      }
      for (let nd = 0; nd < g.nodeX.length; nd++) {
        let w = 0;
        for (const sg of g.nodeSegs[nd]) w = Math.max(w, g.segWidth[sg]);
        const cx = Math.floor(g.nodeX[nd] / cell);
        const cy = Math.floor(g.nodeY[nd] / cell);
        let c = 0;
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (const i of bins.get(key(cx + dx, cy + dy)) ?? [])
              if (
                Math.hypot(tr.x[i] - g.nodeX[nd], tr.y[i] - g.nodeY[nd]) <=
                2 * w
              )
                c++;
        if (c > 0) counts.push(c);
      }
      counts.sort((a, b) => b - a);
      const k = Math.min(5, counts.length);
      for (let j = 0; j < k; j++) top += counts[j] / k;
      for (const c of counts) sum += c;
      if (counts.length > 0) max = Math.max(max, counts[0]);
      n += counts.length;
      seeds++;
    },
    ratio: () => top / seeds / (sum / n),
    /** Largest single node count over the pooled mean: catches one big pile. */
    maxRatio: () => max / (sum / n),
  };
}

// stream test helpers, shared by stream.test.ts and growing.test.ts
const R = 1.9; // nucleus half short axis at scale 1 and size 1
export const contact = (tr: Transport, i: number, j: number) =>
  1.6 * R * (tr.size[i] + tr.size[j]);
export const dist = (tr: Transport, i: number, j: number) =>
  Math.hypot(tr.x[i] - tr.x[j], tr.y[i] - tr.y[j]);

/** i divides with another divider in contact in its tube (a bud feed divides across the node). */
export function partnerOf(g: Growth, tr: Transport, i: number): number {
  if (!(tr.split[i] > 0)) return -1;
  const a = tr.seg[i];
  for (let j = 0; j < tr.count; j++) {
    const b = tr.seg[j];
    if (
      j !== i &&
      tr.split[j] > 0 &&
      (g.segHypha[b] === g.segHypha[a] ||
        g.segA[b] === g.segA[a] ||
        g.segA[b] === g.segB[a] ||
        g.segB[b] === g.segA[a] ||
        g.segB[b] === g.segB[a]) &&
      dist(tr, i, j) <= contact(tr, i, j)
    )
      return j;
  }
  return -1;
}

/**
 * Steps g and tr, calling `each(k)` after every step with the new nuclei (indices) and
 * the last-step fades of the nuclei that disappeared; `false` from `each` stops.
 */
export function watch(
  g: Growth,
  tr: Transport,
  steps: number,
  each: (
    k: number,
    born: number[],
    gone: number[],
    drop: number,
  ) => boolean | undefined,
  before?: (k: number) => void,
) {
  // uid → last step seen and its fade then (typed arrays: a Map per step is the slow part)
  const stamp = new Int32Array(1 << 20).fill(-2);
  const fade = new Float32Array(1 << 20);
  let prev = new Int32Array(MAX_NUCLEI);
  let now = new Int32Array(MAX_NUCLEI);
  let nPrev = 0;
  for (let k = 0; k < steps; k++) {
    before?.(k);
    const c0 = tr.count;
    if (!g.done) g.step(1 / 60);
    tr.step(1 / 60);
    const born: number[] = [];
    for (let i = 0; i < tr.count; i++) {
      const u = tr.uid[i];
      if (stamp[u] !== k - 1) born.push(i);
      stamp[u] = k;
      fade[u] = tr.fade[i];
      now[i] = u;
    }
    const gone: number[] = [];
    for (let q = 0; q < nPrev; q++)
      if (stamp[prev[q]] !== k) gone.push(fade[prev[q]]);
    if (each(k, born, gone, c0 - tr.count) === false) break;
    [prev, now] = [now, prev];
    nPrev = tr.count;
  }
}

/**
 * Per living hypha longer than 3 widths (width = its area / length): its length, the sorted
 * positions of its regular nuclei along it (from the base) and U(x), the target nucleus count
 * on [0, x] = ∫ perArea·width, so U(b) − U(a) is the stretch in local target spacings.
 */
function tubes(g: Growth, tr: Transport) {
  const H = g.hyphaLength.length;
  const area = new Array(H).fill(0);
  const segs: number[][] = Array.from({ length: H }, () => []);
  let total = 0;
  for (let s = 0; s < g.segA.length; s++) {
    if (g.segDeath[s] >= 0) continue;
    const a = g.segWidth[s] * g.segLen[s];
    area[g.segHypha[s]] += a;
    total += a;
    segs[g.segHypha[s]].push(s);
  }
  const per = total > 0 ? tr.baseCount / total : 0;
  const pos: number[][] = Array.from({ length: H }, () => []);
  for (let i = 0; i < tr.regulars(); i++) {
    const s = tr.seg[i];
    if (g.segDeath[s] < 0)
      pos[g.segHypha[s]].push(g.segPos[s] - (1 - tr.t[i]) * g.segLen[s]);
  }
  const out: { L: number; x: number[]; U: (x: number) => number }[] = [];
  for (let h = 0; h < H; h++) {
    const L = g.hyphaLength[h];
    if (!(area[h] > 0 && L > (3 * area[h]) / L)) continue;
    const ss = segs[h].sort((a, b) => g.segPos[a] - g.segPos[b]);
    const U = (x: number) => {
      let u = 0;
      for (const s of ss) {
        const b = g.segPos[s];
        const a = b - g.segLen[s];
        if (x <= a) break;
        u += per * g.segWidth[s] * (Math.min(x, b) - a);
      }
      return u;
    };
    out.push({ L, x: pos[h].sort((a, b) => a - b), U });
  }
  return out;
}

/**
 * Share of living tube length (hyphae longer than 3 widths) in runs without a regular nucleus
 * longer than k local target spacings (1 / (perArea · width)); base->first and last->end count.
 */
export function emptyShare(g: Growth, tr: Transport, k = 8): number {
  let empty = 0;
  let total = 0;
  for (const { L, x, U } of tubes(g, tr)) {
    const xs = [0, ...x, L];
    for (let j = 1; j < xs.length; j++)
      if (U(xs[j]) - U(xs[j - 1]) > k) empty += xs[j] - xs[j - 1];
    total += L;
  }
  return total > 0 ? empty / total : 0;
}

/** Gaps between consecutive regular nuclei on each hypha (as tubes()), in local target spacings. */
export function gapList(g: Growth, tr: Transport): number[] {
  const gaps: number[] = [];
  for (const { x, U } of tubes(g, tr))
    for (let j = 1; j < x.length; j++) gaps.push(U(x[j]) - U(x[j - 1]));
  return gaps;
}

/** CV and median of gapList(). */
export function gapStats(
  g: Growth,
  tr: Transport,
): { cv: number; median: number } {
  const v = gapList(g, tr).sort((a, b) => a - b);
  if (v.length === 0) return { cv: 0, median: 0 };
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return { cv: mean > 0 ? sd / mean : 0, median: v[Math.floor(v.length / 2)] };
}

/** Random bursts at `rate` per second, strength 0.5; call once before each `tr.step(dt)`. */
export function autoBursts(
  tr: Transport,
  random: () => number,
  rate: number,
  dt: number,
) {
  if (random() < rate * dt) tr.burst(0.5);
}
