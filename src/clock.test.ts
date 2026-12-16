import { describe, expect, it } from 'vitest';
import { createClock } from './clock';

describe('clock', () => {
  it('runs ~60 steps per second at any refresh rate', () => {
    for (const hz of [30, 60, 144]) {
      const c = createClock(60);
      c.reset(0);
      let s = 0;
      for (let f = 1; f <= hz; f++) s += c.tick((f * 1000) / hz);
      expect(Math.abs(s - 60)).toBeLessThanOrEqual(1);
    }
  });

  it('caps drawing at fps', () => {
    const c = createClock(30);
    c.reset(0);
    const r = [1, 2, 3, 4].map((f) => c.tick(f * 16.667));
    expect(r.filter((n) => n > 0).length).toBe(2);
  });

  it('drops backlog after a long gap', () => {
    const c = createClock(60);
    c.reset(0);
    expect(c.tick(5000)).toBeLessThanOrEqual(8);
  });
});
