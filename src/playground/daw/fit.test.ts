import { expect, it } from 'vitest';
import {
  type Analysis,
  compile,
  fromHash,
  type MusicConfig,
  normalizeConfig,
  toHash,
} from '../../audio/index';
import { createRandom } from '../../random';
import { CVS, SLEW } from '../../sim/modulation';
import {
  CHARACTERS,
  type Characters,
  type CvChar,
  type GateChar,
} from './characters';
// biome reads a bare autofit() call as a focused test
import { fit as autofit, cvCurve, energy, measure } from './fit';

const dt = 0.02;
function an(over: Partial<Analysis> = {}, frames = 1500): Analysis {
  const z = () => new Float32Array(frames);
  return {
    dt,
    frames,
    duration: frames * dt,
    beats: new Float64Array(0),
    onsets: new Float64Array(0),
    onsetStrength: new Float64Array(0),
    loud: z(),
    low: z(),
    mid: z(),
    high: z(),
    bright: z(),
    flux: z(),
    ...over,
  } as Analysis;
}
const wave = (f: (t: number) => number, frames = 1500) =>
  Float32Array.from({ length: frames }, (_, i) => f(i * dt));
const saw = (period: number, frames = 1500) =>
  wave((t) => (t % period) / period, frames);
// 30 s teeth for two minutes: a 15 s tooth is too short for glow's slow fall
const teeth = () => an({ loud: saw(30, 6000) }, 6000);
const table = (cv: Characters['cv']): Characters => ({
  ...CHARACTERS,
  cv,
  gate: {},
});
// rest pinned, so these tests do not move with the table's tuning
const glow = (o: Partial<CvChar> = {}): CvChar => ({
  ...(CHARACTERS.cv.glow as CvChar),
  rest: [0.5, 0.7],
  ...o,
});
const share = (c: Float32Array, at: number, tol: number) =>
  c.filter((v) => Math.abs(v - at) <= tol).length / c.length;

it('a CV lands on its rest and peak shares', () => {
  const a = teeth();
  const g = glow();
  const { config, report } = autofit(a, table({ glow: g }), 0.5);
  const row = report.find((r) => r.output === 'glow');
  expect(row?.ok).toBe(true);
  const t = config.triggers.find((x) => x.output === 'glow');
  if (t?.rule !== 'cv') throw new Error('glow');
  // e = 0: the calm out
  expect([t.omin, t.omax]).toEqual(g.out[0]);
  const tol = 0.05 * (t.omax - t.omin) - 0.001;
  const c = cvCurve(a, config, 'glow');
  const rest = (g.rest[0] + g.rest[1]) / 2;
  const peak = (g.peak[0] + g.peak[1]) / 2;
  expect(Math.abs(share(c, t.omin, tol) - rest)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(share(c, t.omax, tol) - peak)).toBeLessThanOrEqual(0.03);
});

it('energy is 0 for a sparse slow track and 1 for a dense fast one', () => {
  const track = (perMin: number, bpm: number) => ({
    ...an({ onsets: new Float64Array(perMin * 5) }, LONG),
    bpm,
  });
  expect(energy(track(60, 70))).toBe(0);
  expect(energy(track(240, 150))).toBe(1);
  expect(Math.abs(energy(track(160, 110)) - 0.5)).toBeLessThanOrEqual(0.05);
  expect(energy(an({}, 0))).toBe(0);
});

it('a top-heavy source that moves connects', () => {
  const a = an({ loud: wave((t) => 0.7 + 0.25 * ((t % 15) / 15), 3000) }, 3000);
  const { report } = autofit(a, table({ glow: glow() }), 0.5);
  expect(report[0].source).toBe('loud');
});

it('the source with the clearest peaks wins', () => {
  const a = an({
    loud: wave((t) => 0.5 + 0.01 * Math.sin(t * 977.3)),
    mid: saw(10),
  });
  const { report } = autofit(
    a,
    table({ glow: glow({ sources: ['loud', 'mid'] }) }),
  );
  expect(report[0].source).toBe('mid');
  expect([null, 'loud']).toContain(report[0].runnerUp);
});

