/**
 * Choose a part to place (A): symbols already used in this design first, then
 * symbol libraries loaded from this device (works offline, D0055), then the
 * KiCad libraries installed on this machine (searched by the session server); where those aren't there, the generic parts
 * and the knowledge base's own library cells (chooser-cells.ts).
 */
import { amongOthers, type BoxPinSpec, historyOf, type LibraryInfo, type LibSymbol, type Project, type SessionClient, type SymbolHistory, type SymbolProposal } from "@zhinu/core";
import { type LibraryEntry, parseSymbolLibrary } from "@zhinu/kicad-io";
import { useEffect, useMemo, useRef, useState } from "react";
import { type CellHit, findCells, noKicadText, withoutKicad, GENERIC_ONLY, sameCell } from "./chooser-cells.ts";
import type { PlaceCell } from "./Editor.ts";
import { deviceLibraries, saveDeviceLibrary } from "./local.ts";
import { lazyPanel } from "@qixi/workbench";
import { blankSymbol, drawnSpec } from "./symbol-editor/drawn.ts";
import { openSymbolEditor } from "./symbol-editor/open.ts";

/** Its code loads with the first "Draw it…". */
const SymbolEditor = lazyPanel(() => import("./SymbolEditor.tsx"), "SymbolEditor");

/** Libraries loaded from the device, parsed once per page. */
let deviceCache: Promise<Map<string, LibraryEntry>> | undefined;
function loadDevice(): Promise<Map<string, LibraryEntry>> {
  deviceCache ??= deviceLibraries().then((libs) => {
    const all = new Map<string, LibraryEntry>();
    for (const l of libs) {
      try {
        for (const [, e] of parseSymbolLibrary(l.text, l.name)) all.set(e.symbol.libId, e);
      } catch {
        /* a broken file: skip it */
      }
    }
    return all;
  });
  return deviceCache;
}

interface Hit {
  libId: string;
  description: string;
  /** From this design (no library lookup needed). */
  local?: { symbol: LibSymbol; kicad?: string };
  /** A library cell: placed as from the Library window. */
  cell?: PlaceCell;
  /** A design of this workspace placed as a block (a board, cable or sub-assembly, D0125). */
  block?: { item: string };
}

interface Props {
  project: Project;
  client: SessionClient;
  onPick(symbol: LibSymbol, kicad?: string, cell?: PlaceCell): void;
  /** A workspace design chosen as a block: placed through `system.placeBlock`. */
  onBlock?(item: string, name: string): void;
  onClose(): void;
}

/**
 * "B, BR, C, R1" or one pin a line ("1 VIN left", "BR", "GND bottom"): number, then a name and a
 * side if given (item 23's make_symbol; the symbol editor, item 27, will grow from here).
 */
export function parsePinList(text: string): BoxPinSpec[] {
  const sides = new Set(["left", "right", "top", "bottom"]);
  return text.split(/[\n,;]+/).map((l) => l.trim().split(/\s+/).filter(Boolean)).filter((w) => w.length).map((w) => {
    const side = w.length > 1 && sides.has(w.at(-1)!.toLowerCase()) ? (w.pop()!.toLowerCase() as BoxPinSpec["side"]) : undefined;
    return { number: w[0]!, ...(w.length > 1 ? { name: w.slice(1).join("_") } : {}), ...(side ? { side } : {}) };
  });
}

