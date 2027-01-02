/**
 * App shell: header, file explorer, and a dock layout of panels (schematic
 * views, files, chat). Panels can be split side by side, stacked as
 * tabs, or popped out into separate windows
 * (other monitors). dockview (MIT) handles the layout.
 */
import { said } from "@zhinu/core/words";
import { endedWords, lostRun } from "./code/lost-run.ts";
import { useLibraryFromUrl } from "./library-cells.ts";
import { clockWords, setClockChoice, beginNotices, TaskHere, agentInkView, inkPlayback, onOpenHotkeyIndex, pressKey, registerCommands, registerOtherAppCommand, setKeyStripHidden, settingsCommands, settingsSection } from "@qixi/workbench";
import { schematicCommands } from "./schematic-commands.ts";
import { AddCell } from "./AddCell.tsx";
import { AgentMade } from "./AgentMade.tsx";
import { exampleRows } from "./example-rows.ts";
import { useExamples } from "./examples.ts";
import { onProjectCopy, openCopyProject, type ProjectCopyAsk } from "./project-copy-open.ts";
import { actionEdits, actorLabel, APP_ACTIONS, CIRCUIT_FILE, type EditAction, defaultExplorerRoots, EXPLORER_ROOTS_VERSION, hasCellExt, type ExplorerRoot, type ExplorerRoots, moduleOfPanel, moveRoot, rootKey, showCombo, kbAddress } from "@zhinu/core";
import {
  type DockviewApi,
  DockviewReact,
  type DockviewTheme,
  type IDockviewHeaderActionsProps,
  type IDockviewPanel,
  type IDockviewPanelProps,
  themeAbyssSpaced,
  themeLightSpaced,
  type AddPanelPositionOptions,
} from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { TrashDialog } from "./TrashDialog.tsx";
import { useExplorerReveal } from "./explorer-reveal.ts";
import { CALL_EVENT, Companion } from "./companion/ZhinuCompanion.tsx";
import { type PlacePick, placePick } from "./place-pick.ts";
import { isThreeD, openThreeD } from "./three-d-open.ts";
import { ADDON_PANELS } from "./addon-panels.tsx";
import { type LibraryRequest, openLibrary } from "./library-open.ts";
import { askBeforeClose, closePanel, applyLanguage, applyViewCube, looksOnly, useConnectionLost } from "@qixi/workbench";
import { CODE_EVENT, type CodeRequest } from "./code/open.ts";
import { allDrafts, bringBack, filePlace, keptText, mayLose, useDraft, useKeptWords } from "./code/drafts.ts";
import { openIn3D } from "./other-app.ts";
import { besidePartner, LIVE_PLOT, rememberHands, tuckSchematic } from "./live/pair.ts";
import type { SymbolEditorRequest } from "./symbol-editor/open.ts";
import { isMarkdownFile, type MarkdownMode, MarkdownToggle, MarkdownView, showLink } from "./MarkdownView.tsx";
import { folderFileOf, GROUPS, useZhinu, ZhinuProvider } from "./context.tsx";
import { ItemsPanel } from "./ItemsPanel.tsx";
import { HotkeyHelp } from "./HotkeyHelp.tsx";
import { FindDialog } from "./FindDialog.tsx";
import { type DeleteTarget, Explorer, type FileEntry, isBoardFile, type MenuItem, type OpenAs, sheetDefault, sheetPlace } from "@qixi/workbench";
import { type BoardOpen, boardViewer, viewerFor } from "./board/api.ts";
import { fromBase64 } from "./board/open-files.ts";
import { SchematicPanel } from "./SchematicPanel.tsx";
import type { BoardWindowPrefs } from "./board/index.ts";
import { ensureDesignBoard, useDesignBoard } from "./board/design-board.ts";
import { barActions, CellScope, openWindows, useOpenWindows } from "./cell-scope.tsx";
import { askStore, type ChatRef } from "./ask-about.tsx";
import { chatStore } from "./chat-host.ts";
import { useFrontViewOnly, views } from "./views.ts";
import { installAppKeys, setAppKeys } from "./app-keys.ts";
import { openFind } from "./FindDialog.tsx";
import { runInChat } from "./chat-queue.ts";
import { can, roleOf } from "./role.ts";
import { cellInkFileName, chapterOfFile, inDatasheet, isJsonlFile, jsonlToMarkdown, plotOpenWhy, tabForFile } from "@zhinu/core";
import { PointsHere } from "./PointsHere.tsx";
import { tableTitleOf } from "./table/table-title.ts";
import { inDesktopApp, nameOf, type OpenTab, openLocalFile, openTab, panelIdOf, pasteProductLink, readText, takeSharedLink } from "./workbench/tabs.ts";
import { webInstead } from "./workbench/web-links.tsx";
import { KNOWLEDGE_EVENT } from "./knowledge-open.ts";
import { bomViews } from "./table/bom-view-store.ts";
import { isNiulangWindow, NIULANG_LIBRARY, NIULANG_WINDOW_EVENT, type NiulangWindowRequest, openNiulangWindow, planThreeD, THREE_D_ADDON, THREE_D_EVENT, THREE_D_IDS, type ThreeDParams, type ThreeDRequest } from "./three-d-open.ts";
import { threeDKeys, threeDWindows } from "./three-d-windows.ts";
import type { KnowledgeTarget } from "@qixi/workbench";
import { CHAT_PANEL, drawMode, FilesWindow, filesWindow, keptChatWidth, cellName, dropOverlay, narrowWindow, OwnWindow, phoneDevice, phoneDock, phoneSide, popOut, rememberedChatWidth, usePhoneLayout, useLeavesMarker, setUpWindow, setUpWindows, ShellBar, useDrawing, windowActions, WindowTab, type WindowSetup, withGaps } from "@qixi/workbench";
import { type DeletePlace, OpenDialog, PanelInkTarget, useExplorerDelete } from "@qixi/workbench";
import { fileEntryOfChoice } from "./open-choice.ts";
import { UniversalInk } from "./ink/UniversalInk.tsx";
import type { StepPlace, StepShown } from "@zhinu/core";
import { cellShown, onCellRenamed, renamedParams, sameCell, useCellVisit } from "./cell-renames.ts";
import { needsOf, noteOf, planStepWindows, stepWindows, windowsNow } from "./step-windows.ts";
import { useSimDecor } from "./sim/explorer.ts";
import type { ToastAction } from "./undo-note.ts";
import { assemblyWindows, DOCK_APP, dockMemoryOn, layoutToRestore, savableLayout, savedBefore, saveLayoutPatch } from "./dock-memory.ts";
import { useScopeSharing } from "./scope-sharing.ts";
import { ACCOUNT_TITLE, AccountPage, followPointing, lazyChunk, lazyPanel, useAccountWindow, useJoinAsks, useOpenReports, useSharedAsks, AddAiHost } from "@qixi/workbench";
import { ZhinuPeople } from "./people.tsx";
// Notes a person's open gestures from the start, for the Plot that loads later (plot-gestures.ts).
import "./workbench/plot-gestures.ts";

// Windows whose code loads the first time they open (batch 41 p2, F20): the first screen carries only what it draws.
// The 3D view comes with the Library and the layout; the plot (uPlot, KaTeX), the simulation window, chat, the
// datasheet / PDF reader, tables, whiteboards and the symbol editor are each their own chunk.
const SharingNow = lazyChunk(() => import("./bench/SharingNow.tsx"), "SharingNow");
/** The word in the top bar that this tab shares a scope; its code comes when one is shared. */
const ScopeShared = () => (useScopeSharing() ? <Suspense fallback={null}><SharingNow /></Suspense> : null);
const SharedIn = lazyPanel(() => import("./SharedIn.tsx"), "SharedIn", null);
const WhiteboardPanel = lazyPanel(() => import("./sketch/WhiteboardPanel.tsx"), "WhiteboardPanel");
const SimulationWindow = lazyPanel(() => import("./sim/SimulationWindow.tsx"), "SimulationWindow");
const ChatPanel = lazyPanel(() => import("./ChatPanel.tsx"), "ChatPanel");
/** Your account (Qixi Q0300). */
function ZhinuAccount() {
  const { src } = useZhinu();
  if (!src.client) return <div className="panel-empty">Your account is on the Qixi server, and this page isn't connected to one.</div>;
  return <AccountPage client={src.client} person={src.me?.id ?? "You"} toast={toast} openSettings={() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "settings" }))} />;
}
const SettingsPanel = lazyPanel(() => import("./SettingsPanel.tsx"), "SettingsPanel");
const LibraryView = lazyPanel(() => import("./LibraryView.tsx"), "LibraryView");
const SymbolEditorWindow = lazyPanel(() => import("./symbol-editor/SymbolEditorWindow.tsx"), "SymbolEditorWindow");
const CodeView = lazyPanel(() => import("./CodeView.tsx"), "CodeView");
const CodeWindow = lazyPanel(() => import("./code/CodeWindow.tsx"), "CodeWindow");
const TechnologyUpdate = lazyPanel(() => import("./TechnologyUpdate.tsx"), "TechnologyUpdate");
const ExportWizard = lazyPanel(() => import("./Interop.tsx"), "ExportWizard", null);
const ImportWizard = lazyPanel(() => import("./Interop.tsx"), "ImportWizard", null);
const SimFileEditor = lazyPanel(() => import("./sim/SimFileEditor.tsx"), "SimFileEditor");
const BoardPanel = lazyPanel(() => import("./board/index.ts"), "BoardPanel");
const LayoutWindow = lazyPanel(() => import("./board/board-window.tsx"), "LayoutWindow");
// Niulang's 3D window (batch 50 item 3, Qixi Q0089): three.js and all of Niulang's code come with the first one.
const ThreeDWindow = lazyPanel(() => import("./three-d/ThreeDWindow.tsx"), "ThreeDWindow");
const SketchWindow = lazyPanel(() => import("./three-d/ThreeDWindow.tsx"), "SketchWindow");
const DrawingWindow = lazyPanel(() => import("./three-d/ThreeDWindow.tsx"), "DrawingWindow");
const MechanicalLibraryWindow = lazyPanel(() => import("./three-d/ThreeDWindow.tsx"), "MechanicalLibraryWindow");
const ThreeDHost = lazyPanel(() => import("./three-d/ThreeDWindow.tsx"), "ThreeDHost", null);
const BrowserPanel = lazyPanel(() => import("./workbench/BrowserPanel.tsx"), "BrowserPanel");
const PdfPanel = lazyPanel(() => import("./workbench/PdfPanel.tsx"), "PdfPanel");
const PlotPanel = lazyPanel(() => import("./workbench/PlotPanel.tsx"), "PlotPanel");
const TableViewer = lazyPanel(() => import("./table/TableViewer.tsx"), "TableViewer");
const KnowledgePanel = lazyPanel(() => import("./KnowledgePanel.tsx"), "KnowledgePanel");
const DatasheetPanel = lazyPanel(() => import("./KnowledgePanel.tsx"), "DatasheetPanel");
const KnowledgePreview = lazyPanel(() => import("./KnowledgePanel.tsx"), "KnowledgePreview");

/** `lines`: 0-based first and last line to highlight (D0142: an agent pointing at lines). */
type FileParams = { fileId: string; line?: number; key?: number; lines?: [number, number] };

/** A click on a cell in Files. Its code comes with the first one: it is not on the first screen. */
const openCellAt = (z: ReturnType<typeof useZhinu>, dir: string) => import("./open-there.ts").then((m) => m.openCellAt(z, dir));

