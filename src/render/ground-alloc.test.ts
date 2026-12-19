import { expect, it } from 'vitest';
import { createGround } from './ground';

// Its own file: V8 shares feedback across instances, and the other patterns in
// ground.test.ts make the field's reads polymorphic, which box doubles.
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
