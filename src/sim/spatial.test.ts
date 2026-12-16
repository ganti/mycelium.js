import { describe, expect, it } from 'vitest';
import { SpatialHash, segmentIntersection } from './spatial';

describe('segmentIntersection', () => {
  it('finds crossing point', () =>
    expect(segmentIntersection(0, 0, 10, 0, 5, -5, 5, 5)).toBeCloseTo(0.5));
  it('returns -1 for parallel or apart', () => {
    expect(segmentIntersection(0, 0, 10, 0, 0, 1, 10, 1)).toBe(-1);
    expect(segmentIntersection(0, 0, 1, 0, 5, -5, 5, 5)).toBe(-1);
  });
});

describe('SpatialHash', () => {
  it('queries candidates near a segment without duplicates', () => {
    const h = new SpatialHash(16);
    const out: number[] = [];
    h.insert(1, 0, 0, 40, 0);
    h.insert(2, 200, 200, 210, 210);
    const n = h.query(20, -5, 20, 5, out);
    expect(out.slice(0, n)).toEqual([1]);
  });
  it('handles negative coordinates and repeated queries', () => {
    const h = new SpatialHash(16);
    const out: number[] = [];
    h.insert(0, -50, -50, -30, -30);
    expect(h.query(-40, -40, -35, -35, out)).toBe(1);
    expect(h.query(-40, -40, -35, -35, out)).toBe(1);
    expect(h.query(30, 30, 40, 40, out)).toBe(0);
  });
  it('removes ids', () => {
    const h = new SpatialHash(16);
    const out: number[] = [];
    h.insert(1, 0, 0, 40, 0);
    h.insert(2, 10, -5, 30, 5);
    h.insert(3, 200, 200, 210, 210);
    h.remove(1, 0, 0, 40, 0);
    expect(out.slice(0, h.query(0, -5, 40, 5, out))).toEqual([2]);
    expect(h.query(200, 200, 210, 210, out)).toBe(1);
  });
  it('remaps ids in place', () => {
    const h = new SpatialHash(16);
    const out: number[] = [];
    h.insert(0, 0, 0, 40, 0);
    h.insert(1, 10, -5, 30, 5);
    h.insert(2, 5, 0, 20, 0);
    h.remap([-1, 0, 1]);
    expect(out.slice(0, h.query(0, -5, 40, 5, out))).toEqual([0, 1]);
  });
});