it('a flat source leaves the output unconnected', () => {
  const flat = () => wave(() => 0.3);
  const a = an({
    loud: flat(),
    low: flat(),
    mid: flat(),
    high: flat(),
    bright: flat(),
    flux: flat(),
  });
  const { config, report } = autofit(a, table({ glow: glow() }));
  expect(config.triggers.some((t) => t.output === 'glow')).toBe(false);
  expect(report[0].source).toBeNull();
  expect(report[0].ok).toBe(false);
});

it('one CV per instrument', () => {
  const a = an({ loud: saw(10) });
  const { config, report } = autofit(
    a,
    table({
      glow: glow({ sources: ['loud'] }),
      flow: { ...(CHARACTERS.cv.flow as CvChar), sources: ['loud'] },
    }),
  );
  expect(config.triggers.filter((t) => t.source === 'loud')).toHaveLength(1);
  expect(report.map((r) => r.source).sort()).toEqual(['loud', null]);
});

it('avoid rejects a correlated source', () => {
  const swell = CHARACTERS.cv.swell as CvChar;
  const a = an({ loud: saw(10), mid: saw(10), low: saw(7) });
  const { report } = autofit(
    a,
    table({
      swell: { ...swell, sources: ['loud'] },
      // swell's own character, so the same source gives the same curve
      glow: { ...swell, sources: ['mid', 'low'], avoid: ['swell'] },
    }),
  );
  expect(report.find((r) => r.output === 'swell')?.source).toBe('loud');
  expect(report.find((r) => r.output === 'glow')?.source).toBe('low');
});

it('an inverted out measures at its own ends', () => {
  const a = teeth();
  const { config, report } = autofit(
    a,
    table({
      glow: glow({
        out: [
          [1, 0],
          [1, 0],
        ],
      }),
    }),
    0.5,
  );
  expect(report[0].ok).toBe(true);
  const c = cvCurve(a, config, 'glow');
  expect(Math.abs(share(c, 1, 0.05) - 0.6)).toBeLessThanOrEqual(0.05);
  expect(Math.abs(share(c, 0, 0.05) - 0.05)).toBeLessThanOrEqual(0.03);
});

it('a silent or 2 s track gives a valid config', () => {
  for (const a of [an(), an({ loud: saw(1).subarray(0, 100) }, 100)]) {
    const { config, report, track } = autofit(a);
    expect(normalizeConfig(config)).toEqual(config);
    for (const r of report)
      for (const v of Object.values(r)) expect(String(v)).not.toContain('NaN');
    for (const v of Object.values(track)) expect(Number.isFinite(v)).toBe(true);
  }
});

it('the slew is applied', () => {
  const a = an({ low: wave((t) => (t % 4 < 3 ? 0 : 1)) });
  const { config } = autofit(
    a,
    table({ swell: { ...(CHARACTERS.cv.swell as CvChar), sources: ['low'] } }),
  );
  const t = config.triggers[0];
  if (t?.rule !== 'cv') throw new Error('swell');
  const c = cvCurve(a, config, 'swell');
  const up = c.findIndex((v) => v >= t.omax - 1e-6);
  let from = up;
  while (from > 0 && c[from - 1] > 1e-6) from--;
  expect(up).toBeGreaterThan(0);
  const slew = SLEW[CVS.indexOf('swell')];
  expect((up - from + 1) * dt).toBeGreaterThanOrEqual(t.omax / slew - 1e-9);
});

// 120 BPM for 5 minutes: a beat every 25 frames
const LONG = 15000;
const beats = Float64Array.from({ length: 600 }, (_, i) => i * 0.5);
const ones = (n: number) => new Float64Array(n).fill(1);
const onBeat = (o: Partial<Analysis> = {}) =>
  an({ beats, onsets: beats, onsetStrength: ones(600), ...o }, LONG);
