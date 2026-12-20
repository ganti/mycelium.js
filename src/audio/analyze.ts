import { createFft } from './fft.js';
import { findTempo } from './tempo.js';

const NFFT = 1024;
const BANDS = 56;
const EQB = 72;

export interface Analysis {
  dt: number;
  frames: number;
  duration: number;
  bpm: number;
  beats: Float64Array;
  onsets: Float64Array;
  onsetStrength: Float64Array;
  loud: Float32Array;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  bright: Float32Array;
  flux: Float32Array;
  rmsDb: Float32Array;
  centroid: Float32Array;
  spec: Float32Array;
  specMean: Float32Array;
  waveMin: Float32Array;
  waveMax: Float32Array;
  waveRms: Float32Array;
  fine: Float32Array;
  fineHz: Float32Array;
  crossover: [number, number];
}

const fft = createFft(NFFT);
const win = new Float32Array(NFFT).map(
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NFFT - 1)),
);

const pct = (a: Float32Array, p: number) => {
  const s = Float32Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

const normRange = (a: Float32Array, lo: number, hi: number) => {
  const o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++)
    o[i] = Math.max(0, Math.min(1, (a[i] - lo) / (hi - lo || 1)));
  return o;
};

const bandNorm = (a: Float32Array) => normRange(a, pct(a, 0.03), pct(a, 0.995));

export function mixDown(channels: Float32Array[]): Float32Array {
  const mono = new Float32Array(channels[0]?.length ?? 0);
  for (const d of channels)
    for (let i = 0; i < mono.length; i++) mono[i] += d[i] / channels.length;
  return mono;
}

export function setCrossover(a: Analysis, crossover: [number, number]): void {
  const { fine, fineHz, frames } = a;
  const lo = new Float32Array(frames);
  const md = new Float32Array(frames);
  const hi = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < EQB; k++) {
      const p = fine[f * EQB + k];
      if (fineHz[k] < crossover[0]) x += p;
      else if (fineHz[k] < crossover[1]) y += p;
      else z += p;
    }
    lo[f] = 10 * Math.log10(x + 1e-12);
    md[f] = 10 * Math.log10(y + 1e-12);
    hi[f] = 10 * Math.log10(z + 1e-12);
  }
  a.low.set(bandNorm(lo));
  a.mid.set(bandNorm(md));
  a.high.set(bandNorm(hi));
  a.crossover = [crossover[0], crossover[1]];
}

