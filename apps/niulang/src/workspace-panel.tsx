/**
 * Niulang's workspace (batch 25 L9, Niulang 0218): the Workspace tab of the Files window (c16), the same component
 * and look as Zhinü's (@qixi/workbench `ItemsTree`, @qixi/ui style.css; Ben, 2026-12-03: "can you also have niulang
 * workspace window style match zhinu?"). It shows how cells relate (assembly → parts, workspace-rows.ts); what is
 * inside the open cell (features, sketches, names, measurements) is the feature pane in the 3D window.
 *
 * Under each cell, its views only (batch 34 w1, Qixi Q0029, workspace-rows.ts): 3D, Assembly and Drawing open here, Zhinü's
 * views ("Symbol in Zhinü") open in Zhinü; Add a view… starts a drawing or a whiteboard (Qixi Q0031: a whiteboard is a
 * view of the cell, its Whiteboard row). No sketches or Knowledge base section.
 * A click on a cell opens it in the 3D window in front; right-click has Open in 3D, Open in a new 3D window, New
 * assembly… (with it), Add to <assembly>, Add a part… (on an assembly); the forms open under the tree
 * (assembly-form.tsx). At the top, Find a cell… (batch 26 d14: the old top-bar dropdown, which went); under the cells,
 * Add a cell… (Niulang's form: New part, assembly or sheet-metal part, or Import a file). M1 §3.
 * Every change goes through the session's commands (hard rule 3).
 */
import { useContext, useEffect, useState } from "react";
import { ItemsTree, PanelInkTarget, type TreeMenuItem, useFilesTab } from "@qixi/workbench";
import { AssemblyForm, askAssemblyForm } from "./assembly-form.tsx";
import { showPanel } from "./panels.tsx";
import { openKnowledge } from "./knowledge-open.ts";
import { useNiulang } from "./state.tsx";
import { openBom, openInZhinu } from "./other-app.ts";
import { type CellViewKey, viewApp } from "@qixi/workbench";
import { workspaceOrder, kbAddress, kbWindow } from "@zhinu/core";
import { ELSEWHERE, onBreadboard, onlyBreadboard, opensHere, pathTo, targetOf, workspaceCells, workspaceRows } from "./workspace-rows.ts";
import { thisProject } from "./item-sections.ts";
import { NiulangSettingsCtx } from "./settings.tsx";
import { AddCell, askAddCell, WorkspaceFinder } from "./cell-find.tsx";
import { NEW_VIEW_EVENT, openWhiteboard, VIEW_IDS } from "./windows.ts";
import type { KbCall } from "./stores.ts";
import { addBreadboard } from "./wired/open.ts";

