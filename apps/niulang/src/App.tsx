/**
 * 牛郎 Niulang (Niulang PLAN §6, D0015; batch 9, D0018): the app on Zhinü's session with the Niulang add-on
 * (D0017), in the same dock Zhinü uses: Items and Files on the left, the 3D view (and whiteboards, as
 * tabs beside it) in the middle, Chat on the right; what you click in 3D opens its card there (batch 16 item 16,
 * Niulang D0109: the Details window went). One Draw over
 * every window (@qixi/workbench's ink layer), kept in the knowledge base (D0019). Every change goes through
 * the session's commands (Zhinü hard rule 3); this file only lays out windows.
 *
 * Since batch 10 (Niulang D0020, Zhinü D0234) the top bar is the shell's (@qixi/workbench ShellBar), as in
 * Zhinü: Files at the top left, the name (calls the companion), Draw, Items / Library; on the right
 * Settings, Chat, the theme, the connection and the "what leaves this computer" marker (batch 22 item O, Zhinü D0437).
 * The session map is a Settings section (the shared one, with the add-ons on). The 3D view and the whiteboards are
 * reached from Items since batch 24 (Niulang D0215, as Zhinü D0440): one item's views, not the bar's.
 */
import { said } from "@zhinu/core/words";
import { useEffect, useMemo, useRef, useState } from "react";
import { DockviewReact, type DockviewApi, type IDockviewPanelProps, themeAbyssSpaced, themeLightSpaced } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { clockWords, dropOverlay, setClockChoice, drawMode, FilesWindow, sessionAcrossStore, setKeyStripHidden, filesWindow, onOpenHotkeyIndex, useFilesTab, PanelInkTarget, pressKey, registerCommands, registerOtherAppCommand, useLeavesMarker, settingsCommands, settingsSection, setUpWindows, ShellBar, UniversalInk, useDrawing, useFeaturesState, useJoinAsks, useSharedAsks, useRecent, windowActions, WindowTab, type WindowSetup } from "@qixi/workbench";
import { useTheme } from "@qixi/ui";
import { type Actor, keymapOf, showCombo, kbAddress } from "@zhinu/core";
import { chatStore, niulangDrawInk } from "./chat.ts";
import { NIULANG_CALL_EVENT, NiulangCompanion, useCompanionOn } from "./companion.tsx";
import { BESIDE_VIEW_EVENT } from "./sketch-open.tsx";
import type { SketchSupport } from "@niulang/core";
import { ChatPanel, ExplorerPanel, FilePanel, ViewWindow, WhiteboardPanel } from "./panels.tsx";
import { WorkspacePanel } from "./workspace-panel.tsx";
import { connect, type NiulangClient } from "./session.ts";
import { useAddons } from "./use-addons.ts";
import { EngineNote } from "./engine-note.tsx";
import { OnItsPart } from "./sketch-part.tsx";
import { NiulangCtx, SlotsCtx, useAppState, useCellState, useNiulang } from "./state.tsx";
import { frontView, isViewId, NEW_VIEW_EVENT, OPEN_WHITEBOARD_EVENT, openWindows, TOGGLE_WINDOW_EVENT, VIEW_IDS } from "./windows.ts";
import { KeymapCtx, NIULANG_APP_ACTIONS, NiulangHotkeys, niulangKeys, useKeymap, useNiulangKeymap, usePrefs } from "./keys.tsx";
import { tabInkKeep } from "./ink-unsaved.ts";
import { kbInkStore, type KbInkEvents, kbWhiteboardStore, type KbCall, whiteboardItem } from "./stores.ts";
import { NiulangSettingsCtx, SettingsPanel } from "./settings.tsx";
import { useOpenReports, ACCOUNT_TITLE, AccountPage, useAccountWindow, applyLanguage, applyViewCube, connectionLost, followPointing, looksOnly, justReloaded, lazyPanel, narrowWindow, PeopleHere, TaskHere, phoneDock, phoneSide, popOut, usePhoneLayout, useConnectionLost, usePeopleHere, watchLine, watchTyping, beginNotices, AddAiHost } from "@qixi/workbench";
// Windows whose code loads the first time they open (batch 41 p2, F20): the library (its own 3D previews) and the
// Knowledge window; the sketcher and the Drawing window since batch 44.
const LibraryPanel = lazyPanel(() => import("./library-panel.tsx"), "LibraryPanel");
const KnowledgePanel = lazyPanel(() => import("./knowledge-panel.tsx"), "KnowledgePanel");
const DatasheetPanel = lazyPanel(() => import("./knowledge-panel.tsx"), "DatasheetPanel");
const SketchPanel = lazyPanel(() => import("./sketcher.tsx"), "SketchPanel");
const DrawingPanel = lazyPanel(() => import("./drawing-panel.tsx"), "DrawingPanel");
import type { KnowledgeTarget } from "@qixi/workbench";
import { drawingCommands } from "./drawing-open.ts";
import { cellsShown, putAside, putStrayAway, undoShown, useWindowAddons, windowKeys } from "./windows-core.tsx";
import { useWalkPlay } from "./walkthrough-open.tsx";