const randomOnsets = () => {
  const r = createRandom(7);
  const onsets = Float64Array.from({ length: 600 }, () => r() * 300).sort();
  return an(
    { onsets, onsetStrength: Float64Array.from(onsets, () => r()) },
    LONG,
  );
};
const gates = (gate: Characters['gate'], cv: Characters['cv'] = {}) => ({
  ...CHARACTERS,
  cv,
  gate,
});
const burst = (o: Partial<GateChar> = {}): GateChar => ({
  ...(CHARACTERS.gate.burst as GateChar),
  ...o,
});
const flash = CHARACTERS.gate.flash as GateChar;
const gateOf = (c: MusicConfig, k: string) =>
  c.triggers.find((t) => t.output === k);

it('trusts the grid even when the onsets fall between its beats', () => {
  const onsets = beats.map((t) => t + 0.25);
  const { config } = autofit(
    onBeat({ onsets }),
    gates({ pulse: CHARACTERS.gate.pulse as GateChar }),
  );
  expect(gateOf(config, 'pulse')).toMatchObject({
    source: 'beats',
    rule: 'every',
  });
});

it("burst lands on every 8 bars, the Every knob's top", () => {
  const { config, report } = autofit(onBeat(), gates({ burst: burst() }));
  const t = gateOf(config, 'burst');
  if (t?.rule !== 'every') throw new Error(`burst: ${t?.rule}`);
  expect(t.every).toBe(32);
  const wide = autofit(
    onBeat(),
    gates({ burst: burst({ bars: [16, 32] }) }),
  ).config.triggers.find((x) => x.output === 'burst');
  if (wide?.rule !== 'every') throw new Error('burst: wide');
  expect(wide.every).toBe(32);
  expect(120 / t.every).toBeGreaterThanOrEqual(1);
  expect(120 / t.every).toBeLessThanOrEqual(6);
  expect(report[0].ok).toBe(true);
});

it('offset loud lands on the biggest loudness rise', () => {
  const loud = Float32Array.from({ length: LONG }, (_, i) => {
    const b = Math.floor(i / 25) % 32;
    return b >= 3 && b < 19 ? 1 : 0;
  });
  const { config } = autofit(
    onBeat({ loud }),
    gates({ burst: burst({ bars: [8, 8], offset: 'loud' }) }),
  );
  const t = gateOf(config, 'burst');
  if (t?.rule !== 'every') throw new Error(`burst: ${t?.rule}`);
  expect(t.every).toBe(32);
  expect(t.offset).toBe(3);
});

it('offset none is 0, offset random is in range and repeatable', () => {
  const a = onBeat();
  const none = gateOf(
    autofit(a, gates({ burst: burst({ offset: 'none' }) })).config,
    'burst',
  );
  if (none?.rule !== 'every') throw new Error(`burst: ${none?.rule}`);
  expect(none.offset).toBe(0);
  const rnd = gates({ burst: burst({ offset: 'random' }) });
  const x = gateOf(autofit(a, rnd).config, 'burst');
  const y = gateOf(autofit(a, rnd).config, 'burst');
  if (x?.rule !== 'every') throw new Error(`burst: ${x?.rule}`);
  expect(x.offset).toBeGreaterThanOrEqual(0);
  expect(x.offset).toBeLessThan(x.every);
  expect(y).toEqual(x);
});

it('a beatless track skips beats', () => {
  const { config, report } = autofit(randomOnsets(), gates({ burst: burst() }));
  expect(gateOf(config, 'burst')).toMatchObject({
    source: 'onsets',
    rule: 'onset',
  });
  expect(report[0].source).toBe('onsets');
});

// one spike a second, heights rising from 0.55 to 1 over the track
const spikes = (i: number) => (i % 50 === 0 ? 0.55 + (0.45 * i) / LONG : 0);

