import { hash01, noise1 } from '../noise';
import type { Palette } from '../options';
import type { Growth } from '../sim/growth';

export const WALL = 0.8; // wall thickness in px × scale, constant like a real cell wall
export const WOBBLE = 0.06; // drawn tube width wobble, ± fraction
/**
 * Dying cohorts fading at once, each on its own pair of canvases (index.ts): FADE_S (7 s)
 * over the shortest cohort interval at renewal 1 (1.5 s), rounded up.
 */
export const SLOTS = 5;

/**
 * Draws segments [from, to) as tubes: lumens on top (source-over), walls behind
 * (destination-over), so any lumen hides any wall and junctions open into one tube. The soft
 * wall band and halo go on `band`, a canvas underneath. Shades are opaque (alpha 1), so overlaps
 * don't band. Noise keys on `hyphaKey`, never on array
 * indices, read at the A end, which a fusion split leaves in place. Fusion glows fade, so they
 * live on the live layer. Crossing overlays wait for `segOverlay`. A segment's output depends
 * only on older segments (a split's tail lends only its direction, as the piece it replaced
 * did), so incremental calls match a full redraw.
 */
export function drawHyphae(
  ctx: CanvasRenderingContext2D,
  band: CanvasRenderingContext2D,
  g: Growth,
  from: number,
  to: number,
  palette: Palette,
  scale = 1,
): void {
  indexUnder(g);
  for (let s = from; s < to; s++)
    // `?.`: hand-built test graphs carry no death fields
    if (!(g.segDeath?.[s] >= 0)) drawSeg(ctx, band, g, s, palette, scale);
}

/** Draws the listed segments in the given order, dying ones included. */
export function drawSegs(
  ctx: CanvasRenderingContext2D,
  band: CanvasRenderingContext2D,
  g: Growth,
  segs: ArrayLike<number>,
  n: number,
  palette: Palette,
  scale: number,
): void {
  indexUnder(g);
  for (let i = 0; i < n; i++) drawSeg(ctx, band, g, segs[i], palette, scale);
}

/**
 * A dying cohort's clip in world px, stable across compactions: per segment a capsule
 * [ax, ay, bx, by, r] (r = outer half-width + halo + 2 px), which covers its round wall caps.
 * Appends.
 */
export function deathClip(
  g: Growth,
  segs: ArrayLike<number>,
  scale: number,
  out: number[] = [],
): number[] {
  clipSegs(g, segs, segs.length, scale, out, out.length);
  return out;
}

/** Writes deathClip's shapes of segs[0..ns) into out from index n; returns the new count. */
function clipSegs(
  g: Growth,
  segs: ArrayLike<number>,
  ns: number,
  scale: number,
  out: number[],
  n: number,
): number {
  for (let i = 0; i < ns; i++) {
    const s = segs[i];
    const a = g.segA[s];
    const b = g.segB[s];
    const r = outerHalf(g, s) + 3 * scale + 2 * scale;
    n = put(out, n, g.nodeX[a], g.nodeY[a], g.nodeX[b], g.nodeY[b], r);
  }
  return n;
}

/** Writes one shape [ax, ay, bx, by, r] at out[n]; returns n + 5. */
function put(
  out: number[],
  n: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  r: number,
): number {
  out[n] = ax;
  out[n + 1] = ay;
  out[n + 2] = bx;
  out[n + 3] = by;
  out[n + 4] = r;
  return n + 5;
}

/** widthClip's segment list (scratch, grown by doubling: the width repaint runs per frame). */
let wSegs = new Int32Array(256);

/**
 * The clip of a width commit on living hypha h, in `deathClip`'s format at the new widths: its
 * segments, and a disc per crossing h lies under (the over walk's ends move with its width). Returns the count:
 * `out` is never truncated (a shrinking length write drops V8's backing store), so entries past
 * it are stale. Allocates nothing once grown.
 */
export function widthClip(
  g: Growth,
  h: number,
  scale: number,
  out: number[],
): number {
  let ns = 0;
  for (let s = 0; s < g.segA.length; s++) {
    if (g.segDeath[s] < 0 && g.segHypha[s] === h) {
      if (ns === wSegs.length) {
        const w = new Int32Array(2 * ns);
        w.set(wSegs);
        wSegs = w;
      }
      wSegs[ns++] = s;
    }
  }
  let n = clipSegs(g, wSegs, ns, scale, out, 0);
  indexUnder(g);
  for (let c = 0; c < g.crossOver.length; c++) {
    const o = g.crossOver[c];
    const u = g.crossUnder[c];
    if (g.segDeath[o] >= 0 || g.segDeath[u] >= 0) continue;
    // a bridge draws inside its over tube, and junction lumens over their own lumens, so over h
    // its change lies in h's shapes; under h, the walk's ends move with h's width, within its
    // span of the crossing
    if (g.segHypha[u] !== h) continue;
    const r =
      bridgeSpan(g, c, WALL * scale) +
      (g.segWidth[o] / 2) * (1 + WOBBLE) +
      AA * scale;
    n = put(out, n, g.crossX[c], g.crossY[c], g.crossX[c], g.crossY[c], r);
  }
  return n;
}

// repaint's scratch, reused (it runs per frame): a grid over the clip's box ± 2 cells (bit 1:
// near a shape for own drawing, bit 2: for overlays) and a per-segment pick flag
let grid = new Uint8Array(1024);
let gx0 = 0;
let gy0 = 0;
let gnx = 0;
let gny = 0;
let picked = new Uint8Array(1024);
/** The last `box()` result, [x0, y0, x1, y1] (typed: module doubles would box per write). */
const B = new Float64Array(4);

/** Sets B to the box round a clip's shapes. */
function box(clip: ArrayLike<number>, n = clip.length): void {
  B[0] = B[1] = Infinity;
  B[2] = B[3] = -Infinity;
  for (let i = 0; i < n; i += 5) {
    const r = clip[i + 4];
    for (let e = 0; e < 4; e += 2) {
      B[0] = Math.min(B[0], clip[i + e] - r);
      B[1] = Math.min(B[1], clip[i + e + 1] - r);
      B[2] = Math.max(B[2], clip[i + e] + r);
      B[3] = Math.max(B[3], clip[i + e + 1] + r);
    }
  }
}

/** The grid bits of the cell holding (x, y) (cell size `cs`), 0 outside the grid. */
function cell(x: number, y: number, cs: number): number {
  const i = Math.floor(x / cs) - gx0;
  const j = Math.floor(y / cs) - gy0;
  return i < 0 || j < 0 || i >= gnx || j >= gny ? 0 : grid[i * gny + j];
}

/** Marks `bit` on the cells meeting [x0, x1] × [y0, y1] (inside the grid). */
function mark(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cs: number,
  bit: number,
): void {
  const i1 = Math.floor(x1 / cs) - gx0;
  const j0 = Math.floor(y0 / cs) - gy0;
  const j1 = Math.floor(y1 / cs) - gy0;
  for (let i = Math.floor(x0 / cs) - gx0; i <= i1; i++)
    for (let j = j0; j <= j1; j++) grid[i * gny + j] |= bit;
}

