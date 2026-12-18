// .js: a public type's import, which node16 consumers resolve literally
import type { GroundMode } from './render/ground.js';
export const NUCLEUS_VARIANTS = 12;

export type Vec2 = [number, number];
export type ThemeName = 'cyan' | 'green';
export type Grows = 'toward' | 'radial' | 'inward';
export type Targets = 'one' | 'random';
export type { GroundMode as BackgroundPattern } from './render/ground.js';

export interface MyceliumOptions {
  seed?: number;
  grows?: Grows;
  targets?: Targets;
  from?: Vec2;
  to?: Vec2;
  spread?: number;
  tips?: number;
  growth?: number;
  branching?: number;
  tipSpeed?: number;
  branchSpacing?: number;
  branchAngle?: number;
  joins?: number;
  density?: number;
  /** 0–1, how fast old side hyphae fade out and the space regrows (0 = off). */
  renewal?: number;
  fps?: number;
  /** Slow random wander of the unpinned CVs (default true). */
  drift?: boolean;
  /** Random bursts now and then, independent of `drift` (default false). */
  autoBursts?: boolean;
  /** Starts fully grown instead of growing from the start point (default false). */
  instant?: boolean;
  /** With `instant`: the nuclei are there at once too, instead of flowing in (default false). */
  instantNuclei?: boolean;
  theme?: ThemeName;
  scale?: number;
  zoom?: number;
  focus?: Vec2;
  colors?: {
    hypha?: string;
    tip?: string;
    nucleus?: string;
    /** The glow where threads join. */
    join?: string;
    /** The dark edge the tube walls fade into, and their faint halo (default black). */
    border?: string;
    /** 1–4 colors: one is a plain background ('transparent' for none), 2–4 a moving ground, deepest first. */
    background?: string[];
  };
  /** How 2–4 background colors are laid out (default 'glow'). */
  backgroundPattern?: GroundMode;
  /** How fast the background drifts, 0 (still) to 20. */
  backgroundMotion?: number;
}

export type LiveOptions = Pick<
  MyceliumOptions,
  | 'growth'
  | 'branching'
  | 'tipSpeed'
  | 'branchSpacing'
  | 'branchAngle'
  | 'joins'
  | 'density'
  | 'renewal'
  | 'fps'
  | 'drift'
  | 'autoBursts'
  | 'theme'
  | 'colors'
  | 'zoom'
  | 'focus'
  | 'backgroundPattern'
  | 'backgroundMotion'
>;

export interface Palette {
  hyphaRim: string;
  /** Opaque tube shades, the rim (or lumen) composited onto the background ahead of time. */
  halo: string;
  softWall: string;
  wallLevels: string[];
  lumenShades: string[];
  /** Opaque hue shades for the fusion glows. */
  glow: string[];
  tip: string;
  nucleus: string[];
  nucleusAlpha: number[];
  burst: string;
  /** 1–4 colors, deepest first. */
  background: string[];
}

export interface ResolvedOptions {
  seed: number;
  grows: Grows;
  targets: Targets;
  from: Vec2;
  to: Vec2;
  spread: number;
  tips: number;
  growth: number;
  branching: number;
  tipSpeed: number;
  branchSpacing: number;
  branchAngle: number;
  fusion: number;
  density: number;
  renewal: number;
  fps: number;
  drift: boolean;
  autoBursts: boolean;
  instant: boolean;
  instantNuclei: boolean;
  theme: ThemeName;
  scale: number;
  zoom: number;
  focus: Vec2;
  ground: GroundMode;
  groundMotion: number;
  palette: Palette;
  /** Merged raw input, kept so applyLive can re-resolve. */
  input: MyceliumOptions;
}

export const LIVE_KEYS = [
  'growth',
  'branching',
  'tipSpeed',
  'branchSpacing',
  'branchAngle',
  'joins',
  'density',
  'renewal',
  'fps',
  'drift',
  'autoBursts',
  'theme',
  'colors',
  'zoom',
  'focus',
  'backgroundPattern',
  'backgroundMotion',
] as const;

