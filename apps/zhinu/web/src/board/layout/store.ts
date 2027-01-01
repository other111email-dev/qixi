/**
 * The layout editor's state in the page (D0260): the design's own board (layout.get, live by "layout"
 * events), and what the person is doing here: the selection, the active layer, which layers are
 * selectable (👆), the tool, a drag in progress. Edits never change the database here: they go to the
 * session as `layout.edit` (D0004) and come back as a new revision.
 */
import { boardFromLayout, type FollowingTrack, type Instance, type Layout, type LayoutMeasurement, type NmPoint, type PlaceOp, type TechLayer, topCell } from "@zhinu/board";
import type { LayoutProposal, LayoutState, SessionClient } from "@zhinu/core";
import { createContext, useContext, useSyncExternalStore } from "react";
import { type BoardViewer, boardViewer } from "../api.ts";

export interface EditorState {
  designId?: string;
  layout: Layout | null;
  proposals: LayoutProposal[];
  rev: number;
  undo?: string;
  redo?: string;
  /** Selected instances (by name) and shapes (by id), in the top cell. */
  selected: string[];
  shapes: string[];
  /** Selected footprint texts on their own (D0326), as "R1#0" (instance name # index in its labels). */
  texts?: string[];
  /** Selected vias, by index in the top cell (e6, D0492). */
  vias?: number[];
  /** The picked pour (zone), by index in the top cell (e6, D0492; was the Pours section's pick). */
  zone?: number;
  /** The pad clicked on the one selected part, "R1.2": the card shows the pad (e6, D0492). */
  pad?: string;
  /** The active layer (drawing goes here; others dim while drawing). */
  active?: string;
  /** Layers shown for reference but not picked by clicks and box select (👆 off). */
  unpickable: Set<string>;
  /** The tool on the left button: "select" or a registered tool's id. */
  tool: string;
  /** Instances drawn where they'd be (a drag, Move / Drag), not where they are. */
  preview?: Map<string, Instance>;
  /** Proposed part the person is looking at (N). */
  focus?: string;
  /** Last message for the status line. */
  note?: string;
  busy?: boolean;
  /** Before / After held on the proposals card or with [ / ] (D0310): the board without / with only the proposals. */
  compare?: "before" | "after";
  /** Pours drawn filled (default) or as outlines only (D0288). */
  zoneView?: "filled" | "outline";
  /** Kept measurements (e11, D0495), each re-measured by the session (`layout.measure.get`). */
  measures?: LayoutMeasurement[];
  /** Selected kept measurements, by id (Select on a line or label; Delete removes them, D0138). */
  measureSel?: string[];
  /**
   * The whole ratsnest drawn (Shift+N, find a command, the Layers panel's Ratsnest row; batch 29 f1, D0496). Off by
   * default: then only the moments show lines (a part moved or picked, a placement proposal).
   */
  ratsnest?: boolean;
}

const initial = (): EditorState => ({ layout: null, proposals: [], rev: -1, selected: [], shapes: [], unpickable: new Set(), tool: "select" });

/**
 * One editor store per layout window (batch 28 e3, D0488): the layout itself is the session's (one undo stack on the
 * server, the same revision in every window on the cell), but the selection, the active layer, the tool and the 👆
 * choices stay with the window. Each store opens its board in its window's viewer.
 */
export interface EditorStore {
  readonly viewer: BoardViewer;
  get(): EditorState;
  set(patch: Partial<EditorState>): void;
  subscribe(l: () => void): () => void;
}
interface StoreImpl extends EditorStore {
  loading?: Promise<void> | undefined;
}
const stores = new Map<string, StoreImpl>();
/** The editor store of a window's viewer (made on first ask). */
export function editorFor(viewer: BoardViewer): EditorStore {
  let st = stores.get(viewer.id);
  if (st && st.viewer === viewer) return st;
  let state = initial();
  const ls = new Set<() => void>();
  st = {
    viewer,
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const l of ls) l();
    },
    subscribe(l) {
      ls.add(l);
      return () => void ls.delete(l);
    },
  };
  stores.set(viewer.id, st);
  return st;
}
/** Let a closed window's store go. */
export function dropEditor(viewer: BoardViewer): void {
  const st = stores.get(viewer.id);
  if (!st) return;
  stores.delete(viewer.id);
  if (current === st) setCurrentEditor(editorFor(boardViewer));
}

/** The store of the layout window last pressed in (its keys, tools and commands are the ones that act). */
let current: StoreImpl = editorFor(boardViewer) as StoreImpl;
const currentListeners = new Set<() => void>();
export function setCurrentEditor(st: EditorStore): void {
  if (current === st) return;
  current = st as StoreImpl;
  for (const l of currentListeners) l();
}
export const currentEditor = (): EditorStore => current;
export function onCurrentEditor(l: () => void): () => void {
  currentListeners.add(l);
  return () => void currentListeners.delete(l);
}
/** Whether this store is the one in front (registers its commands and situation). */
export const useIsCurrentEditor = (st: EditorStore): boolean => useSyncExternalStore(onCurrentEditor, () => current === st, () => current === st);

