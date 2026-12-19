import { hash01 } from '../noise';
import { NUCLEUS_VARIANTS, type Palette } from '../options';
import type { Growth } from '../sim/growth';
import { HITS, type Hits, type Modulation } from '../sim/modulation';
import { lateralRoom, type Transport } from '../sim/transport';
import {
  glow,
  overBand,
  overCovers,
  overFrame,
  overNear,
  WALL,
  WOBBLE,
} from './hyphae';
import { GLOW_LEVELS, type Sprites } from './sprites';

const ASPECT = 3.8 / 5.4; // nucleus short axis / long axis
const DRAWN = 1.4; // sprite box / visible core (soft edge)
const MAX_FILL = 0.6; // visible short axis ≤ this × local width
const TIP_BODY = 1.5; // solid bright apex length behind the dome, in widths
const TIP_FADE = 4; // red fading back into the tube, in widths
const ANGLE_WOBBLE = (8 * Math.PI) / 180; // angle wobble amplitude
// burst swell at full glow (a carried nucleus), easing back as the glow fades: mostly along
// the tube, since across it the cap leaves little room
const SWELL_LONG = 0.5;
const SWELL_SHORT = 0.1;
// a nucleus's drawn reach from its centre, in sprite radii × size: DRAWN, swell and stretch at most
const REACH = 4;

/** Camera: screen (CSS px) = world × zoom + (ox, oy). */
export type View = { zoom: number; ox: number; oy: number };
const IDENTITY: View = { zoom: 1, ox: 0, oy: 0 };
const GLOW_MAX = 35; // longest fusion glow: life 30 s + fade 5 s
const SENS_SALT = 0x6a09e667;
const SENS_MIN = 0.4;
const LIVE = 0.01; // a weaker hit lights nothing
const NONE: Hits = {
  env: new Float64Array(HITS),
  share: new Float64Array(HITS),
  salt: new Int32Array(HITS),
};
// per hit slot: the element lit when its pick holds no living one (key −1: none)
const pulseFb = new Float64Array(HITS);
const flashFbKind = new Int32Array(HITS);
const flashFbKey = new Float64Array(HITS);
const fbHash = new Float64Array(HITS);
// The end nodes of every segment that runs under a crossing, hashed into cells as wide as a
// nucleus's clip reach: a nucleus walks its hypha for bridge clips only when one of its own
// hypha's nodes sits in the 3 × 3 cells around it. Exact: the walk acts only on such segments.
const CELLS = 4096; // hash buckets (a power of 2); collisions only cost a closer look
const cellHead = new Int32Array(CELLS);
let nodeNext = new Int32Array(512); // grows with the crossings, never per frame
let nodeAt = new Int32Array(512); // the node
let nodeHy = new Int32Array(512); // its hypha
let nodeSeg = new Int32Array(512); // the segment under the crossing
let segStamp = new Int32Array(1024); // the nucleus stamp that last clipped a segment
let held = new Uint8Array(64); // per crossing: 1 if a living segment holds its bridge
const stamp = { n: 0 };
const grid = { cell: 1 }; // object field, not a closure let: a double in a closure slot allocates
// keyed by the hypha too: a lookup meets its own hypha's nodes, rarely another's
const cellOf = (cx: number, cy: number, h: number) =>
  (Math.imul(cx, 73856093) ^ Math.imul(cy, 19349663) ^ Math.imul(h, 83492791)) &
  (CELLS - 1);

function maxSize(tr: Transport): number {
  let m = 0;
  for (let i = 0; i < tr.count; i++) m = Math.max(m, tr.size[i]);
  return m;
}

