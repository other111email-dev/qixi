/**
 * Making libraries and cells from the UI (batch 10 item 6, D0231): ＋ New library in the Library
 * view's Library column, and the Add to library form, opened from a distributor search result
 * (its key), a placed part's card ("save R4 as a cell"), or ＋ New cell. Both go through the
 * same session methods the agent's create_library / add_library_cell use (`libraries.create`,
 * `libraries.addPart`), so a person can do everything an agent can (hard rule 3). The form shows
 * the cell it would make first (`check: true`), drawn by the sheet's renderer.
 */
import { type LibraryCell, type LibraryInfo, PartKind, type SessionClient, type StackEntry } from "@zhinu/core";
import { darkTheme, libSymbolPrims, lightTheme, primsToSvg } from "@zhinu/render";
import { useEffect, useMemo, useState } from "react";
import { stackEdits } from "./library-stack.ts";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** What the Add to library form starts from. */
export interface AddRequest {
  /** A distributor result's key (parts.search). */
  key?: string;
  /** Its MPN, to name the cell and find a KiCad symbol. */
  mpn?: string;
  /** A placed part ("R4" or a uuid). */
  part?: string;
  /** The library to put it in. */
  library?: string;
}

/** ＋ New library: a workspace folder, optionally put in the design's stack (prefer, as library-stack.ts adds one). */
export function NewLibraryForm({ client, stack, onMade, onCancel }: { client: SessionClient; stack: StackEntry[]; onMade(name: string): void; onCancel(): void }) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [inStack, setInStack] = useState(true);
  const [msg, setMsg] = useState("");
  const make = async () => {
    try {
      const info = await client.call("libraries.create", { name: name.trim(), ...(title.trim() ? { title: title.trim() } : {}) });
      // The stack editor's rule (library-stack.ts): prefer, above the generic library when that is last.
      if (inStack && !stack.some((e) => e.library === info.name)) await stackEdits(client, stack).add(info.name, `add the new library ${info.name} to the stack`);
      toast(`Made library ${info.name} (${info.location}).`);
      onMade(info.name);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <form className="libview-form" aria-label="New library" onSubmit={(e) => (e.preventDefault(), void make())}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Folder name, e.g. parts" aria-label="Library name" autoFocus />
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" aria-label="Library title" />
      <label className="muted"><input type="checkbox" checked={inStack} onChange={(e) => setInStack(e.target.checked)} /> in this cell's stack</label>
      <div className="libview-actions">
        <button type="submit" className="primary" disabled={!name.trim()}>Make library</button>
        <button type="button" className="mini" onClick={onCancel}>Cancel</button>
      </div>
      {msg && <div className="fp-warn">{msg}</div>}
    </form>
  );
}

type SymbolFrom = "kicad" | "pins" | "part";

