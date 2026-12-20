// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Analysis,
  compile,
  DEFAULT_CONFIG,
  type MusicConfig,
  type MusicHandle,
  normalizeConfig,
  type Trigger,
} from '../../audio/index';
import { createDaw, type Daw } from './daw';
import { drawLane } from './draw';
import { createFront, detentDrag, knob } from './front';
import { beatsText, gapText, RULES, SIGNALS, swapOutput } from './model';
import { createOutputs, drumStep, lampFit, padJack } from './outputs';

// happy-dom has no 2D canvas
vi.mock('../id3', () => ({ fallbackCover: () => '' }));
vi.mock('../covers', () => ({
  trackTags: async (url: string) => ({
    cover: `blob:cover-${url}`,
    title: 'Tagged',
    artist: 'Someone',
    year: '2021',
  }),
}));

const N = 200;
const DT = 0.02;
const curve = (f: (i: number) => number) =>
  Float32Array.from({ length: N }, (_, i) => f(i));
const wave = curve((i) => 0.5 + 0.5 * Math.sin(i / 7));

function analysis(): Analysis {
  return {
    dt: DT,
    frames: N,
    duration: N * DT,
    bpm: 120,
    beats: Float64Array.from({ length: 8 }, (_, i) => i * 0.5),
    onsets: Float64Array.from([0.3, 1.1, 2.5]),
    onsetStrength: Float64Array.from([0.9, 0.6, 0.8]),
    loud: wave,
    low: wave,
    mid: wave,
    high: wave,
    bright: wave,
    flux: wave,
    rmsDb: curve(() => -12),
    centroid: curve(() => 1500),
    spec: new Float32Array(N * 56),
    specMean: new Float32Array(56),
    waveMin: curve(() => -0.5),
    waveMax: curve(() => 0.5),
    waveRms: curve(() => 0.3),
    fine: new Float32Array(N * 72),
    fineHz: new Float32Array(72),
    crossover: [150, 2000],
  };
}

function fakeAudio() {
  const t = new EventTarget() as EventTarget & {
    paused: boolean;
    currentTime: number;
    currentSrc: string;
    play(): Promise<void>;
    pause(): void;
  };
  t.paused = true;
  t.currentTime = 0;
  t.currentSrc = '';
  t.play = vi.fn(async () => {
    t.paused = false;
  });
  t.pause = vi.fn(() => {
    t.paused = true;
  });
  return t;
}

// every DAW keeps its window listeners; hidden, an old one skips the rebuild each resize asks for, which ran the file out of memory
let lastDaw: Daw | null = null;
function setup(
  duration = N * DT,
  ready = true,
  loop: [number, number] | null = null,
) {
  lastDaw?.hide();
  // a beat every 0.5 s over the whole track, as the tracker gives
  const beats = Float64Array.from({ length: duration * 2 }, (_, i) => i / 2);
  let a: Analysis | null = ready ? { ...analysis(), duration, beats } : null;
  let cfg: MusicConfig = DEFAULT_CONFIG;
  const handle = {
    ready: Promise.resolve(),
    analysis: () => a,
    program: () => (a ? compile(a, cfg) : null),
    setConfig: vi.fn(),
    onStatus: vi.fn(),
    setTarget: vi.fn(),
    detach: vi.fn(),
  } as MusicHandle;
  const onBack = vi.fn();
  const random = vi.fn();
  const onReady = vi.fn();
  const setConfig = vi.fn((c: MusicConfig) => {
    cfg = normalizeConfig(c);
  });
  const setLoop = vi.fn();
  const audio = fakeAudio();
  const root = document.createElement('section');
  root.hidden = true;
  document.body.replaceChildren(root);
  const daw = createDaw(root, {
    audio: audio as unknown as HTMLMediaElement,
    handle: () => handle,
    config: () => cfg,
    setConfig,
    tracks: [{ name: 'A - One.mp3', url: '/a.mp3' }],
    pickTrack: vi.fn(),
    onBack,
    onReady,
    random,
    loop: () => loop,
    setLoop,
  });
  daw.show();
  lastDaw = daw;
  const analysed = () => {
    a = { ...analysis(), duration, beats };
    daw.refresh();
  };
  return {
    root,
    daw,
    audio,
    setConfig,
    onBack,
    onReady,
    random,
    handle,
    analysed,
    setLoop,
  };
}

const using = (triggers: Trigger[]) => {
  const s = setup();
  s.setConfig({ ...DEFAULT_CONFIG, triggers });
  s.daw.refresh();
  return s;
};
const cross = {
  source: 'loud',
  rule: 'cross',
  output: 'burst',
  thr: 0.7,
  gap: 0.333,
} as const;
const openT = (root: HTMLElement, i: number) =>
  (root.querySelector(`.front .tmod[data-i="${i}"]`) as HTMLElement).click();
const opened = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.front .tmod:not(.mini)')].map((m) =>
    Number(m.dataset.i),
  );
const cv = {
  source: 'loud',
  rule: 'cv',
  output: 'glow',
  att: 0.02,
  rel: 0.4,
  omin: 0,
  omax: 1,
} as const;

