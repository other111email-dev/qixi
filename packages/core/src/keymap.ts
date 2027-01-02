/**
 * Editing actions and their hotkeys (D0035). Defaults are KiCad 9.0.8's
 * (eeschema/tools/sch_actions.cpp, D0033); each person can change them, by
 * asking the chat agent or in the hotkey list (?), which works without AI.
 */
import type { BomPrefs } from "./bom-view.ts";
import type { CompanionSettings } from "./companion.ts";
import type { DockLayouts } from "./dock-layouts.ts";
import type { PlotMouse } from "./plot-view.ts";
import type { PythonPrefs } from "./python-protocol.ts";
import type { SymbolStyle } from "./symbol-style.ts";

export const EDIT_ACTIONS = {
  help: { label: "Show hotkeys", keys: ["?"] },
  // Find a command (D0262's `/` and Ctrl+K) folded into the hotkey index on `?` (batch 17 item 11, D0373): no own action.
  cancel: { label: "Cancel / deselect", keys: ["escape"] },
  undo: { label: "Undo", keys: ["ctrl+z"], edits: true },
  redo: { label: "Redo", keys: ["ctrl+y", "ctrl+shift+z"], edits: true },
  addPart: { label: "Add a part", keys: ["a"], edits: true },
  wire: { label: "Draw a wire", keys: ["w"], edits: true },
  /** KiCad 9.0.8 sch_actions.cpp: drawBus 'B', placeBusWireEntry 'Z', unfoldBus 'C' (D0089). */
  bus: { label: "Draw a bus", keys: ["b"], edits: true },
  busEntry: { label: "Place wire-to-bus entries (R turns them)", keys: ["z"], edits: true },
  unfoldBus: { label: "Unfold from bus: break a member out (on a selected bus or the bus under the cursor)", keys: ["c"], edits: true },
  label: { label: "Add a net label", keys: ["l"], edits: true },
  globalLabel: { label: "Add a global label", keys: ["ctrl+l"], edits: true },
  hierLabel: { label: "Add a pin (with a sub-sheet selected: a pin on its box)", keys: ["h"], edits: true },
  sheet: { label: "Draw a sub-sheet (two corners)", keys: ["s"], edits: true },
  leaveSheet: { label: "Back up to the parent sheet", keys: ["alt+backspace"] },
  /** No default key since batch 25 c10 (D0457): a mouse drag on a part drags (wires follow), Ctrl+drag moves (wires stay). Still in find-a-command and the right-click menu, and can be given a key. */
  move: { label: "Move the selection (wires stay)", keys: [], edits: true },
  drag: { label: "Drag the selection (wires follow)", keys: [], edits: true },
  noConnect: { label: "No-connect flag on a pin", keys: ["q"], edits: true },
  copy: { label: "Copy", keys: ["ctrl+c"] },
  paste: { label: "Paste", keys: ["ctrl+v"], edits: true },
  duplicate: { label: "Duplicate", keys: ["ctrl+d"], edits: true },
  rotate: { label: "Rotate", keys: ["r"], edits: true },
  mirrorH: { label: "Mirror left–right", keys: ["x"], edits: true },
  mirrorV: { label: "Mirror up–down", keys: ["y"], edits: true },
  autoplaceFields: { label: "Place the part's labels (reference, value) beside it", keys: ["o"], edits: true },
  editValue: { label: "Edit the value", keys: ["v"], edits: true },
  remove: { label: "Delete", keys: ["delete", "backspace"], edits: true },
  /** F as in Niulang (batch 25 c11, D0458; KiCad's is Home, kept). */
  fit: { label: "Zoom to fit", keys: ["home", "f"] },
  /** KiCad's Find is Ctrl+F (common/tool/actions.cpp, ACTIONS::find); here it finds a part, pin or net and cross-probes it (D0082). */
  find: { label: "Find a part, pin or net (schematic and layout)", keys: ["ctrl+f"] },
  /** KiCad 9.0.8 eeschema/tools/sch_actions.cpp SCH_ACTIONS::highlightNet: '`', the net under the cursor (D0586). */
  highlightNet: { label: "Highlight net: the one under the pointer, or click one (again: off)", keys: ["`"] },
  /** Browsers keep Ctrl+N for a new window, so no default key (D0039). */
  newDesign: { label: "New cell", keys: [] },
  exportKicad: { label: "Export to KiCad (for PCB layout)", keys: ["ctrl+shift+e"] },
  /** KiCad has no default key for these two (sch_actions.cpp); Ctrl+Alt picks free ones. */
  erc: { label: "Electrical rules check (on/off)", keys: ["ctrl+alt+c"] },
  reimportKicad: { label: "Bring back changes made in KiCad", keys: ["ctrl+alt+i"], edits: true },
  comment: { label: "Comment on the selection", keys: ["ctrl+alt+m"] },
  review: { label: "What waits for review (in the chat)", keys: ["ctrl+alt+r"] },
  importFrom: { label: "Import from another tool (Altium, OrCAD, PADS, Virtuoso…)", keys: ["ctrl+alt+o"] },
  exportFor: { label: "Export for another tool (Altium, OrCAD, PADS, Virtuoso…)", keys: ["ctrl+alt+x"] },
  bom: { label: "Bill of materials (CSV)", keys: ["ctrl+alt+b"] },
  /** An agent's pending proposal (D0041). */
  keepProposal: { label: "Keep the agent's proposed changes", keys: ["ctrl+enter"], edits: true },
  dropProposal: { label: "Drop the agent's proposed changes", keys: ["ctrl+backspace"], edits: true },
  /**
   * Hold to compare a pending proposal (D0162): only the old, or only the new, version while held.
   * Not KiCad actions; [ and ] are free in KiCad 9.0.8 (no DefaultHotkey uses them in eeschema/tools/sch_actions.cpp or common/tool/actions.cpp, checked 2026-11-21).
   */
  compareBefore: { label: "Hold: show the sheet before the agent's proposal", keys: ["["] },
  compareAfter: { label: "Hold: show the sheet after the agent's proposal", keys: ["]"] },
  /**
   * Draw anywhere in the app (D0074, D0107: works whichever window has the focus, also the top bar's Draw);
   * not a KiCad action. D as well (Ben, 2026-11-20: "make draw default hotkey d? i really like the tool and use it a lot"):
   * free in KiCad's schematic keys (Ctrl+D is Duplicate) and never fires while typing; Ctrl+Alt+P stays for
   * windows that use plain letters themselves (the interconnect table's D = dispute).
   */
  ink: { label: "Draw anywhere (ink) on/off", keys: ["d", "ctrl+alt+p"] },
  /** Explodes or collapses the sub-sheet box under the cursor, all levels (D0091, D0187). No default key: not a KiCad action, and optional. */
  explodeSheet: { label: "Explode / collapse the sub-sheet box under the cursor", keys: [], edits: true },
  /** Hold to speak (voice input, D0036); not a KiCad key. */
  talk: { label: "Hold to talk (voice)", keys: ["space"] },
} as const satisfies Record<string, { label: string; keys: readonly string[]; edits?: boolean }>;

