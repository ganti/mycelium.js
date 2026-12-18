import { describe, expect, it } from 'vitest';
import { createModulation, type Modulation } from './modulation';

const STEP = 1 / 60;
const CVS = ['flow', 'glow', 'hue', 'swell', 'cluster', 'density'] as const;
const REST = {
  flow: 0.5,
  glow: 0,
  hue: 0.5,
  swell: 0,
  cluster: 0.5,
  density: 0.5,
};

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
    expect(fires).toHaveLength(0);
  });

  it('density rests at its option, slews to a pin at 0.5/s, and goes back on release', () => {
    const { mod, run } = make(1, false, false);
    mod.setDensity(0.7); // before the first step: the value at once
    expect(mod.state.density).toBe(0.7);
    mod.latch({ density: 0.2 });
    run(0.5);
    expect(mod.state.density).toBeCloseTo(0.45, 9);
    run(1);
    expect(mod.state.density).toBe(0.2);
    mod.latch({ density: null });
    run(2);
    expect(mod.state.density).toBeCloseTo(0.7, 12);
    mod.setDensity(0.3); // after the first step: slews
    mod.step(STEP);
    expect(mod.state.density).toBeCloseTo(0.7 - 0.5 * STEP, 12);
  });

  it('density drifts only below its option, down to 0.2 under it', () => {
    let lo = 1;
    let hi = 0;
    for (const seed of [1, 2, 3]) {
      const { mod, run } = make(seed, true, false);
      mod.setDensity(0.6);
      run(600, (m) => {
        lo = Math.min(lo, m.state.density);
        hi = Math.max(hi, m.state.density);
      });
    }
    expect(hi).toBeLessThanOrEqual(0.6 + 1e-12);
    expect(lo).toBeGreaterThanOrEqual(0.4 - 1e-12);
    expect(hi - lo).toBeGreaterThan(0.1); // it does move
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
    mod.latch({ pulseBranch: 1 });
    mod.latch({ pulseBranch: 1 });
    mod.latch({ pulseBranch: 1 });
    let peak = 0;
    run(3, (m) => {
      peak = Math.max(peak, m.state.pulseBranch);
    });
    expect(peak).toBeLessThanOrEqual(1);
    expect(mod.state.pulseBranch).toBeLessThan(0.02);
    // a frame with no steps keeps the latched hit for the next step
    mod.latch({ pulseBranch: 0.6 });
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBeGreaterThan(0);

    mod.reset(1);
    mod.latch({ pulseBranch: 1 });
    mod.latch({ pulseBranch: 1 });
    mod.step(STEP);
    expect(Array.from(mod.branchPulses.env).filter((e) => e > 0)).toHaveLength(
      1,
    );
  });

  it('a boolean gate is a full hit, false nothing', () => {
    const { mod } = make(1, false);
    mod.latch({ pulseBranch: false });
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBe(0);
    mod.latch({ pulseBranch: true });
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBeGreaterThan(0);
  });

  it('held gates are bounded', () => {
    const { fires, run } = make(1, false);
    let flashHits = 0;
    let prevFlash = 0;
    run(2, (m) => {
      m.latch({ pulseBranch: 1, flash: 1, burst: 1 });
      if (prevFlash < 1 && m.state.flash === 1) flashHits++;
      prevFlash = m.state.flash;
      expect(
        Math.max(...m.branchPulses.env, ...m.flashes.env),
      ).toBeLessThanOrEqual(1);
    });
    expect(flashHits).toBeGreaterThan(1);
    expect(flashHits).toBeLessThanOrEqual(7);
    expect(fires).toHaveLength(120); // one per step: no lockout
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
    mod.latch({ pulseBranch: 1, flash: 1 });
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBeGreaterThan(0);
    expect(mod.state.flash).toBe(1);
    mod.reset(9);
    expect(mod.state.burstLock).toBe(0);
    expect(mod.state.burst).toBe(0);
    expect(mod.state.pulseBranch).toBe(0);
    expect(mod.state.flash).toBe(0);
    expect(Math.max(...mod.branchPulses.env, ...mod.flashes.env)).toBe(0);
    run(1);
    expect(mod.state.glow).toBe(0.9);
  });
});

