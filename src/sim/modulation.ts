import { noise1 } from '../noise';
import { createRandom } from '../random';

export type CvKey = 'flow' | 'glow' | 'hue' | 'swell' | 'cluster';
export type GateKey = 'burst' | 'pulse' | 'flash';
export type ModulateValues = Partial<Record<CvKey, number | null>> &
  Partial<Record<GateKey, number | boolean>>;
/** The readout (m.modulation): CVs 0–1 after the slew, gate envelopes 0–1, burstLock s left. */
export interface ModulationState {
  flow: number;
  glow: number;
  hue: number;
  swell: number;
  cluster: number;
  burst: number;
  pulse: number;
  flash: number;
  burstLock: number;
}
export interface Modulation {
  readonly state: ModulationState;
  /** Motion factor: 2^(2·flow − 1) below 0.5, 1.5^(2·flow − 1) above (×0.5–×1.5). */
  readonly m: number;
  /** Pulse factor P = 1 + 2.5 · pulse envelope. */
  readonly P: number;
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
}

/** Frozen neutral readout (CVs at rest, envelopes 0, burstLock 0), for stubs and tests. */
export const NEUTRAL_STATE: Readonly<ModulationState> = Object.freeze({
  flow: 0.5,
  glow: 0,
  hue: 0.5,
  swell: 0,
  cluster: 0.5,
  burst: 0,
  pulse: 0,
  flash: 0,
  burstLock: 0,
});

export const CVS: readonly CvKey[] = [
  'flow',
  'glow',
  'hue',
  'swell',
  'cluster',
];
/** In CVS order: the value with drift off and nothing pinned, and the drift's centre. */
const REST = [0.5, 0, 0.5, 0, 0.5];
const CENTRE = [0.5, 0.15, 0.5, 0.15, 0.5];
/** Max CV change per second, in CVS order. */
export const SLEW = new Float64Array([0.8, 3, 0.5, 2, 1]);
/** In CVS order: [period s, depth, share of the shared energy E, noise salt]; hue has no drift. */
const DRIFT: readonly (readonly [number, number, number, number] | null)[] = [
  [50, 0.15, 0.6, 0x1b873593],
  [20, 0.15, 0.6, 0x2c1b3c6d],
  null,
  [15, 0.15, 0.6, 0x297a2d39],
  [40, 0.2, 0, 0x5bd1e995],
];
const E_PERIOD = 45;
const SALT_E = 0x68e31da4;
const PULSE_RISE = 0.03;
const PULSE_TAU = 0.2;
const FLASH_HOLD = 0.04;
const FLASH_TAU = 0.4;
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
  let rand = createRandom(seed ^ AUTO_SALT);
  let pulseRising = false;
  // object fields, not closure lets: a double stored in a closure slot allocates
  const c = {
    t: 0,
    lastExternal: Number.NEGATIVE_INFINITY,
    lastFlash: Number.NEGATIVE_INFINITY,
    flashHold: 0,
    pulsePeak: 0,
    pendBurst: 0,
    pendPulse: 0,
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
    m: 1,
    P: 1,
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
      c.pendBurst = Math.max(c.pendBurst, hit(values.burst));
      c.pendPulse = Math.max(c.pendPulse, hit(values.pulse));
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
                    CENTRE[i] +
                      d[1] *
                        (d[2] * E +
                          (1 - d[2]) * noise1(seed ^ d[3], c.t / d[0])),
                  ),
                )
              : REST[i];
        }
        const max = SLEW[i] * dt;
        cv[i] += Math.min(max, Math.max(-max, target - cv[i]));
      }
      state.flow = cv[0];
      state.glow = cv[1];
      state.hue = cv[2];
      state.swell = cv[3];
      state.cluster = cv[4];
      // capped at ×1.5: at ×2 the bead share leaves the steady state
      mod.m = (state.flow < 0.5 ? 3 : 2) ** (2 * state.flow - 1);

      if (c.pendPulse > 0) {
        c.pulsePeak = Math.max(state.pulse, c.pendPulse);
        pulseRising = true;
        c.pendPulse = 0;
      }
      if (pulseRising) {
        state.pulse = Math.min(
          c.pulsePeak,
          state.pulse + (c.pulsePeak / PULSE_RISE) * dt,
        );
        pulseRising = state.pulse < c.pulsePeak;
      } else state.pulse *= Math.exp(-dt / PULSE_TAU);
      mod.P = 1 + 2.5 * state.pulse;

      c.flashHold -= dt;
      if (c.flashHold <= 0) state.flash *= Math.exp(-dt / FLASH_TAU);
      if (c.pendFlash > 0 && c.t - c.lastFlash >= FLASH_GAP) {
        state.flash = Math.max(state.flash, c.pendFlash);
        c.flashHold = FLASH_HOLD;
        c.lastFlash = c.t;
      }
      c.pendFlash = 0;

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
    reset(s: number) {
      seed = s;
      c.t = 0;
      rand = createRandom(seed ^ AUTO_SALT);
      c.lastExternal = c.lastFlash = Number.NEGATIVE_INFINITY;
      c.flashHold = c.pulsePeak = 0;
      c.pendBurst = c.pendPulse = c.pendFlash = 0;
      pulseRising = false;
      state.burst = state.pulse = state.flash = state.burstLock = 0;
      mod.P = 1;
    },
  };
  return mod;
}
