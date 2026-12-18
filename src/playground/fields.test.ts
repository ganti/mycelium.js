import { describe, expect, it, vi } from 'vitest';
import {
  clickToFocus,
  decodeHash,
  encodeHash,
  FIELDS,
  flipY,
  needsRecreate,
  overriddenBy,
  pickerColor,
  themeLabel,
  tierFor,
  toModulate,
  toOptions,
  toward,
  undone,
  type Values,
  zoomAt,
} from './fields';
import { BASE, EXTRA } from './themes';

const exp = Object.keys(EXTRA)[0];

describe('toOptions', () => {
  it('passes inward and random targets; inward heads for the centre', () => {
    const v = { seed: 1, grows: 'inward', targets: 'random' };
    expect(decodeHash(encodeHash(v))).toEqual(v);
    expect(toOptions(v)).toMatchObject({ grows: 'inward', targets: 'random' });
    expect(toOptions({ seed: 1, grows: 'inward' }).growTo).toEqual([0.5, 0.5]);
    expect(toward({ seed: 1, grows: 'inward' })).toEqual([0.5, 0.5]);
    expect(toward({ seed: 1 })).toEqual([0.5, 0]);
    expect(
      toOptions({ seed: 1, grows: 'inward', growTo: [1, 0] }).growTo,
    ).toEqual([1, 0]);
  });
  it('passes the playground defaults for unset fields, nothing for auto fields', () => {
    expect(toOptions({ seed: 7 })).toEqual({
      seed: 7,
      theme: 'cyan',
      colors: { background: BASE.cyan.background },
      backgroundPattern: 'glow',
      backgroundMotion: 5,
      fps: 40,
      growFrom: [0.5, 0.5],
      growTo: [0.5, 0],
      spread: 1,
      tips: 5,
      scale: 1,
      growth: 0.1,
      branching: 0.3,
      joins: 0.5,
      renewal: 0,
      density: 0.7,
      drift: false,
      autoBursts: false,
      instantBranches: false,
      instantNuclei: false,
      zoom: 1,
      zoomFocus: [0.5, 0.5],
    });
    expect(toOptions({ seed: 1 })).not.toHaveProperty('grows');
    expect(toOptions({ seed: 1 })).not.toHaveProperty('targets');
    expect(
      toOptions({ seed: 7, drift: 1, autoBursts: 1, instantBranches: 1 }),
    ).toMatchObject({
      drift: true,
      autoBursts: true,
      instantBranches: true,
    });
  });
  it('keeps a set theme and set colors', () => {
    const o = toOptions({ seed: 7, theme: 'green', 'colors.tip': '#ffffff' });
    expect(o.theme).toBe('green');
    expect(o.colors).toEqual({
      tip: '#ffffff',
      background: BASE.green.background,
    });
  });
  it('names an extra theme and writes its five colors, set ones on top', () => {
    const o = toOptions({ seed: 7, theme: exp });
    expect(o.theme).toBe(exp);
    expect(o.colors).toEqual(EXTRA[exp]);
    const p = toOptions({ seed: 7, theme: exp, 'colors.join': '#123456' });
    expect(p.colors).toEqual({ ...EXTRA[exp], join: '#123456' });
  });
  it('the background: the theme ground or the set colors; one is plain, none transparent', () => {
    const bg = (x: Values) => toOptions({ seed: 7, ...x }).colors?.background;
    expect(bg({ theme: exp })).toEqual(EXTRA[exp].background);
    expect(bg({ 'colors.background': '#111111,#222222' })).toEqual([
      '#111111',
      '#222222',
    ]);
    expect(bg({ 'colors.background': '#333333' })).toEqual(['#333333']);
    expect(bg({ 'colors.background': 'transparent' })).toEqual(['transparent']);
    expect(
      toOptions({ seed: 7, backgroundPattern: 'lamp' }).backgroundPattern,
    ).toBe('lamp');
    expect(toOptions({ seed: 7 }).backgroundPattern).toBe('glow');
  });
  it('reads a background list of 1–4 colors from the link', () => {
    const d = (s: string) =>
      decodeHash(`seed=1&colors.background=${encodeURIComponent(s)}`)[
        'colors.background'
      ];
    expect(d('#111111')).toBe('#111111');
    expect(d('#111111,#222222,#333333,#444444')).toBe(
      '#111111,#222222,#333333,#444444',
    );
    expect(d('#111111,#222222,#333333,#444444,#555555')).toBeUndefined();
    expect(d('#111111,red')).toBeUndefined();
    expect(d('transparent')).toBe('transparent');
    const v: Values = { seed: 1, 'colors.background': '#111111,#222222' };
    expect(decodeHash(encodeHash(v))).toEqual(v);
  });
  it('passes positions and numbers unchanged', () => {
    const o = toOptions({
      seed: 7,
      growFrom: [0.2, 0.9],
      growTo: [0.1, 0.3],
      zoomFocus: [0.3, 0.6],
      spread: 0.4,
      tipSpeed: 80,
    });
    expect(o.growFrom).toEqual([0.2, 0.9]);
    expect(o.growTo).toEqual([0.1, 0.3]);
    expect(o.zoomFocus).toEqual([0.3, 0.6]);
    expect(o.spread).toBe(0.4);
    expect(o.tipSpeed).toBe(80);
  });
});