/** The file explorer as a dock panel; marks the file whose tab is active. */
function ExplorerPanel({ containerApi }: Pick<IDockviewPanelProps, "containerApi">) {
  const z = useZhinu();
  const simDecor = useSimDecor();
  const [active, setActive] = useState(containerApi.activePanel?.id);
  useEffect(() => {
    const d = containerApi.onDidActivePanelChange((e) => setActive(e.panel?.id));
    return () => d.dispose();
  }, [containerApi]);
  const sheet = active && views.get().paths[active];
  const activeId = active?.startsWith("file:") ? active.slice(5) : sheet ? `sheet:${sheet}` : undefined;
  const client = z.src.client;
  const open = (f: FileEntry, as: OpenAs) => {
    if (typeof as === "object") return z.openFile(`sheet:${as.copy}`);
    // A whiteboard (whiteboards/<name>.json, D0142; in a knowledge base chat/whiteboards/, D0468) opens in the whiteboard window ("Open as text" still shows the file).
    // Decided by the file's path in the open design (FileEntry.whiteboard), not by the root it is listed under: under the
    // product root (D0156) or the workspace its id is "disk:workspace:products/…" (D0185).
    if ((as === "default" || as === "whiteboard") && f.whiteboard) return window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: f.whiteboard }));
    // PDFs, CSVs and plot data open in their workbench tabs (D0088); "Open as text" still shows the raw file.
    const tab = as === "pdf" || as === "table" || as === "plot" ? as : as === "default" && !f.sheet && (f.id.startsWith("disk:") || f.id.startsWith("folder:")) ? tabForFile(f.path) : undefined;
    if (tab) return openTab({ tab, fileId: f.id, title: f.path.split("/").pop()! });
    const how = as === "default" ? (f.sheet ? sheetDefault() : isBoardFile(f.path) ? "board" : "raw") : as;
    if (how === "schematic" && f.sheet) return z.openFile(`sheet:${f.sheet}`);
    if ((how === "schematic-tab" || how === "schematic-window") && f.sheet) return z.openFile(`sheet:${f.sheet}`, undefined, how === "schematic-tab" ? "tab" : "window");
    if (how === "board" && client) {
      // A board from an opened folder or the design's files: its own board view (D0072).
      const { dir, path } = f.folder ? folderFileOf(f.id) : { dir: "", path: f.path };
      // The design's own board: its board panel (D0071). It's loaded on demand (D0197), so load it first to know its files.
      const designs = () => {
        const main = boardViewer.get();
        return !!main.board && main.designId === z.src.designId && main.board.source.files.includes(path.split("/").pop()!);
      };
      const [, root, ...rest] = f.id.split(":");
      const ready = f.folder ? Promise.resolve() : ensureDesignBoard(client, z.src.designId);
      const bytes = (): Promise<Uint8Array> => f.folder
        ? client.call("folder.readBytes", { dir, path }).then((r) => fromBase64(r.base64))
        : client.call("files.read", { root: root as "design" | "source" | "workspace", path: rest.join(":") }).then((r) => new TextEncoder().encode(r.text));
      return void ready
        .then(() => (!f.folder && designs() ? boardViewer.reveal() : bytes().then(async (data) => {
          const name = path.split("/").pop()!;
          // The KiCad board reader loads with the first board file opened (batch 41 p2).
          const { board } = (await import("@zhinu/kicad-io/board-files")).importBoardFiles([{ name, data }]);
          if (!board) throw new Error(`${name} isn't a board`);
          viewerFor(`board-${Date.now().toString(36)}`).openBoard(board, { from: "file", title: name });
        })))
        .catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })));
    }
    z.openFile(f.id);
  };
  // The roots (D0139): the person's list, edited here; the open design revealed in its product's root (D0156), else in the workspace's tree.
  const r = z.roots;
  const list = r.list;
  const keys = z.groups.map((g) => g.key ?? g.name);
  const inList = (key: string) => list.some((x) => rootKey(x) === key);
  const withDesign = (): ExplorerRoot[] => (inList("design") || !keys.includes("design") ? list : [{ kind: "design" }, ...list]);
  const save = (roots: ExplorerRoot[], extra: Partial<ExplorerRoots> = {}) => z.setRoots({ schemaVersion: EXPLORER_ROOTS_VERSION, roots, ...(r.showDesignRoot ? { showDesignRoot: true } : {}), ...extra });
  const rootMenu = (key: string): MenuItem[] => {
    const all = withDesign();
    const i = all.findIndex((x) => rootKey(x) === key);
    const root = all[i];
    if (!root) return [];
    const at = keys.indexOf(key);
    const move = (to: number) => save(moveRoot({ schemaVersion: EXPLORER_ROOTS_VERSION, roots: all }, key, to).roots);
    return [
      { label: "Rename…", run: () => {
        const name = window.prompt("Name shown for this root (empty: the usual name)", z.groups[at]?.name ?? "")?.trim();
        if (name === undefined) return;
        save(all.map((x, j) => (j === i ? { ...x, label: name || undefined } as ExplorerRoot : x)).map((x) => (x.label === undefined ? (({ label: _, ...y }) => y as ExplorerRoot)(x) : x)));
      } },
      { label: "Move up", run: () => move(i - 1), disabled: i <= 0 },
      { label: "Move down", run: () => move(i + 2), disabled: i >= all.length - 1 },
      { label: "Remove from the explorer (nothing is deleted)", run: () => save(all.filter((x) => rootKey(x) !== key), key === "design" ? { showDesignRoot: false } : {}) },
    ];
  };
  const canShare = r.canShare && can(client, "admin");
  const blankMenu: MenuItem[] = client
    ? [
        ...(!inList("product") ? [{ label: "Add the open project (follows the open cell)", run: () => save([{ kind: "product" }, ...list]) }] : []),
        ...(!inList("kb") ? [{ label: "Add the knowledge base", run: () => save([...list.filter((x) => x.kind === "product"), { kind: "kb" }, ...list.filter((x) => x.kind !== "product")]) }] : []),
        ...(!inList("source") ? [{ label: "Add the KiCad original (when the cell has one)", run: () => save([...list, { kind: "source" }]) }] : []),
        { label: "Show the open cell as its own root", checked: r.showDesignRoot, run: () => save(r.showDesignRoot ? list.filter((x) => x.kind !== "design") : list, { showDesignRoot: !r.showDesignRoot }) },
        ...(canShare ? [{ label: "Use these roots for everyone in this knowledge base", run: z.shareRoots }] : []),
        ...(r.from === "person" ? [{ label: "Use the knowledge base's roots", run: z.useSharedRoots }] : []),
        { label: "Default roots", run: () => z.setRoots(defaultExplorerRoots()) },
        { label: "Open a run or file… (any cell, the knowledge base, this computer)", run: () => setOpenDlg(true) },
        { label: "Trash… (deleted files, deletes waiting for you)", run: () => setTrashOpen(true) },
      ]
    : [];
  // The shared Open… dialog (batch 31 f4, Q0017): a file opens as a click in Files opens it.
  const [openDlg, setOpenDlg] = useState(false);
  // Delete (D0327): the link report first, then to the trash. Files of the design and the workspace only.
  const [trashOpen, setTrashOpen] = useState(false);
  // Where a target is for files.delete; the dialog, the structure check and Undo are shared with Niulang (batch 31 f10, Q0017).
  const deletePlace = (t: DeleteTarget): DeletePlace => {
    const one = "file" in t ? t.file : t.folder.files[0];
    const m = one?.id.match(/^disk:(design|workspace):(.+)$/);
    if (!one || !m || ("file" in t && t.file.sheet)) return { refused: "Only files of the cell and the knowledge base can be deleted here (a KiCad original and opened folders are read-only)." };
    const root = m[1] as "design" | "workspace";
    let path = m[2]!;
    if ("folder" in t) {
      // The folder's path in its root: the file's path there, less what follows the folder in the tree.
      const below = one.path.slice(t.folder.path.length);
      if (!one.path.startsWith(t.folder.path) || !path.endsWith(below)) return { refused: "Can't tell where that folder is on disk" };
      path = path.slice(0, path.length - below.length);
    }
    return { root, path, ...(root === "workspace" ? { kbPath: path } : {}) };
  };
  const del = useExplorerDelete({ client, place: deletePlace, notify: toast });
  const designOwn = keys.includes("design");
  // "Show in explorer" (D0158): the design's file in whichever root shows it, the first root first.
  const want = useExplorerReveal();
  const revealId = useMemo(() => {
    if (!want) return undefined;
    const order = (g: string) => keys.indexOf(g) === -1 ? keys.length : keys.indexOf(g);
    return z.files.filter((f) => z.designPathOf(f.id) === want.path).sort((a, b) => order(a.group) - order(b.group))[0]?.id;
  }, [want, z.files, keys.join("|")]);
  return (
    <>
    <Explorer
      foldedRoots={FOLDED_ROOTS}
      {...(want && revealId ? { revealFile: { id: revealId, n: want.n } } : {})}
      files={z.files}
      groups={z.groups}
      {...(activeId ? { active: activeId } : {})}
      {...(client ? { rootMenu, blankMenu, onReorder: (key: string, before: string) => {
        const all = withDesign();
        save(moveRoot({ schemaVersion: EXPLORER_ROOTS_VERSION, roots: all }, key, all.findIndex((x) => rootKey(x) === before)).roots);
      } } : {})}
      {...(z.product && !designOwn && keys.includes("product") ? (hasCellExt(z.product.dir) ? {} /* the root is the open cell: its folders start closed */ : { reveal: { group: "product", path: z.product.designPath } }) : z.designInWorkspace && !designOwn ? { reveal: { group: "kb", path: z.designInWorkspace } } : {})}
      onOpen={open}
      {...(client ? { onOpenCell: (dir: string) => void openCellAt(z, dir) } : {})}
      {...(client ? { browse: (dir?: string) => client.call("folder.browse", dir ? { dir } : {}), openFolder: z.openFolder, canPlot: (f: FileEntry) => readText(client, f.id).then((t) => !plotOpenWhy(t), () => false) } : {})}
      {...(simDecor ? { decorate: simDecor } : {})}
      {...(client && can(client, "edit_design") ? { onDelete: del.onDelete, canDelete: del.canDelete } : {})}
    />
    {del.ui}
    {trashOpen && client && createPortal(<TrashDialog client={client} onClose={() => setTrashOpen(false)} />, document.body)}
    {openDlg && client && createPortal(<OpenDialog client={client} title="Open a run or file" onClose={() => setOpenDlg(false)} onOpen={(c) => (setOpenDlg(false), open(fileEntryOfChoice(c), "default"))} />, document.body)}
    </>
  );
}

/** A schematic or layout window's parameters: its cell (L7, D0456; "" = an empty window) and the page it opened on. */
interface CellParams {
  path?: string;
  /** When `path` was last asked for from outside (Find a cell…, D0471), so asking again for the same page still shows it. */
  pathAt?: number;
  cell?: string;
  viewerId?: string;
  /** View only in this window (batch 28 e3, D0488): kept with the window's layout across reloads. False: Edit was chosen in a phone's layout, which begins in View (D0554). */
  viewOnly?: boolean;
  /** A part's example circuit (Qixi Q0596): its window offers to copy it while it shows it. */
  example?: string;
  /** The layout window's side panel (Layers) hidden (batch 28 e5, D0489). Not chosen yet: shown on a computer, away on a phone. */
  layersHidden?: boolean;
  /** The board side a layout window opened for a step card shows (batch 28 e9, D0493). */
  side?: "top" | "bottom";
}

/** A window's own choices (view only, the Layers panel), kept in its dock parameters (D0488, D0489). */
function useWindowPrefs(p: IDockviewPanelProps<CellParams>): BoardWindowPrefs {
  const { api, params } = p;
  const phone = usePhoneLayout();
  return useMemo(() => ({
    viewOnly: !!params.viewOnly,
    setViewOnly: (on: boolean) => api.updateParameters({ ...params, viewOnly: on || undefined } as CellParams),
    edits: params.viewOnly === false,
    // View, which a phone begins with, isn't kept as "view only": that is a guard the chat's AI is told of.
    setEdits: (on: boolean) => api.updateParameters({ ...params, viewOnly: on ? false : undefined } as CellParams),
    layers: params.layersHidden === undefined ? !phone : !params.layersHidden,
    setLayers: (on: boolean) => api.updateParameters({ ...params, layersHidden: on ? (phone ? false : undefined) : true } as CellParams),
    ...(params.side ? { side: params.side } : {}),
  }), [api, params, phone]);
}

/** A window on a cell of its own (L7, D0456): its cell lives in the dock's parameters, so a saved layout keeps it. */
function useWindowCellParams(p: IDockviewPanelProps<CellParams>, pin = true) {
  const z = useZhinu();
  const cell = p.params.cell; // its cell's new id is put in the parameters (Shell, `onCellRenamed`)
  // A window from before L7 (or the first one, made before the page knew its cell) takes the page's cell, once.
  useEffect(() => {
    if (pin && cell === undefined && z.src.designId) p.api.updateParameters({ ...p.params, cell: z.src.designId });
  }, [cell, z.src.designId, pin]);
  // dockview merges parameters: the old page's `path` is cleared explicitly (review fix 7).
  const setCell = useCallback((id: string) => p.api.updateParameters({ ...p.params, cell: id, path: undefined } as CellParams), [p.api, p.params]);
  const activate = useCallback(() => p.api.setActive(), [p.api]);
  return { cell, setCell, activate };
}

/**
 * A layout window (L7, D0456): the main one ("board") shows the page's cell; one from the top bar's Layout button holds
 * a cell of its own; other board windows (a board file, fab files) show their board as before, with no cell.
 */
function BoardWindow(p: IDockviewPanelProps<CellParams>) {
  const z = useZhinu();
  const own = p.params.cell !== undefined && !!p.params.viewerId;
  const { cell, setCell, activate } = useWindowCellParams(p, own);
  const onTitle = useCallback((t: string) => p.api.setTitle(t), [p.api]);
  const prefs = useWindowPrefs(p);
  if (!p.params.viewerId) return (
    <CellScope cell={z.src.designId} panelId={p.api.id} setCell={(id) => z.src.open(id)} activate={activate}>
      <LayoutWindow panelId={p.api.id} onTitle={onTitle} prefs={prefs} />
    </CellScope>
  );
  if (!own) return <BoardPanel viewerId={p.params.viewerId} onTitle={onTitle} prefs={prefs} />;
  return (
    <CellScope cell={cell} panelId={p.api.id} setCell={setCell} activate={activate}>
      <LayoutWindow panelId={p.api.id} viewerId={p.params.viewerId} onTitle={onTitle} prefs={prefs} />
    </CellScope>
  );
}

/** The Simulation window (batch 31 f12, D0504): it holds its own testbench cell, as D0456's windows (Ben: "decoupled from whatever cell i have open"). */
function SimulateWindow(p: IDockviewPanelProps<CellParams>) {
  const { cell, setCell, activate } = useWindowCellParams(p);
  return (
    <CellScope cell={cell} panelId={p.api.id} setCell={setCell} activate={activate}>
      <SimulationWindow panelId={p.api.id} />
    </CellScope>
  );
}

function SchematicWindow(p: IDockviewPanelProps<CellParams>) {
  const { cell, setCell, activate } = useWindowCellParams(p);
  const prefs = useWindowPrefs(p);
  return (
    <CellScope cell={cell} panelId={p.api.id} setCell={setCell} activate={activate}>
      <SchematicPanel panelId={p.api.id} viewOnly={prefs.viewOnly} setViewOnly={prefs.setViewOnly} {...(cell && p.params.example === cell ? { example: true } : {})} {...(p.params.path ? { initialPath: p.params.path } : {})} {...(p.params.pathAt ? { pathAsked: p.params.pathAt } : {})} onTitle={(t) => p.api.setTitle(t)} />
    </CellScope>
  );
}

// The layout add-on's settings form (e7): its chunk loads on the first "zhinu-layout-settings" ask, not at start (D0152).
/** Copying a project to or from another Qixi (Q0063): loads when first asked for. */
const ProjectCopy = lazyChunk(() => import("./ProjectCopy.tsx"), "ProjectCopy");
const LayoutSettingsHost = lazyChunk(() => import("./board/layout/LayoutSettings.tsx"), "LayoutSettingsHost");
const rawComponents = {
  // The Files window (batch 25 c16, D0462): one window, its tabs Workspace and Files (in its bar, @qixi/workbench WindowTab).
  explorer: (p: IDockviewPanelProps) => <FilesWindow workspace={<ItemsPanel />} files={<ExplorerPanel {...p} />} />,
  schematic: (p: IDockviewPanelProps<CellParams>) => <SchematicWindow {...p} />,
  // `key` is a dockview parameter (saved layouts keep it) but a reserved React prop: it goes in as `pointKey`.
  file: (p: IDockviewPanelProps<FileParams>) => {
    const { key: pointKey, ...rest } = p.params;
    return <FilePanel {...rest} {...(pointKey !== undefined ? { pointKey } : {})} panelId={p.api.id} />;
  },
  simulate: (p: IDockviewPanelProps<CellParams>) => <SimulateWindow {...p} />,
  chat: () => <ChatPanel />,
  // Settings (D0295); "features" kept so saved layouts with the old Features window still open (as Settings).
  settings: () => <SettingsPanel />,
  account: () => <ZhinuAccount />,
  features: () => <SettingsPanel />,
  board: (p: IDockviewPanelProps<CellParams>) => <BoardWindow {...p} />,
  // Whiteboards (D0142; id "scratch" kept so saved layouts still open). The Blocks window is gone (D0174).
  scratch: (p: IDockviewPanelProps<{ page?: string }>) => <WhiteboardPanel panelId={p.api.id} page={p.params.page} onTitle={(t) => p.api.setTitle(t)} />,
  // The library view (D0216): Library › Category › Cell › View, replacing the Parts table button.
  library: (p: IDockviewPanelProps<LibraryRequest>) => <LibraryView req={p.params ?? {}} />,
  // The Knowledge window (Qixi Q0043, batch 38 b6): a cell's wiki, from its 📖 Knowledge row.
  knowledge: (p: IDockviewPanelProps<KnowledgeTarget>) => <KnowledgePanel {...p} />,
  // The Datasheet window (Qixi Q0597): the part's datasheet view, drawn with the same blocks.
  datasheet: (p: IDockviewPanelProps<KnowledgeTarget>) => <DatasheetPanel {...p} />,
  // Niulang's 3D window (Qixi Q0089), named as in Niulang's own page.
  view: (p: IDockviewPanelProps<ThreeDParams>) => <ThreeDWindow {...p} />,
  sketch: (p: IDockviewPanelProps<{ sketch: string; item: string }>) => <SketchWindow {...p} />,
  drawing: (p: IDockviewPanelProps<{ drawing: string }>) => <DrawingWindow {...p} />,
  "nl-library": (p: IDockviewPanelProps) => <MechanicalLibraryWindow {...p} />,
  // The Code window (batch 45 item 5, D0529): the open cell's programs and their run.
  code: (p: IDockviewPanelProps<CodeRequest>) => <CodeWindow req={p.params ?? {}} panelId={p.api.id} onTitle={(t) => p.api.setTitle(t)} />,
  // The symbol editor (D0233): its own window, opened from the library view or a part's card.
  symbol: (p: IDockviewPanelProps<SymbolEditorRequest>) => <SymbolEditorWindow req={p.params ?? {}} />,
  // Add-on panels load as their own chunks, only while the add-on is on (D0152).
  ...ADDON_PANELS,
  // Workbench tabs (D0088).
  pdf: (p: IDockviewPanelProps<OpenTab>) => <PdfPanel {...p.params} />,
  browser: (p: IDockviewPanelProps<OpenTab>) => <BrowserPanel {...p.params} />,
  table: (p: IDockviewPanelProps<OpenTab>) => <TableViewer req={p.params} />,
  // The Plot window (D0464; batch 26 d12): its title pill switches it to another run or capture in place.
  plot: (p: IDockviewPanelProps<OpenTab>) => (
    <PlotPanel
      key={p.params.v ?? 0}
      {...p.params}
      panelId={p.api.id}
      onSwitch={(req) => {
        // The window takes the id of what it now shows (batch 26 G review), so opening that run or capture again
        // (from Files, a capture) finds this window, and no parameters of what it showed before are left behind.
        const next = { ...req, tab: "plot" } as OpenTab;
        const id = panelIdOf(next);
        if (id === p.api.id) return;
        const d = p.containerApi;
        const there = d.getPanel(id);
        if (there) there.api.setActive();
        else d.addPanel({ id, component: "plot", title: "Plot", params: next, position: { referencePanel: p.api.id, direction: "within" } });
        p.api.close();
      }}
    />
  ),
};

