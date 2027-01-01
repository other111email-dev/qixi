/**
 * Zhinü's own layout editor (D0260): the design's board (the layout database) in 2D, for boards and chips
 * alike, following the layout mockup v2 (docs/mockups/board-tools.html) and Ben's UI guidance (batch 12):
 * keys first, words not glyphs, no toolbar. On screen besides the board: the side panel with only the layers (👁 Show,
 * 👆 Select, the active layer; data, not buttons; e6, D0492), the selection card over the board (the schematic's card,
 * LayoutCard.tsx), the Checks card when asked for, the counts in the window's status line, and the key strip. Everything else is a key, find a command
 * (the hotkey index, ?), or the chat; agents do all of it through the same session methods (AI first).
 *
 * Loaded on demand (an add-on chunk, D0152) when the design has its own board and the layout add-on is on.
 */
import type { ReactNode } from "react";
import { type Board, type TechLayer, labelsAt as dbLabelsAt, ratsnestSummary, shapesAt as dbShapesAt, textBox, instancesAt as dbInstancesAt, topCell, type Side, type Instance, type Layout } from "@zhinu/board";
import { actionIn, comboOf, keymapOf, LAYOUT_ACTIONS, type LayoutAction, showCombo } from "@zhinu/core";
import { type CommandDef, KeyStrip, registerCommands, setSituation, drawMode, touchOnly, PhoneRows, typingIn, usePhoneLayout } from "@qixi/workbench";
import { type PointerEvent as ReactPointerEvent, type Ref, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useZhinu } from "../../context.tsx";
import { can } from "../../role.ts";
import { type BoardPick, type OverlayView, useViewer } from "../api.ts";
import { Board2D, type PointerTool, type ViewHandle } from "../Board2D.tsx";
import { layerColor } from "../geometry.ts";
import "./all-tools.ts";
import { ProposalCard } from "../../ProposalCard.tsx";
import { agentName } from "../../proposal-view.ts";
import { afterLayout, bigList, changeCounts, changeGroupsOf, isPending, layoutChanges } from "./proposal-board.ts";
import { drawProposals } from "./proposal-overlay.ts";
import { cancelSelectDrag, drawBox, pendingParts, pickableInstance, shownBox, stepLayer, textDrag } from "./builtin-tools.ts";
import { boardOf, call, decideProposal, edit, EditorContext, type EditorStore, editorFor, layerRows, liveDrag, liveTracks, loadLayout, setCurrentEditor, showFixedLayout, toMm, useEditor, useEditorStore, useIsCurrentEditor } from "./store.ts";
import { LayoutCard } from "./LayoutCard.tsx";
import { pickCount } from "./layout-card.ts";
import { MeasureCard, useMeasures } from "./measure-tool.tsx";
import { openLayoutSettings } from "./LayoutSettings.tsx";
import { layoutOverlays, layoutStatusItems, layoutTool, layoutTools, onLayoutToolsChanged, type LayoutTool, type ToolContext, toolEdits } from "./tools.ts";
import { UndoRedo } from "../../UndoRedo.tsx";
import { useConnectivity } from "./connectivity.ts";
import { useSideWidth } from "./side-width.ts";
import { toggleRatsnest } from "./ratsnest-tool.ts";
import { forgetRatsnestCache, ratsnestLines } from "./ratsnest-lines.ts";

/** With the computer's layout (a tablet), a finger that swipes the side panel to the right puts it away; it follows the finger meanwhile (up and down still scrolls). */
let from: { id: number; x: number; y: number } | undefined; // outside: the editor draws again while a finger is down
function swipeAway(close: () => void) {
  const back = (el: HTMLElement) => ((from = undefined), (el.style.transform = ""));
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void (from = e.pointerType === "touch" && e.isPrimary ? { id: e.pointerId, x: e.clientX, y: e.clientY } : undefined),
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      if (from?.id !== e.pointerId) return;
      const dx = e.clientX - from.x;
      if (dx > 10 && dx > 2 * Math.abs(e.clientY - from.y)) e.currentTarget.style.transform = `translateX(${dx}px)`;
    },
    onPointerUp(e: ReactPointerEvent<HTMLElement>) {
      if (from?.id !== e.pointerId) return;
      const dx = e.clientX - from.x, dy = Math.abs(e.clientY - from.y);
      back(e.currentTarget);
      if (dx > 60 && dx > 2 * dy) close();
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void back(e.currentTarget),
  };
}

export interface LayoutEditorProps {
  board: Board;
  side: Side;
  hidden: Set<string>;
  setHidden(h: Set<string>): void;
  highlight: string[];
  background: string;
  viewRef: Ref<ViewHandle>;
  onHover(h: unknown): void;
  /** The Checks card (DRC, LVS, the review; D0266), shown over the board when the window asks for it (e7, D0492). */
  checks?: ReactNode;
  /** Where the editor's counts go in the window's status line (the ratsnest, a route in progress; e6, D0492). */
  statusSlot?: HTMLElement | null;
  /**
   * View only (batch 28 e3, D0488): the tools that change the cell leave the strip, the keys, find-a-command and the
   * menus; Select (for info), Measure, Fit, the layers and outputs that only read stay. A guard against slips, not a permission.
   */
  viewOnly?: boolean;
  /** Viewed only, but the person may still keep or drop what an AI proposed: a decision, no slip of a finger (a phone's View, D0554). */
  mayDecide?: boolean;
  /** A board with no cell layout behind it (a board file, fab files, a KiCad board read in): shown as this layout, always view only. */
  fixed?: Layout;
  /** A click on a fixed board (no tool): picks as the board viewer does, for the schematic link (D0067). */
  onPick?(p: BoardPick | undefined): void;
  /**
   * A right-click tap on a part, pad or track (batch 35 n3, D0518): the layout's menu. On a track the editor adds
   * `remove` when it may delete it (n4: not in view only, the track's own shape under the pointer).
   */
  onMenu?(hit: { refdes: string; pad?: string; net?: string } | { net: string }, client: { x: number; y: number }, extra?: { remove?: () => void }): void;
  /** Show the side panel (the Layers chip in the row, e5). Default: shown. */
  sidePanel?: boolean;
  /** Put the side panel away: its ×, or a swipe to the right. */
  closeSidePanel?(): void;
}