/** Fills the grid with the end nodes of the segments under a crossing, in cells of `cell`. */
function underGrid(g: Growth, cell: number): void {
  grid.cell = cell || 1;
  cellHead.fill(-1);
  const nc = g.crossUnder.length;
  if (nodeNext.length < 2 * nc) {
    nodeNext = new Int32Array(4 * nc);
    nodeAt = new Int32Array(4 * nc);
    nodeHy = new Int32Array(4 * nc);
    nodeSeg = new Int32Array(4 * nc);
  }
  if (segStamp.length < g.segA.length) {
    segStamp = new Int32Array(2 * g.segA.length);
    stamp.n = 0;
  }
  for (let c = 0; c < nc; c++) {
    const u = g.crossUnder[c];
    for (let e = 0; e < 2; e++) {
      const j = 2 * c + e;
      const n = e ? g.segB[u] : g.segA[u];
      const b = cellOf(
        Math.floor(g.nodeX[n] / grid.cell),
        Math.floor(g.nodeY[n] / grid.cell),
        g.segHypha[u],
      );
      nodeAt[j] = n;
      nodeHy[j] = g.segHypha[u];
      nodeSeg[j] = u;
      nodeNext[j] = cellHead[b];
      cellHead[b] = j;
    }
  }
}

/**
 * clipUnder on every other segment of hypha h that runs under a crossing and has an end node
 * within lim (≤ the cell) of (x, y), once each: the pieces of its hypha within reach.
 */
function clipNear(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  s: number,
  x: number,
  y: number,
  r: number,
  scale: number,
  k: number,
  ex: number,
  ey: number,
  lim: number,
): void {
  const h = g.segHypha[s];
  if (++stamp.n === 2 ** 30) {
    segStamp.fill(0);
    stamp.n = 1;
  }
  segStamp[s] = stamp.n; // its own segment is clipped already
  const cx = Math.floor(x / grid.cell);
  const cy = Math.floor(y / grid.cell);
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++)
      for (
        let j = cellHead[cellOf(cx + a, cy + b, h)];
        j >= 0;
        j = nodeNext[j]
      ) {
        const u = nodeSeg[j];
        const n = nodeAt[j];
        if (
          nodeHy[j] !== h ||
          segStamp[u] === stamp.n ||
          Math.hypot(g.nodeX[n] - x, g.nodeY[n] - y) > lim
        )
          continue;
        segStamp[u] = stamp.n;
        clipUnder(ctx, g, u, x, y, r, scale, k, ex, ey, lim);
        if (hidden.n) return;
      }
}

/** How strongly nucleus `uid` takes the glow, swell and pulse: 0.8–1 for 80 %, the rest 0.4–0.7. */
export function sensitivity(uid: number): number {
  const h = hash01(uid, SENS_SALT);
  return h < 0.8 ? 0.8 + 0.2 * (h / 0.8) : SENS_MIN + 0.3 * ((h - 0.8) / 0.2);
}

/**
 * Nuclei, growing tips and fading fusion glows. `time` is the simulation time (s) the
 * fusion glows age by; omitted, none is drawn. `mod` (glow, swell, the pulse and flash hits, m)
 * is neutral when omitted.
 */
