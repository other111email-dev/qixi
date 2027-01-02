/**
 * A cell per window (batch 25 L7, D0456, superseding D0189's "one open design per connection" as the page's rule).
 * Ben, 2026-12-03: "design only lives in windows and items".
 *
 * Each schematic and layout window holds its cell in its dock parameters (`cell`). The page's own session connection
 * (context.tsx, `z.src`) is on the cell of the window last focused, so what has no window of its own (Simulate, Lab,
 * Library, the chat, the Workspace) follows the front cell. A window on another cell opens a session connection of its
 * own (live.ts, `scoped`): the server keeps that cell for it as it keeps a browser window's (D0189), with its own
 * changes, selection and presence; two windows on the same cell share it. This component gives the window's contents
 * the page's context with that cell's design in it, so the schematic and the layout views work unchanged.
 */
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { chatStore } from "./chat-host.ts";
import { type Zhinu, useDesignDerived, useZhinu, ZhinuContext } from "./context.tsx";
import { OPENING, openingStatus } from "./cell-loaded.ts";
import { useDesignSource } from "./live.ts";

/** The window's cell: "" = an empty window (its title is the search, L7), undefined = not decided yet (follows the page). */
export interface WindowCell {
  cell: string | undefined;
  panelId?: string;
  setCell(id: string): void;
  /** The page's own (front) cell. */
  main: string;
  /** Bring the window to the front in the dock. */
  activate?(): void;
  /** The title search's actions with nothing typed (New cell…, Import…; the old design menu's, D0456). */
  actions: { id: string; label: string; title?: string; example?: boolean; hides?: string; note?: string; waiting?: boolean; run(): void }[];
}
export const CellOfWindow = createContext<WindowCell | undefined>(undefined);
/**
 * The actions the title search offers; the app says them (they need its state). The windows that list them hear of a new
 * list: with no cell open nothing else draws them again, and the examples stayed at "Loading…" (batch 49).
 */
let actions: WindowCell["actions"] = [];
const actionFns = new Set<() => void>();
export const barActions = {
  get: () => actions,
  set(list: WindowCell["actions"]) {
    if (list === actions) return;
    actions = list;
    for (const f of actionFns) f();
  },
  subscribe(f: () => void) {
    actionFns.add(f);
    return () => void actionFns.delete(f);
  },
};
export const useBarActions = () => useSyncExternalStore(barActions.subscribe, barActions.get);
export const useWindowCell = () => useContext(CellOfWindow);

/** Every schematic / layout window's cell and sheet, for the chat (what is open, D0456) and the title search's Workspace group. */
export interface OpenWindow {
  id: string;
  kind: "schematic" | "layout";
  cell: string;
  /** The cell's name as shown. */
  place?: string;
  /** The sheet (page) shown, by its name. */
  sheet?: string;
  /** The page shown, by its instance path (step cards, D0493: which window shows a step's page). */
  path?: string;
  /** Turned to view only (batch 28 e3, D0488): the chat tells the agent, which then asks or says before editing. */
  viewOnly?: boolean;
}
/**
 * The main layout window (D0071): not in `openWindows` (it shows the page's cell and must never lead it; listing it
 * there looped renders when the page moved, batch 28 e2e), but its cell and View only are read here by the chat and
 * the Workspace tree (D0488).
 */
export const mainLayoutWindow: { value: { cell: string; place?: string; viewOnly: boolean } | undefined } = { value: undefined };
let wins: OpenWindow[] = [];
let front: string | undefined;
const fns = new Set<() => void>();
const ping = () => {
  for (const f of fns) f();
};
export const openWindows = {
  get: () => wins,
  /** The window in front, once it is listed: one just opened is put in front before it has mounted, and may mount again. */
  front: () => (front !== undefined && wins.some((w) => w.id === front) ? front : undefined),
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
  set(w: OpenWindow) {
    const i = wins.findIndex((x) => x.id === w.id);
    const was = wins[i];
    if (was && was.cell === w.cell && was.place === w.place && was.sheet === w.sheet && was.path === w.path && was.kind === w.kind && !!was.viewOnly === !!w.viewOnly) return;
    wins = i >= 0 ? wins.map((x, j) => (j === i ? w : x)) : [...wins, w];
    ping();
  },
  remove(id: string) {
    if (!wins.some((x) => x.id === id)) return;
    wins = wins.filter((x) => x.id !== id);
    ping();
  },
  focus(id: string) {
    if (front === id) return;
    front = id;
    ping();
  },
};
export function useOpenWindows(): OpenWindow[] {
  return useSyncExternalStore(openWindows.subscribe, openWindows.get);
}

/** What the window shows while its own connection loads after the page moved to another cell: the last view, read-only. */
function frozen(z: Zhinu): Zhinu {
  const { client: _c, ...rest } = z.src;
  return { ...z, src: { ...rest, status: OPENING } as Zhinu["src"] };
}