it('a threshold is searched to the rate', () => {
  const high = Float32Array.from({ length: LONG }, (_, i) => spikes(i));
  const a = an({ high }, LONG);
  const { config, report } = autofit(
    a,
    gates({ flash: { ...flash, sources: ['high'] } }),
  );
  const perMin = (compile(a, config).gates.flash?.length ?? 0) / 5;
  expect(perMin).toBeGreaterThanOrEqual(flash.perMin[0]);
  expect(perMin).toBeLessThanOrEqual(flash.perMin[1]);
  expect(report[0].ok).toBe(true);
});

it('a source too sparse even at threshold 0 leaves the gate unconnected', () => {
  // one spike a minute, below flash's rate at any threshold
  const high = Float32Array.from({ length: LONG }, (_, i) =>
    i % 3000 === 0 ? 1 : 0,
  );
  const { config, report } = autofit(
    an({ high }, LONG),
    gates({ flash: { ...flash, sources: ['high'] } }),
  );
  expect(gateOf(config, 'flash')).toBeUndefined();
  expect(report.find((r) => r.output === 'flash')?.source).toBeNull();
});

it("a gate cannot fire above its CV's window", () => {
  // a spike every 5 s over a slow saw: glow fits the saw, under the spikes
  const high = Float32Array.from({ length: LONG }, (_, i) =>
    Math.max(
      i % 250 === 0 ? 0.55 + (0.45 * i) / LONG : 0,
      ((i * dt) % 30) / 60,
    ),
  );
  const a = an({ high }, LONG);
  // a short gap, so the clipped spikes alone would fire too often
  const only: Characters['gate'] = {
    flash: { ...flash, sources: ['high'], gap: [2, 2] },
  };
  // without the CV the spikes alone meet the rate
  expect(autofit(a, gates(only)).report[0].ok).toBe(true);
  const { config, report } = autofit(
    a,
    gates(only, { glow: glow({ sources: ['high'] }) }),
  );
  expect(config.windows.high?.[1]).toBeLessThan(0.55);
  expect(gateOf(config, 'flash')).toBeUndefined();
  const row = report.find((r) => r.output === 'flash');
  expect(row?.source).toBeNull();
  expect(row?.ok).toBe(false);
});

const linked = (c: MusicConfig) => {
  const h: Record<string, string> = toHash(c);
  return fromHash((k) => h[k] ?? null);
};

it('the fit survives the link', () => {
  const r = createRandom(3);
  const noise = () => Float32Array.from({ length: LONG }, () => r());
  const flux = Float32Array.from({ length: LONG }, (_, i) =>
    i % 430 === 0 ? 1 : 0,
  );
  const tracks = [
    an({ flux }, LONG),
    {
      ...randomOnsets(),
      loud: noise(),
      low: noise(),
      mid: noise(),
      high: noise(),
      bright: noise(),
      flux: noise(),
    },
  ];
  const cv = { ...CHARACTERS.cv, cluster: glow({ sources: ['flux'] }) };
  for (const a of tracks) {
    const { config } = autofit(a, { ...CHARACTERS, cv });
    const back = linked(config);
    for (const k of ['burst', 'pulse', 'flash'] as const)
      expect(compile(a, back).gates[k]?.length ?? 0).toBe(
        compile(a, config).gates[k]?.length ?? 0,
      );
    for (const t of config.triggers)
      if ('thr' in t) expect(t.thr).toBeLessThan(0.995);
  }
});

it("the fit keeps the analysis' crossover", () => {
  const a = { ...an({ loud: saw(10) }), crossover: [300, 4000] } as Analysis;
  expect(autofit(a).config.crossover).toEqual([300, 4000]);
});

it('a silent track leaves every gate unconnected', () => {
  const { config, report } = autofit(an({}, LONG));
  for (const k of ['burst', 'pulse', 'flash']) {
    expect(gateOf(config, k)).toBeUndefined();
    const row = report.find((r) => r.output === k);
    expect(row?.source).toBeNull();
    expect(row?.ok).toBe(false);
  }
});