describe('createDaw', () => {
  it('the play key shows play once a new track empties the audio', () => {
    const { root, audio } = setup();
    const key = root.querySelector('.play') as HTMLButtonElement;
    audio.paused = false;
    audio.dispatchEvent(new Event('play'));
    expect(key.getAttribute('aria-label')).toBe('Pause');
    audio.paused = true; // the load algorithm sets paused and fires emptied, no pause event
    audio.dispatchEvent(new Event('emptied'));
    expect(key.textContent).toBe('▶');
    expect(key.getAttribute('aria-label')).toBe('Play');
  });

  it('builds one module row per source and one trigger row per trigger', () => {
    const { root } = setup();
    // the overview carries the beats; then onsets, loud, low, mid, high, bright, flux
    expect(root.querySelectorAll('.h').length).toBe(8);
    expect(root.querySelectorAll('.dev').length).toBe(
      DEFAULT_CONFIG.triggers.length,
    );
    expect(root.querySelectorAll('.obox').length).toBe(9);
  });

  it('turning a knob calls setConfig with the new value', () => {
    const { root, setConfig } = setup();
    const i = DEFAULT_CONFIG.triggers.findIndex((t) => t.rule === 'cv');
    openT(root, i);
    const knob = root.querySelector(
      `.front .tmod[data-i="${i}"] .knob`,
    ) as HTMLElement;
    knob.dispatchEvent(
      new PointerEvent('pointerdown', { clientY: 100, pointerId: 1 }),
    );
    knob.dispatchEvent(
      new PointerEvent('pointermove', { clientY: 85, pointerId: 1 }),
    );
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    const before = DEFAULT_CONFIG.triggers[i] as { att: number };
    expect((c.triggers[i] as { att: number }).att).toBeGreaterThan(before.att);
    expect(c.triggers.length).toBe(DEFAULT_CONFIG.triggers.length);
  });

  it('the playhead stays in view when the time jumps', () => {
    const { root, daw, audio, setConfig } = setup(300);
    const ph = () => root.querySelector('.front .ph') as HTMLElement;
    audio.currentTime = 60;
    audio.dispatchEvent(new Event('seeked'));
    expect(ph().hidden).toBe(false);
    expect(ph().style.left).toBe('33.333%');
    daw.hide();
    audio.currentTime = 200;
    daw.show();
    expect(ph().hidden).toBe(false);
    expect(ph().style.left).toBe('33.333%');
    // panned away while paused: a config change keeps the view
    const lane = root.querySelector('.front .lane') as HTMLElement;
    lane.dispatchEvent(
      Object.assign(
        new WheelEvent('wheel', {
          deltaY: 1200,
          cancelable: true,
          bubbles: true,
        }),
        { shiftKey: true },
      ),
    );
    expect(ph().hidden).toBe(true);
    const left = ph().style.left;
    setConfig({ ...DEFAULT_CONFIG, crossover: [200, 2000] });
    daw.refresh();
    expect(ph().hidden).toBe(true);
    expect(ph().style.left).toBe(left);
  });

  it('show/hide toggle the root', () => {
    const { root, daw } = setup();
    expect(root.hidden).toBe(false);
    daw.hide();
    expect(root.hidden).toBe(true);
    daw.show();
    expect(root.hidden).toBe(false);
  });

  it('Tab and Space do nothing while hidden', () => {
    const { root, daw, audio } = setup();
    const app = root.querySelector('.app') as HTMLElement;
    const key = (key: string, code = key) =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key, code, cancelable: true }),
      );
    daw.hide();
    key('Tab');
    key(' ', 'Space');
    expect(audio.play).not.toHaveBeenCalled();
    expect(app.classList.contains('flip')).toBe(false);
    daw.show();
    key(' ', 'Space');
    expect(audio.play).toHaveBeenCalled();
    key('Tab');
    expect(app.classList.contains('flip')).toBe(true);
  });

  it('Tab turns the rack and keeps focus while a button has it', () => {
    vi.useFakeTimers();
    try {
      const { root } = setup();
      const btn = root.querySelector('.stop') as HTMLButtonElement;
      btn.focus();
      for (const shiftKey of [false, true]) {
        const ev = new KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        btn.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(true);
      }
      vi.advanceTimersByTime(700);
      // two turns: back and front again
      expect(root.querySelector('.app')?.classList.contains('back')).toBe(
        false,
      );
      expect(document.activeElement).toBe(btn);
      btn.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }),
      );
      vi.advanceTimersByTime(700);
      expect(root.querySelector('.app')?.classList.contains('back')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('Space on a focused button plays once and never clicks it', () => {
    const { root, audio } = setup();
    const btn = root.querySelector('.stop') as HTMLButtonElement;
    const click = vi.fn();
    btn.addEventListener('click', click);
    btn.focus();
    for (const type of ['keydown', 'keyup']) {
      const ev = new KeyboardEvent(type, {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      btn.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    }
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled();
  });

  it('arrows no longer seek', () => {
    const { audio } = setup();
    audio.currentTime = 1;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(audio.currentTime).toBe(1);
  });

  it('no DAW element is a Tab stop', () => {
    const { root } = setup();
    (root.querySelector('.coverbtn') as HTMLElement).click();
    (root.querySelector('.addt') as HTMLElement).click();
    expect(root.querySelector('[tabindex="0"]')).toBeNull();
    const btns = [...root.querySelectorAll('button')];
    expect(btns.length).toBeGreaterThan(10);
    for (const b of btns) expect(b.tabIndex).toBe(-1);
  });

  it('the track list swaps in the ID3 cover, title and artist', async () => {
    const { root } = setup();
    (root.querySelector('.coverbtn') as HTMLElement).click();
    await vi.waitFor(() =>
      expect(
        root.querySelector('.tracklist [role=option] img')?.getAttribute('src'),
      ).toBe('blob:cover-/a.mp3'),
    );
    const o = root.querySelector('.tracklist [role=option]');
    expect(o?.querySelector('b')?.textContent).toBe('Tagged');
    expect(o?.querySelector('small')?.textContent).toBe('Someone · 2021');
  });

  it('the preview starts docked at the right end of the strip', () => {
    const { root, daw } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    expect(pv.classList.contains('dock')).toBe(true);
    expect(pv.contains(daw.previewSlot)).toBe(true);
    expect(pv.parentElement?.classList.contains('outputs')).toBe(true);
    expect(pv.previousElementSibling?.classList.contains('obus')).toBe(true);
    expect(root.querySelector('.pvbtn')).toBeNull();
  });

  it('the back shows a rack monitor next to the preview', () => {
    const { root } = setup();
    const svg = root.querySelector('.outputs > .tvback > svg');
    expect(svg?.textContent).toContain('ВИДЕОКОНТРОЛЬНОЕ');
  });

  it('float and dock move the preview; Random leads, the way back ends the bar', () => {
    const { root, onBack, random } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const bar = () =>
      [...pv.querySelectorAll<HTMLButtonElement>('.bar button')].filter(
        (b) => !b.hidden,
      );
    expect(bar().map((b) => b.className)).toEqual([
      'pvrand',
      'pvgrow',
      'pvfloat',
      'pvback',
    ]);
    const back = pv.querySelector('.pvback') as HTMLElement;
    expect(back.getAttribute('aria-label')).toBe('Back to mycelium');
    const rand = pv.querySelector('.pvrand') as HTMLElement;
    expect(rand.textContent).toBe('Random mycelium');
    rand.click();
    expect(random).toHaveBeenCalledTimes(1);
    back.click();
    expect(onBack).toHaveBeenCalledTimes(1);
    (pv.querySelector('.pvfloat') as HTMLElement).click();
    expect(pv.classList.contains('float')).toBe(true);
    expect(pv.closest('.topbar')).toBeNull();
    expect(bar().map((b) => b.className)).toEqual([
      'pvrand',
      'pvdock',
      'pvback',
    ]);
    back.click();
    expect(onBack).toHaveBeenCalledTimes(2);
    // as in a video player, a double-click on the picture goes back too
    pv.querySelector('.stage')?.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true }),
    );
    expect(onBack).toHaveBeenCalledTimes(3);
    (pv.querySelector('.pvdock') as HTMLElement).click();
    expect(pv.classList.contains('dock')).toBe(true);
    expect(pv.parentElement?.classList.contains('outputs')).toBe(true);
    expect(bar().map((b) => b.className)).toEqual([
      'pvrand',
      'pvgrow',
      'pvfloat',
      'pvback',
    ]);
  });

  it('dragging the docked preview does not float it', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const stage = pv.querySelector('.stage') as HTMLElement;
    const drag = (to: number) => {
      stage.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          clientX: 100,
          clientY: 50,
        }),
      );
      window.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 100 + to, clientY: 50 }),
      );
      window.dispatchEvent(new PointerEvent('pointerup'));
    };
    drag(20);
    expect(pv.classList.contains('dock')).toBe(true);
  });

  it('floats while the strip leaves no room, then docks again', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const outs = root.querySelector('.outputs') as HTMLElement;
    const bus = root.querySelector('.obus') as HTMLElement;
    bus.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
    // the strip: 800 leaves 150 and 1000 leaves 350
    Object.defineProperty(bus, 'scrollWidth', { value: 529 });
    const width = (right: number) => {
      outs.getBoundingClientRect = () => ({ width: right, right }) as DOMRect;
      window.dispatchEvent(new Event('resize'));
    };
    const dockBtn = pv.querySelector('.pvdock') as HTMLElement;
    width(800);
    expect(pv.classList.contains('float')).toBe(true);
    expect(dockBtn.hidden).toBe(true);
    width(1000);
    expect(pv.classList.contains('dock')).toBe(true);
    (pv.querySelector('.pvfloat') as HTMLElement).click();
    width(1000);
    expect(pv.classList.contains('float')).toBe(true);
    expect(dockBtn.hidden).toBe(false);
    width(800);
    expect(dockBtn.hidden).toBe(true);
  });

  it('floating measures the small strip, wider than the big one, so it settles instead of flipping', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const bus = root.querySelector('.obus') as HTMLElement;
    const outs = root.querySelector('.outputs') as HTMLElement;
    const dockBtn = pv.querySelector('.pvdock') as HTMLElement;
    pv.getBoundingClientRect = () => ({ height: 270 }) as DOMRect;
    (pv.querySelector('.pvgrow') as HTMLElement).click();
    bus.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
    // the big strip is 300 px wide, the small one 700 px
    Object.defineProperty(bus, 'scrollWidth', {
      get: () => (bus.style.getPropertyValue('--bus') === '270px' ? 700 : 300),
    });
    const width = (right: number) => {
      outs.getBoundingClientRect = () => ({ width: right, right }) as DOMRect;
      window.dispatchEvent(new Event('resize'));
    };
    const tall = innerHeight;
    window.innerHeight = 2000;
    try {
      width(500);
      expect(pv.classList.contains('float')).toBe(true);
      for (let i = 0; i < 2; i++) {
        width(800);
        expect(pv.classList.contains('float')).toBe(true);
        expect(dockBtn.hidden).toBe(true);
      }
      for (let i = 0; i < 2; i++) {
        width(1000);
        expect(pv.classList.contains('dock')).toBe(true);
        expect(bus.style.getPropertyValue('--bus')).toBe('540px');
      }
      width(800);
      expect(pv.classList.contains('dock')).toBe(true);
    } finally {
      window.innerHeight = tall;
    }
  });

  it('grow switches small↔big and stays under 60% of a short window', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const grow = pv.querySelector('.pvgrow') as HTMLElement;
    pv.getBoundingClientRect = () => ({ height: 180 }) as DOMRect;
    const h = () => parseFloat(pv.style.height) || 180;
    const tall = innerHeight;
    window.innerHeight = 2000;
    try {
      // the key names what a click does, not the current size
      expect(grow.title).toBe('Make the preview taller');
      grow.click();
      expect(grow.title).toBe('Make the preview shorter');
      expect(h()).toBe(360);
      const bus = root.querySelector('.obus') as HTMLElement;
      expect(bus.style.getPropertyValue('--bus')).toBe('360px');
      expect(root.querySelector('.app')?.classList.contains('pvbig')).toBe(
        true,
      );
      grow.click();
      expect(root.querySelector('.app')?.classList.contains('pvbig')).toBe(
        false,
      );
      expect(grow.title).toBe('Make the preview taller');
      expect(pv.style.height).toBe('');
      expect(bus.style.getPropertyValue('--bus')).toBe('270px');
      window.innerHeight = 500;
      grow.click();
      // the strip adds 10 px padding above and below and a 1 px border
      expect(h() + 21).toBeLessThan(0.6 * 500);
      window.innerHeight = 2000;
      window.dispatchEvent(new Event('resize'));
      expect(h()).toBe(360);
    } finally {
      window.innerHeight = tall;
    }
  });

  it('the strip is big only while docked', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    const bus = root.querySelector('.obus') as HTMLElement;
    const grow = pv.querySelector('.pvgrow') as HTMLElement;
    const rows = () => root.querySelector('.app')?.classList.contains('pvbig');
    expect(rows()).toBe(false);
    grow.click();
    expect(rows()).toBe(true);
    grow.click();
    expect(rows()).toBe(false);
    grow.click();
    (pv.querySelector('.pvfloat') as HTMLElement).click();
    expect(rows()).toBe(false);
    (pv.querySelector('.pvdock') as HTMLElement).click();
    expect(rows()).toBe(true);
    const outs = root.querySelector('.outputs') as HTMLElement;
    bus.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
    Object.defineProperty(bus, 'scrollWidth', { value: 600 });
    outs.getBoundingClientRect = () => ({ width: 800, right: 800 }) as DOMRect;
    window.dispatchEvent(new Event('resize'));
    expect(pv.classList.contains('float')).toBe(true);
    expect(rows()).toBe(false);
  });

  it('the front says gate or CV by a coloured bar, not words; the back keeps its boxes', () => {
    const css = readFileSync('src/playground/daw/outputs.css', 'utf8');
    expect(css).toMatch(/\.ogate \{[^}]*--ind: #f2a541/);
    expect(css).toMatch(/\.ocv \{[^}]*--ind: #62c9f2/);
    expect(css).toMatch(
      /#daw \.app:not\(\.back\) \.obox \.k em \{[^}]*display: none/,
    );
    expect(css).toMatch(/#daw \.app\.back \.ogrp \{[^}]*display: contents/);
    expect(css).toMatch(
      /#daw \.app:not\(\.back\) \.obox\.empty \{[^}]*display: none/,
    );
    expect(css).not.toMatch(/--rh\b|--rows\b/);
    // as wide big as small, so docking cannot flip
    expect(css).not.toMatch(
      /pvbig[^{]*\.(ogates?|ocvs?|ogate)\b[^{]*\{[^}]*width/,
    );
    expect(css).not.toMatch(/:has\(\.obus/);
  });

  it('the hue tube fills up or down from its middle', () => {
    const css = readFileSync('src/playground/daw/outputs.css', 'utf8');
    expect(css).toMatch(
      /\.obox\[data-out="hue"\] \.meter::before \{[^}]*bottom: calc\(min\(var\(--v\), 0\.5\) \* 100%\)[^}]*height: calc\(max\(var\(--v\) - 0\.5, 0\.5 - var\(--v\)\) \* 100%\)/,
    );
    expect(css).toMatch(
      /\.obox\[data-out="hue"\] \.meter::after \{[^}]*display: none/,
    );
  });

  it('the top bar has no BPM, Fit, Close all, Open file or view switch', () => {
    const { root } = setup();
    for (const s of ['.bpm', '.fit', '.collapse', '.openf', '.tomyc', '.dseg'])
      expect(root.querySelector(`.topbar ${s}`)).toBeNull();
  });

  it('the cover opens the track list: title, artist, then Open MP3 file…', () => {
    const { root } = setup();
    const cover = root.querySelector('.coverbtn') as HTMLElement;
    expect(cover.textContent).toContain('▾');
    cover.click();
    const items = [...document.querySelectorAll('.tracklist [role=option]')];
    expect(items.length).toBe(1);
    expect(items[0].querySelector('b')?.textContent).toBe('One');
    expect(items[0].textContent).toContain('A');
    expect(items[0].textContent).not.toContain('docs/music');
    const last = document.querySelector('.tracklist')
      ?.lastElementChild as HTMLElement;
    expect(last.textContent).toBe('Open MP3 file…');
    expect(last.getAttribute('role')).toBeNull();
  });

  it('no track: the list and both tapes; a track loads in the player, then onReady, the DAW lifts and plays', () => {
    const { root, daw, onReady, audio, analysed } = setup(N * DT, false);
    expect(root.classList.contains('picking')).toBe(true);
    expect(daw.ready()).toBe(false);
    (root.querySelector('.coverbtn') as HTMLElement).click();
    expect(document.querySelector('.tape.pick')?.textContent).toBe(
      '← Pick a track',
    );
    expect(
      document.querySelector('.tape.pick')?.getAttribute('aria-hidden'),
    ).toBe('true');
    expect(document.querySelector('.tape.esc')?.textContent).toBe(
      'esc ↩ mycelium',
    );
    expect(document.querySelector('.tlhead')?.textContent).toBe(
      'Pick a track or open an MP3 file',
    );
    vi.useFakeTimers();
    const play = vi.spyOn(audio, 'play');
    (document.querySelector('.tracklist [role=option]') as HTMLElement).click();
    daw.setTrack({ title: 'One' });
    expect(document.querySelector('.tape')).toBeNull(); // the pick closed the list
    expect(root.classList.contains('loading')).toBe(true);
    expect(daw.ready()).toBe(false);
    daw.setTrack({ title: 'One', artist: 'A' }); // the tags arrive: no restart
    analysed();
    expect(onReady).toHaveBeenCalledOnce();
    expect(daw.ready()).toBe(true);
    expect(root.classList.contains('loading')).toBe(false);
    vi.advanceTimersByTime(300);
    expect(root.classList.contains('picking')).toBe(false);
    vi.advanceTimersByTime(1100);
    expect(play).toHaveBeenCalledOnce();
    daw.setTrack(null);
    expect(daw.ready()).toBe(false);
    vi.useRealTimers();
  });

  it('the yellow tape and Esc both go back; the tapes go with the list', () => {
    const { root, onBack } = setup(N * DT, false);
    (root.querySelector('.coverbtn') as HTMLElement).click();
    (document.querySelector('.tape.esc') as HTMLElement).click();
    expect(onBack).toHaveBeenCalledOnce();
    expect(document.querySelector('.tracklist')).toBeNull();
    expect(document.querySelector('.tape')).toBeNull();
    (root.querySelector('.coverbtn') as HTMLElement).click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.tape')).toBeNull();
  });

  it('a load error on the first pick keeps the pick screen and never calls onReady', () => {
    const { root, daw, onReady, handle } = setup(N * DT, false);
    daw.setTrack({ title: 'One' });
    daw.refresh();
    const onStatus = vi.mocked(handle.onStatus).mock.calls[0][0];
    onStatus('error', 'boom');
    expect(root.classList.contains('picking')).toBe(true);
    expect(root.classList.contains('loading')).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
    expect(daw.ready()).toBe(false);
    expect(root.querySelector('.dstatus .msg')?.textContent).toContain('boom');
    (root.querySelector('.coverbtn') as HTMLElement).click();
    expect(document.querySelector('.tape.pick')).not.toBeNull();
  });

  it('a pick after a load error loads and unblurs', () => {
    const { root, daw, onReady, handle, analysed } = setup(N * DT, false);
    vi.useFakeTimers();
    daw.setTrack({ title: 'One' });
    daw.refresh();
    vi.mocked(handle.onStatus).mock.calls[0][0]('error', 'boom');
    daw.setTrack({ title: 'Two' });
    analysed();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(daw.ready()).toBe(true);
    vi.advanceTimersByTime(300);
    expect(root.classList.contains('picking')).toBe(false);
    vi.useRealTimers();
  });

  it('leaving while it loads: no play once the analysis lands with the DAW hidden', () => {
    const { daw, audio, analysed } = setup(N * DT, false);
    vi.useFakeTimers();
    const play = vi.spyOn(audio, 'play');
    daw.setTrack({ title: 'One' });
    daw.hide();
    analysed();
    vi.advanceTimersByTime(5000);
    expect(play).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('with a track, the list opens without the tapes', () => {
    const { root, daw } = setup();
    daw.setTrack({ title: 'One' });
    (root.querySelector('.coverbtn') as HTMLElement).click();
    expect(document.querySelector('.tracklist')).not.toBeNull();
    expect(document.querySelector('.tape')).toBeNull();
  });

  it('ctrl-wheel zoom stays within 2 s and the whole track', () => {
    const { root } = setup(300);
    const lanes = root.querySelector('.front .lane') as HTMLElement;
    const span = () =>
      Number(root.querySelector('.scrub')?.getAttribute('data-span'));
    expect(span()).toBe(25);
    const wheel = (deltaY: number) =>
      lanes.dispatchEvent(
        // happy-dom's WheelEvent drops the mouse fields of its init
        Object.assign(
          new WheelEvent('wheel', {
            deltaY,
            cancelable: true,
            bubbles: true,
          }),
          {
            ctrlKey: true,
            clientX: 600,
          },
        ),
      );
    for (let k = 0; k < 4; k++) wheel(2000);
    expect(span()).toBe(300);
    for (let k = 0; k < 4; k++) wheel(-2000);
    expect(span()).toBe(2);
  });

  it('a click on the scrub bar seeks across the whole track', () => {
    const { root, audio } = setup(300);
    const scrub = root.querySelector('.scrub') as HTMLElement;
    scrub.getBoundingClientRect = () => ({ left: 100, width: 300 }) as DOMRect;
    scrub.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 250, pointerId: 1 }),
    );
    expect(audio.currentTime).toBe(150);
  });

  describe('the scrub window', () => {
    const bar = () => {
      const s = setup(300);
      const scrub = s.root.querySelector('.scrub') as HTMLElement;
      // 1 px on the bar is 1 s of the track; the view starts at 0–25 s
      scrub.getBoundingClientRect = () =>
        ({ left: 100, width: 300 }) as DOMRect;
      const at = (type: string, clientX: number) =>
        scrub.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1 }));
      const span = () => Number(scrub.getAttribute('data-span'));
      return { ...s, at, span };
    };

    it('an edge drag zooms to the new span', () => {
      const { at, span, audio } = bar();
      at('pointerdown', 125);
      at('pointermove', 160);
      at('pointerup', 160);
      expect(span()).toBe(60);
      expect(audio.currentTime).toBe(0);
    });

    it('the span stops at 16 px of the bar', () => {
      const { at, span, root } = bar();
      at('pointerdown', 125);
      at('pointermove', 90);
      expect(span()).toBe(16);
      expect(root.querySelector<HTMLElement>('.spanlbl')?.hidden).toBe(false);
      at('pointerup', 90);
      expect(root.querySelector<HTMLElement>('.spanlbl')?.hidden).toBe(true);
    });

    it('a click on an edge changes nothing', () => {
      // 600 s on a 300 px bar: the 25 s view is drawn 16 px wide, wider than true
      const s = setup(600);
      const scrub = s.root.querySelector('.scrub') as HTMLElement;
      scrub.getBoundingClientRect = () =>
        ({ left: 100, width: 300 }) as DOMRect;
      const at = (type: string, clientX: number) =>
        scrub.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1 }));
      at('pointerdown', 116);
      at('pointerup', 116);
      // a pan redraws the lanes with whatever view the click left
      s.root.querySelector('.front .lane')?.dispatchEvent(
        Object.assign(
          new WheelEvent('wheel', {
            deltaX: 10,
            cancelable: true,
            bubbles: true,
          }),
          { clientX: 0 },
        ),
      );
      expect(scrub.getAttribute('data-span')).toBe('25');
    });

    it('the span label stays inside the bar', () => {
      const { at, root } = bar();
      at('pointerdown', 125);
      at('pointermove', 160);
      const lbl = root.querySelector<HTMLElement>('.spanlbl');
      expect(lbl?.style.top).toBe('3px');
    });

    it('a drag inside pans without changing the span', () => {
      const { at, span, root, audio } = bar();
      at('pointerdown', 112);
      at('pointermove', 152);
      at('pointerup', 152);
      expect(span()).toBe(25);
      expect(audio.currentTime).toBe(0);
      // a lane's left edge now sits 40 s in
      const lane = root.querySelector('.front .screen') as HTMLElement;
      lane.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect;
      lane.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0 }));
      expect(audio.currentTime).toBe(40);
      at('pointerdown', 250);
      expect(audio.currentTime).toBe(150);
      expect(root.querySelector('.scrub')?.getAttribute('data-span')).toBe(
        '25',
      );
    });
  });

  it('the 0 key no longer changes the view', () => {
    const { root } = setup(300);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }));
    expect(root.querySelector('.scrub')?.getAttribute('data-span')).toBe('25');
  });

  it('Esc calls onBack unless a menu is open', () => {
    const { root, daw, onBack } = setup();
    const esc = () =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    (root.querySelector('.front .addt') as HTMLButtonElement).click();
    expect(root.querySelector('.amenu')).not.toBeNull();
    esc();
    expect(onBack).not.toHaveBeenCalled();
    expect(root.querySelector('.amenu')).toBeNull();
    esc();
    expect(onBack).toHaveBeenCalledTimes(1);
    daw.hide();
    esc();
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a drag keeps the floating preview on screen', () => {
    const { root } = setup();
    const pv = root.querySelector('.pv') as HTMLElement;
    (pv.querySelector('.pvfloat') as HTMLElement).click();
    pv.getBoundingClientRect = () =>
      ({
        left: 300,
        top: 300,
        right: 940,
        bottom: 660,
        width: 640,
        height: 360,
      }) as DOMRect;
    const at = (type: string, x: number, y: number) =>
      pv.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          button: 0,
        }),
      );
    at('pointerdown', 400, 310);
    at('pointermove', 99999, 99999);
    expect(pv.style.left).toBe(`${innerWidth - 40}px`);
    expect(pv.style.top).toBe(`${innerHeight - 40}px`);
    at('pointermove', -99999, -99999);
    expect(pv.style.left).toBe(`${40 - 640}px`);
    expect(pv.style.top).toBe('0px');
    at('pointercancel', 0, 0);
    at('pointermove', 400, 310);
    expect(pv.style.top).toBe('0px');
  });
});