/** The window in front's store: what tools read and change (they run in the window last pressed in). */
export const editor = {
  get: (): EditorState => current.get(),
  set: (patch: Partial<EditorState>): void => current.set(patch),
  subscribe: (l: () => void): (() => void) => current.subscribe(l),
  /** The viewer of the window in front (highlights, markers, framing). */
  viewer: (): BoardViewer => current.viewer,
};
/** The store of the layout editor around (a context), else the window in front's. */
export const EditorContext = createContext<EditorStore | undefined>(undefined);
export const useEditor = (): EditorState => {
  const st = useContext(EditorContext) ?? current;
  return useSyncExternalStore(st.subscribe, st.get, st.get);
};
/** The store of the layout editor around, else the window in front's. */
export const useEditorStore = (): EditorStore => useContext(EditorContext) ?? current;

/** The conductor layers first, as the technology orders them, then the rest. */
export function layerRows(l: Layout): TechLayer[] {
  return [...l.technology.layers].sort((a, b) => (a.role === "conductor" ? 0 : 1) - (b.role === "conductor" ? 0 : 1) || a.order - b.order || a.id.localeCompare(b.id));
}

/** The board view's copy of the layout: pours without their fill when shown as outlines only (D0288). */
export function boardOf(l: Layout, st: EditorStore = current): ReturnType<typeof boardFromLayout> {
  const b = boardFromLayout(l);
  return st.get().zoneView === "outline" ? { ...b, zones: b.zones.map((z) => ({ ...z, polygons: [] })) } : b;
}

/**
 * The drag in progress (e15, D0487): where the dragged parts would go, while the pointer moves. Kept out of the
 * store so a move doesn't render the editor; the overlays read it, and the drop puts it in `preview`.
 */
export const liveDrag: { value: Map<string, Instance> | undefined } = { value: undefined };
/**
 * The tracks following a Drag (batch 36 q1, KiCad's Drag): their new geometry while the pointer moves and until the
 * server's layout arrives. Drawn only while there is a drag preview; a new layout clears it.
 */
export const liveTracks: { value: FollowingTrack[] | undefined } = { value: undefined };

/** Where the picked items are in the new list: by id, since teardrops and stitching come and go in it (D0551); by place without one. */
function movedTo(was: readonly { id?: string | undefined }[] | undefined, now: readonly { id?: string | undefined }[] | undefined, picks: readonly number[]): number[] {
  return picks.flatMap((k) => {
    const id = was?.[k]?.id, i = id ? (now ?? []).findIndex((x) => x.id === id) : k;
    return i >= 0 && i < (now?.length ?? 0) ? [i] : [];
  });
}
/** The card's picks that still exist in a new revision (e6, D0492): vias and the pour, the pad with its part. */
function keptPicks(was: EditorState, s: LayoutState): Pick<EditorState, "vias" | "zone" | "pad"> {
  if (was.designId !== s.designId || !s.layout) return { vias: [], zone: undefined, pad: undefined };
  const top = topCell(s.layout);
  const old = was.layout ? topCell(was.layout) : undefined;
  const pad = was.pad && was.selected.includes(was.pad.slice(0, was.pad.lastIndexOf("."))) && top.instances.some((i) => i.name === was.pad!.slice(0, was.pad!.lastIndexOf("."))) ? was.pad : undefined;
  return { vias: movedTo(old?.vias, top.vias, was.vias ?? []), zone: was.zone === undefined ? undefined : movedTo(old?.zones, top.zones, [was.zone])[0], pad };
}

/** Fetch the layout and show its board in the store's window (projected here: no second round trip for the board). */
export function loadLayout(client: SessionClient, store: EditorStore = current): Promise<void> {
  const st = store as StoreImpl;
  if (st.loading) return st.loading;
  st.loading = client.call("layout.get", {}).then((s: LayoutState) => {
    const was = st.get();
    liveDrag.value = undefined; // a new layout: a drag's preview of the old one goes (e15 review)
    liveTracks.value = undefined;
    const active = !s.layout ? undefined : (was.active && s.layout.technology.layers.some((x) => x.id === was.active) ? was.active : layerRows(s.layout).find((x) => x.role === "conductor")?.id);
    const names = new Set(s.layout ? topCell(s.layout).instances.map((i) => i.name) : []);
    st.set({ designId: s.designId, layout: s.layout, proposals: s.proposals, rev: s.rev, undo: s.undo, redo: s.redo, active, selected: was.designId === s.designId ? was.selected.filter((n) => names.has(n)) : [], texts: was.designId === s.designId ? (was.texts ?? []).filter((t) => names.has(t.slice(0, t.lastIndexOf("#")))) : [], shapes: was.designId === s.designId ? was.shapes : [], ...keptPicks(was, s), preview: undefined });
    // Opening it says when a pour's copper is old or missing (batch 47): fab files are refused until it is refilled.
    // So does a cell's layout placed here that has changed since (D0541); the fab files carry the same words.
    if ((s.flips || s.pours || s.cellsOld) && was.designId !== s.designId) st.set({ note: [s.flips, s.pours, s.cellsOld].filter(Boolean).join(" ") });
    if (s.layout) st.viewer.openBoard(boardOf(s.layout, st), { reveal: false, designId: s.designId, from: "layout" });
  }).finally(() => (st.loading = undefined));
  return st.loading;
}