/** What each kind of window shows, in words, for ink drawn over it (D0107). */
const VIEW_NAMES: Record<string, string> = { view: "3D", sketch: "Sketch", drawing: "Drawing", [NIULANG_LIBRARY]: "Mechanical library", knowledge: "Knowledge", datasheet: "Datasheet", code: "Code", explorer: "Files", items: "Workspace", schematic: "schematic", file: "file", chat: "Chat", board: "layout", session: "Session map", library: "Library", symbol: "Symbol editor", scratch: "Whiteboard", lab: "Lab bench", faults: "Faults", pdf: "PDF", browser: "Browser", table: "table", plot: "plot" };

/**
 * Every panel takes over zoom keys in the window it's in, so a popped-out window zooms on its own and follows the theme (@qixi/workbench windows.tsx, D0255),
 * and makes sure the app's hotkeys listen there too (app-keys.ts).
 */
function ZoomHere({ win }: { win: Window }) {
  useEffect(() => setUpWindow(win, WINDOWS), [win]);
  return null;
}
const components = Object.fromEntries(
  Object.entries(rawComponents).map(([k, C]) => [
    k,
    (p: IDockviewPanelProps<never>) => (
      <>
        <ZoomHere win={p.api.getWindow()} />
        {/* Ink over any window (D0107). */}
        <PanelInkTarget panel={p.api.id} view={k} title={p.api.title ?? VIEW_NAMES[k] ?? k} />
        {(C as (q: IDockviewPanelProps<never>) => React.ReactNode)(p)}
      </>
    ),
  ]),
) as typeof rawComponents;

/**
 * A fault circuit (D0182): what the file is, and Check, which solves its
 * sections again and compares them with the values written in it.
 */
function FaultCircuitNote({ file }: { file: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const [result, setResult] = useState<string>();
  const check = () => client?.call("faults.circuit", { file, check: true }).then((c) => {
    const checks = c.checks ?? [];
    const bad = checks.filter((x) => !x.matches);
    const unsolved = checks.filter((x) => !x.via).length;
    setResult(bad.length - unsolved > 0 ? `${bad.length - unsolved} of ${checks.length} sections differ from the values in the file: ${bad.filter((x) => x.via).slice(0, 4).map((x) => `${x.section} (row ${x.row})`).join(", ")}` : `All ${checks.length - unsolved} sections solve to the values in the file${unsolved ? `; ${unsolved} need ngspice (diodes), which isn't installed` : ""}.`);
  }, (e: Error) => setResult(e.message));
  return (
    <>Read-only: the circuits the <b>fault library</b> solved for its simulated rows in one neighbourhood, written with it (Faults → Generate). Each section is one row's circuit with what was injected and the values solved; run the whole file with <code>ngspice -b</code>.{" "}
      {client && z.has("faults") && <button className="mini" onClick={check} title="Solve every section again and compare with the values in the file">Check</button>}
      {result && <span role="status"> {result}</span>}
    </>
  );
}

function FilePanel({ fileId, line, pointKey: key, lines, panelId }: Omit<FileParams, "key"> & { pointKey?: number; panelId: string }) {
  const z = useZhinu();
  // Sim files of the open design are edited here, through sim.file.write (D0140); every other file is read-only.
  const inDesign = z.designPathOf(fileId);
  const simName = inDesign?.match(/^sims\/([^/]+)\.cir$/)?.[1];
  const sim = simName ? z.project?.sims?.[simName] : undefined;
  // Lines someone pointed at (an agent's "look here", D0142) show in the read view, where the highlight and
  // ink are drawn; Edit goes back to the editor. A new pointing (another key) shows the read view again.
  const [editing, setEditing] = useState<number | undefined>(undefined);
  const pointed = !!lines && editing !== (key ?? 0);
  // A Markdown file shows rendered (D0157), or as its text: the person's choice, remembered; pointing at lines shows the text.
  // A .jsonl file (knowledge, history, tables) has a readable Preview too, Markdown made on the fly (batch 31 f9, Q0017).
  const jsonl = isJsonlFile(fileId);
  const md = isMarkdownFile(fileId) || jsonl;
  const pointing = line !== undefined || !!lines;
  const [mdMode, setMdMode] = useState<MarkdownMode>(() => (pointing ? "source" : (z.prefs.markdownView ?? "preview")));
  useEffect(() => {
    if (pointing) setMdMode("source");
  }, [key, line, lines?.[0]]);
  const chooseMd = (m: MarkdownMode) => {
    setMdMode(m);
    if (m !== (z.prefs.markdownView ?? "preview")) z.setPrefs({ markdownView: m });
  };
  const { prefix, path: inRoot } = splitFileId(fileId);
  // What was typed and not saved (D0534), in Preview too; closing the tab asks.
  const editKey = `${z.src.designId}\nfile\n${fileId}`, draft = useDraft(editKey);
  useEffect(() => (draft ? askBeforeClose(panelId, () => mayLose([draft])) : undefined), [panelId, draft]);
  const fileText = draft?.text ?? z.fileText(fileId);
  const jsonlMd = useMemo(() => (jsonl && mdMode === "preview" ? jsonlToMarkdown(inRoot, fileText, { subjectLink: showLink }) : undefined), [jsonl, mdMode, inRoot, fileText]);
  const client = z.src.client;
  const filesRef = useRef(z.files);
  filesRef.current = z.files;
  const openPath = useCallback((path: string, id?: string) => {
    const target = `${prefix}${path}`;
    if (path && filesRef.current.some((f) => f.id === target)) return z.openFile(target);
    // A D0108 link names its target by id too: follow the id when the path is stale.
    if (id && client && prefix === "disk:workspace:") {
      return void client.call("kb.resolve", { ref: id }).then(
        (r) => (r.path ? z.openFile(`disk:workspace:${r.path}`) : toast(`Nothing in the knowledge base is ${id}${path ? ` (the link says ${path})` : ""}`)),
        (e: Error) => toast(e.message),
      );
    }
    toast(path ? `No file ${path} here` : "That link points outside this folder");
  }, [prefix, client]);
  const readBytes = useMemo(() => {
    if (!client) return undefined;
    if (prefix.startsWith("disk:")) {
      const root = prefix.slice(5, -1) as "design" | "source" | "workspace";
      return (path: string) => client.call("files.readBytes", { root, path }).then((r) => fromBase64(r.base64));
    }
    if (prefix.startsWith("folder:")) {
      const { dir } = folderFileOf(`${prefix}x`);
      return (path: string) => client.call("folder.readBytes", { dir, path }).then((r) => fromBase64(r.base64));
    }
    return undefined;
  }, [client, prefix]);
  // A whiteboard's file holds its blocks, notes, pictures and links; what was drawn on it is ink, kept with the design's
  // other ink, one file per place (D0185; Qixi Q0024: in the knowledge base's chat/ink/), so the file alone can look empty.
  const wbId = z.files.find((f) => f.id === fileId)?.whiteboard;
  const wbInk = wbId ? Object.values(z.project?.overlays ?? {}).filter((o) => o.ink?.space.type === "scratch" && o.ink.space.page === wbId).reduce((n, o) => n + (o.ink?.strokes.length ?? 0), 0) : 0;
  const inkName = wbId ? cellInkFileName(`scratch:${wbId}`) : undefined;
  const overlaysId = inkName ? z.files.find((f) => { const p = z.designPathOf(f.id) ?? f.id; return p === `ink/${inkName}` || p.endsWith(`--${inkName}`); })?.id : undefined;
  if (sim && z.src.client && can(z.src.client, "edit_design") && !pointed) return <SimFileEditor key={fileId} sim={sim} {...(line !== undefined ? { line, lineKey: key ?? 0 } : {})} />;
  const note =
    sim && pointed && z.src.client && can(z.src.client, "edit_design") ? <>Showing the lines pointed at. <button className="mini" onClick={() => setEditing(key ?? 0)}>Edit</button></> :
    inDesign === CIRCUIT_FILE ? <>Read-only: <b>circuit.cir</b> is generated from the schematic (parts, values, models, stand-ins) and written again whenever the design changes. Change the circuit on the schematic or a part's Model; sources, analyses and .meas go in a simulation file (<b>sims/&lt;name&gt;.cir</b>, editable here).</>
    : inDesign && /^exports\/spice\/[^/]+\.cir$/.test(inDesign) ? <>A SPICE <b>export</b>, a snapshot for another simulator: <b>not used by simulations</b>, which include circuit.cir (always current).</>
    : inDesign && /^sims\/faults\/[^/]+\.cir$/.test(inDesign) ? <FaultCircuitNote file={inDesign} />
    : simName && !sim ? <>There is no simulation {simName} any more (renamed or removed): this is the file as it was.</>
    : simName ? <>Your role can read simulation files but not change them.</>
    : wbId ? <>
        The whiteboard's file: its blocks, notes, pictures and links ({z.project?.sketches?.[wbId]?.shapes.length ?? 0} shape{z.project?.sketches?.[wbId]?.shapes.length === 1 ? "" : "s"}).{" "}
        {wbInk ? <>What was drawn on it ({wbInk} stroke{wbInk === 1 ? "" : "s"}) is ink, kept with the cell's other ink in <b>chat/ink/</b>.</> : <>Nothing is drawn on it yet.</>}{" "}
        <button className="mini" onClick={() => window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: wbId }))}>Open as whiteboard</button>
        {wbInk > 0 && overlaysId && <> <button className="mini" onClick={() => z.openFile(overlaysId)}>Show the ink</button></>}
      </>
    : undefined;
  const toggle = md ? <MarkdownToggle mode={mdMode} onMode={chooseMd} /> : undefined;
  const root = /^disk:(design|workspace):/.exec(fileId)?.[1] as "design" | "workspace" | undefined;
  const edit = client && root ? {
    client, root, path: inRoot, allowed: can(client, "edit_design"), said: !!note,
    place: filePlace(client, { key: editKey, name: inRoot.split("/").pop()!, cell: z.src.designId, cellName: z.src.designs.find((d) => d.id === z.src.designId)?.label ?? z.src.designId, at: { root, path: inRoot } }),
  } : undefined;
  // A part's datasheet, registers and errata show as in the Knowledge window (Qixi Q0597); what isn't saved yet only as lines.
  const chapter = prefix === "disk:workspace:" && !draft ? chapterOfFile(inRoot) : undefined;
  const rendered = () => <MarkdownView key={fileId} text={jsonlMd ?? fileText} path={inRoot} bar={toggle} openPath={openPath} {...(readBytes ? { readBytes } : {})} />;
  const code = md && mdMode === "preview" ? (
    chapter ? <KnowledgePreview key={fileId} {...chapter} bar={toggle} fallback={rendered()} /> : rendered()
  ) : (
    <CodeView
      key={fileId}
      text={fileText}
      {...(edit ? { edit } : {})}
      lang={z.files.find((f) => f.id === fileId)?.lang ?? "text"}
      {...(line !== undefined ? { focusLine: line, focusKey: key ?? 0 } : {})}
      {...(lines ? { highlight: lines } : {})}
      ink={{ fileId, panelId, name: fileId.split(":").slice(2).join(":") || fileId }}
      {...(toggle ? { bar: toggle } : {})}
    />
  );
  const body = note ? <div className="file-edit"><div className="file-note" role="note">{note}</div>{code}</div> : code;
  // Files of the knowledge base list what points at them (D0120).
  if (!fileId.startsWith("disk:workspace:")) return body;
  return (
    <div className="file-with-links">
      <TechnologyUpdate path={fileId.slice("disk:workspace:".length)} />
      <div className="file-body">{body}</div>
      <PointsHere path={fileId.slice("disk:workspace:".length)} />
    </div>
  );
}

/** Files' roots whose folders start folded: the knowledge base ("kb" since D0467) and the project root (D0139, D0156; batch 26 d8, D0471). */
const FOLDED_ROOTS = ["kb", "workspace", "product"];

/** A file id's root part and its path inside that root ("disk:workspace:" + "products/x/README.md"), for links between files (D0157). */
function splitFileId(id: string): { prefix: string; path: string } {
  const m = /^(disk:[^:]+:|folder:[^:]*:)(.*)$/.exec(id) ?? /^([^/]+\/)(.*)$/.exec(id);
  return m ? { prefix: m[1]!, path: m[2]! } : { prefix: "", path: id };
}

/** Short message at the bottom of the window. */
function toast(text: string) {
  window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: said(text) }));
}

/** The cell a `?bom=<cell>` link names, until it is opened. Read as the page loads: opening a design writes the address anew without it. */
let bomLink = new URLSearchParams(location.search).get("bom");

/**
 * Each view opens in its own window (D0079): one panel per group, so the "tab" is the window's title
 * bar; the person may drag it into another's bar, to be a tab there (D0595). Its buttons, in words: pop out to a separate window (another screen), maximise, close; in a
 * pop-out, dock (back into the layout) and close. No Float (D0168). The title tab and the buttons are the
 * shell's since batch 11 (@qixi/workbench WindowTab, windowActions; D0255).
 */
const isSheetPanel = (id: string | null | undefined) => !!id && id.startsWith("schematic");
/** A text file's tab (D0139): files share one viewer window as tabs. */
const isFilePanel = (id: string | null | undefined) => !!id && id.startsWith("file:");
/** A table's tab (D0141): every table is a tab of one table viewer window, like files (D0139). */
const isTablePanel = (id: string | null | undefined) => !!id && id.startsWith("table:");
/** The window new ones of a kind join as tabs: one that holds only that kind, the one in front first. */
const windowOfOnly = (d: DockviewApi, kind: (id: string) => boolean) => {
  const groups = d.groups.filter((g) => g.panels.length > 0 && g.panels.every((p) => kind(p.id)));
  return groups.find((g) => g.api.isActive) ?? groups[0];
};

/** The dock's look (D0079): the spaced themes give gaps between windows; our colours are in style.css. */
const dockTheme = (dark: boolean, phone: boolean): DockviewTheme => ({ ...(dark ? themeAbyssSpaced : themeLightSpaced), gap: phone ? 0 : 10 });

/**
 * The window buttons (Pop out, Maximise / Restore, Close; Dock and Close in a pop-out) are the shell's
 * (@qixi/workbench windows.tsx, batch 11 item 8, D0255), and Own window where a window holds several tabs (D0595); a
 * window of sheets alone has Tile sheets in its place.
 */
