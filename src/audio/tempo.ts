const MIN_BPM = 90;
const MAX_BPM = 180;
/** Envelope step for the tempo search; the beat position uses 1 ms. */
const COARSE_MS = 5;
/** Half the width of the attack comparison and of the fold smoothing, ms. */
const ATTACK_MS = 20;
const SMOOTH_MS = 6;
/** Bass power below this share of the treble power is leakage, not bass. */
const NO_BASS = 0.05;
/** How far the bass attacks must pile up over an even spread to set the beat; under a held tone they stay near 1 to 2. */
const BASS_LEADS = 2.5;
/** Attacks closer together than this count as one hit. */
const HIT_MS = 50;
/** Evidence a beat needs: chance reaches about 5, whole songs start at about 20, short clips at about 8. */
const MIN_EVIDENCE = 7.5;
/** Beats over which the rough tempo has to repeat. */
const REPEATS = 4;
const TREBLE_WEIGHT = 2;
const BLOCK_MS = 1000;

/** How much louder the 20 ms after each millisecond are than the 20 ms before. */
function attacks(power: Float64Array): Float32Array {
  const n = power.length - 1;
  const out = new Float32Array(n);
  for (let i = ATTACK_MS; i < n - ATTACK_MS; i++) {
    const after = power[i + ATTACK_MS] - power[i];
    const before = power[i] - power[i - ATTACK_MS];
    out[i] = Math.max(0, Math.sqrt(after) - Math.sqrt(before));
  }
  return out;
}

/** Attack strength per millisecond below 150 Hz and above 4 kHz. */
function bands(mono: Float32Array, sampleRate: number) {
  const n = Math.floor((mono.length / sampleRate) * 1000);
  // running totals of power, so any span is one subtraction
  const low = new Float64Array(n + 1);
  const high = new Float64Array(n + 1);
  const kl = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate);
  const kh = 1 - Math.exp((-2 * Math.PI * 4000) / sampleRate);
  let l1 = 0;
  let l2 = 0;
  let h = 0;
  let i = 0;
  for (let ms = 0; ms < n; ms++) {
    let pl = 0;
    let ph = 0;
    for (const end = ((ms + 1) * sampleRate) / 1000; i < end; i++) {
      const v = mono[i] ?? 0;
      l1 += kl * (v - l1);
      l2 += kl * (l1 - l2);
      h += kh * (v - h);
      pl += l2 * l2;
      ph += (v - h) * (v - h);
    }
    low[ms + 1] = low[ms] + pl;
    high[ms + 1] = high[ms] + ph;
  }
  return {
    bass: attacks(low),
    treble: attacks(high),
    hasBass: low[n] > NO_BASS * high[n],
  };
}

function coarsen(env: Float32Array): Float32Array {
  const out = new Float32Array(Math.floor(env.length / COARSE_MS));
  for (let i = 0; i < out.length * COARSE_MS; i++)
    out[Math.floor(i / COARSE_MS)] += env[i];
  return out;
}

/** How alike the envelope is to itself each lag later: 0 by chance, 1 identical. */
function repeats(env: Float32Array, lags: number): Float64Array {
  const out = new Float64Array(lags);
  let mean = 0;
  let square = 0;
  for (const v of env) {
    mean += v / env.length;
    square += (v * v) / env.length;
  }
  const variance = square - mean * mean;
  if (!(variance > 0)) return out;
  for (let l = 1; l < lags; l++) {
    let s = 0;
    for (let i = l; i < env.length; i++) s += env[i] * env[i - l];
    out[l] = (s / (env.length - l) - mean * mean) / variance;
  }
  return out;
}

/**
 * The beat in envelope steps, rounded; 0 when nothing repeats. Several beats in both bands have to agree:
 * a syncopated kick, or one kick per bar, also repeats at lags that are no beat.
 */
function roughPeriod(bass: Float32Array, treble: Float32Array): number {
  const max = Math.round(60000 / MIN_BPM / COARSE_MS);
  const lags = REPEATS * (max + 1);
  const b = repeats(bass, lags);
  const t = repeats(treble, lags);
  let best = 0;
  let lag = 0;
  for (let l = Math.round(60000 / MAX_BPM / COARSE_MS); l <= max; l++) {
    let s = 0;
    for (let m = 1; m <= REPEATS; m++) {
      // the true beat lies up to half a step away, so m beats on it lies up to m / 2 steps away
      let top = Number.NEGATIVE_INFINITY;
      for (let k = m * l - (m >> 1); k <= m * l + (m >> 1); k++)
        top = Math.max(top, b[k] + TREBLE_WEIGHT * t[k]);
      s += top;
    }
    if (s > best) {
      best = s;
      lag = l;
    }
  }
  return lag;
}

/**
 * The exact period near the rough one, ms. Every beat of the song counts at once, so an error that would
 * drift by a fraction of a beat before the end already scores lower.
 */
