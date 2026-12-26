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
import { useEffect, useMemo, useRef, useState } from "react";
import { DockviewReact, type DockviewApi, type IDockviewPanelProps, themeAbyssSpaced, themeLightSpaced } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { drawMode, FilesWindow, sessionAcrossStore, setKeyStripHidden, filesWindow, onOpenHotkeyIndex, useFilesTab, PanelInkTarget, pressKey, registerCommands, registerOtherAppCommand, useLeavesMarker, settingsCommands, settingsSection, setUpWindows, ShellBar, UniversalInk, useDrawing, useFeaturesState, useSharedAsks, useRecent, windowActions, WindowTab, type WindowSetup } from "@qixi/workbench";
import { useTheme } from "@qixi/ui";
import { type Actor, keymapOf, showCombo } from "@zhinu/core";
import { niulangChatInk } from "./chat.ts";
import { NIULANG_CALL_EVENT, NiulangCompanion, useCompanionOn } from "./companion.tsx";
import { BESIDE_VIEW_EVENT } from "./sketch-open.tsx";
import type { SketchSupport } from "@niulang/core";
import { ChatPanel, ExplorerPanel, FilePanel, ViewWindow, WhiteboardPanel } from "./panels.tsx";
import { WorkspacePanel } from "./workspace-panel.tsx";
import { connect, type NiulangClient } from "./session.ts";
import { EngineNote } from "./engine-note.tsx";
import { NiulangCtx, SlotsCtx, useAppState, useCellState, useNiulang } from "./state.tsx";
import { frontView, isViewId, NEW_VIEW_EVENT, OPEN_WHITEBOARD_EVENT, openWindows, TOGGLE_WINDOW_EVENT, VIEW_IDS } from "./windows.ts";
import { DIRECT_OF, KeymapCtx, NIULANG_APP_ACTIONS, NiulangHotkeys, niulangKeys, PANEL_OF, useKeymap, useNiulangKeymap, usePrefs } from "./keys.tsx";
import { kbInkStore, type KbInkEvents, kbWhiteboardStore, type KbCall, whiteboardItem } from "./stores.ts";
import { NiulangSettingsCtx, SettingsPanel } from "./settings.tsx";
import { connectionLost, justReloaded, lazyPanel, narrowWindow, PeopleHere, useConnectionLost, usePeopleHere, watchTyping } from "@qixi/workbench";
// Windows whose code loads the first time they open (batch 41 p2, F20): the library (its own 3D previews) and the
// Knowledge window; the sketcher and the Drawing window since batch 44.
const LibraryPanel = lazyPanel(() => import("./library-panel.tsx"), "LibraryPanel");
const KnowledgePanel = lazyPanel(() => import("./knowledge-panel.tsx"), "KnowledgePanel");
const SketchPanel = lazyPanel(() => import("./sketcher.tsx"), "SketchPanel");
const DrawingPanel = lazyPanel(() => import("./drawing-panel.tsx"), "DrawingPanel");
import type { KnowledgeTarget } from "@qixi/workbench";
import { drawingCommands, openDrawingOfOpenPart } from "./drawing-open.ts";
import { mateFromSelection } from "./corners.tsx";
import { cancelTool, deleteSelectedDimensions, startEdges, leaveForms, startTool } from "./tools.tsx";
import { cancelExactForm } from "./exact-form.tsx";
import { cancelStrength, strengthAddon } from "./strength-open.tsx";
import { cancelWalk, useWalkPlay } from "./walkthrough-open.tsx";
import { cancelMotion, motionAddon, motionNow, playMotion } from "./motion-open.tsx";
import { cancelToleranceForm, startToleranceForm } from "./tolerance-form.tsx";
import { cancelFeatureForm, featureFormState, FORM_OF, meshPicked, startFeatureForm } from "./feature-tools.tsx";
import { cancelOutputs, toggleParams, toggleSection } from "./outputs-ui.tsx";
import { cancelReview, toggleBefore, toggleReview } from "./review-lens.tsx";
import { cancelMoreForm, explodeKey, MORE_FORM_OF, startMoreForm, cancelSurfaceForm, startSurfaceForm, SURFACE_FORM_OF, cancelSheetForm, flatKey, setSheetAddon, SHEET_FORM_OF, startSheetForm } from "./forms.tsx";