export function WorkspacePanel() {
  const s = useNiulang();
  const open = s.items.some((i) => i.id === s.selected) ? s.selected : undefined;
  // The person's Workspace (batch 30 e3, Niulang 0228): their cells in prefs, recent first, one list with Zhinü (Qixi Q0084).
  const settings = useContext(NiulangSettingsCtx);
  const kept = settings?.prefs.workspace?.cells;
  const mine = workspaceOrder(kept ?? [], settings?.prefs.recent);
  const setMine = (next: string[]) => settings?.setPrefs({ workspace: { cells: next } });
  useSeedWorkspace(open, kept, setMine);
  // Add a view… (Q0029): a drawing of a part that has a 3D view and none yet (drawings are of parts so far).
  // Add a view…: a Drawing of a part with a 3D view; a Whiteboard on any cell without one (Qixi Q0031: made only on purpose).
  const addable = (i: (typeof s.items)[number]): CellViewKey[] => [
    ...(i.cellKind === "mechanical" && i.views?.includes("3d") && !i.views.includes("drawing") ? (["drawing"] as const) : []),
    // Its schematic built on a breadboard (Niulang 0257); a cell with an Uno program has it already.
    ...(i.views?.includes("schematic") && !onBreadboard(i) && !i.views.includes("assembly") ? (["assembly"] as const) : []),
    ...(!i.views?.includes("whiteboard") ? (["whiteboard"] as const) : []),
  ];
  const rows = workspaceRows({ items: s.items, open, mine, onRemove: (id) => setMine((kept ?? []).filter((x) => x !== id)), fresh: s.fresh, sheetMetal: s.sheetMetal, addable, onAddView: (cell, view) => (view === "drawing" ? openDrawing(cell, true) : view === "whiteboard" ? openWhiteboardView(cell, true) : view === "assembly" ? newBreadboard(cell) : undefined) });
  // Cells that just arrived outside the Workspace (an agent's new part elsewhere): listed until opened or dismissed.
  const listed = new Set(workspaceCells(s.items, open, mine).map((i) => i.id));
  const arrived = s.arrived.filter((id) => id !== open && !listed.has(id)).map((id) => s.items.find((i) => i.id === id)).filter((i) => !!i);
  const all = arrived.length
    ? [{ key: "new-h", label: "New in the knowledge base", header: true }, ...arrived.map((i) => ({ key: `new:${i.id}`, label: i.title, badge: "new", tone: "good" as const, hint: "Just made in the knowledge base: click to open it" })), ...rows]
    : rows;
  const assemblies = workspaceCells(s.items, open, mine).filter((i) => i.cellKind === "assembly");
  // Seen: a new cell in this project's tree is in sight once the Workspace tab shows, so it leaves the Files button's
  // count (App.tsx); one from elsewhere stays under "New in the knowledge base" until opened or dismissed (D0052).
  const tab = useFilesTab();
  useEffect(() => {
    if (tab !== "workspace") return;
    for (const id of s.arrived) if (listed.has(id) || id === open) s.dismissArrived(id);
  }, [tab, s.arrived.join("|"), open]);

  // Into the 3D window in front (two 3D windows, batch 26 N3).
  const openCell = (id: string, view?: "breadboard") => {
    s.open(id, view);
    showPanel(VIEW_IDS[s.slot.index] ?? "view");
  };
  /** Add a view… › Assembly (Niulang 0257): the schematic laid out on a breadboard and kept, then shown (beside the parts placed by hand, if there are). */
  const newBreadboard = (cell: string) => void s.run("Laying the parts out…", async () => {
    const it = s.items.find((i) => i.id === cell);
    if (!it) return;
    await addBreadboard((m, p) => s.client.call(m as never, p as never) as Promise<unknown>, s.me, it);
    await s.loadItems();
    openCell(cell, it.views?.includes("assembly") ? undefined : "breadboard");
  });
  /** A cell's drawing (Niulang D0174): its first, or (Add a view…) a new one; the cell opens in 3D beside it. */
  const openDrawing = (item: string, make: boolean) => void s.run(make ? "Making the drawing…" : "Opening the drawing…", async () => {
    const list = await s.client.call("niulang.drawing.list", { item });
    // Opening never makes one (batch 35 r1, E #5): a Drawing row with no drawing behind it (removed meanwhile) says so.
    if (!make && !list[0]) return void s.setError("This cell has no drawing yet: Add a view… › Drawing makes one.");
    const id = (make ? undefined : list[0]?.id) ?? (await s.client.call("niulang.drawing.create", { item })).drawing.id;
    if (make) await s.loadItems(); // its Drawing row (Q0029)
    window.dispatchEvent(new CustomEvent("niulang-panel", { detail: { id: `drawing:${id}`, params: { drawing: id } } }));
  });
  /**
   * The cell's whiteboard view (Qixi Q0031): the cell opens (the whiteboard window shows the open cell's boards), then
   * the whiteboard window on its first board; `make`: Add a view… › Whiteboard makes "Whiteboard 1" first, on purpose.
   */
  function openWhiteboardView(cell: string, make: boolean) {
    void s.run(make ? "Making the whiteboard…" : "Opening the whiteboard…", async () => {
      if (s.selected !== cell) s.open(cell);
      const call = ((m: string, p: unknown) => s.client.call(m as never, p as never)) as unknown as KbCall;
      const list = (await call("kb.whiteboard.list", { item: cell })).whiteboards;
      const id = (make ? undefined : list[0]?.id) ?? (await call("kb.whiteboard.put", { whiteboard: { id: "", name: list.length ? `Whiteboard ${list.length + 1}` : "Whiteboard 1", strokes: [], shapes: [] }, item: cell })).id;
      if (make) await s.loadItems(); // its Whiteboard row
      openWhiteboard(id);
    });
  }
  /** A view row (Q0029): 3D and Assembly open the cell in the 3D window, Drawing its drawing, Zhinü's views in Zhinü. */
  const openView = (cell: string, view: CellViewKey) => {
    const it = s.items.find((i) => i.id === cell);
    if (view === "config" && it) return openBom(it.id);
    if (viewApp(view) === "zhinu") return void (it && openInZhinu((m, p) => s.client.call(m as never, p as never) as Promise<unknown>, it, s.setError));
    if (view === "datasheet") return it && openKnowledge({ dir: it.dir, page: "datasheet" }); // its own window (Qixi Q0597)
    if (view === "drawing") return openDrawing(cell, false);
    if (view === "whiteboard") return openWhiteboardView(cell, false);
    return openCell(cell, view === "assembly" && onlyBreadboard(it) ? "breadboard" : undefined);
  };
  /** A cell's row: here when Niulang has something to show of it, else its schematic in Zhinü (Qixi Q0084). */
  const openCellRow = (id: string) => {
    const it = s.items.find((i) => i.id === id);
    return it && !opensHere(it) ? openView(id, "schematic") : openCell(id);
  };
  const onOpen = (path: string[]) => {
    const k = path.at(-1) ?? "";
    if (k.startsWith("new:")) return openCell(k.slice(4));
    if (k.startsWith(ELSEWHERE)) return void window.open(`${location.origin}${kbAddress("/")}?design=${encodeURIComponent(k.slice(ELSEWHERE.length))}`, kbWindow("qixi-zhinu"));
    const t = targetOf(path);
    if (!t) return;
    if (t.kind === "cell") return openCellRow(t.id);
    if (t.kind === "view") return openView(t.cell, t.view);
    if (t.kind === "knowledge") {
      const it = s.items.find((i) => i.id === t.cell);
      return it ? openKnowledge({ dir: it.dir }) : undefined;
    }
    // Add a cell… (M1 §2 / §3): a purple link row under the cells, like Files' "Add a folder…".
    if (t.kind === "add-cell") return askAddCell("");
  };
  const menu = (path: string[]): TreeMenuItem[] => {
    const k = path.at(-1) ?? "";
    if (k.startsWith("new:")) return [{ label: "Open in 3D", run: () => openCell(k.slice(4)) }, { label: "Dismiss", run: () => s.dismissArrived(k.slice(4)) }];
    const t = targetOf(path);
    if (t?.kind === "knowledge") return [{ label: "Open the Knowledge wiki", run: () => onOpen(path) }];
    if (t?.kind === "view") return [{ label: viewApp(t.view) === "zhinu" ? "Open in Zhinü" : "Open", run: () => openView(t.cell, t.view) }];
    if (t?.kind !== "cell") return [];
    const cell = s.items.find((i) => i.id === t.id);
    if (!cell) return [];
    if (!opensHere(cell)) return [{ label: "Open in Zhinü", run: () => openView(cell.id, "schematic") }];
    const isAsm = cell.cellKind === "assembly";
    return [
      { label: "Open in 3D", run: () => openCell(cell.id) },
      // A second 3D window on this cell, beside the first (batch 26 N3).
      { label: "Open in a new 3D window", run: () => window.dispatchEvent(new CustomEvent(NEW_VIEW_EVENT, { detail: cell.id })) },
      // An assembly made by hand whose schematic isn't in it yet (Add a view… offers only views the cell lacks).
      ...(cell.views?.includes("assembly") && cell.views.includes("schematic") && !onBreadboard(cell) ? [{ label: "Build its schematic on a breadboard", run: () => newBreadboard(cell.id) }] : []),
      { label: "New assembly…", run: () => askAssemblyForm({ kind: "new", parts: isAsm ? [] : [cell.id] }) },
      ...(isAsm ? [{ label: "Add a part…", run: () => askAssemblyForm({ kind: "add", into: cell.id }) }] : []),
      // Add to assembly (Niulang D0086): one entry per assembly in the workspace, straight to the session's assembly.add.
      ...assemblies.filter((a) => a.id !== cell.id).map((a) => ({
        label: `Add to ${a.title}`,
        run: () => void s.run("Adding…", async () => {
          await s.call("assembly.add", { assembly: a.id, item: cell.id });
          await s.loadItems();
          if (s.selected === a.id) await s.reload(a.id);
        }),
      })),
    ];
  };
  return (
    <div className="nl-workspace" aria-label="Workspace">
      <PanelInkTarget panel="workspace" view="workspace" title="Workspace" />
      <WorkspaceFinder />
      {rows.some((r) => !r.link && !r.header) || arrived.length ? (
        <ItemsTree rows={all} onOpen={onOpen} menu={menu} {...(pathTo(rows, open) ? { active: pathTo(rows, open)! } : {})} />
      ) : (
        <div className="items" role="tree" aria-label="Workspace"><p className="tree-hint">{s.error ? "" : s.items.length ? "Find a cell above to add it here." : "No cells yet."}</p><button type="button" className="link tree-add-link" onClick={() => askAddCell("")}>Add a cell…</button></div>
      )}
      <AddCell />
      <AssemblyForm />
    </div>
  );
}

/**
 * A first Workspace for someone who has none (batch 30 e3, Niulang 0228): once a cell is open, the
 * cells of its project that Niulang opens (what 0218's Workspace showed), saved as theirs. Never every cell; nothing
 * open, nothing kept: the Workspace is empty, with Add a cell….
 */
function useSeedWorkspace(open: string | undefined, kept: string[] | undefined, setMine: (next: string[]) => void) {
  const s = useNiulang();
  const [known, setKnown] = useState<boolean>();
  useEffect(() => {
    let live = true;
    s.client.call("prefs.get", {}).then((p) => live && setKnown(!!p.workspace?.cells?.length), () => undefined);
    return () => void (live = false);
  }, [s.client]);
  useEffect(() => {
    if (known !== false || kept?.length || !open) return;
    const seed = thisProject(s.items, open).filter(opensHere).map((i) => i.id);
    setKnown(true);
    setMine(seed.length ? seed : [open]);
  }, [known, kept, open, s.items.length]);
}
