import { expect, it } from 'vitest';
import { createModulation } from './modulation';

// Its own file: V8 shares feedback across instances, and the junk-shaped latch
// calls in modulation.test.ts make the reads megamorphic, which box doubles.
it('latch and step allocate nothing', async () => {
  const mod = createModulation(1, true, () => true);
  const values = {
    flow: 0.7,
    glow: null,
    pulse: 1,
    pulseBranch: 1,
    flash: 1,
    burst: 1,
  };
  const run = (n: number) => {
    for (let i = 0; i < n; i++) {
      mod.latch(values);
      mod.step(1 / 60);
    }
  };
  // only unoptimized code boxes here, and V8 optimizes on a background thread that a
  // loaded machine starves: pause between attempts. The median drops a round a GC read low
  let median = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 10 && median >= 64 * 1024; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 100));
    run(20_000);
    const grown: number[] = [];
    for (let r = 0; r < 5; r++) {
      const before = process.memoryUsage().heapUsed;
      run(10_000);
      grown.push(process.memoryUsage().heapUsed - before);
    }
    grown.sort((a, b) => a - b);
    median = grown[2];
  }
  expect(median).toBeLessThan(64 * 1024);
}, 30000);
