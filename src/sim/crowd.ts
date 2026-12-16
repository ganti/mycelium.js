/** Uniform grid of point ids as linked lists: `head[cell]` → `next[id]` → … → -1. */
export type Grid = {
  head: Int32Array;
  next: Int32Array;
  cols: number;
  rows: number;
  /** Cell index of (x, y), clamped to the grid (points may lie outside the container). */
  cellOf(x: number, y: number): number;
  /** Rebins points 0..n-1; allocates nothing. */
  build(n: number, x: Float32Array, y: Float32Array): void;
};

export function createGrid(
  width: number,
  height: number,
  cell: number,
  capacity: number,
): Grid {
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const grid: Grid = {
    head: new Int32Array(cols * rows).fill(-1), // empty until the first build
    next: new Int32Array(capacity),
    cols,
    rows,
    cellOf(x, y) {
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(x / cell)));
      const cy = Math.min(rows - 1, Math.max(0, Math.floor(y / cell)));
      return cy * cols + cx;
    },
    build(n, x, y) {
      grid.head.fill(-1);
      for (let i = 0; i < n; i++) {
        const c = grid.cellOf(x[i], y[i]);
        grid.next[i] = grid.head[c];
        grid.head[c] = i;
      }
    },
  };
  return grid;
}