export function drawLive(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  tr: Transport,
  sprites: Sprites,
  palette: Palette,
  width: number,
  height: number,
  pixelRatio = 1,
  view: View = IDENTITY,
  time = Number.POSITIVE_INFINITY,
  mod?: Modulation,
): void {
  const pr = pixelRatio;
  ctx.setTransform(pr, 0, 0, pr, 0, 0); // draw in CSS px
  ctx.clearRect(0, 0, width + 1, height + 1); // +1: the bitmap is round(width × pr) px
  const k = pr * view.zoom;
  const ex = pr * view.ox;
  const ey = pr * view.oy;
  ctx.globalCompositeOperation = 'lighter';
  const glowCv = mod ? mod.state.glow : 0;
  const swell = mod ? mod.state.swell : 0;
  const speed = mod ? mod.m : 1;
  const ps = mod ? mod.branchPulses : NONE;
  const fs = mod ? mod.flashes : NONE;
  fallbacks(g, ps, fs);

  let mw = 0;
  if (tr.count > 0)
    for (let s = 0; s < g.segWidth.length; s++)
      mw = Math.max(mw, g.segWidth[s]);
  const wallW = WALL * sprites.scale;
  // the farthest an over band reaches from its crossing: the longest walk (bridgeReach at
  // |sin| 0.3), the widest outer half and the band's pad
  const far =
    ((1 + WOBBLE) * mw + 2 * wallW) / 0.3 +
    wallW +
    ((1 + WOBBLE) / 2) * mw +
    overFrame(k);
  const dw = width * pr; // the canvas in device px, where sx and sy are
  const dh = height * pr;
  if (tr.count > 0) {
    underGrid(g, far + REACH * sprites.radius * maxSize(tr));
    heldBy(g);
  }

  for (let i = 0; i < tr.count; i++) {
    const sg = tr.seg[i];
    // out of focus (|z| → 1) is dimmer
    const a = 0.75 + 0.25 * (1 - Math.abs(tr.z[i]));
    // hidden under a bridge: clipped out of the over tubes of the crossings within reach
    const x = tr.x[i] + tr.ox[i];
    const y = tr.y[i] + tr.oy[i];
    const r = REACH * sprites.radius * tr.size[i];
    // off screen by more than its reach: not drawn (it still moves, so zooming out shows it at once)
    const sx = x * k + ex;
    const sy = y * k + ey;
    const rk = r * k;
    if (sx < -rk || sy < -rk || sx > dw + rk || sy > dh + rk) continue;
    const key = g.hyphaKey[g.segHypha[sg]];
    let pulse = 0;
    const dying = g.hyphaDeath?.[g.segHypha[sg]] >= 0;
    for (let j = 0; j < HITS && !dying; j++)
      if (
        ps.env[j] > Math.max(LIVE, pulse) &&
        (picked(ps, j, key, 0) || pulseFb[j] === key)
      )
        pulse = ps.env[j];
    nucleusBox(g, tr, sprites, i, swell, pulse, speed);
    clips = 0;
    hidden.n = 0;
    clipUnder(ctx, g, sg, x, y, r, sprites.scale, k, ex, ey, far + r);
    if (!hidden.n)
      clipNear(ctx, g, sg, x, y, r, sprites.scale, k, ex, ey, far + r);
    if (!hidden.n)
      drawNucleus(
        ctx,
        tr,
        sprites,
        i,
        k,
        ex,
        ey,
        a * tr.fade[i],
        glowCv,
        pulse,
      );
    if (clips) ctx.restore();
  }
  ctx.setTransform(k, 0, 0, k, ex, ey);

  // shortcut: one gradient per tip per frame allocates for the instance's life with renewal > 0;
  // cache a gradient under a per-tip transform if profiles show GC pauses.
  // A tip is the tube's own end (a bright dome, a solid apex, red fading back); it follows the
  // hypha back through its kinks at the lumen's width, so it never leaves the tube.
  const wall = 2 * WALL * sprites.scale;
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.fillStyle = palette.tip;
  for (let i = 0; i < g.tips.length; i++) {
    const t = g.tips[i];
    const h = t.hypha;
    const last = incoming(g, t.node, h);
    if (last < 0) continue; // a fresh bud: no tube yet
    const x = g.nodeX[t.node];
    const y = g.nodeY[t.node];
    const tw = g.segWidth[last];
    const len = g.hyphaLength[h]; // never draw back past the bud
    const body = Math.min(tw * TIP_BODY, len);
    const fade = Math.min(tw * TIP_FADE, len);
    // the path back along the hypha, `fade` px long; the narrowest piece sets the width
    let minW = tw;
    let left = fade;
    let n = t.node;
    let ex = x;
    let ey = y;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = last; s >= 0 && left > 0; s = incoming(g, n, h)) {
      const a = g.segA[s];
      const sl = g.segLen[s];
      minW = Math.min(minW, g.segWidth[s]);
      const f = sl > left ? left / sl : 1;
      ex = g.nodeX[n] + (g.nodeX[a] - g.nodeX[n]) * f;
      ey = g.nodeY[n] + (g.nodeY[a] - g.nodeY[n]) * f;
      ctx.lineTo(ex, ey);
      left -= sl;
      n = a;
    }
    // the lumen: the drawn wall wobbles the outer width by up to −6 %
    const lw = (1 - WOBBLE) * minW - wall;
    if (lw <= 0) continue;
    ctx.lineWidth = lw;
    if (fade > body) {
      const grad = ctx.createLinearGradient(x, y, ex, ey);
      grad.addColorStop(0, palette.tip);
      grad.addColorStop(body / fade, palette.tip);
      grad.addColorStop(1, 'rgba(0,0,0,0)'); // adds nothing under 'lighter'
      ctx.strokeStyle = grad;
    } else ctx.strokeStyle = palette.tip;
    ctx.stroke();
    const an = Math.atan2(y - g.nodeY[g.segA[last]], x - g.nodeX[g.segA[last]]);
    ctx.beginPath();
    ctx.arc(x, y, lw / 2, an - Math.PI / 2, an + Math.PI / 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Fusion glows: full for a keyed 3–30 s, then a smoothstep fade over 1.5–5 s.
  // fusionTime is sorted: binary-search the first fusion younger than GLOW_MAX.
  // A flash lights the living fusions in its pick, older ones too, at max(own glow, flash).
  let flashOn = false;
  for (let j = 0; j < HITS; j++) if (fs.env[j] > LIVE) flashOn = true;
  const ft = g.fusionTime;
  let lo = 0;
  let hi = ft.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (time - ft[mid] < GLOW_MAX) hi = mid;
    else lo = mid + 1;
  }
  for (let i = flashOn ? 0 : lo; i < ft.length; i++) {
    if (!fusionAlive(g, i)) continue;
    const key = g.fusionKey[i];
    const u =
      (time - ft[i] - (3 + 27 * hash01(key, 4))) / (1.5 + 3.5 * hash01(key, 5));
    let f = u >= 1 ? 0 : u <= 0 ? 1 : 1 - u * u * (3 - 2 * u);
    let fl = 0;
    for (let j = 0; j < HITS; j++)
      if (fs.env[j] > Math.max(LIVE, fl) && flashLit(fs, j, key, 0))
        fl = fs.env[j];
    const n = g.fusionNode[i];
    let r = 1.5 * g.fusionWidth[i];
    // a flash lights a fusion with a halo up to twice its own glow's size
    if (
      fl > f &&
      inView(g.nodeX[n], g.nodeY[n], r * (1 + fl), view, width, height)
    ) {
      f = fl;
      r *= 1 + fl;
    }
    if (f <= 0) continue; // spent; a later fusion may still shine
    glow(ctx, sprites.glow, key, g.nodeX[n], g.nodeY[n], r, f);
  }
  if (!flashOn) return;

  // A flash also lights the living branch points and crossings in its pick.
  for (let s = 0; s < g.segA.length; s++) {
    if (!branchPoint(g, s)) continue;
    const h = g.segHypha[s];
    const key = g.hyphaKey[h];
    let fl = 0;
    for (let j = 0; j < HITS; j++)
      if (fs.env[j] > Math.max(LIVE, fl) && flashLit(fs, j, key, 1))
        fl = fs.env[j];
    if (fl <= 0) continue;
    const n = g.segA[s];
    const w = Math.max(g.segWidth[s], g.segWidth[g.hyphaParentSeg[h]]);
    const r = 1.5 * (1 + fl) * w;
    if (!inView(g.nodeX[n], g.nodeY[n], r, view, width, height)) continue;
    glow(ctx, sprites.glow, key, g.nodeX[n], g.nodeY[n], r, fl);
  }
  for (let c = 0; c < g.crossOver.length; c++) {
    if (!crossAlive(g, c)) continue;
    const key = g.crossKey[c];
    let fl = 0;
    for (let j = 0; j < HITS; j++)
      if (fs.env[j] > Math.max(LIVE, fl) && flashLit(fs, j, key, 2))
        fl = fs.env[j];
    if (fl <= 0) continue;
    const w = Math.max(g.segWidth[g.crossOver[c]], g.segWidth[g.crossUnder[c]]);
    const r = 1.5 * (1 + fl) * w;
    if (!inView(g.crossX[c], g.crossY[c], r, view, width, height)) continue;
    glow(ctx, sprites.glow, key, g.crossX[c], g.crossY[c], r, fl);
  }
}

