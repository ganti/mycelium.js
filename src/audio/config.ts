import type { CvKey, GateKey } from '../index.js';

export type { CvKey, GateKey } from '../index.js';

export type Source =
  'beats' | 'onsets' | 'loud' | 'low' | 'mid' | 'high' | 'bright' | 'flux';
type Curve = Exclude<Source, 'beats' | 'onsets'>;
export type Trigger =
  | {
      source: 'beats';
      rule: 'every';
      output: GateKey;
      every: number;
      offset: number;
    }
  | {
      source: 'onsets';
      rule: 'onset';
      output: GateKey;
      thr: number;
      gap: number;
    }
  | { source: Curve; rule: 'cross'; output: GateKey; thr: number; gap: number }
  | {
      source: Curve;
      rule: 'cv';
      output: CvKey;
      att: number;
      rel: number;
      omin: number;
      omax: number;
    };
export type SignalWindow = [number, number];
export interface MusicConfig {
  v: 2;
  crossover: [number, number];
  /** a missing source means [0, 1] */
  windows: Partial<Record<Source, SignalWindow>>;
  triggers: Trigger[];
}

export const MAX_PER_OUTPUT = { gate: 3, cv: 1 } as const;

const CURVES: readonly string[] = [
  'loud',
  'low',
  'mid',
  'high',
  'bright',
  'flux',
];
const WINDOWED = ['onsets', ...CURVES];
const GATES: readonly string[] = ['burst', 'pulse', 'flash'];
const CVS: readonly string[] = [
  'flow',
  'glow',
  'hue',
  'swell',
  'cluster',
  'density',
];

// name, default, min, max, integer; the order is the link's param order
type Param = readonly [string, number, number, number, boolean?];
const PARAMS: Record<string, readonly Param[]> = {
  every: [
    ['every', 4, 1, 128, true],
    ['offset', 0, 0, 127, true],
  ],
  onset: [
    ['thr', 0.5, 0, 1],
    ['gap', 0.333, 0.05, 15],
  ],
  cross: [
    ['thr', 0.7, 0, 1],
    ['gap', 0.333, 0.05, 15],
  ],
  cv: [
    ['att', 0.02, 0.005, 4],
    ['rel', 0.4, 0.005, 8],
    ['omin', 0, 0, 1],
    ['omax', 1, 0, 1],
  ],
};
const V1_CV: readonly Param[] = [
  ['lo', 0.3, 0, 1],
  ['hi', 0.8, 0, 1],
  ...PARAMS.cv,
];

const num = (
  v: unknown,
  def: number,
  lo: number,
  hi: number,
  int = false,
): number => {
  const n = typeof v === 'number' ? v : Number.NaN;
  if (!Number.isFinite(n)) return def;
  const c = Math.min(hi, Math.max(lo, n));
  return int ? Math.round(c) : c;
};

const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

function toWindow(raw: unknown): SignalWindow | null {
  const a = Array.isArray(raw) ? raw : [];
  if (!(Number.isFinite(a[0]) && Number.isFinite(a[1]))) return null;
  const lo = Math.min(0.99, Math.max(0, a[0]));
  const hi = Math.min(1, Math.max(a[1], lo + 0.01));
  return lo === 0 && hi === 1 ? null : [lo, hi];
}

function trigger(raw: unknown): Trigger | null {
  const r = rec(raw);
  const { source, rule, output } = r;
  const ok =
    (source === 'beats' &&
      rule === 'every' &&
      GATES.includes(output as string)) ||
    (source === 'onsets' &&
      rule === 'onset' &&
      GATES.includes(output as string)) ||
    (CURVES.includes(source as string) &&
      ((rule === 'cross' && GATES.includes(output as string)) ||
        (rule === 'cv' && CVS.includes(output as string))));
  if (!ok) return null;
  const t: Record<string, unknown> = { source, rule, output };
  for (const [k, d, lo, hi, int] of PARAMS[rule as string])
    t[k] = num(r[k], d, lo, hi, int);
  return t as Trigger;
}

function crossover(raw: unknown): [number, number] {
  const a = Array.isArray(raw) ? raw : [];
  const lo = num(a[0], 150, 40, 640);
  return [lo, Math.max(num(a[1], 2000, 800, 16000), Math.min(16000, 1.6 * lo))];
}

const DEFAULT_TRIGGERS: unknown[] = [
  { source: 'beats', rule: 'every', output: 'burst' },
  { source: 'onsets', rule: 'onset', output: 'pulse' },
  { source: 'loud', rule: 'cv', output: 'glow' },
  { source: 'low', rule: 'cv', output: 'swell', att: 0.01, rel: 0.25 },
  { source: 'bright', rule: 'cv', output: 'hue', att: 1, rel: 1 },
];
const DEFAULT_WINDOWS = {
  loud: [0.55, 0.85],
  low: [0.4, 0.95],
  bright: [0.3, 0.8],
};