function ZhinuWindowExtras({ group }: IDockviewHeaderActionsProps) {
  if (group.panels.length < 2 || !group.panels.every((p) => isSheetPanel(p.id))) return <OwnWindow group={group} />;
  return (
        <button className="dock-wide" title="Give each sheet its own window, tiled, to see them side by side" onClick={() => {
          const [, ...rest] = group.panels;
          for (const p of rest) p.api.moveTo({ group, position: group.api.width >= group.api.height ? "right" : "bottom" });
        }} aria-label="Tile sheets">Tile sheets</button>
  );
}
const POPOUTS = { popoutUrl: kbAddress("/popout.html"), toast };
const GroupActions = windowActions({ ...POPOUTS, extra: (p) => <ZhinuWindowExtras {...p} /> });
/** Every Zhinü window, main and pop-outs: zoom on its own, the theme, the app's keys (windows.tsx). */
// Minimum widths (batch 36 M, Q0034): schematics and layouts need room for their bars; the rest take the shared ones.
const WINDOWS: WindowSetup = { app: "zhinu", each: installAppKeys, minWidth: (id) => (id.startsWith("schematic") || id.startsWith("board") || isNiulangWindow(id) ? 320 : undefined) };

export function App() {
  const api = useRef<DockviewApi | null>(null);
  const openFile = useCallback((fileId: string, line?: number, place?: "tab" | "window", lines?: [number, number]) => {
    const d = api.current;
    if (!d) return;
    // A schematic sheet (from the file browser): bring its view forward, or open one.
    if (fileId.startsWith("sheet:")) {
      const path = fileId.slice(6);
      const shown = views.showing(path);
      if (shown && !place) return void d.getPanel(shown)?.api.setActive();
      const ref = views.front();
      const id = `schematic-${Date.now().toString(36)}`;
      // A tab in the schematic window in front, or its own window beside it (D0080; the person's choice, sheetPlace);
      // with none open, between the files and the chat (never inside a side panel).
      const how = place ?? sheetPlace();
      const position = ref && d.getPanel(ref) && how === "tab" ? { referencePanel: ref, direction: "within" as const } : besideMain(d, ref);
      d.addPanel({ id, component: "schematic", title: "Schematic", params: { path }, ...withPosition(position) });
      return;
    }
    const id = `file:${fileId}`;
    const params: FileParams = { fileId, ...(line !== undefined ? { line, key: Date.now() } : {}), ...(lines ? { lines } : {}) };
    const existing = d.getPanel(id);
    if (existing) {
      existing.api.updateParameters(params);
      existing.api.setActive();
    } else {
      // Text files share one viewer window, as tabs like an editor (D0139, superseding D0079 for files):
      // a new file joins the file window in front (or the first one), else gets a window of its own.
      const into = windowOfOnly(d, isFilePanel);
      if (into) {
        d.addPanel({ id, component: "file", title: fileId.split("/").pop()!, params, position: { referenceGroup: into, direction: "within" } });
        return;
      }
      // Its own window next to the main views (D0079), not inside a side panel (Files, Chat, Simulate, …).
      d.addPanel({ id, component: "file", title: fileId.split("/").pop()!, params, ...withPosition(besideMain(d, d.activePanel?.id)) });
    }
  }, []);
  return (
    <ZhinuProvider openFile={openFile}>
      <Shell api={api} />
    </ZhinuProvider>
  );
}

type PanelKind = "explorer" | "chat" | "simulate" | "lab" | "faults" | "settings" | "account";
const SIDE_PANELS: Record<PanelKind, { title: string; direction: "left" | "right"; width: number }> = {
  // The Files window: Workspace and Files, two tabs of one window (batch 25 c16, D0462; before, D0298's two panels).
  explorer: { title: "Files", direction: "left", width: 220 },
  // The Simulation window (batch 31 f12, D0504): run bar, Data View and tabs need the room.
  simulate: { title: "Simulation", direction: "right", width: 760 },
  // M3 (batch 26 d12): the Lab console's window is "Lab"; Plot docks to its right.
  lab: { title: "Lab", direction: "right", width: 440 },
  faults: { title: "Faults", direction: "right", width: 560 },
  chat: { title: "Chat", direction: "right", width: 360 },
  settings: { title: "Settings", direction: "right", width: 560 },
  account: { title: ACCOUNT_TITLE, direction: "right", width: 560 },
};
/**
 * A side window that keeps its width: in the layout (not popped out) and holding nothing but side windows. Of several as
 * tabs of one another (D0595) the first says the width; not where the app itself folded one in (Q0034).
 */
function sideWindow(d: DockviewApi, id: string) {
  const g = d.getPanel(id)?.group;
  return g && g.api.location.type === "grid" && !g.element.dataset["folded"] && g.panels[0]?.id === id && g.panels.every((p) => p.id in SIDE_PANELS) ? g : undefined;
}
/** A phone-sized window: side panels open as full-width tabs beside the schematic instead of squeezing it (D0050). */
export const narrow = narrowWindow;
/**
 * Where a new view goes beside another: its own tiled window (D0079), splitting the other along its
 * longer side so windows stay usable; on a phone, stacked as a tab (D0050).
 */
function tileDirection(d?: DockviewApi | null, ref?: string): "within" | "right" | "below" {
  if (narrow()) return "within";
  const g = ref ? d?.getPanel(ref)?.group.api : undefined;
  return g && g.height > g.width * 0.9 ? "below" : "right";
}
/**
 * Where a main view (board, 3D, library, a table, a tab, a file window…) opens (batch 14 item 11, D0336): its own
 * window beside a main view, never as a tab in a side window (Items and Files, Chat, Simulate…). The reference is
 * the view asked for, else the schematic in front, else the active main view, else any main view; a main view
 * the person dragged into a side window doesn't count. With only side windows open, the new one goes between
 * them (right of the left ones, else left of the right ones). A view that is already open is brought forward
 * where the person left it (the callers check that first).
 */
const withPosition = (position: AddPanelPositionOptions | undefined) => (position ? { position } : {});
export function besideMain(d: DockviewApi, prefer?: string | null): AddPanelPositionOptions | undefined {
  const isMain = (id: string | null | undefined) => {
    const p = id ? d.getPanel(id) : undefined;
    return p && !(p.id in SIDE_PANELS) && !p.group.panels.some((x) => x.id in SIDE_PANELS) ? p : undefined;
  };
  const ref = [prefer, views.front(), d.activePanel?.id, ...d.panels.map((p) => p.id)].find((id) => isMain(id));
  if (ref) return { referencePanel: ref, direction: tileDirection(d, ref) };
  const sides = d.panels.filter((p) => p.id in SIDE_PANELS);
  const left = sides.find((p) => SIDE_PANELS[p.id as PanelKind].direction === "left");
  const anchor = left ?? sides[0];
  if (!anchor) return undefined;
  return { referenceGroup: anchor.group, direction: narrow() ? "within" : left ? "right" : "left" };
}
function addSidePanel(d: DockviewApi, kind: PanelKind) {
  const s = SIDE_PANELS[kind];
  const main = d.panels.find((p) => !(p.id in SIDE_PANELS));
  if (narrow() && main) d.addPanel({ id: kind, component: kind, title: s.title, position: { referencePanel: main.id, direction: "within" } });
  // Your account is opened from Settings: a tab beside it, not one more narrow window (Qixi Q0300).
  else if (kind === "account" && d.getPanel("settings")) d.addPanel({ id: kind, component: kind, title: s.title, position: { referencePanel: "settings", direction: "within" } });
  else d.addPanel({ id: kind, component: kind, title: s.title, position: { direction: s.direction }, initialWidth: s.width });
}

/** The board viewer (D0066): beside the schematic in front, or brought forward. */
/**
 * The layout window that already shows a cell (batch 28 e3, D0488: no second window): the one the person was in (the
 * front window) if it's a layout on that cell, else the main layout window if it's open (it shows the page's cell),
 * else any other layout window on that cell.
 */
function layoutWindowOn(d: DockviewApi, cell: string | undefined): IDockviewPanel | undefined {
  if (!cell) return undefined;
  const on = openWindows.get().filter((w) => w.kind === "layout" && w.cell === cell);
  const front = on.find((w) => w.id === openWindows.front());
  return (front && d.getPanel(front.id)) || d.getPanel("board") || on.map((w) => d.getPanel(w.id)).find(Boolean);
}

/** The id of the window brought forward. */
function showBoard(d: DockviewApi, viewerId = "board", cell?: string): string {
  if (viewerId !== "board") {
    // Another board view (D0072): beside the main one if it's open.
    const p = d.getPanel(viewerId);
    if (p) return p.api.setActive(), p.id;
    const ref = d.getPanel("board") ? "board" : views.front();
    d.addPanel({ id: viewerId, component: "board", title: "Layout", params: { viewerId }, ...withPosition(besideMain(d, ref)) });
    return viewerId;
  }
  // The page's cell's board (an agent's change, a probe, Find): in the window already on it, if any.
  const p = layoutWindowOn(d, cell) ?? d.getPanel("board");
  if (p) return p.api.setActive(), p.id;
  const ref = views.front();
  d.addPanel({ id: "board", component: "board", title: "Layout", ...withPosition(besideMain(d, ref)) });
  return "board";
}

let stepWindowNo = 0;
/** Put windows where a shown step's marks are (batch 28 e9, D0493; the plan is step-windows.ts's). */
function followStepWindows(d: DockviewApi, places: StepPlace[], pageCell: string | undefined) {
  const plan = planStepWindows(needsOf(places), windowsNow(openWindows.get(), pageCell, !!d.getPanel("board")));
  const notes = new Map<string, string>();
  for (const u of plan.use) {
    const p = d.getPanel(u.id);
    if (p && u.navigate && u.need.kind === "schematic" && u.need.page) p.api.updateParameters({ ...(p.params as CellParams), path: u.need.page, pathAt: Date.now() } as CellParams);
    notes.set(u.id, noteOf(u.need));
  }
  for (const o of plan.open) {
    const n = o.need;
    // The page's cell's layout, none open: the main layout window, which stays (as a probe always brought it up, D0071).
    if (n.kind === "layout" && n.cell === pageCell && n.side === "top" && !d.getPanel("board")) {
      showBoard(d, "board", pageCell);
      notes.set("board", noteOf(n));
      continue;
    }
    const id = `step-${n.kind === "schematic" ? "schematic" : "board"}-${Date.now().toString(36)}-${++stepWindowNo}`;
    const position: AddPanelPositionOptions | undefined = o.pairWith && d.getPanel(o.pairWith) ? { referencePanel: o.pairWith, direction: "right" } : besideMain(d, views.front());
    if (n.kind === "schematic") d.addPanel({ id, component: "schematic", title: "Schematic", params: { cell: n.cell, ...(n.page ? { path: n.page, pathAt: Date.now() } : {}) }, ...withPosition(position) });
    else d.addPanel({ id, component: "board", title: "Layout", params: { cell: n.cell, viewerId: id, side: n.side }, ...withPosition(position) });
    stepWindows.opened(id, n.kind === "layout" ? { side: n.side } : n.page ? { page: n.page } : {});
    notes.set(id, noteOf(n));
  }
  for (const id of plan.close) {
    d.getPanel(id)?.api.close();
    stepWindows.closed(id);
  }
  stepWindows.setNotes(notes);
}

/** Whiteboards (D0142; D0128's scratch pages): one window, brought forward and switched to the whiteboard asked for. */
function showScratch(d: DockviewApi, page?: string) {
  const p = d.getPanel("scratch");
  if (p) {
    if (page) p.api.updateParameters({ page });
    return p.api.setActive();
  }
  const ref = views.front();
  d.addPanel({ id: "scratch", component: "scratch", title: "Whiteboards", params: page ? { page } : {}, ...withPosition(besideMain(d, ref)) });
}

/** The Knowledge window (Q0043) and the Datasheet window (Q0597): one each, brought forward and sent to the cell and page asked for. */
function showKnowledge(d: DockviewApi, req: KnowledgeTarget) {
  const id = inDatasheet(req.page) ? "datasheet" : "knowledge", p = d.getPanel(id);
  if (p) {
    p.api.updateParameters({ dir: undefined, cell: undefined, page: undefined, ...req });
    return p.api.setActive();
  }
  d.addPanel({ id, component: id, title: VIEW_NAMES[id]!, params: req, ...withPosition(besideMain(d, views.front())) });
}

const isSideId = (id: string) => id in SIDE_PANELS;
/** The Code window (D0529): one window, sent to the program and line asked for. */
function showCode(d: DockviewApi, req: CodeRequest) {
  const p = d.getPanel("code");
  if (p) {
    p.api.updateParameters({ program: undefined, file: undefined, line: undefined, ...req });
    return p.api.setActive();
  }
  d.addPanel({ id: "code", component: "code", title: "Code", params: req, ...withPosition((!narrow() && besidePartner(d, "code", isSideId)) || besideMain(d, views.front())) });
  if (!narrow()) tuckSchematic(d, isSideId);
}

/** A 3D window (Qixi Q0089): the one asked for brought forward, else opened beside the main views. */
function showThreeD(d: DockviewApi, req: ThreeDRequest, openCell: string | undefined) {
  const plan = planThreeD(d, req, openCell, Date.now(), threeDKeys.busy);
  if ("full" in plan) {
    // A phone has no Close: the one not seen for longest makes room.
    const old = narrow() ? phoneDock.oldest((id) => isThreeD(id) && !threeDKeys.busy(id)) : undefined;
    if (!old) return toast(narrow() ? "Four 3D windows are open: pick another cell in a window's title." : "Four 3D windows are open: close one first, or pick another cell in a window's title.");
    old.api.close();
    return showThreeD(d, req, openCell);
  }
  if ("show" in plan) {
    const p = d.getPanel(plan.show)!;
    if (plan.params) p.api.updateParameters({ ...p.params, ...plan.params });
    return p.api.setActive();
  }
  const at = besideMain(d, views.front());
  // Below another window it takes the larger part: its rows leave the picture too little of a half on a laptop (Q0099).
  const over = at && "referencePanel" in at && at.direction === "below" ? d.getPanel(at.referencePanel as string)?.group.api.height : undefined;
  d.addPanel({ id: plan.add, component: "view", title: "3D", params: plan.params, ...withPosition(at), ...(over ? { initialHeight: Math.round(over * 0.58) } : {}) });
}

/** A drawing, a sketch or the mechanical library (Q0100). The first two are tabs of the 3D window in front, as in Niulang's page; the library stands beside it, since what is placed shows there. */
function showNiulangWindow(d: DockviewApi, req: NiulangWindowRequest) {
  const id = "drawing" in req ? `drawing:${req.drawing}` : "sketch" in req ? `sketch:${req.sketch}` : NIULANG_LIBRARY;
  const there = d.getPanel(id);
  if (there) return there.api.setActive();
  const front = threeDWindows.get().view, view = d.getPanel(front ?? "") ?? THREE_D_IDS.map((x) => d.getPanel(x)).find((x) => !!x);
  if ("library" in req) return void d.addPanel({ id, component: NIULANG_LIBRARY, title: "Mechanical library", ...withPosition(besideMain(d, view?.id ?? views.front())) });
  const at = view ? { position: { referenceGroup: view.group } } : withPosition(besideMain(d, views.front()));
  if ("drawing" in req) d.addPanel({ id, component: "drawing", title: "Drawing", params: { drawing: req.drawing }, ...at });
  else d.addPanel({ id, component: "sketch", title: "Sketch", params: { ...req }, ...at });
}

