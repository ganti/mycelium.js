export type ColorKey =
  'hypha' | 'border' | 'tip' | 'nucleus' | 'glow' | 'background';
/** Four colors and the background: 1–4 colors, deepest first (2–4 are a moving ground). */
export type Palette5 = Record<
  Exclude<ColorKey, 'background' | 'border'>,
  string
> & {
  background: string[];
};

// ground families, deepest to lightest; several themes share one
const UMBER = ['#070504', '#160e09', '#2a1c12', '#3c2918'];
const MOSS = ['#060805', '#141a0f', '#202918'];
const WALNUT = ['#0a0806', '#20170d', '#342514'];
const PEAT = ['#080508', '#1c0f19', '#2b1b25'];
const ASH = ['#090908', '#1b1a18', '#2c2a25'];
const CLAY = ['#0a0605', '#2a1410', '#3f1f14'];

const p = (
  hypha: string,
  tip: string,
  nucleus: string,
  glow: string,
  background: string[],
): Palette5 => ({
  hypha,
  tip,
  nucleus,
  glow,
  background,
});

/** What the library shows for cyan/green with no overrides (mirrors src/options.ts). */
export const BASE: Record<'cyan' | 'green', Palette5> = {
  cyan: p('#a50f30', '#ff2a55', '#60a5cd', '#c31642', UMBER),
  green: p('#a50f30', '#ff2a55', '#2eaf11', '#c31642', MOSS),
};

/** 13 extra themes, insertion order = select order. */
export const EXTRA: Record<string, Palette5> = {
  ember: p('#c2410c', '#ff7a1a', '#ffe0b0', '#ffb04a', UMBER),
  amber_bone: p('#b7791f', '#ffc247', '#f1ebdc', '#ffd98a', WALNUT),
  rust_violet: p('#9a3412', '#f2682a', '#b48cff', '#e8784a', UMBER),
  peat_violet: p('#7c3a5a', '#d4609a', '#c8a2ff', '#e68ab8', PEAT),
  walnut_gold: p('#8b5a2b', '#e0a458', '#fff1b8', '#f0c878', WALNUT),
  clay_mint: p('#b5503c', '#ff7a5c', '#8ff0c8', '#e9876e', CLAY),
  ash_ember: p('#6e6a64', '#e8e2d6', '#ff8a3d', '#aaa49a', ASH),
  blood_bone: p('#8c1c1c', '#e63a3a', '#ede3cf', '#ff8a5c', UMBER),
  copper: p('#b45f2c', '#f58f4a', '#7fe0d0', '#dc8a52', UMBER),
  plum: p('#7a2e6e', '#d94fc0', '#ffd27a', '#b8509e', PEAT),
  smoke_gold: p('#7d7468', '#d9d0c0', '#ffc933', '#aea494', ASH),
  crimson_gold: p('#b3122e', '#ff3355', '#ffd24a', '#ff7ad0', UMBER),
  sage_rose: p('#6f8f5e', '#c4e68a', '#ff9ec7', '#a3cf8c', MOSS),
};

export const THEME_NAMES: string[] = ['cyan', 'green', ...Object.keys(EXTRA)];

export function themeColors(theme: string): Palette5 | undefined {
  return (BASE as Record<string, Palette5>)[theme] ?? EXTRA[theme];
}
