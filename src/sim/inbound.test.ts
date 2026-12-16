import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrowth, type Growth } from './growth';
import { autoBursts, base } from './test-utils';
import { createTransport } from './transport';

// inbound nuclei follow the tree path to the start; outbound still picks a branch
const STEP = 1 / 60;
const big = { ...base, width: 1200, height: 800, renewal: 0.5 };

/** The tree path toward the start at node n: its non-fusion segment ending there, -1 at a start. */
function treeParent(g: Growth, n: number): number {
  for (const s of g.nodeSegs[n])
    if (g.segB[s] === n && g.segFusion[s] < 0) return s;
  return -1;
}

type Routes = {
  inbound: number; // node transitions arriving or leaving with bound −1, blocked excluded
  off: Record<string, number>; // of those, off the tree path, by cause
  outBud: number; // outbound departures at nodes with two or more child segments
  outSide: number; // of those, into another hypha than the one it arrived on
};

/** Grows a stream network (growth shift `k`), then `after` s with bursts, turnover and renewal. */
function routes(seed: number, k: number, after = 30): Routes {
  const r = createRandom(seed);
  for (let q = 0; q < k; q++) r();
  const g = createGrowth(big, r);
  const tr = createTransport(
    g,
    {
      density: 0.5,
      scale: 1,
      turnover: true,
    },
    createRandom(seed ^ 0x9e3779b9),
  );
  const bursts = createRandom(seed ^ 0x27d4eb2f);
  for (let s = 0; s < 60 * 300 && !g.done; s++) {
    g.step(STEP);
    autoBursts(tr, bursts, 0.3, STEP);
    tr.step(STEP);
  }
  const out: Routes = {
    inbound: 0,
    off: { root: 0, fallback: 0, fusion: 0, side: 0, other: 0 },
    outBud: 0,
    outSide: 0,
  };
  tr.onRoute = (node, from, next, bound, leave, fell) => {
    if (next < 0) return; // blocked: it turns around on `from`
    // inbound on arrival, or leaving inbound (an outbound arrival adopting an inbound flow)
    if (bound < 0 || leave < 0) {
      out.inbound++;
      const tp = treeParent(g, node);
      // an outbound pick that adopts an inbound flow goes back along the picked hypha (toward A)
      if (bound < 0 ? next === tp : g.segB[next] === node) return;
      const cause =
        tp < 0
          ? 'root'
          : fell
            ? 'fallback'
            : g.segFusion[next] >= 0 || g.segFusion[from] >= 0
              ? 'fusion'
              : g.segA[next] === node
                ? 'side'
                : 'other';
      out.off[cause]++;
    } else {
      let kids = 0;
      for (const s of g.nodeSegs[node]) if (g.segA[s] === node) kids++;
      if (kids < 2) return;
      out.outBud++;
      if (g.segHypha[next] !== g.segHypha[from]) out.outSide++;
    }
  };
  for (let s = 0; s < 60 * after; s++) {
    g.step(STEP);
    autoBursts(tr, bursts, 0.3, STEP);
    tr.step(STEP);
  }
  return out;
}

const offShare = (m: Routes) =>
  Object.values(m.off).reduce((a, b) => a + b, 0) / m.inbound;

describe('inbound routing', () => {
  let cache: Routes[] | undefined;
  const runs = () => {
    cache ??= [1, 2, 3].map((seed) => routes(seed, 0));
    return cache;
  };
  it('inbound nuclei follow the tree path to the start', () => {
    // ensemble: 0 everywhere; null (free inbound routing) 0.0019–0.0057 per run
    for (const m of runs()) {
      expect(m.inbound).toBeGreaterThan(1000);
      expect(offShare(m)).toBe(0);
    }
  }, 60000);

  it('outbound nuclei still spread over the branches', () => {
    // outbound departures into another hypha: ensemble 0.367-0.402, - 15 % ~ 0.3; no choice: 0
    for (const m of runs()) expect(m.outSide / m.outBud).toBeGreaterThan(0.3);
  }, 60000);
});