/** A technology layer's colour, as the board view draws it. */
const colorOf = (l: TechLayer, copperIdx: Map<string, number>) =>
  layerColor({ id: l.id, name: l.name, kind: l.role === "conductor" ? "copper" : l.role === "outline" ? "edge" : l.role === "silk" ? "silkscreen" : l.role === "mask" ? "soldermask" : l.role === "courtyard" ? "courtyard" : l.role === "fab" ? "fab" : l.role === "paste" ? "paste" : "other", order: l.order, ...(l.side ? { side: l.side } : {}) }, copperIdx.get(l.id) ?? 0);

/** Is the board drawn on a dark background (the proposals' marking is white there, near-black on a light one)? */
const darkBoard = (bg: string) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg.trim());
  return !m || 0.299 * parseInt(m[1]!, 16) + 0.587 * parseInt(m[2]!, 16) + 0.114 * parseInt(m[3]!, 16) < 128;
};

/** The tools a board with no cell layout behind it keeps (a board file, D0488): they only look at what's shown. */
/** Keys the Checks card handles itself while it has focus (CheckPane.tsx `onKey`): the editor leaves them to it. */
const CARD_KEYS = new Set(["n", "shift+n", "ctrl+alt+c", "ctrl+alt+w"]);
const FIXED_TOOLS = new Set(["select", "measure", "fit", "layerUp", "layerDown", "ratsnest"]);

/** What a phone's menu has to draw with (D0554): the most basic, since the AI does most of it. The others are under All commands. */
const PHONE_TOOLS = ["select", "path", "via", "pour"];
/** On a board, Path is what routes a track. */
const phoneWord = (t: LayoutTool, pcb: boolean) => (t.id === "path" && pcb ? "Route" : (t.short ?? t.title));

const keyOf = (t: LayoutTool, km: Record<string, readonly string[]>) => (t.key && t.key in LAYOUT_ACTIONS ? km[t.key]?.[0] : t.key);

export function LayoutEditor(p: LayoutEditorProps) {
  const viewer = useViewer();
  const store = useMemo(() => editorFor(viewer), [viewer]);
  return (
    <EditorContext.Provider value={store}>
      <LayoutEditorBody {...p} store={store} />
    </EditorContext.Provider>
  );
}

