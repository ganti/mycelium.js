import {
  type Analysis,
  type CvKey,
  compile,
  fromHash,
  type GateKey,
  type MusicConfig,
  normalizeConfig,
  type SignalWindow,
  type Source,
  type Trigger,
  toHash,
} from '../../audio/index';
import { createRandom } from '../../random';
import { CVS, SLEW } from '../../sim/modulation';
import {
  CHARACTERS,
  type Characters,
  type CvChar,
  type GateChar,
  type Range,
} from './characters';
import { EVERY_MAX } from './model';

export interface FitRow {
  output: CvKey | GateKey;
  /** null: left unconnected */
  source: Source | null;
  runnerUp: Source | null;
  /** 0 when there is no runner-up */
  runnerUpScore: number;
  /** 0 = on target */
  score: number;
  target: string;
  measured: string;
  knobs: string;
  ok: boolean;
}

type Curve = CvChar['sources'][number];
const END = 0.05;
const STEPS = 12;
const GATE_STEPS = 20;
/** s: how far back offset 'loud' looks for a rise */
const RISE = 0.5;
/** cross needs value > thr, so 1 would never fire */
const THR_MAX = 0.99;
/** per minute: floors a rate before its log ratio */
const EPS = 1e-3;
const LOG_CAP = 10;
/** steps of the rise/fall search */
const SHAPE_STEPS = 8;
/** α steps after the two ends: the fit runs on the page's main thread */
const BUDGET_STEPS = 4;
/** a threshold this close to THR_MAX only tells clipped peaks apart */
const PINNED = 0.02;

const lerp = (r: Range, t: number) => r[0] + t * (r[1] - r[0]);
const unit = (v: number, r: Range) =>
  Math.max(0, Math.min(1, (v - r[0]) / (r[1] - r[0])));

/** 0 for a sparse, slow track, 1 for a dense, fast one. */
export function energy(a: Analysis, ch: Characters = CHARACTERS): number {
  if (!(a.duration > 0)) return 0;
  const perMin = (60 * a.onsets.length) / a.duration;
  return (unit(perMin, ch.energy.onsets) + unit(a.bpm || 0, ch.energy.bpm)) / 2;
}

/** s: sorted */
const pct = (s: Float32Array, p: number) =>
  s.length === 0
    ? 0
    : s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];

const build = (
  windows: MusicConfig['windows'],
  triggers: Trigger[],
  crossover?: [number, number],
): MusicConfig => normalizeConfig({ v: 2, crossover, windows, triggers });

const linked = (c: MusicConfig) => {
  const h: Record<string, string> = toHash(c);
  return fromHash((k) => h[k] ?? null);
};

/** The compiled CV curve after the mycelium's own slew: what the output actually does. */
export function cvCurve(a: Analysis, c: MusicConfig, k: CvKey): Float32Array {
  const raw = compile(a, c).cvs[k] ?? new Float32Array(a.frames);
  const t = c.triggers.find((x) => x.output === k);
  const max = SLEW[CVS.indexOf(k)] * a.dt;
  let y = t?.rule === 'cv' ? t.omin : 0;
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    y += Math.max(-max, Math.min(max, raw[i] - y));
    out[i] = y;
  }
  return out;
}

export function measure(
  y: Float32Array,
  out: [number, number],
  minutes: number,
) {
  const tol = END * Math.abs(out[1] - out[0]);
  const mid = (out[0] + out[1]) / 2;
  const up = out[1] >= out[0];
  let rest = 0;
  let peak = 0;
  let cross = 0;
  // a rise counts only after a drop below mid − tol, so wiggles at mid count once
  let armed = false;
  for (let i = 0; i < y.length; i++) {
    if (Math.abs(y[i] - out[0]) <= tol) rest++;
    if (Math.abs(y[i] - out[1]) <= tol) peak++;
    const d = up ? y[i] - mid : mid - y[i];
    if (d < -tol) armed = true;
    else if (armed && d > 0) {
      cross++;
      armed = false;
    }
  }
  const n = Math.max(1, y.length);
  return {
    rest: rest / n,
    peak: peak / n,
    perMin: minutes > 0 ? cross / minutes : 0,
  };
}