export type EditAction = keyof typeof EDIT_ACTIONS;
export const ACTION_IDS = Object.keys(EDIT_ACTIONS) as EditAction[];
/**
 * Whether an action changes the cell (batch 28 e3, D0488): `edits: true` in EDIT_ACTIONS. A schematic window in view
 * only leaves these out of its strip, keys, find-a-command and right-click menu; the rest (Find, Fit, Draw, select,
 * comments, exports, ERC, BOM) stay.
 */
export const actionEdits = (a: string): boolean => !!(EDIT_ACTIONS as Record<string, { edits?: boolean }>)[a]?.edits;
/**
 * Actions that work whatever window is open, with no schematic too (next-batch item 16): the app's
 * key listener does them in every window. The rest act on the front schematic view.
 */
export const APP_ACTIONS: readonly EditAction[] = ["help", "find", "newDesign", "exportKicad", "erc", "reimportKicad", "review", "importFrom", "exportFor", "bom", "keepProposal", "dropProposal", "ink"];

/** A person's changes to the defaults: action → its keys. */
export type KeymapOverrides = Partial<Record<EditAction, string[]>>;
export type Keymap = Record<EditAction, string[]>;

const MODS = ["ctrl", "alt", "shift"] as const;
const NAMES: Record<string, string> = { esc: "escape", del: "delete", cmd: "ctrl", meta: "ctrl", control: "ctrl", option: "alt", spacebar: "space", return: "enter" };