/** Something short to say (a blocked pop-out): shown in the app's error line. */
const NIULANG_SAY = "niulang-say";
const say = (text: string) => window.dispatchEvent(new CustomEvent(NIULANG_SAY, { detail: said(text) }));
/**
 * Zhinü's window buttons (batch 11 item 8, Niulang D0025, Zhinü D0255): Pop out, Maximise / Restore and
 * Close on every window; Dock and Close in a pop-out (the OS × docks it back too).
 */
const POPOUTS = { popoutUrl: kbAddress("/popout.html"), toast: say };
const WindowActions = windowActions(POPOUTS);
/** Every Niulang window, main and pop-outs: zoom on its own, the theme and Niulang's root class. */
// Minimum widths (batch 36 M, Q0034): a 3D window needs room for its bar and feature pane; the rest take the shared ones.
const WINDOWS: WindowSetup = { app: "niulang", rootClass: "niulang", each: niulangKeys.install, sides: ["explorer", "chat", "settings", "account"], minWidth: (id) => (isViewId(id) ? 320 : undefined) };

export function App() {
  const theme = useTheme("niulang.theme");
  const [conn, setConn] = useState<{ client: NiulangClient; me: Actor } | { error: string }>();
  useEffect(() => {
    let live = true;
    let c: NiulangClient | undefined, unwatch: (() => void) | undefined;
    watchTyping(window);
    connect().then((x) => { c = x.client; if (!live) return x.client.close(); setConn(x); unwatch = watchLine(x.client); void x.client.closed.then(() => live && connectionLost()); }, (e: Error & { served?: boolean }) => {
      if (!live) return;
      setConn({ error: e.message });
      // There is a server, or was a moment ago: it is asked again.
      if (e.served || justReloaded()) connectionLost();
    });
    return () => { live = false; unwatch?.(); c?.close(); };
  }, []);
  if (!conn || "error" in conn) {
    return (
      <div className="app niulang" data-palette="shared">
        <ShellBar
          brand="牛郎 Niulang"
          files={{ on: false, toggle: () => undefined, title: "The knowledge base's files" }}
          draw={{ on: false, toggle: () => undefined, title: "Draw: once connected", waits: true }}
          chat={{ on: false, toggle: () => undefined }}
          theme={{ choice: theme.choice, set: theme.setChoice }}
          conn={{ mode: conn ? "offline" : "", label: conn ? "Not connected" : "…", title: conn ? "No session server" : "" }}
        />
        <div className="panel-empty" role={conn ? "alert" : "status"}>
          {conn ? `Couldn't reach Niulang's session: ${conn.error}. Start it with scripts/niulang-desktop.sh (or pnpm --filter @niulang/app dev).` : "Connecting…"}
        </div>
      </div>
    );
  }
  return <Connected client={conn.client} me={conn.me} theme={theme} />;
}

type Theme = ReturnType<typeof useTheme>;

