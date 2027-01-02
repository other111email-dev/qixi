/**
 * A library browser for an app that only places (Niulang D0130, D0134; Zhinü D0347 point 1: one library, each
 * tool shows the views it can use), in the same frame as Zhinü's library view (LibraryFrame.tsx, Zhinü D0382):
 * a search over every library, the breadcrumb, **Library · Category · Cell · View** left to right, then the
 * cell's **inputs → output → card** (CellFunction.tsx, Zhinü D0376) filling the rest of the height, with
 * splitters. The app gives which libraries to list (`filter`), its views (`views`: Niulang 3D model, Drawing,
 * Datasheet, Sourcing), the one output pane for the picked view (`output`), and the card's actions (`actions`:
 * Niulang's Place into the assembly). Categories are the cells' own (`category:` keywords, core cellCategory),
 * else "Other". Reads only through the session (libraries.list / cells / cell / output).
 *
 * Zhinü's own library view (apps/zhinu/web/src/LibraryView.tsx: the stack, binding, authoring) fills the same
 * frame with more. Shared styles only (packages/ui/src/style.css: .libview-*, .chip).
 */
import { categoryName, cellCategories, type CellOutput, type CellPoint, type CellSummary, type LibraryCell, type LibraryInfo, type SessionClient } from "@zhinu/core";
import { type ReactNode, useEffect, useState } from "react";
import { CellFacts, CellInputs, MaskFacts, type MasksState, useCellOutput, useMasks, usePoint } from "./CellFunction.tsx";
import { GetLibraries, useSharedLibrary } from "./GetLibraries.tsx";
import { LibraryFrame } from "./LibraryFrame.tsx";
import { ModelNotReported } from "./model-note.tsx";

export interface LibraryViewDef {
  id: string;
  label: string;
  title: string;
  /** ✓ when the cell has this view, – when it hasn't (it can still be picked, and says so). */
  has(cell: LibraryCell): boolean;
}

export interface LibraryBrowserProps {
  client: SessionClient | undefined;
  /** Which libraries this app lists (Niulang: the mechanical ones). */
  filter(l: LibraryInfo): boolean;
  /** The View column, in order; the first is picked to start with. */
  views: LibraryViewDef[];
  /** The output pane for the picked view and these inputs (one pane, filling the output box). */
  output(cell: LibraryCell, out: CellOutput | undefined, point: CellPoint | undefined, view: string): ReactNode;
  /** The card's buttons (Place …, Ask about this). */
  actions(cell: LibraryCell, point: CellPoint | undefined, out: CellOutput | undefined, inputs: Record<string, string>, masks: MasksState | undefined): ReactNode;
  /** The library and cell to start on. */
  start?: { library?: string; cell?: string };
  /** The search box's hint. */
  searchHint?: string;
}

