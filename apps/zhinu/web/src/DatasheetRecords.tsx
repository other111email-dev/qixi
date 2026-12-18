/**
 * The datasheet window (Qixi Q0036, batch 37 X1): a cell's datasheet view as records. Issues on top (with which side a
 * model follows), the sources (one picked: its claims, figures), claims grouped by quantity with their conditions and
 * variants (a family table's column shown per variant), figures plotted from their CSVs (the Plot window, the existing
 * Plot code), the variants and their groups. Each claim's page opens the PDF at that page, its box outlined when there
 * is one; who made a record and how is on hover. Words only, `.chip` / `.mini` from style.css (one look).
 */
import { useEffect, useMemo, useState } from "react";
import { parseDatasheetCsv as parseCsv, type DatasheetViewResult, type DsRecord, type LibraryCell, type PlotData, type SessionClient } from "@zhinu/core";
import { openDatasheet, openTab } from "./workbench/tabs.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

/** Who made a record, how and when (hover). */
function byText(r: DsRecord): string {
  const b = r.by;
  if (!b) return "no provenance";
  const who = b.kind === "human" ? `${b.id} (a person)` : b.kind === "agent" ? `${b.model ?? b.id} (an agent)` : `${b.id} (plain code)`;
  return `${who}${b.how ? `, ${b.how}` : ""}${b.at ? `, ${b.at.slice(0, 16).replace("T", " ")}` : ""}${isObj(r.checked) ? `; checked by ${str(r.checked.by)}` : ""}`;
}

const conditions = (r: DsRecord) => (isObj(r.at) ? Object.entries(r.at).map(([k, v]) => `${k} ${str(v)}`).join(", ") : str(r.conditions));
const valueText = (r: DsRecord) => {
  if (r.quantity === "pin" && isObj(r.pin)) {
    const p = r.pin as { name?: string; numbers?: Record<string, string>; type?: string };
    return `${str(p.name)} ${Object.entries(p.numbers ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ")}${p.type ? ` (${p.type})` : ""}`;
  }
  const parts = [r.min ? `min ${str(r.min)}` : "", r.typ ? `typ ${str(r.typ)}` : "", r.max ? `max ${str(r.max)}` : "", r.value ? str(r.value) : ""].filter(Boolean);
  return parts.length ? `${parts.join(" · ")}${r.unit ? ` ${str(r.unit)}` : ""}` : r.column ? "" : "blank";
};

/** The kept PDF of a source, opened at a page (box outlined when there is one). */
function openAt(v: DatasheetViewResult, sourceId: string | undefined, from: Obj | undefined, title: string) {
  const s = v.header.sources.find((x) => x.id === (sourceId ?? str(from?.source))) ?? v.header.sources.find((x) => !x.replaced);
  const kept = s?.kept ?? (s?.file ? `${v.dir}/${s.file}` : undefined);
  if (!kept && !s?.url) return;
  const page = typeof from?.page === "number" ? from.page : undefined;
  const box = isObj(from?.box) ? (from!.box as { x: number; y: number; w: number; h: number }) : undefined;
  openDatasheet({ tab: "pdf", ...(kept ? { fileId: `disk:workspace:${kept}` } : { url: s!.url! }), title, ...(page ? { page } : {}), ...(box ? { box } : {}) });
}