/** Whether hit k of h picks element `key` of `kind` (pulse 0; flash: fusion 0, branch point 1, crossing 2). */
function picked(h: Hits, k: number, key: number, kind: number): boolean {
  return hash01(key, h.salt[k] + kind) < h.share[k];
}

/** Whether flash hit k lights junction `key` of `kind`: picked, or its fallback. */
function flashLit(fs: Hits, k: number, key: number, kind: number): boolean {
  return (
    picked(fs, k, key, kind) ||
    (flashFbKey[k] === key && flashFbKind[k] === kind)
  );
}

// `?.`: hand-built test graphs carry no death fields
function fusionAlive(g: Growth, i: number): boolean {
  return !(g.segDeath?.[g.fusionSeg[i]] >= 0);
}

function crossAlive(g: Growth, c: number): boolean {
  return !(
    g.segDeath?.[g.crossOver[c]] >= 0 || g.segDeath?.[g.crossUnder[c]] >= 0
  );
}

/** Whether s is a living branch's first segment: a branch point at its bud node. */
function branchPoint(g: Growth, s: number): boolean {
  return (
    g.hyphaParentSeg[g.segHypha[s]] >= 0 &&
    Math.abs(g.segPos[s] - g.segLen[s]) < 1e-6 &&
    !(g.segDeath?.[s] >= 0)
  );
}