function Connected({ client, me, theme }: { client: NiulangClient; me: Actor; theme: Theme }) {
  const app = useAppState(client, me, theme.dark), phone = usePhoneLayout();
  // The page loaded itself again: what waited in the chat is there still (Zhinü D0534).
  useEffect(() => chatStore.kept.bringBack(client.hello.access?.id ?? me.id, "niulang"), [client, me.id]);
  useEffect(() => void beginNotices(client.hello.access?.id), [client]); // Q0260
  // Up to four 3D windows, each on its own cell (batch 26 N3, Niulang 0221): one cell state per window, fixed in number
  // (hooks can't be made per window as they open), idle until its window opens. The one in front is `state`: the keys,
  // the chat, the Workspace, the bar and every window that isn't a 3D window follow it.
  const [front, setFrontIndex] = useState(0);
  const s0 = useCellState(app, { index: 0, front: front === 0, url: true });
  const s1 = useCellState(app, { index: 1, front: front === 1, url: false });
  const s2 = useCellState(app, { index: 2, front: front === 2, url: false });
  const s3 = useCellState(app, { index: 3, front: front === 3, url: false });
  const slots = [s0, s1, s2, s3];
  const state = slots[front]!;
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const setFront = (i: number) => {
    frontView.set(i);
    setFrontIndex(i);
  };
  // A tool or form belongs to the window it was started in: another 3D window coming to the front ends it (what it holds
  // is on the other cell), but for one that waits for a click in the picture, which goes on (Q0105).
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const cells = slots.map((x, i) => (shown[VIEW_IDS[i]!] && x.selected) || "");
  const wasFront = useRef(front);
  useEffect(() => {
    if (wasFront.current !== front) putAside(cells);
    else putStrayAway(cells);
    wasFront.current = front;
  }, [front, cells.join("\n")]);
  const call = useMemo<KbCall>(() => ((m, p) => client.call(m, p as never)) as KbCall, [client]);
  // Kept ink and whiteboards hear the session's kbInk (an agent's sketch from the chat shows at once, Zhinü D0349).
  const inkEvents = useMemo<KbInkEvents>(() => (fn) => client.on("kbInk", fn), [client]);
  const ink = useMemo(() => kbInkStore(call, inkEvents, tabInkKeep(me.id), me.id), [call]);
  // Whiteboards are the open item's (Niulang D0080), then the knowledge base's own.
  const boards = useMemo(() => kbWhiteboardStore(call, undefined, inkEvents), [call]);
  useEffect(() => () => boards.close(), [boards]);
  // The cell asked for once known, not the 3D model's (batch 36 f2: no "Open a cell" while the 3D opens).
  const boardItem = whiteboardItem(state).item;
  useEffect(() => boards.setItem(boardItem), [boards, boardItem]);
  useEffect(() => { ink.load().catch(state.fail); return () => ink.close(); }, [ink]);
  // Strokes drawn across windows, each kept once in chat/ink/ (Qixi Q0030).
  const across = useMemo(() => sessionAcrossStore(call as never, inkEvents, () => me.id), [call]);
  useEffect(() => { void across.load(); }, [across]);
  useEffect(() => {
    const on = (e: Event) => state.setError((e as CustomEvent<string>).detail);
    window.addEventListener(NIULANG_SAY, on);
    return () => window.removeEventListener(NIULANG_SAY, on);
  }, []);
  const api = useRef<DockviewApi>(undefined);
  useWalkPlay(state);
  const companion = useCompanionOn(client);
  const features = useAddons(client);
  useWindowAddons(features);
  // Which windows are open, for the bar's pressed buttons (as Zhinü's togglePanel).
  // The keys (batch 11 item 9, keys.tsx): set on every render so they use the newest state.
  const [prefs, setPrefs] = usePrefs(client);
  // Recently opened cells (batch 30 e3 / e5, Niulang 0228): the Workspace's order and Find a cell…'s Recent, in prefs.
  useRecent(client, "niulang", state.selected && state.items.some((i) => i.id === state.selected) ? state.selected : undefined);
  const keymap = useNiulangKeymap(prefs);
  // The draw tool's own keys while drawing (batch 18 item 11, Zhinü D0384): one table with Zhinü's.
  const drawKeys = useMemo(() => keymapOf(prefs, "draw"), [prefs.keymaps?.draw]);
  // The hotkey index (?) is also find a command (Zhinü D0373, Niulang D0120): `help` is false or the words to start with.
  const [helpOpen, setHelp] = useState<false | string>(false);
  const setHelpOpen = (on: boolean) => setHelp(on ? "" : false);
  useEffect(() => onOpenHotkeyIndex((q) => setHelp(q ?? "")), []);
  niulangKeys.set({
    keymap,
    blocked: () => helpOpen !== false,
    app: NIULANG_APP_ACTIONS,
    ...windowKeys(state, {
      help: () => setHelpOpen(true),
      sessionMap: () => {
        // The session map is a Settings section (Zhinü D0437); its key opens Settings there, with the add-on's off message when it is off.
        settingsSection.ask("session-map");
        if (api.current) addWindow(api.current, "settings");
      },
      panel: (id) => toggleWindow(api.current, id),
      // In the part you look at (Q0105); a sketch's window in front is its own part's.
      undo: (kind) => {
        const p = api.current?.activePanel, drawing = p?.id.startsWith("drawing:") ? p.id.slice("drawing:".length) : undefined;
        if (drawing) return void client.call("niulang.drawing.list", {}).then((all) => { const of = all.find((x) => x.id === drawing)?.item; undoShown(client, kind, state.setError, of ? [of] : cellsShown(state)); }, state.fail);
        const sketch = p?.id.startsWith("sketch:") ? (p.params as { item?: string } | undefined)?.item : undefined;
        undoShown(client, kind, state.setError, cellsShown(state, sketch ? { item: sketch } : undefined));
      },
    }),
  });

  // Browser-kept settings an agent changed (set_preference theme / keyStrip → view.setLocal, Zhinü D0498): applied as
  // if picked on the Settings page, with a note saying who changed it. Niulang keeps its own theme choice; the agent's goes to both.
  const setTheme = useRef(theme.setChoice);
  setTheme.current = theme.setChoice;
  useEffect(() => client.on("local", ({ by, theme: t, keyStrip, clock, viewCube, language }) => {
    if (t) setTheme.current(t);
    if (keyStrip !== undefined) setKeyStripHidden(!keyStrip);
    if (clock) setClockChoice(clock);
    const who = by.kind === "agent" ? by.model : by.id;
    say(`${who} set ${[t ? `the theme to ${t === "system" ? "follow the system" : t}` : "", keyStrip !== undefined ? `the key strip to ${keyStrip ? "shown" : "hidden"}` : "", clock ? `the clock to ${clockWords(clock)}` : "", applyViewCube(viewCube), applyLanguage(language)].filter(Boolean).join(" and ")}.`);
  }), [client]);
  useEffect(() => followPointing(client, "niulang"), [client]);
  // Settings from an agent (open_tab "settings", or "features", its old name) and from find a command (Niulang D0047).
  useEffect(() => client.on("tab", (t) => {
    if (t.tab !== "settings" || !api.current) return;
    settingsSection.ask(t.section);
    addWindow(api.current, "settings");
  }), [client]);
  useAccountWindow((id) => api.current && addWindow(api.current, id));
  useEffect(() => registerCommands(settingsCommands(() => api.current && addWindow(api.current, "settings"))), []);
  // The library opens from ? (Shift+?, type "library"), not a bar button: one more button wraps the bar onto a second line at 1360 px (batch-17 merge).
  // The open part's drawing (Niulang D0174): in the 3D view's strip and the hotkey index.
  const stateNow = useRef(state);
  stateNow.current = state;
  useEffect(() => registerCommands(drawingCommands(() => stateNow.current, keymap.drawing?.[0])), [keymap.drawing?.[0]]);
  // "Open Zhinü" (Qixi Q0051): the other app in its own window, when the Qixi server serves both.
  useEffect(() => registerOtherAppCommand("niulang"), []);
  useEffect(() => registerCommands([{ id: "library.open", title: "Open the library", words: ["library", "standard hardware", "screw", "nut", "washer", "standoff", "fastener", "iso"], where: "Library", run: () => api.current && addWindow(api.current, "library") }]), []);
  const settingsValue = useMemo(() => ({ prefs, setPrefs, keymap, theme: { choice: theme.choice, set: theme.setChoice } }), [prefs, keymap, theme.choice]);

  // A window asked for by name (the explorer's files, the chat for Draw's "Show the chat").
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<string | { id: string; params: Record<string, unknown> }>).detail;
      const a = api.current;
      if (!a) return;
      // "view" is the 3D window in front (two 3D windows, batch 26 N3).
      const asked = typeof d === "string" ? d : d.id;
      const id = asked === "view" ? frontView.id() : asked;
      // The Knowledge window (Qixi Q0043) and the Datasheet window (Q0597): one window each, sent to the cell and page asked for.
      if ((id === "knowledge" || id === "datasheet") && typeof d !== "string") {
        const k = a.getPanel(id);
        if (k) {
          k.api.updateParameters({ dir: undefined, cell: undefined, page: undefined, ...d.params });
          return k.api.setActive();
        }
        // Beside the 3D window, not a tab in its group: Show in 3D brings the 3D window forward and the wiki stays in view.
        const view = a.getPanel(frontView.id());
        a.addPanel({ id, component: id, title: id === "datasheet" ? "Datasheet" : "Knowledge", params: d.params, position: view ? { referencePanel: view.id, direction: narrowWindow() ? "within" : "right" } : { direction: "right" } });
        return;
      }
      const p = a.getPanel(id);
      if (p) return p.api.setActive();
      // A drawing opens as a tab beside the 3D view (Niulang D0174).
      if (id.startsWith("drawing:") && typeof d !== "string") {
        const ref = viewGroupRef(a);
        a.addPanel({ id, component: "drawing", title: "Drawing", params: d.params, ...(ref ? { position: ref } : {}) });
        return;
      }
      // A sketch opens as a tab beside the 3D view (Niulang D0038).
      if (id.startsWith("sketch:") && typeof d !== "string") {
        const ref = viewGroupRef(a);
        a.addPanel({ id, component: "sketch", title: "Sketch", params: d.params, ...(ref ? { position: ref } : {}) });
        return;
      }
      if (id.startsWith("file:") && typeof d !== "string") {
        const ref = viewGroupRef(a);
        a.addPanel({ id, component: "file", title: String(d.params.path).split("/").pop()!, params: d.params, ...(ref ? { position: ref } : {}) });
        return;
      }
      addWindow(a, id);
    };
    window.addEventListener("niulang-panel", on);
    return () => window.removeEventListener("niulang-panel", on);
  }, []);

  // From Items (Niulang D0215): its 3D row opens or closes the view as the bar's button did; a whiteboard row opens
  // the whiteboard window on that board (a new `n` each time, so asking again brings it back to the front).
  useEffect(() => {
    let n = 0;
    // A click in Items makes Items' group the active one, so "in front" here is the window showing in its own group.
    const toggle = (e: Event) => {
      const a = api.current, asked = (e as CustomEvent<string>).detail;
      const id = asked === "view" ? frontView.id() : asked;
      const p = a?.getPanel(id);
      if (p?.api.isVisible) p.api.close();
      else if (a) addWindow(a, id);
    };
    const board = (e: Event) => {
      const a = api.current;
      if (!a) return;
      const pick = { id: (e as CustomEvent<string>).detail, n: ++n };
      const p = a.getPanel("whiteboard");
      if (p) {
        p.api.updateParameters({ pick });
        p.api.setActive();
      } else a.addPanel({ id: "whiteboard", component: "whiteboard", title: "Whiteboard", params: { pick }, ...(viewRef(a) ? { position: { referencePanel: viewRef(a)! } } : {}) });
    };
    // The top bar's 3D button (batch 26 d14): a new, empty 3D window, its cell pill's search focused (as Zhinü's L7).
    // The Workspace's "Open in a new 3D window" names the cell (detail); the bar's button doesn't.
    const newView = (e: Event) => {
      const a = api.current;
      if (!a) return;
      const cell = (e as CustomEvent<string | undefined>).detail;
      // A phone has no Close: the one not seen for longest makes room.
      if (narrowWindow() && VIEW_IDS.every((v) => a.getPanel(v))) phoneDock.oldest(isViewId)?.api.close();
      const i = VIEW_IDS.findIndex((v) => !a.getPanel(v));
      if (i < 0) return slotsRef.current[0]!.setError("Four 3D windows are open: close one first (or pick another cell in a window's cell pill).");
      const slot = slotsRef.current[i]!;
      if (cell) slot.open(cell);
      else slot.clear();
      const near = viewRef(a);
      a.addPanel({ id: VIEW_IDS[i]!, component: "view", title: "3D", params: cell ? {} : { searchFirst: Date.now() }, ...(near ? { position: { referencePanel: near, direction: narrowWindow() ? "within" : "right" } } : a.getPanel("chat") ? { position: { referencePanel: "chat", direction: "left" } } : {}) });
      fitWindows(a);
    };
    window.addEventListener(NEW_VIEW_EVENT, newView);
    window.addEventListener(TOGGLE_WINDOW_EVENT, toggle);
    window.addEventListener(OPEN_WHITEBOARD_EVENT, board);
    return () => (window.removeEventListener(NEW_VIEW_EVENT, newView), window.removeEventListener(TOGGLE_WINDOW_EVENT, toggle), window.removeEventListener(OPEN_WHITEBOARD_EVENT, board));
  }, []);

  // A window that needs the 3D view in sight (a sketch picking body edges in 3D, Niulang D0125): a tab of the view's
  // own group moves to the view's right (as Zhinü's side-by-side, `moveTo` a group's right); elsewhere the 3D tab is
  // brought to the front of its group.
  useEffect(() => {
    const on = (e: Event) => {
      const a = api.current, id = (e as CustomEvent<string>).detail;
      const view = a?.getPanel(frontView.id()) ?? a?.getPanel("view"), p = a?.getPanel(id);
      if (!a || !view || !p) return;
      if (p.group === view.group) { p.api.moveTo({ group: view.group, position: "right" }); view.api.setActive(); p.api.setActive(); }
      else if (!view.api.isVisible) view.api.setActive();
    };
    window.addEventListener(BESIDE_VIEW_EVENT, on);
    return () => window.removeEventListener(BESIDE_VIEW_EVENT, on);
  }, []);

  const components = useMemo(() => ({
    // Each 3D window on its own cell (batch 26 N3): ViewWindow gives it its slot's state.
    view: (p: IDockviewPanelProps<{ searchFirst?: number }>) => <ViewWindow panelId={p.api.id} ink={ink} searchFirst={p.params?.searchFirst} />,
    chat: () => <ChatPanel />,
    // The Files window (batch 25 c16, Niulang 0219): Workspace and Files, two tabs of one window (in its bar).
    explorer: () => <FilesWindow workspace={<WorkspacePanel />} files={<ExplorerPanel />} />,
    // Settings (Niulang D0047): the shared window with Niulang's sections.
    settings: () => <SettingsPanel />,
    account: () => <AccountPage client={client as never} person={me.id} toast={say} openSettings={() => api.current && addWindow(api.current, "settings")} />,
    // The library (Niulang D0130): standard hardware and other parts with a 3D view, placed into the open assembly.
    library: () => <LibraryPanel />,
    // The Knowledge window (Qixi Q0043, batch 38 b6): a cell's wiki, shared with Zhinü.
    knowledge: (p: IDockviewPanelProps<KnowledgeTarget>) => <KnowledgePanel {...p} />,
    datasheet: (p: IDockviewPanelProps<KnowledgeTarget>) => <DatasheetPanel {...p} />,
    whiteboard: (p: IDockviewPanelProps<{ pick?: { id: string; n: number } }>) => (
      <>
        <PanelInkTarget panel={p.api.id} view="whiteboard" title="Whiteboard" />
        <WhiteboardPanel store={boards} ink={ink} panelId={p.api.id} onTitle={(t) => p.api.setTitle(t)} pick={p.params?.pick} />
      </>
    ),
    file: (p: IDockviewPanelProps<{ path: string }>) => <FilePanel path={p.params.path} panelId={p.api.id} />,
    drawing: (p: IDockviewPanelProps<{ drawing: string }>) => (
      <>
        <PanelInkTarget panel={p.api.id} view="drawing" title="Drawing" />
        <DrawingPanel drawing={p.params.drawing} onTitle={(t) => p.api.setTitle(t)} />
      </>
    ),
    sketch: (p: IDockviewPanelProps<{ sketch: string; item: string; support?: SketchSupport; title?: string }>) => (
      <>
        <PanelInkTarget panel={p.api.id} view="sketch" title="Sketch" />
        <OnItsPart item={p.params.item}><SketchPanel {...p.params} onTitle={(t) => p.api.setTitle(t)} onClose={() => p.api.close()} /></OnItsPart>
      </>
    ),
  }), [ink, boards]);

  return (
    <SlotsCtx.Provider value={slots}>
    <NiulangCtx.Provider value={state}>
     <KeymapCtx.Provider value={keymap}>
     <NiulangSettingsCtx.Provider value={settingsValue}>
      <div className="app niulang" data-palette="shared">
        <Bar theme={theme} companion={companion} api={api} shown={shown} sessionMap={features.includes("session-map")} />
        {state.error && <div className="nl-error" role="alert"><span className="level-fail">✕</span> {state.error} <button type="button" className="mini" onClick={() => state.setError(undefined)}>×</button></div>}
        <EngineNote client={client} />
        <PhoneNote />
        <AddAiHost client={client as never} showChat={() => api.current && addWindow(api.current, "chat")} showSettings={() => api.current && addWindow(api.current, "settings")} />
        <div className="body">
          <div className="dock">
            <DockviewReact
              className="zh-dock"
              theme={{ ...(theme.dark ? themeAbyssSpaced : themeLightSpaced), gap: phone ? 0 : 10 }}
              components={components}
              singleTabMode="fullwidth"
              dropOverlayModel={dropOverlay}
              defaultTabComponent={WindowTab}
              rightHeaderActionsComponent={WindowActions}
              popoutUrl={kbAddress("/popout.html")}
              onReady={(e) => {
                api.current = e.api;
                phoneSide.asWindow = (id) => { if ((id === "chat" || id === "explorer") && !e.api.getPanel(id)) addWindow(e.api, id); };
                setUpWindows(e.api, WINDOWS);
                const sync = () => {
                  const open = Object.fromEntries(e.api.panels.map((p) => [p.id, true]));
                  setShown(open);
                  openWindows.set(open);
                };
                e.api.onDidAddPanel(sync);
                e.api.onDidRemovePanel(sync);
                e.api.onDidLayoutFromJSON(sync); // a phone's page grown to a computer's: its windows are put back without being added
                // The 3D window in front (batch 26 N3): the last one focused.
                e.api.onDidActivePanelChange((ev) => {
                  const i = (VIEW_IDS as readonly string[]).indexOf(ev.panel?.id ?? "");
                  if (i >= 0 && i !== frontView.index()) setFront(i);
                });
                // A tab closed in a 3D window (a sketch, a drawing): its 3D view comes back to the front, not the
                // whiteboards behind it, since the cell's features are the 3D window's pane (batch 25 L9, Niulang 0218).
                e.api.onDidRemovePanel((p) => {
                  if (isViewId(p.id)) {
                    const i = (VIEW_IDS as readonly string[]).indexOf(p.id);
                    // A closed extra window forgets its cell (the 3D button opens an empty one); the first keeps it.
                    if (i > 0) slotsRef.current[i]!.clear();
                    if (i === frontView.index()) {
                      const other = VIEW_IDS.findIndex((v) => !!e.api.getPanel(v));
                      setFront(other >= 0 ? other : 0);
                    }
                    return;
                  }
                  // Only what opens as its tab by itself: one the person put there (D0595) closes like any tab.
                  if (!["sketch", "drawing", "file", "whiteboard"].includes(p.view.contentComponent)) return;
                  const v = VIEW_IDS.map((x) => e.api.getPanel(x)).find((x) => x?.group && p.group?.id === x.group.id);
                  if (!v) return;
                  requestAnimationFrame(() => v.api.setActive());
                });
                e.api.addPanel({ id: "view", component: "view", title: "3D" });
                // No whiteboard tab at start (Qixi Q0031): a whiteboard is a view of a cell, opened from its Workspace row.
                // The Files window open at first, as in Zhinü (batch 34 d1/t5, amending Niulang 0218's "starts without
                // it"; Ben, 2026-12-12: "can you have the side workspace tab open by default just like in zhinu"). Zhinü
                // opens it on every start wider than 900 px and remembers no closed state (no saved layout), so neither
                // does Niulang. It starts on the Workspace.
                const filesOpen = !narrowWindow() && window.innerWidth > 900;
                if (filesOpen) {
                  e.api.addPanel({ id: "explorer", component: "explorer", title: "Files", position: { referencePanel: "view", direction: "left" }, inactive: true });
                }
                // On a phone the picture alone (batch 49; as Zhinü, D0050): beside it the chat was a strip of one word a line.
                if (narrowWindow()) return;
                e.api.addPanel({ id: "chat", component: "chat", title: "Chat", position: { referencePanel: "view", direction: "right" } });
                // Side windows at their widths; the 3D view takes the rest.
                const sides: Record<string, number> = { ...(filesOpen ? { explorer: 240 } : {}), chat: 320 };
                const rest = Math.max(320, e.api.width - Object.values(sides).reduce((a, b) => a + b, 0) - 40);
                e.api.getPanel("view")?.group.api.setSize({ width: rest });
                for (const [id, width] of Object.entries(sides)) e.api.getPanel(id)?.group.api.setSize({ width });
                e.api.getPanel("view")?.group.api.setSize({ width: rest });
              }}
            />
          </div>
        </div>
        <UniversalInk
          store={ink}
          across={across}
          {...(state.model?.id ? { item: state.model.id } : {})}
          historyKey="niulang-kb"
          me={me.id}
          dark={theme.dark}
          keys={keymap}
          drawKeys={drawKeys}
          keysOff={helpOpen !== false}
          storageKey="niulang.ink"
          chat={niulangDrawInk}
          toast={(t) => state.setError(t)}
          whiteboards={{ open: () => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "whiteboard" })) }}
        />
        {/* The cowherd boy and his ox (Niulang D0021), with the companion add-on on. */}
        {companion && <NiulangCompanion client={client} api={api} busy={state.busy} dark={theme.dark} />}
        {/* The hotkey index (Shift+?): every key and command, type what you want, click or Enter runs it, click a key to rebind (keys.tsx; Zhinü D0373, Niulang D0120). */}
        {helpOpen !== false && <NiulangHotkeys prefs={prefs} setPrefs={setPrefs} keymap={keymap} query={helpOpen} onClose={() => setHelpOpen(false)} runAction={(a) => (NIULANG_APP_ACTIONS.has(a as never) ? niulangKeys.current()?.run(a as never) : pressKey(keymap[a as keyof typeof keymap]?.[0]))} />}
      </div>
     </NiulangSettingsCtx.Provider>
     </KeymapCtx.Provider>
    </NiulangCtx.Provider>
    </SlotsCtx.Provider>
  );
}

