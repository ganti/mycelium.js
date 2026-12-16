import type { Analysis } from './analyze.js';
import type { CvKey, GateKey, MusicConfig, Source, Trigger } from './config.js';

export interface TriggerResult {
  trigger: Trigger;
  /** gate: hit times */
  hits?: Float32Array;
  /** cv: the output per frame */
  curve?: Float32Array;
  /** cv: the mapped input before attack and release, for the DAW display */
  input?: Float32Array;
}
export interface Program {
  dt: number;
  frames: number;
  results: TriggerResult[];
  gates: Partial<Record<GateKey, Float32Array>>;
  cvs: Partial<Record<CvKey, Float32Array>>;
}

function windowed(
  sig: Float32Array | Float64Array,
  w: [number, number] | undefined,
): Float32Array | Float64Array {
  if (!w || (w[0] === 0 && w[1] === 1)) return sig;
  const span = Math.max(0.01, w[1] - w[0]);
  // a plain loop: Float64Array.from with a map is about 25x slower
  const out = new Float64Array(sig.length);
  for (let i = 0; i < sig.length; i++)
    out[i] = Math.max(0, Math.min(1, (sig[i] - w[0]) / span));
  return out;
}

// sig: the source's windowed signal (onset strength for onsets); unused for beats
function run(
  a: Analysis,
  t: Trigger,
  sig: Float32Array | Float64Array,
): TriggerResult {
  if (t.rule === 'every') {
    const hits: number[] = [];
    for (let i = t.offset; i < a.beats.length; i += t.every)
      hits.push(a.beats[i]);
    return { trigger: t, hits: Float32Array.from(hits) };
  }
  if (t.rule === 'onset') {
    const hits: number[] = [];
    let last = -9;
    for (let i = 0; i < a.onsets.length; i++) {
      if (sig[i] > t.thr && a.onsets[i] - last >= t.gap) {
        hits.push(a.onsets[i]);
        last = a.onsets[i];
      }
    }
    return { trigger: t, hits: Float32Array.from(hits) };
  }
  if (t.rule === 'cross') {
    const hits: number[] = [];
    let last = -9;
    for (let i = 1; i < a.frames; i++) {
      if (sig[i] > t.thr && sig[i - 1] <= t.thr && i * a.dt - last >= t.gap) {
        last = i * a.dt;
        hits.push(last);
      }
    }
    return { trigger: t, hits: Float32Array.from(hits) };
  }
  const curve = new Float32Array(a.frames);
  const input = new Float32Array(a.frames);
  const ka = 1 - Math.exp(-a.dt / t.att);
  const kr = 1 - Math.exp(-a.dt / t.rel);
  let y = 0;
  for (let i = 0; i < a.frames; i++) {
    const x = sig[i];
    y += (x > y ? ka : kr) * (x - y);
    curve[i] = t.omin + y * (t.omax - t.omin);
    input[i] = t.omin + x * (t.omax - t.omin);
  }
  return { trigger: t, curve, input };
}

export function compile(a: Analysis, c: MusicConfig): Program {
  const sigs: Partial<Record<Source, Float32Array | Float64Array>> = {};
  const results = c.triggers.map((t) => {
    const s = t.source;
    sigs[s] ??= windowed(
      s === 'beats' ? a.beats : s === 'onsets' ? a.onsetStrength : a[s],
      s === 'beats' ? undefined : c.windows?.[s],
    );
    return run(a, t, sigs[s]);
  });
  const gates: Program['gates'] = {};
  const cvs: Program['cvs'] = {};
  for (const r of results) {
    const k = r.trigger.output;
    if (r.hits) {
      const g = k as GateKey;
      const prev = gates[g];
      const all = prev ? Float32Array.from([...prev, ...r.hits]) : r.hits;
      gates[g] = all.slice().sort();
    } else if (r.curve) {
      const cv = k as CvKey;
      const prev = cvs[cv];
      if (prev)
        for (let i = 0; i < prev.length; i++)
          prev[i] = Math.max(prev[i], r.curve[i]);
      else cvs[cv] = r.curve.slice();
    }
  }
  return { dt: a.dt, frames: a.frames, results, gates, cvs };
}