const OTHER = "Other";
/** What it is called in this app: its tags, else its kind (Qixi Q0580 point 4: a cell can be under several). */
const catsOf = (c: CellSummary): string[] => (c.categories ?? [c.category ?? "other"]).map(categoryName);
const cellTitle = (c: Pick<CellSummary, "name" | "description">) => c.description.split(/[,(]/)[0]!.trim() || c.name;

export function LibraryBrowser(p: LibraryBrowserProps) {
  const { client } = p;
  const [libs, setLibs] = useState<LibraryInfo[]>([]);
  const [library, setLibrary] = useState(p.start?.library ?? "");
  const [cells, setCells] = useState<CellSummary[]>([]);
  const [category, setCategory] = useState("");
  const [cellName, setCellName] = useState(p.start?.cell ?? "");
  const [cell, setCell] = useState<LibraryCell>();
  const [view, setView] = useState(p.views[0]?.id ?? "");
  const [vals, setVals] = useState<Record<string, string>>({});
  const [text, setText] = useState("");
  const [found, setFound] = useState<CellSummary[]>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const [shared] = useSharedLibrary(client);
  const [getting, setGetting] = useState(false);
  // An agent's request opens the panel it waits in (Qixi Q0057).
  useEffect(() => void (shared?.asks.length && setGetting(true)), [shared?.asks.length]);
  // A library was written: read them again.
  useEffect(() => client?.on("libraries", () => setTick((t) => t + 1)), [client]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    client.call("libraries.list", {}).then((r) => {
      if (!live) return;
      const mine = r.libraries.filter((l) => !l.error && p.filter(l));
      setLibs(mine);
      setLibrary((x) => x || mine[0]?.name || "");
    }, (e: Error) => live && setError(e.message));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, tick]);
  useEffect(() => {
    if (!client || !library) return setCells([]);
    let live = true;
    client.call("libraries.cells", { library }).then((r) => live && setCells(r.cells), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [client, library, tick]);
  useEffect(() => {
    setCell(undefined);
    setVals({});
    if (!client || !library || !cellName) return;
    let live = true;
    client.call("libraries.cell", { library, cell: cellName }).then((r) => live && setCell(r.cell), (e: Error) => live && setError(e.message));
    return () => void (live = false);
  }, [client, library, cellName]);
  // Search over every library this app lists (each one's cells matching the words), as Zhinü's.
  useEffect(() => {
    const words = text.trim();
    if (!client || !words) return setFound(undefined);
    setCategory("");
    let live = true;
    const t = setTimeout(() => {
      void Promise.all(libs.map((l) => client.call("libraries.cells", { library: l.name, text: words }).then((r) => r.cells, () => [] as CellSummary[])))
        .then((all) => live && setFound(all.flat()));
    }, 150);
    return () => (live = false, clearTimeout(t));
  }, [client, text, libs]);

  const point = usePoint(cell, vals);
  const out = useCellOutput(client, library, cell, vals);
  const inputs = point?.inputs ?? vals;
  const masks = useMasks(client, library, cell, inputs);
  const title = libs.find((l) => l.name === library)?.title ?? library;
  const counts = new Map<string, number>();
  for (const c of cells) for (const k of catsOf(c)) counts.set(k, (counts.get(k) ?? 0) + 1);
  const shownCells = found ?? cells.filter((c) => !category || catsOf(c).includes(category));
  const viewOf = p.views.find((v) => v.id === view) ?? p.views[0];
  const cellCat = cell ? cellCategories(cell).map(categoryName)[0] ?? OTHER : "";
  const pickLibrary = (n: string) => (setLibrary(n), setCategory(""), setCellName(""), setFound(undefined), setText(""));
  const pickCell = (lib: string, name: string) => (lib !== library && setLibrary(lib), setCellName(name));

  if (!client) return <div className="libview"><p className="muted">The library needs the Qixi server: libraries live in the knowledge base.</p></div>;
  return (
    <LibraryFrame
      client={client}
      top={<input data-kept className="libview-search" value={text} onChange={(e) => setText(e.target.value)} placeholder={p.searchHint ?? "Search every library"} aria-label="Search the libraries" />}
      path={<>
        {library ? <button className="link" onClick={() => pickLibrary(library)}>{title}</button> : <span className="muted">no library</span>}
        {library && (category || cell) && <> › <button className="link" onClick={() => (setCategory(category || cellCat), setCellName(""))}>{category || cellCat}</button></>}
        {library && !category && !cell && <> › All</>}
        {cell && <> › <b>{cellTitle(cell)}</b> › {viewOf?.label}</>}
      </>}
      {...(error ? { error } : {})}
      columns={[
        { label: "Library", head: <>Library <span className="libview-sub">stack order</span></>, body: <>
          {libs.map((l, i) => (
            <button key={l.name} className={`libview-row${l.name === library && !found ? " on" : ""}`} aria-pressed={l.name === library && !found} data-library={l.name} onClick={() => pickLibrary(l.name)} title={l.description}>
              <span className="libview-num" aria-label={`stack position ${i + 1}`}>{i + 1}</span>
              <span className="libview-name">{l.title || l.name}</span><span className="libview-count">{l.cells}</span>
            </button>
          ))}
          {!libs.length && <div className="muted libview-note">No libraries with 3D parts here.</div>}
          {shared && <button className="link libview-row" onClick={() => setGetting(true)} title="Shared parts and JLC parts: see what's there, take and update each">Get libraries…</button>}
        </> },
        { label: "Category", body: found ? <div className="muted libview-note">Search results from every library</div> : <>
          {library && <button className={`libview-row${!category ? " on" : ""}`} aria-pressed={!category} onClick={() => (setCategory(""), setCellName(""))}><span className="libview-name">All</span><span className="libview-count">{cells.length}</span></button>}
          {[...counts].sort((a, b) => (a[0] === OTHER ? 1 : b[0] === OTHER ? -1 : a[0].localeCompare(b[0]))).map(([k, n]) => (
            <button key={k} className={`libview-row${category === k ? " on" : ""}`} aria-pressed={category === k} data-category={k} onClick={() => (setCategory(k), setCellName(""))}>
              <span className="libview-name">{k}</span><span className="libview-count">{n}</span>
            </button>
          ))}
        </> },
        { label: "Cell", body: <>
          {shownCells.map((c) => (
            <button key={`${c.library}:${c.name}`} className={`libview-row libview-cell${c.library === library && c.name === cellName ? " on" : ""}`} aria-pressed={c.library === library && c.name === cellName} data-cell={c.name} onClick={() => pickCell(c.library, c.name)} title={c.description}>
              <span className="libview-name">{cellTitle(c)}</span><span className="libview-tag">{found && c.library !== library ? c.library : c.name}</span>
            </button>
          ))}
          {!shownCells.length && <div className="muted libview-note">{found ? "Nothing matches in any library." : library ? "No cells here yet." : ""}</div>}
        </> },
        { label: "View", body: cell ? <>
          {p.views.map((v) => {
            const has = v.has(cell);
            return (
              <button key={v.id} className={`libview-row${view === v.id ? " on" : ""}`} aria-pressed={view === v.id} data-view={v.id} onClick={() => setView(v.id)} title={v.title}>
                <span className="libview-name">{v.label}</span><span className={has ? "libview-has" : "libview-missing"} aria-label={has ? "has it" : "missing"}>{has ? "✓" : "–"}</span>
              </button>
            );
          })}
        </> : <div className="muted libview-note">Pick a cell.</div> },
      ]}
      below={getting && <div className="libview-bottom libview-bottom-empty"><GetLibraries client={client} onClose={() => setGetting(false)} onShow={pickLibrary} /></div>}
      {...(cell && !getting ? { fn: {
        inputs: <CellInputs cell={cell} values={inputs} onChange={(k, v) => setVals((x) => ({ ...x, [k]: v }))} point={point} masks={masks} />,
        output: { sub: <>{viewOf?.label.toLowerCase()} for these inputs</>, body: p.output(cell, out, point, viewOf?.id ?? "") },
        card: (
          <div className="libview-card" aria-label="Part info">
            <div className="libview-card-head"><h3>{cell.name}</h3><span className={`badge badge-${cell.provenance.verification.level}`}>{cell.provenance.verification.level}</span><ModelNotReported provenance={cell.provenance} /></div>
            <div className="muted">{cell.description}</div>
            <CellFacts cell={cell} out={out} point={point} />
            <MaskFacts m={masks} />
            <div className="libview-actions">{p.actions(cell, point, out, inputs, masks)}</div>
          </div>
        ),
      } } : getting ? {} : { empty: "Pick a cell to see its inputs, the part they make and its card here." })}
    />
  );
}