/** Make a box symbol from a pin list (or look at one an agent proposed), then keep and place it or drop it. */
function MakeSymbol({ client, start, onPick, onBack }: { client: SessionClient; start?: SymbolProposal & { svg?: string }; onPick(symbol: LibSymbol, kicad?: string): void; onBack(): void }) {
  const [name, setName] = useState("");
  const [pins, setPins] = useState("");
  const [proposal, setProposal] = useState<(SymbolProposal & { svg?: string }) | undefined>(start);
  const [msg, setMsg] = useState("");
  /** Drawn in the symbol editor (D0166), else a box from the pin list. */
  const [drawing, setDrawing] = useState<SymbolHistory>();
  const propose = async () => {
    const drawn = drawing ? drawnSpec(drawing.now) : undefined;
    const list = drawn ? drawn.pins : parsePinList(pins);
    if (!name.trim() || !list.length) return setMsg("Give it a name and at least one pin.");
    try {
      setMsg("Checking…");
      setProposal((await client.call("datasheet.symbol.make", { name: name.trim(), value: name.trim(), pins: list, ...(drawn?.shapes.length ? { shapes: drawn.shapes } : {}) })).proposal);
      setMsg("");
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const decide = async (keep: boolean) => {
    if (!proposal) return;
    try {
      const r = await client.call("datasheet.symbol.decide", { name: proposal.name, keep });
      if (keep && r.entry) return onPick(r.entry.symbol, r.entry.kicad);
      setProposal({ ...r.proposal, ...(proposal.svg ? { svg: proposal.svg } : {}) });
      setMsg(keep ? "" : "Dropped.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  const errors = proposal?.checks.some((c) => !c.ok && c.level === "error");
  return (
    <div className="chooser-make" aria-label="Make a symbol">
      {!proposal ? (
        <>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Symbol name, e.g. Main Switch" aria-label="Symbol name" autoFocus />
          {drawing ? <SymbolEditor value={drawing} onChange={setDrawing} compact /> : <textarea value={pins} onChange={(e) => setPins(e.target.value)} placeholder={"Pins: B, BR, C, R1 — or one a line: number, name, side\n1 VIN left\n2 GND bottom"} aria-label="Pins" rows={4} />}
          <div className="chooser-make-row">
            <button className="primary" onClick={() => void propose()}>Propose symbol</button>
            <button className="mini" onClick={() => setDrawing(drawing ? undefined : historyOf(blankSymbol(name.trim() || "Symbol")))} title={drawing ? "A plain box from a pin list instead" : "Draw the body any way you like, pins anywhere (D0166)"}>{drawing ? "Pin list instead" : "Draw it…"}</button>
            <button className="mini" onClick={() => openSymbolEditor({ new: true, ...(name.trim() ? { name: name.trim() } : {}) })} title="The symbol editor in its own window: units, zoom, undo, a pin table in; saves into one of your libraries (D0233)">Symbol editor…</button>
            <button className="mini" onClick={onBack}>Back</button>
          </div>
        </>
      ) : (
        <>
          <div><b>{proposal.libId}</b> <span className="muted">· {proposal.pins.length} pins · {proposal.status} · by {proposal.proposedBy}</span></div>
          {proposal.svg && <img alt={`KiCad's drawing of ${proposal.name}`} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(proposal.svg)}`} />}
          <div className="muted">{proposal.pins.map((p) => `${p.number}${p.name !== p.number ? ` ${p.name}` : ""}${proposal.package === "drawn" ? "" : ` (${p.side})`}`).join(" · ")}</div>
          <ul>{proposal.checks.map((c) => <li key={c.id} className={c.ok ? "" : c.level === "error" ? "bad" : "warn"}>{c.ok ? "✓" : c.level === "error" ? "✗" : "!"} {c.message}</li>)}</ul>
          <div className="chooser-make-row">
            {proposal.status === "proposed" && <button className="primary" disabled={errors} onClick={() => void decide(true)} title="Write it into the cell's project library and place it">Keep and place</button>}
            {proposal.status === "proposed" && <button className="mini" onClick={() => void decide(false)}>Drop</button>}
            <button className="mini" onClick={() => (start ? onBack() : setProposal(undefined))}>{start ? "Back" : "Edit pins"}</button>
          </div>
        </>
      )}
      {msg && <div className="muted">{msg}</div>}
    </div>
  );
}

export function PartChooser({ project, client, onPick, onBlock, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<Hit[]>([]);
  const [cells, setCells] = useState<CellHit[]>([]);
  const [status, setStatus] = useState("");
  const [active, setActive] = useState(0);
  // Make a symbol from a pin list (item 23): the form, or a proposal opened from the list.
  const [making, setMaking] = useState<{ start?: SymbolProposal & { svg?: string } }>();
  const [boxes, setBoxes] = useState<SymbolProposal[]>([]);
  useEffect(() => {
    if (client.hello.connection === "local") return;
    client.call("datasheet.symbol.list", {}).then((r) => setBoxes(r.proposals.filter((p) => p.package === "box" && p.status === "proposed")), () => setBoxes([]));
  }, [client, making]);
  const input = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  // Other designs of the workspace that have connectors: placed as blocks, like any part (D0125).
  const [designs, setDesigns] = useState<Hit[]>([]);
  useEffect(() => {
    if (offline || !onBlock) return;
    client.call("system.items", {}).then(
      (items) => setDesigns(items.filter((i) => !i.open && i.connectors > 0).map((i) => ({ libId: `block:${i.item}`, description: `${i.name} · ${i.connectors} connector${i.connectors === 1 ? "" : "s"}, ${i.pins} pins${i.system ? " · a system" : ""}`, block: { item: i.item } }))),
      () => setDesigns([]),
    );
  }, [client]);
  const [device, setDevice] = useState<Map<string, LibraryEntry>>(new Map());
  useEffect(() => void loadDevice().then(setDevice), []);
  /** No server (offline / phone): only this design and the device's libraries. */
  const offline = client.hello.connection === "local";
  /** The session's libraries; undefined: not read yet. */
  const [libs, setLibs] = useState<LibraryInfo[]>();
  const [libsError, setLibsError] = useState<string>();
  useEffect(() => {
    if (!offline) client.call("libraries.list", {}).then((r) => (setLibs(r.libraries), setLibsError(undefined)), (e: Error) => setLibsError(e.message));
  }, [client]);
  const noKicad = !!libs?.length && withoutKicad(libs);
  const guest = amongOthers(client.hello.access);
  const addLibrary = async (files: FileList) => {
    let n = 0;
    for (const f of files) {
      const name = f.name.replace(/\.kicad_sym$/i, "");
      const text = await f.text();
      try {
        n += parseSymbolLibrary(text, name).size;
        await saveDeviceLibrary(name, text);
      } catch (e) {
        setStatus(`${f.name}: ${(e as Error).message}`);
        return;
      }
    }
    deviceCache = undefined;
    setDevice(await loadDevice());
    setStatus(`Loaded ${n} symbols; they stay on this device.`);
    input.current?.focus();
  };

  // Symbols this design already uses (power symbols included: GND, +5V…).
  const local = useMemo<Hit[]>(() => {
    const seen = new Map<string, Hit>();
    for (const doc of Object.values(project.sheets)) {
      for (const [libId, symbol] of Object.entries(doc.libSymbols)) {
        if (!seen.has(libId)) seen.set(libId, { libId, description: symbol.fields["Description"] ?? "", local: { symbol, ...(doc.kicad?.libSymbols[libId] ? { kicad: doc.kicad.libSymbols[libId] } : {}) } });
      }
    }
    return [...seen.values()].sort((a, b) => a.libId.localeCompare(b.libId));
  }, [project.sheets]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRemote([]);
      setCells([]);
      setStatus("");
      return;
    }
    if (offline) {
      setRemote([]);
      setStatus("");
      return;
    }
    setStatus("Searching the libraries…");
    let live = true;
    const t = setTimeout(() => {
      Promise.all([client.call("library.search", { query: q, limit: 60 }), libsError !== undefined ? findCells(client, GENERIC_ONLY, q) : noKicad && libs ? findCells(client, libs, q) : { hits: [], failed: [] }])
        .then(([r, own]) => {
          if (!live) return;
          setRemote(r.hits);
          setCells(own.hits);
          const failed = [...(libsError !== undefined ? [libsError] : []), ...own.failed], found = r.hits.length + own.hits.length > 0;
          setStatus(failed.length ? `Not every library could be searched (${failed.join("; ")})` : noKicad ? noKicadText(guest, q, found) : found ? "" : libs || offline ? "No library matches." : "Searching the libraries…");
        })
        .catch((e: Error) => live && setStatus(e.message));
    }, 200);
    return () => (live = false, clearTimeout(t));
  }, [query, client, libs, libsError]);

  const q = query.trim().toLowerCase();
  const localHits = local.filter((h) => !q || h.libId.toLowerCase().includes(q) || h.description.toLowerCase().includes(q)).map((h) => {
    const same = sameCell(h.local!.symbol, cells);
    return same ? { ...h, cell: same.cell } : h;
  });
  const deviceHits: Hit[] = [...device.values()]
    .filter((e) => !localHits.some((l) => l.libId === e.symbol.libId))
    .map((e) => ({ libId: e.symbol.libId, description: e.symbol.fields["Description"] ?? "", local: { symbol: e.symbol, kicad: e.kicad } }))
    .filter((h) => q && (h.libId.toLowerCase().includes(q) || h.description.toLowerCase().includes(q)))
    .slice(0, 60);
  const blockHits = designs.filter((h) => !q || h.description.toLowerCase().includes(q) || h.block!.item.toLowerCase().includes(q));
  const cellHits = cells.filter((c) => !localHits.some((l) => l.cell === c.cell));
  const own: Hit[] = cellHits.map((c) => ({ libId: c.libId, description: c.description, local: { symbol: c.symbol }, cell: c.cell }));
  const generics = cellHits.filter((c) => c.generic).length, before = localHits.length + blockHits.length + deviceHits.length;
  const all: Hit[] = [...localHits, ...blockHits, ...deviceHits, ...own, ...remote.filter((r) => !localHits.some((l) => l.libId === r.libId) && !deviceHits.some((d) => d.libId === r.libId))];
  useEffect(() => setActive(0), [query]);

  const pick = async (h: Hit | undefined) => {
    if (!h) return;
    if (h.block) return onBlock?.(h.block.item, h.description.split(" · ")[0]!);
    if (h.local) return onPick(h.local.symbol, h.local.kicad, h.cell);
    setStatus(`Loading ${h.libId}…`);
    try {
      const r = await client.call("library.get", { libId: h.libId });
      onPick(r.symbol, r.kicad);
    } catch (e) {
      setStatus((e as Error).message);
    }
  };

  if (making) return (
    <div className="chooser" role="dialog" aria-label="Add a part">
      <MakeSymbol client={client} {...(making.start ? { start: making.start } : {})} onPick={onPick} onBack={() => setMaking(undefined)} />
    </div>
  );
  return (
    <div className="chooser" role="dialog" aria-label="Add a part">
      <input data-kept
        ref={input}
        value={query}
        placeholder={noKicad ? "Search parts: R, op amp, connector…" : "Search parts: R, LM358, op amp, connector…"}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, all.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter") void pick(all[active]);
          else return;
          e.preventDefault();
        }}
        aria-label="Search parts"
      />
      <div className="chooser-list">
        {boxes.length > 0 && !q && (
          <>
            <div className="chooser-group">Symbols proposed from pin lists</div>
            {boxes.map((b) => <button key={b.name} className="chooser-item" onClick={() => setMaking({ start: b })}><b>{b.libId}</b><span className="muted"> · {b.pins.length} pins · by {b.proposedBy} · keep or drop</span></button>)}
          </>
        )}
        {localHits.length > 0 && <div className="chooser-group">In this cell</div>}
        {all.map((h, i) => (
          <div key={h.cell ? `${h.cell.library}/${h.cell.cell}` : h.libId}>
            {i === localHits.length && blockHits.length > 0 && <div className="chooser-group">Cells in this knowledge base</div>}
            {i === localHits.length + blockHits.length && deviceHits.length > 0 && <div className="chooser-group">Libraries on this device</div>}
            {i === before && generics > 0 && <div className="chooser-group">Generic parts</div>}
            {i === before + generics && own.length > generics && <div className="chooser-group">This knowledge base's libraries</div>}
            {i === before + own.length && remote.length > 0 && <div className="chooser-group">{noKicad ? "Symbols of this cell's project" : "KiCad libraries"}</div>}
            <button className={`chooser-item${i === active ? " on" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => void pick(h)}>
              <b>{h.block ? h.block.item : i >= before && h.cell ? h.cell.cell : h.libId}</b>
              {h.description && <span className="muted"> · {h.description}</span>}
            </button>
          </div>
        ))}
      </div>
      <div className="chooser-foot muted">
        {status || (offline && !device.size ? "No server here: load a KiCad symbol library (.kicad_sym) from this device to add new parts." : "Enter to pick · then click to place · Esc to cancel")}
        <input ref={fileInput} type="file" accept=".kicad_sym" multiple hidden onChange={(e) => e.target.files && void addLibrary(e.target.files)} aria-label="Symbol library files" />
        <button className="mini" onClick={() => fileInput.current?.click()} title="Load a KiCad symbol library (.kicad_sym) from this device">Load .kicad_sym…</button>
        {!offline && <button className="mini" onClick={() => setMaking({})} title="A plain box symbol from a list of pins (kept in the cell's project library)">Make symbol…</button>}
        <button className="mini" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
