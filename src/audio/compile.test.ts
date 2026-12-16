import { expect, it } from 'vitest';
import type { Analysis } from './analyze';
import { compile } from './compile';
import type { MusicConfig, Trigger } from './config';

const dt = 0.02;
function an(over: Partial<Analysis> = {}): Analysis {
  const frames = 500;
  const z = () => new Float32Array(frames);
  return {
    dt,
    frames,
    beats: Float64Array.from({ length: 20 }, (_, i) => i * 0.5),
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
const cfg = (...triggers: Trigger[]): MusicConfig => ({
  v: 2,
  crossover: [150, 2000],
  windows: {},
  triggers,
});
const win = (
  windows: MusicConfig['windows'],
  ...triggers: Trigger[]
): MusicConfig => ({ ...cfg(...triggers), windows });
const cv = (o: Partial<Extract<Trigger, { rule: 'cv' }>> = {}): Trigger => ({
  source: 'loud',
  rule: 'cv',
  output: 'flow',
  att: 0.1,
  rel: 0.1,
  omin: 0,
  omax: 1,
  ...o,
});

it('every 4 with offset 1 picks beats 1, 5, 9', () => {
  const p = compile(
    an(),
    cfg({
      source: 'beats',
      rule: 'every',
      output: 'burst',
      every: 4,
      offset: 1,
    }),
  );
  expect(Array.from(p.gates.burst ?? [])).toEqual([0.5, 2.5, 4.5, 6.5, 8.5]);
});

it('onset respects threshold and gap', () => {
  const a = an({
    onsets: Float64Array.from([1, 1.1, 2, 3]),
    onsetStrength: Float64Array.from([0.9, 0.9, 0.2, 0.8]),
  });
  const p = compile(
    a,
    cfg({
      source: 'onsets',
      rule: 'onset',
      output: 'pulse',
      thr: 0.5,
      gap: 0.5,
    }),
  );
  expect(Array.from(p.gates.pulse ?? [])).toEqual([1, 3]);
});

it('cross fires on upward crossings only, gap respected', () => {
  const loud = new Float32Array(500);
  for (const i of [10, 11, 12]) loud[i] = 1; // one crossing at 10
  for (const i of [14, 15]) loud[i] = 1; // 14 is within the gap
  for (const i of [100, 101]) loud[i] = 1;
  const p = compile(
    an({ loud }),
    cfg({ source: 'loud', rule: 'cross', output: 'flash', thr: 0.5, gap: 0.3 }),
  );
  const h = Array.from(p.gates.flash ?? []);
  expect(h).toHaveLength(2);
  expect(h[0]).toBeCloseTo(0.2);
  expect(h[1]).toBeCloseTo(2);
});

it('cv follower: in range, attack and release time constants, out range and inversion', () => {
  const loud = new Float32Array(500).fill(0.5);
  for (let i = 0; i < 250; i++) loud[i] = 1;
  const p = compile(an({ loud }), cfg(cv({ att: 0.2, rel: 0.2 })));
  const c = p.cvs.flow as Float32Array;
  expect(c[9]).toBeCloseTo(1 - Math.exp(-1), 1); // after 10 frames = 1 att
  expect(c[249]).toBeGreaterThan(0.98);
  // release toward 0.5 from 1: after one rel, 0.5 + 0.5/e
  expect(c[260]).toBeCloseTo(0.5 + 0.5 * Math.exp(-1), 1);
  // range mapping: x = (0.5-0.25)/0.5 = 0.5
  const q = compile(
    an({ loud: new Float32Array(500).fill(0.5) }),
    win({ loud: [0.25, 0.75] }, cv()),
  );
  expect(q.results[0].input?.[0]).toBeCloseTo(0.5);
  // inversion: omin 1, omax 0 maps x = 1 to 0
  const r = compile(
    an({ loud: new Float32Array(500).fill(1) }),
    cfg(cv({ omin: 1, omax: 0 })),
  );
  expect(r.results[0].input?.[0]).toBeCloseTo(0);
  expect(r.cvs.flow?.[499]).toBeLessThan(0.01);
});

it('two triggers on one output combine (max for CV, union for gates)', () => {
  const loud = new Float32Array(500).fill(0.2);
  const low = new Float32Array(500).fill(0.8);
  const p = compile(
    an({ loud, low }),
    cfg(
      cv({ att: 0.005, rel: 0.005 }),
      cv({ source: 'low', att: 0.005, rel: 0.005 }),
      { source: 'beats', rule: 'every', output: 'burst', every: 4, offset: 0 },
      { source: 'beats', rule: 'every', output: 'burst', every: 4, offset: 1 },
    ),
  );
  expect(p.cvs.flow?.[499]).toBeCloseTo(0.8);
  expect(Array.from(p.gates.burst ?? []).slice(0, 4)).toEqual([0, 0.5, 2, 2.5]);
});

function windowed() {
  const loud = new Float32Array(500);
  for (const i of [10, 11, 12]) loud[i] = 0.55;
  for (const i of [100, 101]) loud[i] = 0.45;
  for (const i of [200, 201]) loud[i] = 0.9;
  return an({
    loud,
    onsets: Float64Array.from([1, 2]),
    onsetStrength: Float64Array.from([0.9, 0.6]),
  });
}
const triggers: Trigger[] = [
  { source: 'loud', rule: 'cross', output: 'flash', thr: 0.75, gap: 0.1 },
  { source: 'onsets', rule: 'onset', output: 'pulse', thr: 0.5, gap: 0.1 },
  cv(),
];

it('a window maps cross thresholds, onset strength and cv input', () => {
  const p = compile(
    windowed(),
    win({ loud: [0.2, 0.6], onsets: [0.5, 1] }, ...triggers),
  );
  // thr 0.75 in [0.2, 0.6] is raw 0.5: 0.55 and 0.9 cross, 0.45 does not
  const flash = Array.from(p.gates.flash ?? []);
  expect(flash).toHaveLength(2);
  expect(flash[0]).toBeCloseTo(0.2);
  expect(flash[1]).toBeCloseTo(4);
  // strength 0.9 -> 0.8 passes 0.5, 0.6 -> 0.2 does not
  expect(Array.from(p.gates.pulse ?? [])).toEqual([1]);
  const input = p.results[2].input as Float32Array;
  expect(input[0]).toBe(0);
  expect(input[10]).toBeCloseTo(0.875);
  expect(input[100]).toBeCloseTo(0.625);
  expect(input[200]).toBe(1);
});

it('a [0, 1] window gives exactly the raw-signal results', () => {
  const a = windowed();
  const raw = compile(a, cfg(...triggers));
  expect(
    compile(a, win({ loud: [0, 1], onsets: [0, 1] }, ...triggers)),
  ).toEqual(raw);
  // raw: only 0.9 crosses 0.75; both onsets pass 0.5
  expect(raw.gates.flash).toEqual(Float32Array.from([4]));
  expect(Array.from(raw.gates.pulse ?? [])).toEqual([1, 2]);
  expect(raw.results[2].input?.[10]).toBeCloseTo(0.55);
});

it('the windowed follower matches the v1 per-trigger mapping bit for bit', () => {
  const loud = Float32Array.from({ length: 500 }, (_, i) => (i % 37) / 41);
  const p = compile(
    an({ loud }),
    win({ loud: [0.2, 0.6] }, cv({ omin: 0.1, omax: 0.7 })),
  );
  const ka = 1 - Math.exp(-dt / 0.1);
  let y = 0;
  const want = Array.from(loud, (s) => {
    const x = Math.max(0, Math.min(1, (s - 0.2) / 0.4));
    y += ka * (x - y);
    return Math.fround(0.1 + y * 0.6);
  });
  expect(Array.from(p.cvs.flow ?? [])).toEqual(want);
});

it('a config without windows compiles like [0,1]', () => {
  const c = { ...cfg(cv()) } as Partial<MusicConfig>;
  delete c.windows;
  expect(() => compile(an(), c as MusicConfig)).not.toThrow();
});

it('a window narrower than 0.01 spans 0.01', () => {
  const loud = new Float32Array(500);
  loud[10] = 0.505;
  const p = compile(an({ loud }), win({ loud: [0.5, 0.5] }, cv()));
  expect(p.results[0].input?.[10]).toBeCloseTo(0.5);
});
