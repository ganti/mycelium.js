import { expect, it } from 'vitest';
import type { Program } from './compile';
import { createDriver } from './driver';

const prog = (): Program => ({
  dt: 0.02,
  frames: 1000,
  results: [],
  gates: { burst: Float32Array.from([1, 2, 3]) },
  cvs: { flow: Float32Array.from({ length: 1000 }, (_, i) => i / 1000) },
});

it('a hit inside (tPrev, t] fires once', () => {
  const d = createDriver(prog());
  d.frame(0.9, 1.0, true);
  expect(d.values.burst).toBe(1);
  d.frame(1.0, 1.1, true);
  expect(d.values.burst).toBe(0);
  d.frame(0.9, 0.99, true);
  expect(d.values.burst).toBe(0);
});

it('a hit at the very start fires once', () => {
  const d = createDriver({
    ...prog(),
    gates: { burst: Float32Array.from([0, 0.5]) },
  });
  d.frame(0, 0.016, true);
  expect(d.values.burst).toBe(1);
  d.frame(0.016, 0.032, true);
  expect(d.values.burst).toBe(0);
});

it('paused: CVs follow t, gates stay 0', () => {
  const d = createDriver(prog());
  d.frame(0.9, 1.0, false);
  expect(d.values.burst).toBe(0);
  expect(d.values.flow).toBeCloseTo(0.05);
  d.frame(1, 1000, false);
  expect(d.values.flow).toBeCloseTo(0.999);
});

it('a seek fires nothing', () => {
  const d = createDriver(prog());
  d.frame(0, 3, true);
  expect(d.values.burst).toBe(0);
  d.frame(10, 40, true);
  expect(d.values.burst).toBe(0);
  d.frame(40, 1, true);
  expect(d.values.burst).toBe(0);
});

it('only connected keys are present', () => {
  const d = createDriver(prog());
  expect(Object.keys(d.values).sort()).toEqual(['burst', 'flow']);
  expect(d.release()).toEqual({ flow: null, burst: 0 });
  expect(d.release()).toBe(d.release());
});

// Its own V8 feedback matters here, as in sim/modulation-alloc.test.ts.
it('frame allocates nothing', async () => {
  const d = createDriver(prog());
  const run = (n: number) => {
    // literal arguments: a computed double passed to a call is boxed by the caller
    for (let i = 0; i < n; i++) {
      d.frame(0.9, 1.01, true);
      d.frame(1.01, 1.5, true);
      d.frame(1.5, 2.2, false);
    }
  };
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
});
