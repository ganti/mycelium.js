import type { CvKey } from '../audio/index';
import type { ModulateValues, MyceliumOptions } from '../index';
import { type ColorKey, EXTRA, THEME_NAMES, themeColors } from './themes';

export type Tier = 0 | 1 | 2; // simple, advanced, expert
export type Group = 'look' | 'shape' | 'modulation' | 'view';
export type Section = 'Shape' | 'Speed' | 'Branches' | 'Seed & scale';
export type Kind = 'range' | 'number' | 'color' | 'select' | 'pos';
export type Value = number | string | [number, number];
export interface Field {
  key: string;
  label: string;
  help: string;
  tier: Tier;
  group: Group;
  kind: Kind;
  live: boolean; // false = regrow field
  min?: number;
  max?: number;
  step?: number;
  choices?: string[];
  def?: Value; // shown when unset; undefined = "auto"
  section?: Section; // Growth's subheading
}
export type Values = Record<string, Value>; // set fields only; 'seed' always present

const color = (
  k: ColorKey,
  tier: Tier,
  label: string,
  help: string,
): Field => ({
  key: `colors.${k}`,
  label,
  help,
  tier,
  group: 'look',
  kind: 'color',
  live: true,
});
const withSection = (f: Field, section: Section): Field => ({
  ...f,
  section,
});
const range = (
  key: string,
  label: string,
  help: string,
  tier: Tier,
  group: Group,
  live: boolean,
  min: number,
  max: number,
  step: number,
  def?: number,
): Field => ({
  key,
  label,
  help,
  tier,
  group,
  kind: 'range',
  live,
  min,
  max,
  step,
  def,
});

const cv = (k: string, label: string, help: string, def = 0): Field =>
  range(
    `mod.${k}`,
    label,
    `${help} Drag to hold it at a value; left alone, the hollow knob shows its live value.`,
    0,
    'modulation',
    true,
    0,
    1,
    0.01,
    def,
  );

