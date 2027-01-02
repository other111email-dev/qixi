/**
 * One schematic view (a dock panel). Several can be open at once, each with
 * its own sheet, camera and selection. The view in front (views.ts) plays
 * walkthroughs and answers agents.
 */
import { said, t } from "@zhinu/core/words";
import { useCellVisit } from "./cell-renames.ts";
import { drawUnfitted, useCellRows } from "./cell-rows.ts";
import { isAutoNetName, SHOWS_FIELD, shownNotes, showsTarget, unfittedRefs, isShown, showable } from "@zhinu/core";
import { copyCircuit } from "./circuit-open.ts";
import { openKnowledge } from "./knowledge-open.ts";
import { GuideLine, useCellGuide } from "./guide.tsx";
import { GUIDE_ID, partDoubt, REAL_ID } from "@zhinu/core";
import { RealLine, useReal } from "./make-real.tsx";
import { type PlacePick, placePick } from "./place-pick.ts";
import { cellName, EdgeMarker, ElsewhereLine, narrowWindow, openWelcome, paletteAt, phoneLayout, PhoneRows, touchOnly, usePhoneLayout, registerCommands, usePlaybackFrame, WalkthroughCard } from "@qixi/workbench";
import { bundleMarks, designHash, expandBundles, hasBundles, isRunStale, type LibSymbol, resolveTarget, runsOf, stubFixAll } from "@zhinu/core";
import { openTab } from "./workbench/tabs.ts";
import { openKnowledgePage, wikiPageOf } from "./knowledge-link.ts";
import { focusInterconnect } from "./table/interconnect-focus.ts";
import { actionFor, comboOf, describeInk, sheetSketch, showCombo, type EditAction, actorLabel, type Anchor, type InfoSection, isOrphaned, type Overlay, staleSubjects } from "@zhinu/core";
import { openFind, showFindOnBoard } from "./FindDialog.tsx";
import { openWindows, useWindowCell } from "./cell-scope.tsx";
import type { SearchItem } from "./cell-search.ts";
import { findPills, markMenu, markTarget, usePills } from "./find-pills.ts";
import { focusNetlistNet } from "./table/netlist-focus.ts";
import { CellPill, FindField, WindowBar, type WindowBarProps } from "./WindowBar.tsx";
import { type PhoneAction, SchematicPhoneMenu } from "./SchematicPhoneMenu.tsx";
import { useUndoable } from "./UndoRedo.tsx";
import { boardViewer } from "./board/api.ts";
import { buildScene, explodeCount, type ExplodeSpec, libSymbolPrims, type Prim, PROBE_BLACK, type SheetBoxInfo } from "@zhinu/render";
import { ProposalCard } from "./ProposalCard.tsx";
import { ConflictCard } from "./ConflictCard.tsx";
import { agentActors, agentName, agentNames, changeGroups, type Compare, countsText, drawPendingUnder, isBig, kindCountsText, pendingOf } from "./proposal-view.ts";
import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isPinPick, schematicSelection } from "./board-link.ts";
import { AsBuiltLegend, ReworkMenu, reworkTargetAt, useAsBuilt } from "./AsBuiltLayer.tsx";
import { drawAsBuilt, placeMarks } from "./asbuilt-draw.ts";
import { asBuiltStore } from "./unit/asbuilt.ts";
import { CellExampleNews } from "./cell-example-news.tsx";
import { useZhinu } from "./context.tsx";
import { makeInkKnowledge, moveNote, NoteEditor, NoteGhost, noteAt, NotesLayerChip, noteToInk, removeNote, type ToScreen, useNotesLayer } from "./SheetNotes.tsx";
import { LOCAL_PREFIX } from "./local.ts";
import { clearingBoxes, objectBoxes, thickTint, type Tint, type View } from "./draw.ts";
import { drawGridBackground, schematicGrid } from "./grid-background.ts";
import { type LabelKind, type NameRequest, type PlaceCell, useEditor } from "./Editor.ts";
import { type Info, InfoPanel } from "./InfoPanel.tsx";
import { PinCard } from "./PinCard.tsx";
import { pinInfo, type PinInfo } from "./pin-card.ts";
import { drawPinMarks, parsePinKey, pinAt, pinEnds, pinEndStates, pinKey, pinMarksAttr, sceneSheetPins, scenePins } from "./pin-marks.ts";
import { inspected, useKnowledgeFilter, useKnowledgeHighlight } from "./inspect.ts";
import { PartChooser } from "./PartChooser.tsx";
import { type Note, Notes } from "./Notes.tsx";
import { AskMenu, type ChatRef, type MenuItem } from "./ask-about.tsx";
import { type ExplodeState, explodeSpecFor, isExploded, levelsOn, setExploded } from "./explode-state.ts";
import { askTargetsAt, refOfItem } from "./ask-targets.ts";
import { centreOf, colorFor, type DrawOverlay, drawOverlays, hasNote, innerNetAt, locate, noteAnchor, tintKeys } from "./overlays.ts";
import { useNetHighlight } from "./useNetHighlight.tsx";
import { useSettings } from "./settings.ts";
import { useFrontView, views } from "./views.ts";
import { KeyStrip, usePointerOut } from "@qixi/workbench";
import type { PersonHere } from "@zhinu/core";
import { PeopleLayer } from "./people.tsx";
import { type AreaSelect, type LiveLayer, Viewer, type ViewerHandle } from "./Viewer.tsx";
import { drawInk, type InkMapping, inkIn } from "@qixi/workbench";
import { drawMode, talkInk, talkPoints, useDrawing, useDrawTarget } from "@qixi/workbench";
import { designTarget } from "@qixi/workbench";
import { drawStroke } from "@qixi/workbench";
import { SheetBlocks, useSheetBlocks } from "./sketch/SheetBlocks.tsx";
import { can } from "./role.ts";
import { SimHover, type SimHoverAt, simForNet } from "./sim/SimHover.tsx";
import { SystemBar } from "./SystemBar.tsx";
import { signalPointing } from "@qixi/workbench/companion";
import { runInChat } from "./chat-queue.ts";
import { nav, openCell, useNav, useSystemView } from "./system-nav.ts";

/**
 * Touch screen without a mouse (phones, tablets): no keyboard for hotkeys, so
 * the edit toolbar shows unless the person turned it off (D0050).
 */
const touchScreen = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;

interface Props {
  /** Dock panel id (views.ts). */
  panelId: string;
  /** Sheet to show first (from the file browser); default the root sheet. */
  initialPath?: string;
  /** Changes each time a page is asked for from outside (the Workspace's Find a cell…, D0471): `initialPath` is shown again. */
  pathAsked?: number;
  /** Called with a title for the panel tab (the sheet name). */
  onTitle?: (title: string) => void;
  /** View only in this window (batch 28 e3, D0488), kept in its dock parameters. */
  viewOnly?: boolean;
  /** A part's example circuit (Qixi Q0596): "Copy into my project" in the bar. */
  example?: boolean;
  setViewOnly?(on: boolean): void;
}

/** The right-click menu on a sub-sheet box (D0187, was D0091's levels form): the box it is for and where on the page. */
interface ExplodeForm {
  path: string;
  name: string;
  /** The sheet file in the box, for counting what an explode would show (D0159). */
  file: string;
  x: number;
  y: number;
}
/**
 * Above this many parts exploding a box warns (D0159). The exploded scene is built in full, once:
 * measured ~1.5 s and ~90 MB per 10,000 parts (2.2 s with its index), 10 s and ~800 MB for 100,000, on
 * a 2026 laptop. FITTED: ~3 s and ~200 MB, where it starts to feel stuck.
 */
const EXPLODE_WARN_PARTS = 20000;

/** A window with nothing open: how to start. What makes a cell is a link, for whoever may (Add a cell…'s own ways). */
function NoCell() {
  const z = useZhinu();
  if (!can(z.src.client, "edit_design")) return <>No cell is open. Click “No cell open” above to open one.</>;
  return <>No cell is open. Click “No cell open” above to open one, <button type="button" className="link in-text" onClick={() => z.askNewDesign({ open: true })}>add your own</button> or <button type="button" className="link in-text" onClick={() => z.askNewDesign({ way: "example" })}>start from an example</button>. New here? <button type="button" className="link in-text" onClick={openWelcome}>Show me round</button>.</>;
}

