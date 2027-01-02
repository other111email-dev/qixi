/**
 * The Workspace (D0298, D0299, D0456; "Items" until D0452): the person's cells, each with its views under it (batch 34
 * w1, Qixi Q0029, mockup workspace-tree-batch-34.html revision 2: Schematic, Symbol, Layout, BOM & configs, Datasheet,
 * Models, 3D, Assembly, Drawing; only the ones it has; a click opens that view's window; its 3D in the 3D window, a drawing in
 * Niulang), then Add a view…. Checks, Interconnect and outputs are in the schematic and layout windows' bars
 * (view-bar.tsx); whiteboards, knowledge, simulations and faults left the tree. The rows come from the session
 * (`cell.items`, the same data agents get in words, which still lists everything); offline they are made in the page. */
import { openFabView, openKicadProject } from "./outputs.tsx";
import { agoWords, type DesignItems, datasheetTarget, designItems, isViewFolder, type ItemOpen, type ItemRow, projectOfCell, workspaceOrder } from "@zhinu/core";
import { cellName, ItemsTree, type TreeMenuItem, type TreeRow } from "@qixi/workbench";
import { itemsRows, viewOpen, viewRows, withPageBoards } from "./items-rows.ts";
import { openAssembly, openDrawing, openIn3D } from "./other-app.ts";
import { viewApp, cellViewRows, IN_ZHINU_TOO, KNOWLEDGE_ROW, listedViews, viewOfRowKey, withBom, type CellViewKey } from "@qixi/workbench";
import { openKnowledge } from "./knowledge-open.ts";
import { openCode } from "./code/open.ts";
import { libCellDir, parseLibCellId, useKbCells } from "./library-cells.ts";
import { openLibrary } from "./library-open.ts";
import { openCopyProject } from "./project-copy-open.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { askInChat } from "./ask-about.tsx";
import { boardViewer, viewerFor } from "./board/api.ts";
import { toast } from "./table/TableView.tsx";
import { ensureDesignBoard } from "./board/design-board.ts";
import { mainLayoutWindow, openWindows, useBarActions } from "./cell-scope.tsx";
import type { SearchItem } from "./cell-search.ts";
import { useZhinu } from "./context.tsx";
import { cellLoaded } from "./live.ts";
import { LOCAL_PREFIX } from "./local.ts";
import { countPageMade } from "./cell-loaded.ts";
import { can } from "./role.ts";
import { removeLayout, removeSchematic } from "./remove-views.ts";
import { showLayoutChecks } from "./board/CheckPane.tsx";
import { FindACell } from "./WindowBar.tsx";
import { revealInExplorer } from "./explorer-reveal.ts";
import { showOnSchematic } from "./show.ts";
import { openTab } from "./workbench/tabs.ts";
import { openSymbolEditor } from "./symbol-editor/open.ts";
import { matchSchematicPins, removeCellSymbol, symbolUsedIn } from "./symbol-editor/cell-symbol-actions.ts";

// The way back from a die to its package: kept outside the panel so it survives the panel being moved or closed.
let crumbs: { id: string; label: string }[] = [];
const fns = new Set<() => void>();
const crumbStore = {
  get: () => crumbs,
  set(next: { id: string; label: string }[]) {
    crumbs = next;
    for (const f of fns) f();
  },
  subscribe(f: () => void) {
    fns.add(f);
    return () => void fns.delete(f);
  },
};

/** Open a cell in a schematic window: the one already on it, else a new one (App listens, L7 / D0456). */
export const openCellWindow = (id: string) => window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail: id }));

/**
 * The viewer of the layout window that shows a cell (as App's `layoutWindowOn`, D0488): the window in front if it's a
 * layout on that cell, else the main layout window when it shows that cell, else any other layout window on it, else
 * the main one (which `ensureDesignBoard` fills). A window's panel id is its viewer's id. Batch 28 e11 review.
 */
