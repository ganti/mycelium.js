import type {
  Analysis,
  MusicConfig,
  MusicHandle,
  Program,
  Trigger,
} from '../../audio/index';
import { trackTags } from '../covers';
import { fallbackCover } from '../id3';
import { type ICONS, icon } from '../panel';
import {
  fmtHz,
  type Ropes,
  ropeStep,
  sizeCv,
  vKnob,
  XR,
  xFrac,
  xoSet,
} from './draw';
import { createFront } from './front';
import {
  BANDS3,
  BLANK,
  type Dev,
  isBand,
  loopText,
  RULES,
  SIGNALS,
  type Sig,
  sigOf,
  snapLoop,
} from './model';
import { createOutputs, padJack } from './outputs';
import { TV_BACK } from './tvback';

type Track = { name: string; url: string };
export interface DawDeps {
  audio: HTMLMediaElement;
  handle: () => MusicHandle | null;
  config: () => MusicConfig;
  setConfig(c: MusicConfig): void;
  tracks: Track[];
  pickTrack(t: Track | File): void;
  onBack(): void;
  onReady(): void;
  /** The sidebar's Random: a new seed, theme, background and shape. */
  random(): void;
  /** The link's loop, read once at boot. */
  loop(): [number, number] | null;
  setLoop(l: [number, number] | null): void;
}
export interface DawTrack {
  title: string;
  artist?: string;
  album?: string;
  year?: string;
  track?: string;
  cover?: string;
  links?: { url: string; label?: string }[];
}
export interface Daw {
  show(): void;
  hide(): void;
  refresh(): void;
  setTrack(t: DawTrack | null): void;
  ready(): boolean;
  previewSlot: HTMLElement;
}

// the small strip's bus height, also outputs.css's fallback
const SMALL = 270;
const P_ = (t: Trigger) => t as unknown as Record<string, number>;
const fr = (a: Analysis, t: number) =>
  Math.max(0, Math.min(a.frames - 1, Math.floor(t / a.dt)));
