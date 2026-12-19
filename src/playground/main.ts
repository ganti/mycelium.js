import {
  attachMusic,
  connectedCvs,
  fromHash,
  type MusicConfig,
  type MusicHandle,
  normalizeConfig,
  toHash,
} from '../audio/index';
import { createMycelium, type Mycelium } from '../index';
import { trackTags } from './covers';
import { createDaw, type DawTrack } from './daw/daw';
import { fit as fitTriggers } from './daw/fit';
import { loopText, parseLoop } from './daw/model';
import { embedCode } from './embed';
import { openEmbed } from './embed-dialog';
import {
  bgColors,
  clickToFocus,
  decodeHash,
  encodeHash,
  FIELDS,
  kept,
  needsRecreate,
  toOptions,
  undone,
  type Value,
  type Values,
  zoomAt,
} from './fields';
import { fallbackCover, readID3 } from './id3';
import { createMusicSection, sidebarModulate } from './music';
import { createPanel } from './panel';
import { THEME_NAMES } from './themes';
import { TRACKS, type Track } from './tracks';
import { flyInto, type View, viewFromHash, withView } from './views';

const app = document.getElementById('app') as HTMLElement;
const dawEl = document.getElementById('daw') as HTMLElement;
const stats = document.getElementById('stats') as HTMLElement;
const status = document.getElementById('status') as HTMLElement;
// smartphones (short side under 600 px, touch) only watch: no settings, no DAW; tablets get everything
const phone = matchMedia(
  '(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 599px)',
).matches;
document.documentElement.classList.toggle('phone', phone);
const zoomDef = FIELDS.find((f) => f.key === 'zoom')?.def as number;

let v = decodeHash(location.hash.slice(1));
let m: Mycelium;
let handle: MusicHandle | null = null;
let music: MusicConfig | null = null;
const sendModulate = () => m.modulate(sidebarModulate(v, music));
const linkConfig = () =>
  fromHash((k) => (typeof v[k] === 'string' ? (v[k] as string) : null));
let hashTimer: ReturnType<typeof setTimeout> | undefined;
let undoV: Values | null = null;
let regrowTimer: ReturnType<typeof setTimeout> | undefined;
// Cleared first so a repeated message is announced again.
let sayTimer: ReturnType<typeof setTimeout> | undefined;
const say = (t: string) => {
  status.textContent = '';
  clearTimeout(sayTimer);
  sayTimer = setTimeout(() => {
    status.textContent = t;
  }, 100);
};

const flushHash = () => history.replaceState(null, '', `#${encodeHash(v)}`);
// A bare URL stays bare through boot, so each reload grows a new seed until the first change pins it.
let linked = location.hash.length > 1;
function writeHash() {
  if (!linked) return;
  clearTimeout(hashTimer);
  hashTimer = setTimeout(flushHash, 250);
}

// a transparent background shows a checkerboard behind the mycelium, as image editors do
const markClear = () => app.classList.toggle('clear', bgColors(v).length === 0);

function start() {
  markClear();
  clearTimeout(regrowTimer);
  m?.destroy();
  m = createMycelium(app, toOptions(v));
  handle?.setTarget(m);
  sendModulate();
  v.seed = m.seed;
  writeHash();
}

function change(key: string, value: Value | undefined, final: boolean) {
  const before = v;
  v = { ...v };
  if (value === undefined) delete v[key];
  else v[key] = value;
  if (key === 'theme')
    for (const k of Object.keys(v)) if (k.startsWith('colors.')) delete v[k];
  // Instant nuclei belongs to instant branches: back to growing, it starts over at flow in
  if (key === 'instantBranches' && value === undefined) delete v.instantNuclei;
  if (key === 'zoom') {
    // back at 1× the focus goes too (same rule as the wheel)
    if (!(typeof v.zoom === 'number' && v.zoom > 1)) {
      delete v.zoom;
      delete v.zoomFocus;
    }
    say(`Zoom ${typeof v.zoom === 'number' ? v.zoom : 1}×`);
  }
  if (needsRecreate([key], before, v)) {
    // trailing debounce: arrow-key steps regrow once; a drag in progress cancels a pending regrow
    clearTimeout(regrowTimer);
    if (final)
      regrowTimer = setTimeout(() => {
        start();
        panel.refresh(v); // the instance may normalise the seed
        say('Regrown');
      }, 200);
  } else if (key.startsWith('mod.')) sendModulate();
  else m.set(toOptions(v));
  markClear();
  panel.refresh(v);
  writeHash();
}