it('avoid works both ways', () => {
  const swell = CHARACTERS.cv.swell as CvChar;
  const a = an({ loud: saw(10), mid: saw(10), low: saw(7) });
  const { report } = autofit(
    a,
    table({
      swell: { ...swell, sources: ['loud'], avoid: ['glow'] },
      glow: { ...swell, sources: ['mid', 'low'] },
    }),
  );
  expect(report.find((r) => r.output === 'glow')?.source).toBe('low');
});

it('a far-off rate scores by its log ratio, and the runner-up score is reported', () => {
  const { report } = autofit(
    an({ loud: saw(10), mid: saw(9) }),
    table({ glow: glow({ sources: ['loud', 'mid'], perMin: [100, 200] }) }),
    0.5,
  );
  const perMin = Number(report[0].measured.match(/([\d.]+)\/min/)?.[1]);
  expect(perMin).toBeGreaterThan(0);
  expect(report[0].score).toBeGreaterThanOrEqual(Math.log(100 / perMin));
  expect(report[0].runnerUp).not.toBeNull();
  expect(Number.isFinite(report[0].runnerUpScore)).toBe(true);
  expect(report[0].runnerUpScore).toBeGreaterThanOrEqual(report[0].score);
  const silent = autofit(an(), table({ glow: glow() })).report[0];
  expect(silent.runnerUpScore).toBe(0);
});

it('two random gates get their own offsets', () => {
  const pulse = CHARACTERS.gate.pulse as GateChar;
  const { config } = autofit(
    onBeat(),
    gates({ pulse, burst: { ...pulse, offset: 'random' } }),
  );
  const x = gateOf(config, 'pulse');
  const y = gateOf(config, 'burst');
  if (x?.rule !== 'every' || y?.rule !== 'every') throw new Error('rule');
  expect(x.every).toBe(y.every);
  expect(x.offset).not.toBe(y.offset);
});

it('rise and fall slow a nervous source to its peak rate', () => {
  const r = createRandom(5);
  const mid = wave((t) => (t % 2 < 1 ? 0 : 1) + 0.1 * r(), 3000);
  const a = an({ mid }, 3000);
  const flow = { ...(CHARACTERS.cv.flow as CvChar), sources: ['mid' as const] };
  const { report, config } = autofit(a, table({ flow }), 0.5);
  const perMin = Number(report[0].measured.match(/([\d.]+)\/min/)?.[1]);
  expect(perMin).toBeGreaterThanOrEqual(1);
  expect(perMin).toBeLessThanOrEqual(8);
  const t = config.triggers.find((x) => x.output === 'flow');
  if (t?.rule !== 'cv') throw new Error('flow');
  expect(t.att).toBeGreaterThan(flow.rise[1]);
});

it('energy reaches further', () => {
  const a = { ...an({ mid: saw(10) }), bpm: 0 } as Analysis;
  const flow = { ...(CHARACTERS.cv.flow as CvChar), sources: ['mid' as const] };
  const omax = (r: [number, number]) => {
    const ch = { ...table({ flow }), energy: { onsets: r, bpm: r } };
    const e = energy(a, ch as Characters);
    const t = autofit(a, ch as Characters, 0.5).config.triggers[0];
    if (t?.rule !== 'cv') throw new Error('flow');
    return [e, t.omax];
  };
  // no onsets at bpm 0: under [1, 2] is calm, over [-2, -1] busy
  expect(omax([1, 2])).toEqual([0, 0.8]);
  expect(omax([-2, -1])).toEqual([1, 1]);
});

it('α moves the shares', () => {
  const a = teeth();
  const rest = (alpha: number) => {
    const { config } = autofit(a, table({ glow: glow() }), alpha);
    const t = config.triggers.find((x) => x.output === 'glow');
    if (t?.rule !== 'cv') throw new Error('glow');
    return share(cvCurve(a, config, 'glow'), t.omin, 0.02);
  };
  expect(rest(0)).toBeGreaterThan(rest(1) + 0.1);
});