function LayoutEditorBody(p: LayoutEditorProps & { store: EditorStore }) {
  const z = useZhinu();
  const viewer = useViewer();
  const client = z.src.client;
  const editor = p.store;
  const s = useEditor();
  // The window last pressed in is the one whose keys, commands and tools act (several layout windows, D0488).
  const front = useIsCurrentEditor(editor);
  // The store stays while the window does (2D / 3D keeps the selection); the window drops it when it closes.
  useEffect(() => setCurrentEditor(editor), [editor]);
  const viewOnly = !!p.viewOnly || !!p.fixed;
  const viewOnlyRef = useRef(viewOnly);
  viewOnlyRef.current = viewOnly;
  const sharedRef = useRef(false);
  sharedRef.current = z.src.people.length > 0;
  const fixedRef = useRef(!!p.fixed);
  fixedRef.current = !!p.fixed;
  const [tick, setTick] = useState(0);
  const redraw = useCallback(() => setTick((t) => t + 1), []);
  const [toolsVersion, setToolsVersion] = useState(0);
  useEffect(() => onLayoutToolsChanged(() => setToolsVersion((v) => v + 1)), []);
  const view = useRef<ViewHandle | null>(null);
  const setView = useCallback((h: ViewHandle | null) => {
    view.current = h;
    if (typeof p.viewRef === "function") p.viewRef(h);
    else if (p.viewRef) (p.viewRef as { current: ViewHandle | null }).current = h;
  }, [p.viewRef]);
  const root = useRef<HTMLDivElement>(null);
  const mayDecide = !!p.mayDecide && !p.fixed && !!client && can(client, "edit_design"), mayDecideRef = useRef(mayDecide);
  mayDecideRef.current = mayDecide;
  const decides = (t: LayoutTool) => mayDecideRef.current && (t.id === "keepProposal" || t.id === "dropProposal");
  const canEdit = !viewOnly && !!client && can(client, "edit_design");
  const km = useMemo(() => keymapOf(z.prefs, "layout"), [z.prefs]);

  // The layout, live: loaded once here, again on every "layout" event (from any connection on the cell: every window
  // on it follows, D0488). A fixed layout (a board file) is only shown.
  useEffect(() => {
    if (p.fixed) return void showFixedLayout(editor, p.fixed);
    if (!client) return;
    void loadLayout(client, editor);
    return client.on("layout", (e) => {
      if (e.designId === editor.get().designId || !editor.get().designId) void loadLayout(client, editor);
    });
  }, [client, z.src.designId, editor, p.fixed]);
  // Kept measurements (e11, D0495): read with the layout and again when someone keeps or removes one.
  useMeasures(client, editor, s.layout, !!p.fixed);
  // Turning view only on leaves a drawing mode.
  useEffect(() => {
    if (viewOnly && editor.get().tool !== "select" && editor.get().tool !== "measure") editor.set({ tool: "select" });
  }, [viewOnly, editor]);

  // What is picked here, for the other people on this cell (D0524): sent only while someone else is here.
  const shared = z.src.people.length > 0 && !p.fixed;
  const picked = JSON.stringify(s.selected);
  useEffect(() => {
    if (shared) void client?.call("selection.show", { parts: JSON.parse(picked) as string[] }).catch(() => undefined);
  }, [client, shared, picked]);
  useEffect(() => (shared ? () => void client?.call("selection.show", { parts: [] }).catch(() => undefined) : undefined), [client, shared]);

  const layout = s.layout;
  // On a phone the layer list takes the width a finger gives it, slim at first (D0553).
  const phone = usePhoneLayout();
  const sideWidth = useSideWidth(phone && !!p.closeSidePanel, () => p.closeSidePanel?.());
  const slim = sideWidth.slim;
  // Connectivity in the background (batch 29 f1, D0496): the board draws now, the pads' copper pieces follow from a worker.
  const conn = useConnectivity(layout);
  const pieces = conn.pieces;
  // Lines draw with the previous revision's pieces for unmoved parts until the new ones come (batch 29 review).
  const drawPieces = conn.pieces ?? conn.provisional;
  const ctxRef = useRef<ToolContext | null>(null);
  const ctx: ToolContext = useMemo(() => ({
    client,
    state: editor.get,
    layout: () => editor.get().layout!,
    set: (patch) => editor.set(patch),
    edit: (ops, why) => edit(client, ops, why),
    snap: (q, free) => {
      const db = editor.get().layout!;
      const g = free ? db.technology.grid : db.technology.kind === "pcb" ? 100_000 : Math.max(db.technology.grid, 5);
      return { x: Math.round((q.x * 1e6) / g) * g, y: Math.round((q.y * 1e6) / g) * g };
    },
    active: () => editor.get().layout?.technology.layers.find((l) => l.id === editor.get().active),
    pcb: () => editor.get().layout?.technology.kind === "pcb",
    redraw,
    repaint: () => viewer.repaintOverlays(),
    instancesAt: (q) => {
      const db = editor.get().layout!;
      const unpick = editor.get().unpickable;
      return dbInstancesAt(db, { x: q.x * 1e6, y: q.y * 1e6 }, { tolerance: 3 * mmPerPx.current * 1e6, pickable: (i) => pickableInstance(db, i, unpick) && (db.technology.kind !== "pcb" || i.pcb?.side === p.side || !i.pcb) });
    },
    shapesAt: (q) => {
      const db = editor.get().layout!;
      const unpick = editor.get().unpickable;
      return dbShapesAt(db, { x: q.x * 1e6, y: q.y * 1e6 }, { tolerance: 3 * mmPerPx.current * 1e6, layers: (l) => !unpick.has(l) && !p.hidden.has(l) });
    },
    labelsAt: (q) => {
      const db = editor.get().layout!;
      const unpick = editor.get().unpickable;
      const side = new Map(topCell(db).instances.map((i) => [i.name, i.pcb?.side]));
      return dbLabelsAt(db, { x: q.x * 1e6, y: q.y * 1e6 }, { tolerance: 2 * mmPerPx.current * 1e6, layers: (l) => !unpick.has(l) && !p.hidden.has(l) })
        .filter((t) => !side.get(t.name) || side.get(t.name) === p.side)
        .map((t) => `${t.name}#${t.index}`);
    },
    mmPerPx: () => mmPerPx.current,
    unit: () => (editor.get().layout?.technology.kind === "ic" ? { name: "µm", perMm: 1000 } : { name: "mm", perMm: 1 }),
    toast: (t) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: t })),
    done: () => setTool("select"),
    viewOnly: () => viewOnlyRef.current,
    shared: () => sharedRef.current,
    shown: (l) => !p.hidden.has(l),
  }), [client, redraw, p.side, p.hidden, viewer, editor]);
  ctxRef.current = ctx;
  // The layout's right-click (n4): a track (a net, no part) that is a shape here can be deleted from the menu, as the
  // remove tool would (parts come from the schematic: no Delete on them here).
  const menuAt = useCallback((hit: { refdes: string; pad?: string; net?: string } | { net: string }, client: { x: number; y: number }, at: { x: number; y: number }) => {
    // Only the track the menu names (fix C): the nearest shape under the pointer could be another net's track on a
    // lower layer, or a drawing; Delete must remove what the menu's title says.
    const db = editor.get().layout;
    const byId = db ? new Map(topCell(db).shapes.map((x) => [x.id, x])) : undefined;
    const shape = !("refdes" in hit) && !viewOnlyRef.current && db ? ctx.shapesAt(at).find((id) => {
      const x = byId!.get(id);
      return x?.purpose === "track" && x.net === hit.net;
    }) : undefined;
    p.onMenu?.(hit, client, shape ? { remove: () => (ctx.set({ shapes: [] }), void ctx.edit([{ op: "remove_shape", id: shape }], "deleted in the layout view")) } : undefined);
  }, [ctx, p.onMenu, editor]);
  const mmPerPx = useRef(0.05);

  const setTool = useCallback((id: string) => {
    const cur = layoutTool(editor.get().tool);
    if (cur && cur.id !== id) cur.stop?.(ctxRef.current!);
    editor.set({ tool: id });
    if (id !== "select") layoutTool(id)?.start?.(ctxRef.current!);
    redraw();
  }, [redraw]);

  /** A tool from a key, the strip or find-a-command. */
  const use = useCallback((t: LayoutTool) => {
    const c = ctxRef.current!;
    if (!editor.get().layout) return;
    if (viewOnlyRef.current && ((toolEdits(t) && !decides(t)) || (fixedRef.current && !FIXED_TOOLS.has(t.id)))) return c.toast("View only");
    if (t.pcbOnly && !c.pcb()) return c.toast(`${t.title}: PCB only`);
    const off = t.disabled?.(c);
    if (off) return c.toast(`${t.title}: ${off}`);
    if (t.id === "fit") return view.current?.fit();
    if (t.run) return t.run(c);
    if (t.pointer) setTool(editor.get().tool === t.id && t.id !== "select" ? "select" : t.id);
  }, [setTool, editor]);

  // Commands for the strip and find-a-command: every tool, with its key.
  const situation = s.tool !== "select" ? `layout.tool.${s.tool}` : pendingParts().length ? "layout.proposals" : s.selected.length || s.shapes.length || (s.texts?.length ?? 0) || (s.vias?.length ?? 0) || s.zone !== undefined || (s.measureSel?.length ?? 0) ? "layout.selected" : "layout.idle";
  useEffect(() => {
    if (!layout || !front) return;
    // A fixed board (a board file) has no cell layout behind it: only the tools that look at what's shown.
    const shown = (t: LayoutTool) => (p.fixed ? FIXED_TOOLS.has(t.id) : !viewOnly || !toolEdits(t) || decides(t));
    const defs: CommandDef[] = layoutTools().filter(shown).map((t) => ({
      id: `layout.${t.id}`,
      // Fit's title names every key it has (F or Home, batch 27 e21), as the viewer's Fit did.
      title: t.id === "fit" && km.fit?.length ? `${t.title} (${km.fit.map(showCombo).join(" or ")}, or double-click the board)` : t.title,
      ...(t.short ? { short: t.short } : {}),
      words: [...(t.words ?? []), ...(t.pcbOnly ? ["pcb only"] : [])],
      ...(keyOf(t, km) ? { key: keyOf(t, km)! } : {}),
      where: "Layout",
      ...(t.again ? { again: true } : {}),
      strip: [...(t.strip ?? []), ...(t.pointer && t.id !== "select" ? [`layout.tool.${t.id}`] : [])],
      disabled: () => (!canEdit && !decides(t) && t.id !== "measure" && t.id !== "fit" && t.id !== "select" ? "Needs the right to edit the cell" : t.pcbOnly && ctxRef.current?.pcb() === false ? "PCB only" : t.disabled?.(ctxRef.current!) || false),
      active: () => editor.get().tool === t.id,
      run: () => use(t),
    }));
    // While a mode is on: its own finishing keys on the strip.
    const modeDefs: CommandDef[] = [
      { id: "layout.mode.finish", title: "Finish", key: "enter", where: "Layout", strip: ["layout.tool.path", "layout.tool.polygon"], run: () => layoutTool(editor.get().tool)?.onKey?.(new KeyboardEvent("keydown", { key: "Enter" }), ctxRef.current!) },
      { id: "layout.mode.back", title: "Undo point", again: true, key: "backspace", where: "Layout", strip: ["layout.tool.path", "layout.tool.polygon"], run: () => layoutTool(editor.get().tool)?.onKey?.(new KeyboardEvent("keydown", { key: "Backspace" }), ctxRef.current!) },
      { id: "layout.mode.layer", title: "Layer + −", again: true, key: "+", where: "Layout", strip: ["layout.tool.path", "layout.tool.polygon", "layout.tool.box", "layout.tool.circle", "layout.tool.via"], run: () => stepLayer(ctxRef.current!, -1) },
      { id: "layout.mode.stop", title: "Stop", key: "escape", where: "Layout", strip: layoutTools().filter((t) => t.pointer && t.id !== "select").map((t) => `layout.tool.${t.id}`), run: () => setTool("select") },
    ];
    // Layout settings… (e7, D0492): also from the Workspace tree and the layer panel's header; read only in view only.
    const settings: CommandDef[] = p.fixed ? [] : [{ id: "layout.settings", title: "Layout settings… (technology, stackup, board settings, rules)", words: ["stackup", "technology", "layers count", "copper layers", "board settings", "rules", "net classes", "fab", "pdk"], where: "Layout", run: () => openLayoutSettings(viewOnlyRef.current) }];
    return registerCommands(viewOnly ? [...defs, ...settings] : [...defs, ...modeDefs, ...settings]);
  }, [layout, km, use, canEdit, setTool, front, viewOnly, p.fixed, mayDecide]);
  useEffect(() => {
    if (front) setSituation(situation);
  }, [situation, front]);
  useEffect(() => () => setSituation(""), []);

  // Keys: the editor's while it was the last thing clicked (a capture listener, so the schematic's same letters
  // don't fire too); typing and dialogs keep theirs. Shift+? and D still do what they do everywhere.
  const engaged = useRef(false);
  const handleKey = (ev: KeyboardEvent): boolean => {
    const c = ctxRef.current!;
    if (!editor.get().layout) return false;
    const mode = layoutTool(editor.get().tool);
    if (mode?.onKey?.(ev, c)) return true;
    const combo = comboOf(ev);
    // `?` is the one list of keys and commands (D0373); no `/` or Ctrl+K any more.
    if (combo === "?") return (z.setHelpOpen(true), true);
    if (combo === "d" && !actionIn(km, combo)) return (drawMode.toggle(), true);
    const a = actionIn(km, combo) as LayoutAction | undefined;
    if (a === "cancel") {
      if (cancelSelectDrag()) return (c.redraw(), true);
      if (editor.get().tool !== "select") return (setTool("select"), true);
      editor.set({ selected: [], shapes: [], texts: [], vias: [], zone: undefined, pad: undefined, measureSel: [], preview: undefined, focus: undefined });
      viewer.highlight([]);
      return true;
    }
    if (/^[1-9]$/.test(combo)) {
      const row = layerRows(editor.get().layout!)[Number(combo) - 1];
      if (row) editor.set({ active: row.id, note: `Active layer: ${row.name}` });
      return !!row;
    }
    const t = a ? layoutTool(a) ?? layoutTools().find((x) => x.key === a) : layoutTools().find((x) => x.key === combo);
    if (!t) return false;
    use(t);
    return true;
  };
  const holdOf = (ev: KeyboardEvent): "before" | "after" | undefined => {
    const a = actionIn(kmRef.current, comboOf(ev));
    return a === "compareBefore" ? "before" : a === "compareAfter" ? "after" : undefined;
  };
  const kmRef = useRef(km);
  kmRef.current = km;
  const keyRef = useRef(handleKey);
  keyRef.current = handleKey;
  useEffect(() => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const down = (e: PointerEvent) => {
      // The editor's own right-click menu is on the page's body (outside `el`): a click in it (Delete) keeps the keys
      // here, so Ctrl+Z right after works (batch 36 f3: it needed a click on the board first).
      engaged.current = el.contains(e.target as Node) || (engaged.current && !!(e.target as Element | null)?.closest?.(".ask-menu, .rework-menu"));
      if (engaged.current) setCurrentEditor(editor);
    };
    const key = (e: KeyboardEvent) => {
      if (!engaged.current || !el.isConnected || e.defaultPrevented || typingIn(e.target) || el.ownerDocument.querySelector(".help")) return;
      // A card inside the editor with keys of its own (the Checks card: N / Shift+N next / previous finding) keeps them
      // (batch 29 review: Shift+N is also the ratsnest's key).
      const own = (e.target as Element | null)?.closest?.("[data-own-keys]");
      if (own && own !== el && CARD_KEYS.has(comboOf(e))) return;
      // Before / After are held, not pressed (D0162, D0310): shown while the key is down.
      const held = holdOf(e);
      if (held) {
        if (!editor.get().proposals.some(isPending)) return;
        if (editor.get().compare !== held) editor.set({ compare: held });
        return void (e.preventDefault(), e.stopPropagation());
      }
      if (keyRef.current(e)) (e.preventDefault(), e.stopPropagation());
    };
    const up = (e: KeyboardEvent) => {
      if (holdOf(e) && editor.get().compare) editor.set({ compare: undefined });
    };
    const blur = () => editor.get().compare && editor.set({ compare: undefined });
    win.addEventListener("pointerdown", down, true);
    win.addEventListener("keydown", key, true);
    win.addEventListener("keyup", up, true);
    win.addEventListener("blur", blur);
    return () => {
      win.removeEventListener("pointerdown", down, true);
      win.removeEventListener("keydown", key, true);
      win.removeEventListener("keyup", up, true);
      win.removeEventListener("blur", blur);
    };
  }, [!!layout, editor]);

  // Pending proposals drawn as they will be (D0309): the board with them applied, in its own colours.
  const pendingProps = useMemo(() => s.proposals.filter(isPending), [s.proposals]);
  const after = useMemo(() => (layout && pendingProps.length ? afterLayout(layout, pendingProps) : undefined), [layout, pendingProps]);
  const afterBoard = useMemo(() => (after ? boardOf(after.db) : undefined), [after, s.zoneView]);
  const changes = useMemo(() => (layout && pendingProps.length ? layoutChanges(layout, pendingProps) : []), [layout, pendingProps]);
  const [hotChange, setHotChange] = useState<string>();
  const [cardsLeft, setCardsLeft] = useState(false);
  const hotKeys = useMemo(() => new Set(hotChange?.startsWith("kind:") ? changes.filter((c) => `kind:${c.kind}` === hotChange).map((c) => c.key) : hotChange ? [hotChange] : []), [hotChange, changes]);
  const shownBoard = afterBoard && s.compare !== "before" ? afterBoard : p.board;
  useEffect(() => {
    if (!pendingProps.length && editor.get().compare) editor.set({ compare: undefined });
  }, [pendingProps.length]);

  // Overlays: ratsnest (live with the drag), selection, proposals' marking, the tool's drawing.
  const dark = z.dark;
  useEffect(() => {
    if (!layout) return;
    return viewer.addOverlay((g, v: OverlayView) => {
      if (v.mode !== "2d") return;
      const o = v.project({ x: 0, y: 0 }), e1 = v.project({ x: 1, y: 0 });
      if (o && e1) mmPerPx.current = 1 / Math.max(1e-9, Math.abs(e1.x - o.x));
      const c = ctxRef.current!;
      const st = editor.get();
      const db = st.layout;
      if (!db) return;
      // Ratsnest (batch 29 f1, D0496; Ben's rules): the whole board's lines only when asked for (Shift+N, find a command,
      // the Layers row); without asking, a part moved or picked shows its own nets' lines, and a placement proposal its
      // moved parts' nets (before / after with [ / ]).
      const preview = liveDrag.value ?? st.preview;
      const lines = ratsnestLines(db, { all: !!st.ratsnest, preview, selected: st.selected, proposed: after && st.compare !== "before" ? after.db : undefined, beforeOf: after && st.compare === "before" ? after.db : undefined, pieces: drawPieces });
      if (lines.length) {
        g.save();
        g.strokeStyle = dark ? "#b7b0d8" : "#8a82b8";
        g.globalAlpha = 0.8;
        g.lineWidth = 1;
        g.beginPath();
        for (const r of lines) {
          const a = v.project(toMm(r.a)), b = v.project(toMm(r.b));
          if (!a || !b) continue;
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
        }
        g.stroke();
        g.restore();
      }
      root.current?.setAttribute("data-rat-lines", String(lines.length));
      const top = topCell(db);
      // Dragged parts: their box where they'd go.
      for (const [name] of preview ?? []) {
        const i = top.instances.find((x) => x.name === name);
        const b = i && shownBox(c, i);
        if (b) drawBox(g, v, b.a, b.b, "#ffd84a", [3, 3]);
      }
      // Tracks following a Drag (batch 36 q1): where they'd go, dashed, with the parts' preview.
      if (preview && liveTracks.value?.length) {
        g.save();
        g.strokeStyle = "#ffd84a";
        g.globalAlpha = 0.85;
        g.setLineDash([4, 3]);
        g.lineCap = "round";
        for (const t of liveTracks.value) {
          if (t.geom.type !== "path" || t.how === "removed") continue;
          // A reshaped piece too close to another net's copper: red dashes (s5); the reason goes in the history line.
          g.strokeStyle = t.clash ? "#e5484d" : "#ffd84a";
          g.lineWidth = Math.max(1, t.geom.width / 1e6 / Math.max(1e-9, mmPerPx.current));
          g.beginPath();
          t.geom.points.forEach((q, k) => {
            const s = v.project(toMm(q));
            if (s) (k ? g.lineTo(s.x, s.y) : g.moveTo(s.x, s.y));
          });
          g.stroke();
        }
        g.restore();
      }
      root.current?.setAttribute("data-rev", String(st.rev)); // the revision drawn: what a click on the board meets
      root.current?.setAttribute("data-follow-tracks", String(preview ? (liveTracks.value?.length ?? 0) : 0));
      root.current?.setAttribute("data-follow-clash", String(preview ? (liveTracks.value?.filter((t) => t.clash).length ?? 0) : 0));
      // Selection.
      for (const name of st.selected) {
        const i = top.instances.find((x) => x.name === name);
        const b = i && shownBox(c, { ...i, ...(preview?.get(name) ?? {}) } as Instance);
        if (b) drawBox(g, v, b.a, b.b, i?.locked ? "#e5484d" : "#b393ff");
      }
      // Footprint texts selected on their own (D0326): their box, where a drag would put them.
      for (const key of st.texts ?? []) {
        const k = key.lastIndexOf("#");
        const i = top.instances.find((x) => x.name === key.slice(0, k));
        const tg = i?.pcb?.labels[Number(key.slice(k + 1))]?.geom;
        if (tg?.type !== "text") continue;
        const off = textDrag();
        const b = textBox(off ? { ...tg, at: { x: tg.at.x + off.x, y: tg.at.y + off.y } } : tg);
        drawBox(g, v, toMm({ x: b.x0, y: b.y0 }), toMm({ x: b.x1, y: b.y1 }), "#b393ff", off ? [3, 3] : []);
      }
      for (const id of st.shapes) {
        const sh = top.shapes.find((x) => x.id === id);
        const bb = sh && dbShapeBox(sh.geom);
        if (bb) drawBox(g, v, bb.a, bb.b, "#b393ff");
      }
      // Picked vias (e6, D0492).
      for (const k of st.vias ?? []) {
        const vi = top.vias?.[k];
        if (!vi) continue;
        const r = vi.diameter / 2;
        drawBox(g, v, toMm({ x: vi.at.x - r, y: vi.at.y - r }), toMm({ x: vi.at.x + r, y: vi.at.y + r }), "#b393ff");
      }
      // Proposals: marked "proposed" over the board drawn with them (D0309).
      if (after && st.compare !== "before") {
        const cu = new Map(layerRows(db).filter((l) => l.role === "conductor").map((l, i) => [l.id, i]));
        drawProposals(g, v, { before: db, after: after.db, changes, compare: st.compare, hot: hotKeys, ...(st.focus ? { focus: st.focus } : {}), dark: darkBoard(p.background), color: (id) => { const l = db.technology.layers.find((x) => x.id === id); return l ? colorOf(l, cu) : "#888"; } });
      }
      // Other overlays (registered by tools).
      for (const o of layoutOverlays()) o(g, v, c);
      // The tool's own drawing (rubber band, a path in progress…).
      layoutTool(st.tool)?.draw?.(g, v, c);
      if (st.tool !== "select") layoutTool("select")?.draw?.(g, v, c);
    });
  // Re-added (so redrawn) when the tool's redraw() bumps the tick.
  }, [layout, s.selected, s.shapes, s.vias, s.zone, s.preview, s.proposals, s.focus, s.tool, s.compare, s.measures, s.measureSel, s.ratsnest, drawPieces, after, changes, hotKeys, viewer, dark, p.background, tick, toolsVersion]);

  const tool = layoutTool(s.tool) ?? layoutTool("select");
  const pointer: PointerTool | undefined = useMemo(() => {
    // View only: Select (for info; its drag moves nothing) or Measure. Without the right to edit: Measure. A fixed
    // board (a board file) keeps the viewer's own click (pick, hover, pan) unless Measure is on.
    const t = p.fixed ? (layout && tool?.id === "measure" ? tool.pointer?.(ctx) : undefined)
      : layout && canEdit ? tool?.pointer?.(ctx) : layout && viewOnly ? (tool?.id === "measure" ? tool : layoutTool("select"))?.pointer?.(ctx) : layout ? layoutTool("measure")?.pointer?.(ctx) : undefined;
    // pointercancel: a select-drag in progress goes (e15 review); a tool's own cancel first.
    return t && { ...t, cancel: () => (t.cancel?.(), cancelSelectDrag() && ctx.redraw()) };
  }, [layout, tool, ctx, canEdit, viewOnly, p.fixed]);
  // The drag's ratsnest cache holds a layout: let it go with the editor (e15 review).
  useEffect(() => () => forgetRatsnestCache(), []);

  // Dim every layer but the active one while a drawing mode is on (mockup: "Others dim while you draw").
  const drawing = s.tool !== "select" && s.tool !== "move" && s.tool !== "drag" && s.tool !== "measure";
  const dim = useCallback((id: string) => (drawing && s.active && id !== s.active ? 0.35 : s.unpickable.has(id) ? 0.7 : 1), [drawing, s.active, s.unpickable]);
  const visible = useCallback((id: string) => !p.hidden.has(id), [p.hidden]);

  if (!layout) return <div className="panel-empty">Loading the cell's own layout…</div>;
  const rows = layerRows(layout);
  const pcb = layout.technology.kind === "pcb";
  const copperIdx = new Map(rows.filter((l) => l.role === "conductor").map((l, i) => [l.id, i]));
  const toggle = (set: Set<string>, id: string) => {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  };
  const activeL = layout.technology.layers.find((l) => l.id === s.active);
  const label = s.tool !== "select" ? (tool?.label ?? tool?.title) : situation === "layout.proposals" ? "Proposals waiting" : situation === "layout.selected" ? `${pickCount({ selected: s.selected, shapes: s.shapes, texts: s.texts ?? [], vias: s.vias ?? [], ...(s.zone !== undefined ? { zone: s.zone } : {}) }) + (s.measureSel?.length ?? 0)} selected` : undefined;

  return (
    <div className="layout-editor" ref={root} data-own-keys tabIndex={-1} onPointerDown={() => root.current?.focus({ preventScroll: true })} data-tool={s.tool} aria-label="Layout editor">
      <div className="layout-body">
        <div className="layout-canvas" onPointerDownCapture={(e) => {
          // The cards move to the left when the click was where they sit on the right, so they never cover what was just picked (e6, D0492).
          if ((e.target as Element).closest?.(".layout-cards, .proposal-bar, .layout-tool-prompt-wrap")) return;
          const r = e.currentTarget.getBoundingClientRect();
          const w = Math.min(320, Math.max(170, r.width * 0.4));
          const left = e.clientX > r.right - w - 24 ? true : e.clientX < r.left + w + 24 ? false : cardsLeft;
          if (left !== cardsLeft) setCardsLeft(left);
        }}>
          <Board2D ref={setView} board={shownBoard} side={p.side} visible={visible} highlight={p.highlight} background={p.background} grid={!!z.prefs.gridBackground?.layout} highlightColor="#ffffff" onHover={p.onHover} onPick={p.fixed && p.onPick ? p.onPick : () => undefined} keepView dim={dim} {...(s.active ? { onTop: s.active } : {})} {...(pointer ? { tool: pointer } : {})} {...(p.onMenu ? { onMenu: menuAt } : {})} />
          <LayoutProposalCard mayDecide={mayDecide} changes={changes} props={pendingProps} failed={after?.failed ?? []} hot={hotChange} setHot={setHotChange} km={km} ctx={ctx} view={view} />
          <div className="layout-hud" aria-live="polite">
            {activeL && <span className="layout-hud-layer" style={{ borderLeftColor: colorOf(activeL, copperIdx) }}>{activeL.name}{phone ? "" : " · active"}</span>}
            {/* On a phone the tool in hand is on the Tools button and the technology in the layer list (D0554). */}
            {!phone && s.tool !== "select" && <span>{tool?.title}</span>}
            {!phone && <span>{layout.technology.name}</span>}
            {s.note && !(phone && s.note.startsWith("Active layer:")) && <span className="layout-hud-note">{s.note}</span>}
          </div>
          {tool?.prompt && s.tool === tool.id && <div className="layout-tool-prompt-wrap">{tool.prompt(ctx)}</div>}
          {/* The selection card where the schematic's sits, and the Checks card under it (e6 / e7, D0492). */}
          <div className={`layout-cards${cardsLeft ? " left" : ""}`}>
            {s.tool === "measure" && <MeasureCard ctx={ctx} />}
            {!p.fixed && <LayoutCard ctx={ctx} readOnly={viewOnly || !canEdit} />}
            {p.checks}
          </div>
        </div>
        {p.sidePanel !== false && phone && p.closeSidePanel && <div className="layout-side-grip" aria-hidden {...sideWidth.grip} />}
        {p.sidePanel !== false && <aside className={`layout-side${slim ? " slim" : ""}`} aria-label="Layers" {...(!p.closeSidePanel ? {} : phone ? sideWidth.side : swipeAway(p.closeSidePanel))}>
          <section className="layout-layers" aria-label="Layers">
            {/* The technology's name stays visible; it opens Layout settings… (Stackup left the side panel, e7, D0492). */}
            <h3>Layers {slim ? null : p.fixed ? <span className="muted">{layout.technology.name}</span> : <button type="button" className="link muted layout-tech" onClick={() => openLayoutSettings(viewOnly)} title="Layout settings…: technology, stackup, board settings, rules">{layout.technology.name}</button>}
              {p.closeSidePanel && <button type="button" className="mini layout-side-close" onClick={p.closeSidePanel} aria-label="Close the layer list" title="Close (Layers in the window's row opens it again; on a touch screen: swipe it to the right)">×</button>}</h3>
            {!slim && <div className="layout-layer-head" role="row">
              <span title="Shown on the board">👁 Show</span>
              <span title="Picked by clicks and box select (shown layers can be for reference only)">👆 Select</span>
              <span />
              <span>Layer</span>
              <span>Key</span>
            </div>}
            <div className="layout-layer-list" role="listbox" aria-label="Active layer">
              {rows.map((l, i) => {
                const shown = !p.hidden.has(l.id), pick = !s.unpickable.has(l.id);
                const col = colorOf(l, copperIdx);
                return (
                  <div key={l.id} role="option" aria-selected={s.active === l.id} className={`layout-layer${s.active === l.id ? " active" : ""}${shown ? "" : " off"}`} data-layer={l.id}
                    onClick={(e) => {
                      if (e.altKey) return p.setHidden(new Set(rows.filter((x) => x.id !== l.id).map((x) => x.id)));
                      editor.set({ active: l.id, note: `Active layer: ${l.name}` });
                    }}>
                    <button type="button" className={`chip layout-eye${shown ? " on" : ""}`} aria-pressed={shown} aria-label={`Show ${l.name}`} title={shown ? `Hide ${l.name}` : `Show ${l.name}`} onClick={(e) => (e.stopPropagation(), p.setHidden(toggle(p.hidden, l.id)))}>{shown ? "👁" : "–"}</button>
                    <button type="button" className={`chip layout-pick${pick ? " on" : ""}`} aria-pressed={pick} aria-label={`Select on ${l.name}`} title={pick ? `Don't pick things on ${l.name} (keep it for reference)` : `Pick things on ${l.name}`} onClick={(e) => (e.stopPropagation(), editor.set({ unpickable: toggle(s.unpickable, l.id) }))}>{pick ? "👆" : "–"}</button>
                    <span className="layout-swatch" style={{ background: col }} aria-hidden />
                    <span className="layout-layer-name" title={`${l.id} · ${l.role}${l.side ? ` · ${l.side}` : ""}`}>{l.name}</span>
                    {!slim && <span className="muted layout-layer-key">{i < 9 ? i + 1 : ""}</span>}
                  </div>
                );
              })}
              {/* The ratsnest as a row, where KiCad keeps it (Appearance), not a chip in the row (batch 29 f1, D0496). */}
              <div className="layout-layer layout-ratsnest-row" data-ratsnest-row={s.ratsnest ? "on" : "off"} onClick={() => toggleRatsnest(ctx)} title="The connection lines still to route (Shift+N). Off: only a moved or picked part shows its nets.">
                <button type="button" className={`chip layout-eye${s.ratsnest ? " on" : ""}`} aria-pressed={!!s.ratsnest} aria-label="Show the ratsnest" title={s.ratsnest ? "Hide the ratsnest" : "Show the ratsnest"} onClick={(e) => (e.stopPropagation(), toggleRatsnest(ctx))}>{s.ratsnest ? "👁" : "–"}</button>
                <span />
                <span className="layout-swatch" style={{ background: dark ? "#b7b0d8" : "#8a82b8" }} aria-hidden />
                <span className="layout-layer-name">Ratsnest</span>
                {!slim && <span className="muted layout-layer-key" />}
              </div>
            </div>
            <p className="muted layout-hint">{phone && touchOnly() ? "Tap = active · 👁 show · 👆 selectable · drag sideways to resize or close" : touchOnly() ? "Tap = active · 👁 show · 👆 selectable · swipe right to close" : <>Click = active · 👁 show · 👆 selectable · Alt-click = only this one · + / − step · {showCombo(km.ratsnest?.[0] ?? "shift+n")} ratsnest</>}</p>
          </section>
        </aside>}
      </div>
      {phone && canEdit && s.tool === "select" &&
        <PhoneRows order={1}>
          <div className="key-strip phone-even" role="toolbar" aria-label="Edit">
            {PHONE_TOOLS.map((id) => layoutTool(id)).filter((t) => !!t).map((t) => (
              <button key={t.id} type="button" className={`chip${s.tool === t.id ? " on" : ""}`} aria-pressed={s.tool === t.id} disabled={!!t.disabled?.(ctx)} onClick={() => use(t)}>{phoneWord(t, pcb)}</button>
            ))}
          </div>
          <div className="key-strip phone-even">
            <UndoRedo canUndo={!!s.undo} canRedo={!!s.redo} undo={() => use(layoutTool("undo")!)} redo={() => use(layoutTool("redo")!)} />
          </div>
        </PhoneRows>
      }
      {!(phone && situation === "layout.idle") && <KeyStrip situation={situation} held={situation !== "layout.idle" && situation !== "layout.proposals"} {...(label ? { label } : {})} {...(phone ? { elsewhere: ["layout.fit", "layout.measure"], tool: s.tool !== "select" && tool ? phoneWord(tool, pcb) : undefined } : {})} />}
      {p.statusSlot && createPortal(<LayoutStatus ctx={ctx} pieces={pieces} error={conn.error} fixed={!!p.fixed} />, p.statusSlot)}
      {!pcb && <span hidden data-ic />}
    </div>
  );
}

