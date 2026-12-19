// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMycelium } from './index';
import { resolveOptions } from './options';
import { createRandom } from './random';
import {
  drawHyphae,
  drawSegs,
  repaint,
  SLOTS,
  widthClip,
} from './render/hyphae';
import { drawLive } from './render/live';
import { createSprites } from './render/sprites';
import { createGrowth, FADE_S, type Growth } from './sim/growth';
import type { Modulation } from './sim/modulation';
import { createTransport, type Transport } from './sim/transport';

// pass-through spies: the compaction test reads the live growth and the drawn ranges
const grown = vi.hoisted(() => ({ g: undefined as Growth | undefined }));
vi.mock('./sim/growth', async (orig) => {
  const m = await orig<typeof import('./sim/growth')>();
  return {
    ...m,
    createGrowth: (...a: Parameters<typeof m.createGrowth>) => {
      grown.g = m.createGrowth(...a);
      return grown.g;
    },
  };
});
const made = vi.hoisted(() => ({
  tr: undefined as Transport | undefined,
  mod: undefined as Modulation | undefined,
}));
vi.mock('./sim/transport', async (orig) => {
  const m = await orig<typeof import('./sim/transport')>();
  return {
    ...m,
    createTransport: (...a: Parameters<typeof m.createTransport>) => {
      made.tr = m.createTransport(...a);
      made.mod = a[3];
      return made.tr;
    },
  };
});
vi.mock('./render/live', async (orig) => {
  const m = await orig<typeof import('./render/live')>();
  return { ...m, drawLive: vi.fn(m.drawLive) };
});
vi.mock('./render/hyphae', async (orig) => {
  const m = await orig<typeof import('./render/hyphae')>();
  return {
    ...m,
    drawHyphae: vi.fn(m.drawHyphae),
    drawSegs: vi.fn(m.drawSegs),
    repaint: vi.fn(m.repaint),
    widthClip: vi.fn(m.widthClip),
  };
});

/** Canvases one createSprites call makes. */
const spriteCanvases = (() => {
  let k = 0;
  createSprites(resolveOptions({}, 1).palette, 1, () => {
    k++;
    return {
      getContext: () => ({
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect() {},
        drawImage() {},
      }),
    } as unknown as HTMLCanvasElement;
  });
  return k;
})();

// No-op 2D context: every method is a no-op, gradients accept color stops.
const fakeCtx = new Proxy(
  {},
  {
    get: (_, key) =>
      key === 'createLinearGradient' || key === 'createRadialGradient'
        ? () => ({ addColorStop() {} })
        : key === 'getImageData'
          ? () => ({ data: new Uint8ClampedArray(4) })
          : key === 'createImageData'
            ? (w: number, h: number) => ({
                width: w,
                height: h,
                data: new Uint8ClampedArray(w * h * 4),
              })
            : () => {},
    set: () => true,
  },
);

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let resizeCb: ResizeObserverCallback | undefined;
let intersectCb: ((e: { isIntersecting: boolean }[]) => void) | undefined;
let disconnects: number;
let reducedMotion: boolean;
let media: Map<string, () => void>;
let el: HTMLElement;

function size(w: number, h: number) {
  Object.defineProperty(el, 'clientWidth', { value: w, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: h, configurable: true });
}

/** The wrapper's band, slot, hyphae and live canvases: after the ground canvas and its grain. */
const layers = () =>
  [...(el.firstElementChild as HTMLElement).children].slice(
    2,
  ) as HTMLCanvasElement[];

function runFrame(now: number) {
  const cbs = [...frames.values()];
  frames.clear();
  for (const cb of cbs) cb(now);
}

class FakeObserver {
  // biome-ignore lint/suspicious/noExplicitAny: shared fake for both observer types
  constructor(cb: any) {
    if (this.constructor === FakeResize) resizeCb = cb;
    else intersectCb = cb;
  }
  observe() {}
  disconnect() {
    disconnects++;
  }
}
class FakeResize extends FakeObserver {}

beforeEach(() => {
  frames = new Map();
  nextFrame = 1;
  resizeCb = undefined;
  disconnects = 0;
  reducedMotion = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    fakeCtx as never,
  );
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((cb: FrameRequestCallback) => {
      frames.set(nextFrame, cb);
      return nextFrame++;
    }),
  );
  vi.stubGlobal(
    'cancelAnimationFrame',
    vi.fn((id: number) => frames.delete(id)),
  );
  media = new Map();
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reducedMotion,
    addEventListener: (_: string, cb: () => void) => media.set(q, cb),
    removeEventListener: () => media.delete(q),
  }));
  vi.stubGlobal('ResizeObserver', FakeResize);
  // happy-dom leaves the default position empty; browsers report 'static'.
  vi.stubGlobal('getComputedStyle', (e: HTMLElement) => ({
    position: e.style.position || 'static',
  }));
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  el = document.createElement('div');
  document.body.appendChild(el);
  size(400, 300);
});

