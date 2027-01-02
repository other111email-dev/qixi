/**
 * Zhinü's actions as commands (D0262): the hotkey index (?, D0373) lists every one by its words with its
 * key, and the schematic's key strip shows the common ones (Ben's list: Part A · Wire W · Label L · Rotate R ·
 * Find Ctrl+F · Draw D), and Fit F since batch 26 d16 (its button left the window's white row, D0470). Value, Move and Drag came off it in batch 25 (c9, c10, D0457): V still edits the value; a
 * mouse drag on a part drags it, Ctrl+drag moves it. Actions with no key (Move, Drag) still run from here. App-wide actions run as the app's keys do; schematic
 * actions go to the front schematic view as its own key would (the same code path, so they can't drift).
 */
import { said } from "@zhinu/core/words";
import { actionEdits, APP_ACTIONS, EDIT_ACTIONS, type EditAction, type Keymap } from "@zhinu/core";
import type { CommandDef } from "@qixi/workbench";
import { views } from "./views.ts";

const STRIP: Partial<Record<EditAction, string>> = { addPart: "Part", wire: "Wire", label: "Label", rotate: "Rotate", find: "Find", ink: "Draw", fit: "Fit" };
/** Schematic actions listed even with no key (they lost theirs to the mouse, D0457): run as the voice commands are. */
const KEYLESS = new Set<EditAction>(["move", "drag"]);
/** Extra words find-a-command matches. */
const WORDS: Partial<Record<EditAction, string[]>> = {
  move: ["wires stay", "ctrl drag"], drag: ["wires follow", "stretch"],
  addPart: ["symbol", "component", "place"], newDesign: ["design", "new design"], hierLabel: ["hierarchical label", "sheet pin", "port"], wire: ["connect", "net"], label: ["net name"], remove: ["erase"], erc: ["check", "drc", "rules"],
  exportKicad: ["save", "kicad"], bom: ["parts list", "csv"], ink: ["pen", "sketch", "annotate"], find: ["search", "go to"], keepProposal: ["accept"], dropProposal: ["reject"],
};
const APP = new Set<EditAction>(APP_ACTIONS);

/** A KeyboardEvent for a combo ("ctrl+shift+z"), as the schematic's key handler reads it. */
export function keyEvent(combo: string): KeyboardEvent {
  const parts = combo.split("+");
  const k = parts.pop()!;
  const named: Record<string, string> = { escape: "Escape", delete: "Delete", backspace: "Backspace", enter: "Enter", home: "Home", space: " ", pageup: "PageUp", pagedown: "PageDown" };
  return new KeyboardEvent("keydown", { key: named[k] ?? k, ctrlKey: parts.includes("ctrl"), altKey: parts.includes("alt"), shiftKey: parts.includes("shift"), bubbles: true, cancelable: true });
}

/**
 * `viewOnly`: the front schematic window is view only (batch 28 e3, D0488): the actions that change the cell
 * (`edits` in EDIT_ACTIONS) leave the strip and find-a-command; their keys say "View only" (Editor.ts).
 */
export function schematicCommands(keymap: Keymap, runApp: (a: EditAction) => void, notify: (t: string) => void, viewOnly = false): CommandDef[] {
  const out: CommandDef[] = [];
  for (const a of Object.keys(EDIT_ACTIONS) as EditAction[]) {
    if (a === "talk" || a === "compareBefore" || a === "compareAfter") continue; // held keys
    if (viewOnly && actionEdits(a)) continue;
    // Fit shows F (Home works too), as Niulang's strip does (batch 26 d16; Ben: "as 'Fit F'").
    const key = a === "fit" && keymap[a]?.includes("f") ? "f" : keymap[a]?.[0];
    const app = APP.has(a);
    if (!app && !key && !KEYLESS.has(a)) continue;
    out.push({
      id: `schematic.${a}`,
      title: said(EDIT_ACTIONS[a].label),
      ...(STRIP[a] ? { short: STRIP[a] } : {}),
      words: WORDS[a] ?? [],
      ...(key ? { key } : {}),
      where: app ? "Zhinü" : "Schematic",
      ...(STRIP[a] ? { strip: ["schematic"] } : {}),
      ...(a === "ink" ? { draws: true } : {}),
      run: () => {
        if (app) return runApp(a);
        const front = views.front();
        const keys = front ? views.keysOf(front) : undefined;
        if (!keys) return notify("Open a schematic first: that works on a schematic.");
        // No key (Move, Drag): the front view runs it as it runs a voice command (SchematicPanel's zhinu-action).
        if (!key) return void window.dispatchEvent(new CustomEvent("zhinu-action", { detail: a }));
        keys(keyEvent(key));
      },
    });
  }
  // The strip in Ben's order.
  const order = Object.keys(STRIP);
  return out.sort((x, y) => (order.indexOf(x.id.slice(10)) + 1 || 99) - (order.indexOf(y.id.slice(10)) + 1 || 99));
}
