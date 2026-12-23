/**
 * Every Qixi app's keys (batch 11 item 9, D0256, Niulang D0025). Ben, 2026-11-26: "would be nice have shft ?
 * shortcut for hotkey index just like zhinu". One key listener and one hotkey index (@qixi/workbench
 * shell/keys.ts, HotkeyIndex.tsx); each app gives its action table here, so the agent's get_hotkeys /
 * set_hotkey can say and change the keys of the app the person is in, and the session keeps them in the
 * person's prefs (`Prefs.keymap` for Zhinü as before, `Prefs.keymaps[app]` for the others).
 *
 * Niulang's table is here, not in @niulang/core, because the agent tools and the session's prefs check
 * (both in Zhinü's packages) need it; the rest of Niulang stays in its own packages.
 */
import { type ActionTable, EDIT_ACTIONS, normalizeCombo, type Prefs, rebindIn, resolveKeys } from "./keymap.ts";
import { LAYOUT_ACTIONS, LAYOUT_FIRST_ACTIONS, LAYOUT_FORMER_DEFAULTS } from "./layout-keymap.ts";

/**
 * Niulang's actions (Niulang D0025). Not KiCad's or FreeCAD's keys: Niulang has its own few. Draw (D),
 * undo / redo / Esc while drawing, and hold-Space-to-talk are the same as Zhinü's, so moving between the
 * two needs no relearning. Panel keys use Ctrl+Alt (plain letters are for the 3D view; browsers keep
 * Ctrl+letter). FreeCAD's "fit all" is V,F (src/Gui/CommandView.cpp, StdCmdViewFitAll); Home is Zhinü's
 * Zoom to fit. Fit is F since batch 18 item 7 (Niulang D0139; Ben, 2026-11-28: "can you make home button hotkey 'F'
 * instead … home button is obscure and laptop users might not have it"), Home kept as a second key.
 */
