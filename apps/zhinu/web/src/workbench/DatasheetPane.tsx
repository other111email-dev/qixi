/**
 * The datasheet beside its PDF (D0135, D0136; PLAN §5.9): the pin table and
 * electrical characteristics read by plain code (in the one table viewer, D0141), each row linked to where it
 * is on the page (click a row: the PDF goes there and outlines it), cells
 * fixed by hand, rows marked checked; points clicked on a figure; a symbol
 * drawn from the pin table that the person keeps or drops (KiCad's own
 * drawing of it shown); and, with the sim-models add-on, a model fitted to the
 * rows and points in ngspice with the result per point.
 */
import { useEffect, useRef, useState } from "react";
import type { DatasheetDoc, DatasheetOp, DsRef, FitReport, SimModelForm, SimValidation, SymbolProposal } from "@zhinu/core";
import { figureQuantities } from "@zhinu/core";
import { useZhinu } from "../context.tsx";
import { DatasheetTableView } from "../table/sources/datasheet.tsx";
import { DatasheetFootprint } from "./DatasheetFootprint.tsx";

export interface PdfHooks {
  /** Go to a page and outline a box on it (PDF points, top-left origin). */
  show(ref: DsRef): void;
  /** Clicks on the pages, in page points; undefined stops listening. */
  onPageClick(fn: ((page: number, at: { x: number; y: number }) => void) | undefined): void;
}