describe('front', () => {
  const drag = (el: HTMLElement, dy: number) => {
    el.dispatchEvent(
      new PointerEvent('pointerdown', { clientY: 100, pointerId: 1 }),
    );
    el.dispatchEvent(
      new PointerEvent('pointermove', { clientY: 100 + dy, pointerId: 1 }),
    );
    el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
  };

  it('each instrument is a chassis holding its triggers', () => {
    const { root } = setup();
    const loud = root.querySelector(
      '.front .chassis[data-src=loud]',
    ) as HTMLElement;
    expect(loud.querySelectorAll('.tmod').length).toBe(1);
    expect(loud.querySelector('.tmod')?.textContent).toContain('GLOW');
    expect(root.querySelectorAll('.front .chassis.inst').length).toBe(8);
    expect(
      root.querySelector('.front .xo .chassis[data-src=low]'),
    ).not.toBeNull();
    expect(root.querySelectorAll('.front .tmod').length).toBe(
      DEFAULT_CONFIG.triggers.length,
    );
  });

  it('every lane starts at the player column edge, whatever its nesting', () => {
    const { root } = setup();
    const cols = new Set(
      [...root.querySelectorAll<HTMLElement>('.front .fu')].map(
        (u) => u.style.gridTemplateColumns,
      ),
    );
    expect(cols.size).toBeGreaterThan(1);
    for (const c of cols)
      expect(c).toMatch(/^calc\(var\(--hw\) - \d+px\) 1fr$/);
  });

  it('the back runs in the front order and both sides end with one empty unit', () => {
    const { root } = setup();
    const names = [
      ...root.querySelectorAll(
        '.lanes > .h .plate b, .lanes > .equnit .logo b, .lanes > .blank',
      ),
    ].map((e) => (e.classList.contains('blank') ? 'blank' : e.textContent));
    expect(names).toEqual([
      'Beats',
      'Onsets',
      'Loudness',
      'Brightness',
      'Change',
      'Crossover',
      'Low band',
      'Mid band',
      'High band',
      'blank',
    ]);
    const fronts = root.querySelectorAll('.front > .blank');
    expect(fronts.length).toBe(1);
    expect(root.querySelector('.front')?.lastElementChild).toBe(fronts[0]);
    expect(root.querySelectorAll('.blank').length).toBe(2);
  });

  it('the back band rows share one height and carry their band class; the front names read in caps', () => {
    const { root } = setup();
    const rows = [...root.querySelectorAll<HTMLElement>('.lanes > .h.band')];
    expect(rows.map((r) => r.style.height)).toEqual(['76px', '76px', '76px']);
    expect(rows.map((r) => r.classList.contains('b-mid'))).toEqual([
      false,
      true,
      false,
    ]);
    expect(
      [...root.querySelectorAll('.front .xo .chassis .nm')].map(
        (e) => e.textContent,
      ),
    ).toEqual(['LOW', 'MID', 'HIGH']);
    expect(
      root.querySelector('.front .chassis[data-src=loud] .nm')?.textContent,
    ).toBe('Loudness');
  });

  it('Lo and Hi on an instrument set its window, keeping a gap', () => {
    const { root, setConfig } = setup();
    const k = (key: string) =>
      root.querySelector(
        `.front .chassis[data-src=loud] [data-k=${key}]`,
      ) as HTMLElement;
    drag(k('lo'), -15);
    let c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.windows.loud?.[0]).toBeGreaterThan(0.55);
    expect(c.windows.loud?.[1]).toBe(0.85);
    expect(c.windows.low).toEqual(DEFAULT_CONFIG.windows.low);
    drag(k('lo'), -1000);
    c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.windows.loud?.[0]).toBeCloseTo(0.84);
    drag(k('hi'), 1000);
    c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.windows.loud?.[1]).toBeCloseTo(0.85);
  });

  it('Beats has BPM and WAVE/SPEC on its right, no Lo/Hi', () => {
    const { root } = setup();
    const b = root.querySelector(
      '.front .chassis[data-src=beats]',
    ) as HTMLElement;
    expect(b.querySelector('[data-k=lo]')).toBeNull();
    expect(b.querySelector('.row.bpmcol .bpm')?.getAttribute('title')).toBe(
      '120 BPM',
    );
    const sw = [...b.querySelectorAll<HTMLElement>('[data-bg]')];
    expect(sw.map((x) => x.dataset.bg)).toEqual(['wave', 'spec']);
    expect(sw[1].getAttribute('aria-pressed')).toBe('true');
    sw[0].click();
    expect(sw[0].getAttribute('aria-pressed')).toBe('true');
    expect(sw[1].getAttribute('aria-pressed')).toBe('false');
  });

  it('the Crossover frequency labels come before the scale track', () => {
    const { root } = setup();
    const t = root.querySelector('.front .xo .scale .track') as HTMLElement;
    const k = root.querySelector('.front .xo .scale .ticks') as HTMLElement;
    expect(
      k.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('instruments never fold and there are no fold arrows', () => {
    const { root } = setup();
    expect(root.querySelector('.front .chev')).toBeNull();
    expect(root.querySelector('.front .ifmini')).toBeNull();
    expect(root.querySelectorAll('.front .iface').length).toBe(8);
  });

  it('the back shows every trigger', () => {
    vi.useFakeTimers();
    try {
      const { root } = setup();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
      vi.advanceTimersByTime(700);
      expect(root.querySelector('.app')?.classList.contains('back')).toBe(true);
      expect(root.querySelectorAll('.lanes .dev').length).toBe(
        DEFAULT_CONFIG.triggers.length,
      );
      expect(
        root.querySelector('.lanes .dev :is(.knob, .x, select)'),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  const add = (root: HTMLElement, src: string) =>
    (
      root.querySelector(
        `.front .chassis[data-src=${src}] .addt`,
      ) as HTMLElement
    ).click();
  const item = (root: HTMLElement, o: string) =>
    root.querySelector(`.amenu [data-o=${o}]`) as HTMLButtonElement;

  it('+ TRIGGER adds a CV trigger on a free output in one step', () => {
    const { root, setConfig } = setup();
    add(root, 'flux');
    item(root, 'flow').click();
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.triggers.at(-1)).toMatchObject({
      source: 'flux',
      rule: 'cv',
      output: 'flow',
    });
    expect(
      root.querySelectorAll('.front .chassis[data-src=flux] .tmod').length,
    ).toBe(1);
    expect(root.querySelector('.amenu')).toBeNull();
  });

  it('+ TRIGGER on Loudness lists gate and CV outputs with counts', () => {
    const { root, setConfig } = setup();
    add(root, 'loud');
    expect(
      [...root.querySelectorAll('.amenu .gk')].map((g) => g.textContent),
    ).toEqual(['GATE', 'CV']);
    expect(
      [...root.querySelectorAll('.amenu [data-o]')].map(
        (b) => (b as HTMLElement).dataset.o,
      ),
    ).toEqual([
      'burst',
      'pulse',
      'flash',
      'flow',
      'glow',
      'hue',
      'swell',
      'cluster',
      'density',
    ]);
    expect(item(root, 'pulse').textContent).toContain('1/3');
    expect(item(root, 'flow').textContent).toContain('0/1');
    item(root, 'pulse').click();
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.triggers.at(-1)).toMatchObject({
      source: 'loud',
      rule: 'cross',
      output: 'pulse',
    });
  });

  it('+ TRIGGER on Beats lists only gate outputs', () => {
    const { root } = setup();
    add(root, 'beats');
    expect(
      [...root.querySelectorAll('.amenu [data-o]')].map(
        (b) =>
          `${(b as HTMLElement).dataset.r}:${(b as HTMLElement).dataset.o}`,
      ),
    ).toEqual(['every:burst', 'every:pulse', 'every:flash']);
  });

  it('dragging a Crossover cap sets the crossover within limits', () => {
    const { root, setConfig } = setup();
    const scale = root.querySelector('.front .xo .scale') as HTMLElement;
    scale.getBoundingClientRect = () => ({ left: 0, width: 300 }) as DOMRect;
    const cap = root.querySelectorAll<HTMLElement>('.front .xo .cap2')[1];
    cap.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 10, pointerId: 1 }),
    );
    cap.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 0, pointerId: 1 }),
    );
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    // the upper split stays above 800 Hz and 1.6× the lower one
    expect(c.crossover[0]).toBe(DEFAULT_CONFIG.crossover[0]);
    expect(c.crossover[1]).toBe(800);
  });

  it('a click on a lane seeks', () => {
    const { root, audio } = setup(300);
    const sc = root.querySelector(
      '.front .chassis[data-src=loud] .screen',
    ) as HTMLElement;
    sc.getBoundingClientRect = () => ({ left: 100, width: 250 }) as DOMRect;
    sc.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 200, pointerId: 1 }),
    );
    expect(audio.currentTime).toBeCloseTo(10);
  });

  it('a trigger module has its kind, output name, rule and knobs', () => {
    const { root } = setup();
    openT(root, 2);
    const m = root.querySelector(
      '.front .chassis[data-src=loud] .tmod',
    ) as HTMLElement;
    expect(m.querySelector('.vert')?.textContent?.toUpperCase()).toBe(
      'CV TRIGGER',
    );
    expect(m.querySelector('.tname')?.textContent).toContain('GLOW');
    expect(m.querySelector('.rule')).not.toBeNull();
    expect(
      [...m.querySelectorAll('.knob .kl')].map((k) => k.textContent),
    ).toEqual(['Attack', 'Release', 'Out min', 'Out max']);
  });

  it('the others start folded: one line without knobs', () => {
    const { root } = setup();
    expect(opened(root)).toEqual([0]);
    const m = root.querySelector('.front .tmod[data-i="2"]') as HTMLElement;
    expect(m.querySelectorAll('.knob').length).toBe(0);
    expect(m.querySelector('.vert')?.textContent).toBe('CV');
    expect(m.querySelector('.pick')).not.toBeNull();
  });

  const beatsEvery = {
    source: 'beats',
    rule: 'every',
    output: 'burst',
    every: 4,
    offset: 0,
  } as const;
  it('the topmost trigger in the list opens when the analysis arrives', () => {
    const s = setup(N * DT, false);
    s.setConfig({ ...DEFAULT_CONFIG, triggers: [cv, beatsEvery] });
    s.daw.refresh();
    expect(opened(s.root)).toEqual([]);
    s.analysed();
    expect(opened(s.root)).toEqual([1]);
  });
  it('folding it sticks across a view switch until the next track', () => {
    const s = setup();
    (
      s.root.querySelector('.front .tmod[data-i="0"] .tname') as HTMLElement
    ).click();
    expect(opened(s.root)).toEqual([]);
    s.daw.hide();
    s.daw.show();
    expect(opened(s.root)).toEqual([]);
    s.analysed();
    expect(opened(s.root)).toEqual([0]);
  });
  it('with no trigger at load, the first one added opens', () => {
    const s = setup(N * DT, false);
    s.setConfig({ ...DEFAULT_CONFIG, triggers: [] });
    s.analysed();
    s.setConfig({ ...DEFAULT_CONFIG, triggers: [cv] });
    s.daw.refresh();
    expect(opened(s.root)).toEqual([0]);
  });

  it('one trigger open at a time; its header folds it again', () => {
    const { root } = setup();
    openT(root, 2);
    expect(opened(root)).toEqual([2]);
    openT(root, 0);
    expect(opened(root)).toEqual([0]);
    (root.querySelector('.front .tmod[data-i="2"]') as HTMLElement).click();
    expect(opened(root)).toEqual([2]);
    (
      root.querySelector('.front .tmod[data-i="2"] .tname') as HTMLElement
    ).click();
    expect(opened(root)).toEqual([]);
  });

  it('the dropdown, × and knobs do not open or fold a trigger', () => {
    const { root } = setup();
    pick(root, 1);
    expect(opened(root)).toEqual([0]);
    openT(root, 2);
    const knob = root.querySelector(
      '.front .tmod[data-i="2"] .knob',
    ) as HTMLElement;
    knob.click();
    pick(root, 2);
    expect(opened(root)).toEqual([2]);
  });

  const pick = (root: HTMLElement, i: number) =>
    (
      root.querySelector(`.front .tmod[data-i="${i}"] .pick`) as HTMLElement
    ).click();

  it('the output picker moves a trigger and greys out full outputs', () => {
    const { root, setConfig } = using([
      cross,
      cross,
      cross,
      { ...cross, output: 'pulse' },
    ]);
    pick(root, 3);
    const it = (o: string) =>
      root.querySelector(`.omenu [data-o=${o}]`) as HTMLElement;
    expect(it('burst').getAttribute('aria-disabled')).toBe('true');
    expect(it('burst').textContent).toContain('3/3');
    expect(it('pulse').classList.contains('cur')).toBe(true);
    expect(it('flash').textContent).toContain('0/3');
    expect(it('flash').getAttribute('aria-disabled')).toBeNull();
    expect(root.querySelector('.omenu [data-o=glow]')).toBeNull();
    const n = setConfig.mock.calls.length;
    it('burst').click();
    expect(setConfig.mock.calls.length).toBe(n);
    it('flash').click();
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.triggers[3].output).toBe('flash');
    expect(root.querySelector('.omenu')).toBeNull();
    expect(
      root.querySelector('.front .tmod[data-i="3"] .pick')?.textContent,
    ).toContain('FLASH');
  });

  it('Escape on the picker returns focus to its button', () => {
    const { root } = setup();
    pick(root, 0);
    expect(root.querySelector('.omenu')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(root.querySelector('.omenu')).toBeNull();
    expect(document.activeElement).toBe(
      root.querySelector('.front .tmod[data-i="0"] .pick'),
    );
  });

  it('knob values follow an outside config change', () => {
    const { root, setConfig, daw } = setup();
    const i = DEFAULT_CONFIG.triggers.findIndex((t) => t.rule === 'cv');
    openT(root, i);
    const kv = () =>
      root.querySelector(`.front .tmod[data-i="${i}"] .knob .kv`)?.textContent;
    const was = kv();
    const t = DEFAULT_CONFIG.triggers[i] as { att: number };
    const triggers = DEFAULT_CONFIG.triggers.map((x, j) =>
      j === i ? { ...x, att: t.att + 0.5 } : x,
    ) as Trigger[];
    setConfig({ ...DEFAULT_CONFIG, triggers });
    daw.refresh();
    expect(kv()).not.toBe(was);
  });

  it('each module has a visible dropdown and × remove', () => {
    const { root, setConfig } = setup();
    const m = root.querySelector('.front .tmod[data-i="0"]') as HTMLElement;
    expect(m.querySelector('.pick')?.getAttribute('aria-haspopup')).toBe(
      'menu',
    );
    expect(readFileSync('src/playground/daw/front.css', 'utf8')).toMatch(
      /\.tname \.pick::after \{\s*content: "▾"/,
    );
    expect(m.querySelector('.rm')?.textContent).toBe('×');
    pick(root, 0);
    expect(root.querySelector('.omenu')?.textContent).not.toContain('Remove');
    expect(root.querySelector('.omenu .rm')).toBeNull();
    (m.querySelector('.rm') as HTMLElement).click();
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.triggers).toEqual(DEFAULT_CONFIG.triggers.slice(1));
    expect(root.querySelectorAll('.front .tmod').length).toBe(
      DEFAULT_CONFIG.triggers.length - 1,
    );
  });

  it('removing a trigger above the open one keeps it open', () => {
    const { root } = using([
      cross,
      { ...cross, output: 'pulse' },
      cv,
      { ...cv, output: 'flow' },
    ]);
    openT(root, 3);
    (root.querySelector('.front .tmod[data-i="1"] .rm') as HTMLElement).click();
    expect(opened(root)).toEqual([2]);
    expect(
      root.querySelector('.front .tmod[data-i="2"] .pick')?.textContent,
    ).toBe('FLOW');
  });

  it('removing the open trigger, or one below it, leaves the right ones open', () => {
    const { root } = using([
      cross,
      { ...cross, output: 'pulse' },
      cv,
      { ...cv, output: 'flow' },
    ]);
    openT(root, 1);
    (root.querySelector('.front .tmod[data-i="3"] .rm') as HTMLElement).click();
    expect(opened(root)).toEqual([1]);
    (root.querySelector('.front .tmod[data-i="1"] .rm') as HTMLElement).click();
    expect(opened(root)).toEqual([]);
  });

  it('the add list greys out a full gate output and a taken CV output', () => {
    const { root } = using([cross, cross, cross, cv]);
    add(root, 'flux');
    expect(item(root, 'burst').disabled).toBe(true);
    expect(item(root, 'burst').textContent).toContain('3/3 · full');
    expect(item(root, 'glow').disabled).toBe(true);
    expect(item(root, 'glow').textContent).toContain('taken');
    expect(item(root, 'pulse').disabled).toBe(false);
    expect(item(root, 'hue').disabled).toBe(false);
  });

  it('picking a taken CV output swaps the two triggers', () => {
    const { root, setConfig } = using([cv, { ...cv, output: 'hue' }]);
    pick(root, 0);
    const it = (o: string) =>
      root.querySelector(`.omenu [data-o=${o}]`) as HTMLElement;
    expect(it('hue').getAttribute('aria-disabled')).toBeNull();
    expect(it('hue').textContent).toContain('swap');
    it('hue').click();
    const c = setConfig.mock.lastCall?.[0] as MusicConfig;
    expect(c.triggers.map((t) => t.output)).toEqual(['hue', 'glow']);
  });

  it('picking its own output changes nothing', () => {
    const { root, setConfig } = using([cv, { ...cv, output: 'hue' }]);
    const n = setConfig.mock.calls.length;
    pick(root, 0);
    (root.querySelector('.omenu [data-o=glow]') as HTMLElement).click();
    expect(setConfig.mock.calls.length).toBe(n);
  });

  it('the kind label is sized to fit the shortest module', () => {
    const css = readFileSync('src/playground/daw/front.css', 'utf8');
    // 12 letters of 8px italic with 0.1em spacing stay under the 104 px gate module
    expect(css).toMatch(
      /\.vert \{[^}]*font: italic 800 8px[^}]*letter-spacing: 0\.1em/,
    );
  });

  it('panning the view does not repaint the knobs', () => {
    const { root } = setup();
    openT(root, 0);
    const svg = () => root.querySelector('.front .tmod .knob svg');
    const was = svg();
    expect(was).not.toBeNull();
    (root.querySelector('.front .lane') as HTMLElement).dispatchEvent(
      Object.assign(
        new WheelEvent('wheel', {
          deltaY: 600,
          cancelable: true,
          bubbles: true,
        }),
        { shiftKey: true },
      ),
    );
    expect(svg()).toBe(was);
  });

  it('Esc closes an open picker instead of going back', () => {
    const { root, onBack } = setup();
    pick(root, 0);
    expect(root.querySelector('.omenu')).not.toBeNull();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onBack).not.toHaveBeenCalled();
    expect(root.querySelector('.omenu')).toBeNull();
  });

  it('a gate strip lights while a hit is fresh; a CV strip fills to its level', () => {
    const { root, audio } = setup();
    const at = (t: number) => {
      audio.currentTime = t;
      audio.dispatchEvent(new Event('seeked'));
    };
    const gate = () =>
      root.querySelector('.front .tmod[data-i="0"] .vert') as HTMLElement;
    at(2.05);
    expect(gate().classList.contains('fire')).toBe(true);
    at(2.5);
    expect(gate().classList.contains('fire')).toBe(false);
    const v = (
      root.querySelector('.front .tmod[data-i="2"] .vert') as HTMLElement
    ).style.getPropertyValue('--v');
    expect(Number(v)).toBeGreaterThanOrEqual(0);
    expect(v).not.toBe('');
  });

  it('jumping to an output opens its trigger and folds the open one', () => {
    const { root } = setup();
    openT(root, 0);
    (root.querySelector('.obox[data-out=glow]') as HTMLElement).click();
    expect(opened(root)).toEqual([2]);
    const m = root.querySelector('.front .tmod[data-i="2"]') as HTMLElement;
    expect(m.classList.contains('flash')).toBe(true);
  });

  it('builds with no analysis', () => {
    const { root } = setup(N * DT, false);
    expect(root.querySelectorAll('.front .chassis.inst').length).toBe(8);
    (root.querySelector('.coverbtn') as HTMLElement).click();
    expect(document.querySelector('.tracklist')).not.toBeNull();
    (root.querySelector('.front .addt') as HTMLElement).click();
    expect(root.querySelector('.amenu')).not.toBeNull();
  });
});