export const NIULANG_ACTIONS = {
  help: { label: "Show hotkeys", keys: ["?"] },
  cancel: { label: "Cancel / leave drawing", keys: ["escape"] },
  undo: { label: "Undo (ink)", keys: ["ctrl+z"] },
  redo: { label: "Redo (ink)", keys: ["ctrl+y", "ctrl+shift+z"] },
  ink: { label: "Draw anywhere (ink) on/off", keys: ["d", "ctrl+alt+p"] },
  // F frames the view (most MCAD and 3D tools), Home kept for those who have it (batch 18 item 7, Niulang D0139).
  fit: { label: "3D view: fit everything in view", keys: ["f", "home"] },
  // Look (L) and Pick faces (P) went (Niulang D0127): a click selects and opens the card, Shift+click adds.
  seeThrough: { label: "3D view: see through on/off", keys: ["t"] },
  // Measure (Niulang D0101; M by Ben, Zhinü D0352: "make m default hotkey for measure").
  measure: { label: "3D view: Measure (click two things: holes, edges, faces, corners)", keys: ["m"] },
  // Angle from three points (batch 17 item 9.2, Niulang D0122): A for angle; free in Niulang's table.
  measureAngle: { label: "3D view: angle from three points (a point, the vertex, another point)", keys: ["a"] },
  // Direct edits of the picked faces (Niulang D0050); Move faces gave M to Measure and is G (grab), Niulang D0103.
  pushPull: { label: "Picked face: push/pull (type the distance)", keys: ["e"] },
  moveFaces: { label: "Picked faces: move", keys: ["g"] },
  rotateFaces: { label: "Picked faces: rotate", keys: ["r"] },
  // Delete / Backspace on what's selected (batch 18 item 6, Niulang D0138): the selected measurements first, else the
  // picked faces (delete and heal, which was `deleteFaces` on Delete before). Backspace as the sketcher and whiteboards.
  deleteSelected: { label: "Delete selected (the selected measurements; else the picked faces: delete and heal)", keys: ["delete", "backspace"] },
  // Fillet and chamfer as tools: click edges in 3D, type the size, Enter (Niulang D0103).
  fillet: { label: "Fillet: click edges (or a face: every edge around it), type the radius, Enter", keys: ["b"] },
  chamfer: { label: "Chamfer: click edges (or a face: every edge around it), type the size, Enter", keys: ["c"] },
  // Batch 19's features by hand (batch 20 item A, Niulang D0154): each key opens a small form under the 3D view (values
  // typed, Enter, Esc) on what is selected. A sketch selected in Items: Revolve V, Groove Shift+V, Hole H, Sweep W, Loft L
  // (free since D0127). Faces picked: Shell S, Draft Shift+D (D is Draw), Split K (knife). A feature selected in Items:
  // Pattern P (free since D0127), Polar pattern Shift+P, Mirror Shift+M (M is Measure). Several bodies: Boolean U (union).
  revolve: { label: "Sketch selected: revolve it (type the angle, Enter)", keys: ["v"] },
  groove: { label: "Sketch selected: groove (a revolve that cuts)", keys: ["shift+v"] },
  hole: { label: "Sketch selected: holes at its points (size, kind, depth)", keys: ["h"] },
  sweep: { label: "Sketch selected: sweep it along a path sketch", keys: ["w"] },
  loft: { label: "Sketch selected: loft through it and more sketches", keys: ["l"] },
  shell: { label: "Picked faces: shell the body, these faces open (type the wall)", keys: ["s"] },
  draft: { label: "Picked faces: draft them (type the angle)", keys: ["shift+d"] },
  // Tolerances (batch 43 n4, Niulang 0246): O, for tOlerance (T is See through); only O and Z were free. Shift+O is the drawing they show on.
  tolerance: { label: "Selected size: its tolerance (±, limits, a fit such as H7); nothing selected: the part's general tolerance", keys: ["o"] },
  split: { label: "Picked flat face: split the body by its plane", keys: ["k"] },
  pattern: { label: "Feature selected: linear pattern (count, direction, length)", keys: ["p"] },
  polarPattern: { label: "Feature selected: polar pattern (count, axis, angle)", keys: ["shift+p"] },
  mirror: { label: "Feature selected: mirror it across a plane", keys: ["shift+m"] },
  booleanBodies: { label: "Several bodies: join, subtract or intersect another body", keys: ["u"] },
  // Batch 20 item D (Niulang D0169–D0173): each opens a small form under the 3D view (values typed, Enter, Esc). Shifted
  // letters beside their kin, so they don't take item A's plain letters: Rib Shift+R, Thicken Shift+T, Face fillet
  // Shift+B (B is Fillet), Pattern along a curve Shift+W (W is Sweep, along a path), Pattern from a table Shift+H.
  rib: { label: "Rib / web: grow an open sketch line in its plane to the body (thickness, Enter)", keys: ["shift+r"] },
  thicken: { label: "Picked faces: thicken into a layer (out joins, in cuts; type the thickness)", keys: ["shift+t"] },
  faceFillet: { label: "Two picked faces: round between them (face-to-face fillet; type the radius)", keys: ["shift+b"] },
  curvePattern: { label: "Feature selected: pattern it along a curve (a path sketch, count)", keys: ["shift+w"] },
  tablePattern: { label: "Feature selected: pattern it at listed offsets (a table)", keys: ["shift+h"] },
  // Surfaces (batch 21 item F, Niulang D0182): Q (free) for a surface from the selected sketch; with an open surface
  // picked, Fill Shift+Q (Q's kin), Trim Shift+K (K is Split, the knife), Knit N (free).
  surface: { label: "Sketch selected: surface from it (extrude, revolve, or ruled to another sketch; no caps)", keys: ["q"] },
  fillSurface: { label: "Surface picked: fill a surface across its open edges (or sketches)", keys: ["shift+q"] },
  trimSurface: { label: "Surface picked: trim it by another surface (keep or remove the clicked piece)", keys: ["shift+k"] },
  knit: { label: "Surfaces: knit the open surfaces into a solid (joined or cut)", keys: ["n"] },
  // Batch 21 item G (Niulang D0184–D0188): sheet metal. Shift+N a new sheet (base flange), Shift+L a fLange on the
  // picked edge, Shift+X the flat pattern (unfold, DXF; "Shift+Q" on its branch, moved at the merge: item F's Fill has it).
  baseFlange: { label: "Base flange: sheet metal from a sketch (thickness, bend radius, K-factor)", keys: ["shift+n"] },
  edgeFlange: { label: "Picked sheet edge: edge flange (length, angle, up / down, gaps, relief)", keys: ["shift+l"] },
  flatPattern: { label: "Sheet metal part: flat pattern (unfold, show it, write its DXF)", keys: ["shift+x"] },
  // Batch 22 item L (Niulang D0210): Shift+G a hem on the picked edge (folded back), Shift+J a jog (stepped by two bends).
  hem: { label: "Picked sheet edge: hem (folded back flat or open, width)", keys: ["shift+g"] },
  jog: { label: "Picked sheet edge: jog (stepped by two opposite bends: offset, length)", keys: ["shift+j"] },
  // Ctrl+K (find a command) and / (a chat command) are gone (batch 17 item 11, Zhinü D0373, Niulang D0120): `?` is
  // the one list of keys and commands; chat commands are typed in the chat's box.
  items: { label: "Workspace window", keys: ["ctrl+alt+i"] },
  view: { label: "3D window", keys: ["ctrl+alt+3"] },
  details: { label: "Details window", keys: ["ctrl+alt+d"] },
  files: { label: "Files window", keys: ["ctrl+alt+f"] },
  whiteboards: { label: "Whiteboards window", keys: ["ctrl+alt+w"] },
  chat: { label: "Chat window", keys: ["ctrl+alt+c"] },
  sessionMap: { label: "Session map", keys: ["ctrl+alt+s"] },
  talk: { label: "Hold to talk (voice)", keys: ["space"] },
  // Mates and draw to mate (Niulang D0041, batch 12 item 11): J for joint, as common MCAD tools; Keep / Drop as Zhinü's.
  mate: { label: "Assembly: draw a mate (an arrow from the part that moves onto where it goes)", keys: ["j"] },
  // Shift+F since F is Fit (batch 18 item 7, Ben: "Shift+F"): keeps "F for flip", only while a proposal is up.
  flipMate: { label: "Mate proposal: flip it (faces the same way / axes the other way round)", keys: ["shift+f"] },
  nextReading: { label: "Mate proposal: the next reading (coincident, distance, …)", keys: ["tab"] },
  // Driving a joint (Niulang D0088, batch 16): Y, since Space is talk and M E R D J L P T were taken (L, P free since D0127).
  play: { label: "Assembly: play / pause the driven joint (the Drive row under the 3D view)", keys: ["y"] },
  // Check clashes (Niulang D0118, batch 17 item 2): X, the ✕ a clash is shown with.
  clash: { label: "Assembly: check clashes (where the parts overlap now)", keys: ["x"] },
  // Parameters and the section view (batch 20 item C, Niulang D0164, D0168): = for equations; Shift+S for section
  // (plain S left free for sketching). Listed in docs/batch-20-reports/b20-params-out.md for the merge.
  params: { label: "Part: parameters and equations (wall = 2 mm), configurations, material", keys: ["="] },
  section: { label: "3D view: section view (cut with a plane; X, Y, Z or the picked flat face)", keys: ["shift+s"] },
  // Drawings (Niulang D0174, batch 20 item E): Shift+O (on paper; Shift+D is Draft with faces picked, renumbered at the batch 20 merge): the open part's drawing in its own window.
  drawing: { label: "Part: its drawing (front, top, side, iso views; dimensions; PDF / DXF / SVG)", keys: ["shift+o"] },
  // Exploded views (batch 20 item D, Niulang D0172): Shift+E shows / hides (E for explode; E alone is push/pull on faces).
  exploded: { label: "Assembly: exploded view shown / hidden (made from the parts' places if there's none)", keys: ["shift+e"] },
  explodeBack: { label: "Assembly, exploded: one step back", keys: ["["] },
  explodeOn: { label: "Assembly, exploded: one step on", keys: ["]"] },
  // The review lens (batch 22 item B, Niulang D0194): I for inspect, free in Niulang's table; Shift+I its kin.
  review: { label: "3D view: what did the agent just do (its new and changed faces tinted; again or Esc: off)", keys: ["i"] },
  reviewBefore: { label: "Review: before / after the agent's changes", keys: ["shift+i"] },
  keepProposal: { label: "Keep the proposal", keys: ["ctrl+enter"] },
  dropProposal: { label: "Drop the proposal", keys: ["ctrl+backspace"] },
} as const satisfies ActionTable;
export type NiulangAction = keyof typeof NIULANG_ACTIONS;
export type NiulangKeymap = Record<NiulangAction, string[]>;

