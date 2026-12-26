/**
 * Finding and adding cells in Niulang (batch 26 d14, Niulang 0221; Ben, 2026-12-04: "niulang currently still has top
 * dropdown. we should make it consistent with zhinu"): the top bar's "Open a cell… ▾" went. Cells are found with the
 * Workspace's **Find a cell…** or a 3D window's **cell pill** (its white row), both the shared `CellFinder`
 * (@qixi/workbench, the one cell search); new cells come from **Add a cell…**, the shared form shell with Niulang's
 * ways: New (a part, an assembly or a sheet-metal part) and Import a file. Every change goes through the session's
 * commands (hard rule 3).
 */
import { useContext, useEffect, useRef, useState } from "react";
import { rectangleSketch, meshSizeWords } from "@niulang/core";
import { agoWords, amongOthers } from "@zhinu/core";
import { AddCellForm, CellFinder, cellName, ChipChoice, type FinderAction, type FinderItem, FormField } from "@qixi/workbench";
import { exampleActions, useExamples } from "./examples.ts";
import { askNewPart } from "./pad-form.tsx";
import { sheetAddonOn } from "./forms.tsx";
import { type ItemRow, type NiulangState, SlotsCtx, useNiulang } from "./state.tsx";
import { showPanel } from "./panels.tsx";
import { opensHere, workspaceCells } from "./workspace-rows.ts";
import { NiulangSettingsCtx } from "./settings.tsx";
import { VIEW_IDS } from "./windows.ts";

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
  const ws = new Set([...workspaceCells(items, open, mine).map((i) => i.id), ...openElsewhere]);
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
function useKept(): { mine: string[]; recent: { id: string; at: string }[]; add(id: string): boolean } {
  const v = useContext(NiulangSettingsCtx);
  const mine = v?.prefs.workspace?.niulang ?? [];
  return {
    mine,
    recent: v?.prefs.recent?.niulang ?? [],
    add: (id) => {
      if (!v || mine.includes(id)) return false;
      v.setPrefs({ workspace: { niulang: [...mine, id] } }); // Niulang's list only: the server keeps the other apps' (review fix 6)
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

/** The actions under Find a cell's matches. */
export function finderActions(typed: string): FinderAction[] {
  return [
    ...(typed ? [{ id: "create", label: `Create "${typed}"…`, run: () => askAddCell(typed) }] : []),
    { id: "add-cell", label: "Add a cell…", run: () => askAddCell("") },
  ];
}

/** A cell id from its name: lowercase letters, digits and dashes, not taken yet. */
export function idFor(name: string, taken: ReadonlySet<string>): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "cell";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

type Way = "new" | "step" | "example";
type Kind = "part" | "assembly" | "sheet";

/** An STL or OBJ doesn't say its unit (Niulang 0242): its size as numbers, read here, so the form can show both. */
function useMeshSize(file: File | undefined): { asks: boolean; size?: number[]; error?: string } {
  const [r, setR] = useState<{ of: File; size?: number[]; error?: string }>();
  const asks = !!file && /\.(stl|obj)$/i.test(file.name);
  useEffect(() => {
    if (!file || !asks) return;
    let live = true;
    void (async () => {
      const { meshFormatOf, rawBox, readMeshFile } = await import("@qixi/step/mesh");
      const b = rawBox(readMeshFile(new Uint8Array(await file.arrayBuffer()), meshFormatOf(file.name)!));
      if (live) setR({ of: file, size: b.max.map((x, k) => x - b.min[k]!) });
    })().catch((e: unknown) => live && setR({ of: file, error: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, [file, asks]);
  return { asks, ...(r && r.of === file ? { ...(r.size ? { size: r.size } : {}), ...(r.error ? { error: r.error } : {}) } : {}) };
}

/** Niulang's Add a cell form (M1 §2's shape with Niulang's ways): under the Workspace tree. */
export function AddCell() {
  const s = useNiulang();
  const [open, setOpen] = useState(false);
  const [way, setWay] = useState<Way>("new");
  const [kind, setKind] = useState<Kind>("part");
  const [name, setName] = useState("");
  const [project, setProject] = useState<string>("");
  const [thick, setThick] = useState("1.5");
  const [file, setFile] = useState<File>();
  const mesh = useMeshSize(file);
  const [unit, setUnit] = useState<"mm" | "inch">();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const openProject = s.items.find((i) => i.id === s.selected)?.project?.folder ?? "";
  const kept = useKept();
  const examples = useExamples();
  const [example, setExample] = useState<string>();
  const picked = examples.list?.find((x) => x.id === example) ?? examples.list?.[0];
  // Asked before the form was mounted (the Files window opening): taken when it mounts.
  useEffect(() => {
    const take = () => {
      if (!asked) return;
      setName(asked.name);
      setWay(asked.way);
      asked = undefined;
      setKind("part"); setError(undefined); setFile(undefined); setUnit(undefined);
      // Where people sign in (Q-a2), not into another person's project unasked.
      if (amongOthers(s.client.hello.access)) {
        setProject("");
        void s.client.call("projects.list", {}).then((l) => l.some((p) => p.folder === openProject && !p.others) && setProject((now) => now || openProject), () => undefined);
      } else setProject(openProject);
      setOpen(true);
    };
    take();
    window.addEventListener(ADD_CELL_EVENT, take);
    return () => window.removeEventListener(ADD_CELL_EVENT, take);
  }, [openProject]);
  if (!open) return null;
  const projects = [...new Map(s.items.flatMap((i) => (i.project ? [[i.project.folder, i.project.title] as const] : []))).entries()];
  const taken = new Set(s.items.map((i) => i.id));
  const close = () => setOpen(false);
  // A new cell joins the Workspace and opens nothing (batch 30 e6, Niulang 0228): a click on its row opens it.
  const added = (id: string) => kept.add(id);
  const submit = async () => {
    setError(undefined);
    setBusy(true);
    try {
      if (way === "example") {
        const failed = picked && (await examples.add(picked.id));
        if (failed) throw new Error(failed);
        return void close();
      }
      if (way === "step") {
        if (!file) throw new Error("Choose a file first");
        const data = await new Promise<string>((ok, no) => {
          const r = new FileReader();
          r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
          r.onerror = () => no(r.error);
          r.readAsDataURL(file);
        });
        const r = await s.call("step.import", { file: file.name, data, ...(mesh.asks && unit ? { unit } : {}), ...(name.trim() ? { title: name.trim() } : {}), ...(project ? { project } : {}) });
        await s.loadItems();
        close();
        return void added(r.item);
      }
      const title = name.trim();
      if (!title) throw new Error("Give it a name");
      const id = idFor(title, taken);
      if (kind === "assembly") {
        const a = await s.call("assembly.create", { title, id, parts: [], ...(project ? { project } : {}) });
        await s.loadItems();
        close();
        return void added(a.item.id);
      }
      if (kind === "sheet") {
        // A sheet-metal part starts as a plate (a base flange from a rectangle), then the sheet metal tools add flanges.
        const t = Number(thick);
        if (!(t > 0)) throw new Error("The thickness is a number of mm above 0");
        await s.call("feature.add", { item: id, itemTitle: title, ...(project ? { project } : {}), feature: { feature: "base-flange", title: "Plate", sketch: (({ id: _id, ...r }) => r)(rectangleSketch({ id: "x", title: "Plate", width: 100, height: 60, at: [-50, -30] })) as never, thickness: t } });
        await s.loadItems();
        close();
        return void added(id);
      }
      // A part: Pad a sketch, in the 3D window's feature pane, with the name in it (its first pad makes the part).
      close();
      s.open("");
      showPanel(VIEW_IDS[s.slot.index] ?? "view");
      requestAnimationFrame(() => askNewPart(title, project || undefined));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const sheetOff = !sheetAddonOn();
  return (
    <AddCellForm
      ways={[{ id: "new", label: "New" }, { id: "step", label: "Import a file" }, ...(examples.list?.length ? [{ id: "example", label: "Example" }] : [])]}
      way={way}
      onWay={(w) => (setWay(w as Way), setError(undefined))}
      note={way === "example" ? "Copied into your knowledge base, and opened on a breadboard" : way === "new" && kind === "part" ? "Opens Pad a sketch in the 3D window: its first pad makes the part" : "Joins the Workspace: click it there to open it"}
      submitLabel={way === "example" ? (picked?.cell ? "Open" : "Add and open") : way === "step" ? "Import" : "Create"}
      canSubmit={way === "example" ? !!picked : way === "step" ? !!file && (!mesh.asks || !!unit) && !mesh.error : !!name.trim()}
      busy={busy}
      error={error}
      onSubmit={() => void submit()}
      onCancel={close}
    >
      {way === "example" ? picked && (
        <>
          <FormField label="Example"><ChipChoice<string> label="Example" value={picked.id} onChange={setExample} options={(examples.list ?? []).map((x) => ({ id: x.id, label: x.title, title: x.text }))} /></FormField>
          <p className="muted">{picked.text}</p>
        </>
      ) : way === "new" ? (
        <>
          <FormField label="Name"><input className="field-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Hat bracket" aria-label="Name" /></FormField>
          <FormField label="Kind" {...(kind === "sheet" && sheetOff ? { hint: "Sheet metal is an add-on that is off: turn it on in Settings → Add-ons" } : {})}>
            <ChipChoice label="Kind" value={kind} onChange={(v) => setKind(v as Kind)} options={[{ id: "part", label: "Part" }, { id: "assembly", label: "Assembly" }, { id: "sheet", label: "Sheet-metal part" }]} />
          </FormField>
          {kind === "sheet" && (
            <FormField label="Thickness (mm)" hint="It starts as a 100 × 60 mm plate; add flanges and bends with the sheet metal tools.">
              <input className="field-input" value={thick} onChange={(e) => setThick(e.target.value)} aria-label="Thickness (mm)" size={6} />
            </FormField>
          )}
        </>
      ) : (
        <>
          <FormField label="File" hint="STEP, or a mesh: STL, OBJ, 3MF">
            <input ref={fileRef} type="file" accept=".step,.stp,.stl,.obj,.3mf,.STEP,.STP,.STL,.OBJ,.3MF" aria-label="File to import" onChange={(e) => { const f = e.target.files?.[0]; setFile(f); setUnit(undefined); if (f && !name.trim()) setName(f.name.replace(/\.(step|stp|stl|obj|3mf)$/i, "")); }} />
          </FormField>
          {mesh.asks && (
            <FormField label="Its numbers are in" hint={mesh.error ?? (mesh.size ? "The file doesn't say its unit: pick the size the part really has" : "Reading its size…")}>
              <ChipChoice label="Unit" value={unit ?? ""} onChange={(v) => setUnit(v as "mm" | "inch")} options={(["mm", "inch"] as const).map((u) => ({ id: u, label: mesh.size ? `${u}: ${meshSizeWords(mesh.size.map((x) => (u === "inch" ? 25.4 * x : x)))}` : u }))} />
            </FormField>
          )}
          <FormField label="Name" hint="Leave it as the file's name, or give it another"><input className="field-input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" /></FormField>
        </>
      )}
      {way !== "example" && <FormField label="Project">
        <select className="field-input" value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
          {projects.map(([folder, title]) => <option key={folder} value={folder}>{title}</option>)}
          <option value="">(a project of its own)</option>
        </select>
      </FormField>}
      {way === "new" && kind !== "part" && name.trim() && <div className="muted add-cell-hint">Saved as {project ? `${project}/` : ""}{idFor(name, taken)}</div>}
    </AddCellForm>
  );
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
        placeholder="Find a cell…"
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

export function CellRow({ searchFirst }: { searchFirst?: number | undefined }) {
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
  const refocus = useRef(false);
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
    </div>
  );
}
