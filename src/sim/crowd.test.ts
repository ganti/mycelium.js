import { describe, expect, it } from 'vitest';
import { createRandom } from '../random';
import { createGrid } from './crowd';

describe('crowd grid', () => {
  it('cells cover every near point', () => {
    const r = createRandom(1);
    const n = 200;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = r() * 400;
      y[i] = r() * 300;
    }
    // a few outside the container: they clamp into edge cells
    x[0] = -10;
    y[1] = 310;
    x[2] = 9999;
    y[2] = -9999;
    const grid = createGrid(400, 300, 16, n);
    grid.build(n, x, y);
    expect(grid.cellOf(-10, 5)).toBe(0);
    expect(grid.cellOf(9999, -9999)).toBe(grid.cols - 1);
    expect(grid.cellOf(-1, 9999)).toBe((grid.rows - 1) * grid.cols);
    for (let p = 0; p < 20; p++) {
      const px = p < 2 ? x[p] : r() * 400;
      const py = p < 2 ? y[p] : r() * 300;
      const c = grid.cellOf(px, py);
      const cx = c % grid.cols;
      const cy = (c - cx) / grid.cols;
      const seen = new Set<number>();
      for (
        let yy = Math.max(0, cy - 1);
        yy <= Math.min(grid.rows - 1, cy + 1);
        yy++
      )
        for (
          let xx = Math.max(0, cx - 1);
          xx <= Math.min(grid.cols - 1, cx + 1);
          xx++
        )
          for (let j = grid.head[yy * grid.cols + xx]; j >= 0; j = grid.next[j])
            seen.add(j);
      for (let i = 0; i < n; i++)
        if (Math.hypot(x[i] - px, y[i] - py) <= 16)
          expect(seen.has(i)).toBe(true);
    }
  });

  it('rebuild reuses its arrays', () => {
    const x = new Float32Array(50);
    const y = new Float32Array(50);
    const grid = createGrid(400, 300, 16, 50);
    const { head, next } = grid;
    for (let k = 0; k < 100; k++) grid.build(50, x, y);
    expect(grid.head).toBe(head);
    expect(grid.next).toBe(next);
  });
});