export function SchematicPanel({ panelId, initialPath, pathAsked, onTitle, viewOnly = false, setViewOnly, example: ofPart = false }: Props) {
  // The view in front plays walkthroughs and answers agents (views.ts).
  const primary = useFrontView() === panelId;
  const z = useZhinu();
  const playFrame = usePlaybackFrame(); // agents' sketches drawn stroke by stroke (D0128)
  const { project, netlist, oc, src } = z;
  /** This window's cell (L7, D0456): its own, held in the dock's parameters; "" = empty, its title is the search. */
  const win = useWindowCell();
  const cell = win?.cell ?? src.designId;
  const [path, setPath] = useState<string | undefined>(initialPath);
  /** A page picked in the title search on another cell: shown once that cell is loaded here. */
  const pendingPath = useRef<string | undefined>(undefined);
  const pills = usePills(cell || undefined);
  /** Everything selected; `selected` is the one item when exactly one is. */
  const [selection, setSelection] = useState<{ id: string; kind: string }[]>([]);
  /** Pins and nets picked on the board (D0067), tinted here. */
  const [boardPicked, setBoardPicked] = useState<Anchor[]>([]);
  const selected = selection.length === 1 ? selection[0] : undefined;
  const [view, setView] = useState<View>();
  const [settings, setSettings] = useSettings();
  /** What's shown on this sheet, for the edge marker while it's off screen (Q0044). */
  const [showing, setShowing] = useState<{ anchor: Anchor; label: string; path: string; step?: boolean }>();
  /** What's shown on another sheet: the window stays; a line says where, with Go to (Q0044). */
  const [elsewhere, setElsewhere] = useState<{ path: string; label: string; go(): void }>();
  /** Open info sections; reset to the person's defaults on each new selection. */
  const [open, setOpen] = useState<Set<InfoSection>>(new Set());
  const select = useCallback(
    (next: { id: string; kind: string } | undefined, sections?: InfoSection[]) => {
      setSelection(next ? [next] : []);
      setOpen(new Set(sections ?? settings.defaultSections));
    },
    [settings.defaultSections],
  );
  const viewer = useRef<ViewerHandle>(null);
  /** Draw mode (D0107: one Draw for the whole app): this view says where it is, the app's surface draws. */
  const ink = useDrawing();
  /** In ink mode, strokes become blocks on the sheet instead (D0077). */
  const [blocksOn, setBlocksOn] = useState(false);
  /**
   * Sub-sheets drawn exploded into their boxes in this view (D0081): a view setting, not saved in the
   * design. One on/off per box, by instance path, inherited when you descend (D0187).
   */
  const [explodeState, setExplodeState] = useState<ExplodeState>({});
  const explode = useMemo<ExplodeSpec>(() => explodeSpecFor(explodeState, path ?? ""), [explodeState, path]);
  /** The menu opened by right-clicking a sub-sheet box (D0187). */
  const [explodeForm, setExplodeForm] = useState<ExplodeForm>();
  /** "Which units have this bodge?" (D0119): where it was asked and about what. */
  const [reworkAsk, setReworkAsk] = useState<{ target: string; x: number; y: number }>();
  /** Right-click menu on a mark, part, pin or net: Ask about this (D0165), and rework when units are on. */
  const [askMenu, setAskMenu] = useState<{ x: number; y: number; refs: ChatRef[]; items: MenuItem[] }>();
  /** A net picked inside an exploded box (D0081): highlighted everywhere it is, while nothing else is picked. */
  const [innerNet, setInnerNet] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (selection.length) setInnerNet(undefined);
  }, [selection]);
  useEffect(() => setInnerNet(undefined), [path, explode]);

  // A different design: back to its root sheet, nothing selected (not on first show: keep the sheet asked for).
  const shownDesign = useRef<string | undefined>(undefined), visit = useCellVisit(src.designId);
  useEffect(() => {
    const key = `${visit}|${project?.name ?? ""}`; // its new id alone (Qixi Q0084) isn't another design
    if (shownDesign.current !== undefined && shownDesign.current !== key) {
      setPath(undefined);
      setSelection([]);
    }
    if (project) shownDesign.current = key;
    if (project && pendingPath.current && src.designId === cell) {
      const want = pendingPath.current;
      pendingPath.current = undefined;
      setPath(want);
    }
  }, [src.designId, project?.name]);
  // A page asked for from outside after the window opened (Find a cell…, batch 26 d9, D0471): shown at once when the
  // window is already on its cell, else once the cell has loaded (the pill's route, `pendingPath`).
  useEffect(() => {
    if (!pathAsked || !initialPath) return;
    if (project && src.designId === cell) setPath(initialPath);
    else pendingPath.current = initialPath;
  }, [pathAsked]);
  // What is open, for the chat and the title search (D0456).
  useEffect(() => () => openWindows.remove(panelId), [panelId]);

  // Sheet notes (Qixi Q0026, m3; Q0028, batch 34 c1): the layer, the note edited in place, the note being dragged.
  const [notesOn, setNotesOn] = useNotesLayer();
  // Usually one: a second is opened beside one whose words were refused, or wait for their answer (batch 47 item 7).
  const [editingNotes, setEditingNotes] = useState<readonly string[]>([]);
  const editNote = (id: string) => setEditingNotes((l) => (l.includes(id) ? l : [...l, id]));
  const [noteDrag, setNoteDrag] = useState<{ id: string; dx: number; dy: number }>();
  // Parts shown with their contacts (D0508, Show contacts): drawn in KiCad's form, a view of the stored sheet only.
  // In View only (b14, D0513), Show contacts / Expand change only this window's drawing: `localExpanded` overrides the
  // sheet's `expanded` here, nothing is written and nothing goes on the undo stack. Ben, 2026-12-11: "and for safety
  // it's not saved when view only mode. worried since for really complicated or huge parallel bus, it could actually
  // mess up schematic". Leaving View only drops them: the window shows the sheet's own state again.
  const [localExpanded, setLocalExpanded] = useState<ReadonlyMap<string, boolean>>(new Map());
  useEffect(() => {
    if (!viewOnly) setLocalExpanded(new Map());
  }, [viewOnly]);
  const isExpanded = (s: { uuid: string; expanded?: boolean | undefined }) => (viewOnly ? localExpanded.get(s.uuid) : undefined) ?? !!s.expanded;
  const shown = useMemo(() => (project ? expandBundles(project, { which: isExpanded, newIds: true, keepBroken: true }) : undefined), [project?.sheets, viewOnly, localExpanded]);
  // Notes (Q0026) are knowledge: `shown` follows the sheets only, so the scene takes the knowledge as it is now.
  const scene = useMemo(() => (shown ? buildScene({ ...shown, knowledge: project!.knowledge, knowledgeNodes: project!.knowledgeNodes }, path, explode, { notes: notesOn }) : undefined), [shown, path, explode, notesOn, project?.knowledge, project?.knowledgeNodes]);
  // The config this window shows (BOM & configs, Qixi Q0022): its parts not fitted are drawn faint and crossed.
  const shownConfig = useCellRows(src.client, project && cell === src.designId ? cell : "");
  const unfitted = useMemo(() => (shownConfig.table ? unfittedRefs(shownConfig.table, shownConfig.row) : new Set<string>()), [shownConfig.table, shownConfig.row]);
  const boxes = useMemo(() => (scene ? objectBoxes(scene) : new Map()), [scene]);
  // This window holds its cell's marks (D0518): they go when no window shows the cell any more.
  useEffect(() => (cell ? findPills.hold(cell) : undefined), [cell]);
  /** The pills of this cell's find (c12, D0458), resolved to anchors on this design. */
  const pillAnchors = useMemo(() => {
    if (!project || !netlist) return [];
    const names = netlist.nets.map((n) => n.name);
    return pills.filter((p) => p.schematic).flatMap((p) => {
      try {
        const a = resolveTarget(project, p.target, names).anchors[0];
        return a ? [{ pill: p, anchor: a }] : [];
      } catch {
        return [];
      }
    });
  }, [pills, project?.sheets, netlist]);
  /** Pins drawn on this sheet: click targets with end squares and type markers (batch 18 item 10, D0385). */
  const pins = useMemo(() => (scene && project ? scenePins(scene, shown ?? project) : []), [scene, shown]);
  /** Part pins plus the pins on the instances (sub-sheet boxes) here: their ends get the same marks (c19, D0455). */
  const markedPins = useMemo(() => (scene && project ? [...pins, ...sceneSheetPins(scene, project)] : pins), [pins, scene, project?.sheets]);
  const endStates = useMemo(() => {
    const doc = scene && project?.sheets[scene.file];
    const all = (netlist?.ercPins ?? []).filter((q) => q.sheetPath === scene?.path).map((q) => ({ id: q.symbolUuid, pin: q.node.pin, at: q.at }));
    return doc ? pinEndStates(markedPins, doc, all) : { dangling: new Set<string>(), flagged: new Set<string>() };
  }, [markedPins, scene, project?.sheets, netlist]);
  /** The part under the pointer: its pin ends show (D0385). */
  const [hoverPart, setHoverPart] = useState<string>();
  /** Instance paths of the selected sub-sheet boxes on this sheet (D0081). */
  const selectedSheets = scene ? selection.filter((x) => x.kind === "sheet").map((x) => `${scene.path}/${x.id}`) : [];
  /** The right-click menu for a sub-sheet box (D0187), at `client` on the page. */
  const openExplodeForm = (b: SheetBoxInfo, client: { x: number; y: number }) => setExplodeForm({ path: b.path, name: b.name, file: b.file, x: client.x, y: client.y });
  /**
   * Explode or collapse one box, always every level inside it (D0187). Exploding something huge
   * still builds in full (D0159), so it says so first.
   */
  const toggleBox = (b: { path: string; file: string; name: string }) => {
    const on = !isExploded(explodeState, b.path);
    const n = on && project ? explodeCount(project, b.file, Infinity) : 0;
    if (n > EXPLODE_WARN_PARTS) window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `Exploding “${b.name}” shows ~${n.toLocaleString()} parts: it may take ${Math.max(1, Math.round(n / 7000))} s and ~${Math.round(n / 110).toLocaleString()} MB to build.` }));
    setExplodeState((s) => setExploded(s, [b.path], on));
  };
  /** The symbol on the shown sheet behind which the sub-sheet at `path` is (D0166), if it is one. */
  const viewSymbol = (path: string) => {
    const id = path.split("/").pop()!;
    return scene && path === `${scene.path}/${id}` && project?.sheets[scene.file]?.symbols.some((x) => x.uuid === id) ? id : undefined;
  };
  /** The innermost sub-sheet box at a point of the sheet shown, exploded or not. */
  const sheetBoxAt = (at: { x: number; y: number }) =>
    (scene?.sheetBoxes ?? []).filter((b) => at.x >= b.box.min.x && at.x <= b.box.max.x && at.y >= b.box.min.y && at.y <= b.box.max.y).sort((a, b) => b.level - a.level)[0];
  /** Explode / collapse the box under the cursor, else the selected box (the optional hotkey, D0187). */
  const explodeHere = (at?: { x: number; y: number }) => {
    const b = (at && sheetBoxAt(at)) || (scene?.sheetBoxes ?? []).find((x) => x.path === selectedSheets[0]);
    if (b) toggleBox(b);
    else window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "Point at a sub-sheet box (or select one) to explode it." }));
  };
  // Agents explode sub-sheets with view.explode (D0091, D0187): the view in front applies it; any levels above 0 means on.
  const sceneNow = useRef(scene);
  sceneNow.current = scene;
  useEffect(() => {
    if (!primary || !src.client) return;
    return src.client.on("explode", ({ sheet, levels, by }) => {
      const on = levelsOn(levels);
      const boxes = sceneNow.current?.sheetBoxes ?? [];
      if (!sheet) {
        setExplodeState((s) => setExploded(s, boxes.filter((b) => b.level === 1).map((b) => b.path), on));
        setExplodeForm(undefined);
        return;
      }
      const want = sheet.toLowerCase();
      const hit = boxes.filter((b) => b.path === sheet || b.top === sheet || b.path.endsWith(`/${sheet}`) || b.name.toLowerCase() === want);
      if (!hit.length) return window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `${by.kind === "agent" ? by.model : by.id} asked to explode "${sheet}", but no sub-sheet box on this sheet has that name.` }));
      setExplodeState((s) => setExploded(s, hit.map((b) => b.path), on));
      setExplodeForm(undefined);
    });
  }, [primary, src.client]);
  // The form closes on Esc (inside it) or a press anywhere else.
  useEffect(() => {
    if (!explodeForm) return;
    const doc = root.current?.ownerDocument;
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.(".explode-form")) setExplodeForm(undefined);
    };
    doc?.addEventListener("pointerdown", close, true);
    return () => doc?.removeEventListener("pointerdown", close, true);
  }, [explodeForm]);
  // The purple bar says what the window is (d7, D0470); the cell and page are the white row's pill.
  // View only (batch 28 e3): "Schematic (view only)", and the window's editing actions leave the strip and keys.
  useEffect(() => {
    onTitle?.(viewOnly ? "Schematic (view only)" : "Schematic");
    views.setViewOnly(panelId, viewOnly);
  }, [viewOnly, panelId]);

  const { example, guide } = useCellGuide(primary ? src.client : undefined, src.designId, project);
  const real = useReal(primary ? src.client : undefined, src.designId, project, z.playing?.id === REAL_ID);
  const walkthrough = primary && z.playing && project ? (z.playing.id === GUIDE_ID ? guide?.walkthrough : z.playing.id === REAL_ID ? real?.walkthrough : project.walkthroughs[z.playing.id]) : undefined;
  const step = walkthrough?.steps[z.playing!.step];

  // The system level (D0120): blocks whose board changed, the way back from a board, nets lit across layers.
  // The system level and as-built marks are add-ons (D0127): without them, no system netlist and no unit marks.
  const sv = useSystemView(project, z.has("system") ? src.client : undefined, src.designId);
  const navState = useNav();
  const focus = navState.focus?.designId === src.designId ? navState.focus : undefined;
  /** Nets of the wires, labels and picked pins selected here (what a system lookup is asked about). */
  const selectedNets = useMemo(() => {
    const out = new Set<string>();
    if (scene && netlist) for (const x of selection) {
      const n = x.kind === "wire" || x.kind === "label" ? netlist.itemNets.get(`${scene.path}|${x.id}`) : undefined;
      if (n) out.add(n);
    }
    for (const a of boardPicked) if (a.type === "net") out.add(a.name);
    return [...out];
  }, [selection, boardPicked, scene, netlist]);
  /**
   * Opening a block takes two clicks that select the block itself, so the net picked just before is
   * remembered for a minute: it is what gets lit on the board (D0120).
   */
  const lastNets = useRef<{ nets: string[]; at: number }>({ nets: [], at: 0 });
  if (selectedNets.length) lastNets.current = { nets: selectedNets, at: Date.now() };
  const netsToLight = () => (selectedNets.length ? selectedNets : Date.now() - lastNets.current.at < 60_000 ? lastNets.current.nets : []);
  /** Back at the system we came from: the block we opened is selected again. */
  useEffect(() => {
    const r = navState.reselect;
    if (!r || r.designId !== src.designId || !project || !sv.blocks.some((b) => b.uuid === r.uuid)) return;
    nav.set({ reselect: undefined });
    setSelection([{ id: r.uuid, kind: "symbol" }]);
  }, [navState.reselect, src.designId, project, sv.blocks]);
  const [blockMenu, setBlockMenu] = useState<{ uuid: string; x: number; y: number }>();
  /**
   * Show contacts / Collapse contacts (D0508): one undoable step, a view of the parts only. In View only, or without
   * the right to edit, this window's drawing only (b14, D0513): never written to the sheet.
   */
  const contactsLocal = viewOnly || !src.client || !can(src.client, "edit_design") || src.mode !== "live";
  const setExpanded = (uuids: string[], expanded: boolean) => {
    if (!uuids.length) return;
    if (contactsLocal) {
      if (!viewOnly) return window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "Showing contacts is saved on the sheet: you can't edit this cell. Turn on View only in this window to show them here without saving." }));
      return setLocalExpanded((m) => {
        const next = new Map(m);
        for (const u of uuids) next.set(u, expanded);
        return next;
      });
    }
    void src.client?.call("dispatch", { commands: { type: "symbol.setExpanded", args: { uuids, expanded } } as never, why: expanded ? "showed contacts" : "collapsed contacts" }).catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })));
  };
  /** The parts on this page with connector pins (D0508); the bar's Collapsed / Expand all chips went in batch 34 (Q0028). */
  const bundleParts = useMemo(() => {
    const doc = project?.sheets[scene?.file ?? ""];
    const parts = doc ? doc.symbols.filter((x) => hasBundles(doc.libSymbols[x.libId])) : [];
    if (!parts.length) return undefined;
    return { uuids: parts.map((x) => x.uuid), count: parts.length, expanded: parts.filter(isExpanded).length, local: viewOnly, setAll: (on: boolean) => setExpanded(parts.filter((x) => isExpanded(x) !== on).map((x) => x.uuid), on) };
  }, [project?.sheets, scene?.file, src.client, viewOnly, localExpanded]);
  /** Each bundle line on this page by its wires' uuids (D0508): what hovering a line lists. */
  const bundleByWire = useMemo(() => {
    const doc = project?.sheets[scene?.file ?? ""];
    const out = new Map<string, ReturnType<typeof bundleMarks>[number] & { names: string[] }>();
    if (!doc) return out;
    for (const m of bundleMarks(doc, doc.busAliases)) {
      const e = m.ends[0];
      const sym = e && doc.symbols.find((x) => x.uuid === e.symbol);
      const names = (sym && doc.libSymbols[sym.libId]?.pins.find((p) => p.number === e.pin)?.members?.map((x) => x.name)) ?? [];
      for (const i of m.wires) {
        const id = doc.wires[i]?.uuid;
        if (id) out.set(id, { ...m, names });
      }
    }
    return out;
  }, [project?.sheets, scene?.file]);
  /**
   * The line card (D0508; b14, D0513): it stays while the pointer crosses to it (a short grace, and the card's bridge
   * corner), a click on the line pins it, Esc or a click elsewhere closes a pinned one.
   */
  const [bundleHover, setBundleHover] = useState<{ wire: string; x: number; y: number; pinned?: boolean }>();
  const bundleGrace = useRef<ReturnType<typeof setTimeout>>(undefined);
  const overBundleCard = useRef(false);
  const keepBundleCard = () => (clearTimeout(bundleGrace.current), (bundleGrace.current = undefined));
  // Started once on leaving the line, not again on every hover after (batch 33 X review): the grace runs from the leave.
  const leaveBundleLine = () => {
    if (bundleGrace.current !== undefined) return;
    bundleGrace.current = setTimeout(() => {
      bundleGrace.current = undefined;
      if (!overBundleCard.current) setBundleHover((h) => (h?.pinned ? h : undefined));
    }, 450);
  };
  useEffect(() => () => clearTimeout(bundleGrace.current), []);
  /** The bundle line under the pointer now (onHover), for a click to pin its card. */
  const onBundleLine = useRef<string>(undefined);
  // A click (no drag) on a bundle line pins its card; a click elsewhere on the drawing closes a pinned one (b14). Watched
  // on the drawing itself, in capture: the editor's select tool takes a click on a wire before onPick hears of it.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let down: { x: number; y: number } | undefined;
    const onDown = (e: PointerEvent) => void (down = e.button === 0 && (e.target as Element).closest?.("canvas.viewer") ? { x: e.clientX, y: e.clientY } : undefined);
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = undefined;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) return;
      const line = onBundleLine.current;
      setBundleHover((h) => (h && line === h.wire ? { ...h, pinned: true } : h?.pinned ? undefined : h));
    };
    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointerup", onUp, true);
    return () => (el.removeEventListener("pointerdown", onDown, true), el.removeEventListener("pointerup", onUp, true));
  }, [!!project]);
  useEffect(() => {
    if (!bundleHover?.pinned) return;
    const doc = root.current?.ownerDocument;
    if (!doc) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setBundleHover(undefined);
    doc.addEventListener("keydown", esc, true);
    return () => doc.removeEventListener("keydown", esc, true);
  }, [bundleHover?.pinned]);
  /** What a line offers, on its card and its right-click (b14): its rows in the Netlist window (by connector), at this connection; show its contacts. */
  const lineActions = (m: { ends: { ref: string; pin: string; symbol: string }[] }) => {
    const doc = project?.sheets[scene?.file ?? ""];
    const hidden = !doc?.symbols.some((x) => m.ends.some((e) => e.symbol === x.uuid && isExpanded(x)));
    const out: { label: string; title: string; run: () => void }[] = [];
    // Batch 35 n2 (D0517): the Interconnect table is the Netlist window grouped by connector.
    if (z.has("system")) out.push({ label: "Show in Netlist", title: `The Netlist window, grouped by connector, at this connection (${m.ends.map((e) => `${e.ref}.${e.pin}`).join(" ↔ ")}): one row per contact`, run: () => (focusInterconnect(m.ends.map((e) => ({ ref: e.ref, pin: e.pin }))), openTab({ tab: "table", table: "interconnect" })) });
    if (viewOnly || !contactsLocal) out.push({ label: `${hidden ? "Expand" : "Collapse"}${viewOnly ? " (this window)" : ""}`, title: viewOnly ? "In this window only: View only never changes the sheet" : "Show each contact of the parts at its ends (saved on the sheet, one undo step)", run: () => setExpanded([...new Set(m.ends.map((e) => e.symbol))], hidden) });
    return out;
  };
  /** Put a schematic behind a part (D0166): since n4 from the command "Put a schematic behind the selected part…", not the right-click menu. */
  const [symMenu, setSymMenu] = useState<{ uuid: string; ref: string; file: string; x: number; y: number }>();
  useEffect(() => {
    if (!symMenu) return;
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("[aria-label^='Part ']")) setSymMenu(undefined);
    };
    const doc = root.current?.ownerDocument;
    doc?.addEventListener("pointerdown", close, true);
    return () => doc?.removeEventListener("pointerdown", close, true);
  }, [symMenu]);
  useEffect(() => {
    if (!blockMenu) return;
    const close = (e: Event) => {
      if (!(e.target as Element | null)?.closest?.("[aria-label^='Block ']")) setBlockMenu(undefined);
    };
    const doc = root.current?.ownerDocument;
    doc?.addEventListener("pointerdown", close, true);
    return () => doc?.removeEventListener("pointerdown", close, true);
  }, [blockMenu]);

  const kFilter = useKnowledgeFilter();
  const kHighlight = useKnowledgeHighlight();
  /** Parts and nets with out-of-date knowledge (D0086): counted on one line on the sheet, listed on the card (D0229). */
  const stale = useMemo(() => (project && netlist ? staleSubjects(project, netlist, kFilter) : []), [project?.knowledge, project?.groups, project?.provenance, project?.sheets, netlist, kFilter]);
  /** Simulation (D0099): the design's hash now, to tell results that are out of date. */
  const simHash = useMemo(() => (project?.simulation && netlist ? designHash(project, netlist) : ""), [project?.simulation, project?.sheets, netlist]);
  const valuesStale = useMemo(() => {
    const op = project ? runsOf(project).find((r) => r.op) : undefined;
    return !!op && isRunStale(op, simHash);
  }, [project?.simulation?.runs, simHash]);
  const [simHover, setSimHover] = useState<SimHoverAt>();
  const [lodTip, setLodTip] = useState<{ name: string; x: number; y: number }>();
  const overlayItems = useMemo<DrawOverlay[]>(() => {
    if (!project || !scene || !netlist) return [];
    const loc = (a: Parameters<typeof locate>[0]) => locate(a, scene, boxes, netlist.itemNets, project);
    const items: DrawOverlay[] = [];
    for (const o of Object.values(project.overlays) as Overlay[]) {
      const at = loc(o.anchor);
      if (!at) continue;
      const to = o.to ? loc(o.to) : undefined;
      const author = z.authorOf(o.uuid);
      items.push({ id: o.uuid, overlay: o, at, ...(to ? { to } : {}), color: colorFor(o, author, oc), ...(author?.kind === "agent" ? { tag: `AI · ${author.model}` } : author ? { tag: author.id } : {}) });
    }
    // Open review comment threads (D0056): small 💬 markers, the thread on click.
    for (const c of Object.values(project.comments ?? {})) {
      if (c.replyTo || c.resolved || !c.anchor) continue;
      const at = loc(c.anchor);
      if (!at) continue;
      const replies = Object.values(project.comments).filter((r) => r.replyTo === c.uuid).map((r) => r.text);
      const author = z.authorOf(c.uuid);
      items.push({ id: `comment:${c.uuid}`, overlay: { kind: "comment", text: [c.text, ...replies.map((r) => `↳ ${r}`)].join("\n"), color: "info" }, at, color: oc.info, tag: author ? (author.kind === "agent" ? `AI · ${author.model}` : author.id) : "comment" });
    }
    // Out-of-date knowledge (D0086): no marker per part or net any more (D0229, Ben: "Keep it, quieter"); one line on
    // the sheet counts them and runs /stale, and the selection's card lists its own.
    // Blocks whose board's connectors changed (D0120): a marker on the block.
    for (const [uuid, why] of sv.stale) {
      const at = loc({ type: "symbol", id: uuid });
      if (at) items.push({ id: `stale-block:${uuid}`, overlay: { kind: "comment", text: why, color: "warn" }, at, color: oc.warn, tag: "part out of date" });
    }
    // The find's pills (c12, D0458): drawn as the agent's marks are (probe, arrow, region; highlights are tinted below).
    for (const { pill, anchor } of pillAnchors) {
      const at = loc(anchor);
      if (!at) continue;
      const color = oc[pill.color];
      const text = pill.label;
      const base = { id: `pill:${pill.id}`, color, tag: `Find · ${pill.text}` };
      // A black probe (Mark ▸ Probe (black), D0518) is the agent's black probe: its glyph black, whatever the pill's colour.
      if (pill.marker === "probe") items.push({ ...base, ...(pill.polarity === "black" ? { color: PROBE_BLACK } : {}), overlay: { kind: "probe", color: "auto", label: text ?? pill.text, probe: { polarity: pill.polarity ?? "red", instrument: "dc_volts", conditions: [] } }, at });
      // A ring round the pin or part, at least MIN_MARK_PX across at any zoom (batch 27 e1: a pin's box is a point).
      else if (pill.marker === "circle") items.push({ ...base, ring: true, overlay: { kind: "region", color: pill.color, ...(text ? { text } : {}) }, at });
      else if (pill.marker === "arrow") {
        const c = centreOf(at);
        const from = { x: c.x - 12, y: c.y - 9 };
        // At least 40 px long on screen, whatever the zoom (batch 27 e1).
        items.push({ ...base, minPx: 40, overlay: { kind: "arrow", color: pill.color, ...(text ? { text } : {}) }, at: { segments: [], points: [from], box: { min: from, max: from } }, to: at });
      } else if (pill.marker === "note" || text) items.push({ ...base, overlay: { kind: "callout", color: pill.color, text: text ?? pill.text }, at });
    }
    // Electrical rules check markers (D0046): derived, not saved; one note per problem.
    for (const [i, v] of (z.erc ?? []).entries()) {
      if (v.sheetPath !== scene.path) continue;
      const at = { segments: [], points: [v.at], box: { min: v.at, max: v.at } };
      const who = v.items.map((i) => i.text).join(" ↔ ");
      items.push({ id: `erc:${v.rule}:${who}:${v.at.x},${v.at.y}:${i}`, overlay: { kind: "comment", text: `${v.message} (${who})`, color: v.severity === "error" ? "attention" : "warn" }, at, color: v.severity === "error" ? oc.attention : oc.warn, tag: `ERC ${v.severity}` });
    }
    return items;
  }, [project?.overlays, project?.provenance, project?.comments, scene, netlist, boxes, z.dark, z.erc, sv.stale, pillAnchors]);
  /** Distinct out-of-date facts (a group's fact counts once, however many members inherit it), for the sheet's one line (D0229). */
  const staleFacts = useMemo(() => new Set(stale.flatMap((s) => s.facts.map((r) => r.fact.uuid))).size, [stale]);
  // The selected unit's rework in effect (D0119), placed on this sheet.
  const ab = useAsBuilt();
  const units = z.has("units");
  // Attached either way (a scan right after loading mustn't wait for the features list); with units off the server refuses quietly.
  useEffect(() => asBuiltStore.attach(src.client), [src.client]);
  // The marks are placed on the open design: place them again when another one is opened.
  useEffect(() => void asBuiltStore.refresh(), [src.designId]);
  const placedAb = useMemo(() => (units && ab.show && project && scene && netlist ? placeMarks(ab.marks, scene, boxes, netlist.itemNets, project) : []), [units, ab.show, ab.marks, project?.sheets, scene, netlist, boxes]);
  const removable = !!src.client && can(src.client, "annotate");
  // A connection with no wire (ERC net_no_wire, pin_touch): the card offers the stub, here or for the whole sheet (D0359).
  // Not in View only (batch 28 e3, D0488): the ERC note's short wire and deciding merge conflicts change the cell.
  const mayWire = !viewOnly && !!src.client && can(src.client, "edit_design") && src.mode === "live";
  const stubActions = (id: string): Note["actions"] => {
    const m = /^erc:(net_no_wire|pin_touch):.*:(-?[\d.]+),(-?[\d.]+):\d+$/.exec(id);
    const doc = m && scene && project ? project.sheets[scene.file] : undefined;
    if (!m || !doc || !scene || !mayWire) return undefined;
    const at = { x: Number(m[2]), y: Number(m[3]) };
    const run = (only: boolean) => {
      const commands = stubFixAll(doc, scene.file, only ? { only: at } : {});
      if (!commands.length) return void window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "No room found for a wire there; move one of them by hand." }));
      void src.client!.call("dispatch", { commands: commands as never, why: only ? "a short wire into a connection that had none (D0359)" : "short wires into every connection on the sheet that had none (D0359)" }).catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })));
    };
    return [
      { label: "Add a wire", title: "Move the label, power symbol or part out by a grid step and wire it, so the net can be clicked (one undo step)", run: () => run(true) },
      { label: "All on this sheet", title: "The same for every connection on this sheet that has no wire (one undo step)", run: () => run(false) },
    ];
  };
  const notes = useMemo<Note[]>(
    () => overlayItems.filter(hasNote).map((it) => {
      const actions = it.id?.startsWith("erc:") ? stubActions(it.id) : undefined;
      return { id: it.id!, at: noteAnchor(it), text: it.overlay.text!, color: it.color, ...(it.tag ? { tag: it.tag } : {}), ...(removable && project?.overlays[it.id!] ? { removable: true } : {}), ...(actions ? { actions } : {}), ...(it.id?.startsWith("erc:") || it.overlay.group === "erc" ? { collapsed: true, icon: "⚠" } : it.id?.startsWith("comment:") ? { collapsed: true, icon: "💬" } : it.id?.startsWith("stale-block:") ? { collapsed: true, pill: "block out of date" } : {}) };
    }),
    [overlayItems, removable, mayWire, project?.sheets, scene],
  );

  // Agents' pending changes (D0041, D0162): new ones with a soft green edge, changed ones amber with a ghost
  // where they were, removed ones faint and dashed under everything (drawn by drawPendingUnder below).
  const pending = useMemo(() => pendingOf(project?.proposals), [project?.proposals]);
  const actors = useMemo(() => agentActors(project?.provenance as never), [project?.provenance]);
  /** Before / After held (button or key): only the old or only the new version shows (D0162). A view setting. */
  const [compare, setCompare] = useState<Compare>();
  /** The change hovered on the card: its objects light up. */
  const [hotChange, setHotChange] = useState<string>();
  /** A big proposal lists its objects by kind, one short line each (D0191). */
  const bigProposal = useMemo(() => isBig(pending), [pending]);
  const groups = useMemo(() => (bigProposal ? changeGroups(pending) : []), [pending, bigProposal]);
  const hot = useMemo(() => {
    const g = groups.find((x) => x.key === hotChange);
    const line = g ? undefined : groups.flatMap((x) => x.lines).find((l) => l.key === hotChange);
    return new Set(g?.uuids ?? line?.uuids ?? pending.items.find((i) => i.key === hotChange)?.uuids ?? []);
  }, [pending, groups, hotChange]);
  /** The card was closed (×) with these changes pending: it comes back when a new one arrives. Per view, not saved. */
  const [cardHidden, setCardHidden] = useState<Set<string>>();
  const showCard = !cardHidden || pending.items.some((i) => !cardHidden.has(i.key));
  useEffect(() => {
    if (!pending.count) setCompare(undefined);
  }, [pending.count]);
  /** While Before is held, the proposal's new and moved things aren't drawn (the old ones are, under). */
  const pendingCount = useRef(0);
  pendingCount.current = pending.count;
  const hiddenNow = useMemo(() => (compare === "before" ? new Set([...pending.added, ...pending.changed.keys()]) : undefined), [compare, pending]);
  const diffColors = z.dark ? { added: "#68d391", changed: "#f6e05e", removed: "#fc8181" } : { added: "#2f855a", changed: "#b7791f", removed: "#e53e3e" };

  /** Highlight net (D0586): on, a click lights a whole net and joins its pieces; the editor says when its own tool is in hand. */
  const [idle, setIdle] = useState(true);
  const netLight = useNetHighlight({
    project, scene, netlist, cell, view, color: oc.info, keymap: z.keymap, selection, idle,
    release: () => editorNow.current.actions.release(), deselect: () => select(undefined), sheetName: z.sheetName, goTo: setPath,
  });

  /** Highlighted parts, pins and nets are recoloured in place (no boxes): walkthrough step first, then overlays, then others' focus. */
  const tint = useMemo<Tint>(() => {
    const t: Tint = new Map();
    if (!project || !scene || !netlist) return t;
    const add = (a: Parameters<typeof tintKeys>[0], color: string) => {
      for (const k of tintKeys(a, scene, netlist.itemNets, project)) if (!t.has(k)) t.set(k, color);
    };
    if (netLight.net) add({ type: "net", name: netLight.net }, thickTint(oc.info));
    // A group or signal chain shown on the schematic comes from the Knowledge wiki's Show (Qixi Q0047: no longer from the card).
    // "Show on schematic" highlights (a group's members, a simulated part; D0086).
    for (const m of kHighlight) add(m, oc.info);
    for (const id of hot) if (!t.has(id)) t.set(id, oc.info);
    if (step && walkthrough) {
      const color = z.authorOf(walkthrough.uuid)?.kind === "human" ? oc.human : oc.agent;
      add(step.anchor, color);
      for (const h of step.highlight) add(h, color);
    }
    for (const o of Object.values(project.overlays) as Overlay[]) {
      // Probes tint what they touch; a black probe's net (usually GND) stays untinted (D0067).
      if (o.kind === "highlight" || o.kind === "step" || (o.kind === "probe" && (o.probe?.polarity === "red" || o.anchor.type !== "net"))) add(o.anchor, colorFor(o, z.authorOf(o.uuid), oc));
    }
    for (const a of boardPicked) add(a, oc.info);
    // The person's highlights are thick (D0518: they stand out on a busy sheet); a black probe's net stays untinted (D0067).
    for (const { pill, anchor } of pillAnchors) {
      if (pill.marker === "highlight") add(anchor, thickTint(oc[pill.color]));
      else if (pill.marker === "probe" && pill.polarity !== "black") add(anchor, oc[pill.color]);
    }
    // Nets and boards lit from the other layer of the system (D0120), and blocks gone stale.
    if (focus) {
      for (const n of focus.nets) add({ type: "net", name: n }, oc.info);
      for (const r of focus.blockRefs) {
        const b = sv.blocks.find((x) => x.ref === r);
        if (b) add({ type: "symbol", id: b.uuid }, oc.info);
      }
    }
    for (const uuid of sv.stale.keys()) add({ type: "symbol", id: uuid }, oc.warn);
    // A net picked inside an exploded box (D0081), and a selected wire's or label's net inside the
    // exploded boxes (keys there start with the instance path, "/…"); on this sheet the selection shows itself.
    if (innerNet) add({ type: "net", name: innerNet }, oc.info);
    if (scene.exploded) for (const x of selection) {
      const n = x.kind === "wire" || x.kind === "label" ? netlist.itemNets.get(`${scene.path}|${x.id}`) : undefined;
      if (n) for (const k of tintKeys({ type: "net", name: n }, scene, netlist.itemNets, project)) if (k.startsWith("/") && !t.has(k)) t.set(k, oc.info);
    }
    // A selected bus shows the nets it carries (D0089).
    for (const x of selection) for (const n of netlist.busNets.get(`${scene.path}|${x.id}`) ?? []) if (n) add({ type: "net", name: n }, oc.info);
    for (const pr of src.presence) {
      if (pr.connection === src.client?.hello.connection) continue;
      // Another person's selection has its own outline and name (PeopleLayer, D0524).
      if (pr.actor.kind === "human" && src.people.some((x) => !x.you && x.person === pr.actor.id)) continue;
      for (const f of pr.focus ?? []) add(f, pr.actor.kind === "agent" ? oc.agent : oc.human);
    }
    return t;
  }, [project?.overlays, project?.provenance, project?.groups, scene, netlist, z.dark, step, walkthrough, src.presence, src.people, hot, boardPicked, kHighlight, selection, innerNet, focus, sv.blocks, sv.stale, pillAnchors, netLight.net]);

  /** The editor's preview (set below, once the editor exists); ghostKey redraws when it changes. */
  const ghost = useRef<((ctx: CanvasRenderingContext2D, v: View) => void) | undefined>(undefined);
  /** The editor's drag layer (e15, D0487), read by drawExtra (set below, once the editor exists). */
  const editorLive = useRef<LiveLayer | undefined>(undefined);
  const [ghostKey, setGhostKey] = useState(0);

  const drawExtra = useCallback(
    (ctx: CanvasRenderingContext2D, v: View) => {
      if (!project || !scene || !netlist) return;
      // A shown area (a block's parts): outlined where it is, since the view no longer zooms to it (Q0044).
      if (showing?.anchor.type === "region" && showing.path === scene.path) {
        const r = showing.anchor;
        ctx.save();
        ctx.strokeStyle = z.dark ? "#ffd166" : "#e07a00"; // the selection's colour (the Viewer's highlightColor below)
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(Math.min(r.a.x, r.b.x) * v.scale + v.ox, Math.min(r.a.y, r.b.y) * v.scale + v.oy, Math.abs(r.b.x - r.a.x) * v.scale, Math.abs(r.b.y - r.a.y) * v.scale);
        ctx.restore();
      }
      // Pin ends (D0390): KiCad's circle on dangling ends always; squares on connected ends on every part ("always"),
      // on the part under the pointer and selected parts ("hover"), or only on selected pins ("off", the default).
      {
        const mode = pinEnds(z.prefs.pinMarks);
        const parts = new Set(selection.map((x) => (x.kind === "pin" ? parsePinKey(x.id)?.id : x.kind === "symbol" || x.kind === "sheet" ? x.id : undefined)).filter(Boolean));
        const show = {
          squares: (p: { id: string }) => mode === "always" || (mode === "hover" && (parts.has(p.id) || p.id === hoverPart)),
          ...endStates,
          selected: new Set(selection.filter((x) => x.kind === "pin").map((x) => x.id)),
        };
        // The parts being dragged have their pins drawn by the drag's layer (e15, D0487), not left behind here.
        const away = editorLive.current?.hidden;
        drawPinMarks(ctx, v, away?.size ? markedPins.filter((p) => !away.has(p.id)) : markedPins, show, { square: z.theme.pin, selected: z.dark ? "#ffd166" : "#e07a00", dangling: z.theme.pin });
        ctx.canvas.setAttribute("data-pin-marks", pinMarksAttr(markedPins, show));
      }
      ctx.canvas.setAttribute("data-unfitted", drawUnfitted(ctx, v, project, scene, boxes, unfitted, { background: z.theme.background, line: z.theme.field }).join(" "));
      const items: DrawOverlay[] = [...overlayItems];
      if (step && walkthrough) {
        const author = z.authorOf(walkthrough.uuid);
        const color = author?.kind === "human" ? oc.human : oc.agent;
        const at = locate(step.anchor, scene, boxes, netlist.itemNets, project);
        if (at) items.push({ overlay: { kind: "step", label: String(z.playing!.step + 1), color: "auto" }, at, color });
      }
      netLight.draw(ctx, v, z.theme, tint);
      drawOverlays(ctx, v, items, oc, { valuesStale, scene });
      if (placedAb.length) drawAsBuilt(ctx, v, placedAb, oc, ab.focus);
      ghost.current?.(ctx, v);
      // Saved ink on this sheet (D0074); in ink mode the ink layer draws it instead.
      const S = (p: { x: number; y: number }) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
      if (!ink) drawInk(ctx, inkIn(project.overlays, { type: "sheet", path: scene.path }), S, v.scale, z.dark, project);
      // The sheet's block sketch (D0077): its ink, faded under the blocks; while drawing blocks, the ink layer draws it.
      const sk = sheetSketch(project.sketches, scene.path);
      if (sk && !(ink && blocksOn)) {
        ctx.save();
        ctx.globalAlpha = 0.45;
        for (const s of sk.strokes) drawStroke(ctx, s, S, v.scale, z.dark);
        ctx.restore();
      }
    },
    [overlayItems, project, scene, netlist, boxes, z.dark, step, walkthrough, ghostKey, ink, blocksOn, valuesStale, placedAb, ab.focus, playFrame, markedPins, endStates, selection, hoverPart, z.prefs.pinMarks, z.theme, unfitted, showing, netLight.drawn, tint],
  );

  // The grid behind the drawing, when the person turned it on (Settings › Display, batch 26 d15, D0471; off by default).
  const gridOn = !!z.prefs.gridBackground?.schematic;
  const drawUnder = useCallback(
    (ctx: CanvasRenderingContext2D, v: View) => {
      if (gridOn) drawGridBackground(ctx, { x: v.ox, y: v.oy }, v.scale, v.scale, ctx.canvas.clientWidth || ctx.canvas.width, ctx.canvas.clientHeight || ctx.canvas.height, schematicGrid(ctx.canvas));
      if (!project || !scene || !pending.count) return;
      drawPendingUnder(ctx, v, { pending, scene, doc: project.sheets[scene.file], boxes, colors: diffColors, theme: z.theme, compare, hot });
    },
    [project, scene, pending, boxes, z.dark, z.theme, compare, hot, gridOn],
  );

  // Walkthrough: each step is marked where it is (its disc); the view stays as the person left it (Q0044, batch 38 b8).
  // Off screen: the edge marker; on another sheet: a line with Go to. Go to is the person's, and only then the view moves.
  const goStep = useRef(false);
  useEffect(() => {
    if (!step || !project) {
      setShowing((x) => (x?.step ? undefined : x));
      return;
    }
    const a = step.anchor;
    const label = step.title || `Step ${z.playing!.step + 1}`;
    const wanted = "path" in a && a.path ? a.path : undefined;
    if (wanted && wanted !== scene?.path) {
      setShowing((x) => (x?.step ? undefined : x));
      setElsewhere({ path: wanted, label, go: () => ((goStep.current = true), setPath(wanted)) });
      return;
    }
    if (!scene || !netlist) return;
    setElsewhere(undefined);
    setShowing({ anchor: a, label, path: scene.path, step: true });
    if (!goStep.current) return;
    goStep.current = false;
    const at = locate(a, scene, boxes, netlist.itemNets, project);
    if (at) {
      const c = centreOf(at);
      viewer.current?.focus(at.box ?? { min: c, max: c });
    }
  }, [z.playing, scene?.path]);

  useEffect(() => {
    if (cell === undefined) return;
    openWindows.set({ id: panelId, kind: "schematic", cell, ...(project ? { place: src.designs.find((d) => d.id === cell)?.label ?? project.name } : {}), ...(scene ? { sheet: z.sheetName(scene.path), path: scene.path } : {}), ...(viewOnly ? { viewOnly: true } : {}) });
  }, [panelId, cell, project?.name, scene?.path, src.designs, viewOnly]);

  const info = useMemo<Info | undefined>(() => {
    if (!project || !scene) return undefined;
    if (selection.length && selection.every((x) => x.kind === "pin")) return undefined; // the pin card (PinCard)
    if (selection.length > 1) {
      const doc = project.sheets[scene.file]!;
      const refs = selection.filter((x) => x.kind === "symbol").map((x) => doc.symbols.find((s) => s.uuid === x.id)?.annotations.find((a) => a.path === scene.path)?.reference ?? "?");
      const wires = selection.filter((x) => x.kind === "wire").length, labels = selection.filter((x) => x.kind === "label").length, pinsN = selection.filter((x) => x.kind === "pin").length;
      const count = (n: number, one: string, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
      const rest = selection.length - refs.length - wires - labels - pinsN;
      const what = [...count(refs.length, "part"), ...count(pinsN, "pin"), ...count(wires, "wire"), ...count(labels, "label"), ...count(rest, "other")].join(", ");
      return {
        kind: "other",
        title: `${selection.length} items selected (${what})`,
        fields: [],
        lines: [...(refs.length ? [refs.sort((a, b) => a.localeCompare(b, "en", { numeric: true })).join(", ")] : []), ...(wires ? [`${wires} wire${wires > 1 ? "s" : ""}`] : []), ...(labels ? [`${labels} label${labels > 1 ? "s" : ""}`] : [])],
        pins: [],
        ids: [],
      };
    }
    if (!selected) return undefined;
    const doc = project.sheets[scene.file]!;
    if (selected.kind === "symbol") {
      const s = doc.symbols.find((x) => x.uuid === selected.id);
      if (!s) return undefined;
      const ann = s.annotations.find((a) => a.path === scene.path);
      const ref = ann?.reference ?? s.fields["Reference"] ?? "?";
      const lib = doc.libSymbols[s.libId];
      const pins = (lib?.pins ?? []).filter((p) => p.unit === 0 || p.unit === (ann?.unit ?? s.unit));
      // Every unit of this part (e.g. both triodes of U1).
      const ids = new Set(Object.values(project.sheets).flatMap((d) => d.symbols.filter((x) => x.annotations.some((a) => a.reference === ref)).map((x) => x.uuid)));
      return {
        kind: "symbol",
        title: ref,
        fields: [...Object.entries(s.fields).filter(([k]) => k !== "Reference"), ["Library", s.libId]] as [string, string][],
        // A symbol with a schematic behind it (D0166).
        lines: s.fields["Zhinu_Schematic"] ? [`schematic ${s.fields["Zhinu_Schematic"]} behind it · double-click to open`] : [],
        pins: pins.map((p) => ({ pin: p.number, name: p.name, net: z.netOfPin.get(`${ref}.${p.number}`) ?? "" })).sort((a, b) => a.pin.localeCompare(b.pin, undefined, { numeric: true })),
        ids: [...ids],
      };
    }
    // A bus (or bus label): the member nets it carries, each with its pins (D0089).
    const members = netlist?.busNets.get(`${scene.path}|${selected.id}`);
    if (selected.kind === "bus" || (selected.kind === "label" && members)) {
      const l = doc.labels.find((x) => x.uuid === selected.id);
      const nets = (members ?? []).filter(Boolean);
      return {
        kind: "net",
        title: l?.text ?? "bus",
        fields: [],
        lines: [nets.length ? `bus · ${nets.length} members` : "bus · no bus label yet (L, e.g. D[0..7]), so it carries nothing"],
        pins: nets.flatMap((n) => (netlist?.nets.find((x) => x.name === n)?.nodes ?? []).map((x) => ({ pin: `${x.ref}.${x.pin}`, name: x.pinName ?? "", net: n }))),
        ids: [],
      };
    }
    if (selected.kind === "label" || selected.kind === "wire") {
      const net = netlist?.itemNets.get(`${scene.path}|${selected.id}`);
      const l = selected.kind === "label" ? doc.labels.find((x) => x.uuid === selected.id) : undefined;
      const nodes = net ? (netlist?.nets.find((n) => n.name === net)?.nodes ?? []) : [];
      return {
        kind: "net",
        title: net ?? l?.text ?? "wire",
        fields: [],
        lines: [l ? `${l.kind} label` : "wire", ...(nodes.length ? [`${nodes.length} pins`] : [])],
        pins: nodes.map((x) => ({ pin: `${x.ref}.${x.pin}`, name: x.pinName ?? "", net: net ?? "" })),
        ids: [],
        ...(net ? { net } : {}),
      };
    }
    if (selected.kind === "sheet") {
      const s = doc.sheets.find((x) => x.uuid === selected.id);
      return s ? { kind: "sheet", title: s.name, fields: [], lines: [`file ${s.file}`, "double-click to open"], pins: [], ids: [] } : undefined;
    }
    return { kind: "other", title: selected.kind, fields: [], lines: [], pins: [], ids: [] };
  }, [project, scene, selected, selection, z.netOfPin, netlist]);
  /** The selected pins' cards, when only pins are selected (D0385). */
  const pinCards = useMemo<PinInfo[]>(() => {
    if (!project || !scene || !selection.length || !selection.every((x) => x.kind === "pin")) return [];
    return selection.flatMap((x) => pinInfo(project, netlist, scene.file, scene.path, x.id) ?? []);
  }, [project, scene, selection, netlist]);

  useEffect(() => {
    views.mount(panelId);
    return () => views.unmount(panelId);
  }, [panelId]);
  useEffect(() => {
    if (scene) views.setPath(panelId, scene.path);
  }, [panelId, scene?.path]);

  // ---------- Selecting several things (lasso / box) ----------
  const selectedIds = useMemo(() => new Set(selection.map((x) => x.id)), [selection]);
  const selectArea = useCallback(
    (a: AreaSelect) => {
      const inside = (p: { x: number; y: number }) => {
        // Ray casting
        let c = false;
        for (let i = 0, j = a.poly.length - 1; i < a.poly.length; j = i++) {
          const pi = a.poly[i]!, pj = a.poly[j]!;
          if (pi.y > p.y !== pj.y > p.y && p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y) + pi.x) c = !c;
        }
        return c;
      };
      const xs = a.poly.map((p) => p.x), ys = a.poly.map((p) => p.y);
      const area = { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } };
      const hits: { id: string; kind: string }[] = [];
      for (const [id, b] of boxes) {
        if (!["symbol", "wire", "label", "bus", "busEntry", "sheet"].includes(b.kind)) continue;
        const corners = [b.min, { x: b.max.x, y: b.min.y }, b.max, { x: b.min.x, y: b.max.y }];
        // Box dragged right-to-left: anything it touches (KiCad); otherwise fully inside.
        const take = a.greedy ? b.max.x >= area.min.x && b.min.x <= area.max.x && b.max.y >= area.min.y && b.min.y <= area.max.y : corners.every(inside);
        if (take) hits.push({ id, kind: b.kind });
      }
      // KiCad 9.0.8 sch_selection_tool.cpp SCH_SELECTION_TOOL::selectMultiple: a plain drag replaces the selection,
      // Shift adds, Ctrl+Shift takes away, Ctrl toggles each (D0329).
      setSelection((s) => {
        if (a.remove) return s.filter((x) => !hits.some((h) => h.id === x.id));
        if (a.toggle) return [...s.filter((x) => !hits.some((h) => h.id === x.id)), ...hits.filter((h) => !s.some((x) => x.id === h.id))];
        return a.add ? [...s, ...hits.filter((h) => !s.some((x) => x.id === h.id))] : hits;
      });
      setOpen(new Set(settings.defaultSections));
      // Once, for people used to left-drag panning (D0329).
      try {
        if (!localStorage.getItem("zhinu-hint-box-select")) {
          localStorage.setItem("zhinu-hint-box-select", "1");
          window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "Left-drag selects now (right to left: whatever it touches). Pan with the middle or right button, Space+drag, or Shift+wheel." }));
        }
      } catch {
        /* no storage: no hint */
      }
    },
    [boxes, settings.defaultSections],
  );

  // Speaking meanwhile (Q0530): what a box or a lasso chose is said by these names.
  useEffect(() => {
    if (!talkInk.active || !scene || !project) return;
    const doc = project.sheets[scene.file];
    talkPoints.selected([...new Set(selection.flatMap((x) => {
      if (x.kind === "symbol") return doc?.symbols.find((y) => y.uuid === x.id)?.annotations.find((a) => a.path === scene.path)?.reference ?? [];
      const net = x.kind === "wire" || x.kind === "label" ? netlist?.itemNets.get(`${scene.path}|${x.id}`) : undefined;
      return net ? [`net ${net}`] : [];
    }))]);
  }, [selection]);

  // The chat's /why follows the selection of the view in front (D0086, D0137): one part, or the net of one wire or label.
  useEffect(() => {
    if (!primary || !scene) return;
    if (selection.length !== 1) {
      if (selection.length > 1 || inspected.get()?.type !== "group") inspected.set(undefined);
      return;
    }
    const x = selection[0]!;
    if (x.kind === "symbol") {
      const cur = inspected.get();
      if (cur?.type !== "symbol" || cur.id !== x.id) inspected.set({ type: "symbol", id: x.id });
    } else if (x.kind === "pin") {
      const k = parsePinKey(x.id), cur = inspected.get();
      if (k && (cur?.type !== "pin" || cur.id !== k.id || cur.pin !== k.pin)) inspected.set({ type: "pin", ...k });
    } else if (x.kind === "wire" || x.kind === "label") {
      const net = netlist?.itemNets.get(`${scene.path}|${x.id}`);
      const cur = inspected.get();
      if (net && (cur?.type !== "net" || cur.name !== net)) inspected.set({ type: "net", name: net });
    } else inspected.set(undefined);
  }, [selection, primary, scene?.path, netlist]);

  /** What this schematic last sent as the shared selection, and when a different one was last heard. */
  const sentAnchors = useRef<string | undefined>(undefined);
  const heardAt = useRef(0);
  // Tell the session what's selected, so the person's agent can resolve "these" (get_selection).
  useEffect(() => {
    if (!primary || !src.client || !scene) return;
    const changed = Date.now();
    const t = setTimeout(() => {
      // Picked somewhere else since (a table row, the board) while this waited: that pick is newer, so this one
      // isn't sent over it (batch 17 item 7: R2 clicked on a card, then R3's row at once, came back as R2).
      if (heardAt.current > changed) return;
      const focus = selection.map((x): Anchor => (x.kind === "pin" ? { type: "pin", ...parsePinKey(x.id)!, path: scene.path } : x.kind === "symbol" ? { type: "symbol" as const, id: x.id, path: scene.path } : x.kind === "label" ? { type: "label" as const, id: x.id, path: scene.path } : { type: "wire" as const, id: x.id, path: scene.path }));
      void src.client?.call("presence.set", { focus }).catch(() => undefined);
      // Shared selection with the board (D0067): parts as parts, wires and labels as their nets. Not echoed back when it came from the board.
      const ids = JSON.stringify(selection.map((x) => x.id));
      if (fromBoard.current === ids) return;
      if (isPinPick(selection.map((x) => x.id))) return;
      fromBoard.current = undefined;
      if (!project || !netlist) return;
      const anchors: Anchor[] = selection.flatMap((x): Anchor[] => {
        if (x.kind === "symbol") return [{ type: "symbol", id: x.id, path: scene.path }];
        const k = x.kind === "pin" ? parsePinKey(x.id) : undefined;
        if (k) return [{ type: "pin", ...k, path: scene.path }];
        const net = netlist.itemNets.get(`${scene.path}|${x.id}`);
        return net ? [{ type: "net", name: net }] : [];
      });
      sentAnchors.current = JSON.stringify(anchors);
      void schematicSelection(src.client!, project, anchors).catch(() => undefined);
    }, 300);
    return () => clearTimeout(t);
  }, [selection, primary, src.client, scene?.path]);
  // Picked on the board: select those parts here, tint the pins and nets.
  /** The selection the board set (ids), so it isn't sent back as a schematic selection. */
  const fromBoard = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!primary || !src.client) return;
    return src.client.on("selection", (sel) => {
      if (JSON.stringify(sel?.anchors ?? []) !== sentAnchors.current) heardAt.current = Date.now();
      if (sel?.origin !== "board") return setBoardPicked([]);
      const next = sel.anchors.flatMap((a) => (a.type === "symbol" && (!a.path || a.path === scene?.path) ? [{ id: a.id, kind: "symbol" }] : []));
      fromBoard.current = JSON.stringify(next.map((x) => x.id));
      setBoardPicked(sel.anchors.filter((a) => a.type !== "symbol"));
      setSelection(next);
    });
  }, [primary, src.client, scene?.path]);

  // The other people on this cell (D0524).
  const pointerOut = usePointerOut(src.client, src.people.length > 0);
  const findSelected = useCallback(
    (p: PersonHere) => (project && scene && netlist ? (p.selection?.anchors ?? []).flatMap((a) => locate(a, scene, boxes, netlist.itemNets, project) ?? []) : []),
    [project, scene, boxes, netlist],
  );

  // ---------- Editing (Phase 2) ----------
  const [chooser, setChooser] = useState(false);
  /** A name being asked for: a label to place, a new sub-sheet, or a pin on one. */
  const [askLabel, setAskLabel] = useState<{ req: { kind: "label"; labelKind: LabelKind } | NameRequest; text: string }>();
  const [editValueKey, setEditValueKey] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  // What Zhinü points at here, and where on the page (D0147): the companion, if on, goes and stands by it.
  // Only an event: the overlays themselves are drawn as always.
  const pointSource = useRef(`schematic:${Math.random().toString(36).slice(2)}`);
  /** Everything drawn, texts too (sheet mm), for her standing spots. */
  const drawnBoxes = useMemo(() => (scene && z.has("companion") ? clearingBoxes(scene) : []), [scene, z.features]);
  useEffect(() => {
    const canvas = root.current?.querySelector<HTMLCanvasElement>("canvas.viewer");
    const id = pointSource.current;
    if (!z.has("companion")) return; // nobody listens
    if (!canvas || !view || !project || !scene || !netlist) return void signalPointing({ source: id, items: [] });
    const c = canvas.getBoundingClientRect();
    const loc = (a: Anchor) => locate(a, scene, boxes, netlist.itemNets, project);
    const rectOf = (l: ReturnType<typeof loc>) => {
      const b = l?.box ?? (l?.points[0] ? { min: l.points[0], max: l.points[0] } : undefined);
      if (!b) return undefined;
      const x0 = c.left + b.min.x * view.scale + view.ox, y0 = c.top + b.min.y * view.scale + view.oy;
      const x1 = c.left + b.max.x * view.scale + view.ox, y1 = c.top + b.max.y * view.scale + view.oy;
      // Off screen: not somewhere she can stand.
      if (x1 < c.left || y1 < c.top || x0 > c.right || y0 > c.bottom) return undefined;
      const w = Math.max(12, x1 - x0), h = Math.max(12, y1 - y0);
      return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
    };
    // Where she can stand beside a thing without covering the drawing: her body (44×50 above her feet)
    // clear of every part, wire and label, inside this view; the nearest of a few spots around it.
    const drawn = drawnBoxes.map((b) => ({ x0: c.left + b.min.x * view.scale + view.ox - 6, y0: c.top + b.min.y * view.scale + view.oy - 6, x1: c.left + b.max.x * view.scale + view.ox + 6, y1: c.top + b.max.y * view.scale + view.oy + 6 }));
    const free = (x: number, y: number) => x - 22 >= c.left && x + 22 <= c.right && y - 50 >= c.top && y <= c.bottom && !drawn.some((d) => x + 22 > d.x0 && x - 22 < d.x1 && y > d.y0 && y - 50 < d.y1);
    const standOf = (r: { x: number; y: number; w: number; h: number }) => {
      for (const d of [10, 30, 60, 100]) {
        const spots = [[r.x + r.w + d + 22, r.y + r.h / 2 + 25], [r.x - d - 22, r.y + r.h / 2 + 25], [r.x + r.w / 2, r.y + r.h + d + 50], [r.x + r.w / 2, r.y - d]] as const;
        const s = spots.find(([x, y]) => free(x, y));
        if (s) return { x: Math.round(s[0]), y: Math.round(s[1]) };
      }
      return undefined;
    };
    const items: { key: string; rect: { x: number; y: number; w: number; h: number }; stand?: { x: number; y: number }; sticky?: boolean }[] = [];
    const push = (it: (typeof items)[number]) => {
      const st = standOf(it.rect);
      items.push(st ? { ...it, stand: st } : it);
    };
    if (step && walkthrough && primary) {
      const r = rectOf(loc(step.anchor));
      if (r) push({ key: `walk:${walkthrough.uuid}:${z.playing!.step}`, rect: r, sticky: true });
    }
    for (const o of Object.values(project.overlays) as Overlay[]) {
      if (!["highlight", "step", "probe", "arrow", "callout"].includes(o.kind)) continue;
      const r = rectOf(loc(o.anchor));
      if (r) push({ key: o.uuid, rect: r });
    }
    // "Show on schematic" (D0086): all of it, as one place.
    const shown = kHighlight.map((m) => rectOf(loc(m))).filter((r) => !!r);
    if (shown.length) {
      const x0 = Math.min(...shown.map((r) => r.x)), y0 = Math.min(...shown.map((r) => r.y));
      const x1 = Math.max(...shown.map((r) => r.x + r.w)), y1 = Math.max(...shown.map((r) => r.y + r.h));
      push({ key: `show:${JSON.stringify(kHighlight)}`, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
    }
    signalPointing({ source: id, doc: canvas.ownerDocument, items });
  }, [view, project?.overlays, scene, netlist, boxes, drawnBoxes, step, walkthrough, primary, kHighlight, z.features]);
  useEffect(() => () => signalPointing({ source: pointSource.current, items: [] }), []);
  const editValue = () => {
    if (selected?.kind !== "symbol") return;
    setOpen((o) => new Set([...o, "fields"]));
    setEditValueKey((k) => k + 1);
  };
  const editor = useEditor({
    ...(project ? { project } : {}),
    ...(scene ? { scene } : {}),
    ...(netlist ? { netlist } : {}),
    ...(src.client ? { client: src.client } : {}),
    // Live session, or the engine running in this page (D0051).
    live: !!src.client,
    viewOnly,
    shared: src.people.length > 0,
    ...(selected ? { selected } : {}),
    selection,
    boxOf: (id) => boxes.get(id),
    select: (s) => select(s),
    toggle: ({ id, kind }) => setSelection((s) => (s.some((x) => x.id === id) ? s.filter((x) => x.id !== id) : [...s, { id, kind }])),
    theme: z.theme,
    ghostColor: z.dark ? "#ffd166" : "#e07a00",
    redraw: () => viewer.current?.redrawLive(),
    pxPerMm: view?.scale ?? 1,
    bounded: z.prefs.page === "bounded",
    notify: (text) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text })),
    editValue,
    choosePart: () => setChooser(true),
    askLabel: (labelKind) => setAskLabel({ req: { kind: "label", labelKind }, text: "" }),
    askName: (req) => {
      // Unfolding: offer the first member not broken out on this sheet yet.
      const doc = project && scene ? project.sheets[scene.file] : undefined;
      const text = req.kind === "busMember" ? (req.members.find((m) => !doc?.labels.some((l) => l.text === m)) ?? req.members[0] ?? "") : "";
      setAskLabel({ req, text });
    },
    leaveSheet: () => {
      const up = scene?.path.split("/").slice(0, -1).join("/");
      if (up && z.instances.some((i) => i.path === up)) setPath(up);
      else window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "This is the top sheet." }));
    },
    keymap: z.keymap,
    help: () => z.setHelpOpen(true),
    newDesign: () => z.askNewDesign(),
    exportKicad: () => z.exportKicad(),
    erc: () => z.toggleErc(),
    bom: () => z.downloadBom(),
    reimportKicad: () => z.reimportKicad(),
    interop: (w) => z.setInterop(w),
    review: () => runInChat("/review"),
    decideProposals: (d) => z.decideProposals(d),
    fit: () => viewer.current?.fit(),
    ink: () => drawMode.toggle(),
    find: openFind,
    explodeSheet: explodeHere,
    highlightNet: netLight.key,
  });
  useEffect(() => setIdle(editor.mode.kind === "select"), [editor.mode.kind]);
  // A symbol kept from a datasheet (D0135), or a library cell from the library view (D0216), follows the cursor here until a click places it.
  useEffect(() => {
    const on = (e: Event) => {
      if (phoneLayout()) return; // only the window on the page's cell, below
      const d = (e as CustomEvent<PlacePick>).detail;
      if (d?.symbol) editor.actions.startPlace(d.symbol, d.kicad, d.cell);
    };
    window.addEventListener("zhinu-place", on);
    return () => window.removeEventListener("zhinu-place", on);
  }, [editor.actions]);
  // On a phone App gives it to the one window that is seen, which takes it once its cell is there.
  const placeReady = !!project && !!scene && src.designId === cell;
  useEffect(() => {
    if (!placeReady || !panelId) return;
    const take = () => {
      const d = placePick.take(panelId);
      if (d) editor.actions.startPlace(d.symbol, d.kicad, d.cell);
    };
    take();
    return placePick.subscribe(take);
  }, [placeReady, panelId, editor.actions]);
  // Keys go to the schematic view the person last clicked in, from any window (app-keys.ts).
  const keysNow = useRef({ editor, chooser, askLabel, explodeForm, netLight });
  keysNow.current = { editor, chooser, askLabel, explodeForm, netLight };
  useEffect(() => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const onDown = (e: PointerEvent) => {
      if (el.contains(e.target as Node)) (views.activate(panelId), openWindows.focus(panelId));
    };
    const holdKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return undefined;
      const a = actionFor(z.keymap, comboOf(e));
      return a === "compareBefore" ? "before" : a === "compareAfter" ? "after" : undefined;
    };
    // Its keys come from the app's listener in every window (app-keys.ts), while it is the front view.
    // They read the newest render's editor through `keysNow` (batch 35 k6): this effect runs after the paint, so a
    // key pressed between the two (a mode just started from the command index, under load) went to the last
    // render's editor, and Esc didn't drop a wire it couldn't see yet. The effect still re-runs as before.
    const onKey = (e: KeyboardEvent) => {
      const { editor, chooser, askLabel, explodeForm } = keysNow.current;
      if (chooser || askLabel || explodeForm) return false;
      // Before / After are held, not pressed (D0162): shown while the key is down.
      const held = holdKey(e);
      if (held) {
        if (!pendingCount.current) return false;
        setCompare(held);
        return true;
      }
      if (actionFor(z.keymap, comboOf(e)) === "cancel" && keysNow.current.netLight.cancel()) return true;
      return editor.onKey(e);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (holdKey(e)) setCompare(undefined);
    };
    const onBlur = () => setCompare(undefined);
    // Voice commands ("rotate", "undo"…) arrive as zhinu-action events (D0036).
    const onAction = (e: Event) => {
      if (views.front() !== panelId) return;
      keysNow.current.editor.run((e as CustomEvent<EditAction>).detail);
    };
    win.addEventListener("pointerdown", onDown, true);
    views.setKeys(panelId, onKey);
    win.addEventListener("keyup", onKeyUp);
    win.addEventListener("blur", onBlur);
    window.addEventListener("zhinu-action", onAction);
    return () => {
      win.removeEventListener("pointerdown", onDown, true);
      views.setKeys(panelId, undefined);
      win.removeEventListener("keyup", onKeyUp);
      win.removeEventListener("blur", onBlur);
      window.removeEventListener("zhinu-action", onAction);
    };
  }, [editor, chooser, askLabel, explodeForm, panelId]);
  editorLive.current = editor.live;
  useEffect(() => {
    ghost.current = editor.drawGhost;
    setGhostKey((k) => k + 1);
  }, [editor.drawGhost]);
  /** The editor of the newest render, for menu items made earlier (right-click selects first, D0328). */
  const editorNow = useRef(editor);
  editorNow.current = editor;
  // Put a schematic behind the selected part (D0166): a command since n4 (Ben, 2026-12-12: the right-click keeps only
  // Open cell, for a part that has one), so it can still be done by hand without the agent.
  const behindPart = (() => {
    if (!primary || !editor.canEdit || selected?.kind !== "symbol" || !project || !scene) return undefined;
    const doc = project.sheets[scene.file];
    const sym = doc?.symbols.find((x) => x.uuid === selected.id);
    if (!sym || doc!.libSymbols[sym.libId]?.power !== "none" || (scene.sheetBoxes ?? []).some((b) => b.path === `${scene.path}/${sym.uuid}`)) return undefined;
    return { uuid: sym.uuid, ref: sym.annotations.find((x) => x.path === scene.path)?.reference ?? sym.fields["Reference"] ?? "X" };
  })();
  useEffect(() => {
    if (!behindPart) return;
    return registerCommands([{
      id: "schematic.schematicBehind",
      title: `Put a schematic behind ${behindPart.ref}…`,
      words: ["schematic behind", "sub-sheet", "hierarchy", "subcircuit", "make it a block"],
      where: "Schematic",
      run: () => {
        const r = root.current?.getBoundingClientRect();
        setSymMenu({ ...behindPart, file: `${behindPart.ref.replace(/[^\w.-]+/g, "_")}.kicad_sch`, x: (r?.left ?? 0) + 80, y: (r?.top ?? 0) + 80 });
      },
    }]);
  }, [behindPart?.uuid, behindPart?.ref]); // eslint-disable-line react-hooks/exhaustive-deps
  const keysOf = (a: EditAction) => z.keymap[a].map(showCombo).join("/") || "(no key)";
  // Notes and marks (D0170, D0171): a person removes one (×, right-click → Remove, Delete; undoable);
  // right-click on empty space has what the old Agents window had (clear, minimise, walkthroughs).
  const mayAnnotate = !!src.client && can(src.client, "annotate");
  const toast = (detail: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail }));
  // Sheet notes (Qixi Q0028, batch 34 c1): grab a note to drag it, double-click to edit it in place. Taken before the
  // viewer sees the press (capture), only on the drawing, only with the select tool, never in View only.
  const noteToScreen: ToScreen = (p) => ({ x: p.x * (view?.scale ?? 1) + (view?.ox ?? 0), y: p.y * (view?.scale ?? 1) + (view?.oy ?? 0) });
  const noteUnder = (e: { target: EventTarget; clientX: number; clientY: number }) => {
    if (!notesOn || !project || !scene || !view || viewOnly || !mayAnnotate || editor.mode.kind !== "select" || netLight.on) return undefined;
    const canvas = (e.target as Element).closest?.("canvas.viewer");
    if (!canvas) return undefined;
    const r = canvas.getBoundingClientRect();
    return noteAt(project, scene.file, { x: (e.clientX - r.left - view.ox) / view.scale, y: (e.clientY - r.top - view.oy) / view.scale });
  };
  const notePointerDown = (e: ReactPointerEvent) => {
    netLight.pressed(e.pointerType);
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !view) return;
    const n = e.pointerType === "touch" ? undefined : noteUnder(e); // a finger pans, also from a note (D0050)
    if (!n) return;
    e.stopPropagation();
    const start = { x: e.clientX, y: e.clientY }, k = view.scale;
    let d: { dx: number; dy: number } | undefined;
    const move = (ev: PointerEvent) => {
      if (!d && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      d = { dx: (ev.clientX - start.x) / k, dy: (ev.clientY - start.y) / k };
      setNoteDrag({ id: n.id, ...d });
    };
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      setNoteDrag(undefined);
      if (keep && d) void moveNote(src.client, n, d.dx, d.dy);
    };
    const up = () => end(true);
    // A pointer the browser takes back (a touch gesture) ends the drag without a move (batch 34 review, chain C #3).
    const cancel = () => end(false);
    const esc = (ev: KeyboardEvent) => ev.key === "Escape" && (ev.stopPropagation(), end(false));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  };
  const noteDoubleClick = (e: ReactMouseEvent) => {
    const n = noteUnder(e);
    if (!n) return;
    e.stopPropagation();
    editNote(n.id);
  };
  const removeOverlay = (uuid: string) =>
    void src.client?.call("dispatch", { commands: { type: "overlay.remove", args: { uuid } } as never, why: "removed a note" }).then(() => toast(`Removed. ${keysOf("undo")} brings it back.`), (e: Error) => toast(e.message));
  const clearOverlays = (args: { orphaned?: boolean }, what: string) =>
    void src.client?.call("dispatch", { commands: { type: "overlay.clear", args: { mine: false, ...args } } as never, why: what }).catch((e: Error) => toast(e.message));
  const sheetMenuItems = (): MenuItem[] => {
    if (!project) return [];
    const out: MenuItem[] = [];
    const walks = [...(guide ? [guide.walkthrough] : []), ...Object.values(project.walkthroughs)];
    for (const w of walks.slice(0, 6)) out.push({ label: `Play walkthrough ▸ ${w.title}`, run: () => z.setPlaying({ id: w.uuid, step: 0 }) });
    if (walks.length > 6) out.push({ label: `${walks.length - 6} more walkthroughs: /play in the chat`, run: () => runInChat("/play") });
    const ovs = Object.values(project.overlays) as Overlay[];
    if (ovs.some((o) => o.text)) {
      out.push({ label: "Minimise all notes", run: () => z.setBulk({ minimise: true, key: Date.now() }) });
      out.push({ label: "Show all notes", run: () => z.setBulk({ minimise: false, key: Date.now() }) });
    }
    if (mayAnnotate) {
      const orphans = ovs.filter((o) => isOrphaned(project, o)).length;
      if (orphans) out.push({ label: `Clear ${orphans} about deleted things`, run: () => clearOverlays({ orphaned: true }, "cleared notes about deleted things") });
      if (ovs.length) out.push({ label: `Clear all notes and marks (${ovs.length})…`, run: () => window.confirm(`Remove all ${ovs.length} notes, marks and drawings on this cell, anyone's? This can't be undone.`) && clearOverlays({}, "cleared all overlays") });
    }
    return out;
  };
  const chosen = selected?.kind === "symbol" && project ? Object.values(project.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === selected.id) : undefined;
  const recheck = chosen && partDoubt(project!, chosen, chosen.annotations.map((a) => a.reference).join(", ") || "This part");
  const editField = (name: string, value: string) => {
    if (selected?.kind !== "symbol" || !src.client) return;
    void src.client.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: selected.id, name, value } } }).catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })));
  };

  // An agent asks to show something (show_details, D0032): select it and open the sections it chose.
  // Showing never moves the view (Qixi Q0044, batch 38 b8; Ben: "i'd like my big picture view to stay where it is"): it's
  // selected and marked where it is; off screen, an edge marker with Go to; on another sheet, a line with Go to. Only the
  // person's own Find (`go`) and Go to move the view or change the sheet.
  const showAnchor = useRef<(a: Anchor, sections: InfoSection[], go?: boolean) => void>(undefined);
  /** Its page in the Knowledge wiki (Qixi Q0047): a part's or pin's part page, a net's (a wire or label: its net's). */
  const openWiki = useRef<(a: Anchor) => void>(undefined);
  openWiki.current = (a) => openKnowledgePage(cell || undefined, wikiPageOf(a, (x) => ("id" in x ? netlist?.itemNets.get(`${("path" in x && x.path) || scene?.path}|${x.id}`) : undefined)));
  /** Go to (Find, the person's Go to): zoom to this object once its sheet is drawn (it may open another sheet first). */
  const focusOn = useRef<string | undefined>(undefined);
  const focusRegion = useRef<{ min: { x: number; y: number }; max: { x: number; y: number } } | undefined>(undefined);
  const anchorLabel = (a: Anchor, path?: string): string => {
    if (!project) return "it";
    if (a.type === "net") return a.name;
    if (a.type === "region") return "the area";
    if (!("id" in a)) return "it";
    const id = a.id;
    for (const d of Object.values(project.sheets)) {
      const sym = d.symbols.find((x) => x.uuid === id);
      if (sym) {
        const ref = (path ? sym.annotations.find((n) => n.path === path) : undefined)?.reference ?? sym.annotations[0]?.reference ?? "the part";
        return a.type === "pin" ? `${ref}.${a.pin}` : ref;
      }
      const l = d.labels.find((x) => x.uuid === id);
      if (l) return l.text;
    }
    return a.type === "wire" ? "the wire" : "it";
  };
  showAnchor.current = (a, sections, go = false) => {
    if (!project || !netlist) return;
    setElsewhere(undefined);
    setShowing(undefined);
    /** Where it is, as the person last left the window: on this sheet (marked, maybe an edge marker) or on another one. */
    const at = (target: string | undefined, label: string) => {
      if (target && target !== scene?.path) setElsewhere({ path: target, label, go: () => showAnchor.current?.(a, sections, true) });
      else setShowing({ anchor: a, label, path: scene?.path ?? "" });
    };
    if (go) focusOn.current = a.type === "symbol" || a.type === "pin" || a.type === "label" || a.type === "wire" ? a.id : undefined;
    const path = "path" in a && a.path ? a.path : undefined;
    if (a.type === "symbol" || a.type === "pin") {
      const onSheet = (p: string) => Object.values(project.sheets).some((d) => d.symbols.some((x) => x.uuid === a.id && x.annotations.some((n) => n.path === p)));
      // On the sheet in front if it's there (a part used on several instances), else the first sheet it's on.
      const target = path ?? (scene && onSheet(scene.path) ? scene.path : z.instances.find((i) => onSheet(i.path))?.path);
      if (go) target && target !== scene?.path && setPath(target);
      else at(target, anchorLabel(a, target));
      // A pin selects the pin itself (its end and number marked, the pin card), not the whole part (batch 25 c17: Ben,
      // "when i tried searching a pin, for example C1.1, it highlighted the entire component, not the pin only").
      if (a.type === "pin") select({ id: pinKey(a.id, a.pin), kind: "pin" }, sections);
      else select({ id: a.id, kind: "symbol" }, sections);
    } else if (a.type === "label" || a.type === "wire") {
      const file = Object.entries(project.sheets).find(([, d]) => (a.type === "label" ? d.labels : d.wires).some((x) => x.uuid === a.id))?.[0];
      const target = path ?? (scene && scene.file === file ? scene.path : z.instances.find((i) => i.file === file)?.path);
      if (go) target && target !== scene?.path && setPath(target);
      else at(target, anchorLabel(a));
      select({ id: a.id, kind: a.type }, sections);
    } else if (a.type === "region") {
      // A block's parts (the block view, PLAN §5.8): the area they're in, outlined (zoomed to only on Go to).
      const box = { min: { x: Math.min(a.a.x, a.b.x), y: Math.min(a.a.y, a.b.y) }, max: { x: Math.max(a.a.x, a.b.x), y: Math.max(a.a.y, a.b.y) } };
      if (!go) return at(a.path, "the area");
      if (a.path !== scene?.path) (setPath(a.path), (focusRegion.current = box));
      else requestAnimationFrame(() => viewer.current?.focus(box));
    } else if (a.type === "net") {
      // Select one of the net's wires or labels, preferring the sheet on screen.
      const keys = [...netlist.itemNets].filter(([, n]) => n === a.name).map(([k]) => k.split("|"));
      const hit = keys.find(([p, , pin]) => p === scene?.path && pin === undefined) ?? keys.find(([, , pin]) => pin === undefined);
      if (!hit) return;
      if (go) {
        if (hit[0] !== scene?.path) setPath(hit[0]);
        focusOn.current = hit[1];
      } else at(hit[0], a.name);
      select({ id: hit[1]!, kind: "wire" }, sections);
    }
  };
  // The sheet changed: what was shown here (or elsewhere) is the person's to look for again.
  useEffect(() => {
    setShowing((x) => (x && x.path !== scene?.path ? undefined : x));
    setElsewhere((x) => (x && x.path === scene?.path ? undefined : x));
  }, [scene?.path]);
  // Selected something else (or nothing): the marker for an earlier show goes. A walkthrough step's stays with its step.
  useEffect(() => {
    setShowing((x) => {
      if (!x || x.step) return x;
      const a = x.anchor;
      const id = a.type === "pin" ? pinKey(a.id, a.pin) : a.type === "symbol" || a.type === "label" || a.type === "wire" ? a.id : undefined;
      if (a.type === "net" || a.type === "region") return selection.length ? x : undefined;
      return id && selection.some((s) => s.id === id) ? x : undefined;
    });
  }, [selection]);
  useEffect(() => {
    const r = focusRegion.current;
    if (r) {
      focusRegion.current = undefined;
      requestAnimationFrame(() => viewer.current?.focus(r));
      return;
    }
    const id = focusOn.current;
    const b = id ? boxes.get(id) : undefined;
    if (!b) return;
    focusOn.current = undefined;
    // After the viewer has fitted a newly opened sheet.
    requestAnimationFrame(() => viewer.current?.focus(b));
  }, [boxes, selection]);
  useEffect(() => {
    if (!primary || !src.client) return;
    return src.client.on("view", (v) => {
      showAnchor.current?.(v.anchor, v.sections);
      // What's known about it is its Knowledge wiki page (zhinu/v5, Qixi Q0047): the agent asked for it (show_details wiki).
      if (v.wiki) openWiki.current?.(v.anchor);
    });
  }, [primary, src.client]);
  // The review panel asks to show something (D0056).
  useEffect(() => {
    if (!primary) return;
    const on = (e: Event) => showAnchor.current?.((e as CustomEvent<Anchor>).detail, []);
    // Find's (the person asked to go there, Q0044): the one show that moves the view.
    const go = (e: Event) => showAnchor.current?.((e as CustomEvent<Anchor>).detail, [], true);
    window.addEventListener("zhinu-show", on);
    window.addEventListener("zhinu-go", go);
    return () => (window.removeEventListener("zhinu-show", on), window.removeEventListener("zhinu-go", go));
  }, [primary]);

  /** Open the file that stores an object, at the line with its uuid. */
  const showInSource = (where: "kicad" | "zhinu") => {
    if (!scene || !selected) return;
    const go = (id: string, needle: string, text: string) => {
      const i = text.split("\n").findIndex((l) => l.includes(needle));
      z.openFile(id, i >= 0 ? i : 0);
    };
    // KiCad's text comes from the session the first time (D0197).
    if (where === "kicad") return void z.src.loadSource(scene.file).then((t) => go(`kicad/${scene.file}`, `(uuid "${selected.id}")`, t ?? ""));
    const id = `zhinu/${z.sheetPaths[scene.file] ?? ""}`;
    go(id, `"uuid": "${selected.id}"`, z.fileText(id));
  };

  const sheetBlocks = scene ? sheetSketch(project?.sketches, scene.path) : undefined;
  const blocks = useSheetBlocks({ client: src.client, sketch: sheetBlocks, path: scene?.path ?? "", sheetName: scene ? z.sheetName(scene.path) : "", on: blocksOn, setOn: setBlocksOn, pxPerMm: view?.scale ?? 4 });
  const inkSpace = useMemo(() => (scene ? ({ type: "sheet", path: scene.path } as const) : undefined), [scene?.path]);
  const inkMapping: InkMapping | undefined = view && {
    toSpace: (cx, cy) => {
      const r = root.current?.querySelector("canvas.viewer")?.getBoundingClientRect();
      return { x: (cx - (r?.left ?? 0) - view.ox) / view.scale, y: (cy - (r?.top ?? 0) - view.oy) / view.scale };
    },
    toScreen: (p) => ({ x: p.x * view.scale + view.ox, y: p.y * view.scale + view.oy }),
    pxPerUnit: view.scale,
    key: view,
  };
  useDrawTarget(
    project && scene
      ? designTarget({
          id: `sheet:${panelId}`,
          el: () => root.current?.querySelector("main.main"),
          canvas: () => root.current?.querySelector<HTMLCanvasElement>("canvas.viewer"),
          space: inkSpace,
          mapping: inkMapping,
          name: z.sheetName(scene.path),
          describe: (overlays) => describeInk(project, overlays, netlist ?? { itemNets: new Map() }),
          // Blocks mode is retired (D0084): rectangles with text are the block diagram now. A sheet's old blocks sketch is still shown and cleared.
          shapes: can(src.client, "edit_design") && sheetBlocks ? { ...blocks, label: "" } : undefined,
        })
      : undefined,
  );

  const phone = usePhoneLayout(), undoable = useUndoable(src.client, phone && editor.canEdit, project);
  /** The window's white row: the cell + page pill (a search when clicked), find with pills (d7, d17; D0470). */
  const findTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const barProps: WindowBarProps = {
    panelId,
    kind: "schematic",
    cell,
    ...(scene && src.designId === cell ? { path: scene.path } : {}),
    onPick: (it: SearchItem) => {
      if (it.group === "all") addToWorkspace(it.cell);
      if (it.cell === cell && src.designId === cell) return void (it.path && setPath(it.path));
      pendingPath.current = it.path;
      win?.setCell(it.cell);
    },
    onShow: (a) => {
      // The window's find: the person asked to go there (Q0044), so the view goes.
      showAnchor.current?.(a, [], true);
      // The layout follows when it shows this cell (the front cell's board loads on demand, D0197).
      findTimers.current.forEach(clearTimeout);
      findTimers.current = [];
      if (project && src.client && (boardViewer.get().designId === src.designId || win?.main === src.designId)) showFindOnBoard(project, a, src.designId, src.client, findTimers.current);
    },
    // The dock makes the window active itself on a press inside it; calling setActive here as well re-rendered the row under
    // the pointer and the click was lost (the row is in the window since D0470, not in its tab).
    onActivate: () => (views.activate(panelId), openWindows.focus(panelId)),
    actions: win?.actions ?? [],
    searchFirst: win?.cell === "",
  };
  const viewOnlyChip = cell && setViewOnly && (
    <button type="button" className={`chip${viewOnly ? " on" : ""}`} aria-pressed={viewOnly} onClick={() => setViewOnly(!viewOnly)}
      title={viewOnly ? "View only: the editing tools are off in this window. Click to edit again" : "Take the editing tools off in this window (a guard against slips; other windows and the agent can still edit)"}>View only</button>
  );
  const notesChip = cell && project && <NotesLayerChip on={notesOn} set={setNotesOn} count={shownNotes(project).length} />;
  const netChip = cell && project && netLight.chip;
  const copyButton = ofPart && cell && src.client && can(src.client, "edit_design") && <button type="button" className="mini" onClick={() => void copyCircuit(z, cell)}>{said("Copy into my project")}</button>;
  const bar = <WindowBar {...barProps}>{copyButton}{viewOnlyChip}{netChip}{notesChip}</WindowBar>;
  const addToWorkspace = (id: string) => {
    const now = z.prefs.workspace?.cells ?? [];
    if (!now.includes(id)) z.setPrefs({ workspace: { cells: [...now, id] } });
  };

  if (win?.cell === "") return <div className="schematic">{bar}<div className="panel-empty win-empty">Type in the cell search to open a cell or one of its pages here: its name, initials and a number (pb1), or “page 2”.</div></div>;
  if (!project) return <div className="schematic">{bar}{src.mode === "offline" && !src.designId.startsWith(LOCAL_PREFIX) ? <NotConnected /> : <div className="panel-empty" data-ink-taps>{src.status ? said(src.status) : (src.mode === "live" && !src.designId ? <NoCell /> : "Loading…")}</div>}</div>;

  // On a phone the card of what's selected covers the lower third of the sheet: away while a tool is in hand (D0050).
  const hand = editor.mode.kind;
  const picking = hand === "select" || hand === "move" || hand === "field";
  const cardAway = narrowWindow() && !picking;
  // On a phone, in the menu behind the bar's second button (D0555).
  const shownCell = src.designs.find((d) => d.id === cell), cellNamed = shownCell ? cellName(shownCell).name : cell || undefined;
  const toolWord = hand === "wire" ? "Wire" : hand === "label" ? "Label" : hand === "place" ? "Add part" : "Select";
  const pickedRef = picking && info?.kind === "symbol" ? info.title : undefined;
  const drawTools = [
    { word: "Select", title: "Select", on: picking, run: editor.actions.cancel },
    { word: "Wire", title: "Draw wire", on: hand === "wire", run: editor.actions.wire },
    { word: "Label", title: "Name a net", on: hand === "label", run: () => setAskLabel({ req: { kind: "label", labelKind: "local" }, text: "" }) },
    { word: "Add part", title: "Add part", on: hand === "place", run: () => setChooser(true) },
  ];
  const turns = selected?.kind === "symbol" || selected?.kind === "label" || hand === "place";
  const pickedActions: PhoneAction[] = [
    ...(info?.kind === "symbol" ? [{ word: "Value", title: `${info.title}'s value and other fields`, run: editValue }] : []),
    ...(turns ? [{ word: "Rotate", title: "Rotate", run: editor.actions.rotate, again: true }, { word: "Mirror ↔", title: "Mirror horizontally", run: editor.actions.mirrorH, again: true }, { word: "Mirror ↕", title: "Mirror vertically", run: editor.actions.mirrorV, again: true }] : []),
    ...(selection.length ? [{ word: "Delete", title: "Delete", run: editor.actions.remove }] : []),
    ...(picking && selection.length ? [{ word: "Let go", title: "Pick nothing", run: () => select(undefined) }] : []),
  ];
  return (
    <div className="schematic" ref={root} data-path={scene?.path ?? ""} data-cell={cell} data-exploded={scene?.exploded?.map((e) => e.path).join(" ") ?? ""} data-inner-tint={[...new Set([...tint.keys()].filter((k) => k.startsWith("/")).map((k) => k.slice(0, k.indexOf("|"))))].join(" ")}>
      {phone && cell ? (
        <SchematicPhoneMenu
          panelId={panelId}
          cellId={cell}
          about={cellNamed}
          onActivate={barProps.onActivate!}
          tool={toolWord}
          picked={pickedRef}
          edit={editor.canEdit ? { tools: drawTools, picked: pickedActions, undoRedo: { canUndo: undoable.undo, canRedo: undoable.redo, undo: editor.actions.undo, redo: editor.actions.redo } } : undefined}
          cell={<CellPill {...barProps} />}
          viewOnly={<>{copyButton}{viewOnlyChip}</>}
          notes={notesChip}
          highlight={netChip}
          find={<FindField {...barProps} />}
          fit={() => viewer.current?.fit()}
        />
      ) : bar}
      {z.has("system") && <PhoneRows order={1}><SystemBar sv={sv} selectedNets={selectedNets} /></PhoneRows>}

      <main className="main" onPointerDownCapture={notePointerDown} onDoubleClickCapture={noteDoubleClick}>
        {!phone && editor.canEdit && (z.prefs.toolbar ?? touchScreen) && (
          <div className="edit-tools floating" role="toolbar" aria-label="Edit">
            <button className={picking ? "on" : ""} onClick={editor.actions.cancel} title="Select (Esc)">Select</button>
            <button className={editor.mode.kind === "wire" ? "on" : ""} onClick={editor.actions.wire} title="Draw wire (W)">Wire</button>
            <button className={editor.mode.kind === "label" ? "on" : ""} onClick={() => setAskLabel({ req: { kind: "label", labelKind: "local" }, text: "" })} title="Label (L; global: Ctrl+L)">Label</button>
            <button className={editor.mode.kind === "place" ? "on" : ""} onClick={() => setChooser(true)} title="Add part (A)">Add part</button>
            <span className="sep" />
            <button onClick={editor.actions.rotate} disabled={selected?.kind !== "symbol" && selected?.kind !== "label" && editor.mode.kind !== "place"} title="Rotate (R)">Rotate</button>
            <button onClick={editor.actions.mirrorH} disabled={selected?.kind !== "symbol" && selected?.kind !== "label" && editor.mode.kind !== "place"} title="Mirror horizontally (X)">Mirror ↔</button>
            <button onClick={editor.actions.mirrorV} disabled={selected?.kind !== "symbol" && selected?.kind !== "label" && editor.mode.kind !== "place"} title="Mirror vertically (Y)">Mirror ↕</button>
            <button onClick={editor.actions.remove} disabled={!selection.length} title="Delete (Del)">Delete</button>
            <span className="sep" />
            <button onClick={editor.actions.undo} title="Undo (Ctrl+Z)">Undo</button>
            <button onClick={editor.actions.redo} title="Redo (Ctrl+Y)">Redo</button>
            <span className="sep" />
            <button className={z.erc ? "on" : ""} onClick={() => z.toggleErc()} title={`Electrical check (${keysOf("erc")})`}>Check</button>
            <button onClick={() => z.exportKicad()} title={`Export to KiCad (${keysOf("exportKicad")})`}>Export to KiCad</button>
          </div>
        )}
        {blockMenu && root.current && (() => {
          const b = sv.blocks.find((x) => x.uuid === blockMenu.uuid);
          if (!b) return null;
          return createPortal(
            <div className="ctx-menu" data-palette={paletteAt(root.current)} role="menu" aria-label={`Block ${b.ref}`} style={{ left: blockMenu.x, top: blockMenu.y }}>
              <div className="menu-label">{b.ref} · {b.item}</div>
              <button role="menuitem" title={`Open ${b.ref}'s cell (Back returns here)`} onClick={() => (setBlockMenu(undefined), void openCell(z, b.uuid, sv.sn, netsToLight()))}>Open cell</button>
              {bundleParts && bundleParts.uuids.includes(b.uuid) && (viewOnly || !contactsLocal) && (() => {
                const sym = project?.sheets[scene?.file ?? ""]?.symbols.find((x) => x.uuid === b.uuid);
                const on = !!sym && isExpanded(sym);
                // In View only it says so: this window only, never saved (b14, D0513).
                return <button role="menuitem" title={viewOnly ? "In this window only: View only never changes the sheet" : "Saved on the sheet (one undo step)"} onClick={() => (setBlockMenu(undefined), setExpanded([b.uuid], !on))}>{on ? "Collapse contacts" : "Show contacts"}{viewOnly ? " (this window)" : ""}</button>;
              })()}
              {sv.stale.has(b.uuid) && !viewOnly && can(src.client, "edit_design") && (
                <button role="menuitem" onClick={() => (setBlockMenu(undefined), void src.client?.call("system.updateBlocks", { item: b.item }).then((r) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `Updated ${r.updated.join(", ") || "nothing"}` })), (e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message }))))}>Update part</button>
              )}
            </div>,
            root.current.ownerDocument.body,
          );
        })()}
        {symMenu && root.current && createPortal(
          <form
            className="ctx-menu"
            data-palette={paletteAt(root.current)}
            role="menu"
            aria-label={`Part ${symMenu.ref}`}
            style={{ left: symMenu.x, top: symMenu.y }}
            onSubmit={(e) => {
              e.preventDefault();
              const m = symMenu;
              setSymMenu(undefined);
              const file = m.file.trim().replace(/(\.kicad_sch)?$/, ".kicad_sch");
              void src.client?.call("dispatch", { commands: { type: "symbol.linkSchematic", args: { uuid: m.uuid, file } } as never }).then(
                () => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `${m.ref} has ${file} behind it: double-click it to open, right-click to explode.` })),
                (err: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: err.message })),
              );
            }}
          >
            <div className="menu-label">{symMenu.ref} · schematic behind it</div>
            <input aria-label="Sheet file" value={symMenu.file} onChange={(e) => setSymMenu({ ...symMenu, file: e.target.value })} autoFocus />
            <button type="submit" role="menuitem" title="Its pins join the pins of the same name inside (a new sheet gets one per pin)">Put schematic behind it</button>
          </form>,
          root.current.ownerDocument.body,
        )}
        {scene && (
          <Viewer
            ref={viewer}
            scene={scene}
            theme={z.theme}
            selected={selectedIds}
            selectShape={z.prefs.selectShape ?? "box"}
            page={z.prefs.page ?? "infinite"}
            {...(netLight.on ? {} : { onSelectArea: selectArea })}
            highlightColor={z.dark ? "#ffd166" : "#e07a00"}
            {...(src.people.length ? { onPointer: (at: { x: number; y: number } | undefined) => pointerOut(at && { view: "schematic", path: scene.path, x: at.x, y: at.y }) } : {})}
            tint={tint}
            drawUnder={drawUnder}
            {...(hiddenNow ? { hidden: hiddenNow } : {})}
            {...(netLight.tool(editor.tool) ? { tool: netLight.tool(editor.tool)! } : {})}
            onPick={(id0, kind0, mods, at) => {
              // Sheet notes (Q0028): a click on a note is taken by the note (double-click edits it, a drag moves it).
              // Only where a note can take the press (as noteUnder): in View only, or with another tool, a click goes through
              // to the part or wire under the note's text (batch 34 review, chain C #4).
              const pickedNote = notesOn && project && at && !viewOnly && mayAnnotate && editor.mode.kind === "select" && (kind0 === "note" || !id0) ? (kind0 === "note" && id0 ? shownNotes(project).find((x) => x.id === id0) : noteAt(project, scene.file, at)) : undefined;
              if (pickedNote) return;
              // A pin end or a pin's line picks the pin, not its part (batch 18 item 10, D0385; pin-marks.ts pinAt).
              // On a wire, only the pin's end square (where the wire ends on it) picks the pin; the rest of the wire is the wire.
              const pp = at && view && (kind0 === "symbol" || !id0) ? pinAt(pins, at, 4 / view.scale, { minLen: 10 / view.scale }) : at && view && kind0 === "wire" ? pinAt(pins, at, 2 / view.scale, { endsOnly: true }) : undefined;
              const id = pp ? pinKey(pp.id, pp.pin) : id0, kind = pp ? "pin" : kind0;
              // A wire, label or pin inside an exploded box (view-only, D0081): light up its whole net, here and in every box.
              const net = kind === "sheet" && at && !mods?.add && !mods?.toggle && netlist && view ? innerNetAt(scene, at, 4 / view.scale, netlist.itemNets) : undefined;
              setInnerNet(net);
              if (nav.get().focus) nav.set({ focus: undefined });
              if (net) return select(undefined);
              if (!id || !kind) return mods?.add || mods?.toggle ? undefined : select(undefined);
              if (mods?.toggle) return setSelection((s) => (s.some((x) => x.id === id) ? s.filter((x) => x.id !== id) : [...s, { id, kind }]));
              if (mods?.add) return setSelection((s) => (s.some((x) => x.id === id) ? s : [...s, { id, kind }]));
              select({ id, kind });
              // A block of a diagram that is only looked at leads to what it stands for in the datasheet (Qixi Q0596).
              const shows = viewOnly && (pp || kind === "symbol") ? showsTarget(project?.sheets[scene.file]?.symbols.find((s) => s.uuid === (pp?.id ?? id))?.fields[SHOWS_FIELD]) : undefined;
              if (shows) openKnowledge(shows);
            }}
            onOpen={(id, kind, at) => {
              // Double-click a block of a system: open its cell (D0120, D0513).
              if (kind === "symbol" && sv.blocks.some((b) => b.uuid === id)) return void openCell(z, id, sv.sn, netsToLight());
              // A symbol with a schematic behind it (D0166): descend like a sheet box.
              if (kind === "symbol" && (scene.sheetBoxes ?? []).some((b) => b.path === `${scene.path}/${id}`)) return setPath(`${scene.path}/${id}`);
              if (kind !== "sheet") return;
              // Inside exploded sub-sheets (read-only), double-click opens the innermost one under the pointer, to edit it (D0081).
              const inside = (scene.exploded ?? []).filter((e) => at.x >= e.box.min.x && at.x <= e.box.max.x && at.y >= e.box.min.y && at.y <= e.box.max.y);
              const deepest = inside.sort((a, b) => b.level - a.level)[0];
              setPath(deepest?.path ?? `${scene.path}/${id}`);
            }}
            onContextMenu={(at, client) => {
              const blk = sv.blocks.find((b) => {
                const bx = boxes.get(b.uuid);
                return bx && at.x >= bx.min.x && at.x <= bx.max.x && at.y >= bx.min.y && at.y <= bx.max.y;
              });
              if (blk) return setBlockMenu({ uuid: blk.uuid, x: client.x, y: client.y });
              // Right-click a sub-sheet box (on this sheet or inside an exploded one): Explode / Collapse (D0187).
              // A part with a schematic behind it (D0166) is a part here: its menu offers Open cell and Explode… (n4).
              const b = sheetBoxAt(at);
              const partBox = b && (project?.sheets[scene.file]?.symbols ?? []).some((x) => `${scene.path}/${x.uuid}` === b.path);
              if (b && !partBox) return openExplodeForm(b, client);
              // The part, pin or net right-clicked (batch 35 n4, D0518): Ask (the menu's first entries) · Mark ▸ · only what
              // applies there. Ben, 2026-12-12: "when right click on schematic component, pin, net a lot of these feel
              // unneccesary". Move / Drag / Rotate / Mirror left the menu: the keys (R, X, Y, drag, Ctrl+drag) and the key strip teach them.
              const doc = project?.sheets[scene.file];
              const refs = project ? askTargetsAt(at, { project, scene, boxes, netlist, items: overlayItems, slack: 6 / (view?.scale ?? 4) }) : [];
              const items: MenuItem[] = [];
              // Mark ▸ (batch 35 n3, D0518): the part, pin or net right-clicked, with Find's markers; the person's, not saved.
              const thing = refs.find((r) => r.kind === "part" || r.kind === "pin" || r.kind === "net");
              const markable = thing?.anchor && project && cell ? markTarget(project, thing.anchor) : undefined;
              if (markable) items.push(markMenu(cell, markable));
              const ed = () => editorNow.current;
              const editable = editor.canEdit && !!doc;
              const anchor = thing?.anchor;
              // Part: Open cell (only with a schematic behind it, D0166) · Units with rework… (only when a unit has any; added
              // when the server answers) · Delete.
              const part = thing?.kind === "part" && anchor?.type === "symbol" ? doc?.symbols.find((x) => x.uuid === anchor.id && doc.libSymbols[x.libId]?.power === "none") : undefined;
              const reworkOn = part && units && project && netlist ? reworkTargetAt(at, scene, boxes, project, netlist.itemNets) : undefined;
              if (part) {
                const inner = `${scene.path}/${part.uuid}`;
                if ((scene.sheetBoxes ?? []).some((x) => x.path === inner)) items.push({ label: "Open cell", run: () => setPath(inner) });
                if (b && partBox && b.path === inner) items.push({ label: "Explode…", run: () => openExplodeForm(b, client) });
                if (editable) {
                  const inSel = selection.some((x) => x.id === part.uuid);
                  if (!inSel) setSelection([{ id: part.uuid, kind: "symbol" }]);
                  const n = inSel ? selection.length : 1;
                  // Which of its texts show (D0600): the one line for doing by hand what the chat does for many parts at once.
                  const ids = inSel ? selection.filter((x) => x.kind === "symbol").map((x) => x.id) : [part.uuid];
                  items.push({
                    label: "Texts",
                    run: () => undefined,
                    items: showable(part).map((name) => ({
                      label: `${isShown(part, name) ? "✓ " : ""}${name}`,
                      run: () => void src.client?.call("dispatch", { commands: { type: "symbol.showTexts", args: { uuids: ids, show: { [name]: !isShown(part, name) } } } }).catch((e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message }))),
                    })),
                  });
                  items.push({ label: `Delete${n > 1 ? ` ${n} items` : ""}`, run: () => ed().actions.remove() });
                }
              }
              // Pin: No connect, only on a pin nothing else joins (or Remove no connect where its flag is).
              const pinHit = thing?.kind === "pin" && anchor?.type === "pin" && editable ? pins.find((q) => q.id === anchor.id && q.pin === anchor.pin) : undefined;
              if (pinHit && doc && pinHit.type !== "no_connect") {
                const flagged = doc.noConnects.some((q) => Math.abs(q.x - pinHit.end.x) < 0.01 && Math.abs(q.y - pinHit.end.y) < 0.01);
                const net = netlist?.itemNets.get(`${scene.path}|${pinHit.id}|${pinHit.pin}`);
                const alone = !net || (netlist?.nets.find((x) => x.name === net)?.nodes.length ?? 0) <= 1;
                if (flagged) items.push({ label: "Remove no connect", run: () => ed().actions.noConnectAt(pinHit.end) });
                else if (alone) items.push({ label: "No connect", run: () => ed().actions.noConnectAt(pinHit.end) });
              }
              // Net: Name this net… (only while it has KiCad's automatic name, D0502) · Show in Netlist (n2's window, at this net).
              if (thing?.kind === "net") {
                const net = thing.id;
                if (editable && isAutoNetName(net.split("/").pop() ?? net)) items.push({ label: "Name this net…", run: () => setAskLabel({ req: { kind: "netName", at, net }, text: "" }) });
                items.push({ label: "Show in Netlist", run: () => (focusNetlistNet(net), openTab({ tab: "table", table: "nets" })) });
              }
              // A bundle line (D0508): the card's actions (b14, D0513), named by its ends.
              const slack = 4 / (view?.scale ?? 4);
              const line = [...boxes].find(([id, b]) => (b.kind === "wire" || b.kind === "bus") && bundleByWire.has(id) && at.x >= b.min.x - slack && at.x <= b.max.x + slack && at.y >= b.min.y - slack && at.y <= b.max.y + slack);
              const lineMark = line ? bundleByWire.get(line[0]) : undefined;
              if (lineMark) {
                const ends = lineMark.ends.map((e) => `${e.ref}.${e.pin}`).join(" ↔ ");
                items.push(...lineActions(lineMark).map((a) => ({ label: `${a.label}: ${ends}`, run: a.run })));
              }
              if (reworkOn && src.client) {
                const asked = { x: client.x, y: client.y };
                const entry: MenuItem = { label: "Units with rework…", run: () => setReworkAsk({ target: reworkOn, ...asked }) };
                void src.client.call("units.withRework", { target: reworkOn }).then((r) => {
                  if (!(r as { units?: unknown[] }).units?.length) return;
                  setAskMenu((m) => {
                    // Only into this menu (fix C): `items` is this right-click's own list, so a late answer never lands in a
                    // menu opened since at the same spot on another part.
                    if (!m || m.items !== items || m.items.some((x) => x.label === entry.label)) return m;
                    const del = m.items.findIndex((x) => x.label.startsWith(t("Delete")));
                    const next = [...m.items];
                    next.splice(del < 0 ? next.length : del, 0, entry);
                    return { ...m, items: next };
                  });
                }, () => undefined);
              }
              // A note or mark under the pointer: Remove it (D0170).
              const mark = refs[0] && project?.overlays[refs[0].id] ? refs[0] : undefined;
              if (mark && mayAnnotate) items.push({ label: mark.kind.includes("note") ? "Remove note" : "Remove", run: () => removeOverlay(mark.id) });
              // Sheet notes (Q0028): a note → Edit (in place), Hide from the sheet, Back to ink, Remove; Draw ink → Make it a sheet note.
              // Not in View only: there notes stay as they are, like the rest of the sheet.
              const sheetNote = notesOn && project ? noteAt(project, scene.file, at) : undefined;
              if (sheetNote && mayAnnotate && !viewOnly) {
                items.push(
                  { label: "Edit", run: () => editNote(sheetNote.id) },
                  { label: "Hide from the sheet", run: () => void src.client?.call("dispatch", { commands: { type: "note.place", args: { id: sheetNote.id, place: null } } as never }).then(() => toast("Hidden: it stays in the knowledge."), (e: Error) => toast(e.message)) },
                );
                if (sheetNote.kind === "note" && sheetNote.holder === "node") items.push({ label: "Back to ink", run: () => noteToInk(src.client, sheetNote) }, { label: "Remove", run: () => removeNote(src.client, sheetNote) });
              }
              const inkMark = mark && project?.overlays[mark.id]?.kind === "ink" && project.overlays[mark.id]!.ink?.space.type === "sheet" ? project.overlays[mark.id]! : undefined;
              if (inkMark && mayAnnotate && !viewOnly) items.push({ label: "Make it a sheet note", run: () => makeInkKnowledge(src.client, inkMark) });
              // Empty space: notes, marks and walkthroughs (D0171, the old Agents window's actions).
              if (!refs.length && !items.length) items.push(...sheetMenuItems());
              if (refs.length || items.length) setAskMenu({ x: client.x, y: client.y, refs, items });
            }}
            drawExtra={drawExtra}
            {...(editor.live ? { live: editor.live } : {})}
            onViewChange={setView}
            onHover={(id, kind, at, name) => {
              netLight.hover(at.x || at.y ? at : undefined); // (0, 0): it has left
              setHoverPart(kind === "symbol" ? id : undefined);
              // A bundle line (D0508): its contacts, its interconnect rows, Show contacts.
              onBundleLine.current = id && (kind === "wire" || kind === "bus") && bundleByWire.has(id) ? id : undefined;
              if (id && (kind === "wire" || kind === "bus") && bundleByWire.has(id)) {
                keepBundleCard();
                setBundleHover((h) => (h?.wire === id || h?.pinned ? h : { wire: id, ...at }));
              } else if (bundleHover && !bundleHover.pinned) leaveBundleLine();
              // Too small to read at this zoom (D0149): its name next to the pointer.
              setLodTip((t) => (name ? (t?.name === name && Math.abs(t.x - at.x) < 2 && Math.abs(t.y - at.y) < 2 ? t : { name, ...at }) : undefined));
              // Hovering a wire or label of a simulated net: its value and a mini waveform (PLAN §5.11).
              const net = id && netlist && project?.simulation && (kind === "wire" || kind === "label") ? netlist.itemNets.get(`${scene.path}|${id}`) : undefined;
              const next = net && simForNet(project!, net, simHash) ? { net, ...at } : undefined;
              setSimHover((h) => (h?.net === next?.net && (!next || (Math.abs(h!.x - next.x) < 2 && Math.abs(h!.y - next.y) < 2)) ? h : next));
            }}
          />
        )}
        {scene && view && src.people.length > 0 && <PeopleLayer client={src.client} people={src.people} view={view} path={scene.path} find={findSelected} />}
        {/* Showing never moves the view (Q0044): what's shown off screen gets a marker at the edge; on another sheet, a line. */}
        {showing && scene && netlist && project && view && (
          <EdgeMarker
            host={root.current?.querySelector("canvas.viewer")?.parentElement}
            // Clear of the window's own cards (the info card, a walkthrough's, dialogs) and the edit tools (fixABV).
            avoid=".panel, [role=dialog], .edit-tools, .ask, .proposal-bar, .proposal-pending, .stale-line, .elsewhere-line"
            area={() => {
              const cv = root.current?.querySelector<HTMLCanvasElement>("canvas.viewer");
              const host = cv?.parentElement;
              if (!cv || !host) return undefined;
              const c = cv.getBoundingClientRect(), h = host.getBoundingClientRect();
              return { x: c.left - h.left, y: c.top - h.top, w: c.width, h: c.height };
            }}
            where={() => {
              const at = locate(showing.anchor, scene, boxes, netlist.itemNets, project);
              if (!at) return undefined;
              const pts = [...at.points, ...at.segments.flat(), ...(at.box ? [at.box.min, at.box.max] : [])];
              return pts.map((p) => ({ x: p.x * view.scale + view.ox, y: p.y * view.scale + view.oy }));
            }}
            label={showing.label}
            onGo={() => {
              const at = locate(showing.anchor, scene, boxes, netlist.itemNets, project);
              if (!at) return;
              const c = centreOf(at);
              viewer.current?.focus(at.box ?? { min: c, max: c });
            }}
            onClose={() => setShowing(undefined)}
          />
        )}
        {example && !elsewhere && !netLight.on && <CellExampleNews />}
        {!elsewhere && netLight.line}
        {elsewhere && <ElsewhereLine label={elsewhere.label} where={`sheet ${z.sheetName(elsewhere.path)}`} onGo={() => (elsewhere.go(), setElsewhere(undefined))} onClose={() => setElsewhere(undefined)} />}
        {units && ab.serial && <AsBuiltLegend placed={new Set(placedAb.map((x) => x.mark.id))} />}
        {/* Sheet notes (Q0028): the note edited in place, the note being dragged. */}
        {project && view && editingNotes.map((id) => {
          const n = shownNotes(project).find((x) => x.id === id);
          return n ? <NoteEditor key={n.id} note={n} toScreen={noteToScreen} pxPerMm={view.scale} client={src.client} onClose={() => setEditingNotes((l) => l.filter((x) => x !== id))} /> : null;
        })}
        {noteDrag && project && view && (() => {
          const n = shownNotes(project).find((x) => x.id === noteDrag.id);
          return n ? <NoteGhost note={n} dx={noteDrag.dx} dy={noteDrag.dy} toScreen={noteToScreen} pxPerMm={view.scale} /> : null;
        })()}
        {askMenu && <AskMenu x={askMenu.x} y={askMenu.y} {...(askMenu.refs[0] ? { title: `${askMenu.refs[0].kind}${askMenu.refs[0].by ? ` · ${askMenu.refs[0].by}` : ""}` } : {})} ask={askMenu.refs} items={askMenu.items} onClose={() => setAskMenu(undefined)} />}
        {reworkAsk && <ReworkMenu {...reworkAsk} client={src.client} onClose={() => setReworkAsk(undefined)} />}
        {simHover && project && <SimHover project={project} at={simHover} currentHash={simHash} />}
        {lodTip && !simHover && <div className="lod-tip" role="tooltip" style={{ left: lodTip.x + 14, top: lodTip.y + 14 }}>{lodTip.name}</div>}
        {bundleHover && bundleByWire.get(bundleHover.wire) && (() => {
          const m = bundleByWire.get(bundleHover.wire)!;
          const ends = m.ends.map((e) => `${e.ref}.${e.pin}`).join(" → ");
          return (
            <div
              className={`bundle-card${bundleHover.pinned ? " pinned" : ""}`}
              role={bundleHover.pinned ? "dialog" : "tooltip"}
              aria-label={`Line ${ends}`}
              style={{ left: bundleHover.x + 12, top: bundleHover.y + 12 }}
              onMouseEnter={() => ((overBundleCard.current = true), keepBundleCard())}
              onMouseLeave={() => ((overBundleCard.current = false), !bundleHover.pinned && leaveBundleLine())}
              onClick={() => !bundleHover.pinned && setBundleHover((h) => (h ? { ...h, pinned: true } : h))}
            >
              <div><b>{ends}</b> · {m.width} contacts{bundleHover.pinned && <button className="mini bundle-close" onClick={() => setBundleHover(undefined)} title="Close (Esc)">Close</button>}</div>
              {m.problem ? <div className="warn">{m.problem}</div> : <div className="members">{m.names.map((n, i) => <span key={i}>{n}</span>)}</div>}
              <div className="row">
                {lineActions(m).map((a) => <button key={a.label} className="mini" title={a.title} onClick={() => ((overBundleCard.current = false), setBundleHover(undefined), a.run())}>{a.label}</button>)}
              </div>
              {!bundleHover.pinned && <div className="muted small">Click the line or this card to keep it open</div>}
            </div>
          );
        })()}
        {sheetBlocks && view && <SheetBlocks sketch={sheetBlocks} toScreen={(p) => ({ x: p.x * view.scale + view.ox, y: p.y * view.scale + view.oy })} editing={ink && blocksOn && can(src.client, "edit_design")} client={src.client} />}

        {scene?.exploded && editor.mode.kind === "select" && selectedSheets.some((p) => scene.exploded!.some((e) => e.path === p)) && <div className="hint">Exploded sub-sheets are view-only here: double-click inside one to open it and edit; right-click a box to change how deep it is exploded.</div>}
        {editor.mode.kind === "wire" && <div className="hint">Wire: click to start and to bend; it ends on a pin, wire or label, or double-click. {keysOf("cancel")} drops it.</div>}
        {editor.mode.kind === "place" && <div className="hint">Placing {editor.mode.lib.libId}: click to place · {keysOf("rotate")} / {keysOf("mirrorH")} / {keysOf("mirrorV")} to turn · {keysOf("cancel")} to cancel</div>}
        {editor.mode.kind === "move" && !editor.mode.held && <div className="hint">{editor.mode.track ? "Moving the label along its wire" : editor.mode.keepWires ? "Dragging (wires follow)" : "Moving (wires stay)"}: click to drop · {keysOf("cancel")} to cancel</div>}
        {editor.mode.kind === "paste" && <div className="hint">Pasting: click to place · {keysOf("cancel")} to cancel</div>}
        {editor.mode.kind === "noconnect" && <div className="hint">No-connect: click a pin to put a flag on (or take it off) · {keysOf("cancel")} when done</div>}
        {editor.mode.kind === "sheet" && <div className="hint">Sub-sheet: click one corner, then the opposite one · {keysOf("cancel")} to cancel</div>}
        {explodeForm && root.current && createPortal(
          <form
            className="ctx-menu explode-form"
            data-palette={paletteAt(root.current)}
            role="dialog"
            aria-label={`Sub-sheet ${explodeForm.name}`}
            style={{ left: Math.max(4, Math.min(explodeForm.x, (root.current.ownerDocument.defaultView?.innerWidth ?? 1200) - 270)), top: Math.max(4, Math.min(explodeForm.y, (root.current.ownerDocument.defaultView?.innerHeight ?? 800) - 150)) }}
            onKeyDown={(e) => {
              if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setExplodeForm(undefined));
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const f = explodeForm;
              setExplodeForm(undefined);
              toggleBox(f);
            }}
          >
            <div className="menu-label">Sub-sheet “{explodeForm.name}”</div>
            {(() => {
              const on = isExploded(explodeState, explodeForm.path);
              return (
                <button type="submit" className={`chip${on ? " on" : ""}`} aria-pressed={on} autoFocus title={on ? "Collapse it back to a box" : "Draw everything inside it, every level, in place"}>
                  {on ? "Collapse" : "Explode"}
                </button>
              );
            })()}
            <div className="explode-note">View only, all levels. Zoom in to read; double-click inside an exploded box to open it and edit.</div>
            <div className="explode-actions">
              {viewSymbol(explodeForm.path) && <button type="button" onClick={() => (setExplodeForm(undefined), setPath(explodeForm.path))}>Open</button>}
              {viewSymbol(explodeForm.path) && !viewOnly && can(src.client, "edit_design") && (
                <button type="button" title="Make it a plain part again (its sheet stays in the cell)" onClick={() => {
                  const uuid = viewSymbol(explodeForm.path)!;
                  setExplodeForm(undefined);
                  void src.client?.call("dispatch", { commands: { type: "symbol.unlinkSchematic", args: { uuid } } as never }).catch((err: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: err.message })));
                }}>Unlink</button>
              )}
              {!viewSymbol(explodeForm.path) && editor.canEdit && scene && explodeForm.path.slice(0, explodeForm.path.lastIndexOf("/")) === scene.path && (
                <button type="button" title={`Delete the box (${keysOf("remove")}); its sheet file stays in the cell. Undo brings it back.`} onClick={() => {
                  const uuid = explodeForm.path.split("/").pop()!;
                  setExplodeForm(undefined);
                  void src.client?.call("dispatch", { commands: { type: "object.delete", args: { uuid } } as never, why: `deleted sub-sheet ${explodeForm.name}` }).catch((err: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: err.message })));
                }}>Delete</button>
              )}
              <button type="button" onClick={() => setExplodeForm(undefined)}>Close</button>
            </div>
          </form>,
          root.current.ownerDocument.body,
        )}
        {askLabel && (
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              const name = askLabel.text.trim(), req = askLabel.req;
              setAskLabel(undefined);
              if (!name || !scene || !src.client || !project) return;
              const fail = (e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message }));
              if (req.kind === "label") editor.actions.startLabel(name, req.labelKind);
              else if (req.kind === "netName") editor.actions.labelAt(name, req.at);
              else if (req.kind === "comment") {
                const anchor = req.on.kind === "symbol" ? { type: "symbol", id: req.on.id, path: scene.path } : req.on.kind === "label" ? { type: "label", id: req.on.id, path: scene.path } : req.on.kind === "sheet" ? { type: "symbol", id: req.on.id } : { type: "wire", id: req.on.id, path: scene.path };
                void src.client.call("dispatch", { commands: { type: "comment.add", args: { text: name, anchor } } as never }).then(() => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: "Comment added; it's in the review list." })), fail);
              }
              else if (req.kind === "sheet") {
                // KiCad names the new file after the sheet; "(2)" if that file exists.
                const base = name.replace(/[\\/:*?"<>|]/g, "_");
                let file = `${base}.kicad_sch`;
                for (let n = 2; project.sheets[file]; n++) file = `${base} (${n}).kicad_sch`;
                void src.client.call("dispatch", { commands: { type: "sheet.add", args: { parent: scene.file, name, file, at: req.at, size: req.size } } as never }).then((r) => r.created[0] && select({ id: r.created[0], kind: "sheet" }), fail);
              } else if (req.kind === "busMember") {
                if (!req.members.includes(name)) return fail(new Error(`${name} isn't on this bus. It carries ${req.members.slice(0, 12).join(", ")}${req.members.length > 12 ? ", …" : ""}.`));
                editor.actions.startUnfold(name, req.at);
              } else {
                // On the edge nearest the pointer (any of the four, item 26), at the pointer or the next free spot along it, on the 2.54 mm grid.
                const sh = Object.values(project.sheets).flatMap((d) => d.sheets).find((x) => x.uuid === req.sheet);
                if (!sh) return;
                // The pointer counts when it's on an edge (within 3 mm), clear of the corners; else the left edge, top down.
                const c = req.at;
                const dist = c ? { left: Math.abs(c.x - sh.at.x), right: Math.abs(c.x - sh.at.x - sh.size.x), top: Math.abs(c.y - sh.at.y), bottom: Math.abs(c.y - sh.at.y - sh.size.y) } : undefined;
                const near = dist && (Object.entries(dist).sort((a, b) => a[1] - b[1])[0] as ["left" | "right" | "top" | "bottom", number]);
                const along = (s: string) => (s === "top" || s === "bottom" ? c!.x - sh.at.x : c!.y - sh.at.y);
                const onEdge = near && near[1] < 3 && along(near[0]) >= 2.54 && along(near[0]) <= (near[0] === "top" || near[0] === "bottom" ? sh.size.x : sh.size.y) - 2.54;
                const side = onEdge ? near[0] : "left";
                const across = side === "top" || side === "bottom";
                const span = across ? sh.size.x : sh.size.y;
                const used = new Set(sh.pins.filter((p) => p.angle === { right: 0, top: 90, left: 180, bottom: 270 }[side]).map((p) => Math.round((across ? p.at.x - sh.at.x : p.at.y - sh.at.y) / 2.54)));
                let k = onEdge ? Math.max(1, Math.round(along(side) / 2.54)) : 1;
                while (used.has(k)) k++;
                if (k * 2.54 > span) return fail(new Error(`No room for another pin on ${sh.name}'s ${side} edge; make the box bigger.`));
                void src.client.call("dispatch", { commands: { type: "sheetPin.add", args: { sheet: sh.uuid, name, side, offset: k * 2.54 } } as never }).catch(fail);
              }
            }}
          >
            <span>{{ label: { local: "Label", global: "Global label", hierarchical: "Pin" }[askLabel.req.kind === "label" ? askLabel.req.labelKind : "local"], sheet: "Sub-sheet name", sheetPin: "Pin", comment: "Comment", busMember: "Unfold from bus", netName: "Name this net" }[askLabel.req.kind]}:</span>
            <input autoFocus value={askLabel.text} onChange={(e) => setAskLabel({ ...askLabel, text: e.target.value })} onKeyDown={(e) => e.key === "Escape" && setAskLabel(undefined)} placeholder={askLabel.req.kind === "sheet" ? "e.g. power supply" : askLabel.req.kind === "comment" ? "e.g. is 10k right here?" : "net name, e.g. VIN"} aria-label={askLabel.req.kind === "sheet" ? "Sheet name" : askLabel.req.kind === "sheetPin" ? "Pin name" : askLabel.req.kind === "comment" ? "Comment" : askLabel.req.kind === "busMember" ? "Bus member" : "Label name"} {...(askLabel.req.kind === "busMember" ? { list: `${panelId}-members` } : {})} />
            {askLabel.req.kind === "busMember" && <datalist id={`${panelId}-members`}>{askLabel.req.members.map((m) => <option key={m} value={m} />)}</datalist>}
            <button type="submit">{askLabel.req.kind === "label" ? "Place" : askLabel.req.kind === "busMember" ? "Unfold" : askLabel.req.kind === "netName" ? "Name" : "Add"}</button>
            {(askLabel.req.kind === "label" || askLabel.req.kind === "busMember") && <span className="muted">then click on the schematic</span>}
          </form>
        )}
        <ProposalCard
          count={pending.count}
          hidden={!showCard}
          onHide={() => setCardHidden(new Set(pending.items.map((i) => i.key)))}
          onShow={() => setCardHidden(undefined)}
          title={<>{agentNames(pending.agents, actors)} proposes {bigProposal ? kindCountsText(pending) : countsText(pending)}</>}
          {...(bigProposal ? { titleTip: countsText(pending) } : {})}
          what="the sheet"
          compare={compare}
          setCompare={setCompare}
          beforeKeys={keysOf("compareBefore")}
          afterKeys={keysOf("compareAfter")}
          hint={viewOnly ? <>· view only: keep or drop it in another window, or tell the chat</> : <>· {keysOf("keepProposal")} keep · {keysOf("dropProposal")} drop · or tell the chat (“keep the resistors, drop the caps”)</>}
          hot={hotChange}
          setHot={setHotChange}
          {...(bigProposal
            ? { groups: groups.map((g) => ({ key: g.key, name: g.name, lines: g.lines.map((l) => ({ key: l.key, mark: l.mark, text: l.text, ...(l.title ? { title: l.title } : {}) })) })) }
            : { lines: pending.items.map((i) => ({ key: i.key, text: <>{pending.agents.size > 1 && <span className="muted">{agentName(i.agent, actors.get(i.agent))}: </span>}{i.summary}</> })) })}
        />
        {/* A merge's undecided conflicts in this cell's files (Qixi Q0011), as Before / After. */}
        {primary && src.mode === "live" && <ConflictCard client={src.client} cell={src.designId} mayDecide={mayWire} describe={(id) => Object.values(project.sheets).flatMap((sh) => sh.symbols).find((x) => x.uuid === id)?.annotations[0]?.reference ?? id} />}
        {staleFacts > 0 && (
          <button className="chip stale-line" onClick={() => runInChat("/stale")} title="Facts in the cell's knowledge whose basis changed (a part's value or wiring, a net's pins). /stale lists them with what changed; select a part to see its own on its card. Plain code, no AI (D0086, D0229).">
            {staleFacts} fact{staleFacts === 1 ? "" : "s"} out of date · /stale
          </button>
        )}
        {chooser && src.client && (
          <PartChooser
            project={project}
            client={src.client}
            onPick={(sym, kicad, cell) => {
              setChooser(false);
              editor.actions.startPlace(sym, kicad, cell);
            }}
            {...(z.has("system") ? { onBlock: (item: string, name: string) => {
              setChooser(false);
              void src.client?.call("system.placeBlock", { item }).then(
                (r) => (select({ id: r.uuid, kind: "symbol" }), window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: `Placed ${name} as ${r.ref}. Wire its pins like any part's.` }))),
                (e: Error) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: e.message })),
              );
            } } : {})}
            onClose={() => setChooser(false)}
          />
        )}
        {scene && view && notes.length > 0 && <Notes notes={notes} view={view} storageKey={`zhinu.notes.${src.designId}`} {...(z.bulk ? { bulk: z.bulk } : {})} onRemove={removeOverlay} onContextMenu={(id, at) => {
          const it = overlayItems.find((x) => x.id === id);
          const ref = it && project ? refOfItem(it, project, netlist, scene.path) : undefined;
          const items: MenuItem[] = mayAnnotate && project?.overlays[id] ? [{ label: "Remove note", run: () => removeOverlay(id) }] : [];
          if (ref || items.length) setAskMenu({ ...at, refs: ref ? [ref] : [], items });
        }} />}
        {pinCards.length > 0 && !cardAway && project && scene && (
          <PinCard
            pins={pinCards}
            onKnowledge={(id) => openKnowledgePage(cell || undefined, `part:${id}`)}
            onClose={() => select(undefined)}
            onPart={(id) => select({ id, kind: "symbol" })}
            onNet={(net) => {
              // A wire of the net on this sheet: its net card; else the net lit up everywhere (D0081's way).
              const wire = project.sheets[scene.file]?.wires.find((w) => w.uuid && netlist?.itemNets.get(`${scene.path}|${w.uuid}`) === net);
              if (wire?.uuid) return select({ id: wire.uuid, kind: "wire" });
              select(undefined);
              setInnerNet(net);
            }}
            pinKeyOf={(ref, pin) => {
              const s = project.sheets[scene.file]?.symbols.find((x) => x.annotations.some((a) => a.path === scene.path && a.reference === ref));
              return s && pins.some((p) => p.id === s.uuid && p.pin === pin) ? pinKey(s.uuid, pin) : undefined;
            }}
            onPin={(key) => select({ id: key, kind: "pin" })}
          />
        )}
        {info && !cardAway && (
          <InfoPanel
            info={info}
            staleFacts={stale.find((x) => x.title === info.title || `net ${info.title}` === x.title)?.facts ?? []}
            project={project}
            open={open}
            onToggle={(sec) => setOpen((o) => {
              const n = new Set(o);
              if (n.has(sec)) n.delete(sec);
              else n.add(sec);
              return n;
            })}
            onClose={() => select(undefined)}
            settings={settings}
            onSettings={setSettings}
            {...(cell ? { cell } : {})}
            {...(info.kind === "symbol" ? { onShowSource: showInSource } : {})}
            {...(info.kind === "symbol" && editor.canEdit ? { onEditField: editField, editValueKey } : {})}
            {...(recheck ? { recheck } : {})}
          />
        )}
        {walkthrough && step && (
          <WalkthroughCard title={walkthrough.title} step={z.playing!.step} steps={walkthrough.steps.length} words={step}
            {...(z.authorOf(walkthrough.uuid) ? { by: actorLabel(z.authorOf(walkthrough.uuid)!) } : {})}
            {...(guide && walkthrough === guide.walkthrough ? { credit: "comes with Qixi", note: <GuideLine of={guide} step={z.playing!.step} onStep={(k) => z.setPlaying({ id: GUIDE_ID, step: k })} /> } : {})}
            {...(real && walkthrough === real.walkthrough ? { credit: "read from this cell's files", note: <RealLine of={real} step={z.playing!.step} onStep={(k) => z.setPlaying({ id: REAL_ID, step: k })} /> } : {})}
            onStep={(k) => z.setPlaying({ id: walkthrough.uuid, step: k })} onClose={() => z.setPlaying(undefined)} />
        )}
      </main>
      {/* Its keys say nothing to a finger, and its words are in the tools above it (Q0126). */}
      {primary && !(phone && touchOnly()) && <KeyStrip situation="schematic" label="Schematic" />}
    </div>
  );
}

