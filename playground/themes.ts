export type ColorKey = 'hypha' | 'tip' | 'nucleus' | 'glow' | 'background';
export type Palette5 = Record<ColorKey, string>;

const p = (
  hypha: string,
  tip: string,
  nucleus: string,
  glow: string,
  background: string,
): Palette5 => ({
  hypha,
  tip,
  nucleus,
  glow,
  background,
});

/** What the library shows for cyan/green with no overrides (mirrors src/options.ts). */
export const BASE: Record<'cyan' | 'green', Palette5> = {
  cyan: p('#a50f30', '#ff2a55', '#60a5cd', '#c31642', '#000000'),
  green: p('#a50f30', '#ff2a55', '#2eaf11', '#c31642', '#000000'),
};

/** 13 extra themes, insertion order = select order. */
export const EXTRA: Record<string, Palette5> = {
  ember: p('#c2410c', '#ff7a1a', '#ffe0b0', '#ffb04a', '#120805'),
  amber_bone: p('#b7791f', '#ffc247', '#f1ebdc', '#ffd98a', '#0f0a04'),
  rust_violet: p('#9a3412', '#f2682a', '#b48cff', '#e8784a', '#140a06'),
  peat_violet: p('#7c3a5a', '#d4609a', '#c8a2ff', '#e68ab8', '#0e0806'),
  walnut_gold: p('#8b5a2b', '#e0a458', '#fff1b8', '#f0c878', '#150d07'),
  clay_mint: p('#b5503c', '#ff7a5c', '#8ff0c8', '#e9876e', '#130b08'),
  ash_ember: p('#6e6a64', '#e8e2d6', '#ff8a3d', '#aaa49a', '#0b0a09'),
  blood_bone: p('#8c1c1c', '#e63a3a', '#ede3cf', '#ff8a5c', '#0c0404'),
  copper: p('#b45f2c', '#f58f4a', '#7fe0d0', '#dc8a52', '#110a06'),
  plum: p('#7a2e6e', '#d94fc0', '#ffd27a', '#b8509e', '#120609'),
  smoke_gold: p('#7d7468', '#d9d0c0', '#ffc933', '#aea494', '#090807'),
  crimson_gold: p('#b3122e', '#ff3355', '#ffd24a', '#ff7ad0', '#0a0304'),
  sage_rose: p('#6f8f5e', '#c4e68a', '#ff9ec7', '#a3cf8c', '#1a110a'),
};

export const THEME_NAMES: string[] = ['cyan', 'green', ...Object.keys(EXTRA)];

export function themeColors(theme: string): Palette5 | undefined {
  return (BASE as Record<string, Palette5>)[theme] ?? EXTRA[theme];
}