/** A figure's points from its CSV. */
function figurePoints(v: DatasheetViewResult, r: DsRecord): { x: number; y: number }[] {
  const t = typeof r.data === "string" ? v.files[r.data] : undefined;
  if (t === undefined) return [];
  return parseCsv(t).rows.map((row) => ({ x: Number(row[0]), y: Number(row[1]) })).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** A small picture of a figure (the Plot window shows it in full). */
function FigureSketch({ pts, logX, logY }: { pts: { x: number; y: number }[]; logX: boolean; logY: boolean }) {
  if (pts.length < 2) return null;
  const fx = (x: number) => (logX ? Math.log10(Math.max(x, 1e-30)) : x), fy = (y: number) => (logY ? Math.log10(Math.max(y, 1e-30)) : y);
  const xs = pts.map((p) => fx(p.x)), ys = pts.map((p) => fy(p.y));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const W = 160, H = 70, sx = (x: number) => 4 + ((x - x0) / (x1 - x0 || 1)) * (W - 8), sy = (y: number) => H - 4 - ((y - y0) / (y1 - y0 || 1)) * (H - 8);
  return (
    <svg className="ds-figure-sketch" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect x="0.5" y="0.5" width={W - 1} height={H - 1} fill="none" stroke="var(--border)" />
      <polyline fill="none" stroke="var(--accent)" strokeWidth="1.5" points={xs.map((x, i) => `${sx(x).toFixed(1)},${sy(ys[i]!).toFixed(1)}`).join(" ")} />
    </svg>
  );
}

/** A family table column per variant ("GL5528: 10-20"). */
function columnValues(v: DatasheetViewResult, column: string): { variant: string; text: string }[] {
  const [file, col] = column.split("#");
  const t = v.files[file!];
  if (t === undefined) return [];
  const c = parseCsv(t);
  const ci = c.columns.findIndex((x) => x.name === col);
  const ki = c.columns.findIndex((x) => x.name.startsWith("when."));
  return ci < 0 ? [] : c.rows.map((r) => ({ variant: ki >= 0 ? r[ki] ?? "" : "", text: r[ci] ?? "" }));
}

export function DatasheetRecords({ cell, client }: { cell: LibraryCell; client: SessionClient | undefined }) {
  const [v, setV] = useState<DatasheetViewResult | string | undefined>(undefined);
  const [source, setSource] = useState<string | undefined>(undefined);
  const mpn = cell.datasheetFile?.reading ?? cell.sourcing?.mpn ?? cell.name;
  const viewDir = cell.datasheetFile?.path.match(/^(.*\/views\/datasheet)\//)?.[1];
  useEffect(() => {
    if (!client) return setV("The datasheet's records are read by the Qixi server.");
    let live = true;
    setV(undefined);
    const byPath = viewDir ? client.call("datasheet.view", { path: viewDir }) : Promise.reject(new Error("no path"));
    byPath.catch(() => client.call("datasheet.view", { mpn })).then((r) => live && setV(r), (e: Error) => live && setV(e.message));
    const off = client.on("datasheets", () => {
      void (viewDir ? client.call("datasheet.view", { path: viewDir }) : client.call("datasheet.view", { mpn })).then((r) => live && setV(r), () => undefined);
    });
    return () => {
      live = false;
      off();
    };
  }, [client, mpn, viewDir]);
  const byQuantity = useMemo(() => {
    if (!v || typeof v === "string") return [];
    const m = new Map<string, DsRecord[]>();
    for (const r of v.records) if (r.kind === "claim" && (!source || !isObj(r.from) || !r.from.source || r.from.source === source)) m.set(str(r.quantity || r.parameter), [...(m.get(str(r.quantity || r.parameter)) ?? []), r]);
    return [...m].sort(([a], [b]) => (a === "pin" ? 1 : b === "pin" ? -1 : a.localeCompare(b)));
  }, [v, source]);
  if (v === undefined) return <div className="muted libview-empty">Reading the datasheet's records…</div>;
  if (typeof v === "string") return <div className="muted libview-empty">{v}</div>;
  const issues = v.records.filter((r) => r.kind === "issue" && str(r.status) !== "rejected");
  const figures = v.records.filter((r) => r.kind === "figure" && (!source || !isObj(r.from) || !r.from.source || r.from.source === source));
  const variants = v.records.filter((r) => r.kind === "variants");
  const ordering = v.records.find((r) => r.kind === "ordering");
  return (
    <div className="ds-records" aria-label="Datasheet records">
      {issues.length > 0 && (
        <div className="ds-issues" role="list" aria-label="Issues">
          {issues.map((r) => (
            <div key={r.id} role="listitem" className="ds-issue" title={byText(r)}>
              <b>{str(r.type)}</b>{Array.isArray(r.variants) ? ` (${(r.variants as string[]).join(", ")})` : ""}: {str(r.text ?? r.claim)}
              {r.follows ? <span className="muted"> · a model follows {str(r.follows)}</span> : null}
              {r.by_how_much ? <span className="muted"> · {str(r.by_how_much)}</span> : null}
            </div>
          ))}
        </div>
      )}
      <div className="ds-sources" aria-label="Sources">
        <span className="muted">Sources:</span>{" "}
        <button className={`chip${!source ? " on" : ""}`} onClick={() => setSource(undefined)}>All</button>
        {v.header.sources.map((s) => (
          <button key={s.id} className={`chip${source === s.id ? " on" : ""}`} title={`${s.name}${s.rev ? `, revision ${s.rev}` : ""}${s.replaced ? `, replaced ${s.replaced.at.slice(0, 10)}` : ""}${s.sha256 ? `, sha256 ${s.sha256.slice(0, 12)}…` : ""}`} onClick={() => setSource(s.id)}>
            {s.name}{s.rev ? ` rev ${s.rev}` : ""}{s.replaced ? " (older)" : ""}
          </button>
        ))}
        {v.header.sources.length > 0 && <button className="mini" onClick={() => openAt(v, source, undefined, `${cell.name} datasheet`)}>Open the PDF</button>}
      </div>
      {byQuantity.length === 0 && figures.length === 0 ? <div className="muted libview-empty">No claims yet: ask the chat to read the datasheet into claims (datasheet_claim), or add them here by hand.</div> : null}
      {byQuantity.map(([q, rs]) => (
        <div key={q} className="ds-quantity" aria-label={`Claims: ${q}`}>
          <div className="ds-quantity-name">{q === "pin" ? "Pins" : q}</div>
          {rs.map((r) => (
            <div key={r.id} className="ds-claim" title={byText(r)} aria-label={`Claim ${r.id}`}>
              <span className="ds-claim-id muted">{r.id}</span>{" "}
              {r.label ? <span>{str(r.label)} </span> : null}
              <span>{valueText(r)}</span>
              {conditions(r) ? <span className="muted"> at {conditions(r)}</span> : null}
              {Array.isArray(r.variants) ? <span className="muted"> · for {(r.variants as string[]).join(", ")}</span> : null}
              {r.estimated ? <span className="muted"> · estimated</span> : null}
              {isObj(r.from) && typeof r.from.page === "number" ? <> <button className="mini" onClick={() => openAt(v, undefined, r.from as Obj, `${cell.name} datasheet`)} title={isObj(r.from.box) ? "Open the PDF at this page, the box outlined" : "Open the PDF at this page"}>Page {r.from.page}</button></> : null}
              {typeof r.column === "string" ? (
                <div className="ds-column">
                  {columnValues(v, r.column).map((c, i) => <span key={i} className="ds-cell"><span className="muted">{c.variant}</span> {c.text || "blank"}</span>)}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ))}
      {figures.map((r) => {
        const pts = figurePoints(v, r);
        const x = (r.x ?? {}) as Obj, y = (r.y ?? {}) as Obj;
        const data: PlotData = { schemaVersion: 1, title: str(r.title), x: { name: str(x.quantity ?? x.name), ...(x.unit ? { unit: str(x.unit) } : {}), values: pts.map((p) => p.x), ...(x.log ? { log: true } : {}) }, traces: [{ name: str(y.quantity ?? y.name), ...(y.unit ? { unit: str(y.unit) } : {}), y: pts.map((p) => p.y) }] };
        return (
          <div key={r.id} className="ds-figure" title={byText(r)} aria-label={`Figure ${r.id}`}>
            <div><b>{str(r.title)}</b> <span className="muted">{str(y.quantity ?? y.name)} vs {str(x.quantity ?? x.name)}{conditions(r) ? ` at ${conditions(r)}` : ""}{Array.isArray(r.variants) ? ` · for ${(r.variants as string[]).join(", ")}` : ""} · {pts.length} points{r.error ? ` · reading error by ${str((r.error as Obj).method)}` : ""}</span></div>
            <FigureSketch pts={pts} logX={!!x.log} logY={!!y.log} />
            <div>
              {pts.length > 0 && <button className="mini" onClick={() => openTab({ tab: "plot", data, title: str(r.title) })}>Plot</button>}{" "}
              {isObj(r.from) && typeof r.from.page === "number" ? <button className="mini" onClick={() => openAt(v, undefined, r.from as Obj, `${cell.name} datasheet`)}>Page {r.from.page}</button> : null}
            </div>
          </div>
        );
      })}
      {(variants.length > 0 || ordering) && (
        <div className="ds-variants" aria-label="Variants">
          {variants.map((r) => (
            <div key={r.id} title={byText(r)}>
              <b>{r.role === "ordering" ? "Ordering codes" : "Variants"}</b> <span className="muted">{str(r.table)}</span>
              {Array.isArray(r.groups) && r.groups.length > 0 ? <div>{(r.groups as { id: string; name?: string; variants: string[] }[]).map((g) => <div key={g.id}><span className="chip on">{g.name ?? g.id}</span> {g.variants.join(", ")}</div>)}</div> : null}
            </div>
          ))}
          {ordering && <div className="muted" title={byText(ordering)}>Ordering: {Object.keys(isObj(ordering.inputs) ? ordering.inputs : {}).join(", ") || "no inputs"}{isObj(ordering.code) ? ` · part number ${str(ordering.code.template)}` : ""}{Array.isArray(ordering.rules) && ordering.rules.length ? ` · ${ordering.rules.length} rule(s) not yet claims` : ""}</div>}
        </div>
      )}
      {v.findings.filter((f) => f.level !== "info").map((f, i) => <div key={i} className="muted" role="note">{f.level}: {f.message}</div>)}
    </div>
  );
}