describe('modulation fields', () => {
  it('toModulate holds unset CVs at their defaults: flow 0.15, hue 0.5, the rest 0', () => {
    expect(toModulate({ seed: 1, 'mod.glow': 0.7 })).toEqual({
      flow: 0.15,
      glow: 0.7,
      hue: 0.5,
      swell: 0,
      cluster: 0,
    });
  });
  it('with drift on, toModulate releases the unset CVs to wander', () => {
    expect(toModulate({ seed: 1, drift: 1, 'mod.flow': 0.7 })).toEqual({
      flow: 0.7,
      glow: null,
      hue: null,
      swell: null,
      cluster: null,
    });
  });
  it('toOptions turns drift into a boolean and skips the CVs', () => {
    const o = toOptions({ seed: 1, drift: 0, 'mod.flow': 0.7 });
    expect(o.drift).toBe(false);
    expect(o.autoBursts).toBe(false);
    expect(toOptions({ seed: 1, autoBursts: 1 }).autoBursts).toBe(true);
    expect(o).not.toHaveProperty('mod.flow');
  });
  it('setting or unsetting a CV or drift never recreates', () => {
    expect(
      needsRecreate(['mod.glow'], { seed: 1, 'mod.glow': 0.2 }, { seed: 1 }),
    ).toBe(false);
    expect(
      needsRecreate(['autoBursts'], { seed: 1 }, { seed: 1, autoBursts: 0 }),
    ).toBe(false);
    expect(needsRecreate(['drift'], { seed: 1 }, { seed: 1, drift: 0 })).toBe(
      false,
    );
  });
});

describe('hash', () => {
  it('hash keeps pinned CVs and drift=0 only', () => {
    const v = { seed: 5, 'mod.flow': 0.7, drift: 0 };
    const h = encodeHash(v);
    expect(h).toContain('mod.flow=0.7');
    expect(h).toContain('drift=0');
    expect(h).not.toMatch(/mod\.(glow|hue|swell|cluster)/);
    expect(decodeHash(h)).toEqual(v);
  });
  it('round-trips', () => {
    const v = {
      seed: 48213,
      theme: exp,
      branching: 0.6,
      growFrom: [0.5, 1] as [number, number],
      zoom: 2,
      zoomFocus: [0.3, 0.6] as [number, number],
      'colors.join': '#ff8800',
    };
    const h = encodeHash(v);
    expect(decodeHash(h)).toEqual(v);
    expect(h).toContain('seed=48213');
    expect(h).toMatch(/growFrom=0\.5(%2C|,)1/);
    expect(h).toContain('colors.join=%23ff8800');
  });
  it('rounds to 3 decimals', () => {
    expect(encodeHash({ seed: 1, growth: 0.07000000000000006 })).toContain(
      'growth=0.07',
    );
  });
  it('drops bad input and clamps', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = decodeHash('from=abc&zoom=99&theme=gone&bogus=1&seed=');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    expect(v).not.toHaveProperty('growFrom');
    expect(v).not.toHaveProperty('theme');
    expect(v).not.toHaveProperty('bogus');
    expect(v.zoom).toBe(8);
    expect(Number.isInteger(v.seed)).toBe(true);
    expect(v.seed as number).toBeGreaterThanOrEqual(0);
    expect(v.seed as number).toBeLessThan(2 ** 32);
    expect(() => decodeHash('%E0%A4%A')).not.toThrow();
  });
});