/** For each live hit whose pick holds no living element, the smallest-hash one: into pulseFb and flashFbKey/Kind. */
function fallbacks(g: Growth, ps: Hits, fs: Hits): void {
  for (let k = 0; k < HITS; k++) {
    pulseFb[k] = -1;
    if (ps.env[k] > LIVE) {
      fbHash[k] = 1;
      for (let h = 0; h < g.hyphaKey.length; h++) {
        if (g.hyphaDeath?.[h] >= 0) continue;
        const v = hash01(g.hyphaKey[h], ps.salt[k]);
        if (v < ps.share[k]) {
          pulseFb[k] = -1;
          break;
        }
        if (v < fbHash[k]) {
          fbHash[k] = v;
          pulseFb[k] = g.hyphaKey[h];
        }
      }
    }
    flashFbKey[k] = -1;
    fbHash[k] = 1;
    if (fs.env[k] > LIVE && flashPick(g, fs, k)) flashFbKey[k] = -1;
  }
}

/** Whether flash hit k picks a living junction; on the way, the smallest hash into the fallback. */
function flashPick(g: Growth, fs: Hits, k: number): boolean {
  for (let i = 0; i < g.fusionKey.length; i++)
    if (fusionAlive(g, i) && seen(fs, k, g.fusionKey[i], 0)) return true;
  for (let s = 0; s < g.segA.length; s++)
    if (branchPoint(g, s) && seen(fs, k, g.hyphaKey[g.segHypha[s]], 1))
      return true;
  for (let c = 0; c < g.crossOver.length; c++)
    if (crossAlive(g, c) && seen(fs, k, g.crossKey[c], 2)) return true;
  return false;
}

/** Whether flash hit k picks junction `key` of `kind`; else it may become the fallback. */
function seen(fs: Hits, k: number, key: number, kind: number): boolean {
  const v = hash01(key, fs.salt[k] + kind);
  if (v < fs.share[k]) return true;
  if (v < fbHash[k]) {
    fbHash[k] = v;
    flashFbKey[k] = key;
    flashFbKind[k] = kind;
  }
  return false;
}