it('flash with a 15 s gap stays under 8/min on a clipped source', () => {
  const frames = 30000;
  const r = createRandom(11);
  const high = Float32Array.from({ length: frames }, () => 0.8 * r());
  for (let k = 0; k < 200; k++) high.fill(1, k * 150, k * 150 + 3);
  const a = an({ high }, frames);
  const { config, report } = autofit(
    a,
    gates({ flash: { ...flash, sources: ['high'] } }),
    0,
  );
  expect(report[0].source).toBe('high');
  // only the clipped runs fire this rarely
  expect(report[0].knobs).toMatch(/^thr 0\.9\d pinned$/);
  expect(report[0].ok).toBe(false);
  expect(
    (compile(a, config).gates.flash?.length ?? 0) / 10,
  ).toBeLessThanOrEqual(8);
});

// five lively sources with distinct periods, one per CV
const lively = () =>
  an(
    {
      loud: saw(23, 6000),
      low: saw(17, 6000),
      mid: saw(29, 6000),
      high: saw(41, 6000),
      bright: saw(37, 6000),
      flux: saw(53, 6000),
    },
    6000,
  );

// a copy of the table, so the budget tests do not move when it is retuned
const BUDGET: Characters = {
  maxR: 0.85,
  tie: 0.05,
  energy: { onsets: [120, 200], bpm: [80, 140] },
  busy: [2.7, 3],
  cv: {
    swell: {
      sources: ['low', 'loud', 'mid'],
      out: [
        [0, 0.6],
        [0, 1],
      ],
      rest: [0.4, 0.6],
      peak: [0.03, 0.1],
      perMin: [20, 90],
      rise: [0.05, 0.01],
      fall: [0.5, 0.15],
      min: 0.15,
    },
    glow: {
      sources: ['loud', 'mid', 'low'],
      out: [
        [0, 0.5],
        [0, 0.8],
      ],
      rest: [0.3, 0.5],
      peak: [0.02, 0.08],
      perMin: [1, 6],
      rise: [0.6, 0.2],
      fall: [3, 1],
      min: 0.1,
      avoid: ['swell'],
    },
    flow: {
      sources: ['mid', 'loud', 'bright'],
      out: [
        [0.3, 0.8],
        [0.15, 1],
      ],
      rest: [0.2, 0.4],
      peak: [0.05, 0.15],
      perMin: [1, 8],
      rise: [1.5, 0.3],
      fall: [3, 0.6],
      min: 0.1,
    },
    hue: {
      sources: ['bright', 'high', 'mid'],
      out: [
        [0.2, 0.8],
        [0, 1],
      ],
      rest: [0.05, 0.15],
      peak: [0.05, 0.15],
      perMin: [0.2, 2],
      rise: [4, 1],
      fall: [4, 1],
      min: 0.1,
    },
    cluster: {
      sources: ['flux', 'high', 'mid'],
      out: [
        [0.5, 0.75],
        [0.5, 0.9],
      ],
      rest: [0.3, 0.5],
      peak: [0.01, 0.04],
      perMin: [0.3, 2],
      rise: [3, 1],
      fall: [8, 3],
      min: 0.1,
      avoid: ['swell', 'glow'],
    },
  },
  gate: {
    burst: {
      sources: ['beats', 'onsets'],
      bars: [8, 32],
      perMin: [1, 6],
      gap: [2, 2],
      offset: 'none',
    },
    pulse: {
      sources: ['beats', 'onsets'],
      bars: [0.25, 1],
      perMin: [20, 70],
      gap: [0.25, 0.25],
      offset: 'random',
    },
    flash: {
      sources: ['high', 'flux', 'onsets'],
      perMin: [3, 6],
      gap: [15, 8],
    },
  },
};

it('the budget calms a busy track', () => {
  const { track } = autofit(lively(), BUDGET);
  expect(track.busy).toBeLessThan(autofit(lively(), BUDGET, 1).track.busy);
  expect(track.activity).toBeLessThan(1);
});

it('the budget wakes a still track', () => {
  const a = lively();
  const busy = autofit(a, BUDGET).track.activity;
  const still = autofit(a, { ...BUDGET, busy: [3, 4] }).track;
  expect(still.activity).toBeGreaterThan(busy);
});