export const FIELDS: Field[] = [
  {
    key: 'theme',
    label: 'Theme',
    help: 'The colors of the whole picture. Picking a theme also resets single colors you changed.',
    tier: 0,
    group: 'look',
    kind: 'select',
    live: true,
    choices: THEME_NAMES,
    def: 'cyan',
  },
  color('hypha', 1, 'Thread color', 'The color of the threads (the hyphae).'),
  color(
    'border',
    1,
    'Border color',
    'The dark outline around each thread and its faint halo. Black by default; on a light page, pick something close to the background.',
  ),
  color('tip', 1, 'Tip color', 'The color of the growing ends of the threads.'),
  color(
    'nucleus',
    1,
    'Nucleus color',
    'The color of the dots streaming inside the threads (the nuclei) and of bursts.',
  ),
  color('join', 1, 'Join color', 'The color of the glow where threads join.'),
  color('background', 1, 'Background color', 'Behind the mycelium.'),
  // the background pattern of 2–4 colors; one color is plain, none transparent
  {
    key: 'backgroundPattern',
    label: 'Background',
    help: '',
    tier: 1,
    group: 'look',
    kind: 'select',
    live: true,
    choices: ['glow', 'lamp', 'trails'],
    def: 'glow',
  },
  range(
    'backgroundMotion',
    'Background motion',
    'How fast the background drifts: none (0) holds it still, 5 is a slow touch, 20 races.',
    1,
    'look',
    true,
    0,
    20,
    0.5,
    5,
  ),
  range(
    'fps',
    'Frame rate cap (fps)',
    'How often per second the picture is drawn, 10 to 60. Lower saves battery; everything keeps its speed and only looks less smooth.',
    2,
    'look',
    true,
    10,
    60,
    1,
    40,
  ),
  {
    key: 'from',
    label: 'Start',
    help: 'Where the mycelium begins: x from 0 (left) to 1 (right), y from 0 (bottom) to 1 (top). Not used when it grows inward.',
    tier: 0,
    group: 'shape',
    section: 'Shape',
    kind: 'pos',
    live: false,
    def: [0.5, 0.5],
  },
  {
    key: 'to',
    label: 'Toward',
    help: 'The point the threads head for, like a fungus heading for food. They stop once they get close. Not used when it grows radial.',
    tier: 0,
    group: 'shape',
    section: 'Shape',
    kind: 'pos',
    live: false,
    def: [0.5, 0],
  },
  withSection(
    range(
      'spread',
      'Spread',
      'How far the threads stray from the straight path. Low keeps a narrow stream, high fans out wide, and 1 grows in every direction.',
      0,
      'shape',
      false,
      0,
      1,
      0.01,
      1,
    ),
    'Shape',
  ),
  // inward and random are the only stored values: toward and radial follow from spread
  {
    key: 'grows',
    label: 'Grows',
    help: 'How the mycelium grows: toward a point, out in every direction (radial), or in from the edges (inward).',
    tier: 0,
    group: 'shape',
    section: 'Shape',
    kind: 'select',
    live: false,
    choices: ['inward'],
  },
  {
    key: 'targets',
    label: 'Targets',
    help: 'Inward only: all threads head for one point, or each for its own random point.',
    tier: 0,
    group: 'shape',
    section: 'Shape',
    kind: 'select',
    live: false,
    choices: ['random'],
  },
  withSection(
    range(
      'tips',
      'Starting tips',
      'How many threads set off, 1 to 12. More fill the space faster.',
      0,
      'shape',
      false,
      1,
      12,
      1,
      8,
    ),
    'Shape',
  ),
  withSection(
    range(
      'instant',
      'Instant branches',
      'Grow: the threads grow out before your eyes, at Growth speed. Instant: they are all there the moment the page opens, and Growth speed and Tip speed are hidden (with Renewal they stay, as they set how fast branches regrow).',
      2,
      'shape',
      false,
      0,
      1,
      1,
      0,
    ),
    'Speed',
  ),
  withSection(
    range(
      'instantNuclei',
      'Instant nuclei',
      'With Instant branches. Flow in: the nuclei stream out from the start and fill the threads within about ten seconds. Instant: they are all in place at once.',
      2,
      'shape',
      false,
      0,
      1,
      1,
      0,
    ),
    'Speed',
  ),
  withSection(
    range(
      'growth',
      'Growth speed',
      'How fast the threads grow, from a slow creep (0) to fast (1).',
      0,
      'shape',
      true,
      0,
      1,
      0.01,
      0.1,
    ),
    'Speed',
  ),
  withSection(
    range(
      'tipSpeed',
      'Tip speed (px/s)',
      'The growth speed in pixels per second. Overrides Growth speed.',
      2,
      'shape',
      true,
      5,
      300,
      1,
    ),
    'Speed',
  ),
  withSection(
    range(
      'branching',
      'Branching',
      'How bushy the mycelium gets. 0 grows no side branches.',
      0,
      'shape',
      true,
      0,
      1,
      0.01,
      0.3,
    ),
    'Branches',
  ),
  withSection(
    range(
      'branchSpacing',
      'Branch spacing (px)',
      'The distance between side branches, in pixels. Smaller is bushier. Overrides Branching.',
      2,
      'shape',
      true,
      10,
      400,
      1,
    ),
    'Branches',
  ),
  withSection(
    range(
      'branchAngle',
      'Branch angle (deg)',
      'The angle side branches grow out at, 30 to 90 degrees; 90 is straight out to the side. Overrides Branching.',
      2,
      'shape',
      true,
      30,
      90,
      1,
    ),
    'Branches',
  ),
  withSection(
    range(
      'joins',
      'Joins',
      'What a thread does when it meets another: cross over it (0) or join it and close a loop (1). Joins glow.',
      1,
      'shape',
      false, // live it only changes meetings still to come, so a grown picture barely shows it
      0,
      1,
      0.01,
      0.5,
    ),
    'Branches',
  ),
  withSection(
    range(
      'renewal',
      'Renewal',
      'How fast old side branches die and new ones grow in their place, as in a living fungus. 0 keeps everything.',
      1,
      'shape',
      true,
      0,
      1,
      0.01,
      0,
    ),
    'Branches',
  ),
  {
    key: 'seed',
    label: 'Seed',
    help: 'The number behind all the random choices: the same seed always grows the same mycelium. Regrow and Random pick a new one.',
    tier: 0,
    group: 'shape',
    section: 'Seed & scale',
    kind: 'number',
    live: false,
  },
  withSection(
    range(
      'scale',
      'Scale',
      'Makes the whole mycelium bigger or smaller, 0.25 to 4. Unlike Zoom, it grows a new network instead of magnifying this one.',
      2,
      'shape',
      false,
      0.25,
      4,
      0.05,
      1,
    ),
    'Seed & scale',
  ),
  range(
    'drift',
    'Drift',
    'Wander: the sliders below that you have not touched (all but Hue) drift slowly by themselves, so the picture keeps changing. Still: they stay where they are.',
    0,
    'modulation',
    true,
    0,
    1,
    1,
    0,
  ),
  cv('flow', 'Flow', 'How fast the nuclei stream through the threads.', 0.15),
  cv(
    'glow',
    'Glow',
    'Makes the nuclei shine, from their normal look (0) to full glow (1).',
  ),
  cv(
    'hue',
    'Hue',
    'Turns the colors of the nuclei, tips and join glows around the color wheel; 0.5 leaves them as they are.',
    0.5,
  ),
  cv('swell', 'Swell', 'Makes the nuclei bigger and rounder.'),
  cv(
    'cluster',
    'Cluster',
    'Spaces the nuclei evenly (0) or bunches them into groups (1).',
  ),
  range(
    'density',
    'Density',
    'How many nuclei stream through the threads, from a sparse trickle to a busy crowd. With Drift on, the number dips a little now and then, never above this; music can drive it too.',
    1,
    'modulation',
    true,
    0,
    1,
    0.01,
    0.7,
  ),
  range(
    'autoBursts',
    'Auto bursts',
    'On: a burst fires by itself now and then. Off: bursts come only from the Burst button, the B key or the music.',
    0,
    'modulation',
    true,
    0,
    1,
    1,
    0,
  ),
  // zoom and focus are not panel rows (the zoom row, wheel, click): kept for the hash and toOptions
  range(
    'zoom',
    'Zoom',
    'How much the picture is magnified, 1 to 8.',
    0,
    'view',
    true,
    1,
    8,
    0.1,
    1,
  ),
  {
    key: 'focus',
    label: 'Focus',
    help: 'The point the zoom centers on.',
    tier: 0,
    group: 'view',
    kind: 'pos',
    live: true,
    def: [0.5, 0.5],
  },
];

