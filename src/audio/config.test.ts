import { describe, expect, it } from 'vitest';
import {
  connectedCvs,
  DEFAULT_CONFIG,
  fromHash,
  MAX_PER_OUTPUT,
  normalizeConfig,
  toHash,
} from './config';

const link = (h: Record<string, string>) => fromHash((k) => h[k] ?? null);

describe('music config', () => {
  it('default config round-trips through the hash', () => {
    expect(link(toHash(DEFAULT_CONFIG))).toEqual(DEFAULT_CONFIG);
    expect(toHash(DEFAULT_CONFIG)['daw.xo']).toBe('150,2000');
  });

  it('an empty daw.dev means no triggers, a missing one the defaults', () => {
    expect(link({ 'daw.dev': '' }).triggers).toEqual([]);
    expect(link({}).triggers).toEqual(DEFAULT_CONFIG.triggers);
  });

  it('params are clamped and missing ones take the defaults', () => {
    const c = link({
      'daw.dev':
        'beats.every.burst.999,-3;onsets.onset.pulse;low.cv.swell.0.2,5,0,99,,0.5',
    });
    expect(c.triggers[0]).toMatchObject({ every: 128, offset: 0 });
    expect(
      link({ 'daw.dev': 'beats.every.burst.64,40' }).triggers[0],
    ).toMatchObject({ every: 64, offset: 40 });
    expect(c.triggers[1]).toMatchObject({ thr: 0.5, gap: 0.333 });
    expect(
      link({ 'daw.dev': 'high.cross.flash.0.9,12' }).triggers[0],
    ).toMatchObject({ gap: 12 });
    expect(
      link({ 'daw.dev': 'onsets.onset.flash.0.5,99' }).triggers[0],
    ).toMatchObject({ gap: 15 });
    expect(c.windows.low).toEqual([0.2, 1]);
    expect(c.triggers[2]).toMatchObject({
      att: 0.005,
      rel: 8,
      omin: 0,
      omax: 0.5,
    });
  });

  it('junk links decode to a valid config', () => {
    const c = link({
      'daw.dev':
        'x.y.z;beats.cv.glow.9;loud.cv.glow.;loud.cv.glow.;low.cv.glow.;flux.cross.flow.1',
      'daw.xo': '1e9,NaN',
    });
    expect(c.triggers.map((t) => t.output)).toEqual(['glow']);
    expect(c.crossover[0]).toBe(640);
    expect(c.crossover[1]).toBe(2000);
    const proto = link({
      'daw.dev':
        'beats.constructor.burst.1;x.__proto__.y;x.toString.y;__proto__.cv.glow.;loud.cv.constructor.1;loud.hasOwnProperty.flash.',
    });
    expect(proto.triggers).toEqual([]);
    expect(normalizeConfig(null)).toEqual(DEFAULT_CONFIG);
    expect(() =>
      normalizeConfig({ crossover: 5, triggers: [null, 3, { source: {} }] }),
    ).not.toThrow();
  });

  it('v2 round-trips windows, crossover and triggers', () => {
    const c = normalizeConfig({
      v: 2,
      windows: { loud: [0.2, 0.7], onsets: [0.1, 0.9] },
      triggers: [
        { source: 'onsets', rule: 'onset', output: 'pulse', thr: 0.4 },
        { source: 'loud', rule: 'cv', output: 'glow', att: 0.1 },
      ],
    });
    const h = toHash(c);
    expect(h['daw.v']).toBe('2');
    expect(h['daw.win']).toBe('onsets.0.1,0.9;loud.0.2,0.7');
    expect(link(h)).toEqual(c);
  });

  it('defaults carry the old windows and sound as before', () => {
    expect(DEFAULT_CONFIG.windows).toEqual({
      loud: [0.55, 0.85],
      low: [0.4, 0.95],
      bright: [0.3, 0.8],
    });
    expect(DEFAULT_CONFIG.triggers.some((t) => 'lo' in t)).toBe(false);
  });

  it('a v1 cross threshold above the window clamps to 0.99', () => {
    const c = normalizeConfig({
      triggers: [
        { source: 'loud', rule: 'cv', output: 'glow', lo: 0.55, hi: 0.85 },
        { source: 'loud', rule: 'cross', output: 'burst', thr: 0.9 },
      ],
    });
    expect(c.triggers[1]).toMatchObject({ thr: 0.99 });
  });

  it('a dropped v1 cv trigger does not set the window', () => {
    const c = normalizeConfig({
      triggers: [
        { source: 'loud', rule: 'cv', output: 'bogus', lo: 0.1, hi: 0.2 },
        { source: 'loud', rule: 'cv', output: 'glow', lo: 0.55, hi: 0.85 },
      ],
    });
    expect(c.windows.loud).toEqual([0.55, 0.85]);
  });

  it('a v2 link without daw.win has no windows', () => {
    const c = link({ 'daw.v': '2', 'daw.dev': 'loud.cv.glow.0.02,0.4,0,1' });
    expect(c.windows).toEqual({});
    expect(c.triggers[0]).toMatchObject({ att: 0.02, rel: 0.4 });
    expect(
      link({ 'daw.v': '2', 'daw.win': '', 'daw.dev': '' }).windows,
    ).toEqual({});
  });

  it('[0, 1] windows are not stored and write an empty daw.win', () => {
    const c = normalizeConfig({
      v: 2,
      windows: { loud: [0, 1] },
      triggers: [],
    });
    expect(c.windows).toEqual({});
    expect(toHash(c)['daw.win']).toBe('');
  });

  it('junk windows are clamped or dropped', () => {
    const c = link({
      'daw.v': '2',
      'daw.win': 'loud.0.9,0.2;foo.1,2;low.x,y;beats.0.1,0.5;__proto__.0,0.5',
      'daw.dev': '',
    });
    const [lo, hi] = c.windows.loud ?? [0, 1];
    expect(hi - lo).toBeGreaterThanOrEqual(0.01);
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(Object.keys(c.windows)).toEqual(['loud']);
    expect(() =>
      normalizeConfig({ v: 2, windows: 5, triggers: [] }),
    ).not.toThrow();
  });

  it('v1 default link loads to the v2 defaults', () => {
    const v1 =
      'beats.every.burst.4,0;onsets.onset.pulse.0.5,0.333;loud.cv.glow.0.55,0.85,0.02,0.4,0,1;low.cv.swell.0.4,0.95,0.01,0.25,0,1;bright.cv.hue.0.3,0.8,1,1,0,1';
    expect(link({ 'daw.dev': v1 })).toEqual(DEFAULT_CONFIG);
  });

  it('v1: the first CV trigger sets the window; a second one on the same source loses its own', () => {
    const c = link({
      'daw.dev':
        'loud.cv.glow.0.2,0.6,0.02,0.4,0,1;loud.cv.flow.0.5,0.9,0.02,0.4,0,1',
    });
    expect(c.windows).toEqual({ loud: [0.2, 0.6] });
    expect(c.triggers).toHaveLength(2);
  });

  it('v1: a first CV trigger at [0, 1] keeps the source unwindowed', () => {
    const c = link({
      'daw.dev':
        'loud.cv.glow.0,1,0.02,0.4,0,1;loud.cv.flow.0.5,0.9,0.02,0.4,0,1;loud.cross.burst.0.7,0.333',
    });
    expect(c.windows).toEqual({});
    expect((c.triggers[2] as { thr: number }).thr).toBe(0.7);
  });

  it('v1: a gate on a windowed source fires at the same raw level', () => {
    const c = link({
      'daw.dev':
        'loud.cv.glow.0.2,0.6,0.02,0.4,0,1;loud.cross.burst.0.5,0.333;mid.cross.flash.0.5,0.333',
    });
    expect((c.triggers[1] as { thr: number }).thr).toBeCloseTo(0.75);
    expect((c.triggers[2] as { thr: number }).thr).toBe(0.5);
  });

  it('a v1 object (no v) migrates too', () => {
    const c = normalizeConfig({
      triggers: [{ source: 'low', rule: 'cv', output: 'swell', lo: 0.1 }],
    });
    expect(c.v).toBe(2);
    expect(c.windows).toEqual({ low: [0.1, 0.8] });
    expect(c.triggers[0]).not.toHaveProperty('lo');
  });

  it('keeps at most three gate triggers per output', () => {
    const t = { source: 'loud', rule: 'cross', output: 'burst' };
    expect(
      normalizeConfig({ v: 2, triggers: [t, t, t, t] }).triggers,
    ).toHaveLength(3);
    expect(MAX_PER_OUTPUT).toEqual({ gate: 3, cv: 1 });
  });

  it('keeps only the first CV trigger per output', () => {
    const c = normalizeConfig({
      v: 2,
      triggers: [
        { source: 'loud', rule: 'cv', output: 'glow' },
        { source: 'low', rule: 'cv', output: 'glow' },
        { source: 'mid', rule: 'cv', output: 'flow' },
      ],
    });
    expect(c.triggers.map((t) => `${t.source}.${t.output}`)).toEqual([
      'loud.glow',
      'mid.flow',
    ]);
  });

  it('v1: two CV triggers on one output keep the first', () => {
    const c = link({
      'daw.dev':
        'loud.cv.glow.0.2,0.6,0.02,0.4,0,1;low.cv.glow.0.5,0.9,0.02,0.4,0,1',
    });
    expect(c.triggers).toHaveLength(1);
    expect(c.triggers[0].source).toBe('loud');
  });

  it('crossover keeps high at least 1.6 times low', () => {
    expect(link({ 'daw.xo': '600,800' }).crossover).toEqual([600, 960]);
  });

  it('connectedCvs lists only CV outputs with a trigger', () => {
    expect([...connectedCvs(DEFAULT_CONFIG)].sort()).toEqual([
      'glow',
      'hue',
      'swell',
    ]);
  });
});