/** Random seed, theme, background pattern, tips and growth: radial from the centre, corner to opposite corner, or inward. */
function randomize() {
  const r = Math.random;
  v.seed = Math.floor(r() * 2 ** 32);
  v.tips = 5 + Math.floor(r() * 5);
  v.theme = THEME_NAMES[Math.floor(r() * THEME_NAMES.length)];
  for (const k of Object.keys(v)) if (k.startsWith('colors.')) delete v[k];
  // and one of the background patterns; the theme brings its own background colors
  const patterns =
    FIELDS.find((f) => f.key === 'backgroundPattern')?.choices ?? [];
  v.backgroundPattern = patterns[Math.floor(r() * patterns.length)];
  if (v.backgroundPattern === 'glow') delete v.backgroundPattern; // the default stays out of the link
  delete v.growFrom;
  delete v.growTo;
  delete v.spread;
  delete v.grows;
  delete v.targets;
  const mode = Math.floor(r() * 3);
  if (mode === 1) {
    const x = Math.round(r());
    const y = Math.round(r());
    v.growFrom = [x, y];
    v.growTo = [1 - x, 1 - y];
    v.spread = 0.35; // the panel's toward preset
  } else if (mode === 2) {
    v.grows = 'inward';
    if (r() < 0.5) v.targets = 'random';
    v.growTo = [0.5, 0.5];
  }
  start();
  panel.refresh(v);
  say('Something different');
}

const panel = createPanel(v, {
  change,
  resetAll() {
    undoV = v;
    v = Object.fromEntries(Object.entries(v).filter(([k]) => kept(k)));
    start();
    panel.refresh(v);
    panel.armUndo();
    say('Settings reset');
  },
  undo() {
    if (!undoV) return;
    v = undone(undoV, v);
    undoV = null;
    start();
    panel.refresh(v);
    say('Settings restored');
  },
  newSeed() {
    v.seed = Math.floor(Math.random() * 2 ** 32);
    start();
    panel.refresh(v);
    say('Regrown with a new seed');
  },
  random: randomize,
  regrow() {
    v.seed = Math.floor(Math.random() * 2 ** 32);
    start();
    panel.refresh(v);
    say('Regrown with a new seed');
  },
  burst() {
    m.burst();
  },
  gate(k) {
    m.modulate({ [k]: 1 });
  },
  openDaw,
  embed() {
    clearTimeout(hashTimer);
    flushHash();
    openEmbed({
      hasMusic: handle !== null,
      fps: m.stats.fps,
      code: (on) =>
        embedCode(v, on ? (music ?? linkConfig()) : null, location.href),
    });
  },
});
document.body.append(panel.el);

const audio = document.createElement('audio');
audio.preload = 'auto';
document.body.append(audio);
let fileUrl = '';
let coverUrl = '';
let picks = 0;
// the pick whose analysis gets the triggers fitted to it; 0 for none
let fitFor = 0;

// One handle for the page: a later pick only changes the source, and the handle re-analyses.
async function play(
  src: string,
  name: string,
  bytes: () => Promise<ArrayBuffer>,
  fitIt: boolean,
) {
  const mine = ++picks;
  if (fitIt) fitFor = mine;
  audio.src = src;
  if (!handle) {
    music = linkConfig();
    drive();
    handle = attachMusic(m, audio, music, { autoplay: false });
    handle.onStatus((s, msg) => {
      section.setStatus(s, msg);
      const a = s === 'ready' && fitFor === picks && handle?.analysis();
      if (!a) return;
      fitFor = 0;
      const r = fitTriggers(a);
      applyConfig(r.config);
      console.table(r.report);
      console.log(r.track);
    });
    section.setStatus('loading');
    sendModulate();
    daw.refresh();
  }
  const title = name.replace(/\.[^.]+$/, '');
  setTrack({ title });
  try {
    const id = readID3(await bytes());
    if (mine !== picks) {
      if (id.cover) URL.revokeObjectURL(id.cover);
      return;
    }
    // a link's loop says where to start
    if (id.skip && !v['daw.loop']) {
      const go = () => {
        if (mine === picks) audio.currentTime = id.skip as number;
      };
      if (audio.readyState) go();
      else audio.addEventListener('loadedmetadata', go, { once: true });
    }
    revoke(coverUrl);
    coverUrl = id.cover ?? '';
    const meta = { title: id.title || title, artist: id.artist };
    setTrack({
      ...meta,
      album: id.album,
      year: id.year,
      track: id.track,
      links: id.links,
      cover: id.cover ?? fallbackCover(meta),
    });
  } catch {
    // no tags: the file name stays the title
  }
}
const revoke = (url: string) => {
  if (url) URL.revokeObjectURL(url);
  return '';
};
const setTrack = (t: DawTrack | null) => {
  section.setTrack(t);
  daw.setTrack(t);
};
let loads = 0;
async function pickDemo(t: Track, fitIt: boolean) {
  const mine = ++loads;
  v = { ...v, 'daw.track': t.name };
  writeHash();
  // the demo .bin files are MP3s; the typed Blob lets every browser play them
  let blob: Blob;
  try {
    const r = await fetch(t.url);
    if (!r.ok) throw new Error(`${r.status}`);
    blob = new Blob([await r.arrayBuffer()], { type: 'audio/mpeg' });
  } catch (e) {
    if (mine === loads) section.setStatus('error', String(e));
    return;
  }
  if (mine !== loads) return;
  revoke(fileUrl);
  fileUrl = URL.createObjectURL(blob);
  play(fileUrl, t.name, () => blob.arrayBuffer(), fitIt);
}