/**
 * The draw tool's own keys while drawing (batch 18 item 11, Zhinü D0384), one table for both apps. Ben, 2026-11-28:
 * "also nice if can add context dependent hotkeys to draw tool (both niulang and zhinu, for example u for undo, c for
 * clear)". While draw mode is on (and not typing), these letters are the draw tool's, not the app's (the ink layer
 * takes them first); after Done, each app's own keys are back (Niulang's C is Chamfer again). Ctrl+Z / Ctrl+Y, Esc
 * and D keep working as before (the app tables' undo / redo / cancel / ink). A situation of its own ("drawing"), so it
 * has its own keys and its own rebinding (`keymaps.draw`), and the key strip shows these while drawing.
 */
export const DRAW_ACTIONS = {
  drawUndo: { label: "Drawing: undo the last stroke", keys: ["u"] },
  // R redoes while drawing (batch 23 item 5, D0442; Ben, 2026-12-02: "yes use R for redo while draw mode, remember all
  // qixi hotkeys are context sensitive"). Only in this table: outside Draw mode R is the apps' Rotate as before.
  // Shift+U stays as a second key; Ctrl+Y / Ctrl+Shift+Z are the apps' redo and work here too.
  drawRedo: { label: "Drawing: redo", keys: ["r", "shift+u"] },
  drawClear: { label: "Drawing: clear the windows shown (U brings it back)", keys: ["c"] },
  drawSelect: { label: "Drawing: Select (pick a drawing to move, recolour or delete it)", keys: ["v"] },
  drawPen: { label: "Drawing: Pen", keys: ["p"] },
  drawEraser: { label: "Drawing: Eraser", keys: ["e"] },
  drawShapes: { label: "Drawing: Shapes (again: the next shape)", keys: ["s"] },
  drawText: { label: "Drawing: Text", keys: ["t"] },
  drawColor1: { label: "Drawing: colour 1 (red)", keys: ["1"] },
  drawColor2: { label: "Drawing: colour 2 (blue)", keys: ["2"] },
  drawColor3: { label: "Drawing: colour 3 (green)", keys: ["3"] },
  drawColor4: { label: "Drawing: colour 4 (black)", keys: ["4"] },
  drawDelete: { label: "Drawing: delete the selected drawing", keys: ["delete", "backspace"] },
  drawShowChat: { label: "Drawing: Show the chat", keys: ["enter"] },
  // Qixi Q0035 (batch 36 AA): D is always the global Draw (flat everywhere, also over Niulang's 3D window), whatever
  // window has the focus; while drawing, Shift+D switches between flat and on the part's faces (the 3D window's own
  // Ink). Shift+D outside Draw is still Niulang's Draft (picked faces); nothing to draft while drawing.
  drawFaces: { label: "Drawing: over Niulang's 3D window, on the part's faces / flat (switch)", keys: ["shift+d"] },
} as const satisfies ActionTable;
export type DrawAction = keyof typeof DRAW_ACTIONS;

