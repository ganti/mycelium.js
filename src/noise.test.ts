import { describe, expect, it } from 'vitest';
import { hash01, noise1 } from './noise';

describe('noise1', () => {
  it('is deterministic and bounded', () => {
    let lo = 0;
    let hi = 0;
    for (const seed of [0, 1, 7919, 104729, 0xffffffff])
      for (let x = -50; x < 500; x += 0.37) {
        const v = noise1(seed, x);
        expect(v).toBe(noise1(seed, x));
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    expect(lo).toBeGreaterThanOrEqual(-1);
    expect(hi).toBeLessThanOrEqual(1);
    // it actually spans the range and depends on the seed
    expect(hi - lo).toBeGreaterThan(1.5);
    expect(noise1(1, 3.5)).not.toBe(noise1(2, 3.5));
  });

  it('is smooth', () => {
    for (const seed of [0, 3, 104729])
      for (let x = -20; x < 200; x += 0.01)
        expect(Math.abs(noise1(seed, x + 0.01) - noise1(seed, x))).toBeLessThan(
          0.05,
        );
  });
});

describe('hash01', () => {
  it('hash01 is deterministic and in [0, 1)', () => {
    let lo = 1;
    let hi = 0;
    for (const salt of [0, 1, 2, 3])
      for (let k = 0; k < 2000; k++) {
        const v = hash01(k, salt);
        expect(v).toBe(hash01(k, salt));
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    expect(hi - lo).toBeGreaterThan(0.99);
    expect(hash01(5, 1)).not.toBe(hash01(5, 2));
  });
});
