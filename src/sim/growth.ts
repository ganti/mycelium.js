import { hash01, noise1 } from '../noise';
import type { Grows, Targets, Vec2 } from '../options';
import { createRandom } from '../random';
import { SpatialHash, segmentIntersection } from './spatial';

export interface GrowthParams {
  width: number;
  height: number;
  from: Vec2;
  to: Vec2;
  grows?: Grows;
  targets?: Targets;
  spread: number;
  tips: number;
  tipSpeed: number;
  branchSpacing: number;
  branchAngle: number;
  fusion: number;
  scale: number;
  /** 0–1: ageing pace and how far the living length drops below its size at completion. */
  renewal: number;
  /** Share of crossings that do not fuse and go under (internal, default 0.5). */
  under?: number;
}

export interface Tip {
  hypha: number;
  node: number;
  heading: number;
  width: number;
}

export interface Growth {
  // grows by appending; ids are array indices, renumbered by compactNow (see segMap)
  nodeX: number[];
  nodeY: number[];
  nodeSegs: number[][];
  /** A = older end, B = newer end (growth direction). */
  segA: number[];
  segB: number[];
  /** Current width: the birth width `segWidth0`, thickened with its hypha's age (order >= 1). */
  segWidth: number[];
  segWidth0: number[];
  segLen: number[];
  /** Hypha id, and hypha length at the B end. */
  segHypha: number[];
  segPos: number[];
  hyphaLength: number[];
  hyphaAlive: boolean[];
  /** Parent segment at the bud node, -1 for initial tips. */
  hyphaParentSeg: number[];
  /** 0 for initial tips, parent + 1 for buds. */
  hyphaOrder: number[];
  /** Sim time each hypha was born (s); side branches thicken with the age since. */
  hyphaBorn: number[];
  /** Hyphae whose committed width changed, awaiting a repaint (deduplicated; the renderer pops). */
  widened: number[];
  /** Width commits so far: segment widths changed when this grew. */
  widthCommits: number;
  /** The widest segment width so far (never lowered), bounding how far a bridge looks. */
  maxWidth: number;
  /** Wall brightness in [0.6, 1]; 1 for initial tips. */
  hyphaBright: number[];
  /** Stable creation counters, never remapped by compaction: render noise and glows key on them. */
  hyphaKey: number[];
  fusionKey: number[];
  crossKey: number[];
  /** One entry per fusion: the junction node and the host segment's birth width. */
  fusionNode: number[];
  fusionWidth: number[];
  /** Simulation time (s) each fusion was made, non-decreasing. */
  fusionTime: number[];
  /** Distance from the root along the tubes. */
  nodeDepth: number[];
  /** Start nodes are ids 0..roots-1 (depth 0), kept so by compaction: `tips` when inward, else 1. */
  roots: number;
  /** Crossings: segment `crossOver` passes over `crossUnder` at (crossX, crossY). */
  crossOver: number[];
  crossUnder: number[];
  crossX: number[];
  crossY: number[];
  /** Per crossing: 1 when the growing hypha went under (it holds the overlay either way). */
  crossDown: number[];
  /** Per crossing: the piece made with it (a split never moves it), to order it among segments. */
  crossSeg: number[];
  /** Per segment: first crossing under it (-1 none); `crossNext` chains the rest. */
  segCross: number[];
  crossNext: number[];
  /**
   * Per segment: first crossing whose overlay is drawn with it (-1 none; `overlayNext` chains):
   * the over hypha's segment past the overlay's reach, or the tail of a later split of the
   * under tube, so no tube drawn later covers it.
   */
  segOverlay: number[];
  overlayNext: number[];
  /** Per segment: the fusion whose tip segment it is (-1 none). */
  segFusion: number[];
  /** Per fusion: its tip segment (the inverse of `segFusion`). */
  fusionSeg: number[];
  /** Live tips only. */
  tips: Tip[];
  totalLength: number;
  /** First completion: latches, and stays true while regrowing. */
  done: boolean;
  /** Simulation time: the sum of all `step` dts (s). */
  time: number;
  /** Death start (sim time) per segment, -1 while living; dying while `time - segDeath < FADE_S`. */
  segDeath: number[];
  /** The same per hypha. */
  hyphaDeath: number[];
  /** Per segment: the sim time from which its B end is drawn closed and rounded (Infinity: none). */
  segCapAt: number[];
  /** Per hypha: positions along it of its connection points (bud nodes, fusion junctions). */
  conn: number[][];
  /** Summed length of the living (not dying, not dead) segments; `totalLength` is cumulative. */
  livingLength: number;
  /** In-flight death cohorts, oldest first. */
  dying: Cohort[];
  /** Counts only cohorts with segments (a bud without segments dies without a cohort). */
  cohortsStarted: number;
  /** Fills `out` with the living segment ids near the box; returns the count. */
  query(x0: number, y0: number, x1: number, y1: number, out: number[]): number;
  /** Starts a death cohort of these hyphae and the fusions into them; skips order 0 and non-leaves. */
  kill(hyphae: number[]): void;
  /** Compactions so far. */
  compactions: number;
  /** Old id → new id (-1 dropped), valid for the latest compaction. */
  segMap: number[];
  nodeMap: number[];
  hyphaMap: number[];
  /**
   * Drops the dead segments and what only they held (nodes, dead hyphae, crossings, fusions),
   * keeping order. `step` calls it once dead segments exceed half of all segments.
   */
  compactNow(): void;
  /** Container size, as last set by `resize`. */
  width: number;
  height: number;
  step(dt: number): void;
  setParams(
    p: Partial<
      Pick<
        GrowthParams,
        'tipSpeed' | 'branchSpacing' | 'branchAngle' | 'fusion' | 'renewal'
      >
    >,
  ): void;
  resize(width: number, height: number): void;
}