/** Something short to say (a blocked pop-out): shown in the app's error line. */
const NIULANG_SAY = "niulang-say";
/** In a text box, Ctrl+Z is the box's own. */
const isTyping = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
};

/**
 * Undo / redo your own change (Niulang D0107). Refused when someone's later change sits on it: the line says who
 * and what, and asks before taking theirs too (undo anyway).
 */
async function undoOwn(client: NiulangClient, kind: "undo" | "redo", show: (t: string) => void, anyway = false): Promise<void> {
  try {
    const r = await client.call(`niulang.${kind}`, anyway ? { anyway } : {});
    if (!r) return show(kind === "undo" ? "Nothing of yours to undo." : "Nothing of yours to redo.");
    if (r.refused === undefined) return show(r.text);
    if (window.confirm(`${r.refused}\n\n${kind === "undo" ? "Undo" : "Redo"} anyway?`)) return undoOwn(client, kind, show, true);
    show(r.refused);
  } catch (x) {
    show((x as Error).message);
  }
}
const say = (text: string) => window.dispatchEvent(new CustomEvent(NIULANG_SAY, { detail: text }));
/**
 * Zhinü's window buttons (batch 11 item 8, Niulang D0025, Zhinü D0255): Pop out, Maximise / Restore and
 * Close on every window; Dock and Close in a pop-out (the OS × docks it back too).
 */
const WindowActions = windowActions({ popoutUrl: "/popout.html", toast: say });
/** Every Niulang window, main and pop-outs: zoom on its own, the theme and Niulang's root class. */
// Minimum widths (batch 36 M, Q0034): a 3D window needs room for its bar and feature pane; the rest take the shared ones.
const WINDOWS: WindowSetup = { app: "niulang", rootClass: "niulang", each: niulangKeys.install, minWidth: (id) => (isViewId(id) ? 320 : undefined) };