/** Clips `c` to the clip's shapes and clears them (save first; restore after drawing). */
function clipTo(
  c: CanvasRenderingContext2D,
  clip: ArrayLike<number>,
  n: number,
): void {
  c.save();
  c.beginPath();
  for (let i = 0; i < n; i += 5) {
    const ax = clip[i];
    const ay = clip[i + 1];
    const bx = clip[i + 2];
    const by = clip[i + 3];
    const r = clip[i + 4];
    const len = Math.hypot(bx - ax, by - ay);
    if (len > 0) {
      // the same (clockwise) winding as the discs, so nonzero never cuts a hole
      const nx = (-(by - ay) / len) * r;
      const ny = ((bx - ax) / len) * r;
      c.moveTo(ax - nx, ay - ny);
      c.lineTo(bx - nx, by - ny);
      c.lineTo(bx + nx, by + ny);
      c.lineTo(ax + nx, ay + ny);
      c.closePath();
    }
    c.moveTo(ax + r, ay);
    c.arc(ax, ay, r, 0, 2 * Math.PI);
    if (len > 0) {
      c.moveTo(bx + r, by);
      c.arc(bx, by, r, 0, 2 * Math.PI);
    }
  }
  c.clip();
  c.clearRect(B[0], B[1], B[2] - B[0], B[3] - B[1]);
}

/**
 * Clears `clip` on both contexts and redraws under it, ascending as a full redraw would, the
 * living segments below `limit` whose drawing or crossing overlay can reach it; matched on a grid,
 * so a long clip redraws a band, not its box. `out` is scratch; allocates nothing once grown.
 */
export function repaint(
  ctx: CanvasRenderingContext2D,
  band: CanvasRenderingContext2D,
  g: Growth,
  clip: ArrayLike<number>,
  limit: number,
  palette: Palette,
  scale: number,
  out: number[],
  clipLen = clip.length,
): void {
  if (!clipLen) return;
  box(clip, clipLen);
  let mw = g.maxWidth ?? 0;
  // hand-built test graphs carry no maxWidth
  if (!mw)
    for (let s = 0; s < g.segWidth.length; s++)
      mw = Math.max(mw, g.segWidth[s]);
  // own drawing (round caps, halo) stays within 0.53 w + 3 px of a segment's box, well inside
  // 3 w + 14. The put-back skip below needs mo ≥ each put-back's bridgeSpan + across (≤ 6.19 w +
  // 5.6 px: reach ≤ (1.06 w + 2 wall)/0.3 + wall, + 1.06 w, a junction lumen 1.06 w − 3 wall,
  // across 0.53 w + wall + 1) and ≥ how far past c's span cover finds one (its band half ≤
  // (1.06 w + wall)/0.15, minus across): 7 w + 20 holds both
  const ml = 3 * mw + 14 * scale;
  const mo = 7 * mw + 20 * scale;
  // grid cells (size ml) over the box ± 2 ml: the own-drawing marks reach ml past it
  const m2 = 2 * ml;
  gx0 = Math.floor((B[0] - m2) / ml);
  gy0 = Math.floor((B[1] - m2) / ml);
  gnx = Math.floor((B[2] + m2) / ml) - gx0 + 1;
  gny = Math.floor((B[3] + m2) / ml) - gy0 + 1;
  if (gnx * gny > grid.length) grid = new Uint8Array(2 * gnx * gny);
  grid.fill(0, 0, gnx * gny);
  for (let i = 0; i < clipLen; i += 5) {
    const r = clip[i + 4];
    const xa = Math.min(clip[i], clip[i + 2]) - r;
    const xb = Math.max(clip[i], clip[i + 2]) + r;
    const ya = Math.min(clip[i + 1], clip[i + 3]) - r;
    const yb = Math.max(clip[i + 1], clip[i + 3]) + r;
    mark(xa - ml, ya - ml, xb + ml, yb + ml, ml, 1);
  }
  clipTo(ctx, clip, clipLen);
  clipTo(band, clip, clipLen);
  const nS = g.segA.length;
  if (nS > picked.length) picked = new Uint8Array(2 * nS);
  // a marked cell reaches up to 2 ml past the box
  const n = g.query(B[0] - m2, B[1] - m2, B[2] + m2, B[3] + m2, out);
  for (let i = 0; i < n; i++) {
    const s = out[i];
    if (s >= limit || g.segDeath[s] >= 0) continue;
    // the hash bins by the box at insertion (a fusion split shortens it later)
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const bx = g.nodeX[g.segB[s]];
    const by = g.nodeY[g.segB[s]];
    const xb = Math.max(ax, bx);
    const yb = Math.max(ay, by);
    let near = false;
    for (let x = Math.min(ax, bx); x < xb + ml && !near; x += ml)
      for (let y = Math.min(ay, by); y < yb + ml && !near; y += ml)
        near = (cell(Math.min(x, xb), Math.min(y, yb), ml) & 1) !== 0;
    // the grid's cells are as wide as the widest tube's reach: the segment's own reach decides
    if (near && reaches(clip, clipLen, s, g, ax, ay, bx, by, scale))
      picked[s] = 1;
  }
  const lim = Math.min(limit, nS);
  indexUnder(g);
  const wall = WALL * scale;
  // a bridge draws within its reach along the over tube and the over tube's half width (at
  // most the widest's) of its crossing; its put-backs lie near it, within mo each
  const across = (mw / 2) * (1 + WOBBLE) + wall + AA * scale;
  const owMax = (mw / 2) * (1 + WOBBLE);
  for (let s = 0; s < lim; s++)
    if (!(g.segDeath[s] >= 0))
      for (
        let c = g.segOverlay[s];
        c >= 0 && !picked[s];
        c = g.overlayNext[c]
      ) {
        const x = g.crossX[c];
        const y = g.crossY[c];
        // too far for it or any put-back to reach the clip: skip the walks (bridgeSpan is at most
        // overSpan + 1.06 w)
        if (
          !nearPoint(
            clip,
            clipLen,
            x,
            y,
            overSpan(g, c, wall) + 2 * owMax + across + 2 * mo,
          )
        )
          continue;
        const rc = bridgeSpan(g, c, wall) + across;
        if (nearPoint(clip, clipLen, x, y, rc)) picked[s] = 1;
        // put-backs lie only on a hypha that goes under another
        else if (underHead[g.segHypha[g.crossOver[c]]] >= 0)
          for (let i = putBack(g, c, s, wall) - 1; i >= 0; i--) {
            const d = again[i];
            if (
              nearPoint(
                clip,
                clipLen,
                g.crossX[d],
                g.crossY[d],
                bridgeSpan(g, d, wall) + across,
              )
            ) {
              picked[s] = 1;
              break;
            }
          }
      }
  // ascending, as a full redraw draws them; clears the flags
  let k = 0;
  for (let s = 0; s < lim; s++)
    if (picked[s]) {
      picked[s] = 0;
      out[k++] = s;
    }
  drawSegs(ctx, band, g, out, k, palette, scale);
  ctx.restore();
  band.restore();
}

/**
 * Whether segment s's own drawing can reach a clip shape: its box grown by its reach, the halo's
 * half width with round caps (outerHalf + 3 px, the widest stroke) and 1 px of antialiasing,
 * meets a shape's box. Only own drawing: crossing overlays are matched on the grid's bit 2.
 */
function reaches(
  clip: ArrayLike<number>,
  n: number,
  s: number,
  g: Growth,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  scale: number,
): boolean {
  const e = (g.segWidth[s] / 2) * (1 + WOBBLE) + 3 * scale + 1;
  const x0 = Math.min(ax, bx) - e;
  const y0 = Math.min(ay, by) - e;
  const x1 = Math.max(ax, bx) + e;
  const y1 = Math.max(ay, by) + e;
  for (let i = 0; i < n; i += 5) {
    const r = clip[i + 4];
    if (
      Math.min(clip[i], clip[i + 2]) - r <= x1 &&
      Math.max(clip[i], clip[i + 2]) + r >= x0 &&
      Math.min(clip[i + 1], clip[i + 3]) - r <= y1 &&
      Math.max(clip[i + 1], clip[i + 3]) + r >= y0
    )
      return true;
  }
  return false;
}