describe('output strip', () => {
  it.each([1, 2, 3])(
    '%i gate triggers on burst stack as many numbered lamps and back jacks',
    (n) => {
      const { root } = using(Array(n).fill(cross));
      const box = root.querySelector('.obox[data-out=burst]') as HTMLElement;
      expect(box.querySelectorAll('.lights .jl .dome').length).toBe(n);
      expect(
        [...box.querySelectorAll('.lights .jl .dome > b')].map(
          (x) => x.textContent,
        ),
      ).toEqual(n > 1 ? ['1', '2', '3'].slice(0, n) : []);
      expect(box.querySelectorAll('.lights .ring').length).toBe(n > 1 ? 0 : 1);
      expect(root.querySelectorAll('[data-j^="pad-burst-"]').length).toBe(n);
      expect(root.querySelector('[data-j="pad-burst"]')).toBeNull();
    },
  );

  it.each([1, 2, 3])(
    '%i gates: %i front lamps; the back uses the same dome lamps, one jack each',
    (n) => {
      const { root } = using(Array(n).fill(cross));
      const box = root.querySelector('.obox[data-out=burst]') as HTMLElement;
      const front = box.querySelectorAll('.ofront .jl');
      expect(front.length).toBe(n);
      expect(box.querySelectorAll('.orear .jl .cup .dome').length).toBe(n);
      expect(box.querySelectorAll('.orear .jk').length).toBe(n);
      expect(box.querySelectorAll('.orear .lr').length).toBe(n);
      expect(box.querySelectorAll('.orear .jacks .jk').length).toBe(0);
      expect(box.querySelectorAll('.orear .bulb').length).toBe(0);
      expect(
        [...box.querySelectorAll('.orear .jl .dome > b')].map(
          (x) => x.textContent,
        ),
      ).toEqual(n > 1 ? ['1', '2', '3'].slice(0, n) : []);
    },
  );

  it('a CV box shows one tube and one drum, whatever the config asks', () => {
    const { root } = using([cv, { ...cv, source: 'low' }]);
    const box = root.querySelector('.obox[data-out=glow]') as HTMLElement;
    expect(box.querySelectorAll('.meter').length).toBe(1);
    expect(box.querySelectorAll('.orear .drum').length).toBe(1);
    expect(box.querySelectorAll('.orear .vu').length).toBe(0);
    expect(root.querySelectorAll('[data-j^="pad-glow-"]').length).toBe(1);
  });

  it('the CV tube follows the curve at the playhead and holds its peak', () => {
    const { root, audio } = using([cv]);
    const meter = root.querySelector(
      '.obox[data-out=glow] .meter',
    ) as HTMLElement;
    const res = compile(
      analysis(),
      normalizeConfig({ ...DEFAULT_CONFIG, triggers: [cv] }),
    ).results[0];
    for (const t of [1, 1.4, 1.8]) {
      audio.currentTime = t;
      audio.dispatchEvent(new Event('seeked'));
      const v = Number(meter.style.getPropertyValue('--v'));
      expect(v).toBeCloseTo((res.curve as Float32Array)[Math.floor(t / DT)], 3);
      expect(
        Number(meter.style.getPropertyValue('--pk')),
      ).toBeGreaterThanOrEqual(v);
    }
  });

  it('the back drum scrolls its scale by the value at the playhead', () => {
    const { root, audio } = using([cv]);
    const scale = root.querySelector(
      '.obox[data-out=glow] .orear .drum .nd',
    ) as SVGElement;
    const res = compile(
      analysis(),
      normalizeConfig({ ...DEFAULT_CONFIG, triggers: [cv] }),
    ).results[0];
    audio.currentTime = 1.4;
    let now = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    // the drum is a damped spring, so give it a few seconds of frames to settle
    for (let k = 0; k < 240; k++) {
      now += 1000 / 60;
      audio.dispatchEvent(new Event('seeked'));
    }
    spy.mockRestore();
    const v = (res.curve as Float32Array)[Math.floor(1.4 / DT)];
    const m = /translateY\((-?[\d.]+)px\)/.exec(scale.style.transform);
    expect(m).not.toBeNull();
    expect(v).toBeGreaterThan(0);
    expect(Math.abs(Number(m?.[1]) - (v - 1) * 380)).toBeLessThanOrEqual(0.13);
  });

  it('the back drum accelerates from rest and settles without a large overshoot', () => {
    const s = { needle: 0, vel: 0 };
    const moves: number[] = [];
    let peak = 0;
    for (let k = 0; k < 180; k++) {
      const x = s.needle;
      drumStep(s, 1, 1 / 60);
      moves.push(s.needle - x);
      peak = Math.max(peak, s.needle);
    }
    expect(moves[0]).toBeGreaterThan(0);
    expect(moves[0]).toBeLessThan(moves[3]);
    expect(moves[0]).toBeLessThan(0.05);
    expect(peak).toBeLessThan(1.03);
    expect(Math.abs(s.needle - 1)).toBeLessThan(0.002);
  });

  it('a rebuild while playing leaves the drum at its value, not swinging up from 0', () => {
    let now = 0;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const el = document.createElement('div');
      const outs = createOutputs(el, { jump: () => {} });
      const devs = [
        {
          i: 0,
          t: { output: 'glow' },
          res: { curve: new Float32Array(10).fill(0.6) },
        },
      ] as unknown as Parameters<typeof outs.build>[0];
      const A = { frames: 10, dt: 1 } as unknown as Analysis;
      const back = () => el.querySelector('.nd') as SVGElement;
      outs.build(devs);
      for (let k = 0; k < 300; k++) {
        now += 1000 / 60;
        outs.live(1, A, devs);
      }
      const settled = back().style.transform;
      outs.build(devs);
      now += 1000 / 60;
      outs.live(1, A, devs);
      expect(back().style.transform).toBe(settled);
    } finally {
      spy.mockRestore();
    }
  });

  it('the back drum moves the same at 30 and 60 fps', () => {
    const a = { needle: 0, vel: 0 };
    const b = { needle: 0, vel: 0 };
    for (let k = 0; k < 30; k++) drumStep(a, 1, 1 / 30);
    for (let k = 0; k < 60; k++) drumStep(b, 1, 1 / 60);
    expect(Math.abs(a.needle - b.needle)).toBeLessThan(0.03);
  });

  it('the back drum scale reads 0 to 100 in steps of 10', () => {
    const { root } = using([cv]);
    const labels = [
      ...root.querySelectorAll('.obox[data-out=glow] .orear .drum .nd text'),
    ].map((x) => x.textContent);
    expect(labels).toEqual(
      Array.from({ length: 11 }, (_, i) => String(i * 10)),
    );
  });

  it('both output cables of a shared output end on existing jacks', () => {
    const triggers = [cross, cv, { ...cross, thr: 0.5 }];
    const { root } = using(triggers);
    const devs = triggers.map((t) => ({ t }));
    const ends = devs
      .filter((d) => d.t.output === 'burst')
      .map((d) => padJack(devs, d));
    expect(ends).toEqual(['pad-burst-0', 'pad-burst-1']);
    for (const j of ends)
      expect(root.querySelector(`[data-j="${j}"] i`)).not.toBeNull();
  });

  it('unconnected outputs are thin slots with one back jack', () => {
    const { root } = using([cross, cv]);
    expect(root.querySelectorAll('.obox').length).toBe(9);
    expect(root.querySelectorAll('.obox.empty').length).toBe(7);
    expect(root.querySelector('[data-j="pad-flow"]')).not.toBeNull();
    // the front shows no placeholder: an empty slot has nothing but its back jack
    expect(root.querySelector('.obox.empty .ofront')).toBeNull();
  });

  it('gates stand in one column and the CVs beside it, in output order', () => {
    const { root } = using([
      { ...cv, output: 'hue' },
      { ...cross, output: 'flash' },
      { ...cv, output: 'flow' },
      cross,
    ]);
    const outs = (sel: string) =>
      [
        ...root.querySelectorAll<HTMLElement>(
          `.obus > ${sel} .obox:not(.empty)`,
        ),
      ].map((b) => b.dataset.out);
    expect(outs('.ogates')).toEqual(['burst', 'flash']);
    expect(outs('.ocvs')).toEqual(['flow', 'hue']);
    expect(
      (root.querySelector('.ogates') as HTMLElement).style.getPropertyValue(
        '--ng',
      ),
    ).toBe('2');
  });

  it('with no gate in use the gate column is gone', () => {
    const { root } = using([cv]);
    expect((root.querySelector('.ogates') as HTMLElement).hidden).toBe(true);
  });

  it('adding a trigger makes its row appear', () => {
    const s = using([cross]);
    const flow = () =>
      s.root.querySelector('.obox[data-out=flow]') as HTMLElement;
    expect(flow().classList.contains('empty')).toBe(true);
    s.setConfig({
      ...DEFAULT_CONFIG,
      triggers: [cross, { ...cv, output: 'flow' }],
    });
    s.daw.refresh();
    expect(flow().classList.contains('empty')).toBe(false);
    expect(flow().querySelector('.ofront .meter')).not.toBeNull();
  });

  it('each trigger lights its own lamp', () => {
    const { root, audio } = using([
      { source: 'beats', rule: 'every', output: 'burst', every: 4, offset: 0 },
      {
        source: 'onsets',
        rule: 'onset',
        output: 'burst',
        thr: 0.5,
        gap: 0.333,
      },
    ]);
    // the last beat hit (0 s) is long gone; an onset fires at 1.1 s
    audio.currentTime = 1.12;
    audio.dispatchEvent(new Event('seeked'));
    const [a, b] = root.querySelectorAll<HTMLElement>(
      '.obox[data-out=burst] .jl',
    );
    expect(Number(a.style.getPropertyValue('--on'))).toBe(0);
    expect(Number(b.style.getPropertyValue('--on'))).toBeGreaterThan(0.5);
  });

  it('connected boxes are buttons, empty slots are not', () => {
    const { root } = using([cross]);
    const box = root.querySelector('.obox[data-out=burst]') as HTMLElement;
    expect(box.getAttribute('role')).toBe('button');
    expect(root.querySelector('.obox.empty')?.getAttribute('role')).toBeNull();
  });
});