export function layoutViewerOn(cell: string): ReturnType<typeof viewerFor> {
  const on = openWindows.get().filter((w) => w.kind === "layout" && w.cell === cell);
  const front = on.find((w) => w.id === openWindows.front());
  if (front) return viewerFor(front.id);
  if (boardViewer.get().designId === cell || !on.length) return boardViewer;
  return viewerFor(on[0]!.id);
}

export function ItemsPanel() {
  const z = useZhinu();
  const client = z.src.client;
  const designId = z.src.designId;
  const [live, setLive] = useState<DesignItems>();
  /** The cell whose cell.items failed: the page makes its rows itself (as offline). */
  const [itemsFailed, setItemsFailed] = useState<string>();
  const trail = useSyncExternalStore(crumbStore.subscribe, crumbStore.get);

  // An item, or a view of one, made or removed in the workspace by anyone (an agent, Niulang, the CLI: Niulang D0052's kbChanged).
  const [kbRev, setKbRev] = useState(0);
  useEffect(() => client?.on("kbChanged", (c) => { if (c.items.created.length || c.items.removed.length || c.paths.some(isViewFolder)) setKbRev((n) => n + 1); }), [client]);
  // Kept layout measurements listed under the layout (e11, D0495): read again when one is kept or removed.
  useEffect(() => client?.on("layoutMeasure", () => setKbRev((n) => n + 1)), [client]);
  // A program written for the cell: its Code row (D0529).
  useEffect(() => client?.on("code", () => setKbRev((n) => n + 1)), [client]);
  // A cell's symbol made, saved or removed in the symbol window (D0507): the Symbol row's badge, Make a symbol… → Symbol.
  useEffect(() => {
    const on = () => setKbRev((n) => n + 1);
    window.addEventListener("zhinu-items-changed", on);
    return () => window.removeEventListener("zhinu-items-changed", on);
  }, []);

  // From the session (it knows the board, the folder and the other designs, for a die's name); again shortly after each change.
  const loaded = cellLoaded(z.src);
  useEffect(() => {
    if (!client || !designId) return setLive(undefined);
    // After the cell itself (batch 41 z1): asked before its state, it waited in front of it and answered for the cell left.
    if (!loaded) return;
    let gone = false;
    const t = setTimeout(() => {
      client.call("cell.items", {}).then(
        (r) => !gone && r.design.id === designId && setLive(r),
        () => {
          if (gone) return;
          setLive(undefined);
          setItemsFailed(designId);
        },
      );
    }, live ? 400 : 0);
    return () => {
      gone = true;
      clearTimeout(t);
    };
  }, [client, designId, z.project, kbRev, loaded]);
  // A live page's first answer is on its way (batch 41 fx7): z1 asks for it after the cell's state, so the page had
  // the project first and made the rows itself (designItems: netlist and ERC, ~1 s of the page's work on video's cold
  // open) only to replace them a moment later. It waits for the session's rows instead; nothing was shown before
  // either (main asked first and had them when the project came). On a switch the rows it has stay as before.
  const firstDue = !!client && !live && itemsFailed !== designId;

  // Offline (or before the session answers): what the page knows by itself.
  const items = useMemo(() => {
    // The session's answer, with the Whiteboard view as the page has it now (batch 36 fixT: no row for a board just removed).
    if (live && live.design.id === designId) return withPageBoards(live, z.project);
    if (firstDue || !z.project) return undefined;
    countPageMade("items");
    return designItems(z.project, { id: designId, label: z.project.name });
  }, [live, z.project, designId, firstDue]);

  // The trail ends at the open design; opening a design some other way starts it again.
  useEffect(() => {
    if (!items) return;
    const at = trail.findIndex((c) => c.id === items.design.id);
    if (at >= 0) crumbStore.set(trail.slice(0, at + 1));
    else crumbStore.set([{ id: items.design.id, label: items.design.label }]);
  }, [items?.design.id]);

  // Every Workspace cell's tree (batch 30 e4, D0500): a closed cell's rows are read on its first ▸, from the knowledge
  // base (`cell.outline`, its saved copy), never by opening it. Read on every unfold, and again (quietly) on outside
  // changes and whenever the open cell changes (the one just left may have changed while it was open: review fix 1).
  // A cell that can't be read shows why under it instead of "Loading…" (review fix 4).
  const [outlines, setOutlines] = useState<Record<string, DesignItems>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  // The Workspace is one list for both apps (Qixi Q0084), so it has cells Zhinü has no schematic of: a library part
  // (Q0029: it opens in the Library view) and a mechanical cell (it opens in 3D).
  const kbRead = useKbCells(client, kbRev), kbCells = kbRead ?? [];
  const elsewhere = (id: string): { dir: string; name: string; library?: string } | undefined => {
    if (z.src.designs.some((x) => x.id === id)) return undefined;
    const old = parseLibCellId(id);
    if (old) return { dir: libCellDir(old), ...old };
    const c = kbCells.find((x) => x.id === id);
    if (!c) return undefined;
    const library = /^libraries\/([^/]+)\//.exec(c.dir)?.[1];
    return { dir: c.dir, name: library ? (c.name ?? c.title) : c.title, ...(library ? { library } : {}) };
  };
  // Their views: the folder's view names (`cell.views`), read on its first ▸ like a closed cell's outline.
  const [libViews, setLibViews] = useState<Record<string, string[]>>({});
  const unfolded = useRef(new Set<string>());
  const listedNow = useRef(new Set<string>());
  const readOutline = (id: string, quiet = false) => {
    if (!client) return;
    const other = elsewhere(id);
    if (other) return void client.call("cell.views", { dir: other.dir }).then(
      (r) => (setLibViews((o) => ({ ...o, [id]: r.views })), setFailed(({ [id]: _gone, ...f }) => f)),
      (e: Error) => (setFailed((f) => ({ ...f, [id]: e.message })), quiet || toast(`Couldn't read ${id}: ${e.message}`)),
    );
    client.call("cell.outline", { id }).then(
      (r) => (setOutlines((o) => ({ ...o, [id]: r })), setFailed(({ [id]: _gone, ...f }) => f)),
      (e: Error) => {
        setFailed((f) => ({ ...f, [id]: e.message }));
        if (!quiet) toast(`Couldn't read ${id}: ${e.message}`);
      },
    );
  };
  useEffect(() => {
    // Only cells still listed: one taken off the Workspace (or deleted) is forgotten, not read again.
    for (const id of [...unfolded.current]) {
      if (!listedNow.current.has(id)) unfolded.current.delete(id);
      else readOutline(id, true);
    }
  }, [client, kbRev, designId]);
  // A row of a closed cell that needs the cell open (its layout, BOM, checks…): it opens in the window in front first,
  // then the row's action runs once the page is on that cell.
  // It is dropped after 15 s, or by any other row's action, so it never fires later when the cell opens some other way (review fix 5).
  const [pending, setPending] = useState<{ cell: string; open: ItemOpen }>();
  useEffect(() => {
    if (!pending) return;
    if (pending.cell === designId) return void (setPending(undefined), run(pending.open));
    const t = setTimeout(() => setPending(undefined), 15_000);
    return () => clearTimeout(t);
  }, [pending, designId]);

  // Find a cell… at the top (d9, D0471; the old top-bar dropdown, the same search as a window's cell pill). The pick only
  // joins the Workspace (batch 30 e6, D0500, amending D0471's "opens in the window in front"; Ben, 2026-12-08: "can you
  // decouple what is open in schematic/layout windows with whatever new cell i add to workspace?"): no window changes
  // its cell; opening is a click on its row. The tree below isn't filtered.
  // A page (or a sub-cell inside a cell) is a place to go, not a cell to add: it opens there in the window in front, as before.
  const pick = (it: SearchItem) => {
    const now = z.prefs.workspace?.cells ?? [];
    const has = now.includes(it.cell);
    if (!has) z.setPrefs({ workspace: { cells: [...now, it.cell] } });
    if (it.path) return void window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: it.cell, path: it.path } }));
    if (has) toast(`${nameOf(it.cell).name} is already in the Workspace.`);
  };
  const actions = useBarActions();
  const finder = <div className="items-filter-wrap"><FindACell actions={actions} onPick={pick} /></div>;
  // Add a cell… (d9, D0471): a purple link under the cells, like Files' "Add a folder…", for whoever may make cells.
  const mayAdd = z.src.mode === "offline" || can(client, "edit_design");

  // The name, the title on hover (e24: a KiCad demo reads "vme-wren", "KiCad demo: vme-wren" on hover).
  function nameOf(id: string) {
    const other = elsewhere(id);
    if (other) return { name: other.name, title: other.library ? `Library cell · ${other.library} / ${other.name}` : `Mechanical cell · ${other.name}` };
    const x = z.src.designs.find((y) => y.id === id);
    return x ? cellName(x) : { name: id.split("/").pop() ?? id };
  }
  const d = items?.design;
  // The person's workspace holds several cells (L7, D0456), sorted by last used (batch 26 d4, D0469: Recent, kept in
  // prefs). Each has its tree (batch 30 e4): the open cell's from the session, unfolded; the others' read on ▸. No
  // marker says which window shows which cell (Ben, 2026-12-08: "i think that's too much clutter, not needed").
  // Hovering a cell says its kind, path and when it was last opened, and shows × to take it off the Workspace.
  const mine = z.prefs.workspace?.cells ?? [];
  // Opened last in either app: the order both show (Q0084).
  const usedAt = (id: string) => Object.values(z.prefs.recent ?? {}).flatMap((l) => (l ?? []).filter((r) => r.id === id).map((r) => r.at)).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  // A deleted cell keeps its place in the list, for when it comes back from the trash, and has no row until then (batch 51 item 4).
  const known = (id: string) => !client || !kbRead || id.startsWith(LOCAL_PREFIX) || z.src.designs.some((x) => x.id === id) || !!elsewhere(id);
  const there = mine.filter(known);
  const listed = !d || there.includes(d.id) ? there : [d.id, ...there];
  listedNow.current = new Set(listed);
  const order = workspaceOrder(listed, z.prefs.recent);
  const labelOf = (id: string) => nameOf(id).name;
  const removeCell = (id: string) => z.setPrefs({ workspace: { cells: mine.filter((x) => x !== id) } });
  const opened = (id: string) => {
    const at = usedAt(id);
    return at ? `opened ${agoWords(at)}` : undefined;
  };
  const front = items ? itemsRows(items, (o) => run(o)).map((r) => ({
    ...r,
    hint: [r.hint, opened(items.design.id)].filter(Boolean).join(" · "),
    ...(mine.includes(items.design.id) ? { remove: { label: `Remove ${items.design.label} from the Workspace (it stays in the knowledge base)`, run: () => removeCell(items.design.id) } } : {}),
  })) : [];
  const rows: TreeRow[] = order.flatMap((id) => {
    if (id === d?.id) return front;
    const at = usedAt(id);
    const outline = outlines[id];
    const other = elsewhere(id);
    // A library cell (Q0029): its views, Zhinü's opening the Library view on it; nothing is written in the library.
    // A mechanical one: its views, in 3D or its drawing's window.
    if (other) return [{
      key: `cell:${id}`,
      label: other.name,
      ...(other.library ? { icon: "📚" } : {}),
      top: true,
      ...(at ? { badge: agoWords(at) } : {}),
      hint: [nameOf(id).title, opened(id), other.library ? "click to open it in the Library view" : "click to open it in 3D"].filter(Boolean).join(" · "),
      remove: { label: `Remove ${other.name} from the Workspace (it stays in ${other.library ? "its library" : "the knowledge base"})`, run: () => removeCell(id) },
      ...(client ? { lazy: true, folded: true } : {}),
      ...(libViews[id] ? { children: cellViewRows("zhinu", other.name, listedViews(other.library ? libViews[id] : withBom(libViews[id])).map((key) => ({ key, ...(key === "layout" ? { note: "footprint" } : {}), ...(IN_ZHINU_TOO.has(key) ? { here: true } : {}) }))) } : failed[id] ? { children: [{ key: "unread", label: "Couldn't read this cell", hint: failed[id] }] } : {}),
    }];
    return [{
      key: `cell:${id}`,
      label: labelOf(id),
      top: true,
      ...(at ? { badge: agoWords(at) } : {}),
      hint: [nameOf(id).title, `Cell · ${id}`, opened(id), "click to open it in a schematic window"].filter(Boolean).join(" · "),
      remove: { label: `Remove ${labelOf(id)} from the Workspace (it stays in the knowledge base)`, run: () => removeCell(id) },
      ...(client ? { lazy: true, folded: true } : {}),
      ...(outline ? { children: viewRows(outline, (o) => runIn(id, o)) } : failed[id] ? { children: [{ key: "unread", label: "Couldn't read this cell", hint: failed[id] }] } : {}),
    }];
  });
  if (mayAdd) rows.push({ key: "add-cell", label: "Add a cell…", link: true });
  const cellMenu = (id: string): TreeMenuItem[] => [
    { label: "Open", run: () => openCellWindow(id) },
    { label: "Add a cell…", run: () => z.askNewDesign(), disabled: !mayAdd },
    // Its whole project as one file (Q0063); a cell that is only in this browser, or a test design, has no project.
    ...(kbCells.some((c) => c.id === id && c.dir.startsWith("projects/")) ? [{ label: "Copy its project to another Qixi…", run: () => void copyProjectOf(id), disabled: !mayAdd }] : []),
    { label: "Remove from Workspace", run: () => removeCell(id), disabled: !mine.includes(id) },
  ];
  const copyProjectOf = async (id: string) => openCopyProject(projectOfCell(kbCells.find((c) => c.id === id)?.dir ?? id, (await client?.call("projects.list", {}).catch(() => [])) ?? []));

  if (!items && !rows.some((r) => !r.link)) return (
    <div className="items-panel">
      {finder}
      <div className="items" role="tree" aria-label="Workspace"><p className="tree-hint">Find a cell above to add it here.</p>{mayAdd && <button type="button" className="link tree-add-link" onClick={() => z.askNewDesign()}>Add a cell…</button>}</div>
    </div>
  );

  // The view a path of keys points at (Q0029: a cell's rows are its views), its cell's items, and the cell when it is a closed one.
  const viewAt = (path: string[]): { view?: CellViewKey; src?: DesignItems; cell?: string } => {
    if (path.length < 2) return {};
    const closed = path[0]?.startsWith("cell:") ? path[0].slice(5) : undefined;
    const src = closed ? outlines[closed] : path[0] === "design" ? items : undefined;
    const view = viewOfRowKey(path.at(-1));
    return src && view ? { view, src, ...(closed ? { cell: closed } : {}) } : {};
  };
  // The entry behind a view row, for its menu (the Symbol entry, the layout's).
  const entryOf = (src: DesignItems, view: CellViewKey): ItemRow | undefined => src.entries.find((e) => e.key === (view === "config" ? "parts" : view));
  /** A view row's click: its window here, a datasheet or model view's folder in Files. */
  const openView = (src: DesignItems, view: CellViewKey, cell: string | undefined) => {
    const o = viewOpen(src, view);
    if (!o) return;
    if ("drawing" in o || "threeD" in o) {
      const id = cell ?? src.design.id;
      const folders = z.src.designs.find((x) => x.id === id)?.folders ?? [];
      return void ("drawing" in o ? openDrawing : view === "assembly" ? openAssembly : openIn3D)(client, { folders }, src.design.label, toast);
    }
    // A datasheet that was read opens in its window (Qixi Q0597); a folder with only files, in Files.
    if ("folder" in o && view === "datasheet" && client) {
      const target = { cell: cell ?? src.design.id, page: "datasheet" };
      return void client.call("knowledge.wiki", target).then((r) => (r.page.missing ? revealInExplorer(o.folder) : openKnowledge(target)), () => revealInExplorer(o.folder));
    }
    if ("folder" in o) return revealInExplorer(o.folder);
    if (cell) runIn(cell, o);
    else run(o);
  };

  const openDesign = (id: string, viaDie: boolean) => {
    if (viaDie) crumbStore.set([...trail.filter((c) => c.id !== id), { id, label: items?.others.find((o) => o.id === id)?.label ?? id }]);
    z.src.open(id);
  };

  const fileId = (path: string) => z.files.find((f) => z.designPathOf(f.id) === path)?.id;
  const run = (o: ItemOpen) => {
    switch (o.kind) {
      case "sheet":
        return z.openFile(`sheet:${o.path}`);
      case "board":
        return void ensureDesignBoard(client, designId).then(() => boardViewer.reveal());
      case "breadboard":
        return void openAssembly(client, { open: true, folders: z.src.designs.find((x) => x.id === designId)?.folders ?? [] }, d?.label ?? "This cell", toast);
      // A kept layout measurement (e11, D0495): the layout, with it selected (its card shows it; Delete removes it).
      case "measurement":
        return void ensureDesignBoard(client, designId).then(() => {
          const v = layoutViewerOn(designId);
          v.reveal("2d");
          // The layout add-on's store loads with its first use, not at start (D0152).
          void import("./board/layout/store.ts").then(({ editorFor }) => editorFor(v).set({ measureSel: [o.id], selected: [], shapes: [], texts: [], vias: [], zone: undefined, pad: undefined }));
        });
      case "code":
        return openCode();
      case "bom":
        return openTab({ tab: "table", table: "bom" });
      case "parts": {
        if (!client) return;
        return void client.call("query.resolve", { target: o.refs[0]! }).then((r) => r.anchors[0] && showOnSchematic(r.anchors[0]));
      }
      case "design":
        return openDesign(o.id, true);
      case "datasheet": {
        const t = datasheetTarget(o.value);
        return t && openTab({ ...t, part: o.ref, title: `${o.ref} datasheet` });
      }
      case "file": {
        const id = fileId(o.path);
        return id ? z.openFile(id) : revealInExplorer(o.path);
      }
      case "folder":
        return revealInExplorer(o.path);
      case "erc":
        return void (!z.erc && z.toggleErc());
      // The board's checks: the board in 2D, where its check pane is (DRC + LVS, D0266).
      case "drc":
        return void ensureDesignBoard(client, designId).then(() => (boardViewer.reveal("2d"), showLayoutChecks(designId)));
      // No board yet (batch 14 item 15): start the design's own board from the schematic, then show it.
      case "startBoard": {
        if (!client) return toast("Starting a layout needs the Qixi server.");
        if (z.features && !z.has("layout")) return toast("Layouts are the layout add-on, which is off: turn it on in Settings → Add-ons.");
        return void client.call("layout.start", { from: "schematic" }).then(
          (r) => (toast(r.text.split("\n")[0] ?? "Layout started."), ensureDesignBoard(client, designId).then(() => boardViewer.reveal("2d"))),
          (e: Error) => toast(e.message),
        );
      }
      // Outputs in their own views (batch 14 item 26, D0338); the raw file is the row's "Show the file".
      case "netlist":
        return openTab({ tab: "table", table: "nets" });
      // The cell's symbol view (D0507): the symbol window on it; Make a symbol… starts it from the schematic's pins.
      case "symbol":
      case "makeSymbol":
        return openSymbolEditor({ cellId: designId, ...(o.kind === "makeSymbol" ? { make: true } : {}) });
      case "fab":
        return void openFabView(client, o.path);
      case "kicad":
        return openKicadProject(client, o.path);
      case "anchor":
        return showOnSchematic(o.anchor);
      // The design's add-on windows (batch 23 item 4, D0440): opening Faults only shows what is kept; Update is in the window.
      case "interconnect":
        return openTab({ tab: "table", table: "interconnect" });
      case "faults":
        return void window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "faults" }));
      // The cell's whiteboard view (Qixi Q0031): its Whiteboard row opens the whiteboard window; Add a view… › Whiteboard
      // makes the first board (one undoable command), then opens it. Never made by opening anything.
      case "whiteboard":
        return void window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: o.id }));
      // Laid out from the schematic and kept as the cell's assembly (Niulang 0257), then shown in the 3D window.
      case "newBreadboard": {
        if (!client) return toast("A breadboard needs the Qixi server.");
        return void client.call("wiring.get", { fresh: true }).then((v) => client.call("wiring.write", { wiring: v.wiring, ...(v.hash ? { baseHash: v.hash } : {}), why: "Add a view… › Assembly" })).then(
          () => run({ kind: "breadboard" }),
          (e: Error) => toast(e.message),
        );
      }
      case "newWhiteboard": {
        if (!client) return toast("A whiteboard needs the Qixi server.");
        return void client.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "Whiteboard 1" } }] as never, why: "Add a view… › Whiteboard" }).then(
          (r) => window.dispatchEvent(new CustomEvent("zhinu-scratch", { detail: (r as { created?: string[] }).created?.[0] })),
          (e: Error) => toast(e.message),
        );
      }
    }
  };

  /**
   * A row of a closed cell (batch 30 e4 / e6): a page opens that cell there in the window in front; anything else opens
   * the cell in the window in front, then acts as the open cell's row does.
   */
  const runIn = (cell: string, o: ItemOpen) => {
    if (o.kind === "sheet") return void window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell, path: o.path } }));
    if (o.kind === "design") return openDesign(o.id, true);
    // A closed cell's symbol opens without opening the cell (it is a file of its own, D0507).
    if (o.kind === "symbol" || o.kind === "makeSymbol") return openSymbolEditor({ cellId: cell, ...(o.kind === "makeSymbol" ? { make: true } : {}) });
    setPending({ cell, open: o });
    window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } }));
  };
  const onOpen = (path: string[]) => {
    setPending(undefined);
    if (path[0] === "add-cell") return z.askNewDesign();
    // 📖 Knowledge (Qixi Q0043): the cell's wiki, for the open cell, a closed one or a library cell alike.
    if (path[1] === KNOWLEDGE_ROW) {
      const id = path[0] === "design" ? d?.id : path[0]?.startsWith("cell:") ? path[0].slice(5) : undefined;
      return void (id && openKnowledge({ cell: id }));
    }
    const other = path[0]?.startsWith("cell:") ? elsewhere(path[0].slice(5)) : undefined;
    if (other) {
      const view = viewOfRowKey(path[1]);
      if (view === "config") return openTab({ tab: "table", table: "bom", cell: path[0]!.slice(5) }); // Qixi Q0115: it needs no schematic
      if (view === "datasheet") return openKnowledge({ dir: other.dir, page: "datasheet" }); // its own window (Qixi Q0597)
      if (!other.library || (view && viewApp(view) === "niulang")) return void (view === "assembly" ? openAssembly : view === "drawing" ? openDrawing : openIn3D)(client, { dir: other.dir }, other.name, toast);
      return openLibrary({ library: other.library, cell: other.name });
    }
    if (path[0]?.startsWith("cell:") && path.length === 1) return openCellWindow(path[0].slice(5));
    const { view, src, cell } = viewAt(path);
    if (view && src) openView(src, view, cell);
  };
  const onExpand = (path: string[]) => {
    const id = path.length === 1 && path[0]?.startsWith("cell:") ? path[0].slice(5) : undefined;
    if (!id) return;
    unfolded.current.add(id);
    readOutline(id);
  };

  const menu = (path: string[]): TreeMenuItem[] => {
    if (path[1] === KNOWLEDGE_ROW) return [{ label: "Open the Knowledge wiki", run: () => onOpen(path) }];
    const other = path[0]?.startsWith("cell:") ? elsewhere(path[0].slice(5)) : undefined;
    const asked = viewOfRowKey(path[1]);
    if (other) return [
      { label: !other.library || asked && viewApp(asked) === "niulang" ? (asked === "drawing" ? "Open" : "Open in 3D") : "Open in the Library view", run: () => onOpen(path) },
      { label: "Remove from Workspace", run: () => removeCell(path[0]!.slice(5)), disabled: !mine.includes(path[0]!.slice(5)) },
    ];
    if (path[0]?.startsWith("cell:") && path.length === 1) return cellMenu(path[0].slice(5));
    if (path.length === 1) return d ? cellMenu(d.id) : [];
    const { view, src, cell } = viewAt(path);
    if (!view || !src) return [];
    const row: ItemRow = entryOf(src, view) ?? { label: view };
    const vo = viewOpen(src, view);
    const openIt: TreeMenuItem = { label: vo && ("threeD" in vo || ("kind" in vo && vo.kind === "breadboard")) ? "Open in 3D" : "Open", run: () => openView(src, view, cell) };
    // The Symbol row (D0507), on an open or a closed cell alike: the symbol is a file of its own.
    const symCell = cell ?? d?.id;
    // Make a symbol… is under Add a view… now (Q0029); the row is the symbol the cell has.
    if (symCell && view === "symbol" && client) {
      const canEdit = can(client, "edit_design");
      return [
        { label: "Open", run: () => openSymbolEditor({ cellId: symCell }) },
        { label: "Match the schematic's pins", run: () => void matchSchematicPins(client, symCell), disabled: !canEdit },
        { label: "Where it's used", run: () => void symbolUsedIn(client, symCell) },
        { label: "Show in Files", run: () => void client.call("cell.symbol", { id: symCell }).then((r) => r.file && revealInExplorer(r.file), (e: Error) => toast(e.message)) },
        { label: "Ask about this", run: () => askInChat([{ id: `item:${symCell}:symbol`, kind: "item", label: `${row.label}`, text: `The symbol view of the cell ${symCell} [${row.badge ?? ""}], <cell>/views/symbol/symbol.json; edit_library_symbol without a library edits it.` }]) },
        { label: "Remove symbol", run: () => void removeCellSymbol(client, symCell), disabled: !canEdit },
      ];
    }
    if (cell) return [openIt];
    if (!d) return [];
    const label = row.label;
    // Remove layout / Remove schematic on the view rows (batch 28 e5, D0489); left out while a window on the cell is view only.
    const editable = !!client && can(client, "edit_design") && !openWindows.get().some((w) => w.cell === d.id && w.viewOnly) && !(mainLayoutWindow.value?.cell === d.id && mainLayoutWindow.value.viewOnly);
    const remove: TreeMenuItem[] = !editable ? []
      : view === "layout" ? [{ label: "Remove layout", run: () => removeLayout(client) }]
      : view === "schematic" ? [{ label: "Remove schematic", run: () => removeSchematic(client) }]
      : [];
    // Layout settings… (e7, D0492): technology, stackup, board settings, rules; read only while a window on the cell is view only.
    const settings: TreeMenuItem[] = view === "layout" && z.has("layout")
      ? [{ label: "Layout settings…", run: () => window.dispatchEvent(new CustomEvent("zhinu-layout-settings", { detail: { viewOnly: !editable } })) }]
      : [];
    return [
      openIt,
      ...(row.files ? [{ label: "Show in Files", run: () => revealInExplorer(row.files!) }] : []),
      { label: "Ask about this", run: () => askInChat([{ id: `item:${d.id}:${path.join("/")}`, kind: "item", label: label, text: `The ${label} view of ${d.label} (${d.id})${row.badge ? ` [${row.badge}]` : ""}${row.note ? ` (${row.note})` : ""}, a row of the person's Workspace; cell_items lists what the cell holds.` }]) },
      ...settings,
      ...remove,
    ];
  };

  const crumbList = trail.map((c) => ({ label: c.label, go: () => c.id !== d?.id && openDesign(c.id, false) }));
  return (
    <div className="items-panel">
      {finder}
      <ItemsTree rows={rows} crumbs={crumbList} onOpen={onOpen} menu={menu} onExpand={onExpand} />
    </div>
  );
}
