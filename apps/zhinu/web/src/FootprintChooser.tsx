/**
 * The footprint chooser (D0176): KiCad's footprint libraries,
 * narrowed by the part's symbol as KiCad's chooser does (its footprint filters
 * and pin count, pcbnew/footprint_chooser_frame.cpp), with a preview and the
 * pad ↔ pin check of the highlighted footprint against this part (D0178).
 * Assigning goes through symbol.setField (one command API, D0004).
 */
import { amongOthers, type Footprint, type FootprintCheck, type FootprintHit, type FootprintIssue, kicadLibrariesHowTo, librariesOf, type PartFootprint, type Project, type SessionClient } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { FootprintPreview } from "./FootprintPreview.tsx";
import { footprintName } from "./footprint-name.ts";

/** Every unit of a designator, on every sheet. */
function unitsOf(project: Project, ref: string): string[] {
  return Object.values(project.sheets).flatMap((d) => d.symbols.filter((s) => s.annotations.some((a) => a.reference === ref) || (!s.annotations.length && s.fields["Reference"] === ref)).map((s) => s.uuid));
}

/** Other parts with the same symbol and value (a row of the BOM), for assigning them all at once. */
function sameParts(project: Project, ref: string): string[] {
  const all = Object.values(project.sheets).flatMap((d) => d.symbols.map((s) => ({ s, refs: s.annotations.map((a) => a.reference) })));
  const me = all.find((x) => x.refs.includes(ref))?.s;
  if (!me) return [];
  const out = new Set<string>();
  for (const { s, refs } of all) if (s.libId === me.libId && (s.fields["Value"] ?? "") === (me.fields["Value"] ?? "") && s.onBoard) for (const r of refs) if (r !== ref && !r.startsWith("#")) out.add(r);
  return [...out].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** The maker's own footprint for a library part, which the design carries (D0556), and KiCad's for the same package. */
function makersOf(project: Project, ref: string): { libId: string; fp: PartFootprint } | undefined {
  const { bindings, footprints } = librariesOf(project), b = unitsOf(project, ref).map((u) => bindings[u]).find(Boolean);
  const hit = b && Object.entries(footprints ?? {}).filter(([, f]) => f.from.library === b.library && f.from.cell === b.cell && f.from.package === b.package);
  // After an update of the part both versions' are here: the one of its version, else the newest.
  const best = hit?.find(([, f]) => f.from.revision === (b!.revision ?? 1)) ?? hit?.sort((x, y) => y[1].from.revision - x[1].from.revision)[0];
  return best && { libId: best[0], fp: best[1] };
}

interface Props {
  client: SessionClient;
  project: Project;
  /** The part's designator. */
  part: string;
  onClose(): void;
}

export function FootprintChooser({ client, project, part, onClose }: Props) {
  const [row, setRow] = useState<FootprintCheck>();
  const [available, setAvailable] = useState(true);
  const [query, setQuery] = useState("");
  const [useFilters, setUseFilters] = useState(true);
  const [usePins, setUsePins] = useState(true);
  const [hits, setHits] = useState<FootprintHit[]>([]);
  const [total, setTotal] = useState(0);
  /** A search is on its way (the first one also reads the libraries): not "no match" yet. */
  const [searching, setSearching] = useState(true);
  const [active, setHit] = useState(0);
  /** One of the two chips (the maker's, KiCad's), until something in the list is pointed at. */
  const [picked, setPicked] = useState<string>();
  const setActive = (v: number | ((a: number) => number)) => (setPicked(undefined), setHit(v));
  const [preview, setPreview] = useState<{ libId: string; fp?: Footprint; issues?: FootprintIssue[]; error?: string }>();
  const [alsoOthers, setAlsoOthers] = useState(false);
  const [status, setStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const others = useMemo(() => sameParts(project, part), [project, part]);
  const makers = useMemo(() => makersOf(project, part), [project, part]);

  useEffect(() => input.current?.focus(), []);
  // The part's symbol: its filters, pin count and current footprint.
  useEffect(() => {
    let live = true;
    void client.call("footprint.check", { refs: [part] }).then((r) => {
      if (!live) return;
      setAvailable(r.available);
      setRow(r.parts[0]);
    }).catch((e: Error) => setStatus(e.message));
    return () => void (live = false);
  }, [client, part, project]);

  const filters = row && useFilters && row.filters.length ? row.filters : undefined;
  const pinCount = row && usePins && row.pinCount ? row.pinCount : undefined;
  useEffect(() => {
    if (!row || !available) return;
    let live = true;
    setSearching(true);
    const t = setTimeout(() => {
      void client.call("footprint.search", { query, limit: 200, ...(filters ? { filters } : {}), ...(pinCount !== undefined ? { pinCount } : {}) }).then((r) => {
        if (!live) return;
        setSearching(false);
        setHits(r.hits);
        setTotal(r.total);
        // The current footprint highlighted when it's in the list.
        const cur = r.hits.findIndex((h) => h.libId === row.footprint);
        setHit(query ? 0 : Math.max(cur, 0));
      }).catch((e: Error) => live && (setSearching(false), setStatus(e.message)));
    }, 150);
    return () => (live = false, clearTimeout(t));
  }, [client, query, row, available, filters?.join(" "), pinCount]);

  const activeId = picked ?? hits[active]?.libId;
  useEffect(() => {
    if (!activeId) return setPreview(undefined);
    let live = true;
    void client.call("footprint.get", { libId: activeId, ref: part }).then(
      (r) => live && setPreview({ libId: activeId, fp: r.footprint, ...(r.issues ? { issues: r.issues } : {}) }),
      (e: Error) => live && setPreview({ libId: activeId, error: e.message }),
    );
    return () => void (live = false);
  }, [client, activeId, part]);

  const assign = async (libId: string | undefined) => {
    if (!libId) return;
    const refs = [part, ...(alsoOthers ? others : [])];
    const commands = refs.flatMap((r) => unitsOf(project, r)).map((uuid) => ({ type: "symbol.setField", args: { uuid, name: "Footprint", value: libId } }));
    try {
      await client.call("dispatch", { commands: commands as never, why: `footprint ${libId} for ${refs.join(", ")}` });
      onClose();
    } catch (e) {
      setStatus((e as Error).message);
    }
  };

  const noPin = new Set(preview?.issues?.flatMap((x) => x.pads ?? []) ?? []);
  const shownFilters = row?.filters.join(" ") ?? "";
  return (
    <div className="chooser fp-chooser" role="dialog" aria-label={`Footprint for ${part}`}>
      <input data-kept
        ref={input}
        value={query}
        placeholder={`Search footprints for ${part}: 0603, SOT-23-5, QFN-24, USB C…`}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, hits.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter") void assign(activeId);
          else return;
          e.preventDefault();
        }}
        aria-label="Search footprints"
      />
      {makers && (
        <div className="fp-filters" role="group" aria-label="Whose pads">
          <button className={`chip${activeId === makers.libId ? " on" : ""}`} aria-pressed={activeId === makers.libId} onClick={() => setPicked(makers.libId)} title={`The pads the datasheet recommends (page ${makers.fp.from.page})`}>The maker's pads{row?.footprint === makers.libId ? " · current" : ""}</button>
          {makers.fp.from.kicad && <button className={`chip${activeId === makers.fp.from.kicad ? " on" : ""}`} aria-pressed={activeId === makers.fp.from.kicad} onClick={() => setPicked(makers.fp.from.kicad)} title={makers.fp.from.kicad}>KiCad's {makers.fp.from.kicad.split(":")[1]}{row?.footprint === makers.fp.from.kicad ? " · current" : ""}</button>}
        </div>
      )}
      {row && available && (
        <div className="fp-filters">
          {row.filters.length > 0 && <button className={`chip${useFilters ? " on" : ""}`} aria-pressed={useFilters} onClick={() => setUseFilters((v) => !v)} title="Only footprints the symbol's footprint filters allow (KiCad's ki_fp_filters)">Filters: {shownFilters.length > 40 ? `${shownFilters.slice(0, 40)}…` : shownFilters}</button>}
          {row.pinCount > 0 && <button className={`chip${usePins ? " on" : ""}`} aria-pressed={usePins} onClick={() => setUsePins((v) => !v)} title="Only footprints with as many pads as the symbol has pins">{row.pinCount} pins</button>}
          <span className="muted">{searching && !hits.length ? "Searching…" : `${total} footprint${total === 1 ? "" : "s"}`}{row.footprint ? ` · now ${footprintName(row.footprint)}` : ""}</span>
        </div>
      )}
      <div className="fp-body">
        <div className="chooser-list">
          {!available && <div className="muted fp-note">{amongOthers(client.hello.access) ? "This Qixi doesn't have KiCad's footprints." : <>KiCad's footprint libraries aren't here. {kicadLibrariesHowTo("footprint")}</>} Generic chip parts (0402–1206) get generated footprints without them; type a footprint id (Library:Name) into the Footprint field, or make one from a datasheet.</div>}
          {available && searching && !hits.length && <div className="muted fp-note">Searching KiCad's footprint libraries… (the first search reads them all, a few seconds)</div>}
          {available && row && !searching && !hits.length && (
            <div className="muted fp-note">
              No footprints match.{(filters || pinCount !== undefined) && <> <button className="mini" onClick={() => (setUseFilters(false), setUsePins(false))}>Search all footprints</button></>}
            </div>
          )}
          {hits.map((h, i) => (
            <button key={h.libId} className={`chooser-item${!picked && i === active ? " on" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} onDoubleClick={() => void assign(h.libId)} title={h.description}>
              <b>{h.libId.split(":")[1]}</b>
              <span className="muted"> · {h.libId.split(":")[0]} · {h.padCount} pads{h.libId === row?.footprint ? " · current" : ""}</span>
            </button>
          ))}
          {total > hits.length && <div className="muted fp-note">… {total - hits.length} more: type more to narrow it down</div>}
        </div>
        <div className="fp-side">
          {preview?.fp && <FootprintPreview fp={preview.fp} noPin={noPin} />}
          {preview?.error && <div className="muted">{preview.error}</div>}
          {preview?.fp && (
            <div className="fp-check" aria-label="Pad and pin check">
              {preview.issues && !preview.issues.length && <div className="fp-ok">Every pin has a pad and every pad a pin.</div>}
              {preview.issues?.map((x) => <div key={x.kind} className={x.severity === "error" ? "fp-error" : "fp-warn"}>{x.message}</div>)}
              {preview.fp.description && <div className="muted fp-descr">{preview.fp.description}</div>}
            </div>
          )}
        </div>
      </div>
      <div className="chooser-foot muted">
        <span>{status || "Enter or double-click to assign · Esc to close"}</span>
        {others.length > 0 && (
          <label title={others.join(", ")}>
            <input type="checkbox" checked={alsoOthers} onChange={(e) => setAlsoOthers(e.target.checked)} /> also {others.length} more like it
          </label>
        )}
        <button className="primary" disabled={!activeId} onClick={() => void assign(activeId)}>Assign</button>
        <button className="mini" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
