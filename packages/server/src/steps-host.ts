/**
 * Step cards on the server (e9, D0493): which cell each of a step's marks goes on, and where (page, board side), so
 * `steps.show` draws each cell's part on that cell and the page puts windows there. Plain code.
 */
import type { StepEnd, StepMark, StepPlace, Walkthrough } from "@zhinu/core";

/** The cell an end is in: its own, else the walkthrough's. */
const cellOf = (e: StepEnd, home: string) => e.cell ?? home;

/**
 * A step's marks split by the cell they're drawn on (for `step.show` on each). A probe pair across two cells (a voltage
 * from a node on one board to a node on another, D0114) is drawn as its red on one and its black on the other: the
 * black cell's mark is listed in `blackOnly` (its `red` there is the pair's black end).
 */
export function marksByCell(marks: readonly StepMark[], home: string): Map<string, { marks: StepMark[]; blackOnly: number[] }> {
  const out = new Map<string, { marks: StepMark[]; blackOnly: number[] }>();
  const put = (cell: string, m: StepMark, black = false) => {
    const x = out.get(cell) ?? { marks: [], blackOnly: [] };
    if (black) x.blackOnly.push(x.marks.length);
    x.marks.push(m);
    out.set(cell, x);
  };
  for (const m of marks) {
    if (m.type === "probe") {
      const red = cellOf(m.red, home);
      const black = m.black ? cellOf(m.black, home) : red;
      if (!m.black || black === red) put(red, m);
      else {
        put(red, { ...m, black: undefined });
        put(black, { ...m, red: m.black, black: undefined }, true);
      }
    } else if (m.type === "arrow") {
      const a = cellOf(m.from, home), b = cellOf(m.to, home);
      // An arrow can't cross cells: each end is circled on its own cell instead.
      const ring = (at: StepEnd): StepMark => ({ type: "circle", at, ...(m.label ? { label: m.label } : {}), ...(m.color ? { color: m.color } : {}) });
      if (a === b) put(a, m);
      else (put(a, ring(m.from)), put(b, ring(m.to)));
    } else put(cellOf(m.at, home), m);
  }
  return out;
}

/** Where a step's marks are: one place per cell, page and side, in the order the marks name them. */
export function placesOf(marks: readonly StepMark[], home: string): StepPlace[] {
  const out: StepPlace[] = [];
  const add = (e: StepEnd, what: string) => {
    const p: StepPlace = { cell: cellOf(e, home), ...(e.page ? { page: e.page } : {}), ...(e.side ? { side: e.side } : {}), what };
    const same = out.find((x) => x.cell === p.cell && x.page === p.page && x.side === p.side);
    if (same) {
      if (!same.what.split(", ").includes(what)) same.what = `${same.what}, ${what}`;
    } else out.push(p);
  };
  for (const m of marks) {
    if (m.type === "probe") {
      add(m.red, "red probe");
      if (m.black) add(m.black, "black probe");
    } else if (m.type === "arrow") {
      add(m.from, "arrow");
      add(m.to, "arrow");
    } else add(m.at, m.type);
  }
  return out;
}

/**
 * The step's marks, or a mark made from a walkthrough step that has none (its anchor, highlighted). `idNow`: a cell
 * named before it got the id it has now (Qixi Q0084).
 */
export function stepMarks(w: Walkthrough, i: number, idNow: (id: string) => string): StepMark[] {
  const s = w.steps[i]!;
  if (!s.marks?.length) return [{ type: "highlight", at: { anchor: s.anchor, text: s.title ?? "" } }, ...s.highlight.map((a) => ({ type: "highlight" as const, at: { anchor: a, text: "" } }))];
  const now = (e: StepEnd): StepEnd => (e.cell ? { ...e, cell: idNow(e.cell) } : e);
  return s.marks.map((m): StepMark =>
    m.type === "probe" ? { ...m, red: now(m.red), ...(m.black ? { black: now(m.black) } : {}) } : m.type === "arrow" ? { ...m, from: now(m.from), to: now(m.to) } : { ...m, at: now(m.at) });
}
