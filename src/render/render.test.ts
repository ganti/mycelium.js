import { describe, expect, it, vi } from 'vitest';
import { hash01, noise1 } from '../noise';
import { resolveOptions } from '../options';
import { createRandom } from '../random';
import { createGrowth, FADE_S, type Growth } from '../sim/growth';
import {
  HITS,
  type Modulation,
  type ModulationState,
  NEUTRAL_STATE,
} from '../sim/modulation';
import { base, run } from '../sim/test-utils';
import { createTransport, lateralRoom } from '../sim/transport';
import {
  bridgeReach,
  bridgeSpan,
  deathClip,
  drawHyphae,
  drawSegs,
  putBackOf,
  repaint,
  WALL,
  WOBBLE,
  widthClip,
} from './hyphae';
import { drawLive, sensitivity, type View } from './live';
import { createSprites } from './sprites';

const o = resolveOptions({}, 1);
const palette = o.palette;

/**
 * Brute force over all ids: the living segments below `limit` that `repaint` redraws for
 * `clip`: a cell (3 w + 14 px) of its box among the cells within 3 w + 14 of a clip shape's
 * box, or a crossing of its overlay chain, or one its bridge puts back, among those within
 * 7 w + 20 (w the widest segment).
 */
/** widthClip into a fresh array: its length is then exactly the count. */
function wclip(g: Growth, h: number): number[] {
  const out: number[] = [];
  widthClip(g, h, 1, out);
  return out;
}

function repainted(g: Growth, clip: number[], limit: number): number[] {
  const mw = Math.max(...g.segWidth);
  const ml = 3 * mw + 14;
  const cells = (m: number) => {
    const set = new Set<string>();
    for (let i = 0; i < clip.length; i += 5) {
      const [ax, ay, bx, by, r] = clip.slice(i, i + 5);
      const f = (v: number) => Math.floor(v / ml);
      for (
        let x = f(Math.min(ax, bx) - r - m);
        x <= f(Math.max(ax, bx) + r + m);
        x++
      )
        for (
          let y = f(Math.min(ay, by) - r - m);
          y <= f(Math.max(ay, by) + r + m);
          y++
        )
          set.add(`${x},${y}`);
    }
    return set;
  };
  const own = cells(ml);
  const mo = 7 * mw + 20;
  // a bridge draws within its reach and the widest tube's half width (+ wall, + 1) of its crossing
  const across = (mw / 2) * (1 + WOBBLE) + WALL + 1;
  const near = (x: number, y: number, e: number) => {
    for (let i = 0; i < clip.length; i += 5) {
      const [ax, ay, bx, by, r] = clip.slice(i, i + 5);
      if (
        x >= Math.min(ax, bx) - r - e &&
        x <= Math.max(ax, bx) + r + e &&
        y >= Math.min(ay, by) - r - e &&
        y <= Math.max(ay, by) + r + e
      )
        return true;
    }
    return false;
  };
  const ids: number[] = [];
  for (let s = 0; s < limit; s++) {
    if (g.segDeath[s] >= 0) continue;
    const xs = [g.nodeX[g.segA[s]], g.nodeX[g.segB[s]]].map((v) =>
      Math.floor(v / ml),
    );
    const ys = [g.nodeY[g.segA[s]], g.nodeY[g.segB[s]]].map((v) =>
      Math.floor(v / ml),
    );
    let coarse = false;
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
      for (let y = Math.min(...ys); y <= Math.max(...ys); y++)
        if (own.has(`${x},${y}`)) coarse = true;
    // then its own reach: the halo's half width with round caps, plus 1 px, box against box
    const e = (g.segWidth[s] / 2) * (1 + WOBBLE) + 3 + 1;
    const [ax, bx] = [g.nodeX[g.segA[s]], g.nodeX[g.segB[s]]];
    const [ay, by] = [g.nodeY[g.segA[s]], g.nodeY[g.segB[s]]];
    let reach = false;
    for (let i = 0; i < clip.length; i += 5) {
      const [cax, cay, cbx, cby, r] = clip.slice(i, i + 5);
      if (
        Math.min(cax, cbx) - r <= Math.max(ax, bx) + e &&
        Math.max(cax, cbx) + r >= Math.min(ax, bx) - e &&
        Math.min(cay, cby) - r <= Math.max(ay, by) + e &&
        Math.max(cay, cby) + r >= Math.min(ay, by) - e
      )
        reach = true;
    }
    let hit = coarse && reach;
    for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c]) {
      const rc = bridgeSpan(g, c, WALL) + across;
      if (!near(g.crossX[c], g.crossY[c], rc + 2 * mo)) continue;
      for (const d of [c, ...putBackOf(g, c, s, 1)])
        if (near(g.crossX[d], g.crossY[d], bridgeSpan(g, d, WALL) + across))
          hit = true;
    }
    if (hit) ids.push(s);
  }
  return ids;
}

/** Fake 2D context: counts calls, ignores property writes' effects. */
// the test networks grow up to ~140 px past the top edge: this view keeps them on a 1200 × 1000 canvas
const FIT = { zoom: 1, ox: 0, oy: 200 };

