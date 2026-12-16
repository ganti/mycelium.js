import { describe, expect, it } from 'vitest';
import { createModulation, type Modulation } from './modulation';

const STEP = 1 / 60;
const CVS = ['flow', 'glow', 'hue', 'swell', 'cluster'] as const;
const REST = { flow: 0.5, glow: 0, hue: 0.5, swell: 0, cluster: 0.5 };

/** A modulation whose `fire` calls are logged with the test clock. */
function make(seed: number, drift: boolean, autoBursts = true) {
  const fires: number[] = [];
  const clock = { t: 0 };
  const mod = createModulation(
    seed,
    drift,
    () => {
      fires.push(clock.t);
      return true;
    },
    autoBursts,
  );
  const run = (seconds: number, each?: (mod: Modulation) => void) => {
    for (let i = Math.round(seconds * 60); i > 0; i--) {
      each?.(mod);
      mod.step(STEP);
      clock.t += STEP;
    }
  };
  return { mod, fires, run };
}

describe('modulation', () => {
  it('a burst that does not fire neither locks nor counts', () => {
    const mod = createModulation(1, false, () => false);
    expect(mod.requestBurst(0.5, true)).toBe(false);
    expect(mod.state.burstLock).toBe(0);
    expect(mod.state.burst).toBe(0);
  });

  it('resting values', () => {
    const { mod, fires, run } = make(1, false, false);
    for (const k of CVS) expect(mod.state[k]).toBe(REST[k]);
    run(10);
    for (const k of CVS) expect(mod.state[k]).toBe(REST[k]);
    expect(mod.m).toBe(1);
    expect(mod.P).toBe(1);
    expect(fires).toHaveLength(0);
  });

  it('flow maps to m from ×1/3 to ×2', () => {
    const { mod, run } = make(1, false);
    mod.latch({ flow: 0 });
    run(3);
    expect(mod.m).toBeCloseTo(1 / 3, 12);
    mod.latch({ flow: 1 });
    run(3);
    expect(mod.m).toBeCloseTo(2, 12);
  });

  it('junk is ignored', () => {
    const { mod } = make(1, false);
    mod.latch({
      flow: Number.NaN,
      glow: '0.7' as never,
      swell: 3,
      cluster: Number.POSITIVE_INFINITY,
      bogus: 1,
    } as never);
    mod.step(STEP);
    expect(mod.state.flow).toBe(0.5);
    expect(mod.state.glow).toBe(0);
    expect(mod.state.cluster).toBe(0.5);
    expect(mod.state.swell).toBeCloseTo(2 * STEP, 12);
  });

  it('null releases', () => {
    const { mod, run } = make(1, false);
    mod.latch({ flow: 1 });
    run(2);
    expect(mod.state.flow).toBe(1);
    mod.latch({ flow: null });
    let prev = mod.state.flow;
    run(0.5, (m) => {
      expect(prev - m.state.flow).toBeLessThanOrEqual(0.8 * STEP + 1e-12);
      prev = m.state.flow;
    });
    expect(mod.state.flow).toBeCloseTo(1 - 0.8 * 0.5, 9);
    run(1);
    expect(mod.state.flow).toBe(0.5);
  });

  it('undefined is a no-op, null releases every CV', () => {
    const { mod } = make(1, false);
    mod.latch({ flow: 1, swell: 1 });
    mod.latch(undefined as never);
    mod.step(STEP);
    expect(mod.state.flow).toBeCloseTo(0.5 + 0.8 * STEP, 12);
    expect(mod.state.swell).toBeCloseTo(2 * STEP, 12);
    mod.latch(null);
    mod.step(STEP);
    expect(mod.state.flow).toBe(0.5);
    expect(mod.state.swell).toBe(0);
  });

  it('gates latch once', () => {
    const { mod, run } = make(1, false);
    mod.latch({ pulse: 1 });
    mod.latch({ pulse: 1 });
    mod.latch({ pulse: 1 });
    let peak = 0;
    run(1, (m) => {
      peak = Math.max(peak, m.state.pulse);
    });
    expect(peak).toBeLessThanOrEqual(1);
    expect(mod.state.pulse).toBeLessThan(0.02);

    // a frame with no steps keeps the latched hit for the next step
    mod.latch({ pulse: 0.6 });
    mod.step(STEP);
    expect(mod.state.pulse).toBeGreaterThan(0);
  });

  it('a boolean gate is a full hit, false nothing', () => {
    const { mod } = make(1, false);
    mod.latch({ pulse: false });
    mod.step(STEP);
    expect(mod.state.pulse).toBe(0);
    mod.latch({ pulse: true });
    mod.step(STEP);
    expect(mod.state.pulse).toBeGreaterThan(0);
  });

  it('held gates are bounded', () => {
    const { fires, run } = make(1, false);
    let flashHits = 0;
    let prevFlash = 0;
    let maxP = 0;
    run(2, (m) => {
      m.latch({ pulse: 1, flash: 1, burst: 1 });
      if (prevFlash < 1 && m.state.flash === 1) flashHits++;
      prevFlash = m.state.flash;
      maxP = Math.max(maxP, m.P);
    });
    expect(maxP).toBeLessThanOrEqual(3.5);
    expect(flashHits).toBeGreaterThan(1);
    expect(flashHits).toBeLessThanOrEqual(7);
    expect(fires).toHaveLength(120); // one per step: no lockout
  });

  it('a full pulse peaks at P = 3.5', () => {
    const { mod, run } = make(1, false, false);
    mod.latch({ pulse: 1 });
    let maxP = 0;
    run(0.1, (m) => {
      maxP = Math.max(maxP, m.P);
    });
    expect(maxP).toBeCloseTo(3.5, 12);
  });

  it('glow and swell drift around 0.15, never below 0', () => {
    const { run } = make(5, true, false);
    let lo = 1;
    let hi = 0;
    let sum = 0;
    let n = 0;
    run(600, (m) => {
      for (const v of [m.state.glow, m.state.swell]) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        sum += v;
        n++;
      }
    });
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(0.3 + 1e-9);
    expect(Math.abs(sum / n - 0.15)).toBeLessThan(0.05);
  });

  it('no burst lockout', () => {
    const { mod, fires } = make(1, false);
    expect(mod.requestBurst(0.5, true)).toBe(true);
    expect(mod.requestBurst(0.5, true)).toBe(true);
    expect(mod.state.burstLock).toBe(0);
    expect(fires).toHaveLength(2);
  });

  it('auto bursts', () => {
    const on = make(3, true);
    on.run(120);
    expect(on.fires.length).toBeGreaterThan(0);

    const ext = make(3, true);
    ext.mod.requestBurst(0.5, true);
    ext.run(60);
    expect(ext.fires[0]).toBe(0);
    expect(ext.fires[1]).toBeGreaterThanOrEqual(10 - 1e-9);

    const off = make(3, false, false);
    off.run(120);
    expect(off.fires).toHaveLength(0);
  });

  it('auto bursts follow their own switch', () => {
    const a = make(3, true, false);
    a.run(120);
    expect(a.fires).toHaveLength(0);
    expect(a.mod.state.flow).not.toBe(0.5);
    const b = make(3, false, true);
    b.run(120);
    expect(b.fires.length).toBeGreaterThan(0);
    b.mod.setAutoBursts(false);
    const n = b.fires.length;
    b.run(120);
    expect(b.fires).toHaveLength(n);
  });

  it('drift is seeded', () => {
    const a = make(7, true);
    const b = make(7, true);
    const c = make(8, true);
    a.run(1000 / 60);
    b.run(1000 / 60);
    c.run(1000 / 60);
    expect(a.mod.state).toEqual(b.mod.state);
    expect(c.mod.state).not.toEqual(a.mod.state);
    expect(a.mod.state.hue).toBe(0.5);
    expect(a.mod.state.flow).not.toBe(0.5);
  });

  it('reset', () => {
    const { mod, run } = make(1, true);
    mod.latch({ glow: 0.9 });
    mod.requestBurst(0.5, true);
    run(1);
    mod.latch({ pulse: 1, flash: 1 });
    mod.step(STEP);
    expect(mod.state.pulse).toBeGreaterThan(0);
    expect(mod.state.flash).toBe(1);
    mod.reset(9);
    expect(mod.state.burstLock).toBe(0);
    expect(mod.state.burst).toBe(0);
    expect(mod.state.pulse).toBe(0);
    expect(mod.state.flash).toBe(0);
    run(1);
    expect(mod.state.glow).toBe(0.9);
  });
});