function dbShapeBox(g: Parameters<typeof dbShapesAt>[0]["cells"][0]["shapes"][0]["geom"]) {
  const pts = "points" in g ? g.points : g.type === "arc" ? [g.start, g.mid, g.end] : g.type === "circle" ? [{ x: g.center.x - g.radius, y: g.center.y - g.radius }, { x: g.center.x + g.radius, y: g.center.y + g.radius }] : [g.at];
  if (!pts.length) return undefined;
  return { a: { x: Math.min(...pts.map((p) => p.x)) / 1e6, y: Math.min(...pts.map((p) => p.y)) / 1e6 }, b: { x: Math.max(...pts.map((p) => p.x)) / 1e6, y: Math.max(...pts.map((p) => p.y)) / 1e6 } };
}

/**
 * The editor's counts in the window's status line, beside "3 parts · …" (e6, D0492): the unrouted nets from the background
 * connectivity (batch 29 f1, D0496: "N nets unrouted"; "ratsnest: computing…" until the worker is done; a click turns
 * the lines on or off, its tooltip lists the nets; the same value the agent's get_layout_parts reads, D0324) and what
 * tools add (a route in progress, an autoroute running). A board file (fixed) shows the ratsnest only.
 */
function LayoutStatus({ ctx, pieces, error, fixed }: { ctx: ToolContext; pieces: ReadonlyMap<string, string> | undefined; error: string | undefined; fixed: boolean }) {
  const s = useEditor();
  const r = useMemo(() => (s.layout && pieces ? ratsnestSummary(s.layout, pieces) : undefined), [s.layout, pieces]);
  const items = fixed ? [] : layoutStatusItems().map((i) => ({ id: i.id, body: i.render(ctx) })).filter((i) => i.body);
  const words = r ? (r.nets.length ? `${r.nets.length} net${r.nets.length === 1 ? "" : "s"} unrouted` : "all nets routed") : "";
  const tip = r ? `${r.text}${r.nets.length ? `\n${r.nets.slice(0, 30).join(", ")}${r.nets.length > 30 ? ` and ${r.nets.length - 30} more` : ""}` : ""}\nClick to ${s.ratsnest ? "hide" : "show"} the lines (Shift+N).` : "";
  return (
    <>
      {s.layout && !r && error === undefined && <span className="layout-status-item" data-ratsnest="computing"> · ratsnest: computing…</span>}
      {s.layout && !r && error !== undefined && <span className="layout-status-item" data-ratsnest="unavailable" title={`Connectivity couldn't be worked out for this layout: ${error}`}> · ratsnest: unavailable</span>}
      {r && (
        <span className="layout-status-item" data-ratsnest={r.connections} data-unrouted={r.nets.length}>
          {" · "}
          <button type="button" className="link" title={tip} onClick={() => toggleRatsnest(ctx)}>{words}</button>
          {r.connections ? <span className="muted"> (ratsnest: {r.connections} connection{r.connections === 1 ? "" : "s"} to make, {r.lengthMm.toFixed(1)} mm)</span> : null}
        </span>
      )}
      {items.map((i) => <span key={i.id} className="layout-status-item" data-status={i.id}> · {i.body}</span>)}
    </>
  );
}