/**
 * The side windows at their widths (Files 240 px, the chat 320 px) and the 3D windows sharing the rest (batch 26:
 * the dock otherwise split the room, and a 3D window got too narrow for its pane, d5b). Now and once laid out.
 */
function fitWindows(a: DockviewApi) {
  if (narrowWindow()) return; // one window with tabs there
  const fit = () => {
    const views = VIEW_IDS.map((x) => a.getPanel(x)).filter((x) => !!x);
    const sides = (a.getPanel("explorer") ? 240 : 0) + (a.getPanel("chat") ? 320 : 0);
    const each = Math.max(320, Math.floor((a.width - sides - 40) / Math.max(1, views.length)));
    const groups = new Set(views.map((v) => v!.group));
    for (const g of groups) g.api.setSize({ width: each });
    a.getPanel("explorer")?.group.api.setSize({ width: 240 });
    a.getPanel("chat")?.group.api.setSize({ width: 320 });
  };
  fit();
  requestAnimationFrame(fit);
}

/** The open 3D window to place others by: the one in front, else any. */
function viewRef(a: DockviewApi): string | undefined {
  if (a.getPanel(frontView.id())) return frontView.id();
  return VIEW_IDS.find((v) => !!a.getPanel(v));
}
/** A tab beside the 3D window in front (a sketch, a drawing, a file). */
function viewGroupRef(a: DockviewApi) {
  const id = viewRef(a);
  const g = id ? a.getPanel(id)?.group : undefined;
  return g ? { referenceGroup: g } : undefined;
}

