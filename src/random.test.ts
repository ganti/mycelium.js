import { describe, expect, it } from 'vitest';
import { createRandom } from './random';

const take = (seed: number, n: number) => {
  const r = createRandom(seed);
  return Array.from({ length: n }, r);
};

describe('createRandom', () => {
  it('repeats the same sequence for the same seed', () => {
    expect(take(42, 5)).toEqual(take(42, 5));
  });
  it('gives different sequences for different seeds', () => {
    expect(take(1, 5)).not.toEqual(take(2, 5));
  });
  it('stays in [0, 1)', () => {
    for (const v of take(7, 10_000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it.each([0, -5, 3.7, 2 ** 33 + 1])(
    'handles odd seed %s deterministically',
    (seed) => {
      const a = take(seed, 3);
      expect(a).toEqual(take(seed, 3));
      for (const v of a) expect(v >= 0 && v < 1).toBe(true);
    },
  );
});
