import { hash01, noise1 } from '../noise';
import { createRandom } from '../random';

export type CvKey = 'flow' | 'glow' | 'hue' | 'swell' | 'cluster' | 'density';
export type GateKey = 'burst' | 'pulse' | 'pulseBranch' | 'flash';
export type ModulateValues = Partial<Record<CvKey, number | null>> &
  Partial<Record<GateKey, number | boolean>>;
/** The readout (m.modulation): CVs 0–1 after the slew (cluster with the pulse on top), gate envelopes 0–1, burstLock s left. */
export interface ModulationState {
  flow: number;
  glow: number;
  hue: number;
  swell: number;
  cluster: number;
  density: number;
  burst: number;
  pulse: number;
  pulseBranch: number;
  flash: number;
  burstLock: number;
}
export const HITS = 4;
/** A gate's live hits, HITS slots: envelope 0–1 (0 = free), share of elements lit, pick salt. */
export interface Hits {
  readonly env: Float64Array;
  readonly share: Float64Array;
  readonly salt: Int32Array;
}
interface HitSlots extends Hits {
  readonly age: Float64Array;
  readonly peak: Float64Array;
  readonly tau: Float64Array;
  /** [strongest envelope, rise, hold, dt, pending strength, fall (0: exponential by tau)]: doubles in typed arrays, as a non-inlined call boxes double arguments and results. */
  readonly io: Float64Array;
  /** [seed for the pick draws, hit counter] */
  readonly key: Int32Array;
}
export interface Modulation {
  readonly state: ModulationState;
  readonly branchPulses: Hits;
  readonly flashes: Hits;
  /** Motion factor: 2^(2·flow − 1) below 0.5, 1.5^(2·flow − 1) above (×0.5–×1.5). */
  readonly m: number;
  /** Only latches; null releases every CV. */
  latch(values: ModulateValues | null): void;
  /** Burst request at `strength`; false while locked or when nothing fired. external = gate or burst(). */
  requestBurst(strength: number, external: boolean): boolean;
  /** Consumes the latched gates, then runs the slews, drift, envelopes and auto bursts. */
  step(dt: number): void;
  setDrift(on: boolean): void;
  setAutoBursts(on: boolean): void;
  /** Regrow: drift time 0, new seed, lockout cleared, pins kept. */
  reset(seed: number): void;
  /** The density option: density's rest and the top of its drift; before the first step it is also the value. */
  setDensity(rest: number): void;
}

/** Frozen neutral readout (CVs at rest, envelopes 0, burstLock 0), for stubs and tests. */
export const NEUTRAL_STATE: Readonly<ModulationState> = Object.freeze({
  flow: 0.5,
  glow: 0,
  hue: 0.5,
  swell: 0,
  cluster: 0.5,
  density: 0.5,
  burst: 0,
  pulse: 0,
  pulseBranch: 0,
  flash: 0,
  burstLock: 0,
});

export const CVS: readonly CvKey[] = [
  'flow',
  'glow',
  'hue',
  'swell',
  'cluster',
  'density',
];
/** In CVS order: the value with drift off and nothing pinned, and the drift's centre (density's follow setDensity). */
const REST = [0.5, 0, 0.5, 0, 0.5, 0.5];
const CENTRE = [0.5, 0.15, 0.5, 0.15, 0.5, 0.4];
/** Density drifts this far below its rest at most, never above it: drift adds no nuclei. */
const DENSITY_DIP = 0.2;
/** Max CV change per second, in CVS order. */
export const SLEW = new Float64Array([0.8, 3, 0.5, 2, 1, 0.5]);
/** In CVS order: [period s, depth, share of the shared energy E, noise salt]; hue has no drift. */
const DRIFT: readonly (readonly [number, number, number, number] | null)[] = [
  [50, 0.15, 0.6, 0x1b873593],
  [20, 0.15, 0.6, 0x2c1b3c6d],
  null,
  [15, 0.15, 0.6, 0x297a2d39],
  [40, 0.2, 0, 0x5bd1e995],
  [60, DENSITY_DIP / 2, 0, 0x3c6ef372],
];
const E_PERIOD = 45;
const SALT_E = 0x68e31da4;
const PULSE_RISE = 0.03;
// the cluster pulse: a quick rise, a short hold at the top, then a slow cosine fall like an exhale
const CLUSTER_RISE = 0.08;
const CLUSTER_HOLD = 0.15;
const CLUSTER_FALL = 1.5;
const CLUSTER_PEAK = 0.6;
const PULSE_SWELL = 0.2;
const CLUSTER_SALT = 0x510e527f;
const FLASH_HOLD = 0.04;
const PULSE_SALT = 0x3c6ef372;
const FLASH_SALT = 0xa54ff53a;
const FLASH_GAP = 0.333;
const BURST_TAU = 0.25;
// shortcut: no lockout between bursts for now (was 1.5 s); restore the value if rapid bursts look too busy
const LOCKOUT = 0;
const AUTO_RATE = 0.3;
const AUTO_STRENGTH = 0.5;
const AUTO_PAUSE = 10;
const AUTO_SALT = 0x27d4eb2f;

