/** How other windows open the symbol window (apart from its code, which loads when it opens: batch 41 p2). */
export interface SymbolEditorRequest {
  library?: string;
  cell?: string;
  /** A placed part (designator): its cell, or its own symbol as a new cell when it has none. */
  part?: string;
  /** A new cell (name optional). */
  new?: boolean;
  name?: string;
  /** A cell of yours (its id): its symbol view (D0507). */
  cellId?: string;
  /** With `cellId`: make its first symbol from the schematic's pins (Make a symbol…). */
  make?: boolean;
}

/** Open (or bring forward) the symbol window: App.tsx docks it. */
export function openSymbolEditor(req: SymbolEditorRequest) {
  window.dispatchEvent(new CustomEvent<SymbolEditorRequest>("zhinu-symbol-editor", { detail: req }));
}