describe('overriddenBy', () => {
  it('lists set overriding fields', () => {
    expect(overriddenBy('growth', { seed: 1, tipSpeed: 80 })).toEqual([
      'tipSpeed',
    ]);
    expect(overriddenBy('branching', { seed: 1, branchAngle: 40 })).toEqual([
      'branchAngle',
    ]);
    expect(overriddenBy('growth', { seed: 1 })).toEqual([]);
    expect(overriddenBy('branching', { seed: 1 })).toEqual([]);
  });
});

describe('pickerColor', () => {
  it('shows the color in use', () => {
    expect(pickerColor('colors.nucleus', { seed: 1, theme: 'green' })).toBe(
      '#2eaf11',
    );
    expect(
      pickerColor('colors.nucleus', { seed: 1, 'colors.nucleus': '#abcdef' }),
    ).toBe('#abcdef');
    expect(pickerColor('colors.tip', { seed: 1, theme: exp })).toBe(
      EXTRA[exp].tip,
    );
  });
});

describe('needsRecreate', () => {
  it('recreates for regrow fields and unset auto fields', () => {
    expect(
      needsRecreate(['spread'], { seed: 1 }, { seed: 1, spread: 0.5 }),
    ).toBe(true);
    expect(
      needsRecreate(
        ['spread'],
        { seed: 1, spread: 0.5 },
        { seed: 1, spread: 0.5 },
      ),
    ).toBe(true);
    expect(
      needsRecreate(['growth'], { seed: 1 }, { seed: 1, growth: 0.7 }),
    ).toBe(false);
    expect(
      needsRecreate(['tipSpeed'], { seed: 1, tipSpeed: 80 }, { seed: 1 }),
    ).toBe(true);
    expect(
      needsRecreate(['growth'], { seed: 1, growth: 0.7 }, { seed: 1 }),
    ).toBe(false);
  });
});

describe('view helpers', () => {
  it('zoomAt keeps the point under the cursor', () => {
    for (const [px, z, f, nz] of [
      [30, 1, 0.5, 2],
      [80, 2, 0.6, 3.5],
      [10, 4, 0.2, 8],
    ]) {
      const w = clickToFocus(px, 100, z, f);
      expect(clickToFocus(px, 100, nz, zoomAt(px, 100, z, f, nz))).toBeCloseTo(
        w,
      );
    }
    // setView: screen = size/2 - clamp(f*size, size/2z, size - size/2z)*z + w*size*z
    const screen = (w: number, z: number, f: number) =>
      50 - Math.min(100 - 50 / z, Math.max(50 / z, f * 100)) * z + w * 100 * z;
    const w = clickToFocus(70, 100, 2, 0.6);
    expect(screen(w, 2, 0.6)).toBeCloseTo(70);
    expect(screen(w, 5, zoomAt(70, 100, 2, 0.6, 5))).toBeCloseTo(70);
    expect(zoomAt(0, 100, 1, 0.5, 2)).toBeCloseTo(0.25); // clamped at the edge
    expect(zoomAt(20, 100, 3, 0.4, 1)).toBe(0.5); // back at 1x
  });
  it('clickToFocus inverts the view', () => {
    expect(clickToFocus(30, 100, 1, 0.5)).toBeCloseTo(0.3);
    expect(clickToFocus(50, 100, 2, 0.5)).toBeCloseTo(0.5);
    expect(clickToFocus(0, 100, 2, 0.5)).toBeCloseTo(0.25);
    expect(clickToFocus(0, 100, 2, 0)).toBeCloseTo(0);
  });
  it('flipY', () => {
    expect(flipY(0.93)).toBe(0.07);
    expect(flipY(1)).toBe(0);
  });
});