/** The library view (D0216): one window, brought forward and sent to what was asked for (a cell, a part to bind). */
function showLibrary(d: DockviewApi, req: LibraryRequest) {
  const p = d.getPanel("library");
  if (p) {
    // Parameters merge in dockview: every key given, so a request without `bind` leaves bind mode.
    p.api.updateParameters({ library: undefined, cell: undefined, kind: undefined, bind: undefined, add: undefined, edit: undefined, ...req });
    return p.api.setActive();
  }
  const ref = views.front();
  d.addPanel({ id: "library", component: "library", title: "Library", params: req, ...withPosition(besideMain(d, ref)) });
}

/** The symbol editor (D0233): one window, sent to what was asked for. */
function showSymbolEditor(d: DockviewApi, req: SymbolEditorRequest) {
  const p = d.getPanel("symbol");
  // A cell's own symbol (D0507): "Symbol · divider"; a library cell's: "Symbol editor".
  const title = req.cellId ? `Symbol · ${req.cellId.split("/").pop()}` : "Symbol editor";
  if (p) {
    p.api.updateParameters({ library: undefined, cell: undefined, part: undefined, new: undefined, name: undefined, cellId: undefined, make: undefined, ...req });
    p.api.setTitle(title);
    return p.api.setActive();
  }
  const ref = d.getPanel("library") ? "library" : views.front();
  d.addPanel({ id: "symbol", component: "symbol", title, params: req, ...withPosition(ref === "library" && d.getPanel(ref) ? { referencePanel: ref, direction: "within" } : besideMain(d, ref)) });
}

/** The session map (D0078): a wide view, its own window beside the schematic in front. */
function showSessionMap(d: DockviewApi) {
  const p = d.getPanel("session");
  if (p) return p.api.setActive();
  const ref = views.front();
  d.addPanel({ id: "session", component: "session", title: "Session map", ...withPosition(besideMain(d, ref)) });
}

const TAB_TITLES: Record<OpenTab["tab"], string> = { pdf: "PDF", browser: "Browser", table: "Table", plot: "Plot", whiteboard: "Whiteboard", settings: "Settings", "3d": "3D" };

/** A workbench tab (D0088): its own window beside the view in front (D0079), or brought forward with the new request. */
function showTab(d: DockviewApi, req: OpenTab) {
  const id = panelIdOf(req);
  // A Plot window is "Plot" (M3, batch 26 d12): its white row's pill says what it shows.
  const title = req.tab === "table" ? tableTitleOf(req) : req.tab === "plot" ? "Plot" : req.title ?? (req.tab === "browser" ? "Browser" : `${TAB_TITLES[req.tab]}: ${nameOf(req) || "data"}`);
  const p = d.getPanel(id);
  if (p) {
    // The scope's live window is already there with these channels: just bring it forward (no second poller).
    const was = p.params as OpenTab | undefined;
    if (req.tab === "plot" && req.live && JSON.stringify(was?.live?.channels) === JSON.stringify(req.live.channels)) return p.api.setActive();
    p.api.updateParameters(req);
    if (req.tab !== "browser") p.api.setTitle(title);
    return p.api.setActive();
  }
  // A Run's curves (batch 45) take the place of the last run's, or of an empty Plot window: one window, not one a run.
  if (req.tab === "plot" && req.follows) {
    const empty = (x: OpenTab | undefined) => !x || !(x.fileId || x.kbFile || x.run || x.live || x.follow || x.data);
    const plots = d.panels.filter((x) => x.id.startsWith("plot:"));
    const was = plots.find((x) => (x.params as OpenTab | undefined)?.follows === req.follows) ?? plots.find((x) => empty(x.params as OpenTab | undefined));
    if (was) {
      d.addPanel({ id, component: "plot", title, params: req, position: { referencePanel: was.id, direction: "within" } });
      return was.api.close();
    }
  }
  // Tables share one viewer window, as tabs (D0141, like files in D0139): a new table joins the table window in front (or the first one).
  if (req.tab === "table") {
    const into = windowOfOnly(d, isTablePanel);
    if (into) return void d.addPanel({ id, component: "table", title, params: req, position: { referenceGroup: into, direction: "within" } });
  }
  // The Plot window docks to the Lab console's right (batch 26 d12, M3), so the pair reads like the Lab mockup:
  // the first plot while the Lab is open (a capture, Live, or an agent asked to plot).
  const lab = d.getPanel("lab");
  if (req.tab === "plot" && lab && !narrow() && !d.panels.some((x) => x.id.startsWith("plot:"))) {
    d.addPanel({ id, component: "plot", title, params: req, position: { referencePanel: "lab", direction: "right" } });
    // Room for both: Plot about 520 px, the Lab about 440 px, taken from the windows to their left (once laid out).
    setTimeout(() => {
      try {
        // A resize takes from the neighbour, so Plot, the Lab, then Plot again: the room ends up coming from the
        // windows to the Lab's left.
        const lw = Math.min(440, Math.round(d.width * 0.36)), pw = Math.min(520, Math.round(d.width * 0.4));
        d.getPanel(id)?.api.setSize({ width: pw });
        d.getPanel("lab")?.api.setSize({ width: lw + pw });
        d.getPanel(id)?.api.setSize({ width: pw });
      } catch { /* a size the layout can't give is fine */ }
    }, 0);
    return;
  }
  // The live run's Plot and the Code window: a tall pair (D0530).
  const pair = id === LIVE_PLOT && !narrow() ? besidePartner(d, LIVE_PLOT, isSideId) : undefined;
  const ref = views.front();
  d.addPanel({ id, component: req.tab, title, params: req, ...withPosition(pair ?? besideMain(d, ref)) });
  if (pair) tuckSchematic(d, isSideId);
}

/** The top bar's Plot button (batch 26 d13): brings the Plot window in front forward, or opens an empty one (Open…, recent runs and captures). */
function showPlotWindow(d: DockviewApi) {
  const plots = d.panels.filter((p) => p.id.startsWith("plot:"));
  const p = plots.find((x) => x.group.api.isActive) ?? plots.at(-1);
  if (p) return p.api.setActive();
  showTab(d, { tab: "plot", title: "Plot" });
}

/**
 * The dock layout survives a reload (batch 36 q2, D0520): restored once per page load from the person's prefs for the
 * page's cell (once the server's prefs have come), saved there a moment after any change (dock-memory.ts).
 */
