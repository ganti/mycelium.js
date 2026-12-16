import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import type { Growth } from './growth';
import { base, PILE_K, PILE_MAX, pileMeter, run } from './test-utils';
import { createTransport, type TransportParams } from './transport';

// slow pile runs (parallel with transport.test.ts); the bounds are calibrated ratios (test-utils)

const params: TransportParams = {
  density: 0.2,
  scale: 1,
  turnover: false, // index-tracking tests: sinks swap-remove, division appends
};
const STEP = 1 / 60;
/** 30 s pile bounds: ensemble worst 5.76 / 7.42, + 15 % = 6.6 / 8.5; no crowding >= 8.28 / 10.52 */
const PILE_K30 = 6.6;
const PILE_MAX30 = 8.5;
const SEEDS = [1, 2, 3, 4];
const pileGrown: Growth[] = [];

describe('piles', () => {
  it('nuclei do not pile up at turnarounds or dead ends', () => {
    const pile = pileMeter();
    for (const s of SEEDS) {
      pileGrown[s] ??= run({ ...base, width: 1200, height: 800, fusion: 1 }, s);
      const g = pileGrown[s];
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(s ^ 0x9e3779b9),
      );
      for (let k = 0; k < 1800; k++) tr.step(STEP);
      pile.add(g, tr);
    }
    expect(pile.ratio()).toBeLessThanOrEqual(PILE_K30);
    expect(pile.maxRatio()).toBeLessThanOrEqual(PILE_MAX30);
  }, 15000); // 4 × 30 s of simulation with crowding

  it('glow fades and no pile remains after a burst', () => {
    const pile = pileMeter();
    for (const s of [1, 2, 3]) {
      pileGrown[s] ??= run({ ...base, width: 1200, height: 800, fusion: 1 }, s);
      const g = pileGrown[s];
      const tr = createTransport(
        g,
        { ...params, density: 0.4 },
        createRandom(s ^ 0x9e3779b9),
      );
      tr.step(STEP);
      tr.burst(1);
      for (let k = 0; k < 300; k++) tr.step(STEP);
      expect(tr.burstCount).toBe(0);
      for (let i = 0; i < tr.count; i++) expect(tr.glow[i]).toBeLessThan(0.05);
      for (let k = 300; k < 600; k++) tr.step(STEP);
      pile.add(g, tr);
    }
    expect(pile.ratio()).toBeLessThanOrEqual(PILE_K);
    expect(pile.maxRatio()).toBeLessThanOrEqual(PILE_MAX);
  }, 15000);
});
