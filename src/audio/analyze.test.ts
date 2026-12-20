import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { analyze, createAnalyzer, mixDown, setCrossover } from './analyze';
// @ts-expect-error plain JS oracle without types
import { analyse, eqCurves } from './mockup-reference.js';
import { findTempo } from './tempo';

const SR = 44100;

function noise(n: number, seed: number, amp: number): Float32Array {
  const rnd = createRandom(seed);
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = (rnd() * 2 - 1) * amp;
  return a;
}

function mix(seconds: number): Float32Array {
  const a = noise(seconds * SR, 7, 0.05);
  for (let t = 0; t < seconds; t += 0.5) {
    const s = Math.round(t * SR);
    for (let i = 0; i < 0.08 * SR; i++)
      a[s + i] += 0.6 * Math.sin((2 * Math.PI * 60 * i) / SR);
  }
  for (let t = 0; t < seconds; t += 0.25) {
    const s = Math.round(t * SR);
    for (let i = 0; i < 0.01 * SR; i++)
      a[s + i] += 0.4 * Math.sin((2 * Math.PI * 3000 * i) / SR);
  }
  return a;
}

function clicks(
  seconds: number,
  bpm: number,
): { x: Float32Array; times: number[] } {
  const x = new Float32Array(seconds * SR);
  const times: number[] = [];
  for (let t = 0.105; t < seconds - 0.2; t += 60 / bpm) {
    times.push(t);
    const s = Math.round(t * SR);
    for (let i = 0; i < 0.06 * SR; i++)
      x[s + i] =
        0.8 * Math.sin((2 * Math.PI * 80 * i) / SR) * (1 - i / (0.06 * SR));
  }
  return { x, times };
}

const mean = (a: ArrayLike<number>) =>
  Array.from(a).reduce((s, v) => s + v, 0) / a.length;
const maxDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  expect(a.length).toBe(b.length);
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

describe('analyze', () => {
  it('BPM does not depend on the crossover', () => {
    const x = mix(10);
    const a = analyze(x, SR, [40, 2000]);
    const b = analyze(x, SR, [600, 2000]);
    expect(a.bpm).toBe(b.bpm);
    expect(Array.from(a.beats)).toEqual(Array.from(b.beats));
  });

  it('takes tempo and beats from findTempo', () => {
    const x = mix(20);
    const a = analyze(x, SR);
    const t = findTempo(x, SR);
    expect(t.beats.length).toBeGreaterThan(30);
    expect(a.bpm).toBe(t.bpm);
    expect(Array.from(a.beats)).toEqual(Array.from(t.beats));
  });

  it('parity with the mockup, except the tempo', () => {
    const x = mix(20);
    const ref = analyse({
      sampleRate: SR,
      length: x.length,
      numberOfChannels: 1,
      getChannelData: () => x,
    });
    eqCurves(ref, [150, 2000]);
    const a = analyze(x, SR, [150, 2000]);
    expect(a.onsets.length).toBe(ref.onsets.length);
    for (let i = 0; i < ref.onsets.length; i++) {
      const [t, s] = ref.onsets[i];
      expect(Math.abs(a.onsets[i] - t)).toBeLessThan(1e-9);
      expect(Math.abs(a.onsetStrength[i] - s)).toBeLessThan(1e-5);
    }
    for (const k of [
      'loud',
      'low',
      'mid',
      'high',
      'bright',
      'flux',
      'spec',
    ] as const) {
      expect(maxDiff(a[k], ref[k]), k).toBeLessThan(1e-5);
    }
  });

  it('a click track gives its tempo', () => {
    const { x, times } = clicks(20, 120);
    const a = analyze(x, SR);
    expect(Math.abs(a.bpm - 120)).toBeLessThan(1);
    const hit = times.filter((t) =>
      Array.from(a.onsets).some((o) => Math.abs(o - t) <= 0.02),
    );
    expect(hit.length / times.length).toBeGreaterThanOrEqual(0.9);
  });

  it('a low sine lands in low', () => {
    const n = 5 * SR;
    const x = noise(n, 5, 0.003);
    for (let i = 0; i < n; i++)
      x[i] +=
        (0.1 + 0.8 * Math.sqrt(i / n)) * Math.sin((2 * Math.PI * 60 * i) / SR);
    const a = analyze(x, SR);
    expect(mean(a.low)).toBeGreaterThan(mean(a.high) + 0.3);
  });

  it('setCrossover moves the split', () => {
    const x = mix(8);
    const a = analyze(x, SR, [150, 2000]);
    const first = Float32Array.from(a.low);
    setCrossover(a, [40, 2000]);
    expect(Math.abs(mean(a.low) - mean(first))).toBeGreaterThan(1e-3);
    expect(a.crossover).toEqual([40, 2000]);
    setCrossover(a, [150, 2000]);
    expect(maxDiff(a.low, first)).toBeLessThan(1e-6);
  });

  it('silence and noise give finite results', () => {
    for (const x of [
      new Float32Array(5 * SR),
      noise(5 * SR, 3, 0.5),
      new Float32Array(100),
    ]) {
      const a = analyze(x, SR);
      expect(Number.isFinite(a.bpm)).toBe(true);
      for (const [k, v] of Object.entries(a)) {
        if (ArrayBuffer.isView(v))
          expect(Array.from(v as Float32Array).every(Number.isFinite), k).toBe(
            true,
          );
      }
    }
  });

  it('createAnalyzer in slices equals analyze', () => {
    const x = mix(6);
    const an = createAnalyzer(x, SR);
    while (!an.step(100));
    const a = an.result();
    const b = analyze(x, SR);
    expect(a.bpm).toBe(b.bpm);
    for (const k of [
      'beats',
      'onsets',
      'loud',
      'low',
      'mid',
      'high',
      'spec',
      'fine',
      'waveMax',
    ] as const) {
      expect(maxDiff(a[k], b[k]), k).toBe(0);
    }
  });

  it('mixDown averages channels', () => {
    const m = mixDown([Float32Array.of(1, 0), Float32Array.of(0, 1)]);
    expect(Array.from(m)).toEqual([0.5, 0.5]);
  });
});
