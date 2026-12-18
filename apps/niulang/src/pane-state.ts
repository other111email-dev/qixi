/**
 * Whether a 3D window's feature pane is open (batch 26 d5b, d6; Niulang 0221). Pure, so it is unit-tested.
 *
 * - The person's choice (‹ / ›) is remembered (L9) and wins over everything below when they made it in this situation.
 * - **d5b**: a 3D window narrower than ~500 px folds the pane away by itself (at 1024 px with Files open the pane took
 *   almost all of a 220 px window, batch 25's check), and it comes back when the window is wider, unless the person
 *   folded it.
 * - **d6** (Ben, 2026-12-04, agreed as long as the pane is easy to open: the › strip): a cell with one entry opens with
 *   the pane folded. L9's "may" (docs/batch-25.md) was about direct modelling and meshes: a cell whose tree is only its
 *   import has nothing to work on in the pane. So one entry is: a part that is only an imported STEP (or a mesh, a body
 *   with no tree) with nothing named, an assembly with one part and no mates, a board. A part being modelled (one pad
 *   and its sketch) keeps the pane: New sketch and Pad a sketch are there.
 * - A New part… waiting for its form opens it (Pad a sketch is in the pane).
 */
export const NARROW_PX = 500;

export interface PaneInput {
  /** The person's remembered choice (true: open). */
  pref: boolean;
  /** A click on ‹ or › in this situation (this cell, this width): it wins. Reset when the cell or the width class changes. */
  force?: boolean | undefined;
  /** The window's width in px (0: not measured yet). */
  width: number;
  /** The open cell has one entry (undefined: not read yet). */
  oneEntry?: boolean | undefined;
  /** A New part… waits for Pad a sketch. */
  waiting?: boolean;
}

export const isNarrow = (width: number) => width > 0 && width < NARROW_PX;

export function paneOpen(p: PaneInput): boolean {
  if (p.waiting) return true;
  if (p.force !== undefined) return p.force;
  if (!p.pref) return false;
  if (isNarrow(p.width)) return false;
  if (p.oneEntry) return false;
  return true;
}

export interface CellEntries {
  kind: string | undefined;
  /** A part's features, and how many of them are imports (an imported STEP, Niulang D0049). */
  features: number;
  imports: number;
  /** Bodies shown (an imported STEP with no tree has bodies and no features). */
  bodies: number;
  /** Faces named by you ("Named by you" rows). */
  named: number;
  /** An assembly's parts and mates. */
  parts: number;
  mates: number;
}

/** Does the cell have just one entry (d6)? Undefined while it isn't read. */
export function isOneEntry(c: CellEntries): boolean | undefined {
  if (!c.kind) return undefined;
  if (c.kind === "mechanical") {
    if (c.named > 0) return false;
    if (c.features === 0) return c.bodies > 0; // a body with no tree: a mesh or a STEP read as is
    return c.features === 1 && c.imports === 1;
  }
  if (c.kind === "assembly") return c.parts <= 1 && c.mates === 0;
  return true;
}
