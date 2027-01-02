/**
 * Finding and adding cells in Niulang (batch 26 d14, Niulang 0221; Ben, 2026-12-04: "niulang currently still has top
 * dropdown. we should make it consistent with zhinu"): the top bar's "Open a cell… ▾" went. Cells are found with the
 * Workspace's **Find a cell…** or a 3D window's **cell pill** (its white row), both the shared `CellFinder`
 * (@qixi/workbench, the one cell search); new cells come from **Add a cell…**, the shared form shell with Niulang's
 * ways: New (a part, an assembly or a sheet-metal part) and Import a file. Every change goes through the session's
 * commands (hard rule 3).
 */
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { agoWords } from "@zhinu/core";
import { CellFinder, cellName, type FinderAction, type FinderItem, lazyPanel, PhoneRows, usePhoneLayout } from "@qixi/workbench";
import { exampleActions, useExamples } from "./examples.ts";
import { type ItemRow, type NiulangState, SlotsCtx, useNiulang } from "./state.tsx";
import { showPanel } from "./panels.tsx";
import { opensHere, workspaceCells } from "./workspace-rows.ts";
import { NiulangSettingsCtx } from "./settings.tsx";

const KIND_WORD: Record<ItemRow["cellKind"], string> = { assembly: "assembly", mechanical: "part", board: "board", system: "system", cable: "cable", software: "software" };

/** Where a cell is, short, for the list's right side: its project folder, or its library. */
function whereOf(i: ItemRow): string {
  if (i.dir.startsWith("libraries/")) return `library · ${i.dir.split("/")[1]}`;
  return i.project?.folder ?? i.dir;
}

/**
 * The cells to search (batch 30 e5, Niulang 0228): the Workspace's (the person's, the open cell, the cells open in other
 * 3D windows), then Recent (opened lately, not in the Workspace, "4 min ago"), then All (every other cell in the
 * knowledge base). Only cells Niulang opens: never a Zhinü schematic. Pure, so it is unit-tested.
 */
export function finderItems(items: ItemRow[], open: string | undefined, openElsewhere: readonly string[] = [], mine: readonly string[] = [], recent: readonly { id: string; at: string }[] = [], now = Date.now()): FinderItem[] {
  const ws = new Set([...workspaceCells(items, open, mine).filter(opensHere).map((i) => i.id), ...openElsewhere]);
  const used = new Map(recent.map((r) => [r.id, r.at]));
  return items.filter(opensHere).map((i) => {
    const at = used.get(i.id);
    const group = ws.has(i.id) ? ("workspace" as const) : at ? ("recent" as const) : ("all" as const);
    // One label function with Zhinü (batch 27 e24): the name in the list, a longer title on hover.
    const nm = cellName({ id: i.id, title: i.title });
    return {
    key: `cell:${i.id}`,
    kind: "cell" as const,
    cell: i.id,
    label: nm.name,
    hint: `${nm.title ? `${nm.title} · ` : ""}${KIND_WORD[i.cellKind][0]!.toUpperCase()}${KIND_WORD[i.cellKind].slice(1)} · ${whereOf(i)}`,
    words: [i.id, KIND_WORD[i.cellKind]],
    group,
    note: group === "recent" && at ? agoWords(at, now) : whereOf(i),
    ...(at ? { at: Date.parse(at) } : {}),
    };
  });
}

/** The person's Workspace cells and recently opened cells, from their prefs. */
export function useKept(): { mine: string[]; recent: { id: string; at: string }[]; add(id: string): boolean } {
  const v = useContext(NiulangSettingsCtx);
  const mine = v?.prefs.workspace?.cells ?? [];
  return {
    mine,
    recent: v?.prefs.recent?.niulang ?? [],
    add: (id) => {
      if (!v || mine.includes(id)) return false;
      v.setPrefs({ workspace: { cells: [...mine, id] } });
      return true;
    },
  };
}

/** The cells the other 3D windows show (they count as the Workspace's). */
function useOpenElsewhere(s: NiulangState): string[] {
  const slots = useContext(SlotsCtx);
  return slots.filter((x) => x !== s && x.selected).map((x) => x.selected!);
}

// ── Add a cell ──────────────────────────────────────────────────────────────

