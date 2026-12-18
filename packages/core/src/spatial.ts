/**
 * A uniform grid of boxes (e15, D0487): what is near a point without scanning every object, for hit
 * testing and snapping on big pages. Items come back in the order they were added, so a caller that
 * breaks ties by "first found" answers exactly as its scan did. Portable (D0019).
 */
export interface Box2 {
  min: { x: number; y: number };
  max: { x: number; y: number };
}

export class BoxGrid<T> {
  private cells = new Map<string, number[]>();
  private items: T[] = [];
  /** Boxes too big for cells: in every answer. */
  private big: number[] = [];
  private cell: number;
  constructor(cell = 10) {
    this.cell = cell;
  }
  get size(): number {
    return this.items.length;
  }
  add(box: Box2, item: T): void {
    const i = this.items.push(item) - 1, c = this.cell;
    const x0 = Math.floor(box.min.x / c), x1 = Math.floor(box.max.x / c), y0 = Math.floor(box.min.y / c), y1 = Math.floor(box.max.y / c);
    // A box far bigger than the grid (a whole-page frame): one entry per cell would be wasteful; keep it in every query instead.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return void this.big.push(i);
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = `${x},${y}`;
        const l = this.cells.get(k);
        if (l) l.push(i);
        else this.cells.set(k, [i]);
      }
  }
  /** Items whose box may touch `box` (a superset: the caller checks), in the order they were added. */
  query(box: Box2): T[] {
    const c = this.cell;
    const x0 = Math.floor(box.min.x / c), x1 = Math.floor(box.max.x / c), y0 = Math.floor(box.min.y / c), y1 = Math.floor(box.max.y / c);
    const seen = new Set<number>(this.big);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return [...this.items];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const i of this.cells.get(`${x},${y}`) ?? []) seen.add(i);
    return [...seen].sort((a, b) => a - b).map((i) => this.items[i]!);
  }
}
