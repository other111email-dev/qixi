/**
 * The shared parts on qixi.app (Qixi Q0574): the editor's Library window, to look at only. The search, kinds and parts on
 * top; below, the part's numbers, its drawing and its card. Read from the library's public repository by the reader's browser.
 */
import { listedViewFolders, viewWord } from "@zhinu/core";
import { LibraryFrame } from "@qixi/workbench/library-frame";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { FootprintPreview } from "../FootprintPreview.tsx";
import { SymbolDrawing } from "../SymbolDrawing.tsx";
import { type Footprints, found, kindName, type PartFile, type PartLine, pictureOf, readPart, webLink } from "./data.ts";

const Shape = lazy(() => import("./Shape.tsx").then((m) => ({ default: m.Shape })));
/** What the page can draw of a part, of the views it has, called and ordered as everywhere (Qixi Q0598). */
const viewsOf = (p: PartLine) => listedViewFolders(["symbol", ...(p.footprints?.length ? ["layout"] : []), ...(p.shape ? ["3d"] : [])]);

/** The part named after the # in the address, so a part can be linked to. */
const named = () => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ""; } };
function useNamed(): [string, (name: string) => void] {
  const [name, set] = useState(named);
  useEffect(() => { const f = () => set(named()); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return [name, (n) => { history.replaceState(null, "", n ? `#${encodeURIComponent(n)}` : location.pathname + location.search); set(n); }];
}
function useDark(): boolean {
  const q = useMemo(() => matchMedia("(prefers-color-scheme: dark)"), []), [dark, set] = useState(q.matches);
  useEffect(() => { const f = () => set(q.matches); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, [q]);
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  return dark;
}

function Numbers({ part, error }: { part: PartFile | undefined; error: string | undefined }) {
  const n = part?.numbers, t = part?.table;
  return (
    <div className="libview-inputs" aria-label="Datasheet numbers" tabIndex={0}>
      <div className="libview-head">Datasheet numbers</div>
      {!part && <div className="muted libview-note">{error ?? "Reading…"}</div>}
      {part && !n && !t && <div className="muted libview-note">None yet.</div>}
      {n && (
        <table className="libview-table">
          <thead><tr><th>What</th><th>Min</th><th>Typ</th><th>Max</th><th>Unit</th></tr></thead>
          <tbody>{n.map((x, i) => <tr key={i}><td>{x.what}{x.symbol && <span className="muted"> {x.symbol}</span>}{(x.conditions || x.page) && <div className="muted">{[x.conditions, x.page && `p. ${x.page}`].filter(Boolean).join(" · ")}</div>}</td><td>{x.min}</td><td>{x.typ}</td><td>{x.max}</td><td>{x.unit}</td></tr>)}</tbody>
        </table>
      )}
      {t && (
        <table className="libview-table">
          <thead><tr>{t.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

function Drawing({ line, part, view, from, footprints, dark }: { line: PartLine; part: PartFile | undefined; view: string; from: string; footprints: Footprints; dark: boolean }) {
  const [turning, setTurning] = useState(false);
  if (view === "symbol") return part?.symbol ? <SymbolDrawing symbol={part.symbol} dark={dark} className="libview-symbol" label={`Symbol of ${line.name}`} /> : <div className="muted libview-empty">{part ? "No symbol." : "Reading…"}</div>;
  if (view === "layout") {
    const id = line.footprints?.[0], fp = id ? footprints[id] : undefined;
    if (!id) return <div className="muted libview-empty">No footprint.</div>;
    return <>{fp ? <FootprintPreview fp={fp} /> : <div className="muted libview-empty">No drawing of it here.</div>}<div className="libview-caption">{id}{fp && " · drawing from KiCad's library (CC BY-SA 4.0)"}</div></>;
  }
  if (!line.shape) return <div className="muted libview-empty">No 3D shape of its own yet.</div>;
  if (turning) return <Suspense fallback={<div className="muted libview-empty">Reading…</div>}><Shape from={from} name={line.name} /></Suspense>;
  return <button className="parts-picture" onClick={() => setTurning(true)}><img src={pictureOf(from, line.name)} alt={line.name} /><span className="chip">Turn it in 3D</span></button>;
}

function Card({ line, part, library }: { line: PartLine; part: PartFile | undefined; library: string }) {
  const now = part?.versions?.find((v) => v.version === line.version), sheet = webLink(part?.datasheet), m = part?.model;
  return (
    <div className="libview-card" aria-label="Part info">
      <div className="libview-card-head"><h3>{line.name}</h3><span className="badge">version {line.version}</span></div>
      <div>{line.about}</div>
      {now?.mistake && <div className="fp-warn">Known mistake: {now.mistake}</div>}
      <dl className="libview-dl">
        {line.maker && <><dt>Maker</dt><dd>{line.maker}</dd></>}
        {line.mpn && <><dt>Part number</dt><dd>{line.mpn}</dd></>}
        <dt>Simulation</dt><dd>{line.model ? `Has a model${m?.checks ? `, ${m.checks - (m.failing ?? 0)} of ${m.checks} checks pass` : ""}` : "No model"}</dd>
        <dt>Checked</dt><dd>{line.checked ? "By a person" : "Not by a person"}</dd>
      </dl>
      {part?.gaps && <details><summary>Known gaps ({part.gaps.length})</summary><ul>{part.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul></details>}
      {(part?.versions?.length ?? 0) > 1 && <details><summary>Versions</summary><ul>{[...part!.versions!].reverse().map((v) => <li key={v.version}>{v.version}{v.note && `: ${v.note}`}{v.mistake && <b> Known mistake: {v.mistake}</b>}</li>)}</ul></details>}
      <div className="libview-actions">{sheet && <a href={sheet} rel="noreferrer">Datasheet</a>}<a href={`${library}/tree/main/parts/${encodeURIComponent(line.name)}`}>Files</a></div>
    </div>
  );
}

export function PartsPage({ parts, from, library, footprints }: { parts: PartLine[]; from: string; library: string; footprints: Footprints }) {
  const dark = useDark(), list = useRef<HTMLDivElement>(null);
  /** A part linked to from elsewhere is in sight in the list (its column only: the page itself stays where it is). */
  useEffect(() => { const row = list.current?.querySelector<HTMLElement>(".on"), col = list.current?.parentElement; if (row && col) col.scrollTop = row.offsetTop - col.offsetTop - 30; }, []);
  const [search, setSearch] = useState(""), [kind, setKind] = useState(""), [view, setView] = useState("symbol");
  const [name, pick] = useNamed(), line = parts.find((p) => p.name === name);
  const [read, setRead] = useState<{ name: string; part?: PartFile; error?: string }>();
  useEffect(() => {
    if (!line) return;
    let live = true;
    readPart(from, line.name).then((part) => live && setRead({ name: line.name, part }), (e: Error) => live && setRead({ name: line.name, error: e.message }));
    return () => void (live = false);
  }, [from, line]);
  const part = read && read.name === line?.name ? read.part : undefined, error = read && read.name === line?.name ? read.error : undefined;
  const hits = found(parts, search), kinds = new Map<string, number>();
  for (const p of hits) kinds.set(kindName(p.kind), (kinds.get(kindName(p.kind)) ?? 0) + 1);
  const shown = line && viewsOf(line).includes(view) ? view : "symbol";
  const listed = hits.filter((p) => !kind || kindName(p.kind) === kind);
  return (
    <LibraryFrame
      client={undefined}
      top={<input className="libview-search" type="search" placeholder="Search" aria-label="Search the parts" value={search} onChange={(e) => (setSearch(e.target.value), setKind(""))} />}
      path={<>Shared parts{kind && <> › <b>{kind}</b></>}{line && <> › <b>{line.name}</b></>}</>}
      columns={[
        { label: "Kind", body: <>
          <button className={`libview-row${kind ? "" : " on"}`} aria-pressed={!kind} onClick={() => setKind("")}><span className="libview-name">All</span><span className="libview-count">{hits.length}</span></button>
          {[...kinds].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => <button key={k} className={`libview-row${k === kind ? " on" : ""}`} aria-pressed={k === kind} onClick={() => setKind(k)}><span className="libview-name">{k}</span><span className="libview-count">{n}</span></button>)}
        </> },
        { label: "Part", body: <div ref={list}>
          {listed.map((p) => <button key={p.name} className={`libview-row${p === line ? " on" : ""}`} aria-pressed={p === line} title={p.about} onClick={() => pick(p.name)}><span className="libview-name">{p.name}</span></button>)}
          {!listed.length && <div className="muted libview-note">Nothing found.</div>}
        </div> },
      ]}
      {...(line ? { fn: {
        inputs: <Numbers part={part} error={error} />,
        output: {
          sub: <span className="libview-chips">{viewsOf(line).map((v) => <button key={v} className={`chip${v === shown ? " on" : ""}`} aria-pressed={v === shown} onClick={() => setView(v)}>{viewWord(v)}</button>)}</span>,
          body: <div className="libview-box" key={`${line.name} ${shown}`}><Drawing line={line} part={part} view={shown} from={from} footprints={footprints} dark={dark} /></div>,
        },
        card: <Card line={line} part={part} library={library} />,
      } } : { empty: "Pick a part." })}
    />
  );
}