function exactPeriod(env: Float32Array, rough: number): number {
  const size = BLOCK_MS / COARSE_MS;
  const blocks = Math.ceil(env.length / size);
  const base = COARSE_MS / rough;
  // each harmonic turned back by the rough tempo: what is left turns so slowly that 1 s sums keep it
  const harmonics = [1, 2, 4].map((h) => {
    const re = new Float64Array(blocks);
    const im = new Float64Array(blocks);
    for (let i = 0; i < env.length; i++) {
      const a = 2 * Math.PI * h * base * i;
      re[Math.floor(i / size)] += env[i] * Math.cos(a);
      im[Math.floor(i / size)] -= env[i] * Math.sin(a);
    }
    return { h, re, im };
  });
  const strength = (off: number, upTo: number) => {
    let sum = 0;
    for (const { h, re, im } of harmonics) {
      if (h > upTo) break;
      let x = 0;
      let y = 0;
      for (let b = 0; b < blocks; b++) {
        const a = 2 * Math.PI * h * off * b * size;
        const c = Math.cos(a);
        const s = Math.sin(a);
        x += re[b] * c + im[b] * s;
        y += im[b] * c - re[b] * s;
      }
      sum += Math.hypot(x, y);
    }
    return sum;
  };
  const scan = (mid: number, reach: number, step: number, upTo: number) => {
    const n = Math.ceil(reach / step);
    const score = new Float64Array(2 * n + 1);
    let b = 0;
    for (let i = 0; i < score.length; i++) {
      score[i] = strength(mid + (i - n) * step, upTo);
      if (score[i] > score[b]) b = i;
    }
    const p = score[b - 1] ?? score[b];
    const q = score[b + 1] ?? score[b];
    const bend = p - 2 * score[b] + q;
    return mid + (b - n + (bend < 0 ? (p - q) / (2 * bend) : 0)) * step;
  };
  const width = 1 / env.length;
  // half beats too: a section shifted by half a beat cancels the beat itself
  const near = scan(0, 0.02 * base, width / 4, 2);
  return COARSE_MS / (base + scan(near, width / 4, width / 32, 4));
}

/**
 * Where in the period the attacks pile up, ms, how far over an even spread, and the evidence for a beat: the
 * log of how unlikely it is that so many hits meet there by chance. A few notes line up with some grid easily.
 */
function pile(env: Float32Array, period: number) {
  const n = Math.ceil(period);
  const fold = new Float64Array(n);
  const hits = new Float64Array(Math.ceil(env.length / HIT_MS));
  for (let i = 0; i < env.length; i++) {
    fold[Math.floor(i % period)] += env[i];
    hits[Math.floor(i / HIT_MS)] += env[i];
  }
  let best = 0;
  let at = 0;
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let k = -SMOOTH_MS; k <= SMOOTH_MS; k++) s += fold[(j + k + n) % n];
    if (s > best) {
      best = s;
      at = j;
    }
  }
  let total = 0;
  let square = 0;
  for (const h of hits) {
    total += h;
    square += h * h;
  }
  if (!(square > 0)) return { at, over: 0, evidence: 0 };
  // as many equal hits as these of mixed strength are worth
  const count = (total * total) / square;
  const expected = (count * (2 * SMOOTH_MS + 1)) / n;
  const found = (count * best) / total;
  const over = found / expected;
  return {
    at,
    over,
    evidence: found * Math.log(over) - (found - expected),
  };
}

/** The song's steady tempo and its beat times in seconds; bpm 0 and no beats when there is none. */
export function findTempo(
  mono: Float32Array,
  sampleRate: number,
): { bpm: number; beats: Float64Array } {
  // shortcut: one steady tempo per song, follow it section by section if live recordings matter
  const none = { bpm: 0, beats: new Float64Array(0) };
  const { bass, treble, hasBass } = bands(mono, sampleRate);
  if (bass.length < (2 * REPEATS * 60000) / MIN_BPM) return none;
  const bassSteps = coarsen(bass);
  const trebleSteps = coarsen(treble);
  const rough = roughPeriod(bassSteps, trebleSteps) * COARSE_MS;
  if (!rough) return none;
  const steady = exactPeriod(trebleSteps, rough);
  let period = exactPeriod(bassSteps, rough);
  let beat = pile(bass, period);
  // a bassline without a kick drifts off the beat: the treble's tempo wins where the bass fits it better
  const onSteady = pile(bass, steady);
  if (onSteady.over > beat.over) {
    period = steady;
    beat = onSteady;
  }
  // one band sets the start: mixed, off-beat hats would pull it away from the kick
  if (!hasBass || beat.over < BASS_LEADS) {
    period = steady;
    beat = pile(treble, steady);
  }
  if (beat.evidence < MIN_EVIDENCE) return none;
  // just before the end of the period is a beat at 0
  const first = period - beat.at <= SMOOTH_MS ? 0 : beat.at;
  const beats: number[] = [];
  for (let t = first; t < bass.length; t += period) beats.push(t / 1000);
  return { bpm: 60000 / period, beats: Float64Array.from(beats) };
}
