import type { CvKey, GateKey, Source } from '../../audio/index';

type Curve = Exclude<Source, 'beats' | 'onsets'>;
export type Range = [number, number];
export interface CvChar {
  sources: Curve[];
  /** out at e = 0 (calm) and at e = 1 (busy) */
  out: [Range, Range];
  /** shares within 5 % of the out ends: [least, most] */
  rest: Range;
  peak: Range;
  /** rising crossings of the middle of out per minute; e picks the target inside */
  perMin: Range;
  /** s: [slow, quick] */
  rise: Range;
  fall: Range;
  /** least p3→p97 spread of the smoothed source */
  min: number;
  avoid?: CvKey[];
}
export interface GateChar {
  sources: Source[];
  /** beats only: bars between hits, 4 beats a bar */
  bars?: Range;
  perMin: Range;
  /** s: [at α = 0, at α = 1] */
  gap: Range;
  /** beats only */
  offset?: 'none' | 'loud' | 'random';
}
export interface Characters {
  maxR: number;
  tie: number;
  beatConfidence: number;
  energy: { onsets: Range; bpm: Range };
  /** mean number of CVs away from rest at once */
  busy: Range;
  /** key order is fit order */
  cv: Partial<Record<CvKey, CvChar>>;
  gate: Partial<Record<GateKey, GateChar>>;
}

export const CHARACTERS: Characters = {
  maxR: 0.85,
  tie: 0.05,
  beatConfidence: 1.5,
  energy: { onsets: [120, 200], bpm: [80, 140] },
  busy: [2.7, 3],
  cv: {
    swell: {
      sources: ['low', 'loud', 'mid'],
      out: [
        [0, 0.6],
        [0, 1],
      ],
      rest: [0.4, 0.6],
      peak: [0.03, 0.1],
      perMin: [20, 90],
      rise: [0.05, 0.01],
      fall: [0.5, 0.15],
      min: 0.15,
    },
    glow: {
      sources: ['loud', 'mid', 'low'],
      out: [
        [0, 0.5],
        [0, 0.8],
      ],
      rest: [0.3, 0.5],
      peak: [0.02, 0.08],
      perMin: [1, 6],
      rise: [0.6, 0.2],
      fall: [3, 1],
      min: 0.1,
      avoid: ['swell'],
    },
    flow: {
      sources: ['mid', 'loud', 'bright'],
      out: [
        [0.3, 0.8],
        [0.15, 1],
      ],
      rest: [0.2, 0.4],
      peak: [0.05, 0.15],
      perMin: [1, 8],
      rise: [1.5, 0.3],
      fall: [3, 0.6],
      min: 0.1,
    },
    hue: {
      sources: ['bright', 'high', 'mid'],
      out: [
        [0.2, 0.8],
        [0, 1],
      ],
      rest: [0.05, 0.15],
      peak: [0.05, 0.15],
      perMin: [0.2, 2],
      rise: [4, 1],
      fall: [4, 1],
      min: 0.1,
    },
    cluster: {
      sources: ['flux', 'high', 'mid'],
      out: [
        [0.5, 0.75],
        [0.5, 0.9],
      ],
      rest: [0.3, 0.5],
      peak: [0.01, 0.04],
      perMin: [0.3, 2],
      rise: [3, 1],
      fall: [8, 3],
      min: 0.1,
      avoid: ['swell', 'glow'],
    },
    // last: it takes a source the others left; slow, so it follows song sections, never beats
    density: {
      sources: ['loud', 'low', 'mid', 'bright'],
      out: [
        [0.3, 0.7],
        [0.2, 1],
      ],
      rest: [0.3, 0.5],
      peak: [0.05, 0.15],
      perMin: [0.2, 1],
      rise: [8, 4],
      fall: [12, 6],
      min: 0.1,
    },
  },
  gate: {
    burst: {
      sources: ['beats', 'onsets'],
      bars: [8, 32],
      perMin: [1, 6],
      gap: [2, 2],
      offset: 'none',
    },
    pulse: {
      sources: ['beats', 'onsets'],
      bars: [0.25, 1],
      perMin: [20, 70],
      gap: [0.25, 0.25],
      offset: 'random',
    },
    flash: {
      sources: ['high', 'flux', 'onsets'],
      // a gap allows at most 60 / gap a minute, so the target stays under that
      perMin: [3, 6],
      gap: [15, 8],
    },
  },
};