const THEMES: Record<
  ThemeName,
  {
    stops: [string, string, string];
    tints: [string, string];
    burst: string;
    background: string[];
  }
> = {
  cyan: {
    stops: ['#2e608a', '#60a5cd', '#a1f5ff'],
    tints: ['#5fd4c8', '#7aa8ff'],
    burst: '#b7ffff',
    background: ['#070504', '#160e09', '#2a1c12', '#3c2918'], // umber
  },
  green: {
    stops: ['#178301', '#2eaf11', '#58f52a'],
    tints: ['#b8f03a', '#2ee59a'],
    burst: '#65eb23',
    background: ['#060805', '#141a0f', '#202918'], // moss
  },
};

/** 1–4 non-empty strings, else undefined. */
const colorList = (v: unknown): string[] | undefined =>
  Array.isArray(v) &&
  v.length >= 1 &&
  v.length <= 4 &&
  v.every((c) => typeof c === 'string' && c !== '')
    ? [...v]
    : undefined;

const mix = (a: string, pct: number, b: string) =>
  `color-mix(in oklch, ${a} ${+pct.toFixed(2)}%, ${b})`;

/** One shade per variant: base along the theme ramp, a tint, an alpha. */
function nucleusShades(baseAt: (u: number) => string, tints: string[]) {
  const N = NUCLEUS_VARIANTS - 1;
  const nucleus: string[] = [];
  const nucleusAlpha: number[] = [];
  for (let k = 0; k <= N; k++) {
    const u = k / N;
    nucleus.push(
      mix(tints[k % 2], (20 * ((k * 7) % NUCLEUS_VARIANTS)) / N, baseAt(u)),
    );
    nucleusAlpha.push(0.8 + (0.2 * ((k * 5) % NUCLEUS_VARIANTS)) / N);
  }
  return { nucleus, nucleusAlpha };
}

function customShades(c: string) {
  return nucleusShades(
    (u) => {
      const dark = mix('#000', 40 * (1 - u), c);
      return u > 2 / 3 ? mix('#fff', 75 * (u - 2 / 3), dark) : dark;
    },
    [mix('#00f', 15, c), mix('#0f0', 15, c)],
  );
}

const srgb = (a: string, pct: number, b: string) =>
  `color-mix(in srgb, ${a} ${+pct.toFixed(2)}%, ${b})`;

/** Rim at effective alphas over the background, lumen at brightness 0.75–1.25: all opaque. */
function tubeShades(body: string, rim: string, border: string) {
  // the walls and halo fade into the border, not the background, so a moving ground never changes the tubes
  const bg = border;
  const wallLevels: string[] = [];
  const lumenShades: string[] = [];
  for (let k = 0; k < 8; k++) {
    wallLevels.push(srgb(rim, 100 * (0.48 + (0.52 * k) / 7), bg));
    const f = 0.75 + (0.5 * k) / 7;
    // brighter than the body: toward the rim, the same hue at 1/0.35 of the body's brightness
    lumenShades.push(
      f <= 1
        ? srgb(body, 100 * f, '#000')
        : srgb(rim, (100 * 0.35 * (f - 1)) / 0.65, body),
    );
  }
  return {
    halo: srgb(rim, 8, bg),
    softWall: srgb(rim, 25, bg),
    wallLevels,
    lumenShades,
  };
}

const num = (v: unknown, def: number, min = -Infinity, max = Infinity) =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : def;

const vec = (v: unknown, def: Vec2): Vec2 =>
  Array.isArray(v) ? [num(v[0], def[0], 0, 1), num(v[1], def[1], 0, 1)] : def;