// the x in [lo, hi] where `up` turns false, for up true below it
function bisect(
  lo: number,
  hi: number,
  up: (x: number) => boolean,
  steps = STEPS,
) {
  for (let i = 0; i < steps; i++) {
    const m = (lo + hi) / 2;
    if (up(m)) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

function pearson(x: Float32Array, y: Float32Array) {
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i] / n;
    my += y[i] / n;
  }
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}

// log ratio of v to the nearest end of r; 0 inside
const outside = (v: number, [r0, r1]: [number, number]) => {
  if (v >= r0 && v <= r1) return 0;
  const end = Math.max(EPS, v < r0 ? r0 : r1);
  return Math.min(LOG_CAP, Math.abs(Math.log(Math.max(EPS, v) / end)));
};

const p = (v: number) => `${Math.round(v * 100)}%`;
const f2 = (v: number) => v.toFixed(2);

interface Aim {
  out: Range;
  rest: number;
  peak: number;
  /** perMin target inside perMin */
  rate: number;
  perMin: Range;
}

function judgeCv(y: Float32Array, c: Aim, minutes: number) {
  const m = measure(y, c.out, minutes);
  const d = outside(m.perMin, c.perMin);
  const dr = Math.abs(m.rest - c.rest);
  const dp = Math.abs(m.peak - c.peak);
  return {
    score: dr + dp + d,
    ok: d === 0 && dr <= 0.05 && dp <= 0.03,
    measured: `rest ${p(m.rest)} peak ${p(m.peak)} ${m.perMin.toFixed(1)}/min`,
  };
}

interface Candidate {
  source: Curve;
  window: SignalWindow;
  trigger: Trigger;
  curve: Float32Array;
  score: number;
  ok: boolean;
  measured: string;
  knobs: string;
}

/** What does not depend on α, kept across its steps. */
interface Memo {
  /** sorted smoothed source per output, source and shape */
  sorted: Map<string, Float32Array>;
  /** fitted shape and window per output and source */
  shape: Map<string, [number, number, number]>;
}