/** Whether (x, y) lies within `e` of a clip shape's box. */
function nearPoint(
  clip: ArrayLike<number>,
  n: number,
  x: number,
  y: number,
  e: number,
): boolean {
  for (let i = 0; i < n; i += 5) {
    const r = clip[i + 4] + e;
    if (
      x >= Math.min(clip[i], clip[i + 2]) - r &&
      x <= Math.max(clip[i], clip[i + 2]) + r &&
      y >= Math.min(clip[i + 1], clip[i + 3]) - r &&
      y <= Math.max(clip[i + 1], clip[i + 3]) + r
    )
      return true;
  }
  return false;
}

/** [x0, y0, x1, y1] round a death clip's shapes. */
export function clipBox(clip: ArrayLike<number>): number[] {
  box(clip);
  return [B[0], B[1], B[2], B[3]];
}

/** One segment of `drawHyphae`. */
function drawSeg(
  ctx: CanvasRenderingContext2D,
  band: CanvasRenderingContext2D,
  g: Growth,
  s: number,
  palette: Palette,
  scale: number,
): void {
  const wall = WALL * scale;
  const h = g.segHypha[s];
  const ow = outerHalf(g, s);
  const hw = ow - wall;
  // The first segments of the initial tips also close the gaps around the root.
  const back = g.hyphaParentSeg[h] < 0 && g.segPos[s] === g.segLen[s] ? hw : 0;
  // band: halos behind everything, soft walls (≈ 3 walls wide, centred on each wall) over them
  band.lineCap = 'round';
  band.globalCompositeOperation = 'destination-over';
  band.strokeStyle = palette.halo;
  band.lineWidth = 2 * ow + 6 * scale;
  line(band, g, s, 0);
  band.stroke();
  band.globalCompositeOperation = 'source-over';
  band.strokeStyle = palette.softWall;
  band.lineWidth = 2 * ow + 2 * wall;
  line(band, g, s, 0);
  band.stroke();
  const ax = g.nodeX[g.segA[s]];
  const ay = g.nodeY[g.segA[s]];
  const bx = g.nodeX[g.segB[s]];
  const by = g.nodeY[g.segB[s]];
  // the wall is the whole tube behind every lumen drawn so far; its round caps close kinks and ends
  ctx.globalCompositeOperation = 'destination-over';
  tubeWall(ctx, g, s, ax, ay, bx, by, palette);
  ctx.globalCompositeOperation = 'source-over';
  tubeLumen(ctx, g, s, ax, ay, bx, by, palette, scale, back);
  if (capped(g, s)) {
    // a half-disc past B, not a square end: at a kink a square corner would cut the next wall
    const an = Math.atan2(by - ay, bx - ax);
    ctx.fillStyle = lumenStyle(g, s, palette);
    ctx.beginPath();
    ctx.arc(bx, by, ow - wall, an - Math.PI / 2, an + Math.PI / 2);
    ctx.fill();
  }
  // shortcut: a repaint loses the bridge if s dies while both tubes live; hand it on at death if seen
  for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c])
    bridge(ctx, g, c, s, palette, scale);
}

/** Wall style of segment s: its hypha's brightness, varied along it, read at its A end. */
function wallStyle(g: Growth, s: number, palette: Palette): string {
  const pa = g.segPos[s] - g.segLen[s];
  const bright = Math.min(
    1,
    Math.max(
      0.48,
      g.hyphaBright[g.segHypha[s]] *
        (0.8 + 0.4 * noise1(g.hyphaKey[g.segHypha[s]] + 104729, pa / 25)),
    ),
  );
  return palette.wallLevels[Math.round(((bright - 0.48) / 0.52) * 7)];
}

/** Lumen style of segment s: from the parent over a branch's first 3 w; a fusion takes its host's. */
function lumenStyle(g: Growth, s: number, palette: Palette): string {
  const h = g.segHypha[s];
  const pa = g.segPos[s] - g.segLen[s];
  const qb = g.segFusion[s] >= 0 ? host(g, s) : -1;
  let si = shadeAt(g, s);
  if (qb >= 0) si = shadeAt(g, qb);
  else if (g.hyphaParentSeg[h] >= 0 && pa < 3 * g.segWidth[s]) {
    const ps = shadeAt(g, g.hyphaParentSeg[h]);
    si = ps + (si - ps) * Math.max(0, pa / (3 * g.segWidth[s]));
  }
  return palette.lumenShades[Math.round(si)];
}

/** |sin| of the angle between crossing c's tubes, at least 0.15. */
function crossSin(g: Growth, c: number): number {
  const o = g.crossOver[c];
  const u = g.crossUnder[c];
  return Math.max(
    0.15,
    Math.abs(
      (dir(g, o, 0) * dir(g, u, 1) - dir(g, o, 1) * dir(g, u, 0)) /
        ((g.segLen[o] || 1) * (g.segLen[u] || 1)),
    ),
  );
}

/**
 * Half-length of a walk along segment a's hypha that spans the tube of segment b crossing it:
 * b's outer half, 2 walls and a's widest outer half · |cos| (the spread along a's edge), over
 * |sin| (at least 0.3), + wall.
 */
function reachAlong(g: Growth, a: number, b: number, wall: number): number {
  const la = g.segLen[a] || 1;
  const lb = g.segLen[b] || 1;
  const ax = dir(g, a, 0) / la;
  const ay = dir(g, a, 1) / la;
  const bx = dir(g, b, 0) / lb;
  const by = dir(g, b, 1) / lb;
  return (
    ((g.segWidth[b] / 2) * (1 + WOBBLE) +
      2 * wall +
      (g.segWidth[a] / 2) * (1 + WOBBLE) * Math.abs(ax * bx + ay * by)) /
      Math.max(Math.abs(ax * by - ay * bx), 0.3) +
    wall
  );
}

/** Half-length of crossing c's bridge walk along the over hypha. */
export function bridgeReach(g: Growth, c: number, wall: number): number {
  return reachAlong(g, g.crossOver[c], g.crossUnder[c], wall);
}

/**
 * Half-length of what crossing c's bridge draws of the over hypha: its walk, a wall cap (ow)
 * past each end, and the fringe lumen to ow past it with a half-disc (hw < ow) at most.
 */
function overSpan(g: Growth, c: number, wall: number): number {
  return bridgeReach(g, c, wall) + g.segWidth[g.crossOver[c]] * (1 + WOBBLE);
}

/**
 * Half-length of what crossing c's bridge draws: `overSpan`, and its junction neighbours' lumens,
 * within `overSpan` − wall + hw of the crossing, each hw wide. Walks the over hypha as far as the
 * walk and its fringe with any holder (a bound), so it overwrites the bridge scratch.
 */
export function bridgeSpan(g: Growth, c: number, wall: number): number {
  const o = g.crossOver[c];
  const span = overSpan(g, c, wall);
  walkTube(
    g,
    o,
    g.crossX[c],
    g.crossY[c],
    g.segA.length,
    bridgeReach(g, c, wall) + (g.segWidth[o] / 2) * (1 + WOBBLE),
  );
  const n = junctions(
    g,
    g.segA.length,
    g.segHypha[o],
    g.segHypha[g.crossUnder[c]],
    wall,
  );
  let hw = wall / 2;
  for (let i = 0; i < n; i++) hw = Math.max(hw, outerHalf(g, nb[i]) - wall);
  return span + 2 * hw - wall;
}

