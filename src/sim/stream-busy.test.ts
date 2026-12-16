import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth } from './growth';
import { autoBursts, base, partnerOf, run, watch } from './test-utils';
import { createTransport, type TransportParams } from './transport';

// the stream's busy runs (auto bursts, density changes), apart so they run in parallel
const params: TransportParams = {
  density: 0.5,
  scale: 1,
  turnover: true,
};
const SLOW = 30000; // ms: tests share cached runs, and the first caller pays for them
const SEEDS = [1, 2, 3];
const big = { ...base, width: 1200, height: 800 };
/** Grows a fresh network with the transport running, to done, then `after` seconds more. */
function life(seed: number, extra: Partial<TransportParams> = {}) {
  const g = createGrowth(big, createRandom(seed));
  const tr = createTransport(
    g,
    { ...params, ...extra },
    createRandom(seed ^ 0x9e3779b9),
  );
  return { g, tr };
}

// the busy run: auto bursts 0.3/s, density 0.5 → 0.1 at step 900 (pop-in, vanish)
const busyCache: {
  popped: number;
  born: number;
  vanished: number;
  worstDrop: number;
}[] = [];
function busy(seed: number) {
  if (busyCache[seed]) return busyCache[seed];
  const { g, tr } = life(seed);
  const bursts = createRandom(seed ^ 0x27d4eb2f);
  let popped = 0;
  let born = 0;
  let vanished = 0;
  let worstDrop = 0;
  watch(
    g,
    tr,
    1800,
    (k, b, gone, drop) => {
      for (const i of b) {
        born++;
        if (!(tr.fade[i] < 0.5) && partnerOf(g, tr, i) < 0) popped++;
      }
      for (const f of gone) if (!(f < 0.5)) vanished++;
      // from the density drop on: during growth the target is a handful of nuclei
      if (k >= 900 && tr.baseCount > 0)
        worstDrop = Math.max(worstDrop, drop / tr.baseCount);
    },
    (k) => {
      if (k === 900) tr.setParams({ density: 0.1 });
      autoBursts(tr, bursts, 0.3, 1 / 60);
    },
  );
  busyCache[seed] = { popped, born, vanished, worstDrop };
  return busyCache[seed];
}

describe('stream', () => {
  it(
    'nothing pops in',
    () => {
      for (const seed of SEEDS) {
        const b = busy(seed);
        expect(b.born).toBeGreaterThan(100);
        expect(b.popped).toBe(0);
      }
    },
    SLOW,
  );

  it(
    'nothing vanishes instantly',
    () => {
      for (const seed of SEEDS) {
        const b = busy(seed);
        expect(b.vanished).toBe(0);
        // largest one-step drop / target after 0.5 -> 0.1: ensemble 0.0288 + 15 %; instant trim 0.8
        expect(b.worstDrop).toBeLessThanOrEqual(0.033);
      }
    },
    SLOW,
  );

  it(
    'density 0 drains softly',
    () => {
      const g = run(big, 1);
      const tr = createTransport(
        g,
        { ...params, density: 1 },
        createRandom(1 ^ 0x9e3779b9),
      );
      let popped = 0;
      let vanished = 0;
      let empty = -1;
      let full = -1;
      watch(
        g,
        tr,
        60 * 120,
        (k, born, gone) => {
          for (const f of gone) if (!(f < 0.5)) vanished++;
          for (const i of born)
            if (k > 0 && !(tr.fade[i] < 0.5) && partnerOf(g, tr, i) < 0)
              popped++;
          if (k >= 60 && empty < 0 && tr.count === 0) empty = k;
          if (
            empty >= 0 &&
            k > empty + 1 &&
            full < 0 &&
            tr.count >= 0.85 * tr.baseCount
          )
            full = k;
          return full < 0;
        },
        (k) => {
          if (k === 60) tr.setParams({ density: 0 });
          if (k === empty + 1 && empty >= 0) tr.setParams({ density: 0.5 });
        },
      );
      expect(empty).toBeGreaterThan(0);
      expect(empty - 60).toBeLessThanOrEqual(60 * 60);
      expect(full).toBeGreaterThan(empty);
      expect(full - empty).toBeLessThanOrEqual(60 * 30);
      expect(vanished).toBe(0);
      expect(popped).toBe(0);
    },
    SLOW,
  );
});
