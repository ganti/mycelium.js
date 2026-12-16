import type { Palette } from '../options';

/** Burst glow levels baked into the nucleus sprites; level 0 is the plain nucleus. */
export const GLOW_LEVELS = 4;

export type Sprites = {
  /** Indexed `level * NUCLEUS_VARIANTS + variant`. */
  nucleus: CanvasImageSource[];
  /** Fusion glows (radial gradients), one per `palette.glow` shade. */
  glow: CanvasImageSource[];
  /** Long half-axis of a nucleus in px. */
  radius: number;
  scale: number;
};

export function createSprites(
  palette: Palette,
  scale: number,
  makeCanvas: (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas,
  pixelRatio = 1,
  zoom = 1,
): Sprites {
  const SIZE = Math.max(16, Math.ceil(8 * scale * pixelRatio));
  // Nucleus core edge: at zoom z its fade band is 1/z as wide, so it stays as wide on screen,
  // centred on the zoom-1 half-fade radius (0.8) so the nucleus keeps its apparent size.
  const tighten = 0.2 * (1 - 1 / Math.max(1, zoom));
  const glow = (color: string, alpha: number, solid = false) => {
    const c = makeCanvas(SIZE, SIZE);
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    const h = SIZE / 2;
    const grad = ctx.createRadialGradient(h, h, 0, h, h, h);
    grad.addColorStop(0, color);
    if (solid) grad.addColorStop(0.6 + tighten, color); // core ≈ 1/1.4 of the box (live.ts DRAWN)
    grad.addColorStop(solid ? 1 - tighten : 1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, SIZE, SIZE);
    return c;
  };
  const nucleus: CanvasImageSource[] = palette.nucleus.map((c, i) =>
    glow(c, palette.nucleusAlpha[i], true),
  );
  const burst = glow(palette.burst, 1);
  const n = nucleus.length;
  // level L: the burst glow added over the plain nucleus at 1.6 · L / (GLOW_LEVELS − 1), the top level twice
  for (let L = 1; L < GLOW_LEVELS; L++)
    for (let v = 0; v < n; v++) {
      const c = makeCanvas(SIZE, SIZE);
      const ctx = c.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(nucleus[v], 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      const a = (1.6 * L) / (GLOW_LEVELS - 1);
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(burst, 0, 0);
      if (a > 1) {
        ctx.globalAlpha = a - 1;
        ctx.drawImage(burst, 0, 0);
      }
      nucleus.push(c);
    }
  return {
    nucleus,
    glow: palette.glow.map((c) => glow(c, 1)),
    radius: 2.7 * scale,
    scale,
  };
}
