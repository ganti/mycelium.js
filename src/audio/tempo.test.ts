import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { findTempo } from './tempo';

const SR = 44100;

/** A drum kit over a quiet noise floor; each part lists where it hits within a bar, in beats. */
function song(
  seconds: number,
  bpm: number,
  first: number,
  parts: {
    bar?: number;
    kick?: [at: number, amp: number][];
    snare?: number[];
    hats?: number[];
    tone?: number;
    pause?: [number, number];
  } = {},
) {
  const { bar = 1, kick = [[0, 0.8]], snare = [], hats = [], tone = 0 } = parts;
  const [p0, p1] = parts.pause ?? [seconds, seconds];
  const rnd = createRandom(3);
  const x = new Float32Array(seconds * SR).map(
    (_, i) =>
      (rnd() - 0.5) * 0.01 + tone * Math.sin((2 * Math.PI * 55 * i) / SR),
  );
  const put = (t: number, len: number, wave: (i: number) => number) => {
    const s = Math.round(t * SR);
    const n = len * SR;
    for (let i = 0; i < n && s + i < x.length; i++)
      x[s + i] += wave(i) * (1 - i / n);
  };
  const sine = (hz: number, amp: number) => (i: number) =>
    amp * Math.sin((2 * Math.PI * hz * i) / SR);
  const beat = 60 / bpm;
  const times: number[] = [];
  for (let k = 0; first + k * beat < seconds; k++) {
    const t = first + k * beat;
    times.push(t);
    if (k % bar) continue;
    for (const [at, amp] of kick) {
      const u = t + at * beat;
      if (u < p0 || u > p1) put(u, 0.12, sine(60, amp));
    }
    for (const at of snare) put(t + at * beat, 0.1, () => (rnd() - 0.5) * 0.8);
    for (const at of hats) put(t + at * beat, 0.03, sine(6000, 0.3));
  }
  return { x, times };
}

const worst = (times: number[], beats: ArrayLike<number>) => {
  const b = Array.from(beats);
  return Math.max(
    ...times.map((t) => Math.min(...b.map((v) => Math.abs(v - t)))),
  );
};

