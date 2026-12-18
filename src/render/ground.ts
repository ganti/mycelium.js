/** A slowly moving ground behind the mycelium, drawn at a low resolution and scaled up. */
export type GroundMode = 'glow' | 'lamp' | 'trails';

/** Long side of the ground's bitmap: it is all soft shapes, so it needs no more. */
export const GROUND_PX = 128;
/** Grain over the ground, by mode (overlay opacity). */
export const GRAIN: Record<GroundMode, number> = {
  glow: 0.2,
  lamp: 0.4,
  trails: 0.28,
};

export interface Ground {
  /** Fills `px` (RGBA, w × h, alpha 255) at ground time `t` (s). */
  fill(px: Uint8ClampedArray, w: number, h: number, t: number): void;
}

function hash(x: number, y: number, z: number, s: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 1274126177 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const sm = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Value noise in [0, 1) at (x, y, z), smoothstepped between hashed lattice values. */
export function noise3(x: number, y: number, z: number, s: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = sm(x - xi);
  const yf = sm(y - yi);
  const zf = sm(z - zi);
  const a = lerp(
    lerp(hash(xi, yi, zi, s), hash(xi + 1, yi, zi, s), xf),
    lerp(hash(xi, yi + 1, zi, s), hash(xi + 1, yi + 1, zi, s), xf),
    yf,
  );
  const b = lerp(
    lerp(hash(xi, yi, zi + 1, s), hash(xi + 1, yi, zi + 1, s), xf),
    lerp(hash(xi, yi + 1, zi + 1, s), hash(xi + 1, yi + 1, zi + 1, s), xf),
    yf,
  );
  return lerp(a, b, zf);
}

function fbm(x: number, y: number, z: number, s: number, oct: number): number {
  let a = 0.5;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += a * noise3(x, y, z, s + i);
    norm += a;
    x *= 2.03;
    y *= 2.03;
    z *= 1.7;
    a *= 0.5;
  }
  return sum / norm;
}

/**
 * The ground for `mode`: a brightness field from 0 (the deepest color) to 1 (the lightest),
 * mapped through `rgb`, 2–4 colors as [r, g, b, r, g, b, …] from deepest to lightest.
 */
export function createGround(
  mode: GroundMode,
  rgb: ArrayLike<number>,
  seed: number,
): Ground {
  const n = Math.floor(rgb.length / 3);
  const s = seed | 0;
  // per-seed phases, so each seed drifts its own way
  const ph = [0, 1, 2, 3].map((k) => 100 * hash(k, 7, 11, s));

  function field(u: number, v: number, t: number, asp: number): number {
    if (mode === 'trails') {
      // dark trails where the noise crosses its middle (a ridge), over a soft mottle
      const n = fbm(u * 3.2 * asp, v * 3.2, t * 0.006 + ph[2], s, 3);
      const r = 1 - Math.abs(2 * n - 1);
      const r2 = r * r;
      const r8 = r2 * r2 * r2 * r2;
      const m = fbm(u * 2 * asp + 7, v * 2, t * 0.01 + ph[3], s + 8, 2);
      return clamp01(0.2 + 0.55 * m - 0.45 * r8 * r2);
    }
    if (mode === 'lamp') {
      const lx = 0.5 + 0.35 * Math.sin(t * 0.019 + ph[0]);
      const ly = 0.45 + 0.22 * Math.sin(t * 0.013 + ph[1]);
      const dx = (u - lx) * asp;
      const dy = v - ly;
      const light = Math.exp(-(dx * dx + dy * dy) / 0.12);
      const grime = fbm(u * 6 * asp, v * 6, t * 0.006 + ph[2], s, 4);
      const base = 0.45 * clamp01((grime - 0.35) * 1.6);
      return base + (1 - base) * clamp01(light * (0.55 + 0.6 * grime));
    }
    const cx = 0.5 + 0.32 * Math.sin(t * 0.031 + ph[0]);
    const cy = 0.5 + 0.26 * Math.cos(t * 0.023 + ph[1]);
    const dx = (u - cx) * asp;
    const dy = v - cy;
    const m = fbm(u * 3 * asp, v * 3, t * 0.02 + ph[2], s, 3);
    return 1 - clamp01(Math.sqrt(dx * dx + dy * dy) * 1.05 + (m - 0.5) * 0.35);
  }

  return {
    fill(px, w, h, t) {
      const asp = w / h;
      for (let j = 0; j < h; j++) {
        const v = (j + 0.5) / h;
        for (let i = 0; i < w; i++) {
          const f = field((i + 0.5) / w, v, t, asp) * (n - 1);
          const k = Math.min(n - 2, Math.floor(f));
          const q = f - k;
          const o = (j * w + i) * 4;
          px[o] = lerp(rgb[3 * k], rgb[3 * k + 3], q);
          px[o + 1] = lerp(rgb[3 * k + 1], rgb[3 * k + 4], q);
          px[o + 2] = lerp(rgb[3 * k + 2], rgb[3 * k + 5], q);
          px[o + 3] = 255;
        }
      }
    },
  };
}
