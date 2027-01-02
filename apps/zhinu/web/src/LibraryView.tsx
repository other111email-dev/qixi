/**
 * The library view (D0216, replacing the toolbar's Parts button): Cadence's
 * left-to-right browse, Library › Category › Cell › View, with Altium's
 * previews and an info card. Ben, 2026-11-24: "i like cadence's left to right
 * very logical top down from library flow down to cell view / can we use that
 * layout, but like altium, where virtuoso just shows a very plain browser that
 * less technical users might get scared of, also add that view of the symbols,
 * layout, info card?"
 *
 * - A search box over every library, and the path `library › category › cell › view`.
 * - Library: the design's stack in order with each one's policy, then the
 *   workspace's other libraries. It is the one place the stack is edited
 *   (D0239, which took it out of the session map): the chosen library's
 *   policy chips (prefer / fallback / never), ↑ ↓ and × (out of the stack, the
 *   folder stays), ＋ Add library and ＋ New library. Each change is one
 *   `libraries.setStack` (or `libraries.create`) command, one undo step
 *   (D0214, LibraryStack.tsx / library-stack.ts); the generic library has no
 *   "never" and no ×. Offline the stack shows read-only.
 * - Category: the cells' kinds, with counts. Cell: a small symbol each.
 * - View: Symbol, Footprint, Model, Datasheet, Sourcing, each ✓ or – (D0217).
 * - Below: Inputs | Output | card (D0376); the Output is **one pane, the view
 *   picked in View** (batch 18, D0382): the symbol (the sheet's own renderer), the
 *   footprint (generated, or the board's drawing of KiCad's), the model, the
 *   datasheet or sourcing. The layout (search, path, columns, splitters, the
 *   lower part filling the height) is @qixi/workbench's LibraryFrame, shared
 *   with Niulang.
 * - In a small window (batch 11 item 5) the Add to library form and a picked
 *   cell's view open below the columns, out of sight: they scroll into view
 *   (reveal.ts) and the form's Name field takes the focus.
 * - The info card: status, description, parameters, the parts of this design
 *   bound to it, Place (it follows the cursor on the schematic and is placed
 *   with `libraries.place`), Ask about this part. Opened from a part's card,
 *   the main button is "Bind R1 to this" (D0218): `part.bind` as a dry run
 *   first, shown as the change it would make, then applied.
 *
 * Every read is a session method (libraries.list / cells / cell / find,
 * footprint.get); every change a command (hard rule 3). Offline (no session
 * server) it says so: libraries live in the workspace.
 */
import { DatasheetRecords } from "./DatasheetRecords.tsx";
import { CellModel3D, FootprintModel3D } from "./CellModel3D.tsx";
import { openCellWindow } from "./ItemsPanel.tsx";
import { amongOthers, cellDefaultPackage, cellPackages, GENERIC_LIBRARY, PACKAGE_PARAM, KICAD_LIBRARY, kicadLibrariesHowTo, withInstalled, NPORT_CELL, type ReconfigureResult, type CellSummary,  type LibraryCell, type LibraryInfo, librariesOf, genericSimWords, normalizeStack, parametricCell, styledSymbol, type PartKind, type BindResult, type SessionClient, type TestbenchListing } from "@zhinu/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { stackEdits } from "./library-stack.ts";
import { StackTools } from "./LibraryStack.tsx";
import { reveal } from "./reveal.ts";
import { askInChat } from "./ask-about.tsx";
import { type AddRequest, AddToLibraryForm, NewLibraryForm } from "./LibraryAuthor.tsx";
import { openSymbolEditor } from "./symbol-editor/open.ts";
import { NPortEditor, nportParameters, nportPreview, type NPortValue, rowsOfPorts } from "./NPortEditor.tsx";
import { useZhinu } from "./context.tsx";
import { GenericStyleChips, useGenericStyle } from "./GenericStyleChips.tsx";
import { KIND_NAME } from "./kind-names.ts";
import { categoryName, JLC_PARTS, type LibraryTagField, onlyTagged, partNumbers, publicLibrary, samePart, withJlcParts } from "@zhinu/core";
import { FootprintBox, PlacedPartViews, placedPart, placedPartByRef } from "./PartViews.tsx";
import { SymbolDrawing } from "./SymbolDrawing.tsx";
import { useSharedVersion } from "./shared-versions.ts";
import { SharedVersion } from "./SharedVersion.tsx";
import { FootprintView } from "./FootprintView.tsx";
import { CellFacts, CellInputs, CellTags, PartNumbers, TagFilter, footprintCaption, GetLibraries, LibraryFrame, MaskFacts, maskedPlaceNote, ModelNotReported, phoneLayout, useCellOutput, useMasks, usePoint, useSharedLibrary } from "@qixi/workbench";
import { showOnSchematic } from "./show.ts";
import { openKnowledge } from "./knowledge-open.ts";
import { openDatasheet, openTab } from "./workbench/tabs.ts";

export { type LibraryRequest, openLibrary } from "./library-open.ts";
import { type LibraryRequest, openLibrary } from "./library-open.ts";

export { categoryOfPart, libraryActions } from "./library-actions.tsx";
import { categoryOfPart } from "./library-actions.tsx";

/** R, C and L need no Sim fields: the simulator takes them from the value (KiCad 9 eeschema/sim/sim_model.cpp, SIM_MODEL::InferSimModel). */
/** One model entry in words (Qixi Q0020): level, language, where it came from, its last checks, a link. */
function modelEntryLine(e: Record<string, unknown>): string {
  const src = (e["source"] ?? {}) as { kind?: string };
  const v = e["validation"] as { pass?: boolean } | undefined;
  const link = e["link"] as { cell?: string; entry?: string } | undefined;
  const form = e["form"] === "kicad" ? "KiCad Sim fields" : String(e["language"] ?? e["form"] ?? "");
  return [e["level"], form, src.kind ? `from ${src.kind}` : "", link ? `link to ${link.cell}:${link.entry}` : v ? (v.pass ? "last checks pass" : "last checks fail") : e["form"] === "kicad" ? "" : "not validated", e["limits"] ? `leaves out: ${String(e["limits"])}` : ""].filter(Boolean).join(" · ");
}
/** How a cell simulates with no Sim fields, in words (R / C / L; the generic sources, switch, battery and fuse, D0511). */
const inferred = (c: LibraryCell) => genericSimWords(c);

type ViewId = "symbol" | "footprint" | "model" | "datasheet" | "sourcing" | "model3d" | "benches" | "knowledge";
/** A cell off the board (Qixi Q0023, b6): no footprint; Footprint says what it plugs into. */
const offBoard = (c: LibraryCell) => c.board === "off";
const hasFootprint = (c: LibraryCell) => Object.keys(cellPackages(c)).length > 0;
/** A mechanical cell (a Niulang part saved as a cell, Niulang D0216): a 3D view and no symbol drawn. */
const mechanicalOnly = (c: LibraryCell) => !!c.views.model3d && !c.symbol.pins.length && !c.symbol.graphics.length;
const VIEWS: { id: ViewId; label: string; has(c: LibraryCell): boolean; title: string }[] = [
  { id: "symbol", label: "Symbol", has: (c) => !mechanicalOnly(c), title: "The schematic symbol" },
  { id: "footprint", label: "Footprint", has: (c) => hasFootprint(c) || offBoard(c), title: "The footprint of each package (KiCad's footprint libraries); an off-board part says what it plugs into" },
  { id: "model", label: "Model", has: (c) => !!c.model || !!c.models?.length || !!inferred(c), title: "The simulation models: the cell's model entries (Qixi Q0020)" },
  { id: "datasheet", label: "Datasheet", has: (c) => !!c.datasheet || !!c.datasheetFile, title: "The datasheet: the maker's PDF and its reading, kept in the cell's datasheet view (Qixi Q0023)" },
  { id: "sourcing", label: "Sourcing", has: (c) => !!(c.sourcing?.mpn || c.sourcing?.lcsc), title: "Manufacturer, MPN, LCSC and distributors" },
  { id: "model3d", label: "3D model", has: (c) => !!c.views.model3d || hasFootprint(c), title: "The part in 3D (a Niulang part's cell: its stored STEP or its preview at the defaults); without one, its footprint's 3D model, labelled" },
  { id: "benches", label: "Benches", has: () => true, title: "The testbenches that test this part or that it fits (in libraries/testbenches/ or a project, Qixi Q0045), with its runs on each: never placed as parts" },
  // The part's Knowledge wiki (Qixi Q0043, batch 38 b6): experience with the part, its notes; opens the Knowledge window.
  { id: "knowledge", label: "Knowledge", has: () => true, title: "The part's Knowledge wiki: what it is, how it's used, what people learned using it (From experience), its notes and their history" },
];

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
/** A phone has no Esc: its Tools have Select. */
const placeWords = (what: string) => (phoneLayout() ? `Tap the schematic to place ${what}. Select, in the tools at the bottom, stops.` : `Click on the schematic to place ${what} (Esc to stop).`);