describe('findTempo', () => {
  for (const bpm of [97.3, 113.035, 121, 132, 170])
    it(`stays on the kick for a whole song at ${bpm} BPM`, () => {
      const { x, times } = song(180, bpm, 0.206);
      const t = findTempo(x, SR);
      expect(Math.abs(t.bpm - bpm)).toBeLessThan(0.01);
      expect(worst(times, t.beats)).toBeLessThan(0.008);
      expect(Math.abs(t.beats.length - times.length)).toBeLessThanOrEqual(1);
    });

  it('locks to the kick, not the off-beat hats, and holds through a break', () => {
    const { x, times } = song(120, 116, 0.31, { hats: [0.5], pause: [50, 70] });
    expect(worst(times, findTempo(x, SR).beats)).toBeLessThan(0.008);
  });

  it('is not fooled by a syncopated kick', () => {
    const { x, times } = song(120, 170, 0.2, {
      kick: [
        [0, 0.8],
        [0.625, 0.4],
      ],
    });
    const t = findTempo(x, SR);
    expect(Math.abs(t.bpm - 170)).toBeLessThan(0.01);
    expect(worst(times, t.beats)).toBeLessThan(0.008);
  });

  it('finds the beat without any bass', () => {
    const { x, times } = song(60, 124, 0.1, { kick: [], hats: [0] });
    const t = findTempo(x, SR);
    expect(Math.abs(t.bpm - 124)).toBeLessThan(0.05);
    expect(worst(times, t.beats)).toBeLessThan(0.008);
  });

  it('follows the snare when the bass is a held tone', () => {
    const { x, times } = song(60, 120, 0.2, {
      kick: [],
      snare: [0],
      hats: [0.5],
      tone: 0.2,
    });
    const t = findTempo(x, SR);
    expect(Math.abs(t.bpm - 120)).toBeLessThan(0.05);
    expect(worst(times, t.beats)).toBeLessThan(0.015);
  });

  for (const [bpm, bar, snare] of [
    [150, 3, [1, 2]],
    [100, 3, [1, 2]],
    [140, 4, [2]],
  ] as const)
    it(`counts beats with one kick per bar of ${bar} at ${bpm} BPM`, () => {
      const { x, times } = song(120, bpm, 0.2, { bar, snare: [...snare] });
      const t = findTempo(x, SR);
      expect(Math.abs(t.bpm - bpm)).toBeLessThan(0.05);
      expect(worst(times, t.beats)).toBeLessThan(0.015);
    });

  it('stays on the beat when a bassline plays long before the kick', () => {
    const { x, times } = song(240, 126, 0.2, {
      snare: [0],
      hats: [0.5],
      pause: [0, 192],
    });
    const rnd = createRandom(1);
    for (const beat of times.slice(0, -4)) {
      const from = Math.round(
        (beat + (Math.floor(rnd() * 8) / 8) * (60 / 126)) * SR,
      );
      const n = (60 / 126) * (0.3 + rnd()) * SR;
      const hz = 40 + rnd() * 50;
      for (let i = 0; i < n; i++)
        x[from + i] +=
          0.35 *
          Math.sin((2 * Math.PI * hz * i) / SR) *
          Math.min(1, i / 100, (n - i) / 400);
    }
    const t = findTempo(x, SR);
    expect(Math.abs(t.bpm - 126)).toBeLessThan(0.01);
    expect(worst(times, t.beats)).toBeLessThan(0.015);
  });

  it('keeps a beat at the very start', () => {
    expect(findTempo(song(60, 120, 0).x, SR).beats[0]).toBeLessThan(0.008);
  });

  it('works at 48 kHz', () => {
    const n = 60 * 48000;
    const x = new Float32Array(n);
    for (let t = 0.25; t < 60; t += 0.5)
      for (let i = 0; i < 4800 && t * 48000 + i < n; i++)
        x[t * 48000 + i] = Math.sin((2 * Math.PI * 60 * i) / 48000);
    const r = findTempo(x, 48000);
    expect(Math.abs(r.bpm - 120)).toBeLessThan(0.02);
    expect(Math.abs(r.beats[0] - 0.25)).toBeLessThan(0.008);
  });

  it('keeps the tempo of soft drums played by hand, even in a short clip', () => {
    const rnd = createRandom(11);
    const x = new Float32Array(20 * SR).map(() => (rnd() - 0.5) * 0.02);
    const late = () => (rnd() - 0.5) * 0.04;
    const put = (t: number, len: number, wave: (i: number) => number) => {
      const s = Math.round(t * SR);
      const n = len * SR;
      for (let i = 0; i < n && s + i < x.length; i++)
        x[s + i] += wave(i) * Math.min(1, i / 400) * (1 - i / n);
    };
    for (let k = 0; k < 38; k++) {
      const t = 0.3 + k * 0.5;
      if (k % 2) put(t + late(), 0.12, () => (rnd() - 0.5) * 0.15);
      else
        put(
          t + late(),
          0.15,
          (i) => 0.2 * Math.sin((2 * Math.PI * 60 * i) / SR),
        );
      put(t + 0.25 + late(), 0.05, () => (rnd() - 0.5) * 0.06);
    }
    expect(Math.abs(findTempo(x, SR).bpm - 120)).toBeLessThan(0.3);
  });

  const beatless: Record<string, () => Float32Array> = {
    'white noise': () => {
      const rnd = createRandom(2);
      return new Float32Array(120 * SR).map(() => rnd() - 0.5);
    },
    'bass hits at random times': () => {
      const rnd = createRandom(2);
      const x = new Float32Array(120 * SR);
      for (let t = 0.2; t < 119; t += 0.1 + rnd() * 0.9) {
        const s = Math.round(t * SR);
        const hz = 50 + rnd() * 50;
        for (let i = 0; i < 5000; i++)
          x[s + i] +=
            0.6 * Math.sin((2 * Math.PI * hz * i) / SR) * (1 - i / 5000);
      }
      return x;
    },
    'a few notes at random times': () => {
      const rnd = createRandom(2);
      const x = new Float32Array(240 * SR);
      for (let t = 0.3; t < 238; t += 1 + rnd() * 3) {
        const s = Math.round(t * SR);
        const hz = 60 + rnd() * 400;
        for (let i = 0; i < SR; i++)
          x[s + i] +=
            0.4 *
            Math.sin((2 * Math.PI * hz * i) / SR) *
            Math.min(1, i / 200) *
            (1 - i / SR);
      }
      return x;
    },
    'two booms over quiet noise': () => {
      const rnd = createRandom(2);
      const x = new Float32Array(180 * SR).map(() => (rnd() - 0.5) * 0.03);
      for (const t of [51.3, 128.8])
        for (let i = 0; i < SR; i++)
          x[Math.round(t * SR) + i] +=
            0.8 * Math.sin((2 * Math.PI * 50 * i) / SR) * (1 - i / SR);
      return x;
    },
    'a slow pad': () => {
      const rnd = createRandom(2);
      return new Float32Array(120 * SR).map(
        (_, i) =>
          0.3 *
            Math.sin((2 * Math.PI * 220 * i) / SR) *
            (1 + 0.5 * Math.sin((0.7 * i) / SR)) +
          (rnd() - 0.5) * 0.02,
      );
    },
  };
  for (const [name, make] of Object.entries(beatless))
    it(`finds no beat in ${name}`, () => {
      const t = findTempo(make(), SR);
      expect(t.bpm).toBe(0);
      expect(t.beats.length).toBe(0);
    });

  it('has no tempo in silence or a fragment', () => {
    for (const n of [0, 100, SR / 2, 5 * SR]) {
      const t = findTempo(new Float32Array(n), SR);
      expect(t.bpm).toBe(0);
      expect(t.beats.length).toBe(0);
    }
  });
});