/** Whether a glow of base radius r at world (x, y) reaches the view; glow() draws up to 1.4 r. */
function inView(
  x: number,
  y: number,
  r: number,
  view: View,
  width: number,
  height: number,
): boolean {
  const m = 1.4 * r * view.zoom;
  const sx = x * view.zoom + view.ox;
  const sy = y * view.zoom + view.oy;
  return sx > -m && sx < width + m && sy > -m && sy < height + m;
}

/** The segment of hypha h that ends at `node`, or -1. */
function incoming(g: Growth, node: number, h: number): number {
  const segs = g.nodeSegs[node];
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (g.segB[s] === node && g.segHypha[s] === h) return s;
  }
  return -1;
}

// clips on the nucleus being drawn; its first clip saves the context
let clips = 0;
// 1 once a band covers the whole nucleus being drawn: it is not drawn
const hidden = { n: 0 };

/**
 * Marks in `held` the crossings in a segment's overlay chain; a dying one's too, as a nucleus
 * still on a dying under tube lies below the living over tube.
 */
function heldBy(g: Growth): void {
  const nc = g.crossOver.length;
  if (held.length < nc) held = new Uint8Array(2 * nc);
  else held.fill(0, 0, nc);
  for (let s = 0; s < g.segA.length; s++)
    for (let c = g.segOverlay[s]; c >= 0; c = g.overlayNext[c]) held[c] = 1;
}

/**
 * Clips the nucleus at (x, y), reaching r, out of the over tube of each crossing over segment s
 * whose band reaches it, in device px: an under crossing only once its bridge is drawn (held),
 * an over one at once, as the grower's lumen already lies on top. `far`: the farthest a band
 * reaches from its crossing, + r.
 */
function clipUnder(
  ctx: CanvasRenderingContext2D,
  g: Growth,
  s: number,
  x: number,
  y: number,
  r: number,
  scale: number,
  k: number,
  ex: number,
  ey: number,
  far: number,
): void {
  for (let c = g.segCross[s]; c >= 0; c = g.crossNext[c]) {
    if (
      (!held[c] && g.crossDown?.[c]) ||
      Math.hypot(x - g.crossX[c], y - g.crossY[c]) > far
    )
      continue;
    const m = overNear(g, c, scale, x, y, r);
    if (m && overCovers(g, c, corners)) {
      hidden.n = 1;
      return;
    }
    // the nucleus's box minus the band (even-odd); capsules one by one, as their overlaps would cancel
    for (let i = 0; i < m; i++) {
      if (clips++ === 0) {
        ctx.save();
        ctx.resetTransform();
      }
      ctx.beginPath();
      ctx.rect((x - r) * k + ex, (y - r) * k + ey, 2 * r * k, 2 * r * k);
      overBand(ctx, g, c, scale, k, ex, ey, i);
      ctx.clip('evenodd');
    }
  }
}

// the box nucleusBox measured last, and its corners in world px
const nb = { long: 0, short: 0, c: 1, sn: 0, gl: 0, sens: 0 };
const corners = new Float64Array(8);

/**
 * Measures nucleus i's drawn box into `nb` and `corners`: size, squish, swell, stretch, wobble,
 * focus, angle and the tube cap.
 */
