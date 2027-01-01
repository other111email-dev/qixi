/** Things by place, for asking what lies near a point or a box without looking at all of them. Portable (D0019). */
import { type Box, boxesTouch, type Pt } from "./poly.ts";

/** A thing over more squares than this is kept apart and looked at every time (a board's edge, a pour). */
const LARGE = 400;

export class Near<T extends { box: Box }> {
  private cells = new Map<string, T[]>();
  private large: T[] = [];
  private size: number;
  /** `size`: the squares' side, nm: about as large as what is asked for. */
  constructor(list: readonly T[], size = 2_000_000) {
    this.size = size;
    for (const t of list) this.add(t);
  }
  private span(b: Box): [number, number, number, number] {
    const at = (v: number) => Math.floor(v / this.size);
    return [at(b.x0), at(b.y0), at(b.x1), at(b.y1)];
  }
  add(t: T): void {
    const [x0, y0, x1, y1] = this.span(t.box);
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= LARGE)) return void this.large.push(t);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = `${x},${y}`, list = this.cells.get(k);
      if (list) list.push(t);
      else this.cells.set(k, [t]);
    }
  }
  /** What touches the box grown by `r`, each once. */
  touching(box: Box, r = 0): Set<T> {
    const b = { x0: box.x0 - r, y0: box.y0 - r, x1: box.x1 + r, y1: box.y1 + r }, [x0, y0, x1, y1] = this.span(b), out = new Set<T>();
    for (const t of this.large) if (boxesTouch(t.box, b)) out.add(t);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (const t of this.cells.get(`${x},${y}`) ?? []) if (boxesTouch(t.box, b)) out.add(t);
    return out;
  }
  at(p: Pt, r: number): Set<T> {
    return this.touching({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, r);
  }
}