/** The apps with keys, and their tables. */
/** "layout": Zhinü's own layout editor (D0262), its own table since its letters mean other things than the schematic's. */
/** "draw": the draw tool's keys while drawing, in both apps (Zhinü D0384). */
export const KEYMAP_APPS = ["zhinu", "niulang", "layout", "draw"] as const;
export type KeymapApp = (typeof KEYMAP_APPS)[number];
export const ACTIONS_OF: Record<KeymapApp, ActionTable> = { zhinu: EDIT_ACTIONS, niulang: NIULANG_ACTIONS, layout: LAYOUT_ACTIONS, draw: DRAW_ACTIONS };
export const APP_NAMES: Record<KeymapApp, string> = { zhinu: "Zhinü", niulang: "Niulang", layout: "Zhinü's layout editor", draw: "Drawing (both apps)" };
/** Where an app's defaults come from, in words (the index's Reset button, the agent's reset_hotkeys). */
export const DEFAULTS_OF: Record<KeymapApp, string> = { zhinu: "KiCad's", niulang: "Niulang's", layout: "Zhinü's (KiCad's and KLayout's letters)", draw: "the draw tool's (U undo, R redo, C clear, …)" };

/**
 * Actions an app no longer has: a person's own keys for them are dropped (read as if never set, and left out of the
 * next save), not an error. Niulang's Look and Pick faces went with their modes (Niulang D0127); Find a command and / with `?` (Zhinü D0373, Niulang D0120); Delete faces became Delete selected (Niulang D0138).
 */
export const RETIRED_ACTIONS: Record<KeymapApp, readonly string[]> = { zhinu: ["findCommand"], niulang: ["look", "pick", "findCommand", "command", "deleteFaces"], layout: [], draw: [] };