export function App() {
  const theme = useTheme("niulang.theme");
  const [conn, setConn] = useState<{ client: NiulangClient; me: Actor } | { error: string }>();
  useEffect(() => {
    let live = true;
    let c: NiulangClient | undefined;
    watchTyping(window);
    connect().then((x) => { c = x.client; if (!live) return x.client.close(); setConn(x); void x.client.closed.then(() => live && connectionLost()); }, (e: Error & { served?: boolean }) => {
      if (!live) return;
      setConn({ error: e.message });
      // There is a server, or was a moment ago: it is asked again.
      if (e.served || justReloaded()) connectionLost();
    });
    return () => { live = false; c?.close(); };
  }, []);
  if (!conn || "error" in conn) {
    return (
      <div className="app niulang">
        <ShellBar
          brand="牛郎 Niulang"
          files={{ on: false, toggle: () => undefined, title: "The knowledge base's files" }}
          draw={{ on: false, toggle: () => undefined, title: "Draw: once connected" }}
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
  const app = useAppState(client, me, theme.dark);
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
  // A tool belongs to the window it was started in: another 3D window coming to the front ends it (its picks, its form
  // are on the other cell). Not on the first render.
  const firstFront = useRef(true);
  useEffect(() => {
    if (firstFront.current) { firstFront.current = false; return; }
    cancelToleranceForm(); cancelExactForm(); cancelFeatureForm(); cancelMoreForm(); cancelSurfaceForm(); cancelSheetForm(); cancelTool(); cancelOutputs(); cancelReview(); cancelStrength(); cancelMotion(); cancelWalk();
  }, [front]);
  const call = useMemo<KbCall>(() => ((m, p) => client.call(m, p as never)) as KbCall, [client]);
  // Kept ink and whiteboards hear the session's kbInk (an agent's sketch from the chat shows at once, Zhinü D0349).
  const inkEvents = useMemo<KbInkEvents>(() => (fn) => client.on("kbInk", fn), [client]);
  const ink = useMemo(() => kbInkStore(call, inkEvents), [call]);
  // Whiteboards are the open item's (Niulang D0080), then the knowledge base's own.
  const boards = useMemo(() => kbWhiteboardStore(call, undefined, inkEvents), [call]);
  useEffect(() => () => boards.close(), [boards]);
  // The cell asked for once known, not the 3D model's (batch 36 f2: no "Open a cell" while the 3D opens).
  const boardItem = whiteboardItem(state).item;
  useEffect(() => boards.setItem(boardItem), [boards, boardItem]);
  useEffect(() => { ink.load().catch(state.fail); }, [ink]);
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
  const features = useFeatures(client);
  useEffect(() => { strengthAddon.set(features.includes("niulang-checks")); motionAddon.set(features.includes("niulang-motion")); }, [features]);
  // Sheet metal's keys and strip entries follow its add-on (batch 21 item G, Niulang D0188).
  const sheetOn = features.includes("niulang-sheet-metal");
  useEffect(() => setSheetAddon(sheetOn), [sheetOn]);
  // Which windows are open, for the bar's pressed buttons (as Zhinü's togglePanel).
  const [shown, setShown] = useState<Record<string, boolean>>({});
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
    run: (a) => {
      if (a === "help") setHelpOpen(true);
      else if (a === "fit") state.viewer.current?.frameAll();
      else if (a === "seeThrough") state.setSeeThrough((x) => !x);
      // Tools in the 3D view (tools.tsx, Niulang D0101–D0104): Measure, Fillet, Chamfer; direct edits on the picked faces.
      else if (a === "measure") { if (state.model) startTool({ kind: "measure" }); else state.setError("Open a cell first, then M measures in 3D"); }
      else if (a === "measureAngle") { if (state.model) startTool({ kind: "measure", three: true }); else state.setError("Open a cell first, then A measures an angle from three points"); }
      else if (a === "fillet" || a === "chamfer") startEdges(state, a);
      // Batch 19's features by hand (batch 20 item A, Niulang D0154): a small form under the view.
      else if (a === "tolerance") startToleranceForm(state, leaveForms); // Niulang 0246
      else if (FORM_OF[a]) startFeatureForm(state, FORM_OF[a]!);
      // Parameters (=) and the section view (Shift+S), batch 20 item C (outputs-ui.tsx, Niulang D0164, D0168).
      else if (a === "params") toggleParams(state);
      else if (a === "section") { if (state.model) toggleSection(state); else state.setError("Open a cell first, then Shift+S cuts it with a plane"); }
      // Batch 20 item D (Niulang D0169–D0172): a small form under the view; the exploded view in an assembly.
      else if (MORE_FORM_OF[a]) startMoreForm(state, MORE_FORM_OF[a]!);
      // Batch 21 item F (Niulang D0182): surfaces, a small form under the view.
      else if (SURFACE_FORM_OF[a]) startSurfaceForm(state, SURFACE_FORM_OF[a]!, featureFormState().sketch);
      else if (a === "exploded" || a === "explodeBack" || a === "explodeOn") explodeKey(state, a);
      // Batch 21 item G (forms.tsx, Niulang D0188): sheet metal forms and the flat pattern.
      else if (SHEET_FORM_OF[a]) startSheetForm(state, SHEET_FORM_OF[a]!);
      else if (a === "flatPattern") flatKey(state);
      // The review lens (batch 22 item B, Niulang D0194): I what the agent just did, Shift+I before / after.
      else if (a === "review") toggleReview(state);
      else if (a === "reviewBefore") toggleBefore(state);
      // Delete selected (batch 18 item 6, Niulang D0138): the selected measurements, else the picked faces (delete and heal).
      else if (a === "deleteSelected") {
        if (deleteSelectedDimensions(state)) return;
        if (state.picked?.faces.length) window.dispatchEvent(new CustomEvent("niulang-direct-run", { detail: { op: "delete-faces" } }));
        else state.setError("Select a measurement (click its words) or click a face in 3D first, then Delete");
      }
      else if (DIRECT_OF[a]) {
        const op = DIRECT_OF[a]!;
        // No faces but a feature selected: its whole body (Niulang 0240).
        if (op !== "push-pull" && state.model?.kind === "item" && (state.picked?.faces.length ? meshPicked(state) : state.feature)) startFeatureForm(state, "body"); // a mesh moves whole (Niulang 0249)
        else if (!state.picked?.faces.length) state.setError("Click a face in 3D first (Shift+click for more)");
        else startTool({ kind: "direct", op });
      }
      else if (a === "sessionMap") {
        // The session map is a Settings section (Zhinü D0437); its key opens Settings there, with the add-on's off message when it is off.
        settingsSection.ask("session-map");
        if (api.current) addWindow(api.current, "settings");
      }
      else if (PANEL_OF[a]) toggleWindow(api.current, PANEL_OF[a]!);
    },
    other: (e, a) => {
      // Mates (Niulang D0041): J draws a mate in an assembly; F, Tab, Ctrl+Enter, Ctrl+⌫ act on a proposal. A key
      // that finds nothing to do is left to the browser (Tab still moves the focus).
      const m = state.mate;
      // Draw to model (Niulang D0043): a reading shown on a part takes Tab, Ctrl+Enter, Ctrl+⌫ and Esc first.
      const dr = state.draw;
      // Esc leaves the tool that's on (the measurement in progress first).
      if (a === "cancel" && (cancelToleranceForm() || cancelExactForm() || cancelFeatureForm() || cancelMoreForm() || cancelSurfaceForm() || cancelSheetForm() || cancelTool() || cancelOutputs() || cancelReview() || cancelStrength() || cancelMotion() || cancelWalk())) { e.preventDefault(); return; }
      if (dr.draft && (a === "nextReading" || a === "keepProposal" || a === "dropProposal" || a === "cancel")) {
        const ok = a === "nextReading" ? dr.next() : a === "keepProposal" ? dr.keep() : dr.drop();
        if (ok) e.preventDefault();
        return;
      }
      // Driving a joint (Niulang D0088): Y plays / pauses; Esc stops driving (after a drawn mate or a proposal).
      if (a === "play") {
        // Motion open (Niulang 0258): its run is what plays.
        if (motionNow() ? playMotion() : state.model?.kind === "assembly" && state.drive.play()) e.preventDefault();
        return;
      }
      // Check clashes (Niulang D0118): X, in an assembly; the answer goes on the card and its Clashes section.
      if (a === "clash") {
        const asm = state.model?.kind === "assembly" ? state.model.id : undefined;
        if (!asm) return;
        e.preventDefault();
        void state.run("Checking clashes…", async () => state.setClash(await state.call("clash.check", { assembly: asm })));
        return;
      }
      // Shift+O: the open part's drawing (Niulang D0174).
      if (a === "drawing") { e.preventDefault(); void openDrawingOfOpenPart(state); return; }
      // J with corners selected mates them (batch 18 item 5, Niulang D0137); else it draws an arrow.
      const done = a === "mate" ? (state.model?.kind === "assembly" && (mateFromSelection(state) || (m.setDrawing((x) => !x), true)))
        : a === "flipMate" ? m.flip()
        : a === "nextReading" ? m.nextReading()
        : a === "keepProposal" ? m.keep()
        : a === "dropProposal" ? m.drop()
        : a === "cancel" ? (m.drawing ? (m.setDrawing(false), true) : m.draft ? (m.setDraft(undefined), true) : state.drive.driver ? (state.drive.close(), true) : false)
        : undefined;
      if (done !== undefined) {
        if (done) e.preventDefault();
        return;
      }
      // Ctrl+Z / Ctrl+Y outside draw mode: your own changes (features, direct edits, assemblies, mates, keeps, notes, …), with a note on what it undid (Niulang D0107, D0117).
      if ((a === "undo" || a === "redo") && !drawMode.on && !isTyping(e)) {
        e.preventDefault();
        void undoOwn(client, a, state.setError);
        return;
      }
      // No "/" key any more (Zhinü D0373, Niulang D0120): a / command is typed in the chat's box.
    },
  });

  // Browser-kept settings an agent changed (set_preference theme / keyStrip → view.setLocal, Zhinü D0498): applied as
  // if picked on the Settings page, with a note saying who changed it. Niulang keeps its own theme choice; the agent's goes to both.
  const setTheme = useRef(theme.setChoice);
  setTheme.current = theme.setChoice;
  useEffect(() => client.on("local", ({ by, theme: t, keyStrip }) => {
    if (t) setTheme.current(t);
    if (keyStrip !== undefined) setKeyStripHidden(!keyStrip);
    const who = by.kind === "agent" ? by.model : by.id;
    say(`${who} set ${[t ? `the theme to ${t === "system" ? "follow the system" : t}` : "", keyStrip !== undefined ? `the key strip to ${keyStrip ? "shown" : "hidden"}` : ""].filter(Boolean).join(" and ")}.`);
  }), [client]);
  // Settings from an agent (open_tab "settings", or "features", its old name) and from find a command (Niulang D0047).
  useEffect(() => client.on("tab", (t) => {
    if (t.tab !== "settings" || !api.current) return;
    settingsSection.ask(t.section);
    addWindow(api.current, "settings");
  }), [client]);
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
      // The Knowledge window (Qixi Q0043): one window, sent to the cell and page asked for.
      if (id === "knowledge" && typeof d !== "string") {
        const k = a.getPanel("knowledge");
        if (k) {
          k.api.updateParameters({ dir: undefined, cell: undefined, page: undefined, ...d.params });
          return k.api.setActive();
        }
        // Beside the 3D window, not a tab in its group: Show in 3D brings the 3D window forward and the wiki stays in view.
        const view = a.getPanel(frontView.id());
        a.addPanel({ id: "knowledge", component: "knowledge", title: "Knowledge", params: d.params, position: view ? { referencePanel: view.id, direction: narrowWindow() ? "within" : "right" } : { direction: "right" } });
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
    // The library (Niulang D0130): standard hardware and other parts with a 3D view, placed into the open assembly.
    library: () => <LibraryPanel />,
    // The Knowledge window (Qixi Q0043, batch 38 b6): a cell's wiki, shared with Zhinü.
    knowledge: (p: IDockviewPanelProps<KnowledgeTarget>) => <KnowledgePanel {...p} />,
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
        <SketchPanel {...p.params} onTitle={(t) => p.api.setTitle(t)} onClose={() => p.api.close()} />
      </>
    ),
  }), [ink, boards]);

  return (
    <SlotsCtx.Provider value={slots}>
    <NiulangCtx.Provider value={state}>
     <KeymapCtx.Provider value={keymap}>
     <NiulangSettingsCtx.Provider value={settingsValue}>
      <div className="app niulang">
        <Bar theme={theme} companion={companion} api={api} shown={shown} sessionMap={features.includes("session-map")} />
        {state.error && <div className="nl-error" role="alert"><span className="level-fail">✕</span> {state.error} <button type="button" className="mini" onClick={() => state.setError(undefined)}>×</button></div>}
        <EngineNote client={client} />
        <PhoneNote />
        <div className="body">
          <div className="dock">
            <DockviewReact
              className="zh-dock"
              theme={{ ...(theme.dark ? themeAbyssSpaced : themeLightSpaced), gap: 10 }}
              components={components}
              singleTabMode="fullwidth"
              defaultTabComponent={WindowTab}
              rightHeaderActionsComponent={WindowActions}
              popoutUrl="/popout.html"
              onReady={(e) => {
                api.current = e.api;
                setUpWindows(e.api, WINDOWS);
                const sync = () => {
                  const open = Object.fromEntries(e.api.panels.map((p) => [p.id, true]));
                  setShown(open);
                  openWindows.set(open);
                };
                e.api.onDidAddPanel(sync);
                e.api.onDidRemovePanel(sync);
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
                  const v = VIEW_IDS.map((x) => e.api.getPanel(x)).find((x) => x?.group && p.group?.id === x.group.id);
                  if (!v) return;
                  requestAnimationFrame(() => v.api.setActive());
                });
                e.api.addPanel({ id: "view", component: "view", title: "3D" });
                // No whiteboard tab at start (Qixi Q0031): a whiteboard is a view of a cell, opened from its Workspace row.
                // The Files window open at first, as in Zhinü (batch 34 d1/t5, amending Niulang 0218's "starts without
                // it"; Ben, 2026-12-12: "can you have the side workspace tab open by default just like in zhinu"). Zhinü
                // opens it on every start wider than 900 px and remembers no closed state (no saved layout), so neither
                // does Niulang. Its tab is the last used one; the first time, the Workspace (Ben asked for that tab).
                const filesOpen = window.innerWidth > 900;
                if (filesOpen) {
                  if (!filesTabRemembered()) filesWindow.set("workspace");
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
          chat={niulangChatInk}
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

/** Whether this browser has a last-used Files window tab for Niulang (`niulang.filesTab`, Zhinü D0462). */
function filesTabRemembered(): boolean {
  try {
    return localStorage.getItem("niulang.filesTab") !== null;
  } catch {
    return false;
  }
}

const NARROW_TABS: Record<string, string> = { chat: "Chat", whiteboard: "Whiteboard", explorer: "Files", library: "Library", settings: "Settings" };

/** Where each window opens when asked for (the bar, the chat's "Show the chat", the explorer). */
function addWindow(a: DockviewApi, asked: string) {
  // The workspace is a tab of the Files window (batch 25 c16, Niulang 0219): "items" (its old window) opens it there.
  if (asked === "items") filesWindow.set("workspace");
  const id = asked === "items" ? "explorer" : asked;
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
  if (id === "settings") a.addPanel({ id: "settings", component: "settings", title: "Settings", position: { direction: "right" }, initialWidth: 560 });
}

/** A bar button or an Items row (the 3D view, Niulang D0215): open the window, or close it when it's open and in front (as Zhinü's togglePanel). */
function toggleWindow(a: DockviewApi | undefined, asked: string) {
  if (!a) return;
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

/** The add-ons on in the session (features.list), live. */
function useFeatures(client: NiulangClient): string[] {
  const [on, setOn] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    client.call("features.list", {}).then((f) => live && setOn(f.on), () => undefined);
    const off = client.on("features", (f) => setOn(f.on));
    return () => { live = false; off(); };
  }, [client]);
  return on;
}

function Bar({ theme, companion, api, shown, sessionMap }: { theme: Theme; companion?: boolean; api: { current: DockviewApi | undefined }; shown: Record<string, boolean>; sessionMap: boolean }) {
  const s = useNiulang();
  const keymap = useKeymap();
  const drawing = useDrawing();
  const asks = useSharedAsks(s.client as never);
  const pending = (useFeaturesState(s.client as never)?.pending.length ?? 0) + asks;
  const people = usePeopleHere(s.client), lost = useConnectionLost();
  const leavesMarker = useLeavesMarker(s.client as never, true, s.me.id, sessionMap);
  // New cells not seen yet (batch 25 review: with the Files window closed or on Files, they'd show nowhere): a count on
  // Files while the workspace isn't in sight. Seeing the workspace takes them off (workspace-panel.tsx).
  const tab = useFilesTab();
  const waiting = shown.explorer && tab === "workspace" ? 0 : s.arrived.length;
  const win = (id: string, label: string, title: string) => (
    <button key={id} type="button" className={`icon${shown[id] ? " on" : ""}`} onClick={() => toggleWindow(api.current, id)} aria-pressed={!!shown[id]} title={title}>{label}</button>
  );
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
      afterBrand={<button type="button" className="icon" data-testid="new-3d" onClick={() => window.dispatchEvent(new CustomEvent(NEW_VIEW_EVENT))} title="A new 3D window: pick its cell in its cell pill (each 3D window shows its own cell)">3D</button>}
      draw={{ on: drawing, toggle: () => drawMode.toggle(), title: `Draw anywhere: on the 3D view, the lists, a whiteboard; then show it to the chat (${keymap.ink.map(showCombo).join(" / ")})` }}
      tools={<>
        {/* 3D and Whiteboards are in Items now (batch 24 items 2 and 5, Niulang D0215): one item's views, as Zhinü D0440. */}
        {win("library", "Library", "Standard hardware (ISO screws, nuts, washers, standoffs): pick the size, Place into the open assembly (Niulang D0130, D0134)")}
        {/* The busy text sits in the spacer (Niulang D0134): it takes the room left and never pushes the buttons or wraps the bar. */}
        <span className="nl-spacer nl-busy muted" data-testid="busy" title={s.busy || undefined}>{s.busy}</span>
      </>}
      {...(leavesMarker ? { leaves: { ...leavesMarker, open: () => { settingsSection.ask("session-map"); if (api.current) addWindow(api.current, "settings"); } } } : {})}
      settings={{ on: !!shown.settings, toggle: () => toggleWindow(api.current, "settings"), pending }}
      chat={{ on: !!shown.chat, toggle: () => toggleWindow(api.current, "chat") }}
      theme={{ choice: theme.choice, set: theme.setChoice }}
      conn={lost ? { mode: "offline", label: "Offline", title: lost.words } : { mode: "live", label: s.me.id, title: "Connected to the session: changes are recorded as yours, and agents can join" }}
      afterConn={<PeopleHere people={people} />}
    />
  );
}