function tryCv(
  a: Analysis,
  k: CvKey,
  c: CvChar,
  aim: Aim,
  s: Curve,
  minutes: number,
  memo: Memo,
  // a source another CV already uses: its window stays, only the shape is fitted
  fixed?: Range,
): Candidate | null {
  const shaped = (x: number): Extract<Trigger, { rule: 'cv' }> => ({
    source: s,
    rule: 'cv',
    output: k,
    att: lerp(c.rise, x),
    rel: lerp(c.fall, x),
    omin: aim.out[0],
    omax: aim.out[1],
  });
  const key = `${k} ${s}`;
  const smooth = (x: number) => {
    let y = memo.sorted.get(`${key} ${x}`);
    if (!y) {
      y = (
        compile(a, build({}, [{ ...shaped(x), omin: 0, omax: 1 }])).cvs[k] ??
        new Float32Array(0)
      ).sort();
      memo.sorted.set(`${key} ${x}`, y);
    }
    return y;
  };
  const slow = smooth(0);
  if (pct(slow, 0.97) - pct(slow, 0.03) < c.min) return null;
  const w = Math.max(0.01, c.min);
  const seed = (x: number): Range => {
    const sm = smooth(x);
    const lo = Math.min(1 - w, pct(sm, aim.rest));
    return [lo, Math.max(lo + w, pct(sm, 1 - aim.peak))];
  };
  const run = (x: number, l: number, h: number) => {
    const cfg = build({ [s]: [l, h] }, [shaped(x)]);
    const curve = cvCurve(a, cfg, k);
    return { cfg, curve, m: measure(curve, aim.out, minutes) };
  };
  const rate = (x: number) => run(x, ...(fixed ?? seed(x))).m.perMin;
  const last = memo.shape.get(key);
  let shape = last?.[0] ?? -1;
  if (!last || outside(run(...last).m.perMin, aim.perMin) > 0) {
    // crossings rise as rise and fall get quicker
    shape = bisect(0, 1, (x) => rate(x) < aim.rate, SHAPE_STEPS);
  }
  let [lo, hi] = fixed ?? seed(shape);
  const fitWindow = (rounds: number) => {
    for (let round = 0; round < (fixed ? 0 : rounds); round++) {
      lo = bisect(
        0,
        1 - w,
        (x) => run(shape, x, Math.max(hi, x + w)).m.rest < aim.rest,
      );
      hi = bisect(
        Math.min(1, lo + w),
        1,
        (x) => run(shape, lo, x).m.peak > aim.peak,
      );
    }
  };
  fitWindow(2);
  // the window moved since the shape was fitted on the seed
  if (outside(run(shape, lo, hi).m.perMin, aim.perMin) > 0) {
    shape = bisect(
      0,
      1,
      (x) => run(x, lo, hi).m.perMin < aim.rate,
      SHAPE_STEPS,
    );
    fitWindow(1);
  }
  memo.shape.set(key, [shape, lo, hi]);
  const { cfg, curve, m } = run(shape, lo, hi);
  // a curve that never crosses mid would only hold its source from another output
  if (m.perMin === 0) return null;
  const [wl, wh] = cfg.windows[s] ?? [0, 1];
  const t = shaped(shape);
  return {
    source: s,
    window: [wl, wh],
    trigger: cfg.triggers[0],
    curve,
    knobs: `lo ${f2(wl)} hi ${f2(wh)} rise ${f2(t.att)} fall ${f2(t.rel)}`,
    ...judgeCv(curve, aim, minutes),
  };
}

/** Onset strength near a beat against what chance would put there; about 1 on a beatless track. */
export function beatConfidence(a: Analysis): number {
  const b = a.beats;
  const n = b.length;
  if (n < 2) return 0;
  const near = 2 * a.dt;
  let all = 0;
  let on = 0;
  let j = 0;
  for (let i = 0; i < a.onsets.length; i++) {
    const t = a.onsets[i];
    while (j < n - 2 && b[j + 1] < t) j++;
    const d = Math.min(Math.abs(t - b[j]), Math.abs(t - b[j + 1]));
    all += a.onsetStrength[i];
    if (d <= near) on += a.onsetStrength[i];
  }
  const bpm = (60 * (n - 1)) / (b[n - 1] - b[0]);
  const chance = Math.min(1, (4 * a.dt * bpm) / 60);
  return all > 0 && chance > 0 ? on / all / chance : 0;
}

interface GateCandidate {
  source: Source;
  trigger: Trigger;
  rate: number;
  score: number;
  knobs: string;
  pinned?: boolean;
}

function tryBeats(
  a: Analysis,
  k: GateKey,
  g: GateChar,
  mid: number,
): GateCandidate | null {
  const [b0, b1] = g.bars ?? [1, 1];
  const bars = [0.25, 0.5];
  for (let x = 1; x <= b1; x++) bars.push(x);
  const rate = (every: number) =>
    a.duration > 0 ? (60 * a.beats.length) / every / a.duration : 0;
  let every = 0;
  for (const x of bars) {
    if (x < b0 || x > b1) continue;
    const e = Math.min(EVERY_MAX, Math.max(1, Math.round(4 * x)));
    if (outside(rate(e), g.perMin) > 0) continue;
    if (!every || Math.abs(rate(e) - mid) < Math.abs(rate(every) - mid))
      every = e;
  }
  if (!every) return null;
  let offset = 0;
  if (g.offset === 'random') {
    let h = 0;
    for (let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) | 0;
    const seed = Math.round(a.duration * 1000) ^ h;
    offset = Math.floor(createRandom(seed)() * every);
  } else if (g.offset === 'loud') {
    const back = Math.round(RISE / a.dt);
    const last = a.frames - 1;
    let best = -1;
    for (let o = 0; o < every; o++) {
      let sum = 0;
      for (let i = o; i < a.beats.length; i += every) {
        const f = Math.min(last, Math.max(0, Math.round(a.beats[i] / a.dt)));
        sum += Math.max(0, a.loud[f] - a.loud[Math.max(0, f - back)]);
      }
      if (sum > best) {
        best = sum;
        offset = o;
      }
    }
  }
  const trigger = build({}, [
    { source: 'beats', rule: 'every', output: k, every, offset },
  ]).triggers[0];
  return {
    source: 'beats',
    trigger,
    rate: rate(every),
    score: 0,
    knobs: `every ${every} offset ${offset}`,
  };
}