/** The person's changes to an app's keys (retired actions left out). */
export function overridesOf(prefs: Prefs, app: KeymapApp): Record<string, string[]> {
  const all = (app === "zhinu" ? prefs.keymap : prefs.keymaps?.[app]) ?? {};
  // Only actions the app still has: a change kept for one that went (findCommand, D0373) would fail the next save.
  const table = ACTIONS_OF[app];
  // Before batch 27, Reset wrote every default down (a change for every action). Such a list is recognised by what it
  // holds: at least the table's first actions (older Resets have fewer than today's table), and every entry equal to a
  // default of its time (today's or a former one). Then a former default is Reset's, not the person's pick, so the new
  // default applies (D0486). A list with any key the person chose is left alone: their keys are never overwritten.
  const resetDump = app === "layout" && isLayoutResetDump(all);
  const former = (a: string, keys: readonly string[]) => resetDump && !!LAYOUT_FORMER_DEFAULTS[a] && sameKeys(LAYOUT_FORMER_DEFAULTS[a]!, keys);
  return Object.fromEntries(Object.entries(all).filter(([a, keys]) => a in table && !former(a, keys))) as Record<string, string[]>;
}

/** A layout key list that only an old Reset could have written (see `overridesOf`). */
export function isLayoutResetDump(all: Record<string, readonly string[]>): boolean {
  if (!LAYOUT_FIRST_ACTIONS.every((a) => a in all)) return false;
  const table = LAYOUT_ACTIONS as ActionTable;
  return Object.entries(all).every(([a, keys]) => {
    if (!(a in table)) return true; // an action the app no longer has: dropped anyway
    return sameKeys(table[a]!.keys, keys) || (!!LAYOUT_FORMER_DEFAULTS[a] && sameKeys(LAYOUT_FORMER_DEFAULTS[a]!, keys));
  });
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => normalizeCombo(k) === normalizeCombo(b[i]!));

/** An app's keys as the person has them. */
export function keymapOf(prefs: Prefs, app: KeymapApp): Record<string, string[]> {
  return resolveKeys(ACTIONS_OF[app], overridesOf(prefs, app));
}

/** The prefs patch that saves these overrides for an app (`prefs.set`). */
export function keymapPatch(app: KeymapApp, overrides: Record<string, string[]>): Prefs {
  return app === "zhinu" ? { keymap: overrides } : { keymaps: { [app]: overrides } };
}

/** Rebind one action in an app; a key taken from another action is reported. */
export function rebindApp(prefs: Prefs, app: KeymapApp, action: string, keys: string[]): { patch: Prefs; moved: { action: string; key: string }[] } {
  const table = ACTIONS_OF[app];
  if (!(action in table)) throw new Error(`${APP_NAMES[app]} has no action "${action}"`);
  const r = rebindIn(table, overridesOf(prefs, app), action, keys);
  return { patch: keymapPatch(app, r.overrides as Record<string, string[]>), moved: r.moved };
}

/**
 * An app's keys back to its defaults: no changes kept (since batch 27 e21, D0486; before, Reset wrote every default
 * down as the person's own, so a later change of a default never reached them).
 */
export function defaultsPatch(app: KeymapApp): Prefs {
  return keymapPatch(app, {});
}

/**
 * Checks a `keymaps` patch (the session's prefs.set): known apps other than Zhinü (hers stay in `keymap`),
 * known actions, keys normalised. Each app in the patch replaces that app's changes whole (as `keymap` does
 * for Zhinü: rebinding sends them all); other apps are kept.
 */
export function checkAppKeymaps(patch: unknown, cur: Prefs["keymaps"] = {}): NonNullable<Prefs["keymaps"]> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("keymaps is { <app>: { <action>: [keys] } }");
  const out: NonNullable<Prefs["keymaps"]> = { ...cur };
  for (const [app, map] of Object.entries(patch as Record<string, unknown>)) {
    if (app === "zhinu") throw new Error("Zhinü's keys are in keymap, not keymaps");
    if (!(KEYMAP_APPS as readonly string[]).includes(app)) throw new Error(`No app "${app}" with keys (${KEYMAP_APPS.join(", ")})`);
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error(`keymaps.${app} is { <action>: [keys] }`);
    const table = ACTIONS_OF[app as KeymapApp];
    const clean: Record<string, string[]> = {};
    for (const [action, keys] of Object.entries(map as Record<string, unknown>)) {
      if (RETIRED_ACTIONS[app as KeymapApp].includes(action)) continue; // an older page's save: dropped
      if (!(action in table)) throw new Error(`${APP_NAMES[app as KeymapApp]} has no action "${action}"`);
      if (!Array.isArray(keys) || keys.some((k) => typeof k !== "string")) throw new Error(`keymaps.${app}.${action} is a list of keys`);
      clean[action] = (keys as string[]).map(normalizeCombo);
    }
    out[app] = clean;
  }
  return out;
}