it('the budget bisects to a range between the ends', () => {
  // busy at α 0.5 is about 3.30, so the search must step up past it and back down
  const { track } = autofit(lively(), { ...BUDGET, busy: [3.35, 3.38] });
  expect(track.activity).toBeGreaterThan(0.5);
  expect(track.activity).toBeLessThan(0.75);
  expect(track.busy).toBeGreaterThanOrEqual(3.35);
  expect(track.busy).toBeLessThanOrEqual(3.38);
});

it('out of reach pins α', () => {
  const flat = autofit(an({}, 3000), BUDGET).track;
  expect(flat.activity).toBe(1);
  expect(flat.busy).toBe(0);
  expect(autofit(lively(), { ...BUDGET, busy: [0, 0.1] }).track.activity).toBe(
    0,
  );
});

it('a busy range that α 0 already meets stops there', () => {
  const zero = autofit(lively(), BUDGET, 0).track;
  const { track } = autofit(lively(), {
    ...BUDGET,
    busy: [zero.busy - 0.01, zero.busy + 0.01],
  });
  expect(track.activity).toBe(0);
  expect(track.busy).toBe(zero.busy);
});

it('a gate that misses after the link falls back to its runner-up', () => {
  // dense spikes at 0.50045 and sparse ones at 0.5008: the fitted threshold sits
  // between them and rounds to 0.500, under the dense ones
  const high = Float32Array.from({ length: LONG }, (_, i) =>
    i % 650 === 0 ? 0.5008 : i % 50 === 0 ? 0.50045 : 0,
  );
  // flux fires too often under 0.2006 and lands above it
  const flux = Float32Array.from({ length: LONG }, (_, i) =>
    i % 650 === 0 ? 0.6 : i % 50 === 0 ? 0.2006 : 0,
  );
  const a = an({ high, flux }, LONG);
  const only = autofit(a, gates({ flash: { ...flash, sources: ['high'] } }), 1)
    .report[0];
  expect(only.ok).toBe(false);
  const { config, report } = autofit(
    a,
    gates({ flash: { ...flash, sources: ['high', 'flux'] } }),
    1,
  );
  expect(gateOf(config, 'flash')?.source).toBe('flux');
  expect(report[0].source).toBe('flux');
  expect(report[0].runnerUp).toBe('high');
  expect(report[0].runnerUpScore).toBe(only.score);
  expect(report[0].ok).toBe(true);
});

it('a window is never narrower than its min', () => {
  const g = glow();
  for (const alpha of [0, 1]) {
    const { config } = autofit(
      an({ loud: saw(10) }),
      table({ glow: g }),
      alpha,
    );
    const [lo, hi] = config.windows.loud ?? [0, 0];
    expect(hi - lo).toBeGreaterThanOrEqual(g.min - 1e-9);
  }
});

it('an unpinned source that lands beats a pinned one', () => {
  const frames = 30000;
  const r = createRandom(11);
  const high = Float32Array.from({ length: frames }, () => 0.8 * r());
  for (let k = 0; k < 200; k++) high.fill(1, k * 150, k * 150 + 3);
  // one unclipped spike every 15.5 s: about 3.9/min through the 15 s gap
  const flux = Float32Array.from({ length: frames }, (_, i) =>
    i % 775 === 0 ? 0.5004 : 0,
  );
  const { config, report } = autofit(
    an({ high, flux }, frames),
    gates({ flash: { ...flash, sources: ['high', 'flux'] } }),
    0,
  );
  expect(gateOf(config, 'flash')?.source).toBe('flux');
  expect(report[0].runnerUp).toBe('high');
  expect(report[0].ok).toBe(true);
});

it('a curve wiggling at mid counts one crossing', () => {
  const y = Float32Array.from({ length: 3000 }, (_, i) =>
    i < 100 ? 0 : 0.5 + 0.02 * Math.sin(i),
  );
  expect(measure(y, [0, 1], 1).perMin).toBe(1);
});