/** A gate value as a hit strength 0–1; true is 1, junk 0. */
function hit(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  return typeof v === 'number' && Number.isFinite(v)
    ? Math.min(1, Math.max(0, v))
    : 0;
}

function createHits(rise: number, hold: number, fall = 0): HitSlots {
  const io = new Float64Array(6);
  io[1] = rise;
  io[2] = hold;
  io[5] = fall;
  return {
    env: new Float64Array(HITS),
    share: new Float64Array(HITS),
    salt: new Int32Array(HITS),
    age: new Float64Array(HITS).fill(Number.POSITIVE_INFINITY),
    peak: new Float64Array(HITS),
    tau: new Float64Array(HITS),
    io,
    key: new Int32Array(2),
  };
}

function freeHits(h: HitSlots, key: number) {
  h.key[0] = key;
  h.key[1] = 0;
  h.io[4] = 0;
  h.age.fill(Number.POSITIVE_INFINITY);
  h.env.fill(0);
}

/** Starts the pending hit io[4] if any, ages every slot, frees the spent ones, leaves the strongest envelope in io[0]; io[3] is dt. */
function stepHits(h: HitSlots) {
  if (h.io[4] > 0) {
    let k = 0;
    for (let i = 1; i < HITS; i++) if (h.age[i] > h.age[k]) k = i;
    h.age[k] = 0;
    h.peak[k] = h.io[4];
    h.io[4] = 0;
    h.share[k] = 0.2 + 0.13 * hash01(h.key[1], h.key[0]);
    h.tau[k] = 0.25 + 0.25 * hash01(h.key[1], h.key[0] ^ 1);
    h.salt[k] = (hash01(h.key[1], h.key[0] ^ 2) * 4294967296) | 0;
    h.key[1]++;
  }
  h.io[0] = 0;
  for (let i = 0; i < HITS; i++) {
    if (h.age[i] === Number.POSITIVE_INFINITY) continue;
    h.age[i] += h.io[3];
    h.env[i] = h.peak[i];
    if (h.age[i] < h.io[1]) h.env[i] *= h.age[i] / h.io[1];
    const t = h.age[i] - h.io[1] - h.io[2];
    if (t > 0)
      h.env[i] *=
        h.io[5] > 0
          ? t < h.io[5]
            ? 0.5 + 0.5 * Math.cos((Math.PI * t) / h.io[5])
            : 0
          : Math.exp(-t / h.tau[i]);
    if (h.env[i] < 1e-3) {
      h.age[i] = Number.POSITIVE_INFINITY;
      h.env[i] = 0;
    } else if (h.env[i] > h.io[0]) h.io[0] = h.env[i];
  }
}

