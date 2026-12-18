import { hash01 } from '../noise';
import { NUCLEUS_VARIANTS } from '../options';
import {
  advance,
  type Conveyor,
  createConveyor,
  hyphaSegAt,
  layout,
  remap as remapConveyor,
  segIndex,
  slotCount,
  slotPos,
} from './conveyor';
import { createGrid, type Grid } from './crowd';
import { FADE_S, type Growth, isApical } from './growth';
import type { Modulation } from './modulation';

export const MAX_NUCLEI = 8500;
export const MAX_BURSTS = 16;

export interface TransportParams {
  density: number;
  scale: number;
  /** Division and soft sinks (default true); entry at the start node runs either way. Not live. */
  turnover?: boolean;
  /** Internal: share of regulars riding the conveyor as beads, (0, 1] (default BEAD_SHARE). */
  beadShare?: number;
  /** 1 when growth is radial: inbound nuclei pass through the start node (a number: setParams). */
  radial?: number;
  /** False: the first step leaves a grown network empty, and the nuclei stream in from the start (default true). */
  prime?: boolean;
}

export interface Transport {
  /** Live nuclei, stored in [0, count). */
  count: number;
  seg: Int32Array;
  t: Float32Array;
  dir: Int8Array;
  /** +1 outbound (toward greater `nodeDepth`), -1 inbound (toward A ends: the path to the root). */
  bound: Int8Array;
  /** Class speed in px/s. */
  speed: Float32Array;
  /** Eased class speed px/s: follows `speed` (0 while paused) with τ = 0.4 s. */
  vel: Float32Array;
  /** Seconds left in a pause, 0 when moving. */
  pause: Float32Array;
  /** Depth of focus in [-1, 1], a slow random walk. */
  z: Float32Array;
  /** Shape wobble phase, rad. */
  shape: Float32Array;
  /** Colour variant index, 0..NUCLEUS_VARIANTS-1. */
  bucket: Uint8Array;
  /** Nucleus size factor, U(0.75, 1.3) at spawn. */
  size: Float32Array;
  /** Short-axis squeeze 0..0.25: ramps up while squeezing past a neighbour. */
  squish: Float32Array;
  /** Lateral offset -1..1 (0 in tubes <= 6 px × scale wide); eases toward its lane. */
  lat: Float32Array;
  /** World position (incl. lateral offset) and segment angle, updated each step. */
  x: Float32Array;
  y: Float32Array;
  angle: Float32Array;
  /** Draw offset (world px) added to x, y: a bead's cluster shift along its tube, 0 for others. */
  ox: Float32Array;
  oy: Float32Array;
  /** Per hypha: flow direction (+1 outbound / -1); re-rolled every 10–30 s. */
  hyphaFlow: number[];
  /** Per hypha: living leaf hyphae in its subtree, itself included. */
  hyphaFeed: number[];
  /** Per hypha: nuclei on it (the routing fill; read-only outside). */
  hyphaN: number[];
  /** Burst glow 0..1: 1 while carried, else max boost decaying at GLOW_DECAY (transients 1.5/s). */
  glow: Float32Array;
  /** Active bursts (pressure fronts travelling outward in depth from the start). */
  burstCount: number;
  /** Per front: depth px, speed px/s, half width px, strength 0..1. */
  frontD: Float32Array;
  frontC: Float32Array;
  frontW: Float32Array;
  frontS: Float32Array;
  /** Total bursts started. */
  burstsFired: number;
  /** Density target this step; transient burst nuclei sit above the regular ones. */
  baseCount: number;
  /** Alpha multiplier 0..1 per nucleus: entry, sink and transient fades. */
  fade: Float32Array;
  /** Creation serial per nucleus. */
  uid: Int32Array;
  /** Division stretch 0..1 of both halves: up over 0.1 s, relaxing over 0.3 s; 0 = not dividing. */
  split: Float32Array;
  /** Ride share ρ ~ U(0.5, 1) of front speed, drawn at pickup (regulars) or spawn (transients). */
  rho: Float32Array;
  /** Regular nuclei, stored in [0, regulars()); transients above. */
  regulars(): number;
  /** Read-only (tests): 1 = fading out by a sink. */
  readonly sink: Uint8Array;
  /** Read-only (tests): 1 while a front carries it. */
  readonly carried: Uint8Array;
  /** 0 bead (rides the conveyor), 1 runner (passes the beads, feeds the growing front). */
  kind: Uint8Array;
  /** A bead's absolute slot id on its hypha's conveyor, -1 none; `slotLane` its lane. */
  slot: Int32Array;
  slotLane: Uint8Array;
  /** Read-only (tests): the slot rows. */
  readonly conveyor: Conveyor;
  /** Hypha h's filled lane-slots over n·lanes as of the last step (0 without slots). */
  conveyorFill(h: number): number;
  step(dt: number): void;
  /** Starts a front; false on an empty network or with MAX_BURSTS fronts running. */
  burst(strength: number): boolean;
  setParams(p: Partial<TransportParams>): void;
  /**
   * Test hook, called at every junction decision in a move: the node, the segment it came by,
   * the one taken (-1 blocked), the bound it arrived with, the one it leaves with, and whether
   * it fell back.
   */
  onRoute?: (
    node: number,
    from: number,
    next: number,
    bound: number,
    leave: number,
    fell: boolean,
  ) => void;
}

const TRIES = 8; // random picks before giving up on finding a non-apical segment
export const VMAX = 480; // px/s at scale 1
const SQUISH_MAX = 0.25;
const SQUISH_RATE = 1.25; // per s: full squish in 0.2 s, relaxes at the same rate
const EASE = 0.4; // s, speed easing time constant
const SHAPE_WRAP = 20 * Math.PI; // common period of sin(shape) and sin(0.7·shape)
const STUCK = 3; // s blocked below 20 % of its free speed before squeezing regardless of width
const DIVIDE_S = 0.4; // s a dividing pair takes to separate
const RISE = 0.25; // share of DIVIDE_S over which `split` rises from 0 to 1 (0.1 s), then decays
const DIVIDE_RATE = 2; // divisions per nucleus per s at an empty network, × (1 − nReg / target)
const GROW_DIVIDE = 1.5; // division rate factor while growing, so the count keeps up with length
const GROW_PICKS = 3; // best of N picks: the deepest divides (feeds the front), fullest hypha sinks
const ENTRY_FADE_S = 0.3; // s fade-in of a nucleus entering at the start node (or division partner)
const SINK_FADE_S = 0.5; // s fade-out before a sunk nucleus is removed
const DWELL_S = 2; // s near a dead end before it may sink there
const DWELL_W = 4; // widths from a dead end that count as near it
const END_RATE = 0.5; // sinks per s for a nucleus dwelling at a dead end
const OVER_RATE = 0.2; // sinks per s per excess nucleus above the target
const TLANES = [1, -1, 0]; // transient entry lanes: the walls first, then past a nucleus mid-tube
const GLOW_DECAY = 0.75; // per s: a swept regular's glow fades over 1.3 s, a wake behind the front
const PICKUP_TAU = 0.15; // s, time constant of the pickup ramp toward the carried speed
const QUOTA_S = 0.3; // s over which a front's transient quota becomes available
const SPAWN_S = 2; // s after its start a front may still let transients in, until its quota is met
const TRUNK_PX = 150; // px of trunk (path length) along which transients may also enter
const TRUNK_TRIES = 3; // trunk entry attempts per step
const CLEAR_PX = 8; // px from the start node kept clear of inbound regulars while transients enter
const DRAIN_V = 150; // px/s floor for a dying hypha's inbound drain: ~900 px empties in the fade
const REMOVE_CAP = 2; // per-step cap on transient trims, counting the uncapped sink removals first
const CAND = 32; // candidate segments per lead lookup, at most (a node holds a few)
const ADJ = 8; // cached segments at a segment's two nodes
const ADJ_FULL = 255; // more than ADJ: crowd() reads nodeSegs
const U_TRUNK = 11; // px/s conveyor drift of a root hypha, × scale (≥ the fastest side row)
const U_SIDE = 8; // px/s of a side hypha, × U(0.7, 1.3) keyed per hypha
const FILL = 0.85; // bead fill at which a row stops dividing (slots are sized for it)
const HAND_S = 0.3; // s a handed-over or re-snapped bead eases to its new slot
/** Default beadShare: the conveyor is on. */
const BEAD_SHARE = 0.77;
/** Target share of runners among the regulars at the default beadShare. */
export const RUNNER_SHARE = 0.23;
const R_UP = 0.065; // per s per bead: a bead leaves its slot as a runner (transport stream)
const SETTLE_V = 30; // px/s × scale: a runner slower than this settles into a free slot
const SETTLE_R = 0.3; // d0: how near a free lane-slot it must be
const BEAD_PASS = 0.8; // squeeze factor of a runner passing a bead
const BUD_R = 3; // px × scale: a bud feed's parent bead is shown this near the bud node
const RUN_MIN = 1; // s a new runner runs before it may settle (else it falls back into its slot)

/** Lateral room for a nucleus centre: w/2 − wall − gap − half the nucleus. */
export function lateralRoom(w: number, size: number, scale: number): number {
  return Math.max(0, w / 2 - 1.2 * scale - 0.8 * scale - 1.9 * scale * size);
}

const lerp = (a: number, b: number, s: number) => a + (b - a) * s;

