// Test-only: the DAW mockup's analysis, kept as the parity oracle for analyze.ts.
const NFFT = 1024,
  BANDS = 56,
  EQB = 72;
function fftSetup(n) {
  const rev = new Uint32Array(n),
    b = Math.log2(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let k = 0; k < b; k++) r |= ((i >> k) & 1) << (b - 1 - k);
    rev[i] = r;
  }
  const cos = new Float32Array(n / 2),
    sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  return { rev, cos, sin };
}
const F = fftSetup(NFFT),
  win = new Float32Array(NFFT).map(
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (NFFT - 1)),
  );
function fft(re, im) {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    const j = F.rev[i];
    if (j > i) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1,
      step = n / size;
    for (let s = 0; s < n; s += size)
      for (let k = 0; k < half; k++) {
        const c = F.cos[k * step],
          si = F.sin[k * step],
          a = s + k,
          b = a + half;
        const tr = re[b] * c - im[b] * si,
          ti = re[b] * si + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
  }
}
const pct = (a, p) => {
  const s = Float32Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const normRange = (a, lo, hi) => {
  const o = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++)
    o[i] = Math.max(0, Math.min(1, (a[i] - lo) / (hi - lo || 1)));
  return o;
};
export function analyse(buf) {
  const sr = buf.sampleRate,
    hop = Math.round(sr * 0.02),
    DT = hop / sr,
    n = buf.length,
    nF = Math.floor((n - NFFT) / hop);
  const mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += d[i] / buf.numberOfChannels;
  }
  const binHz = sr / NFFT,
    edges = [];
  for (let b = 0; b <= BANDS; b++)
    edges.push(
      Math.max(1, Math.round((40 * (16000 / 40) ** (b / BANDS)) / binHz)),
    );
  const spec = new Float32Array(nF * BANDS),
    rmsDb = new Float32Array(nF),
    lowDb = new Float32Array(nF),
    midDb = new Float32Array(nF),
    highDb = new Float32Array(nF),
    cent = new Float32Array(nF),
    flux = new Float32Array(nF);
  const wmin = new Float32Array(nF),
    wmax = new Float32Array(nF),
    wrms = new Float32Array(nF);
  const eqPow = new Float32Array(nF * EQB),
    eqHz = new Float32Array(EQB),
    eqK = [];
  for (let b = 0; b <= EQB; b++)
    eqK.push(Math.max(1, Math.round((20 * 1000 ** (b / EQB)) / binHz)));
  for (let b = 0; b < EQB; b++) eqHz[b] = 20 * 1000 ** ((b + 0.5) / EQB);
  const re = new Float32Array(NFFT),
    im = new Float32Array(NFFT),
    prev = new Float32Array(NFFT / 2),
    bin = (hz) => Math.round(hz / binHz);
  const b150 = bin(150),
    b2k = bin(2000),
    b20k = Math.min(NFFT / 2, bin(20000));
  for (let f = 0; f < nF; f++) {
    const o = f * hop;
    let sq = 0,
      mn = 1,
      mx = -1;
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
    let lo = 0,
      md = 0,
      hi = 0,
      num = 0,
      den = 0,
      fl = 0;
    for (let k = 1; k < NFFT / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k],
        m = Math.sqrt(p);
      if (k <= b150) lo += p;
      else if (k <= b2k) md += p;
      else if (k <= b20k) hi += p;
      num += k * binHz * m;
      den += m;
      const lm = Math.log1p(m * 10);
      const d = lm - prev[k];
      if (d > 0) fl += d;
      prev[k] = lm;
    }
    lowDb[f] = 10 * Math.log10(lo + 1e-12);
    midDb[f] = 10 * Math.log10(md + 1e-12);
    highDb[f] = 10 * Math.log10(hi + 1e-12);
    cent[f] = den > 0 ? num / den : 0;
    flux[f] = fl;
    for (let b = 0; b < BANDS; b++) {
      let p = 0;
      const k0 = edges[b],
        k1 = Math.max(k0 + 1, edges[b + 1]);
      for (let k = k0; k < k1 && k < NFFT / 2; k++)
        p += re[k] * re[k] + im[k] * im[k];
      spec[f * BANDS + b] = 10 * Math.log10(p / (k1 - k0) + 1e-12);
    }
    for (let b = 0; b < EQB; b++) {
      let p = 0;
      for (let k = eqK[b]; k < eqK[b + 1] && k < NFFT / 2; k++)
        p += re[k] * re[k] + im[k] * im[k];
      eqPow[f * EQB + b] = p;
    }
  }
  const sLo = pct(spec, 0.05),
    sHi = pct(spec, 0.995);
  for (let i = 0; i < spec.length; i++)
    spec[i] = Math.max(0, Math.min(1, (spec[i] - sLo) / (sHi - sLo)));
  const bandN = (a) => normRange(a, pct(a, 0.03), pct(a, 0.995));
  const loud = normRange(rmsDb, -48, 0),
    low = bandN(lowDb),
    mid = bandN(midDb),
    high = bandN(highDb);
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
  // onsets: flux peaks over a running mean + 1.5 sd (1 s window), at least 50 ms apart
  const onsets = [];
  const Wn = Math.round(0.5 / DT);
  let last = -1e9;
  for (let f = 1; f < nF - 1; f++) {
    let s = 0,
      s2 = 0,
      c = 0;
    for (let k = Math.max(0, f - Wn); k < Math.min(nF, f + Wn); k++) {
      s += fluxN[k];
      s2 += fluxN[k] ** 2;
      c++;
    }
    const m = s / c,
      sd = Math.sqrt(Math.max(0, s2 / c - m * m)),
      thr = m + 1.5 * sd + 0.02;
    if (
      fluxN[f] > thr &&
      fluxN[f] >= fluxN[f - 1] &&
      fluxN[f] >= fluxN[f + 1] &&
      (f - last) * DT >= 0.05
    ) {
      onsets.push([f * DT, Math.min(1, fluxN[f])]);
      last = f;
    }
  }
  // beats: autocorrelate the low-band rise over 90–180 BPM, then the phase with the most low-band rise
  const lowRise = new Float32Array(nF);
  for (let f = 1; f < nF; f++)
    lowRise[f] =
      Math.max(0, low[f] - low[f - 1]) +
      0.5 * Math.max(0, fluxN[f] - fluxN[f - 1]);
  let bestLag = 0,
    best = -1;
  for (
    let lag = Math.round(60 / 180 / DT);
    lag <= Math.round(60 / 90 / DT);
    lag++
  ) {
    let s = 0;
    for (let f = lag; f < nF; f++) s += lowRise[f] * lowRise[f - lag];
    s /= nF - lag;
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  // refine the period to sub-frame precision with a parabola through the neighbours
  const ac = (lag) => {
    let s = 0;
    for (let f = lag; f < nF; f++) s += lowRise[f] * lowRise[f - lag];
    return s / (nF - lag);
  };
  const y0 = ac(bestLag - 1),
    y1 = ac(bestLag),
    y2 = ac(bestLag + 1),
    adj = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1),
    period = (bestLag + Math.max(-0.5, Math.min(0.5, adj))) * DT;
  let bestPh = 0,
    bs = -1;
  for (let ph = 0; ph < period; ph += DT / 2) {
    let s = 0;
    for (let t = ph; t < nF * DT; t += period)
      s += lowRise[Math.round(t / DT)] || 0;
    if (s > bs) {
      bs = s;
      bestPh = ph;
    }
  }
  const beats = [];
  for (let t = bestPh; t < nF * DT; t += period) beats.push(t);
  const specMean = new Float32Array(BANDS);
  for (let f = 0; f < nF; f++)
    for (let b = 0; b < BANDS; b++) specMean[b] += spec[f * BANDS + b] / nF;
  return {
    eqPow,
    eqHz,
    specMean,
    DT,
    nF,
    dur: nF * DT,
    spec,
    wmin,
    wmax,
    wrms,
    rmsDb,
    loud,
    low,
    mid,
    high,
    bright,
    cent,
    flux: fluxN,
    onsets,
    beats,
    bpm: 60 / period,
  };
}

export function eqCurves(A, XO) {
  const { eqPow, eqHz, nF } = A,
    lo = new Float32Array(nF),
    md = new Float32Array(nF),
    hi = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    let a = 0,
      b = 0,
      c = 0;
    for (let k = 0; k < EQB; k++) {
      const p = eqPow[f * EQB + k];
      if (eqHz[k] < XO[0]) a += p;
      else if (eqHz[k] < XO[1]) b += p;
      else c += p;
    }
    lo[f] = 10 * Math.log10(a + 1e-12);
    md[f] = 10 * Math.log10(b + 1e-12);
    hi[f] = 10 * Math.log10(c + 1e-12);
  }
  const n = (x) => normRange(x, pct(x, 0.03), pct(x, 0.995));
  A.low = n(lo);
  A.mid = n(md);
  A.high = n(hi);
}
