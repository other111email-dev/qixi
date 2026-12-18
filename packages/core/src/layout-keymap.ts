/**
 * Keys of Zhinü's own layout editor (D0260, D0262), for boards and chips alike. Keys first, words not
 * glyphs (Ben, 2026-11-26): the common actions get a key, the same letter as the schematic's where the
 * idea matches (keymap.ts: R rotate, W draw a connection, Ctrl+Enter keep, Ctrl+⌫ drop,
 * Ctrl+Z undo, Esc, Home fit, Delete); new layout keys borrow from KLayout / Virtuoso / KiCad where they
 * agree (B box, P polygon, V via, L lock: KiCad's pcbnew Lock is L, pcb_actions.cpp
 * PCB_ACTIONS::toggleLock). The long tail has no key: the hotkey index (?, D0373) and the chat reach it. All
 * rebindable (`Prefs.keymaps.layout`, the hotkey index, set_hotkey).
 *
 * F is Fit and Flip is Shift+F since batch 27 e21 (Zhinü D0486, superseding D0458 / D0470's "F stays Flip"): F fits
 * in the schematic and in Niulang, so it fits here too. KiCad's pcbnew flip is F (pcb_actions.cpp PCB_ACTIONS::flip,
 * 9.0.8); M is Mirror on chips, Measure in Niulang, Move in KiCad; E is KiCad's Properties. Ben, 2026-12-05: "ok lets
 * do that". Only the defaults changed: a key the person set stays theirs (`LAYOUT_FORMER_DEFAULTS`).
 *
 * Measure is M and Move / Drag have no key since batch 30 e2 (Zhinü D0499, amending D0260's M / G): M for Measure in
 * both apps (Ben, 2026-12-08: "M for measure everywhere"), and the layout moves parts by gesture as the schematic does
 * (D0457): a drag on a part drags it, Ctrl+drag moves it alone ("prioritize check tools like measure for the easy
 * hotkeys"). G and K are free. A key the person set stays theirs, as above.
 */
import type { ActionTable } from "./keymap.ts";

export const LAYOUT_ACTIONS = {
  select: { label: "Select (click, or drag a box; Shift adds)", keys: ["s"] },
  cancel: { label: "Stop / deselect", keys: ["escape"] },
  // Move and Drag have no key since batch 30 e2 (D0499, as the schematic's D0457): a drag on a part drags it, Ctrl+drag
  // moves it alone. Both stay in find-a-command and the hotkey index, and can be given a key there.
  move: { label: "Move the selection alone (follows the mouse; click to put down; or Ctrl+drag a part)", keys: [] },
  drag: { label: "Drag the selection (follows the mouse; click to put down; or drag a part; tracks don't follow yet)", keys: [] },
  rotate: { label: "Rotate 90° counter-clockwise", keys: ["r"] },
  rotateBack: { label: "Rotate 90° clockwise", keys: ["shift+r"] },
  flip: { label: "Flip to the other side (PCB)", keys: ["shift+f"] },
  mirror: { label: "Mirror (IC instances)", keys: ["x"] },
  lock: { label: "Lock / unlock", keys: ["l"] },
  remove: { label: "Delete the selected shapes or measurements", keys: ["delete", "backspace"] },
  box: { label: "Box on the active layer", keys: ["b"] },
  polygon: { label: "Polygon on the active layer", keys: ["p"] },
  path: { label: "Path (a track or a wire) on the active layer", keys: ["w"] },
  via: { label: "Via", keys: ["v"] },
  circle: { label: "Circle on the active layer", keys: ["c"] },
  text: { label: "Text on the active layer", keys: ["t"] },
  // M since batch 30 e2 (D0499; Ben, 2026-12-08: "M for measure everywhere"), as Niulang's (D0352); it was K (KLayout's ruler).
  measure: { label: "Measure (ruler)", keys: ["m"] },
  placeLabels: { label: "Place reference texts by their parts (the selection, else the misplaced ones; D0326)", keys: ["o"] },
  pour: { label: "Pour: a copper zone (a polygon with fill rules) on the active layer", keys: ["z"] },
  refill: { label: "Refill all pours", keys: ["shift+b"] },
  layerUp: { label: "Active layer: one up", keys: ["+", "=", "pageup"] },
  layerDown: { label: "Active layer: one down", keys: ["-", "pagedown"] },
  keepProposal: { label: "Keep the agent's proposed placement (all pending)", keys: ["ctrl+enter"] },
  dropProposal: { label: "Drop the agent's proposed placement (all pending)", keys: ["ctrl+backspace"] },
  nextProposal: { label: "Next proposed part", keys: ["n"] },
  // Shift+N: N is Next proposed part here and Next finding in the Checks card (batch 29 f1, D0496); N is Altium's connection lines.
  ratsnest: { label: "Ratsnest: show / hide the connection lines (unrouted nets)", keys: ["shift+n"] },
  compareBefore: { label: "Hold: show the board before the proposal (D0310)", keys: ["["] },
  compareAfter: { label: "Hold: show the board with only the proposal's new version (D0310)", keys: ["]"] },
  undo: { label: "Undo", keys: ["ctrl+z"] },
  redo: { label: "Redo", keys: ["ctrl+y", "ctrl+shift+z"] },
  fit: { label: "Zoom to fit", keys: ["f", "home"] },
} as const satisfies ActionTable;

/**
 * Keys the layout table had before batch 27 e21 (D0486). Reset used to store every default as the person's own; in
 * such a full list a key equal to one of these is Reset's, not the person's pick, so it reads as unset and the new
 * default applies (app-keymaps.ts `overridesOf`). Any other key the person set stays theirs.
 */
export const LAYOUT_FORMER_DEFAULTS: Readonly<Record<string, readonly string[]>> = { flip: ["f"], fit: ["home"], measure: ["k"], move: ["m"], drag: ["g"] };

/**
 * The layout table's first actions (aee59a10, 2026-11-26; 25 of them). The table grew since (pour, refill,
 * compareBefore/After, placeLabels), so a Reset written down before then holds only these; every Reset list holds at
 * least these. Between aee59a10 and batch 27 no default key changed except Flip's and Fit's (git log of this file).
 */
export const LAYOUT_FIRST_ACTIONS: readonly string[] = [
  "select", "cancel", "move", "drag", "rotate", "rotateBack", "flip", "mirror", "lock", "remove", "box", "polygon", "path",
  "via", "circle", "text", "measure", "layerUp", "layerDown", "keepProposal", "dropProposal", "nextProposal", "undo", "redo", "fit",
];
export type LayoutAction = keyof typeof LAYOUT_ACTIONS;
