import { EXTRA_THEMES } from '../options';

export type ColorKey =
  'hypha' | 'border' | 'tip' | 'nucleus' | 'join' | 'background';
/** Four colors and the background: 1–4 colors, deepest first (2–4 are a moving ground). */
export type Palette5 = Record<
  Exclude<ColorKey, 'background' | 'border'>,
  string
> & {
  background: string[];
};

const UMBER = ['#070504', '#160e09', '#2a1c12', '#3c2918'];
const MOSS = ['#060805', '#141a0f', '#202918'];

const p = (
  hypha: string,
  tip: string,
  nucleus: string,
  join: string,
  background: string[],
): Palette5 => ({
  hypha,
  tip,
  nucleus,
  join,
  background,
});

/** What the library shows for cyan/green with no overrides (mirrors src/options.ts). */
export const BASE: Record<'cyan' | 'green', Palette5> = {
  cyan: p('#a50f30', '#ff2a55', '#60a5cd', '#c31642', UMBER),
  green: p('#a50f30', '#ff2a55', '#2eaf11', '#c31642', MOSS),
};

/** 13 extra themes, insertion order = select order. */
export const EXTRA: Record<string, Palette5> = EXTRA_THEMES;

export const THEME_NAMES: string[] = ['cyan', 'green', ...Object.keys(EXTRA)];

export function themeColors(theme: string): Palette5 | undefined {
  return (BASE as Record<string, Palette5>)[theme] ?? EXTRA[theme];
}