function fakeCtx() {
  const strokes: {
    op: unknown;
    alpha: unknown;
    style: unknown;
    width: unknown;
  }[] = [];
  const calls: Record<string, number> = {};
  const alphas: number[] = [];
  const images: unknown[][] = [];
  const arcs: number[][] = [];
  const transforms: number[][] = [];
  const at: number[] = []; // transforms.length at each drawImage
  const target: Record<string, unknown> = {};
  return {
    calls,
    strokes,
    alphas,
    images,
    arcs,
    transforms,
    at,
    ctx: new Proxy(target, {
      get: (t, k: string) =>
        k in t
          ? t[k]
          : (...a: unknown[]) => {
              calls[k] = (calls[k] ?? 0) + 1;
              if (k === 'stroke')
                strokes.push({
                  op: t.globalCompositeOperation,
                  alpha: t.globalAlpha,
                  style: t.strokeStyle,
                  width: t.lineWidth,
                });
              if (k === 'setTransform') transforms.push(a as number[]);
              if (k === 'arc') arcs.push(a as number[]);
              if (k === 'drawImage') {
                alphas.push(t.globalAlpha as number);
                images.push(a);
                at.push(transforms.length);
              }
              if (k.startsWith('create')) return { addColorStop() {} };
              return a;
            },
      set: (t, k: string, v) => {
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D,
  };
}

/** drawLive's draws for nuclei 0..count−1: each nucleus sets one transform, then draws 1–2 levels. */
function perNucleus(f: ReturnType<typeof fakeCtx>, count: number) {
  const out = Array.from({ length: count }, () => ({
    imgs: [] as unknown[][],
    alphas: [] as number[],
  }));
  for (let p = 0; p < f.images.length; p++) {
    const i = f.at[p] - 2; // after the clear's transform
    if (i >= 0 && i < count) {
      out[i].imgs.push(f.images[p]);
      out[i].alphas.push(f.alphas[p]);
    }
  }
  return out;
}

/** A hit slot: [envelope, share, pick salt]. */
type Hit = [number, number, number];
const hitsOf = (list: Hit[]) => {
  const h = {
    env: new Float64Array(HITS),
    share: new Float64Array(HITS),
    salt: new Int32Array(HITS),
  };
  list.forEach(([env, share, salt], k) => {
    h.env[k] = env;
    h.share[k] = share;
    h.salt[k] = salt;
  });
  return h;
};
const strongest = (list: Hit[]) => Math.max(0, ...list.map((h) => h[0]));
const modOf = (
  cv: Partial<ModulationState>,
  m = 1,
  pulses: Hit[] = [],
  flashes: Hit[] = [],
) =>
  ({
    state: {
      ...NEUTRAL_STATE,
      ...cv,
      pulseBranch: strongest(pulses),
      flash: strongest(flashes),
    },
    m,
    branchPulses: hitsOf(pulses),
    flashes: hitsOf(flashes),
  }) as unknown as Modulation;

describe('render', () => {
  /** g without its crossings: no nucleus lies hidden under a bridge, so each one is drawn. */
  const bare = (g: Growth) => {
    g.segCross.fill(-1);
    return g;
  };
  const mkSprites = (scale = 1) =>
    createSprites(
      palette,
      scale,
      () =>
        ({ getContext: () => fakeCtx().ctx }) as unknown as HTMLCanvasElement,
    );
  /** Draws one nucleus on a horizontal tube (y = 100) of width w, `off` px off the centreline. */
  const oneNucleus = (
    w: number,
    size: number,
    squish: number,
    scale = 1,
    off = 0,
    set?: (tr: ReturnType<typeof createTransport>) => void,
    mod?: Modulation,
  ) => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale }, createRandom(5));
    for (let i = 0; i < 5; i++) tr.step(1 / 60);
    tr.count = 1;
    g.segWidth[tr.seg[0]] = w;
    tr.size[0] = size;
    tr.squish[0] = squish;
    tr.x[0] = 100;
    tr.y[0] = 100 + off;
    tr.angle[0] = 0;
    tr.lat[0] = 0; // centred, as drawn at y = 100
    set?.(tr);
    const f = fakeCtx();
    const sp = mkSprites(scale);
    drawLive(
      f.ctx,
      g,
      tr,
      sp,
      palette,
      1200,
      800,
      1,
      undefined,
      undefined,
      mod,
    );
    const img = f.images[0] as number[];
    const tf = f.transforms.find((t) => t[4] === 100) as number[];
    return {
      img,
      tf,
      alpha: f.alphas[0],
      alphas: f.alphas,
      images: f.images,
      sprites: sp,
    };
  };

  it('nuclei never overlap the walls', () => {
    let offsetSeen = 0;
    for (const scale of [1, 2])
      for (const w of [5, 8, 12, 20, 30].map((v) => v * scale))
        for (const sign of [1, -1]) {
          const off = sign * lateralRoom(w, 1.3, scale);
          offsetSeen = Math.max(offsetSeen, Math.abs(off));
          // worst flow-life shapes: short axis at max, angle wobble ±8°; fast and in focus
          for (const shape of [Math.PI / 2, Math.PI / 1.4, (3 * Math.PI) / 1.4])
            for (const swollen of [false, true]) {
              const { img, tf } = oneNucleus(
                w,
                1.3,
                0,
                scale,
                off,
                (tr) => {
                  tr.shape[0] = shape;
                  tr.vel[0] = 60 * scale;
                  tr.z[0] = 0;
                  tr.lat[0] = off ? sign : 0;
                  if (swollen) tr.glow[0] = 1;
                },
                swollen
                  ? modOf({ swell: 1, glow: 1 }, 1, [[1, 1, 7]])
                  : undefined,
              );
              // drawn centre (translation f) plus the rotated half extent of the visible box
              const L = img[3] / 1.4 / 2;
              const S = img[4] / 1.4 / 2;
              const sin = tf[1] / Math.hypot(tf[0], tf[1]);
              const cos = tf[0] / Math.hypot(tf[0], tf[1]);
              const edge = Math.abs(tf[5] - 100) + Math.hypot(L * sin, S * cos);
              expect(edge).toBeLessThanOrEqual(w / 2 - WALL * scale + 1e-6);
            }
        }
    expect(offsetSeen).toBeGreaterThan(0);
  });

  it('a carried nucleus shines at the top level and swells, inside the walls', () => {
    // the sim holds a carried nucleus's glow at exactly 1 ...
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 60; i++) tr.step(1 / 60);
    let uid = 0; // every nucleus so far is a regular
    for (let i = 0; i < tr.count; i++) uid = Math.max(uid, tr.uid[i] + 1);
    tr.burst(1);
    for (let i = 0; i < 30; i++) tr.step(1 / 60);
    const swept: number[] = [];
    for (let i = 0; i < tr.count; i++)
      if (tr.uid[i] < uid && tr.glow[i] === 1) swept.push(i);
    // null (glow = the front's k): 0, it is never exactly 1
    expect(swept.length).toBeGreaterThanOrEqual(10);
    // ... so it draws once at the top sprite level (the stream at level 0), in a bigger box
    const sprites = mkSprites();
    const lit = fakeCtx();
    drawLive(lit.ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    const glow = tr.glow.slice();
    tr.glow.fill(0);
    const plain = fakeCtx();
    drawLive(plain.ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    tr.glow.set(glow);
    const litN = perNucleus(lit, tr.count);
    const plainN = perNucleus(plain, tr.count);
    expect(plain.images).toHaveLength(tr.count);
    for (const i of swept) {
      expect(litN[i].imgs).toHaveLength(1);
      expect(litN[i].imgs[0][0]).toBe(sprites.nucleus[3 * 12 + tr.bucket[i]]);
      expect(plainN[i].imgs[0][0]).toBe(sprites.nucleus[tr.bucket[i]]);
      expect(litN[i].alphas[0]).toBe(plainN[i].alphas[0]);
      const a = litN[i].imgs[0] as number[];
      const b = plainN[i].imgs[0] as number[];
      expect(a[3] * a[4]).toBeGreaterThan(1.1 * b[3] * b[4]);
    }
    // and the swollen box stays inside the walls, as in 'nuclei never overlap the walls'
    for (const scale of [1, 2])
      for (const w of [5, 8, 12, 20, 30].map((v) => v * scale))
        for (const sign of [1, -1]) {
          const off = sign * lateralRoom(w, 1.3, scale);
          for (const shape of [
            Math.PI / 2,
            Math.PI / 1.4,
            (3 * Math.PI) / 1.4,
            1.94, // the worst with both stretches: sin(sh) ≈ 0.93 and the wobble near 8°
          ]) {
            const { img, tf } = oneNucleus(w, 1.3, 0, scale, off, (tr) => {
              tr.shape[0] = shape;
              tr.vel[0] = 60 * scale;
              tr.z[0] = 0;
              tr.glow[0] = 1;
              tr.split[0] = 1; // swollen and dividing: the larger stretch, not both
            });
            const L = img[3] / 1.4 / 2;
            const S = img[4] / 1.4 / 2;
            const sin = tf[1] / Math.hypot(tf[0], tf[1]);
            const cos = tf[0] / Math.hypot(tf[0], tf[1]);
            const edge = Math.abs(tf[5] - 100) + Math.hypot(L * sin, S * cos);
            expect(edge).toBeLessThanOrEqual(w / 2 - WALL * scale + 1e-6);
          }
        }
  });

  it('draws nuclei by size and squish', () => {
    const base1 = oneNucleus(40, 1, 0).img;
    const big = oneNucleus(40, 1.3, 0.25).img;
    expect(big[3]).toBeCloseTo(1.3 * base1[3], 6);
    expect(big[4]).toBeCloseTo(0.75 * 1.3 * base1[4], 6);
  });

  it('stretches fast nuclei and dims out-of-focus ones', () => {
    for (const scale of [1, 2]) {
      const at = (vel: number, z: number) =>
        oneNucleus(40 * scale, 1, 0, scale, 0, (tr) => {
          tr.vel[0] = vel;
          tr.z[0] = z;
          tr.shape[0] = 0;
        });
      expect(at(60 * scale, 0).img[3]).toBeGreaterThanOrEqual(
        1.3 * at(0, 0).img[3],
      );
      expect(at(0, 1).alpha).toBeLessThanOrEqual(0.76 * at(0, 0).alpha);
    }
  });

  it('draws dividing nuclei stretched', () => {
    const at = (split: number) =>
      oneNucleus(40, 1, 0, 1, 0, (tr) => {
        tr.vel[0] = 0;
        tr.shape[0] = 0;
        tr.split[0] = split;
      });
    const a = at(0);
    const b = at(1);
    expect(b.img[3]).toBeCloseTo(1.5 * a.img[3], 6);
    expect(b.img[4]).toBeCloseTo(a.img[4], 6);
    expect(b.alpha).toBeCloseTo(a.alpha, 6);
  });

  const big = { ...base, width: 1200, height: 800 };

  it('fades transient nuclei', () => {
    const at = (fade: number) =>
      oneNucleus(40, 1, 0, 1, 0, (tr) => {
        tr.z[0] = 0;
        tr.fade[0] = fade;
      }).alpha;
    expect(at(0.5)).toBeCloseTo(0.5 * at(1), 6);
  });

  it('fades glowing transient nuclei', () => {
    const at = (fade: number) =>
      oneNucleus(40, 1, 0, 1, 0, (tr) => {
        tr.z[0] = 0;
        tr.glow[0] = 1;
        tr.fade[0] = fade;
      }).alpha;
    expect(at(0.5)).toBeCloseTo(0.5 * at(1), 6);
  });

  it('draws only the requested segment range', () => {
    const g = run(big, 4);
    const a = fakeCtx();
    drawHyphae(a.ctx, a.ctx, g, 10, 20, palette, 1);
    const b = fakeCtx();
    drawHyphae(b.ctx, b.ctx, g, 10, 15, palette, 1);
    expect(a.calls.stroke).toBeGreaterThan(b.calls.stroke);
    expect(a.calls.stroke).toBeGreaterThanOrEqual(10 * 3);
  });

  /** Segments with no crossing overlay and no fusion glow. */
  const plain = (g: ReturnType<typeof run>, from = 0, to = g.segA.length) => {
    const out: number[] = [];
    for (let s = from; s < to; s++)
      if (g.segOverlay[s] < 0 && g.segFusion[s] < 0) out.push(s);
    return out;
  };
  /** The segments of the first hypha with at least n segments. */
  const longHypha = (g: ReturnType<typeof run>, n: number) => {
    const by = new Map<number, number[]>();
    for (const s of plain(g)) {
      const l = by.get(g.segHypha[s]) ?? [];
      l.push(s);
      by.set(g.segHypha[s], l);
    }
    const l = [...by.values()].find((v) => v.length >= n);
    if (!l) throw new Error('no long hypha');
    return l.slice(0, n);
  };
  const isLumen = (st: unknown) => palette.lumenShades.includes(st as string);
  /** x (k = 0) or y (k = 1) of segment s's B − A. */
  const dir = (g: ReturnType<typeof run>, s: number, k: number) => {
    const p = k ? g.nodeY : g.nodeX;
    return p[g.segB[s]] - p[g.segA[s]];
  };

  it('draws walls behind and lumens on top', () => {
    const g = run(big, 4);
    const segs = plain(g, 10, 60);
    expect(segs.length).toBeGreaterThan(20);
    for (const s of segs) {
      const { ctx, strokes } = fakeCtx();
      const band = fakeCtx();
      ctx.globalCompositeOperation = 'source-over'; // canvas default
      ctx.globalAlpha = 1;
      drawHyphae(ctx, band.ctx, g, s, s + 1, palette, 1);
      const behind = strokes.filter((k) => k.op === 'destination-over');
      const front = strokes.filter((k) => k.op === 'source-over');
      // the wall behind, the lumen in front
      expect(behind.length).toBe(1);
      expect(front.length).toBe(1);
      expect(isLumen(front[0].style)).toBe(true);
      for (const k of strokes) expect(k.alpha).toBe(1);
      expect(ctx.globalCompositeOperation).toBe('source-over');
      expect(ctx.globalAlpha).toBe(1);
      // the band canvas: the halo behind, the soft wall over it
      expect(band.strokes.map((k) => [k.op, k.style])).toEqual([
        ['destination-over', palette.halo],
        ['source-over', palette.softWall],
      ]);
    }
  });

  it('uses hypha brightness for walls', () => {
    const g = run(big, 4);
    const level = (s: number) => {
      const { ctx, strokes } = fakeCtx();
      drawHyphae(ctx, ctx, g, s, s + 1, palette, 1);
      const walls = strokes
        .map((k) => palette.wallLevels.indexOf(k.style as string))
        .filter((i) => i >= 0);
      expect(walls.length).toBeGreaterThan(0);
      return Math.max(...walls);
    };
    for (const s of plain(g, 10, 60)) {
      const h = g.segHypha[s];
      const keep = g.hyphaBright[h];
      const at: number[] = [];
      for (const b of [0.5, 0.65, 0.8, 1]) {
        g.hyphaBright[h] = b;
        at.push(level(s));
      }
      g.hyphaBright[h] = keep;
      for (let i = 1; i < at.length; i++)
        expect(at[i]).toBeGreaterThanOrEqual(at[i - 1]);
    }
    expect(new Set(longHypha(g, 50).map(level)).size).toBeGreaterThan(1);
  });

  it('lumen shade and width vary along a hypha', () => {
    const g = run(big, 4);
    const shades = new Set<unknown>();
    const widths = new Set<unknown>();
    for (const s of longHypha(g, 50)) {
      const { ctx, strokes } = fakeCtx();
      drawHyphae(ctx, ctx, g, s, s + 1, palette, 1);
      const lumens = strokes.filter((k) => isLumen(k.style));
      expect(lumens).toHaveLength(1);
      const w = lumens[0].width as number;
      // the outer width wobbles by at most 6 %; the lumen is that minus both walls
      expect(Math.abs(w - (g.segWidth[s] - 2 * WALL))).toBeLessThanOrEqual(
        0.06 * g.segWidth[s] + 1e-9,
      );
      shades.add(lumens[0].style);
      widths.add(w);
    }
    expect(shades.size).toBeGreaterThan(1);
    expect(widths.size).toBeGreaterThan(1);
  });

  it('a fusion split does not change already drawn segments', () => {
    /** One log per segment, numbers to 1e-7: a split recomputes segPos - segLen, off by ~1e-15. */
    const logger = () => {
      const per: string[][] = [];
      let cur: string[] = [];
      // a canvas starts at alpha 1 (a repaint redraws a segment after others reset it to 1)
      const t: Record<string, unknown> = { globalAlpha: 1 };
      const ctx = new Proxy(t, {
        get: (_, k: string) =>
          k in t
            ? t[k]
            : (...a: unknown[]) => {
                cur.push(
                  `${k}(${a.map((v) => (typeof v === 'number' ? v.toFixed(7) : '')).join()}) ${t.globalCompositeOperation} ${t.globalAlpha} ${t.strokeStyle} ${(t.lineWidth as number).toFixed(7)} ${t.lineCap}`,
                );
                return { addColorStop() {} };
              },
        set: (_, k: string, v) => {
          t[k] = v;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
      const draw = (g: ReturnType<typeof run>, from: number, to: number) => {
        for (let s = from; s < to; s++) {
          cur = per[s] = [];
          drawHyphae(ctx, ctx, g, s, s + 1, palette, 1);
        }
      };
      return { per, draw };
    };
    let splits = 0;
    for (const seed of [4, 5, 6, 7]) {
      const g = createGrowth({ ...big, fusion: 1 }, createRandom(seed));
      const inc = logger();
      const endB: number[] = [];
      const tails = new Set<number>();
      const split = new Set<number>();
      let drawn = 0;
      for (let i = 0; i < 60 * 300 && !g.done; i++) {
        const n = g.segA.length;
        g.step(1 / 60);
        // a split shortens an older segment and appends its j→B tail
        for (let s = 0; s < n; s++)
          if (g.segB[s] !== endB[s]) {
            splits++;
            split.add(s);
            for (let q = n; q < g.segA.length; q++)
              if (g.segB[q] === endB[s] && g.segHypha[q] === g.segHypha[s])
                tails.add(q);
          }
        // a width commit's repaint redraws the living drawn segments round its clip
        const redo = new Set<number>();
        for (const h of g.widened)
          for (const s of repainted(g, wclip(g, h), drawn)) redo.add(s);
        for (const s of redo) inc.draw(g, s, s + 1);
        g.widened.length = 0;
        inc.draw(g, drawn, g.segA.length);
        drawn = g.segA.length;
        for (let s = 0; s < drawn; s++) endB[s] = g.segB[s];
      }
      const full = logger();
      full.draw(g, 0, drawn);
      // only a split segment's own end point (lineTo, the lumen's half-disc there) may move
      const shape = (l: string[], s: number) =>
        l.map((c) =>
          split.has(s) && (c.startsWith('lineTo') || c.startsWith('arc'))
            ? c.replace(/\(.*?\)/, '')
            : c,
        );
      for (let s = 0; s < drawn; s++) {
        if (tails.has(s)) continue;
        expect(shape(full.per[s], s)).toEqual(shape(inc.per[s], s));
      }
    }
    expect(splits).toBeGreaterThan(0);
  });

  it('the hypha layer draws no glow sprites', () => {
    const g = run(big, 4);
    expect(g.fusionNode.length).toBeGreaterThan(0);
    const { ctx, calls, images } = fakeCtx();
    drawHyphae(ctx, ctx, g, 0, g.segA.length, palette, 1);
    expect(images).toHaveLength(0);
    expect(calls.createRadialGradient).toBeUndefined();
    expect(ctx.globalCompositeOperation).toBe('source-over');
  });

  /** Per type: the keyed factors vary, not just the base sizes and alphas. */
  const expectKeyedVariation = (
    images: unknown[][],
    alphas: number[],
    base: number[],
    alpha: number,
  ) => {
    expect(base.length).toBeGreaterThan(5);
    const rel = images.map((a, j) => (a[3] as number) / 2 / base[j]);
    expect(Math.max(...rel) / Math.min(...rel)).toBeGreaterThanOrEqual(1.8);
    expect(Math.max(...alphas) - Math.min(...alphas)).toBeGreaterThanOrEqual(
      0.25 * alpha,
    );
    expect(new Set(images.map((a) => a[0])).size).toBeGreaterThanOrEqual(3);
  };

  describe('fusion glows on the live layer', () => {
    const glows = [{}, {}, {}, {}] as CanvasImageSource[];
    const sprites = { ...mkSprites(), glow: glows };
    const none = { count: 0 } as ReturnType<typeof createTransport>;
    const live = (g: ReturnType<typeof run>, t: number) => {
      const f = fakeCtx();
      drawLive(f.ctx, g, none, sprites, palette, 1200, 1000, 1, FIT, t);
      return f;
    };
    /** A growth holding only fusion `key`, made at t = 10 s. */
    const one = (key: number) =>
      ({
        fusionKey: [key],
        fusionTime: [10],
        fusionNode: [0],
        fusionWidth: [8],
        nodeX: [50],
        nodeY: [60],
        tips: [],
      }) as unknown as ReturnType<typeof run>;
    const life = (key: number) => 3 + 27 * hash01(key, 4);
    const fade = (key: number) => 1.5 + 3.5 * hash01(key, 5);

    it('a fusion glow shines, fades smoothly, then is gone', () => {
      for (const key of [0, 7, 42]) {
        const g = one(key);
        const full = 0.6 + 0.4 * hash01(key, 3);
        const at0 = live(g, 10);
        expect(at0.images).toHaveLength(1);
        expect(glows).toContain(at0.images[0][0]);
        expect(at0.alphas[0]).toBeCloseTo(full, 9);
        expect(live(g, 10 + life(key) - 0.01).alphas[0]).toBeCloseTo(full, 9);
        const mid = live(g, 10 + life(key) + fade(key) / 2).alphas;
        expect(mid).toHaveLength(1);
        expect(mid[0]).toBeGreaterThan(0);
        expect(mid[0]).toBeLessThan(full);
        expect(live(g, 10 + life(key) + fade(key) + 1e-6).images).toHaveLength(
          0,
        );
      }
    });

    it('fusion glow lifetimes are keyed and span at least 15 s', () => {
      const g = run(big, 4);
      expect(g.fusionKey.length).toBeGreaterThan(5);
      // the drawn lifetime of each fusion, at 0.25 s resolution
      const ends = g.fusionKey.map((key) => {
        let t = 10;
        while (live(one(key), t).images.length > 0) t += 0.25;
        return t - 10;
      });
      expect(Math.max(...ends) - Math.min(...ends)).toBeGreaterThanOrEqual(15);
    });

    it('fusion glows keep their keyed variation, and only the living are drawn', () => {
      const g = run(big, 4);
      const t = (g.fusionTime.at(-1) as number) + 10;
      const f = live(g, t);
      const alive = g.fusionTime.flatMap((ft, i) =>
        t - ft < life(g.fusionKey[i]) + fade(g.fusionKey[i]) ? [i] : [],
      );
      expect(alive.length).toBeGreaterThan(0);
      expect(alive.length).toBeLessThan(g.fusionKey.length);
      expect(f.images).toHaveLength(alive.length);
      // at age 0 for all: the full keyed alpha
      const born = { ...g, fusionTime: g.fusionTime.map(() => 0) };
      const b = live(born, 0);
      expect(b.images).toHaveLength(g.fusionKey.length);
      expectKeyedVariation(
        b.images,
        b.alphas,
        g.fusionWidth.map((w) => 1.5 * w),
        1,
      );
      // deterministic: the same sim time issues the same calls
      const again = live(g, t);
      expect(again.images).toEqual(f.images);
      expect(again.alphas).toEqual(f.alphas);
    });
  });

  it('noise keys on hyphaKey, not the index', () => {
    const g = run(big, 4);
    const n = g.segA.length;
    // per segment: wall style, lumen shade, lumen width (layered: no overlay reads another width)
    const log = () => {
      const out: ReturnType<typeof fakeCtx>['strokes'][] = [];
      for (let s = 0; s < n; s++) {
        const { ctx, strokes } = fakeCtx();
        drawHyphae(ctx, fakeCtx().ctx, g, s, s + 1, palette, 1);
        out.push(strokes);
      }
      return out;
    };
    // brightness (wall style), lumen shade, width wobble (lumen width)
    const sites = (k: ReturnType<typeof fakeCtx>['strokes']) => [
      k[0].style,
      k[1].style,
      k[1].width,
    ];
    const count = new Array(g.hyphaKey.length).fill(0);
    for (let s = 0; s < n; s++) count[g.segHypha[s]]++;
    // the longest dim hypha: a bright one clamps its wall brightness at 1
    let h = -1;
    for (let q = 0; q < count.length; q++)
      if (g.hyphaBright[q] < 0.75 && (h < 0 || count[q] > count[h])) h = q;
    expect(count[h]).toBeGreaterThan(10);
    // a branch's first 3 w and a fusion segment take the parent's or host's shade, so may change
    const readsShadeOf = (s: number) => {
      const q = g.hyphaParentSeg[g.segHypha[s]];
      if (
        q >= 0 &&
        g.segHypha[q] === h &&
        g.segPos[s] - g.segLen[s] < 3 * g.segWidth[s]
      )
        return true;
      return (
        g.segFusion[s] >= 0 &&
        g.nodeSegs[g.segB[s]].some((r) => g.segHypha[r] === h)
      );
    };
    const before = log();
    g.hyphaKey[h] = 12345;
    const after = log();
    const changed = [0, 0, 0];
    for (let s = 0; s < n; s++)
      if (g.segHypha[s] === h) {
        const x = sites(before[s]);
        const y = sites(after[s]);
        for (let k = 0; k < 3; k++) changed[k] += +(x[k] !== y[k]);
      } else if (!readsShadeOf(s)) expect(after[s]).toEqual(before[s]);
    for (const c of changed) expect(c).toBeGreaterThanOrEqual(count[h] / 2);
  });

  it('draws no septa', () => {
    const g = run({ ...big, fusion: 0 }, 4);
    const { ctx, strokes } = fakeCtx();
    // plain segments only: no crossing overlay (segOverlay) and no fusion split
    for (let s = 0; s < g.segA.length; s++)
      if (g.segOverlay[s] < 0 && g.segFusion[s] < 0)
        drawHyphae(ctx, ctx, g, s, s + 1, palette, 1);
    expect(strokes.length).toBeGreaterThan(0);
    expect(
      strokes.filter(
        (s) =>
          (s.style === palette.hyphaRim ||
            palette.wallLevels.includes(s.style as string)) &&
          s.op === 'source-over',
      ),
    ).toEqual([]);
  });

  it.each([1, 2, 3, 4])(
    'chunked draws issue the same calls as a full draw (seed %i)',
    (seed) => {
      const g = run(big, seed);
      const n = g.segA.length;
      // the seed has buds, fusions, fusion splits (tail newer than the next segment) and crossings
      expect(g.hyphaParentSeg.some((q) => q >= 0)).toBe(true);
      expect(g.fusionNode.length).toBeGreaterThan(0);
      expect(g.crossOver.length).toBeGreaterThan(0);
      expect(
        g.segA.some((_, s) =>
          g.nodeSegs[g.segB[s]].some(
            (q) =>
              q < s &&
              g.segA[q] === g.segB[s] &&
              g.segHypha[q] === g.segHypha[s],
          ),
        ),
      ).toBe(true);
      const log = (chunks: number[]) => {
        const out: string[] = [];
        const mk = (name: string) =>
          new Proxy({} as Record<string, unknown>, {
            get: (t, k: string) =>
              k in t
                ? t[k]
                : (...a: unknown[]) => {
                    out.push(
                      `${name} ${k}(${a.map((v) => (typeof v === 'number' ? v.toFixed(3) : '')).join()}) ${t.globalCompositeOperation} ${t.globalAlpha} ${t.strokeStyle} ${t.fillStyle} ${t.lineWidth} ${t.lineCap} ${t.lineJoin}`,
                    );
                    return { addColorStop() {} };
                  },
            set: (t, k: string, v) => {
              t[k] = v;
              return true;
            },
          }) as unknown as CanvasRenderingContext2D;
        const ctx = mk('hyphae');
        const band = mk('band');
        for (let i = 1; i < chunks.length; i++)
          drawHyphae(ctx, band, g, chunks[i - 1], chunks[i], palette, 1);
        return out;
      };
      const full = log([0, n]);
      expect(full.some((l) => l.startsWith('band stroke'))).toBe(true);
      expect(log([0, 7, 50, n])).toEqual(full);
      // with dying segments: both skip them alike
      const leafH = g.hyphaOrder.findIndex(
        (o, h) =>
          o >= 1 &&
          !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h),
      );
      g.kill([leafH]);
      expect(g.dying).toHaveLength(1);
      expect(log([0, 7, 50, n])).toEqual(log([0, n]));
    },
  );

  it('walls, band and lumen run on without a gap at bends', () => {
    let joints = 0;
    let kinks = 0;
    for (const scale of [1, 2])
      for (const seed of [4, 5]) {
        const g = run({ ...big, scale }, seed);
        type Rec = { walls: number[][]; band: string[]; arc?: number[] };
        const recs: Rec[] = [];
        let rec: Rec = { walls: [], band: [] };
        let pts: number[] = [];
        const t: Record<string, unknown> = {};
        const ctx = new Proxy(t, {
          get: (_, k: string) =>
            k in t
              ? t[k]
              : (...a: number[]) => {
                  if (k === 'beginPath') pts = [];
                  if (k === 'moveTo' || k === 'lineTo') pts.push(a[0], a[1]);
                  // the first: the own half-disc, before any bridge's
                  if (k === 'arc') rec.arc ??= a;
                  // own walls only: a crossing's bridge walls are butt-ended, source-over
                  if (
                    k === 'stroke' &&
                    palette.wallLevels.includes(t.strokeStyle as string) &&
                    t.globalCompositeOperation === 'destination-over'
                  ) {
                    expect(t.lineCap).toBe('round');
                    rec.walls.push(pts);
                  }
                  return { addColorStop() {} };
                },
          set: (_, k: string, v) => {
            t[k] = v;
            return true;
          },
        }) as unknown as CanvasRenderingContext2D;
        const b: Record<string, unknown> = {};
        const band = new Proxy(b, {
          get: (_, k: string) =>
            k in b
              ? b[k]
              : () => {
                  if (k === 'stroke') rec.band.push(b.lineCap as string);
                },
          set: (_, k: string, v) => {
            b[k] = v;
            return true;
          },
        }) as unknown as CanvasRenderingContext2D;
        for (let s = 0; s < g.segA.length; s++) {
          rec = { walls: [], band: [] };
          recs.push(rec);
          drawHyphae(ctx, band, g, s, s + 1, palette, scale);
        }
        for (let s = 0; s < g.segA.length; s++) {
          // the band is round-capped, so consecutive pieces overlap at the node
          expect(recs[s].band).toEqual(['round', 'round']);
          const p = g.nodeSegs[g.segA[s]].find(
            (q) =>
              q < s &&
              g.segB[q] === g.segA[s] &&
              g.segHypha[q] === g.segHypha[s],
          );
          if (p === undefined) continue;
          joints++;
          const turn = Math.abs(
            Math.atan2(
              dir(g, p, 0) * dir(g, s, 1) - dir(g, p, 1) * dir(g, s, 0),
              dir(g, p, 0) * dir(g, s, 0) + dir(g, p, 1) * dir(g, s, 1),
            ),
          );
          if (turn > (15 * Math.PI) / 180) kinks++;
          // p's round-capped wall ends on the node where s's starts
          const node = [g.nodeX[g.segA[s]], g.nodeY[g.segA[s]]];
          expect(recs[p].walls[0].slice(-2)).toEqual(node);
          expect(recs[s].walls[0].slice(0, 2)).toEqual(node);
          // the lumen of p closes the outer side of the bend with a half-disc at its B end
          expect((recs[p].arc as number[]).slice(0, 2)).toEqual(node);
        }
      }
    expect(joints).toBeGreaterThan(200);
    expect(kinks).toBeGreaterThan(10);
  });

  it('later lumens of a hypha never cover its crossing overlays', () => {
    const g = run({ ...big, branchSpacing: 60 } as typeof big, 7);
    type Lumen = {
      h: number;
      pos: number;
      x: number;
      y: number;
      ux: number;
      uy: number;
    };
    const lumens: (Lumen & { len: number; hw: number; back: number })[] = [];
    // lumen half-discs past B: centre, forward direction, radius
    const caps: (Lumen & { r: number })[] = [];
    const marks: { s: number; x: number; y: number }[] = [];
    let seg = 0;
    let pts: number[] = [];
    let arc: number[] | undefined;
    // per segment, its bridges in drawing order: whether each is one of its own (not a put-back)
    const own = g.segA.map((_, s) => {
      const list: boolean[] = [];
      for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c])
        list.push(true, ...putBackOf(g, c, s, 1).map(() => false));
      return list;
    });
    let bridge = -2;
    const t: Record<string, unknown> = {};
    const ctx = new Proxy(t, {
      get: (_, k: string) =>
        k in t
          ? t[k]
          : (...a: number[]) => {
              if (k === 'beginPath') {
                pts = [];
                arc = undefined;
              }
              if (k === 'moveTo' || k === 'lineTo') pts.push(a[0], a[1]);
              if (k === 'arc') arc = a;
              // a filled arc: an own lumen half-disc (a bridge's arcs are clip paths or strokes)
              if (k === 'fill' && arc) {
                if (palette.lumenShades.includes(t.fillStyle as string)) {
                  const a = arc;
                  const an = a[3] + Math.PI / 2;
                  caps.push({
                    h: g.segHypha[seg],
                    pos: g.segPos[seg],
                    x: a[0],
                    y: a[1],
                    ux: Math.cos(an),
                    uy: Math.sin(an),
                    r: a[2],
                  });
                }
              }
              if (k === 'stroke') {
                const [x0, y0, x1, y1] = pts;
                const len = Math.hypot(x1 - x0, y1 - y0) || 1;
                const ux = (x1 - x0) / len;
                const uy = (y1 - y0) / len;
                const hw = (t.lineWidth as number) / 2;
                if (palette.lumenShades.includes(t.strokeStyle as string)) {
                  const back = t.lineCap === 'butt' ? 0 : hw;
                  const h = g.segHypha[seg];
                  lumens.push({
                    h,
                    pos: g.segPos[seg],
                    x: x0,
                    y: y0,
                    ux,
                    uy,
                    len: len + 2 * back,
                    hw,
                    back,
                  });
                } else if (
                  t.globalCompositeOperation === 'source-over' &&
                  t.lineCap === 'round' &&
                  own[seg][bridge]
                )
                  // crossing overlay walls: points along them
                  for (let d = 0; d <= len; d += 0.5)
                    marks.push({ s: seg, x: x0 + ux * d, y: y0 + uy * d });
              }
              return { addColorStop() {} };
            },
      set: (_, k: string, v) => {
        // each bridge starts by setting source-over; the segment's own lumen did so first
        if (k === 'globalCompositeOperation' && v === 'source-over') bridge++;
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const firstLumen: number[] = [];
    const firstCap: number[] = [];
    const band = fakeCtx().ctx;
    for (seg = 0; seg < g.segA.length; seg++) {
      firstLumen.push(lumens.length);
      firstCap.push(caps.length);
      bridge = -2;
      drawHyphae(ctx, band, g, seg, seg + 1, palette, 1);
    }
    expect(caps.length).toBeGreaterThan(0);
    expect(marks.length).toBeGreaterThan(0);
    expect(g.crossOver.length).toBeGreaterThan(5);
    let covered = 0;
    // later segments' own lumens: the first each draws (its bridges redraw their tubes after)
    for (const m of marks)
      for (let s = m.s + 1; s < g.segA.length; s++) {
        if (firstLumen[s] === (firstLumen[s + 1] ?? lumens.length)) continue;
        const l = lumens[firstLumen[s]];
        // further along the same hypha (a fusion split's tail piece lies behind)
        if (l.h !== g.segHypha[m.s] || l.pos <= g.segPos[m.s]) continue;
        const along = (m.x - l.x) * l.ux + (m.y - l.y) * l.uy + l.back;
        const across = -(m.x - l.x) * l.uy + (m.y - l.y) * l.ux;
        if (along > 1e-6 && along < l.len && Math.abs(across) < l.hw) covered++;
      }
    for (const m of marks)
      for (let q = firstCap[m.s + 1] ?? caps.length; q < caps.length; q++) {
        const c = caps[q];
        if (c.h !== g.segHypha[m.s] || c.pos <= g.segPos[m.s]) continue;
        const along = (m.x - c.x) * c.ux + (m.y - c.y) * c.uy;
        if (along > 1e-6 && Math.hypot(m.x - c.x, m.y - c.y) < c.r) covered++;
      }
    expect(covered).toBe(0);
  });

  it('re-strokes the crossing walls of an overlay segment', () => {
    const g = run({ ...big, fusion: 0 } as typeof big, 4);
    expect(g.crossOver.length).toBeGreaterThan(0);
    const over = g.segOverlay.findIndex((c) => c >= 0);
    const count = (s: number) => {
      const { ctx, calls } = fakeCtx();
      drawHyphae(ctx, ctx, g, s, s + 1, palette, 1);
      return calls.stroke;
    };
    expect(count(over)).toBeGreaterThan(count(g.segOverlay.indexOf(-1)));
  });

  it('makes one sprite per nucleus variant', () => {
    const sprites = createSprites(
      palette,
      1,
      () =>
        ({ getContext: () => fakeCtx().ctx }) as unknown as HTMLCanvasElement,
    );
    expect(sprites.nucleus).toHaveLength(12 * 4); // variants × glow levels
    expect(sprites.glow).toHaveLength(4);
  });

  it('sharpens only the nucleus core edge when zoomed in', () => {
    /** Each sprite's gradient stops, in bake order. */
    const stops = (zoom: number) => {
      const out: [number, string][][] = [];
      createSprites(
        palette,
        1,
        () =>
          ({
            getContext: () => ({
              createRadialGradient: () => {
                const s: [number, string][] = [];
                out.push(s);
                return {
                  addColorStop: (p: number, c: string) => s.push([p, c]),
                };
              },
              fillRect() {},
              drawImage() {},
            }),
          }) as unknown as HTMLCanvasElement,
        1,
        zoom,
      );
      return out;
    };
    const z1 = stops(1);
    const n = palette.nucleus.length;
    expect(z1[0].map((s) => s[0])).toEqual([0, 0.6, 1]); // unchanged at zoom 1
    expect(stops(0.5)).toEqual(z1);
    const z4 = stops(4);
    for (let i = 0; i < n; i++) {
      expect(z4[i][1][0]).toBeCloseTo(0.75, 9);
      expect(z4[i][2][0]).toBeCloseTo(0.85, 9);
    }
    expect(z4.slice(n)).toEqual(z1.slice(n)); // burst and hypha glows stay soft
  });

  it('draws one sprite per nucleus', () => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    expect(g.done).toBe(true);
    const tr = createTransport(
      g,
      {
        density: 0.4,
        scale: 1,
        turnover: false, // no entry fades or sinks: every alpha is 1
        beadShare: 0.001, // almost all runners (the conveyor's entry and row-end exits fade regardless)
      },
      createRandom(5),
    );
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    tr.z.fill(0); // in focus: full alpha
    const made: number[] = [];
    const sprites = createSprites(palette, 1, (w, h) => {
      made.push(w * h);
      return {
        getContext: () => fakeCtx().ctx,
      } as unknown as HTMLCanvasElement;
    });
    expect(made.length).toBe(53); // 12 plain + 1 burst gradient + 36 glow levels + 4 hypha glows
    const { ctx, calls, alphas, images } = fakeCtx();
    drawLive(ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    expect(calls.clearRect).toBe(1);
    expect(calls.drawImage).toBe(tr.count);
    // full, or faded under a bridge
    for (const a of alphas) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
    expect(alphas.filter((a) => a === 1).length).toBeGreaterThan(
      alphas.length / 2,
    );
    // the visible nucleus (sprite box / 1.4) stays inside its tube
    for (let i = 0; i < tr.count; i++) {
      const short = images[i][4] as number;
      expect(short / 1.4).toBeLessThanOrEqual(
        0.8 * g.segWidth[tr.seg[i]] + 1e-9,
      );
    }
    expect(ctx.globalCompositeOperation).toBe('lighter');
    expect(ctx.globalAlpha).toBe(1);
  });

  it('glowing nuclei cross-fade the two nearest baked levels', () => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    tr.glow.fill(0);
    tr.glow[0] = 0.8;
    const sprites = mkSprites();
    const { ctx, calls, images, alphas } = fakeCtx();
    drawLive(ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    expect(calls.drawImage).toBe(tr.count + 1);
    // 0.8 · 3 = level 2.4: level 2 at 0.6, level 3 at 0.4, in one box
    const a = alphas[0] + alphas[1];
    expect(images[0][0]).toBe(sprites.nucleus[2 * 12 + tr.bucket[0]]);
    expect(images[1][0]).toBe(sprites.nucleus[3 * 12 + tr.bucket[0]]);
    expect(images[1].slice(1)).toEqual(images[0].slice(1));
    expect(alphas[1]).toBeCloseTo(0.4 * a, 6);
    for (let i = 1; i < tr.count; i++)
      expect(images[i + 1][0]).toBe(sprites.nucleus[tr.bucket[i]]);
  });

  /** A busy frame: many nuclei, some still glowing from a burst. */
  const busy = () => {
    const g = bare(run(big, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    tr.burst(1);
    for (let i = 0; i < 20; i++) tr.step(1 / 60);
    return { g, tr, sprites: mkSprites() };
  };
  const drawn = (
    { g, tr, sprites }: ReturnType<typeof busy>,
    mod?: Modulation,
  ) => {
    const f = fakeCtx();
    drawLive(f.ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT, g.time, mod);
    return f;
  };

  it('neutral draw log: no modulation draws as a neutral one', () => {
    const b = busy();
    const a = drawn(b);
    const n = drawn(b, modOf({}));
    expect(a.images.length).toBeGreaterThan(b.tr.count); // some cross-fades
    expect(n.images).toEqual(a.images);
    expect(n.alphas).toEqual(a.alphas);
    expect(n.transforms).toEqual(a.transforms);
    expect(n.calls).toEqual(a.calls);
  });

  it('glow 0 is the look without modulation', () => {
    const b = busy();
    const a = drawn(b);
    const z = drawn(b, modOf({ glow: 0, swell: 0 }));
    expect(z.images).toEqual(a.images);
    expect(z.alphas).toEqual(a.alphas);
    expect(z.transforms).toEqual(a.transforms);
  });

  /** Each nucleus's drawn glow level 0–3 and total alpha, from its one or two cross-faded draws. */
  const levels = (b: ReturnType<typeof busy>, mod?: Modulation) =>
    perNucleus(drawn(b, mod), b.tr.count).map(({ imgs, alphas }) => {
      const lo = Math.floor(
        b.sprites.nucleus.indexOf(imgs[0][0] as CanvasImageSource) / 12,
      );
      const a = alphas.reduce((x, y) => x + y, 0);
      return { L: lo + (alphas.length > 1 ? alphas[1] / a : 0), a };
    });

  it("glow only adds, scaled by each nucleus's sensitivity", () => {
    const b = busy();
    b.tr.glow.fill(0);
    const z = levels(b, modOf({ glow: 0 }));
    const q = levels(b, modOf({ glow: 0.3 }));
    const one = levels(b, modOf({ glow: 1 }));
    expect(b.tr.count).toBeGreaterThan(50);
    const seen = new Set<number>();
    let lit = 0;
    for (let i = 0; i < b.tr.count; i++) {
      if (!(z[i].a > 0)) continue; // invisible (faded): no level to read
      lit++;
      const s = sensitivity(b.tr.uid[i]);
      expect(z[i].L).toBe(0);
      expect(q[i].L).toBeGreaterThanOrEqual(z[i].L);
      expect(q[i].L).toBeCloseTo(3 * 0.3 * s, 9);
      expect(one[i].L).toBeCloseTo(3 * s, 9);
      // never dimmer: the same total alpha at every glow
      expect(q[i].a).toBeCloseTo(z[i].a, 12);
      expect(one[i].a).toBeCloseTo(z[i].a, 12);
      if (seen.size < 50) seen.add(Math.round(q[i].L * 1e6));
    }
    expect(lit).toBeGreaterThan(50);
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it('a pulse adds glow on top of the burst glow, capped at the top level', () => {
    const b = busy();
    const z = levels(b);
    const p = levels(b, modOf({}, 1, [[1, 1, 7]]));
    for (let i = 0; i < b.tr.count; i++) {
      if (!(z[i].a > 0)) continue;
      const s = sensitivity(b.tr.uid[i]);
      const gl = Math.min(1, b.tr.glow[i]);
      expect(p[i].L).toBeCloseTo(3 * Math.min(1, gl + s), 9);
      expect(p[i].L).toBeGreaterThanOrEqual(z[i].L);
    }
  });

  it('sensitivity floor', () => {
    let hi = 0;
    for (let u = 0; u < 10000; u++) {
      const s = sensitivity(u);
      expect(s).toBeGreaterThanOrEqual(0.4);
      expect(s).toBeLessThanOrEqual(1);
      if (s >= 0.8) hi++;
    }
    expect(hi / 10000).toBeGreaterThanOrEqual(0.78);
    expect(hi / 10000).toBeLessThanOrEqual(0.82);
  });

  it('pulse is visible: every nucleus clear of the tube cap grows by 1 + 0.4 · 0.25', () => {
    const b = busy();
    b.tr.glow.fill(0); // a burst swell above the pulse's would win by max
    const real0 = perNucleus(drawn(b), b.tr.count);
    const real1 = perNucleus(drawn(b, modOf({}, 1, [[1, 1, 7]])), b.tr.count);
    // wide tubes: no nucleus touches the cap
    b.g.segWidth.fill(400);
    const z = perNucleus(drawn(b), b.tr.count);
    const p = perNucleus(drawn(b, modOf({}, 1, [[1, 1, 7]])), b.tr.count);
    for (let i = 0; i < b.tr.count; i++) {
      const k = 1 + 0.4 * 0.25 - 1e-9;
      // a dividing nucleus's stretch also wins by max along the tube
      if (!(b.tr.split[i] > 0))
        expect(p[i].imgs[0][3] as number).toBeGreaterThanOrEqual(
          k * (z[i].imgs[0][3] as number),
        );
      expect(p[i].imgs[0][4] as number).toBeGreaterThanOrEqual(
        k * (z[i].imgs[0][4] as number),
      );
      // in the real tubes the cap may hold it, but it never shrinks
      expect(real1[i].imgs[0][4] as number).toBeGreaterThanOrEqual(
        (real0[i].imgs[0][4] as number) - 1e-9,
      );
    }
  });

  it('a pulse lights only the nuclei on its picked branches', () => {
    const b = busy();
    const { g, tr } = b;
    const mod = modOf({}, 1, [[1, 0.27, 5]]);
    const z = levels(b);
    const p = levels(b, mod);
    const zd = perNucleus(drawn(b), tr.count);
    const pd = perNucleus(drawn(b, mod), tr.count);
    let on = 0;
    let off = 0;
    for (let i = 0; i < tr.count; i++) {
      if (!(z[i].a > 0)) continue;
      if (hash01(g.hyphaKey[g.segHypha[tr.seg[i]]], 5) < 0.27) {
        on++;
        const s = sensitivity(tr.uid[i]);
        const gl = Math.min(1, tr.glow[i]);
        expect(p[i].L).toBeCloseTo(3 * Math.min(1, gl + s), 9);
      } else {
        off++;
        expect(pd[i]).toEqual(zd[i]);
      }
    }
    expect(on).toBeGreaterThan(0);
    expect(off).toBeGreaterThan(0);
  });

  it('a pulse does not light a nucleus on a dying hypha', () => {
    const b = busy();
    const { g, tr } = b;
    const i = levels(b).findIndex((n) => n.a > 0);
    g.hyphaDeath[g.segHypha[tr.seg[i]]] = 0;
    const off = perNucleus(drawn(b), tr.count)[i];
    const on = perNucleus(drawn(b, modOf({}, 1, [[1, 1, 5]])), tr.count)[i];
    expect(on).toEqual(off);
  });

  it('overlapping pulse hits: a nucleus takes the brighter', () => {
    const b = busy();
    const two = drawn(
      b,
      modOf({}, 1, [
        [0.3, 1, 1],
        [0.8, 1, 2],
      ]),
    );
    const one = drawn(b, modOf({}, 1, [[0.8, 1, 3]]));
    expect(two.images).toEqual(one.images);
    expect(two.alphas).toEqual(one.alphas);
    expect(two.transforms).toEqual(one.transforms);
  });

  it('a pulse that picks no branch lights the one with the smallest hash', () => {
    const b = busy();
    const { g, tr } = b;
    tr.glow.fill(0); // a lit nucleus then always reads brighter
    const z = levels(b);
    const keyOf = (i: number) => g.hyphaKey[g.segHypha[tr.seg[i]]];
    const living = g.hyphaKey.filter((_, h) => !(g.hyphaDeath[h] >= 0));
    const fallback = (salt: number) =>
      living.reduce((a, k) => (hash01(k, salt) < hash01(a, salt) ? k : a));
    // a salt whose fallback branch holds a visible nucleus
    const holds = (key: number) =>
      z.some((n, i) => n.a > 0 && keyOf(i) === key);
    let salt = 0;
    while (!holds(fallback(salt))) salt++;
    const fb = fallback(salt);
    const p = levels(b, modOf({}, 1, [[1, 0, salt]]));
    let lit = 0;
    for (let i = 0; i < tr.count; i++) {
      if (!(z[i].a > 0)) continue;
      expect(p[i].L > z[i].L).toBe(keyOf(i) === fb);
      if (p[i].L > z[i].L) lit++;
    }
    expect(lit).toBeGreaterThan(0);
  });

  it('the swell CV scales and rounds by sensitivity; the burst swell combines by max', () => {
    let uid = 0;
    const at = (swell: number, glow = 0, mod = true) =>
      oneNucleus(
        40,
        1,
        0,
        1,
        0,
        (tr) => {
          tr.vel[0] = 0;
          tr.shape[0] = 0;
          tr.glow[0] = glow;
          uid = tr.uid[0];
        },
        mod ? modOf({ swell }) : undefined,
      ).img;
    const n = at(0, 0, false);
    const s = sensitivity(uid);
    expect(at(0).slice(1)).toEqual(n.slice(1));
    const cap = Math.min(0.6 * 40, Math.max(0.3 * 40, 40 - 3.2)) * 1.4;
    const round = n[4] + s * (Math.min(n[3], cap) - n[4]);
    const k = 1 + 0.5 * s;
    expect(at(1)[3]).toBeCloseTo(k * n[3], 9);
    expect(at(1)[4]).toBeCloseTo(k * round, 9);
    // swell 1 against the burst swell (×1.5 long, ×1.1 short): the larger per axis
    expect(at(1, 1)[3]).toBeCloseTo(1.5 * n[3], 9);
    expect(at(1, 1)[4]).toBeCloseTo(Math.max(k, 1.1) * round, 9);
  });

  it('swell at 1 never passes the tube cap', () => {
    const b = busy();
    b.tr.vel.fill(200);
    const all = perNucleus(
      drawn(b, modOf({ swell: 1, glow: 1 }, 1.5, [[1, 1, 7]])),
      b.tr.count,
    );
    expect(b.tr.count).toBeGreaterThan(50);
    for (let i = 0; i < b.tr.count; i++) {
      const w = b.g.segWidth[b.tr.seg[i]];
      const cap = Math.min(0.6 * w, Math.max(0.3 * w, w - 3.2)) * 1.4;
      expect(all[i].imgs[0][4] as number).toBeLessThanOrEqual(cap + 1e-9);
    }
  });

  it('swell never shortens a nucleus in a narrow tube', () => {
    const at = (swell: number) =>
      oneNucleus(
        5,
        1,
        0,
        1,
        0,
        (tr) => {
          tr.vel[0] = 0;
          tr.glow[0] = 0;
        },
        modOf({ swell }),
      ).img[3];
    expect(at(1)).toBeGreaterThanOrEqual(at(0));
  });

  it('the speed stretch uses the moving speed |vel|·m', () => {
    const at = (vel: number, m: number) =>
      oneNucleus(
        40,
        1,
        0,
        1,
        0,
        (tr) => {
          tr.vel[0] = vel;
          tr.shape[0] = 0;
        },
        modOf({}, m),
      ).img[3];
    expect(at(30, 2)).toBeCloseTo(at(60, 1), 9);
    expect(at(60, 0.5)).toBeCloseTo(at(30, 1), 9);
  });

  it('the cross-fade composites like the old single baked draw', () => {
    const SIZE = 16;
    /** A createSprites glow sprite in premultiplied 8-bit RGBA: radial stops, solid core to 0.6. */
    const sprite = (rgb: number[], alpha: number, solid: boolean) => {
      const px = new Float64Array(SIZE * SIZE * 4);
      const h = SIZE / 2;
      for (let y = 0; y < SIZE; y++)
        for (let x = 0; x < SIZE; x++) {
          const d = Math.hypot(x + 0.5 - h, y + 0.5 - h) / h;
          const t = solid ? Math.max(0, (d - 0.6) / 0.4) : d;
          const a = alpha * Math.max(0, 1 - t);
          const o = 4 * (y * SIZE + x);
          for (let c = 0; c < 3; c++) px[o + c] = Math.round(rgb[c] * a);
          px[o + 3] = Math.round(255 * a);
        }
      return px;
    };
    /** drawImage under 'lighter' at globalAlpha ga: an add, clamped to 8 bits. */
    const lighter = (dst: Float64Array, src: Float64Array, ga: number) =>
      dst.map((v, i) => Math.min(255, Math.round(v + ga * src[i])));
    const empty = new Float64Array(SIZE * SIZE * 4);
    const nucleus = sprite([0x60, 0xa5, 0xcd], 0.9, true);
    const burst = sprite([0xb7, 0xff, 0xff], 1, false);
    // the baked levels, as createSprites makes them
    const levels = [0, 1, 2, 3].map((L) =>
      lighter(lighter(empty, nucleus, 1), burst, L / 3),
    );
    /** drawLive's draws for one nucleus at glow `glow` and alpha `a`, composited. */
    const composite = (glow: number, a: number) => {
      const { images, alphas, sprites } = oneNucleus(40, 1, 0, 1, 0, (tr) => {
        tr.z[0] = 0;
        tr.fade[0] = a;
        tr.glow[0] = glow;
      });
      let px = empty;
      for (let p = 0; p < images.length; p++) {
        const idx = sprites.nucleus.indexOf(images[p][0] as CanvasImageSource);
        px = lighter(px, levels[Math.floor(idx / 12)], alphas[p]);
      }
      return px;
    };
    let maxDiff = 0;
    for (const a of [1, 0.875, 0.75, 0.35]) {
      for (let L = 0; L <= 3; L++) {
        const old = lighter(empty, levels[L], a);
        const now = composite(L / 3, a);
        for (let i = 0; i < old.length; i++)
          maxDiff = Math.max(maxDiff, Math.abs(old[i] - now[i]));
      }
      // level 1.5 lies between levels 1 and 2, channel by channel
      const l1 = lighter(empty, levels[1], a);
      const l2 = lighter(empty, levels[2], a);
      const mid = composite(0.5, a);
      for (let i = 0; i < mid.length; i++) {
        expect(mid[i]).toBeGreaterThanOrEqual(Math.min(l1[i], l2[i]) - 1);
        expect(mid[i]).toBeLessThanOrEqual(Math.max(l1[i], l2[i]) + 1);
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it('draws live content in CSS pixels at any ratio', () => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    const sprites = createSprites(palette, 1, () => {
      return {
        getContext: () => fakeCtx().ctx,
      } as unknown as HTMLCanvasElement;
    });
    const { ctx, transforms } = fakeCtx();
    drawLive(ctx, g, tr, sprites, palette, 1200, 1000, 2, FIT);
    expect(transforms[0][0]).toBe(2);
    expect(tr.count).toBeGreaterThan(0);
    for (let i = 0; i < tr.count; i++)
      expect(transforms[1 + i][4]).toBe(2 * tr.x[i]);
  });

  it('draws live content through the view', () => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    const { ctx, transforms } = fakeCtx();
    // a canvas the whole zoomed world fits in, so every nucleus is drawn
    const view = { zoom: 2, ox: 100, oy: 400 };
    drawLive(ctx, g, tr, mkSprites(), palette, 2600, 2100, 1, view);
    expect(transforms[0]).toEqual([1, 0, 0, 1, 0, 0]); // the clear covers the canvas
    expect(tr.count).toBeGreaterThan(0);
    for (let i = 0; i < tr.count; i++) {
      const [a, b, , , e, f] = transforms[1 + i];
      expect(e).toBeCloseTo(2 * tr.x[i] + 100, 9);
      expect(f).toBeCloseTo(2 * tr.y[i] + 400, 9);
      expect(Math.hypot(a, b)).toBeCloseTo(2, 9);
    }
    expect(transforms[1 + tr.count]).toEqual([2, 0, 0, 2, 100, 400]); // tips
  });

  it('skips nuclei off screen, but not one whose reach is on it', () => {
    const g = bare(run({ ...base, width: 1200, height: 800 }, 4));
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 300; i++) tr.step(1 / 60);
    tr.glow.fill(0); // one sprite per nucleus
    const sprites = mkSprites();
    const drawn = (view: { zoom: number; ox: number; oy: number }) => {
      const { ctx, calls } = fakeCtx();
      drawLive(ctx, g, tr, sprites, palette, 1200, 800, 1, view);
      return calls.drawImage;
    };
    const { ctx, calls } = fakeCtx();
    drawLive(ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    expect(calls.drawImage).toBe(tr.count);
    // zoom 4 on the top left: the world's [0, 300] × [0, 200] is on screen
    const reach = (i: number) => 4 * sprites.radius * tr.size[i];
    let near = 0;
    for (let i = 0; i < tr.count; i++) {
      const x = tr.x[i] + tr.ox[i];
      const y = tr.y[i] + tr.oy[i];
      const r = reach(i);
      if (x > -r && y > -r && x < 300 + r && y < 200 + r) near++;
    }
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(tr.count / 2);
    expect(drawn({ zoom: 4, ox: 0, oy: 0 })).toBe(near);
    // just past the right edge, its reach still on screen: drawn
    tr.x[0] = 300 + reach(0) / 2 - tr.ox[0];
    tr.y[0] = 100 - tr.oy[0];
    const withIt = drawn({ zoom: 4, ox: 0, oy: 0 });
    tr.x[0] = 300 + 2 * reach(0) - tr.ox[0];
    expect(drawn({ zoom: 4, ox: 0, oy: 0 })).toBe(withIt - 1);
  });

  it('sizes sprites for the ratio', () => {
    const sizes: number[][] = [];
    const make = (w: number, h: number) => {
      sizes.push([w, h]);
      return {
        getContext: () => fakeCtx().ctx,
      } as unknown as HTMLCanvasElement;
    };
    createSprites(palette, 1, make, 3);
    expect(sizes.every((s) => s[0] === 24 && s[1] === 24)).toBe(true);
    expect(sizes.length).toBe(53); // 12 plain + 1 burst gradient + 36 glow levels + 4 hypha glows
  });

  /** drawLive's clips at each drawn box: per clip [rect, ...contours] in device px, arcs sampled. */
  const clipRec = () => {
    let path: number[][][] = [];
    let tf: number[] = [];
    const clips: number[][][][] = [];
    const boxes: { tf: number[]; d: number[]; clips: number[][][][] }[] = [];
    const rec = { clips: 0 };
    const t: Record<string, unknown> = {};
    const ctx = new Proxy(t, {
      get: (_, k: string) =>
        k in t
          ? t[k]
          : (...a: number[]) => {
              if (k === 'beginPath') path = [];
              if (k === 'rect') path.push([a.slice(0, 4)]);
              if (k === 'moveTo' || (k === 'lineTo' && !path.length))
                path.push([]);
              if (k === 'moveTo' || k === 'lineTo')
                path[path.length - 1].push([a[0], a[1]]);
              if (k === 'arc') {
                if (!path.length) path.push([]);
                let sw = a[4] - a[3];
                if (!a[5] && sw < 0) sw += 2 * Math.PI;
                if (a[5] && sw > 0) sw -= 2 * Math.PI;
                for (let i = 0; i <= 16; i++) {
                  const an = a[3] + (sw * i) / 16;
                  path[path.length - 1].push([
                    a[0] + a[2] * Math.cos(an),
                    a[1] + a[2] * Math.sin(an),
                  ]);
                }
              }
              if (k === 'clip') {
                clips.push(path);
                rec.clips++;
              }
              if (k === 'setTransform') tf = a;
              if (k === 'drawImage')
                boxes.push({ tf, d: a.slice(1), clips: [...clips] });
              if (k === 'restore') clips.length = 0;
              return { addColorStop() {} };
            },
      set: (_, k: string, v) => {
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, boxes, rec };
  };
  const inPoly = (p: number[][], x: number, y: number) => {
    let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++)
      if (
        p[i][1] > y !== p[j][1] > y &&
        x <
          ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]
      )
        inside = !inside;
    return inside;
  };
  /** Whether (x, y) is inside a clip: its box minus its contours (even-odd). */
  const inClip = (c: number[][][], x: number, y: number) => {
    const [rx, ry, rw, rh] = c[0][0];
    const inRect = x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
    let odd = false;
    for (const p of c.slice(1)) if (inPoly(p, x, y)) odd = !odd;
    return inRect !== odd;
  };
  const segDist = (g: Growth, s: number, x: number, y: number) => {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const dx = g.nodeX[g.segB[s]] - ax;
    const dy = g.nodeY[g.segB[s]] - ay;
    const f = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
    );
    return Math.hypot(x - ax - f * dx, y - ay - f * dy);
  };

  it('nuclei under a bridge never show inside it, and are cut only there', () => {
    const g = run({ ...big, fusion: 0 } as typeof big, 4);
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    tr.step(1 / 60);
    const sprites = mkSprites();
    const held = new Set<number>();
    g.segA.forEach((_, s) => {
      for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c]) held.add(c);
    });
    // the crossings that cut: held, or over ones
    const cutting = g.crossOver
      .map((_, c) => c)
      .filter((c) => held.has(c) || !g.crossDown[c]);
    expect(cutting.length).toBeGreaterThan(3);
    const unit = (s: number) => {
      const dx = g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]];
      const dy = g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]];
      const l = Math.hypot(dx, dy);
      return [dx / l, dy / l];
    };
    const draw = () => {
      const r = clipRec();
      tr.count = 1;
      drawLive(r.ctx, g, tr, sprites, palette, 1200, 800);
      return r.boxes;
    };
    const reachOut = (Math.max(...g.segWidth) / 2) * (1 + WOBBLE) + 2;
    let cut = 0;
    let shown = 0;
    let hidden = 0;
    /** The drawn outer half of piece s (its wobble at its start). */
    const outerHalf = (g: Growth, s: number) =>
      (g.segWidth[s] / 2) *
      (1 +
        WOBBLE *
          noise1(g.hyphaKey[g.segHypha[s]], (g.segPos[s] - g.segLen[s]) / 40));
    for (const k of cutting.slice(0, 6)) {
      const cx = g.crossX[k];
      const cy = g.crossY[k];
      const near = (s: number) =>
        Math.min(
          Math.hypot(g.nodeX[g.segA[s]] - cx, g.nodeY[g.segA[s]] - cy),
          Math.hypot(g.nodeX[g.segB[s]] - cx, g.nodeY[g.segB[s]] - cy),
        ) < 100;
      const overOf = (c: number) =>
        g.segA
          .map((_, s) => s)
          .filter(
            (s) => g.segHypha[s] === g.segHypha[g.crossOver[c]] && near(s),
          );
      const own = overOf(k);
      // every cutting crossing's over pieces near this one
      const others = cutting
        .filter((c) => Math.hypot(g.crossX[c] - cx, g.crossY[c] - cy) < 80)
        .flatMap(overOf);
      const reach = bridgeReach(g, k, WALL);
      const u = g.crossUnder[k];
      const [ux, uy] = unit(u);
      const hu = g.segHypha[u];
      const prev = g.segA.findIndex(
        (_, q) => g.segHypha[q] === hu && g.segB[q] === g.segA[u],
      );
      const next = g.segA.findIndex(
        (_, q) => g.segHypha[q] === hu && g.segA[q] === g.segB[u],
      );
      for (const on of [u, prev, next].filter((q) => q >= 0))
        for (let t = -30; t <= 30; t += 0.75) {
          tr.seg[0] = on;
          tr.x[0] = cx + ux * t;
          tr.y[0] = cy + uy * t;
          tr.ox[0] = tr.oy[0] = 0;
          tr.glow[0] = 1; // swollen: the largest box
          tr.fade[0] = 1;
          // the pieces whose bands can reach the box
          const r = 4 * sprites.radius * tr.size[0] + reachOut;
          const ownNear = own.filter(
            (s) => segDist(g, s, tr.x[0], tr.y[0]) < r,
          );
          const othersNear = others.filter(
            (s) => segDist(g, s, tr.x[0], tr.y[0]) < r,
          );
          // every point of the drawn box: hidden inside the over tube, drawn clear of every band
          // (its anti-alias margin, and 3 × the quarter px its merged runs may stray: in line, in
          // width and as their own margin)
          const boxes = draw();
          // hidden: drawn without the bridges, every point of its box lies under an over tube
          if (!boxes.length) {
            const kept = [...g.segCross];
            g.segCross.fill(-1);
            const bare = draw();
            kept.forEach((v, q) => {
              g.segCross[q] = v;
            });
            expect(bare.length).toBeGreaterThan(0);
            for (const { tf, d } of bare)
              for (let i = 0; i <= 8; i++)
                for (let j = 0; j <= 8; j++) {
                  const lx = d[0] + (d[2] * i) / 8;
                  const ly = d[1] + (d[3] * j) / 8;
                  const X = tf[0] * lx + tf[2] * ly + tf[4];
                  const Y = tf[1] * lx + tf[3] * ly + tf[5];
                  expect(
                    othersNear.some(
                      (s) => segDist(g, s, X, Y) <= outerHalf(g, s) + 0.5,
                    ),
                  ).toBe(true);
                }
            hidden++;
          }
          for (const { tf, d, clips } of boxes) {
            const [a, b, c, dd, e, f] = tf;
            const [x0, y0, w, h] = d;
            for (let i = 0; i <= 8; i++)
              for (let j = 0; j <= 8; j++) {
                const lx = x0 + (w * i) / 8;
                const ly = y0 + (h * j) / 8;
                const X = a * lx + c * ly + e;
                const Y = b * lx + dd * ly + f;
                const visible = clips.every((cl) => inClip(cl, X, Y));
                const inside = ownNear.some(
                  (s) =>
                    segDist(g, s, X, Y) <
                    (g.segWidth[s] / 2) * (1 - WOBBLE) - 1e-6,
                );
                if (inside && Math.hypot(X - cx, Y - cy) < 0.8 * reach) {
                  expect(visible).toBe(false);
                  cut++;
                } else if (
                  othersNear.every(
                    (s) =>
                      segDist(g, s, X, Y) >
                      (g.segWidth[s] / 2) * (1 + WOBBLE) + 1.75 + 1e-6,
                  )
                ) {
                  expect(visible).toBe(true);
                  shown++;
                }
              }
          }
        }
    }
    expect(cut).toBeGreaterThan(100);
    expect(shown).toBeGreaterThan(100);
    expect(hidden).toBeGreaterThan(0);
  });

  /**
   * Over hypha 0 along y = 100, kinking `deg`° down at (26, 100); under hypha 1 (pieces 0 and 4)
   * rising shallowly across it at (20, 100), the crossing on over piece 2. The over hypha is
   * 8 px wide, the under one `uw` (wide enough, its nuclei reach past the over tube).
   */
  const bent = (deg: number, uw = 8) => {
    const k = (deg * Math.PI) / 180;
    const l = Math.hypot(36, 9);
    const nodes = [
      [-20, 100],
      [10, 100],
      [26, 100],
      [26 + 30 * Math.cos(k), 100 + 30 * Math.sin(k)],
      [8, 103],
      [8 + (18 * 36) / l, 103 - (18 * 9) / l],
      [44, 94],
    ];
    const segs = [
      [4, 5, 1],
      [0, 1, 0],
      [1, 2, 0],
      [2, 3, 0],
      [5, 6, 1],
    ];
    const pos = [0, 0];
    const g = {
      nodeX: nodes.map((n) => n[0]),
      nodeY: nodes.map((n) => n[1]),
      nodeSegs: nodes.map(() => [] as number[]),
      segA: segs.map((s) => s[0]),
      segB: segs.map((s) => s[1]),
      segHypha: segs.map((s) => s[2]),
      segWidth: segs.map((q) => (q[2] ? uw : 8)),
      segLen: segs.map(([a, b]) =>
        Math.hypot(nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]),
      ),
      segPos: [] as number[],
      segFusion: segs.map(() => -1),
      segOverlay: segs.map(() => -1),
      segCross: [0, -1, -1, -1, -1],
      segDeath: segs.map(() => -1),
      overlayNext: [-1],
      crossNext: [-1],
      crossOver: [2],
      crossUnder: [0],
      crossX: [20],
      crossY: [100],
      crossKey: [0],
      crossDown: [0],
      hyphaParentSeg: [-1, -1],
      hyphaKey: [0, 1],
      hyphaBright: [1, 1],
      hyphaLength: [0, 0],
      tips: [],
      fusionTime: [],
      fusionKey: [],
      fusionNode: [],
      fusionWidth: [],
    };
    segs.forEach(([a, b, h], s) => {
      pos[h] += g.segLen[s];
      g.segPos.push(pos[h]);
      g.nodeSegs[a].push(s);
      g.nodeSegs[b].push(s);
    });
    g.hyphaLength = pos;
    return g;
  };
  /** One nucleus of `size` at distance t along the under hypha from (8, 103). */
  const alongUnder = (t: number, size = 0.1) => {
    const l = Math.hypot(36, 9);
    const one = (v: number) => [v];
    return {
      count: 1,
      seg: one(t < 18 ? 0 : 4),
      x: one(8 + (t * 36) / l),
      y: one(103 - (t * 9) / l),
      size: one(size),
      fade: one(1),
      ...Object.fromEntries(
        [
          'ox',
          'oy',
          'z',
          'uid',
          'shape',
          'squish',
          'lat',
          'split',
          'glow',
          'vel',
          'angle',
          'bucket',
        ].map((f) => [f, one(0)]),
      ),
    } as unknown as Parameters<typeof drawLive>[2];
  };
  const liveClips = (g: unknown, t: number, size = 0.1) => {
    const r = clipRec();
    // shifted right: nuclei left of x = 0 are on screen
    drawLive(
      r.ctx,
      g as Growth,
      alongUnder(t, size),
      mkSprites(),
      palette,
      1200,
      800,
      1,
      { zoom: 1, ox: 100, oy: 0 },
    );
    return r;
  };

  it('a nucleus near a crossing gets one clip per crossing', () => {
    const g = bent(10, 16);
    // on the crossing piece, and on the next under piece (found through the grid)
    for (const t of [12, 15, 21]) expect(liveClips(g, t, 2).rec.clips).toBe(1);
  });

  it('a nucleus is cut by the over tube where it bends, not by a straight band', () => {
    for (const deg of [30, 45]) {
      const g = bent(deg);
      // (34.2, 96.5): within 4 px of y = 100, but clear of the tube bent down at x = 26
      expect(liveClips(g, 27).rec.clips).toBe(0);
      const { boxes, rec } = liveClips(bent(deg, 16), 12, 2);
      // past a 30° turn, one clip per capsule (the straight runs before the kink are one)
      if (deg === 45) expect(rec.clips).toBe(2);
      expect(boxes.length).toBeGreaterThan(0);
      for (const { clips } of boxes) {
        expect(clips.length).toBeGreaterThan(0);
        expect(clips.every((c) => inClip(c, 120, 100))).toBe(false);
      }
    }
  });

  it('an under crossing still waiting for its holder cuts no nucleus', () => {
    const g = bent(10, 16);
    g.crossDown[0] = 1;
    expect(liveClips(g, 12, 2).rec.clips).toBe(0);
    g.segOverlay[4] = 0;
    // a dying holder still holds: a nucleus on a dying under tube lies below the living over tube
    g.segDeath[4] = 0;
    expect(liveClips(g, 12, 2).rec.clips).toBe(1);
    g.segDeath[4] = -1;
    expect(liveClips(g, 12, 2).rec.clips).toBe(1);
    g.segOverlay[4] = -1;
    g.crossDown[0] = 0;
    expect(liveClips(g, 12, 2).rec.clips).toBe(1);
  });

  it('a nucleus wholly under the over tube is not drawn', () => {
    const g = bent(0);
    // a small one on the crossing: inside the over tube, no clip and no draw
    let r = liveClips(g, 12, 0.1);
    expect(r.rec.clips).toBe(0);
    expect(r.boxes.length).toBe(0);
    // a big one across the over tube's edge: clipped and drawn
    r = liveClips(bent(0, 16), 12, 2);
    expect(r.rec.clips).toBe(1);
    expect(r.boxes.length).toBe(1);
    expect(r.boxes[0].clips.length).toBe(1);
    // one well clear of it: drawn, unclipped
    r = liveClips(g, -20, 0.1);
    expect(r.rec.clips).toBe(0);
    expect(r.boxes.length).toBe(1);
    expect(r.boxes[0].clips.length).toBe(0);
  });

  it("a nucleus is cut about a device px outside the over tube's walls, at any zoom", () => {
    const g = bent(0, 16);
    // the over hypha's widest drawn outer half
    const ow = Math.max(
      ...[1, 2, 3].map(
        (s) =>
          4 *
          (1 +
            WOBBLE * noise1(g.hyphaKey[0], (g.segPos[s] - g.segLen[s]) / 40)),
      ),
    );
    for (const zoom of [1, 8]) {
      const r = clipRec();
      const oy = 400 - 100 * zoom;
      drawLive(
        r.ctx,
        g as unknown as Growth,
        alongUnder(12, 2),
        mkSprites(),
        palette,
        1200,
        800,
        1,
        { zoom, ox: 100, oy },
      );
      expect(r.boxes.length).toBe(1);
      const [clip] = r.boxes[0].clips;
      // the band's widest reach from the centre line y = 100, past the walls, in device px
      const past =
        Math.max(
          ...clip
            .slice(1)
            .flatMap((p) => p.map(([, y]) => Math.abs(y - oy - 100 * zoom))),
        ) -
        ow * zoom;
      expect(past).toBeGreaterThan(0.5);
      expect(past).toBeLessThan(1.5);
    }
  });

  it('a nucleus across a joint of the over hypha is drawn', () => {
    // over runs meet at (26, 100), turning 25°; this box reaches either side of the joint
    const r = liveClips(bent(25), 18.5, 0.4);
    expect(r.boxes.length).toBe(1);
    expect(r.rec.clips).toBe(1);
  });

  it('drawLive grows no scratch once grown, on a network with crossings', () => {
    const g = run({ ...big, fusion: 0 } as typeof big, 4);
    expect(g.crossOver.length).toBeGreaterThan(0);
    const tr = createTransport(g, { density: 0.4, scale: 1 }, createRandom(5));
    for (let i = 0; i < 60; i++) tr.step(1 / 60);
    const sprites = mkSprites();
    const draw = () =>
      drawLive(fakeCtx().ctx, g, tr, sprites, palette, 1200, 1000, 1, FIT);
    draw();
    let made = 0;
    // biome-ignore lint/suspicious/noExplicitAny: a mixin forwards any constructor arguments
    type Ctor = new (...a: any[]) => object;
    for (const C of [Float64Array, Int32Array, Uint8Array] as Ctor[])
      vi.stubGlobal(
        C.name,
        class extends C {
          // biome-ignore lint/suspicious/noExplicitAny: forwards any constructor arguments
          constructor(...a: any[]) {
            super(...a);
            made++;
          }
        },
      );
    try {
      draw();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(made).toBe(0);
  });

  /** A growing network with live tips, and drawLive's tip paths (points, width) and domes. */
  const tipDraw = (seed: number, scale = 1) => {
    const g = createGrowth({ ...big, scale }, createRandom(seed));
    for (let i = 0; i < 300; i++) g.step(1 / 60);
    const tr = createTransport(g, { density: 0, scale }, createRandom(5));
    const paths: { pts: number[]; width: number }[] = [];
    const arcs: number[][] = [];
    let pts: number[] = [];
    const t: Record<string, unknown> = {};
    const ctx = new Proxy(t, {
      get: (_, k: string) =>
        k in t
          ? t[k]
          : (...a: number[]) => {
              if (k === 'beginPath') pts = [];
              if (k === 'moveTo' || k === 'lineTo') pts.push(a[0], a[1]);
              if (k === 'stroke')
                paths.push({ pts, width: t.lineWidth as number });
              if (k === 'arc') arcs.push(a);
              return { addColorStop() {} };
            },
      set: (_, k: string, v) => {
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    drawLive(ctx, g, tr, mkSprites(scale), palette, 1200, 1000, 1, FIT);
    // the tips that already have a tube, in drawing order
    const tips = g.tips
      .map((tip) => {
        let s = g.segA.length - 1;
        while (
          s >= 0 &&
          !(g.segB[s] === tip.node && g.segHypha[s] === tip.hypha)
        )
          s--;
        return { tip, last: s };
      })
      .filter((x) => x.last >= 0);
    return { g, tips, paths, arcs };
  };

  it('draws tips at the lumen width of their tube end', () => {
    const { g, tips, arcs } = tipDraw(4);
    expect(tips.length).toBeGreaterThan(0);
    expect(arcs.length).toBe(tips.length);
    tips.forEach(({ tip, last }, i) => {
      const [x, y, r, a0] = arcs[i];
      expect(x).toBe(g.nodeX[tip.node]);
      expect(y).toBe(g.nodeY[tip.node]);
      // the dome faces along the last segment, not the (kinked) heading
      const dir = Math.atan2(
        g.nodeY[tip.node] - g.nodeY[g.segA[last]],
        g.nodeX[tip.node] - g.nodeX[g.segA[last]],
      );
      expect(a0 + Math.PI / 2).toBeCloseTo(dir, 9);
      expect(r).toBeLessThanOrEqual((0.94 * g.segWidth[last]) / 2 - WALL);
      expect(r).toBeGreaterThan(0);
    });
  });

  it('a tip never reaches outside its tube', () => {
    let checked = 0;
    let bent = 0;
    for (const scale of [1, 2])
      for (const seed of [4, 5, 6]) {
        const { g, tips, paths } = tipDraw(seed, scale);
        expect(paths.length).toBe(tips.length);
        tips.forEach(({ tip }, i) => {
          const { pts, width } = paths[i];
          const h = tip.hypha;
          if (pts.length > 4) bent++;
          // each stroke point, plus half the stroke, stays in the lumen (−6 % wobble, − wall)
          for (let k = 2; k < pts.length; k += 2) {
            const [x0, y0, x1, y1] = pts.slice(k - 2, k + 2);
            const len = Math.hypot(x1 - x0, y1 - y0);
            for (let d = 0; d <= len; d += 0.25) {
              const x = x0 + ((x1 - x0) * d) / (len || 1);
              const y = y0 + ((y1 - y0) * d) / (len || 1);
              let room = -Infinity;
              for (let s = 0; s < g.segA.length; s++) {
                if (g.segHypha[s] !== h) continue;
                const ax = g.nodeX[g.segA[s]];
                const ay = g.nodeY[g.segA[s]];
                const bx = g.nodeX[g.segB[s]];
                const by = g.nodeY[g.segB[s]];
                const l2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
                const u = Math.max(
                  0,
                  Math.min(
                    1,
                    ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2,
                  ),
                );
                const dist = Math.hypot(
                  x - ax - u * (bx - ax),
                  y - ay - u * (by - ay),
                );
                const lumen = (0.94 * g.segWidth[s]) / 2 - WALL * scale;
                room = Math.max(room, lumen - dist);
              }
              expect(room).toBeGreaterThanOrEqual(width / 2 - 1e-9);
              checked++;
            }
          }
        });
      }
    expect(checked).toBeGreaterThan(100);
    expect(bent).toBeGreaterThan(0); // some tips follow a kink back
  });
});

describe('junctions', () => {
  type G = ReturnType<typeof run>;
  /** Hand-built graph: nodes [x, y], segments [a, b, hypha, width]; `keys` the noise keys. */
  const graph = (
    nodes: number[][],
    segs: number[][],
    parentSeg: number[],
    keys: number[] = parentSeg.map((_, i) => i),
  ) => {
    const g = {
      nodeX: nodes.map((n) => n[0]),
      nodeY: nodes.map((n) => n[1]),
      nodeSegs: nodes.map(() => [] as number[]),
      segA: [] as number[],
      segB: [] as number[],
      segHypha: [] as number[],
      segWidth: [] as number[],
      segLen: [] as number[],
      segPos: [] as number[],
      segOverlay: [] as number[],
      segFusion: [] as number[],
      overlayNext: [] as number[],
      crossOver: [] as number[],
      crossUnder: [] as number[],
      crossX: [] as number[],
      crossY: [] as number[],
      crossKey: [] as number[],
      fusionNode: [] as number[],
      hyphaParentSeg: parentSeg,
      hyphaKey: keys,
      hyphaBright: parentSeg.map(() => 1),
    };
    const pos: number[] = [];
    segs.forEach(([a, b, h, w], s) => {
      const len = Math.hypot(
        nodes[b][0] - nodes[a][0],
        nodes[b][1] - nodes[a][1],
      );
      pos[h] = (pos[h] ?? 0) + len;
      g.segA.push(a);
      g.segB.push(b);
      g.segHypha.push(h);
      g.segWidth.push(w);
      g.segLen.push(len);
      g.segPos.push(pos[h]);
      g.segOverlay.push(-1);
      g.segFusion.push(-1);
      g.nodeSegs[a].push(s);
      g.nodeSegs[b].push(s);
    });
    return g;
  };
  /** Records paths: every stroke and fill with its points (arcs sampled). */
  const recorder = () => {
    const strokes: {
      style: unknown;
      op: unknown;
      cap: unknown;
      join: unknown;
      width: unknown;
      pts: number[][];
      clips: number[][][][];
    }[] = [];
    const fills: {
      style: unknown;
      op: unknown;
      pts: number[][];
      clips: number[][][][];
    }[] = [];
    const arcs: number[][] = [];
    let pts: number[][] = [];
    let polys: number[][][] = [];
    let clips: number[][][][] = [];
    const saved: number[] = [];
    const t: Record<string, unknown> = {};
    const ctx = new Proxy(t, {
      get: (_, k: string) =>
        k in t
          ? t[k]
          : (...a: number[]) => {
              if (k === 'beginPath') {
                pts = [];
                polys = [];
              }
              if (k === 'save') saved.push(clips.length);
              if (k === 'restore') clips = clips.slice(0, saved.pop() ?? 0);
              if (k === 'clip') clips = [...clips, polys];
              if (k === 'moveTo' || k === 'lineTo') {
                pts.push([a[0], a[1]]);
                if (k === 'moveTo' || !polys.length) polys.push([]);
                polys[polys.length - 1].push([a[0], a[1]]);
              }
              if (k === 'arc') {
                arcs.push([
                  ...a,
                  t.globalCompositeOperation === 'destination-over' ? 1 : 0,
                ]);
                let sw = a[4] - a[3];
                if (!a[5] && sw < 0) sw += 2 * Math.PI;
                if (a[5] && sw > 0) sw -= 2 * Math.PI;
                // the first sample ends the implicit line to the arc; the rest are tagged
                for (let i = 0; i <= 16; i++) {
                  const an = a[3] + (sw * i) / 16;
                  const p = [
                    a[0] + a[2] * Math.cos(an),
                    a[1] + a[2] * Math.sin(an),
                  ];
                  pts.push(i ? [...p, 1] : p);
                  if (!polys.length) polys.push([]);
                  polys[polys.length - 1].push(p);
                }
              }
              if (k === 'stroke')
                strokes.push({
                  style: t.strokeStyle,
                  op: t.globalCompositeOperation,
                  cap: t.lineCap,
                  join: t.lineJoin,
                  width: t.lineWidth,
                  pts,
                  clips,
                });
              if (k === 'fill')
                fills.push({
                  style: t.fillStyle,
                  op: t.globalCompositeOperation,
                  pts,
                  clips,
                });
              return { addColorStop() {} };
            },
      set: (_, k: string, v) => {
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, strokes, fills, arcs };
  };
  const draw = (g: unknown, s: number) => {
    const r = recorder();
    drawHyphae(r.ctx, recorder().ctx, g as G, s, s + 1, palette, 1);
    return r;
  };
  const isLumen = (st: unknown) => palette.lumenShades.includes(st as string);
  const isWall = (st: unknown) => palette.wallLevels.includes(st as string);
  /** The lumen stroke of segment s drawn alone: its style and half-width. */
  const lumenOf = (g: unknown, s: number) => {
    const { ctx, strokes } = fakeCtx();
    drawHyphae(ctx, fakeCtx().ctx, g as G, s, s + 1, palette, 1);
    const l = strokes.filter((k) => isLumen(k.style));
    return { style: l[0].style, hw: (l[0].width as number) / 2 };
  };
  const DEG = Math.PI / 180;

  /** Parent hypha 0 along y = 100, branch node n1 = (20, 100); branch hypha 1 at `deg` up-right. */
  const yJunction = (deg: number, n = 2, keys?: number[]) => {
    const b = [Math.cos(deg * DEG), -Math.sin(deg * DEG)];
    const nodes = [
      [0, 100],
      [20, 100],
      [40, 100],
      [60, 100],
    ];
    const segs = [
      [0, 1, 0, 10],
      [1, 2, 0, 10],
      [2, 3, 0, 10],
    ];
    let prev = 1;
    for (let i = 1; i <= n; i++) {
      // the second branch segment bends 15°
      const t = i === 1 ? 0 : 15 * DEG;
      const last = nodes[prev];
      const c = Math.cos(t);
      const s = Math.sin(t);
      nodes.push([
        last[0] + 4 * (b[0] * c - b[1] * s),
        last[1] + 4 * (b[0] * s + b[1] * c),
      ]);
      segs.push([prev, nodes.length - 1, 1, 8]);
      prev = nodes.length - 1;
    }
    return graph(nodes, segs, [-1, 0], keys);
  };
  /**
   * Host hypha 0 on y = 100, split at (40, 100); hypha 1 fuses there at `deg` through a 3 px
   * segment F, after eight 4 px segments, straight or turned by `bend`° at F's A end.
   */
  const fusion = (deg: number, keys?: number[], bend = 0) => {
    const d = [Math.cos(deg * DEG), Math.sin(deg * DEG)];
    const e = [Math.cos((deg + bend) * DEG), Math.sin((deg + bend) * DEG)];
    const A = [40 - 3 * d[0], 100 - 3 * d[1]];
    const nodes = [
      [0, 100],
      [40, 100],
      [80, 100],
    ];
    for (let k = 8; k >= 0; k--)
      nodes.push([A[0] - 4 * k * e[0], A[1] - 4 * k * e[1]]);
    const segs = [
      [0, 1, 0, 10],
      [1, 2, 0, 10],
    ];
    for (let k = 3; k < 11; k++) segs.push([k, k + 1, 1, 8]);
    segs.push([11, 1, 1, 8]);
    const g = graph(nodes, segs, [-1, -1], keys);
    g.segFusion[F(g)] = 0;
    g.fusionNode.push(1);
    return g;
  };
  const F = (g: { segA: number[] }) => g.segA.length - 1;

  it('a wall is one stroke per segment', () => {
    const g = graph(
      [
        [0, 100],
        [4, 100],
        [8, 101],
        [12, 101],
      ],
      [
        [0, 1, 0, 8],
        [1, 2, 0, 8],
        [2, 3, 0, 8],
      ],
      [-1],
    );
    for (let s = 0; s < 3; s++) {
      const walls = draw(g, s).strokes.filter((k) => isWall(k.style));
      expect(walls).toHaveLength(1);
      const [w] = walls;
      expect([w.op, w.cap, w.join]).toEqual([
        'destination-over',
        'round',
        'round',
      ]);
      // along the centre line, as wide as the tube
      expect(w.pts).toEqual([
        [g.nodeX[g.segA[s]], g.nodeY[g.segA[s]]],
        [g.nodeX[g.segB[s]], g.nodeY[g.segB[s]]],
      ]);
      expect(w.width).toBeCloseTo(2 * (lumenOf(g, s).hw + WALL), 9);
    }
  });
  it('a capped dead end draws a lumen half-disc, not a ring', () => {
    // hypha 0: the older piece 1→2 and the newer piece 0→1 ending where it continues (no half-disc)
    const g = Object.assign(
      graph(
        [
          [0, 100],
          [4, 100],
          [8, 100],
        ],
        [
          [1, 2, 0, 8],
          [0, 1, 0, 8],
        ],
        [-1],
      ),
      { segCapAt: [Infinity, 5], time: 0 },
    );
    expect(draw(g, 1).arcs).toHaveLength(0);
    g.time = 5;
    const { arcs, fills } = draw(g, 1);
    expect(arcs).toHaveLength(1);
    expect(arcs[0].at(-1)).toBe(0); // not behind: no wall ring
    expect(arcs[0].slice(0, 3)).toEqual([4, 100, lumenOf(g, 1).hw]);
    expect(fills.map((f) => [isLumen(f.style), f.op])).toEqual([
      [true, 'source-over'],
    ]);
  });
  it('a fusion segment closes with no half-disc at the host (R2)', () => {
    for (const deg of [40, 70, 90])
      for (const a of draw(fusion(deg), 10).arcs)
        expect(a[0] === 40 && a[1] === 100).toBe(false);
  });
  /**
   * Gives hypha `over` brightness 1 and `under` 0.5, and `under` a key whose lumen shades differ
   * from `over`'s; returns each hypha's wall and lumen styles (pieces drawn alone).
   */
  const twoStyles = (
    g: ReturnType<typeof graph>,
    over: number,
    under: number,
  ) => {
    g.hyphaBright[over] = 1;
    g.hyphaBright[under] = 0.5;
    const styles = (h: number) => {
      const set = new Set<unknown>();
      g.segA.forEach((_, s) => {
        if (g.segHypha[s] !== h) return;
        const r = recorder();
        drawHyphae(r.ctx, recorder().ctx, g as G, s, s + 1, palette, 1);
        // own drawing only: the first wall and lumen strokes, and the half-disc
        for (const k of r.strokes.slice(0, 2)) set.add(k.style);
        for (const f of r.fills.slice(0, 1)) set.add(f.style);
      });
      return set;
    };
    for (let key = 100; ; key++) {
      g.hyphaKey[under] = key;
      const o = styles(over);
      const u = styles(under);
      if (![...o].some((st) => u.has(st))) return { o, u };
    }
  };
  /** Distance from (x, y) to segment s of g. */
  const toSeg = (
    g: ReturnType<typeof graph>,
    s: number,
    x: number,
    y: number,
  ) => {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const ex = g.nodeX[g.segB[s]] - ax;
    const ey = g.nodeY[g.segB[s]] - ay;
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)),
    );
    return Math.hypot(x - ax - ex * t, y - ay - ey * t);
  };
  /** Outer half-width of segment s as drawn. */
  const owOf = (g: unknown, s: number) => lumenOf(g, s).hw + WALL;
  /** Whether (x, y) lies inside hypha h's tube, `m` px in from its outline. */
  const inTube = (
    g: ReturnType<typeof graph>,
    h: number,
    x: number,
    y: number,
    m: number,
  ) =>
    g.segA.some(
      (_, s) => g.segHypha[s] === h && toSeg(g, s, x, y) < owOf(g, s) - m,
    );
  /** What shows at each point after drawing all of g. */
  const tops = (g: unknown, pts: number[][]) => {
    const r = ordered();
    const gg = g as G;
    drawHyphae(r.ctx, recorder().ctx, gg, 0, gg.segA.length, palette, 1);
    return showing(r, pts);
  };
  /** Over hypha 0 along y = 100, kinking `deg`° at n2 = (8, 100); under hypha 1 vertical at x = 7. */
  const r3 = (holder = 5, deg = 20) => {
    const k = deg * DEG;
    const g = graph(
      [
        [0, 100],
        [4, 100],
        [8, 100],
        [8 + 4 * Math.cos(k), 100 + 4 * Math.sin(k)],
        [8 + 8 * Math.cos(k), 100 + 8 * Math.sin(k)],
        [8 + 12 * Math.cos(k), 100 + 12 * Math.sin(k)],
        [7, 80],
        [7, 120],
      ],
      [
        [6, 7, 1, 8],
        [0, 1, 0, 8],
        [1, 2, 0, 8],
        [2, 3, 0, 8],
        [3, 4, 0, 8],
        [4, 5, 0, 8],
      ],
      [-1, -1],
    );
    g.crossOver.push(2);
    g.crossUnder.push(0);
    g.crossX.push(7);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[holder] = 0;
    return g;
  };

  it('the bridge wall covers an under tube that bends right past the crossing', () => {
    // over hypha 1 along y = 100 in 8 px pieces (w = 8); under hypha 0 (w = 10) down x = 20 to
    // (20, 102), then kinking 40°
    const k = 40 * DEG;
    const nodes = [
      [20, 70],
      [20, 102],
      [20 + 20 * Math.sin(k), 102 + 20 * Math.cos(k)],
    ];
    for (let x = 0; x <= 64; x += 8) nodes.push([x, 100]);
    const segs = [
      [0, 1, 0, 10],
      [1, 2, 0, 10],
    ];
    for (let i = 3; i < 11; i++) segs.push([i, i + 1, 1, 8]);
    const g = graph(nodes, segs, [-1, -1]);
    // the over piece 16 → 24 is index 4; 48 → 56 (index 8) holds the crossing
    g.crossOver.push(4);
    g.crossUnder.push(0);
    g.crossX.push(20);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[8] = 0;
    const { o, u } = twoStyles(g, 1, 0);
    expect([...o].some((st) => u.has(st))).toBe(false);
    const pts: number[][] = [];
    for (let x = 0; x < 64; x += 0.25) {
      const y = 100 + owOf(g, 2 + Math.floor(x / 8)) - 0.3;
      if (toSeg(g, 1, x, y) < owOf(g, 1)) pts.push([x, y]);
    }
    expect(pts.length).toBeGreaterThan(10);
    const t = tops(g, [[20, 100], ...pts]);
    expect(t[0]?.style).toBe(lumenOf(g, 4).style);
    // the bend's far side spreads past the bridge's reach: there the under wall is left
    const end = 20 + bridgeReach(g as unknown as G, 0, WALL);
    expect(pts.some(([x]) => x > end - 2)).toBe(true);
    t.slice(1).forEach((top, i) => {
      expect(u.has(top?.style)).toBe(false);
      if (pts[i][0] <= end) {
        expect(isWall(top?.style)).toBe(true);
        expect(o.has(top?.style)).toBe(true);
      }
    });
  });

  it('the bridge leaves no seam at a kink of the over hypha', () => {
    const g = r3();
    const { o, u } = twoStyles(g, 0, 1);
    expect([...o].some((st) => u.has(st))).toBe(false);
    const pts: number[][] = [];
    for (let x = -2; x <= 16; x += 0.25)
      for (let y = 90; y <= 112; y += 0.25)
        if (inTube(g, 0, x, y, 0.05) && inTube(g, 1, x, y, 0.05))
          pts.push([x, y]);
    expect(pts.length).toBeGreaterThan(100);
    for (const top of tops(g, pts)) expect(o.has(top?.style)).toBe(true);
  });

  it('the bridge draws only within the over tube, and no wall on a lumen past its walk', () => {
    for (const holder of [2, 5]) {
      const g = r3(holder);
      const r = draw(g, holder);
      // after the holder's own wall and lumen
      const strokes = r.strokes.slice(2);
      expect(strokes.length).toBeGreaterThan(0);
      for (const k of strokes)
        for (const [x, y] of k.pts) {
          const out = Math.min(
            ...[1, 2, 3, 4, 5].map(
              (q) => toSeg(g, q, x, y) + (k.width as number) / 2 - owOf(g, q),
            ),
          );
          expect(out).toBeLessThanOrEqual(1e-6);
        }
    }
    // held by the crossing piece: the walk ends at the kink, where piece 3 is newer; just past
    // it, behind piece 3's lumen, the holder's own half-disc stays on top
    const g = r3(2);
    expect(inTube(g, 0, 8.3, 98, 0.05) && inTube(g, 1, 8.3, 98, 0.05)).toBe(
      true,
    );
    const [top] = tops(g, [[8.3, 98]]);
    expect(isLumen(top?.style)).toBe(true);
  });

  it("the bridge's fringe redraws every lumen its end caps reach", () => {
    // over hypha 0 along y = 100 in 4 px pieces (w = 6); under hypha 1 (w = 6) on x = 30: the
    // reach cuts at about 30 ± 5.6, within ow of a piece end, so the caps reach the next pieces
    const nodes: number[][] = [
      [30, 70],
      [30, 130],
    ];
    for (let x = 0; x <= 64; x += 4) nodes.push([x, 100]);
    const segs = [[0, 1, 1, 6]];
    for (let i = 2; i < 18; i++) segs.push([i, i + 1, 0, 6]);
    const g = graph(nodes, segs, [-1, -1]);
    // the over piece 28 → 32 is index 8; the last piece holds the crossing
    g.crossOver.push(8);
    g.crossUnder.push(0);
    g.crossX.push(30);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[segs.length - 1] = 0;
    const reach = bridgeReach(g as unknown as G, 0, WALL);
    const pts: number[][] = [];
    for (const cut of [30 - reach, 30 + reach]) {
      // the cut lies within ow of a piece end
      expect(Math.abs(cut - 4 * Math.round(cut / 4))).toBeLessThan(1);
      const ow = owOf(g, 1 + Math.floor(cut / 4));
      for (let x = cut - ow; x <= cut + ow; x += 0.1)
        for (let y = 97; y <= 103; y += 0.25) {
          const s = 1 + Math.floor(x / 4);
          if (
            Math.hypot(x - cut, y - 100) < ow - 0.1 &&
            Math.abs(y - 100) < lumenOf(g, s).hw - 0.05 &&
            Math.abs(x - 4 * Math.round(x / 4)) > 1e-6
          )
            pts.push([x, y]);
        }
    }
    // some lie on the pieces past the cut
    expect(pts.some(([x]) => x < 24)).toBe(true);
    expect(pts.some(([x]) => x > 36)).toBe(true);
    for (const top of tops(g, pts)) expect(isLumen(top?.style)).toBe(true);
  });

  it('the bridge walls follow the over hypha past a kink (R3)', () => {
    const g = r3();
    const owU = owOf(g, 0);
    const pts: number[][] = [];
    // both wall bands of each over piece, 0.3 px in from the outline, over the under tube
    for (let s = 1; s <= 5; s++) {
      const ax = g.nodeX[g.segA[s]];
      const ay = g.nodeY[g.segA[s]];
      const ux = (g.nodeX[g.segB[s]] - ax) / g.segLen[s];
      const uy = (g.nodeY[g.segB[s]] - ay) / g.segLen[s];
      const off = owOf(g, s) - 0.3;
      for (let t = 0; t <= g.segLen[s]; t += 0.25)
        for (const side of [1, -1]) {
          const x = ax + ux * t - side * uy * off;
          const y = ay + uy * t + side * ux * off;
          // not inside another piece's lumen (the inner side of the kink)
          const lumen = [1, 2, 3, 4, 5].some(
            (q) => toSeg(g, q, x, y) < owOf(g, q) - WALL,
          );
          if (Math.abs(x - 7) < owU && !lumen) pts.push([x, y]);
        }
    }
    expect(pts.some(([x]) => x > 8.5)).toBe(true);
    for (const top of tops(g, pts)) expect(isWall(top?.style)).toBe(true);
  });
  /** True if a recorded stroke paints (x, y): butt or round caps, sampled arcs excluded. */
  const inClips = (clips: number[][][][], x: number, y: number) =>
    clips.every((c) => c.some((poly) => inPoly(poly, x, y)));
  const covers = (
    k: {
      cap: unknown;
      width: unknown;
      pts: number[][];
      clips?: number[][][][];
    },
    x: number,
    y: number,
  ) => {
    if (k.clips && !inClips(k.clips, x, y)) return false;
    const r = (k.width as number) / 2;
    for (let i = 1; i < k.pts.length; i++) {
      const [ax, ay] = k.pts[i - 1];
      const [bx, by] = k.pts[i];
      const len = Math.hypot(bx - ax, by - ay);
      if (len === 0) continue;
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      const t = (x - ax) * ux + (y - ay) * uy;
      const across = Math.abs(-(x - ax) * uy + (y - ay) * ux);
      if (k.cap === 'round') {
        const c = Math.max(0, Math.min(len, t));
        if (Math.hypot(x - ax - ux * c, y - ay - uy * c) <= r) return true;
      } else if (t >= -1e-9 && t <= len + 1e-9 && across <= r) return true;
    }
    return false;
  };

  it('the recorder counts a clipped stroke only inside its clip', () => {
    const { ctx, strokes } = recorder();
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(10, 0);
    ctx.lineTo(10, 10);
    ctx.lineTo(0, 10);
    ctx.closePath();
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(-20, 5);
    ctx.lineTo(30, 5);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(-20, 5);
    ctx.lineTo(30, 5);
    ctx.stroke();
    expect(covers(strokes[0], 5, 5)).toBe(true);
    expect(covers(strokes[0], 20, 5)).toBe(false);
    expect(covers(strokes[1], 20, 5)).toBe(true);
  });

  /** Grid points in [x0, x1] × [y0, y1] inside segment s's lumen, 0.05 px in, past neither end. */
  const lumenPts = (
    g: ReturnType<typeof graph>,
    s: number,
    [x0, x1, y0, y1]: number[],
  ) => {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const ex = g.nodeX[g.segB[s]] - ax;
    const ey = g.nodeY[g.segB[s]] - ay;
    const l2 = ex * ex + ey * ey;
    const hw = lumenOf(g, s).hw - 0.05;
    const pts: number[][] = [];
    for (let x = x0; x <= x1; x += 0.25)
      for (let y = y0; y <= y1; y += 0.25) {
        const t = ((x - ax) * ex + (y - ay) * ey) / l2;
        if (t > 0 && t < 1 && toSeg(g, s, x, y) < hw) pts.push([x, y]);
      }
    return pts;
  };
  /** Asserts some points lie under the bridge's walls (reach + ow of the crossing) and all show a lumen. */
  const open = (g: ReturnType<typeof graph>, pts: number[][]) => {
    const r = bridgeReach(g as unknown as G, 0, WALL) + owOf(g, g.crossOver[0]);
    expect(
      pts.filter(([x, y]) => Math.hypot(x - g.crossX[0], y - g.crossY[0]) < r)
        .length,
    ).toBeGreaterThan(4);
    for (const top of tops(g, pts)) expect(isLumen(top?.style)).toBe(true);
  };

  it("a bridge keeps the host's lumen open where the over hypha fuses into it", () => {
    // hypha 1 runs down x = 40 and fuses into host hypha 0 (y = 100) through F, 11 → 1;
    // hypha 2 (w = 6) crosses under it at y = 90, the host just past it
    const nodes = [
      [0, 100],
      [40, 100],
      [80, 100],
    ];
    for (let k = 8; k >= 0; k--) nodes.push([40, 97 - 4 * k]);
    nodes.push([20, 90], [60, 90]);
    const segs = [
      [0, 1, 0, 10],
      [1, 2, 0, 10],
    ];
    for (let k = 3; k < 11; k++) segs.push([k, k + 1, 1, 8]);
    segs.push([11, 1, 1, 8], [12, 13, 2, 6]);
    const g = graph(nodes, segs, [-1, -1, -1]);
    g.segFusion[10] = 0;
    g.fusionNode.push(1);
    g.crossOver.push(8);
    g.crossUnder.push(11);
    g.crossX.push(40);
    g.crossY.push(90);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[11] = 0;
    const box = [30, 50, 94, 106];
    open(g, [...lumenPts(g, 0, box), ...lumenPts(g, 1, box)]);
  });

  it("a bridge keeps the parent's lumen open where the over hypha buds from it", () => {
    // parent hypha 0 on y = 100 (w = 10); branch hypha 1 up x = 40 from (40, 100);
    // hypha 2 (w = 6) crosses under it at y = 90, the parent just past it
    const nodes = [
      [0, 100],
      [40, 100],
      [80, 100],
    ];
    for (let k = 1; k <= 6; k++) nodes.push([40, 100 - 4 * k]);
    nodes.push([20, 90], [60, 90]);
    const segs = [
      [0, 1, 0, 10],
      [1, 2, 0, 10],
      [1, 3, 1, 8],
    ];
    for (let k = 3; k < 8; k++) segs.push([k, k + 1, 1, 8]);
    segs.push([9, 10, 2, 6]);
    const g = graph(nodes, segs, [-1, 0, -1]);
    g.crossOver.push(4);
    g.crossUnder.push(8);
    g.crossX.push(40);
    g.crossY.push(90);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[8] = 0;
    const box = [30, 50, 94, 106];
    open(g, [...lumenPts(g, 0, box), ...lumenPts(g, 1, box)]);
  });

  it("a bridge keeps a bud's mouth open, whatever the bud's width", () => {
    // over hypha 0 along y = 100 in 4 px pieces (w = 8); under hypha 1 on x = 18 (w = 10);
    // hypha 2 (w = 6) buds down from (28, 100), past the under tube, within the walls' reach
    const nodes: number[][] = [];
    for (let x = 0; x <= 48; x += 4) nodes.push([x, 100]);
    nodes.push([18, 80], [18, 120], [28, 112]);
    const segs = [
      [13, 14, 1, 10],
      [7, 15, 2, 6],
    ];
    for (let i = 0; i < 12; i++) segs.push([i, i + 1, 0, 8]);
    const g = graph(nodes, segs, [-1, -1, 6]);
    // hypha 0's piece 16 → 20 is index 6; its last piece holds the overlay
    g.crossOver.push(6);
    g.crossUnder.push(0);
    g.crossX.push(18);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    const holder = segs.length - 1;
    g.segOverlay[holder] = 0;
    // the over hypha's own strokes: its walls and its lumen style
    const walls = () =>
      JSON.stringify(
        draw(g, holder).strokes.filter(
          (k) => isWall(k.style) && k.op === 'source-over',
        ),
      );
    const before = walls();
    for (const w of [6, 9]) {
      g.segWidth[1] = w;
      open(g, lumenPts(g, 1, [20, 36, 100, 108]));
      expect(walls()).toBe(before);
    }
  });

  it("a bridge keeps a bud's mouth open at an oblique crossing", () => {
    // over hypha 0 along y = 100 in 4 px pieces (w = 8); under hypha 1 at 45° through (18, 100)
    // (w = 10); hypha 2 (w = 6) buds down (+y) from (8, 100), on the obtuse side, past the tube
    const nodes: number[][] = [];
    for (let x = 0; x <= 48; x += 4) nodes.push([x, 100]);
    nodes.push([-2, 80], [38, 120], [8, 112]);
    const segs = [
      [13, 14, 1, 10],
      [2, 15, 2, 6],
    ];
    for (let i = 0; i < 12; i++) segs.push([i, i + 1, 0, 8]);
    const g = graph(nodes, segs, [-1, -1, 3]);
    g.crossOver.push(6);
    g.crossUnder.push(0);
    g.crossX.push(18);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    const holder = segs.length - 1;
    g.segOverlay[holder] = 0;
    open(g, lumenPts(g, 1, [0, 16, 100, 108]));
  });

  it('a bridge keeps open the tube the over hypha runs into', () => {
    // over hypha 0 along y = 100 (w = 8) runs into hypha 2 (w = 10) on x = 29, split at
    // (29, 100); its bridge over hypha 1 on x = 17 (w = 10) reaches 17 ± 8.6, its caps past 29 − 5.3
    const nodes: number[][] = [];
    for (let x = 0; x <= 24; x += 8) nodes.push([x, 100]);
    nodes.push([29, 100], [17, 80], [17, 120], [29, 60], [29, 140]);
    const segs = [
      [5, 6, 1, 10],
      [7, 4, 2, 10],
      [4, 8, 2, 10],
    ];
    for (let i = 0; i < 4; i++) segs.push([i, i + 1, 0, 8]);
    const g = graph(nodes, segs, [-1, -1, -1]);
    g.segFusion[6] = 0;
    g.fusionNode.push(4);
    g.crossOver.push(5);
    g.crossUnder.push(0);
    g.crossX.push(17);
    g.crossY.push(100);
    g.crossKey.push(0);
    g.overlayNext.push(-1);
    g.segOverlay[6] = 0;
    const box = [20, 38, 90, 110];
    open(g, [...lumenPts(g, 1, box), ...lumenPts(g, 2, box)]);
  });

  it("a bridge's walls leave the parent's lumen at the over hypha's start", () => {
    // parent hypha 0 along y = 100 in 4 px pieces (w = 10); bud hypha 1 from its node (40, 100)
    // at `deg` in 4 px pieces (w = 10); hypha 2 (w = 6) crosses under it 22 px out at 17°, so the
    // walk reaches the bud's start
    for (const deg of [90, 135]) {
      const k = (deg * Math.PI) / 180;
      const d = [Math.cos(k), -Math.sin(k)];
      const e = [
        d[0] * Math.cos(0.3) - d[1] * Math.sin(0.3),
        d[0] * Math.sin(0.3) + d[1] * Math.cos(0.3),
      ];
      const c = [40 + 22 * d[0], 100 + 22 * d[1]];
      const nodes: number[][] = [];
      for (let x = 0; x <= 80; x += 4) nodes.push([x, 100]);
      nodes.push(
        [c[0] - 8 * e[0], c[1] - 8 * e[1]],
        [c[0] + 8 * e[0], c[1] + 8 * e[1]],
      );
      for (let i = 1; i <= 10; i++)
        nodes.push([40 + 4 * i * d[0], 100 + 4 * i * d[1]]);
      const segs: number[][] = [];
      for (let i = 0; i < 20; i++) segs.push([i, i + 1, 0, 10]);
      segs.push([21, 22, 2, 6]);
      for (let i = 22; i < 32; i++)
        segs.push([i === 22 ? 10 : i, i + 1, 1, 10]);
      const g = graph(nodes, segs, [-1, 9, -1]);
      // the bud's piece 26 (20–24 px out) over hypha 2, held by its last piece
      g.crossOver.push(26);
      g.crossUnder.push(20);
      g.crossX.push(c[0]);
      g.crossY.push(c[1]);
      g.crossKey.push(0);
      g.overlayNext.push(-1);
      g.segOverlay[30] = 0;
      // on the parent's lumen past the pieces that share the bud's start node: within the bud's
      // round wall cap there, or (at 135°) within its wall's corner
      const b = owOf(g, 21) - WALL / 2;
      const pt =
        deg === 90
          ? [35.3, 100.5]
          : [40 + 1.2 * d[0] + b * d[1], 100 + 1.2 * d[1] - b * d[0]];
      expect(pt[0]).toBeLessThan(36);
      expect(Math.hypot(pt[0] - 40, pt[1] - 100)).toBeGreaterThan(
        lumenOf(g, 9).hw,
      );
      const [top] = tops(g, [pt]);
      expect(isLumen(top?.style)).toBe(true);
    }
  });

  /**
   * Host U (hypha 0, w = 10) on x + y = 141 in 4 px steps through J = (38, 103); T (hypha 1,
   * w = 10) along y = 100 over U at (41, 100); F (hypha 2, w = 4) on x = 38 over T at (38, 100),
   * budding up from U at J or fusing down into it there, inside T's tube. U's piece 3 ends at J
   * and crosses nothing.
   */
  const mouthUnder = (bud: boolean) => {
    const nodes: number[][] = [];
    for (let x = 22; x <= 62; x += 4) nodes.push([x, 141 - x]);
    for (let x = 0; x <= 80; x += 8) nodes.push([x, 100]);
    if (bud) for (let y = 99; y >= 63; y -= 4) nodes.push([38, y]);
    else for (let y = 62; y <= 102; y += 4) nodes.push([38, y]);
    const segs: number[][] = [];
    for (let i = 0; i < 10; i++) segs.push([i, i + 1, 0, 10]);
    for (let i = 11; i < 21; i++) segs.push([i, i + 1, 1, 10]);
    // a bud starts at J (node 4); a fusion ends there
    if (bud) segs.push([4, 22, 2, 4]);
    for (let i = 22; i < (bud ? 31 : 32); i++) segs.push([i, i + 1, 2, 4]);
    if (!bud) segs.push([32, 4, 2, 4]);
    // F's piece over T: its first ((38, 103) → (38, 99)), or (38, 98) → (38, 102)
    const over = bud ? 20 : 29;
    const g = Object.assign(graph(nodes, segs, [-1, -1, bud ? 3 : -1]), {
      segCross: [] as number[],
      crossNext: [-1, -1],
      crossSeg: [15, over],
    });
    g.segCross = g.segA.map(() => -1);
    if (!bud) {
      g.segFusion[30] = 0;
      g.fusionNode.push(4);
    }
    // crossing 0: T's piece 15 (40–48) over U's piece 4 (J → (42, 99)), held by T's last piece;
    // crossing 1: F over T's piece 14, held by F's last piece
    for (const [o, u, x, holder] of [
      [15, 4, 41, 19],
      [over, 14, 38, segs.length - 1],
    ]) {
      const c = g.crossOver.length;
      g.crossOver.push(o);
      g.crossUnder.push(u);
      g.crossX.push(x);
      g.crossY.push(100);
      g.crossKey.push(c);
      g.overlayNext.push(-1);
      g.segOverlay[holder] = c;
      g.segCross[u] = c;
    }
    return g;
  };

  it("a bridge leaves a tube's wall on a parent or host that lies under it near the mouth", () => {
    for (const bud of [true, false]) {
      const g = mouthUnder(bud);
      // T's lower wall where it lies over U, left of F's tube, inside U's piece 3's lumen
      const y = 100 + owOf(g, 14) - WALL / 2;
      const pts = [32.5, 33.5, 34.5, 35.2].map((x) => [x, y]);
      for (const [x] of pts) expect(toSeg(g, 3, x, y)).toBeLessThan(4);
      for (const top of tops(g, pts)) expect(isWall(top?.style)).toBe(true);
      // F's end at J, with no lumen of U there, shows no solid wall cap past J: a bud's start
      // is flat, a fusion closes like a dead end
      for (const top of tops(g, [
        [38, 103.6],
        [37.4, 103.3],
      ]))
        expect(isLumen(top?.style)).toBe(true);
    }
  });

  it('the bridge covers the bottom tube, also after a later split of it', () => {
    // under hypha 0 on x = 20 (w = 10); over hypha 1 along y = 100 in 8 px pieces (w = 8)
    const nodes = [
      [20, 80],
      [20, 120],
    ];
    for (let x = 0; x <= 64; x += 8) nodes.push([x, 100]);
    nodes.push([20, 90]);
    const top = [];
    for (let i = 2; i < 10; i++) top.push([i, i + 1, 1, 8]);
    const whole = graph(nodes, [[0, 1, 0, 10], ...top], [-1, -1]);
    // split at (20, 90): the tail (20, 90) → (20, 120) is the newest piece, holding the crossing
    const split = graph(
      nodes,
      [[0, 11, 0, 10], ...top, [11, 1, 0, 10]],
      [-1, -1],
    );
    split.segPos[9] = 40;
    const bridges: string[] = [];
    for (const [g, under, holder] of [
      [whole, 0, 8],
      [split, 9, 9],
    ] as const) {
      g.crossOver.push(3);
      g.crossUnder.push(under);
      g.crossX.push(20);
      g.crossY.push(100);
      g.crossKey.push(0);
      g.overlayNext.push(-1);
      g.segOverlay[holder] = 0;
      const ow = owOf(g, 3);
      const pts = [[20, 100]];
      for (const side of [1, -1])
        for (const x of [15.5, 20, 24.5])
          pts.push([x, 100 + side * (ow - 0.3)]);
      const [lumen, ...walls] = tops(g, pts);
      expect(lumen?.style).toBe(lumenOf(g, 3).style);
      for (const w of walls) expect(isWall(w?.style)).toBe(true);
      // what the holder's bridge draws, and where
      const k = draw(g, holder).strokes.slice(2);
      bridges.push(
        JSON.stringify(
          k.map((q) => [q.style, q.width, q.cap, q.pts]),
          (_, v) => (typeof v === 'number' ? Number(v.toFixed(9)) : v),
        ),
      );
    }
    expect(bridges[0].length).toBeGreaterThan(2);
    expect(bridges[1]).toBe(bridges[0]);
  });

  it('a later bridge of a hypha leaves the tube it went under on top', () => {
    // older tubes A (x = 20) and B (x = 30), w = 10; hypha 2 along y = 100 in 8 px pieces (w = 8)
    // goes under A, then over B: B's bridge reaches back over A's crossing
    const nodes = [
      [20, 60],
      [20, 140],
      [30, 60],
      [30, 140],
    ];
    for (let x = 0; x <= 64; x += 8) nodes.push([x, 100]);
    const top = [];
    for (let i = 4; i < 12; i++) top.push([i, i + 1, 2, 8]);
    const g = Object.assign(
      graph(nodes, [[0, 1, 0, 10], [2, 3, 1, 10], ...top], [-1, -1, -1]),
      { segCross: [] as number[], crossNext: [-1, -1], crossSeg: [4, 5] },
    );
    g.segCross = g.segA.map(() => -1);
    // crossing 0: A over piece 4 (16–24), held by piece 6; crossing 1: piece 5 (24–32) over B, by 7
    for (const [o, u, x, holder] of [
      [0, 4, 20, 6],
      [5, 1, 30, 7],
    ]) {
      const c = g.crossOver.length;
      g.crossOver.push(o);
      g.crossUnder.push(u);
      g.crossX.push(x);
      g.crossY.push(100);
      g.crossKey.push(c);
      g.overlayNext.push(-1);
      g.segOverlay[holder] = c;
      g.segCross[u] = c;
    }
    const r = recorder();
    drawHyphae(r.ctx, recorder().ctx, g as G, 0, g.segA.length, palette, 1);
    // the top stroke's direction: vertical is A or B, horizontal is hypha 2
    const vertical = (x: number) => {
      const k = r.strokes
        .filter((k) => k.op === 'source-over' && covers(k, x, 100))
        .at(-1);
      return k?.pts[0][0] === k?.pts.at(-1)?.[0];
    };
    expect(vertical(23)).toBe(true);
    expect(vertical(30)).toBe(false);
  });

  it('a bridge reaching over a crossing its hypha goes under leaves that tube on top, also after a repaint', () => {
    // older tubes A (x = 20) and B (x = 34), w = 10; hypha 2 along y = 100 in 8 px pieces (w = 8)
    // goes under A, then over B: the wall cap and fringe of B's bridge reach back into A
    const nodes = [
      [20, 60],
      [20, 140],
      [34, 60],
      [34, 140],
    ];
    for (let x = 0; x <= 64; x += 8) nodes.push([x, 100]);
    const top = [];
    for (let i = 4; i < 12; i++) top.push([i, i + 1, 2, 8]);
    const segs = [[0, 1, 0, 10], [2, 3, 1, 10], ...top];
    const g = Object.assign(graph(nodes, segs, [-1, -1, -1]), {
      segCross: [] as number[],
      crossNext: [-1, -1],
      crossSeg: [4, 6],
      segDeath: segs.map(() => -1),
      query: (
        _x0: number,
        _y0: number,
        _x1: number,
        _y1: number,
        out: number[],
      ) => {
        segs.forEach((_, s) => {
          out[s] = s;
        });
        return segs.length;
      },
    });
    g.segCross = g.segA.map(() => -1);
    for (const [o, u, x, holder] of [
      [0, 4, 20, 6],
      [6, 1, 34, 8],
    ]) {
      const c = g.crossOver.length;
      g.crossOver.push(o);
      g.crossUnder.push(u);
      g.crossX.push(x);
      g.crossY.push(100);
      g.crossKey.push(c);
      g.overlayNext.push(-1);
      g.segOverlay[holder] = c;
      g.segCross[u] = c;
    }
    const gg = g as unknown as G;
    const pts: number[][] = [];
    for (let x = 14; x <= 42; x += 0.25)
      for (const y of [96.5, 100, 103.5]) pts.push([x, y]);
    const full = ordered();
    drawHyphae(full.ctx, recorder().ctx, gg, 0, segs.length, palette, 1);
    // a width repaint of B, its clip clear of A's crossing
    const inc = ordered();
    drawHyphae(inc.ctx, recorder().ctx, gg, 0, segs.length, palette, 1);
    const clip = [34, 60, 34, 140, 9];
    inc.clear(clip);
    inc.clipped = clip;
    repaint(inc.ctx, recorder().ctx, gg, clip, segs.length, palette, 1, []);
    inc.clipped = undefined;
    const a = showing(inc, pts);
    expect(a).toEqual(showing(full, pts));
    // over A's lumen, A (vertical) shows
    for (const x of [20, 22.5, 23.5]) {
      const i = pts.findIndex(([px, py]) => px === x && py === 100);
      expect(Number(a[i]?.dir)).toBeCloseTo(Math.PI / 2, 6);
    }
  });

  type Stroke = ReturnType<typeof recorder>['strokes'][number];
  type Fill = ReturnType<typeof recorder>['fills'][number];
  type Ev = { k?: Stroke; f?: Fill; clear?: number[]; within?: number[] };
  /**
   * A recorder that also logs its strokes, fills and clip clears as one sequence; ops drawn
   * while `clipped` is set paint only inside that clip.
   */
  const ordered = () => {
    const r = recorder();
    const events: Ev[] = [];
    const self = {
      clipped: undefined as number[] | undefined,
      events,
      ctx: r.ctx,
      clear: (clip: number[]) => events.push({ clear: clip }),
    };
    self.ctx = new Proxy(r.ctx as unknown as Record<string, unknown>, {
      get: (t, k: string) => {
        const v = Reflect.get(t, k);
        if (k !== 'stroke' && k !== 'fill') return v;
        return () => {
          (v as () => void)();
          events.push(
            k === 'stroke'
              ? { k: r.strokes[r.strokes.length - 1], within: self.clipped }
              : { f: r.fills[r.fills.length - 1], within: self.clipped },
          );
        };
      },
      set: (t, k: string, v) => Reflect.set(t, k, v),
    }) as unknown as CanvasRenderingContext2D;
    return self;
  };
  const inPoly = (pts: number[][], x: number, y: number) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i];
      const [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside;
  };
  /** True if (x, y) lies in one of a clip's capsules [ax, ay, bx, by, r]. */
  const inClip = (clip: number[], x: number, y: number) => {
    for (let i = 0; i < clip.length; i += 5) {
      const [ax, ay, bx, by, r] = clip.slice(i, i + 5);
      const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = l2
        ? Math.max(
            0,
            Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2),
          )
        : 0;
      if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= r)
        return true;
    }
    return false;
  };
  /**
   * What shows at each point after the log: the last source-over stroke or fill painting it
   * since a clear covering it, as style, width and direction. One pass, samples on a grid.
   */
  const showing = (r: ReturnType<typeof ordered>, pts: number[][]) => {
    const CS = 16;
    const cells = new Map<string, number[]>();
    pts.forEach(([x, y], i) => {
      const key = `${Math.floor(x / CS)},${Math.floor(y / CS)}`;
      cells.set(key, [...(cells.get(key) ?? []), i]);
    });
    const tops: ({ style: unknown; width: string; dir: string } | undefined)[] =
      pts.map(() => undefined);
    for (const e of r.events) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      const grow = (x: number, y: number, m: number) => {
        x0 = Math.min(x0, x - m);
        y0 = Math.min(y0, y - m);
        x1 = Math.max(x1, x + m);
        y1 = Math.max(y1, y + m);
      };
      if (e.clear)
        for (let i = 0; i < e.clear.length; i += 5) {
          grow(e.clear[i], e.clear[i + 1], e.clear[i + 4]);
          grow(e.clear[i + 2], e.clear[i + 3], e.clear[i + 4]);
        }
      else {
        const op = (e.k ?? e.f) as Fill;
        if (op.op !== 'source-over') continue;
        const m = e.k ? (e.k.width as number) / 2 : 0;
        for (const [x, y] of op.pts) grow(x, y, m);
      }
      for (let cx = Math.floor(x0 / CS); cx <= Math.floor(x1 / CS); cx++)
        for (let cy = Math.floor(y0 / CS); cy <= Math.floor(y1 / CS); cy++)
          for (const i of cells.get(`${cx},${cy}`) ?? []) {
            const [x, y] = pts[i];
            if (e.clear) {
              if (inClip(e.clear, x, y)) tops[i] = undefined;
              continue;
            }
            if (e.within && !inClip(e.within, x, y)) continue;
            if (
              e.k
                ? covers(e.k, x, y)
                : inClips((e.f as Fill).clips, x, y) &&
                  inPoly((e.f as Fill).pts, x, y)
            ) {
              const p = (e.k ?? (e.f as Fill)).pts;
              const [a, b] = [p[0], p[p.length - 1]];
              tops[i] = {
                style: (e.k ?? (e.f as Fill)).style,
                width: e.k ? (e.k.width as number).toFixed(6) : 'fill',
                dir: e.k
                  ? Math.atan2(b[1] - a[1], b[0] - a[0]).toFixed(6)
                  : 'fill',
              };
            }
          }
    }
    return tops;
  };

  it.each([0, 1])(
    'incremental equals full redraw at crossings, also past a fusion split (under %s)',
    (under) => {
      let moved = 0;
      let samples = 0;
      let along = 0;
      const big = { width: 1200, height: 800, fusion: 1, spread: 0.7 };
      // the small ones: a crossing made after a bridge once changed which mouths it opened
      for (const [seed, more] of [
        [1, big],
        [2, big],
        [3, big],
        [17, big],
        [6, {}],
        [8, {}],
      ] as const) {
        const p = { ...base, ...more, under };
        const g = createGrowth(p, createRandom(seed));
        const inc = ordered();
        const band = recorder().ctx;
        let drawn = 0;
        for (let i = 0; i < 60 * 300 && !g.done; i++) {
          g.step(1 / 60);
          // a width commit's repaint: clear its clip, redraw the segments round it in order
          for (const h of g.widened) {
            const clip = wclip(g, h);
            inc.clear(clip);
            inc.clipped = clip;
            for (const s of repainted(g, clip, drawn))
              drawHyphae(inc.ctx, band, g as G, s, s + 1, palette, 1);
            inc.clipped = undefined;
          }
          g.widened.length = 0;
          drawHyphae(inc.ctx, band, g as G, drawn, g.segA.length, palette, 1);
          drawn = g.segA.length;
        }
        const full = ordered();
        drawHyphae(full.ctx, band, g as G, 0, drawn, palette, 1);
        const pts: number[][] = [];
        const dirs: number[] = [];
        /** Sample indices at crossings whose under tube a later fusion split past them. */
        const splitAt: number[] = [];
        for (let c = 0; c < g.crossOver.length; c++) {
          const o = g.crossOver[c];
          const hu = g.segHypha[g.crossUnder[c]];
          for (let q = o + 1; q < g.segA.length; q++) {
            // an under crossing's under piece is newer than the over one anyway
            if (g.segHypha[q] !== hu || g.crossDown[c]) continue;
            const ax = g.nodeX[g.segA[q]];
            const ay = g.nodeY[g.segA[q]];
            const ex = g.nodeX[g.segB[q]] - ax;
            const ey = g.nodeY[g.segB[q]] - ay;
            const t =
              ((g.crossX[c] - ax) * ex + (g.crossY[c] - ay) * ey) /
              (ex * ex + ey * ey);
            const off =
              Math.abs((g.crossX[c] - ax) * ey - (g.crossY[c] - ay) * ex) /
              Math.hypot(ex, ey);
            if (t >= 0 && t <= 1 && off < 1e-6) {
              moved++;
              splitAt.push(pts.length);
            }
          }
          // an under crossing whose over tube a later fusion split: the over tail is the newer piece
          if (g.crossDown[c] && o > g.crossUnder[c]) {
            moved++;
            splitAt.push(pts.length);
          }
          const dx = g.nodeX[g.segB[o]] - g.nodeX[g.segA[o]];
          const dy = g.nodeY[g.segB[o]] - g.nodeY[g.segA[o]];
          const l = Math.hypot(dx, dy);
          // the crossing, and the over hypha's two walls there
          for (const off of [0, 0.45, -0.45]) {
            pts.push([
              g.crossX[c] - (dy / l) * off * g.segWidth[o],
              g.crossY[c] + (dx / l) * off * g.segWidth[o],
            ]);
            dirs.push(Math.atan2(dy, dx));
          }
        }
        const a = showing(inc, pts);
        expect(a).toEqual(showing(full, pts));
        // junction mouths near a crossing: along each tube at a junction node, out to past the
        // widest tube's wall there
        const mouths: number[][] = [];
        for (let node = 0; node < g.nodeX.length; node++) {
          const segs = g.nodeSegs[node].filter((q) => !(g.segDeath[q] >= 0));
          if (new Set(segs.map((q) => g.segHypha[q])).size < 2) continue;
          const x = g.nodeX[node];
          const y = g.nodeY[node];
          if (
            !g.crossX.some((cx, c) => Math.hypot(cx - x, g.crossY[c] - y) < 60)
          )
            continue;
          const r = Math.max(...segs.map((q) => g.segWidth[q])) / 2 + WALL;
          for (const q of segs) {
            const o = g.segA[q] === node ? g.segB[q] : g.segA[q];
            const l = Math.hypot(g.nodeX[o] - x, g.nodeY[o] - y) || 1;
            for (let f = 0.5; f <= 2; f += 0.25)
              mouths.push([
                x + ((g.nodeX[o] - x) / l) * r * f,
                y + ((g.nodeY[o] - y) / l) * r * f,
              ]);
          }
        }
        expect(showing(inc, mouths)).toEqual(showing(full, mouths));
        /** Whether a tube of a hypha other than crossing c's two covers (x, y). */
        const third = (c: number, x: number, y: number) =>
          g.segA.some((_, q) => {
            const hq = g.segHypha[q];
            if (
              g.segDeath[q] >= 0 ||
              hq === g.segHypha[g.crossOver[c]] ||
              hq === g.segHypha[g.crossUnder[c]]
            )
              return false;
            const ax = g.nodeX[g.segA[q]];
            const ay = g.nodeY[g.segA[q]];
            const ex = g.nodeX[g.segB[q]] - ax;
            const ey = g.nodeY[g.segB[q]] - ay;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey),
              ),
            );
            return (
              Math.hypot(x - ax - ex * t, y - ay - ey * t) <
              (g.segWidth[q] / 2) * 1.06 + WALL
            );
          });
        a.forEach((t, i) => {
          if (third(Math.floor(i / 3), pts[i][0], pts[i][1])) return;
          samples++;
          // near a joint the older neighbour's round-capped wall lies on top, as in own drawing
          if (t && Math.abs(Math.sin(Number(t.dir) - dirs[i])) < 0.05) along++;
        });
        // the split's newer tail never covers the bridge
        for (const i of splitAt)
          expect(Math.abs(Math.sin(Number(a[i]?.dir) - dirs[i]))).toBeLessThan(
            1e-4,
          );
      }
      expect(moved).toBeGreaterThan(0);
      // what shows at a crossing, clear of third tubes, is the over hypha (a few lie past a kink)
      expect(along / samples).toBeGreaterThan(0.95);
    },
  );

  it('a fusion wall runs to the host centre, behind the host lumen (R2)', () => {
    for (const deg of [40, 70, 90]) {
      const g = fusion(deg);
      const f = F(g);
      const walls = draw(g, f).strokes.filter((k) => isWall(k.style));
      expect(walls).toHaveLength(1);
      expect(walls[0].op).toBe('destination-over');
      expect(walls[0].pts).toEqual([
        [g.nodeX[g.segA[f]], g.nodeY[g.segA[f]]],
        [40, 100],
      ]);
    }
  });

  it('the lumen shade blends from the parent into a branch and into the host at a fusion (R4)', () => {
    const own = (key: number, pa: number) =>
      palette.lumenShades[
        Math.round((0.5 + 0.5 * noise1(key + 7919, pa / 18)) * 7)
      ];
    // keys where the branch's own shade at its start differs from the parent's
    let key = 1;
    while (own(key, 0) === own(0, 0)) key++;
    const g = yJunction(60, 8, [0, key]);
    expect(lumenOf(g, 3).style).toBe(lumenOf(g, 0).style);
    // by 3 w (w = 8) the branch has its own shade
    for (let s = 3; s < g.segA.length; s++) {
      const pa = g.segPos[s] - g.segLen[s];
      if (pa >= 24 - 1e-9) expect(lumenOf(g, s).style).toBe(own(key, pa));
    }
    let fk = 1;
    const f0 = fusion(70);
    const paF = f0.segPos[F(f0)] - f0.segLen[F(f0)];
    while (own(fk, paF) === lumenOf(f0, 1).style) fk++;
    const f = fusion(70, [0, fk]);
    expect(lumenOf(f, F(f)).style).toBe(lumenOf(f, 1).style);
  });

  it('repaint reaches the owner of a grazing crossing overlay', () => {
    // under hypha 0 on y = 0 (w = 10); hypha 1 crosses at sin 0.15, overlay ~80 px on (farthest)
    const c = Math.sqrt(1 - 0.15 ** 2);
    const at = (d: number) => [d * c, d * 0.15];
    const g = graph(
      [[-60, 0], [60, 0], at(-20), at(76), at(80)],
      [
        [0, 1, 0, 10],
        [2, 3, 1, 10],
        [3, 4, 1, 10],
      ],
      [-1, -1],
    ) as unknown as ReturnType<typeof run>;
    Object.assign(g, {
      crossOver: [1],
      crossUnder: [0],
      crossX: [0],
      crossY: [0],
      crossKey: [0],
      segOverlay: [-1, -1, 0],
      overlayNext: [-1],
      segDeath: [-1, -1, -1],
      query: (
        _x0: number,
        _y0: number,
        _x1: number,
        _y1: number,
        out: number[],
      ) => {
        out[0] = 0;
        out[1] = 1;
        out[2] = 2;
        return 3;
      },
    });
    // a death clip over the far end of the bridge, (w/2 + 2 wall + ow · cos)/0.3 + wall ≈ 41 px back
    const clip = [-40, 0, -40, 0, 1];
    const m = fakeCtx();
    repaint(m.ctx, fakeCtx().ctx, g, clip, 3, palette, 1, []);
    expect(
      m.strokes.some(
        (k) =>
          palette.wallLevels.includes(k.style as string) &&
          k.op === 'source-over',
      ),
    ).toBe(true);
  });

  it("repaint reaches the owner of a bridge through a put-back's widest span", () => {
    // all tubes 40 wide. Hypha 1 on y = 0 in 10 px pieces, over hypha 0 at x = 0 (c); hypha 2
    // over hypha 1 at (205, 0) at |sin| 0.3 (d, put back by c's bridge), with hypha 3 budding
    // from it there: d's span holds its reach floor and a junction lumen; c held by hypha 4
    const W = 40;
    const k = Math.asin(0.3);
    const nodes: number[][] = [];
    const segs: number[][] = [];
    const hyphaOf = (pts: number[][], h: number) => {
      const n0 = nodes.length;
      nodes.push(...pts);
      for (let i = 1; i < pts.length; i++)
        segs.push([n0 + i - 1, n0 + i, h, W]);
      return n0;
    };
    hyphaOf(
      [
        [0, -60],
        [0, 60],
      ],
      0,
    );
    const h1 = hyphaOf(
      Array.from({ length: 61 }, (_, i) => [-200 + 10 * i, 0]),
      1,
    );
    const t0 = hyphaOf(
      Array.from({ length: 41 }, (_, i) => [
        205 + (i - 20) * 10 * Math.cos(k),
        (i - 20) * 10 * Math.sin(k),
      ]),
      2,
    );
    const j0 = nodes.length;
    nodes.push([205, 30]);
    segs.push([t0 + 20, j0, 3, W]);
    hyphaOf(
      [
        [-400, 0],
        [-395, 0],
      ],
      4,
    );
    const g = graph(nodes, segs, [-1, -1, -1, 2, -1]);
    const seg = (a: number) => segs.findIndex((s) => s[0] === a);
    const holder = segs.length - 1;
    Object.assign(g, {
      crossOver: [seg(h1 + 20), seg(t0 + 20)],
      crossUnder: [0, seg(h1 + 40)],
      crossX: [0, 205],
      crossY: [0, 0],
      crossKey: [0, 1],
      crossSeg: [holder, holder],
      segCross: segs.map(() => -1),
      segDeath: segs.map(() => -1),
      overlayNext: [-1, -1],
      query: (
        _x0: number,
        _y0: number,
        _x1: number,
        _y1: number,
        out: number[],
      ) => {
        segs.forEach((_, s) => {
          out[s] = s;
        });
        return segs.length;
      },
    });
    g.segOverlay[holder] = 0;
    const gg = g as unknown as G;
    expect(putBackOf(gg, 0, holder, 1)).toEqual([1]);
    const across = (W / 2) * (1 + WOBBLE) + WALL + 1;
    const rc = bridgeSpan(gg, 0, WALL) + across;
    const rd = bridgeSpan(gg, 1, WALL) + across;
    // a clip d's span reaches, past c's own span and twice 4 w + 18
    const x = 205 + rd - 1;
    expect(x).toBeGreaterThan(rc + 2 * (4 * W + 18));
    const m = fakeCtx();
    repaint(
      m.ctx,
      fakeCtx().ctx,
      gg,
      [x, 0, x, 0, 0],
      segs.length,
      palette,
      1,
      [],
    );
    // only the holder's bridges draw walls source-over
    expect(
      m.strokes.some(
        (k) =>
          palette.wallLevels.includes(k.style as string) &&
          k.op === 'source-over',
      ),
    ).toBe(true);
  });

  it('bridgeSpan counts a neighbour that only a newer crossing covers', () => {
    // hypha 1 over hypha 0 at the origin (c); hypha 2, 80 wide, buds from hypha 1 at (20, 0);
    // hypha 3 goes over hypha 2 at (20, -25) (d), made after c's holder
    const nodes = [
      [0, -60],
      [0, 60],
      [-100, 0],
      [-50, 0],
      [0, 0],
      [20, 0],
      [100, 0],
      [20, -50],
      [-20, -25],
      [60, -25],
    ];
    const segs = [
      [0, 1, 0, 10],
      [2, 3, 1, 10],
      [3, 4, 1, 10],
      [4, 5, 1, 10],
      [5, 6, 1, 10],
      [5, 7, 2, 80],
      [8, 9, 3, 10],
    ];
    const g = Object.assign(graph(nodes, segs, [-1, -1, 3, -1]), {
      crossOver: [2, 6],
      crossUnder: [0, 5],
      crossX: [0, 20],
      crossY: [0, -25],
      crossKey: [0, 1],
      crossSeg: [3, 6],
      segCross: segs.map(() => -1),
      segDeath: segs.map(() => -1),
      overlayNext: [-1, -1],
      query: (
        _x0: number,
        _y0: number,
        _x1: number,
        _y1: number,
        out: number[],
      ) => {
        segs.forEach((_, s) => {
          out[s] = s;
        });
        return segs.length;
      },
    });
    g.segOverlay[3] = 0;
    g.segOverlay[6] = 1;
    const gg = g as unknown as G;
    drawHyphae(recorder().ctx, recorder().ctx, gg, 0, segs.length, palette, 1);
    const withD = bridgeSpan(gg, 0, WALL);
    // without d no crossing covers the neighbour
    Object.assign(g, { crossOver: [2], crossUnder: [0], crossSeg: [3] });
    g.segOverlay[6] = -1;
    drawHyphae(recorder().ctx, recorder().ctx, gg, 0, segs.length, palette, 1);
    const alone = bridgeSpan(gg, 0, WALL);
    expect(alone).toBeGreaterThan(40);
    expect(withD).toBe(alone);
  });
});