// 12 s silence, then 0.8 with a 3 s burst to 1 at the end of each 30 s
const plateau = (t: number) => {
  const x = t % 30;
  return x < 12 ? 0 : x > 26 && x < 29 ? 1 : 0.8 + 0.05 * Math.sin(t * 3);
};

it('a window rises past its seed to reach rest', () => {
  const a = an({ loud: wave(plateau, 6000) }, 6000);
  const { report } = autofit(a, table({ glow: glow() }), 0.5);
  expect(report[0].measured).toMatch(/^rest (5[5-9]|6[0-5])%/);
  expect(report[0].ok).toBe(true);
});

it('a CV that never crosses mid is left unconnected', () => {
  // the plateau without its burst: rest needs a window the curve never reaches the middle of
  const loud = wave(
    (t) => (t % 30 < 12 ? 0 : 0.8 + 0.05 * Math.sin(t * 3)),
    6000,
  );
  const { config, report } = autofit(
    an({ loud }, 6000),
    table({ glow: glow({ sources: ['loud'] }) }),
    0.5,
  );
  expect(report[0].source).toBeNull();
  expect(config.triggers).toEqual([]);
});

it('the shape is refitted on the fitted window', () => {
  const r = createRandom(5);
  // a beat every half second, quiet every other 15 s
  const loud = Float32Array.from(
    { length: 6000 },
    (_, i) =>
      (i % 25 === 0 ? 0.9 : 0.3 + 0.1 * r()) * ((i * dt) % 30 < 15 ? 1 : 0.2),
  );
  const flow = {
    ...(CHARACTERS.cv.flow as CvChar),
    sources: ['loud' as const],
  };
  const { report } = autofit(an({ loud }, 6000), table({ flow }), 0.5);
  expect(report[0].source).toBe('loud');
  const perMin = Number(report[0].measured.match(/([\d.]+)\/min/)?.[1]);
  expect(perMin).toBeGreaterThanOrEqual(flow.perMin[0]);
  expect(perMin).toBeLessThanOrEqual(flow.perMin[1]);
});

it('a threshold pinned at 0 is pinned', () => {
  // a square wave every 6.5 s: through the 15 s gap every third rise fires, 3.1/min at any threshold
  const high = wave((t) => (t % 6.5 < 3.25 ? 0.6 : 0), 30000);
  const { report } = autofit(
    an({ high }, 30000),
    gates({ flash: { ...flash, sources: ['high'] } }),
    0,
  );
  expect(report[0].source).toBe('high');
  expect(report[0].knobs).toMatch(/^thr 0\.0\d pinned$/);
  expect(report[0].ok).toBe(false);
});

it('density follows a slow loudness wave and stays out of the busy budget', () => {
  // a 60 s rise and fall over four minutes: song sections, not beats
  const frames = 12000;
  const a = an(
    { loud: wave((t) => 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 60), frames) },
    frames,
  );
  const { config, track } = autofit(
    a,
    table({ density: CHARACTERS.cv.density as CvChar }),
  );
  expect(config.triggers.find((t) => t.output === 'density')).toMatchObject({
    source: 'loud',
    rule: 'cv',
  });
  expect(track.busy).toBe(0);
});

it('density shares a source another CV took, keeping its window', () => {
  const frames = 12000;
  // slow 60 s sections with a fast 0.5 s wobble on top: swell takes it first
  const loud = wave(
    (t) =>
      0.35 -
      0.3 * Math.cos((2 * Math.PI * t) / 60) +
      0.15 * Math.sin(4 * Math.PI * t),
    frames,
  );
  const { config } = autofit(
    an({ loud }, frames),
    table({
      swell: { ...(CHARACTERS.cv.swell as CvChar), sources: ['loud'] },
      density: CHARACTERS.cv.density as CvChar,
    }),
  );
  const outs = config.triggers
    .filter((t) => t.source === 'loud')
    .map((t) => t.output);
  expect(outs).toEqual(['swell', 'density']);
  expect(Object.keys(config.windows)).toEqual(['loud']);
});