/** One object for the same cell and tag: what reads it does so again only when one changes. */
const narrow = new WeakMap<LibraryCell, Map<string, LibraryCell>>();
function narrowed(c: LibraryCell, tag: string | undefined, fields: LibraryTagField[] | undefined): LibraryCell {
  if (!tag) return c;
  const had = narrow.get(c) ?? new Map<string, LibraryCell>();
  narrow.set(c, had);
  const key = JSON.stringify([tag, fields]);
  if (!had.has(key)) had.set(key, onlyTagged(c, tag, fields));
  return had.get(key)!;
}

/** The parts of the open design bound to a cell (D0207 bindings), by designator. */
function boundParts(project: ReturnType<typeof useZhinu>["project"], library: string, cell: string): { ref: string; uuid: string }[] {
  if (!project) return [];
  const b = librariesOf(project).bindings;
  const out: { ref: string; uuid: string }[] = [];
  for (const d of Object.values(project.sheets))
    for (const s of d.symbols) {
      const x = b[s.uuid];
      if (x && samePart(x, { library, cell })) out.push({ uuid: s.uuid, ref: s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?" });
    }
  return out.sort((a, c) => a.ref.localeCompare(c.ref, undefined, { numeric: true }));
}

/** A KiCad installed-library cell's category: its KiCad library ("Oscillator" of "Oscillator:XO32"). */
const kicadCategory = (library?: string, cell?: string) => (library === KICAD_LIBRARY && cell?.includes(":") ? cell.slice(0, cell.indexOf(":")) : "");

/**
 * A generic part's notice (batch 18 item 13, D0383; Ben: "a big triangle ! exclamation mark caution sign, with
 * text explainin how once you place a generic part in the schematic, you will need to bind it to a real part"):
 * what a generic part is and how it becomes buildable, and which families implement it (each opens it). No list
 * of real parts and no bind button here: binding is done from a placed part (its card or right-click).
 */
function GenericNotice({ spec, implementers, onOpen }: { spec: LibraryCell; implementers: CellSummary[] | undefined; onOpen(c: CellSummary): void }) {
  return (
    <div className="caution-note" role="note" aria-label="Generic part">
      <span className="caution-sign" aria-hidden="true">⚠</span>
      <div>
        <b>Generic part</b>: a placeholder for the schematic. After you place it, bind each placed part to a real part that implements it (right-click the part → Bind to a real part, or its card). The release check lists parts still generic.
        <div className="caution-links" aria-label="Families implementing it">
          {implementers === undefined ? <span className="muted">Looking for families that implement {spec.name}…</span>
            : !implementers.length ? <span className="muted">No family in your libraries implements {spec.name} yet.</span>
            : <>{implementers.length} {implementers.length === 1 ? "family implements" : "families implement"} {spec.name}: {implementers.map((c, i) => <span key={`${c.library}:${c.name}`}>{i ? ", " : ""}<button className="link" onClick={() => onOpen(c)} title={`${c.library}: ${c.description}`}>{c.name}</button></span>)}</>}
        </div>
      </div>
    </div>
  );
}

export function LibraryView({ req }: { req: LibraryRequest }) {
  const z = useZhinu();
  const client = z.src.mode === "live" ? z.src.client : undefined;
  const dark = z.dark;
  const [libs, setLibs] = useState<LibraryInfo[]>([]);
  // KiCad's libraries are in the stack, last, when KiCad is installed and the design doesn't place them (D0335).
  const stack = withJlcParts(withInstalled(normalizeStack(librariesOf(z.project ?? {}).stack), libs.some((l) => l.name === KICAD_LIBRARY)), libs.some((l) => l.name === JLC_PARTS));
  const stackKey = JSON.stringify(stack);
  /** An unbound part's link selects no library or category (batch 14 item 22): Choose a library part… picks them. */
  const unboundAsked = !!req.part && !req.library && !placedPart(z.project, req.part)?.binding;
  const [library, setLibrary] = useState(req.library ?? (unboundAsked ? "" : stack[0]?.library ?? GENERIC_LIBRARY));
  /**
   * Opened before the design had loaded (the Library button right after the page opens): the default above came from an
   * empty stack. When the design lands, start on its stack's first library instead, unless the person picked one already.
   */
  const defaultWithoutDesign = useRef(z.project ? undefined : library);
  useEffect(() => {
    const was = defaultWithoutDesign.current;
    if (was === undefined || !z.project) return;
    defaultWithoutDesign.current = undefined;
    if (!req.library && !req.part && library === was) setLibrary(stack[0]?.library ?? GENERIC_LIBRARY);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [z.project]);
  /** A kind, or for KiCad's library one of KiCad's libraries ("Oscillator"). */
  const [category, setCategory] = useState<string>(req.kind ?? kicadCategory(req.library, req.cell));
  const [kicadCats, setKicadCats] = useState<{ name: string; count: number }[]>([]);
  const [cells, setCells] = useState<CellSummary[]>([]);
  /** The tag picked, and the library whose tag it is: in another library it filters nothing (Qixi Q0580). */
  const [tagPick, setTagPick] = useState<{ library: string; tag: string }>();
  const [cellName, setCellName] = useState(req.cell ?? "");
  const [cell, setCell] = useState<LibraryCell>();
  const [view, setView] = useState<ViewId>("footprint");
  const [pkg, setPkg] = useState("");
  /** The other inputs (D0376): values given for the cell's parameters, over their defaults. `package` is `pkg`. */
  const [vals, setVals] = useState<Record<string, string>>({});
  /** The inputs chosen here by hand: a swap sends only these, the rest is what the part on the sheet has (D0585). */
  const [typed, setTyped] = useState<ReadonlySet<string>>(new Set());
  const [text, setText] = useState("");
  const [found, setFound] = useState<CellSummary[]>();
  /**
   * Choosing a part for a placed generic one (bindTo, batch 18 item 13, D0383): the families in the stack that
   * implement the spec, else the real parts of its kind; listed in the Cell column. The only bind list.
   */
  const [real, setReal] = useState<{ title: string; items: { library: string; cell: string; tag: string; title: string }[] }>();
  /** The families that implement the picked spec cell (its notice links them). */
  const [implementers, setImplementers] = useState<CellSummary[]>();
  const [adding, setAdding] = useState(false);
  const [bindTo, setBindTo] = useState(req.bind);
  const [dry, setDry] = useState<BindResult>();
  const [tick, setTick] = useState(0);
  /** ＋ New library (D0231) and the Add to library form. */
  const [newLib, setNewLib] = useState(false);
  /** Get libraries (Qixi Q0577): open on the click, or when an agent asks for them. */
  const [getting, setGetting] = useState(false);
  const [shared] = useSharedLibrary(client);
  const sharedRef = useRef<HTMLDivElement>(null);
  useEffect(() => void (shared?.asks.length && setGetting(true)), [shared?.asks.length]);
  useEffect(() => {
    if (!getting) return;
    const id = requestAnimationFrame(() => reveal(viewRef.current, sharedRef.current));
    return () => cancelAnimationFrame(id);
  }, [getting]);
  const [addReq, setAddReq] = useState<AddRequest | undefined>(req.add);
  /** The n-port block's editor (D0232): configuring the cell before Place, or a placed block (`editing`). */
  const [np, setNp] = useState<NPortValue>();
  const [editing, setEditing] = useState<{ ref: string; uuid: string }>();
  const [change, setChange] = useState<ReconfigureResult>();
  /** A placed part's library link (D0301): the part as it is in the design, until a cell is picked. */
  const [shown, setShown] = useState(req.part);
  const editingRef = useRef<string | undefined>(undefined);
  const here = shown ? placedPart(z.project, shown) : undefined;
  const shownRef = useRef(here);
  shownRef.current = here;
  editingRef.current = editing?.uuid;
  /** The scrolling view, the Add to library form's box and a cell's view below the columns (reveal.ts, batch 11 item 5). */
  const viewRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  /** Open a placed block in the editor: its pins read back from its symbol, each row remembering its pin number. */
  const openEdit = (ref: string) => {
    const p = z.project;
    if (!p) return;
    for (const sheet of Object.values(p.sheets))
      for (const s of sheet.symbols) {
        if ((s.annotations[0]?.reference ?? s.fields["Reference"]) !== ref) continue;
        const b = librariesOf(p).bindings[s.uuid];
        const lib = sheet.libSymbols[s.libId];
        if (!lib || b?.library !== GENERIC_LIBRARY || b.cell !== NPORT_CELL) return toast(`${ref} isn't an n-port block.`);
        const pins = [...lib.pins].sort((a, c) => Number(a.number) - Number(c.number));
        const side = (a: number) => (((a % 360) + 360) % 360 === 0 ? "left" : ((a % 360) + 360) % 360 === 180 ? "right" : ((a % 360) + 360) % 360 === 270 ? "top" : "bottom") as "left" | "right" | "top" | "bottom";
        editingRef.current = s.uuid;
        setEditing({ ref, uuid: s.uuid });
        setNp({ name: s.fields["Value"] ?? "", rows: pins.map((x) => ({ name: x.name, side: side(x.angle), type: x.type, was: x.number })), subckt: b.parameters["subckt"] ?? "" });
        setLibrary(GENERIC_LIBRARY);
        setCategory("");
        setCellName(NPORT_CELL);
        return;
      }
    toast(`No part ${ref} in this cell.`);
  };

  // A new request (the same window asked again from another card) starts there.
  useEffect(() => {
    const here = req.part ? placedPart(z.project, req.part) : undefined;
    // An unbound part's link selects nothing (batch 14 item 22, D0335): it isn't in any library, so no library
    // or category is chosen until "Choose a library part for …" (the step that picks what to choose from).
    if (req.library) setLibrary(req.library);
    else if (req.part && !here?.binding) setLibrary("");
    setShown(req.part);
    setCategory(req.kind ?? kicadCategory(req.library, req.cell));
    setCellName(req.cell ?? "");
    setBindTo(req.bind);
    setAddReq(req.add);
    setChange(undefined);
    setEditing(undefined);
    if (req.edit) openEdit(req.edit);
    setDry(undefined);
    setReal(undefined);
    setFound(undefined);
    setText("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req.library, req.cell, req.kind, req.bind, req.add, req.edit, req.part]);

  // Another window, an agent or the symbol editor wrote a library: read it again.
  useEffect(() => client?.on("libraries", () => setTick((t) => t + 1)), [client]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    // The built-in standard hardware (D0377) is Niulang's: no schematic symbols to place here. A workspace library
    // with 3D cells (Niulang parts saved as cells, Niulang D0216) shows: one library for both tools (D0347 rule 1).
    client.call("libraries.list", {}).then((r) => live && setLibs(r.libraries.filter((l) => !l.mechanical || !l.builtin)), (e: Error) => toast(e.message));
    return () => void (live = false);
  }, [client, stackKey, tick]);

  // KiCad's library is big: its categories (KiCad's libraries) first, a category's cells when one is chosen.
  const kicad = library === KICAD_LIBRARY;
  useEffect(() => {
    if (!client || !library || (kicad && !category)) return setCells([]);
    let live = true;
    client.call("libraries.cells", { library, symbols: true, ...(kicad ? { category } : {}) }).then((r) => live && setCells(r.cells), (e: Error) => (live && setCells([]), toast(e.message)));
    return () => void (live = false);
  }, [client, library, tick, kicad, kicad ? category : ""]);
  useEffect(() => {
    if (!client || !kicad) return setKicadCats([]);
    let live = true;
    client.call("libraries.categories", { library }).then((r) => live && setKicadCats(r.categories), () => live && setKicadCats([]));
    return () => void (live = false);
  }, [client, library, kicad]);

  useEffect(() => {
    setCell(undefined);
    if (!client || !library || !cellName) return;
    let live = true;
    client.call("libraries.cell", { library, cell: cellName }).then((r) => {
      if (!live) return;
      setCell(r.cell);
      // It is in another library: one it moved to, or is listed from (Qixi Q0577).
      if (r.library && r.library !== library) setLibrary(r.library);
      const own = shownRef.current;
      setTyped(new Set());
      // A placed part's own inputs when its link opened this cell; otherwise the defaults.
      setVals(own?.binding?.library === library && own.binding.cell === r.cell.name ? { ...own.binding.parameters } : {});
      setPkg((own?.binding?.library === library && own.binding.cell === r.cell.name && own.binding.package && cellPackages(r.cell)[own.binding.package] ? own.binding.package : undefined) ?? cellDefaultPackage(r.cell) ?? Object.keys(cellPackages(r.cell))[0] ?? "");
      // An n-port cell opens its editor on its default layout, unless a placed block is being edited.
      if (r.cell.kind === "nport") setNp((v) => (editingRef.current && v ? v : { name: "", rows: rowsOfPorts(r.cell.parameters["ports"]?.default ?? "2"), subckt: "" }));
      // The category stays as chosen (All by default, D0230): the path names the cell's kind.
    }, (e: Error) => live && toast(e.message));
    return () => void (live = false);
  }, [client, library, cellName]);

  // Search over every library (each one's cells matching the words).
  useEffect(() => {
    const words = text.trim();
    if (!client || !words) return setFound(undefined);
    // Searching is over every library and kind: All again once it clears (D0230, as Cadence's library manager).
    setCategory("");
    let live = true;
    const t = setTimeout(() => {
      void Promise.all(libs.filter((l) => !l.error && l.name !== KICAD_LIBRARY).map((l) => client.call("libraries.cells", { library: l.name, text: words, symbols: true }).then((r) => r.cells, () => [] as CellSummary[])))
        .then((all) => live && setFound(all.flat()));
    }, 150);
    return () => (live = false, clearTimeout(t));
  }, [client, text, libs]);

  // A spec cell (a generic part, D0383): the families that implement it, from every library but the generic and KiCad's.
  const spec = cell?.role === "spec" ? cell : undefined;
  useEffect(() => {
    setImplementers(undefined);
    if (!client || !spec) return;
    let live = true;
    void Promise.all(libs.filter((l) => !l.error && l.name !== GENERIC_LIBRARY && l.name !== KICAD_LIBRARY).map((l) => client.call("libraries.cells", { library: l.name }).then((r) => r.cells, () => [] as CellSummary[])))
      .then((all) => live && setImplementers(all.flat().filter((c) => c.domain?.implements.some((i) => i.library === library && i.cell === spec.name))));
    return () => void (live = false);
  }, [client, libs, library, spec?.name, spec?.revision]); // eslint-disable-line react-hooks/exhaustive-deps
  // Choosing a part for R1 on a spec cell: the list of what can implement it, in the Cell column (no button to ask).
  useEffect(() => {
    if (!client || !bindTo || !spec || !implementers) return;
    if (implementers.length) return setReal({ title: `Families implementing ${spec.name}`, items: implementers.map((c) => ({ library: c.library, cell: c.name, tag: c.library, title: c.description })) });
    let live = true;
    client.call("libraries.find", { kind: spec.kind, limit: 50 }).then((r) => live && setReal({
      title: `Real ${KIND_NAME[spec.kind].toLowerCase()} (no family says it implements ${spec.name})`,
      items: r.matches.filter((m) => !m.generic).map((m) => ({ library: m.library, cell: m.cell, tag: m.library, title: `${m.library} · ${m.policy}${m.lcsc ? ` · LCSC ${m.lcsc}` : ""}` })),
    }), (e: Error) => toast(e.message));
    return () => void (live = false);
  }, [client, bindTo, spec?.name, implementers]); // eslint-disable-line react-hooks/exhaustive-deps

  const footprint = cell && pkg ? cellPackages(cell)[pkg]?.footprint : undefined;
  const tag = tagPick?.library === library && !text.trim() && !real ? tagPick.tag : undefined, tagFields = libs.find((l) => l.name === library)?.tagFields;
  // Inputs → output (D0376): checked here as they change; the views for them from the server.
  const inputs = { ...vals, ...(pkg ? { [PACKAGE_PARAM]: pkg } : {}) };
  // A generic cell drawn for its inputs (the switch's poles × throws, D0511), in the style its Style chips pick.
  const shaped = cell && library === GENERIC_LIBRARY ? parametricCell(cell, inputs) : cell && narrowed(cell, tag, tagFields);
  const gstyle = useGenericStyle(shaped, library === GENERIC_LIBRARY);
  const point = usePoint(shaped, inputs);
  const out = useCellOutput(client, library, cell?.kind === "nport" ? undefined : cell, inputs);
  // Masks (D0389): what can be used now, over the domain; greyed, still pickable. Not for a generic cell with no package
  // (a rail, a source): nothing to buy, its Style chips instead (D0511); a generic R or C keeps them (the values your list has).
  const masks = useMasks(client, library, cell?.kind === "nport" || (!!cell && library === GENERIC_LIBRARY && !Object.keys(cellPackages(shaped ?? cell)).length) ? undefined : cell, point?.inputs ?? inputs);
  const setInput = (name: string, v: string) => (setTyped((x) => new Set([...x, name])), name === PACKAGE_PARAM ? setPkg(v) : setVals((x) => ({ ...x, [name]: v })), setDry(undefined));

  // The Add to library form opened (＋ Add a part…, Save as a cell…, a distributor result): into view, Name focused.
  useEffect(() => {
    if (!addReq) return;
    const id = requestAnimationFrame(() => {
      reveal(viewRef.current, formRef.current);
      formRef.current?.querySelector<HTMLElement>('[aria-label="Cell name"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [addReq]);
  // A picked cell's view: enough of it into view to see that it opened (the columns stay partly in sight to pick another).
  useEffect(() => {
    if (!cell || addReq) return;
    const id = requestAnimationFrame(() => reveal(viewRef.current, bottomRef.current, 160));
    return () => cancelAnimationFrame(id);
  }, [cell, addReq]);

  if (!client)
    return (
      <div className="libview">
        <p className="muted">The library view needs the Qixi server: part libraries live in the knowledge base.</p>
        {z.project && (
          <ol className="libview-offline" aria-label="Part library stack">
            {stack.map((e) => <li key={e.library} data-library={e.library} data-policy={e.policy}>{e.library} <span className={`libview-tag libview-${e.policy}`}>{e.policy}</span></li>)}
          </ol>
        )}
      </div>
    );

  const inStack = (n: string) => stack.find((e) => e.library === n);
  const ordered = [...stack.map((e) => libs.find((l) => l.name === e.library) ?? ({ name: e.library, title: e.library, description: "", builtin: false, cells: 0, location: "" } as LibraryInfo)), ...libs.filter((l) => !inStack(l.name))];
  const notIn = libs.filter((l) => !inStack(l.name) && !l.error);
  const counts = new Map<string, number>();
  if (kicad) for (const c of kicadCats) counts.set(c.name, c.count);
  // A cell is under each of its categories (Qixi Q0580 point 4); with a tag picked, only cells that have it.
  const catsOf = (c: CellSummary) => c.categories ?? [c.kind];
  const offered = tag ? cells.filter((c) => c.tags?.[tag]) : cells;
  if (!kicad) for (const c of offered) for (const k of catsOf(c)) counts.set(k, (counts.get(k) ?? 0) + 1);
  const shownCells = found ?? offered.filter((c) => !category || (kicad ? c.category === category : catsOf(c).includes(category)));
  const catName = categoryName;
  const generic = library === GENERIC_LIBRARY;
  const bound = cell ? boundParts(z.project, library, cell.name) : [];
  const unbound = here && !here.binding ? here : undefined;
  const version = useSharedVersion(client, z.project, library, cell?.name);
  const now = bindTo ? placedPartByRef(z.project, bindTo) : undefined;
  /** The part whose link opened this cell uses another footprint than the cell's package (D0301). */
  const own = here?.binding && cell && here.binding.library === library && here.binding.cell === cell.name ? here.fields["Footprint"]?.trim() : undefined;
  const mismatch = own && footprint && own !== footprint ? own : undefined;
  const status = generic ? "generic" : cell?.provenance.verification.level ?? "unverified";

  /** A tag picked: the cell's first part number that has it, so what is shown is one of them. */
  const pickTag = (t: string | undefined) => {
    setTagPick(t ? { library, tag: t } : undefined);
    const first = t && cell && partNumbers(cell, tagFields).find((p) => p.tags.includes(t));
    if (first) pickNumber(first.values);
    else if (t && cell && !cells.find((x) => x.name === cell.name)?.tags?.[t]) setCellName("");
  };
  const pickNumber = (v: Record<string, string>) => {
    setVals((x) => ({ ...x, ...v }));
    if (v[PACKAGE_PARAM]) setPkg(v[PACKAGE_PARAM]);
  };
  const addToStack = (name: string) => void stackEdits(client, stack).add(name).then((ok) => ok && setAdding(false));
  const pickLibrary = (n: string) => {
    setShown(undefined);
    setEditing(undefined);
    setChange(undefined);
    setLibrary(n);
    setCategory("");
    setCellName("");
    setReal(undefined);
    setFound(undefined);
    setText("");
  };
  /** A cell picked from the list (or a search result): the category stays as it is (All stays All, D0230). */
  const pickCell = (lib: string, name: string) => {
    if (editing) (setEditing(undefined), setChange(undefined));
    if (lib !== library) setLibrary(lib);
    setShown(undefined);
    setCellName(name);
    setDry(undefined);
  };

  const npShown = cell?.kind === "nport" && np ? nportPreview(np) : undefined;
  /** A generic cell's symbol for these inputs, in the picked style (D0511). */
  const shownSymbol = shaped && generic ? styledSymbol(shaped, gstyle.style ?? "ansi") : undefined;
  /** The inputs typed here; the ones left alone are the cell's own. */
  const given = () => Object.fromEntries(Object.entries(vals).filter(([k, v]) => k !== PACKAGE_PARAM && cell?.parameters[k] && !cell.parameters[k]!.fixed && v.trim() !== ""));
  const place = () => {
    if (!cell) return;
    // An n-port block is placed with its configured pins (D0232), the cursor showing that drawing.
    if (cell.kind === "nport" && np) {
      if (!npShown?.symbol) return toast(npShown?.error ?? "The block's pins aren't right yet.");
      window.dispatchEvent(new CustomEvent("zhinu-place", { detail: { symbol: npShown.symbol, cell: { library, cell: cell.name, parameters: nportParameters(np) } } }));
      return toast(placeWords(np.name || "the block"));
    }
    // Placed with these inputs (D0376): the values given, checked again by libraries.place.
    if (point && !point.check.ok) return toast(`${cell.name} can't be placed with these inputs: ${point.check.problems.join("; ")}.`);
    const parameters = given();
    window.dispatchEvent(new CustomEvent("zhinu-place", { detail: { symbol: shownSymbol ?? cell.symbol, cell: { library, cell: cell.name, ...(pkg ? { package: pkg } : {}), ...(Object.keys(parameters).length ? { parameters } : {}), ...(gstyle.style ? { style: gstyle.style } : {}) } } }));
    toast(placeWords(`${cell.name}${Object.keys(parameters).length ? ` (${Object.values(parameters).join(", ")})` : ""}`));
  };
  /** Edit block… saved: what would change first (removed pins with wires), then libraries.reconfigure (one undo step). */
  const reconfigure = (check: boolean) => {
    if (!editing || !np) return;
    const why = `changed ${editing.ref}'s block in the library view`;
    client.call("libraries.reconfigure", { part: editing.uuid, parameters: { value: np.name.trim() || "NPort", subckt: np.subckt }, rows: np.rows.map((r) => ({ name: r.name, side: r.side, ...(r.type ? { type: r.type } : {}), ...(r.was ? { was: r.was } : {}) })), check, why }).then((r) => {
      if (check) return setChange(r);
      setChange(undefined);
      setEditing(undefined);
      toast(`${r.reference} changed${r.removed.some((x) => x.wired) ? `: the wires of ${r.removed.filter((x) => x.wired).map((x) => x.name).join(", ")} are left unconnected` : ""}. Undo puts it back.`);
      setTick((t) => t + 1);
    }, (e: Error) => toast(e.message));
  };
  const bindArgs = () => ({ part: bindTo!, library, cell: cell!.name, ...(pkg && typed.has(PACKAGE_PARAM) ? { package: pkg } : {}), ...(Object.keys(given()).some((k) => typed.has(k)) ? { parameters: Object.fromEntries(Object.entries(given()).filter(([k]) => typed.has(k))) } : {}), why: `bound ${bindTo} to ${library}:${cell!.name} from the library view` });
  const checkBind = () => {
    if (!cell || !bindTo) return;
    client.call("part.bind", { ...bindArgs(), check: true }).then(setDry, (e: Error) => toast(e.message));
  };
  const applyBind = () => {
    if (!cell || !bindTo) return;
    client.call("part.bind", bindArgs()).then((r) => {
      setDry(undefined);
      toast(r.proposal ? `Proposed: ${r.reference} → ${r.library}:${r.cell}. Keep or drop it on the proposals card.` : `${r.reference} is now ${r.library}:${r.cell}.`);
      setTick((t) => t + 1);
    }, (e: Error) => toast(e.message));
  };
  const ask = () => {
    if (!cell) return;
    askInChat([{ id: `${library}:${cell.name}`, kind: "library part", label: `${library}:${cell.name}`, text: `library part ${library}:${cell.name} (${cell.kind}): ${cell.description}${cell.sourcing?.mpn ? `, MPN ${cell.sourcing.mpn}` : ""}` }]);
  };

  // One output pane, the view picked in View (batch 18 item 2, D0382; Ben: "just show one at a time, whatever view
  // is selected"). A cell with no footprint (an n-port block, a power symbol) shows its symbol for Footprint.
  // An off-board part (Q0023, b1/b6) shows what it plugs into under Footprint, not its symbol again.
  const shownView: ViewId = cell && mechanicalOnly(cell) && (view === "footprint" || view === "symbol") ? "model3d" : cell && view === "footprint" && !VIEWS[1]!.has(cell) ? "symbol" : view;
  const viewOf = VIEWS.find((v) => v.id === shownView)!;
  const gen = out?.footprint.source === "generated" ? out.footprint : undefined;
  // As placing has it: the row's own number and JLC class, the cell's only where no row has one.
  const bought = out?.row?.identity, rowHas = (k: "lcsc" | "jlc") => !!cell?.table?.rows.some((r) => r.identity?.[k]);
  const lcsc = bought?.lcsc ?? (rowHas("lcsc") ? undefined : cell?.sourcing?.lcsc), jlcClass = bought?.jlc ?? (rowHas("jlc") ? undefined : cell?.sourcing?.jlc);
  const symbolPane: ReactNode = !cell ? null : (
    <figure className="libview-box" aria-label="Symbol preview">
      <SymbolDrawing symbol={npShown?.symbol ?? shownSymbol ?? cell.symbol} dark={dark} className="libview-symbol" label={`Symbol ${(npShown?.symbol ?? shownSymbol ?? cell.symbol).libId}`} />
      {!generic && <button className="mini libview-edit" onClick={() => openSymbolEditor({ library, cell: cell.name })} title="Open this cell's symbol in the symbol editor; save, then update the parts that use it (D0233)">Edit symbol</button>}
      <figcaption className="libview-caption">{npShown?.error ? <span className="fp-warn">{npShown.error}</span> : <>{(npShown?.symbol ?? shownSymbol ?? cell.symbol).libId}{out?.symbol.source === "generated" || cell.kind === "nport" ? ` · generated: ${out?.symbol.generator ?? "zhinu.nport v1"}` : " · stored"}</>}</figcaption>
    </figure>
  );
  const right: ReactNode = !cell ? null : shownView === "model3d" ? (
    // Its own 3D view; else (b1) the footprint's 3D model, labelled as only that.
    cell.views.model3d || !footprint ? <CellModel3D out={out} client={client} {...(offBoard(cell) ? { offBoard: true } : {})} /> : <FootprintModel3D client={client} libId={footprint} {...(gen ? { fp: gen.footprint } : {})} />
  ) : shownView === "footprint" && offBoard(cell) && !hasFootprint(cell) ? (
    <OffBoardNote cell={cell} onMate={(m) => (pickLibrary(m.library), setCellName(m.cell))} />
  ) : shownView === "benches" ? (
    <Benches client={client} cell={cell} />
  ) : shownView === "knowledge" ? (
    <div className="libview-empty">
      <p>The part's Knowledge wiki: what it is, how it's used, and what people learned using it.</p>
      <button type="button" className="primary" onClick={() => openKnowledge({ cell: `lib:${library}/${cell.name}` })}>Open the Knowledge wiki</button>
    </div>
  ) : view === "symbol" || view === "footprint" ? (
    gen ? <><FootprintView fp={gen.footprint} /><div className="libview-caption">{footprintCaption(out)}</div></>
    : <FootprintBox client={client} libId={footprint} {...(out?.footprint.source === "stored" ? { caption: footprintCaption(out) } : {})} none={<>No footprint: a symbol only{cell.kind === "power" ? " (power symbols aren't on the board)" : ""}.</>} />
  ) : view === "model" ? (
    cell.model || cell.models?.length ? (
      <div aria-label="Model entries">
        {(cell.models?.length ?? 0) > 0 && (
          <dl className="libview-dl">
            {cell.models!.map((e) => <div key={String(e["entry"])} aria-label={`Model entry ${String(e["entry"])}`}><dt>{String(e["entry"])}{e["default"] ? " (default)" : ""}</dt><dd>{modelEntryLine(e)}</dd></div>)}
          </dl>
        )}
        {cell.model && <dl className="libview-dl">{Object.entries(cell.model.fields).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}{cell.model.subckt && <div><dt>Subcircuit</dt><dd><pre>{cell.model.subckt}</pre></dd></div>}</dl>}
      </div>
    ) : inferred(cell) ? <div className="muted libview-empty">{inferred(cell)}</div> : <div className="muted libview-empty">No simulation model.</div>
  ) : view === "datasheet" ? (
    cell.datasheet || cell.datasheetFile ? <><DatasheetLink cell={cell} client={client} /><DatasheetRecords cell={cell} client={client} /></> : <div className="muted libview-empty">No datasheet.</div>
  ) : cell.sourcing ? (
    <><dl className="libview-dl">
      {cell.sourcing.manufacturer && <div><dt>Manufacturer</dt><dd>{cell.sourcing.manufacturer}</dd></div>}
      {cell.sourcing.mpn && <div><dt>MPN</dt><dd>{cell.sourcing.mpn}</dd></div>}
      {lcsc && <div><dt>LCSC</dt><dd>{lcsc}{jlcClass ? ` (JLC ${jlcClass})` : ""}</dd></div>}
      {(cell.sourcing.alternates ?? []).length > 0 && <div><dt>Alternates</dt><dd>{cell.sourcing.alternates!.map((a) => `${a.manufacturer} ${a.mpn}`).join(", ")}</dd></div>}
    </dl>
    <PartNumbers cell={cell} fields={tagFields} only={tag} values={inputs} onPick={(p) => pickNumber(p.values)} /></>
  ) : <div className="muted libview-empty">No sourcing: a generic part has no manufacturer until it is bound to a real one.</div>;

  const outputPane: ReactNode = !cell ? null : shownView === "symbol" ? symbolPane : (
    <figure className="libview-box" aria-label={shownView === "footprint" ? "Footprint preview" : viewOf.label} data-view-shown={shownView}>{right}</figure>
  );

  return (
    <LibraryFrame
      client={client}
      viewRef={viewRef}
      bottomRef={bottomRef}
      top={<>
        <input data-kept className="libview-search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search every library: 330, 0603, LED, op amp…" aria-label="Search the libraries" />
        <button className="mini" onClick={() => openTab({ tab: "table", table: "search", ...(cell?.sourcing?.mpn || text ? { query: cell?.sourcing?.mpn ?? text } : {}), ...(bindTo ? { part: bindTo } : {}) })} title="Part search at distributors (Digi-Key, Mouser, Octopart) with your own keys: stock, prices, Use this part (D0101)">Search distributors</button>
      </>}
      path={<>
        {library ? <button className="link" onClick={() => pickLibrary(library)}>{libs.find((l) => l.name === library)?.title ?? library}</button> : <span className="muted">no library chosen</span>}
        {library && (category || cell?.kind) && <> › <button className="link" onClick={() => (setCategory(category || cell!.kind), setCellName(""))}>{catName((category || cell?.kind)!)}</button></>}
        {library && !category && !cell && <> › All</>}
        {cell && <> › <b>{cell.name}</b> › {viewOf.label}</>}
        {unbound && <span className="libview-binding" role="note"> · <b>{unbound.ref} in this cell</b>, not in a library</span>}
        {bindTo && <span className="libview-binding"> · choosing a part for <b>{bindTo}</b> <button className="mini" onClick={() => (setBindTo(undefined), setDry(undefined))} aria-label="Stop binding">×</button></span>}
      </>}
      columns={[
        { label: "Library", head: <>Library <span className="libview-sub">stack order</span></>, body: <>
            {ordered.map((l) => {
              const e = inStack(l.name);
              const n = stack.findIndex((x) => x.library === l.name);
              const chosen = l.name === library && !found;
              return (
                <div key={l.name} className="libview-lib">
                <button className={`libview-row${l.name === library && !found ? " on" : ""}`} aria-pressed={l.name === library && !found} data-library={l.name} onClick={() => pickLibrary(l.name)} title={`${l.description || l.title}${l.error ? ` · can't be read: ${l.error}` : ""}${e ? "" : " · not in this cell's stack"} · ${l.location}`}>
                  <span className="libview-num" aria-label={e ? `stack position ${n + 1}` : "not in the stack"}>{e ? n + 1 : ""}</span>
                  <span className="libview-name">{l.title || l.name}{l.error ? " ⚠" : ""}</span>
                  {e && <span className={`libview-tag libview-${e.policy}`}>{e.policy}</span>}
                </button>
                {/* The chosen library's place in the stack (D0239): its policy, order, out of the stack; or in. */}
                {chosen && e && <div className="libview-stack"><StackTools client={client} stack={stack} index={n} /></div>}
                {chosen && l.leftOut && <div className="muted small" role="note">{Object.entries(l.leftOut).slice(0, 5).map(([n, why]) => <div key={n}>{n} is left out: {why}.</div>)}{Object.keys(l.leftOut).length > 5 && <div>And {Object.keys(l.leftOut).length - 5} more.</div>}</div>}
                {chosen && !e && !l.error && <div className="libview-stack"><button className="mini" onClick={() => addToStack(l.name)} title="Put this library in the cell's stack (prefer, before the generic library when that is last)" aria-label={`Add ${l.name} to the stack`}>＋ Add to stack</button></div>}
                </div>
              );
            })}
            {/* No KiCad install and no copy shipped with Qixi (a source checkout, D0523): the row would just be gone, so say so (batch 38 b1, Q0041). */}
            {libs.length > 0 && !libs.some((l) => l.name === KICAD_LIBRARY) && (
              <div className="muted" role="note" data-kicad-missing >{amongOthers(client?.hello.access) ? "This Qixi doesn't have KiCad's parts. The generic parts and your own libraries work without them." : <>KiCad 9: its libraries aren't here. The generic parts and your own libraries work without them. {kicadLibrariesHowTo("symbol")}</>}</div>
            )}
            {adding ? (
              <div className="libview-add">
                <select onChange={(e) => e.target.value && addToStack(e.target.value)} defaultValue="" aria-label="Library to add">
                  <option value="">{notIn.length ? "Choose a library…" : "No other libraries"}</option>
                  {notIn.map((l) => <option key={l.name} value={l.name}>{l.title || l.name} ({l.cells})</option>)}
                </select>
                <button className="mini" onClick={() => setAdding(false)} aria-label="Cancel">×</button>
              </div>
            ) : newLib ? (
              <NewLibraryForm client={client} stack={stack} onCancel={() => setNewLib(false)} onMade={(n) => (setNewLib(false), setTick((t) => t + 1), pickLibrary(n))} />
            ) : (
              <>
                <button className="link libview-row" onClick={() => setAdding(true)} title="Put another library of the knowledge base in this cell's stack">＋ Add library</button>
                <button className="link libview-row" onClick={() => setNewLib(true)} title="Make a new library folder in the knowledge base (libraries/<name>/)">＋ New library</button>
                {shared && <button className="link libview-row" onClick={() => setGetting(true)} title="Shared parts and JLC parts: see what's there, take and update each">Get libraries…</button>}
              </>
            )}
        </> },
        { label: "Category", body: <>
            {found ? <div className="muted libview-note">Search results from every library</div> : (
              <>
                {!library && <div className="muted libview-note">Not in a library: pick one, or Choose a library part below.</div>}
                {library && !kicad && <button className={`libview-row${!category ? " on" : ""}`} aria-pressed={!category} onClick={() => (setCategory(""), setCellName(""))}><span className="libview-name">All</span><span className="libview-count">{offered.length}</span></button>}
                {[...counts].sort((a, b) => catName(a[0]).localeCompare(catName(b[0]))).map(([k, n]) => (
                  <button key={k} className={`libview-row${category === k ? " on" : ""}`} aria-pressed={category === k} data-kind={k} onClick={() => (setCategory(k), setCellName(""), setReal(undefined))}>
                    <span className="libview-name">{catName(k)}</span><span className="libview-count">{n}</span>
                  </button>
                ))}
              </>
            )}
        </> },
        { label: "Cell", head: real ? real.title : "Cell", body: <>
            {real ? (
              <>
                {real.items.map((m) => (
                  <button key={`${m.library}:${m.cell}`} className="libview-row" data-cell={m.cell} onClick={() => (setReal(undefined), pickCell(m.library, m.cell))} title={m.title}>
                    <span className="libview-name">{m.cell}</span><span className="libview-tag">{m.tag}</span>
                  </button>
                ))}
                {!real.items.length && <div className="muted libview-note">No real part of this kind in the libraries of the stack. Add a library, or search distributors.</div>}
                <button className="link libview-row" onClick={() => setReal(undefined)}>← back to {library}</button>
              </>
            ) : (
              <>
                <TagFilter cells={cells} value={tag} onPick={pickTag} />
                {shownCells.map((c) => (
                  <button key={`${c.library}:${c.name}`} className={`libview-row libview-cell${c.library === library && c.name === cellName ? " on" : ""}`} aria-pressed={c.library === library && c.name === cellName} data-cell={c.name} onClick={() => pickCell(c.library, c.name)} title={c.proposed ? `Proposed by an agent: keep or drop it on its card. ${c.description ?? ""}` : c.description}>
                    {c.symbol && <SymbolDrawing symbol={c.symbol} dark={dark} className="libview-icon" label="" />}
                    <span className="libview-name">{c.name}</span>
                    {found && <span className="muted">{libs.find((l) => l.name === c.library)?.title || c.library}</span>}
                  </button>
                ))}
                {!shownCells.length && <div className="muted libview-note">{found ? "Nothing matches in any library." : !library ? "" : kicad && !category ? "Pick one of KiCad's libraries." : "No cells here yet."}</div>}
                {!found && !generic && library && !kicad && !publicLibrary(library) && <button className="link libview-row" onClick={() => openSymbolEditor({ new: true, library })} title="Draw a new cell's symbol in the symbol editor (or paste its pin table)">＋ New cell</button>}
                {!found && !generic && library && !kicad && !publicLibrary(library) && <button className="link libview-row" onClick={() => setAddReq({ library })} title="A part from a KiCad symbol or a pin list, with its footprint and sourcing (D0231)">＋ Add a part…</button>}
              </>
            )}
        </> },
        { label: "View", body: <>
            {cell ? (
              <>
                {VIEWS.map((v) => {
                  const has = v.has(cell);
                  return (
                    <button key={v.id} className={`libview-row${view === v.id ? " on" : ""}`} aria-pressed={view === v.id} data-view={v.id} onClick={() => setView(v.id)} title={v.title}>
                      <span className="libview-name">{v.label}</span><span className={has ? "libview-has" : "libview-missing"} aria-label={has ? "has it" : "missing"}>{has ? "✓" : "–"}</span>
                    </button>
                  );
                })}
              </>
            ) : <div className="muted libview-note">Pick a cell.</div>}
        </> },
      ]}
      below={<>
        {getting && <div className="libview-bottom libview-bottom-empty" ref={sharedRef}><GetLibraries client={client} onClose={() => setGetting(false)} onShow={pickLibrary} /></div>}
        {addReq && (
          <div className="libview-bottom libview-bottom-empty" ref={formRef}>
            <AddToLibraryForm client={client} libs={libs} req={{ ...addReq, ...(addReq.library ? {} : library !== GENERIC_LIBRARY ? { library } : {}) }} dark={dark} onCancel={() => setAddReq(undefined)}
              onSaved={(lib, c) => { setAddReq(undefined); setTick((t) => t + 1); pickLibrary(lib); setCellName(c.name); }} />
          </div>
        )}
        {/* An unbound part's library link (D0301): the part as it is in the design first; choosing a library part is its own step. */}
        {!addReq && unbound && (
          <PlacedPartViews parts={[unbound]} heading={`${unbound.ref} in this cell`} actions={(p) => (
            <>
              <button className="primary" onClick={() => {
                // The step that picks a library and a category (D0335): the stack's first, the part's kind.
                setShown(undefined); setBindTo(p.ref); setCellName(""); setDry(undefined);
                setLibrary(stack[0]?.library ?? GENERIC_LIBRARY);
                setCategory(categoryOfPart({ libId: p.libId, reference: p.ref }) ?? "");
              }} title={`Browse the library for a part to bind ${p.ref} to, shown next to ${p.ref}'s own symbol and footprint (D0218, D0301)`}>Choose a library part for {p.ref}…</button>
              {libs.some((l) => l.name === KICAD_LIBRARY) && <button className="mini" onClick={() => {
                client.call("libraries.inferSources", { check: true }).then((r) => {
                  if (!r.found.length) return toast("No part of this cell matches a symbol in KiCad's libraries (same name and pins).");
                  if (!window.confirm(`Bind ${r.found.map((f) => `${f.reference} → ${f.cell}`).join(", ")} to KiCad 9? Marked inferred; one undo step.`)) return;
                  void client.call("libraries.inferSources", {}).then(() => toast(`Bound ${r.found.length} part${r.found.length > 1 ? "s" : ""} to KiCad 9, marked inferred.`), (e: Error) => toast(e.message));
                }, (e: Error) => toast(e.message));
              }} title="Parts whose symbol is in KiCad's libraries (same name, same pins): bind them there, marked inferred (D0335)">Find where it came from</button>}
              <button className="mini" onClick={() => setAddReq({ part: p.ref })} title="Save this part as a cell of one of your libraries: its symbol, footprint, value, MPN and model (D0231)">Add to library</button>
            </>
          )} />
        )}
        {/* Choosing a part for J1: J1 as it is now, above the candidate, so a different symbol or footprint shows before binding (D0301). */}
        {!addReq && !unbound && now && (
          <PlacedPartViews parts={[now]} heading={`${now.ref} now`} className="libview-now" actions={() => null} />
        )}
      </>}
      {...(!addReq && !unbound && cell ? { fn: {
        // Inputs → output → card (D0347 point 14, D0376; the mockup library-cells-as-functions.html); one output pane (D0382).
        inputs: (
            <CellInputs cell={shaped ?? cell} values={inputs} onChange={setInput} point={cell.kind === "nport" ? undefined : point} {...(masks ? { masks } : {})}
              {...(generic && shaped && cell.kind !== "nport" ? { top: <GenericStyleChips cell={shaped} style={gstyle.style} onPick={gstyle.pick} mine={gstyle.mine} setMine={gstyle.setMine} /> } : {})}
              {...(cell.kind === "nport" && np && !bindTo ? { extra: <NPortEditor value={np} onChange={(v) => (setNp(v), setChange(undefined))} /> } : {})} />
        ),
        output: { sub: <>{viewOf.label.toLowerCase()} for these inputs</>, body: outputPane },
        card: (
            <div className="libview-card" aria-label="Part info">
              <div className="libview-card-head">
                <h3>{cell.name}</h3>
                <span className={`badge badge-${status === "generic" ? "generic" : status}`}>{status}</span>
                {!generic && <ModelNotReported provenance={cell.provenance} />}
              </div>
              {mismatch && <div className="fp-warn" role="note">{here!.ref} uses {mismatch}; this cell's package is {footprint}.</div>}
              {editing && <div className="muted">Editing <b>{editing.ref}</b>: renamed pins keep their wires; a removed pin's wire stays where it is.</div>}
              {cell.proposal && !editing && <ProposalNotice cell={cell} library={library} client={client} onDecided={(kept) => (kept ? setCell(kept) : setCell(undefined))} />}
              {spec && !editing && <GenericNotice spec={spec} implementers={implementers} onOpen={(c) => pickCell(c.library, c.name)} />}
              <CellFacts cell={cell} out={out} point={cell.kind === "nport" ? undefined : point} />
              {!kicad && <CellTags cell={cell} fields={tagFields} onPick={(k) => (setCategory(k), setText(""), setFound(undefined))} />}
              <MaskFacts m={masks} />
              {bound.length > 0 && (
                <div className="libview-used">In this cell: {bound.map((b, i) => <span key={b.uuid}>{i ? ", " : ""}<button className="link" onClick={() => showOnSchematic({ type: "symbol", id: b.uuid })}>{b.ref}</button></span>)}</div>
              )}
              {version && client && !dry && <SharedVersion v={version} client={client} dark={dark} toast={toast} />}
              {dry && (
                <div className="libview-dry" role="status" aria-label="Bind proposal">
                  <b>{dry.reference} → {dry.library}:{dry.cell}</b>
                  <dl className="libview-dl">{Object.entries(dry.fields).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                  {dry.drop.length > 0 && <div className="muted">Loses: {dry.drop.join(", ")}</div>}
                  {dry.warnings.map((w) => <div key={w} className="fp-warn">{w}</div>)}
                  <div className="libview-actions">
                    <button className="primary" onClick={applyBind}>Accept: bind {dry.reference}</button>
                    <button className="mini" onClick={() => setDry(undefined)}>Cancel</button>
                  </div>
                </div>
              )}
              {editing && change && (
                <div className="libview-dry" role="status" aria-label="Block change">
                  <b>{change.reference}: {change.added.length ? `new ${change.added.join(", ")}` : "no new pins"}{change.removed.length ? ` · removed ${change.removed.map((x) => x.name).join(", ")}` : ""}</b>
                  {change.warnings.map((w) => <div key={w} className="fp-warn">{w}</div>)}
                  <div className="libview-actions">
                    <button className="primary" onClick={() => reconfigure(false)}>Save: change {change.reference}</button>
                    <button className="mini" onClick={() => setChange(undefined)}>Back</button>
                  </div>
                </div>
              )}
              {editing && !change && (
                <div className="libview-actions">
                  <button className="primary" onClick={() => reconfigure(true)} disabled={!npShown?.symbol} title="See what changes (pins added, removed and their wires), then save it as one undo step">Save {editing.ref}…</button>
                  <button className="mini" onClick={() => (setEditing(undefined), setChange(undefined))}>Cancel</button>
                </div>
              )}
              {!dry && !editing && (
                <div className="libview-actions">
                  {bindTo ? (
                    <>
                      <button className="primary" onClick={checkBind} title="See what binding changes (footprint, MPN, LCSC…), then accept it: place and wires stay (D0214)">Bind {bindTo} to this</button>
                      <button className="mini" onClick={place}>Place</button>
                    </>
                  ) : (
                    <button className="primary" onClick={place} disabled={mechanicalOnly(cell) || !!cell.proposal || (!!point && !point.check.ok && cell.kind !== "nport")} title={mechanicalOnly(cell) ? "A mechanical part (no schematic symbol): Niulang's Library view places it in an assembly" : cell.proposal ? "A proposal: keep it first (above)" : point && !point.check.ok ? `Not in the domain: ${point.check.problems.join("; ")}` : [maskedPlaceNote(masks), "It follows the cursor on the schematic; click to place it with these inputs, its fields and binding"].filter(Boolean).join(" ")} data-masked={masks?.ev?.point.masked ? "1" : "0"}>{cell.kind !== "nport" ? "Place with these inputs" : "Place"}</button>
                  )}
                  <button className="mini" onClick={ask} title="Ask the chat about this library part">Ask about this</button>
                </div>
              )}
            </div>
        ),
      } } : {})}
      {...(!addReq && !unbound && !cell ? { empty: now ? `Pick a cell to see it next to ${now.ref}.` : "Pick a cell to see its symbol, footprint and info card here." } : {})}
    />
  );
}

/**
 * The datasheet view's link (D0387): a URL opens as it is; a workspace path (the kept copy in the cell's datasheet view,
 * `<cell>/views/datasheet/…` since Q0023, or `common/datasheets/…` before) opens from the workspace, not the design's folder (Ben: "zhinu browser wasn't able to");
 * a path outside the workspace (a cell made before the copy was kept) isn't opened: it says how to keep one.
 */
function DatasheetLink({ cell, client }: { cell: LibraryCell; client: SessionClient | undefined }) {
  // The kept copy first (it opens offline), else the datasheet as given (a URL); a cell that names only the maker's URL
  // still opens the copy its datasheet view keeps (Q0023: the reading of its part number, `source.kept`).
  const [kept, setKept] = useState<string | undefined>(undefined);
  const mpn = cell.sourcing?.mpn ?? cell.name;
  useEffect(() => {
    setKept(undefined);
    if (!client || cell.datasheetFile) return;
    let live = true;
    client.call("datasheet.get", { mpn }).then((r) => live && setKept(r.datasheet?.source.kept), () => {});
    return () => void (live = false);
  }, [client, mpn, cell.datasheetFile]);
  const d = cell.datasheetFile?.path ?? kept ?? cell.datasheet!;
  const url = /^https?:/i.test(d);
  const outside = !url && (/^([/\\~]|[A-Za-z]:)/.test(d) || d.split(/[/\\]/).includes(".."));
  const f = cell.datasheetFile;
  return (
    <div className="libview-empty">
      {outside ? (
        <div className="muted" role="note">The datasheet is at {d}, outside the knowledge base, so it can't be opened here. Ask the chat to read it (datasheet_read with that path): the knowledge base then keeps a copy.</div>
      ) : (
        <button className="mini" onClick={() => openDatasheet({ tab: "pdf", ...(url ? { url: d } : { fileId: `disk:workspace:${d}` }), title: `${cell.name} datasheet` })}>Open the datasheet</button>
      )}
      <div className="libview-caption">{!f && kept ? <>{d.split("/").pop()} · kept in this cell's datasheet view{cell.datasheet && /^https?:/i.test(cell.datasheet) ? <> · <a href={cell.datasheet} target="_blank" rel="noreferrer">maker's copy</a></> : null}</> : f ? <>{f.name ?? d} · {/\/views\/datasheet\//.test(f.path) ? "kept in this cell's datasheet view" : "kept in the knowledge base"} · sha256 {f.sha256.slice(0, 12)}…{f.url ? <> · <a href={f.url} target="_blank" rel="noreferrer">maker's copy</a></> : null}</> : d}</div>
    </div>
  );
}

/**
 * An off-board part's Footprint (Qixi Q0023, b1 / b6; Ben: "for non ic big offboard stuff like that solenoid or solar
 * panel … footprint we see the header"): it has no footprint of its own; what it plugs into, and its board-side mate
 * (its own part, with its own footprint and BOM line) to open.
 */
function OffBoardNote({ cell, onMate }: { cell: LibraryCell; onMate(m: { library: string; cell: string }): void }) {
  const p = cell.plugsInto;
  return (
    <div className="libview-empty" role="note" aria-label="Off-board">
      <div><b>Off-board</b>{p ? <>: plugs into {/^(a|an|the) /i.test(p.connector) ? "" : "a "}{p.connector}</> : ": not on the board"}.</div>
      <div className="muted">No footprint: it isn't soldered to a board. Placed on a schematic it is kept off the layout and the pick-and-place (Exclude from board) and stays on the BOM.</div>
      {p?.mate && <button className="mini" onClick={() => onMate(p.mate!)} title="The board-side connector is its own part, with its footprint and its own BOM line">Open {p.mate.cell}</button>}
    </div>
  );
}

/**
 * A part's benches (Qixi Q0045, was Q0023 b17): testbench cells in `libraries/testbenches/` (or a project) that name it in
 * `tests:` or whose `fits:` it matches, found by their metadata; listed here, never in the cell list or any picker. Each
 * with this part's runs on it (a bench keeps results for many parts side by side).
 */
function Benches({ client, cell }: { client: SessionClient | undefined; cell: LibraryCell }) {
  const [benches, setBenches] = useState<TestbenchListing[] | string | undefined>(undefined);
  useEffect(() => {
    if (!client || !cell.id) return setBenches(cell.id ? undefined : "This cell has no id yet (save it once).");
    let live = true;
    client.call("sim.testbench.list", { cell: cell.id }).then((r) => live && setBenches(r.testbenches), (e: Error) => live && setBenches(e.message));
    return () => void (live = false);
  }, [client, cell.id]);
  if (benches === undefined) return <div className="muted libview-empty">{client ? "Looking for benches…" : "Benches are found by the Qixi server."}</div>;
  if (typeof benches === "string") return <div className="muted libview-empty">{benches}</div>;
  if (!benches.length) return <div className="muted libview-empty" aria-label="Bench list">No benches yet. Make testbench makes one in libraries/testbenches/ (its README says tests: {cell.id}); a bench whose fits: this part matches is listed here too.</div>;
  const when = (at: string) => at.slice(0, 16).replace("T", " ");
  return (
    <dl className="libview-dl" aria-label="Bench list">
      {benches.map((b) => {
        const runs = b.results ?? [];
        return (
          <div key={b.path}>
            <dt>{b.title ?? b.path.split("/").pop() ?? b.path}</dt>
            <dd>
              {b.path} · {b.how === "fits" ? `it fits ${b.fits ?? "the slot"}` : "names this part"}
              {b.slot?.length ? ` · slot ${b.slot.join(", ")}` : ""} · {runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"} with this part, last ${when(runs[0]!.at)} (${runs[0]!.state}${runs[0]!.failed ? `, ${runs[0]!.failed} failed` : ""})` : "no runs with this part yet"}{" "}
              <button className="mini" onClick={() => openCellWindow(b.id)} title="Open the bench cell (its schematic and simulation)">Open bench</button>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** A cell an agent proposed (D0386): what it checked, and Keep / Drop for the person (only a person can, D0016). */
function ProposalNotice({ cell, library, client, onDecided }: { cell: LibraryCell; library: string; client: SessionClient | undefined; onDecided(kept?: LibraryCell): void }) {
  const p = cell.proposal!;
  const bad = p.checks.filter((c) => !c.ok);
  const decide = (keep: boolean) => client?.call("libraries.decide", { library, cell: cell.name, keep }).then((r) => (toast(keep ? `Kept ${cell.name} in ${library}.` : `Dropped the proposal ${cell.name}.`), onDecided(r.cell)), (e: Error) => toast(e.message));
  return (
    <div className="libview-proposal" role="note" aria-label="Proposal">
      <span><b>Proposed</b> by {p.by}{p.via ? ` (${p.via})` : ""}: not offered or placed until you keep it. {p.checks.length} check{p.checks.length === 1 ? "" : "s"}{bad.length ? <span className="fp-warn">, {bad.length} to look at</span> : ", all ok"}.</span>
      <button className="primary" onClick={() => decide(true)}>Keep</button>
      <button className="mini" onClick={() => decide(false)}>Drop</button>
      {p.checks.length > 0 && <ul>{[...bad, ...p.checks.filter((c) => c.ok)].map((c) => <li key={c.message} className={c.ok ? "" : "fp-warn"}>{c.ok ? "✓" : "!"} {c.message}</li>)}</ul>}
    </div>
  );
}