describe('output boxes', () => {
  it('a box names its output with the tag above; the back reads the name length', () => {
    const el = document.createElement('div');
    const o = createOutputs(el, { jump() {} });
    o.build([{ i: 0, t: { output: 'cluster' } }] as unknown as Parameters<
      typeof o.build
    >[0]);
    const box = el.querySelector('[data-out="cluster"]') as HTMLElement;
    expect(box.style.getPropertyValue('--n')).toBe('7');
    expect(el.querySelector('.obox.empty')?.getAttribute('style')).toBeNull();
    expect(el.querySelector('[data-out="cluster"] .k')?.innerHTML).toBe(
      'cluster <em>CV</em>',
    );
  });
});

describe('gap knob label', () => {
  it('shows ms below 1 s and seconds from 1 s', () => {
    expect(gapText(0.25)).toBe('250 ms');
    expect(gapText(1)).toBe('1 s');
    expect(gapText(1.5)).toBe('1.5 s');
    expect(gapText(15)).toBe('15 s');
  });
});

describe('every knob', () => {
  it('counts beats from 1 to 32 with a mark every 4; offset 0 to 31', () => {
    const [every, offset] = RULES.every.knobs(SIGNALS[0]);
    expect(every.slice(2, 4)).toEqual([1, 32]);
    expect(every[6]).toBe(4);
    expect([1, 15, 32].map(every[5])).toEqual([
      '1 beat',
      '15 beats',
      '32 beats',
    ]);
    expect(offset.slice(2, 4)).toEqual([0, 31]);
  });
  it('the rule label above keeps bars for whole bars', () => {
    expect(beatsText(32)).toBe('8 bars');
    expect(beatsText(15)).toBe('15 beats');
    expect([4, 6, 12].map(beatsText)).toEqual(['1 bar', '6 beats', '3 bars']);
  });
  it('a value past the range stands at full and shows the real number', () => {
    const k = document.createElement('div');
    knob(
      k,
      'Every',
      [1, 32, 1, 4],
      RULES.every.knobs(SIGNALS[0])[0][5],
      () => 64,
      () => {},
    );
    expect(k.querySelector('.kk')?.getAttribute('style')).toContain(
      '--a:135.0deg',
    );
    expect(k.querySelector('.kv')?.textContent).toBe('64 beats');
  });
});

