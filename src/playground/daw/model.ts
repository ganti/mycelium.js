import type { Source, Trigger, TriggerResult } from '../../audio/index';

export type Rule = Trigger['rule'];
export type Kind = 'gate' | 'cv';
export interface Sig {
  id: Source;
  name: string;
  fam: string;
  h: number;
  kind: 'beats' | 'onsets' | 'curve';
  adds: Rule[];
  fmt?: (v: number) => string;
}
export interface Dev {
  i: number;
  t: Trigger;
  type: Kind;
  res: TriggerResult | null;
  /** the back row's activity window */
  bk?: HTMLElement;
  peak?: number;
}

export const f2 = (v: number) => v.toFixed(2);
export const ms = (v: number) => `${Math.round(v * 1000)} ms`;
export const gapText = (v: number) => (v >= 1 ? `${+v.toFixed(2)} s` : ms(v));

export const SIGNALS: Sig[] = [
  {
    id: 'beats',
    name: 'Beats',
    fam: 'rhythm',
    h: 40,
    kind: 'beats',
    adds: ['every'],
  },
  {
    id: 'onsets',
    name: 'Onsets',
    fam: 'rhythm',
    h: 52,
    kind: 'onsets',
    adds: ['onset'],
  },
  {
    id: 'loud',
    name: 'Loudness',
    fam: 'intensity',
    h: 52,
    kind: 'curve',
    adds: ['cross', 'cv'],
    fmt: (v) => `${(v * 48 - 48).toFixed(0)} dB`,
  },
  {
    id: 'low',
    name: 'Low',
    fam: 'intensity',
    h: 48,
    kind: 'curve',
    adds: ['cross', 'cv'],
  },
  {
    id: 'mid',
    name: 'Mid',
    fam: 'intensity',
    h: 48,
    kind: 'curve',
    adds: ['cross', 'cv'],
  },
  {
    id: 'high',
    name: 'High',
    fam: 'intensity',
    h: 48,
    kind: 'curve',
    adds: ['cross', 'cv'],
  },
  {
    id: 'bright',
    name: 'Brightness',
    fam: 'timbre',
    h: 48,
    kind: 'curve',
    adds: ['cross', 'cv'],
  },
  {
    id: 'flux',
    name: 'Change',
    fam: 'timbre',
    h: 44,
    kind: 'curve',
    adds: ['cross', 'cv'],
  },
];
export const sigOf = (t: Trigger) =>
  SIGNALS.find((s) => s.id === t.source) as Sig;
export const BANDS3 = ['low', 'mid', 'high'] as const;
export const isBand = (id: string) =>
  (BANDS3 as readonly string[]).includes(id);

// whole bars as bars, the rest as beats (4 beats a bar), so the label stays one short word pair
export const beatsText = (v: number) =>
  v % 4 === 0
    ? `${v / 4} bar${v === 4 ? '' : 's'}`
    : `${v} beat${v === 1 ? '' : 's'}`;

// key, label, min, max, step, format, mark interval
export type Knob = [
  string,
  string,
  number,
  number,
  number,
  (v: number) => string,
  marks?: number,
];
/** The knob's top; the library accepts up to 128. */
export const EVERY_MAX = 32;
export const RULES: Record<
  Rule,
  { type: Kind; label: string; help: string; knobs: (s: Sig) => Knob[] }
> = {
  every: {
    type: 'gate',
    label: 'every N beats',
    help: 'a hit on every Nth beat',
    knobs: () => [
      [
        'every',
        'Every',
        1,
        EVERY_MAX,
        1,
        (v) => `${v} beat${v === 1 ? '' : 's'}`,
        4,
      ],
      ['offset', 'Offset', 0, EVERY_MAX - 1, 1, (v) => `+${v}`],
    ],
  },
  onset: {
    type: 'gate',
    label: 'onset over threshold',
    help: 'a hit when an onset is strong enough',
    knobs: () => [
      ['thr', 'Threshold', 0, 1, 0.01, f2],
      ['gap', 'Min gap', 0.05, 15, 0.01, gapText],
    ],
  },
  cross: {
    type: 'gate',
    label: 'rises over threshold',
    help: 'a hit when the curve rises over a level',
    knobs: () => [
      ['thr', 'Threshold', 0, 1, 0.01, f2],
      ['gap', 'Min gap', 0.05, 15, 0.01, gapText],
    ],
  },
  cv: {
    type: 'cv',
    label: 'follows',
    help: 'a value 0–1 that follows the curve',
    knobs: () => [
      ['att', 'Attack', 0.005, 4, 0.005, ms],
      ['rel', 'Release', 0.005, 8, 0.005, ms],
      ['omin', 'Out min', 0, 1, 0.01, f2],
      ['omax', 'Out max', 0, 1, 0.01, f2],
    ],
  },
};
export function ruleText(t: Trigger): string {
  if (t.rule === 'every')
    return `every ${t.every === 1 ? 'beat' : beatsText(t.every)}${t.offset ? ` +${t.offset}` : ''}`;
  if (t.rule === 'onset') return `onset > ${t.thr.toFixed(2)}`;
  if (t.rule === 'cross') return `rises > ${t.thr.toFixed(2)}`;
  return t.omin !== 0 || t.omax !== 1
    ? `→ ${t.omin.toFixed(2)}…${t.omax.toFixed(2)}`
    : 'follows';
}

/** the empty rack unit that ends both sides: screws and vents */
export const BLANK = `<i class="sc" style="left:12px;top:10px"></i><i class="sc" style="left:12px;bottom:10px"></i><i class="sc" style="right:12px;top:10px"></i><i class="sc" style="right:12px;bottom:10px"></i><div class="vent">${'<b></b>'.repeat(24)}</div>`;

/** Moves trigger i to output; a CV trigger already there takes i's old output. */
export function swapOutput(
  triggers: Trigger[],
  i: number,
  output: Trigger['output'],
): Trigger[] {
  const own = triggers[i].output;
  return triggers.map((t, j) =>
    j === i
      ? ({ ...t, output } as Trigger)
      : t.rule === 'cv' && t.output === output
        ? ({ ...t, output: own } as Trigger)
        : t,
  );
}

/** The link's `daw.loop`: "start-end" in seconds, start before end. */
export function parseLoop(s: unknown): [number, number] | null {
  const m =
    typeof s === 'string' && /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return a < b ? [a, b] : null;
}
export const loopText = (l: readonly [number, number]) =>
  `${l[0].toFixed(1)}-${l[1].toFixed(1)}`;

/** Index of the beat nearest t, or -1 when t is more than half a beat from every beat. */
function nearBeat(t: number, beats: ArrayLike<number>): number {
  let lo = 0;
  let hi = beats.length - 1;
  if (hi < 1) return -1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (beats[m] <= t) lo = m;
    else hi = m;
  }
  const i = t - beats[lo] <= beats[hi] - t ? lo : hi;
  const half = (beats[1] - beats[0]) / 2;
  return Math.abs(t - beats[i]) <= half ? i : -1;
}
/** The loop inside a window: each end on its nearest beat, at least one beat long. */
export function snapLoop(
  v: readonly [number, number],
  beats: ArrayLike<number>,
): [number, number] {
  const i = nearBeat(v[0], beats);
  let j = nearBeat(v[1], beats);
  if (i >= 0 && j === i) j = i + 1 < beats.length ? i + 1 : -1;
  const a = i < 0 ? v[0] : beats[i];
  const b = j < 0 ? v[1] : beats[j];
  return b > a ? [a, b] : [v[0], v[1]];
}
