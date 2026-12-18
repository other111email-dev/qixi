/**
 * The symbol window (batch 10 item 8, D0233; rebuilt in batch 32 g3, D0507): a dock window like the Library view. It
 * edits one symbol with SymbolEditor (the Draw toolbar's tools plus Pin, Reference and Name):
 *
 * - **a cell of yours** (`cellId`; the Workspace's 🔣 Symbol row, D0507): its symbol view
 *   `<cell>/views/symbol/symbol.json`, the file a library cell keeps. Saved as it changes (checked first: pins,
 *   numbers, KiCad's reader). "Make a symbol…" (`make`) starts from the pins the cell's schematic exposes. The bottom
 *   strip compares the symbol's pins with the schematic's, says Saved, and where the open cell uses this one, with
 *   Update U2 for the parts that still show an older symbol (`cell.updateParts`, batch 33 c6; one undo step).
 * - **a library cell** (`library` + `cell`, the Library view's Edit symbol, a part card's Edit symbol…, Add a part →
 *   Symbol editor…): Save checks it on the server and writes it into a workspace library (`libraries.saveSymbol`, a
 *   new revision); for a cell placed in the open design it then offers Update parts (`libraries.updateParts`,
 *   Altium's "update from library"; one undo step).
 *
 * D0233's "pin table in, box out" is Paste pins… in the canvas's right-click menu.
 */
