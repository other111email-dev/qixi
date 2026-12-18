/**
 * A cell's name and title, the one label function both apps' lists use (batch 27 e24, Q0003 §3). Lists, the Workspace
 * tree and a window's cell pill show the **name** ("vme-wren"); the **title** ("KiCad demo: vme-wren", how the server
 * lists a design it found outside the knowledge base) is the row's hover text. Ben, 2026-12-05, on "the name
 * everywhere, with the title on hover": "agreed".
 */

/** The words the server puts before a design's name when it lists one from outside the knowledge base. */
const TITLE_PREFIX = /^(?:KiCad demo|Test design): (.+)$/;

export interface CellNameWords {
  /** What lists, trees and pills show. */
  name: string;
  /** The longer title, for the hover text; absent when it says no more than the name. */
  title?: string;
}

export function cellName(cell: { id: string; label?: string; title?: string }): CellNameWords {
  const title = cell.title ?? cell.label ?? "";
  const m = TITLE_PREFIX.exec(title);
  const name = (m ? m[1]! : title) || (cell.id.split("/").pop() ?? cell.id);
  return name !== title && title ? { name, title } : { name };
}