/** A death cohort: its start, its segments, and their bounding box over segment ends. */
export interface Cohort {
  start: number;
  segs: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Side-branch thickening: up to +THICK over THICK_TAU s, committed in THICK_STEP px·scale steps. */
const THICK = 0.3;
const THICK_TAU = 20;
const THICK_STEP = 1;

/** Sim-time length of a death fade (s). */
export const FADE_S = 7;

/** The growth budget of a 1920×1080 container at scale 1. */
export const BUDGET_1080 = 0.0065 * 1920 * 1080;
/** A side hypha may die once it stopped growing this long ago (s). */
export const AGE_S = 20;
/** Regrowth probes run every this many steps while the gate is open. */
const REGROW_EVERY = 30;
/**
 * Side length (× L0) left above the trunk for deaths to run: half a regrowth cap (0.2·L0), so a
 * full-size bud can refill each death.
 */
const AGE_MARGIN = 0.1;

/** Seconds to the next death cohort; u ∈ [0, 1] from the ageing stream. */
export function deathInterval(
  renewal: number,
  budget: number,
  u: number,
): number {
  if (!(renewal > 0)) return Number.POSITIVE_INFINITY;
  return (
    (3 + 3 * u) *
    (0.5 / renewal) *
    Math.min(4, Math.max(0.25, BUDGET_1080 / budget))
  );
}

/** Tips stop up to this fraction of |from→to| before the finish line. */
export const STOP_MAX = 0.12;
/** Inward tips stop up to this fraction of |start→to| short of `to`, beyond a fixed floor. */
export const INWARD_STOP = 0.5;
/** The fixed floor of an inward tip's stop, at scale 1 (px). */
export const INWARD_FLOOR = 4 * 12;

interface LiveTip extends Tip {
  /** Distance before the finish line (inward: from `to`) at which this tip stops (px). */
  stop: number;
  /** Heading change per segment (meander state). */
  turn: number;
  /** Distance grown but not yet emitted as a segment. */
  acc: number;
}

const MAX_TIPS = 150;
const DEG = Math.PI / 180;
const TAU = 2 * Math.PI;
// Meander: AR(1) turn rate per segment; gives a persistence length of ~150 segments.
const TURN_DECAY = 0.95;
const TURN_NOISE = 0.01;
// Kinks: sudden heading jumps, about one per KINK_EVERY px of growth.
const KINK_EVERY = 160;
const KINK_MIN = 8 * DEG;
const KINK_MAX = 22 * DEG;
const PULL = 0.03;
// Keyed drift of the pull's goal along a hypha: amplitude and wavelength (px at scale 1).
const DRIFT = 12 * DEG;
const DRIFT_LEN = 600;
// Width variation along a hypha: ±amplitude, length scale (px at scale 1).
const WIDTH_VAR = 0.15;
const WIDTH_LEN = 80;
const SNAP = 0.01;
// Steering, in widths and radians per segment.
const AVOID_AHEAD = 4;
// 5, not 3: the probe sees a peer growing level alongside (sqrt(5² - 4²) = 3 widths)
const AVOID_RANGE = 5;
const AVOID_TURN = 2 * DEG;
const HOME_RANGE = 6;
const HOME_CONE = 45 * DEG;
const HOME_TURN = 3 * DEG;
// An inward tip inside its stop seeks the nearest hypha to join, for up to SEEK_LEN widths more.
const SEEK_RANGE = 20;
const SEEK_CONE = 90 * DEG;
const SEEK_TURN = 8 * DEG;
const SEEK_LEN = 60;
/** Fusion needs this many widths of own length and of distance from the bud point on the parent. */
const FUSE_MIN = 25;
/** Fusion needs |sin| of the tip heading against the host segment at least this (30°). */
const FUSE_SIN = 0.5;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Minimum gap along a hypha between two connection points (bud nodes, fusion junctions). */
export function junctionGap(w: number, branchSpacing: number): number {
  return Math.min(6 * w, 0.7 * branchSpacing);
}

/** Slow width variation along a hypha, 1 ± WIDTH_VAR: keyed hash noise, no random draws. */
export function widthVar(key: number, pos: number, scale: number): number {
  return 1 + WIDTH_VAR * noise1(key + 15485863, pos / (WIDTH_LEN * scale));
}

/** True near a live tip: the nucleus-free apex of a growing hypha. */
export function isApical(g: Growth, seg: number): boolean {
  const h = g.segHypha[seg];
  return (
    g.hyphaAlive[h] && g.hyphaLength[h] - g.segPos[seg] < 5 * g.segWidth[seg]
  );
}

export function createGrowth(
  params: GrowthParams,
  random: () => number,
  ageRandom: () => number = createRandom(0x85ebca6b),
): Growth {
  const p = { ...params };
  const inward = p.grows === 'inward';
  const scatter = inward && p.targets === 'random';
  const segStep = 4 * p.scale;
  const minWidth = 5 * p.scale;
  // a side branch at least this wide lets two mean-size nuclei pass (transport lateralRoom)
  const passWidth = 10.5 * p.scale;
  const hash = new SpatialHash(16);
  const out: number[] = [];
  const hitSeg: number[] = [];
  const hitAt: number[] = [];
  /** Crossings whose overlay waits for the growing hypha, and its length to wait for. */
  const pending: number[] = [];
  const crossEnd: number[] = [];
  /** Per crossing: the hit hypha's length to wait for when the growing one went under. */
  const hostEnd: number[] = [];
  // per-hypha budding state
  const lastBud: number[] = [];
  const budGap: number[] = [];
  const side: number[] = [];
  /** Parent hypha length at the bud node, for the fusion rule. */
  const budPos: number[] = [];
  const conn: number[][] = [];
  /** Per segment: its B end when inserted into the hash (a fusion split moves segB). */
  const insBX: number[] = [];
  const insBY: number[] = [];
  /** Per fusion: the host hypha and the junction's position on it (its `conn` entry). */
  const fusionHost: number[] = [];
  const fusionPos: number[] = [];
  /** Per hypha: sim time it stopped growing (Infinity while growing), and its length budget. */
  const hyphaStop: number[] = [];
  const regrowLen: number[] = [];
  /** Per hypha: its length when an inward tip began seeking a hypha to join (-1: not seeking). */
  const seekFrom: number[] = [];
  /** Per hypha: the point it grows toward (inward). */
  const hyphaTX: number[] = [];
  const hyphaTY: number[] = [];
  /** Per hypha: committed thickening factor, birth (tip) width, and a commit flag (scratch). */
  const hyphaF: number[] = [];
  const hyphaW: number[] = [];
  const fresh: number[] = [];
  const committed: number[] = [];
  const tips: LiveTip[] = [];
  let stepped = false;
  let budget = 0;
  /** Living length at first completion over the budget; 0 before it. */
  let fill = 0;
  let target = 0;
  /** Budding gate after completion: opens below 0.97·target, closes at target. */
  let gate = false;
  let nextDeath = Number.POSITIVE_INFINITY;
  let regrowTick = 0;
  /** Living order-0 length (the trunk never dies). */
  let trunkLen = 0;
  /** Dead (buried) segments still in the arrays. */
  let deadN = 0;
  /** Key counters: compaction filters the keys, so new ones continue from here. */
  let hyphaKeys = 0;
  let fusionKeys = 0;
  let crossKeys = 0;

  const g: Growth = {
    nodeX: [],
    nodeY: [],
    nodeSegs: [],
    segA: [],
    segB: [],
    segWidth: [],
    segWidth0: [],
    segLen: [],
    segHypha: [],
    segPos: [],
    hyphaLength: [],
    hyphaAlive: [],
    hyphaParentSeg: [],
    hyphaOrder: [],
    hyphaBorn: [],
    widened: [],
    widthCommits: 0,
    maxWidth: 0,
    hyphaBright: [],
    hyphaKey: [],
    fusionKey: [],
    crossKey: [],
    fusionNode: [],
    fusionWidth: [],
    fusionTime: [],
    nodeDepth: [],
    roots: inward ? p.tips : 1,
    crossOver: [],
    crossUnder: [],
    crossX: [],
    crossY: [],
    crossDown: [],
    crossSeg: [],
    segCross: [],
    crossNext: [],
    segOverlay: [],
    overlayNext: [],
    segFusion: [],
    fusionSeg: [],
    tips,
    totalLength: 0,
    done: false,
    time: 0,
    segDeath: [],
    hyphaDeath: [],
    segCapAt: [],
    conn,
    livingLength: 0,
    dying: [],
    cohortsStarted: 0,
    query: (x0, y0, x1, y1, out) => hash.query(x0, y0, x1, y1, out),
    kill,
    compactions: 0,
    segMap: [],
    nodeMap: [],
    hyphaMap: [],
    compactNow,
    // plain fields synced with p: accessors put g in dictionary mode (slow per-step reads)
    width: p.width,
    height: p.height,
    step,
    setParams(q) {
      const renewal = p.renewal;
      for (const [k, v] of Object.entries(q))
        if (typeof v === 'number' && Number.isFinite(v))
          Object.assign(p, { [k]: v });
      g.width = p.width;
      g.height = p.height;
      setBudget();
      if (fill > 0 && p.renewal !== renewal) scheduleDeath();
    },
    resize(width, height) {
      p.width = g.width = width;
      p.height = g.height = height;
      setBudget();
      setLine();
      if (!scatter) {
        hyphaTX.fill(toX);
        hyphaTY.fill(toY);
      }
      for (const t of tips)
        if (outside(t) || pastLine(t)) {
          g.hyphaAlive[t.hypha] = false;
          settle(t.hypha, incoming(t.node, t.hypha));
        }
      pruneTips();
    },
  };

  // Finish line through `to`, normal to from→to; none when radial or from ≈ to.
  let toX = 0;
  let toY = 0;
  let ux = 0;
  let uy = 0;
  let line = false;
  /** Heading of u (from→to); up without a line. */
  let main = -Math.PI / 2;
  /** Extra margin past the left, top, right and bottom edge for a finish line on that edge. */
  const edge = [0, 0, 0, 0];
  setLine();
  const fx = p.from[0] * p.width;
  const fy = p.from[1] * p.height;
  setBudget();
  if (inward) {
    // roots clockwise along the frame from the top-left corner, one per equal share
    const P = 2 * (p.width + p.height);
    const tx: number[] = [];
    const ty: number[] = [];
    for (let i = 0; i < p.tips; i++) {
      const d = ((i + random()) * P) / p.tips;
      const w = p.width;
      const h = p.height;
      if (d < w) addNode(d, 0, 0);
      else if (d < w + h) addNode(w, d - w, 0);
      else if (d < 2 * w + h) addNode(2 * w + h - d, h, 0);
      else addNode(0, P - d, 0);
      tx.push(scatter ? (0.15 + 0.7 * random()) * w : toX);
      ty.push(scatter ? (0.15 + 0.7 * random()) * h : toY);
    }
    for (let n = 0; n < p.tips; n++) {
      const heading =
        Math.atan2(ty[n] - g.nodeY[n], tx[n] - g.nodeX[n]) +
        (random() * 2 - 1) * p.spread * 90 * DEG;
      spawn(n, heading, 12 * p.scale, -1, undefined, tx[n], ty[n]);
    }
    return g;
  }
  const root = addNode(fx, fy, 0);
  for (let i = 0; i < p.tips; i++) {
    const heading =
      p.spread >= 1
        ? random() * TAU
        : main + (random() * 2 - 1) * p.spread * 90 * DEG;
    spawn(root, heading, 12 * p.scale, -1);
  }
  return g;

  function setLine() {
    toX = p.to[0] * p.width;
    toY = p.to[1] * p.height;
    const dx = toX - p.from[0] * p.width;
    const dy = toY - p.from[1] * p.height;
    const len = Math.hypot(dx, dy);
    line = !inward && p.spread < 1 && len >= 1;
    ux = line ? dx / len : 0;
    uy = line ? dy / len : 0;
    main = line ? Math.atan2(dy, dx) : -Math.PI / 2;
    // a line on the edge moves out by M, so the ragged stops and the tip ends lie off-canvas
    const M = STOP_MAX * len + 4 * 12 * p.scale;
    edge[0] = line && p.to[0] === 0 && ux < 0 ? M : 0;
    edge[1] = line && p.to[1] === 0 && uy < 0 ? M : 0;
    edge[2] = line && p.to[0] === 1 && ux > 0 ? M : 0;
    edge[3] = line && p.to[1] === 1 && uy > 0 ? M : 0;
    const shift = Math.max(...edge);
    toX += ux * shift;
    toY += uy * shift;
  }

  function pastLine(t: LiveTip): boolean {
    return (
      line &&
      (g.nodeX[t.node] - toX) * ux + (g.nodeY[t.node] - toY) * uy > -t.stop
    );
  }

  function setBudget() {
    budget = (0.0065 * p.width * p.height) / p.scale;
    // before completion the budget gates budding; after it, the living length at completion
    target = fill > 0 ? (1 - 0.35 * p.renewal) * fill * budget : budget;
    // inward trunks span most of the frame: keep a fifth of the side length so ageing can start
    if (inward && fill > 0)
      target = Math.max(
        target,
        trunkLen + 2 * AGE_MARGIN * (fill * budget - trunkLen),
      );
  }

  function scheduleDeath() {
    nextDeath = g.time + deathInterval(p.renewal, budget, ageRandom());
  }

  function addNode(x: number, y: number, depth: number): number {
    g.nodeDepth.push(depth);
    g.nodeX.push(x);
    g.nodeY.push(y);
    g.nodeSegs.push([]);
    return g.nodeX.length - 1;
  }

  function addSeg(
    a: number,
    b: number,
    width: number,
    hypha: number,
    pos: number,
  ): number {
    const s = g.segA.length;
    const ax = g.nodeX[a];
    const ay = g.nodeY[a];
    const bx = g.nodeX[b];
    const by = g.nodeY[b];
    g.segA.push(a);
    g.segB.push(b);
    g.segWidth0.push(width);
    g.segWidth.push(thick(hypha, width));
    g.maxWidth = Math.max(g.maxWidth, g.segWidth[g.segWidth.length - 1]);
    g.segLen.push(Math.hypot(bx - ax, by - ay));
    g.segHypha.push(hypha);
    g.segPos.push(pos);
    g.segCross.push(-1);
    g.segOverlay.push(-1);
    g.segFusion.push(-1);
    g.segDeath.push(-1);
    g.segCapAt.push(Number.POSITIVE_INFINITY);
    insBX.push(bx);
    insBY.push(by);
    g.nodeSegs[a].push(s);
    g.nodeSegs[b].push(s);
    hash.insert(s, ax, ay, bx, by);
    return s;
  }

  function spawn(
    node: number,
    heading: number,
    width: number,
    parentSeg: number,
    lenBudget = Number.POSITIVE_INFINITY,
    tx = toX,
    ty = toY,
  ) {
    const hypha = g.hyphaLength.length;
    hyphaStop.push(Number.POSITIVE_INFINITY);
    regrowLen.push(lenBudget);
    seekFrom.push(-1);
    const host = parentSeg < 0 ? -1 : g.segHypha[parentSeg];
    hyphaTX.push(host < 0 ? tx : hyphaTX[host]);
    hyphaTY.push(host < 0 ? ty : hyphaTY[host]);
    g.hyphaLength.push(0);
    g.hyphaAlive.push(true);
    g.hyphaDeath.push(-1);
    g.hyphaParentSeg.push(parentSeg);
    g.hyphaOrder.push(
      parentSeg < 0 ? 0 : g.hyphaOrder[g.segHypha[parentSeg]] + 1,
    );
    g.hyphaBorn.push(g.time);
    hyphaF.push(1);
    hyphaW.push(width);
    fresh.push(0);
    g.hyphaBright.push(parentSeg < 0 ? 1 : 0.6 + 0.4 * random());
    g.hyphaKey.push(hyphaKeys++);
    budPos.push(parentSeg < 0 ? 0 : g.segPos[parentSeg]);
    conn.push(parentSeg < 0 ? [] : [0]);
    lastBud.push(0);
    budGap.push(gap());
    side.push(random() < 0.5 ? 1 : -1);
    // drawn for every tip, also without a line, so the stream stays aligned
    const u = random();
    const stop = inward
      ? INWARD_FLOOR * p.scale +
        INWARD_STOP *
          u *
          Math.hypot(
            hyphaTX[hypha] - g.nodeX[node],
            hyphaTY[hypha] - g.nodeY[node],
          )
      : STOP_MAX *
        u *
        Math.hypot(
          (p.to[0] - p.from[0]) * p.width,
          (p.to[1] - p.from[1]) * p.height,
        );
    tips.push({ hypha, node, heading, width, turn: 0, acc: 0, stop });
  }

  function gap(): number {
    return Math.max(p.branchSpacing, segStep) * (0.7 + 0.6 * random());
  }

  function outside(t: Tip): boolean {
    const m = 2 * t.width;
    const x = g.nodeX[t.node];
    const y = g.nodeY[t.node];
    return (
      x < -m - edge[0] ||
      y < -m - edge[1] ||
      x > p.width + m + edge[2] ||
      y > p.height + m + edge[3]
    );
  }

  function pruneTips() {
    let k = 0;
    for (let i = 0; i < tips.length; i++) {
      const h = tips[i].hypha;
      if (g.hyphaAlive[h]) tips[k++] = tips[i];
      else if (hyphaStop[h] === Number.POSITIVE_INFINITY) hyphaStop[h] = g.time;
    }
    tips.length = k;
    if (stepped && k === 0) g.done = true;
  }

  function step(dt: number) {
    stepped = true;
    g.time += dt;
    while (g.dying.length > 0 && g.time - g.dying[0].start >= FADE_S)
      bury(g.dying.shift() as Cohort);
    if (deadN * 2 > g.segA.length) compactNow();
    if (fill > 0) gate = g.livingLength < (gate ? target : 0.97 * target);
    const v = Math.max(p.tipSpeed, segStep);
    const n = tips.length; // buds born this step start growing next step
    for (let i = 0; i < n; i++) {
      const t = tips[i];
      t.acc += v * dt;
      while (t.acc >= segStep && g.hyphaAlive[t.hypha]) {
        t.acc -= segStep;
        advance(t);
      }
    }
    pruneTips();
    thicken();
    // ageing and regrowth after the first completion, outside the tip loop (kill rewrites tips)
    if (g.done && fill === 0) {
      fill = Math.max(g.livingLength, segStep) / budget;
      setBudget();
      scheduleDeath();
    }
    if (fill === 0) return;
    // deaths only while regrowth can refill them (else side hyphae would vanish for good)
    if (
      g.time >= nextDeath &&
      p.branchSpacing < 1e9 &&
      target > trunkLen + AGE_MARGIN * (fill * budget - (inward ? trunkLen : 0))
    )
      age();
    if (gate && ++regrowTick >= REGROW_EVERY) {
      regrowTick = 0;
      regrow();
    }
  }

  function advance(t: LiveTip) {
    const h = t.hypha;
    const a = t.node;
    const ax = g.nodeX[a];
    const ay = g.nodeY[a];
    const bx = ax + Math.cos(t.heading) * segStep;
    const by = ay + Math.sin(t.heading) * segStep;

    let hit = -1;
    let hitT = 2;
    let hits = 0;
    const cnt = hash.query(ax, ay, bx, by, out);
    for (let k = 0; k < cnt; k++) {
      const s = out[k];
      if (g.segA[s] === a || g.segB[s] === a) continue;
      if (g.segHypha[s] === h && g.hyphaLength[h] - g.segPos[s] < 2 * t.width)
        continue;
      const sa = g.segA[s];
      const sb = g.segB[s];
      const tt = segmentIntersection(
        ax,
        ay,
        bx,
        by,
        g.nodeX[sa],
        g.nodeY[sa],
        g.nodeX[sb],
        g.nodeY[sb],
      );
      if (tt > 0 && tt <= 1) {
        hitSeg[hits] = s;
        hitAt[hits++] = tt;
      }
      if (tt > 0 && tt < hitT) {
        hitT = tt;
        hit = s;
      }
    }
    if (
      hit >= 0 &&
      mayFuse(t, hit, ax + (bx - ax) * hitT, ay + (by - ay) * hitT) &&
      random() < p.fusion
    ) {
      fuse(t, hit, ax + (bx - ax) * hitT, ay + (by - ay) * hitT);
      return;
    }

    const b = addNode(bx, by, g.nodeDepth[a] + segStep);
    g.hyphaLength[h] += segStep;
    g.totalLength += segStep;
    g.livingLength += segStep;
    if (g.hyphaOrder[h] === 0) trunkLen += segStep;
    const over = addSeg(a, b, segWidth(t), h, g.hyphaLength[h]);
    for (let k = 0; k < hits; k++) {
      const c = g.crossOver.length;
      const u = hitSeg[k];
      const x = ax + (bx - ax) * hitAt[k];
      const y = ay + (by - ay) * hitAt[k];
      // a coin keyed, not drawn from `random`, so going under changes no seed's shape; the
      // position varies it per seed (keys count up the same in every seed)
      let down =
        hash01(crossKeys, Math.floor(x) * 4099 + Math.floor(y)) <
        (p.under ?? 0.5);
      // two pieces of one hypha hit in a step (at their shared node) share the first one's coin
      for (let j = 0; j < k; j++)
        if (g.segHypha[hitSeg[j]] === g.segHypha[u]) {
          down = g.crossDown[c - k + j] === 1;
          break;
        }
      const low = down ? over : u;
      g.crossOver.push(down ? u : over);
      g.crossKey.push(crossKeys++);
      g.crossUnder.push(low);
      g.crossX.push(x);
      g.crossY.push(y);
      g.crossNext.push(g.segCross[low]);
      g.segCross[low] = c;
      g.overlayNext.push(-1);
      g.crossDown.push(down ? 1 : 0);
      g.crossSeg.push(over);
      // |sin| of the crossing angle; the overlay spans ~width/|sin| along the over hypha
      const sin = Math.abs(
        ((bx - ax) * (g.nodeY[g.segB[u]] - g.nodeY[g.segA[u]]) -
          (by - ay) * (g.nodeX[g.segB[u]] - g.nodeX[g.segA[u]])) /
          (segStep * (g.segLen[u] || 1)),
      );
      // under: the tip's own lumen leaves the hit tube only w·|cos|/|sin| further on
      crossEnd.push(
        g.hyphaLength[h] -
          segStep * (1 - hitAt[k]) +
          g.segWidth[u] / Math.max(sin, 0.15) +
          g.segWidth[over] +
          (down
            ? (g.segWidth[over] * Math.sqrt(1 - Math.min(sin, 1) ** 2)) /
              Math.max(sin, 0.15)
            : 0),
      );
      // the hit hypha's pieces within the bridge's reach must exist before it is drawn; the
      // reach along either hypha at the widest widths (×1.15 variation, +30 % thickening)
      hostEnd.push(
        g.segPos[u] -
          Math.hypot(x - g.nodeX[g.segB[u]], y - g.nodeY[g.segB[u]]) +
          (0.75 *
            (g.segWidth[over] + g.segWidth[u]) *
            (1 + Math.sqrt(1 - Math.min(sin, 1) ** 2)) +
            3 * p.scale) /
            Math.max(sin, 0.3) +
          2 * p.scale,
      );
      pending.push(c);
    }
    t.node = b;
    if (
      outside(t) ||
      pastLine(t) ||
      (inward && seekDone(t, b)) ||
      g.hyphaLength[h] >= regrowLen[h]
    ) {
      g.hyphaAlive[h] = false;
      settle(h, over);
      return;
    }
    settle(h, over);

    t.turn = t.turn * TURN_DECAY + (random() - 0.5) * TURN_NOISE;
    // with a line `to` gives a direction (pull along u), inward a point; both with a slow keyed drift
    const drift =
      DRIFT *
      Math.sin(
        (TAU * g.hyphaLength[h]) / (DRIFT_LEN * p.scale) +
          g.hyphaKey[h] * 2.39996,
      );
    const goal = line
      ? main + drift
      : inward && seekFrom[h] < 0
        ? Math.atan2(hyphaTY[h] - g.nodeY[b], hyphaTX[h] - g.nodeX[b]) + drift
        : t.heading;
    t.heading = wrap(
      t.heading + t.turn + wrap(goal - t.heading) * (1 - p.spread) * PULL,
    );
    if (random() < segStep / (KINK_EVERY * p.scale)) {
      const k = KINK_MIN + (KINK_MAX - KINK_MIN) * random();
      t.heading = wrap(t.heading + (random() < 0.5 ? -k : k));
    }
    steer(t);

    if (
      g.hyphaLength[h] - lastBud[h] >= budGap[h] &&
      (fill > 0 ? gate : g.totalLength < budget) &&
      tips.length < MAX_TIPS // conservative: still counts tips that died this step
    ) {
      // apical dominance: deeper orders bud less; the bud point advances either way
      if (random() < 0.5 ** g.hyphaOrder[h]) bud(t);
      else {
        lastBud[h] = g.hyphaLength[h];
        budGap[h] = gap();
      }
    }
  }

  /** Branch emergence: buds ramp from half to full width over their first 3 widths. */
  function rampWidth(t: LiveTip): number {
    if (g.hyphaParentSeg[t.hypha] < 0) return t.width;
    return (
      t.width *
      (0.75 + 0.25 * Math.min(1, g.hyphaLength[t.hypha] / (3 * t.width)))
    );
  }

  /** A new segment's width: the ramp times the keyed variation at the hypha's length. */
  function segWidth(t: LiveTip): number {
    const h = t.hypha;
    return rampWidth(t) * widthVar(g.hyphaKey[h], g.hyphaLength[h], p.scale);
  }

  /**
   * A segment's current width from its birth width: order 0 keeps it; a side branch takes its
   * committed factor, capped at 0.95 of its parent segment's current width, never below birth.
   */
  function thick(h: number, w0: number): number {
    const ps = g.hyphaParentSeg[h];
    if (ps < 0) return w0;
    return Math.max(w0, Math.min(w0 * hyphaF[h], 0.95 * g.segWidth[ps]));
  }

  /**
   * Commits side branches whose width moved >= THICK_STEP since the last commit and queues them
   * for a repaint; ascending ids, so parents widen first. Sim time only; allocates nothing.
   */
  function thicken() {
    committed.length = 0;
    for (let h = 0; h < hyphaF.length; h++) {
      if (g.hyphaOrder[h] < 1 || g.hyphaDeath[h] >= 0) continue;
      const f =
        1 + THICK * (1 - Math.exp(-(g.time - g.hyphaBorn[h]) / THICK_TAU));
      if ((f - hyphaF[h]) * hyphaW[h] < THICK_STEP * p.scale) continue;
      hyphaF[h] = f;
      fresh[h] = 1;
      committed.push(h);
    }
    if (committed.length === 0) return;
    for (let s = 0; s < g.segA.length; s++) {
      const h = g.segHypha[s];
      if (!fresh[h] || g.segDeath[s] >= 0) continue;
      const w = thick(h, g.segWidth0[s]);
      if (w !== g.segWidth[s]) fresh[h] = 2;
      g.segWidth[s] = w;
      g.maxWidth = Math.max(g.maxWidth, w);
    }
    for (const h of committed) {
      if (fresh[h] === 2 && !g.widened.includes(h)) g.widened.push(h);
      fresh[h] = 0;
    }
    g.widthCommits++;
  }

  /** True if `pos` is at least J from every connection point on hypha h. */
  function clear(h: number, pos: number, J: number): boolean {
    for (const c of conn[h]) if (Math.abs(pos - c) < J) return false;
    return true;
  }

  /**
   * Fusion rules: grown branches only, not into the parent near the bud point, and
   * no junction within J of another connection point on the host or on the tip's hypha.
   */
  function mayFuse(t: LiveTip, s: number, x: number, y: number): boolean {
    if (g.segFusion[s] >= 0) return false; // a fusion segment is never a host (as in regrow)
    const h = t.hypha;
    // inward trunks come from separate roots, so they join like branches of one tree
    if (
      (g.hyphaOrder[h] < 1 && !(inward && p.fusion > 0)) ||
      g.hyphaLength[h] < FUSE_MIN * t.width
    )
      return false;
    // no grazing fusions: the tip must meet the host at 30° or more (|sin| >= 0.5)
    const sx = g.nodeX[g.segB[s]] - g.nodeX[g.segA[s]];
    const sy = g.nodeY[g.segB[s]] - g.nodeY[g.segA[s]];
    if (
      Math.abs(Math.cos(t.heading) * sy - Math.sin(t.heading) * sx) <
      FUSE_SIN * g.segLen[s]
    )
      return false;
    const host = g.segHypha[s];
    const sb = g.segB[s];
    const pos = g.segPos[s] - Math.hypot(x - g.nodeX[sb], y - g.nodeY[sb]);
    const J = junctionGap(g.segWidth0[s], p.branchSpacing);
    const end =
      g.hyphaLength[h] + Math.hypot(x - g.nodeX[t.node], y - g.nodeY[t.node]);
    if (!clear(host, pos, J) || !clear(h, end, J)) return false;
    const ps = g.hyphaParentSeg[h];
    if (ps < 0 || host !== g.segHypha[ps]) return true;
    return Math.abs(pos - budPos[h]) >= FUSE_MIN * t.width;
  }

  /** True when an inward tip stops: inside its stop, at once without fusion, else after seeking SEEK_LEN widths. */
  function seekDone(t: LiveTip, b: number): boolean {
    const h = t.hypha;
    if (seekFrom[h] < 0) {
      if (
        Math.hypot(hyphaTX[h] - g.nodeX[b], hyphaTY[h] - g.nodeY[b]) >= t.stop
      )
        return false;
      if (p.fusion <= 0) return true;
      seekFrom[h] = g.hyphaLength[h];
    }
    return g.hyphaLength[h] - seekFrom[h] >= SEEK_LEN * t.width;
  }

  /** Order 0 turns away from nearby hyphae (inward: homes like a branch); fusing branches turn toward them. */
  function steer(t: LiveTip) {
    const h = t.hypha;
    const w = t.width;
    const lead = g.hyphaOrder[h] === 0 && !(inward && p.fusion > 0);
    const seek = seekFrom[h] >= 0;
    if (!lead && (p.fusion <= 0 || g.hyphaLength[h] < FUSE_MIN * w)) return;
    const tx = g.nodeX[t.node];
    const ty = g.nodeY[t.node];
    const cx = Math.cos(t.heading);
    const cy = Math.sin(t.heading);
    // probe point and radius
    const px = lead ? tx + cx * AVOID_AHEAD * w : tx;
    const py = lead ? ty + cy * AVOID_AHEAD * w : ty;
    const r = (lead ? AVOID_RANGE : seek ? SEEK_RANGE : HOME_RANGE) * w;
    let best = r * r;
    let qx = 0;
    let qy = 0;
    let found = false;
    const cnt = hash.query(px - r, py - r, px + r, py + r, out);
    for (let k = 0; k < cnt; k++) {
      const s = out[k];
      const sh = g.segHypha[s];
      if (lead ? sh === h && g.hyphaLength[h] - g.segPos[s] < 2 * w : sh === h)
        continue;
      const ax = g.nodeX[g.segA[s]];
      const ay = g.nodeY[g.segA[s]];
      const dx = g.nodeX[g.segB[s]] - ax;
      const dy = g.nodeY[g.segB[s]] - ay;
      const l2 = dx * dx + dy * dy;
      const u =
        l2 > 0
          ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
          : 0;
      const nx = ax + u * dx - px;
      const ny = ay + u * dy - py;
      const d2 = nx * nx + ny * ny;
      if (d2 >= best || d2 === 0) continue;
      if (
        !lead &&
        (Math.abs(wrap(Math.atan2(ny, nx) - t.heading)) >
          (seek ? SEEK_CONE : HOME_CONE) ||
          !mayFuse(t, s, px + nx, py + ny))
      )
        continue;
      best = d2;
      qx = nx;
      qy = ny;
      found = true;
    }
    if (!found) return;
    const off = wrap(Math.atan2(qy, qx) - t.heading);
    const turn = seek ? SEEK_TURN : HOME_TURN;
    t.heading = wrap(
      lead
        ? t.heading - Math.sign(off) * AVOID_TURN
        : t.heading + Math.max(-turn, Math.min(turn, off)),
    );
  }

  /** Buds a branch at the node 4–6 widths behind the tip. */
  function bud(t: LiveTip) {
    const h = t.hypha;
    const target = g.hyphaLength[h] - (4 + 2 * random()) * t.width;
    let node = t.node;
    for (;;) {
      const s = incoming(node, h);
      if (s < 0) return; // hypha still shorter than the bud distance
      if (g.segPos[s] <= target) {
        // too close to another connection point: retry on the next segment (apical dominance
        // is re-rolled there, so the bud may be dropped)
        if (
          !clear(h, g.segPos[s], junctionGap(g.segWidth0[s], p.branchSpacing))
        )
          return;
        conn[h].push(g.segPos[s]);
        const angle = branchAngle() * side[h];
        side[h] = -side[h];
        const dir = Math.atan2(
          g.nodeY[node] - g.nodeY[g.segA[s]],
          g.nodeX[node] - g.nodeX[g.segA[s]],
        );
        // a regrowth hypha's bud gets what is left of its budget
        spawn(
          node,
          dir + angle,
          branchWidth(t.width),
          s,
          regrowLen[h] - g.hyphaLength[h],
        );
        lastBud[h] = g.hyphaLength[h];
        budGap[h] = gap();
        return;
      }
      node = g.segA[s];
    }
  }

  /** Branch angle: about branchAngle ± 15°, clamped to 30–90° (rad). */
  function branchAngle(): number {
    return (
      Math.min(90, Math.max(30, p.branchAngle + (random() - 0.5) * 30)) * DEG
    );
  }

  /** 0.8 of the parent, widened to passWidth where that stays within 0.9 of the parent. */
  function branchWidth(w: number): number {
    return Math.max(minWidth, 0.8 * w, Math.min(passWidth, 0.9 * w));
  }

  /** Starts a death cohort of 1–3 eligible leaves, the first weighted toward the oldest stop. */
  function age() {
    scheduleDeath();
    const u = ageRandom();
    const count = 1 + Math.floor(ageRandom() * 3);
    const n = g.hyphaKey.length;
    const parent = new Uint8Array(n);
    for (let k = 0; k < n; k++) {
      const ps = g.hyphaParentSeg[k];
      if (ps >= 0 && g.hyphaDeath[k] < 0) parent[g.segHypha[ps]] = 1;
    }
    const eligible: number[] = [];
    let sum = 0;
    for (let h = 0; h < n; h++)
      if (
        g.hyphaOrder[h] >= 1 &&
        g.hyphaDeath[h] < 0 &&
        !g.hyphaAlive[h] &&
        !parent[h] &&
        g.time - hyphaStop[h] > AGE_S
      ) {
        eligible.push(h);
        sum += g.time - hyphaStop[h];
      }
    if (eligible.length === 0) return;
    let first = eligible[eligible.length - 1];
    let acc = u * sum;
    for (const h of eligible) {
      acc -= g.time - hyphaStop[h];
      if (acc < 0) {
        first = h;
        break;
      }
    }
    // the rest: the eligible leaves whose bud nodes lie nearest to the first's
    const bud = (h: number) => g.segB[g.hyphaParentSeg[h]];
    const d2 = (h: number) =>
      (g.nodeX[bud(h)] - g.nodeX[bud(first)]) ** 2 +
      (g.nodeY[bud(h)] - g.nodeY[bud(first)]) ** 2;
    const near = eligible.filter((h) => h !== first);
    near.sort((a, b) => d2(a) - d2(b) || a - b);
    kill([first, ...near.slice(0, count - 1)]);
  }

  /** Buds one regrowth branch where a sampled order 0–1 segment has the most free space beside it. */
  function regrow() {
    if (p.renewal <= 0 || p.branchSpacing >= 1e9 || tips.length >= MAX_TIPS)
      return;
    // length the live regrowth tips will still add
    let claimed = 0;
    for (const t of tips)
      if (regrowLen[t.hypha] < Number.POSITIVE_INFINITY)
        claimed += Math.max(0, regrowLen[t.hypha] - g.hyphaLength[t.hypha]);
    const len = Math.min(
      target - g.livingLength - claimed,
      0.2 * fill * budget,
    );
    let best = 0;
    let bestS = -1;
    let bestDir = 0;
    // a host near a random point: by ids-free geometry, so compaction can't change the pick,
    // and hosts beside large empty areas are the likeliest
    const R = Math.max(p.width, p.height) / 4;
    for (let tries = 0, found = 0; tries < 12 && found < 3; tries++) {
      const x = random() * p.width;
      const y = random() * p.height;
      let s = -1;
      let d2 = R * R;
      const cnt = hash.query(x - R, y - R, x + R, y + R, out);
      for (let k = 0; k < cnt; k++) {
        const q = out[k];
        const h = g.segHypha[q];
        const J = junctionGap(g.segWidth0[q], p.branchSpacing);
        const e = (g.nodeX[g.segB[q]] - x) ** 2 + (g.nodeY[g.segB[q]] - y) ** 2;
        if (
          e >= d2 ||
          g.hyphaOrder[h] > 1 ||
          g.hyphaAlive[h] ||
          g.segFusion[q] >= 0 ||
          g.segPos[q] > g.hyphaLength[h] - J ||
          !clear(h, g.segPos[q], J)
        )
          continue;
        d2 = e;
        s = q;
      }
      if (s < 0) continue;
      const w = g.segWidth0[s];
      found++;
      const b = g.segB[s];
      const bx = g.nodeX[b];
      const by = g.nodeY[b];
      const dir = Math.atan2(by - g.nodeY[g.segA[s]], bx - g.nodeX[g.segA[s]]);
      const angle = branchAngle();
      for (let sd = -1; sd <= 1; sd += 2) {
        const a = dir + sd * angle;
        const r = 6 * w;
        const px = bx + Math.cos(a) * r;
        const py = by + Math.sin(a) * r;
        // free space: distance from the probe to the nearest living segment, up to r
        let free = r;
        const cnt = hash.query(px - r, py - r, px + r, py + r, out);
        for (let k = 0; k < cnt; k++) {
          const q = out[k];
          const ax = g.nodeX[g.segA[q]];
          const ay = g.nodeY[g.segA[q]];
          const dx = g.nodeX[g.segB[q]] - ax;
          const dy = g.nodeY[g.segB[q]] - ay;
          const l2 = dx * dx + dy * dy;
          const f =
            l2 > 0
              ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
              : 0;
          free = Math.min(free, Math.hypot(ax + f * dx - px, ay + f * dy - py));
        }
        if (free > best) {
          best = free;
          bestS = s;
          bestDir = a;
        }
      }
    }
    const s = bestS;
    if (s < 0 || best < 2 * g.segWidth0[s] || len < 12 * g.segWidth0[s]) return;
    conn[g.segHypha[s]].push(g.segPos[s]);
    spawn(g.segB[s], bestDir, branchWidth(g.segWidth0[s]), s, len);
  }

  function incoming(node: number, h: number): number {
    for (const s of g.nodeSegs[node])
      if (g.segB[s] === node && g.segHypha[s] === h) return s;
    return -1;
  }

  /** Joins the tip to segment `s` at (x, y), splitting `s` there, and kills the tip. */
  function fuse(t: LiveTip, s: number, x: number, y: number) {
    const sa = g.segA[s];
    const sb = g.segB[s];
    let j: number;
    if (Math.hypot(x - g.nodeX[sa], y - g.nodeY[sa]) < SNAP) j = sa;
    else if (Math.hypot(x - g.nodeX[sb], y - g.nodeY[sb]) < SNAP) j = sb;
    else {
      const f =
        g.segLen[s] > 0
          ? Math.hypot(x - g.nodeX[sa], y - g.nodeY[sa]) / g.segLen[s]
          : 0;
      j = addNode(
        x,
        y,
        g.nodeDepth[sa] + f * (g.nodeDepth[sb] - g.nodeDepth[sa]),
      );
      const tail = addSeg(j, sb, g.segWidth0[s], g.segHypha[s], g.segPos[s]);
      g.segWidth[tail] = g.segWidth[s]; // the same tube: its cap was set at the last commit
      const bs = g.nodeSegs[sb];
      bs.splice(bs.indexOf(s), 1);
      g.nodeSegs[j].push(s);
      g.segB[s] = j;
      g.segLen[s] = Math.hypot(x - g.nodeX[sa], y - g.nodeY[sa]);
      g.segPos[s] -= g.segLen[tail];
      moveCrossings(s, tail);
    }
    // position of j along the host: s now ends at j unless j snapped to its A end
    fusionHost.push(g.segHypha[s]);
    fusionPos.push(j === sa ? g.segPos[s] - g.segLen[s] : g.segPos[s]);
    conn[g.segHypha[s]].push(fusionPos[fusionPos.length - 1]);
    const h = t.hypha;
    const len = Math.hypot(
      g.nodeX[j] - g.nodeX[t.node],
      g.nodeY[j] - g.nodeY[t.node],
    );
    g.hyphaLength[h] += len;
    g.totalLength += len;
    g.livingLength += len;
    const f = addSeg(t.node, j, segWidth(t), h, g.hyphaLength[h]);
    g.segFusion[f] = g.fusionNode.length;
    g.fusionSeg.push(f);
    g.fusionKey.push(fusionKeys++);
    g.fusionNode.push(j);
    g.fusionWidth.push(g.segWidth0[s]);
    g.fusionTime.push(g.time);
    conn[h].push(g.hyphaLength[h]);
    t.node = j;
    g.hyphaAlive[h] = false;
    settle(h, f);
  }

  /**
   * After a split of s at J into s (A→J) and tail (J→B): the crossings past J move onto the tail,
   * and the overlays of s and of the moved under-crossings onto the tail, which is drawn last.
   */
  function moveCrossings(s: number, tail: number) {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const jx = g.nodeX[g.segB[s]] - ax;
    const jy = g.nodeY[g.segB[s]] - ay;
    const past = (c: number) =>
      (g.crossX[c] - ax) * jx + (g.crossY[c] - ay) * jy > g.segLen[s] ** 2;
    let keep = -1;
    const under: number[] = [];
    for (let c = g.segCross[s], n: number; c >= 0; c = n) {
      n = g.crossNext[c];
      if (past(c)) {
        g.crossUnder[c] = tail;
        g.crossNext[c] = g.segCross[tail];
        g.segCross[tail] = c;
        if (!pending.includes(c)) under.push(c);
      } else {
        g.crossNext[c] = keep;
        keep = c;
      }
    }
    g.segCross[s] = keep;
    for (let c = 0; c < g.crossOver.length; c++)
      if (g.crossOver[c] === s && past(c)) g.crossOver[c] = tail;
    for (let q = 0; q < tail && under.length > 0; q++) {
      let head = g.segOverlay[q];
      for (let c = head, prev = -1; c >= 0; c = g.overlayNext[c])
        if (under.includes(c)) {
          if (prev < 0) head = g.overlayNext[c];
          else g.overlayNext[prev] = g.overlayNext[c];
        } else prev = c;
      g.segOverlay[q] = head;
    }
    for (let c = g.segOverlay[s], n: number; c >= 0; c = n) {
      n = g.overlayNext[c];
      if (!under.includes(c)) under.push(c);
    }
    g.segOverlay[s] = -1;
    for (const c of under) {
      g.overlayNext[c] = g.segOverlay[tail];
      g.segOverlay[tail] = c;
    }
  }

  /** Hands hypha h's pending overlays it has grown past (all, once dead) to its segment s. */
  function settle(h: number, s: number) {
    let k = 0;
    for (const c of pending) {
      const top = g.segHypha[g.crossOver[c]];
      const under = g.segHypha[g.crossUnder[c]];
      const down = g.crossDown[c] === 1;
      const grower = down ? under : top;
      const hit = down ? top : under;
      if (
        (grower === h || hit === h) &&
        past(grower, crossEnd[c]) &&
        past(hit, hostEnd[c])
      ) {
        // a stop on resize (tests only; the library redraws instead) hands an older segment on:
        // the holder must be newer than both tubes' pieces
        const by =
          s < g.segA.length - 1 ? Math.max(s, newest(grower), newest(hit)) : s;
        g.overlayNext[c] = g.segOverlay[by];
        g.segOverlay[by] = c;
      } else pending[k++] = c;
    }
    pending.length = k;
  }

  /** True once hypha h has grown to `end` or stopped. */
  function past(h: number, end: number): boolean {
    return !g.hyphaAlive[h] || g.hyphaLength[h] >= end;
  }

  /** Hypha h's newest segment. */
  function newest(h: number): number {
    let q = g.segA.length - 1;
    while (q >= 0 && g.segHypha[q] !== h) q--;
    return q;
  }

  function drop(list: number[], v: number) {
    const i = list.indexOf(v);
    if (i >= 0) list.splice(i, 1);
  }

  function kill(hyphae: number[]) {
    const t = g.time;
    const dead = new Set<number>();
    for (const h of hyphae)
      if (g.hyphaOrder[h] >= 1 && g.hyphaDeath[h] < 0) dead.add(h);
    // leaf-first: a hypha with a living child outside the cohort stays (children have higher ids)
    for (let k = g.hyphaKey.length - 1; k > 0 && dead.size > 0; k--) {
      const ps = g.hyphaParentSeg[k];
      if (ps >= 0 && g.hyphaDeath[k] < 0 && !dead.has(k))
        dead.delete(g.segHypha[ps]);
    }
    if (dead.size === 0) return;
    const segs: number[] = [];
    // a fusion segment may already be dying or dead, with the host it ran into
    for (let s = 0; s < g.segA.length; s++)
      if (dead.has(g.segHypha[s]) && g.segDeath[s] < 0) {
        g.segDeath[s] = t;
        segs.push(s);
      }
    // fusions of living hyphae into the cohort: each leaves a dead end, closed at the fade's end
    for (let i = 0; i < g.fusionSeg.length; i++) {
      const q = g.fusionSeg[i];
      if (!dead.has(fusionHost[i]) || g.segDeath[q] >= 0) continue;
      g.segDeath[q] = t;
      segs.push(q);
      const prev = incoming(g.segA[q], g.segHypha[q]);
      if (prev >= 0) g.segCapAt[prev] = t + FADE_S;
    }
    const c: Cohort = {
      start: t,
      segs,
      x0: Infinity,
      y0: Infinity,
      x1: -Infinity,
      y1: -Infinity,
    };
    for (const s of segs) {
      const a = g.segA[s];
      const b = g.segB[s];
      hash.remove(s, g.nodeX[a], g.nodeY[a], insBX[s], insBY[s]);
      g.livingLength -= g.segLen[s];
      c.x0 = Math.min(c.x0, g.nodeX[a], g.nodeX[b]);
      c.y0 = Math.min(c.y0, g.nodeY[a], g.nodeY[b]);
      c.x1 = Math.max(c.x1, g.nodeX[a], g.nodeX[b]);
      c.y1 = Math.max(c.y1, g.nodeY[a], g.nodeY[b]);
    }
    for (const h of dead) {
      g.hyphaDeath[h] = t;
      g.hyphaAlive[h] = false;
    }
    // crossings with a dying side leave the living chains and the pending overlays
    const gone = (x: number) =>
      g.segDeath[g.crossOver[x]] >= 0 || g.segDeath[g.crossUnder[x]] >= 0;
    const unlink = (head: number, next: number[]) => {
      while (head >= 0 && gone(head)) head = next[head];
      for (let x = head; x >= 0; x = next[x]) {
        let n = next[x];
        while (n >= 0 && gone(n)) n = next[n];
        next[x] = n;
      }
      return head;
    };
    for (let s = 0; s < g.segA.length; s++)
      if (g.segDeath[s] < 0) {
        g.segCross[s] = unlink(g.segCross[s], g.crossNext);
        g.segOverlay[s] = unlink(g.segOverlay[s], g.overlayNext);
      }
    let k = 0;
    for (const x of pending) if (!gone(x)) pending[k++] = x;
    pending.length = k;
    // a bud with no segment never reaches bury: free its spot on the parent here
    for (const h of dead)
      if (g.hyphaLength[h] === 0 && g.hyphaParentSeg[h] >= 0)
        drop(conn[g.segHypha[g.hyphaParentSeg[h]]], budPos[h]);
    if (c.segs.length > 0) {
      g.dying.push(c);
      g.cohortsStarted++;
    }
    pruneTips();
  }

  /** Ends a cohort's fade: its segments leave `nodeSegs`, its junctions free their spots. */
  function bury(c: Cohort) {
    deadN += c.segs.length;
    for (const s of c.segs) {
      drop(g.nodeSegs[g.segA[s]], s);
      drop(g.nodeSegs[g.segB[s]], s);
      const h = g.segHypha[s];
      const fi = g.segFusion[s];
      if (fi >= 0) {
        drop(conn[fusionHost[fi]], fusionPos[fi]);
        drop(conn[h], g.segPos[s]);
      }
      // a dead branch's first segment: its bud point on the parent
      const ps = g.hyphaParentSeg[h];
      if (
        g.hyphaDeath[h] >= 0 &&
        ps >= 0 &&
        Math.abs(g.segPos[s] - g.segLen[s]) < 1e-6
      )
        drop(conn[g.segHypha[ps]], budPos[h]);
    }
  }

  function compactNow() {
    const { segA, segB, segHypha, segDeath, hyphaDeath, time } = g;
    const nS = segA.length;
    const segMap: number[] = [];
    const hyphaMap: number[] = [];
    const nodeMap: number[] = [];
    // marks first (0 = kept): a kept segment keeps its nodes and hypha; so do living hyphae, the roots
    for (let n = 0; n < g.nodeX.length; n++) nodeMap.push(n < g.roots ? 0 : -1);
    for (const t of tips) nodeMap[t.node] = 0;
    for (let h = 0; h < hyphaDeath.length; h++)
      hyphaMap.push(hyphaDeath[h] < 0 ? 0 : -1);
    for (let s = 0; s < nS; s++) {
      const drop = segDeath[s] >= 0 && time - segDeath[s] >= FADE_S;
      segMap.push(drop ? -1 : 0);
      if (drop) continue;
      nodeMap[segA[s]] = 0;
      nodeMap[segB[s]] = 0;
      hyphaMap[segHypha[s]] = 0;
    }
    const crossMap = g.crossOver.map((o, c) =>
      segMap[o] < 0 || segMap[g.crossUnder[c]] < 0 ? -1 : 0,
    );
    const fusionMap = g.fusionSeg.map((f) => (segMap[f] < 0 ? -1 : 0));
    for (const map of [segMap, nodeMap, hyphaMap, crossMap, fusionMap]) {
      let k = 0;
      for (let i = 0; i < map.length; i++) if (map[i] >= 0) map[i] = k++;
    }
    const re = (a: number[], map: number[]) => {
      for (let i = 0; i < a.length; i++) a[i] = a[i] < 0 ? a[i] : map[a[i]];
    };
    // kept chain links skip dropped crossings, read through their old links (left untouched)
    const relink = (a: number[], next: number[], keep: number[]) => {
      for (let i = 0; i < a.length; i++) {
        if (keep[i] < 0) continue;
        let c = a[i];
        while (c >= 0 && crossMap[c] < 0) c = next[c];
        a[i] = c < 0 ? -1 : crossMap[c];
      }
    };
    /** Keeps, in order, the entries of each array whose `map` entry is >= 0. */
    const filter = (map: number[], ...arrays: unknown[][]) => {
      // first dropped entry: everything before it stays in place
      let i0 = 0;
      while (i0 < map.length && map[i0] === i0) i0++;
      for (const a of arrays) {
        let k = i0;
        for (let i = i0; i < map.length; i++) if (map[i] >= 0) a[k++] = a[i];
        a.length = k;
      }
    };
    /** Remaps the ids in `a` and drops the dropped ones. */
    const reList = (a: number[], map: number[]) => {
      let k = 0;
      for (let i = 0; i < a.length; i++) if (map[a[i]] >= 0) a[k++] = map[a[i]];
      a.length = k;
    };
    relink(g.segCross, g.crossNext, segMap);
    relink(g.segOverlay, g.overlayNext, segMap);
    relink(g.crossNext, g.crossNext, crossMap);
    relink(g.overlayNext, g.overlayNext, crossMap);
    re(g.segA, nodeMap);
    re(g.segB, nodeMap);
    re(g.segHypha, hyphaMap);
    re(g.segFusion, fusionMap);
    re(g.hyphaParentSeg, segMap);
    re(g.crossOver, segMap);
    re(g.crossUnder, segMap);
    re(g.crossSeg, segMap);
    re(g.fusionSeg, segMap);
    re(g.fusionNode, nodeMap);
    re(fusionHost, hyphaMap);
    for (const list of g.nodeSegs) reList(list, segMap);
    for (const c of g.dying) reList(c.segs, segMap);
    reList(pending, crossMap);
    reList(g.widened, hyphaMap);
    for (const t of tips) {
      t.hypha = hyphaMap[t.hypha];
      t.node = nodeMap[t.node];
    }
    filter(
      segMap,
      g.segA,
      g.segB,
      g.segWidth,
      g.segWidth0,
      g.segLen,
      g.segHypha,
      g.segPos,
      g.segCross,
      g.segOverlay,
      g.segFusion,
      g.segDeath,
      g.segCapAt,
      insBX,
      insBY,
    );
    filter(nodeMap, g.nodeX, g.nodeY, g.nodeDepth, g.nodeSegs);
    filter(
      hyphaMap,
      g.hyphaLength,
      g.hyphaAlive,
      g.hyphaParentSeg,
      g.hyphaOrder,
      g.hyphaBorn,
      hyphaF,
      hyphaW,
      fresh,
      g.hyphaBright,
      g.hyphaKey,
      g.hyphaDeath,
      conn,
      budPos,
      lastBud,
      budGap,
      side,
      hyphaStop,
      regrowLen,
      seekFrom,
      hyphaTX,
      hyphaTY,
    );
    filter(
      crossMap,
      g.crossOver,
      g.crossUnder,
      g.crossX,
      g.crossY,
      g.crossKey,
      g.crossNext,
      g.overlayNext,
      crossEnd,
      hostEnd,
      g.crossDown,
      g.crossSeg,
    );
    filter(
      fusionMap,
      g.fusionNode,
      g.fusionWidth,
      g.fusionTime,
      g.fusionKey,
      g.fusionSeg,
      fusionHost,
      fusionPos,
    );
    // the hash holds living segments only: remapping in place keeps every cell and its order,
    // as a rebuild would
    hash.remap(segMap);
    g.segMap = segMap;
    g.nodeMap = nodeMap;
    g.hyphaMap = hyphaMap;
    deadN = 0;
    g.compactions++;
  }
}