/** The piece whose shade a bridge drawn with `holder` gives piece q: a newer split tail takes its source's. */
function owner(g: Growth, q: number, holder: number): number {
  const h = g.segHypha[q];
  while (q > holder) q = ofHypha(g, g.segA[q], h, 1);
  return q;
}

/** Anti-alias margin of a tube's outline, px × scale. */
const AA = 1;
// walk scratch, grown by doubling: runs [x0, y0, x1, y1, own, open0, open1] (open: 1 cut by the
// reach, 2 by a piece newer than the holder; 0 at a joint or the hypha's end); `fringe`: per end,
// the piece a cut by the reach lies in, if no newer than the holder, else -1; `walked`: the
// walked and fringe pieces; `ord`: run indices by owner
const RUN = 7;
let runs = new Float64Array(RUN * 32);
const fringe = new Int32Array(2);
// the fringe's lumen pieces [q, x0, y0, x1, y1, ends at B], grown by doubling
const FR = 6;
let fr = new Float64Array(FR * 16);
let nFr = 0;

/** Appends a fringe piece. */
function putFr(
  q: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  atB: number,
): void {
  if (FR * nFr === fr.length) {
    const t = new Float64Array(2 * fr.length);
    t.set(fr);
    fr = t;
  }
  const k = FR * nFr++;
  fr[k] = q;
  fr[k + 1] = x0;
  fr[k + 2] = y0;
  fr[k + 3] = x1;
  fr[k + 4] = y1;
  fr[k + 5] = atB;
}

/**
 * Walks `dist` px on from the cut (x, y) in piece q, forward (end 1) or back (end 0), over the
 * hypha's pieces no newer than the holder, into `fr`: the lumen a cut's round wall cap reaches.
 */
function walkFringe(
  g: Growth,
  q: number,
  x: number,
  y: number,
  holder: number,
  dist: number,
  end: number,
): void {
  const h = g.segHypha[q];
  let left = dist;
  for (;;) {
    const ex = end ? g.nodeX[g.segB[q]] : g.nodeX[g.segA[q]];
    const ey = end ? g.nodeY[g.segB[q]] : g.nodeY[g.segA[q]];
    const d = Math.hypot(ex - x, ey - y);
    const t = d > left ? left / d : 1;
    const px = x + (ex - x) * t;
    const py = y + (ey - y) * t;
    // forward the piece reaches its B when t is 1; back, a piece entered at its B always does
    walk(q);
    if (end) putFr(q, x, y, px, py, t === 1 ? 1 : 0);
    else
      putFr(
        q,
        px,
        py,
        x,
        y,
        x === g.nodeX[g.segB[q]] && y === g.nodeY[g.segB[q]] ? 1 : 0,
      );
    left -= d;
    if (left <= 0) return;
    q = end ? ofHypha(g, g.segB[q], h, 0) : ofHypha(g, g.segA[q], h, 1);
    if (q < 0 || q > holder) return;
    x = end ? g.nodeX[g.segA[q]] : g.nodeX[g.segB[q]];
    y = end ? g.nodeY[g.segA[q]] : g.nodeY[g.segB[q]];
  }
}
let walked = new Int32Array(64);
let nWalked = 0;
// junction neighbours of the walked pieces, grown by doubling, and their count
let nb = new Int32Array(16);
let nNb = 0;

/**
 * Fills `nb` with the living segments up to the holder, of neither hypha h nor hu, that share a
 * node with a walked piece, and the next piece of their hypha, ascending, no repeats; returns
 * the count. A segment that lies under a tube is left out: its lumen, drawn unclipped, would
 * cover that tube. Needs `indexUnder`.
 */
function junctions(
  g: Growth,
  holder: number,
  h: number,
  hu: number,
  wall: number,
): number {
  nNb = 0;
  for (let i = 0; i < nWalked; i++)
    for (let e = 0; e < 2; e++) {
      const node = e ? g.segB[walked[i]] : g.segA[walked[i]];
      for (const q of g.nodeSegs[node]) {
        const hq = g.segHypha[q];
        if (hq === h || hq === hu) continue;
        // and the next piece of its hypha: the walk's wall can reach past a short piece
        const next =
          g.segA[q] === node
            ? ofHypha(g, g.segB[q], hq, 0)
            : ofHypha(g, g.segA[q], hq, 1);
        if (addNb(g, q, holder, wall) && next >= 0)
          addNb(g, next, holder, wall);
      }
    }
  return nNb;
}

/**
 * Inserts q into `nb` (ascending, no repeats) unless it is newer than the holder, dead or under
 * a tube; returns whether it is in `nb`.
 */
function addNb(g: Growth, q: number, holder: number, wall: number): boolean {
  // `?.`: hand-built test graphs carry no death or crossing fields
  if (
    q > holder ||
    g.segDeath?.[q] >= 0 ||
    g.segCross?.[q] >= 0 ||
    covered(g, q, wall)
  )
    return false;
  let j = nNb;
  for (; j > 0 && nb[j - 1] > q; j--);
  if (j > 0 && nb[j - 1] === q) return true;
  if (nNb === nb.length) {
    const t = new Int32Array(2 * nNb);
    t.set(nb);
    nb = t;
  }
  nb.copyWithin(j + 1, j, nNb++);
  nb[j] = q;
  return true;
}

/**
 * Whether a living tube crosses over segment q's hypha where its band (`bandHalf`) reaches q.
 * Needs `indexUnder`.
 */
function covered(g: Growth, q: number, wall: number): boolean {
  // hand-built test graphs carry no crossSeg, so no index
  if (!g.crossSeg) return false;
  const p1 = g.segPos[q];
  const p0 = p1 - g.segLen[q];
  for (let d = underHead[g.segHypha[q]]; d >= 0; d = underNext[d]) {
    const u = g.crossUnder[d];
    if (g.segDeath?.[g.crossOver[d]] >= 0 || g.segDeath?.[u] >= 0) continue;
    const a = along(g, d, u);
    const half = bandHalf(g, d, wall);
    if (a > p0 - half && a < p1 + half) return true;
  }
  return false;
}

/**
 * Lumen of junction neighbour q where its centre line lies within r of (x, y), and its
 * half-disc if that reaches B.
 */
function chordLumen(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  q: number,
  x: number,
  y: number,
  r: number,
  palette: Palette,
  scale: number,
): void {
  const ax = g.nodeX[g.segA[q]];
  const ay = g.nodeY[g.segA[q]];
  const len = g.segLen[q] || 1;
  const ux = dir(g, q, 0) / len;
  const uy = dir(g, q, 1) / len;
  const fu = (ax - x) * ux + (ay - y) * uy;
  const d = fu * fu - (ax - x) ** 2 - (ay - y) ** 2 + r * r;
  if (d <= 0) return;
  const t0 = Math.max(0, -fu - Math.sqrt(d));
  const t1 = Math.min(len, -fu + Math.sqrt(d));
  if (t0 >= t1) return;
  const x1 = ax + ux * t1;
  const y1 = ay + uy * t1;
  tubeLumen(ctx, g, q, ax + ux * t0, ay + uy * t0, x1, y1, palette, scale);
  if (t1 === len && capped(g, q))
    halfRing(ctx, g, q, x1, y1, ux, uy, WALL * scale);
}
let ord = new Int32Array(32);
// the crossings whose bridges a bridge draws again after it (the tubes over its tube)
const REDO = 16;
const again = new Int32Array(REDO);
// per hypha, its crossings where it lies under, ascending (`underNext` chains them); rebuilt
// per draw call, grown by doubling
let underHead = new Int32Array(64);
let underNext = new Int32Array(256);