/**
 * The schematic's proposals card on the board (D0310): who proposes what, Keep / Drop (all pending),
 * Before / After held ([ / ]), the ▾ list of each part, track, via and pour (hover lights it, click shows it).
 */
function LayoutProposalCard(p: { mayDecide: boolean; changes: ReturnType<typeof layoutChanges>; props: ReturnType<typeof useEditor>["proposals"]; failed: string[]; hot: string | undefined; setHot(k: string | undefined): void; km: Record<string, readonly string[]>; ctx: ToolContext; view: { current: ViewHandle | null } }) {
  const s = useEditor();
  const editor = useEditorStore();
  const viewOnly = !!p.ctx.viewOnly?.() && !p.mayDecide;
  const [hiddenFor, setHiddenFor] = useState<Set<string>>();
  const ids = p.props.map((x) => x.id);
  const hidden = !!hiddenFor && ids.every((id) => hiddenFor.has(id));
  const keys = (a: string) => (p.km[a] ?? []).map((k) => showCombo(k)).join("/") || "(no key)";
  const who = [...new Set(p.props.map((x) => agentName(x.by.id, x.by)))].join(", ");
  const why = [...new Set(p.props.map((x) => x.why))].join(" · ");
  const decide = (decision: "accepted" | "rejected") => void decideProposal(p.ctx.client, { names: "all", decision });
  const pick = (key: string) => {
    const list = key.startsWith("kind:") ? p.changes.filter((c) => `kind:${c.kind}` === key) : p.changes.filter((c) => c.key === key);
    const part = list.length === 1 ? list[0]!.part : undefined;
    if (part) (editor.set({ focus: part, selected: [part] }), editor.viewer.highlight([part]));
    // The view stays where the person left it (Q0044): the part is highlighted where it is (off screen: the edge marker).
  };
  const big = bigList(p.changes);
  const line = (c: (typeof p.changes)[number]) => ({ key: c.key, mark: c.mark, text: c.text, ...(c.title ? { title: c.title } : {}) });
  return (
    <ProposalCard
      count={p.changes.length}
      hidden={hidden}
      onHide={() => setHiddenFor(new Set(ids))}
      onShow={() => setHiddenFor(undefined)}
      title={<>{who} proposes {changeCounts(p.changes)}</>}
      titleTip={why}
      what="the board"
      compare={s.compare}
      setCompare={(c) => editor.set({ compare: c })}
      beforeKeys={keys("compareBefore")}
      afterKeys={keys("compareAfter")}
      hint={<>{viewOnly ? "· view only" : <>· {keys("keepProposal")} keep · {keys("dropProposal")} drop</>}{p.failed.length ? ` · ${p.failed.length} no longer applies (not drawn)` : ""}</>}
      {...(viewOnly ? {} : { onKeep: () => decide("accepted"), onDrop: () => decide("rejected") })}
      hot={p.hot}
      setHot={p.setHot}
      onPick={pick}
      listTip="light it up on the board; click to show it"
      {...(big ? { groups: changeGroupsOf(p.changes).map((g) => ({ key: g.key, name: g.name, lines: g.lines.map(line) })) } : { lines: p.changes.map(line) })}
    />
  );
}
