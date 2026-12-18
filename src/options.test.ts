import { describe, expect, it } from 'vitest';
import { applyLive, EXTRA_THEMES, LIVE_KEYS, resolveOptions } from './options';
import { createRandom } from './random';
import { createGrowth } from './sim/growth';
import { base } from './sim/test-utils';

describe('options', () => {
  it('builds 4 glow shades', () => {
    const glow = resolveOptions({}, 1).palette.glow;
    expect(glow).toHaveLength(4);
    expect(new Set(glow).size).toBe(4);
    for (const c of glow)
      expect(c).not.toMatch(/rgba|hsla|transparent|\/|#[0-9a-f]{8}\b/i);
  });

  it('applies defaults', () => {
    const o = resolveOptions(undefined, 42);
    expect(o).toMatchObject({
      seed: 42,
      from: [0.5, 1],
      to: [0.5, 0],
      spread: 0.35,
      tips: 5,
      growth: 0.5,
      fusion: 0.5,
      density: 0.5,
      fps: 30,
      drift: true,
      autoBursts: false,
      theme: 'cyan',
      scale: 1,
      branching: 0.35,
      branchAngle: 63.75,
      tipSpeed: 90,
    });
    expect(Math.abs(o.branchSpacing - 281)).toBeLessThan(3);
  });
  it('growth sets speed only', () => {
    expect(resolveOptions({ growth: 0 }, 1)).toMatchObject({
      tipSpeed: 30,
      branchAngle: 63.75,
    });
    expect(resolveOptions({ growth: 1 }, 1)).toMatchObject({
      tipSpeed: 150,
      branchAngle: 63.75,
    });
    expect(
      Math.abs(resolveOptions({ growth: 1 }, 1).branchSpacing - 281),
    ).toBeLessThan(3);
  });
  it('branching sets spacing and angle', () => {
    expect(resolveOptions({ branching: 0 }, 1)).toMatchObject({
      branchAngle: 55,
    });
    expect(resolveOptions({ branching: 1 }, 1)).toMatchObject({
      branchSpacing: 60,
      branchAngle: 80,
    });
    expect(resolveOptions({ branching: 5 }, 1).branching).toBe(1);
  });
  it('branching 0 effectively never branches', () => {
    expect(
      resolveOptions({ branching: 0 }, 1).branchSpacing,
    ).toBeGreaterThanOrEqual(1e9);
  });
  it('branching keeps its default spacing', () => {
    expect(resolveOptions({}, 1).branchSpacing).toBeCloseTo(281, -0.5);
    expect(resolveOptions({ branching: 1 }, 1).branchSpacing).toBeCloseTo(60);
  });
  it('branching is monotone', () => {
    const sp = [0.05, 0.1, 0.2, 0.35, 0.6, 1].map(
      (b) => resolveOptions({ branching: b }, 1).branchSpacing,
    );
    for (let i = 1; i < sp.length; i++) expect(sp[i]).toBeLessThan(sp[i - 1]);
  });
  it('starts from five tips by default, at most 16', () => {
    expect(resolveOptions({}, 1).tips).toBe(5);
    expect(resolveOptions({ tips: 40 }, 1).tips).toBe(16);
  });
  it('branching 0 applies live', () => {
    const sp = applyLive(resolveOptions({}, 1), { branching: 0 }).branchSpacing;
    expect(sp).toBeGreaterThanOrEqual(1e9);
    const control = createGrowth(base, createRandom(1));
    const g = createGrowth(base, createRandom(1));
    for (let i = 0; i < 20; i++) {
      control.step(1 / 60);
      g.step(1 / 60);
    }
    const at = g.hyphaLength.length;
    g.setParams({ branchSpacing: sp });
    for (let i = 0; i < 900; i++) {
      control.step(1 / 60);
      g.step(1 / 60);
    }
    expect(control.hyphaLength.length).toBeGreaterThan(g.hyphaLength.length);
    // buds whose gaps were already drawn may still fire
    expect(g.hyphaLength.length).toBeLessThanOrEqual(2 * at);
  });
  it('bad branching still gives a finite spacing', () => {
    for (const b of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const sp = resolveOptions({ branching: b }, 1).branchSpacing;
      expect(Number.isFinite(sp) && sp <= 1e9).toBe(true);
    }
  });
  it('crossings is no longer an option', () => {
    const o = resolveOptions({ crossings: 'glow' } as never, 1);
    expect('crossings' in o).toBe(false);
    expect(LIVE_KEYS).not.toContain('crossings');
  });
  it('lets overrides win and scales lengths', () => {
    expect(
      resolveOptions(
        { tipSpeed: 80, branchSpacing: 50, branchAngle: 90, scale: 2 },
        1,
      ),
    ).toMatchObject({ tipSpeed: 160, branchSpacing: 100, branchAngle: 90 });
  });
  it('auto branchAngle is 55 + 25·branching; an explicit angle is kept up to 90', () => {
    for (const b of [0, 0.35, 0.6, 1])
      expect(resolveOptions({ branching: b }, 1).branchAngle).toBeCloseTo(
        55 + 25 * b,
      );
    expect(resolveOptions({ branchAngle: 85 }, 1).branchAngle).toBe(85);
    expect(resolveOptions({ branchAngle: 120 }, 1).branchAngle).toBe(90);
  });
  it('clamps scale to [0.25, 4]', () => {
    expect(resolveOptions({ scale: 100 }, 1).scale).toBe(4);
    expect(resolveOptions({ scale: 0.01 }, 1).scale).toBe(0.25);
    expect(resolveOptions({ scale: -2 }, 1).scale).toBe(1);
  });
  it('treats empty-string colors as absent', () => {
    const p = resolveOptions(
      { colors: { hypha: '', tip: '', background: [''] } },
      1,
    ).palette;
    expect(p).toMatchObject({
      hyphaRim: '#a50f30',
      tip: '#ff2a55',
      background: ['#070504', '#160e09', '#2a1c12', '#3c2918'],
    });
  });
  it('background is a list of 1–4 colors, else the theme ground', () => {
    const bg = (b: unknown, theme?: 'green') =>
      resolveOptions({ theme, colors: { background: b as string[] } }, 1)
        .palette.background;
    expect(bg(['#123'])).toEqual(['#123']);
    expect(bg(['transparent'])).toEqual(['transparent']);
    expect(bg(['#1', '#2', '#3', '#4'])).toEqual(['#1', '#2', '#3', '#4']);
    for (const b of [
      [],
      ['#1', '#2', '#3', '#4', '#5'],
      '#123',
      [1],
      undefined,
    ])
      expect(bg(b, 'green')).toEqual(['#060805', '#141a0f', '#202918']);
  });
  it('the tubes fade into the border color, never the background', () => {
    const shade = (colors: { background?: string[]; border?: string }) =>
      resolveOptions({ colors }, 1).palette.halo;
    expect(shade({ background: ['#102030'] })).toBe(
      shade({ background: ['#ffffff', '#eeeeee'] }),
    );
    expect(shade({ border: '#102030' })).not.toBe(shade({}));
  });
  it('ground defaults to glow, motion to 5, clamped to 0–20', () => {
    expect(resolveOptions({}, 1)).toMatchObject({
      ground: 'glow',
      groundMotion: 5,
    });
    expect(
      resolveOptions({ backgroundPattern: 'lamp', backgroundMotion: 99 }, 1),
    ).toMatchObject({
      ground: 'lamp',
      groundMotion: 20,
    });
    expect(
      resolveOptions({ backgroundPattern: 'bogus' as never }, 1).ground,
    ).toBe('glow');
    expect(resolveOptions({ backgroundPattern: 'trails' }, 1).ground).toBe(
      'trails',
    );
  });
  it('floors tipSpeed and branchSpacing at one segment (4 px) before scale', () => {
    for (const v of [0, -10, 3])
      expect(
        resolveOptions({ tipSpeed: v, branchSpacing: v }, 1),
      ).toMatchObject({
        tipSpeed: 4,
        branchSpacing: 4,
      });
    expect(
      resolveOptions({ branchSpacing: 1, scale: 2 }, 1).branchSpacing,
    ).toBe(8);
  });
  it('clamps and defaults bad values', () => {
    const o = resolveOptions(
      {
        growFrom: [2, -1],
        growth: 'x' as never,
        tips: 0,
        scale: 0,
        fps: 500,
        density: Number.NaN,
        seed: -1,
      },
      1,
    );
    expect(o).toMatchObject({
      from: [1, 0],
      growth: 0.5,
      tips: 1,
      scale: 1,
      fps: 60,
      density: 0.5,
      seed: 4294967295,
    });
    for (const v of Object.values(o))
      if (typeof v === 'number') expect(Number.isNaN(v)).toBe(false);
  });
  it('builds theme palettes from SPEC colors', () => {
    expect(resolveOptions({ theme: 'cyan' }, 1).palette).toMatchObject({
      hyphaRim: '#a50f30',
      tip: '#ff2a55',
      burst: '#b7ffff',
      background: ['#070504', '#160e09', '#2a1c12', '#3c2918'],
    });
    expect(resolveOptions({ theme: 'green' }, 1).palette).toMatchObject({
      burst: '#65eb23',
      background: ['#060805', '#141a0f', '#202918'],
    });
  });
  it('derives 4 opaque glow shades from colors.join', () => {
    const g = resolveOptions({ colors: { join: '#3080ff' } }, 1).palette.glow;
    expect(g).toHaveLength(4);
    expect(new Set(g).size).toBe(4);
    for (const s of g)
      expect(s).not.toMatch(/rgba|hsla|transparent|\/|#[0-9a-f]{8}\b/i);
    expect(g).not.toEqual(resolveOptions({}, 1).palette.glow);
  });
  it('keeps the default glow when colors.join is unset or empty', () => {
    expect(resolveOptions({ colors: { join: '' } }, 1).palette.glow).toEqual(
      resolveOptions({}, 1).palette.glow,
    );
  });
  it('an extra theme is its colors over cyan, and colors override it', () => {
    const e = EXTRA_THEMES.ember;
    expect(resolveOptions({ theme: 'ember' }, 1)).toMatchObject({
      theme: 'ember',
      palette: resolveOptions({ theme: 'cyan', colors: e }, 1).palette,
    });
    const own = { ...e, tip: '#123456' };
    expect(
      resolveOptions({ theme: 'ember', colors: { tip: '#123456' } }, 1).palette,
    ).toEqual(resolveOptions({ colors: own }, 1).palette);
    expect(
      resolveOptions({ theme: 'ember', colors: { hypha: undefined } }, 1)
        .palette,
    ).toEqual(resolveOptions({ theme: 'ember' }, 1).palette);
    expect(resolveOptions({ theme: 'nope' as never }, 1).theme).toBe('cyan');
  });
  it('builds a range of nucleus colors per theme', () => {
    for (const o of [
      { theme: 'cyan' as const },
      { theme: 'green' as const },
      { colors: { nucleus: '#ff8800' } },
    ]) {
      const p = resolveOptions(o, 1).palette;
      expect(p.nucleus).toHaveLength(12);
      expect(new Set(p.nucleus).size).toBe(12);
      expect(p.nucleusAlpha).toHaveLength(12);
      for (const a of p.nucleusAlpha) {
        expect(a).toBeGreaterThanOrEqual(0.8);
        expect(a).toBeLessThanOrEqual(1);
      }
    }
  });
  it('builds opaque tube shades', () => {
    for (const o of [
      {},
      { theme: 'green' as const },
      { colors: { hypha: '#3080ff', background: ['transparent'] } },
    ]) {
      const p = resolveOptions(o, 1).palette;
      expect(p.wallLevels).toHaveLength(8);
      expect(p.lumenShades).toHaveLength(8);
      const all = [p.halo, p.softWall, ...p.wallLevels, ...p.lumenShades];
      expect(new Set(all).size).toBe(all.length);
      for (const c of all) {
        expect(c).not.toMatch(/transparent|rgba|hsla|\/|#[0-9a-f]{8}\b/i);
      }
    }
  });
  it('applies color overrides', () => {
    const p = resolveOptions(
      {
        colors: {
          hypha: 'red',
          nucleus: 'blue',
          tip: 'pink',
          background: ['transparent'],
        },
      },
      1,
    ).palette;
    expect(p).toMatchObject({
      hyphaRim: 'red',
      burst: 'blue',
      tip: 'pink',
      background: ['transparent'],
    });
  });
  it('applyLive changes live keys only', () => {
    const o = applyLive(resolveOptions({ seed: 5 }, 1), {
      growth: 1,
      seed: 9,
    } as never);
    expect(o).toMatchObject({ seed: 5, growth: 1, tipSpeed: 150 });
  });
  it('zoom and focus are live and clamped', () => {
    expect(resolveOptions({ zoom: 20 }, 1).zoom).toBe(8);
    expect(resolveOptions({ zoom: 0.5 }, 1).zoom).toBe(1);
    expect(resolveOptions({}, 1).zoom).toBe(1);
    expect(resolveOptions({}, 1).focus).toEqual([0.5, 0.5]);
    const o = applyLive(resolveOptions({}, 1), {
      zoom: 3,
      zoomFocus: [0.2, 2],
    });
    expect(o.zoom).toBe(3);
    expect(o.focus).toEqual([0.2, 1]);
  });
  it('drops autoBurst and burstIntensity; drift defaults to true and is live', () => {
    const o = resolveOptions(
      { autoBurst: 2, burstIntensity: 1 } as Record<string, unknown>,
      1,
    );
    expect('autoBurst' in o).toBe(false);
    expect('burstIntensity' in o).toBe(false);
    expect(o.drift).toBe(true);
    expect(resolveOptions({ drift: false }, 1).drift).toBe(false);
    expect(applyLive(o, { drift: false }).drift).toBe(false);
    expect(o.autoBursts).toBe(false);
    expect(resolveOptions({ autoBursts: true }, 1).autoBursts).toBe(true);
    expect(applyLive(o, { autoBursts: true }).autoBursts).toBe(true);
  });

  it('renewal defaults to 0, clamps and is live', () => {
    expect(resolveOptions({}, 1).renewal).toBe(0);
    expect(resolveOptions({ renewal: 3 }, 1).renewal).toBe(1);
    expect(resolveOptions({ renewal: -1 }, 1).renewal).toBe(0);
    expect(resolveOptions({ renewal: Number.NaN }, 1).renewal).toBe(0);
    expect(applyLive(resolveOptions({}, 1), { renewal: 0.2 }).renewal).toBe(
      0.2,
    );
  });
  it('applyLive keeps earlier overrides', () => {
    const o = applyLive(resolveOptions({ tipSpeed: 80 }, 1), { branching: 1 });
    expect(o).toMatchObject({ tipSpeed: 80, branchAngle: 80 });
  });
});

describe('grows', () => {
  const r = (o: object) => resolveOptions(o, 1);
  it('defaults to toward and reads spread 1 as radial', () => {
    expect(r({}).grows).toBe('toward');
    expect(r({ spread: 1 }).grows).toBe('radial');
    expect(r({ grows: 'toward', spread: 1 }).grows).toBe('radial');
  });
  it('radial forces spread 1', () => {
    expect(r({ grows: 'radial', spread: 0.2 })).toMatchObject({
      grows: 'radial',
      spread: 1,
    });
  });
  it('inward keeps its spread', () => {
    expect(r({ grows: 'inward', spread: 0.4 })).toMatchObject({
      grows: 'inward',
      spread: 0.4,
    });
    expect(r({ grows: 'inward', spread: 1 }).grows).toBe('inward');
  });
  it('ignores an unknown value', () => {
    expect(r({ grows: 'sideways' as never }).grows).toBe('toward');
  });
  it('targets is random only when inward', () => {
    expect(r({}).targets).toBe('one');
    expect(r({ grows: 'inward', targets: 'random' }).targets).toBe('random');
    expect(r({ targets: 'random' }).targets).toBe('one');
    expect(r({ grows: 'inward', targets: 'x' as never }).targets).toBe('one');
  });
  it('inward aims at the middle unless told otherwise', () => {
    expect(r({ grows: 'inward' }).to).toEqual([0.5, 0.5]);
    expect(r({ grows: 'inward', growTo: [0.2, 0.3] }).to).toEqual([0.2, 0.3]);
  });
});
