/**
 * An assembly's parts list (Niulang 0229, from the approved library-part tree of batch 33): a line depends only on how a
 * thing is bought.
 *
 * - An instance of another cell is a line (one per cell, with how many).
 * - An instance of the assembly cell's **own body** (`body`: the solenoid's frame, coil, plunger) is no line: those
 *   bodies are the cell, bought as one piece.
 * - An instance marked **supplied with** (`supplied`: the PHR-2 housing on the solenoid's leads) is no line either: it
 *   comes inside the bought part. It is listed under `supplied`, so a reader still sees what comes with it.
 *
 * Portable (D0019): the instances in, the lines out.
 */
import type { BomLine } from "./api.ts";

export interface BomInstance { item: string; body?: string | undefined; supplied?: boolean | undefined }

export function bomOf(own: string, instances: readonly BomInstance[], cellOf: (id: string) => { title: string; partNumber?: string | undefined } | undefined): { lines: BomLine[]; supplied: BomLine[] } {
  const lines = new Map<string, BomLine>();
  const supplied = new Map<string, BomLine>();
  for (const i of instances) {
    if (i.body || i.item === own) continue;
    const to = i.supplied ? supplied : lines;
    const c = cellOf(i.item);
    const line = to.get(i.item) ?? { cell: i.item, title: c?.title ?? i.item, qty: 0, ...(c?.partNumber ? { partNumber: c.partNumber } : {}) };
    line.qty++;
    to.set(i.item, line);
  }
  const sorted = (m: Map<string, BomLine>) => [...m.values()].sort((a, b) => a.title.localeCompare(b.title) || a.cell.localeCompare(b.cell));
  return { lines: sorted(lines), supplied: sorted(supplied) };
}

/** The parts list in words: "2 lines: M3 screw × 4, Bracket × 1; supplied with it: PHR-2 × 1". */
export function bomText(b: { lines: BomLine[]; supplied: BomLine[] }): string {
  const one = (l: BomLine) => `${l.title} × ${l.qty}`;
  const head = b.lines.length ? `${b.lines.length} line${b.lines.length === 1 ? "" : "s"}: ${b.lines.map(one).join(", ")}` : "no lines of its own";
  return `Parts list: ${head}${b.supplied.length ? `; supplied with it (no lines): ${b.supplied.map(one).join(", ")}` : ""}.`;
}