export function createTransport(
  g: Growth,
  params: TransportParams,
  random: () => number,
  mod?: Modulation,
): Transport {
  const p = { ...params };
  // flow m, read once per step (fields: closure doubles box)
  const mf = { m: 1, cluster: 0.5, pulse: 0 };
  const timer = new Float32Array(MAX_NUCLEI);
  const noAdopt = new Uint8Array(MAX_NUCLEI); // 1 = ignore flow adoption until the next re-roll
  const flowTimer: number[] = [];
  // routing fill. Invariant: hyphaN[h] = nuclei in [0, count) on hypha h. Its only update sites:
  // spawned(), removeNucleus(), and the hypha change in step()'s move loop
  const hyphaN: number[] = [];
  const hyphaA: number[] = []; // tube area Σ width·length per hypha, living segments only
  let areaSegs = 0; // segments summed into hyphaA
  let widths = 0; // g.widthCommits summed into hyphaA
  let areaSum = 0;
  let perArea = 0; // target nuclei per px² of tube (width × length)
  // Float64: the queue pass compares speeds for equality, and float32 rounding would never settle
  const vFree = new Float64Array(MAX_NUCLEI); // pre-crowd speed (the crowd step's input)
  const vOut = new Float64Array(MAX_NUCLEI); // crowd-limited speed
  const ux = new Float64Array(MAX_NUCLEI); // unit vector of the nucleus's segment, A→B
  const uy = new Float64Array(MAX_NUCLEI);
  const lead = new Int32Array(MAX_NUCLEI); // nucleus in contact ahead, -1 none
  const fac = new Float32Array(MAX_NUCLEI); // > 0 squeeze factor, 0 queue, -1 head-on
  const gapF = new Float64Array(MAX_NUCLEI); // queue speed factor from the gap to the lead
  const lane = new Float32Array(MAX_NUCLEI); // own lateral lane
  const side = new Float32Array(MAX_NUCLEI); // lateral target while squeezing
  const squeezing = new Uint8Array(MAX_NUCLEI);
  const stuck = new Float32Array(MAX_NUCLEI); // s crowd-limited below 20 % while in contact
  let grid = createGrid(g.width, g.height, 16 * params.scale, MAX_NUCLEI);
  let gridW = g.width;
  let gridH = g.height;
  let gridS = params.scale;
  // nuclei spawned this step, which the grid (built by the last crowd()) has not seen
  let newGrid = createGrid(g.width, g.height, 16 * params.scale, MAX_NUCLEI);
  const newSeg = new Int32Array(MAX_NUCLEI);
  const newT = new Float32Array(MAX_NUCLEI);
  const newSize = new Float32Array(MAX_NUCLEI);
  const newX = new Float32Array(MAX_NUCLEI);
  const newY = new Float32Array(MAX_NUCLEI);
  let nNew = 0;
  // the per-segment index: nuclei sorted by t within each segment, rebuilt each step before crowd()
  let segFirst = new Int32Array(1024);
  let segCount = new Int32Array(1024);
  // per segment, per graph change: next in its hypha from B, tree path into A; -1 none, -2 a start node
  let segNext = new Int32Array(1024);
  let segPrev = new Int32Array(1024);
  let segL = new Float64Array(1024); // segLen, fixed until the segment count changes
  let segAdj = new Int32Array(1024 * ADJ);
  let segAdjN = new Uint8Array(1024);
  let linkSegs = -1; // g.segA.length when segNext / segPrev were built
  let linkComp = -1; // g.compactions then
  const order = new Int32Array(MAX_NUCLEI);
  const cand = new Int32Array(CAND); // crowd(): candidate segments of one lead lookup
  const turnover = params.turnover !== false;
  let primed = false;
  // unprimed on a grown network: the growing front's division runs until the count first reaches its target
  let filling = false;
  let nextUid = 0;
  const sink = new Uint8Array(MAX_NUCLEI); // 1 = fading out, removed at fade 0
  let nSink = 0; // regulars with sink = 1
  const ahead = new Uint8Array(MAX_NUCLEI); // 1 = the half of a dividing pair that pulls ahead
  const divQ = new Float32Array(MAX_NUCLEI); // division progress 0..1 over DIVIDE_S; 0 = none
  const hyphaEnd: number[] = []; // per hypha: position of a dead end found by a nucleus, -1 none
  const dwell = new Float32Array(MAX_NUCLEI); // s within DWELL_W widths of its hypha's dead end
  let divAcc = 0; // fractional divisions owed
  let overAcc = 0; // fractional over-target sinks owed
  const entrySegs: number[] = []; // first segments of the start tips (segA = a start node)
  const trunkSegs: number[] = []; // root-hypha segments starting within TRUNK_PX of the start
  let trunkN = 0; // segments scanned for trunkSegs
  const boost = new Float32Array(MAX_NUCLEI); // strongest front boost this step
  const carried = new Uint8Array(MAX_NUCLEI); // 1 while a front carries it (boost > 0.3, under cap)
  const carryGen = new Int32Array(MAX_NUCLEI); // generation of its last carrier front, 0 none
  const carryDone = new Uint8Array(MAX_NUCLEI); // 1 = released by carryGen: that front ignores it
  const carryDist = new Float32Array(MAX_NUCLEI); // px travelled while carried
  const recoil = new Float32Array(MAX_NUCLEI); // px of backflow still to travel after release
  const recoilV = new Float32Array(MAX_NUCLEI); // backflow speed floor, px/s
  const ramp = new Float32Array(MAX_NUCLEI); // pickup ramp 0 → 1 (τ = PICKUP_TAU)
  const carryCap = new Float32Array(MAX_NUCLEI); // px it may be carried, U(1, 2)·W at pickup
  const frontGen = new Int32Array(MAX_BURSTS); // unique per front (burstsFired at its start)
  const parked = new Uint8Array(MAX_NUCLEI); // 1 = waiting at a dead end for the front to pass
  const parkT = new Float32Array(MAX_NUCLEI); // s parked so far
  const through = new Uint8Array(MAX_NUCLEI); // 1 = passed a turnaround while carried
  const frontP = new Float32Array(MAX_BURSTS); // per front: transients still to add to `extra`
  // transient burst nuclei sit at [nReg, count), above the regular ones at [0, nReg)
  let nReg = 0;
  let removed = 0; // nuclei removed this step by sinks and trims; trims stop at REMOVE_CAP
  const frontE = new Float32Array(MAX_BURSTS); // per front: its share of `extra` so far
  let extra = 0; // transients wanted
  // an ended front's share waits until the front would be 2W past the deepest node
  const pendS = new Float32Array(MAX_BURSTS);
  const pendT = new Float32Array(MAX_BURSTS);
  let pendN = 0;
  let fading = 0; // part of `extra` decaying now
  let fadeRate = 0; // its decay per s: the sum of the active shares' rates
  const END_CAP = 2 * MAX_BURSTS;
  const endR = new Float32Array(END_CAP); // rate per s
  const endT = new Float32Array(END_CAP); // s left
  let endN = 0;
  function endShare(S: number) {
    fading += S;
    if (endN < END_CAP) {
      endR[endN] = S / 2;
      endT[endN++] = 2;
    } else {
      // storm overflow: merge into the share that lasts longest, draining within its life
      let m = 0;
      for (let q = 1; q < END_CAP; q++) if (endT[q] > endT[m]) m = q;
      const r = S / Math.max(endT[m], 1 / 60);
      endR[m] += r;
      fadeRate += r;
      return;
    }
    fadeRate += S / 2;
  }
  let rootN = 0; // segments scanned for entrySegs
  let entryAt = 0; // first entry segment tried; rotates with several start nodes so none starves
  let maxDepth = 0; // deepest living node; rescanned when a cohort starts or after a compaction
  let depthN = 0; // nodes scanned for maxDepth
  let compactions = g.compactions; // growth compactions followed so far
  let cohorts = g.cohortsStarted; // death cohorts followed so far
  // scratch state for move(): current segment, position and direction
  let cs = 0;
  let ct = 0;
  let cd = 1;
  let cb = 1; // bound of the moving nucleus
  let cNoAdopt = 0; // noAdopt of the moving nucleus
  let cFell = false; // the move passed a turnaround
  let cRoot = false; // the move reached a start node
  let fellBack = false; // junctionChoice took a segment against the bound
  let px = 0;
  let py = 0;
  let pa = 0;
  let pux = 1; // unit vector of the segment
  let puy = 0;
  const conv = createConveyor();
  const kind = new Uint8Array(MAX_NUCLEI);
  const slot = new Int32Array(MAX_NUCLEI);
  const slotLane = new Uint8Array(MAX_NUCLEI);
  const bShow = new Float64Array(MAX_NUCLEI); // a bead's shown position along its hypha
  const boff = new Float32Array(MAX_NUCLEI); // px easing offset on top of slot + jitter
  const boffV = new Float32Array(MAX_NUCLEI); // px/s it eases back to 0 at
  const doff = new Float32Array(MAX_NUCLEI); // px drawn along the hypha past its place (cluster)
  let kids = new Uint8Array(64); // updateFeed scratch: 1 = has a living child
  const again = new Uint8Array(MAX_NUCLEI); // beadStep scratch: 1 re-snap, 2 row end, 3 base end
  const bAlong = new Float64Array(MAX_NUCLEI); // beadStep scratch: slot centre before a re-layout
  const runT = new Float32Array(MAX_NUCLEI); // s since it last left a slot as a runner
  // 1: a front lifted it from its slot, 2: it left a dying row; it settles in the first free slot
  const lifted = new Uint8Array(MAX_NUCLEI);
  const jitW = new Float64Array(MAX_NUCLEI); // bead jitter: rad/s and phase, keyed by the uid
  const jitP = new Float64Array(MAX_NUCLEI);
  let upAcc = 0; // fractional bead → runner switches owed
  let occ = new Int32Array(1024); // lane-slot → bead, -1 free; rebuilt from slot[] each step
  let occOff = new Int32Array(64); // per hypha: its first lane-slot in occ
  let bCount = new Int32Array(64); // per hypha: beads holding a lane-slot this step
  let oldD0 = new Float64Array(64); // per hypha: d0 before a re-layout
  let laySegs = -1; // g.segA.length, perArea, g.widthCommits and tip count at the last layout
  let layPer = -1;
  let layW = -1;
  let layTips = -1;
  let layCoh = -1; // g.cohortsStarted: a death closes the tails fusing into it
  let primeBeads = false;
  let clock = 0; // s of transport time (jitter phase)
  const at = { seg: 0, t: 0 }; // hyphaSegAt output
  const at2 = { seg: 0, t: 0 }; // hyphaSegAt output for the drawn place (drawAt)
  let segIx: { off: Int32Array; ids: Int32Array } = {
    off: new Int32Array(0),
    ids: new Int32Array(0),
  }; // the segment index, fetched once per beadStep (placeBead)

  const tr: Transport = {
    count: 0,
    seg: new Int32Array(MAX_NUCLEI),
    t: new Float32Array(MAX_NUCLEI),
    dir: new Int8Array(MAX_NUCLEI),
    bound: new Int8Array(MAX_NUCLEI),
    speed: new Float32Array(MAX_NUCLEI),
    vel: new Float32Array(MAX_NUCLEI),
    pause: new Float32Array(MAX_NUCLEI),
    z: new Float32Array(MAX_NUCLEI),
    shape: new Float32Array(MAX_NUCLEI),
    bucket: new Uint8Array(MAX_NUCLEI),
    size: new Float32Array(MAX_NUCLEI),
    squish: new Float32Array(MAX_NUCLEI),
    lat: new Float32Array(MAX_NUCLEI),
    x: new Float32Array(MAX_NUCLEI),
    y: new Float32Array(MAX_NUCLEI),
    angle: new Float32Array(MAX_NUCLEI),
    ox: new Float32Array(MAX_NUCLEI),
    oy: new Float32Array(MAX_NUCLEI),
    hyphaFlow: [],
    hyphaFeed: [],
    hyphaN,
    glow: new Float32Array(MAX_NUCLEI),
    burstCount: 0,
    frontD: new Float32Array(MAX_BURSTS),
    frontC: new Float32Array(MAX_BURSTS),
    frontW: new Float32Array(MAX_BURSTS),
    frontS: new Float32Array(MAX_BURSTS),
    burstsFired: 0,
    baseCount: 0,
    fade: new Float32Array(MAX_NUCLEI),
    uid: new Int32Array(MAX_NUCLEI),
    split: new Float32Array(MAX_NUCLEI),
    rho: new Float32Array(MAX_NUCLEI),
    // a method, not a getter: an accessor slows every property read on tr (~50 % per step)
    regulars: () => nReg,
    sink,
    carried,
    kind,
    slot,
    slotLane,
    conveyor: conv,
    conveyorFill,
    step,
    burst,
    setParams(q) {
      for (const [k, v] of Object.entries(q))
        if (typeof v === 'number' && Number.isFinite(v))
          Object.assign(p, { [k]: v });
    },
  };
  const perNucleus: (
    | Float32Array
    | Float64Array
    | Int32Array
    | Int8Array
    | Uint8Array
  )[] = [
    tr.seg,
    tr.t,
    tr.dir,
    tr.bound,
    tr.speed,
    tr.vel,
    tr.pause,
    tr.z,
    tr.shape,
    tr.bucket,
    tr.size,
    tr.squish,
    tr.lat,
    tr.x,
    tr.y,
    tr.angle,
    tr.ox,
    tr.oy,
    tr.glow,
    tr.fade,
    tr.uid,
    tr.split,
    tr.rho,
    ramp,
    carryCap,
    divQ,
    sink,
    ahead,
    dwell,
    timer,
    noAdopt,
    vFree,
    vOut,
    ux,
    uy,
    lead,
    fac,
    gapF,
    lane,
    side,
    squeezing,
    stuck,
    boost,
    carried,
    carryGen,
    carryDone,
    carryDist,
    recoil,
    recoilV,
    parked,
    parkT,
    through,
    kind,
    slot,
    slotLane,
    bShow,
    boff,
    boffV,
    doff,
    runT,
    lifted,
    jitW,
    jitP,
  ];
  return tr;

  /** Follows the latest compaction; only its maps exist, so step() throws if one was missed. */
  function remap() {
    compactions = g.compactions;
    // from the top: removeNucleus(i) only moves nuclei above i
    for (let i = tr.count - 1; i >= 0; i--) {
      const s = g.segMap[tr.seg[i]];
      tr.seg[i] = Math.max(0, s);
      if (s < 0) removeNucleus(i); // safety net: the death drain empties dropped segments first
    }
    const hm = g.hyphaMap;
    for (const a of [tr.hyphaFlow, tr.hyphaFeed, flowTimer, hyphaEnd]) {
      // hyphae this transport has not seen yet keep their place at the end, unset
      const n = Math.min(hm.length, a.length);
      let k = 0;
      for (let h = 0; h < n; h++) if (hm[h] >= 0) a[k++] = a[h];
      a.length = k;
    }
    {
      const n = Math.min(hm.length, bCount.length);
      let k = 0;
      for (let h = 0; h < n; h++) if (hm[h] >= 0) bCount[k++] = bCount[h];
      bCount.fill(0, k);
    }
    hyphaN.length = tr.hyphaFlow.length;
    hyphaN.fill(0);
    for (let i = 0; i < tr.count; i++) hyphaN[g.segHypha[tr.seg[i]]]++;
    areaSegs = -1; // hyphaA is summed afresh below
    entrySegs.length = 0;
    rootN = 0;
    entryAt = 0;
    trunkSegs.length = 0;
    trunkN = 0;
    rescanDepth();
    // slot ids are per hypha: slot[] stays valid
    remapConveyor(conv, hm);
  }

  function rescanDepth() {
    maxDepth = 0;
    const nd = g.nodeDepth;
    for (depthN = 0; depthN < nd.length; depthN++) {
      const segs = g.nodeSegs[depthN];
      for (let k = 0; k < segs.length; k++)
        if (g.segDeath[segs[k]] < 0) {
          maxDepth = Math.max(maxDepth, nd[depthN]);
          break;
        }
    }
  }

  /** Segment s is closed to new nuclei: a growing tip's apex, or dying. */
  function closed(s: number): boolean {
    return isApical(g, s) || g.segDeath[s] >= 0;
  }

  /** Nucleus i's segment fades out within a second: it must be gone before compaction. */
  function doomed(i: number): boolean {
    const d = g.segDeath[tr.seg[i]];
    return d >= 0 && g.time - d > FADE_S - 1;
  }

  function swapNuclei(i: number, j: number) {
    for (let k = 0; k < perNucleus.length; k++) {
      const a = perNucleus[k];
      const v = a[i];
      a[i] = a[j];
      a[j] = v;
    }
  }

  function removeNucleus(i: number) {
    hyphaN[g.segHypha[tr.seg[i]]]--;
    if (i < nReg) {
      if (sink[i]) nSink--;
      swapNuclei(i, nReg - 1);
      i = --nReg;
    }
    // the transients above shift down in order: their fades depend on their rank
    for (let k = 0; k < perNucleus.length; k++)
      perNucleus[k].copyWithin(i, i + 1, tr.count);
    tr.count--;
  }

  function eligible(i: number): boolean {
    return !carried[i] && !(recoil[i] > 0) && divQ[i] === 0 && !sink[i];
  }

  function startSink(i: number) {
    sink[i] = 1;
    nSink++;
    slot[i] = -1; // a sinking bead stays where it is and frees its slot
  }

  /** Makes the new nucleus at `count` regular: it takes slot nReg; that transient moves up. */
  function promote(): number {
    if (tr.count > nReg) swapNuclei(nReg, tr.count);
    tr.count++;
    return nReg++;
  }

  function pickSeg(young = false): number {
    const n = g.segA.length;
    for (let k = 0; k < TRIES && n > 0; k++) {
      const r = random();
      const s = Math.floor((young ? 1 - r * r : r) * n);
      if (!closed(s)) return s;
    }
    return -1;
  }

  /** Fast speed class 72–480 px/s at scale 1. */
  function rollSpeed(): number {
    const r = 0.55 + 0.45 * random();
    const u = random();
    const sf = p.scale;
    if (r < 0.93) return lerp(72, 190, u) * sf;
    return lerp(190, 480, u) * sf;
  }

  /** Living leaf count per subtree; children have higher ids than parents. */
  function updateFeed(hyphae: number) {
    tr.hyphaFeed.length = hyphae;
    if (hyphae > kids.length)
      kids = new Uint8Array(Math.max(hyphae, kids.length * 2));
    kids.fill(0, 0, hyphae);
    for (let h = 0; h < hyphae; h++) {
      const ps = g.hyphaParentSeg[h];
      if (ps >= 0 && g.hyphaDeath[h] < 0) kids[g.segHypha[ps]] = 1; // roots have no parent segment
    }
    for (let h = 0; h < hyphae; h++)
      tr.hyphaFeed[h] = kids[h] || g.hyphaDeath[h] >= 0 ? 0 : 1;
    for (let h = hyphae - 1; h >= 0; h--) {
      const ps = g.hyphaParentSeg[h];
      if (ps >= 0) tr.hyphaFeed[g.segHypha[ps]] += tr.hyphaFeed[h];
    }
  }

  function free(i: number): number {
    const k = g.segDeath[tr.seg[i]] >= 0 ? 1 : mf.m;
    return Math.min(VMAX * p.scale, tr.vel[i]) * k;
  }

  /** Direction on s for bound b: inbound toward A (the tree path), outbound to the deeper end. */
  function dirFor(s: number, b: number): number {
    return b < 0 || g.nodeDepth[g.segB[s]] >= g.nodeDepth[g.segA[s]] ? b : -b;
  }

  function rollFlow(h: number) {
    tr.hyphaFlow[h] = random() < 0.9 ? 1 : -1;
    flowTimer[h] = lerp(10, 30, random());
  }

  function weight(s: number): number {
    const h = g.segHypha[s];
    return g.segWidth[s] / (1 + conveyorFill(h));
  }

  function fill(h: number): number {
    const a = perArea * hyphaA[h];
    return a > 0 ? hyphaN[h] / a : 0;
  }

  /**
   * Picks the next segment for (cs, cb) arriving at `node`; sets cs, ct, cd, cb, fellBack.
   * Inbound follows the tree path (closed or at a start node: blocked, no detour); outbound picks
   * deeper open segments by width / (1 + fill); entering another hypha adopts its flow at p 0.8.
   */
  function junctionChoice(node: number, from: number): boolean {
    const fromDying = g.segDeath[from] >= 0;
    fellBack = false;
    const pass = cb < 0;
    if (pass) {
      if (!p.radial || node !== 0) return treePath(node, from, fromDying);
      cb = 1;
    }
    const segs = g.nodeSegs[node];
    const d = g.nodeDepth[node];
    let sum = 0;
    for (let k = 0; k < segs.length; k++) {
      const s = segs[k];
      const far = g.segA[s] === node ? g.segB[s] : g.segA[s];
      if (open(s, from, fromDying) && g.nodeDepth[far] > d) sum += weight(s);
    }
    fellBack = sum === 0;
    if (fellBack)
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k];
        if (open(s, from, fromDying)) sum += weight(s);
      }
    if (sum === 0) {
      if (pass) cb = -1;
      return false;
    }
    if (pass) cRoot = false; // a pass through the radial start node doesn't sink there
    let r = random() * sum;
    let next = -1;
    for (let k = 0; k < segs.length && r >= 0; k++) {
      const s = segs[k];
      const far = g.segA[s] === node ? g.segB[s] : g.segA[s];
      if (!open(s, from, fromDying) || (!fellBack && g.nodeDepth[far] <= d))
        continue;
      next = s;
      r -= weight(s);
    }
    if (fellBack) {
      // head away from `node`; its bound follows its direction, so flow adoption can't pull it back
      cs = next;
      cd = g.segA[next] === node ? 1 : -1;
      cb = cd;
      ct = cd > 0 ? 0 : 1;
      return true;
    }
    const h = g.segHypha[next];
    if (
      !cNoAdopt &&
      h !== g.segHypha[from] &&
      tr.hyphaFlow[h] < 0 &&
      random() < 0.8
    ) {
      cb = -1;
      // entered at B: inbound along it, back along that hypha; entered at A: the tree path here
      if (g.segB[next] === node) {
        cs = next;
        cd = -1;
        ct = 1;
        return true;
      }
      if (treePath(node, next, fromDying)) return true;
      cb = 1;
    }
    cs = next;
    cd = dirFor(next, 1);
    ct = g.segA[next] === node ? 0 : 1;
    return true;
  }

  function treePath(node: number, from: number, fromDying: boolean): boolean {
    const segs = g.nodeSegs[node];
    for (let k = 0; k < segs.length; k++) {
      const s = segs[k];
      if (g.segB[s] !== node || g.segFusion[s] >= 0) continue;
      if (!open(s, from, fromDying)) return false;
      cs = s;
      cd = -1;
      ct = 1;
      return true;
    }
    return false;
  }

  function open(s: number, from: number, fromDying: boolean): boolean {
    return s !== from && !isApical(g, s) && (fromDying || g.segDeath[s] < 0);
  }

  /** Moves (cs, ct, cd) with bound cb by dist px; false when blocked at a node. */
  function move(dist: number): boolean {
    for (let iter = 0; iter < 64; iter++) {
      const len = g.segLen[cs];
      const remain = (cd > 0 ? 1 - ct : ct) * len;
      if (dist < remain) {
        ct += (cd * dist) / len;
        break;
      }
      dist -= remain;
      ct = cd > 0 ? 1 : 0;
      const node = cd > 0 ? g.segB[cs] : g.segA[cs];
      if (node < g.roots) cRoot = true;
      const rb = cb;
      const from = cs;
      if (!junctionChoice(node, from)) {
        tr.onRoute?.(node, from, -1, rb, cb, fellBack);
        return false;
      }
      cFell ||= fellBack;
      tr.onRoute?.(node, from, cs, rb, cb, fellBack);
    }
    ct = Math.min(1, Math.max(0, ct));
    return true;
  }

  // accepted: for one step the previous grid misses a nucleus moved by a swap-remove or promote()
  function crowded(i: number): boolean {
    return (
      near(grid, i, tr.seg, tr.t, tr.size, i) ||
      near(newGrid, i, newSeg, newT, newSize, nNew)
    );
  }

  function near(
    gr: Grid,
    i: number,
    seg: Int32Array,
    ts: Float32Array,
    size: Float32Array,
    n: number,
  ): boolean {
    const s = tr.seg[i];
    const t = tr.t[i];
    const len = g.segLen[s];
    const r = 1.6 * 1.9 * p.scale;
    const si = tr.size[i];
    // a cell (16 px × scale) is wider than a contact (≤ 7.9 px × scale)
    const { head, next, cols, rows } = gr;
    const c = gr.cellOf(tr.x[i], tr.y[i]);
    const cx = c % cols;
    const cy = (c - cx) / cols;
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(rows - 1, cy + 1); yy++)
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(cols - 1, cx + 1); xx++)
        for (let k = head[yy * cols + xx]; k >= 0; k = next[k])
          if (
            k < n && // the grid may hold ids dropped since it was built
            seg[k] === s &&
            Math.abs(ts[k] - t) * len < r * (si + size[k])
          )
            return true;
    return false;
  }

  function spawned() {
    const i = tr.count;
    const u = nextUid++;
    tr.uid[i] = u;
    // its bead jitter, keyed by the uid (cached: placing every bead each step is the hot path)
    jitW[i] = (2 * Math.PI) / (4 + 4 * hash01(u, 12));
    jitP[i] = 2 * Math.PI * hash01(u, 13);
    hyphaN[g.segHypha[tr.seg[i]]]++;
    const c = newGrid.cellOf(tr.x[i], tr.y[i]);
    newGrid.next[nNew] = newGrid.head[c];
    newGrid.head[c] = nNew;
    newX[nNew] = tr.x[i];
    newY[nNew] = tr.y[i];
    newSeg[nNew] = tr.seg[i];
    newT[nNew] = tr.t[i];
    newSize[nNew++] = tr.size[i];
  }

  function spawn(i: number, s: number) {
    tr.seg[i] = s;
    tr.t[i] = random();
    tr.bound[i] = random() < 0.6 ? 1 : -1;
    tr.dir[i] = dirFor(s, tr.bound[i]);
    tr.speed[i] = rollSpeed();
    tr.bucket[i] = Math.floor(random() * NUCLEUS_VARIANTS);
    tr.lat[i] = g.segWidth[s] > 6 * p.scale ? random() * 2 - 1 : 0;
    lane[i] = tr.lat[i];
    timer[i] = 2 + 4 * random();
    noAdopt[i] = 0;
    tr.glow[i] = 0;
    doff[i] = 0;
    carried[i] = 0;
    carryGen[i] = 0;
    ramp[i] = 0;
    recoil[i] = 0;
    parked[i] = 0;
    parkT[i] = 0;
    through[i] = 0;
    tr.size[i] = 0.75 + 0.55 * random();
    tr.squish[i] = 0;
    stuck[i] = 0;
    tr.pause[i] = 0;
    tr.z[i] = 2 * random() - 1;
    tr.shape[i] = 2 * Math.PI * random();
    tr.fade[i] = 1;
    tr.split[i] = 0;
    divQ[i] = 0;
    sink[i] = 0;
    ahead[i] = 0;
    dwell[i] = 0;
    kind[i] = 1;
    slot[i] = -1;
    lifted[i] = 0;
    tr.vel[i] = tr.speed[i];
    placeNew(i);
  }

  function placeNew(i: number) {
    place(
      tr.seg[i],
      tr.t[i],
      tr.lat[i] * lateralRoom(g.segWidth[tr.seg[i]], tr.size[i], p.scale),
    );
    tr.x[i] = px;
    tr.y[i] = py;
    tr.ox[i] = tr.oy[i] = 0;
    tr.angle[i] = pa;
    ux[i] = pux;
    uy[i] = puy;
  }

  function step(dt: number) {
    mf.m = mod ? mod.m : 1;
    mf.cluster = mod ? mod.state.cluster : 0.5;
    mf.pulse = mod ? mod.state.pulse : 0;
    if (g.compactions !== compactions) {
      if (primed && g.compactions - compactions > 1)
        throw new Error(
          'mycelium.js: the transport missed a growth compaction',
        );
      remap();
    }
    if (g.cohortsStarted !== cohorts) {
      cohorts = g.cohortsStarted;
      areaSegs = -1;
      tr.hyphaFeed.length = 0;
      rescanDepth();
    }

    const hyphae = g.hyphaLength.length;
    if (hyphae !== tr.hyphaFeed.length) updateFeed(hyphae);
    for (let h = tr.hyphaFlow.length; h < hyphae; h++) {
      rollFlow(h);
      hyphaEnd[h] = -1;
      hyphaN[h] = 0;
    }
    if (g.segA.length !== areaSegs || g.widthCommits !== widths) {
      // while growing and on width commits; a fusion split moves area within a hypha, so sum afresh
      areaSegs = g.segA.length;
      widths = g.widthCommits;
      areaSum = 0;
      hyphaA.length = hyphae;
      hyphaA.fill(0);
      for (let s = 0; s < areaSegs; s++) {
        if (g.segDeath[s] >= 0) continue;
        const a = g.segWidth[s] * g.segLen[s];
        hyphaA[g.segHypha[s]] += a;
        areaSum += a;
      }
    }
    for (let h = 0; h < hyphae; h++) {
      flowTimer[h] -= dt;
      // a dying hypha drains inbound regardless; no draws for it, so a compaction changes nothing
      if (flowTimer[h] <= 0 && g.hyphaDeath[h] < 0) rollFlow(h);
    }

    // density is a share of the full count, so the whole slider still acts on networks past the cap
    const target = Math.floor(
      Math.max(0, mod ? mod.state.density : p.density) *
        Math.min(MAX_NUCLEI, (0.2 * g.livingLength) / p.scale),
    );
    tr.baseCount = target;
    perArea = areaSum > 0 ? target / areaSum : 0;
    // priming: the first step fills a grown network anywhere (nothing is drawn yet);
    // in the live loop the first step has no non-apical segment, so the stream starts empty
    if (!primed) {
      primed = true;
      primeBeads = p.prime !== false; // beadStep() fills the slots after the runners' share
      filling = !primeBeads;
      const share = Math.min(1, p.beadShare ?? BEAD_SHARE);
      const quota = primeBeads ? target - Math.round(share * target) : 0;
      priming: while (nReg < quota) {
        for (let k = 0; k < TRIES; k++) {
          const s = pickSeg(g.tips.length > 0); // on a growing network, near the tips
          if (s < 0) break priming;
          spawn(tr.count, s);
          if (!crowded(tr.count)) {
            spawned();
            const c = promote();
            tr.vel[c] = tr.speed[c] = rollSpeed();
            continue priming;
          }
        }
        break;
      }
    }
    transients(dt);

    if (g.width !== gridW || g.height !== gridH || p.scale !== gridS) {
      gridW = g.width;
      gridH = g.height;
      gridS = p.scale;
      grid = createGrid(gridW, gridH, 16 * gridS, MAX_NUCLEI);
      newGrid = createGrid(gridW, gridH, 16 * gridS, MAX_NUCLEI);
      nNew = 0;
    }

    const ease = Math.min(1, dt / EASE);
    const zStep = 0.3 * Math.sqrt(3 * dt); // uniform step with σ = 0.3 /s
    for (let i = 0; i < tr.count; i++) {
      tr.pause[i] = Math.max(0, tr.pause[i] - dt);
      timer[i] -= dt;
      if (timer[i] <= 0 && kind[i] !== 0) {
        timer[i] = 2 + 4 * random();
        tr.speed[i] = rollSpeed();
        if (random() < 0.15 && !carried[i] && !(recoil[i] > 0))
          tr.pause[i] = 0.3 + 0.9 * random();
        recoil[i] = 0; // the direction is re-rolled: a recoil left over would be stale
        if (random() < 0.3) tr.bound[i] = -tr.bound[i];
        const f = tr.hyphaFlow[g.segHypha[tr.seg[i]]];
        if (!noAdopt[i] && f !== tr.bound[i] && random() < 0.8) tr.bound[i] = f;
        tr.dir[i] = dirFor(tr.seg[i], tr.bound[i]);
        noAdopt[i] = 0;
      }
      // the trailing half of a dividing pair eases to a halt; a bead rests (the conveyor moves it)
      const hold =
        tr.pause[i] > 0 || (divQ[i] > 0 && !ahead[i]) || kind[i] === 0;
      tr.vel[i] += ((hold ? 0 : tr.speed[i]) - tr.vel[i]) * ease;
      tr.z[i] = Math.max(-1, Math.min(1, tr.z[i] + zStep * (2 * random() - 1)));
      tr.shape[i] += (0.5 + (tr.size[i] - 0.75) / 0.55) * dt;
      if (tr.shape[i] > SHAPE_WRAP) tr.shape[i] -= SHAPE_WRAP;
      const s = tr.seg[i];
      if (divQ[i] > 0) {
        const q = Math.min(1, divQ[i] + dt / DIVIDE_S);
        divQ[i] = q;
        tr.split[i] = q < RISE ? q / RISE : (1 - q) / (1 - RISE);
        if (q >= 1) divQ[i] = 0;
      }
      const dying = g.segDeath[s] >= 0;
      if (i < nReg && !sink[i] && doomed(i)) startSink(i); // gone before compaction
      if (i < nReg)
        tr.fade[i] = sink[i]
          ? Math.max(0, tr.fade[i] - dt / SINK_FADE_S)
          : Math.min(1, tr.fade[i] + dt / ENTRY_FADE_S);
      if (i >= nReg) {
        // a transient rides its whole front: no carry cap, no recoil; it never parks
        let own = false;
        for (let b = 0; b < tr.burstCount; b++)
          if (frontGen[b] === carryGen[i]) own = true;
        if (!own || dying) carried[i] = 0; // no carry on a dying segment
        const kt = carried[i];
        tr.glow[i] = Math.max(tr.glow[i] - 1.5 * dt, kt);
        if (kt && !through[i]) {
          tr.bound[i] = 1;
          tr.dir[i] = dirFor(s, 1);
        }
        if (dying) {
          tr.bound[i] = -1;
          tr.dir[i] = dirFor(s, -1);
        }
        boost[i] = kt;
        const vt = free(i);
        // recoilV holds ρ·c of its front (transients never recoil)
        vFree[i] = kt ? Math.max(vt, recoilV[i]) : vt;
        if (dying) vFree[i] = Math.max(vFree[i], DRAIN_V * p.scale);
        continue;
      }
      const d = tr.burstCount > 0 ? depthOf(i) : 0;
      let k = 0;
      let bs = 0;
      let bc = 0;
      let bw = 0;
      let gen = 0;
      // no pickup or carry on a dying segment: k = 0 releases a carried nucleus
      for (let b = 0; b < tr.burstCount && !dying; b++) {
        if (carryDone[i] && frontGen[b] === carryGen[i]) continue; // released by this front
        const kb = 1 - Math.abs(d - tr.frontD[b]) / tr.frontW[b];
        if (kb > k) {
          k = kb;
          bs = tr.frontS[b];
          bc = tr.frontC[b];
          bw = tr.frontW[b];
          gen = frontGen[b];
        }
      }
      tr.glow[i] = Math.max(tr.glow[i] - GLOW_DECAY * dt, k);
      if (kind[i] === 0) {
        if (!(k > 0.3 && carryGen[i] !== gen)) {
          vFree[i] = 0;
          boost[i] = 0;
          continue;
        }
        toRunner(i, false);
        lifted[i] = 1;
      }
      if (k > 0.3 && carryGen[i] !== gen) {
        carryGen[i] = gen;
        carryDone[i] = 0;
        carryDist[i] = 0;
        carried[i] = 1;
        tr.pause[i] = 0;
        recoilV[i] = 1.5 * bw; // kept for a release at k = 0, where bw is 0
        tr.rho[i] = lerp(0.5, 1, random());
        // the ramp is kept: a front overtaking a carried (or just released) nucleus keeps it
        carryCap[i] = lerp(1, 2, random()) * bw;
      }
      // a parked nucleus waits until the front is W past, at most 2·W/c: fronts can't hold it
      parkT[i] = parked[i] ? parkT[i] + dt : 0;
      const parkOver = parkT[i] * bc > 2 * bw;
      if (
        carried[i] &&
        !(parked[i] && k > 0 && !parkOver) &&
        (carryDist[i] >= carryCap[i] || k <= 0.3 || parkOver)
      ) {
        // released (cap reached or front passed): elastic recoil toward the trunk
        carried[i] = 0;
        carryDone[i] = 1;
        through[i] = 0;
        tr.bound[i] = -1;
        tr.dir[i] = dirFor(s, -1);
        noAdopt[i] = 1;
        if (bw > 0) recoilV[i] = 1.5 * bw;
        // += : a recoil cut short by the next front is kept, up to 1.5·W (= recoilV in px)
        recoil[i] = Math.min(recoil[i] + carryDist[i], recoilV[i]);
        if (k > 0.3) k = 0; // not re-boosted by the front that released it
      }
      if (carried[i] && k > 0.3 && !through[i]) {
        // carried: outbound, overriding the re-roll above
        tr.bound[i] = 1;
        tr.dir[i] = dirFor(s, 1);
      }
      if (dying) {
        tr.bound[i] = -1;
        tr.dir[i] = dirFor(s, -1);
      } else if (lifted[i] === 2 && tr.bound[i] < 0 && !(recoil[i] > 0)) {
        // out of a dying row: outbound until it settles, not to the root sink; a burst-lifted bead
        // keeps its direction (forced outbound, it emptied the trunk base)
        tr.bound[i] = 1;
        tr.dir[i] = dirFor(s, 1);
      }
      if (carried[i]) tr.glow[i] = 1; // a carried nucleus shines at the top level
      boost[i] = k;
      const v0 = free(i);
      const v = v0 * (1 + 3 * k * bs);
      ramp[i] +=
        ((carried[i] ? 1 : 0) - ramp[i]) * Math.min(1, dt / PICKUP_TAU);
      // v_burst: crowd() and the deadlock guard take this as the free speed
      // a parked nucleus stands still, so followers queue behind it instead of stacking on it
      vFree[i] =
        parked[i] && k > 0
          ? 0
          : carried[i] && k > 0.3
            ? lerp(v0, Math.max(v, tr.rho[i] * k * bc), ramp[i])
            : recoil[i] > 0 && tr.bound[i] < 0
              ? Math.max(v, recoilV[i])
              : v;
      if (dying) vFree[i] = Math.max(vFree[i], DRAIN_V * p.scale);
    }

    buildIndex();
    crowd(dt);
    let entering = false; // some front may still let transients in
    for (let b = 0; b < tr.burstCount; b++)
      if (tr.frontD[b] <= SPAWN_S * tr.frontC[b]) entering = true;

    for (let i = 0; i < tr.count; i++) {
      if (kind[i] === 0) continue; // beads move in beadStep()
      cNoAdopt = carried[i] ? 1 : noAdopt[i]; // carried: flow adoption can't turn it back
      cFell = false;
      cs = tr.seg[i];
      ct = tr.t[i];
      cd = tr.dir[i];
      cb = tr.bound[i];
      const from = cs;
      cRoot = false;
      const sep =
        ahead[i] && divQ[i] > 0
          ? (2 * 1.6 * 1.9 * p.scale * tr.size[i] * dt) / DIVIDE_S
          : 0;
      const blocked = !move(vOut[i] * dt + sep);
      parked[i] = carried[i] && blocked && boost[i] > 0 ? 1 : 0;
      if (blocked && i >= nReg) {
        carried[i] = 0;
        parked[i] = 0;
      }
      if (carried[i]) carryDist[i] += vOut[i] * dt;
      else if (recoil[i] > 0) {
        recoil[i] -= vOut[i] * dt;
        // the elastic recoil is spent: back to the hypha's flow, or drift inbound until its timer
        if (!(recoil[i] > 0) && cb < 0) {
          recoil[i] = 0;
          cb = tr.hyphaFlow[g.segHypha[cs]];
          cd = dirFor(cs, cb);
          noAdopt[i] = 0;
        }
      }
      // carried through a turnaround: keep going, don't force it back uphill
      if (cFell && carried[i]) through[i] = 1;
      if (blocked && !parked[i]) {
        cd = -cd; // no segment along the bound: flip it and go back
        cb = cd; // inbound heads toward A (dirFor); off fusion segments this is −cb
        noAdopt[i] = 1;
      }
      // the start node stays clear while transients enter: inbound regulars near it turn outbound
      // (after the blocked flip, so a regular blocked at node 0 isn't flipped back inbound)
      if (entering && i < nReg && !carried[i] && cb < 0) {
        const da = g.nodeDepth[g.segA[cs]];
        if (da + (g.nodeDepth[g.segB[cs]] - da) * ct < CLEAR_PX * p.scale) {
          recoil[i] = 0;
          cb = 1;
          cd = dirFor(cs, 1);
          noAdopt[i] = 1;
        }
      }
      if (g.segHypha[cs] !== g.segHypha[from]) {
        hyphaN[g.segHypha[from]]--;
        hyphaN[g.segHypha[cs]]++;
      }
      tr.seg[i] = cs;
      tr.t[i] = ct;
      tr.dir[i] = cd;
      tr.bound[i] = cb;
      const w = g.segWidth[cs];
      if (turnover && i < nReg) sinks(i, blocked, w, dt);
      const room = lateralRoom(w, tr.size[i], p.scale);
      if (w <= 6 * p.scale) tr.lat[i] = lane[i] = 0;
      else {
        if (cs !== from && lane[i] === 0) lane[i] = random() * 2 - 1;
        const to = squeezing[i] ? side[i] : lane[i];
        const max = room > 0 ? (4 * w * dt) / room : 2;
        tr.lat[i] += Math.max(-max, Math.min(max, to - tr.lat[i]));
      }
      place(cs, ct, tr.lat[i] * room);
      tr.x[i] = px;
      tr.y[i] = py;
      tr.angle[i] = pa;
      ux[i] = pux;
      uy[i] = puy;
      if (doff[i] !== 0) {
        const h = g.segHypha[cs];
        // at least |doff|·4/s: a runner on a row-less hypha (d0 1) still sheds it quickly
        const r = Math.max(
          1,
          Math.abs(doff[i]),
          h < conv.count ? conv.d0[h] : 0,
        );
        const along = g.segPos[cs] - (1 - ct) * g.segLen[cs];
        easeOff(i, 0, 4 * r * dt, along, g.hyphaLength[h]);
        drawAt(i, h, along, tr.lat[i] * room);
      } else tr.ox[i] = tr.oy[i] = 0;
    }

    beadStep(target, dt);
    removed = 0;
    if (turnover) turnoverStep(target, dt);
    // from the top: removeNucleus(i) only moves nuclei above i
    for (let i = nReg - 1; i >= 0; i--) {
      if (!sink[i]) continue;
      // a burst must not lose nuclei mid-ride: picked up while fading, it fades back in
      if ((carried[i] || recoil[i] > 0) && !doomed(i)) {
        sink[i] = 0;
        nSink--;
      } else if (tr.fade[i] <= 0) {
        removeNucleus(i);
        removed++;
      }
    }
    trim();
    spawnTransients(dt);
    stepBursts(dt);
  }

  function conveyorFill(h: number): number {
    if (h >= conv.count || h >= bCount.length) return 0;
    const n = slotCount(conv, h) * conv.lanes[h];
    return n > 0 ? bCount[h] / n : 0;
  }

  /** Along-tube jitter of bead i, keyed by uid: ±0.25·d0, period 4–8 s (jitW/jitP, spawned()). */
  function jitter(i: number, d0: number): number {
    return 0.25 * d0 * Math.sin(jitW[i] * clock + jitP[i]);
  }

  /** Lane shift along the tube: ±d0/4 for 2, 0 and ±d0/3 for 3, so tubes < 12 px don't overlap. */
  function stagger(h: number, l: number): number {
    const L = conv.lanes[h];
    return L > 1 ? ((l + 0.5) / L - 0.5) * conv.d0[h] : 0;
  }

  function lsIndex(h: number, k: number, l: number): number {
    return occOff[h] + (k - conv.first[h]) * conv.lanes[h] + l;
  }

  /** Bead i takes the nearest free slot of h within r of `pos`, easing `ease` s from `show`. */
  function snap(
    i: number,
    h: number,
    pos: number,
    show: number,
    r: number,
    ease: number,
  ): boolean {
    const n = slotCount(conv, h);
    const L = conv.lanes[h];
    const d0 = conv.d0[h];
    const k0 = Math.round((pos - conv.phase[h]) / d0);
    let best = -1;
    let bestD = Number.POSITIVE_INFINITY;
    for (let k = Math.max(0, k0 - 1); k <= Math.min(n - 1, k0 + 1); k++) {
      const c = conv.phase[h] + k * d0 - pos;
      for (let l = 0; l < L; l++) {
        const d = Math.abs(c + stagger(h, l)); // its lane's place, not the slot centre
        if (d > r) continue;
        const q = occOff[h] + k * L + l;
        const dl = d + 1e-3 * Math.abs((2 * l + 1) / L - 1 - tr.lat[i]);
        if (occ[q] < 0 && dl < bestD) {
          bestD = dl;
          best = q;
        }
      }
    }
    if (best < 0) return false;
    const k = Math.floor((best - occOff[h]) / L);
    occ[best] = i;
    bCount[h]++;
    slot[i] = conv.first[h] + k;
    slotLane[i] = best - occOff[h] - k * L;
    bShow[i] = show; // a bead that settles and divides in the same step starts its child here
    boff[i] =
      show - (conv.phase[h] + k * d0 + stagger(h, slotLane[i]) + jitter(i, d0));
    boffV[i] = Math.abs(boff[i]) / ease;
    return true;
  }

  /** Bead step: re-layout, drift, occupancy, row ends, re-snaps, divisions, entry, placement. */
  function beadStep(target: number, dt: number) {
    clock += dt;
    segIx = segIndex(g); // the graph holds still during the step
    const H = g.hyphaLength.length;
    if (occOff.length < H + 1) {
      let m = occOff.length;
      while (m < H + 1) m *= 2;
      occOff = new Int32Array(m);
      bCount = new Int32Array(m);
      oldD0 = new Float64Array(m);
    }
    let relaid = false;
    const before = conv.count;
    if (
      g.segA.length !== laySegs ||
      perArea !== layPer ||
      g.widthCommits !== layW ||
      g.tips.length !== layTips ||
      g.cohortsStarted !== layCoh
    ) {
      for (let i = 0; i < nReg; i++)
        if (kind[i] === 0 && slot[i] >= 0)
          bAlong[i] = slotPos(conv, g.segHypha[tr.seg[i]], slot[i]);
      for (let h = 0; h < before; h++) oldD0[h] = conv.d0[h];
      layout(conv, g, perArea, p.beadShare ?? BEAD_SHARE, p.scale);
      laySegs = g.segA.length;
      layPer = perArea;
      layW = g.widthCommits;
      layTips = g.tips.length;
      layCoh = g.cohortsStarted;
      relaid = true;
    }
    const sf = p.scale;
    for (let h = 0; h < H; h++) {
      // a dying row drains within FADE_S − 2 s, before its beads are doomed (FADE_S − 1)
      conv.u[h] =
        g.hyphaDeath[h] >= 0
          ? -Math.max(DRAIN_V * p.scale, conv.len[h] / (FADE_S - 2))
          : sf *
            mf.m *
            (g.hyphaOrder[h] === 0
              ? U_TRUNK
              : U_SIDE * (0.7 + 0.6 * hash01(g.hyphaKey[h], 11)));
      if (g.hyphaDeath[h] >= 0 && g.time - g.hyphaDeath[h] >= FADE_S)
        conv.len[h] = 0;
      advance(conv, h, dt);
    }
    let tot = 0;
    for (let h = 0; h < H; h++) {
      occOff[h] = tot;
      bCount[h] = 0;
      tot += slotCount(conv, h) * conv.lanes[h];
    }
    occOff[H] = tot;
    if (occ.length < tot) {
      let m = occ.length;
      while (m < tot) m *= 2;
      occ = new Int32Array(m);
    }
    occ.fill(-1, 0, tot);
    // claims: a bead keeps its lane-slot while its row's layout and range hold it
    for (let i = 0; i < nReg; i++) {
      again[i] = 0;
      if (kind[i] !== 0 || slot[i] < 0) continue;
      const h = g.segHypha[tr.seg[i]];
      const k = slot[i] - conv.first[h];
      if (relaid && (h >= before || conv.d0[h] !== oldD0[h])) {
        again[i] = 1;
        bAlong[i] += conv.u[h] * dt; // the old row drifted too
      } else if (k >= slotCount(conv, h)) again[i] = 2;
      else if (k < 0) again[i] = 3;
      else {
        const q = lsIndex(h, slot[i], slotLane[i]);
        if (slotLane[i] < conv.lanes[h] && occ[q] < 0) {
          occ[q] = i;
          bCount[h]++;
        } else {
          again[i] = 1;
          bAlong[i] = slotPos(conv, h, slot[i]);
        }
      }
    }
    for (let i = 0; i < nReg; i++) {
      const a = again[i];
      if (a === 0) continue;
      const h = g.segHypha[tr.seg[i]];
      if (a === 1) {
        // re-snap within 0.3·d0 or run on: never a jump; the excess sinks handle density drops
        if (!snap(i, h, bAlong[i], bShow[i], 0.3 * conv.d0[h], HAND_S))
          toRunner(i, false);
      } else if (g.segDeath[tr.seg[i]] >= 0) {
        // off a dying row: the tree-path drain takes it, then it settles (lifted 2)
        toRunner(i, false);
        lifted[i] = 2;
      } else if (a === 3 || !handOver(i, h)) startSink(i);
    }
    switchKinds(H, target, dt);
    if (turnover)
      for (let i = 0, n0 = nReg; i < n0; i++) {
        if (nReg >= target || tr.count >= MAX_NUCLEI) break;
        if (kind[i] !== 0 || slot[i] < 0 || !eligible(i) || tr.fade[i] < 1)
          continue;
        const h = g.segHypha[tr.seg[i]];
        const f = conveyorFill(h);
        // past FILL (up to full) while under the target: the runner channel keeps taking beads
        if (f >= 1 || g.hyphaDeath[h] >= 0) continue;
        const q = freeNeighbour(h, slot[i], slotLane[i]);
        // past FILL, in proportion to the count's deficit (a full-rate refill drained thin rows)
        const rate =
          f < FILL
            ? 1 - f / FILL
            : ((1 - f) / (1 - FILL)) * Math.min(1, (1 - nReg / target) * 50);
        if (q < 0 || random() >= DIVIDE_RATE * rate * dt) continue;
        divideBead(i, h, q, 0, dt);
      }
    if (turnover) budFeed(target, dt);
    for (let i = 0; i < nReg; i++)
      if (kind[i] === 0 && slot[i] >= 0) placeBead(i, dt);
    // spawned beads are placed where they start. Root entry has no fill gate: a row clumped at
    // FILL would stop refilling its base and open a drifting hole; the excess sinks fix overshoot
    for (let h = 0; h < H; h++) {
      if (g.hyphaParentSeg[h] >= 0 || g.hyphaDeath[h] >= 0) continue;
      if (slotCount(conv, h) === 0) continue;
      for (let l = 0; l < conv.lanes[h]; l++)
        if (nReg < target && tr.count < MAX_NUCLEI && occ[occOff[h] + l] < 0)
          spawnBead(h, conv.first[h], l, 0);
    }
    for (let pass = 0; primeBeads && pass < 50; pass++) {
      let free = 0;
      for (let q = 0; q < tot; q++) if (occ[q] < 0) free++;
      const want = Math.min(target, MAX_NUCLEI) - nReg;
      if (want <= 0 || free === 0 || tr.count >= MAX_NUCLEI) break;
      const share = Math.min(1, want / free);
      for (let h = 0; h < H; h++)
        for (let q = occOff[h]; q < occOff[h + 1]; q++)
          if (
            nReg < target &&
            tr.count < MAX_NUCLEI &&
            occ[q] < 0 &&
            random() < share
          ) {
            const L = conv.lanes[h];
            const k = Math.floor((q - occOff[h]) / L);
            spawnBead(h, conv.first[h] + k, q - occOff[h] - k * L, 1);
          }
    }
    primeBeads = false;
  }

  /** Slow runners settle within SETTLE_R·d0; beads leave at R_UP·(1 − beadShare)/RUNNER_SHARE. */
  function switchKinds(H: number, target: number, dt: number) {
    const vs = SETTLE_V * p.scale * mf.m;
    for (let i = 0; i < nReg; i++) {
      if (kind[i] !== 1) continue;
      runT[i] += dt;
      // a lifted one settles at any speed once released, recoil spent and off a dying row
      if (!eligible(i) || (!lifted[i] && (runT[i] < RUN_MIN || vOut[i] >= vs)))
        continue;
      const s = tr.seg[i];
      const h = g.segHypha[s];
      if (g.segDeath[s] >= 0 || h >= conv.count || slotCount(conv, h) === 0)
        continue;
      const x = g.segPos[s] - (1 - tr.t[i]) * g.segLen[s];
      if (snap(i, h, x, x, SETTLE_R * conv.d0[h], HAND_S))
        kind[i] = lifted[i] = 0;
    }
    let beads = 0;
    for (let h = 0; h < H; h++) beads += bCount[h];
    const free = 1 - (p.beadShare ?? BEAD_SHARE);
    // only below the runners' share: ungated, runners pile up and the rows run empty
    if (nReg - beads < free * target)
      upAcc += ((R_UP * free) / RUNNER_SHARE) * beads * dt;
    while (upAcc >= 1) {
      upAcc--;
      const i = Math.floor(random() * nReg);
      if (kind[i] === 0 && slot[i] >= 0 && eligible(i) && tr.fade[i] >= 1)
        toRunner(i);
    }
  }

  /** Bead i leaves its slot as a runner, easing up from vel. `held`: its lane-slot is in occ. */
  function toRunner(i: number, held = true) {
    if (held && slot[i] >= 0) {
      const h = g.segHypha[tr.seg[i]];
      occ[lsIndex(h, slot[i], slotLane[i])] = -1;
      bCount[h]--;
    }
    kind[i] = 1;
    slot[i] = -1;
    runT[i] = 0;
    tr.speed[i] = rollSpeed();
    tr.pause[i] = 0;
    timer[i] = 2 + 4 * random();
    tr.bound[i] = random() < 0.5 ? 1 : -1;
    tr.dir[i] = dirFor(tr.seg[i], tr.bound[i]);
    noAdopt[i] = 0;
    stuck[i] = 0;
    lane[i] = tr.lat[i];
  }

  function freeNeighbour(h: number, k: number, l: number): number {
    const n = slotCount(conv, h);
    const L = conv.lanes[h];
    const r = k - conv.first[h];
    if (r > 0 && occ[lsIndex(h, k - 1, l)] < 0) return lsIndex(h, k - 1, l);
    if (r < n - 1 && occ[lsIndex(h, k + 1, l)] < 0) return lsIndex(h, k + 1, l);
    for (let m = 0; m < L; m++)
      if (m !== l && occ[lsIndex(h, k, m)] < 0) return lsIndex(h, k, m);
    return -1;
  }

  /** Bead i left its row outbound: at a fusion, a host slot within 0.5·d0; false = it sinks. */
  function handOver(i: number, h: number): boolean {
    hyphaSegAt(g, h, g.hyphaLength[h], at);
    const f = at.seg;
    if (f < 0 || g.segFusion[f] < 0) return false;
    const j = g.segB[f];
    const segs = g.nodeSegs[j];
    for (let k = 0; k < segs.length; k++) {
      const q = segs[k];
      const hh = g.segHypha[q];
      if (hh === h || g.segFusion[q] >= 0 || g.segDeath[q] >= 0) continue;
      if (hh >= conv.count) return false;
      const P = g.segB[q] === j ? g.segPos[q] : g.segPos[q] - g.segLen[q];
      if (!snap(i, hh, P, P, 0.5 * conv.d0[hh], HAND_S)) return false;
      hyphaN[h]--;
      hyphaN[hh]++;
      tr.seg[i] = q;
      return true;
    }
    return false;
  }

  /** A branch's base slot fills by division of the parent bead nearest the bud, ungated by fill. */
  function budFeed(target: number, dt: number) {
    for (let h = 0; h < conv.count; h++) {
      if (nReg >= target || tr.count >= MAX_NUCLEI) return;
      const ps = g.hyphaParentSeg[h];
      if (ps < 0 || g.hyphaDeath[h] >= 0 || slotCount(conv, h) === 0) continue;
      const L = conv.lanes[h];
      const clear = Math.min(2 * BUD_R * p.scale, 0.5 * conv.d0[h]);
      const base = slotPos(conv, h, conv.first[h]);
      let q = -1;
      for (let l = 0; l < L && q < 0; l++)
        if (occ[occOff[h] + l] < 0 && base + stagger(h, l) >= clear)
          q = occOff[h] + l;
      if (q < 0) continue;
      // the parent's position at the bud node (a split may have moved ps off it)
      hyphaSegAt(g, h, 0, at);
      if (at.seg < 0) continue;
      const n = g.segA[at.seg];
      const hp = g.segHypha[ps];
      let P = -1;
      const segs = g.nodeSegs[n];
      for (let k = 0; k < segs.length && P < 0; k++) {
        const s = segs[k];
        if (g.segHypha[s] === hp)
          P = g.segB[s] === n ? g.segPos[s] : g.segPos[s] - g.segLen[s];
      }
      if (P < 0 || hp >= conv.count) continue;
      const d0 = conv.d0[hp];
      const Lp = conv.lanes[hp];
      const np = slotCount(conv, hp);
      const k0 = Math.round((P - conv.phase[hp]) / d0);
      let best = -1;
      let bestD = BUD_R * p.scale;
      for (let k = Math.max(0, k0 - 1); k <= Math.min(np - 1, k0 + 1); k++)
        for (let l = 0; l < Lp; l++) {
          const i = occ[occOff[hp] + k * Lp + l];
          if (i < 0) continue;
          const d = Math.abs(bShow[i] - P);
          if (d <= bestD && eligible(i) && tr.fade[i] >= 1) {
            best = i;
            bestD = d;
          }
        }
      if (best < 0 || random() >= DIVIDE_RATE * dt) continue;
      divideBead(best, h, q, 0, dt);
    }
  }

  /** Bead i divides into slot q of h (`show`: a branch child's start), easing out over DIVIDE_S. */
  function divideBead(
    i: number,
    h: number,
    q: number,
    show: number,
    dt: number,
  ) {
    const j = cloneForDivision(i, dt);
    const own = g.segHypha[tr.seg[i]] === h;
    if (!own) {
      hyphaSegAt(g, h, show, at);
      tr.seg[j] = at.seg;
      tr.t[j] = at.t;
      bShow[j] = show;
    }
    tr.shape[j] = 2 * Math.PI * random();
    spawned();
    const c = promote();
    const L = conv.lanes[h];
    const k = Math.floor((q - occOff[h]) / L);
    occ[q] = c;
    bCount[h]++;
    slot[c] = conv.first[h] + k;
    slotLane[c] = q - occOff[h] - k * L;
    const d0 = conv.d0[h];
    boff[c] =
      bShow[c] -
      (conv.phase[h] + k * d0 + stagger(h, slotLane[c]) + jitter(c, d0));
    boffV[c] = Math.abs(boff[c]) / DIVIDE_S;
  }

  /** A new bead in slot k, lane l of hypha h; fade 0: root entry, fading in at the start node. */
  function spawnBead(h: number, k: number, l: number, fade: number) {
    const to = slotPos(conv, h, k);
    hyphaSegAt(g, h, fade > 0 ? Math.max(0, to) : 0, at);
    if (at.seg < 0) return;
    const i = tr.count;
    spawn(i, at.seg);
    tr.t[i] = at.t;
    kind[i] = 0;
    slot[i] = k;
    slotLane[i] = l;
    boff[i] = 0;
    boffV[i] = 0;
    tr.fade[i] = fade;
    const L = conv.lanes[h];
    tr.lat[i] = lane[i] = L > 1 ? (2 * l + 1) / L - 1 : 0;
    placeNew(i);
    spawned();
    const c = promote();
    occ[lsIndex(h, k, l)] = c;
    bCount[h]++;
    if (fade === 0) {
      boff[c] = -(to + stagger(h, l) + jitter(c, conv.d0[h]));
      boffV[c] = Math.abs(boff[c]) / HAND_S;
    }
    placeBead(c, 0);
  }

  /** Places bead i at its slot + jitter + easing offset, lat easing toward its lane. */
  function placeBead(i: number, dt: number) {
    const h = g.segHypha[tr.seg[i]];
    const b = boff[i];
    if (b !== 0) {
      const st = boffV[i] * dt;
      boff[i] = Math.abs(b) <= st ? 0 : b - Math.sign(b) * st;
    }
    const d0 = conv.d0[h];
    // a live hypha's jitter stops at the open end, never into the apex
    const end = g.hyphaAlive[h] ? conv.len[h] : g.hyphaLength[h];
    const along = Math.min(
      end,
      Math.max(
        0,
        slotPos(conv, h, slot[i]) +
          stagger(h, slotLane[i]) +
          jitter(i, d0) +
          boff[i],
      ),
    );
    bShow[i] = along;
    const v = mf.cluster;
    let d = 0;
    if (v > 0.5) {
      // toward the centre of its group of n slots; absolute ids, so the groups ride the conveyor
      const n = 3 + Math.floor(3 * hash01(g.hyphaKey[h], 83));
      const r = ((slot[i] % n) + n) % n;
      d = Math.min(1, 2 * (v - 0.5)) * ((n - 1) / 2 - r) * d0;
    } else if (v < 0.5) d = -1.5 * (1 - 2 * v) * jitter(i, d0);
    // a pulse moves the beads up to 5× faster, or the hit is over before they bunch
    easeOff(i, d, 4 * (1 + 4 * mf.pulse) * d0 * dt, along, end);
    hyphaSegAt(g, h, along, at, segIx);
    const s = at.seg;
    tr.seg[i] = s;
    tr.t[i] = at.t;
    tr.bound[i] = 1;
    tr.dir[i] = dirFor(s, 1);
    const L = conv.lanes[h];
    const to = L > 1 ? (2 * slotLane[i] + 1) / L - 1 : 0;
    const w = g.segWidth[s];
    const room = lateralRoom(w, tr.size[i], p.scale);
    const max = room > 0 ? (4 * w * dt) / room : 2 * dt;
    tr.lat[i] += Math.max(-max, Math.min(max, to - tr.lat[i]));
    place(s, at.t, tr.lat[i] * room);
    tr.x[i] = px;
    tr.y[i] = py;
    tr.angle[i] = pa;
    ux[i] = pux;
    uy[i] = puy;
    if (doff[i] !== 0) drawAt(i, h, along, tr.lat[i] * room, segIx);
    else tr.ox[i] = tr.oy[i] = 0;
  }

  /** Moves doff[i] toward `to` by at most `step` px, within min(along, end − along) either way. */
  function easeOff(
    i: number,
    to: number,
    step: number,
    along: number,
    end: number,
  ) {
    // 0 at both ends: a hand-over to another hypha (at an end) then moves no drawn bead
    const m = Math.min(along, end - along);
    const o = doff[i] + Math.max(-step, Math.min(step, to - doff[i]));
    doff[i] = Math.max(-m, Math.min(m, o));
  }

  /** ox, oy of nucleus i at x, y (`along` on h): the exact place doff further along the hypha. */
  function drawAt(
    i: number,
    h: number,
    along: number,
    off: number,
    ix?: { off: Int32Array; ids: Int32Array },
  ) {
    hyphaSegAt(g, h, along + doff[i], at2, ix);
    if (at2.seg < 0) {
      tr.ox[i] = tr.oy[i] = 0;
      return;
    }
    place(at2.seg, at2.t, off);
    tr.ox[i] = px - tr.x[i];
    tr.oy[i] = py - tr.y[i];
  }

  function sinks(i: number, blocked: boolean, w: number, dt: number) {
    const h = g.segHypha[cs];
    const pos = g.segPos[cs] - (1 - ct) * g.segLen[cs];
    // a dead end (a stopped tip, or a node with one segment); not a growing tip's apex
    if (blocked && g.nodeSegs[ct > 0.5 ? g.segB[cs] : g.segA[cs]].length === 1)
      hyphaEnd[h] = pos;
    dwell[i] =
      hyphaEnd[h] >= 0 && Math.abs(pos - hyphaEnd[h]) < DWELL_W * w
        ? dwell[i] + dt
        : 0;
    if (!eligible(i)) return;
    // a lifted bead at the start node settles there instead (bursts start at the root)
    if (cRoot && !lifted[i]) startSink(i);
    else if (
      (dwell[i] > DWELL_S || stuck[i] > DWELL_S) &&
      random() < END_RATE * dt
    ) {
      startSink(i);
    }
  }

  function buildIndex() {
    const nS = g.segA.length;
    if (nS > segFirst.length) {
      let m = segFirst.length;
      while (m < nS) m *= 2;
      segFirst = new Int32Array(m);
      segCount = new Int32Array(m);
      segNext = new Int32Array(m);
      segPrev = new Int32Array(m);
      segL = new Float64Array(m);
      segAdj = new Int32Array(m * ADJ);
      segAdjN = new Uint8Array(m);
      linkSegs = -1;
    }
    if (g.compactions !== linkComp) linkSegs = -1; // a compaction renumbers the segments
    if (nS !== linkSegs) {
      linkComp = g.compactions;
      if (linkSegs < 0) for (let s = 0; s < nS; s++) link(s);
      else {
        // growth and fusions only append; a new segment changes the links only at its two nodes
        // (a split shortens A→J: J is the tail's node, and the old B's segments see the tail)
        const { segA, segB, nodeSegs } = g;
        for (let q = linkSegs; q < nS; q++) {
          const atA = nodeSegs[segA[q]];
          for (let k = 0; k < atA.length; k++) link(atA[k]);
          const atB = nodeSegs[segB[q]];
          for (let k = 0; k < atB.length; k++) link(atB[k]);
        }
      }
      linkSegs = nS;
    }
    segCount.fill(0, 0, nS);
    const n = tr.count;
    for (let i = 0; i < n; i++) segCount[tr.seg[i]]++;
    let acc = 0;
    for (let s = 0; s < nS; s++) {
      segFirst[s] = acc;
      acc += segCount[s];
      segCount[s] = 0;
    }
    for (let i = 0; i < n; i++) {
      const s = tr.seg[i];
      order[segFirst[s] + segCount[s]++] = i;
    }
    const t = tr.t;
    for (let s = 0; s < nS; s++) {
      const f = segFirst[s];
      const e = f + segCount[s];
      for (let q = f + 1; q < e; q++) {
        const v = order[q];
        const tv = t[v];
        let k = q - 1;
        for (; k >= f && t[order[k]] > tv; k--) order[k + 1] = order[k];
        order[k + 1] = v;
      }
    }
  }

  /** Links of s: next (its hypha from B; -1 at a tip/fusion end), prev (tree path; -2 a start node). */
  function link(s: number) {
    const { segA, segB, segHypha, segFusion, nodeSegs } = g;
    const a = segA[s];
    const b = segB[s];
    const h = segHypha[s];
    let next = b < g.roots ? -2 : -1;
    let prev = a < g.roots ? -2 : -1;
    const atB = nodeSegs[b];
    for (let k = 0; k < atB.length && next === -1; k++)
      if (segA[atB[k]] === b && segHypha[atB[k]] === h) next = atB[k];
    const atA = nodeSegs[a];
    for (let k = 0; k < atA.length && prev === -1; k++) {
      const q = atA[k];
      if (q !== s && segB[q] === a && segFusion[q] < 0) prev = q;
    }
    let na = 0;
    for (let k = 0; k < atA.length + atB.length; k++) {
      const q = k < atA.length ? atA[k] : atB[k - atA.length];
      if (q === s) continue;
      if (na < ADJ) segAdj[s * ADJ + na] = q;
      na++;
    }
    segAdjN[s] = na > ADJ ? ADJ_FULL : na;
    segNext[s] = next;
    segPrev[s] = prev;
    segL[s] = g.segLen[s];
  }

  function turnoverStep(target: number, dt: number) {
    // beads refill the rows (beadStep); while the network grows (also while regrowing) the
    // division below also runs and its children are runners, so the growing front is fed
    if (filling && (nReg >= target || tr.count >= MAX_NUCLEI)) filling = false;
    if (nReg < target && target > 0 && (g.tips.length > 0 || filling)) {
      divAcc += GROW_DIVIDE * DIVIDE_RATE * (1 - nReg / target) * nReg * dt;
      let miss = 0;
      while (divAcc >= 1 && nReg < target && tr.count < MAX_NUCLEI) {
        let i = Math.floor(random() * nReg);
        for (let q = 1; q < GROW_PICKS; q++) {
          const j = Math.floor(random() * nReg);
          if (depthOf(j) > depthOf(i)) i = j;
        }
        if (
          eligible(i) &&
          tr.fade[i] >= 1 &&
          lead[i] < 0 &&
          dwell[i] === 0 &&
          !closed(tr.seg[i])
        ) {
          divide(i, dt);
          divAcc--;
          miss = 0;
        } else if (++miss >= TRIES) {
          divAcc--;
          miss = 0;
        }
      }
      divAcc = Math.min(divAcc, 1); // the loop may stop at the cap with divisions still owed
    } else divAcc = 0;
    const excess = nReg - nSink - target;
    if (excess > 0) {
      overAcc += OVER_RATE * excess * dt;
      while (overAcc >= 1) {
        overAcc--;
        let i = Math.floor(random() * nReg);
        for (let q = 1; q < GROW_PICKS; q++) {
          const j = Math.floor(random() * nReg);
          if (fillOf(j) > fillOf(i)) i = j;
        }
        if (eligible(i)) {
          startSink(i);
        }
      }
    } else overAcc = 0;
  }

  function fillOf(i: number): number {
    const h = g.segHypha[tr.seg[i]];
    return kind[i] === 0 ? conveyorFill(h) : fill(h);
  }

  function depthOf(i: number): number {
    const s = tr.seg[i];
    const a = g.nodeDepth[g.segA[s]];
    return a + (g.nodeDepth[g.segB[s]] - a) * tr.t[i];
  }

  function divide(i: number, dt: number) {
    const j = cloneForDivision(i, dt);
    ahead[i] = 0;
    ahead[j] = 1;
    timer[j] = 2 + 4 * random();
    tr.shape[j] = 2 * Math.PI * random();
    if (g.segWidth[tr.seg[i]] > 6 * p.scale) {
      const o = tr.lat[i] >= 0 ? 0.5 : -0.5;
      lane[i] = o;
      lane[j] = -o;
    }
    spawned();
    const c = promote();
    kind[c] = 1;
    slot[c] = -1;
    runT[c] = 0;
    lifted[c] = 0;
    tr.speed[c] = rollSpeed();
  }

  function cloneForDivision(i: number, dt: number): number {
    const j = tr.count;
    for (let k = 0; k < perNucleus.length; k++) {
      const a = perNucleus[k];
      a[j] = a[i];
    }
    divQ[i] = divQ[j] = dt / DIVIDE_S;
    tr.split[i] = tr.split[j] = Math.min(1, divQ[i] / RISE);
    tr.fade[j] = 0;
    return j;
  }

  function placeFree(i: number): boolean {
    placeNew(i);
    return (
      !laneTaken(grid, tr.x, tr.y, tr.size, i) &&
      !laneTaken(newGrid, newX, newY, newSize, nNew)
    );
  }

  /** A point of `gr` (ids < n) in contact with the candidate at `count`, in its lane. */
  function laneTaken(
    gr: Grid,
    X: Float32Array,
    Y: Float32Array,
    size: Float32Array,
    n: number,
  ): boolean {
    const i = tr.count;
    const x = tr.x[i];
    const y = tr.y[i];
    const r = 1.9 * p.scale;
    const { head, next, cols, rows } = gr;
    const c = gr.cellOf(x, y);
    const cx = c % cols;
    const cy = (c - cx) / cols;
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(rows - 1, cy + 1); yy++)
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(cols - 1, cx + 1); xx++)
        for (let k = head[yy * cols + xx]; k >= 0; k = next[k]) {
          if (k >= n) continue;
          const dx = X[k] - x;
          const dy = Y[k] - y;
          const rs = r * (tr.size[i] + size[k]);
          if (
            Math.abs(dx * ux[i] + dy * uy[i]) < 1.6 * rs &&
            Math.abs(dx * uy[i] - dy * ux[i]) < rs
          )
            return true;
        }
    return false;
  }

  /** Crowding: queue behind, squeeze past or (head-on) pass the nearest ahead; sets vOut, side. */
  function crowd(dt: number) {
    const n = tr.count;
    const r = 1.9 * p.scale;
    const { x: X, y: Y, size, dir } = tr;
    const { segA, segB, segHypha, nodeSegs } = g; // g is in dictionary mode: read once
    const t = tr.t;
    const rMax = 1.3 * r; // largest nucleus
    grid.build(n, X, Y);
    // the grid now holds every nucleus: spawns from here on go to newGrid
    if (nNew > 0) newGrid.head.fill(-1);
    nNew = 0;
    for (let i = 0; i < n; i++) {
      vOut[i] = vFree[i];
      squeezing[i] = 0;
    }
    for (let i = 0; i < n; i++) {
      if (kind[i] === 0) {
        lead[i] = -1;
        stuck[i] = 0;
        continue;
      }
      const mx = ux[i] * dir[i];
      const my = uy[i] * dir[i];
      const ri = r * size[i];
      // the nearest nucleus ahead: candidates are i's segment, the segments at its two nodes (a
      // crossing tube touches one) and its hypha onward (segments ~4 px, contact ~8 px)
      const s = tr.seg[i];
      const d = dir[i];
      let nc = 0;
      if (segCount[s] > 1) cand[nc++] = s;
      const na = segAdjN[s];
      if (na !== ADJ_FULL)
        for (let k = s * ADJ, e = k + na; k < e; k++) {
          if (segCount[segAdj[k]] > 0) cand[nc++] = segAdj[k];
        }
      else {
        const atA = nodeSegs[segA[s]];
        for (let k = 0; k < atA.length && nc < CAND; k++)
          if (atA[k] !== s && segCount[atA[k]] > 0) cand[nc++] = atA[k];
        const atB = nodeSegs[segB[s]];
        for (let k = 0; k < atB.length && nc < CAND; k++)
          if (atB[k] !== s && segCount[atB[k]] > 0) cand[nc++] = atB[k];
      }
      const h = segHypha[s];
      const lat = ri + rMax;
      const reach = 1.6 * lat;
      let dist = (d > 0 ? 1 - t[i] : t[i]) * segL[s];
      for (
        let q = d > 0 ? segNext[s] : segPrev[s];
        q >= 0 && segHypha[q] === h;
      ) {
        dist += segL[q]; // the first hop sits at a node of s: already a candidate
        if (dist >= reach + lat) break;
        q = d > 0 ? segNext[q] : segPrev[q];
        if (q >= 0 && segHypha[q] === h && segCount[q] > 0 && nc < CAND)
          cand[nc++] = q;
      }
      const x = X[i];
      const y = Y[i];
      let best = Number.POSITIVE_INFINITY;
      let j = -1;
      for (let c = 0; c < nc; c++) {
        const f = segFirst[cand[c]];
        const e = f + segCount[cand[c]];
        for (let o = f; o < e; o++) {
          const k = order[o];
          const dx = X[k] - x;
          const dy = Y[k] - y;
          const along = dx * mx + dy * my;
          if (along < 0 || along > best || along > reach) continue;
          if (along === 0 && k <= i) continue; // itself, or a tie broken by index
          if (along === best && k < j) continue; // as the grid scan: the higher index on a tie
          const rs = ri + r * size[k];
          if (along > 1.6 * rs || Math.abs(dx * my - dy * mx) >= rs) continue;
          best = along;
          j = k;
        }
      }
      lead[i] = j;
      if (j < 0) {
        stuck[i] = 0;
        continue;
      }
      const headOn = (ux[j] * mx + uy[j] * my) * dir[j] < 0;
      fac[i] = headOn ? -1 : 0.45 / Math.max(1, tr.size[i] / tr.size[j]);
      if (kind[j] === 0 && !headOn) fac[i] = BEAD_PASS;
      const rs = ri + r * size[j];
      const w = g.segWidth[tr.seg[i]];
      // queue when side by side at the walls they'd still overlap deeply (guard overrides at 3 s)
      // nobody squeezes past a nucleus parked at a dead end: they would all collapse onto the end
      // a paused leader, once slowed, is an obstacle: squeeze past it (not as its pause starts)
      // runners always squeeze past a bead: a row of beads must not hold them
      if (
        !headOn &&
        kind[j] !== 0 &&
        // a draining nucleus squeezes past living traffic, so a busy junction can't hold the drain
        !(g.segDeath[tr.seg[i]] >= 0 && g.segDeath[tr.seg[j]] < 0) &&
        (parked[j] ||
          (lateralRoom(w, size[i], p.scale) + lateralRoom(w, size[j], p.scale) <
            0.7 * rs &&
            stuck[i] <= STUCK &&
            !(tr.pause[j] > 0 && tr.vel[j] < 0.5 * tr.speed[j])))
      ) {
        fac[i] = 0;
        // an overlapped follower lets the leader open the gap but never stops (jams keep draining)
        gapF[i] = Math.min(1, Math.max(0.3, (best - 0.7 * rs) / (0.5 * rs)));
        continue;
      }
      const up = tr.lat[i] > tr.lat[j] || (tr.lat[i] === tr.lat[j] && i < j);
      side[i] = up ? 1 : -1;
      side[j] = up ? -1 : 1;
      squeezing[i] = 1;
      squeezing[j] = 1;
    }
    // resolve queues front to back: speeds only fall, so this settles within chain length
    for (let it = 0; it < 8; it++) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        const j = lead[i];
        if (j < 0) continue;
        const f = fac[i];
        const v =
          f < 0
            ? 0.6 * vFree[i]
            : Math.min(
                vFree[i],
                f > 0 ? Math.max(vOut[j], f * vFree[i]) : vOut[j],
              ) * (f === 0 ? gapF[i] : 1);
        if (v !== vOut[i]) {
          vOut[i] = v;
          changed = true;
        }
      }
      if (!changed) break;
    }
    for (let i = 0; i < n; i++) {
      if (lead[i] >= 0 && vOut[i] < 0.2 * vFree[i]) stuck[i] += dt;
      // blocked time counts in contact; a free moment resets it unless the guard fired (then free)
      else if (stuck[i] <= STUCK) stuck[i] = 0;
      tr.squish[i] = squeezing[i]
        ? Math.min(SQUISH_MAX, tr.squish[i] + SQUISH_RATE * dt)
        : Math.max(0, tr.squish[i] - SQUISH_RATE * dt);
    }
  }

  function place(s: number, t: number, off: number) {
    const ax = g.nodeX[g.segA[s]];
    const ay = g.nodeY[g.segA[s]];
    const dx = g.nodeX[g.segB[s]] - ax;
    const dy = g.nodeY[g.segB[s]] - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    pa = Math.atan2(dy, dx);
    pux = len > 0 ? dx / len : 1;
    puy = len > 0 ? dy / len : 0;
    px = ax + dx * t - puy * off;
    py = ay + dy * t + pux * off;
  }

  /** Transients: a front adds round(40·s) to `extra`; 2W past the deepest node, decays over 2 s. */
  function transients(dt: number) {
    for (; rootN < g.segA.length; rootN++)
      if (g.hyphaParentSeg[g.segHypha[rootN]] < 0 && g.segA[rootN] < g.roots)
        entrySegs.push(rootN);
    for (; trunkN < g.segA.length; trunkN++)
      if (
        g.hyphaParentSeg[g.segHypha[trunkN]] < 0 &&
        g.nodeDepth[g.segA[trunkN]] < TRUNK_PX * p.scale
      )
        trunkSegs.push(trunkN);
    const room = MAX_NUCLEI - Math.max(nReg, tr.baseCount);
    for (let b = 0; b < tr.burstCount; b++) {
      const want = Math.min(
        frontP[b],
        (Math.round(40 * tr.frontS[b]) * dt) / QUOTA_S,
      );
      frontP[b] -= want;
      const add = Math.max(0, Math.min(want, room - extra));
      extra += add;
      frontE[b] += add;
    }
    for (let q = 0; q < pendN; q++) {
      pendT[q] -= dt;
      if (pendT[q] > 0) continue;
      endShare(pendS[q]);
      pendN--;
      pendS[q] = pendS[pendN];
      pendT[q] = pendT[pendN];
      q--;
    }
    for (let q = 0; q < endN; q++) {
      endT[q] -= dt;
      if (endT[q] > 0) continue;
      fadeRate -= endR[q];
      endN--;
      endR[q] = endR[endN];
      endT[q] = endT[endN];
      q--;
    }
    if (endN === 0) fading = fadeRate = 0; // drops step-rounding dust
    if (fading > 0) {
      const d = Math.min(fading, fadeRate * dt);
      fading -= d;
      extra = Math.max(0, extra - d);
      if (fading < 1e-6) fading = fadeRate = endN = 0;
    }
    // float32 dust of the quota shares would keep one transient alive
    if (extra < 1e-3 || (tr.burstCount === 0 && pendN === 0 && fading === 0))
      extra = 0;
    // fade in over 0.2 s; above `extra` or doomed, fade out over 0.5 s
    for (let i = nReg; i < tr.count; i++)
      tr.fade[i] =
        i - nReg >= extra || doomed(i)
          ? Math.max(0, tr.fade[i] - dt / 0.5)
          : Math.min(1, tr.fade[i] + dt / 0.2);
  }

  function wanted(): number {
    // float32 dust of the quota shares (see transients())
    return Math.min(nReg + Math.ceil(extra - 1e-3), MAX_NUCLEI);
  }

  /** Transients over `extra` go at fade 0 within REMOVE_CAP, doomed ones always: no batch drops. */
  function trim() {
    const want = wanted();
    for (let i = tr.count - 1; i >= nReg; i--) {
      if (tr.fade[i] > 0) continue;
      if (doomed(i)) removeNucleus(i);
      else if (removed < REMOVE_CAP && tr.count > want) {
        removeNucleus(i);
        removed++;
      }
    }
  }

  /** Transients enter at the start node, into the youngest front within SPAWN_S (+ TRUNK_TRIES). */
  function spawnTransients(dt: number) {
    let fb = -1;
    for (let b = 0; b < tr.burstCount; b++)
      if (
        tr.frontD[b] <= SPAWN_S * tr.frontC[b] &&
        (fb < 0 || tr.frontD[b] < tr.frontD[fb])
      )
        fb = b;
    if (fb < 0) return;
    const want = wanted();
    const nE = entrySegs.length;
    for (let k = 0; k < nE; k++) {
      const s = entrySegs[(k + entryAt) % nE];
      if (closed(s)) continue;
      const wide = g.segWidth[s] > 6 * p.scale;
      for (let l = 0; l < TLANES.length && tr.count < want; l++) {
        if (!wide && l > 0) break;
        const i = tr.count;
        spawn(i, s);
        tr.t[i] = 0.05 * random();
        tr.bound[i] = 1;
        tr.dir[i] = dirFor(s, 1);
        tr.lat[i] = lane[i] = wide ? TLANES[l] : 0;
        if (!placeFree(i)) continue;
        admit(i, fb, dt);
        break; // one per segment a step: same-step spawns keep a contact apart along it
      }
    }
    if (g.roots > 1 && nE > 0) entryAt = (entryAt + 1) % nE;
    // and anywhere along the first TRUNK_PX of the trunk, so the start node doesn't cap admission
    for (
      let k = 0;
      k < TRUNK_TRIES && tr.count < want && trunkSegs.length;
      k++
    ) {
      const s = trunkSegs[Math.floor(random() * trunkSegs.length)];
      if (closed(s)) continue;
      const i = tr.count;
      spawn(i, s);
      const da = g.nodeDepth[g.segA[s]];
      if (da + (g.nodeDepth[g.segB[s]] - da) * tr.t[i] >= TRUNK_PX * p.scale)
        continue;
      tr.bound[i] = 1;
      tr.dir[i] = dirFor(s, 1);
      if (!placeFree(i)) continue;
      admit(i, fb, dt);
    }
  }

  function admit(i: number, fb: number, dt: number) {
    tr.glow[i] = 1;
    tr.fade[i] = Math.min(1, dt / 0.2); // the fade-in counts its spawn step
    carried[i] = 1;
    carryGen[i] = frontGen[fb];
    carryDone[i] = 0;
    carryDist[i] = 0;
    tr.rho[i] = lerp(0.5, 1, random());
    recoilV[i] = tr.rho[i] * tr.frontC[fb];
    spawned();
    tr.count++;
  }

  function burst(strength: number) {
    if (tr.burstCount >= MAX_BURSTS || g.segA.length === 0) return false;
    const s = strength > 0 ? Math.min(1, strength) : 0;
    const b = tr.burstCount++;
    tr.burstsFired++;
    frontGen[b] = tr.burstsFired;
    tr.frontD[b] = 0;
    tr.frontC[b] = lerp(150, 400, s) * p.scale;
    tr.frontW[b] = lerp(30, 90, s) * p.scale;
    tr.frontS[b] = s;
    frontP[b] = Math.round(40 * s);
    frontE[b] = 0;
    return true;
  }

  function stepBursts(dt: number) {
    const nd = g.nodeDepth;
    for (; depthN < nd.length; depthN++)
      maxDepth = Math.max(maxDepth, nd[depthN]);
    for (let b = 0; b < tr.burstCount; b++) {
      tr.frontD[b] += tr.frontC[b] * dt;
      if (tr.frontD[b] - tr.frontW[b] <= maxDepth) continue;
      // past the deepest node: swap-remove; its transients' share decays from 2W past
      if (pendN < MAX_BURSTS) {
        pendS[pendN] = frontE[b];
        pendT[pendN++] = tr.frontW[b] / tr.frontC[b];
      } else {
        endShare(frontE[b]);
      }
      const last = --tr.burstCount;
      tr.frontD[b] = tr.frontD[last];
      tr.frontC[b] = tr.frontC[last];
      tr.frontW[b] = tr.frontW[last];
      tr.frontS[b] = tr.frontS[last];
      frontGen[b] = frontGen[last];
      frontP[b] = frontP[last];
      frontE[b] = frontE[last];
      b--;
    }
  }
}