function tryLevel(
  a: Analysis,
  k: GateKey,
  g: GateChar,
  s: Exclude<Source, 'beats'>,
  windows: MusicConfig['windows'],
  minutes: number,
  mid: number,
  gap: number,
): GateCandidate | null {
  const run = (thr: number) => {
    const t: Trigger =
      s === 'onsets'
        ? { source: s, rule: 'onset', output: k, thr, gap }
        : { source: s, rule: 'cross', output: k, thr, gap };
    const cfg = build({ [s]: windows[s] }, [t]);
    const hits = compile(a, cfg).gates[k]?.length ?? 0;
    return { trigger: cfg.triggers[0], rate: minutes > 0 ? hits / minutes : 0 };
  };
  const thr = bisect(0, THR_MAX, (x) => run(x).rate > mid, GATE_STEPS);
  const { trigger, rate } = run(thr);
  // pinned at the top: even the highest threshold fires too often
  if (thr > THR_MAX - 2 ** -GATE_STEPS && rate > g.perMin[1]) return null;
  // pinned at 0: the source is too sparse, and a 0 threshold fires on anything above silence
  if (thr < 2 ** -GATE_STEPS && rate < g.perMin[0]) return null;
  if (rate === 0) return null;
  // at either end the knob has no room: the gap or the clipping sets the rate
  const pinned = thr < PINNED || thr > THR_MAX - PINNED;
  return {
    source: s,
    trigger,
    rate,
    score: outside(rate, g.perMin),
    knobs: `thr ${f2(thr)}${pinned ? ' pinned' : ''}`,
    pinned,
  };
}

// a pinned threshold only tells clipped peaks apart, so it ranks as a miss
const missed = (x: GateCandidate) => (x.score > 0 || x.pinned ? 1 : 0);

// the rate targets aim 10 % inside their range, so rounding cannot push them out
const inner = (t: number) => Math.max(0.1, Math.min(0.9, t));

interface CvFit {
  aims: Partial<Record<CvKey, Aim>>;
  windows: MusicConfig['windows'];
  triggers: Trigger[];
  curves: Partial<Record<CvKey, Float32Array>>;
  report: FitRow[];
  busy: number;
}

/** Mean number of CVs more than END of their out range away from rest. */
function busyOf(
  curves: Partial<Record<CvKey, Float32Array>>,
  aims: Partial<Record<CvKey, Aim>>,
  frames: number,
) {
  let away = 0;
  for (const k of Object.keys(curves) as CvKey[]) {
    // density follows song sections, so it does not use up the fast CVs' budget
    if (k === 'density') continue;
    const y = curves[k];
    const out = aims[k]?.out;
    if (!y || !out) continue;
    const tol = END * Math.abs(out[1] - out[0]);
    for (let i = 0; i < y.length; i++)
      if (Math.abs(y[i] - out[0]) > tol) away++;
  }
  return away / Math.max(1, frames);
}