const NARROW_TABS: Record<string, string> = { chat: "Chat", whiteboard: "Whiteboard", explorer: "Files", library: "Library", settings: "Settings", account: ACCOUNT_TITLE };

/** Where each window opens when asked for (the bar, the chat's "Show the chat", the explorer). */
function addWindow(a: DockviewApi, asked: string) {
  // The workspace is a tab of the Files window (batch 25 c16, Niulang 0219): "items" (its old window) opens it there.
  if (asked === "items") filesWindow.set("workspace");
  const id = asked === "items" ? "explorer" : asked;
  if (phoneSide.took(id, "show")) return;
  if (a.getPanel(id)) return a.getPanel(id)!.api.setActive();
  // On a phone every window is a tab of the one there is (D0050): side by side none could be read.
  if (narrowWindow() && a.panels.length) {
    const title = isViewId(id) ? "3D" : NARROW_TABS[id];
    if (title) a.addPanel({ id, component: isViewId(id) ? "view" : id, title, position: { referenceGroup: a.activeGroup ?? a.groups[0]! } });
    return;
  }
  if (id === "chat") a.addPanel({ id: "chat", component: "chat", title: "Chat", position: { direction: "right" } });
  // Beside the 3D view, or on its own when the view is closed (Items closes it now, Niulang D0215).
  if (id === "whiteboard") a.addPanel({ id: "whiteboard", component: "whiteboard", title: "Whiteboard", ...(viewRef(a) ? { position: { referencePanel: viewRef(a)! } } : {}) });
  if (id === "explorer") {
    a.addPanel({ id: "explorer", component: "explorer", title: "Files", position: { direction: "left" }, initialWidth: 240 });
    // Held at 240 px: the dock otherwise split the room and the Files window took about half the 3D window's (at 1360 px
    // the 3D window went from 978 to 437 px and its feature pane folded away, batch 26 d5b).
    fitWindows(a);
  }
  // Its own window, never a tab in a side window (the Files window, the chat; as Zhinü D0336): right of the Files
  // window, else left of the chat (a click in the workspace with the 3D window closed, batch 25 L9).
  if (isViewId(id)) {
    const near = viewRef(a);
    a.addPanel({ id, component: "view", title: "3D", ...(near ? { position: { referencePanel: near, direction: "right" } } : a.getPanel("explorer") ? { position: { referencePanel: "explorer", direction: "right" } } : a.getPanel("chat") ? { position: { referencePanel: "chat", direction: "left" } } : {}) });
    // Opened again beside the side windows, it takes the room they leave, not half of the Files window's (batch 26: a
    // 120 px window folded its pane away, d5b); a second 3D window shares the room with the first.
    fitWindows(a);
  }
  if (id === "library") a.addPanel({ id: "library", component: "library", title: "Library", position: viewRef(a) ? { referencePanel: viewRef(a)!, direction: "below" } : { direction: "right" } });
  // Your account is opened from Settings: a tab beside it (Qixi Q0300).
  if (id === "account" && a.getPanel("settings")) a.addPanel({ id, component: id, title: ACCOUNT_TITLE, position: { referencePanel: "settings", direction: "within" } });
  else if (id === "settings" || id === "account") a.addPanel({ id, component: id, title: NARROW_TABS[id]!, position: { direction: "right" }, initialWidth: 560 });
}

