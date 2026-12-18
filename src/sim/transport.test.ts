import { describe, expect, it, vi } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, type Growth, isApical } from './growth';
import { autoBursts, base, run } from './test-utils';
import {
  createTransport,
  lateralRoom,
  MAX_BURSTS,
  MAX_NUCLEI,
  type Transport,
  type TransportParams,
  VMAX,
} from './transport';

const params: TransportParams = {
  density: 0.2,
  scale: 1,
  turnover: false, // index-tracking tests: sinks swap-remove, division appends
};
const STEP = 1 / 60;
/** Nearly all runners, so the per-nucleus mechanism tests see runner motion. */
const runners = { beadShare: 0.001 };

/** Typed arrays constructed while fn runs (Float32/Float64/Int32/Uint8). */
function allocsDuring(fn: () => void): number {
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
  for (const C of [Float32Array, Float64Array, Int32Array, Uint8Array])
    vi.stubGlobal(C.name, count(C));
  try {
    fn();
  } finally {
    vi.unstubAllGlobals();
  }
  return made;
}

let big: Growth | undefined;
const bigNetwork = () => {
  big ??= run({ ...base, width: 3840, height: 2160 }, 3);
  return big;
};

const SEEDS = [1, 2, 3, 4];
const grownCache: Growth[] = [];
const grown = (seed: number) => {
  grownCache[seed] ??= run(base, seed);
  return grownCache[seed];
};

/** Distance from (px, py) to segment s of g. */
function distToSeg(g: Growth, s: number, px: number, py: number): number {
  const ax = g.nodeX[g.segA[s]];
  const ay = g.nodeY[g.segA[s]];
  const dx = g.nodeX[g.segB[s]] - ax;
  const dy = g.nodeY[g.segB[s]] - ay;
  const l2 = dx * dx + dy * dy;
  const u =
    l2 > 0
      ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
      : 0;
  return Math.hypot(px - ax - u * dx, py - ay - u * dy);
}

const R = 1.9; // nucleus half short axis at scale 1 and size 1

/** i and j are in the same tube: one hypha, or segments sharing a node. */
function sameTube(g: Growth, a: number, b: number): boolean {
  return (
    g.segHypha[a] === g.segHypha[b] ||
    g.segA[a] === g.segA[b] ||
    g.segA[a] === g.segB[b] ||
    g.segB[a] === g.segA[b] ||
    g.segB[a] === g.segB[b]
  );
}

/** Position along the hypha of nucleus i. */
const hyphaPos = (g: Growth, tr: Transport, i: number) =>
  g.segPos[tr.seg[i]] - (1 - tr.t[i]) * g.segLen[tr.seg[i]];

/** Spec contact: j ahead of i along i's motion within 1.6·(r_i + r_j), lateral gap < r_i + r_j. */
function inContact(tr: Transport, i: number, j: number): boolean {
  const mx = Math.cos(tr.angle[i]) * tr.dir[i];
  const my = Math.sin(tr.angle[i]) * tr.dir[i];
  const dx = tr.x[j] - tr.x[i];
  const dy = tr.y[j] - tr.y[i];
  const along = dx * mx + dy * my;
  const rs = R * (tr.size[i] + tr.size[j]);
  return along > 0 && along <= 1.6 * rs && Math.abs(dx * my - dy * mx) < rs;
}

/** i and j move in opposite directions. */
const headOn = (tr: Transport, i: number, j: number) =>
  Math.cos(tr.angle[i] - tr.angle[j]) * tr.dir[i] * tr.dir[j] < 0;

/** Puts nucleus i at hypha position `pos` on the single hypha of g. */
function putAt(
  g: Growth,
  tr: Transport,
  i: number,
  pos: number,
  bound: number,
) {
  let s = 0;
  while (g.segPos[s] < pos) s++;
  tr.seg[i] = s;
  tr.t[i] = 1 - (g.segPos[s] - pos) / g.segLen[s];
  tr.bound[i] = bound;
  tr.dir[i] = bound; // A→B is outbound on a single hypha
}

let thinNet: Growth | undefined;
/** One unbranched 12 px hypha, with a transport that holds exactly two nuclei (runners). */
function thinTube() {
  thinNet ??= run(
    { ...base, tips: 1, spread: 0, branchSpacing: Infinity, fusion: 0 },
    1,
  );
  const g = thinNet;
  const tr = createTransport(
    g,
    { ...params, density: 2.5 / (0.2 * g.totalLength), ...runners },
    createRandom(7),
  );
  tr.step(STEP);
  return { g, tr };
}

let singleNet: Growth | undefined;
/** One unbranched hypha with its own widths (all `w` px if given) and ~2 runner nuclei. */
function singleTube(w?: number, extra: Partial<TransportParams> = {}) {
  singleNet ??= run(
    { ...base, tips: 1, spread: 0, branchSpacing: Infinity, fusion: 0 },
    1,
  );
  const g: Growth = { ...singleNet, segWidth: [...singleNet.segWidth] };
  if (w) g.segWidth.fill(w);
  const tr = createTransport(
    g,
    { ...params, density: 2.5 / (0.2 * g.totalLength), ...runners, ...extra },
    createRandom(7),
  );
  tr.step(STEP);
  return { g, tr };
}