export function createAnalyzer(
  mono: Float32Array,
  sampleRate: number,
  crossover: [number, number] = [150, 2000],
): { step(frames: number): boolean; result(): Analysis } {
  const sr = sampleRate;
  const hop = Math.round(sr * 0.02);
  const dt = hop / sr;
  const nF = Math.max(0, Math.floor((mono.length - NFFT) / hop));
  const binHz = sr / NFFT;
  const edges: number[] = [];
  for (let b = 0; b <= BANDS; b++)
    edges.push(
      Math.max(1, Math.round((40 * (16000 / 40) ** (b / BANDS)) / binHz)),
    );
  const spec = new Float32Array(nF * BANDS);
  const rmsDb = new Float32Array(nF);
  const cent = new Float32Array(nF);
  const flux = new Float32Array(nF);
  const wmin = new Float32Array(nF);
  const wmax = new Float32Array(nF);
  const wrms = new Float32Array(nF);
  const fine = new Float32Array(nF * EQB);
  const fineHz = new Float32Array(EQB);
  const eqK: number[] = [];
  for (let b = 0; b <= EQB; b++)
    eqK.push(Math.max(1, Math.round((20 * 1000 ** (b / EQB)) / binHz)));
  for (let b = 0; b < EQB; b++) fineHz[b] = 20 * 1000 ** ((b + 0.5) / EQB);
  const re = new Float32Array(NFFT);
  const im = new Float32Array(NFFT);
  const prev = new Float32Array(NFFT / 2);
  let f = 0;
  let tempo: ReturnType<typeof findTempo> | null = null;
  let out: Analysis | null = null;

  function frame(f: number) {
    const o = f * hop;
    let sq = 0;
    let mn = 1;
    let mx = -1;
    for (let i = 0; i < hop; i++) {
      const v = mono[o + i];
      sq += v * v;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    wmin[f] = mn;
    wmax[f] = mx;
    wrms[f] = Math.sqrt(sq / hop);
    rmsDb[f] = 20 * Math.log10(wrms[f] + 1e-9);
    for (let i = 0; i < NFFT; i++) {
      re[i] = mono[o + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    let num = 0;
    let den = 0;
    let fl = 0;
    for (let k = 1; k < NFFT / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      const m = Math.sqrt(p);
      num += k * binHz * m;
      den += m;
      const lm = Math.log1p(m * 10);
      const d = lm - prev[k];
      if (d > 0) fl += d;
      prev[k] = lm;
    }
    cent[f] = den > 0 ? num / den : 0;
    flux[f] = fl;
    for (let b = 0; b < BANDS; b++) {
      let p = 0;
      const k0 = edges[b];
      const k1 = Math.max(k0 + 1, edges[b + 1]);
      for (let k = k0; k < k1 && k < NFFT / 2; k++)
        p += re[k] * re[k] + im[k] * im[k];
      spec[f * BANDS + b] = 10 * Math.log10(p / (k1 - k0) + 1e-12);
    }
    for (let b = 0; b < EQB; b++) {
      let p = 0;
      for (let k = eqK[b]; k < eqK[b + 1] && k < NFFT / 2; k++)
        p += re[k] * re[k] + im[k] * im[k];
      fine[f * EQB + b] = p;
    }
  }

  function finish({ bpm, beats }: ReturnType<typeof findTempo>): Analysis {
    const sLo = pct(spec, 0.05);
    const sHi = pct(spec, 0.995);
    for (let i = 0; i < spec.length; i++)
      spec[i] = Math.max(0, Math.min(1, (spec[i] - sLo) / (sHi - sLo || 1)));
    const loud = normRange(rmsDb, -48, 0);
    const bright = new Float32Array(nF).map((_, i) =>
      Math.max(
        0,
        Math.min(
          1,
          Math.log2(Math.max(200, cent[i]) / 200) / Math.log2(8000 / 200),
        ),
      ),
    );
    const fluxN = normRange(flux, 0, pct(flux, 0.995));

    const onT: number[] = [];
    const onS: number[] = [];
    const Wn = Math.round(0.5 / dt);
    let last = -1e9;
    for (let f = 1; f < nF - 1; f++) {
      let s = 0;
      let s2 = 0;
      let c = 0;
      for (let k = Math.max(0, f - Wn); k < Math.min(nF, f + Wn); k++) {
        s += fluxN[k];
        s2 += fluxN[k] ** 2;
        c++;
      }
      const m = s / c;
      const sd = Math.sqrt(Math.max(0, s2 / c - m * m));
      const thr = m + 1.5 * sd + 0.02;
      if (
        fluxN[f] > thr &&
        fluxN[f] >= fluxN[f - 1] &&
        fluxN[f] >= fluxN[f + 1] &&
        (f - last) * dt >= 0.05
      ) {
        onT.push(f * dt);
        onS.push(Math.min(1, fluxN[f]));
        last = f;
      }
    }

    const specMean = new Float32Array(BANDS);
    for (let f = 0; f < nF; f++)
      for (let b = 0; b < BANDS; b++) specMean[b] += spec[f * BANDS + b] / nF;

    const a: Analysis = {
      dt,
      frames: nF,
      duration: nF * dt,
      bpm,
      beats,
      onsets: Float64Array.from(onT),
      onsetStrength: Float64Array.from(onS),
      loud,
      low: new Float32Array(nF),
      mid: new Float32Array(nF),
      high: new Float32Array(nF),
      bright,
      flux: fluxN,
      rmsDb,
      centroid: cent,
      spec,
      specMean,
      waveMin: wmin,
      waveMax: wmax,
      waveRms: wrms,
      fine,
      fineHz,
      crossover: [crossover[0], crossover[1]],
    };
    setCrossover(a, crossover);
    return a;
  }

  return {
    step(n) {
      for (const end = Math.min(nF, f + n); f < end; f++) frame(f);
      if (f < nF) return false;
      // a step of its own, so the page gets a breath between the two long parts
      if (!tempo) {
        tempo = findTempo(mono, sr);
        return false;
      }
      out ??= finish(tempo);
      return true;
    },
    result() {
      if (!out) throw new Error('analysis not finished');
      return out;
    },
  };
}

export function analyze(
  samples: Float32Array,
  sampleRate: number,
  crossover?: [number, number],
): Analysis {
  const an = createAnalyzer(samples, sampleRate, crossover);
  while (!an.step(Number.POSITIVE_INFINITY));
  return an.result();
}
