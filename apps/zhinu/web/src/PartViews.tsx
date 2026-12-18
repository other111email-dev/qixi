/**
 * A part's views, the one strip under the library view, the BOM and the Parts table (batch 13 items 1
 * and 3, D0300, D0301): the symbol (the sheet's own renderer), the footprint (the board's footprint
 * drawing, FootprintPreview, from KiCad's footprint libraries) with package chips, and an info card.
 * Ben, 2026-11-27: "it'd be cool if on bottom of bom can show views of the part, just like in library
 * view. showing symbol, footprint, info card".
 *
 * - `PartStrip` is the layout (the `.libview-bottom` grid): the library view fills it with a library
 *   cell and its package, and its own card (Place, Bind, the n-port editor).
 * - `PlacedPartViews` fills it with placed parts *as they are in the design* (D0301): the symbol from
 *   the sheet's `libSymbols`, the Footprint field, the fields. A part with no library binding (a KiCad
 *   import) says "not in a library". A bound part whose Footprint field differs from its cell's
 *   package says so. Several parts (a BOM row) list their refs, clickable; parts that differ in
 *   library cell (KiCad groups by value + footprint, not by symbol) get chips to switch between them.
 *   Read-only (D0300: edits stay in the table's cells, or Open in library).
 *
 * The footprint box draws FootprintView (2D / 3D, D0303–D0305; wired in at the batch-13 merge),
 * in `FootprintBox` only.
 */
import { cellDefaultPackage, cellPackages, datasheetTarget, type Footprint, GENERIC_LIBRARY, KICAD_LIBRARY, type LibraryCell, librariesOf, type PartBinding, type Project, type SessionClient } from "@zhinu/core";
import { darkTheme, libSymbolPrims, lightTheme, primsToSvg } from "@zhinu/render";
import { type ReactNode, type Ref, useEffect, useMemo, useState } from "react";
import { useZhinu } from "./context.tsx";
import { FootprintView } from "./FootprintView.tsx";
import { openLibrary } from "./library-open.ts";
import { showOnSchematic } from "./show.ts";
import { openDatasheet } from "./workbench/tabs.ts";

type LibSymbol = LibraryCell["symbol"];