function nucleusBox(
  g: Growth,
  tr: Transport,
  sprites: Sprites,
  i: number,
  swell: number,
  pulse: number,
  speed: number,
): void {
  const sens = sensitivity(tr.uid[i]);
  const w = g.segWidth[tr.seg[i]];
  const sh = tr.shape[i];
  const focus = 0.9 + 0.1 * (1 - Math.abs(tr.z[i])); // out of focus is smaller
  let long = 2 * sprites.radius * DRAWN * tr.size[i] * focus;
  let short = long * ASPECT * (1 - tr.squish[i]) * (1 + 0.1 * Math.sin(sh));
  const s = sprites.scale;
  // thin tubes: keep the wall (1.2) and a gap (0.4) on both sides
  const cap = Math.min(MAX_FILL * w, Math.max(0.3 * w, w - 3.2 * s)) * DRAWN;
  // off-centre by lat · room: the box across the tube between the walls
  const side =
    (w - 2.4 * s - 2 * Math.abs(tr.lat[i]) * lateralRoom(w, tr.size[i], s)) *
    DRAWN;
  // rounded before the burst swell and the division, so their elongation still shows;
  // toward the cap at most, so the cap never shortens a swollen nucleus below neutral
  short += sens * swell * (Math.min(long, Math.min(cap, side)) - short);
  // the swell CV's and pulse's growth, the burst swell and the division stretch: the largest
  // one per axis, not their product
  const sv = sens * (0.5 * swell + 0.25 * pulse);
  const gl = Math.min(1, tr.glow[i]);
  long *= 1 + Math.max(sv, 0.5 * tr.split[i], SWELL_LONG * gl * gl);
  short *= 1 + Math.max(sv, SWELL_SHORT * gl * gl);
  // stretched along the motion when fast
  long *= 1 + 0.35 * Math.min(1, (Math.abs(tr.vel[i]) * speed) / (60 * s));
  const wob = ANGLE_WOBBLE * Math.sin(0.7 * sh);
  // tilted by the wobble, the long axis also reaches across the tube
  const lim = Math.min(
    cap,
    side / Math.hypot((long / short) * Math.sin(wob), Math.cos(wob)),
  );
  if (short > lim) {
    long *= lim / short;
    short = lim;
  }
  const an = tr.angle[i] + wob;
  const c = Math.cos(an);
  const sn = Math.sin(an);
  nb.long = long;
  nb.short = short;
  nb.c = c;
  nb.sn = sn;
  nb.gl = gl;
  nb.sens = sens;
  const x = tr.x[i] + tr.ox[i];
  const y = tr.y[i] + tr.oy[i];
  for (let j = 0; j < 4; j++) {
    const u = (j & 1 ? long : -long) / 2;
    const v = (j & 2 ? short : -short) / 2;
    corners[2 * j] = x + c * u - sn * v;
    corners[2 * j + 1] = y + sn * u + c * v;
  }
}

/**
 * Draws nucleus i in the box nucleusBox measured, at alpha a0 and glow min(1, burst glow +
 * s·(glow CV + pulse)): a cross-fade of the two nearest baked glow levels in one box, so integer
 * levels match the single baked draw under 'lighter'.
 */
function drawNucleus(
  ctx: CanvasRenderingContext2D,
  tr: Transport,
  sprites: Sprites,
  i: number,
  k: number,
  ex: number,
  ey: number,
  a0: number,
  glowCv: number,
  pulse: number,
): void {
  const { long, short, c, sn, gl, sens } = nb;
  ctx.setTransform(
    c * k,
    sn * k,
    -sn * k,
    c * k,
    (tr.x[i] + tr.ox[i]) * k + ex,
    (tr.y[i] + tr.oy[i]) * k + ey,
  );
  const L = Math.min(1, gl + sens * (glowCv + pulse)) * (GLOW_LEVELS - 1);
  const lo = Math.floor(L);
  const f = L - lo;
  const v = lo * NUCLEUS_VARIANTS + tr.bucket[i];
  ctx.globalAlpha = a0 * (1 - f);
  ctx.drawImage(sprites.nucleus[v], -long / 2, -short / 2, long, short);
  if (f > 0) {
    ctx.globalAlpha = a0 * f;
    ctx.drawImage(
      sprites.nucleus[v + NUCLEUS_VARIANTS],
      -long / 2,
      -short / 2,
      long,
      short,
    );
  }
}