/**
 * A layout that is only looked at (batch 28 e3: a board file, fab files, a KiCad board read in): the editor's look
 * (layers, colours, Select for info) over a board with no cell layout behind it. Nothing is loaded or sent.
 */
export function showFixedLayout(store: EditorStore, layout: Layout): void {
  const was = store.get();
  if (was.layout === layout) return;
  const active = was.active && layout.technology.layers.some((x) => x.id === was.active) ? was.active : layerRows(layout).find((x) => x.role === "conductor")?.id;
  store.set({ ...initial(), unpickable: was.unpickable, layout, active });
}

/** Send ops to the session; the "layout" event brings the new revision. */
export async function edit(client: SessionClient | undefined, ops: PlaceOp[], why?: string): Promise<string | undefined> {
  if (!client || !ops.length) return undefined;
  const editor = current;
  try {
    const r = await client.call("layout.edit", { ops, ...(why ? { why } : {}) });
    editor.set({ note: r.text.split("\n")[0] });
    await loadLayout(client, editor);
    return r.text;
  } catch (e) {
    // Refused: the dropped preview goes, the following tracks' with it (q1 review).
    liveTracks.value = undefined;
    editor.set({ note: (e as Error).message, preview: undefined });
    window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: (e as Error).message }));
    return undefined;
  }
}

/** Any other layout call with the same error handling. */
export async function call<M extends "layout.undo" | "layout.redo" | "layout.autoplace" | "layout.decide" | "layout.placeBySchematic" | "layout.placeCells" | "layout.updateCells" | "layout.start" | "layout.exportKicad" | "layout.setTechnology">(client: SessionClient | undefined, method: M, params: Parameters<SessionClient["call"]>[1] & object): Promise<string | undefined> {
  if (!client) return undefined;
  const editor = current;
  editor.set({ busy: true });
  try {
    const r = (await client.call(method as never, params as never)) as { text?: string; file?: string; drc?: { text: string } };
    const text = r.text ?? (r.file ? `Wrote ${r.file}.${r.drc ? ` ${r.drc.text}` : ""}` : "");
    editor.set({ note: text.split("\n")[0] });
    await loadLayout(client, editor);
    return text;
  } catch (e) {
    editor.set({ note: (e as Error).message });
    window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: (e as Error).message }));
    return undefined;
  } finally {
    editor.set({ busy: false });
  }
}

/**
 * Keep or drop proposals (layout.decide) the way the board view does it (D0318): a keep that would route a
 * net a second time asks ("Replace the existing route for +5V, GND?": OK takes the old route off first,
 * Cancel keeps nothing), and a keep that would short nets is refused with the short ringed on the board.
 */
export async function decideProposal(client: SessionClient | undefined, params: { names: "all" | string[]; decision: "accepted" | "rejected"; proposal?: string }): Promise<string | undefined> {
  if (!client) return undefined;
  const editor = current;
  const boardViewer = editor.viewer;
  editor.set({ busy: true });
  const toast = (t: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: t }));
  try {
    let r = await client.call("layout.decide", params);
    if (r.ask) {
      const yes = window.confirm(`Replace the existing route for ${r.ask.nets.join(", ")}?\n\nThe board already routes ${r.ask.nets.length === 1 ? "this net" : "these nets"}. OK takes the old tracks and vias off and keeps the new route; Cancel keeps nothing.`);
      if (!yes) {
        editor.set({ note: "Not kept: the old route stays." });
        return undefined;
      }
      r = await client.call("layout.decide", { ...params, replace: true });
    }
    boardViewer.setMarkers("layout-shorts", (r.shorts ?? []).map((x, i) => ({ id: `short-${i}`, at: { point: { x: x.at.x / 1e6, y: x.at.y / 1e6 } }, color: "var(--danger, #d33)", style: "ring" as const, label: `short ${x.nets.join(" / ")}` })));
    if (r.shorts?.length) {
      boardViewer.reveal(); // the shorts are marked where they are; the view stays (Q0044)
      toast(r.text);
    }
    editor.set({ note: r.text.split("\n")[0] });
    await loadLayout(client, editor);
    return r.text;
  } catch (e) {
    editor.set({ note: (e as Error).message });
    toast((e as Error).message);
    return undefined;
  } finally {
    editor.set({ busy: false });
  }
}

export const nm = (mm: number) => Math.round(mm * 1e6);
export const toNm = (p: { x: number; y: number }): NmPoint => ({ x: nm(p.x), y: nm(p.y) });
export const toMm = (p: NmPoint) => ({ x: p.x / 1e6, y: p.y / 1e6 });