export function CellScope({ cell, panelId, setCell, activate, children }: { cell: string | undefined; panelId?: string; setCell(id: string): void; activate?(): void; children: ReactNode }) {
  const outer = useZhinu();
  const main = outer.src.designId;
  const live = outer.src.mode === "live";
  /** Once the window needs a connection of its own it keeps it (switching back and forth then costs nothing). */
  const [own, setOwn] = useState(false);
  // The window in front leads the page: when its cell changes, the page's connection moves there (App's focus follow),
  // so it needs no connection of its own for that. Opening one too loaded the cell twice on every switch (batch 41 z1:
  // a second hello, cell.open and state.get, 2.4 MB for video, on the way to the first drawing). While the chat's agent
  // is answering the page doesn't follow (App), so then the window opens its own as before.
  const leads = useSyncExternalStore(openWindows.subscribe, () => !!panelId && openWindows.front() === panelId);
  const answering = useSyncExternalStore(chatStore.subscribe, () => chatStore.running);
  const needOwn = live && !!cell && cell !== main && !(leads && !answering);
  useEffect(() => {
    if (needOwn) setOwn(true);
  }, [needOwn]);
  // Offline (no session server: designs kept on this device, D0051) there is one engine, the page's: a window that
  // picks another cell moves the page there (as the old pill did); a window left on another cell shows its last view
  // until it is focused again (App's focus follow).
  const openOuter = useRef(outer.src.open);
  openOuter.current = outer.src.open;
  useEffect(() => {
    if (outer.src.mode !== "offline" || !cell || cell === outer.src.designId) return;
    openOuter.current(cell);
  }, [cell]);
  const src = useDesignSource(cell ?? "", { scoped: true, enabled: own });
  // Open the window's cell on its connection. When the session moves the connection itself (an agent working with
  // this window opened another cell, D0190), the window follows: its cell becomes that one.
  const asked = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!own || !cell) return;
    if (src.designId === cell) return void (asked.current = cell);
    if (asked.current === cell && src.designId) return setCell(src.designId);
    asked.current = cell;
    src.open(cell);
  }, [own, cell, src.designId]);
  const d = useDesignDerived(own ? src.project : undefined);
  const last = useRef<Zhinu | undefined>(undefined);
  if (!own && cell !== undefined && cell === main && outer.project && (!outer.src.projectId || outer.src.projectId === cell)) last.current = outer;

  const value = useMemo((): Zhinu => {
    if (cell === undefined) return outer;
    // The page is on this cell but still has the one it left loaded (a switch, until its state arrives): nothing drawn
    // yet, never the old cell under this one's name (batch 41 z1; it showed for the ~4 s of a KiCad file's import).
    // `failed`: the page is on this cell and its open failed (review rb: "Opening…" stayed for good, the error hidden).
    const opening = (failed = false) => {
      const { project: _p, netlist: _n, ...rest } = outer;
      return { ...rest, src: { ...outer.src, designId: cell, status: openingStatus(failed ? outer.src.status : "") }, netOfPin: new Map(), instances: [], sheetPaths: {}, erc: undefined } as Zhinu;
    };
    if (cell === "") {
      const { project: _p, netlist: _n, ...rest } = outer;
      return { ...rest, src: { ...outer.src, designId: "", status: "" }, netOfPin: new Map(), instances: [], sheetPaths: {}, erc: undefined };
    }
    if (!own) {
      if (cell === main) return outer.project && outer.src.projectId && outer.src.projectId !== cell ? opening(true) : outer;
      // The window in front while the page moves to its cell: nothing drawn until it is there (never the cell it
      // left under the new cell's name); a window left behind on its cell keeps its last view.
      if (last.current && (!(leads && !answering) || last.current.src.designId === cell)) return frozen(last.current);
      return opening();
    }
    if (src.project && src.designId === cell) {
      const { project, ...restSrc } = src;
      const { netlist: _n, ...rest } = outer;
      return {
        ...rest,
        src: { ...restSrc, ...(project ? { project } : {}) } as Zhinu["src"],
        project,
        ...(d.netlist ? { netlist: d.netlist } : {}),
        netOfPin: d.netOfPin,
        instances: d.instances,
        sheetPaths: d.savedPaths,
        sheetName: d.sheetNameOf,
        authorOf: (id) => project.provenance[id]?.createdBy as never,
        // The electrical check's markers are the front cell's (the page's); this window's cell has none on.
        erc: undefined,
      };
    }
    if (last.current && last.current.src.designId === cell) return frozen(last.current);
    const { project: _p, netlist: _n, ...rest } = outer;
    return { ...rest, src: { ...src, status: src.status || OPENING }, netOfPin: new Map(), instances: [], sheetPaths: {}, erc: undefined };
  }, [cell, own, main, outer, src, d, leads, answering]);

  const offered = useBarActions();
  const ctl = useMemo((): WindowCell => ({ cell, ...(panelId ? { panelId } : {}), setCell, main, ...(activate ? { activate } : {}), actions: offered }), [cell, panelId, setCell, main, activate, offered]);
  return (
    <CellOfWindow.Provider value={ctl}>
      <ZhinuContext.Provider value={value}>{children}</ZhinuContext.Provider>
    </CellOfWindow.Provider>
  );
}
