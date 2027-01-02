/**
 * Editing on the schematic (Phase 2): move, rotate, mirror, delete, wires,
 * labels, placing parts, undo/redo. Every change is a command through the
 * session (D0004), so it's one undo step with the person's name on it.
 *
 * Behaviour follows KiCad 9.0.8 (D0023):
 * - hotkeys: KiCad's defaults (core keymap.ts), changeable per person (D0035);
 *   R rotates counter-clockwise, X mirrors horizontally (SYM_MIRROR_Y),
 *   Y vertically (SYM_MIRROR_X);
 * - 50 mil (1.27 mm) default grid (eeschema_settings.cpp);
 * - wires bend at 90° like SCH_LINE_WIRE_BUS_TOOL::computeBreakPoint (the
 *   first leg follows the dominant direction and keeps its shape), and a wire
 *   ends when clicked on a pin, wire, junction or label
 *   (SCH_SCREEN::IsTerminalPoint), on double-click, or is dropped with Esc;
 * - junction dots are added by the core (junctions.ts);
 * - buses (D0089): B draws a bus like a wire (LAYER_BUS); Z places wire-to-bus
 *   entries, R turns them (sch_actions.cpp placeBusWireEntry); C on a bus
 *   breaks a member out (SCH_LINE_WIRE_BUS_TOOL::UnfoldBus / doUnfoldBus):
 *   pick the member, move the mouse to turn the entry (the size's signs
 *   follow the cursor), click to put the label there and go on drawing the wire.
 */
import { actionEdits, labelTrack, type LabelTrack, onItsTrack, onTrack, labelsForNewWires, dragPreview, clipPoints, dropStub, movingPoints, placingPoints, copyObjects, clipSize, pasteCommands, type Clip, busAt, busMembersOf, isBusName, nearestOnSegment, BUS_ENTRY_SIZE, inside as boxInside, libSymbolBox, paperBox, actionFor, comboOf, type EditAction, type Keymap, type LibSymbol, type NetlistResult, type Point, type Project, pinPoints, reorient, type OrientOp, type Rotation, type SessionClient, type SheetDoc } from "@zhinu/core";
import { libSymbolPrims, type Prim, type Scene, type Theme } from "@zhinu/render";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { drawScene, fieldKey, textBoxes, type View } from "./draw.ts";
import type { LiveLayer, ViewerTool } from "./Viewer.tsx";
import { can } from "./role.ts";
import { undoRedo } from "./undo-note.ts";
import { parsePinKey } from "./pin-marks.ts";
import { GRID, magnet, snap, snapText, TEXT_GRID } from "./magnet.ts";

export { GRID, magnet, snap };


/** A part library cell being placed (D0216): `libraries.place` instead of `symbol.place`, so it gets its fields and binding. */
export interface PlaceCell {
  library: string;
  cell: string;
  package?: string;
  parameters?: Record<string, string>;
  /** The drawing picked in the Library view's Style chips (D0511); absent: the design's or the person's. */
  style?: string;
}
const round4 = (v: number) => Math.round(v * 1e4) / 1e4; // KiCad files use 1e-4 mm
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const add = (a: Point, b: Point) => ({ x: round4(a.x + b.x), y: round4(a.y + b.y) });
/** A drop shown before the server's answer (e15, D0487), for the page object it was made on. */
type Pending = { field?: { name: string; at: Point }; ids: string[]; delta: Point; keepWires: boolean; stubs: [Point, Point][]; doc: SheetDoc | undefined };
/** Under a browser test driver (Playwright): the live layer writes what it drew on the canvas. */
const TESTING = typeof navigator !== "undefined" && navigator.webdriver === true;

export type LabelKind = "local" | "global" | "hierarchical";
/** A name to ask for: a new sub-sheet box (S) or a pin on a selected one (H). */
export type NameRequest = { kind: "sheet"; at: Point; size: Point } | { kind: "sheetPin"; sheet: string; at?: Point | undefined } | { kind: "comment"; on: { id: string; kind: string } } | { kind: "busMember"; at: Point; members: string[] }
  /** Right-click › Name this net… on a wire of an unnamed net (batch 35 n4): a label there. */
  | { kind: "netName"; at: Point; net: string };

export type Mode =
  | { kind: "select" }
  /** Dragging (mouse held) or moving with M (follows the cursor until a click): everything selected. */
  | { kind: "move"; ids: string[]; grab: Point; delta: Point; held: boolean; keepWires: boolean; toggle?: { id: string; kind: string }; /** A label alone: the wires it slides along (D0584); no lines: it stays. */ track?: LabelTrack; stuck?: boolean; /** Where the parts and labels were when picked up (D0524). */ from: Record<string, Point> }
  /** One text of a part, dragged on its own (D0584): `grab` is where it was pressed, `delta` how far its anchor goes. */
  | { kind: "field"; id: string; name: string; grab: Point; delta: Point }
  /** Placing copied things (paste / duplicate): they follow the cursor until a click. */
  | { kind: "paste"; clip: Clip; cursor?: Point }
  /** Q: click pins to toggle no-connect flags. */
  | { kind: "noconnect"; cursor?: Point }
  /**
   * Drawing wires. `once`: started by pressing on an unconnected pin or wire
   * end (KiCad's auto-start), back to selecting after one wire. `held`: the
   * press is still down, so releasing after a drag finishes the wire (touch).
   */
  | { kind: "wire"; pts: Point[]; cursor?: Point; lastMid?: Point; once?: boolean; held?: boolean; bus?: boolean }
  /** Z: wire-to-bus entries, placed by clicking (on a bus); `size` is the direction (R turns it). */
  | { kind: "busEntry"; size: Point; cursor?: Point }
  /** C: one member out of a bus; the entry sits at `origin` and turns toward the cursor until the click. */
  | { kind: "unfold"; member: string; origin: Point; cursor?: Point }
  | { kind: "label"; text: string; labelKind: LabelKind; cursor?: Point }
  /** S: a sub-sheet box, from one corner to the other. */
  | { kind: "sheet"; a?: Point; cursor?: Point }
  | { kind: "place"; lib: LibSymbol; kicad?: string; rotation: Rotation; mirror: "x" | "y" | null; cursor?: Point; cell?: PlaceCell };

let clipboard: Clip | undefined;

/** KiCad's 90° break point: keep the first leg's direction once it has one, else follow the larger movement. */
function bend(start: Point, to: Point, lastMid?: Point): Point {
  const dx = to.x - start.x, dy = to.y - start.y;
  let horizontal: boolean;
  if (lastMid && !same(lastMid, start)) horizontal = lastMid.y === start.y;
  else horizontal = !(Math.abs(dx) < Math.abs(dy));
  return horizontal ? { x: to.x, y: start.y } : { x: start.x, y: to.y };
}

