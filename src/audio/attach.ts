import type { Mycelium } from '../index.js';
import {
  type Analysis,
  createAnalyzer,
  mixDown,
  setCrossover,
} from './analyze.js';
import { compile, type Program } from './compile.js';
import { DEFAULT_CONFIG, type MusicConfig, normalizeConfig } from './config.js';
import { createDriver, type Driver } from './driver.js';

export interface MusicHandle {
  /** Rejects on a fetch or decode failure; the mycelium keeps running. */
  readonly ready: Promise<void>;
  analysis(): Analysis | null;
  program(): Program | null;
  /** Releases the old outputs, then recompiles; no re-analysis. */
  setConfig(c: MusicConfig): void;
  /** Every (re)load reports here. */
  onStatus(cb: (s: 'loading' | 'ready' | 'error', msg?: string) => void): void;
  /** Drives another instance; no re-analysis. */
  setTarget(m: Mycelium): void;
  /** Stops the loop and releases every CV the music pinned. */
  detach(): void;
}

export const SONG_PLACEHOLDER = 'YOUR-SONG.mp3';

export interface AttachOptions {
  /** Play at once, or on the visitor's first click or key press. Default true. */
  autoplay?: boolean;
}

const CHUNK_FRAMES = 1500;
const NO_SONG = `Music embedded, but no song set. Replace ${SONG_PLACEHOLDER} in the embed code.`;

export function attachMusic(
  m: Mycelium,
  media: HTMLMediaElement,
  config: MusicConfig = DEFAULT_CONFIG,
  options: AttachOptions = {},
): MusicHandle {
  let target = m;
  let cfg = normalizeConfig(config);
  let analysis: Analysis | null = null;
  let program: Program | null = null;
  let driver: Driver | null = null;
  let loadedSrc = '';
  let gen = 0;
  let detached = false;
  let tPrev = 0;
  let raf = 0;
  const listeners: ((
    s: 'loading' | 'ready' | 'error',
    msg?: string,
  ) => void)[] = [];
  const report = (s: 'loading' | 'ready' | 'error', msg?: string) => {
    for (const cb of listeners) cb(s, msg);
  };
  const srcOf = () => media.currentSrc || media.src;
  const isPlaceholder = () =>
    [media.getAttribute('src'), srcOf()].some(
      (s) => s?.split(/[?#]/)[0].split('/').pop() === SONG_PLACEHOLDER,
    );
  let overlay: HTMLElement | null = null;
  const clearOverlay = () => {
    overlay?.remove();
    overlay = null;
  };
  const showOverlay = () => {
    overlay = document.createElement('div');
    overlay.setAttribute('role', 'alert');
    overlay.textContent = NO_SONG;
    overlay.style.cssText =
      'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:2em;font:600 clamp(18px,4vw,36px)/1.3 system-ui,sans-serif;color:#fff;text-shadow:0 1px 6px #000;z-index:10';
    (media.parentElement ?? document.body).append(overlay);
  };
  // pointerup/keydown grant user activation on touch; pointerdown does not
  const gestures = ['pointerup', 'keydown'] as const;
  const onGesture = () => {
    media.play().then(dropGesture, () => {});
  };
  const dropGesture = () => {
    for (const g of gestures) document.removeEventListener(g, onGesture, true);
  };

  const release = () => {
    if (driver) target.modulate(driver.release());
    driver = null;
  };
  const build = () => {
    if (!analysis) return;
    const [a, b] = cfg.crossover;
    if (analysis.crossover[0] !== a || analysis.crossover[1] !== b)
      setCrossover(analysis, cfg.crossover);
    program = compile(analysis, cfg);
    driver = createDriver(program);
  };

  const load = async (mine: number) => {
    const src = srcOf();
    loadedSrc = src;
    const res = await fetch(src);
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    const buf = await res.arrayBuffer();
    // offline at 44.1 kHz so every machine computes the same signals
    const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(
      buf,
    );
    const channels: Float32Array[] = [];
    for (let i = 0; i < audio.numberOfChannels; i++)
      channels.push(audio.getChannelData(i));
    const an = createAnalyzer(
      mixDown(channels),
      audio.sampleRate,
      cfg.crossover,
    );
    while (!an.step(CHUNK_FRAMES)) {
      await new Promise((r) => setTimeout(r, 0));
      if (mine !== gen) return;
    }
    if (mine !== gen) return;
    analysis = an.result();
    build();
  };

  // settles with the first track that is actually analysed, not a superseded one
  let resolveReady: () => void = () => {};
  let rejectReady: (e: unknown) => void = () => {};
  const ready = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });
  ready.catch(() => {});

  const start = () => {
    const mine = ++gen;
    release();
    analysis = null;
    program = null;
    clearOverlay();
    report('loading');
    if (isPlaceholder()) {
      showOverlay();
      report('error', 'no song set');
      rejectReady(new Error('no song set'));
      return;
    }
    if (!srcOf()) return; // loadedmetadata starts the load once a source is chosen
    load(mine).then(
      () => {
        if (mine !== gen) return;
        report('ready');
        resolveReady();
      },
      (e: unknown) => {
        if (mine !== gen) return;
        loadedSrc = '';
        console.error('mycelium: music failed to load', e);
        report('error', e instanceof Error ? e.message : String(e));
        rejectReady(e);
      },
    );
  };

  const onMeta = () => {
    if (srcOf() !== loadedSrc) start();
  };
  media.addEventListener('loadedmetadata', onMeta);

  const tick = () => {
    raf = requestAnimationFrame(tick);
    const t = media.currentTime;
    if (driver) {
      driver.frame(tPrev, t, !media.paused && !media.ended);
      target.modulate(driver.values);
    }
    tPrev = t;
  };
  raf = requestAnimationFrame(tick);

  start();
  if (options.autoplay !== false && !overlay) {
    media.play().catch(() => {
      if (detached) return;
      for (const g of gestures) document.addEventListener(g, onGesture, true);
    });
  }

  return {
    ready,
    analysis: () => analysis,
    program: () => program,
    setConfig(c) {
      cfg = normalizeConfig(c);
      if (detached || !analysis) return;
      release();
      build();
    },
    onStatus: (cb) => {
      listeners.push(cb);
    },
    setTarget(next) {
      if (driver) target.modulate(driver.release());
      target = next;
    },
    detach() {
      detached = true;
      cancelAnimationFrame(raf);
      media.removeEventListener('loadedmetadata', onMeta);
      dropGesture();
      clearOverlay();
      gen++;
      rejectReady(new Error('detached'));
      release();
    },
  };
}
