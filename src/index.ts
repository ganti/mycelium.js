import { createClock, STEP } from './clock';
import {
  applyLive,
  type LiveOptions,
  type MyceliumOptions,
  resolveOptions,
} from './options.js';
import { createRandom } from './random';
import { createGround, GRAIN, GROUND_PX, type Ground } from './render/ground';
import {
  clipBox,
  deathClip,
  drawHyphae,
  drawSegs,
  repaint,
  SLOTS,
  widthClip,
} from './render/hyphae';
import { drawLive } from './render/live';
import { createSprites } from './render/sprites';
import { type Cohort, createGrowth, FADE_S, type Growth } from './sim/growth';
import {
  createModulation,
  type ModulateValues,
  type ModulationState,
} from './sim/modulation.js';
import { createTransport, type Transport } from './sim/transport';

// .js extensions on public types: node16 consumers resolve the emitted .d.ts imports literally.
export type {
  BackgroundPattern,
  Grows,
  LiveOptions,
  MyceliumOptions,
  Targets,
  ThemeName,
  Vec2,
} from './options.js';
export type {
  CvKey,
  GateKey,
  ModulateValues,
  ModulationState,
} from './sim/modulation.js';

export interface Mycelium {
  /** The seed in use (random if none was given). */
  readonly seed: number;
  /** One object, mutated in place every drawn frame. */
  readonly stats: {
    /** simMs + drawMs. */
    frameMs: number;
    /** The fixed simulation steps of the frame. */
    simMs: number;
    /** Drawing the frame. */
    drawMs: number;
    /** Frames drawn per second, over the last second. */
    fps: number;
    nuclei: number;
    tips: number;
    done: boolean;
  };
  /** Starts a burst (strength 0–1); false before the first segment or with 16 bursts running. */
  burst(strength?: number): boolean;
  /** Latches CVs (a number pins, null releases) and gate hits; null releases every CV. */
  modulate(values: ModulateValues | null): void;
  /** The live CVs, envelopes and lockout, mutated in place every simulation step. */
  readonly modulation: ModulationState;
  /** Changes live options without regrowing. */
  set(options: LiveOptions): void;
  /** Starts over, with the same seed if omitted. */
  regrow(seed?: number): void;
  pause(): void;
  resume(): void;
  /** Removes the canvases, observers and animation loop. */
  destroy(): void;
}

const MAX_SETTLE_STEPS = 60 * 300;
const FADE_CSS = `opacity ${FADE_S}s linear`;

/** A fading cohort's own canvas pair. */
interface Slot {
  b: HTMLCanvasElement;
  m: HTMLCanvasElement;
  bctx: CanvasRenderingContext2D;
  mctx: CanvasRenderingContext2D;
  c: Cohort | undefined;
  clip: number[];
  armed: boolean;
}

