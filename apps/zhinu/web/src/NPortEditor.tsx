/**
 * The n-port block's editor (batch 10 item 7, D0232), shared by the Library view (configure before
 * Place) and a placed block's Edit block… (change it after wiring). Ben, 2026-11-26: "i tried placing
 * generic nblock but wasn't able to config, though the agent was able to". The same parameters the
 * agent's place_nport / edit_nport send: a name, the pins as a table (name, side, type; add, remove,
 * drag or ↑↓ to reorder) or as the text form (`left: IN, EN:input; right: OUT:output`), and an
 * optional SPICE .subckt (typed, or read from a .cir / .lib file). Each row keeps the pin number it
 * `was` on the placed block, so renaming a pin keeps its wires (core nportPinMap).
 */
import { type LibSymbol, nportCell, PIN_TYPES, type PinType, PORT_SIDES, type PortRow, type PortSide, parsePorts, portsText, subcktHead } from "@zhinu/core";
import { useState } from "react";

export interface NPortValue {
  name: string;
  rows: PortRow[];
  subckt: string;
}

/** Rows for a layout text, numbered as placed (pin n was row n). */
export const rowsOfPorts = (text: string, numbered = false): PortRow[] => parsePorts(text).map((p, i) => ({ ...p, ...(numbered ? { was: String(i + 1) } : {}) }));

/** The parameters libraries.place / libraries.reconfigure take. */
export const nportParameters = (v: NPortValue): Record<string, string> => ({ ports: portsText(v.rows), value: v.name.trim() || "NPort", subckt: v.subckt.trim() });

/** The symbol the editor's value draws (nportCell, as the server will), or what's wrong with it. */
export function nportPreview(v: NPortValue): { symbol?: LibSymbol; error?: string } {
  try {
    if (!v.rows.length) return { error: "Give it at least one pin" };
    const cell = nportCell(v.rows, { name: v.name.trim() || "NPort", ...(v.subckt.trim() ? { subckt: v.subckt } : {}) });
    return { symbol: cell.symbol };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const SIDE_NAME: Record<PortSide, string> = { left: "left", right: "right", top: "top", bottom: "bottom" };

export function NPortEditor({ value, onChange }: { value: NPortValue; onChange(v: NPortValue): void }) {
  const [asText, setAsText] = useState(false);
  const [text, setText] = useState("");
  const [textError, setTextError] = useState("");
  const [drag, setDrag] = useState<number>();
  const rows = value.rows;
  const set = (patch: Partial<NPortValue>) => onChange({ ...value, ...patch });
  const setRow = (i: number, patch: Partial<PortRow>) => set({ rows: rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    const [r] = next.splice(from, 1);
    next.splice(to, 0, r!);
    set({ rows: next });
  };
  const add = () => {
    const last = rows.at(-1);
    let n = rows.length + 1;
    while (rows.some((r) => r.name === `P${n}`)) n++;
    set({ rows: [...rows, { name: `P${n}`, side: last?.side ?? "left" }] });
  };
  const openText = () => {
    setText(portsText(rows));
    setTextError("");
    setAsText(true);
  };
  /** The text form read back: rows keep their `was` by name, in order. */
  const readText = (t: string) => {
    setText(t);
    try {
      const ports = parsePorts(t);
      const left = [...rows];
      const next = ports.map((p) => {
        const i = left.findIndex((r) => r.name === p.name);
        const was = i >= 0 ? left.splice(i, 1)[0]!.was : undefined;
        return { ...p, ...(was ? { was } : {}) };
      });
      setTextError("");
      set({ rows: next });
    } catch (e) {
      setTextError((e as Error).message);
    }
  };
  const readFile = async (f: File | undefined) => {
    if (!f) return;
    const t = await f.text();
    set({ subckt: t });
  };
  const head = value.subckt.trim() ? subcktHead(value.subckt) : undefined;

  return (
    <div className="nport-editor" aria-label="N-port block">
      <label className="nport-line">Name <input value={value.name} onChange={(e) => set({ name: e.target.value })} placeholder='e.g. "buck 12→5 V"' aria-label="Block name" /></label>
      <div className="nport-line">
        <span className="muted">Pins</span>
        <button type="button" className={`chip${!asText ? " on" : ""}`} aria-pressed={!asText} onClick={() => setAsText(false)}>Table</button>
        <button type="button" className={`chip${asText ? " on" : ""}`} aria-pressed={asText} onClick={openText} title="Type the layout: left: IN, EN:input; right: OUT:output; top: VIN; bottom: GND">Text</button>
      </div>
      {asText ? (
        <>
          <textarea value={text} onChange={(e) => readText(e.target.value)} rows={3} aria-label="Port layout" />
          {textError && <div className="fp-warn" role="alert">{textError}</div>}
        </>
      ) : (
        <div className="nport-rows" role="table" aria-label="Pins">
          {rows.map((r, i) => (
            <div
              key={i}
              role="row"
              className={`nport-row${drag === i ? " dragging" : ""}`}
              draggable
              onDragStart={() => setDrag(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => (drag !== undefined && move(drag, i), setDrag(undefined))}
              onDragEnd={() => setDrag(undefined)}
              data-pin={i + 1}
            >
              <span className="nport-num muted" title={r.was && r.was !== String(i + 1) ? `was pin ${r.was}` : r.was ? "" : "new pin"}>{i + 1}{r.was ? "" : "＋"}</span>
              <input value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} aria-label={`Pin ${i + 1} name`} size={8} />
              <select value={r.side} onChange={(e) => setRow(i, { side: e.target.value as PortSide })} aria-label={`Pin ${i + 1} side`}>
                {PORT_SIDES.map((s) => <option key={s} value={s}>{SIDE_NAME[s]}</option>)}
              </select>
              <select value={r.type ?? ""} onChange={(e) => set({ rows: rows.map((x, j) => (j !== i ? x : e.target.value ? { ...x, type: e.target.value as PinType } : (({ type: _t, ...rest }) => rest)(x))) })} aria-label={`Pin ${i + 1} type`}>
                <option value="">(auto)</option>
                {PIN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <button type="button" className="mini" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move pin ${i + 1} up`}>↑</button>
              <button type="button" className="mini" onClick={() => move(i, i + 1)} disabled={i === rows.length - 1} aria-label={`Move pin ${i + 1} down`}>↓</button>
              <button type="button" className="mini" onClick={() => set({ rows: rows.filter((_, j) => j !== i) })} disabled={rows.length === 1} aria-label={`Remove pin ${i + 1}`}>×</button>
            </div>
          ))}
          <button type="button" className="link" onClick={add}>＋ pin</button>
        </div>
      )}
      <details className="nport-model" open={!!value.subckt.trim()}>
        <summary>Model (optional SPICE .subckt){head ? `: ${head.name}, ${head.ports} ports` : ""}</summary>
        <textarea value={value.subckt} onChange={(e) => set({ subckt: e.target.value })} rows={4} aria-label="Subcircuit" placeholder={".subckt BUCK VIN EN VOUT GND\n…\n.ends"} />
        <label className="muted">or read a file <input type="file" accept=".cir,.lib,.sub,.sp,.spice,.txt" onChange={(e) => void readFile(e.target.files?.[0])} aria-label="Subcircuit file" /></label>
        {head && head.ports !== rows.length && <div className="fp-warn">{head.name} has {head.ports} ports, the block {rows.length} pins: they must match in order.</div>}
      </details>
    </div>
  );
}