/** Open the Add a cell form (in the Workspace), with a name already in it (Find a cell's Create "…"…). */
export const ADD_CELL_EVENT = "niulang-add-cell";
let asked: { name: string; way: Way } | undefined;
export function askAddCell(name = "", way: Way = "new"): void {
  asked = { name, way };
  showPanel("items");
  window.dispatchEvent(new Event(ADD_CELL_EVENT));
}

/** What was asked for, once: the form fills itself with it. */
export function takeAsked(): typeof asked {
  const a = asked;
  asked = undefined;
  return a;
}

/** The actions under Find a cell's matches. */
export function finderActions(typed: string): FinderAction[] {
  return [
    ...(typed ? [{ id: "create", label: `Create "${typed}"…`, run: () => askAddCell(typed) }] : []),
    { id: "add-cell", label: "Add a cell…", run: () => askAddCell("") },
  ];
}

export type Way = "new" | "step" | "example";

const AddCellBody = lazyPanel(() => import("./add-cell.tsx"), "AddCellBody", null);

/** Under the Workspace's tree: the form (add-cell.tsx), loaded when it is first asked for. */
export function AddCell() {
  const [on, setOn] = useState(!!asked);
  useEffect(() => {
    const ask = () => setOn(true);
    window.addEventListener(ADD_CELL_EVENT, ask);
    return () => window.removeEventListener(ADD_CELL_EVENT, ask);
  }, []);
  return on ? <AddCellBody /> : null;
}

// ── Find a cell (the Workspace's field and a window's pill) ─────────────────

/**
 * The Workspace's Find a cell… (M1 §2 mark 4, §3): the pick joins the Workspace and opens nothing (batch 30 e6, Niulang
 * 0228, as Zhinü's D0500): no 3D window changes its cell; a click on its row opens it.
 */
export function WorkspaceFinder() {
  const s = useNiulang();
  const elsewhere = useOpenElsewhere(s);
  const kept = useKept();
  const examples = useExamples();
  return (
    <div className="items-filter-wrap">
      <CellFinder
        items={finderItems(s.items, s.selected, elsewhere, kept.mine, kept.recent)}
        label="Find a cell"
        actions={(typed) => [...finderActions(typed), ...exampleActions(examples.list, typed, (id) => void examples.add(id))]}
        onPick={(it) => void kept.add(it.cell)}
      />
    </div>
  );
}

/**
 * A 3D window's white row (M1 §3 mark 1): its cell as a pill; a click turns it into Find a cell, and the pick opens in
 * this window. A new, empty window (the 3D button) starts with the search open and focused. Fit stays in the bottom
 * toolbar (F), not here.
 */
const FIND_LABEL = "Open a cell in this window";