type Tab = "pins" | "chars" | "figures" | "symbol" | "footprint" | "model";
const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function DatasheetPane({ source, pdf, part }: { source: { fileId?: string; url?: string; bytes?: () => Promise<Uint8Array>; name?: string }; pdf: PdfHooks; part?: string }) {
  const z = useZhinu();
  const client = z.src.client;
  const [doc, setDoc] = useState<DatasheetDoc>();
  const [message, setMessage] = useState("Reading the tables…");
  const [tab, setTab] = useState<Tab>("pins");
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<SymbolProposal & { svg?: string }>();
  const [pkg, setPkg] = useState("");
  const [fit, setFit] = useState<{ fit: FitReport; validation?: SimValidation; message: string }>();
  const [form, setForm] = useState<SimModelForm | "">("");
  const mpn = doc?.part.mpn;

  const read = async (replace = false, newRevision = false) => {
    if (!client) return setMessage("Reading datasheets needs the Qixi server.");
    setBusy(true);
    try {
      const where = source.fileId && /^(disk|folder):/.test(source.fileId) ? { fileId: source.fileId } : source.url ? { url: source.url } : source.bytes ? { base64: toBase64(await source.bytes()), name: source.name ?? "datasheet.pdf" } : undefined;
      if (!where) throw new Error("Nothing to read");
      const r = await client.call("datasheet.read", { ...where, ...(part && /\d/.test(part) && !/^[A-Z]{1,3}\d{1,3}$/.test(part) ? { mpn: part } : {}), ...(replace ? { replace: true } : {}), ...(newRevision && mpn ? { newRevision: true, mpn } : {}) });
      setDoc(r.datasheet);
      setPkg((p) => p || r.datasheet.packages[0] || "");
      setMessage(r.message);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void read(), [source.fileId, source.url]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => (client && mpn ? client.on("datasheets", (e) => {
    if (e.mpn && e.mpn !== mpn) return;
    void client.call("datasheet.get", { mpn }).then((r) => r.datasheet && setDoc(r.datasheet));
  }) : undefined), [client, mpn]);

  const edit = async (ops: DatasheetOp[]) => {
    if (!client || !mpn) return;
    try {
      setDoc((await client.call("datasheet.edit", { mpn, ops })).datasheet);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  // ---------- Figure points ----------
  const [fig, setFig] = useState<FigureDraft>();
  const figRef = useRef(fig);
  figRef.current = fig;
  useEffect(() => {
    if (!fig) return pdf.onPageClick(undefined);
    pdf.onPageClick((page, at) => {
      const f = figRef.current;
      if (!f) return;
      // A tick: its place now, its value typed in the draft; then points on the curve.
      if (f.step < 4) setFig({ ...f, page, pending: f.step < 2 ? at.x : at.y });
      else setFig({ ...f, points: [...f.points, at] });
    });
    return () => pdf.onPageClick(undefined);
  }, [!!fig]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveFigure = async () => {
    const f = fig!;
    if (f.cal.length < 4 || !f.points.length) return toast("Calibrate both axes (two ticks each) and click at least one point");
    await edit([{ op: "figure", figure: {
      title: f.title || "Figure", ...(f.quantity ? { quantity: f.quantity } : {}), page: f.page,
      x: { name: f.xName, unit: f.xUnit, log: f.xLog }, y: { name: f.yName, unit: f.yUnit, log: f.yLog }, conditions: "",
      calibration: { x: { a: f.cal[0]!, b: f.cal[1]! }, y: { a: f.cal[2]!, b: f.cal[3]! } }, pagePoints: f.points,
    } }]);
    setFig(undefined);
  };

  // ---------- Symbol and model ----------
  const propose = async () => {
    if (!client || !mpn) return;
    setBusy(true);
    try {
      setProposal((await client.call("datasheet.symbol.propose", { mpn, ...(pkg ? { package: pkg } : {}) })).proposal);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const decide = async (keep: boolean) => {
    if (!client || !proposal) return;
    try {
      const r = await client.call("datasheet.symbol.decide", { name: proposal.name, keep });
      setProposal({ ...r.proposal, ...(proposal.svg ? { svg: proposal.svg } : {}) });
      if (keep && r.entry) {
        toast(`${r.proposal.libId} is in the cell's project library; click on the schematic to place it`);
        window.dispatchEvent(new CustomEvent("zhinu-place", { detail: r.entry }));
      }
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const runFit = async () => {
    if (!client || !mpn) return;
    setBusy(true);
    setFit(undefined);
    try {
      setFit(await client.call("sim.model.fit", { mpn, ...(form ? { form } : {}) }));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tabs: [Tab, string][] = [["pins", `Pins${doc ? ` (${doc.pins.length})` : ""}`], ["chars", `Characteristics${doc ? ` (${doc.characteristics.length})` : ""}`], ["figures", `Figures${doc?.figures.length ? ` (${doc.figures.length})` : ""}`], ["symbol", "Symbol"], ["footprint", `Footprint${doc?.drawings.length ? "" : " (no drawing)"}`], ...(z.has("sim-models") ? [["model", "Model"] as [Tab, string]] : [])];
  const quantities = doc ? figureQuantities[doc.partClass] : [];

  return (
    <aside className="ds-pane" aria-label="Datasheet tables">
      <div className="ds-head">
        <strong>{mpn ?? "Datasheet"}</strong>
        {doc && (
          <select value={doc.partClass} onChange={(e) => void edit([{ op: "setClass", partClass: e.target.value as DatasheetDoc["partClass"] }])} aria-label="Kind of part" title="Kind of part: decides which characteristics become model checks">
            {["ldo", "opamp", "diode", "other"].map((c) => <option key={c} value={c}>{c === "ldo" ? "LDO regulator" : c === "opamp" ? "Op-amp" : c === "diode" ? "Diode" : "Other"}</option>)}
          </select>
        )}
        <button className="mini" disabled={busy} onClick={() => confirm("Read the PDF again? Edits to this reading are lost.") && void read(true)} title="Read the tables again from the PDF (your edits are lost)">Read again</button>
        {doc && <button className="mini" disabled={busy} onClick={() => void read(false, true)} title="This PDF is a newer revision of the datasheet: read it, keep the old one's record, and mark what was made from it out of date (D0245)">New revision</button>}
      </div>
      <div className="ds-tabs">
        {tabs.map(([id, label]) => <button key={id} className={`chip${tab === id ? " on" : ""}`} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div className="muted ds-msg" role="status">{busy ? "Working…" : message}</div>
      {doc && (tab === "pins" || tab === "chars") && <DatasheetTableView key={tab} doc={doc} which={tab === "pins" ? "datasheet-pins" : "datasheet-chars"} edit={(ops) => void edit(ops)} show={pdf.show} embedded />}
      {doc && tab === "figures" && (
        <div className="ds-figs">
          {doc.figures.map((f) => (
            <div key={f.id} className="ds-fig">
              <div><button className="mini" onClick={() => pdf.show({ page: f.page, x: 0, y: 0, w: 0, h: 0 })} title="Go to the figure's page">p{f.page}</button> <strong>{f.title}</strong> <span className="muted">{f.quantity ?? "no quantity"} · {f.points.length} points · {f.by.kind === "agent" ? "AI: " : ""}{f.by.id}{f.checked ? " · ✓" : ""}</span></div>
              <div className="muted">{f.points.map((p) => `(${p.x} ${f.x.unit}, ${p.y} ${f.y.unit})`).join(" ")}</div>
              <button className="mini" onClick={() => void edit([{ op: "removeFigure", id: f.id }])}>Remove</button>
            </div>
          ))}
          {!fig && <button className="mini" onClick={() => setFig({ title: "", quantity: quantities[0]?.id ?? "", page: 1, xName: "x", xUnit: "", xLog: false, yName: "y", yUnit: "", yLog: false, step: 0, cal: [], points: [] })}>Add points from a figure</button>}
          {fig && (
            <div className="ds-fig ds-fig-draft">
              <input value={fig.title} placeholder="Figure title" onChange={(e) => setFig({ ...fig, title: e.target.value })} />
              <select value={fig.quantity} onChange={(e) => setFig({ ...fig, quantity: e.target.value })} aria-label="What the curve is">
                <option value="">(not used for checks)</option>
                {quantities.map((q) => <option key={q.id} value={q.id}>{q.label}</option>)}
              </select>
              <div>
                x <input size={5} value={fig.xName} onChange={(e) => setFig({ ...fig, xName: e.target.value })} aria-label="x axis name" /> unit <input size={4} value={fig.xUnit} onChange={(e) => setFig({ ...fig, xUnit: e.target.value })} aria-label="x unit" />
                <label><input type="checkbox" checked={fig.xLog} onChange={(e) => setFig({ ...fig, xLog: e.target.checked })} /> log</label>
              </div>
              <div>
                y <input size={5} value={fig.yName} onChange={(e) => setFig({ ...fig, yName: e.target.value })} aria-label="y axis name" /> unit <input size={4} value={fig.yUnit} onChange={(e) => setFig({ ...fig, yUnit: e.target.value })} aria-label="y unit" />
                <label><input type="checkbox" checked={fig.yLog} onChange={(e) => setFig({ ...fig, yLog: e.target.checked })} /> log</label>
              </div>
              <div className="muted">
                {fig.step < 4 ? `Click the ${TICKS[fig.step]} on the figure, then type its value.` : `Click points on the curve (${fig.points.length} so far).`}
              </div>
              {fig.pending !== undefined && fig.step < 4 && (
                <form onSubmit={(e) => {
                  e.preventDefault();
                  const v = Number(new FormData(e.currentTarget).get("v"));
                  // A log axis has no zero or negative ticks.
                  if (!Number.isFinite(v) || ((fig.step < 2 ? fig.xLog : fig.yLog) && v <= 0)) return;
                  const { pending: _, ...rest } = fig;
                  setFig({ ...rest, step: fig.step + 1, cal: [...fig.cal, { at: fig.pending!, value: v }] });
                }}>
                  Value of the {TICKS[fig.step]} <input name="v" size={6} autoFocus aria-label={`Value of the ${TICKS[fig.step]}`} /> {fig.step < 2 ? fig.xUnit : fig.yUnit} <button className="mini" type="submit">OK</button>
                </form>
              )}
              <button className="primary" onClick={() => void saveFigure()} disabled={fig.step < 4 || !fig.points.length}>Save points</button> <button className="mini" onClick={() => setFig(undefined)}>Cancel</button>
            </div>
          )}
        </div>
      )}
      {doc && tab === "symbol" && (
        <div className="ds-sym">
          <div>
            Package{" "}
            <select value={pkg} onChange={(e) => setPkg(e.target.value)} aria-label="Package">
              {(doc.packages.length ? doc.packages : ["default"]).map((p) => <option key={p}>{p}</option>)}
            </select>{" "}
            <button className="primary" disabled={busy || !z.project} onClick={() => void propose()} title={z.project ? "Draw a KiCad symbol from the pin table" : "Open a cell first: the symbol goes into its project library"}>Propose symbol</button>
          </div>
          {proposal && (
            <>
              <div>
                <strong>{proposal.libId}</strong> <span className="muted">{proposal.units} unit{proposal.units > 1 ? `s (${proposal.unitNames.join(", ")})` : ""} · {proposal.pins.length} pins · {proposal.status} · {proposal.verification} · by {proposal.proposedBy}</span>
              </div>
              {proposal.svg && <img className="ds-svg" alt={`KiCad's drawing of ${proposal.name}`} src={`data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(proposal.svg))}`} />}
              <ul className="ds-checks">
                {proposal.checks.map((c) => <li key={c.id} className={c.ok ? "" : c.level === "error" ? "bad" : "warn"}>{c.ok ? "✓" : c.level === "error" ? "✗" : "!"} {c.message}</li>)}
              </ul>
              <table className="ds-table">
                <thead><tr><th>#</th><th>Name</th><th>Type</th><th>Side</th>{proposal.units > 1 && <th>Unit</th>}<th>Row</th></tr></thead>
                <tbody>
                  {proposal.pins.map((p) => (
                    <tr key={`${p.number}${p.unit}`} onClick={() => p.ref && pdf.show(p.ref)} title={p.note ?? "Show the datasheet row"}>
                      <td>{p.number}</td><td>{p.name}{p.hidden ? " (hidden)" : ""}</td><td>{p.type.replace("_", " ")}</td><td>{p.side}</td>{proposal.units > 1 && <td>{proposal.unitNames[p.unit - 1]}</td>}<td className="muted">{p.row}{p.ref ? ` p${p.ref.page}` : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {proposal.status === "proposed" && (
                <div className="ds-decide">
                  <button className="primary" onClick={() => void decide(true)} disabled={proposal.checks.some((c) => !c.ok && c.level === "error")} title="Write it into the cell's project library (Zhinu_Datasheet.kicad_sym) and place it">Keep and place</button>{" "}
                  <button className="mini" onClick={() => void decide(false)}>Drop</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {doc && tab === "footprint" && <DatasheetFootprint doc={doc} edit={edit} show={pdf.show} />}
      {doc && tab === "model" && (
        <div className="ds-model">
          <div>
            Form{" "}
            <select value={form} onChange={(e) => setForm(e.target.value as SimModelForm | "")} aria-label="Model form">
              <option value="">Simplest that fits ({doc.partClass === "diode" ? "subcircuit" : "behavioural"})</option>
              {doc.partClass === "ldo" && <option value="verilog-a">Verilog-A (needs OpenVAF)</option>}
            </select>{" "}
            <button className="primary" disabled={busy || doc.partClass === "other"} onClick={() => void runFit()} title={doc.partClass === "other" ? "Set the kind of part first" : "Fit the template's parameters to these rows and figure points in ngspice"}>Fit model</button>
          </div>
          {fit && (
            <>
              <div className="ds-msg">{fit.message}</div>
              <div className="muted">{Object.entries(fit.fit.values).map(([k, v]) => `${k} = ${v}`).join(" · ")}</div>
              <table className="ds-table">
                <thead><tr><th></th><th>Check</th><th>Point</th><th>Datasheet</th><th>Model</th></tr></thead>
                <tbody>
                  {(fit.validation?.checks ?? fit.fit.results).flatMap((c) => c.points.map((p, i) => (
                    <tr key={`${c.id}${i}`} className={p.pass ? "" : "bad"} title={p.where ?? ""}>
                      <td>{p.pass ? "✓" : "✗"}</td><td>{i ? "" : c.quantity}</td><td>{p.bound ?? "typ"}{p.x !== undefined ? ` @ ${p.x}` : ""}</td><td>{p.expect}{c.unit ? ` ${c.unit}` : ""}</td><td>{p.got === null ? c.error ?? "—" : Number(p.got.toPrecision(5))}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
              {fit.fit.skipped.length > 0 && <div className="muted">No check for: {fit.fit.skipped.map((s) => s.why.replace(/^no \w+ check for /, "")).join(", ")}</div>}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

const TICKS = ["first x-axis tick", "second x-axis tick", "first y-axis tick", "second y-axis tick"];

interface FigureDraft {
  /** A tick clicked whose value isn't typed yet (page points along its axis). */
  pending?: number;
  title: string;
  quantity: string;
  page: number;
  xName: string;
  xUnit: string;
  xLog: boolean;
  yName: string;
  yUnit: string;
  yLog: boolean;
  step: number;
  cal: { at: number; value: number }[];
  points: { x: number; y: number }[];
}

function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