const BY_KEY = new Map(FIELDS.map((f) => [f.key, f]));
const COLOR_KEYS: ColorKey[] = [
  'hypha',
  'border',
  'tip',
  'nucleus',
  'join',
  'background',
];

/** The Toward that grows: the playground's default is the top edge, but inward heads for the centre. */
export const toward = (v: Values): [number, number] =>
  (v.to ?? (v.grows === 'inward' ? [0.5, 0.5] : BY_KEY.get('to')?.def)) as [
    number,
    number,
  ];

export function toOptions(v: Values): MyceliumOptions {
  const o: Record<string, unknown> = {};
  for (const f of FIELDS) {
    if (f.kind === 'color' || f.key.startsWith('mod.')) continue;
    // the playground's defaults differ from the library's, so they are always sent
    const x = f.key in v ? v[f.key] : f.def;
    if (x === undefined) continue;
    o[f.key] = Array.isArray(x) ? [x[0], x[1]] : x;
  }
  o.drift = o.drift === 1;
  o.autoBursts = o.autoBursts === 1;
  o.instant = o.instant === 1;
  o.instantNuclei = o.instantNuclei === 1;
  o.to = [...toward(v)];
  o.seed = v.seed;
  const set: Record<string, string | string[]> = {};
  for (const k of COLOR_KEYS) {
    const c = v[`colors.${k}`];
    if (typeof c === 'string' && k !== 'background') set[k] = c;
  }
  const t = typeof v.theme === 'string' ? v.theme : 'cyan';
  const e = EXTRA[t];
  o.theme = e ? 'cyan' : t;
  o.colors = { ...(e ?? {}), ...set, background: backgroundOf(v) };
  o.backgroundPattern =
    v.backgroundPattern === 'lamp' || v.backgroundPattern === 'trails'
      ? v.backgroundPattern
      : 'glow';
  return o as MyceliumOptions;
}

const CVS = ['flow', 'glow', 'hue', 'swell', 'cluster'] as const;