/** A bar button or an Items row (the 3D view, Niulang D0215): open the window, or close it when it's open and in front (as Zhinü's togglePanel). */
function toggleWindow(a: DockviewApi | undefined, asked: string) {
  if (!a) return;
  if (asked !== "items" && phoneSide.took(asked, "toggle")) return;
  // The workspace's key (was its window's): the Files window on the Workspace tab, else closed when it is showing it.
  if (asked === "items") {
    const p = a.getPanel("explorer");
    if (p?.api.isActive && filesWindow.get() === "workspace") return p.api.close();
    return addWindow(a, "items");
  }
  const id = asked === "view" ? frontView.id() : asked;
  const p = a.getPanel(id);
  if (p && p.api.isActive) return p.api.close();
  addWindow(a, id);
}

/** Said once in a browser, on a phone: what Niulang is good for there. OK takes it away, and it doesn't come back. */
function PhoneNote() {
  const [shown, setShown] = useState(() => {
    try {
      return narrowWindow() && localStorage.getItem("niulang.phoneNote") === null;
    } catch {
      return false; // nothing is remembered here: it would come back every time
    }
  });
  if (!shown) return null;
  const close = () => {
    setShown(false);
    try { localStorage.setItem("niulang.phoneNote", "seen"); } catch { /* it was shown */ }
  };
  return <div className="file-note" role="note" data-testid="phone-note">On a phone, Niulang is mainly for looking: turn the picture, play a run, read. To build, use a larger screen. <button type="button" className="mini" onClick={close}>OK</button></div>;
}