/**
 * Offline with nothing open (D0076): say plainly that this isn't the live session and how to reach it,
 * rather than showing a preview that looks like it. Designs kept on this device can still be opened.
 */
function NotConnected() {
  const { src } = useZhinu();
  const port = location.port || (location.protocol === "https:" ? "443" : "80");
  const kept = src.designs.filter((d) => d.id.startsWith(LOCAL_PREFIX));
  return (
    <div className="not-connected" role="region" aria-label="Not connected">
      <h2>Not connected to a Zhinü session</h2>
      {src.refusedWhy ? (
        <p>{src.refusedWhy}.</p>
      ) : src.refused ? (
        <>
          <p>
            Qixi is running at <code>{location.hostname}</code>, but this browser isn't signed in to it (or was signed out). Ask its
            owner for a link, then <a href="/sign-in">sign in</a>.
          </p>
          <p><strong>Without a link, from an Android phone of the same computer's owner</strong> (adb tunnels the connection so it counts as local; not when Qixi asks everyone to sign in):</p>
          <ol>
            <li>On the phone, turn on Developer options → USB debugging (or Wireless debugging) and connect it to that computer with <code>adb</code>.</li>
            <li>On the computer, run <code>adb reverse tcp:{port} tcp:{port}</code></li>
            <li>On the phone, open <a href={`http://localhost:${port}/`}>http://localhost:{port}</a></li>
          </ol>
        </>
      ) : (
        <p>There's no Qixi server here, so the live session, its cells, the chat and agents aren't available. Start Zhinü on your computer and open it there to work live.</p>
      )}
      <p className="muted">Or work on this device only: edits are kept in this browser, separate from any computer, and Export downloads KiCad files.</p>
      <div className="actions">
        {kept.map((d) => (
          <button key={d.id} onClick={() => src.open(d.id)}>{d.label}</button>
        ))}
        <label className="button">
          Open a KiCad file from this device…
          <input type="file" accept=".kicad_sch" multiple hidden onChange={(e) => e.target.files && src.openLocal([...e.target.files])} aria-label="KiCad files to open" />
        </label>
      </div>
    </div>
  );
}
