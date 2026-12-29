/**
 * The footprint chooser (D0176): KiCad's footprint libraries,
 * narrowed by the part's symbol as KiCad's chooser does (its footprint filters
 * and pin count, pcbnew/footprint_chooser_frame.cpp), with a preview and the
 * pad ↔ pin check of the highlighted footprint against this part (D0178).
 * Assigning goes through symbol.setField (one command API, D0004).
 */
import { amongOthers, type Footprint, type FootprintCheck, type FootprintHit, type FootprintIssue, kicadLibrariesHowTo, type Project, type SessionClient } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";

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

/** The footprint drawn from above: courtyard, fab and silkscreen outlines, pads (those with no symbol pin marked). */
export function FootprintPreview({ fp, noPin }: { fp: Footprint; noPin?: ReadonlySet<string> }) {
  const pad = 0.6;
  const xs = [fp.bounds.x0, fp.bounds.x1, ...fp.pads.flatMap((p) => [p.x - p.w / 2, p.x + p.w / 2])];
  const ys = [fp.bounds.y0, fp.bounds.y1, ...fp.pads.flatMap((p) => [p.y - p.h / 2, p.y + p.h / 2])];
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad, w = Math.max(...xs) - x0 + pad, h = Math.max(...ys) - y0 + pad;
  const layerClass = (l: string) => (l === "F.CrtYd" ? "fp-crtyd" : l === "F.SilkS" ? "fp-silk" : l === "F.Fab" ? "fp-fab" : undefined);
  return (
    <svg className="fp-preview" viewBox={`${x0} ${y0} ${w} ${h}`} role="img" aria-label={`Footprint ${fp.name}: ${fp.pads.length} pads`}>
      {fp.graphics.map((g, i) => {
        const cls = layerClass(g.layer);
        if (!cls) return null;
        const sw = Math.max(g.width, 0.05);
        if (g.kind === "line") return <line key={i} className={cls} x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} strokeWidth={sw} />;
        if (g.kind === "rect") return <rect key={i} className={cls} x={Math.min(g.a.x, g.b.x)} y={Math.min(g.a.y, g.b.y)} width={Math.abs(g.b.x - g.a.x)} height={Math.abs(g.b.y - g.a.y)} strokeWidth={sw} />;
        if (g.kind === "circle") return <circle key={i} className={cls} cx={g.c.x} cy={g.c.y} r={g.r} strokeWidth={sw} />;
        if (g.kind === "poly") return <polygon key={i} className={cls} points={g.pts.map((p) => `${p.x},${p.y}`).join(" ")} strokeWidth={sw} />;
        // An arc through three points: SVG's arc with the sweep from the middle point's side.
        const { start: a, mid: m, end: b } = g;
        const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
        if (!d) return <line key={i} className={cls} x1={a.x} y1={a.y} x2={b.x} y2={b.y} strokeWidth={sw} />;
        const ux = ((a.x ** 2 + a.y ** 2) * (m.y - b.y) + (m.x ** 2 + m.y ** 2) * (b.y - a.y) + (b.x ** 2 + b.y ** 2) * (a.y - m.y)) / d;
        const uy = ((a.x ** 2 + a.y ** 2) * (b.x - m.x) + (m.x ** 2 + m.y ** 2) * (a.x - b.x) + (b.x ** 2 + b.y ** 2) * (m.x - a.x)) / d;
        const r = Math.hypot(a.x - ux, a.y - uy);
        // Going from start through mid to end: increasing screen angle (y down) is SVG's sweep 1.
        const ang = (p: { x: number; y: number }) => Math.atan2(p.y - uy, p.x - ux);
        const turn = (t: number) => ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const toMid = turn(ang(m) - ang(a)), toEnd = turn(ang(b) - ang(a));
        const sweep = toMid < toEnd ? 1 : 0, extent = sweep ? toEnd : 2 * Math.PI - toEnd;
        return <path key={i} className={cls} d={`M ${a.x} ${a.y} A ${r} ${r} 0 ${extent > Math.PI ? 1 : 0} ${sweep} ${b.x} ${b.y}`} strokeWidth={sw} />;
      })}
      {fp.pads.map((p, i) => {
        const cls = `fp-pad${!p.copper ? " fp-pad-other" : p.type === "np_thru_hole" ? " fp-pad-hole" : noPin?.has(p.number) ? " fp-pad-bad" : ""}`;
        const rx = p.shape === "circle" || p.shape === "oval" ? Math.min(p.w, p.h) / 2 : p.shape === "roundrect" ? Math.min(p.w, p.h) * 0.25 : 0;
        const font = Math.min(p.w, p.h) * 0.55;
        return (
          <g key={i} transform={`translate(${p.x} ${p.y}) rotate(${-p.angle})`}>
            <rect className={cls} x={-p.w / 2} y={-p.h / 2} width={p.w} height={p.h} rx={rx} />
            {p.drill > 0 && <circle className="fp-drill" r={p.drill / 2} />}
            {p.number && p.copper && font > 0.15 && <text className="fp-num" fontSize={font} textAnchor="middle" dominantBaseline="central" transform={`rotate(${p.angle})`}>{p.number}</text>}
          </g>
        );
      })}
    </svg>
  );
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
  const [active, setActive] = useState(0);
  const [preview, setPreview] = useState<{ libId: string; fp?: Footprint; issues?: FootprintIssue[]; error?: string }>();
  const [alsoOthers, setAlsoOthers] = useState(false);
  const [status, setStatus] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const others = useMemo(() => sameParts(project, part), [project, part]);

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
        setActive(query ? 0 : Math.max(cur, 0));
      }).catch((e: Error) => live && (setSearching(false), setStatus(e.message)));
    }, 150);
    return () => (live = false, clearTimeout(t));
  }, [client, query, row, available, filters?.join(" "), pinCount]);

  const activeId = hits[active]?.libId;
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
      {row && available && (
        <div className="fp-filters">
          {row.filters.length > 0 && <button className={`chip${useFilters ? " on" : ""}`} aria-pressed={useFilters} onClick={() => setUseFilters((v) => !v)} title="Only footprints the symbol's footprint filters allow (KiCad's ki_fp_filters)">Filters: {shownFilters.length > 40 ? `${shownFilters.slice(0, 40)}…` : shownFilters}</button>}
          {row.pinCount > 0 && <button className={`chip${usePins ? " on" : ""}`} aria-pressed={usePins} onClick={() => setUsePins((v) => !v)} title="Only footprints with as many pads as the symbol has pins">{row.pinCount} pins</button>}
          <span className="muted">{searching && !hits.length ? "Searching…" : `${total} footprint${total === 1 ? "" : "s"}`}{row.footprint ? ` · now ${row.footprint}` : ""}</span>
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
            <button key={h.libId} className={`chooser-item${i === active ? " on" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} onDoubleClick={() => void assign(h.libId)} title={h.description}>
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