function Bar({ theme, companion, api, shown, sessionMap }: { theme: Theme; companion?: boolean; api: { current: DockviewApi | undefined }; shown: Record<string, boolean>; sessionMap: boolean }) {
  const s = useNiulang();
  const keymap = useKeymap();
  const drawing = useDrawing();
  const asks = useSharedAsks(s.client as never) + useJoinAsks(s.client as never) + useOpenReports(s.client as never);
  const pending = (useFeaturesState(s.client as never)?.pending.length ?? 0) + asks;
  const people = usePeopleHere(s.client), lost = useConnectionLost(), tasksOn = useAddons(s.client).includes("rooms");
  const leavesMarker = useLeavesMarker(s.client as never, true, s.me.id, sessionMap);
  // New cells not seen yet (batch 25 review: with the Files window closed or on Files, they'd show nowhere): a count on
  // Files while the workspace isn't in sight. Seeing the workspace takes them off (workspace-panel.tsx).
  const tab = useFilesTab();
  const waiting = shown.explorer && tab === "workspace" ? 0 : s.arrived.length;
  return (
    <ShellBar
      brand="牛郎 Niulang"
      {...(companion ? { companion: { call: () => window.dispatchEvent(new Event(NIULANG_CALL_EVENT)), title: "Niulang, your companion: call him over. Click him for his settings" } } : {})}
      files={{
        on: !!shown.explorer,
        // Cells that just arrived (an agent's new part, Niulang D0052) wait in the workspace: Files opens on it then.
        toggle: () => (waiting && !shown.explorer ? addWindow(api.current!, "items") : toggleWindow(api.current, "explorer")),
        title: "Your workspace and the knowledge base's files (one window, two tabs: Workspace and Files)",
        ...(waiting ? { badge: { n: waiting, label: `${waiting} new cell${waiting === 1 ? "" : "s"} in the workspace` } } : {}),
      }}
      // 3D (batch 26 d14; Ben: "make sure niulang overall top bar gets 3D button (since zhinu has schematic and layout button
      // so this keeps consistent)"): a new, empty 3D window with its cell pill's search focused. No cell dropdown here
      // any more: Find a cell… in the Workspace, or a window's cell pill.
      views={[{ label: "3D", title: "A new 3D window: pick its cell in its cell pill (each 3D window shows its own cell)", testid: "new-3d", press: () => window.dispatchEvent(new CustomEvent(NEW_VIEW_EVENT)), is: isViewId }]}
      draw={{ on: drawing, toggle: () => drawMode.toggle(), title: `Draw anywhere: on the 3D view, the lists, a whiteboard; then show it to the chat (${keymap.ink.map(showCombo).join(" / ")})` }}
      // 3D and Whiteboards are in Items now (batch 24 items 2 and 5, Niulang D0215): one item's views, as Zhinü D0440.
      tools={[{ label: "Library", title: "Standard hardware (ISO screws, nuts, washers, standoffs): pick the size, Place into the open assembly (Niulang D0130, D0134)", on: !!shown["library"], press: () => toggleWindow(api.current, "library"), is: (id) => id === "library" }]}
      // The busy text sits in the spacer (Niulang D0134): it takes the room left and never pushes the buttons or wraps the bar.
      toolsMore={<span className="nl-spacer nl-busy muted" data-testid="busy" title={s.busy || undefined}>{s.busy}</span>}
      chatBody={<ChatPanel />}
      filesBody={<FilesWindow workspace={<WorkspacePanel />} files={<ExplorerPanel />} />}
      here={s.selected ?? ""}
      popOut={(p) => api.current && popOut(api.current, p.group, POPOUTS)}
      {...(leavesMarker ? { leaves: { ...leavesMarker, open: () => { settingsSection.ask("session-map"); if (api.current) addWindow(api.current, "settings"); } } } : {})}
      settings={{ on: !!shown.settings, toggle: () => toggleWindow(api.current, "settings"), pending }}
      chat={{ on: !!shown.chat, toggle: () => toggleWindow(api.current, "chat") }}
      theme={{ choice: theme.choice, set: theme.setChoice }}
      account={{ client: s.client as never }}
      conn={lost ? { mode: "offline", label: "Offline", title: lost.words } : { mode: "live", label: s.me.id, title: "Connected to the session: changes are recorded as yours, and agents can join" }}
      afterConn={<><PeopleHere people={people} />{tasksOn && <TaskHere client={s.client} cell={s.model?.id} />}</>}
    />
  );
}