afterEach(() => {
  el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createMycelium', () => {
  it('rejects a missing container', () => {
    expect(() => createMycelium(null as never)).toThrow(
      'mycelium.js: container must be an HTML element',
    );
  });

  it('rejects missing 2D context', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(() => createMycelium(el)).toThrow(
      'mycelium.js: 2D canvas context unavailable',
    );
    expect(el.children.length).toBe(0);
  });

  it('mounts one wrapper with three canvases and cleans up', () => {
    const m = createMycelium(el);
    expect(el.children.length).toBe(1);
    // ground, then band (halo, soft wall) under the hyphae, live layer on top
    expect(el.querySelectorAll('canvas').length).toBe(4);
    expect(layers()).toHaveLength(3);
    expect(el.style.position).toBe('relative');
    expect(el.style.isolation).toBe('isolate');
    expect((el.firstElementChild as HTMLElement).style.zIndex).toBe('-1');
    expect(frames.size).toBe(1);
    m.destroy();
    expect(el.children.length).toBe(0);
    expect(el.style.position).toBe('');
    expect(el.style.isolation).toBe('');
    expect(frames.size).toBe(0);
    expect(disconnects).toBe(2);
    expect(() => m.destroy()).not.toThrow();
    expect(m.burst(1)).toBe(false);
    m.set({ theme: 'green' });
    m.regrow(3);
    m.pause();
    m.resume();
    resizeCb?.([], {} as ResizeObserver);
    expect(frames.size).toBe(0);
    expect(m.seed).not.toBe(3);
  });

  it('renders at the device pixel ratio', () => {
    let onResize: (() => void) | undefined;
    const removeEventListener = vi.fn();
    const vv = {
      scale: 1.5,
      addEventListener: (_: string, cb: () => void) => {
        onResize = cb;
      },
      removeEventListener,
    };
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('visualViewport', vv);
    // fakeCtx answers `.canvas` with a function, so give each context its real canvas.
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
      function (this: HTMLCanvasElement) {
        return new Proxy(fakeCtx, {
          get: (t, k) => (k === 'canvas' ? this : Reflect.get(t, k)),
        }) as never;
      },
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const m = createMycelium(el);
    const [bc, hc, lc] = layers();
    expect(hc.width).toBe(Math.round(400 * 3));
    expect(bc.width).toBe(hc.width);
    expect(bc.height).toBe(hc.height);
    expect(lc.width).toBe(hc.width);
    vv.scale = 1;
    onResize?.();
    runFrame(0);
    expect(hc.width).toBe(400 * 3); // pinch frames coalesce until the scale settles
    vi.advanceTimersByTime(150);
    runFrame(1);
    expect(hc.width).toBe(400 * 2);
    // a ratio change without a resize (another monitor) re-arms its query
    vi.stubGlobal('devicePixelRatio', 1);
    media.get('(resolution: 2dppx)')?.();
    expect([...media.keys()]).toEqual(['(resolution: 1dppx)']);
    runFrame(2);
    expect(hc.width).toBe(400);
    expect(bc.width).toBe(400);
    m.destroy();
    vi.useRealTimers();
    expect(removeEventListener).toHaveBeenCalledWith('resize', onResize);
    expect(media.size).toBe(0);
  });

  it('keeps a non-static container position', () => {
    el.style.position = 'absolute';
    createMycelium(el).destroy();
    expect(el.style.position).toBe('absolute');
  });

  it('reports the seed', () => {
    expect(createMycelium(el, { seed: 7 }).seed).toBe(7);
    const s = createMycelium(el).seed;
    expect(Number.isInteger(s) && s >= 0 && s < 2 ** 32).toBe(true);
  });

  it('stats.fps counts the frames drawn over the last second', () => {
    size(400, 300);
    const m = createMycelium(el); // fps 30 by default
    // after the loop's start (performance.now()), or the clock skips the frames
    const t0 = performance.now() + 100;
    for (let t = 0; t <= 60; t++) runFrame(t0 + t * 34);
    expect(m.stats.fps).toBeCloseTo(1000 / 34, 0);
  });

  it('waits for a size', () => {
    size(0, 0);
    const m = createMycelium(el);
    expect(m.stats.nuclei).toBe(0);
    expect(frames.size).toBe(0);
    m.burst(1);
    m.regrow(5);
    expect(m.seed).toBe(5);
    expect(frames.size).toBe(0);
    size(400, 300);
    resizeCb?.([], {} as ResizeObserver);
    // resized before the next paint, so the old bitmap never shows stretched
    expect(el.querySelectorAll('canvas')[2].width).toBe(400);
    expect(frames.size).toBe(1);
    for (let t = 0; t < 30; t++) runFrame(1000 + t * 34);
    expect(m.stats.tips).toBeGreaterThan(0);
    expect(Number.isFinite(m.stats.frameMs)).toBe(true);
    expect(frames.size).toBe(1);
  });

  it('pauses and resumes the loop', () => {
    const m = createMycelium(el);
    m.pause();
    expect(frames.size).toBe(0);
    runFrame(0);
    expect(frames.size).toBe(0);
    m.resume();
    expect(frames.size).toBe(1);
  });

  it('stops while off-screen', () => {
    createMycelium(el);
    intersectCb?.([{ isIntersecting: false }]);
    expect(frames.size).toBe(0);
    intersectCb?.([{ isIntersecting: true }]);
    expect(frames.size).toBe(1);
  });

  it('applies a palette change to the wrapper', () => {
    const m = createMycelium(el);
    m.set({ colors: { background: ['rgb(1, 2, 3)'] } });
    expect((el.firstChild as HTMLElement).style.backgroundColor).toBe(
      'rgb(1, 2, 3)',
    );
  });

  it('one background color is plain; 2–4 show the ground and its grain', () => {
    const m = createMycelium(el, { colors: { background: ['#102030'] } });
    const wrap = el.firstElementChild as HTMLElement;
    const [gcv, grain] = wrap.children as unknown as HTMLElement[];
    expect(wrap.style.backgroundColor).toBe('#102030');
    expect(gcv.style.display).toBe('none');
    expect(grain.style.display).toBe('none');
    m.set({ colors: { background: ['#000', '#222', '#444'] } });
    expect(wrap.style.backgroundColor).toBe('#000');
    expect(gcv.style.display).toBe('');
    expect(grain.style.display).toBe('');
    expect((gcv as HTMLCanvasElement).width).toBeLessThanOrEqual(128); // low resolution, scaled up
    m.destroy();
  });

  it('a background color cannot inject CSS into the wrapper', () => {
    const bad = 'red;z-index:9999;pointer-events:auto';
    const m = createMycelium(el, { colors: { background: [bad] } });
    const wrap = el.firstElementChild as HTMLElement;
    expect(wrap.style.zIndex).toBe('-1');
    expect(wrap.style.pointerEvents).toBe('none');
    m.set({ colors: { background: [bad] } });
    expect(wrap.style.zIndex).toBe('-1');
    expect(wrap.style.pointerEvents).toBe('none');
    m.set({ colors: { background: ['url(https://example.com/x.png)'] } });
    expect(wrap.style.backgroundImage).toBe('');
    m.destroy();
  });

  it('draws once and stops with reduced motion', () => {
    reducedMotion = true;
    const m = createMycelium(el, { seed: 1 });
    expect(frames.size).toBe(0);
    expect(m.stats.done).toBe(true);
    expect(m.burst(1)).toBe(false);
    m.resume();
    expect(frames.size).toBe(0);
  });

  it('instant starts fully grown, the nuclei flow in', () => {
    reducedMotion = true; // a still: the same network, filled at once
    const still = createMycelium(el, { seed: 1, renewal: 0.5 });
    const full = still.stats.nuclei;
    still.destroy();
    reducedMotion = false;
    const m = createMycelium(el, {
      seed: 1,
      instantBranches: true,
      renewal: 0.5,
    });
    expect(m.stats.done).toBe(true);
    expect(m.stats.nuclei).toBeLessThan(full / 10);
    expect(frames.size).toBe(1);
    m.destroy();
    const filled = createMycelium(el, {
      seed: 1,
      instantBranches: true,
      instantNuclei: true,
      renewal: 0.5,
    });
    expect(filled.stats.nuclei).toBe(full);
    filled.destroy();
  });

  /** Per-context recorders: hyphae layer, live layer, band layer, then sprites. */
  function record() {
    const ctxs: {
      canvas: HTMLCanvasElement;
      clears: number;
      widths: number[];
      transforms: number[][];
    }[] = [];
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
      function (this: HTMLCanvasElement) {
        const rec = {
          canvas: this,
          clears: 0,
          widths: [] as number[],
          transforms: [] as number[][],
        };
        ctxs.push(rec);
        let a = 1;
        let lineWidth = 1;
        return new Proxy(fakeCtx, {
          get: (t, k) => {
            if (k === 'canvas') return this;
            if (k === 'lineWidth') return lineWidth;
            if (k === 'clearRect') return () => rec.clears++;
            if (k === 'stroke') return () => rec.widths.push(lineWidth * a);
            if (k === 'setTransform')
              return (...m: number[]) => {
                a = m[0];
                rec.transforms.push(m);
              };
            return Reflect.get(t, k);
          },
          set: (_, k, v) => {
            if (k === 'lineWidth') lineWidth = v;
            return true;
          },
        }) as never;
      },
    );
    return ctxs;
  }
  /** Runs frames 100 ms apart, so each one steps the simulation. */
  let clockNow = 0;
  const frame = () => {
    clockNow += 100;
    runFrame(clockNow);
  };

  it('zooming redraws the hyphae sharp', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    const hy = ctxs[0];
    for (let i = 0; i < 10 && !hy.widths.length; i++) frame();
    const first = hy.widths[0]; // segment 0's first stroke, at zoom 1
    expect(first).toBeGreaterThan(0);
    const clears = hy.clears;
    const band = ctxs[2];
    const bandClears = band.clears;
    const cw = hy.canvas.width;
    m.set({ zoom: 2 });
    hy.widths.length = 0;
    frame();
    expect(hy.clears).toBe(clears + 1);
    // the band layer is cleared and transformed with it
    expect(band.clears).toBe(bandClears + 1);
    expect(band.transforms.at(-1)).toEqual(hy.transforms.at(-1));
    expect(hy.canvas.width).toBe(cw);
    expect(hy.widths[0]).toBeCloseTo(2 * first, 9);
  });

  it('a resize scales the drawing to fit and keeps the world', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    const hy = ctxs[0];
    const g = grown.g as Growth;
    const tips = g.tips.length;
    const k = hy.transforms.at(-1)?.[0] as number;
    size(200, 100); // cover fit: max(200 / 400, 100 / 300)
    resizeCb?.([], {} as ResizeObserver);
    frame();
    expect(g.width).toBe(400);
    expect(g.height).toBe(300);
    expect(g.tips.length).toBeGreaterThanOrEqual(tips); // none stopped by the edge
    expect(hy.transforms.at(-1)?.[0]).toBeCloseTo(k / 2, 9);
    m.destroy();
  });

  it('a zoom drag redraws once per frame', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    const hy = ctxs[0];
    const clears = hy.clears;
    const n = ctxs.length;
    for (const z of [1.2, 1.5, 2, 2.5, 3]) m.set({ zoom: z });
    expect(hy.clears).toBe(clears);
    expect(ctxs.length).toBe(n); // sprites wait for the frame too
    frame();
    expect(hy.clears).toBe(clears + 1);
    expect(ctxs.length).toBe(n + spriteCanvases); // rebuilt once, at the final zoom
    frame();
    expect(hy.clears).toBe(clears + 1);
  });

  it('small zoom steps reuse the sprites', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    m.set({ zoom: 1.1 });
    frame();
    const n = ctxs.length;
    for (const z of [1.2, 1.5, 1.9]) {
      m.set({ zoom: z });
      frame();
    }
    expect(ctxs.length).toBe(n); // all round up to 2
    m.set({ zoom: 2.1 });
    frame();
    expect(ctxs.length).toBe(n + spriteCanvases);
    m.destroy();
  });

  it('rebakes the sprites once per whole zoom step', () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    m.set({ zoom: 4 }); // resolution 8, the cap
    frame();
    const n = ctxs.length;
    m.set({ zoom: 4.5 });
    frame();
    frame();
    expect(ctxs.length).toBe(n); // same step, same resolution
    m.set({ zoom: 5 });
    frame();
    frame();
    expect(ctxs.length).toBe(n + spriteCanvases);
    m.destroy();
  });

  it('a zoom drag on a 1.5x screen rebuilds the sprites once', () => {
    vi.stubGlobal('devicePixelRatio', 1.5);
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    const n = ctxs.length;
    for (const z of [1.1, 1.2, 1.3, 1.4]) m.set({ zoom: z }); // 1.5 x zoom: 2 -> 3
    expect(ctxs.length).toBe(n);
    frame();
    expect(ctxs.length).toBe(n + spriteCanvases);
    frame();
    expect(ctxs.length).toBe(n + spriteCanvases);
    m.destroy();
  });

  it('destroy releases the canvas bitmaps', () => {
    const m = createMycelium(el, { seed: 1 });
    const canvases = [...el.querySelectorAll('canvas')];
    m.destroy();
    for (const c of canvases) expect(c.width * c.height).toBe(0);
  });

  it('destroy releases the sprites rebuilt for a palette change', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    const n = ctxs.length;
    m.set({ colors: { nucleus: '#ff0000' } });
    frame();
    const sprites = ctxs.slice(n, n + spriteCanvases);
    expect(sprites).toHaveLength(spriteCanvases);
    m.destroy();
    // all but the burst gradient, which is baked into the levels and dropped
    const kept = sprites.filter((c) => c.canvas.width * c.canvas.height > 0);
    expect(kept.length).toBeLessThanOrEqual(1);
  });

  it('draws the live layer with the modulation', () => {
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    frame();
    expect(vi.mocked(drawLive).mock.lastCall?.[10]).toBe(made.mod);
    m.destroy();
  });

  it('focus is clamped to the container', () => {
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    m.set({ zoom: 2, zoomFocus: [0, 0] });
    frame();
    // world (0, 0) → screen (0, 0): the view transform has no offset
    const tf = ctxs[0].transforms.at(-1) as number[];
    expect(tf[0]).toBe(2);
    expect(tf[4]).toBe(0);
    expect(tf[5]).toBe(0);
    // unclamped: the centre stays the centre
    m.set({ zoomFocus: [0.5, 0.5] });
    frame();
    expect(ctxs[0].transforms.at(-1)).toEqual([2, 0, 0, 2, -200, -150]);
  });

  it('follows any pixel ratio up to 16 MP per layer', () => {
    vi.stubGlobal('devicePixelRatio', 4); // browser zoom 200 % on a 2× screen
    createMycelium(el);
    const [bc, hc, lc] = layers();
    expect([hc.width, bc.width, lc.width]).toEqual([1600, 1600, 1600]);
    el.replaceChildren();
    size(2000, 2000);
    vi.stubGlobal('devicePixelRatio', 10); // a deep pinch: 40 MP wanted
    createMycelium(el);
    const [, h2, l2] = layers();
    expect(h2.width * h2.height).toBeLessThanOrEqual(16e6);
    expect(h2.width).toBe(4000);
    expect(l2.width).toBe(4000);
  });

  it('zoom 8 on a 3× screen keeps the caps', () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const ctxs = record();
    clockNow = performance.now();
    const m = createMycelium(el, { seed: 1 });
    const n = ctxs.length;
    m.set({ zoom: 8 });
    frame();
    expect(ctxs[0].canvas.width).toBe(Math.round(400 * 3));
    const sprites = ctxs.slice(n);
    expect(sprites).toHaveLength(spriteCanvases);
    const px = Math.max(16, Math.ceil(8 * 1 * 8));
    for (const c of sprites) expect(c.canvas.width).toBe(px);
    expect(() => {
      frame();
      frame();
    }).not.toThrow();
    // the same resolution, but zoom step 7 rebakes the nucleus edges once
    m.set({ zoom: 7.9 });
    frame();
    frame();
    expect(ctxs.length).toBe(n + 2 * spriteCanvases);
  });

  it('regrow switches seed', () => {
    const m = createMycelium(el, { seed: 1 });
    m.regrow(9);
    expect(m.seed).toBe(9);
  });

  it('remaps the drawn cursor after a compaction', () => {
    const m = createMycelium(el, { seed: 1, tips: 3, renewal: 0 });
    let now = 0;
    const frame = () => {
      now += 1000 / 30;
      runFrame(now);
    };
    for (let i = 0; i < 400 && !m.stats.done; i++) frame();
    const g = grown.g as Growth;
    expect(g.done).toBe(true);
    const leaf = g.hyphaOrder.findIndex(
      (o, h) =>
        o >= 1 &&
        !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h),
    );
    expect(leaf).toBeGreaterThan(0);
    g.kill([leaf]);
    // past the fade, so the compaction drops the leaf's segments
    for (let i = 0; i < 9 * 30; i++) frame();
    const calls = vi.mocked(drawHyphae).mock.calls;
    const last = () => calls[calls.length - 1];
    const drawnTo = last()[4];
    expect(drawnTo).toBe(g.segA.length);
    g.compactNow();
    const kept = g.segMap.slice(0, drawnTo).filter((v) => v >= 0).length;
    expect(kept).toBeLessThan(drawnTo);
    frame();
    // incremental from the remapped cursor: nothing skipped, nothing drawn twice
    expect(last()[3]).toBe(kept);
    expect(last()[4]).toBe(g.segA.length);
  });
  describe('death on screen', () => {
    /** Per canvas: clip, stroke and clearRect counts, and its context. */
    function tally() {
      const recs = new Map<
        HTMLCanvasElement,
        { clips: number; strokes: number; clears: number; ctx: unknown }
      >();
      vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(
        function (this: HTMLCanvasElement) {
          const rec = {
            clips: 0,
            strokes: 0,
            clears: 0,
            ctx: undefined as unknown,
          };
          rec.ctx = new Proxy(fakeCtx, {
            get: (t, k) => {
              if (k === 'clip') return () => rec.clips++;
              if (k === 'stroke') return () => rec.strokes++;
              if (k === 'clearRect') return () => rec.clears++;
              return Reflect.get(t, k);
            },
            set: () => true,
          });
          recs.set(this, rec);
          return rec.ctx as never;
        },
      );
      return recs;
    }
    let now = 0;
    /** One frame of 8 steps. */
    const step = () => {
      now += (1000 * 8) / 60 + 1;
      runFrame(now);
    };
    // wrap's children: happy-dom's querySelectorAll does not keep document order after a prepend
    const canvases = layers;
    /** Slot canvases: between the band (first) and the hyphae and live layers (last two). */
    const slots = () => canvases().slice(1, -2);
    const shown = () => slots().filter((c) => c.style.display !== 'none');
    /** Runs until a cohort is on a slot; returns its cohort. */
    const untilDeath = () => {
      for (let i = 0; i < 1000 && !shown().length; i++) step();
      expect(shown().length).toBeGreaterThan(0);
      return (grown.g as Growth).dying.at(-1) as Growth['dying'][number];
    };
    const start = (o: Parameters<typeof createMycelium>[1]) => {
      // 400×300 never starts a cohort: deaths wait while regrowth can't refill them
      size(800, 600);
      vi.mocked(drawHyphae).mockClear();
      vi.mocked(drawSegs).mockClear();
      now = performance.now();
      // no nuclei: they play no part here, and drawing them makes the 5-minute run ~6× slower
      return createMycelium(el, { density: 0, ...o });
    };

    it('a death fades on a slot and repaints its region', () => {
      const recs = tally();
      const m = start({ seed: 1, renewal: 1 });
      const hy = canvases().at(-2) as HTMLCanvasElement;
      const clips = () => recs.get(hy)?.clips ?? 0;
      expect(clips()).toBe(0);
      const c = untilDeath();
      const g = grown.g as Growth;
      expect(clips()).toBeGreaterThan(0);
      const pair = shown();
      expect(pair).toHaveLength(2);
      const list = canvases();
      for (const k of pair) {
        expect(list.indexOf(k)).toBeGreaterThan(0);
        expect(list.indexOf(k)).toBeLessThan(list.indexOf(hy));
        expect(recs.get(k)?.strokes).toBeGreaterThan(0);
      }
      step();
      for (const k of pair) {
        expect(k.style.transition).toContain('7s');
        expect(k.style.opacity).toBe('0');
      }
      while (g.time - c.start < FADE_S) {
        for (const k of pair) expect(k.style.display).not.toBe('none');
        step();
      }
      for (const k of pair) expect(k.style.display).toBe('none');
      // the region is repainted once more at the fade's end (the dead ends' caps)
      expect(clips()).toBeGreaterThan(1);
      m.destroy();
    });

    it('a zoom mid-fade keeps the dying slot and the living picture', () => {
      const recs = tally();
      const m = start({ seed: 1, renewal: 1 });
      const c = untilDeath();
      const g = grown.g as Growth;
      step();
      const pair = shown();
      const main = recs.get(pair[1]);
      const strokes = main?.strokes ?? 0;
      vi.mocked(drawSegs).mockClear();
      vi.mocked(drawHyphae).mockClear();
      m.set({ zoom: 2 });
      step();
      expect(g.time - c.start).toBeLessThan(FADE_S);
      // re-rendered on its slot, still fading
      expect(main?.strokes).toBeGreaterThan(strokes);
      for (const k of pair) {
        expect(k.style.display).not.toBe('none');
        expect(k.style.opacity).toBe('0');
      }
      const slotCall = vi
        .mocked(drawSegs)
        .mock.calls.find((a) => a[0] === main?.ctx);
      expect(slotCall).toBeDefined();
      const drawnSegs = Array.from((slotCall as unknown[])[3] as number[]);
      expect(drawnSegs.sort()).toEqual([...c.segs].sort());
      // the full redraw skips them (drawHyphae skips dying segments)
      const full = vi.mocked(drawHyphae).mock.calls.find((a) => a[3] === 0);
      expect(full?.[4]).toBe(g.segA.length);
      for (const s of c.segs) expect(g.segDeath[s]).toBeGreaterThanOrEqual(0);
      m.destroy();
    });

    it('pause and a hidden tab mid-fade stay healthy', () => {
      tally();
      // our own visibility listener: dispatching the event would restart other tests' instances
      const add = vi.spyOn(document, 'addEventListener');
      const m = start({ seed: 1, renewal: 1 });
      const onVisibility = add.mock.calls.find(
        (a) => a[0] === 'visibilitychange',
      )?.[1] as () => void;
      untilDeath();
      const g = grown.g as Growth;
      m.pause();
      now += 10 * 60 * 1000;
      runFrame(now);
      m.resume();
      step();
      untilDeath();
      Object.defineProperty(document, 'hidden', {
        value: true,
        configurable: true,
      });
      onVisibility();
      expect(frames.size).toBe(0);
      now += 60 * 1000;
      runFrame(now);
      Object.defineProperty(document, 'hidden', {
        value: false,
        configurable: true,
      });
      onVisibility();
      const cohorts = g.cohortsStarted;
      expect(() => {
        for (let i = 0; i < (5 * 60 * 60) / 8; i++) {
          const before = g.cohortsStarted;
          step();
          expect(slots().length).toBeLessThanOrEqual(2 * SLOTS);
          // a slot per in-flight cohort, hidden once its fade is over
          expect(shown().length).toBe(2 * Math.min(SLOTS, g.dying.length));
          // only a slot taken this frame is still opaque
          const opaque = shown().filter((k) => k.style.opacity !== '0');
          expect(opaque.length).toBeLessThanOrEqual(
            2 * (g.cohortsStarted - before),
          );
        }
      }).not.toThrow();
      expect(g.cohortsStarted).toBeGreaterThan(cohorts);
      m.destroy();
    });

    it('a cohort past the pool still gets its end repaint (caps)', () => {
      const recs = tally();
      const m = start({ seed: 1, renewal: 0 });
      size(1600, 1000); // enough leaves for one more cohort than the pool
      resizeCb?.([], {} as ResizeObserver);
      runFrame(now);
      m.regrow(); // a resize only scales the view; the world takes the new size on regrow
      const g = grown.g as Growth;
      for (let i = 0; i < 1000 && !g.done; i++) step();
      const leaves = g.hyphaOrder
        .map((_, h) => h)
        .filter(
          (h) =>
            g.hyphaOrder[h] >= 1 &&
            !g.hyphaParentSeg.some((ps) => ps >= 0 && g.segHypha[ps] === h),
        )
        .slice(0, SLOTS + 1);
      expect(leaves).toHaveLength(SLOTS + 1);
      for (const h of leaves) g.kill([h]);
      expect(g.dying).toHaveLength(SLOTS + 1);
      const hy = canvases().at(-2) as HTMLCanvasElement;
      // cohort repaints only: each width repaint takes one widthClip
      const clips = () =>
        (recs.get(hy)?.clips ?? 0) - vi.mocked(widthClip).mock.calls.length;
      const c0 = clips();
      step();
      expect(shown()).toHaveLength(2 * SLOTS);
      expect(clips()).toBe(c0 + SLOTS + 1);
      const t0 = g.dying[0].start;
      while (g.time - t0 < FADE_S) step();
      // every cohort, the overflowing one too, is repainted once more at its fade's end
      expect(clips()).toBe(c0 + 2 * (SLOTS + 1));
      expect(shown()).toHaveLength(0);
      m.destroy();
    });

    it('a compaction keeps the drawn cursor', () => {
      const recs = tally();
      const m = start({ seed: 1, renewal: 1 });
      const c = untilDeath();
      const g = grown.g as Growth;
      while (g.time - c.start < FADE_S + 1) step();
      const hy = recs.get(canvases().at(-2) as HTMLCanvasElement);
      const clears = hy?.clears ?? 0;
      const n = g.segA.length;
      g.compactNow();
      expect(g.segA.length).toBeLessThan(n);
      step();
      // incremental: the hyphae canvas is not cleared
      expect(hy?.clears).toBe(clears);
      const calls = vi.mocked(drawHyphae).mock.calls;
      expect(calls[calls.length - 1][3]).toBeGreaterThan(0);
      m.destroy();
    });

    it('width commits repaint at most one hypha per frame', () => {
      tally();
      // no deaths, so every repaint is a width repaint; seed 5 queues 3 in 600 frames (others 0)
      const m = start({ seed: 5, tips: 3, renewal: 0 });
      const g = grown.g as Growth;
      const calls = () => vi.mocked(repaint).mock.calls.length;
      let total = 0;
      let busy = 0; // frames that left commits queued
      for (let i = 0; i < 600; i++) {
        const before = calls();
        step();
        expect(calls() - before).toBeLessThanOrEqual(1);
        total += calls() - before;
        if (g.widened.length) busy++;
      }
      expect(g.done).toBe(true);
      expect(total).toBeGreaterThan(5);
      expect(busy).toBeGreaterThan(0); // commits come in bunches: they wait their turn
      expect(g.widened).toHaveLength(0); // and drain
      m.destroy();
    });
  });

  describe('modulation', () => {
    let now = 0;
    /** One frame at the fps interval: fps 30 runs 2 steps, fps 60 one. */
    const frame = (fps: number) => {
      now += 1000 / fps;
      runFrame(now);
    };
    /** Frames until `dt` more seconds of simulation time have run. */
    const until = (fps: number, dt: number) => {
      const t = (grown.g as Growth).time + dt;
      while ((grown.g as Growth).time < t - 1e-9) frame(fps);
    };
    /** Frames until the network has a segment, so a burst can fire. */
    const sprout = (fps: number) => {
      while ((grown.g as Growth).segA.length === 0) frame(fps);
    };
    const begin = (o: Parameters<typeof createMycelium>[1]) => {
      const m = createMycelium(el, o);
      now = performance.now();
      return m;
    };

    it('passes its modulation to the transport', () => {
      const m = begin({ seed: 1 });
      expect(made.mod).toBeDefined();
      expect(made.mod?.state).toBe(m.modulation);
    });

    it('bursts have no lockout: a second one fires at once', () => {
      const m = begin({ seed: 1 });
      sprout(30);
      const fired = vi.spyOn(made.tr as Transport, 'burst');
      expect(m.burst()).toBe(true);
      expect(fired).toHaveBeenCalledWith(0.5);
      expect(m.burst(1)).toBe(true);
      expect(fired).toHaveBeenCalledTimes(2);
      expect(m.modulation.burstLock).toBe(0);
    });

    it('burst on a network with no segments yet is false and does not lock', () => {
      const m = begin({ seed: 1 });
      expect((grown.g as Growth).segA.length).toBe(0);
      expect(m.burst()).toBe(false);
      expect(m.modulation.burstLock).toBe(0);
      until(30, 1);
      expect(m.burst()).toBe(true);
    });

    it('set({ drift }) switches the drift live', () => {
      const m = begin({ seed: 1 });
      const setDrift = vi.spyOn(made.mod as Modulation, 'setDrift');
      m.set({ drift: false });
      expect(setDrift).toHaveBeenLastCalledWith(false);
    });

    it('set({ autoBursts }) switches the auto bursts live', () => {
      const m = begin({ seed: 1 });
      const set = vi.spyOn(made.mod as Modulation, 'setAutoBursts');
      m.set({ autoBursts: false });
      expect(set).toHaveBeenLastCalledWith(false);
    });

    it('modulate before grow, while paused, after destroy does not throw', () => {
      size(0, 0);
      const m = createMycelium(el, { seed: 1 });
      expect(() => m.modulate({ flow: 1, burst: 1 })).not.toThrow();
      expect(m.burst()).toBe(false); // nothing to burst yet
      m.pause();
      expect(() => m.modulate(null)).not.toThrow();
      m.destroy();
      expect(() => m.modulate({ glow: 0 })).not.toThrow();
      expect(m.burst()).toBe(false);
    });

    it('regrow keeps pins and clears the lockout', () => {
      const m = begin({ seed: 1, drift: false });
      m.modulate({ flow: 1 });
      until(30, 1);
      expect(m.modulation.flow).toBe(1);
      expect(m.burst()).toBe(true);
      m.regrow();
      expect(m.modulation.burstLock).toBe(0);
      until(30, 1); // released, flow would slew back to 0.5 at 0.8/s
      expect(m.modulation.flow).toBe(1);
      expect(m.burst()).toBe(true);
    });

    it('drift:false and no modulate gives the same nuclei positions as before', () => {
      const m = begin({ seed: 1, drift: false, autoBursts: false });
      until(30, 30);
      const tr = made.tr as Transport;
      expect(made.mod).toBeDefined();
      const steps = Math.round((grown.g as Growth).time * 60);
      // the reference without a modulation object, on the same seed and size
      const o = resolveOptions({ seed: 1, drift: false }, 0);
      const g = createGrowth(
        { ...o, width: 400, height: 300 },
        createRandom(1),
        createRandom(1 ^ 0x85ebca6b),
      );
      const ref = createTransport(g, o, createRandom(1 ^ 0x9e3779b9));
      for (let k = 0; k < steps; k++) {
        g.step(1 / 60);
        ref.step(1 / 60);
      }
      expect(tr.count).toBeGreaterThan(0);
      expect(tr.count).toBe(ref.count);
      for (const k of ['x', 'y', 'seg', 't'] as const)
        expect(tr[k].slice(0, tr.count)).toEqual(ref[k].slice(0, ref.count));
      m.destroy();
    });

    it('the grown shape ignores drift', () => {
      const shape = (drift: boolean) => {
        const m = begin({ seed: 1, drift });
        const g = grown.g as Growth;
        for (let i = 0; i < 2000 && !g.done; i++) frame(30);
        expect(g.done).toBe(true);
        m.destroy();
        return [g.segA, g.segB, g.nodeX, g.nodeY, g.segWidth];
      };
      expect(shape(true)).toEqual(shape(false));
    });

    /** The live canvas, its `style.filter` writes logged; mod.step stubbed so hue stays as set. */
    const hueRig = () => {
      const m = begin({ seed: 1 });
      vi.spyOn(made.mod as Modulation, 'step').mockImplementation(() => {});
      const lc = layers()[2] as HTMLElement;
      const writes: string[] = [];
      const style = {
        get filter() {
          return writes.at(-1) ?? '';
        },
        set filter(v: string) {
          writes.push(v);
        },
      };
      Object.defineProperty(lc, 'style', { value: style });
      const hue = (v: number) => {
        (made.mod as Modulation).state.hue = v;
        frame(30);
      };
      return { m, writes, hue, lc };
    };

    it('hue filter writes only on a step change', () => {
      const { writes, hue } = hueRig();
      hue(0.5);
      hue(0.5);
      expect(writes).toEqual([]);
      hue(0.505);
      hue(0.506);
      expect(writes).toEqual(['hue-rotate(0.5deg)']);
      hue(1);
      hue(0.5);
      hue(0);
      expect(writes).toEqual([
        'hue-rotate(0.5deg)',
        'hue-rotate(40deg)',
        'hue-rotate(0deg)',
        'hue-rotate(-40deg)',
      ]);
      expect(writes).not.toContain('none');
    });

    it('filter survives set({ colors })', () => {
      const { m, writes, hue, lc } = hueRig();
      hue(1);
      m.set({ colors: { nucleus: '#ff0000' } });
      hue(1);
      expect(writes).toEqual(['hue-rotate(40deg)']);
      expect(lc.style.filter).toBe('hue-rotate(40deg)');
    });

    it('reduced motion: modulate is a no-op, burst is false', () => {
      reducedMotion = true;
      const m = createMycelium(el, { seed: 1 });
      const latch = vi.spyOn(made.mod as Modulation, 'latch');
      m.modulate({ flow: 1, burst: 1 });
      expect(latch).not.toHaveBeenCalled();
      expect(m.burst()).toBe(false);
      expect(m.modulation.burstLock).toBe(0);
    });
  });
});