function fitCvs(
  a: Analysis,
  ch: Characters,
  e: number,
  alpha: number,
  minutes: number,
  memo: Memo,
): CvFit {
  const aims: Partial<Record<CvKey, Aim>> = {};
  const windows: MusicConfig['windows'] = {};
  const triggers: Trigger[] = [];
  const curves: Partial<Record<CvKey, Float32Array>> = {};
  const report: FitRow[] = [];
  for (const [k, c] of Object.entries(ch.cv) as [CvKey, CvChar][]) {
    const aim: Aim = {
      out: [
        lerp([c.out[0][0], c.out[1][0]], e),
        lerp([c.out[0][1], c.out[1][1]], e),
      ],
      rest: lerp([c.rest[1], c.rest[0]], alpha),
      peak: lerp(c.peak, alpha),
      rate: lerp(c.perMin, inner(e)),
      perMin: c.perMin,
    };
    aims[k] = aim;
    const found: Candidate[] = [];
    for (const s of c.sources) {
      // density is slow, so it may share a fast CV's source (and its window)
      const shared = triggers.some((t) => t.source === s);
      if (shared && k !== 'density') continue;
      const x = tryCv(a, k, c, aim, s, minutes, memo, windows[s]);
      if (!x) continue;
      const near = (Object.keys(curves) as CvKey[]).some((o) => {
        const y = curves[o];
        const pair = c.avoid?.includes(o) || ch.cv[o]?.avoid?.includes(k);
        return pair && y !== undefined && pearson(x.curve, y) > ch.maxR;
      });
      if (!near) found.push(x);
    }
    let win: Candidate | undefined = found[0];
    for (const x of found) if (x.score < win.score - ch.tie) win = x;
    const rest = found
      .filter((x) => x !== win)
      .sort((x, y) => x.score - y.score);
    if (win) {
      windows[win.source] = win.window;
      triggers.push(win.trigger);
      curves[k] = win.curve;
    }
    report.push({
      output: k,
      source: win?.source ?? null,
      runnerUp: rest[0]?.source ?? null,
      runnerUpScore: rest[0]?.score ?? 0,
      score: win ? win.score : Number.POSITIVE_INFINITY,
      target: `rest ${p(aim.rest)} peak ${p(aim.peak)} ${aim.rate.toFixed(1)}/min in ${c.perMin[0]}–${c.perMin[1]}`,
      measured: win?.measured ?? '',
      knobs: win?.knobs ?? '',
      ok: win?.ok ?? false,
    });
  }
  return {
    aims,
    windows,
    triggers,
    curves,
    report,
    busy: busyOf(curves, aims, a.frames),
  };
}

// busy rises with α; pins at an end when the range is out of reach
function budget(r: Range, run: (alpha: number) => CvFit): [number, CvFit] {
  const off = (x: CvFit) => Math.max(0, r[0] - x.busy, x.busy - r[1]);
  const zero = run(0);
  if (zero.busy > r[1] || off(zero) === 0) return [0, zero];
  const one = run(1);
  if (one.busy < r[0]) return [1, one];
  let best: [number, CvFit] = off(one) < off(zero) ? [1, one] : [0, zero];
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < BUDGET_STEPS && off(best[1]) > 0; i++) {
    const m = (lo + hi) / 2;
    const x = run(m);
    if (off(x) < off(best[1])) best = [m, x];
    if (x.busy < r[0]) lo = m;
    else hi = m;
  }
  return best;
}

