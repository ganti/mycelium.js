import { describe, expect, it } from 'vitest';
import { BASE, EXTRA, themeColors } from './themes';

const HEX = /^#[0-9a-f]{6}$/;
const rgb = (h: string) =>
  [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('themes', () => {
  it('has 13 well-named extra themes', () => {
    const keys = Object.keys(EXTRA);
    expect(keys).toHaveLength(13);
    for (const k of keys) {
      expect(k).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(['cyan', 'green']).not.toContain(k);
    }
    expect(keys).toEqual([
      'ember',
      'amber_bone',
      'rust_violet',
      'peat_violet',
      'walnut_gold',
      'clay_mint',
      'ash_ember',
      'blood_bone',
      'copper',
      'plum',
      'smoke_gold',
      'crimson_gold',
      'sage_rose',
    ]);
  });

  it('uses lowercase #rrggbb everywhere', () => {
    for (const p of [...Object.values(BASE), ...Object.values(EXTRA)])
      for (const c of Object.values(p).flat()) expect(c).toMatch(HEX);
  });

  it('every theme has a dark ground of 2–4 colors, deepest first', () => {
    for (const { background } of [
      ...Object.values(BASE),
      ...Object.values(EXTRA),
    ]) {
      expect(background.length).toBeGreaterThanOrEqual(2);
      expect(background.length).toBeLessThanOrEqual(4);
      expect(lum(background[0])).toBeLessThan(0.005);
      for (let i = 1; i < background.length; i++) {
        expect(lum(background[i])).toBeGreaterThan(lum(background[i - 1]));
        expect(lum(background[i])).toBeLessThan(0.04); // the threads stay the brightest
      }
    }
  });

  it('looks themes up by name', () => {
    expect(themeColors('cyan')).toEqual(BASE.cyan);
    expect(themeColors('nope')).toBeUndefined();
  });
});