/** A library symbol drawn by the sheet's renderer, cropped to itself. */
export function SymbolDrawing({ symbol, dark, className, label }: { symbol: LibSymbol; dark: boolean; className: string; label: string }) {
  const src = useMemo(() => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(primsToSvg(libSymbolPrims(symbol, { x: 0, y: 0 }, 0, null), dark ? darkTheme : lightTheme))}`, [symbol, dark]);
  return <img className={className} src={src} alt={label} draggable={false} />;
}

/** A footprint read from KiCad's libraries (footprint.get), by its lib id. */
export function useFootprint(client: SessionClient | undefined, libId: string | undefined) {
  const [fp, setFp] = useState<{ libId: string; fp?: Footprint; error?: string }>();
  useEffect(() => {
    if (!client || !libId) return setFp(undefined);
    let live = true;
    client.call("footprint.get", { libId }).then((r) => live && setFp({ libId, fp: r.footprint }), (e: Error) => live && setFp({ libId, error: e.message }));
    return () => void (live = false);
  }, [client, libId]);
  return fp?.libId === libId ? fp : undefined;
}

/** The footprint box's drawing and caption (or why there is none). */
export function FootprintBox({ client, libId, none, caption }: { client: SessionClient | undefined; libId: string | undefined; none: ReactNode; caption?: ReactNode }) {
  const fp = useFootprint(client, libId);
  if (!libId) return <div className="muted libview-empty">{none}</div>;
  return (
    <>
      {!client ? <div className="muted libview-empty">Footprints are read from KiCad's libraries by the Qixi server.</div> : fp?.fp ? <FootprintView fp={fp.fp} /> : <div className="muted libview-empty">{fp?.error ?? "Reading the footprint…"}</div>}
      <div className="libview-caption">{caption ?? libId}</div>
    </>
  );
}

/** The strip: symbol | footprint (or another view) with package chips | card. */
export function PartStrip(p: {
  symbol?: LibSymbol;
  symbolLabel: string;
  symbolCaption: ReactNode;
  symbolExtra?: ReactNode;
  /** The figures' and the card's accessible names. */
  labels?: { symbol?: string; right?: string; card?: string };
  right: ReactNode;
  packages?: string[];
  pkg?: string;
  onPkg?(p: string): void;
  card: ReactNode;
  className?: string;
  stripRef?: Ref<HTMLDivElement>;
}) {
  const z = useZhinu();
  return (
    <div className={`libview-bottom${p.className ? ` ${p.className}` : ""}`} ref={p.stripRef}>
      <figure className="libview-box" aria-label={p.labels?.symbol ?? "Symbol preview"}>
        {p.symbol ? <SymbolDrawing symbol={p.symbol} dark={z.dark} className="libview-symbol" label={p.symbolLabel} /> : <div className="muted libview-empty">No symbol drawing in the sheet.</div>}
        {p.symbolExtra}
        <figcaption className="libview-caption">{p.symbolCaption}</figcaption>
      </figure>
      <figure className="libview-box" aria-label={p.labels?.right ?? "Footprint preview"}>
        {p.right}
        {(p.packages?.length ?? 0) > 1 && (
          <div className="libview-pkgs">
            {p.packages!.map((x) => <button key={x} className={`chip${x === p.pkg ? " on" : ""}`} aria-pressed={x === p.pkg} onClick={() => p.onPkg?.(x)}>{x}</button>)}
          </div>
        )}
      </figure>
      <div className="libview-card" aria-label={p.labels?.card ?? "Part info"}>{p.card}</div>
    </div>
  );
}

/** One placed part as it is in the design. */
export interface PlacedPart {
  uuid: string;
  ref: string;
  symbol?: LibSymbol;
  libId: string;
  fields: Record<string, string>;
  binding?: PartBinding;
}

/** The placed part with this symbol uuid: its sheet's library symbol, fields and binding. */
export function placedPart(project: Project | undefined, uuid: string): PlacedPart | undefined {
  if (!project) return undefined;
  for (const sheet of Object.values(project.sheets))
    for (const s of sheet.symbols)
      if (s.uuid === uuid) {
        const b = librariesOf(project).bindings[uuid];
        return { uuid, ref: s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?", symbol: sheet.libSymbols[s.libId], libId: s.libId, fields: s.fields, ...(b ? { binding: b } : {}) };
      }
  return undefined;
}

/** The placed part with this designator. */
export function placedPartByRef(project: Project | undefined, ref: string): PlacedPart | undefined {
  if (!project) return undefined;
  for (const sheet of Object.values(project.sheets))
    for (const s of sheet.symbols)
      if ((s.annotations.some((a) => a.reference === ref)) || s.fields["Reference"] === ref) return placedPart(project, s.uuid);
  return undefined;
}

/** What tells grouped parts apart: their library cell, or (no binding) their symbol's lib id. */
const cellKey = (p: PlacedPart) => (p.binding ? `${p.binding.library}:${p.binding.cell}` : p.libId);

/** The fields a card shows as sourcing, in this order (KiCad's and the distributors' usual names). */
const SOURCING = ["Manufacturer", "MPN", "Manufacturer Part Number", "LCSC", "JLC", "Digi-Key", "DigiKey", "Mouser", "Supplier", "Supplier Part Number", "Description"];

/** A short "R1, R2, R5 (3)". */
export const refList = (refs: string[]) => (refs.length > 1 ? `${refs.join(", ")} (${refs.length})` : refs[0] ?? "");

/** A bound part's cell package footprint, when its own Footprint field differs from it (D0301). */
function usePackageMismatch(client: SessionClient | undefined, part: PlacedPart | undefined): string | undefined {
  const [cellFp, setCellFp] = useState<{ key: string; fp?: string }>();
  const b = part?.binding;
  const key = b ? `${b.library}:${b.cell}:${b.package ?? ""}` : "";
  useEffect(() => {
    if (!client || !b || b.library === GENERIC_LIBRARY && !b.package) return setCellFp(undefined);
    let live = true;
    client.call("libraries.cell", { library: b.library, cell: b.cell }).then((r) => {
      const fps = cellPackages(r.cell);
      const pkg = b.package ?? cellDefaultPackage(r.cell) ?? Object.keys(fps)[0];
      if (live) setCellFp({ key, ...(pkg && fps[pkg]?.footprint ? { fp: fps[pkg]!.footprint } : {}) });
    }, () => live && setCellFp(undefined));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, key]);
  const own = part?.fields["Footprint"] ?? "";
  return cellFp?.key === key && cellFp.fp && own && cellFp.fp !== own ? cellFp.fp : undefined;
}

/**
 * Placed parts as they are in the design (D0301): the first one's symbol and footprint, a card with
 * value, sourcing, datasheet and the refs (click: shown on the schematic). `actions` replace the
 * default Open in library / Add to library.
 */
export function PlacedPartViews({ parts, heading, actions, className }: { parts: PlacedPart[]; heading?: ReactNode; actions?(p: PlacedPart): ReactNode; className?: string }) {
  const z = useZhinu();
  const client = z.src.mode === "live" ? z.src.client : undefined;
  const groups = useMemo(() => {
    const m = new Map<string, PlacedPart[]>();
    for (const p of parts) m.set(cellKey(p), [...(m.get(cellKey(p)) ?? []), p]);
    return [...m];
  }, [parts]);
  const [chosen, setChosen] = useState(0);
  const keys = groups.map((g) => g[0]).join("\n");
  useEffect(() => setChosen(0), [keys]);
  const group = groups[Math.min(chosen, groups.length - 1)]?.[1] ?? [];
  const part = group[0];
  const mismatch = usePackageMismatch(client, part);
  if (!part) return null;
  const f = part.fields;
  const footprint = f["Footprint"]?.trim() || undefined;
  const ds = f["Datasheet"] ? datasheetTarget(f["Datasheet"]) : undefined;
  const refs = parts.map((p) => p.ref);
  const where = part.binding ? (part.binding.library === KICAD_LIBRARY ? `${part.binding.cell} · from KiCad 9` : `${part.binding.library}:${part.binding.cell}`) : undefined;
  const sourcing = SOURCING.filter((k) => f[k]?.trim() && f[k] !== "~");
  const card = (
    <>
      <div className="libview-card-head">
        <h3>{heading ?? refList(refs)}</h3>
        <span className={`badge${where ? "" : " badge-generic"}`}>{where ? "in a library" : "not in a library"}</span>
      </div>
      <div className="muted">{where ? <>From <b>{where}</b>{part.binding?.package ? ` (${part.binding.package})` : ""}.</> : <>In this design, not in a library: its symbol {part.libId} is kept in the sheet.</>}</div>
      {groups.length > 1 && (
        <div className="libview-pkgs" role="group" aria-label="Library cells in this row">
          {groups.map(([k, g], i) => <button key={k} className={`chip${i === chosen ? " on" : ""}`} aria-pressed={i === chosen} onClick={() => setChosen(i)} title={`${g.map((x) => x.ref).join(", ")}`}>{k} ({g.length})</button>)}
        </div>
      )}
      <dl className="libview-dl">
        {f["Value"] && <div><dt>Value</dt><dd>{f["Value"]}</dd></div>}
        {sourcing.map((k) => <div key={k}><dt>{k}</dt><dd>{f[k]}</dd></div>)}
        <div><dt>Footprint</dt><dd>{footprint ?? <span className="muted">none</span>}</dd></div>
        {ds && <div><dt>Datasheet</dt><dd><button className="link" onClick={() => openDatasheet({ ...ds, part: part.ref })} title={f["Datasheet"]}>Open the datasheet</button></dd></div>}
      </dl>
      {mismatch && <div className="fp-warn" role="note">{part.ref} uses {footprint}; this cell's package is {mismatch}.</div>}
      <div className="libview-used">In this cell: {refs.map((r, i) => <span key={parts[i]!.uuid}>{i ? ", " : ""}<button className="link" onClick={() => showOnSchematic({ type: "symbol", id: parts[i]!.uuid })} title={`Show ${r} on the schematic`}>{r}</button></span>)}</div>
      <div className="libview-actions">
        {actions ? actions(part) : (
          <>
            <button className="mini" onClick={() => openPartInLibrary(z.project, part)} title={where ? `${where} in the library view` : `${part.ref} as it is in the design, then choose a library part for it`}>Open in library</button>
            {!where && client && <button className="mini" onClick={() => openLibrary({ add: { part: part.ref } })} title="Save this part as a cell of one of your libraries: its symbol, footprint, value, MPN and model (D0231)">Add to library</button>}
          </>
        )}
      </div>
    </>
  );
  return (
    <PartStrip
      className={className}
      symbol={part.symbol}
      symbolLabel={`${part.ref}'s symbol ${part.libId}`}
      symbolCaption={part.libId}
      labels={{ symbol: "Symbol in the cell", right: "Footprint in the cell", card: "Part in the cell" }}
      right={<FootprintBox client={client} libId={footprint} none={<>No footprint: its Footprint field is empty.</>} />}
      card={card}
    />
  );
}

/**
 * A placed part's library link (D0301): a bound part opens its cell; an unbound one opens the library
 * view on the part as it is in the design ("J1 in this design, not in a library"), the generic
 * library's category of its kind ready for "Choose a library part for J1…".
 */
export function openPartInLibrary(project: Project | undefined, part: PlacedPart, bind = false) {
  const b = part.binding ?? (project ? librariesOf(project).bindings[part.uuid] : undefined);
  // Unbound: no library or category chosen until "Choose a library part…" (batch 14 item 22, D0335).
  openLibrary(b ? { library: b.library, cell: b.cell, part: part.uuid, ...(bind ? { bind: part.ref } : {}) } : { ...(bind ? { library: GENERIC_LIBRARY, bind: part.ref } : {}), part: part.uuid });
}