/** alpha: fit at this activity instead of searching the busy budget */
export function fit(
  a: Analysis,
  ch: Characters = CHARACTERS,
  alpha?: number,
): {
  config: MusicConfig;
  report: FitRow[];
  track: { energy: number; activity: number; busy: number };
} {
  const minutes = a.duration / 60;
  const e = energy(a, ch);
  const memo: Memo = { sorted: new Map(), shape: new Map() };
  const run = (x: number) => fitCvs(a, ch, e, x, minutes, memo);
  const [activity, cvs] =
    alpha === undefined ? budget(ch.busy, run) : [alpha, run(alpha)];
  const { aims, windows, triggers, report } = cvs;
  const pinned = new Set<CvKey | GateKey>();
  const ranked = new Map<GateKey, GateCandidate[]>();
  for (const [k, g] of Object.entries(ch.gate) as [GateKey, GateChar][]) {
    const mid = lerp(g.perMin, inner(activity));
    const found: GateCandidate[] = [];
    for (const s of g.sources) {
      if (s === 'beats') {
        if (beatConfidence(a) < ch.beatConfidence) continue;
        const x = tryBeats(a, k, g, mid);
        if (x) found.push(x);
        continue;
      }
      const x = tryLevel(
        a,
        k,
        g,
        s,
        windows,
        minutes,
        mid,
        lerp(g.gap, activity),
      );
      if (x) found.push(x);
    }
    let win: GateCandidate | undefined = found[0];
    for (const x of found)
      if (
        missed(x) < missed(win) ||
        (missed(x) === missed(win) && x.score < win.score - ch.tie)
      )
        win = x;
    const rest = found
      .filter((x) => x !== win)
      .sort((x, y) => missed(x) - missed(y) || x.score - y.score);
    if (win) {
      triggers.push(win.trigger);
      ranked.set(k, [win, ...rest]);
    }
    if (win?.pinned) pinned.add(k);
    report.push({
      output: k,
      source: win?.source ?? null,
      runnerUp: rest[0]?.source ?? null,
      runnerUpScore: rest[0]?.score ?? 0,
      score: win ? win.score : Number.POSITIVE_INFINITY,
      target: `${mid.toFixed(1)}/min in ${g.perMin[0]}–${g.perMin[1]}`,
      measured: win ? `${win.rate.toFixed(1)}/min` : '',
      knobs: win?.knobs ?? '',
      ok: win ? win.score === 0 && !win.pinned : false,
    });
  }
  // measure what the link replays: it rounds every knob to 3 decimals
  const link = () => linked(build(windows, triggers, a.crossover));
  let config = link();
  let gatesOut = compile(a, config).gates;
  const gateRate = (k: GateKey) =>
    minutes > 0 ? (gatesOut[k]?.length ?? 0) / minutes : 0;
  for (const [k, [win, ...rest]] of ranked) {
    const g = ch.gate[k] as GateChar;
    const miss = outside(gateRate(k), g.perMin);
    if (miss === 0) continue;
    const i = triggers.indexOf(win.trigger);
    let keep = win.trigger;
    for (const x of rest) {
      triggers[i] = x.trigger;
      const next = link();
      const out = compile(a, next).gates;
      const n = out[k]?.length ?? 0;
      if (x.pinned || outside(minutes > 0 ? n / minutes : 0, g.perMin) > 0)
        continue;
      keep = x.trigger;
      config = next;
      gatesOut = out;
      const r = report.find((y) => y.output === k) as FitRow;
      Object.assign(r, {
        source: x.source,
        runnerUp: win.source,
        runnerUpScore: miss,
        knobs: x.knobs,
      });
      pinned.delete(k);
      break;
    }
    triggers[i] = keep;
  }
  const played: Partial<Record<CvKey, Float32Array>> = {};
  for (const r of report) {
    if (!r.source) continue;
    const c = aims[r.output as CvKey];
    const g = ch.gate[r.output as GateKey];
    if (c) {
      const y = cvCurve(a, config, r.output as CvKey);
      played[r.output as CvKey] = y;
      Object.assign(r, judgeCv(y, c, minutes));
    } else if (g) {
      const rate = gateRate(r.output as GateKey);
      r.score = outside(rate, g.perMin);
      r.ok = r.score === 0 && !pinned.has(r.output);
      r.measured = `${rate.toFixed(1)}/min`;
    }
  }
  return {
    config,
    report,
    track: {
      energy: e,
      activity,
      busy: busyOf(played, aims, a.frames),
    },
  };
}
