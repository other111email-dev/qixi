/**
 * Niulang's 3D windows inside another page's window frame (batch 50 item 3, Qixi Q0089): Zhinü's. The same windows as
 * Niulang's own page (App.tsx), from the same components, state, keys and forms; the page around them says which cell
 * each window shows, and does what belongs to a page (its dock, its chat, its settings).
 *
 *  - `NiulangHost` holds what Niulang's page holds in `Connected`: the list of cells and one cell state per window. The
 *    page mounts it once, while one of these windows is open; it draws nothing. Unmounted, all of it goes.
 *  - `NiulangView`, `NiulangSketch`, `NiulangDrawing` and `NiulangLibrary` are the windows. They sit elsewhere in the page (each in its dock panel, or in a
 *    popped-out window), so they read the host through a store, not through React's context.
 *
 * **Which cell an edit goes to.** A window's cell is the page's to say (`HostPage.windows`), never the window's own. When it
 * changes, whatever was open on the cell before it (a tool, a half-typed form) is put away, not carried over; a sketch
 * window names its part itself and stays on it.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { SketchSupport } from "@niulang/core";
import { type Actor, keymapOf, type NiulangAction, type NiulangKeymap, type Prefs } from "@zhinu/core";
import { drawMode, handleAppKey, type InkStore, lazyPanel, registerCommands, type ShellTheme } from "@qixi/workbench";
import "./niulang.css";
import { type CallsWrapper, wrapCalls } from "./calls.ts";
import { drawingCommands } from "./drawing-open.ts";
import { EngineNote } from "./engine-note.tsx";
import { KeymapCtx, NIULANG_APP_ACTIONS } from "./keys.tsx";
import { ViewWindow } from "./panels.tsx";
import type { NiulangClient } from "./session.ts";
import { NiulangSettingsCtx, type NiulangSettingsValue } from "./settings.tsx";
import { BESIDE_VIEW_EVENT } from "./sketch-open.tsx";
import { OnItsPart } from "./sketch-part.tsx";
import { type CellSlot, NiulangCtx, type NiulangState, SlotsCtx, useAppState, useCellState } from "./state.tsx";
import { tabInkKeep } from "./ink-unsaved.ts";
import { type KbCall, type KbInkEvents, kbInkStore, type NiulangInkStore } from "./stores.ts";
import { useWalkPlay } from "./walkthrough-open.tsx";
import { cellsShown, putAllAway, putAside, putStrayAway, undoShown, useWindowAddons, windowKeys } from "./windows-core.tsx";
import { unfinished } from "./unfinished.ts";
import { frontView, VIEW_IDS } from "./windows.ts";

const SketchPanel = lazyPanel(() => import("./sketcher.tsx"), "SketchPanel");
const DrawingPanel = lazyPanel(() => import("./drawing-panel.tsx"), "DrawingPanel");
const LibraryPanel = lazyPanel(() => import("./library-panel.tsx"), "LibraryPanel");

/** What a sketch window is on (sketch-open.tsx `openSketch`): the part is named here, whatever cell is open. */
export interface SketchParams { sketch: string; item: string; support?: SketchSupport; title?: string }

/** The cell a 3D window shows, as the page has it. */
export interface HostWindow {
  /** "" : none yet (its title is the search). */
  cell: string;
  view?: "breadboard" | undefined;
  asked?: number | undefined;
  /** Another cell picked in the window. */
  open(id: string, view?: "breadboard"): void;
  /** The window stays on a cell of its own while the page's is another: back to the page's. */
  follow?: (() => void) | undefined;
}

