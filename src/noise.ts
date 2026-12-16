/** Smooth 1D value noise in [−1, 1]: hashed values at integers, smoothstep between. */
export function noise1(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = lattice(seed, i);
  return a + (lattice(seed, i + 1) - a) * f * f * (3 - 2 * f);
}

/** Hash of an integer key in [0, 1), from the same integer hash as the noise lattice. */
export function hash01(key: number, salt: number): number {
  return hash(salt, key) / 4294967296;
}

/** Integer hash of (seed, i) mapped to [−1, 1]. */
function lattice(seed: number, i: number): number {
  return hash(seed, i) / 2147483647.5 - 1;
}

/** Unsigned 32-bit integer hash of (seed, i). */
function hash(seed: number, i: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}