describe('transport', () => {
  it('spreads nuclei over all colour variants', () => {
    const n = new Array(12).fill(0);
    let count = 0;
    for (const seed of [1, 2, 3]) {
      const g = grown(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(seed),
      );
      for (let k = 0; k < 300; k++) tr.step(STEP);
      for (let i = 0; i < tr.count; i++) n[tr.bucket[i]]++;
      count += tr.count;
    }
    const fair = count / 12;
    for (const c of n) {
      expect(c).toBeGreaterThan(0);
      expect(c).toBeLessThanOrEqual(2 * fair);
    }
  });
  it('nuclei keep a gap to the walls', () => {
    let offsetSeen = 0;
    for (const seed of [1, 2, 3]) {
      const g = grown(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(seed),
      );
      for (let k = 0; k < 600; k++) tr.step(STEP);
      for (let i = 0; i < tr.count; i++) {
        expect(tr.size[i]).toBeGreaterThanOrEqual(0.75);
        expect(tr.size[i]).toBeLessThanOrEqual(1.3);
        const s = tr.seg[i];
        const d = distToSeg(g, s, tr.x[i], tr.y[i]);
        expect(d).toBeLessThanOrEqual(
          lateralRoom(g.segWidth[s], tr.size[i], 1) + 1e-3,
        );
        offsetSeen = Math.max(offsetSeen, d);
      }
    }
    expect(offsetSeen).toBeGreaterThan(0.1); // not vacuous: some nuclei sit off-centre
  });

  it('keeps nuclei on the graph', () => {
    const g = run({ ...base, width: 1200, height: 800 }, 2);
    const tr = createTransport(g, { ...params, density: 0.4 }, createRandom(2));
    for (let i = 0; i < 600; i++) tr.step(STEP);
    expect(tr.count).toBeGreaterThan(100);
    let offset = 0;
    for (let i = 0; i < tr.count; i++) {
      const s = tr.seg[i];
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(g.segA.length);
      expect(tr.t[i]).toBeGreaterThanOrEqual(0);
      expect(tr.t[i]).toBeLessThanOrEqual(1);
      expect(distToSeg(g, s, tr.x[i], tr.y[i])).toBeLessThanOrEqual(
        g.segWidth[s] / 2 - Math.min(1.9, 0.45 * g.segWidth[s]) + 1e-3, // half-width rule at scale 1
      );
      if (tr.lat[i] !== 0) offset++;
    }
    expect(offset).toBeGreaterThan(0); // some nuclei sit abreast in wide hyphae
  });

  it('a fast nucleus cannot pass a slow one at full speed in a thin tube', () => {
    const { g, tr } = thinTube();
    expect(g.hyphaLength.length).toBe(1);
    expect(tr.count).toBe(2);
    const mid = g.hyphaLength[0] / 2;
    putAt(g, tr, 0, mid + 8, 1);
    putAt(g, tr, 1, mid, 1);
    tr.vel[0] = tr.speed[0] = 10;
    tr.vel[1] = tr.speed[1] = 100;
    tr.step(STEP); // place both at their new positions
    let contacts = 0;
    for (let k = 0; k < 100; k++) {
      const touching = inContact(tr, 1, 0);
      const v0 = tr.vel[0];
      const v1 = tr.vel[1];
      const p1 = hyphaPos(g, tr, 1);
      tr.step(STEP);
      if (!touching) continue;
      contacts++;
      expect(hyphaPos(g, tr, 1) - p1).toBeLessThanOrEqual(
        Math.max(v0, 0.45 * v1) * STEP + 1e-6,
      );
    }
    expect(contacts).toBeGreaterThan(0); // contact ends once they sit side by side
  });

  it('nuclei do not overlap deeply in one tube', () => {
    let deep = 0;
    let all = 0;
    for (const seed of [1, 2, 3]) {
      const g = grown(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(seed),
      );
      for (let k = 0; k < 600; k++) {
        tr.step(STEP);
        // every other step (time budget): same share, ensemble 0.113–0.140 either way
        if (k % 2) continue;
        all += tr.count;
        for (let i = 0; i < tr.count; i++)
          for (let j = 0; j < tr.count; j++) {
            if (j === i) continue;
            const lim = 0.7 * R * (tr.size[i] + tr.size[j]);
            const dx = tr.x[j] - tr.x[i];
            if (dx > lim || dx < -lim) continue;
            if (
              Math.hypot(dx, tr.y[j] - tr.y[i]) < lim &&
              sameTube(g, tr.seg[i], tr.seg[j]) &&
              !headOn(tr, i, j) // deliberate short squeezes, bounded by the guard
            ) {
              deep++;
              break;
            }
          }
      }
    }
    // head-on excluded; ensemble 0.132-0.139; before queues, squeeze and spawn spacing 0.27;
    // ~0 is out of reach: two abreast in a 10 px tube are already this close (2.2 < 2.66 px)
    expect(deep / all).toBeLessThan(0.15);
  });

  it('jams and head-on traffic drain', () => {
    for (const seed of [1, 2]) {
      const g = grown(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4, ...runners },
        createRandom(seed),
      );
      tr.step(STEP);
      const per = new Map<number, number>();
      for (let i = 0; i < tr.count; i++) {
        const h = g.segHypha[tr.seg[i]];
        per.set(h, (per.get(h) ?? 0) + 1);
      }
      const jam = [...per].sort((a, b) => b[1] - a[1])[0][0];
      const on: number[] = [];
      for (let i = 0; i < tr.count; i++)
        if (g.segHypha[tr.seg[i]] === jam) on.push(i);
      expect(on.length).toBeGreaterThan(3);
      for (const i of on) tr.vel[i] = 1;
      const free = new Array(tr.count).fill(0);
      const moved = new Array(tr.count).fill(0);
      const left = new Array(tr.count).fill(false);
      const freeLate = new Array(tr.count).fill(0); // the last 300 steps
      const movedLate = new Array(tr.count).fill(0);
      for (let k = 0; k < 900; k++) {
        for (const i of on) tr.speed[i] = 1; // a near-parked crowd: nuclei stay in the tube
        const x0 = on.map((i) => tr.x[i]);
        const y0 = on.map((i) => tr.y[i]);
        tr.step(STEP);
        on.forEach((i, n) => {
          if (left[i]) return;
          // its own v_free this step: eased vel (0 while paused)
          const f = Math.min(VMAX, tr.vel[i]) * STEP;
          const a = tr.angle[i];
          const m = Math.abs(
            (tr.x[i] - x0[n]) * Math.cos(a) + (tr.y[i] - y0[n]) * Math.sin(a),
          );
          free[i] += f;
          moved[i] += m;
          if (k >= 600) {
            freeLate[i] += f;
            movedLate[i] += m;
          }
          if (g.segHypha[tr.seg[i]] !== jam) left[i] = true;
        });
      }
      for (let i = 0; i < tr.count; i++) {
        expect(Number.isFinite(tr.x[i])).toBe(true);
        expect(Number.isFinite(tr.y[i])).toBe(true);
      }
      // a deadlock scores 0; ensemble worst min 0.170, last window 0.062, mean 0.567, − 15 %
      let sum = 0;
      let c = 0;
      for (const i of on)
        if (!left[i]) {
          expect(moved[i]).toBeGreaterThanOrEqual(0.14 * free[i]);
          // still moving at the end catches late deadlocks; the 3 s guard blocks ≤ ~60 % of 5 s
          expect(movedLate[i]).toBeGreaterThanOrEqual(0.05 * freeLate[i]);
          sum += moved[i] / free[i];
          c++;
        }
      expect(sum / c).toBeGreaterThanOrEqual(0.48);
    }

    const { g, tr } = thinTube();
    const mid = g.hyphaLength[0] / 2;
    putAt(g, tr, 0, mid, 1);
    putAt(g, tr, 1, mid + 16, -1);
    tr.vel[0] = tr.speed[0] = 30;
    tr.vel[1] = tr.speed[1] = 30;
    let passed = -1;
    for (let k = 0; k < 180 && passed < 0; k++) {
      tr.step(STEP);
      expect(Number.isFinite(tr.x[0] + tr.y[0] + tr.x[1] + tr.y[1])).toBe(true);
      if (hyphaPos(g, tr, 0) > hyphaPos(g, tr, 1) + 4) passed = k;
    }
    expect(passed).toBeGreaterThanOrEqual(0);
  });

  it('the deadlock guard lets a follower pass a near-stopped leader', () => {
    // 8 px: side by side they would overlap deeply, so the follower queues until the guard fires
    // (with STUCK = ∞ it never passes in 10 s)
    const { g, tr } = singleTube(8);
    const mid = g.hyphaLength[0] / 2;
    putAt(g, tr, 0, mid + 5, 1);
    putAt(g, tr, 1, mid, 1);
    let passed = -1;
    for (let k = 0; k < 600 && passed < 0; k++) {
      tr.vel[0] = tr.speed[0] = 0.3;
      tr.vel[1] = tr.speed[1] = 100;
      tr.step(STEP);
      if (hyphaPos(g, tr, 1) > hyphaPos(g, tr, 0) + 1) passed = k * STEP;
    }
    expect(passed).toBeGreaterThanOrEqual(3); // queued first
    expect(passed).toBeLessThan(4.5); // measured 3.7
  });

  it('the deadlock guard needs 3 s blocked in a row', () => {
    // leader 1.5 s near-stopped, 1.5 s moving: blocked 4.5 s of 9, never 3 s in a row
    const { g, tr } = singleTube(8);
    // near the tube start, leaving room for the 9 s run
    const start = 4;
    putAt(g, tr, 0, start + 5, 1);
    putAt(g, tr, 1, start, 1);
    for (let k = 0; k < 540; k++) {
      tr.vel[0] = tr.speed[0] = Math.floor(k / 90) % 2 ? 40 : 0.3;
      tr.vel[1] = tr.speed[1] = 100;
      tr.pause[0] = 0;
      tr.pause[1] = 0;
      tr.step(STEP);
      expect(hyphaPos(g, tr, 1)).toBeLessThan(hyphaPos(g, tr, 0));
    }
  });

  it('a nucleus released at a dead end recoils', () => {
    // carried to the end, parked till no front is left: the 1.5·W recoil floor still sends it back
    const { g, tr } = singleTube();
    const L = g.hyphaLength[0];
    putAt(g, tr, 0, L - 20, 1);
    putAt(g, tr, 1, L / 3, -1);
    tr.burst(1);
    let gone = -1;
    let back = Infinity;
    for (let k = 0; k < 240; k++) {
      tr.speed[0] = 5; // slow by itself
      tr.step(STEP);
      if (gone < 0 && tr.burstCount === 0) gone = k;
      if (gone >= 0 && k <= gone + 60)
        back = Math.min(back, hyphaPos(g, tr, 0));
    }
    expect(gone).toBeGreaterThan(0);
    expect(L - back).toBeGreaterThanOrEqual(15); // measured 22
  });

  it('back-to-back fronts never park a nucleus for good', () => {
    // fronts 1.7·W/c apart keep the end boost above 0; the 2·W/c park cap must still release it
    for (const st of [0.05, 0.5]) {
      const { g, tr } = singleTube();
      const L = g.hyphaLength[0];
      putAt(g, tr, 0, L - 3, 1);
      putAt(g, tr, 1, L / 3, -1);
      let still = 0;
      let worst = 0;
      for (let k = 0; k < 60 * 20; k++) {
        if (k % 21 === 0) tr.burst(st);
        tr.speed[0] = 30;
        tr.pause[0] = 0;
        const p0 = hyphaPos(g, tr, 0);
        tr.step(STEP);
        const p1 = hyphaPos(g, tr, 0);
        still = L - p1 < 6 && Math.abs(p1 - p0) < 1e-3 ? still + STEP : 0;
        worst = Math.max(worst, still);
      }
      expect(worst).toBeLessThan(1); // measured 0.40–0.43 s
    }
  });

  it('keeps nuclei out of growing apexes', () => {
    const g = createGrowth(base, createRandom(6));
    const tr = createTransport(g, { ...params, density: 0.4 }, createRandom(6));
    let seen = 0;
    for (let k = 0; k < 60 * 300 && !g.done; k++) {
      g.step(STEP);
      tr.step(STEP);
      seen += tr.count;
      for (let i = 0; i < tr.count; i++)
        if (isApical(g, tr.seg[i])) throw new Error(`apical at step ${k}`);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('primes to the stream target and the cap', () => {
    const g = run(base, 1);
    const tr = createTransport(g, params, createRandom(1));
    tr.step(STEP);
    expect(
      Math.abs(tr.count - Math.floor(0.2 * 0.2 * g.totalLength)),
    ).toBeLessThanOrEqual(1);

    const full = createTransport(
      bigNetwork(),
      { ...params, density: 1 },
      createRandom(1),
    );
    full.step(0);
    expect(full.count).toBe(MAX_NUCLEI);
  });

  it('filling the network is not quadratic', () => {
    const g = bigNetwork();
    // best of 3 per size; the time ratio is about the count ratio r when linear, r² when quadratic
    const fill = (density: number) => {
      let best = Number.POSITIVE_INFINITY;
      let count = 0;
      for (let seed = 1; seed <= 3; seed++) {
        const tr = createTransport(
          g,
          { ...params, density, ...runners },
          createRandom(seed),
        );
        const t0 = performance.now();
        tr.step(0);
        best = Math.min(best, performance.now() - t0);
        count = tr.count;
      }
      return { best, count };
    };
    fill(1); // warm-up
    const small = fill(0.1);
    const full = fill(1);
    expect(full.count).toBeGreaterThanOrEqual(3800);
    const r = full.count / small.count;
    expect(r).toBeGreaterThan(4);
    expect(full.best / small.best).toBeLessThan(2 * r);
  });

  // class speeds drawn at spawn: 2 samples match 5 (ensemble: max bin deviation 0.005–0.020)
  const mixOf = () => {
    const tr = createTransport(
      bigNetwork(),
      { ...params, density: 0.4, ...runners },
      createRandom(4),
    );
    const bins = [0, 0, 0, 0];
    let n = 0;
    for (let k = 0; k < 120; k++) {
      tr.step(STEP);
      if (k % 60) continue;
      for (let i = 0; i < tr.count; i++) {
        const v = Math.abs(tr.speed[i]);
        bins[v < 12 ? 0 : v < 72 ? 1 : v < 190 ? 2 : 3]++;
        n++;
      }
    }
    return { bins, n };
  };

  it('mixes speed classes for a forward stream', () => {
    const { bins, n } = mixOf();
    expect(n).toBeGreaterThanOrEqual(3000);
    const want = [0, 0, 0.84, 0.16]; // 72–190 and 190–480 only
    for (let c = 0; c < 4; c++)
      expect(Math.abs(bins[c] / n - want[c])).toBeLessThanOrEqual(0.05);
  });

  it('the class mix does not depend on the growth speed', () => {
    const median = (tipSpeed: number) => {
      const gp = { ...base, width: 1920, height: 1080, tipSpeed };
      const g = run(gp, 3);
      // like the library, which hands its whole option set to the transport
      const tp = { ...params, ...gp, density: 0.4 };
      const tr = createTransport(g, tp, createRandom(4));
      for (let k = 0; k < 120; k++) tr.step(STEP);
      const v: number[] = [];
      for (let i = 0; i < tr.count; i++)
        if (tr.kind[i] === 1) v.push(Math.abs(tr.speed[i]));
      v.sort((x, y) => x - y);
      expect(v.length).toBeGreaterThanOrEqual(30);
      return v[v.length >> 1];
    };
    const slow = median(45);
    const fast = median(135);
    expect(Math.abs(fast / slow - 1)).toBeLessThan(0.1);
    for (const m of [slow, fast]) {
      expect(m).toBeGreaterThanOrEqual(72);
      expect(m).toBeLessThanOrEqual(480);
    }
  });

  it('default growth unchanged', () => {
    const g = run({ ...base, tipSpeed: 90 }, 1);
    let h = 0;
    for (const a of [g.segA, g.segB, g.nodeX])
      for (let i = 0; i < a.length; i++)
        h = (Math.imul(h, 31) + Math.round(a[i] * 1000)) | 0;
    expect([g.segA.length, h]).toEqual([1230, 216401134]);
  });

  it('the trunk feeds the most tips', () => {
    for (const seed of [1, 2, 3]) {
      const g = grown(seed);
      const tr = createTransport(g, params, createRandom(seed));
      tr.step(STEP);
      const feed = tr.hyphaFeed;
      expect(feed.length).toBe(g.hyphaLength.length);
      const rootOf = (h: number) => {
        while (g.hyphaParentSeg[h] >= 0) h = g.segHypha[g.hyphaParentSeg[h]];
        return h;
      };
      let roots = 0;
      for (let h = 0; h < feed.length; h++) {
        expect(Number.isInteger(feed[h]) && feed[h] >= 1).toBe(true);
        const ps = g.hyphaParentSeg[h];
        if (ps < 0) roots++;
        else expect(feed[g.segHypha[ps]]).toBeGreaterThanOrEqual(feed[h]);
        expect(feed[rootOf(h)]).toBeGreaterThanOrEqual(feed[h]);
      }
      expect(roots).toBeGreaterThanOrEqual(1);
      expect(Object.keys(feed).length).toBe(feed.length); // no stray keys
    }
  });

  // crowding halves the free speed: ensemble worst 30.9 px/s, − 15 %
  const LEAD_MIN = 26;
  it('leading hyphae outrun the tips', () => {
    // mean along-tube speed of outbound, moving nuclei on order-0 hyphae
    const lead = (g: Growth, seed: number) => {
      const tr = createTransport(
        g,
        { ...params, ...runners }, // per-nucleus speeds; growing.test feeds the front
        createRandom(seed),
      );
      for (let k = 0; k < 60; k++) tr.step(STEP);
      const pos = (i: number) =>
        g.segPos[tr.seg[i]] + tr.t[i] * g.segLen[tr.seg[i]];
      const hy = new Int32Array(MAX_NUCLEI).fill(-1);
      const p0 = new Float64Array(MAX_NUCLEI);
      let sum = 0;
      let n = 0;
      for (let k = 0; k < 180; k++) {
        for (let i = 0; i < tr.count; i++) {
          const h = g.segHypha[tr.seg[i]];
          const ok =
            tr.bound[i] === 1 && tr.pause[i] <= 0 && g.hyphaOrder[h] === 0;
          hy[i] = ok ? h : -1;
          p0[i] = pos(i);
        }
        const c0 = tr.count;
        tr.step(STEP);
        for (let i = 0; i < Math.min(c0, tr.count); i++) {
          if (hy[i] < 0 || g.segHypha[tr.seg[i]] !== hy[i]) continue;
          const d = Math.abs(pos(i) - p0[i]);
          if (d > 8) continue; // a swapped slot, not a move
          sum += d / STEP;
          n++;
        }
      }
      return sum / n;
    };
    const wide = { ...base, width: 1200, height: 800 };
    for (const seed of [1, 2, 3]) {
      const mid = createGrowth(wide, createRandom(seed));
      for (let i = 0; i < 60 * 6; i++) mid.step(STEP); // 20 s would already be done at this size
      const a = lead(mid, seed);
      const b = lead(run(wide, seed), seed);
      expect(a).toBeGreaterThanOrEqual(LEAD_MIN);
      expect(b).toBeGreaterThanOrEqual(LEAD_MIN);
    }
  });

  it('every regular and transient rolls a fast class', () => {
    const g = run({ ...base, width: 1200, height: 800 }, 2);
    const tr = createTransport(g, params, createRandom(2));
    for (let k = 0; k < 1200; k++) {
      if (k % 240 === 0) tr.burst(0.5);
      tr.step(STEP);
    }
    expect(tr.count).toBeGreaterThan(tr.regulars());
    for (let i = 0; i < tr.count; i++) {
      expect(tr.speed[i]).toBeGreaterThanOrEqual(72);
      expect(tr.speed[i]).toBeLessThanOrEqual(VMAX);
    }
  });

  it('few hyphae flow inbound', () => {
    const g = bigNetwork();
    const tr = createTransport(g, params, createRandom(5));
    tr.step(STEP);
    let inbound = 0;
    let n = 0;
    for (let rep = 0; rep < 12; rep++) {
      // roll every road again by expiring the timers
      tr.step(40);
      for (let h = 0; h < tr.hyphaFlow.length; h++) {
        if (tr.hyphaFlow[h] < 0) inbound++;
        n++;
      }
    }
    // enough road samples: 12 rolls × hyphae; ensemble worst 1920, − 15 %
    expect(n).toBeGreaterThanOrEqual(1600);
    expect(inbound / n).toBeGreaterThanOrEqual(0.06);
    expect(inbound / n).toBeLessThanOrEqual(0.14);
  });

  it('a burst carries the nuclei it reaches', () => {
    for (const seed of [1, 2, 3]) {
      const g = grown(seed);
      const go = (fire: boolean) => {
        const tr = createTransport(g, params, createRandom(seed ^ 0x9e3779b9));
        for (let k = 0; k < 60; k++) tr.step(STEP);
        const x0 = Array.from(tr.x.subarray(0, tr.count));
        const y0 = Array.from(tr.y.subarray(0, tr.count));
        if (fire) tr.burst(1);
        for (let k = 0; k < 30; k++) tr.step(STEP);
        const moved = x0.map((x, i) =>
          Math.hypot(tr.x[i] - x, tr.y[i] - y0[i]),
        );
        return { tr, moved };
      };
      const a = go(true);
      const b = go(false);
      const swept: number[] = [];
      for (let i = 0; i < a.moved.length; i++)
        if (a.tr.glow[i] > 0) swept.push(i);
      expect(swept.length).toBeGreaterThan(0);
      const mean = (m: number[]) =>
        swept.reduce((s, i) => s + m[i], 0) / swept.length;
      // swept/unfired distance; null (no carry) 1; seeds 1–3 measure 2.3, 1.5, 2.3
      expect(mean(a.moved)).toBeGreaterThanOrEqual(1.3 * mean(b.moved));
      expect(swept.some((i) => a.tr.glow[i] > 0.5)).toBe(true);
      for (let i = 0; i < b.tr.count; i++) expect(b.tr.glow[i]).toBe(0);
    }
  });

  it('overlapping bursts stay healthy', () => {
    const grow = (bursts: boolean) => {
      const g = createGrowth(base, createRandom(9));
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(9 ^ 0x9e3779b9),
      );
      for (let k = 0; k < 120; k++) {
        g.step(STEP);
        tr.step(STEP);
      }
      for (let k = 0; k < 300; k++) {
        // MAX_BURSTS + 3 calls spread over the first 10 steps
        if (bursts && k < 10)
          for (let c = k; c < MAX_BURSTS + 3; c += 10)
            tr.burst(c % 2 ? 1 : 0.3);
        g.step(STEP);
        tr.step(STEP);
      }
      return { g, tr };
    };
    const a = grow(false);
    const { g, tr } = grow(true);
    expect(tr.burstsFired).toBe(MAX_BURSTS);
    expect(tr.count).toBeGreaterThan(0);
    for (let i = 0; i < tr.count; i++) {
      expect(Number.isFinite(tr.x[i] + tr.y[i] + tr.t[i])).toBe(true);
      expect(tr.glow[i]).toBeGreaterThanOrEqual(0);
      expect(tr.glow[i]).toBeLessThanOrEqual(1);
    }
    for (let b = 0; b < tr.burstCount; b++)
      expect(Number.isFinite(tr.frontD[b])).toBe(true);
    expect([g.segA, g.segB, g.nodeX, g.nodeY, g.segWidth]).toEqual([
      a.g.segA,
      a.g.segB,
      a.g.nodeX,
      a.g.nodeY,
      a.g.segWidth,
    ]);
  });

  it('burst() does not change growth', () => {
    const grow = (bursts: boolean) => {
      const g = createGrowth(base, createRandom(9));
      const tr = createTransport(g, params, createRandom(9 ^ 0x9e3779b9));
      for (let k = 0; k < 60 * 300 && !g.done; k++) {
        g.step(STEP);
        tr.step(STEP);
        if (bursts && k % 10 === 0) tr.burst(1);
      }
      if (bursts) expect(tr.burstsFired).toBeGreaterThan(0);
      return g;
    };
    const a = grow(false);
    const b = grow(true);
    expect([a.segA, a.segB, a.nodeX, a.nodeY, a.segWidth]).toEqual([
      b.segA,
      b.segB,
      b.nodeX,
      b.nodeY,
      b.segWidth,
    ]);
  });

  it('never fires a burst by itself', () => {
    const tr = createTransport(run(base, 10), params, createRandom(10));
    for (let k = 0; k < 1000; k++) tr.step(STEP);
    expect(tr.burstsFired).toBe(0);
    expect(tr.burstCount).toBe(0);
    for (let i = 0; i < tr.count; i++) expect(tr.glow[i]).toBe(0);
    const bursts = createRandom(10 ^ 0x27d4eb2f);
    for (let k = 0; k < 600; k++) {
      autoBursts(tr, bursts, 2, STEP);
      tr.step(STEP);
    }
    expect(tr.burstsFired).toBeGreaterThan(0);
  });

  it('ignores burst() on an empty network', () => {
    const g = createGrowth(base, createRandom(1));
    const tr = createTransport(g, params, createRandom(1));
    expect(() => tr.burst(1)).not.toThrow();
    expect(tr.burstsFired).toBe(0);
    expect(tr.burstCount).toBe(0);
    tr.step(STEP);
    expect(tr.count).toBe(0);
  });
  it('primes 60 % outbound, and entering nuclei start outbound', () => {
    // pooled over seeds: one network has ~350 nuclei, so ±0.05 is only ~2 sd
    let out = 0;
    let n = 0;
    for (const seed of SEEDS) {
      const tr = createTransport(
        grown(seed),
        { ...params, density: 0.4, ...runners }, // beads are always outbound
        createRandom(seed),
      );
      tr.step(STEP);
      for (let i = 0; i < tr.count; i++) if (tr.bound[i] === 1) out++;
      n += tr.count;
    }
    expect(out / n).toBeGreaterThanOrEqual(0.55);
    expect(out / n).toBeLessThanOrEqual(0.65);
    // entry at the start node, on a growing network (closed: every new uid enters)
    let entered = 0;
    for (const seed of [1, 2, 3]) {
      const g = createGrowth(base, createRandom(seed));
      const tr = createTransport(
        g,
        { ...params, ...runners },
        createRandom(seed ^ 0x9e3779b9),
      );
      const seen = new Set<number>();
      for (let k = 0; k < 600; k++) {
        g.step(STEP);
        tr.step(STEP);
        for (let i = 0; i < tr.count; i++)
          if (!seen.has(tr.uid[i])) {
            seen.add(tr.uid[i]);
            entered++;
            expect(tr.bound[i]).toBe(1);
          }
      }
    }
    // enough entries to check: ensemble worst 70, − 15 %
    expect(entered).toBeGreaterThanOrEqual(59);
  });

  it.each(SEEDS)(
    'outbound nuclei move outward, inbound inward (seed %i)',
    (seed) => {
      const g = grown(seed);
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(seed),
      );
      tr.step(STEP);
      const depth = (i: number) => {
        const s = tr.seg[i];
        const a = g.nodeDepth[g.segA[s]];
        return a + tr.t[i] * (g.nodeDepth[g.segB[s]] - a);
      };
      const n = tr.count;
      const d0 = Array.from({ length: n }, (_, i) => depth(i));
      const x0 = Array.from(tr.x.subarray(0, n));
      const y0 = Array.from(tr.y.subarray(0, n));
      const b0 = Array.from(tr.bound.subarray(0, n));
      const same = new Array(n).fill(true);
      for (let k = 0; k < 60; k++) {
        tr.step(STEP);
        for (let i = 0; i < n; i++) if (tr.bound[i] !== b0[i]) same[i] = false;
      }
      const sum = [0, 0];
      const cnt = [0, 0];
      for (let i = 0; i < n; i++) {
        if (!same[i] || Math.hypot(tr.x[i] - x0[i], tr.y[i] - y0[i]) <= 1)
          continue;
        const c = b0[i] === 1 ? 0 : 1;
        sum[c] += depth(i) - d0[i];
        cnt[c]++;
      }
      expect(cnt[0]).toBeGreaterThan(10);
      expect(cnt[1]).toBeGreaterThan(10);
      expect(sum[0] / cnt[0]).toBeGreaterThan(0);
      expect(sum[1] / cnt[1]).toBeLessThan(0);
    },
  );

  it.each(SEEDS)('does not jitter (seed %i)', (seed) => {
    const tr = createTransport(
      grown(seed),
      { ...params, density: 0.4 },
      createRandom(seed),
    );
    tr.step(STEP);
    const n = tr.count;
    const flips = new Array(n).fill(0);
    const prev = Array.from(tr.bound.subarray(0, n));
    for (let k = 0; k < 120; k++) {
      tr.step(STEP);
      for (let i = 0; i < n; i++)
        if (tr.bound[i] !== prev[i]) {
          flips[i]++;
          prev[i] = tr.bound[i];
        }
    }
    expect(flips.filter((f) => f > 1).length / n).toBeLessThan(0.1);
  });

  it('keeps flowing around gridlock', () => {
    const g = run({ ...base, width: 1200, height: 800 }, 2);
    const tr = createTransport(g, { ...params, density: 0.4 }, createRandom(2));
    tr.step(STEP);
    // jam the hypha that holds the most nuclei
    const per = new Map<number, number>();
    for (let i = 0; i < tr.count; i++) {
      const h = g.segHypha[tr.seg[i]];
      per.set(h, (per.get(h) ?? 0) + 1);
    }
    const jam = [...per].sort((a, b) => b[1] - a[1])[0][0];
    let x0: number[] = [];
    let y0: number[] = [];
    for (let k = 0; k < 600; k++) {
      if (k === 480) {
        x0 = Array.from(tr.x.subarray(0, tr.count));
        y0 = Array.from(tr.y.subarray(0, tr.count));
      }
      tr.step(STEP);
    }
    let moved = 0;
    for (let i = 0; i < tr.count; i++) {
      expect(Number.isFinite(tr.x[i])).toBe(true);
      expect(Number.isFinite(tr.y[i])).toBe(true);
      expect(Number.isFinite(tr.t[i])).toBe(true);
      const s = tr.seg[i];
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(g.segA.length);
      expect(tr.t[i]).toBeGreaterThanOrEqual(0);
      expect(tr.t[i]).toBeLessThanOrEqual(1);
      expect(distToSeg(g, s, tr.x[i], tr.y[i])).toBeLessThanOrEqual(
        g.segWidth[s] / 2 - Math.min(1.9, 0.45 * g.segWidth[s]) + 1e-3,
      );
      if (
        g.segHypha[s] !== jam &&
        Math.hypot(tr.x[i] - x0[i], tr.y[i] - y0[i]) > 50
      )
        moved++;
    }
    expect(moved).toBeGreaterThan(0);
  });

  /** One shared flow-life run (seeds 1–2, 30 s) for the easing, pause and z tests. */
  let flow:
    | {
        easeBad: number;
        maxPause: number;
        rising: number;
        paused: number;
        n: number;
        zOut: number;
        zStep: number;
      }
    | undefined;
  const flowRun = () => {
    if (flow) return flow;
    const f = {
      easeBad: 0, // easing steps past the τ bound (first 600 steps)
      maxPause: 0,
      rising: 0, // paused steps where vel did not decay
      paused: 0,
      n: 0,
      zOut: 0, // z outside [-1, 1] (first 300 steps)
      zStep: 0, // mean |Δz| per second (first 300 steps)
    };
    const k = STEP / 0.4;
    let zSum = 0;
    let zN = 0;
    for (const seed of [1, 2]) {
      const tr = createTransport(
        grown(seed),
        { ...params, density: 0.4, ...runners }, // per-nucleus speed easing and pauses
        createRandom(seed),
      );
      tr.step(STEP);
      const m = tr.count;
      const seen = new Uint8Array(m);
      const prev = Float64Array.from(tr.vel.subarray(0, m));
      const wasRunner = Uint8Array.from(tr.kind.subarray(0, m));
      const z0 = Float64Array.from(tr.z.subarray(0, m));
      // plain counters: expect() per nucleus per step is slow
      for (let s = 1; s <= 1800; s++) {
        tr.step(STEP);
        for (let i = 0; i < m; i++) {
          const v = tr.vel[i];
          // a runner that settles into a bead rests: only steps of a runner count
          const runner = wasRunner[i] === 1 && tr.kind[i] === 1;
          wasRunner[i] = tr.kind[i];
          const paused = tr.pause[i] > 0;
          // the target: the class speed, or 0 while paused
          const to = paused ? 0 : tr.speed[i];
          // 1e-6 relative: vel is a Float32Array, rounding to its ulp
          if (
            runner &&
            s <= 600 &&
            Math.abs(v - prev[i]) >
              Math.abs(to - prev[i]) * k + 1e-6 * Math.max(1, v)
          )
            f.easeBad++;
          f.maxPause = Math.max(f.maxPause, tr.pause[i]);
          if (paused) {
            seen[i] = 1;
            if (v > prev[i]) f.rising++;
          }
          prev[i] = v;
          if (s <= 300 && !(Math.abs(tr.z[i]) <= 1)) f.zOut++;
        }
        if (s <= 300 && s % 60 === 0) {
          for (let i = 0; i < m; i++) {
            zSum += Math.abs(tr.z[i] - z0[i]);
            z0[i] = tr.z[i];
          }
          zN += m;
        }
      }
      for (const v of seen) f.paused += v;
      f.n += m;
    }
    f.zStep = zSum / zN;
    flow = f;
    return f;
  };

  it('speed eases instead of jumping', () => {
    expect(flowRun().easeBad).toBe(0);
  });

  it('nuclei pause sometimes and briefly', () => {
    const f = flowRun();
    expect(f.paused / f.n).toBeGreaterThanOrEqual(0.05);
    expect(f.maxPause).toBeLessThanOrEqual(1.2);
    expect(f.rising).toBe(0);
  });

  it('z drifts within the tube depth', () => {
    const f = flowRun();
    expect(f.zOut).toBe(0);
    expect(f.zStep).toBeGreaterThanOrEqual(0.1);
    expect(f.zStep).toBeLessThanOrEqual(0.6);
  });

  it('step allocates nothing on a renewing network once warm', () => {
    const p = { ...base, width: 500, height: 350, renewal: 1 };
    const g = createGrowth(p, createRandom(5), createRandom(5 ^ 0x85ebca6b));
    const tr = createTransport(
      g,
      { density: 0.6, scale: 1 },
      createRandom(5 ^ 0x9e3779b9),
    );
    const bursts = createRandom(5 ^ 0x27d4eb2f);
    // 600 s: past the conveyor index's last doubling (`sized` in conveyor.ts) for this seed
    for (let k = 0; k < 60 * 600; k++) {
      g.step(STEP);
      autoBursts(tr, bursts, 0.5, STEP);
      tr.step(STEP);
    }
    let made = 0;
    for (let k = 0; k < 60 * 120; k++) {
      g.step(STEP);
      made += allocsDuring(() => {
        autoBursts(tr, bursts, 0.5, STEP);
        tr.step(STEP);
      });
    }
    expect(made).toBe(0);
    expect(g.cohortsStarted).toBeGreaterThan(0);
  }, 120000);

  it('the index allocates nothing per step', () => {
    const g = run({ ...base, width: 400, height: 300 }, 1);
    const tr = createTransport(
      g,
      { ...params, density: 0.5, turnover: true },
      createRandom(1 ^ 0x9e3779b9),
    );
    for (let k = 0; k < 120; k++) tr.step(STEP);
    const made = allocsDuring(() => {
      for (let k = 0; k < 120; k++) tr.step(STEP);
    });
    expect(made).toBe(0);
    expect(tr.count).toBeGreaterThan(0);
  }, 60000);
});