describe('gate hits', () => {
  it('a pulse takes cluster up to 0.6 in 0.08 s, swells nuclei slightly, holds 0.15 s, and falls back to the CV over 1.5 s', () => {
    const { mod } = make(1, false, false);
    mod.latch({ cluster: 0 });
    for (let i = 0; i < 120; i++) mod.step(STEP);
    expect(mod.state.cluster).toBe(0);
    mod.latch({ pulse: 1 });
    for (let i = 0; i < 6; i++) mod.step(STEP); // 0.1 s: past the rise, inside the hold
    expect(mod.state.cluster).toBeCloseTo(0.6, 9);
    expect(mod.state.swell).toBeCloseTo(0.2, 9);
    expect(mod.state.pulseBranch).toBe(0);
    for (let i = 0; i < 53; i++) mod.step(STEP); // 0.75 s into the 1.5 s cosine fall
    expect(mod.state.cluster).toBeCloseTo(0.3, 1);
    for (let i = 0; i < 300; i++) mod.step(STEP);
    expect(mod.state.cluster).toBe(0);
    expect(mod.state.swell).toBe(0);
    mod.latch({ cluster: 0.6, pulse: 0.5 });
    for (let i = 0; i < 6; i++) mod.step(STEP);
    // the CV slews 1/s toward 0.6: 0.1 after 0.1 s, and a half-strength hit adds half the room up to 0.6
    expect(mod.state.cluster).toBeCloseTo(0.1 + 0.5 * 0.5, 9);
  });

  it('each hit draws its own share 0.2–0.33 and fade τ 0.25–0.5 s', () => {
    const { mod } = make(3, false, false);
    const shares: number[] = [];
    const taus: number[] = [];
    for (let k = 0; k < 30; k++) {
      mod.latch({ pulseBranch: 1 });
      mod.step(STEP);
      const slot = mod.branchPulses.env.indexOf(
        Math.max(...mod.branchPulses.env),
      );
      shares.push(mod.branchPulses.share[slot]);
      let t = STEP;
      while (mod.branchPulses.env[slot] >= Math.exp(-1) || t <= 0.03) {
        mod.step(STEP);
        t += STEP;
      }
      taus.push(t - 0.03);
      for (let i = 0; i < 120; i++) mod.step(STEP);
    }
    expect(shares.every((s) => s >= 0.2 && s <= 0.33)).toBe(true);
    expect(taus.every((t) => t >= 0.25 - STEP && t <= 0.5 + STEP)).toBe(true);
    expect(new Set(shares).size).toBeGreaterThan(20);
    expect(Math.max(...taus) - Math.min(...taus)).toBeGreaterThan(0.1);
  });

  it('hits are reproducible: same seed same picks, reset starts over, another seed differs', () => {
    const picks = (mod: Modulation) => {
      const out: number[] = [];
      for (let k = 0; k < 3; k++) {
        mod.latch({ flash: 1 });
        for (let i = 0; i < 30; i++) mod.step(STEP);
        const s = Array.from(mod.flashes.env).findIndex((e, j) => {
          return e > 0 && !out.includes(mod.flashes.salt[j]);
        });
        out.push(mod.flashes.share[s], mod.flashes.salt[s]);
      }
      return out;
    };
    const a = createModulation(1, false, () => true);
    const first = picks(a);
    expect(picks(createModulation(1, false, () => true))).toEqual(first);
    a.reset(1);
    expect(picks(a)).toEqual(first);
    expect(picks(createModulation(2, false, () => true))).not.toEqual(first);
  });

  it('up to 4 hits live; a fifth takes the oldest slot', () => {
    const { mod } = make(1, false, false);
    const salts: number[] = [];
    for (let k = 0; k < 5; k++) {
      mod.latch({ pulseBranch: 1 });
      mod.step(STEP);
      if (k === 0)
        salts.push(
          mod.branchPulses.salt[mod.branchPulses.env.findIndex((e) => e > 0)],
        );
    }
    expect(Array.from(mod.branchPulses.env).every((e) => e > 0)).toBe(true);
    expect(Array.from(mod.branchPulses.salt)).not.toContain(salts[0]);
  });

  it('the readout is the strongest live hit', () => {
    const { mod } = make(1, false, false);
    for (let i = 0; i < 12; i++) {
      if (i === 0) mod.latch({ pulseBranch: 1 });
      if (i === 3) mod.latch({ pulseBranch: 0.4 });
      mod.step(STEP);
      expect(mod.state.pulseBranch).toBe(Math.max(...mod.branchPulses.env));
    }
  });

  it('a branch pulse rises in 0.03 s; a flash holds 0.04 s at its peak', () => {
    const { mod } = make(1, false, false);
    mod.latch({ pulseBranch: 1 });
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBeCloseTo(STEP / 0.03, 9);
    mod.step(STEP);
    expect(mod.state.pulseBranch).toBeGreaterThan(0.97);
    expect(mod.state.pulseBranch).toBeLessThanOrEqual(1);

    const f = make(1, false, false).mod;
    f.latch({ flash: 1 });
    f.step(STEP);
    expect(f.state.flash).toBe(1);
    f.step(STEP);
    expect(f.state.flash).toBe(1);
    f.step(STEP);
    f.step(STEP);
    expect(f.state.flash).toBeLessThan(1);
  });
});