export function CellRow({ searchFirst, find, rows }: { searchFirst?: number | undefined; /** The rows a low window folded, a word each (panels.tsx). */ rows?: ReactNode; /** Find in the cell, from the page around it (Qixi Q0099). */ find?: ReactNode }) {
  const s = useNiulang();
  const elsewhere = useOpenElsewhere(s);
  const kept = useKept();
  const examples = useExamples();
  // Searching at first only in a new, empty window (the 3D button); the first window with nothing open shows
  // "No cell open" as its pill (its list would cover the pane's Pad a sketch / New sketch).
  const [searching, setSearching] = useState(!!searchFirst);
  const selectedNow = useRef(s.selected);
  selectedNow.current = s.selected;
  useEffect(() => { if (searchFirst) setSearching(true); }, [searchFirst]);
  // A cell picked (here, the Workspace, a chat command): the pill shows it.
  useEffect(() => { if (s.selected) setSearching(false); }, [s.selected]);
  // The pill takes the focus back after Esc (it is drawn again in the field's place).
  const pillRef = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false), phone = usePhoneLayout();
  // When a new, empty window opened its search by itself (not a click on the pill).
  const openedAt = useRef(searchFirst ? Date.now() : 0);
  useEffect(() => { if (searchFirst) openedAt.current = Date.now(); }, [searchFirst]);
  useEffect(() => {
    if (searching || !refocus.current) return;
    refocus.current = false;
    pillRef.current?.focus();
  }, [searching]);
  // While searching, a press anywhere else on the page closes it, and so does Esc with the focus in this row or nowhere
  // (batch 31 f6 review fix 1): the field's own blur and Esc aren't enough once the focus has left it (a new window's
  // dock moving it, or a click in the first moments that the blur rule ignores).
  const rowRef = useRef<HTMLDivElement | null>(null);
  const stop = (focusPill: boolean) => {
    setSearching(false);
    if (focusPill) refocus.current = true;
  };
  useEffect(() => {
    const win = rowRef.current?.ownerDocument.defaultView;
    if (!searching || !win) return;
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (rowRef.current?.contains(t) || t.closest?.(`[aria-label="${FIND_LABEL}: matches"]`))) return;
      stop(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      const a = win.document.activeElement;
      if (a && a !== win.document.body && !rowRef.current?.contains(a)) return; // Esc meant for something else
      stop(true);
    };
    win.addEventListener("pointerdown", away, true);
    win.addEventListener("keydown", esc, true);
    return () => (win.removeEventListener("pointerdown", away, true), win.removeEventListener("keydown", esc, true));
  }, [searching]);
  const cell = s.items.find((i) => i.id === s.selected);
  const name = (cell ? cellName({ id: cell.id, title: cell.title }).name : s.selected) || "No cell open";
  return (
    <PhoneRows order={1} inPlace={!s.selected} about={s.selected ? name : undefined}>
    <div className="cell-row" data-testid="cell-row" ref={rowRef}>
      {searching ? (
        <>
        <CellFinder
          items={finderItems(s.items, s.selected, elsewhere, kept.mine, kept.recent)}
          label={FIND_LABEL}
          placeholder="Open a cell here: name or initials"
          whenEmpty="workspace"
          autoFocus
          actions={(typed) => [
            // A configurable cell (Qixi Q0007; BOM & configs Q0022): its configs, to show another in this window.
            ...(s.model?.row ? s.model.row.rows.map((r) => ({ id: `row:${r}`, label: `Config ${r}${r === s.model!.row!.row ? " (shown)" : ""}`, run: () => s.showRow(r) })) : []),
            ...finderActions(typed),
            ...exampleActions(examples.list, typed, (id) => void examples.add(id)),
          ]}
          onPick={(it) => s.open(it.cell)}
          // Closes like any menu, even in a new, empty window (batch 31 f6, Zhinü's pill too): Esc and a click elsewhere
          // close it, and its pill ("No cell open ▾") opens it again. A pick keeps it until the cell has opened. Esc
          // hands the focus back to the pill; a click elsewhere leaves it where it went.
          onClose={(how) => {
            if (how === "pick") return setSearching(!selectedNow.current);
            // A new window's dock moves the focus about for a moment after it opens itself: that isn't a click elsewhere.
            if (how === "blur" && Date.now() - openedAt.current < 800) return;
            setSearching(false);
            if (how === "escape") refocus.current = true;
          }}
        />
        {/* The pill's second click (batch 31 f6 review fix 2): the field stands where the pill was, so a word beside it closes it. */}
        <button type="button" className="mini" data-testid="cell-search-close" onClick={() => stop(true)} title="Close the search (Esc)">Close</button>
        </>
      ) : (
        <button ref={pillRef} type="button" className="chip cell-pill" data-testid="cell-pill" onClick={() => setSearching(true)} title={`${cell ? `${KIND_WORD[cell.cellKind]} · ${whereOf(cell)}` : name}: click to open another cell in this window`} aria-label={`${name}: open another cell in this window`}>
          {name}{s.model?.row && s.model.id === s.selected ? <span className="win-cell-row" data-row={s.model.row.row}> · {s.model.row.row}</span> : null}{s.model?.rowError && s.model.id === s.selected ? <span className="win-cell-row" data-row-error title={`Its table: ${s.model.rowError}`}> · table not read</span> : null}<span className="caret" aria-hidden="true">▾</span>
        </button>
      )}
      {/* On a phone: pick the open cell in the search (Ben, 2026-12-31: not in the menu). */}
      {!searching && !phone && s.slot.given?.follow && <button type="button" className="mini" data-testid="cell-follow" onClick={s.slot.given.follow} title="This window stays on its own cell: show the open cell again, and follow it">Follow the open cell</button>}
      {!searching && rows}
      {!searching && find}
    </div>
    </PhoneRows>
  );
}
