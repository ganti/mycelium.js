/** Parameter t in [0, 1] along AB where it meets CD, or -1 (parallel or no hit). */
export function segmentIntersection(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (den === 0) return -1;
  const qx = cx - ax;
  const qy = cy - ay;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

const OFFSET = 32768;
const STRIDE = 65536;

/** Grid of segment ids; segments are binned by bounding box. Cells must stay within ±32768 of the origin. */
export class SpatialHash {
  private readonly cells = new Map<number, number[]>();
  private stamps: number[] = [];
  private stamp = 0;

  constructor(private readonly cellSize: number) {}

  insert(id: number, ax: number, ay: number, bx: number, by: number): void {
    while (this.stamps.length <= id) this.stamps.push(0);
    const s = this.cellSize;
    const x1 = Math.floor(Math.min(ax, bx) / s);
    const x2 = Math.floor(Math.max(ax, bx) / s);
    const y1 = Math.floor(Math.min(ay, by) / s);
    const y2 = Math.floor(Math.max(ay, by) / s);
    for (let x = x1; x <= x2; x++) {
      for (let y = y1; y <= y2; y++) {
        const key = (x + OFFSET) * STRIDE + (y + OFFSET);
        const cell = this.cells.get(key);
        if (cell) cell.push(id);
        else this.cells.set(key, [id]);
      }
    }
  }

  /** Removes `id` from the cells of the box it was inserted with. */
  remove(id: number, ax: number, ay: number, bx: number, by: number): void {
    const s = this.cellSize;
    const x1 = Math.floor(Math.min(ax, bx) / s);
    const x2 = Math.floor(Math.max(ax, bx) / s);
    const y1 = Math.floor(Math.min(ay, by) / s);
    const y2 = Math.floor(Math.max(ay, by) / s);
    for (let x = x1; x <= x2; x++) {
      for (let y = y1; y <= y2; y++) {
        const cell = this.cells.get((x + OFFSET) * STRIDE + (y + OFFSET));
        const i = cell ? cell.indexOf(id) : -1;
        if (i >= 0) cell?.splice(i, 1);
      }
    }
  }

  /** Renumbers every id through `map` (old → new, -1 drops it), keeping each cell's order. */
  remap(map: number[]): void {
    for (const cell of this.cells.values()) {
      let k = 0;
      for (let i = 0; i < cell.length; i++) {
        const id = map[cell[i]];
        if (id >= 0) cell[k++] = id;
      }
      cell.length = k;
    }
  }

  /** Fills `out` from 0 with unique candidate ids near the segment's bounding box; returns the count. */
  query(ax: number, ay: number, bx: number, by: number, out: number[]): number {
    const s = this.cellSize;
    const stamp = ++this.stamp;
    const x1 = Math.floor(Math.min(ax, bx) / s);
    const x2 = Math.floor(Math.max(ax, bx) / s);
    const y1 = Math.floor(Math.min(ay, by) / s);
    const y2 = Math.floor(Math.max(ay, by) / s);
    let n = 0;
    for (let x = x1; x <= x2; x++) {
      for (let y = y1; y <= y2; y++) {
        const cell = this.cells.get((x + OFFSET) * STRIDE + (y + OFFSET));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const id = cell[i];
          if (this.stamps[id] === stamp) continue;
          this.stamps[id] = stamp;
          out[n++] = id;
        }
      }
    }
    return n;
  }
}