function buildPalette(
  theme: ThemeName,
  colors: MyceliumOptions['colors'],
): Palette {
  const t = THEMES[theme];
  const c = colors ?? {};
  const hypha = c.hypha || undefined;
  // Opaque dark lumen; for a custom color, the same hue darkened.
  const hyphaBody = hypha ? srgb(hypha, 35, '#000') : '#3a0610';
  const hyphaRim = hypha ?? '#a50f30';
  const background = colorList(c.background) ?? [...t.background];
  const glow = c.join || undefined;
  return {
    hyphaRim,
    ...tubeShades(hyphaBody, hyphaRim, c.border || '#000'),
    // default: warmer (toward orange) and cooler (toward magenta) reds
    glow: glow
      ? [
          srgb(glow, 70, '#fff'),
          srgb(glow, 85, '#fff'),
          srgb(glow, 85, '#000'),
          srgb(glow, 70, '#000'),
        ]
      : [
          srgb('#c31642', 70, '#ff6a00'),
          srgb('#c31642', 88, '#ff6a00'),
          srgb('#c31642', 88, '#e0007a'),
          srgb('#c31642', 70, '#e0007a'),
        ],
    tip: c.tip || '#ff2a55',
    ...(c.nucleus
      ? customShades(c.nucleus)
      : nucleusShades(
          (u) =>
            u < 0.5
              ? mix(t.stops[1], 200 * u, t.stops[0])
              : mix(t.stops[2], 200 * (u - 0.5), t.stops[1]),
          t.tints,
        )),
    burst: c.nucleus || t.burst,
    background,
  };
}

export function resolveOptions(
  input: MyceliumOptions | undefined,
  fallbackSeed: number,
): ResolvedOptions {
  const i = input ?? {};
  const growth = num(i.growth, 0.5, 0, 1);
  const branching = num(i.branching, 0.35, 0, 1);
  const scaleIn = num(i.scale, 1);
  const scale = scaleIn > 0 ? Math.min(4, Math.max(0.25, scaleIn)) : 1;
  const theme: ThemeName = i.theme === 'green' ? 'green' : 'cyan';
  const colors = i.colors;
  const spread = num(i.spread, 0.35, 0, 1);
  const grows: Grows =
    i.grows === 'inward'
      ? 'inward'
      : i.grows === 'radial' || spread >= 1
        ? 'radial'
        : 'toward';
  const targets: Targets =
    grows === 'inward' && i.targets === 'random' ? 'random' : 'one';
  return {
    seed:
      (typeof i.seed === 'number' && Number.isFinite(i.seed)
        ? i.seed
        : fallbackSeed) >>> 0,
    grows,
    targets,
    from: vec(i.from, [0.5, 1]),
    to: vec(i.to, grows === 'inward' ? [0.5, 0.5] : [0.5, 0]),
    spread: grows === 'radial' ? 1 : spread,
    tips: Math.round(num(i.tips, 3, 1, 12)),
    growth,
    branching,
    tipSpeed: num(i.tipSpeed, 30 + 120 * growth, 4) * scale,
    branchSpacing:
      num(i.branchSpacing, Math.min(1e9, 60 * branching ** -1.47), 4) * scale,
    branchAngle: num(i.branchAngle, 55 + 25 * branching, 30, 90),
    fusion: num(i.joins, 0.5, 0, 1),
    density: num(i.density, 0.5, 0, 1),
    renewal: num(i.renewal, 0, 0, 1),
    fps: num(i.fps, 30, 10, 60),
    drift: i.drift !== false,
    autoBursts: i.autoBursts === true,
    instant: i.instant === true,
    instantNuclei: i.instantNuclei === true,
    theme,
    scale,
    zoom: num(i.zoom, 1, 1, 8),
    focus: vec(i.focus, [0.5, 0.5]),
    ground:
      i.backgroundPattern === 'lamp' || i.backgroundPattern === 'trails'
        ? i.backgroundPattern
        : 'glow',
    groundMotion: num(i.backgroundMotion, 5, 0, 20),
    palette: buildPalette(theme, colors),
    input: i,
  };
}

export function applyLive(
  current: ResolvedOptions,
  live: LiveOptions,
): ResolvedOptions {
  const picked: MyceliumOptions = {};
  for (const k of LIVE_KEYS)
    if (live[k] !== undefined) Object.assign(picked, { [k]: live[k] });
  return resolveOptions({ ...current.input, ...picked }, current.seed);
}