function onWire(p: Point, a: Point, b: Point): boolean {
  if (same(p, a) || same(p, b)) return true;
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  return dot >= 0 && dot <= (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
}

/** Where a wire being drawn stops by itself (KiCad SCH_SCREEN::IsTerminalPoint, wire layer; bus layer for buses). */
function isTerminal(doc: SheetDoc, p: Point, bus = false): boolean {
  if (bus)
    return (
      doc.buses.some((w) => onWire(p, w.a, w.b)) ||
      doc.junctions.some((q) => same(q, p)) ||
      doc.labels.some((l) => isBusName(l.text) && same(l.at, p)) ||
      doc.sheets.some((s) => s.pins.some((q) => isBusName(q.name) && same(q.at, p)))
    );
  return (
    pinPoints(doc).some((q) => same(q, p)) ||
    doc.junctions.some((q) => same(q, p)) ||
    doc.wires.some((w) => onWire(p, w.a, w.b)) ||
    doc.labels.some((l) => same(l.at, p))
  );
}

/** The point of a box nearest to `p`. */
const within = (p: Point, b: { min: Point; max: Point }): Point => ({ x: Math.min(Math.max(p.x, b.min.x), b.max.x), y: Math.min(Math.max(p.y, b.min.y), b.max.y) });

/**
 * An unconnected pin end or wire end at p, where pressing starts a wire
 * (sch_selection_tool.cpp SCH_SELECTION_TOOL::autostartEvent with
 * IsPointClickableAnchor: a dangling connection point).
 */
function danglingEnd(doc: SheetDoc, p: Point): boolean {
  const pins = pinPoints(doc).filter((q) => same(q, p)).length;
  const ends = doc.wires.filter((w) => same(w.a, p) || same(w.b, p)).length;
  const through = doc.wires.some((w) => !same(w.a, p) && !same(w.b, p) && onWire(p, w.a, w.b));
  const labels = doc.labels.some((l) => same(l.at, p)) || doc.junctions.some((q) => same(q, p));
  if (through || labels) return false;
  return (pins === 1 && ends === 0) || (pins === 0 && ends === 1);
}

/** The entry's size for a cursor: its signs follow where the cursor is from the bus point (doUnfoldBus's flipX/flipY). */
const unfoldSize = (origin: Point, cursor?: Point): Point => ({ x: cursor && cursor.x < origin.x ? -BUS_ENTRY_SIZE : BUS_ENTRY_SIZE, y: cursor && cursor.y < origin.y ? -BUS_ENTRY_SIZE : BUS_ENTRY_SIZE });

function translate(prims: Prim[], d: Point): Prim[] {
  const t = (p: Point) => ({ x: p.x + d.x, y: p.y + d.y });
  return prims.map((p) => {
    switch (p.t) {
      case "line":
      case "bezier":
        return { ...p, pts: p.pts.map(t) } as Prim;
      case "circle":
      case "arc":
        return { ...p, c: t(p.c) } as Prim;
      case "text":
        return { ...p, at: t(p.at) } as Prim;
    }
  });
}

interface Options {
  project?: Project;
  scene?: Scene;
  netlist?: NetlistResult;
  client?: SessionClient;
  live: boolean;
  /** The one selected item (if exactly one). */
  selected?: { id: string; kind: string };
  /** Everything selected. */
  selection: { id: string; kind: string }[];
  select(next: { id: string; kind: string } | undefined): void;
  /** Ctrl+click on a part: add it to the selection or take it out (the click a Ctrl+press that didn't move turns into, D0457). */
  toggle?(item: { id: string; kind: string }): void;
  /** Bounding box of an object (sheet mm), for turning a group about its centre. */
  boxOf(id: string): { min: Point; max: Point } | undefined;
  theme: Theme;
  ghostColor: string;
  /** Keep everything on the paper (the person's page preference, D0037). */
  bounded: boolean;
  /** Current zoom (screen pixels per mm), for snapping distances. */
  pxPerMm: number;
  /** Show a message to the person (errors). */
  notify(text: string): void;
  /** Open the value editor (V). */
  editValue(): void;
  /** Open the part chooser (A). */
  choosePart(): void;
  /** Ask for a label name (L / Ctrl+L). */
  askLabel(kind: LabelKind): void;
  /** Ask a name for a new sub-sheet box or for a pin on one, then add it. */
  askName(req: NameRequest): void;
  /** Show the parent sheet (Alt+Backspace). */
  leaveSheet(): void;
  /** The person's hotkeys. */
  keymap: Keymap;
  /** Show the hotkey list (?). */
  help(): void;
  newDesign(): void;
  exportKicad(): void;
  /** Electrical rules check on/off. */
  erc(): void;
  /** Download the bill of materials. */
  bom(): void;
  /** Bring back changes made in KiCad. */
  reimportKicad(): void;
  /** Say in the chat what waits for a person (/review, D0137). */
  review(): void;
  /** Open the import / export wizard for other tools. */
  interop(which: "import" | "export"): void;
  decideProposals(decision: "accepted" | "rejected"): void;
  fit(): void;
  /** Ink mode on/off (D0074). */
  ink?(): void;
  /** Open Find (D0082). */
  find?(): void;
  /** Repaint the viewer's live layer (a drag's pointer move, e15, D0487) without a React render. */
  redraw?(): void;
  /** Explode or collapse the sub-sheet box at `at` (sheet mm) or the selected one (D0187). */
  explodeSheet?(at?: Point): void;
  /** Light the net under the pointer, or start clicking nets (D0586). */
  highlightNet?(): void;
  /** The window is view only (batch 28 e3, D0488). */
  viewOnly?: boolean;
  /** Other people are on this cell (D0524): a drop says where its parts were picked up. */
  shared?: boolean;
}

export function useEditor(o: Options) {
  const [mode, setModeState] = useState<Mode>({ kind: "select" });
  /**
   * The newest mode, ahead of React's render: a key and the click right after it
   * (or two quick clicks) see each other's change even when the page is too busy
   * to render in between. Tool handlers read it at the moment of the event.
   */
  const modeRef = useRef<Mode>(mode);
  /** The drop waiting for the server, ahead of React's render (the press handlers read it). */
  const pendingRef = useRef<Pending | undefined>(undefined);
  const setMode = useCallback((next: Mode | ((m: Mode) => Mode)) => {
    modeRef.current = typeof next === "function" ? next(modeRef.current) : next;
    setModeState(modeRef.current);
  }, []);
  const doc = o.project && o.scene ? o.project.sheets[o.scene.file] : undefined;
  // View only (batch 28 e3, D0488) is the window's guard against slips, not a permission.
  const canEdit = !o.viewOnly && o.live && !!o.client && !!doc && can(o.client, "edit_design"); // roles (D0069)

  const dispatch = useCallback(
    async (commands: unknown[], why?: string) => {
      if (!o.client || !commands.length) return undefined;
      try {
        return await o.client.call("dispatch", { commands: commands as never, ...(why ? { why } : {}) });
      } catch (e) {
        o.notify((e as Error).message);
        return undefined;
      }
    },
    [o.client, o.notify],
  );

  const movable = (kind: string) => kind === "symbol" || kind === "label" || kind === "wire" || kind === "bus" || kind === "busEntry";
  /** Where the pointer last was over the schematic (for C, which works where the cursor is, like KiCad). */
  const lastCursor = useRef<Point | undefined>(undefined);
  /** What the pointer is over, with no button down: R / X / Y / M / G act on it when nothing is selected (KiCad's hover rule). */
  const lastHover = useRef<{ id: string; kind: string } | undefined>(undefined);

  /** On a bounded page, refuse (and say why) anything that would end up off the paper. */
  const offPage = (box: { min: Point; max: Point }): boolean => {
    if (!o.bounded || !doc || boxInside(box, paperBox(doc))) return false;
    o.notify("That would be off the page. Your page is set to bounded (press ? or ask the chat to switch to an infinite page).");
    return true;
  };
  const pointBox = (p: Point) => ({ min: p, max: p });
  /** A point on the nearest bus (within snapping distance), else on the grid. */
  const onBus = (p: Point): Point => {
    if (!doc) return snap(p);
    const i = busAt(doc, p, Math.max(GRID, 8 / o.pxPerMm));
    if (i === undefined) return magnet(doc, p, o.pxPerMm, { buses: true });
    const b = doc.buses[i]!;
    // Horizontal and vertical buses keep the point on the grid along them (KiCad: "on the selection grid").
    const g = snap(p);
    const q = b.a.x === b.b.x ? { x: b.a.x, y: g.y } : b.a.y === b.b.y ? { x: g.x, y: b.a.y } : nearestOnSegment(p, b.a, b.b);
    return nearestOnSegment(q, b.a, b.b);
  };

  /** Where the parts and labels of a move are now (D0524). */
  const pickedUp = (ids: string[]): Record<string, Point> => {
    const want = new Set(ids);
    return Object.fromEntries([...(doc?.symbols ?? []), ...(doc?.labels ?? [])].flatMap((x) => (x.uuid && want.has(x.uuid) ? [[x.uuid, { x: x.at.x, y: x.at.y }]] : [])));
  };
  /**
   * Someone else moved them since they were picked up (D0524): how far back they go, so they are drawn and dropped
   * where this person has them. `mixed`: not all the same way, so only the server's answer shows the result.
   */
  const movedMeanwhile = (m: Extract<Mode, { kind: "move" }>): { back: Point; mixed: boolean } => {
    const now = o.shared ? pickedUp(m.ids) : {};
    const backs = Object.entries(now).flatMap(([id, at]) => (m.from[id] ? [{ x: m.from[id].x - at.x, y: m.from[id].y - at.y }] : []));
    const back = backs[0] ?? { x: 0, y: 0 };
    return { back, mixed: backs.some((b) => !same(b, back)) };
  };

  /** Where a part's text is now, as the page has it. */
  const textAt = (id: string, name: string): Point | undefined => doc?.symbols.find((s) => s.uuid === id)?.fieldStyles[name]?.at;
  const finishField = async (m: Extract<Mode, { kind: "field" }>) => {
    setMode({ kind: "select" });
    const was = textAt(m.id, m.name);
    if (!was || same(m.delta, { x: 0, y: 0 })) return;
    const at = add(was, m.delta);
    if (offPage(pointBox(at))) return;
    const mine: Pending = { ids: [m.id], delta: { x: 0, y: 0 }, keepWires: false, stubs: [], doc, field: { name: m.name, at } };
    pendingRef.current = mine;
    setPending(mine);
    if (await dispatch([{ type: "symbol.moveField", args: { uuid: m.id, name: m.name, at, partAt: doc!.symbols.find((s) => s.uuid === m.id)!.at } }])) return;
    if (pendingRef.current === mine) pendingRef.current = undefined;
    setPending((p) => (p === mine ? undefined : p));
  };
  /** A drag with the wires following; a label by itself slides along its wire instead, so it never leaves its net (D0584). */
  const dragOf = (ids: string[]): { keepWires: boolean; track?: LabelTrack } => {
    const track = doc && ids.length === 1 ? labelTrack(doc, ids[0]!) : undefined;
    return track ? { keepWires: false, track } : { keepWires: true };
  };

  const finishMove = async (m: Extract<Mode, { kind: "move" }>) => {
    setMode({ kind: "select" });
    if (same(m.delta, { x: 0, y: 0 })) {
      // A Ctrl+click on a part (pressed, not moved): toggles it in the selection, as before D0457.
      if (m.toggle) o.toggle?.(m.toggle);
      if (m.stuck) o.notify("This label names its net right here, where it sits on a pin or joins two wires. Ctrl+drag takes it off.");
      return;
    }
    // A connection point landing straight on a bare pin end: the drop goes one stub further, with a wire (D0359).
    const { back, mixed } = movedMeanwhile(m);
    let delta = add(m.delta, back);
    // A label on its wire: the page may have changed while it was held, so the spot is checked on the wires as they are now.
    const from = m.track && m.from[m.ids[0]!];
    if (from && doc) {
      const now = labelTrack(doc, m.ids[0]!), to = add(from, m.delta);
      if (!now || !onItsTrack(now, to)) return o.notify("The wire this label was on has changed meanwhile, so the label stays where it is.");
    }
    const stubs: { type: string; args: Record<string, unknown> }[] = [];
    if (doc && o.scene && !mixed && !m.track) {
      const ids = new Set(m.ids);
      const s = dropStub(doc, movingPoints(doc, ids, delta, m.keepWires), { except: ids });
      if (s) {
        delta = add(delta, s.delta);
        for (const [a, b] of s.wires) stubs.push({ type: "wire.add", args: { sheet: o.scene.file, a, b } });
      }
    }
    for (const id of m.ids) {
      const b = o.boxOf(id);
      if (b && offPage({ min: add(b.min, delta), max: add(b.max, delta) })) return;
    }
    // Optimistic (e15, D0487): the page shows the result now, drawn by the same rule the server applies; the
    // server's answer replaces it, and an error takes it back (dispatch says why).
    const mine = { ids: m.ids, delta, keepWires: m.keepWires, stubs: stubs.map((c) => [c.args["a"], c.args["b"]] as [Point, Point]), doc };
    if (!mixed) {
      pendingRef.current = mine;
      setPending(mine);
    }
    // With others here the delta counts from where the parts were picked up, whatever happened to them since.
    const args = o.shared ? { uuids: m.ids, delta: { x: delta.x - back.x, y: delta.y - back.y }, from: m.from } : { uuids: m.ids, delta };
    const r = await dispatch([{ type: m.keepWires ? "objects.drag" : "objects.move", args }, ...stubs]);
    if (!r) {
      if (pendingRef.current === mine) pendingRef.current = undefined;
      setPending((p) => (p === mine ? undefined : p));
    }
  };
  /** A press on a part whose drop is still waiting for the server (shown moved, hit-tested where it was): ignored. */
  const onPending = (p: Point, hit: { id: string } | undefined): boolean => {
    const w = pendingRef.current;
    if (!w || w.doc !== doc) return false;
    if (hit && w.ids.includes(hit.id)) return true;
    return w.ids.some((id) => {
      const b = o.boxOf(id);
      return !!b && p.x >= b.min.x + w.delta.x && p.x <= b.max.x + w.delta.x && p.y >= b.min.y + w.delta.y && p.y <= b.max.y + w.delta.y;
    });
  };
  /** Stub wires (D0359) for something about to be dropped at its points, and the shift to apply. */
  const stubFor = (pts: Point[] | ReturnType<typeof placingPoints>) => {
    if (!doc || !o.scene) return undefined;
    const s = dropStub(doc, pts.map((p) => ("at" in p ? p : { at: p })));
    if (!s) return undefined;
    const sheet = o.scene.file;
    return { delta: s.delta, dir: s.dir, wires: s.wires.map(([a, b]) => ({ type: "wire.add", args: { sheet, a, b } })) };
  };

  const finishWire = async (pts: Point[], once = false, bus = false) => {
    setMode(once ? { kind: "select" } : { kind: "wire", pts: [], ...(bus ? { bus } : {}) });
    if (!o.scene) return;
    const sheet = o.scene.file;
    const segs: { a: Point; b: Point }[] = [];
    for (let i = 1; i < pts.length; i++) if (!same(pts[i - 1]!, pts[i]!)) segs.push({ a: pts[i - 1]!, b: pts[i]! });
    const cmds: unknown[] = segs.map((s) => ({ type: bus ? "bus.add" : "wire.add", args: { sheet, ...s } }));
    // A new line between connector pins gets its bus label written (D0508, batch 32 review fix 5), so its nets keep
    // their names when parts are renamed or annotated.
    if (!bus && doc) for (const l of labelsForNewWires(doc, segs)) cmds.push({ type: "label.add", args: { sheet, kind: "local", text: l.text, at: l.at } });
    await dispatch(cmds);
  };

  /** Click in wire mode: start, or add a bend + corner; stop on a terminal point. */
  const wireClick = (p: Point, m: Extract<Mode, { kind: "wire" }>) => {
    if (!doc || offPage(pointBox(p))) return;
    if (!m.pts.length) {
      setMode({ kind: "wire", pts: [p], cursor: p, ...(m.bus ? { bus: true } : {}) });
      return;
    }
    const last = m.pts.at(-1)!;
    if (same(last, p)) return;
    const mid = bend(last, p, m.lastMid);
    const pts = [...m.pts, ...(same(mid, last) || same(mid, p) ? [] : [mid]), p];
    if (isTerminal(doc, p, m.bus)) void finishWire(pts, m.once, m.bus);
    else setMode({ kind: "wire", pts, cursor: p, ...(m.once ? { once: true } : {}), ...(m.bus ? { bus: true } : {}) });
  };

  /** The tool for a mode; handlers use `mode` as given (see liveTool below). */
  const buildTool = (mode: Mode): ViewerTool | undefined => {
    if (!canEdit) return undefined;
    switch (mode.kind) {
      case "select":
        return {
          move: (p, hover) => {
            lastCursor.current = p;
            lastHover.current = hover;
          },
          // Press on something selected: drag the whole selection. On something else: select it and drag it.
          down: (p, hit, mods) => {
            // A drop still on its way (e15, D0487): its parts are drawn moved but the page under them is the old one.
            if (onPending(p, hit)) return true;
            // Ctrl+drag starting on a part (Ctrl alone): Move, the wires stay (batch 25 c10, D0457, amending D0329; Ben:
            // "can we have ctrl+drag for move (wires dont follow) and just left click drag to be drag?"; Virtuoso's
            // Ctrl+drag = Move, Altium's Ctrl+drag moves without wires). Not KiCad's: there a Ctrl-drag is a selection box
            // (sch_selection_tool.cpp SCH_SELECTION_TOOL::Main). A Ctrl+click that doesn't move still toggles the part.
            if (mods?.ctrl && !mods.shift && hit && movable(hit.kind)) {
              const inSel = o.selection.some((x) => x.id === hit.id);
              const ids = inSel ? o.selection.filter((x) => movable(x.kind)).map((x) => x.id) : [hit.id];
              setMode({ kind: "move", from: pickedUp(ids), ids, grab: p, delta: { x: 0, y: 0 }, held: true, keepWires: false, toggle: { id: hit.id, kind: hit.kind } });
              return true;
            }
            // Shift / Ctrl+Shift held, or Ctrl from empty space: the drag is a selection box that adds, toggles or takes
            // away, Shift even when it starts on a part (KiCad 9.0.8 sch_selection_tool.cpp SCH_SELECTION_TOOL::Main: a
            // left-drag with a modifier runs selectMultiple()), D0329.
            if (mods?.shift || mods?.ctrl) return false;
            // A finger (D0050): it pans, wherever it lands, so looking around never edits. Only what was tapped first
            // moves, its wires with it; one of its pins counts as the part.
            if (mods?.touch) {
              const near = 12 / o.pxPerMm;
              const held = [...new Set(o.selection.flatMap((x) => (x.kind === "pin" ? parsePinKey(x.id)?.id ?? [] : movable(x.kind) ? x.id : [])))];
              const on = held.some((id) => {
                const b = o.boxOf(id);
                return !!b && p.x >= b.min.x - near && p.x <= b.max.x + near && p.y >= b.min.y - near && p.y <= b.max.y + near;
              });
              // A text of the part that was tapped: the text alone.
              if (hit?.field && held.length === 1 && held[0] === hit.id) return setMode({ kind: "field", id: hit.id, name: hit.field, grab: p, delta: { x: 0, y: 0 } }), true;
              if (!on) return false;
              setMode({ kind: "move", from: pickedUp(held), ids: held, grab: p, delta: { x: 0, y: 0 }, held: true, ...dragOf(held) });
              return true;
            }
            // On a part's text: the text alone (D0584), unless the part is part of a bigger selection, which moves whole.
            const end = doc && hit?.field ? magnet(doc, p, o.pxPerMm) : undefined;
            const onEnd = !!end && Math.hypot(end.x - p.x, end.y - p.y) < 0.6 && danglingEnd(doc!, end);
            if (hit?.field && !onEnd && !(o.selection.length > 1 && o.selection.some((x) => x.id === hit.id))) {
              if (!o.selection.some((x) => x.id === hit.id)) o.select({ id: hit.id, kind: hit.kind });
              setMode({ kind: "field", id: hit.id, name: hit.field, grab: p, delta: { x: 0, y: 0 } });
              return true;
            }
            // On an unconnected pin or wire end: start a wire there (KiCad's auto-start); drag and release to draw it in one go.
            const q = doc ? magnet(doc, p, o.pxPerMm) : p;
            if (canEdit && doc && danglingEnd(doc, q) && Math.hypot(q.x - p.x, q.y - p.y) < 1.5) {
              setMode({ kind: "wire", pts: [q], cursor: q, once: true, held: true });
              return true;
            }
            if (!hit || !movable(hit.kind)) return false;
            const inSel = o.selection.some((x) => x.id === hit.id);
            if (!inSel) o.select({ id: hit.id, kind: hit.kind });
            const ids = inSel ? o.selection.filter((x) => movable(x.kind)).map((x) => x.id) : [hit.id];
            // KiCad's default (eeschema_settings.cpp input.drag_is_move = false): a mouse drag keeps wires attached.
            setMode({ kind: "move", from: pickedUp(ids), ids, grab: p, delta: { x: 0, y: 0 }, held: true, ...dragOf(ids) });
            return true;
          },
        };
      case "field":
        return {
          cursor: "move",
          move: (p) => {
            const m = modeRef.current;
            if (m.kind !== "field") return;
            const was = textAt(m.id, m.name), by = { x: p.x - m.grab.x, y: p.y - m.grab.y };
            if (!was) return;
            // Nothing moves until the pointer clearly has, or a click would pull a text onto the grid.
            const still = same(m.delta, { x: 0, y: 0 }) && Math.hypot(by.x, by.y) < Math.max(TEXT_GRID / 2, 4 / o.pxPerMm);
            const to = snapText(add(was, by)), delta = still ? m.delta : { x: round4(to.x - was.x), y: round4(to.y - was.y) };
            if (same(delta, m.delta)) return;
            modeRef.current = { ...m, delta };
            if (o.redraw) o.redraw();
            else setModeState(modeRef.current);
          },
          up: () => void finishField(mode),
        };
      case "move":
        return {
          cursor: "move",
          // Each move only updates the newest mode and repaints the live layer (e15, D0487): no React render per move.
          move: (p) => {
            const m = modeRef.current;
            if (m.kind !== "move") return;
            const from = m.track && m.from[m.ids[0]!];
            const by = { x: p.x - m.grab.x, y: p.y - m.grab.y };
            const to = from && onTrack(m.track!, from, add(from, by), GRID);
            const delta = to ? { x: round4(to.x - from.x), y: round4(to.y - from.y) } : snap(by);
            const stuck = !!m.track && !m.track.lines.length && !same(snap(by), { x: 0, y: 0 });
            if (same(delta, m.delta) && stuck === !!m.stuck) return;
            modeRef.current = { ...m, delta, stuck };
            if (o.redraw) o.redraw();
            else setModeState(modeRef.current);
          },
          up: () => {
            if (mode.held) void finishMove(mode);
          },
          tap: () => {
            if (!mode.held) void finishMove(mode);
            return true;
          },
        };
      case "wire":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => {
            if (m.kind !== "wire") return m;
            const cursor = magnet(doc, p, o.pxPerMm, { buses: !!m.bus });
            const last = m.pts.at(-1);
            return { ...m, cursor, ...(last ? { lastMid: bend(last, cursor, m.lastMid) } : {}) };
          }),
          up: (p) => {
            if (!mode.held) return;
            const end = magnet(doc, p, o.pxPerMm, { buses: !!mode.bus });
            const start = mode.pts[0];
            // A tap on a pin end with Select on (the wire only auto-started there): no wire, the click picks the pin
            // (batch 18 item 10, D0385: pins are click targets; wires start from a pin end with the wire tool, or by
            // dragging from an unconnected one). With the wire tool, a tap carries on click by click.
            if ((!start || same(start, end)) && mode.once && mode.pts.length === 1) return setMode({ kind: "select" });
            if (!start || same(start, end)) return setMode({ ...mode, held: false }); // a tap: carry on click by click
            const mid = bend(start, end, mode.lastMid);
            void finishWire([start, ...(same(mid, start) || same(mid, end) ? [] : [mid]), end], mode.once, mode.bus);
          },
          tap: (p) => {
            wireClick(magnet(doc, p, o.pxPerMm, { buses: !!mode.bus }), mode);
            return true;
          },
          doubleTap: () => {
            if (mode.pts.length > 1) void finishWire(mode.pts, false, mode.bus);
            return true;
          },
        };
      case "busEntry":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "busEntry" ? { ...m, cursor: onBus(p) } : m)),
          tap: (p) => {
            const at = onBus(p);
            if (o.scene && !offPage(pointBox(at))) void dispatch([{ type: "busEntry.add", args: { sheet: o.scene.file, at, size: mode.size } }]);
            return true; // stay in the tool, like KiCad
          },
        };
      case "unfold":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "unfold" ? { ...m, cursor: magnet(doc, p, o.pxPerMm) } : m)),
          tap: (p) => {
            if (!o.scene || !doc) return true;
            const click = magnet(doc, p, o.pxPerMm);
            const size = unfoldSize(mode.origin, click);
            const end = add(mode.origin, size);
            // The first click puts the label there; the wire from the entry bends to it and drawing goes on from it.
            const mid = bend(end, click);
            const wire = same(end, click) ? [] : [...(same(mid, end) || same(mid, click) ? [] : [mid]), click];
            setMode(isTerminal(doc, click) || !wire.length ? { kind: "select" } : { kind: "wire", pts: [click], cursor: click, once: true });
            void dispatch([{ type: "bus.unfold", args: { sheet: o.scene.file, at: mode.origin, member: mode.member, size, wire, labelAt: click } }], `broke ${mode.member} out of the bus`);
            return true;
          },
        };
      case "label":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "label" ? { ...m, cursor: magnet(doc, p, o.pxPerMm, { labels: false, buses: isBusName(m.text) }) } : m)),
          tap: (p) => {
            let at = magnet(doc, p, o.pxPerMm, { labels: false, buses: isBusName(mode.text) });
            if (!o.scene || offPage(pointBox(at))) return true;
            setMode({ kind: "select" });
            // On a bare pin end: out along the pin on a short wire, pointing away from the part (D0359).
            const st = isBusName(mode.text) ? undefined : stubFor([at]);
            if (st) at = add(at, st.delta);
            void dispatch([...(st?.wires ?? []), { type: "label.add", args: { sheet: o.scene.file, kind: mode.labelKind, text: mode.text, at, ...(st ? { angle: st.dir } : {}) } }]).then((r) => {
              const id = r?.created.at(-1); // the label comes after its stub wire
              if (id) o.select({ id, kind: "label" });
            });
            return true;
          },
        };
      case "sheet":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "sheet" ? { ...m, cursor: snap(p) } : m)),
          tap: (p) => {
            const q = snap(p);
            if (!mode.a) return setMode({ kind: "sheet", a: q, cursor: q }), true;
            const min = { x: Math.min(mode.a.x, q.x), y: Math.min(mode.a.y, q.y) };
            const size = { x: Math.abs(q.x - mode.a.x), y: Math.abs(q.y - mode.a.y) };
            if (size.x < 2.54 || size.y < 2.54) return o.notify("Drag out a bigger box: click one corner, then the opposite one."), true;
            if (offPage({ min, max: q })) return true;
            setMode({ kind: "select" });
            o.askName({ kind: "sheet", at: min, size });
            return true;
          },
        };
      case "noconnect":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "noconnect" ? { ...m, cursor: magnet(doc, p, o.pxPerMm) } : m)),
          tap: (p) => {
            if (o.scene) void dispatch([{ type: "noconnect.toggle", args: { sheet: o.scene.file, at: magnet(doc, p, o.pxPerMm) } }]);
            return true; // stay in the tool, like KiCad
          },
        };
      case "paste":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "paste" ? { ...m, cursor: snap(p) } : m)),
          tap: (p) => {
            if (!o.scene) return true;
            let at = snap(p);
            setMode({ kind: "select" });
            const st = stubFor(clipPoints(mode.clip, at));
            if (st) at = add(at, st.delta);
            const cmds = [...pasteCommands(mode.clip, o.scene.file, at), ...(st?.wires ?? [])];
            void dispatch(cmds, "pasted");
            return true;
          },
        };
      case "place":
        return {
          cursor: "crosshair",
          move: (p) => setMode((m) => (m.kind === "place" ? { ...m, cursor: snap(p) } : m)),
          tap: (p) => {
            // A pin landing straight on a bare pin end: placed one stub out, with a wire (D0359).
            const st = stubFor(placingPoints(mode.lib, snap(p), mode.rotation, mode.mirror));
            const at = st ? add(snap(p), st.delta) : snap(p);
            if (!o.scene || offPage(libSymbolBox(mode.lib, at, mode.rotation, mode.mirror))) return true;
            setMode({ kind: "select" });
            // A library cell (D0216): placed with its fields and binding in one command, through the session.
            if (mode.cell && o.client) {
              const c = mode.cell;
              void o.client.call("libraries.place", { sheet: o.scene.file, library: c.library, cell: c.cell, ...(c.package ? { package: c.package } : {}), ...(c.parameters ? { parameters: c.parameters } : {}), ...(c.style ? { style: c.style } : {}), at, rotation: mode.rotation, ...(st ? { wires: st.wires.map((w) => w.args as { a: Point; b: Point }) } : {}), why: `placed ${c.library}:${c.cell} from the library view` }).then(
                (r) => {
                  // The stub wires (D0359) came in the same command, so one Ctrl+Z takes both.
                  if (r.uuid) o.select({ id: r.uuid, kind: "symbol" });
                },
                (e: Error) => o.notify(e.message),
              );
              return true;
            }
            void dispatch(
              [{ type: "symbol.place", args: { sheet: o.scene.file, libSymbol: mode.lib, ...(mode.kicad ? { kicad: mode.kicad } : {}), at, rotation: mode.rotation, mirror: mode.mirror } }, ...(st?.wires ?? [])],
              `placed ${mode.lib.libId}`,
            ).then((r) => {
              if (r?.created[0]) o.select({ id: r.created[0], kind: "symbol" });
            });
            return true;
          },
        };
    }
  };
  /** A held move or wire ended by a second finger or by the browser: back as it was, nothing sent. */
  const letGo = () => {
    const m = modeRef.current;
    if (m.kind === "field" || ((m.kind === "move" || m.kind === "wire") && m.held)) setMode({ kind: "select" });
  };
  const latestBuild = useRef(buildTool);
  latestBuild.current = buildTool;
  /** Handlers built at event time from the newest mode and props, so a click never acts on a mode that hasn't rendered yet. */
  const tool: ViewerTool | undefined = useMemo(() => {
    const shown = buildTool(mode);
    if (!shown) return undefined;
    const live = <K extends "down" | "move" | "up" | "tap" | "doubleTap">(k: K) =>
      ((...args: unknown[]) => (latestBuild.current(modeRef.current)?.[k] as ((...a: unknown[]) => unknown) | undefined)?.(...args)) as NonNullable<ViewerTool[K]>;
    return { ...(shown.cursor ? { cursor: shown.cursor } : {}), down: live("down"), move: live("move"), up: live("up"), tap: live("tap"), doubleTap: live("doubleTap"), cancel: letGo };
  }, [canEdit, mode, o.selected?.id, doc, o.scene, dispatch]);

  /** A drop shown before the server's answer (e15, D0487): cleared when the page changes, or rolled back on an error. */
  // Tied to this page's object (not the scene, which changes with any edit to the cell): the server's answer
  // replaces this page, an edit elsewhere doesn't.
  const [pending, setPending] = useState<Pending>();
  useEffect(() => {
    if (pending && doc !== pending.doc) setPending(undefined);
    if (pendingRef.current && pendingRef.current.doc !== doc) pendingRef.current = undefined;
  }, [doc, pending]);
  useEffect(() => {
    if (!pending) return;
    // The server always answers (or the dispatch fails); this only guards against a lost answer.
    const t = setTimeout(() => {
      if (pendingRef.current === pending) pendingRef.current = undefined;
      setPending((p) => (p === pending ? undefined : p));
    }, 15_000);
    return () => clearTimeout(t);
  }, [pending]);

  /**
   * The drag's live layer (e15, D0487): the moving parts drawn where the pointer has them, the wires that
   * follow from core's dragPreview (the rule objects.drag applies), over a cached image of the rest. Made
   * once per press; each pointer move only repaints it. After the drop it shows the result until the
   * server's answer arrives.
   */
  const live: LiveLayer | undefined = useMemo(() => {
    // The render that brings the server's answer still has `pending` (the effect clears it after): not drawn then,
    // or the moved page would be shifted again.
    const shown = pending && pending.doc === doc ? pending : undefined;
    const text = mode.kind === "field" ? { id: mode.id, name: mode.name } : shown?.field && mode.kind !== "move" ? { id: shown.ids[0]!, name: shown.field.name } : undefined;
    if (text && o.scene && doc) {
      // One text of a part: where the pointer has it, with a thin line to its part so one sees whose it is.
      const scene = o.scene, was = textAt(text.id, text.name), dragged = mode.kind === "field";
      const prim = scene.prims.find((p) => p.ref?.id === text.id && p.ref.field === text.name && !p.inner);
      if (!was || prim?.t !== "text") return undefined;
      const body = o.boxOf(text.id);
      return {
        hidden: new Set([fieldKey(text.id, text.name)]),
        settled: !dragged,
        draw(ctx, v) {
          const m = modeRef.current;
          const d = dragged ? (m.kind === "field" ? m.delta : { x: 0, y: 0 }) : { x: shown!.field!.at.x - was.x, y: shown!.field!.at.y - was.y };
          const at = { x: prim.at.x + d.x, y: prim.at.y + d.y };
          const words = textBoxes({ ...scene, prims: [{ ...prim, at }] })[0]?.box;
          if (dragged && body && words) {
            // From the edge of the words to the nearest edge of the part, so the line doesn't strike them through.
            const mid = { x: (words.min.x + words.max.x) / 2, y: (words.min.y + words.max.y) / 2 };
            const to = within(mid, body), from = within(to, words);
            ctx.save();
            ctx.strokeStyle = o.ghostColor;
            ctx.lineWidth = 1;
            ctx.globalAlpha = 0.7;
            ctx.beginPath();
            ctx.moveTo(from.x * v.scale + v.ox, from.y * v.scale + v.oy);
            ctx.lineTo(to.x * v.scale + v.ox, to.y * v.scale + v.oy);
            ctx.stroke();
            ctx.restore();
          }
          drawScene(ctx, { ...scene, prims: [{ ...prim, at, ref: { kind: "symbol", id: "drag" } }] }, v, o.theme, dragged ? { ids: new Set(["drag"]), color: o.ghostColor } : undefined);
          if (TESTING) ctx.canvas.dataset.dragText = JSON.stringify({ name: text.name, at: add(was, d) });
        },
      };
    }
    const what = mode.kind === "move" ? mode : shown;
    if (!what || !o.scene || !doc) return undefined;
    const scene = o.scene;
    const ids = new Set(what.ids);
    const preview = what.keepWires ? dragPreview(doc, ids) : undefined;
    const moving = scene.prims.filter((p) => p.ref && ids.has(p.ref.id));
    const styleOf = new Map<string, Prim>();
    for (const p of scene.prims) if (p.ref && preview?.followers.has(p.ref.id)) styleOf.set(p.ref.id, p);
    // A bend wire looks like the page's wires (the first one's style).
    const wireStyle: Prim = scene.prims.find((p) => p.role === "wire") ?? ({ t: "line", pts: [], width: 0, role: "wire" } as unknown as Prim);
    const hidden = new Set([...ids, ...(preview?.followers ?? [])]);
    const hl = { ids: new Set(["drag"]), color: o.ghostColor };
    const settled = what === shown;
    const back = mode.kind === "move" ? movedMeanwhile(mode).back : { x: 0, y: 0 };
    return {
      hidden,
      settled,
      draw(ctx, v) {
        const delta = settled ? what.delta : add(modeRef.current.kind === "move" ? modeRef.current.delta : what.delta, back);
        const follow = preview?.at(delta) ?? { wires: [], buses: [] };
        const seg = (w: { uuid?: string | undefined; a: Point; b: Point }, bus: boolean): Prim => {
          const style = (w.uuid && styleOf.get(w.uuid)) || (bus ? { ...wireStyle, role: "bus" } : wireStyle);
          return { ...style, pts: [w.a, w.b], ref: { kind: bus ? "bus" : "wire", id: "drag-wire" } } as Prim;
        };
        // A wire with no id (only from old files) stays in the page's image where it was: it can't be hidden by id,
        // so drawing it moved would show it twice. The drop still moves it (the same rule).
        const drawn = (w: { uuid?: string | undefined }) => !!w.uuid;
        const wires = [...follow.wires.filter(drawn).map((w) => seg(w, false)), ...follow.buses.filter(drawn).map((w) => seg(w, true)), ...(settled ? what.stubs.map(([a, b]) => seg({ a, b }, false)) : [])];
        drawScene(ctx, { ...scene, prims: wires }, v, o.theme);
        drawScene(ctx, { ...scene, prims: translate(moving, delta).map((p) => ({ ...p, ref: { kind: "symbol", id: "drag" } }) as Prim) }, v, o.theme, settled ? undefined : hl);
        // For tests: the wires as this frame drew them (e2e checks them during the drag); not built otherwise.
        if (TESTING) ctx.canvas.dataset.dragWires = JSON.stringify(follow.wires.map((w) => [w.a, w.b]));
      },
    };
  }, [mode, pending, o.scene, doc, o.theme, o.ghostColor, o.shared]);

  /** What's being edited, drawn over the schematic. */
  const drawGhost = useCallback(
    (ctx: CanvasRenderingContext2D, v: View) => {
      if (!o.scene) return;
      const X = (p: Point) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
      const prims = (list: Prim[]) => {
        ctx.save();
        ctx.globalAlpha = 0.75;
        drawScene(ctx, { ...o.scene!, prims: list.map((p) => ({ ...p, ref: { kind: "symbol", id: "ghost" } }) as Prim) }, v, o.theme, { ids: new Set(["ghost"]), color: o.ghostColor });
        ctx.restore();
      };
      // A move or drag is drawn by the live layer (below), not here.
      if (mode.kind === "place" && mode.cursor) {
        // Where the click will put it (D0359): one stub out when a pin would land on a bare pin end, with its wires.
        const st = stubFor(placingPoints(mode.lib, mode.cursor, mode.rotation, mode.mirror));
        prims(libSymbolPrims(mode.lib, st ? add(mode.cursor, st.delta) : mode.cursor, mode.rotation, mode.mirror));
        if (st) {
          ctx.save();
          ctx.strokeStyle = o.ghostColor;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (const w of st.wires) {
            const { a, b } = w.args as { a: Point; b: Point };
            const p = X(a), q = X(b);
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
          }
          ctx.stroke();
          ctx.restore();
        }
      }
      if (mode.kind === "paste" && mode.cursor) {
        const off = { x: mode.cursor.x - mode.clip.anchor.x, y: mode.cursor.y - mode.clip.anchor.y };
        prims(mode.clip.symbols.flatMap((s) => libSymbolPrims(s.lib, add(s.at, off), s.rotation, s.mirror, s.unit)));
        ctx.save();
        ctx.strokeStyle = o.ghostColor;
        ctx.lineWidth = 2;
        const seg = (a: Point, b: Point, width: number) => {
          const p = X(add(a, off)), q = X(add(b, off));
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
        };
        for (const w of mode.clip.wires) seg(w.a, w.b, 2);
        for (const b of mode.clip.buses) seg(b.a, b.b, 4);
        for (const b of mode.clip.busEntries) seg(b.at, add(b.at, b.size), 2);
        ctx.restore();
      }
      const line = (a: Point, b: Point, width = 2) => {
        const p = X(a), q = X(b);
        ctx.save();
        ctx.strokeStyle = o.ghostColor;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
        ctx.restore();
      };
      if (mode.kind === "busEntry" && mode.cursor) line(mode.cursor, add(mode.cursor, mode.size));
      if (mode.kind === "unfold") {
        const size = unfoldSize(mode.origin, mode.cursor), end = add(mode.origin, size);
        line(mode.origin, end);
        if (mode.cursor) {
          const mid = bend(end, mode.cursor);
          line(end, mid);
          line(mid, mode.cursor);
          const c = X(mode.cursor);
          ctx.save();
          ctx.fillStyle = o.ghostColor;
          ctx.font = `${Math.max(10, 1.27 * v.scale)}px sans-serif`;
          ctx.fillText(mode.member, c.x + 2, c.y - 3);
          ctx.restore();
        }
      }
      if (mode.kind === "wire" && mode.pts.length && mode.cursor) {
        const last = mode.pts.at(-1)!;
        const path = [...mode.pts, bend(last, mode.cursor, mode.lastMid), mode.cursor].map(X);
        ctx.save();
        ctx.strokeStyle = o.ghostColor;
        ctx.lineWidth = mode.bus ? 4 : 2;
        ctx.beginPath();
        path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
        ctx.restore();
      }
      if (mode.kind === "sheet" && mode.a && mode.cursor) {
        const a = X(mode.a), b = X(mode.cursor);
        ctx.save();
        ctx.strokeStyle = o.ghostColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
        ctx.restore();
      }
      if ((mode.kind === "wire" || mode.kind === "label" || mode.kind === "place" || mode.kind === "noconnect" || mode.kind === "sheet" || mode.kind === "busEntry") && mode.cursor) {
        // Grid cursor
        const c = X(mode.cursor);
        ctx.save();
        ctx.strokeStyle = o.ghostColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(c.x - 6, c.y);
        ctx.lineTo(c.x + 6, c.y);
        ctx.moveTo(c.x, c.y - 6);
        ctx.lineTo(c.x, c.y + 6);
        ctx.stroke();
        if (mode.kind === "label") {
          ctx.fillStyle = o.ghostColor;
          ctx.font = `${Math.max(10, 1.27 * v.scale)}px sans-serif`;
          ctx.fillText(mode.text, c.x + 2, c.y - 3);
        }
        ctx.restore();
      }
    },
    [mode, o.scene, o.theme, o.ghostColor, doc],
  );

  /**
   * What R / X / Y / M / G act on: the selection, or else the item under the
   * pointer. KiCad does the same: with nothing selected, an edit hotkey takes
   * the hovered item (tools/ee_selection_tool.cpp EE_SELECTION_TOOL::RequestSelection
   * → selectPoint at the cursor).
   */
  const targets = (): { id: string; kind: string }[] => {
    if (o.selection.length) return o.selection;
    const h = lastHover.current;
    return h && movable(h.kind) ? [h] : [];
  };
  /** Centre of the given items (default: the selection), on the grid (KiCad turns a group about its centre). */
  const selectionCenter = (items = o.selection): Point | undefined => {
    const boxes = items.map((x) => o.boxOf(x.id)).filter((b): b is { min: Point; max: Point } => !!b);
    if (!boxes.length) return undefined;
    const minX = Math.min(...boxes.map((b) => b.min.x)), maxX = Math.max(...boxes.map((b) => b.max.x));
    const minY = Math.min(...boxes.map((b) => b.min.y)), maxY = Math.max(...boxes.map((b) => b.max.y));
    return snap({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
  };
  const turnMany = (items: { id: string; kind: string }[], ccw: boolean) => {
    const center = selectionCenter(items);
    const uuids = items.filter((x) => movable(x.kind)).map((x) => x.id);
    if (center && uuids.length) void dispatch([{ type: "objects.rotate", args: { uuids, center, ccw } }]);
  };
  /** One part or label turned or flipped in place (labels: about their anchor, so they stay on their wire). */
  const turnOne = (x: { id: string; kind: string }, op: OrientOp): boolean => {
    if (x.kind === "symbol") return void dispatch([{ type: "symbol.transform", args: { uuid: x.id, op } }]), true;
    if (x.kind === "label") return void dispatch([{ type: "label.transform", args: { uuid: x.id, op } }]), true;
    return false;
  };
  const mirror = (op: "mirrorX" | "mirrorY") => {
    const items = targets().filter((x) => x.kind === "symbol" || x.kind === "label");
    if (!items.length) return;
    // Labels flip in place, each on its own anchor (sch_edit_tool.cpp SCH_EDIT_TOOL::Mirror → MirrorSpinStyle).
    if (items.length > 1 && items.some((x) => x.kind === "symbol")) return o.notify("Mirroring a group with parts in it isn't done yet; mirror the parts one at a time.");
    for (const x of items) turnOne(x, op);
  };
  const actions = {
    rotate: () => {
      if (mode.kind === "place") return setMode({ ...mode, ...reorient(mode.rotation, mode.mirror, "rotateCCW") });
      // A bus entry turns 90° counter-clockwise on screen (SCH_BUS_ENTRY_BASE::Rotate).
      if (mode.kind === "busEntry") return setMode({ ...mode, size: { x: mode.size.y, y: -mode.size.x } });
      const items = targets();
      const sel = items.length === 1 ? items[0] : undefined;
      if (sel?.kind === "busEntry") {
        const e = doc?.busEntries.find((x) => x.uuid === sel.id);
        if (e) void dispatch([{ type: "objects.rotate", args: { uuids: [sel.id], center: e.at, ccw: true } }]);
        return;
      }
      if (items.length > 1) return turnMany(items, true);
      if (sel) turnOne(sel, "rotateCCW");
    },
    mirrorH: () => {
      if (mode.kind === "place") return setMode({ ...mode, ...reorient(mode.rotation, mode.mirror, "mirrorY") });
      mirror("mirrorY");
    },
    mirrorV: () => {
      if (mode.kind === "place") return setMode({ ...mode, ...reorient(mode.rotation, mode.mirror, "mirrorX") });
      mirror("mirrorX");
    },
    autoplaceFields: () => {
      const parts = o.selection.filter((x) => x.kind === "symbol");
      if (!parts.length) return o.notify("Select a part first.");
      void dispatch(parts.map((p) => ({ type: "symbol.autoplaceFields", args: { uuid: p.id } })));
    },
    remove: () => {
      // Parts (power symbols too), wires, labels, buses, bus entries and sub-sheet boxes, in one undo step
      // (KiCad's SCH_EDIT_TOOL::DoDelete, sch_edit_tool.cpp). Anything else says why instead of doing nothing (D0328).
      const deletable = (kind: string) => movable(kind) || kind === "sheet";
      if (!o.selection.length) return o.notify("Nothing is selected: click something or drag a box around it, then Delete.");
      const doomed = o.selection.filter((x) => deletable(x.kind));
      const kept = o.selection.filter((x) => !deletable(x.kind));
      if (!doomed.length) return o.notify(`A ${kept[0]!.kind} can't be deleted on its own here${kept[0]!.kind === "pin" ? ": delete its part" : ""}.`);
      o.select(undefined);
      void dispatch(doomed.map((x) => ({ type: "object.delete", args: { uuid: x.id } })));
      if (kept.length) o.notify(`Deleted ${doomed.length}; ${kept.length} selected item${kept.length > 1 ? "s" : ""} can't be deleted on ${kept.length > 1 ? "their" : "its"} own.`);
    },
    move: () => {
      const items = targets();
      const ids = items.filter((x) => movable(x.kind)).map((x) => x.id);
      const c = selectionCenter(items);
      if (ids.length && c) setMode({ kind: "move", from: pickedUp(ids), ids, grab: c, delta: { x: 0, y: 0 }, held: false, keepWires: false });
    },
    drag: () => {
      const items = targets();
      const ids = items.filter((x) => movable(x.kind)).map((x) => x.id);
      const c = selectionCenter(items);
      if (ids.length && c) setMode({ kind: "move", from: pickedUp(ids), ids, grab: c, delta: { x: 0, y: 0 }, held: false, ...dragOf(ids) });
    },
    noConnect: () => setMode({ kind: "noconnect" }),
    /** Right-click › No connect on a pin (batch 35 n4, D0518): toggle the flag at its end, as the Q tool's click does. */
    noConnectAt: (p: Point) => {
      if (o.scene) void dispatch([{ type: "noconnect.toggle", args: { sheet: o.scene.file, at: p } }]);
    },
    /** Right-click › Name this net… (batch 35 n4): a local label right where the wire was right-clicked, then selected. */
    labelAt: (text: string, p: Point) => {
      if (!o.scene) return;
      const at = magnet(doc, p, o.pxPerMm, { labels: false, buses: false });
      void dispatch([{ type: "label.add", args: { sheet: o.scene.file, kind: "local", text, at } }]).then((r) => {
        const id = r?.created.at(-1);
        if (id) o.select({ id, kind: "label" });
      });
    },
    copy: (): boolean => {
      if (!doc || !o.selection.length) return false;
      const center = selectionCenter();
      if (!center) return false;
      const clip = copyObjects(doc, o.selection.map((x) => x.id), center, o.project?.libraries);
      if (!clipSize(clip)) return false;
      clipboard = clip;
      const n = clipSize(clip);
      o.notify(`Copied ${n} item${n > 1 ? "s" : ""}.`);
      return true;
    },
    paste: () => {
      if (clipboard) setMode({ kind: "paste", clip: clipboard });
      else o.notify("Nothing copied yet.");
    },
    duplicate: () => {
      if (actions.copy() && clipboard) setMode({ kind: "paste", clip: clipboard });
    },
    wire: () => setMode({ kind: "wire", pts: [] }),
    bus: () => setMode({ kind: "wire", pts: [], bus: true }),
    busEntry: () => setMode({ kind: "busEntry", size: { x: BUS_ENTRY_SIZE, y: BUS_ENTRY_SIZE } }),
    /** C: the selected bus, or the bus under the cursor; ask which member (KiCad's Unfold menu). */
    unfoldBus: () => {
      if (!doc || !o.project) return;
      const here = lastCursor.current;
      const sel = o.selected;
      let i = sel?.kind === "bus" ? doc.buses.findIndex((b) => b.uuid === sel.id) : -1;
      if (i < 0 && here) i = busAt(doc, here, Math.max(GRID, 8 / o.pxPerMm)) ?? -1;
      if (i < 0) return o.notify("Select a bus (or point at one) to unfold a member from it.");
      const members = busMembersOf(o.project, doc, i);
      if (!members.length) return o.notify("This bus has no bus label yet, so it carries nothing. Label it first (L), e.g. D[0..7] or {SDA SCL}.");
      const b = doc.buses[i]!;
      const at = here ? nearestOnSegment(snap(here), b.a, b.b) : nearestOnSegment({ x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 }, b.a, b.b);
      o.askName({ kind: "busMember", at, members });
    },
    startUnfold: (member: string, origin: Point) => setMode({ kind: "unfold", member, origin, ...(lastCursor.current ? { cursor: lastCursor.current } : {}) }),
    // Your own changes, and a note on what it undid (D0362).
    undo: () => void undoRedo(o.client, "undo"),
    redo: () => void undoRedo(o.client, "redo"),
    cancel: () => {
      if (mode.kind === "wire" && mode.pts.length) setMode({ kind: "wire", pts: [], ...(mode.bus ? { bus: true } : {}) }); // drop the wire being drawn
      else if (mode.kind !== "select") setMode({ kind: "select" });
      else o.select(undefined);
    },
    /** Back to Select, whatever is in hand (D0586). */
    release: () => setMode({ kind: "select" }),
    startLabel: (text: string, labelKind: LabelKind) => setMode({ kind: "label", text, labelKind }),
    startPlace: (lib: LibSymbol, kicad?: string, cell?: PlaceCell) => setMode({ kind: "place", lib, ...(kicad ? { kicad } : {}), ...(cell ? { cell } : {}), rotation: 0, mirror: null }),
  };

  /** Do an action (from a key, or a voice command). Returns true if it was done. */
  const run = (action: EditAction): boolean => {
    // Help, cancel and fit work while viewing too; the rest need the live session.
    if (action === "help") return o.help(), true;
    if (action === "cancel") return actions.cancel(), true;
    if (action === "fit") return o.fit(), true;
    if (action === "leaveSheet") return o.leaveSheet(), true;
    // View only: the actions that change the cell say so instead (their keys still reach here).
    if (o.viewOnly && actionEdits(action)) return o.notify("View only"), true;
    if (action === "newDesign") return o.newDesign(), true;
    if (action === "exportKicad") return o.exportKicad(), true;
    if (action === "erc") return o.erc(), true;
    if (action === "ink") return o.ink?.(), true;
    if (action === "find") return o.find?.(), true;
    if (action === "highlightNet") return o.highlightNet?.(), true;
    if (action === "explodeSheet") return o.explodeSheet?.(lastCursor.current), true;
    if (action === "bom") return o.bom(), true;
    if (action === "reimportKicad") return o.reimportKicad(), true;
    if (action === "importFrom") return o.interop("import"), true;
    if (action === "review") return o.review(), true;
    if (action === "comment") {
      if (!o.selected) return o.notify("Select one thing to comment on."), true;
      return o.askName({ kind: "comment", on: o.selected }), true;
    }
    if (action === "exportFor") return o.interop("export"), true;
    if (action === "keepProposal") return o.decideProposals("accepted"), true;
    if (action === "dropProposal") return o.decideProposals("rejected"), true;
    if (!canEdit) {
      // Say why instead of a silent key (D0328).
      if (action === "remove" && o.selection.length) o.notify("This schematic can't be changed here (view only, or your role doesn't edit cells).");
      return false;
    }
    switch (action) {
      case "undo": return actions.undo(), true;
      case "redo": return actions.redo(), true;
      case "addPart": return o.choosePart(), true;
      case "wire": return actions.wire(), true;
      case "bus": return actions.bus(), true;
      case "busEntry": return actions.busEntry(), true;
      case "unfoldBus": return actions.unfoldBus(), true;
      case "label": return o.askLabel("local"), true;
      case "globalLabel": return o.askLabel("global"), true;
      case "sheet": return setMode({ kind: "sheet" }), true;
      case "hierLabel": {
        const sheet = o.selected?.kind === "sheet" ? o.selected.id : undefined;
        if (sheet) return o.askName({ kind: "sheetPin", sheet, at: lastCursor.current }), true;
        return o.askLabel("hierarchical"), true;
      }
      case "move": return actions.move(), true;
      case "drag": return actions.drag(), true;
      case "noConnect": return actions.noConnect(), true;
      case "copy": return actions.copy(), true;
      case "paste": return actions.paste(), true;
      case "duplicate": return actions.duplicate(), true;
      case "rotate": return actions.rotate(), true;
      case "mirrorH": return actions.mirrorH(), true;
      case "mirrorV": return actions.mirrorV(), true;
      case "autoplaceFields": return actions.autoplaceFields(), true;
      case "editValue": return o.editValue(), true;
      case "remove": return actions.remove(), true;
      default: return false; // "talk" is handled by the chat (voice)
    }
  };

  /** Keyboard, through the person's keymap (KiCad's by default, D0035). Returns true if the key was used. */
  const onKey = (e: KeyboardEvent): boolean => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return false;
    const action = actionFor(o.keymap, comboOf(e));
    // Text selected anywhere on the page (chat answers, the info panel…): Ctrl+C
    // copies that text, as in any web page, not the schematic's selection. The
    // schematic panel stays "in front" after clicking elsewhere, so without this
    // its copy took the key and the browser never copied the text.
    if (action === "copy" && hasTextSelection()) return false;
    return action ? run(action) : false;
  };

  return { mode, canEdit, tool, drawGhost, live, actions, onKey, run };
}

/** A non-empty text selection on the page (not inside the canvas, which has no text). */
function hasTextSelection(): boolean {
  const sel = typeof window === "undefined" ? null : window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0;
}
