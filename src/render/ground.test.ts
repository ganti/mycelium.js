import { describe, expect, it } from 'vitest';
import { createGround, type GroundMode } from './ground';

const W = 32;
const H = 20;
const frame = (mode: GroundMode, rgb: number[], seed: number, t: number) => {
  const px = new Uint8ClampedArray(W * H * 4);
  createGround(mode, rgb, seed).fill(px, W, H, t);
  return px;
};

describe('ground', () => {
  it('stays inside the colors it is given, opaque', () => {
    const rgb = [10, 20, 30, 200, 120, 60];
    for (const mode of ['glow', 'lamp', 'trails'] as const) {
      const px = frame(mode, rgb, 1, 5);
      for (let i = 0; i < px.length; i += 4) {
        expect(px[i]).toBeGreaterThanOrEqual(10);
        expect(px[i]).toBeLessThanOrEqual(200);
        expect(px[i + 2]).toBeGreaterThanOrEqual(30);
        expect(px[i + 2]).toBeLessThanOrEqual(60);
        expect(px[i + 3]).toBe(255);
      }
    }
  });

  it('uses the whole ramp of 4 colors, deepest to lightest', () => {
    // greys 0, 85, 170, 255: the field spans its range, so both ends of the ramp show
    const rgb = [0, 0, 0, 85, 85, 85, 170, 170, 170, 255, 255, 255];
    let lo = 255;
    let hi = 0;
    for (const t of [0, 40, 80]) {
      const px = frame('glow', rgb, 3, t);
      for (let i = 0; i < px.length; i += 4) {
        lo = Math.min(lo, px[i]);
        hi = Math.max(hi, px[i]);
      }
    }
    expect(lo).toBeLessThan(40);
    expect(hi).toBeGreaterThan(170);
  });

  it('a seed and a time always give the same ground; time and seed move it', () => {
    const rgb = [0, 0, 0, 255, 255, 255];
    for (const mode of ['glow', 'lamp', 'trails'] as const) {
      const a = frame(mode, rgb, 7, 12);
      expect(frame(mode, rgb, 7, 12)).toEqual(a);
      expect(frame(mode, rgb, 7, 30)).not.toEqual(a);
      expect(frame(mode, rgb, 8, 12)).not.toEqual(a);
    }
    expect(frame('lamp', rgb, 7, 12)).not.toEqual(frame('glow', rgb, 7, 12));
  });

  it('fill allocates nothing', async () => {
    const g = createGround('lamp', [0, 0, 0, 90, 60, 30, 200, 150, 90], 1);
    const px = new Uint8ClampedArray(64 * 40 * 4);
    let t = 0;
    const run = (n: number) => {
      for (let i = 0; i < n; i++) {
        t += 0.1;
        g.fill(px, 64, 40, t);
      }
    };
    // V8 optimizes on a background thread: retry, and read the median of 5 rounds
    let median = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 10 && median >= 64 * 1024; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 100));
      run(200);
      const grown: number[] = [];
      for (let r = 0; r < 5; r++) {
        const before = process.memoryUsage().heapUsed;
        run(100);
        grown.push(process.memoryUsage().heapUsed - before);
      }
      grown.sort((a, b) => a - b);
      median = grown[2];
    }
    expect(median).toBeLessThan(64 * 1024);
  });
});