/** Appends piece q to `walked`. */
function walk(q: number): void {
  if (nWalked === walked.length) {
    const w = new Int32Array(2 * nWalked);
    w.set(walked);
    walked = w;
  }
  walked[nWalked++] = q;
}

/**
 * Walks hypha segHypha[s] from (x, y) on piece s, `reach` px back and forth, into `runs`, one
 * run per shading piece; returns the run count. A piece newer than the holder ends
 * the walk unless it is a split tail (collinear), which runs on in its source's shade, so a
 * later split changes nothing.
 */
function walkTube(
  g: Growth,
  s: number,
  x: number,
  y: number,
  holder: number,
  reach: number,
): number {
  const h = g.segHypha[s];
  let n = 0;
  nWalked = 0;
  fringe[0] = fringe[1] = -1;
  // back from (x, y) by `reach` (or to the hypha's start): piece q, point (rx, ry)
  let q = s;
  let rx = x;
  let ry = y;
  let back = reach;
  // the start's distance to (x, y): short of `reach` where the hypha starts
  let near = reach;
  let open = 1;
  for (;;) {
    const d = Math.hypot(rx - g.nodeX[g.segA[q]], ry - g.nodeY[g.segA[q]]);
    if (back <= d) {
      if (q <= holder) fringe[0] = q;
      break;
    }
    const p = ofHypha(g, g.segA[q], h, 1);
    rx = g.nodeX[g.segA[q]];
    ry = g.nodeY[g.segA[q]];
    if (p < 0) {
      near -= back - d;
      back = 0;
      open = 0;
      break;
    }
    back -= d;
    q = p;
  }
  let left = near + reach;
  let len = g.segLen[q] || 1;
  let ux = dir(g, q, 0) / len;
  let uy = dir(g, q, 1) / len;
  let px = rx - ux * back;
  let py = ry - uy * back;
  let own = owner(g, q, holder);
  if (own !== q) walk(own);
  let x0 = px;
  let y0 = py;
  for (;;) {
    walk(q);
    const bx = g.nodeX[g.segB[q]];
    const by = g.nodeY[g.segB[q]];
    const d = Math.hypot(bx - px, by - py);
    const next = left > d ? ofHypha(g, g.segB[q], h, 0) : -1;
    let n1 = next;
    if (n1 > holder) {
      const nl = g.segLen[n1] || 1;
      if (Math.abs(ux * dir(g, n1, 1) - uy * dir(g, n1, 0)) / nl > 1e-9)
        n1 = -1;
    }
    const no = n1 < 0 ? -1 : owner(g, n1, holder);
    if (no !== own) {
      // the run ends here: at the span's end, or at B where the shade changes
      const t = n1 < 0 ? Math.min(left, d) : d;
      if (RUN * n === runs.length) {
        const r = new Float64Array(2 * runs.length);
        r.set(runs);
        runs = r;
      }
      const k = RUN * n++;
      runs[k] = x0;
      runs[k + 1] = y0;
      runs[k + 2] = px + ux * t;
      runs[k + 3] = py + uy * t;
      runs[k + 4] = own;
      runs[k + 5] = open;
      runs[k + 6] = n1 >= 0 ? 0 : left <= d ? 1 : next >= 0 ? 2 : 0;
      if (n1 < 0 && left <= d && q <= holder) fringe[1] = q;
      open = 0;
      x0 = bx;
      y0 = by;
    }
    if (n1 < 0) return n;
    left -= d;
    px = bx;
    py = by;
    own = no;
    q = n1;
    len = g.segLen[q] || 1;
    ux = dir(g, q, 0) / len;
    uy = dir(g, q, 1) / len;
  }
}

const COS30 = Math.cos(Math.PI / 6);

/**
 * Appends one closed contour round a walked tube (runs[0..n)): its centre line offset on each
 * side by the owner's outer half + `pad` (at a joint the larger, along the bisector), flat
 * across open ends, round at the hypha's real ends; at (x·k + ex, y·k + ey). Past a 30° turn
 * the inner offsets could cross, so it appends a capsule per run instead (same winding: a
 * nonzero union).
 */
export function band(
  ctx: CanvasRenderingContext2D,
  runs: Float64Array,
  n: number,
  g: Growth,
  pad: number,
  k = 1,
  ex = 0,
  ey = 0,
): void {
  if (sharp(runs, 0, n))
    for (let j = 0; j < n; j++) contour(ctx, runs, j, j + 1, g, pad, k, ex, ey);
  else contour(ctx, runs, 0, n, g, pad, k, ex, ey);
}

/** Whether runs [i0, i1) turn past 30° at a joint. */
function sharp(runs: Float64Array, i0: number, i1: number): boolean {
  for (let i = i0 + 1; i < i1; i++) {
    const a = RUN * (i - 1);
    const b = RUN * i;
    const dx0 = runs[a + 2] - runs[a];
    const dy0 = runs[a + 3] - runs[a + 1];
    const dx1 = runs[b + 2] - runs[b];
    const dy1 = runs[b + 3] - runs[b + 1];
    if (
      dx0 * dx1 + dy0 * dy1 <
      COS30 * Math.hypot(dx0, dy0) * Math.hypot(dx1, dy1)
    )
      return true;
  }
  return false;
}

// per crossing, its over walk for the nucleus clips, walked once per drawLive call: the call
// stamp it was walked in, where its runs start in `ovRuns` (in runs), their count, and its
// contour count (1, or one capsule per run past a 30° turn); grown by doubling
let ovStamp = new Int32Array(64);
let ovAt = new Int32Array(64);
let ovN = new Int32Array(64);
let ovM = new Int32Array(64);
let ovRuns = new Float64Array(RUN * 256);
// tol: how far, in px, a merged run may leave the walk; pad: how far the band lies outside the
// outer half, an anti-alias device px + tol
const ov = { stamp: 0, used: 0, tol: 0, pad: 0 };

/**
 * Starts a drawLive call at device scale k: the over walks of the last one are stale. Its
 * walks merge runs within a quarter device px of a line, since each band point costs a path
 * call per clipped nucleus. Returns the bands' pad, world px.
 */
export function overFrame(k: number): number {
  ov.stamp++;
  ov.used = 0;
  ov.tol = 0.25 / k;
  ov.pad = AA / k + ov.tol;
  return ov.pad;
}

