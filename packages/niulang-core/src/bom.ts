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
 * - A cell with frames in it (Niulang 0254) keeps its line, with the pieces to saw for one of it under it (`cuts`).
 *
 * Portable (D0019): the instances in, the lines out.
 */
import type { BomCut, BomLine } from "./api.ts";
import { cutAngleWords } from "./frame.ts";

export interface BomInstance { item: string; body?: string | undefined; supplied?: boolean | undefined }

export function bomOf(own: string, instances: readonly BomInstance[], cellOf: (id: string) => { title: string; partNumber?: string | undefined; cuts?: BomCut[] | undefined } | undefined): { lines: BomLine[]; supplied: BomLine[] } {
  const lines = new Map<string, BomLine>();
  const supplied = new Map<string, BomLine>();
  for (const i of instances) {
    if (i.body || i.item === own) continue;
    const to = i.supplied ? supplied : lines;
    const c = cellOf(i.item);
    const line = to.get(i.item) ?? { cell: i.item, title: c?.title ?? i.item, qty: 0, ...(c?.partNumber ? { partNumber: c.partNumber } : {}), ...(c?.cuts?.length ? { cuts: c.cuts } : {}) };
    line.qty++;
    to.set(i.item, line);
  }
  const sorted = (m: Map<string, BomLine>) => [...m.values()].sort((a, b) => a.title.localeCompare(b.title) || a.cell.localeCompare(b.cell));
  return { lines: sorted(lines), supplied: sorted(supplied) };
}

/** A row of a cut list in words: "4 × 640 mm 40 × 40 × 2.6 square tube, 45° / 45°". */
export const cutLineWords = (c: BomCut): string => `${c.count} × ${+c.length.toFixed(1)} mm ${c.profile}, ${cutAngleWords(c.angles)}${c.note ? ` (${c.note})` : ""}`;

/**
 * The parts list as CSV (RFC 4180, Niulang 0254): a line per cell, the pieces to saw for it under it, numbered as its own
 * lines are (1, 1.1, 1.2). `Quantity` is for the whole list, so a table used twice asks for twice its bars.
 */
export function partsCsv(lines: readonly BomLine[]): string {
  // A cell a spreadsheet would work out as a formula gets a quote in front, so a part's name can't run anything.
  const cell = (v: string | number) => { const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows: (string | number)[][] = [["Line", "Name", "Part number", "Quantity", "Profile", "Length (mm)", "Angle 1 (°)", "Angle 2 (°)", "Note"]];
  lines.forEach((l, i) => {
    rows.push([i + 1, l.title, l.partNumber ?? "", l.qty, "", "", "", "", ""]);
    l.cuts?.forEach((c, k) => rows.push([`${i + 1}.${k + 1}`, c.frame, "", c.count * l.qty, c.profile, +c.length.toFixed(2), +c.angles[0].toFixed(2), +c.angles[1].toFixed(2), c.note ?? ""]));
  });
  return `${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}

/** The parts list in words: "2 lines: M3 screw × 4, Bracket × 1; supplied with it: PHR-2 × 1". */
export function bomText(b: { lines: BomLine[]; supplied: BomLine[] }): string {
  const one = (l: BomLine) => `${l.title} × ${l.qty}${l.cuts?.length ? ` (${l.qty > 1 ? "each " : ""}${l.cuts.map(cutLineWords).join("; ")})` : ""}`;
  const head = b.lines.length ? `${b.lines.length} line${b.lines.length === 1 ? "" : "s"}: ${b.lines.map(one).join(", ")}` : "no lines of its own";
  return `Parts list: ${head}${b.supplied.length ? `; supplied with it (no lines): ${b.supplied.map(one).join(", ")}` : ""}.`;
}