const base = normalizeConfig({
  v: 2,
  windows: DEFAULT_WINDOWS,
  triggers: DEFAULT_TRIGGERS,
});
for (const t of base.triggers) Object.freeze(t);
for (const w of Object.values(base.windows)) Object.freeze(w);
Object.freeze(base.windows);
Object.freeze(base.crossover);
Object.freeze(base.triggers);
export const DEFAULT_CONFIG: MusicConfig = Object.freeze(base);

// v1 kept lo/hi on each CV trigger: the first one per source becomes the window, and gate thresholds move so they fire at the same raw level.
function fromV1(raw: unknown[]): { windows: object; triggers: unknown[] } {
  const windows: Record<string, SignalWindow> = {};
  const seen = new Set<string>();
  for (const x of raw) {
    const r = rec(x);
    const s = r.source as string;
    if (!trigger(r) || r.rule !== 'cv' || seen.has(s)) continue;
    seen.add(s);
    const w = toWindow([num(r.lo, 0.3, 0, 1), num(r.hi, 0.8, 0, 1)]);
    if (w) windows[s] = w;
  }
  const triggers = raw.map((x) => {
    const r = rec(x);
    const w =
      r.rule === 'cross' && CURVES.includes(r.source as string)
        ? windows[r.source as string]
        : undefined;
    if (!w) return x;
    const thr = num(r.thr, 0.7, 0, 1);
    return {
      ...r,
      // 1 would never fire: cross needs value > thr
      thr: Math.min(0.99, Math.max(0, (thr - w[0]) / (w[1] - w[0]))),
    };
  });
  return { windows, triggers };
}

export function normalizeConfig(raw: unknown): MusicConfig {
  let r = rec(raw);
  if (!Array.isArray(r.triggers))
    r = {
      ...r,
      windows:
        r.v === 2 && r.windows !== undefined ? r.windows : DEFAULT_WINDOWS,
      triggers: DEFAULT_TRIGGERS,
    };
  else if (r.v !== 2) r = { ...r, ...fromV1(r.triggers) };
  const windows: MusicConfig['windows'] = {};
  const rw = rec(r.windows);
  for (const s of WINDOWED) {
    const w = Object.hasOwn(rw, s) ? toWindow(rw[s]) : null;
    if (w) windows[s as Source] = w;
  }
  const used = new Map<string, number>();
  const triggers: Trigger[] = [];
  for (const x of r.triggers as unknown[]) {
    const t = trigger(x);
    if (!t) continue;
    const n = used.get(t.output) ?? 0;
    if (n >= MAX_PER_OUTPUT[t.rule === 'cv' ? 'cv' : 'gate']) continue;
    used.set(t.output, n + 1);
    triggers.push(t);
  }
  return { v: 2, crossover: crossover(r.crossover), windows, triggers };
}

const round3 = (n: number) => String(Math.round(n * 1000) / 1000);

export function toHash(c: MusicConfig): {
  'daw.v': '2';
  'daw.win': string;
  'daw.xo': string;
  'daw.dev': string;
} {
  const dev = c.triggers.map((t) => {
    const p = PARAMS[t.rule].map(([k]) =>
      round3((t as unknown as Record<string, number>)[k]),
    );
    return `${t.source}.${t.rule}.${t.output}.${p.join(',')}`;
  });
  const win = WINDOWED.flatMap((s) => {
    const w = c.windows[s as Source];
    return w ? [`${s}.${w.map(round3).join(',')}`] : [];
  });
  return {
    'daw.v': '2',
    'daw.win': win.join(';'),
    'daw.xo': c.crossover.map(round3).join(','),
    'daw.dev': dev.join(';'),
  };
}

export function fromHash(get: (key: string) => string | null): MusicConfig {
  const v2 = get('daw.v') === '2';
  const dev = get('daw.dev');
  const win = get('daw.win');
  const xo = get('daw.xo');
  const num1 = (s: string | undefined) =>
    s === undefined || s.trim() === '' ? undefined : Number(s);
  const triggers = dev
    ?.split(';')
    .filter(Boolean)
    .map((s) => {
      const [source, rule, output, ...rest] = s.split('.');
      const vals = rest.join('.').split(',');
      const t: Record<string, unknown> = { source, rule, output };
      const params =
        rule === 'cv' && !v2
          ? V1_CV
          : Object.hasOwn(PARAMS, rule)
            ? PARAMS[rule]
            : [];
      for (const [i, [k]] of params.entries()) t[k] = num1(vals[i]);
      return t;
    });
  const windows: Record<string, unknown> = {};
  for (const x of (win ?? '').split(';').filter(Boolean)) {
    const [s, ...rest] = x.split('.');
    windows[s] = rest.join('.').split(',').map(num1);
  }
  return normalizeConfig({
    v: v2 ? 2 : 1,
    crossover: xo === null ? undefined : xo.split(',').map(num1),
    windows: v2 && (win !== null || dev !== null) ? windows : undefined,
    triggers,
  });
}

export function connectedCvs(c: MusicConfig): ReadonlySet<CvKey> {
  return new Set(
    c.triggers.flatMap((t) => (t.rule === 'cv' ? [t.output] : [])),
  );
}