/** Walks crossing c's over hypha within its bridge reach, once per overFrame. */
function overWalk(g: Growth, c: number, scale: number): void {
  const nc = g.crossOver.length;
  if (ovStamp.length < nc) {
    ovStamp = new Int32Array(2 * nc);
    ovAt = new Int32Array(2 * nc);
    ovN = new Int32Array(2 * nc);
    ovM = new Int32Array(2 * nc);
  }
  if (ovStamp[c] === ov.stamp) return;
  // outside any bridge draw, so the bridge's walk scratch is free
  const n = walkTube(
    g,
    g.crossOver[c],
    g.crossX[c],
    g.crossY[c],
    g.segA.length,
    bridgeReach(g, c, WALL * scale),
  );
  if (RUN * (ov.used + n) > ovRuns.length) {
    const r = new Float64Array(
      2 * Math.max(ovRuns.length, RUN * (ov.used + n)),
    );
    r.set(ovRuns);
    ovRuns = r;
  }
  const at = ov.used;
  let m = 0;
  for (let i = 0; i < n; ) {
    // the merged run: from run i's start to run j's end, in its widest piece's width, which
    // is within tol of the others'
    let j = i;
    let own = runs[RUN * i + 4];
    let lo = outerHalf(g, own);
    let hi = lo;
    while (j + 1 < n && straight(i, j + 1)) {
      const h = outerHalf(g, runs[RUN * (j + 1) + 4]);
      if (Math.max(hi, h) - Math.min(lo, h) > ov.tol) break;
      if (h > hi) own = runs[RUN * (j + 1) + 4];
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      j++;
    }
    const o = RUN * (at + m++);
    ovRuns[o] = runs[RUN * i];
    ovRuns[o + 1] = runs[RUN * i + 1];
    ovRuns[o + 2] = runs[RUN * j + 2];
    ovRuns[o + 3] = runs[RUN * j + 3];
    ovRuns[o + 4] = own;
    ovRuns[o + 5] = runs[RUN * i + 5];
    ovRuns[o + 6] = runs[RUN * j + 6];
    i = j + 1;
  }
  ovStamp[c] = ov.stamp;
  ovAt[c] = at;
  ovN[c] = m;
  ovM[c] = sharp(ovRuns, at, at + m) ? m : 1;
  ov.used += m;
}

/** Whether the joints of runs [i, j] lie within ov.tol of the line from i's start to j's end. */
function straight(i: number, j: number): boolean {
  const ax = runs[RUN * i];
  const ay = runs[RUN * i + 1];
  const dx = runs[RUN * j + 2] - ax;
  const dy = runs[RUN * j + 3] - ay;
  const l = Math.hypot(dx, dy) || 1;
  for (let q = i; q < j; q++)
    if (
      Math.abs((runs[RUN * q + 2] - ax) * dy - (runs[RUN * q + 3] - ay) * dx) >
      ov.tol * l
    )
      return false;
  return true;
}

/**
 * The number of contours of crossing c's over band (its over hypha walked within the bridge
 * reach, padded by an anti-alias device px) if the band comes within r of (x, y), else 0.
 */
export function overNear(
  g: Growth,
  c: number,
  scale: number,
  x: number,
  y: number,
  r: number,
): number {
  overWalk(g, c, scale);
  for (let i = ovAt[c]; i < ovAt[c] + ovN[c]; i++) {
    const q = RUN * i;
    const ax = ovRuns[q];
    const ay = ovRuns[q + 1];
    const dx = ovRuns[q + 2] - ax;
    const dy = ovRuns[q + 3] - ay;
    const f = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
    );
    const half = (g.segWidth[ovRuns[q + 4]] / 2) * (1 + WOBBLE) + ov.pad;
    if (Math.hypot(x - ax - f * dx, y - ay - f * dy) <= half + r) return ovM[c];
  }
  return 0;
}

/**
 * Whether the 4 corners (x, y pairs) lie in one run of crossing c's over walk, as far across as
 * its outer half: inside its band (a run's box lies in it), so a box with those corners is cut
 * away whole. Needs overNear for c first.
 */
export function overCovers(
  g: Growth,
  c: number,
  corners: Float64Array,
): boolean {
  for (let i = ovAt[c]; i < ovAt[c] + ovN[c]; i++) {
    const q = RUN * i;
    const ax = ovRuns[q];
    const ay = ovRuns[q + 1];
    const dx = ovRuns[q + 2] - ax;
    const dy = ovRuns[q + 3] - ay;
    const l = Math.hypot(dx, dy) || 1;
    const half = outerHalf(g, ovRuns[q + 4]);
    let j = 0;
    for (; j < 8; j += 2) {
      const px = corners[j] - ax;
      const py = corners[j + 1] - ay;
      const t = (px * dx + py * dy) / l;
      if (t < 0 || t > l || Math.abs(px * dy - py * dx) / l > half) break;
    }
    if (j === 8) return true;
  }
  return false;
}

/** Appends contour i of crossing c's over band (see overNear) at (x·k + ex, y·k + ey). */
export function overBand(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  c: number,
  scale: number,
  k: number,
  ex: number,
  ey: number,
  i = 0,
): void {
  overWalk(g, c, scale);
  const a = ovAt[c];
  if (ovM[c] === 1) contour(ctx, ovRuns, a, a + ovN[c], g, ov.pad, k, ex, ey);
  else contour(ctx, ovRuns, a + i, a + i + 1, g, ov.pad, k, ex, ey);
}

/** `band`'s contour round runs [i0, i1): one side forward, the end, the other side back, the start. */
function contour(
  ctx: CanvasRenderingContext2D,
  runs: Float64Array,
  i0: number,
  i1: number,
  g: Growth,
  pad: number,
  k: number,
  ex: number,
  ey: number,
): void {
  for (let i = i0; i <= i1; i++)
    side(ctx, runs, i0, i1, i, -1, g, pad, k, ex, ey);
  let r = RUN * (i1 - 1);
  if (!runs[r + 6]) {
    const an = Math.atan2(runs[r + 3] - runs[r + 1], runs[r + 2] - runs[r]);
    ctx.arc(
      runs[r + 2] * k + ex,
      runs[r + 3] * k + ey,
      (outerHalf(g, runs[r + 4]) + pad) * k,
      an - Math.PI / 2,
      an + Math.PI / 2,
    );
  }
  for (let i = i1; i >= i0; i--)
    side(ctx, runs, i0, i1, i, 1, g, pad, k, ex, ey);
  r = RUN * i0;
  if (!runs[r + 5]) {
    const an = Math.atan2(runs[r + 3] - runs[r + 1], runs[r + 2] - runs[r]);
    ctx.arc(
      runs[r] * k + ex,
      runs[r + 1] * k + ey,
      (outerHalf(g, runs[r + 4]) + pad) * k,
      an + Math.PI / 2,
      an + (3 * Math.PI) / 2,
    );
  }
  ctx.closePath();
}

/** The contour's point at joint i of runs [i0, i1), on side sgn (±1 normal); moves at the first. */
function side(
  ctx: CanvasRenderingContext2D,
  runs: Float64Array,
  i0: number,
  i1: number,
  i: number,
  sgn: number,
  g: Growth,
  pad: number,
  k: number,
  ex: number,
  ey: number,
): void {
  let nx = 0;
  let ny = 0;
  let hw = 0;
  // the unit normals of the runs meeting at i, summed: the bisector
  for (let j = Math.max(i - 1, i0); j <= Math.min(i, i1 - 1); j++) {
    const r = RUN * j;
    const dx = runs[r + 2] - runs[r];
    const dy = runs[r + 3] - runs[r + 1];
    const l = Math.hypot(dx, dy) || 1;
    nx -= dy / l;
    ny += dx / l;
    hw = Math.max(hw, outerHalf(g, runs[r + 4]));
  }
  const m = Math.hypot(nx, ny) || 1;
  // 1 / cos(half the turn) = 2 / |n0 + n1| for two runs, at most 2
  const f = i > i0 && i < i1 ? Math.min(2, 2 / m) / m : 1 / m;
  const r = i < i1 ? RUN * i : RUN * (i - 1) + 2;
  const x = (runs[r] + sgn * (hw + pad) * f * nx) * k + ex;
  const y = (runs[r + 1] + sgn * (hw + pad) * f * ny) * k + ey;
  if (i === i0 && sgn < 0) ctx.moveTo(x, y);
  else ctx.lineTo(x, y);
}