describe('death', () => {
  const big = { ...base, width: 1200, height: 800 };
  const leaf = (g: ReturnType<typeof run>) =>
    g.hyphaOrder.findIndex(
      (o, h) =>
        o >= 1 &&
        !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h),
    );
  /** A hypha of order >= 1 that fusion segment f (of another hypha) ends on. */
  const fusedInto = (g: ReturnType<typeof run>) => {
    for (let f = 0; f < g.segA.length; f++) {
      if (g.segFusion[f] < 0) continue;
      const x =
        g.segHypha[
          g.nodeSegs[g.segB[f]].find(
            (q) => g.segHypha[q] !== g.segHypha[f],
          ) as number
        ];
      if (g.hyphaOrder[x] >= 1) return { x, f };
    }
    throw new Error('no fusion into a branch');
  };
  const one = (g: ReturnType<typeof run>, s: number) => {
    const m = fakeCtx();
    const b = fakeCtx();
    drawHyphae(m.ctx, b.ctx, g, s, s + 1, palette, 1);
    return { m, b };
  };

  it('a full redraw skips dying segments', () => {
    const g = run(big, 4);
    g.kill([leaf(g), fusedInto(g).x]);
    const cohort = g.dying[0].segs;
    expect(cohort.length).toBeGreaterThan(0);
    const n = g.segA.length;
    expect(() =>
      drawHyphae(fakeCtx().ctx, fakeCtx().ctx, g, 0, n, palette, 1),
    ).not.toThrow();
    const shades = new Set<unknown>(palette.lumenShades);
    for (let s = 0; s < n; s++) {
      const { m, b } = one(g, s);
      if (cohort.includes(s)) {
        expect(m.strokes).toHaveLength(0);
        expect(b.strokes).toHaveLength(0);
      } else expect(m.strokes.some((k) => shades.has(k.style))).toBe(true);
    }
  });

  it('a dead end is capped after the fade', () => {
    const g = run(big, 4);
    const { x, f } = fusedInto(g);
    const prev = g.segHypha.findIndex(
      (k, s) => k === g.segHypha[f] && g.segB[s] === g.segA[f],
    );
    const atB = () =>
      one(g, prev).m.arcs.filter(
        (a) => a[0] === g.nodeX[g.segB[prev]] && a[1] === g.nodeY[g.segB[prev]],
      );
    g.kill([x]);
    g.time = g.segCapAt[prev];
    // the round wall cap closes it; the lumen ends in one half-disc, no ring
    expect(atB()).toHaveLength(1);
  });

  it('a dying fusion has no glow on the live layer', () => {
    const g = run(big, 4);
    const { x, f } = fusedInto(g);
    const i = g.segFusion[f];
    const n = g.fusionNode[i];
    const glows = [{}, {}, {}, {}] as CanvasImageSource[];
    const sprites = {
      ...createSprites(
        palette,
        1,
        () =>
          ({ getContext: () => fakeCtx().ctx }) as unknown as HTMLCanvasElement,
      ),
      glow: glows,
    };
    const none = { count: 0 } as ReturnType<typeof createTransport>;
    // glow centres at the fusion time of f
    const centres = () => {
      const c = fakeCtx();
      const t = g.fusionTime[i];
      drawLive(c.ctx, g, none, sprites, palette, 1200, 1000, 1, FIT, t);
      return c.images.map((a) => [
        (a[1] as number) + (a[3] as number) / 2,
        (a[2] as number) + (a[4] as number) / 2,
      ]);
    };
    const at = (pts: number[][]) =>
      pts.filter(
        ([px, py]) =>
          Math.abs(px - g.nodeX[n]) < 1e-9 && Math.abs(py - g.nodeY[n]) < 1e-9,
      ).length;
    expect(at(centres())).toBe(1);
    g.kill([x]);
    expect(at(centres())).toBe(0);
    for (let k = 0; k <= 7 * 60; k++) g.step(1 / 60); // past the fade: gone from nodeSegs
    expect(g.dying).toHaveLength(0);
    expect(at(centres())).toBe(0);
  });

  it('compaction does not change the drawn output', () => {
    const g = run(big, 4);
    g.kill([leaf(g)]);
    g.kill([fusedInto(g).x]);
    for (let k = 0; k <= 7 * 60; k++) g.step(1 / 60);
    const glows = [{}, {}, {}, {}] as CanvasImageSource[];
    /** Every call and property write, in order, on both contexts. */
    const record = () => {
      const log: string[] = [];
      const ctx = (name: string) => {
        const t: Record<string, unknown> = {};
        return new Proxy(t, {
          get: (_, k: string) =>
            k in t
              ? t[k]
              : (...a: unknown[]) => {
                  const args = a.map((v) =>
                    typeof v === 'object' ? glows.indexOf(v as never) : v,
                  );
                  log.push(`${name}.${k}(${args.join(',')})`);
                  return k.startsWith('create') ? { addColorStop() {} } : a;
                },
          set: (_, k: string, v) => {
            t[k] = v;
            log.push(`${name}.${k}=${String(v)}`);
            return true;
          },
        }) as unknown as CanvasRenderingContext2D;
      };
      drawHyphae(ctx('m'), ctx('b'), g, 0, g.segA.length, palette);
      return log;
    };
    const before = record();
    const n = g.segA.length;
    g.compactNow();
    expect(g.segA.length).toBeLessThan(n);
    expect(record()).toEqual(before);
  });
  /** Every call and property write, in order, on named contexts sharing one log. */
  const recorder = () => {
    const log: string[] = [];
    const ctx = (name: string) => {
      const t: Record<string, unknown> = {};
      return new Proxy(t, {
        get: (_, k: string) =>
          k in t
            ? t[k]
            : (...a: unknown[]) => {
                log.push(
                  `${name}.${k}(${a.map((v) => (typeof v === 'number' ? v.toFixed(7) : '')).join()})`,
                );
                return k.startsWith('create') ? { addColorStop() {} } : a;
              },
        set: (_, k: string, v) => {
          t[k] = v;
          log.push(`${name}.${k}=${String(v)}`);
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
    };
    return { log, m: ctx('m'), b: ctx('b') };
  };
  /** A grown network with one cohort (a leaf branch and a branch with a fusion into it) dying. */
  const dyingNet = () => {
    const g = run(big, 4);
    g.kill([leaf(g), fusedInto(g).x]);
    const cohort = g.dying[0].segs;
    const clip = deathClip(g, cohort, 1);
    const near = (limit: number) => repainted(g, clip, limit);
    return { g, cohort, clip, near };
  };

  it('drawSegs equals drawHyphae for a range', () => {
    const g = run(big, 4);
    const a = recorder();
    drawHyphae(a.m, a.b, g, 7, 90, palette, 1);
    const b = recorder();
    const ids = Array.from({ length: 83 }, (_, i) => 7 + i);
    drawSegs(b.m, b.b, g, ids, ids.length, palette, 1);
    expect(b.log.length).toBeGreaterThan(0);
    expect(b.log).toEqual(a.log);
  });

  it('repaint redraws the living segments near the cohort in order, under a clip', () => {
    const { g, cohort, clip, near } = dyingNet();
    // a limit inside the neighbourhood: the newer neighbours wait for the incremental draw
    const all = near(g.segA.length);
    const limit = all[all.length >> 1];
    const expected = near(limit);
    expect(expected.length).toBeGreaterThan(0);
    expect(near(g.segA.length).length).toBeGreaterThan(expected.length);
    expect(expected.some((s) => cohort.includes(s))).toBe(false);
    // the dying branch's first segment caps its wall on its living parent
    const parent = g.hyphaParentSeg[g.segHypha[cohort[0]]];
    expect(expected).toContain(parent);
    const r = recorder();
    repaint(r.m, r.b, g, clip, limit, palette, 1, []);
    const start = r.log.findIndex((l) => l.startsWith('b.clearRect')) + 1;
    // the repaint's own clips; bridges in the body clip too
    const head = r.log.slice(0, start);
    expect(head.filter((l) => l === 'm.clip()')).toHaveLength(1);
    expect(head.filter((l) => l === 'b.clip()')).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith('m.clearRect'))).toHaveLength(1);
    expect(r.log.filter((l) => l.startsWith('b.clearRect'))).toHaveLength(1);
    const body = r.log.slice(start);
    expect(body.slice(-2)).toEqual(['m.restore()', 'b.restore()']);
    const want = recorder();
    drawSegs(want.m, want.b, g, expected, expected.length, palette, 1);
    expect(body.slice(0, -2)).toEqual(want.log);
  });

  it('repaint then the rest equals a full redraw of the living graph', () => {
    const { g, clip, near } = dyingNet();
    const n = g.segA.length;
    const all = near(n);
    const limit = all[all.length >> 1];
    // per segment: a full redraw's calls, and the repaint's
    const per = (
      draw: (m: CanvasRenderingContext2D, b: CanvasRenderingContext2D) => void,
    ) => {
      const r = recorder();
      draw(r.m, r.b);
      return r.log;
    };
    const touched = near(limit);
    const rep = per((m, b) => repaint(m, b, g, clip, limit, palette, 1, []));
    const start = rep.findIndex((l) => l.startsWith('b.clearRect')) + 1;
    const full: string[] = [];
    for (const s of touched)
      full.push(...per((m, b) => drawHyphae(m, b, g, s, s + 1, palette, 1)));
    expect(rep.slice(start, -2)).toEqual(full);
    // the rest, incremental, as the full redraw draws it
    const rest = per((m, b) => drawHyphae(m, b, g, limit, n, palette, 1));
    const fullRest: string[] = [];
    for (let s = limit; s < n; s++)
      fullRest.push(
        ...per((m, b) => drawHyphae(m, b, g, s, s + 1, palette, 1)),
      );
    expect(rest).toEqual(fullRest);
  });
});