/** The Add to library form: library, name, kind, symbol (KiCad / a pin list / the placed part's), footprint; a preview, then Save. */
export function AddToLibraryForm({ client, libs, req, dark, onSaved, onCancel }: { client: SessionClient; libs: LibraryInfo[]; req: AddRequest; dark: boolean; onSaved(library: string, cell: LibraryCell): void; onCancel(): void }) {
  const writable = libs.filter((l) => !l.builtin && !l.error);
  const [library, setLibrary] = useState(req.library && writable.some((l) => l.name === req.library) ? req.library : writable[0]?.name ?? "");
  const [name, setName] = useState(req.mpn ?? "");
  const [kind, setKind] = useState<PartKind | "">("");
  const [from, setFrom] = useState<SymbolFrom>(req.part ? "part" : req.key ? "kicad" : "pins");
  const [symbol, setSymbol] = useState("");
  const [symbolHits, setSymbolHits] = useState<{ libId: string; description: string }[]>([]);
  const [pins, setPins] = useState("left: IN; right: OUT; top: VCC; bottom: GND");
  const [footprint, setFootprint] = useState("");
  const [pkg, setPkg] = useState("");
  const [preview, setPreview] = useState<{ cell?: LibraryCell; warnings: string[]; error?: string }>({ warnings: [] });
  const [tick, setTick] = useState(0);

  // A KiCad symbol for the MPN (its first words), as a start.
  useEffect(() => {
    if (from !== "kicad") return;
    const q = (symbol || req.mpn || "").trim();
    if (!q) return setSymbolHits([]);
    let live = true;
    const t = setTimeout(() => {
      client.call("library.search", { query: q.replace(/[-_/].*$/, ""), limit: 8 }).then((r) => live && setSymbolHits(r.hits), () => live && setSymbolHits([]));
    }, 200);
    return () => (live = false, clearTimeout(t));
  }, [client, from, symbol, req.mpn]);

  const params = useMemo(() => ({
    library, ...(name.trim() ? { name: name.trim() } : {}), ...(kind ? { kind } : {}), ...(req.key ? { key: req.key } : {}),
    ...(from === "kicad" && symbol.trim() ? { symbol: symbol.trim() } : {}), ...(from === "pins" ? { pins } : {}),
    // The placed part always gives its footprint, value and sourcing; its symbol only when no other is chosen.
    ...(req.part ? { part: req.part } : {}), ...(footprint.trim() ? { footprint: footprint.trim() } : {}), ...(pkg.trim() ? { package: pkg.trim() } : {}),
  }), [library, name, kind, req.key, req.part, from, symbol, pins, footprint, pkg]);

  // What it would make (check: true), redrawn as the form changes.
  useEffect(() => {
    if (!library) return setPreview({ warnings: [], error: "Make a library of your own first (＋ New library): the generic one can't take cells." });
    let live = true;
    const t = setTimeout(() => {
      client.call("libraries.addPart", { ...params, check: true }).then((r) => live && setPreview({ cell: r.cell, warnings: r.warnings }), (e: Error) => live && setPreview({ warnings: [], error: e.message }));
    }, 250);
    return () => (live = false, clearTimeout(t));
  }, [client, params, library, tick]);

  const save = async () => {
    try {
      const r = await client.call("libraries.addPart", { ...params, why: req.key ? "added from a distributor search in the library view" : req.part ? `saved ${req.part} as a cell from its card` : "made in the library view" });
      toast(`Added ${library}:${r.cell.name}.`);
      onSaved(library, r.cell);
    } catch (e) {
      setPreview((p) => ({ ...p, error: (e as Error).message }));
    }
  };
  const img = useMemo(() => (preview.cell ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(primsToSvg(libSymbolPrims(preview.cell.symbol, { x: 0, y: 0 }, 0, null), dark ? darkTheme : lightTheme))}` : undefined), [preview.cell, dark]);

  return (
    <form className="libview-form libview-addcell" aria-label="Add to library" onSubmit={(e) => (e.preventDefault(), void save())}>
      <h3>Add to library{req.part ? `: ${req.part}` : req.mpn ? `: ${req.mpn}` : ""}</h3>
      <label>Library <select value={library} onChange={(e) => setLibrary(e.target.value)} aria-label="Library to add to">
        {!writable.length && <option value="">(none yet)</option>}
        {writable.map((l) => <option key={l.name} value={l.name}>{l.title || l.name}</option>)}
      </select></label>
      <label>Name <input value={name} onChange={(e) => setName(e.target.value)} placeholder={req.mpn ?? "Cell name (default: the MPN)"} aria-label="Cell name" /></label>
      <label>Kind <select value={kind} onChange={(e) => setKind(e.target.value as PartKind | "")} aria-label="Kind">
        <option value="">(guess from the symbol)</option>
        {PartKind.options.map((k) => <option key={k} value={k}>{k}</option>)}
      </select></label>
      <div className="libview-actions" role="group" aria-label="Symbol from">
        <span className="muted">Symbol</span>
        <button type="button" className={`chip${from === "kicad" ? " on" : ""}`} aria-pressed={from === "kicad"} onClick={() => setFrom("kicad")}>KiCad symbol</button>
        <button type="button" className={`chip${from === "pins" ? " on" : ""}`} aria-pressed={from === "pins"} onClick={() => setFrom("pins")}>Box from pins</button>
        {req.part && <button type="button" className={`chip${from === "part" ? " on" : ""}`} aria-pressed={from === "part"} onClick={() => setFrom("part")}>{req.part}'s symbol</button>}
      </div>
      {from === "kicad" && (
        <>
          <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="KiCad symbol, e.g. Amplifier_Operational:AD817" aria-label="KiCad symbol" list="libview-symbol-hits" />
          <datalist id="libview-symbol-hits">{symbolHits.map((h) => <option key={h.libId} value={h.libId}>{h.description}</option>)}</datalist>
        </>
      )}
      {from === "pins" && <textarea value={pins} onChange={(e) => setPins(e.target.value)} rows={3} aria-label="Pins" placeholder="left: IN, EN:input; right: OUT:output; top: VIN; bottom: GND" />}
      <label>Footprint <input value={footprint} onChange={(e) => setFootprint(e.target.value)} placeholder={req.part ? "(the part's own)" : "KiCad footprint, e.g. Package_SO:SOIC-8_3.9x4.9mm_P1.27mm"} aria-label="Footprint" /></label>
      <label>Package <input value={pkg} onChange={(e) => setPkg(e.target.value)} placeholder="e.g. SOIC-8" aria-label="Package" /></label>
      {img && <img className="libview-symbol libview-preview" src={img} alt={`Preview of ${preview.cell!.name}`} />}
      {preview.cell && <div className="muted">{preview.cell.name} · {preview.cell.kind} · {preview.cell.symbol.pins.length} pins{preview.cell.sourcing?.mpn ? ` · MPN ${preview.cell.sourcing.mpn}` : ""}{preview.cell.sourcing?.lcsc ? ` · LCSC ${preview.cell.sourcing.lcsc}` : ""}</div>}
      {preview.warnings.map((w) => <div key={w} className="muted">{w}</div>)}
      {preview.error && <div className="fp-warn" role="alert">{preview.error}</div>}
      <div className="libview-actions">
        <button type="submit" className="primary" disabled={!preview.cell}>Add to {library || "library"}</button>
        <button type="button" className="mini" onClick={() => setTick((t) => t + 1)} title="Check it again">Check</button>
        <button type="button" className="mini" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