/** What the page around the windows gives them. */
export interface HostPage {
  /** The page's own connection to the session (Zhinü's), Niulang's methods on it. */
  client: NiulangClient;
  me: Actor;
  dark: boolean;
  theme: { choice: ShellTheme; set(c: ShellTheme): void };
  prefs: Prefs;
  setPrefs(patch: Prefs): void;
  /** The add-ons that are on. */
  features: readonly string[];
  /** The open 3D windows, by panel id (`view`, `view:1`…). */
  windows: Readonly<Record<string, HostWindow>>;
  /** The window of Niulang's last in front: a 3D window, or a sketch and its part, or a drawing (`item` ""). */
  front: { view?: string | undefined; sketch?: { id: string; item: string } | undefined };
  /** Whether that window has the page's keys now (else a schematic or another window has). */
  keys: boolean;
  /** A list or dialog of the page that takes the keys itself is open. */
  blocked(): boolean;
  help(): void;
  /** A window asked for by name (Niulang's names: `view`, `chat`, `sketch:<id>`, `knowledge`, …). */
  panel(id: string, params?: Record<string, unknown>): void;
  /** A cell to show in a 3D window, asked for where none is open (a part placed from the library into a new assembly). */
  openCell(id: string, view?: "breadboard"): void;
  /** Put this window beside the 3D window, so both show. */
  beside(id: string): void;
  sessionMap(): void;
  say(text: string): void;
}

interface Live { slots: NiulangState[]; state: NiulangState; keymap: NiulangKeymap; settings: NiulangSettingsValue; ink: NiulangInkStore; client: NiulangClient }

let live: Live | undefined;
const subs = new Set<() => void>();
const publish = (l: Live | undefined) => { live = l; for (const f of subs) f(); };
const useLive = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => live);

