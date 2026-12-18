/**
 * Opening the library view (D0216): its request and the event App.tsx docks it from. Kept apart from
 * LibraryView.tsx so the shared part views (PartViews.tsx, D0300) can open it without importing it.
 */
import type { PartKind } from "@zhinu/core";
import type { AddRequest } from "./LibraryAuthor.tsx";

/** What the library view is asked to show (from the toolbar, a part's card, or the card's library link). */
export interface LibraryRequest {
  library?: string;
  cell?: string;
  /** A category to open on (a generic part's kind, when it has no cell). */
  kind?: PartKind;
  /** Opened from this part's card: the main button binds it (D0218). */
  bind?: string;
  /** Add a cell (D0231): from a distributor result, a placed part, or new. */
  add?: AddRequest;
  /** Edit this placed n-port block (its designator, D0232): the block's editor, saved with libraries.reconfigure. */
  edit?: string;
  /**
   * A placed part's library link (its symbol uuid, D0301): an unbound part is shown first as it is in the
   * design ("J1 in this design, not in a library"); a bound one opens its cell, with a note when its
   * Footprint field differs from the cell's package.
   */
  part?: string;
}

/** Open (or bring forward) the library view: App.tsx docks it as its own window. */
export function openLibrary(req: LibraryRequest = {}) {
  window.dispatchEvent(new CustomEvent<LibraryRequest>("zhinu-library", { detail: req }));
}