/** "Shift+Ctrl+Z" → "ctrl+shift+z"; throws on nonsense like "ctrl+" or "foo+x". */
export function normalizeCombo(combo: string): string {
  if (combo.trim() === "+") return "+";
  const parts = combo.toLowerCase().split("+").map((p) => p.trim()).map((p) => NAMES[p] ?? p);
  const key = parts.pop();
  if (!key) throw new Error(`"${combo}" has no key`);
  for (const m of parts) if (!(MODS as readonly string[]).includes(m)) throw new Error(`"${m}" isn't a modifier (use ctrl, alt or shift)`);
  return [...MODS.filter((m) => parts.includes(m)), key].join("+");
}

/** The combo of a keyboard event, e.g. "ctrl+z". Shift is left out for characters that need it ("?"). */
export function comboOf(e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string {
  const key = e.key === " " ? "space" : e.key.toLowerCase();
  const printable = key.length === 1 && key !== key.toUpperCase();
  const mods = [e.ctrlKey || e.metaKey ? "ctrl" : "", e.altKey ? "alt" : "", e.shiftKey && (printable || key.length > 1) ? "shift" : ""].filter(Boolean);
  return [...mods, key].join("+");
}

/**
 * Any app's action table (batch 11 item 9, D0256): Zhinü's is `EDIT_ACTIONS`, Niulang's `NIULANG_ACTIONS`
 * (app-keymaps.ts). The functions below work on any of them, so the apps' keys can't drift.
 */
export type ActionTable = Record<string, { readonly label: string; readonly keys: readonly string[] }>;

/**
 * An app's keys: its defaults with the person's changes. A key the person gave to one action is taken from another
 * action's default (batch 27 e21, D0486: a new default, like the layout's F for Fit, never takes a key the person
 * already uses for something else), so a key still does one thing.
 */
export function resolveKeys<T extends ActionTable>(table: T, overrides: Partial<Record<keyof T & string, readonly string[]>> = {}): Record<keyof T & string, string[]> {
  const out = {} as Record<keyof T & string, string[]>;
  const ids = Object.keys(table) as (keyof T & string)[];
  const claimed = new Set(ids.flatMap((id) => (overrides[id] ?? []).map(normalizeCombo)));
  for (const id of ids) {
    const own = overrides[id];
    out[id] = own ? own.map(normalizeCombo) : table[id]!.keys.map(normalizeCombo).filter((k) => !claimed.has(k));
  }
  return out;
}

/** The action a combo does in a resolved keymap. */
export function actionIn<A extends string>(keymap: Record<A, readonly string[]>, combo: string): A | undefined {
  return (Object.keys(keymap) as A[]).find((id) => keymap[id].includes(combo));
}

/**
 * Give `action` these keys. Any other action using one of them loses it (and is
 * reported), so a key never does two things.
 */
export function rebindIn<T extends ActionTable>(table: T, overrides: Partial<Record<keyof T & string, string[]>>, action: keyof T & string, keys: string[]): { overrides: Partial<Record<keyof T & string, string[]>>; moved: { action: keyof T & string; key: string }[] } {
  type A = keyof T & string;
  const norm = keys.map(normalizeCombo);
  const current = resolveKeys(table, overrides);
  const next: Partial<Record<A, string[]>> = { ...overrides, [action]: norm };
  const moved: { action: A; key: string }[] = [];
  for (const id of Object.keys(table) as A[]) {
    if (id === action) continue;
    const kept = current[id].filter((k) => !norm.includes(k));
    if (kept.length !== current[id].length) {
      for (const k of current[id].filter((k) => norm.includes(k))) moved.push({ action: id, key: k });
      next[id] = kept;
    }
  }
  return { overrides: next, moved };
}

export function resolveKeymap(overrides: KeymapOverrides = {}): Keymap {
  return resolveKeys(EDIT_ACTIONS, overrides);
}

export function actionFor(keymap: Keymap, combo: string): EditAction | undefined {
  return ACTION_IDS.find((id) => keymap[id].includes(combo));
}

/** Zhinü's `rebindIn` (kept by name: the hotkey list and the agent's set_hotkey use it). */
export function rebind(overrides: KeymapOverrides, action: EditAction, keys: string[]): { overrides: KeymapOverrides; moved: { action: EditAction; key: string }[] } {
  return rebindIn(EDIT_ACTIONS, overrides, action, keys);
}

/** How a combo is shown to people: "ctrl+shift+z" → "Ctrl+Shift+Z". */
export const showCombo = (c: string) => {
  // The + key itself ("+", "ctrl++"): its own part, not a separator.
  const parts = c.endsWith("+") ? [...c.slice(0, -1).split("+").filter(Boolean), "+"] : c.split("+");
  return parts.map((p) => (p.length <= 1 ? p.toUpperCase() : p[0]!.toUpperCase() + p.slice(1))).join("+");
};

/** The windows a phone's talk can be see-through over (`Prefs.clearTalk`), by the dock's names for them; what isn't listed is "other". */
export const TALK_WINDOWS = [
  { id: "schematic", label: "Schematic", panels: ["schematic"] },
  { id: "layout", label: "Layout", panels: ["board"] },
  { id: "3d", label: "3D", panels: ["view"] },
  { id: "drawing", label: "Sketches and drawings", panels: ["sketch", "drawing"] },
  { id: "plot", label: "Plot", panels: ["plot"] },
  { id: "whiteboard", label: "Whiteboard", panels: ["scratch", "whiteboard"] },
  { id: "library", label: "Library", panels: ["library", "nl-library"] },
  { id: "files", label: "Workspace and files", panels: ["explorer", "items"] },
  { id: "other", label: "Every other window", panels: [] },
] as const;
export type TalkWindow = (typeof TALK_WINDOWS)[number]["id"];

/** Per-person preferences kept by the session server (D0035). */
export interface Prefs {
  /**
   * Symbol style for parts placed from the generic library (batch 14 item 19, D0331): "ansi" (zigzag
   * resistors, default) or "iec" (boxes), rails "arrow" or "bar", and per-kind exceptions. A design's own
   * style (libraries.json `style`) wins over this one.
   */
  symbolStyle?: SymbolStyle;
  /** Zhinü's keys (D0035). */
  keymap?: KeymapOverrides;
  /**
   * Other apps' keys, per app (batch 11 item 9, D0256): `{ niulang: { fit: ["f"] } }`. Zhinü's stay in
   * `keymap` (no migration needed: a new optional field). Checked by `checkAppKeymaps` (app-keymaps.ts).
   */
  keymaps?: Partial<Record<string, Record<string, string[]>>>;
  /** Show the edit toolbar (off by default: hotkeys and chat instead). */
  toolbar?: boolean;
  /** Mouse drag on empty space selects with a box (default, as KiCad; D0329) or a free-form lasso. */
  selectShape?: "lasso" | "box";
  /**
   * Page: "infinite" (default: draw anywhere; the paper size only matters when
   * printing) or "bounded" (keep everything on the paper; D0037).
   */
  page?: "infinite" | "bounded";
  /**
   * Squares on connected pin ends on the schematic (D0390, replacing D0385's "selected" | "always"): "off" (default,
   * only selected pins), "hover" (the part under the pointer and selected parts), "always" (every part). Dangling
   * ends always show KiCad's circle. "selected", stored by batch 18, reads as "hover".
   */
  pinMarks?: "off" | "hover" | "always" | "selected";
  /**
   * Agent changes (D0380, both apps): "direct" = Auto (the default: kept when made, still the agent's,
   * labelled AI and unverified) or "propose" = Manual (D0041's proposals, kept or dropped in Items).
   * Hardware and anything leaving the computer asks in either mode. Unset: the server's default
   * (`agentEditsDefault`).
   */
  agentEdits?: "propose" | "direct";
  /** An agent wants to add an Arduino library (D0540): "ask" (the default) or "go" (it goes ahead). Only the person changes it. */
  agentLibraries?: "ask" | "go";
  /**
   * The model that reads what the person's agents wrote down about their own designs (Qixi Q0592, Q0040): an id on the
   * chat's provider, another than the writer's. Unset (the default): nobody is asked, since each reading is a model call.
   */
  secondReader?: string;
  /**
   * Qixi's own chat asks its agent once more, after the answer, for what it drew and didn't explain (Qixi Q0592). It costs
   * the person's AI a call or a few; `false` turns it off. Unset: on.
   */
  documentTurn?: boolean;
  /**
   * Claude Code's mode for new chats (Qixi Q0015): "manual" (Ask), "acceptEdits", "auto" (the default when unset,
   * Ben 2026-12-08: "Default to auto") or "plan". A chat can change its own in the chat's Claude Code menu.
   */
  claudeCodeMode?: "manual" | "acceptEdits" | "auto" | "plan";
  /** What the wheel and drags do in the Plot tab (D0123); missing gestures keep their defaults. */
  plotMouse?: PlotMouse;
  /** Settings → Python (D0503): which Python runs computed traces, and how they're contained. */
  python?: PythonPrefs;
  /**
   * Agents' ink (D0128): `rough` draws it slightly hand-drawn (default on); `playback` "live"
   * (default) draws a new sketch stroke by stroke at hand speed, "instant" shows it at once;
   * `hidden` hides all agent ink (it stays saved).
   */
  agentInk?: { rough?: boolean; playback?: "live" | "instant"; hidden?: boolean };
  /** Simulation runs per sim that keep their raw results (out.raw); older runs keep deck.cir, log.txt and run.json. Default 5, 0 = all (D0158). */
  simKeepRaw?: number;
  /** The companion add-on's settings (D0131); missing ones keep their defaults. */
  companion?: Partial<CompanionSettings>;
  /** How a Markdown file opens in the text viewer (D0157): rendered ("preview", default) or its text ("source"). */
  markdownView?: "preview" | "source";
  /**
   * The Knowledge wiki's descriptive indexes (Parts, Nets, Groups, Chains, …; Qixi Q0043): "list" (default) or "tiles".
   * Ben, 2026-12-15: "for parts, nets, groups, etc can you make option for list or tiles? ... want give testers options".
   */
  wikiIndexes?: "list" | "tiles";
  /**
   * Releasing the talk key with new ink (D0356): "auto" (default) sends the words and the drawing at once;
   * "review" puts the words in the input and the ink as attachments, to read before sending. Both apps.
   */
  talkSend?: "auto" | "review";
  /** 🎤 beside the message box on a phone too: by default where this Qixi writes speech down itself (Ben, 2026-12-31: what one draws and touches goes with it), else a phone's keyboard has one. Tablets and computers always have it. */
  phoneMic?: boolean;
  /** They were greeted when they first came (Qixi Q0540): not again. */
  welcomed?: boolean;
  /** On a phone: the windows that show through the talk lying over them (Ben, 2026-12-30, to try); none by default. */
  clearTalk?: TalkWindow[];
  /** The part views under the BOM and Parts tables (D0300): hidden, and the strip's height in px. */
  partViews?: { hidden?: boolean; height?: number };
  /** The footprint box in the library view and the BOM strip: drawn from above ("2d", default) or the 3D model ("3d", D0305). */
  footprintView?: "2d" | "3d";
  /**
   * A grid behind the schematic and behind the 2D layout (batch 26 d15, D0471), each on its own; both off by default
   * (Ben, 2026-12-04: "remove grid background from schematic? but add option in settings to get the grid background
   * for both schematic and 2d layout"). The layout's mm grid while a board outline is drawn (D0077) is always on. A new
   * optional field, merged per view.
   */
  gridBackground?: { schematic?: boolean; layout?: boolean };
  /** Niulang's library preview draws the part's key dimensions (Niulang D0141): on unless false. */
  libraryDims?: boolean;
  /**
   * Recently opened, per app (batch 16 item 12, D0361): `{ zhinu: [{ id, at }], niulang: [...] }`, newest first,
   * for the top-bar dropdown's Recent section. Checked by `checkRecent` (recent.ts); a new optional field.
   */
  recent?: Partial<Record<string, { id: string; at: string }[]>>;
  /** The cells in the person's Workspace, `{ cells: [ids] }` in the order they were added, the same in both apps (batch 25 L7, D0456; one list since Qixi Q0084, `schemaVersion` 2; per app before); checked by `checkWorkspaceCells` (recent.ts). */
  workspace?: Partial<Record<string, string[]>>;
  /** What these settings are written as (`PREFS_SCHEMA_VERSION`, prefs-cells.ts); none: 1. The server's to set. */
  schemaVersion?: number;
  /** Examples whose "Qixi has a newer one" the person has put away (batch 49 item 4): the knowledge base and the cell (`ExampleNewer.key`), and the example's version then. Merged; an additive field. */
  exampleNews?: Record<string, number>;
  /** BOM & configs (Qixi Q0115): the columns shown, and the shops and board makers a person uses. Checked by `checkBomPrefs`; a new optional field. */
  bom?: BomPrefs;
  /** The library window's sizes and inputs mode, both apps (batch 18 items 2–3, Zhinü D0382); checked by `checkLibraryPrefs`. */
  library?: LibraryLayoutPrefs;
  /**
   * The dock layout per app and per cell (batch 36 q2, D0520): where each window sits and each window's View only and
   * Layers, restored when the page opens on that cell. Checked by `checkDockLayouts` (dock-layouts.ts); a patch is
   * per cell (null drops one); a new optional field.
   */
  dockLayouts?: DockLayouts;
}

/**
 * The library window as the person left it (Zhinü D0382): `split` the browsing columns' share of the window's
 * height (0.1–0.9, the rest is Inputs | Output | card), `inputsWidth` / `cardWidth` in px (the output takes
 * the rest), `inputs` Chips or Matrix for two-column tables. A missing one is the default; `null` in a patch
 * resets it (double-click on a splitter).
 */
export interface LibraryLayoutPrefs {
  split?: number;
  inputsWidth?: number;
  cardWidth?: number;
  inputs?: "chips" | "matrix";
}

/** A library-layout patch, checked and merged over what the person has (null clears a field). Throws in words. */
export function checkLibraryPrefs(patch: unknown, cur: LibraryLayoutPrefs = {}): LibraryLayoutPrefs {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) throw new Error("library is { split?, inputsWidth?, cardWidth?, inputs? }");
  const p = patch as Record<string, unknown>;
  const out: LibraryLayoutPrefs = { ...cur };
  for (const k of Object.keys(p)) if (!["split", "inputsWidth", "cardWidth", "inputs"].includes(k)) throw new Error(`library has no setting "${k}"`);
  const num = (k: "split" | "inputsWidth" | "cardWidth", lo: number, hi: number, what: string) => {
    if (!(k in p)) return;
    if (p[k] === null) return void delete out[k];
    const n = Number(p[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`library.${k} is ${what}`);
    out[k] = k === "split" ? Math.round(n * 1000) / 1000 : Math.round(n);
  };
  num("split", 0.1, 0.9, "0.1 to 0.9 (the columns' share of the height)");
  num("inputsWidth", 120, 2000, "120 to 2000 px");
  num("cardWidth", 120, 2000, "120 to 2000 px");
  if ("inputs" in p) {
    if (p["inputs"] === null) delete out.inputs;
    else if (p["inputs"] === "chips" || p["inputs"] === "matrix") out.inputs = p["inputs"];
    else throw new Error('library.inputs is "chips" or "matrix"');
  }
  return out;
}

/**
 * The mode for people who haven't chosen (D0380): Auto ("direct"). A server may start with
 * ZHINU_AGENT_EDITS=propose for Manual (the e2e servers and the tests written for proposals do). Portable: reads
 * `process` only when there is one.
 */
export function agentEditsDefault(): "propose" | "direct" {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.ZHINU_AGENT_EDITS;
  return env === "propose" ? "propose" : "direct";
}

/** A person's agent-changes mode (D0380): their choice, else the default. */
export const agentEditsOf = (p: Pick<Prefs, "agentEdits"> | undefined): "propose" | "direct" => p?.agentEdits ?? agentEditsDefault();