describe('gap knob', () => {
  it('reaches 15 s on both gate rules', () => {
    for (const r of ['onset', 'cross'] as const) {
      const gap = RULES[r].knobs(SIGNALS[0])[1];
      expect(gap.slice(2, 4)).toEqual([0.05, 15]);
    }
  });
});

describe('swapOutput', () => {
  const ts = [cv, { ...cv, output: 'hue' }, cross] as Trigger[];
  it('trades outputs with the CV trigger holding it', () => {
    expect(swapOutput(ts, 0, 'hue').map((t) => t.output)).toEqual([
      'hue',
      'glow',
      'burst',
    ]);
  });
  it('a free output or its own output moves only trigger i', () => {
    expect(swapOutput(ts, 0, 'flow').map((t) => t.output)).toEqual([
      'flow',
      'hue',
      'burst',
    ]);
    expect(swapOutput(ts, 0, 'glow')).toEqual(ts);
  });
  it('is pure', () => {
    const out = swapOutput(ts, 0, 'hue');
    expect(out).not.toBe(ts);
    expect(ts.map((t) => t.output)).toEqual(['glow', 'hue', 'burst']);
  });
});

describe('gate hits', () => {
  const paint = (open?: boolean) => {
    const calls: { arc: number[][]; rect: number[][] } = { arc: [], rect: [] };
    const set = new Set<string>();
    const g = new Proxy(
      {
        arc: (...a: number[]) => calls.arc.push(a),
        rect: (...a: number[]) => calls.rect.push(a),
        createLinearGradient: vi.fn(),
      } as Record<string, unknown>,
      {
        get: (o, k: string) => o[k] ?? (() => {}),
        set: (o, k: string, v) => set.add(k) && Reflect.set(o, k, v),
      },
    );
    const A = { frames: 10, dt: 1, beats: [] } as unknown as Analysis;
    const dev = { res: { hits: [2, 5] } } as never;
    drawLane(
      { view: [0, 10], colors: {} },
      A,
      {} as HTMLCanvasElement,
      () => [g as never, 100, 40],
      { kind: 'dev', dev, open },
    );
    expect(g.createLinearGradient).not.toHaveBeenCalled();
    expect(set.has('shadowBlur')).toBe(false);
    return calls;
  };

  it('draw as plain dots centred in a folded lane', () => {
    const { arc, rect } = paint();
    expect(arc.map(([x, y]) => [x, y])).toEqual([
      [20, 20],
      [50, 20],
    ]);
    expect(rect).toEqual([]);
  });

  it('draw as thin full-height marker lines in an open lane', () => {
    const { arc, rect } = paint(true);
    expect(arc).toEqual([]);
    expect(rect).toEqual([
      [19.4, 2, 1.2, 36],
      [49.4, 2, 1.2, 36],
    ]);
  });

  it('the hit under the playhead pulses only while playing', () => {
    const { root, audio } = using([
      {
        source: 'onsets',
        rule: 'onset',
        output: 'burst',
        thr: 0.5,
        gap: 0.333,
      },
    ]);
    const hp = () => root.querySelector('.front .tmod .hp') as HTMLElement;
    const at = (t: number, playing: boolean) => {
      audio.currentTime = t;
      audio.paused = !playing;
      audio.dispatchEvent(new Event('seeked'));
    };
    at(1.12, false);
    expect(hp().hidden).toBe(true);
    at(1.12, true);
    expect(hp().hidden).toBe(false);
    expect(Number(hp().style.opacity)).toBeGreaterThan(0.5);
    at(1.9, true);
    expect(hp().hidden).toBe(true);
  });

  it('an open gate module flashes its marker line instead', () => {
    const { root, audio } = using([
      {
        source: 'onsets',
        rule: 'onset',
        output: 'burst',
        thr: 0.5,
        gap: 0.333,
      },
    ]);
    openT(root, 0);
    expect(opened(root)).toEqual([0]);
    const hp = () => root.querySelector('.front .tmod .hp') as HTMLElement;
    const at = (t: number, playing: boolean) => {
      audio.currentTime = t;
      audio.paused = !playing;
      audio.dispatchEvent(new Event('seeked'));
    };
    at(1.12, false);
    expect(hp().hidden).toBe(true);
    at(1.12, true);
    expect(hp().hidden).toBe(false);
    expect(Number(hp().style.opacity)).toBeGreaterThan(0.5);
  });
});