import { type CellPin, cellSymbolFromPins, historyOf, type LibSymbol, matchCellPins, PartKind, type SymbolHistory, librariesOf, GENERIC_LIBRARY, type LibraryInfo } from "@zhinu/core";
import { darkTheme, lightTheme } from "@zhinu/render";
import { useEffect, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";
import { openLibrary } from "../LibraryView.tsx";
import { blankSymbol, SymbolEditor } from "../SymbolEditor.tsx";
import { askInChat } from "../ask-about.tsx";

export interface SymbolEditorRequest {
  library?: string;
  cell?: string;
  /** A placed part (designator): its cell, or its own symbol as a new cell when it has none. */
  part?: string;
  /** A new cell (name optional). */
  new?: boolean;
  name?: string;
  /** A cell of yours (its id): its symbol view (D0507). */
  cellId?: string;
  /** With `cellId`: make its first symbol from the schematic's pins (Make a symbol…). */
  make?: boolean;
}

/** Open (or bring forward) the symbol window: App.tsx docks it. */
export function openSymbolEditor(req: SymbolEditorRequest) {
  window.dispatchEvent(new CustomEvent<SymbolEditorRequest>("zhinu-symbol-editor", { detail: req }));
}

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
/** The Workspace reads its rows again (the Symbol row's badge, Make a symbol… → Symbol). */
const itemsChanged = () => window.dispatchEvent(new CustomEvent("zhinu-items-changed"));
type Check = { id: string; level: "error" | "warning"; ok: boolean; message: string };

export function SymbolEditorWindow({ req }: { req: SymbolEditorRequest }) {
  return req.cellId ? <CellSymbolWindow key={`${req.cellId}|${req.make ? 1 : 0}`} req={req} /> : <LibrarySymbolWindow req={req} />;
}

/** The theme's symbol colours as CSS variables (the symbol draws in the schematic's colours, D0507). */
function useSymbolColours(): React.CSSProperties {
  const z = useZhinu();
  const t = z.dark ? darkTheme : lightTheme;
  return { ["--sym" as string]: t.body, ["--sym-fill" as string]: t.bodyFill, ["--sym-pin" as string]: t.pin, ["--sym-text" as string]: t.pinName, ["--sym-field" as string]: t.reference };
}

// ---------- A cell of yours (D0507) ----------

function CellSymbolWindow({ req }: { req: SymbolEditorRequest }) {
  const z = useZhinu();
  const client = z.src.mode === "live" ? z.src.client : undefined;
  const colours = useSymbolColours();
  const id = req.cellId!;
  const [label, setLabel] = useState(id);
  const [hist, setHist] = useState<SymbolHistory>();
  const [pins, setPins] = useState<CellPin[]>([]);
  const [usedIn, setUsedIn] = useState<{ uuid: string; reference: string; current?: boolean }[]>([]);
  const [checks, setChecks] = useState<Check[]>([]);
  const [state, setState] = useState<"loading" | "saved" | "saving" | "unsaved" | "error">("loading");
  const [msg, setMsg] = useState("");
  const lastSaved = useRef<LibSymbol | undefined>(undefined);

  useEffect(() => {
    if (!client) return;
    let live = true;
    setState("loading");
    client.call("cell.symbol", { id }).then((r) => {
      if (!live) return;
      setLabel(r.label);
      setPins(r.pins);
      setUsedIn(r.usedIn);
      if (r.symbol) {
        lastSaved.current = r.symbol;
        setHist(historyOf(r.symbol));
        setState("saved");
      } else {
        // Make a symbol…: a box with the pins the server read from the schematic (inputs left, outputs right, power top and bottom).
        const first = req.make && r.pins.length ? cellSymbolFromPins(r.pins, r.label) : blankSymbol(r.label);
        lastSaved.current = undefined;
        setHist(historyOf(first));
        setState("unsaved");
        if (r.error) setMsg(r.error);
      }
    }, (e: Error) => live && (setState("error"), setMsg(e.message)));
    return () => void (live = false);
  }, [client, id, req.make]);

  // Saved as it changes (checked first), a moment after the last change.
  useEffect(() => {
    if (!client || !hist || state === "loading") return;
    if (lastSaved.current && JSON.stringify(lastSaved.current) === JSON.stringify({ ...hist.now, libId: lastSaved.current.libId })) return;
    let live = true;
    setState("saving");
    const t = setTimeout(() => {
      client.call("cell.saveSymbol", { id, symbol: hist.now, why: "drawn in the symbol window" }).then((r) => {
        if (!live) return;
        setChecks(r.checks);
        if (r.saved) {
          const first = !lastSaved.current;
          lastSaved.current = r.symbol;
          setState("saved");
          if (first) itemsChanged();
          // Which parts of the open cell now show an older symbol (Update offers them).
          client.call("cell.symbol", { id }).then((x) => live && setUsedIn(x.usedIn), () => undefined);
        } else setState("unsaved");
      }, (e: Error) => live && (setState("error"), setMsg(e.message)));
    }, 600);
    return () => (live = false, clearTimeout(t));
  }, [client, id, hist?.now]);

  if (!client) return <div className="sym-window"><p className="muted">The symbol window needs the Qixi server: a cell's symbol lives in the knowledge base.</p></div>;
  if (!hist) return <div className="sym-window"><p className="muted">{state === "error" ? msg : "Loading…"}</p></div>;

  const m = matchCellPins(hist.now, pins);
  const stale = usedIn.filter((u) => u.current === false);
  const update = async () => {
    try {
      const r = await client.call("cell.updateParts", { id, why: `updated to ${label}'s symbol in the symbol window` });
      const gone = r.updated.filter((u) => u.removed.length);
      toast(`Updated ${r.updated.map((u) => u.reference).join(", ")} to ${label}'s symbol${gone.length ? `; pins gone: ${gone.map((u) => `${u.reference} ${u.removed.join(", ")}`).join("; ")} (their wires are left unconnected)` : ""}. Undo puts them back.`);
      setUsedIn((await client.call("cell.symbol", { id })).usedIn);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const errors = checks.filter((c) => !c.ok && c.level === "error");
  const ask = (text: string) => askInChat([{ id: `symbol:${id}`, kind: "item", label: `${label} symbol`, text: `The symbol view of ${label} (${id}), <cell>/views/symbol/symbol.json` } as never], text);
  return (
    <div className="sym-window" aria-label="Symbol editor" data-cell={id} style={colours}>
      <SymbolEditor value={hist} onChange={setHist} schematicPins={pins} />
      <div className="sym-strip" role="status" aria-label="Symbol status">
        {pins.length > 0 && !m.onlySymbol.length && !m.onlySchematic.length && !m.contacts && <span className="good">Pins match the schematic: {m.matched.map((n) => { const c = pins.find((x) => x.name === n)?.members; return c ? `${n} (${c.length})` : n; }).join(", ")} ✓</span>}
        {(m.contacts ?? []).map((t) => <span key={`k${t}`} className="warn">{t} · <button type="button" className="link" onClick={() => ask(`The symbol of ${label}: ${t}. Make its contacts match the schematic's connector?`)}>Ask</button></span>)}
        {m.onlySymbol.map((n) => <span key={`s${n}`} className="warn">{n} isn't on the schematic · <button type="button" className="link" onClick={() => ask(`The symbol of ${label} has a pin ${n} that its schematic doesn't expose: add a label ${n} to the schematic, or should the pin go?`)}>Ask</button></span>)}
        {m.onlySchematic.map((n) => <span key={`c${n}`} className="warn">{n} is on the schematic, not on the symbol · <button type="button" className="link" onClick={() => ask(`The schematic of ${label} exposes ${n}, but its symbol has no pin ${n}: add one?`)}>Ask</button></span>)}
        {errors.map((c) => <span key={c.id} className="bad">✗ {c.message}</span>)}
        <span className="muted">{state === "saved" ? "Saved" : state === "saving" ? "Saving…" : state === "error" ? msg : errors.length ? "Not saved: fix the checks marked ✗" : "Not saved yet"}</span>
        {usedIn.length > 0 && <span className="muted">Used in {z.project?.name ?? "the open cell"} ({usedIn.map((u) => u.reference).join(", ")})</span>}
        {state === "saved" && stale.length > 0 && <button type="button" className="mini" onClick={() => void update()} title="Give these parts the symbol as saved: pins kept by number, wires on them follow (one undo step)">Update {stale.map((u) => u.reference).join(", ")}</button>}
        {msg && state !== "error" && <span className="muted">{msg}</span>}
      </div>
    </div>
  );
}

// ---------- A library cell (D0233) ----------

function LibrarySymbolWindow({ req }: { req: SymbolEditorRequest }) {
  const z = useZhinu();
  const client = z.src.mode === "live" ? z.src.client : undefined;
  const colours = useSymbolColours();
  const [libs, setLibs] = useState<LibraryInfo[]>([]);
  const [library, setLibrary] = useState(req.library ?? "");
  const [cell, setCell] = useState(req.cell ?? req.name ?? "");
  const [isNew, setIsNew] = useState(!!req.new || !req.cell);
  const [kind, setKind] = useState<PartKind>("ic");
  const [description, setDescription] = useState("");
  const [hist, setHist] = useState<SymbolHistory>(() => historyOf(blankSymbol(req.name ?? "Symbol")));
  const [checks, setChecks] = useState<Check[]>([]);
  const [parts, setParts] = useState<{ uuid: string; reference: string }[]>([]);
  const [saved, setSaved] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!client) return;
    client.call("libraries.list", {}).then((r) => setLibs(r.libraries.filter((l) => !l.builtin && !l.error)), () => setLibs([]));
  }, [client]);
  useEffect(() => {
    if (!library && libs[0]) setLibrary(libs[0].name);
  }, [libs, library]);

  // What to open: a cell, a placed part's cell (or its own symbol), or a blank drawing.
  useEffect(() => {
    if (!client) return;
    setSaved(false);
    setMsg("");
    let lib = req.library, name = req.cell;
    if (req.part && z.project) {
      const p = z.project;
      for (const sheet of Object.values(p.sheets))
        for (const s of sheet.symbols) {
          if ((s.annotations[0]?.reference ?? s.fields["Reference"]) !== req.part) continue;
          const b = librariesOf(p).bindings[s.uuid];
          if (b && b.library !== GENERIC_LIBRARY) (lib = b.library), (name = b.cell);
          else if (sheet.libSymbols[s.libId]) {
            // Not from a library of yours: its own symbol, to save as a new cell.
            const own = sheet.libSymbols[s.libId]!;
            setHist(historyOf(own));
            setCell((s.fields["Value"] ?? req.part).replace(/[^A-Za-z0-9._-]+/g, "_"));
            setIsNew(true);
            setMsg(`${req.part} isn't from one of your libraries: its symbol, to save as a new cell.`);
            return;
          }
        }
    }
    if (lib && name) {
      setLibrary(lib);
      setCell(name);
      client.call("libraries.cell", { library: lib, cell: name }).then((r) => {
        setHist(historyOf(r.cell.symbol));
        setKind(r.cell.kind);
        setDescription(r.cell.description);
        setIsNew(false);
      }, (e: Error) => setMsg(e.message));
    } else {
      setHist(historyOf(blankSymbol(req.name ?? "Symbol")));
      setIsNew(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, req.library, req.cell, req.part, req.new, req.name]);

  const shown = hist.now;
  // Checked on the server as the drawing changes (no save).
  useEffect(() => {
    if (!client || !library || !cell.trim()) return;
    let live = true;
    const t = setTimeout(() => {
      client.call("libraries.saveSymbol", { library, cell: cell.trim(), symbol: shown, check: true }).then((r) => {
        if (!live) return;
        setChecks(r.checks);
        setParts(r.parts);
      }, (e: Error) => live && setChecks([{ id: "save", level: "error", ok: false, message: e.message }]));
    }, 400);
    return () => (live = false, clearTimeout(t));
  }, [client, library, cell, shown]);

  if (!client) return <div className="sym-window"><p className="muted">The symbol editor needs the Qixi server: libraries live in the knowledge base.</p></div>;

  const save = async () => {
    try {
      const r = await client.call("libraries.saveSymbol", { library, cell: cell.trim(), symbol: shown, ...(isNew ? { kind } : {}), ...(description.trim() ? { description: description.trim() } : {}), why: isNew ? "drawn in the symbol editor" : "symbol edited in the symbol editor" });
      setChecks(r.checks);
      setParts(r.parts);
      if (!r.saved) return setMsg("Not saved: fix the checks marked ✗.");
      setIsNew(false);
      setSaved(true);
      setMsg(`Saved ${library}:${r.cell!.name}${r.parts.length ? `; ${r.parts.length} part${r.parts.length > 1 ? "s" : ""} here use it` : ""}.`);
      toast(`Saved ${library}:${r.cell!.name}.`);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const update = async () => {
    try {
      const r = await client.call("libraries.updateParts", { library, cell: cell.trim() });
      const gone = r.updated.filter((u) => u.removed.length);
      toast(`Updated ${r.updated.map((u) => u.reference).join(", ")} from ${library}:${cell}${gone.length ? `; pins gone: ${gone.map((u) => `${u.reference} ${u.removed.join(", ")}`).join("; ")} (their wires are left unconnected)` : ""}. Undo puts them back.`);
      setSaved(false);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const errors = checks.filter((c) => !c.ok && c.level === "error");
  const warnings = checks.filter((c) => !c.ok && c.level === "warning");

  return (
    <div className="sym-window" aria-label="Symbol editor" style={colours}>
      <div className="sym-head">
        <label>Library <select value={library} onChange={(e) => setLibrary(e.target.value)} aria-label="Save into library" disabled={!isNew}>
          {!libs.length && <option value="">(make one in the Library view first)</option>}
          {libs.map((l) => <option key={l.name} value={l.name}>{l.title || l.name}</option>)}
        </select></label>
        <label>Cell <input value={cell} onChange={(e) => setCell(e.target.value)} aria-label="Cell name" disabled={!isNew} placeholder="e.g. TL072-DUAL" /></label>
        {isNew && <label>Kind <select value={kind} onChange={(e) => setKind(e.target.value as PartKind)} aria-label="Kind">{PartKind.options.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>}
        <label className="sym-grow">Description <input value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" /></label>
      </div>
      <SymbolEditor value={hist} onChange={setHist} />
      <div className="sym-strip" role="status" aria-label="Symbol status">
        {errors.map((c) => <span key={c.id} className="bad">✗ {c.message}</span>)}
        {warnings.map((c) => <span key={c.id} className="warn">! {c.message}</span>)}
        {!errors.length && checks.length > 0 && <span className="good">Checks pass ✓</span>}
        <button type="button" className="primary" disabled={!library || !cell.trim() || errors.length > 0} onClick={() => void save()} title="Into the knowledge base's library (the checks must pass)">{isNew ? `Save as ${library || "…"}:${cell || "…"}` : `Save ${cell}`}</button>
        {saved && parts.length > 0 && <button type="button" className="mini" onClick={() => void update()} title="Give the placed parts this symbol: pins kept by number, wires on them follow (one undo step)">Update {parts.map((p) => p.reference).join(", ")}</button>}
        {!isNew && <button type="button" className="mini" onClick={() => openLibrary({ library, cell })}>Show in the Library view</button>}
        {msg && <span className="muted">{msg}</span>}
      </div>
    </div>
  );
}
