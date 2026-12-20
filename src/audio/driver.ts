import type { ModulateValues } from '../index.js';
import type { Program } from './compile.js';

export interface Driver {
  readonly values: ModulateValues;
  frame(tPrev: number, t: number, playing: boolean): void;
  release(): ModulateValues;
}

// larger steps are seeks or stalls, not playback
const MAX_STEP = 0.25;

export function createDriver(p: Program): Driver {
  const cvKeys = Object.keys(p.cvs);
  const cvArrs = Object.values(p.cvs) as Float32Array[];
  const gateKeys = Object.keys(p.gates);
  const gateArrs = Object.values(p.gates) as Float32Array[];
  const values: Record<string, number | null> = {};
  // own root map: sharing values' transitions would widen its double fields to tagged, and every store would box
  const released: Record<string, number | null> = Object.create(null);
  for (const k of cvKeys) {
    values[k] = 0.5;
    released[k] = null;
  }
  for (const k of gateKeys) {
    values[k] = 0;
    released[k] = 0;
  }
  const last = p.frames - 1;

  return {
    values: values as ModulateValues,
    frame(tPrev, t, playing) {
      const i = Math.max(0, Math.min(last, Math.round(t / p.dt)));
      for (let k = 0; k < cvKeys.length; k++) values[cvKeys[k]] = cvArrs[k][i];
      const step = t - tPrev;
      const live = playing && step > 0 && step < MAX_STEP;
      // a hit at 0 has no frame before it to count from
      const from = tPrev === 0 ? -1 : tPrev;
      for (let k = 0; k < gateKeys.length; k++) {
        let hit = 0;
        if (live) {
          const h = gateArrs[k];
          // first hit after from
          let lo = 0;
          let hi = h.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (h[mid] > from) hi = mid;
            else lo = mid + 1;
          }
          if (lo < h.length && h[lo] <= t) hit = 1;
        }
        values[gateKeys[k]] = hit;
      }
    },
    release: () => released as ModulateValues,
  };
}