describe('thickening', () => {
  type Op = { key: string; pts: number[][] };
  /**
   * The drawing of segment s as ops (each stroke, fill and image with the state it uses), each
   * with its points and their reach: half the line width for a stroke, the radius for an image.
   */
  const ops = (g: ReturnType<typeof run>, s: number) => {
    const list: Op[] = [];
    const ctx = (name: string) => {
      const st: Record<string, unknown> = {};
      let pts: number[][] = [];
      const add = (kind: string, reach: number, p: number[][]) =>
        list.push({
          key: `${name}.${kind} ${JSON.stringify(st)} ${p.map((q) => q.map((v) => v.toFixed(6))).join(' ')}`,
          pts: p.map(([x, y]) => [x, y, reach]),
        });
      return new Proxy(st, {
        get:
          (_, k: string) =>
          (...a: number[]) => {
            if (k === 'beginPath') pts = [];
            if (k === 'moveTo' || k === 'lineTo') pts.push([a[0], a[1]]);
            if (k === 'arc') {
              let sw = a[4] - a[3];
              if (!a[5] && sw < 0) sw += 2 * Math.PI;
              if (a[5] && sw > 0) sw -= 2 * Math.PI;
              for (let i = 0; i <= 32; i++) {
                const an = a[3] + (sw * i) / 32;
                pts.push([
                  a[0] + a[2] * Math.cos(an),
                  a[1] + a[2] * Math.sin(an),
                ]);
              }
            }
            if (k === 'stroke')
              add('stroke', (st.lineWidth as number) / 2, pts);
            if (k === 'fill') add('fill', 0, pts);
            if (k === 'drawImage')
              add('image', a[3] / 2, [[a[1] + a[3] / 2, a[2] + a[4] / 2]]);
          },
        set: (_, k: string, v) => {
          st[k] = v;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
    };
    drawHyphae(ctx('m'), ctx('b'), g, s, s + 1, palette, 1);
    return list;
  };
  /** Ops in one list but not the other (as multisets, by key). */
  const diff = (a: Op[], b: Op[]) => {
    const count = new Map<string, number>();
    for (const op of a) count.set(op.key, (count.get(op.key) ?? 0) + 1);
    for (const op of b) count.set(op.key, (count.get(op.key) ?? 0) - 1);
    return [...a, ...b].filter((op) => count.get(op.key) !== 0);
  };
  /** True if (x, y) with its reach lies inside one of the clip's capsules. */
  const inside = (clip: number[], x: number, y: number, reach: number) => {
    for (let i = 0; i < clip.length; i += 5) {
      const [ax, ay, bx, by, r] = clip.slice(i, i + 5);
      const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t =
        l2 > 0
          ? Math.max(
              0,
              Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2),
            )
          : 0;
      if (
        Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) + reach <=
        r + 1e-6
      )
        return true;
    }
    return false;
  };

  it("a width commit's repaint covers every change and redraws every changed segment", () => {
    const g = run({ ...base, width: 1200, height: 800 }, 4);
    const n = g.segA.length;
    let before = g.segA.map((_, s) => ops(g, s));
    let events = 0;
    let own = 0;
    let other = 0;
    for (let k = 0; k < 60 * 60 && events < 16; k++) {
      g.widened.length = 0;
      g.step(1 / 60);
      if (!g.widened.length) continue;
      events++;
      expect(g.segA.length).toBe(n); // grown, renewal 0: nothing new
      // the queued hyphae, as the renderer repaints them one per frame
      const clip = g.widened.flatMap((h) => wclip(g, h));
      const redrawn = new Set(repainted(g, clip, n));
      const after = g.segA.map((_, s) => ops(g, s));
      for (let s = 0; s < n; s++) {
        const d = diff(before[s], after[s]);
        if (!d.length) continue;
        if (g.widened.includes(g.segHypha[s])) own++;
        else other++;
        for (const op of d)
          for (const [x, y, reach] of op.pts)
            expect(
              inside(clip, x, y, reach),
              `segment ${s}: ${op.key.slice(0, 60)}`,
            ).toBe(true);
        expect(redrawn.has(s), `segment ${s} redrawn`).toBe(true);
      }
      before = after;
    }
    expect(events).toBe(16);
    expect(own).toBeGreaterThan(0);
    // crossing overlays of other hyphae read the width too
    expect(other).toBeGreaterThan(0);
  });

  it("the width repaint reuses its scratch: no Set, Map or typed array per call, the clip in the caller's array", () => {
    const g = run({ ...base, width: 1200, height: 800 }, 4);
    const noop = () => {};
    const plain = {} as Record<string, unknown>;
    for (const k of [
      'save',
      'restore',
      'beginPath',
      'moveTo',
      'lineTo',
      'closePath',
      'arc',
      'clip',
      'clearRect',
      'stroke',
      'fill',
      'drawImage',
    ])
      plain[k] = noop;
    const c = plain as unknown as CanvasRenderingContext2D;
    const hs = g.hyphaOrder.flatMap((o, h) => (o >= 1 ? [h] : []));
    const clip: number[] = [];
    const out: number[] = [];
    const all = () => {
      for (const h of hs) {
        const n = widthClip(g, h, 1, clip);
        repaint(c, c, g, clip, g.segA.length, palette, 1, out, n);
      }
    };
    all(); // grows the scratch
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
    for (const C of [Set, Map, Uint8Array, Int32Array, Float64Array])
      vi.stubGlobal(C.name, count(C));
    try {
      all();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(made).toBe(0);
  });

  it('the width repaint never truncates its scratch arrays: a shrinking length write drops the backing store', () => {
    const g = run({ ...base, width: 1200, height: 800 }, 4);
    const noop = () => {};
    const c = new Proxy({} as Record<string, unknown>, {
      get: () => noop,
    }) as unknown as CanvasRenderingContext2D;
    const shrinks: string[] = [];
    const watch = (name: string) =>
      new Proxy([] as number[], {
        set(t, k, v) {
          if (k === 'length' && v < t.length)
            shrinks.push(`${name} ${t.length}->${v}`);
          return Reflect.set(t, k, v);
        },
      });
    const clip = watch('clip');
    const out = watch('out');
    for (const h of g.hyphaOrder.flatMap((o, h) => (o >= 1 ? [h] : []))) {
      const n = widthClip(g, h, 1, clip);
      repaint(c, c, g, clip, g.segA.length, palette, 1, out, n);
    }
    expect(shrinks.slice(0, 3)).toEqual([]);
  });

  it("repaint's reach bounds hold: own drawing within 3 w + 14 of the box, bridges within 4 w + 18 of the crossing or one it puts back", () => {
    for (const seed of [1, 2]) {
      const g = run({ ...base, width: 1200, height: 800, fusion: 1 }, seed);
      const mw = Math.max(...g.segWidth);
      let own = 0;
      let ovl = 0;
      for (let s = 0; s < g.segA.length; s++) {
        const xs = [g.nodeX[g.segA[s]], g.nodeX[g.segB[s]]];
        const ys = [g.nodeY[g.segA[s]], g.nodeY[g.segB[s]]];
        // the bridges: every main stroke after the segment's own wall and lumen
        const cs: number[] = [];
        for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c])
          cs.push(c, ...putBackOf(g, c, s, 1));
        let strokes = 0;
        for (const op of ops(g, s)) {
          const over = op.key.startsWith('m.stroke') && ++strokes > 2;
          for (const [x, y, reach] of op.pts) {
            if (over) {
              const d = Math.min(
                ...cs.map((c) => Math.hypot(x - g.crossX[c], y - g.crossY[c])),
              );
              ovl = Math.max(ovl, (d + reach - 18) / mw);
            } else {
              const dx = Math.max(Math.min(...xs) - x, 0, x - Math.max(...xs));
              const dy = Math.max(Math.min(...ys) - y, 0, y - Math.max(...ys));
              own = Math.max(own, (Math.hypot(dx, dy) + reach - 14) / mw);
            }
          }
        }
      }
      expect(own).toBeLessThanOrEqual(3);
      expect(ovl).toBeLessThanOrEqual(4);
      expect(ovl).toBeGreaterThan(0);
    }
  });
});