const at = (a: Analysis, arr: ArrayLike<number>, t: number) =>
  arr[Math.max(0, Math.min(a.frames - 1, Math.round(t / a.dt)))];
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clock = (t: number) => {
  const m = Math.floor(t / 60);
  return `${String(m).padStart(2, '0')}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
};

// "Artist - Title.mp3"; without " - " it is the title only
const splitName = (name: string): [string | undefined, string] => {
  const n = name.replace(/\.[^.]+$/, '');
  const i = n.indexOf(' - ');
  return i < 0 ? [undefined, n] : [n.slice(0, i), n.slice(i + 3)];
};

const linkName = (u: string): [string, string] => {
  try {
    const h = new URL(u).hostname.replace(/^www\./, '');
    if (h.endsWith('bandcamp.com')) return ['Bandcamp', 'bc'];
    if (h.endsWith('soundcloud.com')) return ['SoundCloud', 'sc'];
    for (const n of ['YouTube', 'Spotify', 'Discogs'])
      if (h.includes(n.toLowerCase())) return [n, ''];
    return [h, ''];
  } catch {
    return [u, ''];
  }
};

const DEFS =
  '<svg width="0" height="0" style="position:absolute"><defs><radialGradient id="plug" cx="35%" cy="30%" r="80%"><stop offset="0" stop-color="#f4f5f6"/><stop offset="0.5" stop-color="#9aa0a6"/><stop offset="1" stop-color="#4b5056"/></radialGradient><linearGradient id="cyl" x1="0" x2="1"><stop offset="0" stop-color="#cdbb86"/><stop offset="0.35" stop-color="#fff4d2"/><stop offset="0.65" stop-color="#f6e7ba"/><stop offset="1" stop-color="#c4b07a"/></linearGradient><linearGradient id="drumshade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0.75"/><stop offset="0.3" stop-color="#000" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.12"/><stop offset="0.7" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.75"/></linearGradient><linearGradient id="glass" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.25" stop-color="#fff" stop-opacity="0.22"/><stop offset="0.4" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="dwin"><rect x="7" y="7" width="52" height="118"/></clipPath></defs></svg>';

export function createDaw(root: HTMLElement, deps: DawDeps): Daw {
  const { audio } = deps;
  root.innerHTML = `<div class="app">
  <div class="topbar">
    <div class="tport">
      <div class="backlabel"><span class="logo">mycelium<em>.js</em></span>AUDIO ANALYZER · MODEL MA-1</div>
      <div class="wmbar"><span class="logo">mycelium<em>.js</em></span></div>
      <div class="nowp">
        <span class="cvbox"><button tabindex="-1" class="coverbtn" aria-haspopup="listbox" aria-expanded="false" title="Choose a track"><img alt="" hidden /><i class="caret" aria-hidden="true">▾</i></button></span><input type="file" accept="audio/*" hidden />
        <div class="meta"><div class="title"></div><div class="artist"></div><div class="album"></div><div class="links"></div></div>
      </div>
      <div class="tr2"><button tabindex="-1" class="btn big play" aria-label="Play" disabled>▶</button><button tabindex="-1" class="stop" aria-label="Stop" title="Stop: back to the start, or to the loop's start">■</button><span class="time">00:00.0</span><button tabindex="-1" class="loop" aria-pressed="false" title="Loop what you see" aria-label="Loop" disabled>⟲</button></div>
      <canvas class="scrub" title="The whole track: click to move around it, drag the window's edges to zoom, drag inside it to pan"></canvas><span class="spanlbl" hidden></span>
      <div class="dstatus" role="status" aria-live="polite"><div class="prog"><i></i></div><span class="msg"></span></div>
    </div>
    <div class="outputs"></div>
  </div>
  <div class="lanes"></div>
  <svg id="cables" aria-hidden="true"></svg>${DEFS}
</div>`;
  const q = <T extends Element = HTMLElement>(s: string) =>
    root.querySelector(s) as T;
  const app = q('.app');
  const grid = q('.lanes');
  const cablesSvg = q<SVGSVGElement>('#cables');
  const playBtn = q<HTMLButtonElement>('.play');
  const loopBtn = q<HTMLButtonElement>('.loop');
  const libBtn = q<HTMLButtonElement>('.coverbtn');
  const fileIn = q<HTMLInputElement>('input[type=file]');
  const coverImg = q<HTMLImageElement>('.coverbtn img');
  const noCover = fallbackCover({});
  // No track yet: everything but the track list is blurred, and the list stays open.
  let picking = true;
  let unblur: ReturnType<typeof setTimeout> | undefined;
  // after the first pick the blur waits for the analysis, so play starts with the lanes drawn
  let waiting = false;
  root.classList.add('picking');
  coverImg.src = noCover;
  coverImg.hidden = false;
  const scrub = q<HTMLCanvasElement>('.scrub');
  const outsEl = q('.outputs');
  const outs = createOutputs(outsEl, { jump: (out) => jumpTo(out) });
  const svg = (n: keyof typeof ICONS) => icon(n).outerHTML;
  outsEl.insertAdjacentHTML(
    'beforeend',
    `<div class="pv dock"><div class="bar"><button tabindex="-1" class="pvrand" title="Surprise me: a new seed, theme, background and shape" aria-label="Random mycelium">${svg('die')}<span>Random mycelium</span></button><span class="pvkeys"><button tabindex="-1" class="pvgrow" title="Make the preview taller">${svg('taller')}</button><button tabindex="-1" class="pvfloat" title="Float the preview">${svg('float')}</button><button tabindex="-1" class="pvdock" title="Dock the preview in the top bar" hidden>${svg('dock')}</button><button tabindex="-1" class="pvback" title="Back to the mycelium (Esc)" aria-label="Back to mycelium"><span class="lbl">Back to mycelium <kbd>Esc</kbd></span>${svg('full')}</button></span></div><div class="stage"></div></div><div class="tvback">${TV_BACK}</div>`,
  );
  const pv = q('.pv');
  const tv = q('.tvback');
  const previewSlot = q('.pv .stage');
  const growBtn = q('.pvgrow');
  let big = false;
  let base = 0;
  let floatCss = '';
  // kept reachable: 40 px stays on screen sideways and below, and the top bar never goes above the window
  const place = (x: number, y: number) => {
    const w = pv.getBoundingClientRect().width;
    pv.style.right = pv.style.bottom = 'auto';
    pv.style.left = `${Math.min(Math.max(x, 40 - w), innerWidth - 40)}px`;
    pv.style.top = `${Math.min(Math.max(y, 0), innerHeight - 40)}px`;
  };
  const reclamp = () => {
    if (pv.style.left)
      place(parseFloat(pv.style.left), parseFloat(pv.style.top));
  };
  // capped so the sticky top bar leaves the lanes at least 40% of a short window, never below the small strip, so big is never shorter than small
  const bigH = () =>
    Math.max(SMALL, Math.min(2 * base, 0.6 * innerHeight - 40));
  const sizeDock = () => {
    const tall = big && pv.classList.contains('dock');
    const h = tall ? bigH() : SMALL;
    const bus = q('.obus');
    if (pv.classList.contains('dock')) pv.style.height = tall ? `${h}px` : '';
    app.classList.toggle('pvbig', tall);
    bus.style.setProperty('--bus', `${h}px`);
    outs.measure();
    paintScrub();
  };
  const dock = (on: boolean) => {
    if (on === pv.classList.contains('dock')) return;
    pv.classList.toggle('dock', on);
    pv.classList.toggle('float', !on);
    for (const b of pv.querySelectorAll<HTMLElement>(
      '.bar button:not(.pvback, .pvrand)',
    ))
      b.hidden = b.matches('.pvgrow, .pvfloat') !== on;
    if (on) {
      floatCss = pv.style.cssText;
      pv.style.cssText = '';
      outsEl.insertBefore(pv, tv);
      sizeDock();
    } else {
      pv.style.cssText = floatCss;
      app.append(pv);
      sizeDock();
      reclamp();
    }
  };
  let userFloat = false;
  // without room beside the strip the preview floats until the room is back; happy-dom has no layout, so 0 counts as room
  // floating measures the small strip, never narrower than the big one it docks into, so it cannot flip back and forth
  const fitDock = () => {
    const bus = q('.obus');
    const o = outsEl.getBoundingClientRect();
    const ok =
      !o.width ||
      o.right - 21 - bus.getBoundingClientRect().left - bus.scrollWidth >= 160;
    if (!userFloat) dock(ok);
    q('.pvdock').hidden = !ok || pv.classList.contains('dock');
  };
  // mid-turn the rects are transformed; the turn fits again when it ends
  const fitSide = () => {
    if (app.classList.contains('flip')) return;
    if (!back()) {
      sizeDock();
      return fitDock();
    }
    outs.measure();
    // the TV fills the strip's free room, unless too little is left to read it
    tv.hidden = false;
    tv.hidden = tv.getBoundingClientRect().width < 180;
  };
  // floating, it sits outside the sticky top bar, whose stacking context would put the cables above it
  q('.pvfloat').onclick = () => {
    userFloat = true;
    dock(false);
  };
  q('.pvdock').onclick = () => {
    userFloat = false;
    dock(true);
  };
  q('.pvback').onclick = () => deps.onBack();
  previewSlot.ondblclick = () => deps.onBack();
  q('.pvrand').onclick = () => deps.random();
  growBtn.onclick = () => {
    if (!big) base = pv.getBoundingClientRect().height;
    big = !big;
    growBtn.title = `Make the preview ${big ? 'shorter' : 'taller'}`;
    growBtn.replaceChildren(icon(big ? 'shorter' : 'taller'));
    sizeDock();
  };
  pv.addEventListener('pointerdown', (e) => {
    const r = pv.getBoundingClientRect();
    // docked, it only leaves by the float button; the corner is the resize grip
    if (
      e.button !== 0 ||
      pv.classList.contains('dock') ||
      (e.target as Element).closest('button') ||
      (e.clientX > r.right - 18 && e.clientY > r.bottom - 18)
    )
      return;
    e.preventDefault();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    const mv = (ev: PointerEvent) => place(ev.clientX - dx, ev.clientY - dy);
    const up = () => {
      removeEventListener('pointermove', mv);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', mv);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  });

  let A: Analysis | null = null;
  let P: Program | null = null;
  let span = 25;
  let view: [number, number] = [0, span];
  let looping = false;
  // the window snapped to beats; the window itself stays free so zoom and pan stay smooth
  let loop: [number, number] = [0, 0];
  // the link's loop waits for its track's analysis; a pick of another track drops it
  let pending = deps.loop();
  const colors: Record<string, string> = {};
  let devs: Dev[] = [];
  let built = '';
  const bandRows: { sig: Sig; h: HTMLElement }[] = [];
  let paintXo: (() => void) | null = null;
  let subscribed: MusicHandle | null = null;
  let status: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  let statusMsg = '';
  const cfg = () => deps.config();
  const set = (c: Partial<MusicConfig>) => deps.setConfig({ ...cfg(), ...c });
  const head = () => audio.currentTime || 0;
  const back = () => app.classList.contains('back');

  const xo = () => cfg().crossover;
  const subOf = (id: string) => {
    const [a, b] = xo();
    return id === 'low'
      ? `20 Hz–${fmtHz(a)}`
      : id === 'mid'
        ? `${fmtHz(a)}–${fmtHz(b)}`
        : `${fmtHz(b)}–20 kHz`;
  };
  const readColors = () => {
    const s = getComputedStyle(root);
    for (const k of ['rhythm', 'intensity', 'timbre', 'trigger', 'mono'])
      colors[k] = s.getPropertyValue(`--${k}`).trim();
  };

  const front = createFront({
    cfg,
    set(c) {
      set(c);
      // a new trigger changes what is built; knob turns do not
      if (key() !== built) buildUI();
    },
    analysis: () => A,
    devs: () => devs,
    view: () => view,
    seek: (t) => seekTo(t),
    colors,
  });
  app.insertBefore(front.el, grid);

  function jumpTo(out: Trigger['output']) {
    if (!back()) front.jump(out);
  }

  function seekTo(t: number) {
    if (!A) return;
    audio.currentTime = Math.max(0, Math.min(A.duration - 0.05, t));
    drawOver();
  }
  function cell(height: number, cls: string) {
    const c = document.createElement('div');
    c.className = `c ${cls}`;
    c.style.height = `${height}px`;
    return c;
  }
  const gap = (cls = 'gap') =>
    grid.appendChild(
      Object.assign(document.createElement('div'), { className: cls }),
    );
  // one OUT box per source, one port per trigger it feeds
  const outBox = (id: string, n: number, label: string, tab: string) =>
    `<span class="sout"><div class="silk one" data-t="${tab}" style="width:${58 + 40 * (Math.max(1, n) - 1)}px">${Array.from({ length: Math.max(1, n) }, (_, i) => `<span class="jk" data-j="sig-${id}-${i}"><i></i><em>${n > 1 ? i + 1 : label}</em></span>`).join('')}</div></span>`;

  function markEqEnd() {
    const g = [
      ...grid.querySelectorAll<HTMLElement>(':scope > .eqg:not(.gap)'),
    ];
    const nx = g.at(-1)?.nextElementSibling as HTMLElement | null;
    if (nx?.classList.contains('gap')) nx.classList.add('eqlip');
    const eu = grid.querySelector<HTMLElement>('.equnit');
    if (!eu || !g.length) return;
    const ch = document.createElement('div');
    ch.className = 'eqchassis';
    ch.innerHTML =
      '<span class="side l"><i class="ear"></i><i class="hd"></i></span><span class="side r"><i class="hd"></i><i class="ear"></i></span><span class="frame"><i class="hole"></i></span>';
    grid.append(ch);
    const end = nx?.classList.contains('eqlip')
      ? nx
      : (g.at(-1) as HTMLElement);
    ch.style.top = `${eu.offsetTop}px`;
    ch.style.height = `${end.offsetTop + end.offsetHeight - eu.offsetTop}px`;
  }

  // the back: every trigger is its own rear unit, whatever the front folds
  function buildUI() {
    readColors();
    built = key();
    devs = cfg().triggers.map((t, i) => ({
      i,
      t,
      type: t.rule === 'cv' ? 'cv' : 'gate',
      res: null,
    }));
    syncProgram();
    front.build();
    grid.innerHTML = '';
    bandRows.length = 0;
    playBtn.disabled = !A;
    loopBtn.disabled = !A;

    const beatDevs = devs.filter((d) => d.t.source === 'beats');
    const oh = document.createElement('div');
    oh.className = 'h mod';
    oh.style.setProperty('--c', colors.timbre);
    oh.style.height = '110px';
    oh.innerHTML = `<div class="rear"><span class="screw"></span><span class="led"></span><div class="plate"><b>Beats</b><small>decoder · mono · 44.1 kHz</small></div><span class="screw"></span></div>`;
    const oc = cell(110, 'core mod');
    oc.style.setProperty(
      '--vx',
      `${110 + 40 * (Math.max(1, beatDevs.length) - 1)}px`,
    );
    oc.insertAdjacentHTML(
      'beforeend',
      `${outBox('beats', beatDevs.length, 'Clock out', 'BEATS')}<div class="deco"><div class="power"><span class="fuse"></span><em>500 mA</em></div><div class="fan"></div>
    <div class="plates"><div class="caution"><span class="bolt">⚡</span><b>CAUTION</b><small>live nuclei · do not remove cover</small></div><div class="serial">SERIAL NO. <b>MA1-2026-1214</b></div></div></div>`,
    );
    grid.append(oh, oc);
    for (const d of beatDevs) device(d);

    for (const s of [
      ...SIGNALS.slice(1).filter((s) => !isBand(s.id)),
      ...SIGNALS.filter((s) => isBand(s.id)),
    ]) {
      const band = isBand(s.id);
      const sd = devs.filter((d) => d.t.source === s.id);
      const H =
        band || sd.some((d) => d.type === 'cv') ? Math.max(s.h, 76) : s.h;
      if (s.id === 'low') {
        gap();
        eqUnit();
      } else if (band) gap('gap small eqg');
      else gap();
      const h = document.createElement('div');
      h.className = `h${band ? ` band b-${s.id}` : ''}`;
      h.style.setProperty('--c', colors[s.fam]);
      h.style.height = `${H}px`;
      h.innerHTML = `<div class="rear"><span class="screw"></span><span class="led ${sd.length ? '' : 'off'}"></span><div class="plate"><b>${band ? `${s.name} band` : s.name}</b><small>${band ? subOf(s.id) : 'signal processor'}</small></div><span class="screw"></span></div>`;
      const c2 = cell(H, '');
      if (!band) {
        h.classList.add('mod');
        c2.classList.add('mod');
      }
      c2.insertAdjacentHTML(
        'beforeend',
        outBox(s.id, sd.length, band ? `${s.name} out` : 'Out', 'OUT'),
      );
      c2.style.setProperty(
        '--vx',
        `${110 + 40 * (Math.max(1, sd.length) - 1)}px`,
      );
      if (band) {
        h.classList.add('eqg');
        c2.classList.add('eqg', `b-${s.id}`);
        c2.insertAdjacentHTML(
          'beforeend',
          `<span class="bandin"><span class="jk" data-j="bin-${s.id}"><i></i><em>Input</em></span></span>`,
        );
        bandRows.push({ sig: s, h });
      }
      grid.append(h, c2);
      for (const d of sd) device(d);
    }
    gap();
    markEqEnd();
    grid.insertAdjacentHTML('beforeend', `<div class="blank">${BLANK}</div>`);
    outs.build(devs);
    fitSide();
    draw();
  }

  // the EQ is one rack unit across the full width (it is not time-based, so it is not a lane)
  function eqUnit() {
    const u = document.createElement('div');
    u.className = 'equnit';
    const [x0, x1] = xo();
    const lamps = BANDS3.map(
      (b) =>
        `<div class="bl"><span class="bulb sm eql-${b}"></span><em>${b.toUpperCase()}</em><span class="jk" data-j="eqo-${b}"><i></i></span></div>`,
    ).join('');
    u.innerHTML = `<div class="eqface"><span class="ear"><i></i><i></i></span><span class="handle"></span><div class="brand"><span class="badge">MYCO · EQ-3</span><div class="logo"><b>Crossover</b><span class="stack">3-band<br>spectral<br>equalizer</span></div></div>
      <div class="eqctl"><div class="sect" data-t="CROSSOVER"><div class="vkw" data-i="0">${vKnob(0, x0)}<em>LOW · MID</em></div><div class="vkw" data-i="1">${vKnob(1, x1)}<em>MID · HIGH</em></div></div>
      <div class="sect" data-t="BAND OUTPUT"><div class="bands">${lamps}</div></div>
      <div class="sect" data-t="POWER"><div class="pwr"><span class="swb"></span><div class="pilot"><span class="bulb sm red" style="--on:1"></span><em>ON</em></div></div></div></div><span class="handle"></span><span class="ear r"><i></i><i></i></span></div>`;
    grid.append(u);
    paintXo = () => {
      for (const i of [0, 1])
        for (const el of u.querySelectorAll(`.vkw[data-i="${i}"]`))
          (el.firstElementChild as HTMLElement).outerHTML = vKnob(i, xo()[i]);
    };
    for (const el of u.querySelectorAll<HTMLElement>('.vkw')) {
      const i = Number(el.dataset.i);
      el.title = 'Drag up or down (shift = fine)';
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        const y0 = e.clientY;
        const f0 = xFrac(i, xo()[i]);
        const mv = (ev: PointerEvent) => {
          const u = f0 + ((y0 - ev.clientY) / 160) * (ev.shiftKey ? 0.25 : 1);
          set({
            crossover: xoSet(
              xo(),
              i,
              XR[i][0] * (XR[i][1] / XR[i][0]) ** Math.max(0, Math.min(1, u)),
            ),
          });
          paintXo?.();
        };
        const up = () => {
          el.removeEventListener('pointermove', mv);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', mv);
        el.addEventListener('pointerup', up);
      });
    }
  }

  function device(d: Dev) {
    const s = sigOf(d.t);
    const R = RULES[d.t.rule];
    const dh = document.createElement('div');
    dh.className = `dev u-${d.type}${isBand(s.id) ? ' banddev' : ''}`;
    dh.style.setProperty('--src', colors[s.fam]);
    dh.style.height = '50px';
    dh.innerHTML = `<div class="rear"><span class="screw"></span><div class="plate"><b>${d.type === 'gate' ? 'Gate trigger' : 'CV trigger'}</b><small>${d.t.output} · ${R.label}</small></div><span class="trimw"><span class="trim" style="--a:${Math.round(-120 + 240 * (P_(d.t).thr ?? 0.5))}deg"></span><em>TRIM</em></span><div class="silk one" data-t="${d.type.toUpperCase()}"><span class="jk" data-j="in-${d.i}"><i></i><em>In</em></span></div><span class="screw"></span></div>`;
    const tc = cell(50, `t u-${d.type}`);
    tc.insertAdjacentHTML(
      'beforeend',
      `<span class="tout"><span class="jk" data-j="out-${d.i}"><i></i><em>${d.type === 'gate' ? 'Gate' : 'CV'} out</em></span></span><div class="win">${d.type === 'gate' ? '<i></i>'.repeat(8) : '<b></b><s></s><u></u>'}</div>`,
    );
    if (isBand(s.id)) {
      dh.classList.add('eqg');
      tc.classList.add('eqg');
    }
    grid.append(dh, tc);
    d.bk = tc.querySelector('.win') as HTMLElement;
  }

  function draw() {
    front.sync();
    front.draw();
    paintXo?.();
    drawOver();
  }

  function drawOver() {
    scrub.dataset.span = String(Math.round(view[1] - view[0]));
    if (!A) return;
    if (looping) {
      const l = snapped();
      if (loopText(l) !== loopText(loop)) {
        loop = l;
        deps.setLoop(l);
        // the wrap only catches a playhead that just passed the end
        if (head() >= l[1]) audio.currentTime = loopStart();
      }
    }
    const t = head();
    drawScrub(A, t);
    for (const b of BANDS3) {
      const v = (at(A, A[b], t) ** 2).toFixed(3);
      for (const el of root.querySelectorAll<HTMLElement>(`.eql-${b}`))
        el.style.setProperty('--on', v);
    }
    q('.time').innerHTML = `${clock(t)} <span>/ ${clock(A.duration)}</span>`;
    front.live(t, !audio.paused);
    if (back())
      for (const d of devs) {
        const r = d.res;
        if (!r || !d.bk) continue;
        if (r.hits) {
          let n = 0;
          let f = 0;
          for (let k = 0; k < r.hits.length && r.hits[k] <= t; k++) {
            n++;
            f = Math.exp(-(t - r.hits[k]) / 0.18);
          }
          const li = (n - 1) % 8;
          d.bk.querySelectorAll('i').forEach((el, i) => {
            el.style.setProperty(
              '--on',
              i === li
                ? (0.25 + 0.75 * f).toFixed(3)
                : i === (li + 7) % 8 && n > 0
                  ? '0.12'
                  : '0',
            );
          });
        } else {
          const v = (r.curve as Float32Array)[fr(A, t)];
          d.peak = Math.max(v, (d.peak ?? 0) - 0.006);
          d.bk.style.setProperty('--v', v.toFixed(3));
          d.bk.style.setProperty('--pk', d.peak.toFixed(3));
        }
      }
    outs.live(t, A, devs);
  }

  function drawScrub(a: Analysis, t: number) {
    const s = sizeCv(scrub);
    if (!s) return;
    const [g, w, h] = s;
    g.fillStyle = 'rgb(158 240 192 / 0.45)';
    for (let px = 0; px < w; px++) {
      let lo = 0;
      let hi = 0;
      for (
        let f = fr(a, (px / w) * a.duration),
          e = fr(a, ((px + 1) / w) * a.duration);
        f <= e;
        f++
      ) {
        lo = Math.min(lo, a.waveMin[f]);
        hi = Math.max(hi, a.waveMax[f]);
      }
      g.fillRect(px, (h / 2) * (1 - hi), 1, Math.max(1, (h / 2) * (hi - lo)));
    }
    const [wa, wb] = winPx(w);
    g.fillStyle =
      grip === 'in' || drag === 'in'
        ? 'rgb(158 240 192 / 0.22)'
        : 'rgb(158 240 192 / 0.14)';
    g.fillRect(wa, 0, wb - wa, h);
    if (looping) {
      const la = (loop[0] / a.duration) * w;
      g.fillStyle = 'rgb(240 181 74 / 0.35)';
      g.fillRect(la, 0, Math.max(2, (loop[1] / a.duration) * w - la), h);
    }
    g.fillStyle = '#9ef0c0';
    g.fillRect(wa, 0, 1, h);
    g.fillRect(wb - 1, 0, 1, h);
    const edge = drag === 'l' || drag === 'r' ? drag : grip;
    if (edge === 'l' || edge === 'r') {
      const ex = (edge === 'l' ? wa : wb) - 1.5;
      g.globalAlpha = drag ? 1 : 0.75;
      g.fillStyle = performance.now() - flashAt < 250 ? '#b5544a' : '#f0b54a';
      g.fillRect(ex, h * 0.18, 3, h * 0.64);
      g.fillStyle = 'rgb(0 0 0 / 0.6)';
      g.fillRect(ex, h * 0.42, 3, 1);
      g.fillRect(ex, h * 0.56, 3, 1);
      g.globalAlpha = 1;
    }
    g.fillStyle = '#fff';
    g.fillRect(Math.round((t / a.duration) * w), 0, 1, h);
  }
  // the playhead sits at a third of the lane
  const around = (t: number) => clampView([t - span / 3, t + (2 * span) / 3]);
  const scrubTo = (e: PointerEvent) => {
    if (!A) return;
    const r = scrub.getBoundingClientRect();
    const t =
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * A.duration;
    view = around(t);
    redraw();
    seekTo(t);
  };
  // the scrub bar's window is the lanes' span: its edges zoom, its inside pans, outside seeks
  const MIN_PX = 16;
  type Part = 'l' | 'r' | 'in' | null;
  let grip: Part = null;
  let drag: Part | 'seek' = null;
  let flashAt = -1;
  let lastX = 0;
  let moved = false;
  const spanLbl = q('.spanlbl');
  const paintScrub = () => {
    if (A) drawScrub(A, head());
  };
  // as drawn: never narrower than MIN_PX, centred on the true span
  const winPx = (w: number): [number, number] => {
    const D = A?.duration || 1;
    let a = (view[0] / D) * w;
    let b = (view[1] / D) * w;
    if (b - a < MIN_PX) {
      a = Math.max(0, Math.min(w - MIN_PX, (a + b - MIN_PX) / 2));
      b = a + MIN_PX;
    }
    return [a, b];
  };
  const part = (x: number, w: number): Part => {
    const [a, b] = winPx(w);
    const da = Math.abs(x - a);
    const db = Math.abs(x - b);
    if (Math.min(da, db) <= 6) return da <= db ? 'l' : 'r';
    return x > a && x < b ? 'in' : null;
  };
  const cursor = () => {
    scrub.style.cursor =
      drag === 'in'
        ? 'grabbing'
        : grip === 'in'
          ? 'grab'
          : grip
            ? 'ew-resize'
            : '';
  };
  scrub.addEventListener('pointerdown', (e) => {
    if (!A) return;
    scrub.setPointerCapture?.(e.pointerId);
    const r = scrub.getBoundingClientRect();
    drag = part(e.clientX - r.left, r.width) ?? 'seek';
    lastX = e.clientX;
    moved = false;
    if (drag === 'seek') return scrubTo(e);
    cursor();
    paintScrub();
  });
  scrub.addEventListener('pointermove', (e) => {
    const r = scrub.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (!drag || !A) {
      const p = A ? part(x, r.width) : null;
      if (p === grip) return;
      grip = p;
      cursor();
      paintScrub();
      return;
    }
    if (drag === 'seek') return scrubTo(e);
    const D = A.duration;
    const k = D / (r.width || 1);
    if (drag === 'in') {
      if (!moved && Math.abs(e.clientX - lastX) < 3) return;
      const d = (e.clientX - lastX) * k;
      view = clampView([view[0] + d, view[1] + d]);
    } else {
      if (!moved) {
        // an edge drag starts from the window as drawn; a click must not
        const [a, b] = winPx(r.width);
        view = [a * k, b * k];
      }
      const min = MIN_PX * k;
      const t = Math.max(0, Math.min(D, x * k));
      if (drag === 'l' ? t > view[1] - min : t < view[0] + min) {
        flashAt = performance.now();
        setTimeout(paintScrub, 260);
      }
      view =
        drag === 'l'
          ? [Math.max(0, Math.min(t, view[1] - min)), view[1]]
          : [view[0], Math.min(D, Math.max(t, view[0] + min))];
      span = view[1] - view[0];
      const [a, b] = winPx(r.width);
      spanLbl.textContent = `${span.toFixed(1)} s`;
      spanLbl.style.left = `${scrub.offsetLeft + Math.max(24, Math.min(r.width - 24, (a + b) / 2))}px`;
      spanLbl.style.top = `${scrub.offsetTop + 3}px`;
      spanLbl.hidden = false;
    }
    moved = true;
    lastX = e.clientX;
    redraw();
  });
  const endDrag = (e: PointerEvent) => {
    // a click inside the window still seeks
    if (drag === 'in' && !moved) scrubTo(e);
    drag = null;
    spanLbl.hidden = true;
    cursor();
    paintScrub();
  };
  scrub.addEventListener('pointerup', endDrag);
  scrub.addEventListener('pointercancel', endDrag);
  scrub.addEventListener('pointerleave', () => {
    if (drag || !grip) return;
    grip = null;
    cursor();
    paintScrub();
  });
  const clampView = ([a0, b0]: [number, number]): [number, number] => {
    const D = A?.duration ?? 30;
    let a = a0;
    let b = b0;
    const s = b - a;
    if (a < 0) [a, b] = [0, s];
    if (b > D) [a, b] = [D - s, D];
    return [Math.max(0, a), Math.min(D, b)];
  };
  const redraw = () => {
    front.draw();
    drawOver();
  };
  const laneBox = () => front.el.querySelector('.rscreen') as HTMLElement;
  front.el.addEventListener(
    'wheel',
    (e) => {
      if (!A || !(e.target as Element).closest('.lane')) return;
      const zoom = e.ctrlKey || e.metaKey;
      const pan = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (!zoom && !pan) return;
      e.preventDefault();
      const s = view[1] - view[0];
      if (zoom) {
        const r = laneBox().getBoundingClientRect();
        const t = view[0] + ((e.clientX - r.left) / (r.width || 1)) * s;
        span = Math.max(2, Math.min(A.duration, s * Math.exp(e.deltaY * 0.01)));
        view = clampView([
          t - (t - view[0]) * (span / s),
          t + (view[1] - t) * (span / s),
        ]);
      } else {
        const d =
          ((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) /
            600) *
          s;
        view = clampView([view[0] + d, view[1] + d]);
      }
      redraw();
    },
    { passive: false },
  );
  // past the first third the playhead stays put and the lanes scroll under it
  let ticking = false;
  function tick() {
    ticking = false;
    if (audio.paused || root.hidden || !A) return;
    wrap();
    const t = head();
    const s = view[1] - view[0];
    const k = 1 / 3 - 40 / (laneBox()?.clientWidth || 1e9);
    if (!looping && (t > view[0] + s * k || t < view[0])) {
      const v = clampView([t - s * k, t + s * (1 - k)]);
      if (v[0] !== view[0]) {
        view = v;
        redraw();
      }
    }
    drawOver();
    ticking = true;
    requestAnimationFrame(tick);
  }
  const startTick = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(tick);
    }
  };
  const toggle = () => {
    if (!A) return;
    if (audio.paused) audio.play().catch(() => {});
    else audio.pause();
  };
  playBtn.onclick = toggle;
  // emptied fires on a track swap with no pause event, so the key reads paused instead of trusting the event
  const playKey = () => {
    playBtn.textContent = audio.paused ? '▶' : '❚❚';
    playBtn.setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
  };
  audio.addEventListener('play', () => {
    playKey();
    if (!root.hidden) startTick();
  });
  audio.addEventListener('pause', () => {
    playKey();
    if (!root.hidden) drawOver();
  });
  audio.addEventListener('emptied', playKey);
  // a seek, or time that moved while the DAW was hidden, brings the playhead back into view
  const follow = () => {
    const t = head();
    // the loop may start up to half a beat left of the window, and the audio rounds a jump to it down a hair; its own jump back must not move the window
    const a = looping ? Math.min(view[0], loopStart() - 0.01) : view[0];
    const b = looping ? Math.max(view[1], loop[1]) : view[1];
    if (!A || (t >= a && t <= b)) return false;
    view = around(t);
    return true;
  };
  audio.addEventListener('seeked', () => {
    if (root.hidden) return;
    if (follow()) front.draw();
    drawOver();
  });
  q('.stop').onclick = () => {
    audio.pause();
    audio.currentTime = looping ? loopStart() : 0;
    if (!looping) view = clampView([0, view[1] - view[0]]);
    redraw();
  };
  // only a playhead that just played past the end wraps: browsers fire timeupdate before seeked, so a seek elsewhere reaches follow()
  function wrap() {
    const t = head();
    if (looping && t >= loop[1] && t - loop[1] < 0.5)
      audio.currentTime = loopStart();
  }
  audio.addEventListener('timeupdate', wrap);
  // a loop that ends at the track end never passes it: the audio ends instead
  audio.addEventListener('ended', () => {
    if (!looping) return;
    audio.currentTime = loopStart();
    audio.play().catch(() => {});
  });
  // the driver skips hits at a seek, so every jump lands a moment early and the loop's first beat arrives by playback
  const loopStart = () => Math.max(0, loop[0] - 0.1);
  const snapped = () => (A ? snapLoop(view, A.beats) : view);
  function setLooping(on: boolean) {
    looping = on;
    loopBtn.setAttribute('aria-pressed', String(on));
    if (on) loop = snapped();
    deps.setLoop(on ? loop : null);
  }
  loopBtn.onclick = () => {
    if (!A) return;
    setLooping(!looping);
    const t = head();
    if (looping && (t < loopStart() || t >= loop[1])) seekTo(loopStart());
    paintScrub();
  };

  const ropes: Ropes = new Map();
  let ropeRAF = 0;
  let grab: {
    r: { P: { x: number; y: number }[] };
    k: number;
    x: number;
    y: number;
  } | null = null;
  const appXY = (e: PointerEvent) => {
    const a = app.getBoundingClientRect();
    return [e.clientX - a.left, e.clientY - a.top];
  };
  const jackXY = (sel: string): [number, number] | null => {
    const el = app.querySelector(`[data-j="${sel}"] i`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const a = app.getBoundingClientRect();
    return r.width
      ? [r.left - a.left + r.width / 2, r.top - a.top + r.height / 2]
      : null;
  };
  // click and drag a cable on the back: the nearest point follows the pointer, and it swings when let go
  addEventListener(
    'pointerdown',
    (e) => {
      if (root.hidden || !back()) return;
      const [x, y] = appXY(e);
      let best = 22;
      for (const r of ropes.values())
        for (let k = 1; k < r.P.length - 1; k++) {
          const d = Math.hypot(r.P[k].x - x, r.P[k].y - y);
          if (d < best) {
            best = d;
            grab = { r, k, x, y };
          }
        }
      if (grab) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  addEventListener('pointermove', (e) => {
    if (grab) [grab.x, grab.y] = appXY(e);
  });
  addEventListener('pointerup', () => {
    grab = null;
  });
  const cables = () => {
    const list: [
      string,
      [number, number] | null,
      [number, number] | null,
      string,
      number,
    ][] = [];
    // drawn in order, so instrument cables (signals and the crossover's bands) lie under the trigger cables
    devs.forEach((d, n) => {
      const k = devs.filter((x) => x.t.source === d.t.source).indexOf(d);
      list.push([
        `s${d.i}`,
        jackXY(`sig-${d.t.source}-${k}`),
        jackXY(`in-${d.i}`),
        ['#d0442f', '#e0662c', '#b8342a', '#e3833a'][(n + 1) % 4],
        46,
      ]);
    });
    const EQC = { low: '#c43a2c', mid: '#e8892c', high: '#b0479a' };
    for (const b of BANDS3)
      list.push([`eq${b}`, jackXY(`eqo-${b}`), jackXY(`bin-${b}`), EQC[b], 30]);
    for (const d of devs)
      list.push([
        `o${d.i}`,
        jackXY(`out-${d.i}`),
        jackXY(padJack(devs, d)),
        (d.type === 'gate'
          ? ['#e8c43a', '#d6ad24', '#f2d65e']
          : ['#3aa6e0', '#2a84c6', '#62c6f2'])[(d.i + 1) % 3],
        110,
      ]);
    return list;
  };
  function ropeLoop() {
    if (root.hidden || !back() || app.classList.contains('flip')) {
      ropeRAF = 0;
      cablesSvg.innerHTML = '';
      ropes.clear();
      return;
    }
    cablesSvg.innerHTML = ropeStep(ropes, cables(), grab);
    ropeRAF = requestAnimationFrame(ropeLoop);
  }
  const startRopes = () => {
    if (!ropeRAF) ropeRAF = requestAnimationFrame(ropeLoop);
  };
  function flipRack() {
    app.classList.remove('flip');
    void app.offsetWidth;
    app.classList.add('flip');
    ropes.clear();
    cablesSvg.innerHTML = '';
    setTimeout(() => {
      app.classList.toggle('back');
      buildUI();
    }, 280);
    setTimeout(() => {
      app.classList.remove('flip');
      fitSide();
      if (back()) startRopes();
    }, 600);
  }

  let listEl: HTMLElement | null = null;
  let hintEls: Element[] = [];
  function closeList() {
    if (!listEl) return;
    listEl.remove();
    listEl = null;
    for (const h of hintEls) h.remove();
    hintEls = [];
    libBtn.setAttribute('aria-expanded', 'false');
  }
  libBtn.onclick = () => {
    if (listEl) return closeList();
    const el = document.createElement('div');
    el.className = 'tracklist';
    el.setAttribute('role', 'listbox');
    const cur = audio.currentSrc;
    el.innerHTML = `<p class="tlhead">Pick a track or open an MP3 file</p>${deps.tracks
      .map((t, k) => {
        const [artist, title] = splitName(t.name);
        const sel = cur !== '' && new URL(t.url, location.href).href === cur;
        return `<button tabindex="-1" role="option" aria-selected="${sel}" data-k="${k}"><img src="${fallbackCover({ artist, title })}" alt="" /><span><b>${esc(title)}</b><small>${esc(artist ?? '')}</small></span></button>`;
      })
      .join('')}<button tabindex="-1" class="of">Open MP3 file…</button>`;
    const r = libBtn.getBoundingClientRect();
    el.style.left = `${r.left + scrollX}px`;
    el.style.top = `${r.bottom + scrollY + 6}px`;
    root.append(el);
    listEl = el;
    libBtn.setAttribute('aria-expanded', 'true');
    const firstOpt = el.querySelector('[role=option]');
    if (picking && firstOpt) {
      const lr = el.getBoundingClientRect();
      const or = firstOpt.getBoundingClientRect();
      const pick = document.createElement('p');
      pick.className = 'tape pick';
      pick.setAttribute('aria-hidden', 'true');
      pick.textContent = '← Pick a track';
      pick.style.left = `${lr.right + scrollX + 18}px`;
      pick.style.top = `${or.top + or.height / 2 + scrollY}px`;
      const esc = document.createElement('button');
      esc.className = 'tape esc';
      esc.tabIndex = -1;
      esc.textContent = 'esc ↩ mycelium';
      esc.onclick = () => {
        closeList();
        deps.onBack();
      };
      root.append(pick, esc);
      hintEls = [pick, esc];
    }
    for (const b of el.querySelectorAll<HTMLButtonElement>('[role=option]')) {
      const img = b.querySelector('img') as HTMLImageElement;
      trackTags(deps.tracks[Number(b.dataset.k)].url).then((id) => {
        if (id?.cover) img.src = id.cover;
        if (id?.title)
          (b.querySelector('b') as HTMLElement).textContent = id.title;
        if (id?.artist)
          (b.querySelector('small') as HTMLElement).textContent = [
            id.artist,
            id.year,
          ]
            .filter(Boolean)
            .join(' · ');
      });
      b.onclick = () => {
        closeList();
        pending = null;
        deps.pickTrack(deps.tracks[Number(b.dataset.k)]);
      };
    }
    (el.querySelector('.of') as HTMLElement).onclick = () => {
      closeList();
      fileIn.click();
    };
    (
      el.querySelector<HTMLElement>('[aria-selected="true"]') ??
      el.querySelector<HTMLElement>('button')
    )?.focus();
  };
  fileIn.onchange = () => {
    const f = fileIn.files?.[0];
    if (f) {
      pending = null;
      deps.pickTrack(f);
    }
    fileIn.value = '';
  };
  addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (listEl && !picking && !listEl.contains(t) && !libBtn.contains(t))
      closeList();
  });
  const showStatus = () => {
    const el = q('.dstatus');
    const busy = status !== 'error' && !!deps.handle() && !A;
    el.className = `dstatus${status === 'error' ? ' err' : busy ? ' busy wait' : ''}`;
    (el.querySelector('.msg') as HTMLElement).textContent =
      status === 'error'
        ? `Could not load the track: ${statusMsg}`
        : busy
          ? 'Analysing…'
          : '';
    q('.nowp').classList.toggle('busy', busy);
  };

  addEventListener('keydown', (e) => {
    if (root.hidden || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') {
      const menu = front.closeMenus();
      // with no track the list is the screen: Esc leaves it
      if (menu || root.querySelector(':popover-open') || (listEl && !picking))
        closeList();
      else {
        closeList();
        deps.onBack();
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      flipRack();
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) toggle();
    }
  });
  // a focused button clicks on Space's keyup
  addEventListener('keyup', (e) => {
    if (
      !root.hidden &&
      !document.querySelector('dialog[open]') &&
      e.code === 'Space'
    )
      e.preventDefault();
  });
  addEventListener('resize', () => {
    reclamp();
    if (pv.classList.contains('dock')) sizeDock();
    if (!root.hidden) buildUI();
  });

  let aId = 0;
  const key = () =>
    `${aId}|${cfg()
      .triggers.map((t) => `${t.source}.${t.rule}.${t.output}`)
      .join(',')}`;
  // a result belongs to its trigger only while the program was compiled from the same structure
  function syncProgram() {
    P = deps.handle()?.program() ?? null;
    const ts = cfg().triggers;
    for (const d of devs) {
      d.t = ts[d.i] ?? d.t;
      const r = P?.results[d.i];
      d.res =
        r &&
        r.trigger.source === d.t.source &&
        r.trigger.rule === d.t.rule &&
        r.trigger.output === d.t.output
          ? r
          : null;
    }
    for (const r of bandRows)
      (r.h.querySelector('.rear .plate small') as HTMLElement).textContent =
        subOf(r.sig.id);
  }
  function refresh() {
    const h = deps.handle();
    if (h && h !== subscribed) {
      subscribed = h;
      status = 'loading';
      h.onStatus((s, msg) => {
        if (subscribed !== h) return;
        status = s;
        statusMsg = msg ?? '';
        refresh();
      });
    }
    if (!h) status = 'idle';
    const a = h?.analysis() ?? null;
    if (a !== A) {
      A = a;
      aId++;
      const l = pending;
      pending = null;
      if (A && l && l[1] <= A.duration) {
        view = clampView(l);
        span = view[1] - view[0];
        setLooping(true);
        seekTo(loopStart());
      } else {
        if (A) view = around(head());
        else sizeCv(scrub); // resizing clears the old waveform
        if (looping || l) setLooping(false);
      }
    }
    showStatus();
    if (waiting && (A || status === 'error')) {
      waiting = false;
      root.classList.remove('loading');
      if (A) {
        deps.onReady();
        // the blur fades for 0.6 s; play starts 0.5 s after
        unblur = setTimeout(() => {
          root.classList.remove('picking');
          unblur = setTimeout(() => {
            if (!root.hidden && audio.paused) audio.play().catch(() => {});
          }, 1100);
        }, 300);
      } else picking = true; // the pick screen stays so another track can be chosen
    }
    if (root.hidden) return;
    if (key() !== built) buildUI();
    else {
      syncProgram();
      draw();
    }
  }

  return {
    show() {
      root.hidden = false;
      reclamp();
      built = '';
      follow();
      refresh();
      if (!audio.paused) startTick();
    },
    hide() {
      front.closeMenus();
      closeList();
      root.hidden = true;
    },
    refresh,
    setTrack(t) {
      const first = picking && !!t;
      picking = !t;
      if (!t) {
        clearTimeout(unblur);
        waiting = false;
        root.classList.remove('loading');
        root.classList.add('picking');
      } else if (first) {
        waiting = true;
        status = 'loading'; // a reused handle still reports the old error
        root.classList.add('loading');
        refresh();
      }
      q('.title').textContent = t?.title ?? '';
      q('.artist').textContent = t?.artist ?? '';
      const n = Number.parseInt(t?.track ?? '', 10);
      q('.album').textContent = [
        t?.album,
        t?.year,
        n > 0 && `TRK ${String(n).padStart(2, '0')}`,
      ]
        .filter(Boolean)
        .join(' — ');
      coverImg.src = t?.cover ?? noCover;
      q('.links').innerHTML = (t?.links ?? [])
        .filter((l) => /^https?:\/\//.test(l.url))
        .map(({ url, label }) => {
          const [n, c] = linkName(url);
          return `<a class="${c}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(url)}">${esc(label || n)}</a>`;
        })
        .join('');
    },
    ready: () => !picking && !waiting,
    previewSlot,
  };
}
