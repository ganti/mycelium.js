export const STEP = 1 / 60;
const MAX_STEPS = 8;
const TOLERANCE_MS = 1; // lets fps 60 pass on a 60 Hz display despite frame jitter
const EPS = 1e-6;

/** Turns frame timestamps (ms) into a count of fixed simulation steps. */
export function createClock(fps: number) {
  let interval = 1000 / fps;
  let last = 0;
  let acc = 0;
  return {
    /** Steps to run before drawing this frame; 0 means skip the frame. */
    tick(now: number): number {
      const dt = now - last;
      if (dt < interval - TOLERANCE_MS) return 0;
      last = now;
      acc = Math.min(acc + dt / 1000, MAX_STEPS * STEP);
      const n = Math.floor(acc / STEP + EPS);
      acc -= n * STEP;
      return n;
    },
    reset(now: number): void {
      last = now;
      acc = 0;
    },
    setFps(f: number): void {
      interval = 1000 / f;
    },
  };
}