/** The page's client with Niulang's reads kept and shared (calls.ts), one per connection however often the windows close and open. */
const wrapped = new WeakMap<object, CallsWrapper<NiulangClient>>();
function callsOf(client: NiulangClient): NiulangClient {
  let w = wrapped.get(client);
  if (!w) wrapped.set(client, (w = wrapCalls(client, { shown: (forget) => document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") forget(); }) })));
  return w.client;
}

/** What a key does with one of these windows in front: true when the key is theirs (done, or left to the window or the browser). */
export interface HostKeys {
  take(e: KeyboardEvent): boolean;
  /** Whether this 3D window has something half done, so it isn't given to another cell. */
  busy(panelId: string): boolean;
}


/** `onKeys`, `onInk`: what the page needs of the host while it is there; undefined when it goes. */
export function NiulangHost({ page, onKeys, onInk }: { page: HostPage; onKeys(k: HostKeys | undefined): void; onInk(ink: InkStore | undefined): void }) {
  const client = useMemo(() => callsOf(page.client), [page.client]);
  const app = useAppState(client, page.me, page.dark);
  const asked = Math.max(0, (VIEW_IDS as readonly string[]).indexOf(page.front.view ?? ""));
  // The window in front, or any that is there: the one in front may have just closed.
  const front = page.windows[VIEW_IDS[asked]!] ? asked : Math.max(0, VIEW_IDS.findIndex((v) => !!page.windows[v]));
  const none: HostWindow = { cell: "", open: page.openCell };
  const slot = (i: number): CellSlot => {
    const w = page.windows[VIEW_IDS[i]!] ?? none;
    return { index: i, front: front === i, url: false, keys: page.keys && !page.front.sketch, given: { cell: w.cell || undefined, open: w.open, view: w.view, at: w.asked, follow: w.follow } };
  };
  const s0 = useCellState(app, slot(0));
  const s1 = useCellState(app, slot(1));
  const s2 = useCellState(app, slot(2));
  const s3 = useCellState(app, slot(3));
  const slots = [s0, s1, s2, s3];
  const state = slots[front]!;
  frontView.set(front);
  const now = useRef({ page, state, slots });
  now.current = { page, state, slots };

  // The tools and forms are one page's, on the window in front. Another window in front, or another cell in it, and they
  // are put away before anything of the new cell shows: nothing half-typed goes on to a cell it wasn't meant for.
  const cell = page.windows[VIEW_IDS[front]!]?.cell ?? "";
  // One that waits for a click in the picture goes on when only the window in front is another (Q0105).
  const shown = VIEW_IDS.map((v) => page.windows[v]?.cell ?? "");
  const was = useRef({ front, cell });
  useLayoutEffect(() => {
    const { front: f, cell: other } = was.current;
    was.current = { front, cell };
    if (f === front && other === cell) return void putStrayAway(shown);
    if ((f !== front || !other ? putAside(shown) : putAllAway()) && other && other !== cell) {
      const title = now.current.state.items.find((i) => i.id === other)?.title ?? other;
      now.current.page.say(`The 3D window left ${title}: the tool or form open on it was closed, nothing of it was kept.`);
    }
  }, [front, cell, shown.join("\n")]);
  useLayoutEffect(() => () => void putAllAway(), []);

  useWindowAddons(page.features);
  useWalkPlay(state);

  // Ink drawn over a 3D window is kept with the cell it shows, as in Niulang's page (Q0088), never with the page's own.
  const events = useMemo<KbInkEvents>(() => (fn) => client.on("kbInk", fn), [client]);
  const ink = useMemo(() => kbInkStore(((m, p) => client.call(m, p as never)) as KbCall, events, tabInkKeep(page.me.id), page.me.id), [client, events]);
  useEffect(() => { ink.load().catch(state.fail); onInk(ink); return () => { onInk(undefined); ink.close(); }; }, [ink]);

  const keymap = useMemo(() => keymapOf(page.prefs, "niulang") as NiulangKeymap, [page.prefs.keymaps?.niulang]);
  const settings = useMemo<NiulangSettingsValue>(() => ({ prefs: page.prefs, setPrefs: page.setPrefs, keymap, theme: page.theme }), [page.prefs, keymap, page.theme.choice]);

  // On the 3D window's strip and in the hotkey index, as in Niulang's page (App.tsx).
  useEffect(() => registerCommands(drawingCommands(() => now.current.state, keymap.drawing?.[0])), [keymap.drawing?.[0]]);
  useEffect(() => registerCommands([{ id: "view.library", title: "Mechanical library: screws, nuts, washers, standoffs…, placed into the open assembly", short: "Library", where: "3D view", kind: "view", words: ["library", "hardware", "screw", "nut", "washer", "standoff"], strip: ["niulang.assembly"], run: () => now.current.page.panel("library") }]), []);

  const keysNow = useRef(keymap);
  keysNow.current = keymap;
  useEffect(() => {
    const undo = (kind: "undo" | "redo") => {
      const { page: p, state: s } = now.current;
      // What is done in a drawing isn't kept for undo (undo.ts), and the part's own last change must not go in its place (Q0100).
      if (p.front.sketch?.item === "") return p.say("Undo doesn't reach drawings yet, and the part was left as it is. Click a dimension or a view's name, then Delete takes it away.");
      undoShown(client, kind, p.say, cellsShown(s, p.front.sketch));
    };
    onKeys({
      busy: (id) => { const s = now.current.slots[(VIEW_IDS as readonly string[]).indexOf(id)]; return !!s && !!unfinished(s); },
      take(e) {
        const { page: p, state: s } = now.current;
        let theirs = false;
        const does = windowKeys(s, { help: p.help, sessionMap: p.sessionMap, panel: (id) => p.panel(id), undo });
        // A sketch in front keeps its own letters (sketcher.tsx): of the 3D window's keys only undo and the page's stay.
        const sketch = !!p.front.sketch;
        handleAppKey(e, {
          keymap: keysNow.current,
          blocked: p.blocked,
          app: sketch ? new Set<NiulangAction>() : NIULANG_APP_ACTIONS,
          run: (a) => { theirs = true; does.run(a); },
          other: (ev, a) => {
            // While drawing, undo and redo are the ink's (UniversalInk); draw and talk are the page's in every window.
            if (a === "ink" || a === "talk") return;
            theirs = true;
            if ((a === "undo" || a === "redo") && drawMode.on) return;
            if (sketch && a !== "undo" && a !== "redo") return;
            does.other(ev, a);
          },
        });
        return theirs;
      },
    });
    return () => onKeys(undefined);
  }, [client]);

  // What Niulang's windows ask of their page (App.tsx answers the same events in Niulang's own).
  useEffect(() => {
    const panel = (e: Event) => {
      const d = (e as CustomEvent<string | { id: string; params: Record<string, unknown> }>).detail;
      if (typeof d === "string") now.current.page.panel(d);
      else now.current.page.panel(d.id, d.params);
    };
    const beside = (e: Event) => now.current.page.beside((e as CustomEvent<string>).detail);
    window.addEventListener("niulang-panel", panel);
    window.addEventListener(BESIDE_VIEW_EVENT, beside);
    return () => (window.removeEventListener("niulang-panel", panel), window.removeEventListener(BESIDE_VIEW_EVENT, beside));
  }, []);

  // After every render, so the windows draw what this one has. Gone with the host.
  useLayoutEffect(() => publish({ slots, state, keymap, settings, ink, client }));
  useLayoutEffect(() => () => publish(undefined), []);
  return null;
}

function Around({ l, state, children }: { l: Live; state: NiulangState; children: React.ReactNode }) {
  return (
    <SlotsCtx.Provider value={l.slots}>
      <NiulangCtx.Provider value={state}>
        <KeymapCtx.Provider value={l.keymap}>
          <NiulangSettingsCtx.Provider value={l.settings}>
            <div className="niulang nl-embed">{children}</div>
          </NiulangSettingsCtx.Provider>
        </KeymapCtx.Provider>
      </NiulangCtx.Provider>
    </SlotsCtx.Provider>
  );
}

const Waiting = () => <div className="panel-empty" role="status">Loading…</div>;

/** What Niulang's page says over its windows and in its bar: what went wrong, and what it is busy with. */
function Said({ s }: { s: NiulangState }) {
  return (
    <>
      {s.error && <div className="nl-error" role="alert"><span className="level-fail">✕</span> {s.error} <button type="button" className="mini" onClick={() => s.setError(undefined)}>×</button></div>}
      {s.busy && <div className="nl-embed-busy muted" role="status" data-testid="busy">{s.busy}</div>}
    </>
  );
}

/** A 3D window: the cell the page gave it, with its features, tools and cards. */
export function NiulangView({ panelId, searchFirst, find }: { panelId: string; searchFirst?: number | undefined; /** The page's own Find in this window's cell, shown while there is a breadboard to find on. */ find?: React.ReactNode }) {
  const l = useLive();
  const s = l?.slots[(VIEW_IDS as readonly string[]).indexOf(panelId)];
  if (!l || !s) return <Waiting />;
  return (
    <Around l={l} state={s}>
      {s.slot.front && <EngineNote client={l.client} />}
      {s.slot.front && <Said s={s} />}
      <ViewWindow panelId={panelId} ink={l.ink} searchFirst={searchFirst} find={find} />
    </Around>
  );
}

/** A sketch's window, on the sketch's own part, whatever the 3D windows show (sketch-part.tsx). */
export function NiulangSketch({ onTitle, onClose, ...p }: SketchParams & { onTitle(t: string): void; onClose(): void }) {
  const l = useLive();
  if (!l) return <Waiting />;
  return (
    <Around l={l} state={l.state}>
      {/* With no 3D window on a cell, what went wrong is said here. */}
      {!l.slots.some((x) => x.selected) && <Said s={l.state} />}
      <OnItsPart item={p.item}><SketchPanel {...p} onTitle={onTitle} onClose={onClose} /></OnItsPart>
    </Around>
  );
}

/** A drawing's window (Qixi Q0100): a part's or a cable's, named by its id, whatever the 3D windows show. */
export function NiulangDrawing({ drawing, onTitle }: { drawing: string; onTitle(t: string): void }) {
  const l = useLive();
  if (!l) return <Waiting />;
  return (
    <Around l={l} state={l.state}>
      {!l.slots.some((x) => x.selected) && <Said s={l.state} />}
      <DrawingPanel drawing={drawing} onTitle={onTitle} />
    </Around>
  );
}

/** The mechanical library (Niulang D0130): standard hardware, placed into the assembly of the 3D window in front. */
export function NiulangLibrary() {
  const l = useLive();
  if (!l) return <Waiting />;
  return (
    <Around l={l} state={l.state}>
      {!l.slots.some((x) => x.selected) && <Said s={l.state} />}
      <LibraryPanel />
    </Around>
  );
}