export function createMycelium(
  container: HTMLElement,
  options?: MyceliumOptions,
): Mycelium {
  if (container?.nodeType !== 1)
    throw new Error('mycelium.js: container must be an HTML element');
  const doc = container.ownerDocument;
  let o = resolveOptions(options, (Math.random() * 2 ** 32) >>> 0);
  let seed = o.seed;

  const makeCanvas = (w: number, h: number) => {
    const c = doc.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const wrap = doc.createElement('div');
  wrap.style.cssText =
    'position:absolute;inset:0;z-index:-1;overflow:hidden;pointer-events:none';
  const layer = (cssText: string) => {
    const c = makeCanvas(0, 0);
    c.style.cssText = cssText;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('mycelium.js: 2D canvas context unavailable');
    return [c, ctx] as const;
  };
  const full = 'position:absolute;inset:0;width:100%;height:100%';
  const [hc, hctx] = layer(full);
  const [lc, lctx] = layer(full);
  // halo and soft wall band, under the hyphae; same size and transform as hctx
  const [bc, bctx] = layer(full);
  // the ground: 2–4 background colors as a slowly moving low-resolution field, grain over it
  const [gcv, gctx] = layer(full);
  const grain = doc.createElement('div');
  grain.style.cssText = `${full};mix-blend-mode:overlay`;
  wrap.append(gcv, grain, bc, hc, lc);

  const pos = getComputedStyle(container).position;
  const oldPos =
    pos === 'static' || pos === '' ? container.style.position : null;
  const oldIsolation = container.style.isolation;
  container.style.isolation = 'isolate';
  if (oldPos !== null) container.style.position = 'relative';
  container.prepend(wrap);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const clock = createClock(o.fps);
  const fpsWin = { start: 0, n: 0 }; // object fields: a double in a closure slot allocates
  const stats = {
    frameMs: 0,
    simMs: 0,
    drawMs: 0,
    fps: 0,
    nuclei: 0,
    tips: 0,
    done: false,
  };
  // Pinch-zoom changes visualViewport.scale, not devicePixelRatio.
  const ratio = () =>
    (devicePixelRatio || 1) * (globalThis.visualViewport?.scale ?? 1);
  // The canvas ratio follows browser zoom and pinch, up to 16 MP per layer bitmap.
  const budgetRatio = (cw: number, ch: number) =>
    Math.min(ratio(), Math.sqrt(16e6 / (cw * ch)));
  let hpr = budgetRatio(container.clientWidth, container.clientHeight);
  // Sprite resolution follows the zoom: sharp when magnified, capped at 8.
  let spr = Math.min(8, Math.ceil(hpr * o.zoom));
  // Nucleus edges sharpen per whole zoom step, so a wheel zoom rebakes rarely.
  let sz = Math.max(1, Math.floor(o.zoom));
  let sprites = createSprites(o.palette, o.scale, makeCanvas, spr, sz);
  const syncSprites = (force: boolean) => {
    const r = Math.min(8, Math.ceil(hpr * view.zoom));
    const z = Math.max(1, Math.floor(view.zoom));
    if (!force && r === spr && z === sz) return;
    spr = r;
    sz = z;
    sprites = createSprites(o.palette, o.scale, makeCanvas, r, z);
  };
  // One object, mutated in place: screen = world × zoom + (ox, oy).
  const view = { zoom: 1, ox: 0, oy: 0 };
  /** World size, fixed at grow(): a resize scales the world to cover the container. */
  let gw = 0;
  let gh = 0;
  /** Centres `focus`, clamped so the view stays inside the world, then fits the world. */
  const setView = () => {
    const z = o.zoom;
    const k = gw ? Math.max(w / gw, h / gh) : 1;
    const c = (f: number, size: number) =>
      size / 2 -
      Math.min(size - size / (2 * z), Math.max(size / (2 * z), f * size)) * z;
    view.zoom = k * z;
    view.ox = k * c(o.focus[0], gw) + (w - gw * k) / 2;
    view.oy = k * c(o.focus[1], gh) + (h - gh * k) / 2;
  };
  let redraw = false; // a full hyphae redraw is due on the next animation frame
  let redrawRaf = 0;
  let g: Growth | undefined;
  let tr: Transport | undefined;
  const mod = createModulation(
    seed,
    o.drift,
    (s) => tr?.burst(s) ?? false,
    o.autoBursts,
  );
  mod.setDensity(o.density);
  // hue: −40…+40° in 0.25° steps; the filter stays unset until hue first leaves neutral (160)
  const hueFilters = Array.from(
    { length: 321 },
    (_, i) => `hue-rotate(${(i - 160) / 4}deg)`,
  );
  let hueStep = 160;
  let drawn = 0;
  /** `g.compactions` when `drawn` was last valid. */
  let compactions = 0;
  let w = 0;
  let h = 0;
  let ground: Ground | null = null;
  let gimg: ImageData | null = null;
  // object fields, not closure lets: a double stored in a closure slot allocates
  const gs = { t: 0, steps: 0 }; // ground time (s), simulation steps since its last draw
  let raf = 0;
  let resizeRaf = 0;
  let paused = false;
  let visible = true;
  let dead = false;
  const slots: Slot[] = [];
  /** `g.cohortsStarted` already given a slot. */
  let seen = 0;
  const near: number[] = []; // repaint scratch
  const wclip: number[] = []; // width repaint clip, reused
  /** Ended cohorts' clips awaiting the repaint that draws the dead ends' caps. */
  const due: number[][] = [];
  /** Cohorts that found no free slot: they only wait for that end repaint. */
  const orphans: { start: number; clip: number[] }[] = [];

  /** After a compaction: the drawn prefix is the kept segments below the old cursor. */
  function syncCursor(g: Growth) {
    if (g.compactions === compactions) return;
    if (g.compactions - compactions === 1) {
      let d = 0;
      for (let s = 0; s < drawn; s++) if (g.segMap[s] >= 0) d++;
      drawn = d;
    } else drawn = 0; // segMap covers only the latest compaction
    compactions = g.compactions;
  }

  const css = (s: Slot, k: 'display' | 'opacity' | 'transition', v: string) => {
    s.b.style[k] = v;
    s.m.style[k] = v;
  };

  /** Draws a slot's cohort through the view, on canvases covering its visible clip box. */
  function paint(s: Slot) {
    if (!g || !s.c) return;
    const [x0, y0, x1, y1] = clipBox(s.clip);
    const z = view.zoom;
    const l = Math.max(0, Math.floor(x0 * z + view.ox) - 1);
    const t = Math.max(0, Math.floor(y0 * z + view.oy) - 1);
    const r = Math.max(l, Math.min(w, Math.ceil(x1 * z + view.ox) + 1));
    const b = Math.max(t, Math.min(h, Math.ceil(y1 * z + view.oy) + 1));
    for (const c of [s.b, s.m]) {
      c.width = Math.round((r - l) * hpr);
      c.height = Math.round((b - t) * hpr);
      c.style.left = `${l}px`;
      c.style.top = `${t}px`;
      c.style.width = `${r - l}px`;
      c.style.height = `${b - t}px`;
    }
    const k = hpr * z;
    s.bctx.setTransform(k, 0, 0, k, hpr * (view.ox - l), hpr * (view.oy - t));
    s.mctx.setTransform(k, 0, 0, k, hpr * (view.ox - l), hpr * (view.oy - t));
    const segs = [...s.c.segs].sort((p, q) => p - q);
    drawSegs(s.mctx, s.bctx, g, segs, segs.length, o.palette, o.scale);
  }

  /** Slot pool, created as needed: all slot bands under all slot mains, under the hyphae. */
  function takeSlot(): Slot | undefined {
    let s = slots.find((q) => !q.c);
    if (!s && slots.length < SLOTS) {
      const [b, bx] = layer('position:absolute');
      const [m, mx] = layer('position:absolute');
      wrap.insertBefore(b, slots[0]?.m ?? hc);
      wrap.insertBefore(m, hc);
      s = {
        b,
        m,
        bctx: bx,
        mctx: mx,
        c: undefined,
        clip: [],
        armed: false,
      };
      slots.push(s);
    }
    return s;
  }

  function endSlot(s: Slot) {
    s.c = undefined;
    s.b.width = s.m.width = 0;
    css(s, 'display', 'none');
  }

  /** Before the hyphae draw: ends fades (the sim's burial test); re-renders slots on a full redraw. */
  function syncSlots(g: Growth) {
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s.c && g.time - s.c.start >= FADE_S) {
        endSlot(s);
        if (drawn) due.push(s.clip); // a full redraw draws the caps itself
      }
    }
    for (let i = orphans.length - 1; i >= 0; i--)
      if (g.time - orphans[i].start >= FADE_S) {
        if (drawn) due.push(orphans[i].clip);
        orphans.splice(i, 1);
      }
    // a cohort that started and ended between two draws is still on the hyphae canvas
    if (g.cohortsStarted - seen > g.dying.length) {
      drawn = 0;
      seen = g.cohortsStarted - g.dying.length;
    }
    if (!drawn) for (const s of slots) paint(s);
  }

  /**
   * After the hyphae draw: ended slots' regions again, now with the closed ends of dead ends
   * (segCapAt); new cohorts onto a slot, and repainted away on the hyphae canvas.
   */
  function newCohorts(g: Growth) {
    while (due.length)
      repaint(
        hctx,
        bctx,
        g,
        due.pop() as number[],
        drawn,
        o.palette,
        o.scale,
        near,
      );
    for (
      let i = g.dying.length - (g.cohortsStarted - seen);
      i < g.dying.length;
      i++
    ) {
      const c = g.dying[i];
      const clip = deathClip(g, c.segs, o.scale);
      // shortcut: with all slots fading, the cohort only gets its repaints (it vanishes); more
      // slots if cohorts come faster than SLOTS per FADE_S
      const s = takeSlot();
      if (!s) orphans.push({ start: c.start, clip });
      else {
        s.c = c;
        s.clip = clip;
        s.armed = false;
        css(s, 'transition', 'none');
        css(s, 'opacity', '1');
        css(s, 'display', '');
        paint(s);
      }
      repaint(hctx, bctx, g, clip, drawn, o.palette, o.scale, near);
    }
    seen = g.cohortsStarted;
  }

  function draw() {
    if (!g || !tr) return;
    syncSprites(false); // here, not in set(): a zoom drag rebuilds them once per frame
    syncCursor(g);
    syncSlots(g);
    const k = hpr * view.zoom;
    for (let i = 0; i < 2; i++) {
      const c = i ? bctx : hctx;
      c.setTransform(hpr, 0, 0, hpr, 0, 0);
      // +1: the bitmap is round(w × ratio) px, which may reach past w × ratio
      if (!drawn) c.clearRect(0, 0, w + 1, h + 1);
      // Set once per call, so incremental chunks and a full redraw share the view.
      c.setTransform(k, 0, 0, k, hpr * view.ox, hpr * view.oy);
    }
    const full = !drawn;
    const segs = g.segA.length;
    drawHyphae(hctx, bctx, g, drawn, segs, o.palette, o.scale);
    drawn = segs;
    redraw = false;
    newCohorts(g);
    // width commits: a full redraw drew them all; else one hypha per frame, oldest first
    if (full) g.widened.length = 0;
    else {
      const wh = g.widened.shift();
      if (wh !== undefined && g.hyphaDeath[wh] < 0)
        repaint(
          hctx,
          bctx,
          g,
          wclip,
          drawn,
          o.palette,
          o.scale,
          near,
          widthClip(g, wh, o.scale, wclip),
        );
    }
    const hs = Math.round(320 * mod.state.hue);
    if (hs !== hueStep) {
      hueStep = hs;
      lc.style.filter = hueFilters[hs];
    }
    drawLive(lctx, g, tr, sprites, o.palette, w, h, hpr, view, g.time, mod);
    stats.nuclei = tr.count;
    stats.tips = g.tips.length;
    stats.done = g.done;
  }

  // Bound once: the steady-state loop allocates nothing.
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const n = clock.tick(now);
    if (!(n || redraw) || !g || !tr) return;
    // a frame after a slot shows its cohort: fade it out (CSS needs opacity 1 drawn first)
    for (let i = 0; i < slots.length; i++)
      if (slots[i].c && !slots[i].armed) {
        slots[i].armed = true;
        css(slots[i], 'transition', FADE_CSS);
        css(slots[i], 'opacity', '0');
      }
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      g.step(STEP);
      syncCursor(g); // segMap covers the latest compaction only
      mod.step(STEP);
      tr.step(STEP);
    }
    // the ground moves slowly: about 15 redraws a second are plenty
    if (ground && o.groundMotion > 0) {
      gs.t += n * STEP * o.groundMotion;
      gs.steps += n;
      if (gs.steps >= 4) drawGround();
    }
    const t1 = performance.now();
    draw();
    stats.simMs = t1 - t0;
    stats.drawMs = performance.now() - t1;
    stats.frameMs = stats.simMs + stats.drawMs;
    if (fpsWin.start === 0) fpsWin.start = now;
    fpsWin.n++;
    if (now - fpsWin.start >= 1000) {
      stats.fps = (1000 * fpsWin.n) / (now - fpsWin.start);
      fpsWin.start = now;
      fpsWin.n = 0;
    }
  };

  const redrawFrame = () => {
    redrawRaf = 0;
    if (redraw) draw();
  };

  /** Starts or stops the loop to match the pause conditions. */
  function run() {
    const go = g && !dead && !reduced && !paused && visible && !doc.hidden;
    if (go && !raf) {
      clock.reset(performance.now());
      raf = requestAnimationFrame(frame);
    } else if (!go && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  /** CSS colors to [r, g, b, …] through a 1 × 1 canvas, so any CSS color works. */
  function toRgb(list: string[]): number[] {
    const c = makeCanvas(1, 1).getContext('2d', { willReadFrequently: true });
    const out: number[] = [];
    for (const col of list) {
      if (!c) {
        out.push(0, 0, 0);
        continue;
      }
      c.clearRect(0, 0, 1, 1);
      c.fillStyle = '#000';
      c.fillStyle = col;
      c.fillRect(0, 0, 1, 1);
      const d = c.getImageData(0, 0, 1, 1).data;
      out.push(d[0], d[1], d[2]);
    }
    return out;
  }

  let grainSet = false;
  function setGround() {
    const bg = o.palette.background;
    wrap.style.backgroundColor = bg[0];
    ground = bg.length > 1 ? createGround(o.ground, toRgb(bg), seed) : null;
    gcv.style.display = grain.style.display = ground ? '' : 'none';
    if (ground && !grainSet) {
      grainSet = true;
      grain.style.backgroundImage = `url(${grainTile()})`;
    }
    grain.style.opacity = String(GRAIN[o.ground]);
    sizeGround();
  }

  /** A 160 px tile of grey noise with a few bright specks, for the grain layer. */
  function grainTile(): string {
    const S = 160;
    const c = makeCanvas(S, S);
    const x = c.getContext('2d');
    if (!x || typeof c.toDataURL !== 'function') return '';
    const r = createRandom(0x51ed);
    const im = x.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      const v = 128 + (r() - 0.5) * 120 + (r() < 0.012 ? 90 : 0);
      im.data[4 * i] = im.data[4 * i + 1] = im.data[4 * i + 2] = v;
      im.data[4 * i + 3] = 255;
    }
    x.putImageData(im, 0, 0);
    return c.toDataURL();
  }

  function sizeGround() {
    if (!ground || !w) return;
    const k = GROUND_PX / Math.max(w, h);
    gcv.width = Math.max(2, Math.round(w * k));
    gcv.height = Math.max(2, Math.round(h * k));
    gimg = gctx.createImageData(gcv.width, gcv.height);
    drawGround();
  }

  function drawGround() {
    gs.steps = 0;
    if (!ground || !gimg) return;
    ground.fill(gimg.data, gimg.width, gimg.height, gs.t);
    gctx.putImageData(gimg, 0, 0);
  }

  function grow() {
    gw = w;
    gh = h;
    gs.t = 0;
    setGround(); // seeded: a new seed drifts its own way
    setView();
    g = createGrowth(
      { ...o, width: w, height: h },
      createRandom(seed),
      createRandom(seed ^ 0x85ebca6b),
    );
    mod.reset(seed);
    tr = createTransport(
      g,
      // instant: the network is there at once, the nuclei stream in; reduced motion's still shows them
      {
        ...o,
        radial: o.grows === 'radial' ? 1 : 0,
        prime: reduced || !o.instant || o.instantNuclei,
      },
      createRandom(seed ^ 0x9e3779b9),
      mod,
    );
    drawn = 0;
    compactions = 0;
    seen = 0;
    for (const s of slots) if (s.c) endSlot(s);
    due.length = orphans.length = 0;
    if (reduced || o.instant) {
      for (let i = 0; i < MAX_SETTLE_STEPS && !g.done; i++) g.step(STEP);
      tr.step(0);
    }
    draw();
    run();
  }

  function applySize() {
    resizeRaf = 0;
    const cw = container.clientWidth;
    const ch = container.clientHeight;
    if (!(cw > 0 && ch > 0 && Number.isFinite(cw + ch))) return;
    const nh = budgetRatio(cw, ch);
    if (cw === w && ch === h && nh === hpr) return;
    w = cw;
    h = ch;
    hpr = nh;
    setView();
    bc.width = hc.width = lc.width = Math.round(w * hpr);
    bc.height = hc.height = lc.height = Math.round(h * hpr);
    if (!g) return grow();
    sizeGround();
    drawn = 0;
    draw();
  }

  const onViewport = () => {
    if (!resizeRaf && !dead) resizeRaf = requestAnimationFrame(applySize);
  };
  // Pinch-zoom fires every frame; resize canvases once the scale settles.
  let zoomTimer: ReturnType<typeof setTimeout> | undefined;
  const onZoom = () => {
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(onViewport, 150);
  };
  // devicePixelRatio changes without a resize (another monitor, browser zoom).
  let dprQuery: MediaQueryList | undefined;
  const watchDpr = () => {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    dprQuery.addEventListener('change', onDpr);
  };
  const onDpr = () => {
    watchDpr();
    onViewport();
  };
  // At once, before the paint: a frame later the old bitmap shows stretched to the new box.
  const ro = new ResizeObserver(() => {
    if (!dead) applySize();
  });
  const io = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    run();
  });
  ro.observe(container);
  io.observe(wrap);
  doc.addEventListener('visibilitychange', run);
  globalThis.visualViewport?.addEventListener('resize', onZoom);
  watchDpr();
  applySize();

  return {
    get seed() {
      return seed;
    },
    stats,
    get modulation() {
      return mod.state;
    },
    burst(strength = 0.5) {
      return !dead && !reduced && mod.requestBurst(strength, true);
    },
    modulate(values) {
      if (!dead && !reduced) mod.latch(values);
    },
    set(live) {
      if (dead) return;
      const { background: oldBg, ...oldTubes } = o.palette;
      const old = JSON.stringify(oldTubes);
      const oldGround = `${oldBg} ${o.ground}`;
      const oldView = `${o.zoom} ${o.focus}`;
      o = applyLive(o, live);
      // setParams copies only finite numbers; non-live keys keep their values.
      g?.setParams(o);
      tr?.setParams(o);
      mod.setDrift(o.drift);
      mod.setAutoBursts(o.autoBursts);
      mod.setDensity(o.density);
      clock.setFps(o.fps);
      const { background, ...tubes } = o.palette;
      const paletteChanged = JSON.stringify(tubes) !== old;
      if (`${o.zoom} ${o.focus}` !== oldView) {
        setView();
        // Coalesced: a slider drag gives at most one full redraw per frame.
        drawn = 0;
        redraw = true;
        if (!raf && !redrawRaf) redrawRaf = requestAnimationFrame(redrawFrame);
      }
      if (paletteChanged) {
        syncSprites(true);
        drawn = 0;
        draw();
      }
      // the ground alone: only its own layer changes, the mycelium is not redrawn
      if (paletteChanged || `${background} ${o.ground}` !== oldGround)
        setGround();
    },
    regrow(s) {
      if (dead) return;
      if (typeof s === 'number' && Number.isFinite(s)) seed = s >>> 0;
      if (w) grow();
    },
    pause() {
      paused = true;
      run();
    },
    resume() {
      paused = false;
      run();
    },
    destroy() {
      if (dead) return;
      dead = true;
      run();
      cancelAnimationFrame(resizeRaf);
      cancelAnimationFrame(redrawRaf);
      clearTimeout(zoomTimer);
      dprQuery?.removeEventListener('change', onDpr);
      ro.disconnect();
      io.disconnect();
      doc.removeEventListener('visibilitychange', run);
      globalThis.visualViewport?.removeEventListener('resize', onZoom);
      wrap.remove();
      // free the bitmaps now rather than at garbage collection
      for (const c of [hc, bc, lc, gcv, ...slots.flatMap((q) => [q.b, q.m])])
        c.width = c.height = 0;
      for (const c of [...sprites.nucleus, ...sprites.glow] as (
        | HTMLCanvasElement
        | OffscreenCanvas
      )[])
        c.width = c.height = 0;
      if (oldPos !== null) container.style.position = oldPos;
      container.style.isolation = oldIsolation;
    },
  };
}