function useDockMemory(api: React.RefObject<DockviewApi | null>, ready: boolean, sideWidths: React.RefObject<Record<string, number>>) {
  const z = useZhinu();
  const zNow = useRef(z);
  zNow.current = z;
  const decided = useRef(false);
  // Opened on a phone or a tablet, or in a window as narrow: this page never writes over the arrangement kept from a computer, also not
  // once it has the computer's layout (Q0126).
  const keepOut = useRef(false);
  const cell = z.src.designId;
  useEffect(() => {
    const d = api.current;
    // Also once the workspace's add-ons are known (review, chain C): an add-on's window (Lab, Faults, …) saved while it was
    // on doesn't come back while it is off; the closing of off add-ons' windows (Shell) may have run before this.
    if (!ready || !d || decided.current || !z.prefsLive || !z.features || !cell || cell.startsWith("device:")) return;
    decided.current = true;
    // A phone keeps its tabs (D0050).
    if (phoneDevice()) keepOut.current = true;
    if (narrow() || !dockMemoryOn()) return;
    const off = (id: string) => {
      const m = moduleOfPanel(id);
      return !!m && !z.has(m.id);
    };
    const allowed = (id: string, p: { params?: Record<string, unknown> }) => {
      const table = p.params?.["table"];
      return !off(id) && !(isNiulangWindow(id) && !z.has(THREE_D_ADDON)) && !(id.startsWith("table") && typeof table === "string" && off(table));
    };
    const layout = layoutToRestore(z.prefs.dockLayouts, cell, new Set(Object.keys(components)), allowed);
    if (!layout) return;
    try {
      d.fromJSON(withGaps(layout as never) as never, { reuseExistingPanels: true });
      phoneDock.arrangementBack();
    } catch (err) {
      // dockview empties the dock when a layout doesn't load: forget it and put the default windows back.
      console.warn("Zhinü: the saved window layout didn't load; back to the default", err);
      z.setPrefs({ dockLayouts: { [DOCK_APP]: { [cell]: null } } });
      if (!d.panels.length) {
        d.addPanel({ id: "schematic-1", component: "schematic", title: "Schematic", params: {} });
        if (!narrow() && window.innerWidth > 900) addSidePanel(d, "explorer");
        if (!narrow()) addSidePanel(d, "chat");
      }
      return;
    }
    // A layout window saved while it showed the cell's assembly: that is the 3D window now (Q0099), in its place.
    const client = z.src.client;
    if (client && z.has(THREE_D_ADDON) && savedBefore(z.prefs.dockLayouts, cell) && d.panels.some((p) => p.view.contentComponent === "board"))
      void client.call("cell.items", {}).then((i) => {
        if (i.design.id !== cell || zNow.current.src.designId !== cell) return;
        const [first, ...rest] = assemblyWindows(d.panels, cell, i.views ?? []).map((id) => d.getPanel(id)!);
        if (!first) return;
        const front = first.api.isVisible;
        d.addPanel({ id: "view", component: "view", title: "3D", params: {}, inactive: !front, position: { referencePanel: first.id, direction: "within" } });
        for (const p of [first, ...rest]) p.api.close();
      }, () => undefined);
    // The side windows keep the widths they came back at (the keeper in onReady would put the defaults back).
    setTimeout(() => {
      for (const id of Object.keys(SIDE_PANELS)) {
        const g = sideWindow(d, id);
        if (g) sideWidths.current[id] = g.api.width;
      }
    }, 0);
  }, [ready, z.prefsLive, !!z.features, cell]);
  useEffect(() => {
    const d = api.current;
    if (!ready || !d || !dockMemoryOn()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = "";
    const save = () => {
      const z = zNow.current;
      const cell = z.src.designId;
      if (!decided.current || keepOut.current || phoneDock.arrangementLost() || !z.prefsLive || !cell || cell.startsWith("device:") || narrow()) return;
      const layout = savableLayout(d.toJSON());
      if (!layout) return;
      const key = `${cell}\n${JSON.stringify(layout)}`;
      if (key === last) return;
      last = key;
      z.setPrefs({ dockLayouts: saveLayoutPatch(cell, layout) });
    };
    const sub = d.onDidLayoutChange(() => {
      clearTimeout(timer);
      timer = setTimeout(save, 800);
    });
    return () => (sub.dispose(), clearTimeout(timer));
  }, [ready]);
}

function Shell({ api }: { api: React.RefObject<DockviewApi | null> }) {
  const z = useZhinu();
  // Niulang's "Symbol in Zhinü" on a library cell (batch 34 w1, Q0029): /?library=<name>&cell=<folder> opens the Library view on it.
  useLibraryFromUrl(z.src.client);
  // Layout settings… (e7): the form's chunk loads on the first ask; from then on the host listens itself.
  const [layoutSettingsAsked, setLayoutSettingsAsked] = useState<{ viewOnly: boolean }>();
  useEffect(() => {
    if (layoutSettingsAsked) return;
    const on = (e: Event) => setLayoutSettingsAsked({ viewOnly: !!(e as CustomEvent<{ viewOnly?: boolean } | undefined>).detail?.viewOnly });
    window.addEventListener("zhinu-layout-settings", on);
    return () => window.removeEventListener("zhinu-layout-settings", on);
  }, [!!layoutSettingsAsked]);
  const drawing = useDrawing(), phone = usePhoneLayout();
  const { src } = z;
  const localFiles = useRef<HTMLInputElement>(null);
  const editor0 = can(src.client, "edit_design");
  const [copyAsk, setCopyAsk] = useState<ProjectCopyAsk>();
  useEffect(() => onProjectCopy(setCopyAsk), []);
  // The cell search's actions, in each window's pill and the Workspace's Find a cell… (d9, D0471): Add a cell… opens the
  // form (New, Import from another tool, Open a KiCad file: the old menu's, D0456), Create "<typed>"… is added as you
  // type; Export stays here, the one way to it besides its key.
  const examples = useExamples(true);
  const offered = useMemo(() => [
    // Whoever may make cells (D0127 roles: not a technician); offline the form still opens KiCad files and imports in the page.
    ...(editor0 || src.mode === "offline" ? [{ id: "__add__", label: "Add a cell…", run: () => z.askNewDesign() }] : []),
    ...(z.project ? [{ id: "__export__", label: "Export for another tool…", run: () => z.setInterop("export") }] : []),
    // A whole project as one file for another Qixi (Q0063); bringing one in is a way of Add a cell….
    ...(editor0 && src.client ? [{ id: "__copy__", label: "Copy a project to another Qixi…", run: () => openCopyProject() }] : []),
    // The examples that come with Qixi (Q0062), last: a click adds one whole to the knowledge base and opens it. One that is there already is a cell like the others above; an assembly opens in 3D.
    ...(editor0 ? exampleRows(examples.list, (id) => void examples.add(id)) : []),
  ], [src.mode, editor0, !!z.project, examples, src.client]);
  // Before the page is painted.
  useLayoutEffect(() => barActions.set(offered), [offered]);
  /** A new, empty schematic or layout window, its title's search focused (L7, D0456). */
  const newCellWindow = (kind: "schematic" | "layout") => {
    const d = api.current;
    if (!d) return;
    const id = `${kind === "schematic" ? "schematic" : "board"}-${Date.now().toString(36)}`;
    const ref = views.front();
    d.addPanel({ id, component: kind === "schematic" ? "schematic" : "board", title: kind === "schematic" ? "Schematic" : "Layout", params: kind === "schematic" ? { cell: "" } : { cell: "", viewerId: id }, ...withPosition(besideMain(d, ref)) });
  };
  // The Workspace opens a cell (its row, D0456), and its right-click "Add cell…" opens an empty window to pick one.
  useEffect(() => {
    const openCell = (e: Event) => {
      // A part's own circuit opens view only (Qixi Q0596).
      const asked = (e as CustomEvent<string | { cell: string; viewOnly?: boolean; example?: string }>).detail, { cell: id, ...how } = typeof asked === "string" ? { cell: asked } : asked;
      const d = api.current;
      if (!d || !id) return;
      // On a phone the window without a cell of its own is on the page's: it is the one left, so no second one of it (Q0280).
      const on = d.panels.find((x) => x.api.component === "schematic" && ((x.params as CellParams | undefined)?.cell ?? (narrow() ? src.designId : undefined)) === id);
      if (on) {
        if (Object.keys(how).length) on.api.updateParameters({ ...on.params, ...how });
        return on.api.setActive();
      }
      const fresh = `schematic-${Date.now().toString(36)}`;
      d.addPanel({ id: fresh, component: "schematic", title: "Schematic", params: { cell: id, ...how }, ...withPosition(besideMain(d, views.front())) });
      // In front at once, as an open one brought forward is: Ctrl+F and the page's cell are its, not the last window's.
      openWindows.focus(fresh);
    };
    const newWin = (e: Event) => newCellWindow((e as CustomEvent<"schematic" | "layout">).detail ?? "schematic");
    // Find a cell… in the Workspace (d9, D0471): the cell (or a page of it) in the window in front, else in a new one.
    const openFront = (e: Event) => {
      const { cell, path } = (e as CustomEvent<{ cell: string; path?: string }>).detail;
      const d = api.current;
      if (!d || !cell) return;
      const frontId = openWindows.front() ?? openWindows.get().find((w) => w.kind === "schematic")?.id;
      const panel = frontId ? d.getPanel(frontId) : undefined;
      const params = panel?.params as CellParams | undefined;
      if (panel && (panel.api.component === "schematic" || params?.viewerId)) {
        panel.api.updateParameters({ ...params, cell, path, pathAt: Date.now() } as CellParams);
        return panel.api.setActive();
      }
      // The main layout window shows the page's cell: the page moves there.
      if (panel) return (src.open(cell), panel.api.setActive());
      d.addPanel({ id: `schematic-${Date.now().toString(36)}`, component: "schematic", title: "Schematic", params: { cell, ...(path ? { path } : {}) }, ...withPosition(besideMain(d, views.front())) });
    };
    window.addEventListener("zhinu-open-cell", openCell);
    window.addEventListener("zhinu-open-cell-front", openFront);
    window.addEventListener("zhinu-new-window", newWin);
    return () => (window.removeEventListener("zhinu-open-cell", openCell), window.removeEventListener("zhinu-open-cell-front", openFront), window.removeEventListener("zhinu-new-window", newWin));
  });
  // The page's cell is the focused window's (L7, D0456): Simulate, Lab, Library, the chat and the Workspace follow it.
  // When the page's cell changes some other way (an agent, a new cell, Workspace → a die), the window in front shows it.
  const srcNow = useRef(src);
  srcNow.current = src;
  const expectedMain = useRef<string | undefined>(undefined);
  const [dockReady, setDockReady] = useState(false);
  // The side windows' widths the person left them at (onReady keeps them); a restored layout updates them.
  const sideWidths = useRef<Record<string, number>>({});
  useDockMemory(api, dockReady, sideWidths);
  // A link to a cell with no schematic opens its 3D, as a click in the Workspace does (batch 51 item 3): after the
  // cell's saved arrangement is back (the hook above, on the same conditions), which would take the window away again.
  useEffect(() => {
    const cell = src.noSchematic;
    if (cell && dockReady && z.prefsLive && z.features) void openIn3D(src.client, { dir: cell.dir }, cell.title, toast);
  }, [src.noSchematic, dockReady, z.prefsLive, !!z.features]);
  // `?bom=<cell>`: BOM & configs from Niulang's own page (Qixi Q0115); after the saved arrangement, like the 3D above.
  useEffect(() => {
    const cell = bomLink;
    if (!cell || !dockReady || !z.prefsLive) return;
    bomLink = null;
    const q = new URLSearchParams(location.search);
    q.delete("bom");
    history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
    openTab({ tab: "table", table: "bom", ...(cell === src.designId ? {} : { cell }) });
  }, [dockReady, z.prefsLive]);
  useEffect(() => {
    const d = api.current;
    if (!d) return;
    // The schematic in front takes the keys as soon as it is in front, not at its first click (batch 44 fx1: a schematic
    // just opened and maximised, and A opened the part search in the hidden one). It may not have mounted yet: views
    // keeps the id until it has.
    const keysTo = (p: IDockviewPanel | undefined) => {
      if (p?.api.component === "schematic") views.activate(p.id);
      threeDWindows.active(p?.id, !!p && isSideId(p.id));
    };
    keysTo(d.activePanel);
    const sub = d.onDidActivePanelChange((e) => {
      keysTo(e.panel);
      if (e.panel && openWindows.get().some((w) => w.id === e.panel!.id)) openWindows.focus(e.panel.id);
    });
    return () => sub.dispose();
  }, [dockReady]);
  // The front window (focused, or its cell changed): the page moves to its cell.
  const wins = useOpenWindows();
  const frontWin = useSyncExternalStore(openWindows.subscribe, openWindows.front);
  // Not while the chat's agent is answering (review fix 3): it works on the page's cell (it follows this connection), so
  // the page waits and moves when the answer is done, and the agent's remaining tool calls stay on the cell it began on.
  const answering = useSyncExternalStore(chatStore.subscribe, () => chatStore.running);
  useEffect(() => {
    const w = wins.find((x) => x.id === frontWin);
    const now = srcNow.current;
    // Offline too (one engine, the page's: the window's cell opens there, review fix 1).
    if (!w?.cell || w.cell === now.designId || now.mode === "connecting" || answering) return;
    expectedMain.current = w.cell;
    now.open(w.cell);
  }, [wins, frontWin, answering]);
  useEffect(() => {
    const id = src.designId;
    if (!id) return;
    const was = expectedMain.current;
    expectedMain.current = id;
    if (was === undefined || was === id) return;
    const d = api.current;
    if (!d) return;
    const shows = d.panels.some((x) => (x.params as CellParams | undefined)?.cell === id);
    if (shows) return;
    const frontId = openWindows.front() ?? views.front();
    const front = frontId ? d.getPanel(frontId) : undefined;
    if (front && (front.params as CellParams | undefined)?.cell !== undefined) front.api.updateParameters({ ...(front.params as CellParams), cell: id, path: undefined });
    else d.addPanel({ id: `schematic-${Date.now().toString(36)}`, component: "schematic", title: "Schematic", params: { cell: id }, ...withPosition(besideMain(d, views.front())) });
  }, [src.designId]);
  // The open design's board: loaded with it, shown when an agent asks (D0071).
  useDesignBoard(src.client, src.designId);
  // Agents' sketches (D0128): new agent ink plays stroke by stroke; the person's choices for how it's shown.
  useEffect(() => inkPlayback.note(z.project, src.designId), [z.project, src.designId]);
  // An agent sketched on a whiteboard: show it (the person would otherwise not see it).
  const scratchSeen = useRef<{ design?: string; ids: Set<string> }>({ ids: new Set() });
  useEffect(() => {
    const p = z.project;
    if (!p) return;
    const seen = scratchSeen.current;
    const ink = Object.values(p.overlays).filter((o) => o.ink?.space.type === "scratch");
    if (seen.design !== src.designId && sameCell(seen.design, src.designId)) seen.design = src.designId;
    if (seen.design !== src.designId) return void (scratchSeen.current = { design: src.designId, ids: new Set(ink.map((o) => o.uuid)) });
    const fresh = ink.find((o) => !seen.ids.has(o.uuid) && p.provenance[o.uuid]?.createdBy.kind === "agent");
    for (const o of ink) seen.ids.add(o.uuid);
    if (fresh?.ink?.space.type === "scratch") window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: fresh.ink.space.page }));
  }, [z.project?.overlays, src.designId]);
  const agentInkPrefs = z.prefs.agentInk;
  useEffect(() => {
    Object.assign(agentInkView, { rough: agentInkPrefs?.rough ?? true, hidden: agentInkPrefs?.hidden ?? false, live: (agentInkPrefs?.playback ?? "live") === "live" });
    inkPlayback.changed();
  }, [agentInkPrefs?.rough, agentInkPrefs?.hidden, agentInkPrefs?.playback]);
  const [open, setOpen] = useState<Record<PanelKind, boolean>>({ explorer: false, chat: false, simulate: false, lab: false, faults: false, settings: false, account: false });
  const [threeD, setThreeD] = useState(false);
  // Add-ons that are off (D0127): their panels and tabs don't open, and close when one is turned off.
  const has = useRef(z.has);
  has.current = z.has;
  const offPanel = (id: string) => {
    const m = moduleOfPanel(id);
    return m && !has.current(m.id) ? m : undefined;
  };
  // A window asked for (a key, a link, the chat) before the dock is there, or an add-on's before the page has heard which
  // add-ons are on: held, and opened then. It used to be dropped, saying the add-on is off (batch 46 item 1).
  const featuresHeard = useRef(false);
  featuresHeard.current = !!z.features || src.mode === "offline";
  const held = useRef<CustomEvent[]>([]);
  const holdAsk = (e: Event, addon: unknown) => {
    if (api.current && (!addon || featuresHeard.current)) return false;
    held.current.push(new CustomEvent(e.type, { detail: (e as CustomEvent).detail }));
    return true;
  };
  useEffect(() => {
    if (dockReady) for (const e of held.current.splice(0)) window.dispatchEvent(e);
  }, [dockReady, z.features, src.mode]);
  useEffect(() => {
    const d = api.current;
    if (!d || !z.features) return;
    for (const p of [...d.panels]) {
      const params = p.params as { table?: string } | undefined;
      if (offPanel(p.id) || (isNiulangWindow(p.id) && !has.current(THREE_D_ADDON)) || (p.id.startsWith("table") && params?.table && offPanel(params.table))) p.api.close();
    }
  }, [z.features]);
  // The page loaded itself again after a restart: a program that was running isn't any more, and its window may be closed now.
  useEffect(() => {
    const was = lostRun(), client = src.mode === "live" ? src.client : undefined;
    if (was && client) client.call("live.state", {}).then((r) => {
      const words = endedWords(was, r.state, was.cell);
      if (words) toast(words);
    }, () => undefined);
  }, [src.mode === "live" ? src.client : undefined]);
  useAccountWindow((id) => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: id })));
  // Hotkeys can ask for a panel (e.g. Chat).
  useEffect(() => {
    const on = (e: Event) => {
      // The old Features window's id opens Settings at Add-ons (D0295).
      const asked = (e as CustomEvent<PanelKind | "features" | "items">).detail;
      // The workspace is a tab of the Files window (D0462): "items" (its old panel id) opens that window on it.
      if (asked === "items") filesWindow.set("workspace");
      const kind: PanelKind = asked === "features" ? "settings" : asked === "items" ? "explorer" : asked;
      if (asked === "features") settingsSection.ask("addons");
      // The old "PCB layout" window is the board view's layout editor now (D0260): old links and agents' views open the board.
      if ((kind as string) === "layout") return void (api.current && showBoard(api.current, "board", srcNow.current.designId));
      const m = offPanel(kind);
      if (holdAsk(e, m)) return;
      if (m) return toast(`${said(m.name)} is an add-on that is off: turn it on in Settings → Add-ons.`);
      if (phoneSide.took(kind, "show")) return;
      if (api.current && !api.current.getPanel(kind)) addSidePanel(api.current, kind);
      else api.current?.getPanel(kind)?.api.setActive();
    };
    window.addEventListener("zhinu-panel", on);
    // An importer or agent opened a board (boardViewer.openBoard).
    const board = (e: Event) => {
      if (!api.current) return;
      const ask = (e as CustomEvent<BoardOpen | undefined>).detail, id = ask?.id ?? "board";
      const at = showBoard(api.current, id, srcNow.current.designId), r = ask?.request;
      // Another window than the one asked came forward: it shows 2D or 3D. Framing
      // asked for alone stays with the page's own viewer, whose marks they are; asked for together with that, it isn't done.
      if (at === id || !r?.mode) return;
      viewerFor(at).ask({ mode: r.mode });
      e.preventDefault();
    };
    window.addEventListener("zhinu-board-open", board);
    // "＋ Board": another, empty board view.
    const more = () => api.current && showBoard(api.current, `board-${Date.now().toString(36)}`);
    window.addEventListener("zhinu-board-new", more);
    // The session map is a Settings section (D0437): its key and the old event open Settings there.
    const sessionMap = () => openTab({ tab: "settings", section: "session-map" });
    const scratch = (e: Event) => api.current && showScratch(api.current, (e as CustomEvent<string | undefined>).detail);
    window.addEventListener("zhinu-scratch", scratch);
    window.addEventListener("zhinu-session-map", sessionMap);
    const library = (e: Event) => api.current && showLibrary(api.current, (e as CustomEvent<LibraryRequest>).detail ?? {});
    window.addEventListener("zhinu-library", library);
    const knowledge = (e: Event) => api.current && showKnowledge(api.current, (e as CustomEvent<KnowledgeTarget>).detail ?? {});
    window.addEventListener(KNOWLEDGE_EVENT, knowledge);
    const threeD = (e: Event) => {
      const off = !has.current(THREE_D_ADDON);
      if (holdAsk(e, off)) return;
      if (off) return toast("3D is Niulang's, an add-on that is off: turn it on in Settings → Add-ons.");
      showThreeD(api.current!, (e as CustomEvent<ThreeDRequest>).detail ?? {}, srcNow.current.designId || undefined);
    };
    window.addEventListener(THREE_D_EVENT, threeD);
    const niulangs = (e: Event) => {
      const off = !has.current(THREE_D_ADDON);
      if (holdAsk(e, off)) return;
      if (off) return toast("Drawings, sketches and the mechanical library are Niulang's, an add-on that is off: turn it on in Settings → Add-ons.");
      showNiulangWindow(api.current!, (e as CustomEvent<NiulangWindowRequest>).detail);
    };
    window.addEventListener(NIULANG_WINDOW_EVENT, niulangs);
    const symbolEditor = (e: Event) => api.current && showSymbolEditor(api.current, (e as CustomEvent<SymbolEditorRequest>).detail ?? {});
    window.addEventListener("zhinu-symbol-editor", symbolEditor);
    const code = (e: Event) => api.current && showCode(api.current, (e as CustomEvent<CodeRequest>).detail ?? {});
    window.addEventListener(CODE_EVENT, code);
    const tab = (e: Event) => {
      // No browser tile when Zhinü runs in a browser (D0146): a product link goes to the Parts panel, a PDF to the PDF tab, other pages to a note.
      const routed = webInstead((e as CustomEvent<OpenTab>).detail);
      if ("webPage" in routed) return setMessage({ text: "A web page to open in your browser:", href: routed.webPage });
      const req = routed;
      // Settings (D0295; "features" its old name): the side window, at the section asked for.
      if (req.tab === "settings") {
        settingsSection.ask(req.section);
        if (api.current && !api.current.getPanel("settings")) addSidePanel(api.current, "settings");
        else api.current?.getPanel("settings")?.api.setActive();
        return;
      }
      const m = req.tab === "table" && req.table ? offPanel(req.table) : undefined;
      if (holdAsk(e, m)) return;
      if (m) return toast(`${said(m.name)} is an add-on that is off: turn it on in Settings → Add-ons.`);
      if (api.current) showTab(api.current, req);
    };
    window.addEventListener("zhinu-tab", tab);
    window.addEventListener("paste", pasteProductLink); // a product link pasted on the canvas (D0092)
    return () => {
      window.removeEventListener("paste", pasteProductLink);
      window.removeEventListener("zhinu-tab", tab);
      window.removeEventListener("zhinu-session-map", sessionMap);
      window.removeEventListener("zhinu-library", library);
      window.removeEventListener(THREE_D_EVENT, threeD);
      window.removeEventListener(NIULANG_WINDOW_EVENT, niulangs);
      window.removeEventListener(CODE_EVENT, code);
      window.removeEventListener(KNOWLEDGE_EVENT, knowledge);
      window.removeEventListener("zhinu-symbol-editor", symbolEditor);
      window.removeEventListener("zhinu-scratch", scratch);
      window.removeEventListener("zhinu-panel", on);
      window.removeEventListener("zhinu-board-open", board);
      window.removeEventListener("zhinu-board-new", more);
    };
  }, []);
  // Agents open a text file at its lines (D0142).
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    return c.on("openFile", ({ by, file, root, line, lines }) => {
      z.openFile(`disk:${root === "kb" ? "workspace" : root ?? "design"}:${file}`, // file ids keep "disk:workspace:" (stored in ink, datasheets, tabs; D0467)
        line !== undefined ? line - 1 : undefined, undefined, lines ? [lines[0] - 1, lines[1] - 1] : undefined);
      if (by.kind === "agent") toast(`${by.model} opened ${file}${lines ? ` at lines ${lines[0]}–${lines[1]}` : line ? ` at line ${line}` : ""}.`);
    });
  }, [src.client, z.openFile]);
  // Deleted files and designs (D0327): their windows close or say they're gone; an agent's proposed delete is announced.
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    const offs = [
      c.on("deleted", ({ paths, designs, restored, by }) => {
        if (restored) return;
        const d = api.current;
        const gone = (rel: string) => paths.some((p) => rel === p || rel.startsWith(`${p}/`));
        for (const panel of d?.panels ?? []) {
          const m = panel.id.match(/^file:disk:(design|workspace):(.+)$/);
          if (!m) continue;
          const rel = m[1] === "workspace" ? m[2]! : z.designInWorkspace ? `${z.designInWorkspace}/${m[2]}` : undefined;
          if (rel && gone(rel)) panel.api.close();
        }
        if (src.designId && designs.includes(src.designId)) toast(`This cell was deleted by ${by}: it's in the trash (Files: right-click empty space → Trash… restores it).`);
      }),
      c.on("deleteProposals", ({ pending }) => {
        if (pending) toast(`An agent proposed a delete (${pending} waiting): Files → right-click empty space → Trash… to keep or drop it.`);
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [src.client, src.designId, z.designInWorkspace]);
  // Agents open tabs with view.openTab (PLAN §5.9, D0088).
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    return c.on("tab", ({ by, ...req }) => {
      // A whiteboard (D0161) opens in the one Whiteboards window, switched to it; what's drawn there says the rest.
      if (req.tab === "whiteboard") return void window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: req.whiteboard }));
      // A part or an assembly, in the 3D window (Q0210).
      if (req.tab === "3d") return openThreeD({ cell: req.cell });
      openTab({ ...req, by: by.kind === "agent" ? by.model : by.id });
      // On the web a browser request went elsewhere and says so itself (D0146).
      if (by.kind === "agent" && (req.tab !== "browser" || inDesktopApp())) toast(`${by.model} opened ${req.title ?? `a ${req.tab} tab`}.`);
    });
  }, [src.client]);
  // An agent sets up BOM & configs (Qixi Q0115): the window opens as asked and says so itself.
  useEffect(() => src.client?.on("bomView", ({ by, here, ...r }) => {
    bomViews.setUp(r.cell, r, by.kind === "agent" ? by.model : by.id);
    openTab({ tab: "table", table: "bom", ...(here ? {} : { cell: r.cell }) });
  }), [src.client]);
  // Browser-kept settings an agent changed (set_preference theme / keyStrip → view.setLocal, batch 29 f3, D0498): applied
  // as if picked on the Settings page, with a toast saying who changed it.
  const setThemeChoice = useRef(z.setThemeChoice);
  setThemeChoice.current = z.setThemeChoice;
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    return c.on("local", ({ by, theme, keyStrip, clock, viewCube, language }) => {
      if (theme) setThemeChoice.current(theme);
      if (keyStrip !== undefined) setKeyStripHidden(!keyStrip);
      if (clock) setClockChoice(clock);
      const who = by.kind === "agent" ? by.model : by.id;
      const what = [theme ? `the theme to ${theme === "system" ? "follow the system" : theme}` : "", keyStrip !== undefined ? `the key strip to ${keyStrip ? "shown" : "hidden"}` : "", clock ? `the clock to ${clockWords(clock)}` : "", applyViewCube(viewCube), applyLanguage(language)].filter(Boolean).join(" and ");
      toast(`${who} set ${what}.`);
    });
  }, [src.client]);
  useEffect(() => src.client && followPointing(src.client, "zhinu"), [src.client]);
  // Step cards (batch 28 e9, D0493): a step shown (by the agent: the "steps" event; by the person: the card) puts
  // windows where its marks are (step-windows.ts); cells not open yet open in their windows, then the step shows again.
  useEffect(() => {
    const c = src.client;
    if (!c) return;
    const shown = (e: Event) => {
      const r = (e as CustomEvent<StepShown & { retried?: boolean }>).detail;
      const d = api.current;
      if (!d) return;
      followStepWindows(d, r.places, src.designId);
      if (r.closed.length && !r.retried) {
        setTimeout(() => void c.call("steps.show", { walkthrough: r.walkthrough, step: r.step, cell: r.cell }).then((again) => window.dispatchEvent(new CustomEvent("zhinu-step-shown", { detail: { ...again, retried: true } })), () => undefined), 1500);
      }
    };
    const ended = () => {
      const d = api.current;
      if (d) followStepWindows(d, [], src.designId);
    };
    window.addEventListener("zhinu-step-shown", shown);
    window.addEventListener("zhinu-steps-ended", ended);
    const off = c.on("steps", ({ by: _by, ...r }) => void window.dispatchEvent(new CustomEvent("zhinu-step-shown", { detail: r })));
    // A step's window the person clicks in becomes theirs (never closed by a step).
    const mine = () => setTimeout(() => {
      const id = api.current?.activePanel?.id;
      if (id) stepWindows.release(id);
    }, 0);
    window.addEventListener("pointerdown", mine, true);
    return () => (window.removeEventListener("zhinu-step-shown", shown), window.removeEventListener("zhinu-steps-ended", ended), window.removeEventListener("pointerdown", mine, true), off());
  }, [src.client, src.designId]);
  const threeDOpen = useSyncExternalStore(threeDWindows.subscribe, threeDWindows.any);
  const [message, setMessage] = useState<string | { text: string; href?: string; action?: ToastAction }>();
  // Find a part, pin or net (D0082): from the toolbars' Find buttons or Ctrl+F.
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const on = () => setFinding(true);
    window.addEventListener("zhinu-find", on);
    return () => window.removeEventListener("zhinu-find", on);
  }, []);
  // Find a command folded into the hotkey index (batch 17 item 11, D0373): opened with words already typed ("align").
  const [helpQuery, setHelpQuery] = useState<string>();
  useEffect(() => onOpenHotkeyIndex((q) => { setHelpQuery(q); z.setHelpOpen(true); }), []);
  const runApp = (a: EditAction) => {
    // The front schematic window is view only (batch 28 e3, D0488): its editing keys say so.
    if (actionEdits(a) && views.isViewOnly(views.front())) return toast("View only");
    if (a === "help") { setHelpQuery(undefined); z.setHelpOpen(true); }
    else if (a === "find") openFind();
    else if (a === "newDesign") z.askNewDesign();
    else if (a === "exportKicad") z.exportKicad();
    else if (a === "erc") z.toggleErc();
    else if (a === "reimportKicad") z.reimportKicad();
    else if (a === "review") runInChat("/review");
    else if (a === "importFrom") z.setInterop("import");
    else if (a === "exportFor") z.setInterop("export");
    else if (a === "bom") z.downloadBom();
    else if (a === "keepProposal") z.decideProposals("accepted");
    else if (a === "dropProposal") z.decideProposals("rejected");
    else if (a === "ink") drawMode.toggle();
  };
  // The app's hotkeys, whatever is open (app-keys.ts): set on every render so they use the newest state.
  setAppKeys({
    keymap: z.keymap,
    // Find doesn't block the app's keys (D0339): typing in its box is left alone anyway.
    blocked: () => z.helpOpen || !!z.newDesignAsk || !!z.interop,
    notify: toast,
    run: runApp,
  });
  // Every Zhinü action is a command too: find-a-command lists them by their words, the schematic's strip shows the common ones (D0262).
  const runAppRef = useRef(runApp);
  runAppRef.current = runApp;
  const frontViewOnly = useFrontViewOnly();
  useEffect(() => registerCommands(schematicCommands(z.keymap, (a) => runAppRef.current(a), toast, frontViewOnly)), [z.keymap, frontViewOnly]);
  // Settings in find a command (D0295): "settings", "add-ons", "model", "key strip"…
  // The session map's entry (D0437): Zhinü has no key for it, so Shift+? lists it while the add-on is on.
  useEffect(() => registerCommands(settingsCommands(() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "settings" })), { sessionMap: () => has.current("session-map") })), []);
  // The design's own windows (batch 23 item 4, D0440): no top-bar buttons any more; they open from Items, here and their keys.
  useEffect(() => registerCommands([
    { id: "zhinu.board", title: "Layout viewer", words: ["layout", "board", "pcb", "2d", "3d"], where: "Zhinü", run: () => window.dispatchEvent(new CustomEvent("zhinu-board-open")) },
    { id: "zhinu.threeD", title: "3D view of the open cell", words: ["3d", "niulang", "mechanical", "part", "assembly", "cad", "model"], where: "Zhinü", run: () => window.dispatchEvent(new CustomEvent(THREE_D_EVENT)), hidden: () => !has.current(THREE_D_ADDON) },
    { id: "zhinu.mechanicalLibrary", title: "Mechanical library: standard hardware for assemblies", words: ["library", "hardware", "screw", "nut", "washer", "standoff", "bearing", "gear", "fastener", "iso"], where: "Zhinü", run: () => openNiulangWindow({ library: true }), hidden: () => !has.current(THREE_D_ADDON) || threeDWindows.any() /* then Niulang's own entry is listed (embed.tsx) */ },
    { id: "zhinu.bomTable", title: "BOM & configs", words: ["bom", "bill of materials", "parts list", "table", "config", "configs", "configuration", "variants"], where: "Zhinü", run: () => openTab({ tab: "table", table: "bom" }) },
    // One Netlist window (batch 35 n2, D0517): the Interconnect table is its connector grouping, so its words find it too.
    { id: "zhinu.netlist", title: "Netlist", words: ["netlist", "nets", "pins", "connectors", "interconnect", "cables", "harness", "system"], where: "Zhinü", run: () => openTab({ tab: "table", table: "nets" }) },
    // The Simulation window (batch 31 f12, D0504): the Simulate button, and here by its Assembler-ish words.
    { id: "zhinu.simulation", title: "Simulation window", words: ["simulate", "simulation", "ngspice", "sweep", "corners", "ade", "assembler", "testbench", "results"], where: "Zhinü", run: () => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "simulate" })) },
    { id: "zhinu.faults", title: "Faults", words: ["faults", "fmea", "failure modes", "coverage"], where: "Zhinü", run: () => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "faults" })), hidden: () => !has.current("faults") },
  ]), []);
  // "Open Niulang" (Qixi Q0051): the other app in its own window, when the Qixi server serves both.
  useEffect(() => registerOtherAppCommand("zhinu"), []);
  useEffect(() => installAppKeys(window), []);
  // PDFs, CSVs and plot data open in their tabs (D0088); design files go to the import wizard.
  const openFiles = (files: File[]) => {
    for (const f of files.filter((f) => tabForFile(f.name))) void openLocalFile(f);
    const rest = files.filter((f) => !tabForFile(f.name));
    if (rest.length) z.setInterop("import", rest);
  };
  // Files dragged onto the window import them (KiCad, Altium, netlists; D0112).
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(false);
      openFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [z]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      const detail = (e as CustomEvent<string | { text: string; action?: ToastAction }>).detail;
      setMessage(detail);
      clearTimeout(timer);
      // A note with a button ("Undo anyway", D0362) stays longer: there's something to decide.
      timer = setTimeout(() => setMessage(undefined), typeof detail === "object" && detail.action ? 15000 : 8000);
    };
    window.addEventListener("zhinu-toast", on);
    return () => window.removeEventListener("zhinu-toast", on);
  }, []);

  /** A phone's Schematic (Q0280): the one on the page's cell, opened if there is none; with no cell open, the one seen last. */
  const schematicHere = () => {
    if (src.designId) return void window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail: src.designId }));
    const last = phoneDock.last((id) => /^(step-)?schematic/.test(id));
    if (last) last.api.setActive();
    else newCellWindow("schematic");
  };
  // Place, from the Library: a phone shows the schematic of the page's cell, and that window alone takes what is placed (place-pick.ts).
  useEffect(() => {
    if (!phone) return;
    const on = (e: Event) => {
      schematicHere();
      const at = api.current?.activePanel;
      if (at?.api.component === "schematic") placePick.give(at.id, (e as CustomEvent<PlacePick>).detail);
    };
    window.addEventListener("zhinu-place", on);
    return () => window.removeEventListener("zhinu-place", on);
  });
  /** Behind another tab of its window (D0595): a button that closes it when it is seen brings it forward. */
  const behind = (p: IDockviewPanel) => !narrow() && p.group.activePanel?.id !== p.id;
  /** The 3D button: closes the 3D windows that are open (each asks first about what isn't saved), or opens one. */
  const toggleThreeD = () => {
    const open3d = api.current?.panels.filter((p) => isThreeD(p.id)) ?? [];
    if (open3d.length && open3d.every(behind)) open3d[0]!.api.setActive();
    else if (open3d.length) open3d.forEach((p) => closePanel(p));
    else openThreeD();
  };
  const togglePanel = (kind: PanelKind) => {
    const d = api.current;
    if (!d || phoneSide.took(kind, "toggle")) return;
    const p = d.getPanel(kind);
    if (p && behind(p)) p.api.setActive();
    else if (p) closePanel(p);
    else addSidePanel(d, kind);
  };

  // A cell's id changed: every window on it goes on with the new one, those not drawn now too, and a saved layout has it.
  useEffect(() => onCellRenamed((r) => {
    for (const p of api.current?.panels ?? []) {
      const params = renamedParams(p.params, r);
      if (params) p.api.updateParameters(params);
    }
  }), []);

  // Close file tabs when another design is opened.
  const filesOf = useRef(src.designId);
  useEffect(() => {
    const d = api.current, same = filesOf.current !== src.designId && sameCell(filesOf.current, src.designId);
    filesOf.current = src.designId;
    if (!d || same) return; // the same cell under its new id: its files stay open
    for (const p of [...d.panels]) if (p.id.startsWith("file:")) p.api.close();
    // Their text is kept (code/drafts.ts); it is saved in its own cell.
    const left = allDrafts().filter((x) => x.place.cell !== src.designId);
    if (left.length) toast(`Not saved yet: ${left.map((x) => `${x.place.name} in ${x.place.cellName}`).join(", ")}. It is kept while this page is open: open that cell and the file again to save it.`);
  }, [src.designId]);
  // After all above that goes by `sameCell`.
  useEffect(() => cellShown(src.designId), [src.designId]);

  // Roles (D0069): what this page may do; the session enforces it either way.
  const role = roleOf(src.client);
  const editor = can(src.client, "edit_design");
  // The server was away and the page loaded itself again: what was typed is here still (D0534).
  const kept = useKeptWords(), lost = useConnectionLost();
  useEffect(() => {
    if (src.mode !== "live" || !src.client || !src.me) return;
    bringBack(src.client, src.me.id);
    // What waited in the chat too, with what its reference chips stand for.
    chatStore.kept.bringBack(src.client.hello.access?.id ?? src.me.id, "zhinu", { get: () => askStore.refs, set: (l) => askStore.add(l as ChatRef[]) });
  }, [src.mode, src.client, src.me?.id]);
  // Notifications, and what came from another app (Q0260).
  useEffect(() => {
    if (src.mode === "live" && src.client) void beginNotices(src.client.hello.access?.id);
  }, [src.mode, src.client]);
  // "What leaves this computer" beside the connection (D0437), with the session-map add-on.
  const sharedAsks = useSharedAsks(src.client), joinAsks = useJoinAsks(src.client), reports = useOpenReports(src.client);
  const visit = useCellVisit(src.designId);
  const leavesMarker = useLeavesMarker(src.client, src.mode === "live" && !lost, src.me?.id, z.has("session-map"));

  return (
    <div className="app" data-palette="shared" data-role={role} data-design={z.project ? src.designId : ""}>
      <ShellBar
        brand="七夕 Qixi"
        files={{ on: open.explorer, toggle: () => togglePanel("explorer"), title: "Your workspace and the cell's files (one window, two tabs: Workspace and Files)" }}
        {...(z.has("companion") && !narrow() ? { companion: { call: () => window.dispatchEvent(new Event(CALL_EVENT)), title: threeD ? "Zhinü and Niulang, your companions: call them over. Click one for their settings" : "Zhinü, your companion: call her over. Click her for her settings (D0147)" } } : {})}
        hidden={<input ref={localFiles} type="file" accept=".kicad_sch" multiple hidden onChange={(e) => e.target.files && src.openLocal([...e.target.files])} aria-label="KiCad files" />}
        views={[
          // No cell pill any more (L7, D0456: "design only lives in windows and items"): each window's title opens
          // cells; Schematic and Layout open a new, empty window whose title is the search.
          { label: "Schematic", aria: "Schematic", title: "A new schematic window: type a cell or page in its title (pb1, sheet 2…)", press: () => newCellWindow("schematic"), here: schematicHere, is: (id) => /^(step-)?schematic/.test(id) },
          ...(!z.features || z.has("layout") ? [{ label: "Layout", aria: "Layout", title: "A new layout window: type a cell in its title", press: () => newCellWindow("layout"), here: () => api.current && showBoard(api.current, "board", src.designId), is: (id: string) => /^(step-)?board/.test(id) }] : []),
          // 3D beside Layout (batch 50, Q0090): the mechanical side, in this page; only with Niulang's add-on.
          ...(z.has("niulang") ? [{ label: "3D", aria: "3D", title: "The open cell in 3D: its part, assembly or breadboard", on: threeD, press: toggleThreeD, here: () => openThreeD(), is: isThreeD }] : []),
        ]}
        draw={{ on: drawing, toggle: () => drawMode.toggle(), title: `Draw anywhere: on the schematic, the layout, a datasheet, any window; then show it to the chat (${z.keymap.ink.map(showCombo).join(" / ") || "no key"})` }}
        tools={[
          { label: "Simulate", title: "The Simulation window: tests, variables, sweeps and corners, outputs with specs, results (ngspice; D0504)", on: open.simulate, press: () => togglePanel("simulate"), is: (id) => id === "simulate" },
          // For everybody: the bench is the owner's alone (Q0098), a scope on one's own desk and those others share are not (Q0116).
          ...(z.has("lab") && src.client ? [{ label: "Lab", title: "Lab bench: instruments, readings and captures on a unit, into the waveform browser (D0116)", on: open.lab, press: () => togglePanel("lab"), is: (id: string) => id === "lab" }] : []),
          // Plot between Lab and Library (batch 26 d13; Ben: "add "Graph" or "Plot" button to overall zhinu top bar, between Lab and
          // Library buttons"). Plot belongs to Simulate (core) and Lab, so it is always there.
          { label: "Plot", aria: "Plot", title: "Plot: the waveform window; brings it forward, or opens an empty one with Open… and the recent runs and captures (D0464)", press: () => api.current && showPlotWindow(api.current), is: (id) => id.startsWith("plot:") },
          // Board, BOM, Interconnect and Faults are one design's data: they open from Items, find a command and their keys (batch 23 item 4, D0440).
          { label: "Library", aria: "Library", title: "Part libraries: Library › Category › Cell › View, with the symbol, footprint and info card; Place, Bind, and part search at distributors from there (D0216)", press: () => openLibrary(), is: (id) => id === "library" },
          ...(inDesktopApp() ? [{ label: "Browser", aria: "Browser", title: "Browser for Digi-Key, Mouser, LCSC, datasheets and forums: tabs, and Draw works on its pages", press: () => openTab({ tab: "browser" }), is: (id: string) => id.startsWith("browser") }] : []),
        ]}
        // On a phone (Q0126): which cell a window shows, where several could be on different ones.
        about={(id) => {
          const cell = openWindows.get().find((w) => w.id === id)?.cell, there = cell ? src.designs.find((d) => d.id === cell) : undefined;
          return cell ? (there ? cellName(there).name : cell) : undefined;
        }}
        chatBody={<ChatPanel />}
        filesBody={dockReady && api.current && <FilesWindow workspace={<ItemsPanel />} files={<ExplorerPanel containerApi={api.current} />} />}
        here={src.designId}
        visit={visit}
        popOut={(p) => api.current && popOut(api.current, p.group, POPOUTS)}
        phoneNote={editor ? undefined : "Technician: browse, comment, mark probes and record measurements"}
        {...(leavesMarker ? { leaves: { ...leavesMarker, open: () => openTab({ tab: "settings", section: "session-map" }) } } : {})}
        {...(src.mode === "live" ? { settings: { on: open.settings, toggle: () => togglePanel("settings"), pending: (z.features?.pending.length ?? 0) + sharedAsks + joinAsks + reports } } : {})}
        chat={{ on: open.chat, toggle: () => togglePanel("chat") }}
        {...(src.mode === "live" && src.client ? { account: { client: src.client } } : {})}
        theme={{ choice: z.themeChoice, set: (c) => z.setThemeChoice(c) }}
        conn={lost ? { mode: "offline", label: "Offline", title: lost.words } : {
          mode: src.mode,
          title: src.mode === "live" ? "Connected to the live session: agents can join" : src.mode === "offline" ? (src.refusedWhy ? `${src.refusedWhy}.` : src.refused ? "This browser isn't signed in to that Qixi: not the live session, no agents" : "No session server: only cells kept on this device, no agents") : "",
          label: src.mode === "live" ? `${src.me?.id}` : src.mode === "offline" ? (src.refusedWhy || src.refused ? "Not connected" : "Offline") : "…",
        }}
        afterConn={
          <>
            <ScopeShared />
            {!editor && <span className="role-badge" data-role={role} title="Technician: browse, comment, mark probes and record measurements; editing the schematic is for engineers (D0069)">Technician</span>}
            <ZhinuPeople client={src.client} people={src.people} sheetName={z.sheetName} />
            {z.has("rooms") && <TaskHere client={src.mode === "live" ? src.client : undefined} cell={src.designId ?? undefined} />}
            {src.presence.filter((p) => p.actor.kind === "agent").map((p) => (
              <span key={p.connection} className="presence" title={actorLabel(p.actor)}>
                {p.actor.kind === "agent" ? p.actor.model : p.actor.id}{p.status ? `: ${p.status}` : ""}
              </span>
            ))}
          </>
        }
        status={src.status}
        kept={kept ? { words: kept, copy: () => void navigator.clipboard.writeText(keptText()).then(() => toast("Copied."), () => toast("The browser didn't allow copying.")) } : undefined}
      />
      {src.mode === "live" && src.client && <AddAiHost client={src.client} showChat={() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "chat" }))} showSettings={() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "settings" }))} example={editor0 ? () => void examples.add("blink") : undefined} />}
      <div className="body">
        <div className="dock">
          <DockviewReact
            className="zh-dock"
            theme={dockTheme(z.dark, phone)}
            components={components}
            defaultTabComponent={WindowTab}
            singleTabMode="fullwidth"
            dropOverlayModel={dropOverlay}
            rightHeaderActionsComponent={GroupActions}
            popoutUrl={kbAddress("/popout.html")}
            onReady={(e) => {
              api.current = e.api;
              setDockReady(true);
              phoneSide.asWindow = (id) => { if ((id === "chat" || id === "explorer") && !e.api.getPanel(id)) addSidePanel(e.api, id); };
              // Hotkeys, zoom keys and the theme in every pop-out too (app-keys.ts, @qixi/workbench windows.tsx), from the moment it opens:
              // a panel's own ZoomHere may still see the main window when it is moved out.
              setUpWindows(e.api, { ...WINDOWS, sides: Object.keys(SIDE_PANELS) });
              rememberHands(e.api);
              // A page in the browser tile stays in the document behind another tab (D0595): Electron loads a <webview> anew when it is put back.
              const keepPage = (p: IDockviewPanel) => { if (p.id === "browser" && inDesktopApp()) p.api.setRenderer("always"); };
              e.api.onDidAddPanel(keepPage);
              e.api.onDidLayoutFromJSON(() => e.api.panels.forEach(keepPage));
              e.api.addPanel({ id: "schematic-1", component: "schematic", title: "Schematic", params: {} });
              const shared = takeSharedLink(); // shared to the installed app (Android, D0092)
              const routed = shared ? webInstead({ tab: "browser", url: shared }) : undefined; // the Parts panel on the web (D0146)
              if (routed) {
                if ("webPage" in routed) setMessage({ text: "Shared to Zhinü:", href: routed.webPage });
                else showTab(e.api, routed);
              }
              const sync = () => {
                setOpen(Object.fromEntries(Object.keys(SIDE_PANELS).map((k) => [k, !!e.api.getPanel(k)])) as Record<PanelKind, boolean>);
                setThreeD(e.api.panels.some((p) => isThreeD(p.id)));
              };
              // Side windows (files, chat, simulate…) keep their width when other windows open or close;
              // only dragging a divider changes it. When the middle empties (every view closed), the chat takes the space.
              const sideIds = Object.keys(SIDE_PANELS);
              // Kept in a ref so a restored layout (batch 36 q2, D0520) can say what the side windows came back at.
              const widths = Object.assign(sideWidths.current, Object.fromEntries(sideIds.map((id) => [id, SIDE_PANELS[id as PanelKind].width])));
              const centre = () => e.api.panels.some((p) => !(p.id in SIDE_PANELS));
              const docked = (id: string) => sideWindow(e.api, id);
              // A divider drag: remember the widths the person left the side windows at.
              const dock = document.querySelector(".zh-dock");
              dock?.addEventListener("pointerdown", (ev) => {
                if (!(ev.target as Element).closest?.(".dv-sash")) return;
                const done = () => {
                  window.removeEventListener("pointerup", done);
                  setTimeout(() => {
                    const middle = centre();
                    for (const id of sideIds) {
                      // With the middle empty the chat only holds the rest of the space (see restore): not a width
                      // the person chose, so a view opened next gets that space back (D0336 puts it between them).
                      if (!middle && id === "chat") continue;
                      const g = docked(id);
                      // A chat grown for ☰'s list: the person's width is without the list's share (batch 25 c3).
                      if (g) widths[id] = id === CHAT_PANEL ? rememberedChatWidth(g.api.width) : g.api.width;
                    }
                  }, 0);
                };
                window.addEventListener("pointerup", done);
              });
              // A window's tab clicked with the mouse doesn't keep the keyboard focus: dockview closes a focused tab
              // on Delete / Backspace, so Delete after clicking a window's title closed the schematic instead of
              // deleting its selection (batch 14 item 12, D0328). Tabbing to a tab with the keyboard still closes it.
              dock?.addEventListener("click", (ev) => {
                const tab = (ev as MouseEvent).detail > 0 ? (ev.target as Element).closest?.(".dv-tab") : null;
                if (tab && tab.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
              });
              // Any window opened or closed: side windows back to their widths (dockview hands the space to a neighbour).
              // Not for a phone's page, nor for the windows put back after one: those have their widths, and a moment later, on a
              // page not yet as wide as before, these would be squeezed and stay so.
              const restore = () =>
                void (narrow() || phoneDock.puttingBack() || setTimeout(() => {
                  if (narrow()) return;
                  const middle = centre();
                  for (const id of sideIds) {
                    if (!middle && id === "chat") continue;
                    const g = docked(id);
                    if (!g) continue;
                    // A chat grown for ☰'s list keeps the list's share while it is open (batch 25 c3), else the keeper
                    // would narrow it and the list would close.
                    const want = id === CHAT_PANEL ? keptChatWidth(widths[id]!) : widths[id]!;
                    // setSize counts a share of the gaps between windows (dockview's spaced theme), so the window
                    // comes out a few px narrower: ask again for the difference.
                    for (let i = 0; i < 2 && Math.abs(g.api.width - want) > 1; i++) g.api.setSize({ width: want + (i ? want - g.api.width : 0) });
                  }
                }, 0));
              e.api.onDidRemovePanel(restore);
              e.api.onDidAddPanel(restore);
              e.api.onDidAddPanel(sync);
              e.api.onDidRemovePanel(sync);
              e.api.onDidLayoutFromJSON(sync); // a phone's page grown to a computer's: its windows are put back without being added
              // Default: files (narrow), schematic, chat (D0035). Notes and walkthroughs: on the schematic and its right-click menu (D0171).
              // A phone gets the schematic alone; Files and Chat open as tabs from the header (D0050).
              if (!narrow() && window.innerWidth > 900) {
                // The Files window, on the tab last used (Files at first, D0299; D0462).
                addSidePanel(e.api, "explorer");
              }
              if (!narrow()) addSidePanel(e.api, "chat");
              // Side panels keep their intended widths; the schematic gets the rest.
              if (!narrow()) for (const kind of ["explorer", "chat"] as const) e.api.getPanel(kind)?.group.api.setSize({ width: SIDE_PANELS[kind].width });
              // What they actually came out at is what they keep.
              setTimeout(() => {
                for (const id of sideIds) {
                  const g = docked(id);
                  if (g) widths[id] = g.api.width;
                }
              }, 0);
            }}
          />
        </div>
      </div>
      {/* The companion (D0147): the scene behind the app, and Zhinü over it, in every window. */}
      {/* With Niulang's 3D window here, the boy and his ox too, by their own windows (Qixi Q0090). */}
      {/* Not on a phone (D0050): she and her words would stand on the notes and parts a small screen shows. */}
      {z.has("companion") && !narrow() && <Companion api={api} dockReady={dockReady} />}
      <UniversalInk />
      {threeDOpen && z.has(THREE_D_ADDON) && <ThreeDHost api={api} />}
      {z.helpOpen && <HotkeyHelp {...(helpQuery ? { query: helpQuery } : {})} onAsk={(text) => runInChat(text)} runAction={(a) => ((APP_ACTIONS as readonly string[]).includes(a) ? runApp(a as EditAction) : pressKey(z.keymap[a as EditAction]?.[0]))} />}
      {z.newDesignAsk && <AddCell />}
      {copyAsk && <Suspense fallback={null}><ProjectCopy ask={copyAsk} onClose={() => setCopyAsk(undefined)} /></Suspense>}
      {finding && z.project && <FindDialog onClose={() => setFinding(false)} />}
      {z.interop === "import" && <ImportWizard />}
      {dragging && <div className="drop-hint" aria-hidden>Drop to import: KiCad, Altium, or a netlist from OrCAD, PADS, Virtuoso…</div>}
      {z.interop === "export" && <ExportWizard />}
      {z.has("layout") && layoutSettingsAsked && <Suspense fallback={null}><LayoutSettingsHost first={layoutSettingsAsked} /></Suspense>}
      <AgentMade />
      {src.mode === "live" && src.client && <SharedIn client={src.client} person={src.client.hello.access?.id} edits={editor} owner={(src.client.hello.access?.level ?? "owner") === "owner"} open={openFiles} />}
      {message && (
        <div className="toast reading-surface" role="status" onClick={() => setMessage(undefined)}>
          {typeof message === "string" ? message : (
            <>
              {message.text}{" "}
              {message.href && <a href={message.href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{message.href} ↗</a>}
              {message.action && <button className="mini" onClick={(e) => { e.stopPropagation(); setMessage(undefined); message.action!.run(); }}>{message.action.label}</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