describe('music keys', () => {
  it('music, daw and daw.* keys survive decode, encode', () => {
    const h = 'seed=3&music=1&daw=1&daw.track=a%2Cb&daw.xo=150%2C2000';
    const v = decodeHash(h);
    expect(v['daw.track']).toBe('a,b');
    const p = new URLSearchParams(encodeHash(v));
    for (const [k, x] of new URLSearchParams(h)) expect(p.get(k)).toBe(x);
  });

  it('drops other values, long values and hostile names safely', () => {
    const v = decodeHash(
      `seed=1&music=2&daw=yes&daw.big=${'x'.repeat(5000)}&daw.__proto__=1&daw.constructor=2`,
    );
    expect(v.music).toBeUndefined();
    expect(v.daw).toBeUndefined();
    expect(v['daw.big']).toBeUndefined();
    expect(v['daw.constructor']).toBe('2');
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
    expect(() => encodeHash(v)).not.toThrow();
  });

  it('an old link without music keys encodes exactly as before', () => {
    expect(encodeHash(decodeHash('seed=5&mod.flow=0.5'))).toBe(
      'seed=5&mod.flow=0.5',
    );
  });

  it('toModulate leaves driven CVs out', () => {
    const o = toModulate(
      { seed: 1, 'mod.flow': 0.7 },
      new Set(['flow', 'hue']),
    );
    expect('flow' in o).toBe(false);
    expect('hue' in o).toBe(false);
    expect(o.glow).toBe(0);
  });
});

describe('sidebar F field table', () => {
  const by = (k: string) => FIELDS.find((f) => f.key === k);
  it('tierFor names the lowest level that shows every set value', () => {
    expect(tierFor({})).toBe(0);
    expect(tierFor({ seed: 1 })).toBe(0); // the seed is always there
    expect(tierFor({ tipSpeed: 80 })).toBe(2);
    expect(tierFor({ joins: 0.2, zoom: 2 })).toBe(1);
    // the background sits in the Colors palette, from Advanced
    expect(tierFor({ 'colors.background': '#ffffff' })).toBe(1);
    expect(tierFor({ backgroundPattern: 'plain' })).toBe(1);
  });
  it('relabels the clashing names', () => {
    expect(by('joins')?.label).toBe('Joins');
    expect(by('growth')?.label).toBe('Growth speed');
    expect(by('colors.join')?.label).toBe('Join color');
    expect(by('colors.hypha')?.label).toBe('Thread color');
  });
  it('orders Growth in sections', () => {
    expect(
      FIELDS.filter((f) => f.group === 'shape').map((f) => [f.key, f.section]),
    ).toEqual([
      ['growFrom', 'Shape'],
      ['growTo', 'Shape'],
      ['spread', 'Shape'],
      ['grows', 'Shape'],
      ['targets', 'Shape'],
      ['tips', 'Shape'],
      ['instantBranches', 'Speed'],
      ['instantNuclei', 'Speed'],
      ['growth', 'Speed'],
      ['tipSpeed', 'Speed'],
      ['branching', 'Branches'],
      ['branchSpacing', 'Branches'],
      ['branchAngle', 'Branches'],
      ['joins', 'Branches'],
      ['renewal', 'Branches'],
      ['seed', 'Seed & scale'],
      ['scale', 'Seed & scale'],
    ]);
  });
  it('moves Density to Modulation and sets the new tiers', () => {
    expect(by('density')?.group).toBe('modulation');
    expect(['seed', 'spread', 'tips'].map((k) => by(k)?.tier)).toEqual([
      0, 0, 0,
    ]);
  });
  it('shows cyan as Classic', () => {
    expect(themeLabel('cyan')).toBe('Classic');
    expect(themeLabel('exp_neon_moss')).toBe('Exp neon moss');
  });
  it('help texts spell center and none promises Drift, which has no row', () => {
    for (const f of FIELDS) expect(f.help).not.toMatch(/centre/);
    for (const f of FIELDS.filter((f) => f.key !== 'drift'))
      expect(f.help).not.toMatch(/Drift/);
  });
});

describe('undone', () => {
  it('brings the settings back but keeps the seed and music keys of now', () => {
    const before = {
      seed: 1,
      growth: 0.2,
      'colors.tip': '#ffffff',
      zoom: 2,
      daw: '1',
      'daw.v': 'a',
    };
    const now = { seed: 5, 'daw.v': 'b', music: '1' };
    expect(undone(before, now)).toEqual({
      seed: 5,
      'daw.v': 'b',
      music: '1',
      growth: 0.2,
      'colors.tip': '#ffffff',
      zoom: 2,
    });
  });
});