/** Wall of segment q from (x0, y0) to (x1, y1): round-capped (or `cap`), the whole tube wide. */
function tubeWall(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  q: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  palette: Palette,
  cap: CanvasLineCap = 'round',
): void {
  ctx.lineCap = cap;
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2 * outerHalf(g, q);
  ctx.strokeStyle = wallStyle(g, q, palette);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/** Lumen of segment q from (x0, y0), extended `back` px before it, to (x1, y1): butt-capped. */
function tubeLumen(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  q: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  palette: Palette,
  scale: number,
  back = 0,
): void {
  const l = back ? Math.hypot(x1 - x0, y1 - y0) || 1 : 1;
  ctx.lineCap = 'butt';
  ctx.lineWidth = 2 * (outerHalf(g, q) - WALL * scale);
  ctx.strokeStyle = lumenStyle(g, q, palette);
  ctx.beginPath();
  ctx.moveTo(x0 - ((x1 - x0) / l) * back, y0 - ((y1 - y0) / l) * back);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/**
 * Whether segment s's lumen closes with a half-disc at B: no older piece of its hypha goes on
 * from there (a split's tail does), and it is not a fusion, which ends in its host; or a dying
 * fusion left it a dead end.
 */
function capped(g: Growth, s: number): boolean {
  const b = g.segB[s];
  const h = g.segHypha[s];
  let fwd = g.segFusion[s] < 0;
  for (const q of g.nodeSegs[b])
    if (q < s && g.segA[q] === b && g.segHypha[q] === h) fwd = false;
  return fwd || g.time >= g.segCapAt?.[s];
}

/** Builds `underHead`/`underNext` for g's crossings. Allocates only when the scratch grows. */
function indexUnder(g: Growth): void {
  // hand-built test graphs carry no crossSeg
  if (!g.crossSeg) return;
  const nh = g.hyphaKey.length;
  const nc = g.crossOver.length;
  if (nh > underHead.length) underHead = new Int32Array(2 * nh);
  if (nc > underNext.length) underNext = new Int32Array(2 * nc);
  underHead.fill(-1, 0, nh);
  for (let c = nc - 1; c >= 0; c--) {
    const h = g.segHypha[g.crossUnder[c]];
    underNext[c] = underHead[h];
    underHead[h] = c;
  }
}

/**
 * Appends to `again` (n long) the crossings made before `holder` where crossing x's over hypha
 * lies under a tube whose band, measured along that hypha, can reach x's bridge, without `root`
 * or repeats; returns the new length. The band is generous: one redraw too many changes nothing.
 */
function cover(
  g: Growth,
  root: number,
  x: number,
  holder: number,
  wall: number,
  n: number,
): number {
  const reach = bridgeSpan(g, x, wall);
  const at = along(g, x, g.crossOver[x]);
  for (
    let d = underHead[g.segHypha[g.crossOver[x]]];
    d >= 0;
    d = underNext[d]
  ) {
    const o = g.crossOver[d];
    const u = g.crossUnder[d];
    if (
      d === root ||
      g.crossSeg[d] > holder ||
      // `?.`: hand-built test graphs carry no death fields
      g.segDeath?.[o] >= 0 ||
      g.segDeath?.[u] >= 0
    )
      continue;
    if (Math.abs(along(g, d, u) - at) >= reach + bandHalf(g, d, wall)) continue;
    let seen = false;
    for (let j = 0; j < n && !seen; j++) seen = again[j] === d;
    // shortcut: past REDO crossings a bridge leaves the rest under it; raise REDO if seen
    if (!seen && n < REDO) again[n++] = d;
  }
  return n;
}

/**
 * Half-length of crossing d's over tube's band along the under one: its outer half + wall
 * across, shifted by the under tube's outer half · |cot| at its edges (widest wobble).
 */
function bandHalf(g: Growth, d: number, wall: number): number {
  const sin = crossSin(g, d);
  return (
    ((g.segWidth[g.crossOver[d]] / 2) * (1 + WOBBLE) +
      wall +
      (g.segWidth[g.crossUnder[d]] / 2) *
        (1 + WOBBLE) *
        Math.sqrt(1 - sin * sin)) /
    sin
  );
}

/** Position along its hypha of crossing c, which lies on that hypha's segment s. */
function along(g: Growth, c: number, s: number): number {
  const b = g.segB[s];
  return (
    g.segPos[s] - Math.hypot(g.crossX[c] - g.nodeX[b], g.crossY[c] - g.nodeY[b])
  );
}

/**
 * Fills `again` with what crossing c's bridge, held by `holder`, puts back on top: the tubes
 * over its tube within its reach, and in turn the tubes over those, in the order they were made.
 * Returns the count. Needs `indexUnder` for the current graph.
 */
function putBack(g: Growth, c: number, holder: number, wall: number): number {
  // hand-built test graphs carry no crossSeg
  if (!g.crossSeg) return 0;
  let n = cover(g, c, c, holder, wall, 0);
  for (let i = 0; i < n; i++) n = cover(g, c, again[i], holder, wall, n);
  for (let i = 1; i < n; i++)
    for (
      let j = i;
      j > 0 && g.crossKey[again[j - 1]] > g.crossKey[again[j]];
      j--
    ) {
      const t = again[j];
      again[j] = again[j - 1];
      again[j - 1] = t;
    }
  return n;
}

/** `putBack` as a new array, for tests. */
export function putBackOf(
  g: Growth,
  c: number,
  holder: number,
  scale: number,
): number[] {
  indexUnder(g);
  return Array.from(again.subarray(0, putBack(g, c, holder, WALL * scale)));
}

/**
 * Crossing c's bridge, drawn with segment `holder`: the over hypha's pieces near the crossing
 * again, as they draw themselves, walls (older on top) then lumens. Past a walk end cut by the
 * reach, the piece there gets its lumen again as far as the end's round wall cap reaches, so the
 * cap never lies on a lumen nothing redraws; the junction neighbours there get their lumens
 * again, in order, so a bud's or host's mouth stays open. Reads the over hypha, the crossing's
 * pieces and the neighbours, whose width changes repaint the crossing (widthClip, bridgeSpan).
 */
function bridge(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  c: number,
  holder: number,
  palette: Palette,
  scale: number,
  top = true,
): void {
  const wall = WALL * scale;
  const n = walkTube(
    g,
    g.crossOver[c],
    g.crossX[c],
    g.crossY[c],
    holder,
    bridgeReach(g, c, wall),
  );
  ctx.globalCompositeOperation = 'source-over';
  if (n > ord.length) ord = new Int32Array(2 * n);
  for (let i = 0; i < n; i++) {
    let j = i;
    for (; j > 0 && runs[RUN * ord[j - 1] + 4] > runs[RUN * i + 4]; j--)
      ord[j] = ord[j - 1];
    ord[j] = i;
  }
  // descending, as own drawing's destination-over leaves the older wall on top; flat at the
  // hypha's start, whose round cap own drawing hides in the parent or the root
  for (let i = n - 1; i >= 0; i--) {
    const r = RUN * ord[i];
    tubeWall(
      ctx,
      g,
      runs[r + 4],
      runs[r],
      runs[r + 1],
      runs[r + 2],
      runs[r + 3],
      palette,
      ord[i] === 0 && !runs[r + 5] ? 'butt' : 'round',
    );
  }
  // the fringe: the lumens the end caps reach, owMax past each cut by the reach
  const dist = (g.segWidth[g.crossOver[c]] / 2) * (1 + WOBBLE);
  nFr = 0;
  if (fringe[0] >= 0)
    walkFringe(g, fringe[0], runs[0], runs[1], holder, dist, 0);
  if (fringe[1] >= 0)
    walkFringe(
      g,
      fringe[1],
      runs[RUN * (n - 1) + 2],
      runs[RUN * (n - 1) + 3],
      holder,
      dist,
      1,
    );
  for (let i = 1; i < nFr; i++)
    for (let j = i; j > 0 && fr[FR * (j - 1)] > fr[FR * j]; j--)
      for (let k = 0; k < FR; k++) {
        const t = fr[FR * j + k];
        fr[FR * j + k] = fr[FR * (j - 1) + k];
        fr[FR * (j - 1) + k] = t;
      }
  const o = g.crossOver[c];
  const nj = junctions(
    g,
    holder,
    g.segHypha[o],
    g.segHypha[g.crossUnder[c]],
    wall,
  );
  // a neighbour's lumen within hw of where the bridge's strokes reach: overSpan − wall
  const rj = overSpan(g, c, wall) - wall;
  let e = 0;
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const q = i < n ? runs[RUN * ord[i] + 4] : Infinity;
    // the fringe pieces and junction neighbours in ascending order among the runs
    for (;;) {
      const a = j < nj && nb[j] < q ? nb[j] : Infinity;
      const b = e < nFr && fr[FR * e] < q ? fr[FR * e] : Infinity;
      if (a === b) break;
      if (a < b) {
        chordLumen(
          ctx,
          g,
          a,
          g.crossX[c],
          g.crossY[c],
          rj + outerHalf(g, a) - wall,
          palette,
          scale,
        );
        j++;
        continue;
      }
      const f = FR * e++;
      tubeLumen(
        ctx,
        g,
        b,
        fr[f + 1],
        fr[f + 2],
        fr[f + 3],
        fr[f + 4],
        palette,
        scale,
      );
      if (fr[f + 5] && capped(g, b))
        halfRing(
          ctx,
          g,
          b,
          fr[f + 3],
          fr[f + 4],
          fr[f + 3] - fr[f + 1],
          fr[f + 4] - fr[f + 2],
          wall,
        );
    }
    if (i === n) break;
    const r = RUN * ord[i];
    tubeLumen(
      ctx,
      g,
      q,
      runs[r],
      runs[r + 1],
      runs[r + 2],
      runs[r + 3],
      palette,
      scale,
    );
    // a fusion whose host lies under a tube there (no junction lumen) closes like a dead end
    const hq = g.segFusion[q] >= 0 ? host(g, q) : -1;
    if (
      runs[r + 6] !== 1 &&
      (capped(g, q) || (hq >= 0 && covered(g, hq, wall)))
    )
      halfRing(
        ctx,
        g,
        q,
        runs[r + 2],
        runs[r + 3],
        runs[r + 2] - runs[r],
        runs[r + 3] - runs[r + 1],
        wall,
      );
  }
  if (!top) return;
  // the tubes over this one go back on top, as their own bridges drew them
  const m = putBack(g, c, holder, wall);
  for (let i = 0; i < m; i++)
    bridge(ctx, g, again[i], holder, palette, scale, false);
}

/**
 * Segment q's lumen half-disc at (x, y) facing (ux, uy), after its `tubeLumen` (which leaves its
 * style and butt cap): a half-ring hw wide round hw/2, as a bridge paints with strokes only,
 * which repaint's bounds count.
 */
function halfRing(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  q: number,
  x: number,
  y: number,
  ux: number,
  uy: number,
  wall: number,
): void {
  const hw = outerHalf(g, q) - wall;
  const an = Math.atan2(uy, ux);
  ctx.lineWidth = hw;
  ctx.beginPath();
  ctx.arc(x, y, hw / 2, an - Math.PI / 2, an + Math.PI / 2);
  ctx.stroke();
}

/** Lumen shade index (unrounded, 0–7) of segment s, read at its A end. */
function shadeAt(g: Growth, s: number): number {
  const pa = g.segPos[s] - g.segLen[s];
  return (0.5 + 0.5 * noise1(g.hyphaKey[g.segHypha[s]] + 7919, pa / 18)) * 7;
}

/**
 * The host segment of fusion segment f: the oldest other hypha's segment starting at
 * f's B end (a split's tail piece; it never moves). -1 if the host ends there.
 */
function host(g: Growth, f: number): number {
  const j = g.segB[f];
  let best = -1;
  for (const q of g.nodeSegs[j])
    if (
      q < f &&
      g.segA[q] === j &&
      g.segHypha[q] !== g.segHypha[f] &&
      (best < 0 || q < best)
    )
      best = q;
  return best;
}

/** Drawn outer half-width: a render-only ±6 % wobble along the hypha, read at the A end. */
function outerHalf(g: Growth, s: number): number {
  const pa = g.segPos[s] - g.segLen[s];
  return (
    (g.segWidth[s] / 2) *
    (1 + WOBBLE * noise1(g.hyphaKey[g.segHypha[s]], pa / 40))
  );
}

/**
 * A glow sprite at (x, y) under `lighter`, varied by `key`: which sprite, radius
 * 0.6–1.4 × `r`, alpha 0.6–1 × `alpha`. Leaves source-over.
 */
export function glow(
  ctx: CanvasRenderingContext2D,
  glows: CanvasImageSource[],
  key: number,
  x: number,
  y: number,
  r: number,
  alpha: number,
): void {
  const rad = r * (0.6 + 0.8 * hash01(key, 2));
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha * (0.6 + 0.4 * hash01(key, 3));
  ctx.drawImage(
    glows[Math.floor(4 * hash01(key, 1))],
    x - rad,
    y - rad,
    2 * rad,
    2 * rad,
  );
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

/** x (k = 0) or y (k = 1) of segment s's B − A. */
function dir(g: Growth, s: number, k: number): number {
  const p = k ? g.nodeY : g.nodeX;
  return p[g.segB[s]] - p[g.segA[s]];
}

/**
 * The segment of hypha h that starts (end 0) or ends (end 1) at `node`, or -1. Fusion
 * segments end their hypha, so they are never another segment's predecessor.
 */
export function ofHypha(
  g: Growth,
  node: number,
  h: number,
  end: number,
): number {
  for (const q of g.nodeSegs[node])
    if (
      g.segHypha[q] === h &&
      (end ? g.segB[q] === node && g.segFusion[q] < 0 : g.segA[q] === node)
    )
      return q;
  return -1;
}

/** Path along segment s, shifted sideways by `off` px, extended `back` px before A. */
function line(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  s: number,
  off: number,
  back = 0,
): void {
  const len = g.segLen[s] || 1;
  const ux = dir(g, s, 0) / len;
  const uy = dir(g, s, 1) / len;
  const ax = g.nodeX[g.segA[s]];
  const ay = g.nodeY[g.segA[s]];
  const bx = g.nodeX[g.segB[s]];
  const by = g.nodeY[g.segB[s]];
  ctx.beginPath();
  ctx.moveTo(ax - ux * back - uy * off, ay - uy * back + ux * off);
  ctx.lineTo(bx - uy * off, by + ux * off);
}