function pick(t: Track | File) {
  if (!(t instanceof File)) return pickDemo(t, true);
  loads++;
  revoke(fileUrl);
  fileUrl = URL.createObjectURL(t);
  v = { ...v };
  delete v['daw.track'];
  writeHash();
  play(fileUrl, t.name, () => t.arrayBuffer(), true);
}

const drive = () =>
  panel.setDriven(
    music
      ? [...connectedCvs(music)].map((k) =>
          k === 'density' ? 'density' : `mod.${k}`,
        )
      : [],
  );
const section = createMusicSection({
  stop() {
    if (view === 'daw') setView('mycelium');
    audio.pause();
    handle?.detach();
    handle = null;
    music = null;
    drive();
    picks++;
    loads++;
    audio.removeAttribute('src');
    audio.load();
    sendModulate();
    setTrack(null);
    section.setStatus('idle');
    daw.refresh();
    fileUrl = revoke(fileUrl);
    coverUrl = revoke(coverUrl);
    v = { ...v };
    delete v.music;
    writeHash();
  },
  openDaw,
});
section.bind(audio);
panel.setFooter(section.el, section.pick);

// Edits land in the link at once; the recompile runs at most once per frame while a knob is dragged.
let configFrame = 0;
function applyConfig(c: MusicConfig) {
  const n = normalizeConfig(c);
  if (handle) {
    music = n;
    drive();
  }
  v = { ...v, ...toHash(n) };
  writeHash();
  if (!configFrame)
    configFrame = requestAnimationFrame(() => {
      configFrame = 0;
      if (handle && music) handle.setConfig(music);
      sendModulate();
      daw.refresh();
    });
}
const daw = createDaw(dawEl, {
  audio,
  handle: () => handle,
  config: () => music ?? linkConfig(),
  setConfig: applyConfig,
  tracks: TRACKS,
  pickTrack(t) {
    v = { ...v, music: '1' };
    pick(t);
  },
  onBack: () => setView('mycelium'),
  random: randomize,
  onReady: () => {
    if (view === 'daw') dock();
  },
  loop() {
    const l =
      v.music === '1' && TRACKS.some((t) => t.name === v['daw.track'])
        ? parseLoop(v['daw.loop'])
        : null;
    // a loop without its demo track would sit in the link unused
    if (!l && 'daw.loop' in v) {
      v = { ...v };
      delete v['daw.loop'];
      writeHash();
    }
    return l;
  },
  setLoop(l) {
    v = { ...v };
    if (l) v['daw.loop'] = loopText(l);
    else delete v['daw.loop'];
    writeHash();
  },
});

// The same #app moves between full screen and the preview, so the mycelium and the music run on.
let view: View = 'mycelium';
let flight: Animation | null = null;
let savedStyle = '';

// Restores the library's own inline styles on #app, which the flight styles replace.
function endFlight() {
  if (!flight) return;
  flight.cancel();
  flight = null;
  app.style.cssText = savedStyle;
}

// Flies outside the DAW, whose clipping and layout would cut or push the full-screen box.
function dock() {
  if (flight) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    daw.previewSlot.append(app);
    return;
  }
  const from = app.getBoundingClientRect();
  const to = daw.previewSlot.getBoundingClientRect();
  savedStyle = app.style.cssText;
  app.style.cssText =
    'position:fixed;left:0;top:0;z-index:70;transform-origin:0 0';
  const a = app.animate(
    [{ transform: 'none', clipPath: 'inset(0px)' }, flyInto(from, to)],
    {
      duration: 900,
      easing: 'cubic-bezier(0.6, 0, 0.25, 1)',
      fill: 'forwards',
    },
  );
  flight = a;
  a.onfinish = () => {
    endFlight();
    daw.previewSlot.append(app);
  };
}

