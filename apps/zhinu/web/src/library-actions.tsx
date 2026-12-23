/**
 * The library's small pieces other windows use (InfoPanel's part card): kept apart from LibraryView.tsx so the
 * Library view's code (and the 3D model view it carries) loads only when the Library opens (batch 41 p2, F20).
 */
import { GENERIC_LIBRARY, kindOf, NPORT_CELL, type PartBinding, type PartKind, type SearchKind } from "@zhinu/core";
import type { ReactNode } from "react";
import { openLibrary } from "./library-open.ts";
import { openSymbolEditor } from "./symbol-editor/open.ts";

/**
 * The library actions on a placed part's card (InfoPanel's part line), kept here so the card changes by one
 * line: Edit block… for an n-port block (D0232), Edit symbol… for a part from one of your libraries (D0233),
 * Save as a cell… (D0231).
 */
export function libraryActions(client: unknown, partId: string | undefined, ref: string, binding: PartBinding | undefined): ReactNode[] {
  if (!client || !partId) return [];
  return [
    binding?.library === GENERIC_LIBRARY && binding.cell === NPORT_CELL && <button key="edit-block" className="link" onClick={() => openLibrary({ edit: ref })} title="Its name, pins (rename, add, remove, reorder) and model; wires on pins that stay follow them (D0232)">Edit block…</button>,
    binding && binding.library !== GENERIC_LIBRARY && <button key="edit-symbol" className="link" onClick={() => openSymbolEditor({ part: ref })} title={`Edit ${binding.library}:${binding.cell}'s symbol in the symbol editor, then update the parts that use it (D0233)`}>Edit symbol…</button>,
    <button key="save-cell" className="link" onClick={() => openLibrary({ add: { part: ref } })} title="Save this part as a cell of one of your libraries: its symbol, footprint, value, MPN and model (D0231)">Save as a cell…</button>,
  ];
}

/** A placed part's kind (part-kind.ts, D0209) as a library category, where there is one. */
const FROM_SEARCH: Partial<Record<SearchKind, PartKind>> = {
  resistor: "resistor", capacitor: "capacitor", inductor: "inductor", diode: "diode", led: "led", connector: "connector",
  switch: "switch", fuse: "fuse", crystal: "crystal", power: "power", ic: "ic",
};
export const categoryOfPart = (p: { libId?: string; reference?: string }): PartKind | undefined => {
  const k = kindOf(p);
  return k ? FROM_SEARCH[k] : undefined;
};