/** Set CVs as numbers; unset ones at their default, or null (released) while Drift is on. Driven CVs are left out. */
export function toModulate(
  v: Values,
  driven?: ReadonlySet<CvKey>,
): ModulateValues {
  const o: ModulateValues = {};
  for (const k of CVS) {
    if (driven?.has(k)) continue;
    const x = v[`mod.${k}`];
    o[k] =
      typeof x === 'number'
        ? x
        : v.drift === 1
          ? null
          : (FIELDS.find((f) => f.key === `mod.${k}`)?.def as number);
  }
  return o;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function encodeHash(v: Values): string {
  const p = new URLSearchParams();
  for (const [k, x] of Object.entries(v)) {
    p.set(
      k,
      Array.isArray(x)
        ? `${r3(x[0])},${r3(x[1])}`
        : typeof x === 'number' && k !== 'seed'
          ? String(r3(x))
          : String(x),
    );
  }
  return p.toString();
}

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
const num = (s: string) => (s.trim() === '' ? Number.NaN : Number(s));

export function decodeHash(hash: string): Values {
  const v: Values = {};
  try {
    for (const [k, s] of new URLSearchParams(hash)) {
      if (k === 'music' || k === 'daw' ? s === '1' : k.startsWith('daw.')) {
        if (s.length <= 2000) v[k] = s;
        continue;
      }
      const f = BY_KEY.get(k);
      if (!f) continue;
      if (f.kind === 'color') {
        const ok = (c: string) =>
          /^#[0-9a-f]{6}$/i.test(c) || c === 'transparent';
        // the background is a list of 1–4 colors
        const list = k === 'colors.background' ? s.split(',') : [s];
        if (list.length <= 4 && list.every(ok)) v[k] = s;
      } else if (f.kind === 'select') {
        if (f.choices?.includes(s)) v[k] = s;
        else if (k === 'theme')
          console.warn(`mycelium playground: unknown theme "${s}"`);
      } else if (f.kind === 'pos') {
        const [a, b, ...rest] = s.split(',').map(num);
        if (rest.length === 0 && Number.isFinite(a) && Number.isFinite(b))
          v[k] = [clamp(a, 0, 1), clamp(b, 0, 1)];
      } else if (k === 'seed') {
        if (/^\d+$/.test(s)) v[k] = Number(s);
      } else {
        const n = num(s);
        if (Number.isFinite(n)) v[k] = clamp(n, f.min ?? n, f.max ?? n);
      }
    }
  } catch {
    // malformed hash: keep what parsed
  }
  if (!(Number.isInteger(v.seed) && (v.seed as number) >= 0))
    v.seed = Math.floor(Math.random() * 2 ** 32);
  return v;
}

/** The lowest level whose panel shows every set value; the seed, music keys and keys without a row count as Simple. */
export function tierFor(v: Values): Tier {
  let t = 0;
  for (const k of Object.keys(v))
    if (!kept(k)) t = Math.max(t, BY_KEY.get(k)?.tier ?? 0);
  return t as Tier;
}

export const themeLabel = (name: string): string =>
  name === 'cyan'
    ? 'Classic'
    : name[0].toUpperCase() + name.slice(1).replace(/_/g, ' ');

/** Keys Reset all keeps: the seed and the music settings. */
export const kept = (k: string): boolean =>
  k === 'seed' || k === 'music' || k === 'daw' || k.startsWith('daw.');

/** Undo of Reset all: the settings from before, the seed and music keys from now. */
export const undone = (before: Values, now: Values): Values => ({
  ...Object.fromEntries(Object.entries(now).filter(([k]) => kept(k))),
  ...Object.fromEntries(Object.entries(before).filter(([k]) => !kept(k))),
});

export function overriddenBy(key: string, v: Values): string[] {
  const by: Record<string, string[]> = {
    growth: ['tipSpeed'],
    branching: ['branchSpacing', 'branchAngle'],
  };
  return (by[key] ?? []).filter((k) => k in v);
}

/** The background list the library gets: the set colors ('transparent' for none), else the theme's. 1 is plain, 2–4 a ground. */
export function backgroundOf(v: Values): string[] {
  const set = v['colors.background'];
  if (typeof set === 'string') return set.split(',');
  const t =
    themeColors(typeof v.theme === 'string' ? v.theme : 'cyan') ??
    themeColors('cyan');
  return [...(t?.background ?? [])];
}

/** The background's colors: none for ['transparent']. */
export const bgColors = (v: Values): string[] => {
  const l = backgroundOf(v);
  return l[0] === 'transparent' ? [] : l;
};

export function pickerColor(key: `colors.${ColorKey}`, v: Values): string {
  const c = v[key];
  const t =
    themeColors(typeof v.theme === 'string' ? v.theme : 'cyan') ??
    themeColors('cyan');
  const theme = t?.[key.slice(7) as Exclude<ColorKey, 'border'>];
  // a ground shows its middle color; the border is black unless set
  const out =
    typeof c === 'string'
      ? c
      : Array.isArray(theme)
        ? theme[Math.floor(theme.length / 2)]
        : theme;
  return out === undefined || out === 'transparent' ? '#000000' : out;
}

/** Regrow fields always recreate (v is updated by release time); so does unsetting an auto field. */
export function needsRecreate(
  changed: string[],
  _before: Values,
  after: Values,
): boolean {
  return changed.some((k) => {
    const f = BY_KEY.get(k);
    return (
      !!f &&
      (!f.live ||
        (f.kind === 'range' &&
          f.def === undefined &&
          f.group !== 'modulation' &&
          !(k in after)))
    );
  });
}

/** Inverts the library view (setView in src/index.ts): view pixel to 0-1 world position. */
export function clickToFocus(
  px: number,
  size: number,
  zoom: number,
  focus: number,
): number {
  const f = Math.min(1 - 1 / (2 * zoom), Math.max(1 / (2 * zoom), focus));
  const offset = size / 2 - f * size * zoom;
  return Math.min(1, Math.max(0, (px - offset) / zoom / size));
}

export const flipY = (y: number): number => r3(1 - y);

/** New focus keeping the world point under view pixel px in place when zoom becomes newZoom. */
export function zoomAt(
  px: number,
  size: number,
  zoom: number,
  focus: number,
  newZoom: number,
): number {
  const w = clickToFocus(px, size, zoom, focus);
  const f = w + (size / 2 - px) / (size * newZoom);
  return Math.min(1 - 1 / (2 * newZoom), Math.max(1 / (2 * newZoom), f));
}