describe('flash', () => {
  const glows = [{}, {}, {}, {}] as CanvasImageSource[];
  const sprites = {
    ...createSprites(
      palette,
      1,
      () =>
        ({ getContext: () => fakeCtx().ctx }) as unknown as HTMLCanvasElement,
    ),
    glow: glows,
  };
  const none = { count: 0 } as ReturnType<typeof createTransport>;
  const live = (
    g: Growth,
    mod?: Modulation,
    w = 1200,
    h = 800,
    view?: View,
  ) => {
    const f = fakeCtx();
    drawLive(f.ctx, g, none, sprites, palette, w, h, 1, view, g.time, mod);
    return f;
  };
  /**
   * Segments 0, 1 living, 2 dead. Fusions: 0 spent and living, 1 spent on the dead segment,
   * 2 fresh and living. Crossings: 0 living, 1 dead, 2 living but out of view. Hyphae 1 and 2
   * are branches on segment 0 (segments 1 and 2 are their first segments); 2 is dead.
   */
  const hand = () =>
    ({
      time: 0,
      tips: [],
      segWidth: [4, 10, 4],
      segDeath: [-1, -1, 5],
      segA: [0, 1, 0],
      segHypha: [0, 1, 2],
      segPos: [0, 5, 5],
      segLen: [5, 5, 5],
      hyphaParentSeg: [-1, 0, 0],
      hyphaKey: [20, 21, 22],
      nodeX: [50, 70, 90],
      nodeY: [60, 60, 60],
      fusionKey: [3, 4, 5],
      fusionTime: [-100, -100, 0],
      fusionSeg: [0, 2, 1],
      fusionNode: [0, 1, 2],
      fusionWidth: [6, 6, 6],
      crossOver: [0, 2, 1],
      crossUnder: [1, 1, 0],
      crossX: [200, 300, -500],
      crossY: [100, 100, 100],
      crossKey: [11, 12, 13],
    }) as unknown as Growth;
  const keyed = (key: number, a: number) => a * (0.6 + 0.4 * hash01(key, 3));
  /** A grown network; the view holds all of it (it reaches past the growth box). */
  const grown = () => run({ ...base, width: 1200, height: 800 }, 4);
  const whole = (g: Growth, mod: Modulation) =>
    live(g, mod, 1e5, 1e5, { zoom: 1, ox: 1e4, oy: 1e4 });
  type Junction = { key: number; kind: number; x: number; y: number };
  /** The living fusions (kind 0), branch points (1) and crossings (2). */
  const junctions = (g: Growth) => {
    const alive = (s: number) => !(g.segDeath[s] >= 0);
    const out: Junction[] = [];
    g.fusionSeg.forEach((s, i) => {
      const n = g.fusionNode[i];
      if (alive(s))
        out.push({
          key: g.fusionKey[i],
          kind: 0,
          x: g.nodeX[n],
          y: g.nodeY[n],
        });
    });
    g.segA.forEach((n, s) => {
      const h = g.segHypha[s];
      if (
        g.hyphaParentSeg[h] >= 0 &&
        Math.abs(g.segPos[s] - g.segLen[s]) < 1e-6 &&
        alive(s)
      )
        out.push({ key: g.hyphaKey[h], kind: 1, x: g.nodeX[n], y: g.nodeY[n] });
    });
    g.crossOver.forEach((o, c) => {
      if (alive(o) && alive(g.crossUnder[c]))
        out.push({
          key: g.crossKey[c],
          kind: 2,
          x: g.crossX[c],
          y: g.crossY[c],
        });
    });
    return out;
  };
  /** Glow centres (world px), sorted, to compare as sets. */
  const centres = (f: ReturnType<typeof fakeCtx>) =>
    f.images
      .map(
        (a) =>
          `${((a[1] as number) + (a[3] as number) / 2).toFixed(3)},${((a[2] as number) + (a[4] as number) / 2).toFixed(3)}`,
      )
      .sort();
  const at = (js: Junction[]) =>
    js.map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`).sort();
  /** A leaf side branch with a crossing on it. */
  const leafWithCrossing = (g: Growth) => {
    const parent = (h: number) =>
      g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h);
    return g.crossOver
      .map((o) => g.segHypha[o])
      .find((h) => g.hyphaOrder[h] >= 1 && !parent(h)) as number;
  };

  it('flash lights living fusions, branch points and crossings', () => {
    const f = live(hand(), modOf({}, 1, [], [[0.5, 1, 9]]));
    // fusion 0 at the flash, fresh fusion 2 at its own full glow (once), branch hypha 1 at
    // node 1 (dead hypha 2 skipped), crossing 0 (dead 1 and out-of-view 2 skipped)
    const at = [
      [50, 60],
      [90, 60],
      [70, 60],
      [200, 100],
    ];
    expect(f.images.map((a) => [a[1], a[2]])).toEqual(
      at.map(([x, y], i) => [
        x - (f.images[i][3] as number) / 2,
        y - (f.images[i][3] as number) / 2,
      ]),
    );
    [
      [3, 0.5],
      [5, 1],
      [21, 0.5],
      [11, 0.5],
    ].forEach(([k, a], i) => {
      expect(f.alphas[i]).toBeCloseTo(keyed(k, a), 9);
    });
    for (const a of f.images) expect(glows).toContain(a[0]);
  });

  it('flash lights the living on a grown network, before and after compactNow', () => {
    const g = grown();
    const all = () => whole(g, modOf({}, 1, [], [[1, 1, 9]])).images.length;
    g.kill([leafWithCrossing(g)]);
    const alive = (s: number) => !(g.segDeath[s] >= 0);
    const living = () => junctions(g).length;
    const before = living();
    expect(g.crossOver.length).toBeGreaterThan(0);
    expect(g.fusionSeg.filter(alive).length).toBeLessThan(before);
    expect(all()).toBe(before);
    g.time += FADE_S;
    g.compactNow();
    expect(all()).toBe(living());
  });

  it('a flash lights only its pick, before and after compactNow', () => {
    const g = grown();
    g.time = (g.fusionTime.at(-1) as number) + 40; // every fusion's own glow is spent
    const mod = modOf({}, 1, [], [[1, 0.27, 5]]);
    const check = () => {
      const all = junctions(g);
      const pick = all.filter((j) => hash01(j.key, 5 + j.kind) < 0.27);
      expect(pick.length).toBeGreaterThan(0);
      expect(pick.length).toBeLessThan(all.length);
      expect(centres(whole(g, mod))).toEqual(at(pick));
    };
    check();
    const before = junctions(g).length;
    g.kill([leafWithCrossing(g)]);
    g.time += FADE_S;
    g.compactNow();
    expect(junctions(g).length).toBeLessThan(before);
    check();
  });

  it('overlapping flash hits light the union at the brighter', () => {
    const two = live(
      hand(),
      modOf(
        {},
        1,
        [],
        [
          [0.3, 1, 1],
          [0.5, 1, 2],
        ],
      ),
    );
    const one = live(hand(), modOf({}, 1, [], [[0.5, 1, 9]]));
    expect(two.images).toEqual(one.images);
    expect(two.alphas).toEqual(one.alphas);
    // partial picks: the union lights
    const g = grown();
    g.time = (g.fusionTime.at(-1) as number) + 40;
    const all = junctions(g);
    const inA = (j: Junction) => hash01(j.key, 100 + j.kind) < 0.27;
    const inB = (j: Junction) => hash01(j.key, 200 + j.kind) < 0.27;
    expect(all.some((j) => inA(j) && !inB(j))).toBe(true);
    expect(all.some((j) => inB(j) && !inA(j))).toBe(true);
    const f = whole(
      g,
      modOf(
        {},
        1,
        [],
        [
          [0.3, 0.27, 100],
          [0.5, 0.27, 200],
        ],
      ),
    );
    expect(centres(f)).toEqual(at(all.filter((j) => inA(j) || inB(j))));
  });

  it('a flash that picks no junction lights exactly one; nothing to light draws nothing', () => {
    const g = grown();
    g.time = (g.fusionTime.at(-1) as number) + 40;
    const h = (j: Junction) => hash01(j.key, 5 + j.kind);
    const min = junctions(g).reduce((a, j) => (h(j) < h(a) ? j : a));
    expect(centres(whole(g, modOf({}, 1, [], [[1, 0, 5]])))).toEqual(at([min]));
    const empty = {
      time: 0,
      tips: [],
      segWidth: [],
      segA: [],
      segHypha: [],
      segPos: [],
      segLen: [],
      hyphaParentSeg: [],
      hyphaKey: [],
      nodeX: [],
      nodeY: [],
      fusionKey: [],
      fusionTime: [],
      fusionSeg: [],
      fusionNode: [],
      fusionWidth: [],
      crossOver: [],
      crossUnder: [],
      crossX: [],
      crossY: [],
      crossKey: [],
    } as unknown as Growth;
    const f = live(empty, modOf({}, 1, [[1, 0, 5]], [[1, 0, 5]]));
    expect(f.images.length).toBe(0);
  });

  it('no flash, no extra draws', () => {
    const g = run({ ...base, width: 1200, height: 800 }, 4);
    g.time = (g.fusionTime.at(-1) as number) + 10;
    const ref = live(g);
    expect(ref.images.length).toBeGreaterThan(0);
    for (const flashes of [[], [[0.01, 1, 0]]] as Hit[][]) {
      const f = live(g, modOf({}, 1, [], flashes));
      expect(f.images).toEqual(ref.images);
      expect(f.alphas).toEqual(ref.alphas);
    }
  });
});