describe('BPM nixie tubes', () => {
  const A1 = analysis();
  let a: Analysis | null = A1;
  const front = createFront({
    cfg: () => DEFAULT_CONFIG,
    set: vi.fn(),
    analysis: () => a,
    devs: () => [],
    view: () => [0, 4],
    seek: vi.fn(),
    colors: {},
  });
  front.build();
  // each tube's lit digit, then the lit beat dot (1 to 4, 0 for none)
  const pos = () =>
    [...front.el.querySelectorAll('.bpm .tube, .bpm .dots')].map(
      (c, i) =>
        [...c.children].findIndex((g) => g.classList.contains('on')) +
        (i === 3 ? 1 : 0),
    );
  let now = 0;
  beforeAll(() => {
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterAll(() => vi.restoreAllMocks());

  it('idles on 000 with no beat dot lit', () => {
    front.live(0, false);
    expect(pos()).toEqual([0, 0, 0, 0]);
    expect(front.el.querySelector('.bpm.idle')).not.toBeNull();
  });

  it('says so when the song has no steady beat', () => {
    a = { ...A1, bpm: 0, beats: new Float64Array(0) };
    front.build();
    const box = front.el.querySelector('.bpm');
    expect(box?.getAttribute('title')).toBe('No steady beat');
    expect(box?.getAttribute('aria-label')).toBe('No steady beat');
    a = A1;
    front.build();
  });

  it('counts up to the BPM and the beat dots follow the beats', () => {
    now = 1000;
    front.live(0.7, true);
    now = 1700;
    front.live(0.7, true);
    const mid = pos();
    expect(mid[2]).not.toBe(0);
    expect(front.el.querySelector('.bpm.settled')).toBeNull();
    now = 3000;
    front.live(0.7, true);
    expect(pos().slice(0, 3)).toEqual([1, 2, 0]);
    expect(front.el.querySelector('.bpm.settled')).not.toBeNull();
    expect(front.el.querySelector('.bpm.idle')).toBeNull();
    expect(pos()[3]).toBe(2);
    front.live(1.6, true);
    expect(pos()[3]).toBe(4);
    front.live(2.1, true);
    expect(pos()[3]).toBe(1);
  });

  it('a seek mid-count does not restart it; pause keeps the digits', () => {
    front.live(0, false);
    now = 50000;
    front.live(2, true);
    now = 50700;
    front.live(2, true);
    const half = pos()[2];
    now = 50800;
    front.live(0.2, true);
    expect(pos()[2]).not.toBe(0);
    expect(pos()[2]).not.toBe(half);
    now = 51400;
    front.live(0.2, true);
    expect(pos().slice(0, 3)).toEqual([1, 2, 0]);
    front.live(0.2, false);
    expect(pos().slice(0, 3)).toEqual([1, 2, 0]);
  });

  it('Stop and a new track go back to 000, then count again', () => {
    front.live(0, false);
    expect(pos()).toEqual([0, 0, 0, 0]);
    expect(front.el.querySelector('.bpm.settled')).toBeNull();
    now = 20000;
    front.live(1, true);
    now = 20100;
    front.live(1, true);
    expect(pos()[2]).not.toBe(0);
    now = 30000;
    front.live(1, true);
    expect(pos().slice(0, 3)).toEqual([1, 2, 0]);
    a = { ...A1 };
    front.live(1, false);
    expect(pos()).toEqual([0, 0, 0, 0]);
  });
});

describe('knob catch', () => {
  it('a small drag stays on a mark and pulls a neighbour onto it', () => {
    expect(detentDrag(8, 0.02, 1, 32, 4)).toBe(8);
    expect(detentDrag(7, 0.02, 1, 32, 4)).toBe(8);
  });
  it('a full turn spans the range', () => {
    expect(detentDrag(1, 1, 1, 32, 4)).toBe(32);
    expect(detentDrag(32, -1, 1, 32, 4)).toBe(1);
  });
  it('every value is reachable at the Shift rate, and a mark holds about 3× as long', () => {
    const n = new Map<number, number>();
    for (let u = 0; u <= 1; u += 0.2 / 1500) {
      const v = detentDrag(1, u, 1, 32, 4);
      n.set(v, (n.get(v) ?? 0) + 1);
    }
    expect(n.size).toBe(32);
    const r = (n.get(8) ?? 0) / (n.get(7) ?? 1);
    expect(r).toBeGreaterThan(2.5);
    expect(r).toBeLessThan(3.5);
  });
  it('a value past the range starts from the nearer end', () => {
    expect(detentDrag(64, -0.001, 1, 32, 4)).toBe(32);
    expect(detentDrag(0, 0.001, 1, 32, 4)).toBe(1);
  });
  it('a plain knob starting past its range drags from its end', () => {
    const k = document.createElement('div');
    const put = vi.fn();
    knob(k, 'Offset', [0, 31, 1], String, () => 100, put);
    k.dispatchEvent(new PointerEvent('pointerdown', { clientY: 100 }));
    k.dispatchEvent(new PointerEvent('pointermove', { clientY: 115 }));
    expect(put).toHaveBeenLastCalledWith(28);
  });
  it('a knob with marks draws one per multiple; a plain knob none', () => {
    const k = document.createElement('div');
    knob(
      k,
      'Every',
      [1, 32, 1, 4],
      String,
      () => 4,
      () => {},
    );
    expect(k.querySelectorAll('.mk').length).toBe(8);
    const p = document.createElement('div');
    knob(
      p,
      'Lo',
      [0, 1, 0.01],
      String,
      () => 0.5,
      () => {},
    );
    expect(p.querySelectorAll('.mk').length).toBe(0);
  });
});

describe('lampFit', () => {
  it('two lamps in a tall cell stack', () => {
    expect(lampFit(2, 72, 90)).toEqual({ mode: 'col', s: 42 });
  });
  it('three lamps go two over one when that is biggest', () => {
    expect(lampFit(3, 72, 90)).toEqual({ mode: 'tri', s: 33 });
  });
  it('three lamps stack in a big cell', () => {
    expect(lampFit(3, 72, 230)).toEqual({ mode: 'col', s: 72 });
  });
  it('a short cell keeps a row', () => {
    expect(lampFit(3, 72, 44)).toEqual({ mode: 'row', s: 20 });
  });
});
it("measure arranges a gate's three lamps to fit its cell", () => {
  const el = document.createElement('div');
  const o = createOutputs(el, { jump() {} });
  o.build(
    [0, 1, 2].map((i) => ({ i, t: { ...cross } })) as unknown as Parameters<
      typeof o.build
    >[0],
  );
  const cell = el.querySelector('.obox[data-out=burst]') as HTMLElement;
  Object.defineProperty(cell, 'clientWidth', { value: 100 });
  Object.defineProperty(cell, 'clientHeight', { value: 132 });
  Object.defineProperty(cell.querySelector('.k'), 'offsetHeight', {
    value: 16,
  });
  o.measure();
  const l = cell.querySelector('.lights') as HTMLElement;
  expect(l.className).toBe('lights tri');
  expect(l.style.getPropertyValue('--ms')).toBe('33px');
});

describe('loop', () => {
  const btn = (root: HTMLElement) =>
    root.querySelector('.loop') as HTMLButtonElement;
  const tick = (
    audio: { dispatchEvent(e: Event): boolean },
    ev = 'timeupdate',
  ) => audio.dispatchEvent(new Event(ev));

  it('repeats the visible window and puts it in the link', () => {
    const { root, audio, setLoop } = setup(300);
    btn(root).click();
    expect(btn(root).getAttribute('aria-pressed')).toBe('true');
    expect(setLoop).toHaveBeenLastCalledWith([0, 25]);
    audio.currentTime = 25.1;
    tick(audio);
    expect(audio.currentTime).toBe(0);
  });
  it('jumps back just before the loop start, so a hit on it still plays', () => {
    // the driver skips hits at a seek; landing early lets the beat arrive by playback
    const { audio } = setup(300, true, [100, 110]);
    expect(audio.currentTime).toBeLessThan(100);
    expect(audio.currentTime).toBeGreaterThan(99.8);
  });
  it('a link loop opens on it, looping', () => {
    const { root, audio } = setup(300, true, [100, 110]);
    expect(btn(root).getAttribute('aria-pressed')).toBe('true');
    expect(audio.currentTime).toBeCloseTo(99.9);
    audio.currentTime = 110.2;
    tick(audio);
    expect(audio.currentTime).toBeCloseTo(99.9);
  });
  it('turning it off drops it from the link and stops wrapping', () => {
    const { root, audio, setLoop } = setup(300);
    btn(root).click();
    btn(root).click();
    expect(setLoop).toHaveBeenLastCalledWith(null);
    audio.currentTime = 30;
    tick(audio);
    expect(audio.currentTime).toBe(30);
    btn(root).click();
    expect(setLoop).toHaveBeenLastCalledWith([0, 25]);
  });
  it('a loop outside the track is dropped', () => {
    const { root, setLoop } = setup(300, true, [400, 500]);
    expect(btn(root).getAttribute('aria-pressed')).toBe('false');
    expect(setLoop).toHaveBeenLastCalledWith(null);
  });
  it('a new track turns the loop off', () => {
    const s = setup(300, true, [100, 110]);
    s.analysed();
    expect(btn(s.root).getAttribute('aria-pressed')).toBe('false');
    expect(s.setLoop).toHaveBeenLastCalledWith(null);
  });
  it('stop goes to the loop start and keeps the window', () => {
    const { root, audio, setLoop } = setup(300, true, [100, 110]);
    audio.currentTime = 105;
    (root.querySelector('.stop') as HTMLElement).click();
    expect(audio.currentTime).toBeCloseTo(99.9);
    expect(setLoop).toHaveBeenLastCalledWith([100, 110]);
  });
  it('a seek outside moves the loop', () => {
    const { audio, setLoop } = setup(300, true, [100, 110]);
    audio.currentTime = 200;
    // browsers fire timeupdate before seeked: it must not wrap a seek back
    tick(audio);
    expect(audio.currentTime).toBe(200);
    tick(audio, 'seeked');
    const [a, b] = setLoop.mock.calls.at(-1)?.[0] ?? [0, 0];
    expect(a).toBeLessThan(200);
    expect(b).toBeGreaterThan(200);
    expect(b - a).toBeCloseTo(10, 1);
  });
  it('a loop at the track end plays on from its start', () => {
    const { audio } = setup(300, true, [290, 300]);
    audio.currentTime = 300;
    audio.paused = true;
    tick(audio, 'ended');
    expect(audio.currentTime).toBeCloseTo(289.9);
    expect(audio.play).toHaveBeenCalled();
  });
  it('the loop snaps to whole beats', () => {
    const { audio, setLoop } = setup(300, true, [1.2, 3.1]);
    expect(setLoop).toHaveBeenLastCalledWith([1, 3]);
    expect(audio.currentTime).toBeCloseTo(0.9);
    audio.currentTime = 3.05;
    tick(audio);
    expect(audio.currentTime).toBeCloseTo(0.9);
  });
  it('the jump back does not drag the window along', () => {
    // the window starts past a beat, so the loop starts just before it
    const { audio, setLoop } = setup(300, true, [1.2, 3.2]);
    expect(setLoop).toHaveBeenLastCalledWith([1, 3]);
    audio.currentTime = 3.1;
    tick(audio);
    expect(audio.currentTime).toBeCloseTo(0.9);
    tick(audio, 'seeked');
    expect(setLoop).toHaveBeenLastCalledWith([1, 3]);
  });
  it('zooming the loop end past the playhead brings it back', () => {
    const { root, audio } = setup(300);
    btn(root).click();
    audio.currentTime = 20;
    const lane = root.querySelector('.front .lane') as HTMLElement;
    // happy-dom drops modifier keys and clientX from a wheel event's init
    lane.dispatchEvent(
      Object.assign(
        new WheelEvent('wheel', {
          deltaY: -100,
          cancelable: true,
          bubbles: true,
        }),
        { ctrlKey: true, clientX: 0 },
      ),
    );
    expect(audio.currentTime).toBe(0);
  });
  it('turning it on with the playhead elsewhere goes to the window', () => {
    const { root, audio } = setup(300);
    audio.currentTime = 100;
    btn(root).click();
    expect(audio.currentTime).toBe(0);
  });
});