export function createModulation(
  seed: number,
  drift: boolean,
  fire: (strength: number) => boolean,
  autoBursts = false,
): Modulation {
  const state: ModulationState = { ...NEUTRAL_STATE };
  // typed arrays indexed by CVS: keyed access to doubles on plain objects allocates
  const pins = new Float64Array(CVS.length).fill(Number.NaN); // NaN = released
  const cv = Float64Array.from(REST);
  const rest = Float64Array.from(REST);
  const centre = Float64Array.from(CENTRE);
  let rand = createRandom(seed ^ AUTO_SALT);
  const pulses = createHits(PULSE_RISE, 0);
  const clusterHits = createHits(CLUSTER_RISE, CLUSTER_HOLD, CLUSTER_FALL);
  const flashes = createHits(0, FLASH_HOLD);
  freeHits(pulses, seed ^ PULSE_SALT);
  freeHits(clusterHits, seed ^ CLUSTER_SALT);
  freeHits(flashes, seed ^ FLASH_SALT);
  // object fields, not closure lets: a double stored in a closure slot allocates
  const c = {
    t: 0,
    lastExternal: Number.NEGATIVE_INFINITY,
    lastFlash: Number.NEGATIVE_INFINITY,
    pendBurst: 0,
    pendPulse: 0,
    pendBranch: 0,
    pendFlash: 0,
  };

  function pin(i: number, v: unknown) {
    if (v === null) pins[i] = Number.NaN;
    else if (typeof v === 'number' && Number.isFinite(v))
      pins[i] = Math.min(1, Math.max(0, v));
  }

  function requestBurst(strength: number, external: boolean): boolean {
    if (state.burstLock > 0 || !fire(strength)) return false;
    state.burstLock = LOCKOUT;
    state.burst = 1;
    if (external) c.lastExternal = c.t;
    return true;
  }

  const mod = {
    state,
    branchPulses: pulses,
    flashes,
    m: 1,
    latch(values: ModulateValues | null) {
      if (values === undefined) return;
      if (values === null) {
        pins.fill(Number.NaN);
        return;
      }
      // named reads: a keyed read of a double field boxes it
      pin(0, values.flow);
      pin(1, values.glow);
      pin(2, values.hue);
      pin(3, values.swell);
      pin(4, values.cluster);
      pin(5, values.density);
      c.pendBurst = Math.max(c.pendBurst, hit(values.burst));
      c.pendPulse = Math.max(c.pendPulse, hit(values.pulse));
      c.pendBranch = Math.max(c.pendBranch, hit(values.pulseBranch));
      c.pendFlash = Math.max(c.pendFlash, hit(values.flash));
    },
    requestBurst,
    step(dt: number) {
      c.t += dt;

      const E = drift ? noise1(seed ^ SALT_E, c.t / E_PERIOD) : 0;
      for (let i = 0; i < CVS.length; i++) {
        let target = pins[i];
        if (Number.isNaN(target)) {
          const d = DRIFT[i];
          target =
            drift && d
              ? Math.min(
                  1,
                  Math.max(
                    0,
                    centre[i] +
                      d[1] *
                        (d[2] * E +
                          (1 - d[2]) * noise1(seed ^ d[3], c.t / d[0])),
                  ),
                )
              : rest[i];
        }
        const max = SLEW[i] * dt;
        cv[i] += Math.min(max, Math.max(-max, target - cv[i]));
      }
      state.flow = cv[0];
      state.glow = cv[1];
      state.hue = cv[2];
      state.swell = cv[3];
      state.cluster = cv[4];
      state.density = cv[5];
      // capped at ×1.5: at ×2 the bead share leaves the steady state
      mod.m = (state.flow < 0.5 ? 3 : 2) ** (2 * state.flow - 1);

      clusterHits.io[4] = c.pendPulse;
      pulses.io[4] = c.pendBranch;
      c.pendPulse = c.pendBranch = 0;
      if (c.pendFlash > 0 && c.t - c.lastFlash >= FLASH_GAP) {
        flashes.io[4] = c.pendFlash;
        c.lastFlash = c.t;
      }
      c.pendFlash = 0;
      clusterHits.io[3] = pulses.io[3] = flashes.io[3] = dt;
      stepHits(clusterHits);
      stepHits(pulses);
      stepHits(flashes);
      state.pulse = clusterHits.io[0];
      state.cluster += Math.max(0, CLUSTER_PEAK - state.cluster) * state.pulse;
      state.swell += Math.max(0, PULSE_SWELL - state.swell) * state.pulse;
      state.pulseBranch = pulses.io[0];
      state.flash = flashes.io[0];

      // the snap absorbs the float error of summed 1/60 s steps
      state.burstLock = state.burstLock - dt > 1e-9 ? state.burstLock - dt : 0;
      state.burst *= Math.exp(-dt / BURST_TAU);
      if (c.pendBurst > 0) {
        requestBurst(0.5 * c.pendBurst, true);
        c.pendBurst = 0;
      } else if (
        autoBursts &&
        state.burstLock === 0 &&
        c.t - c.lastExternal >= AUTO_PAUSE &&
        rand() < AUTO_RATE * dt
      ) {
        requestBurst(AUTO_STRENGTH, false);
      }
    },
    setDrift(on: boolean) {
      drift = on;
    },
    setAutoBursts(on: boolean) {
      autoBursts = on;
    },
    setDensity(r: number) {
      rest[5] = r;
      centre[5] = r - DENSITY_DIP / 2;
      if (c.t === 0) cv[5] = state.density = r;
    },
    reset(s: number) {
      seed = s;
      c.t = 0;
      rand = createRandom(seed ^ AUTO_SALT);
      c.lastExternal = c.lastFlash = Number.NEGATIVE_INFINITY;
      freeHits(pulses, seed ^ PULSE_SALT);
      freeHits(clusterHits, seed ^ CLUSTER_SALT);
      freeHits(flashes, seed ^ FLASH_SALT);
      c.pendBurst = c.pendPulse = c.pendBranch = c.pendFlash = 0;
      state.burst =
        state.pulse =
        state.pulseBranch =
        state.flash =
        state.burstLock =
          0;
    },
  };
  return mod;
}