function setView(next: View) {
  if (phone) next = 'mycelium';
  view = next;
  const inDaw = next === 'daw';
  endFlight();
  if (!inDaw) dawEl.before(app);
  else if (daw.ready()) daw.previewSlot.append(app);
  panel.el.hidden = inDaw;
  if (inDaw) daw.show();
  else daw.hide();
  v = withView(v, next);
  writeHash();
}

function openDaw() {
  if (phone) return;
  setView('daw');
  // shortcut: clicks the DAW's cover to open its track list; give the DAW an openList() once its work settles
  if (!handle) dawEl.querySelector<HTMLElement>('.coverbtn')?.click();
}

// M leaves the DAW (D, its way in, is the panel's); not while typing in a field.
addEventListener('keydown', (e) => {
  if (
    view === 'daw' &&
    e.key.toLowerCase() === 'm' &&
    !(e.altKey || e.ctrlKey || e.metaKey) &&
    !(e.target as Element).matches?.(
      'input:not([type=range],[type=radio],[type=checkbox]),select,textarea,[contenteditable]',
    )
  )
    setView('mycelium');
});

// A click on the picture that only closes a help popover must not move the focus.
let closingPop = false;
addEventListener(
  'pointerdown',
  () => {
    closingPop = !!document.querySelector(':popover-open');
  },
  true,
);
app.addEventListener('click', (e) => {
  // in the preview a press drags the box
  if (closingPop || view === 'daw') return;
  const r = app.getBoundingClientRect();
  const z = typeof v.zoom === 'number' ? v.zoom : zoomDef;
  const [fx, fy] = (v.zoomFocus as [number, number] | undefined) ?? [0.5, 0.5];
  change(
    'zoomFocus',
    [
      clickToFocus(e.clientX - r.left, r.width, z, fx),
      clickToFocus(e.clientY - r.top, r.height, z, fy),
    ],
    true,
  );
  const mk = document.createElement('div');
  mk.className = 'marker';
  mk.style.left = `${e.clientX}px`;
  mk.style.top = `${e.clientY}px`;
  document.body.append(mk);
  setTimeout(() => mk.remove(), 1000);
});

// The wheel on the picture zooms toward the cursor; one set() per frame.
let viewFrame = 0;
app.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const r = app.getBoundingClientRect();
    const z = typeof v.zoom === 'number' ? v.zoom : zoomDef;
    const nz = Math.min(
      8,
      Math.max(1, z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))),
    );
    if (nz === z) return;
    const [fx, fy] = (v.zoomFocus as [number, number] | undefined) ?? [
      0.5, 0.5,
    ];
    const focus: [number, number] = [
      zoomAt(e.clientX - r.left, r.width, z, fx, nz),
      zoomAt(e.clientY - r.top, r.height, z, fy, nz),
    ];
    v = { ...v, zoom: nz, zoomFocus: focus };
    if (nz === 1) {
      delete v.zoom; // same rule as change('zoom')
      delete v.zoomFocus;
    }
    if (!viewFrame)
      viewFrame = requestAnimationFrame(() => {
        viewFrame = 0;
        m.set(toOptions(v));
        panel.refresh(v);
        writeHash();
      });
  },
  { passive: false },
);

// Keep Safari's pinch gesture from zooming the whole page over the picture.
for (const t of ['gesturestart', 'gesturechange'])
  app.addEventListener(t, (e) => e.preventDefault());

setInterval(() => {
  stats.hidden = panel.tier !== 2 || view === 'daw';
  if (stats.hidden) return;
  const s = m.stats;
  stats.textContent = [
    ['Frame rate', `${Math.round(s.fps)} fps`],
    ['Frame', `${s.frameMs.toFixed(2)} ms`],
    ['Simulation', `${s.simMs.toFixed(2)} ms`],
    ['Drawing', `${s.drawMs.toFixed(2)} ms`],
    ['Nuclei', s.nuclei],
    ['Growing tips', s.tips],
    ['Status', s.done ? 'done' : 'growing'],
  ]
    .map(([k, x]) => `${String(k).padEnd(13)}${x}`)
    .join('\n');
}, 250);

const meter = () => {
  panel.meter(m.modulation);
  requestAnimationFrame(meter);
};
requestAnimationFrame(meter);

addEventListener('hashchange', () => location.reload());
start();
panel.refresh(v);
setView(viewFromHash(v));
if (v.music === '1') {
  const t = TRACKS.find((x) => x.name === v['daw.track']);
  if (t) pickDemo(t, typeof v['daw.dev'] !== 'string');
}
linked = true;

// the DAW's track list then shows real covers and titles at once
addEventListener('load', () => {
  for (const t of TRACKS) trackTags(t.url);
});
