/**
 * Power supply channel cards and the DUT console for the Lab panel (D0118).
 * Supply writes go through lab.supply.* (checked against the limits on the
 * server; a refused write shows why and sends nothing). The DUT console's
 * lines are in the Lab's terminal (batch 26 d12); closing it keeps the log
 * with the unit. Plain code, no AI (D0009).
 */
import { type LabConsoleInfo, type LabSerialPort, type LabSupplyChannel, type SessionClient, SUPPLY_MAY_BE_ON, supplyMayBeOn, type UnitSummary } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import type { DeviceRow } from "./LabConsole.tsx";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const amps = (a?: number) => (a === undefined || !Number.isFinite(a) ? "?" : Math.abs(a) < 1 ? `${Number((a * 1000).toFixed(1))} mA` : `${Number(a.toFixed(3))} A`);
const volts = (v?: number) => (v === undefined || !Number.isFinite(v) ? "?" : `${v.toFixed(3)} V`);
const modeTag = (m: LabSupplyChannel["mode"]) => (m === "CV" ? "good" : m === "CC" || m === "unregulated" ? "warn" : "");

/** Whose instruments these are, where the page isn't on the computer Qixi runs on: they are worked from there (Q0098). */
export const BenchPlace = ({ host }: { host: string }) => <p className="muted lab-note" data-testid="bench-place">Instruments at the Qixi server ({host}), not at this computer.</p>;

export const LAST_READ = "last read, connection lost";
/** The bench without a connection: nothing here reaches a device, and an output that was on may still be. */
export const BenchLost = ({ supply }: { supply: boolean }) => (
  <p className="error-text lab-note" role="alert" data-testid="bench-lost">
    <strong>No connection.</strong> What is shown here was last read before it went.
    {supply && <> <strong>Outputs may still be on, and can't be switched off from here: switch them off at the supply itself.</strong></>}
  </p>
);

/** Saved supplies without a connection, one line each: after a restart the bar is empty, and one left on isn't on it. */
export const SuppliesNotConnected = ({ rows }: { rows: DeviceRow[] }) => rows.filter(supplyMayBeOn).map((r) => (
  <p key={r.id} className="error-text lab-note" role="status" data-testid="supply-not-connected"><strong>{r.name}</strong> {SUPPLY_MAY_BE_ON}.</p>
));

/** Every channel of one supply: set volts and limit, output on/off, measured V and I, CV/CC. */
export function SupplyCards({ id, client, serial, gone }: { id: string; client: SessionClient; serial: string; gone: boolean }) {
  const [chans, setChans] = useState<LabSupplyChannel[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    setBusy(true);
    client.call("lab.supply.status", { id }).then((r) => (setChans(r.channels), setError(undefined)), (e: Error) => setError(e.message)).finally(() => setBusy(false));
  }, [client, id]);
  useEffect(refresh, [refresh]);
  useEffect(() => client.on("labSupply", (e) => e.id === id && setChans(e.channels)), [client, id]);
  // The card changed (limits, rail names): read again.
  useEffect(() => client.on("lab", (e) => e.id === id && refresh()), [client, id, refresh]);
  return (
    <div aria-label="Supply channels">
      <div className="row">
        <button onClick={refresh} disabled={busy || gone}>Measure</button>
        <button className="danger" disabled={gone} onClick={() => client.call("lab.supply.allOff", { id }).then((r) => toast(r.message), (e: Error) => toast(e.message))}>All outputs off</button>
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="supply-cards">
        {chans.map((c) => <ChannelCard key={c.channel} id={id} c={c} client={client} serial={serial} gone={gone} />)}
      </div>
    </div>
  );
}

export function ChannelCard({ id, c, client, serial, gone }: { id: string; c: LabSupplyChannel; client: Pick<SessionClient, "call">; serial: string; gone: boolean }) {
  const [v, setV] = useState(String(c.volts));
  const [i, setI] = useState(String(c.currentLimit));
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string>();
  useEffect(() => setV(String(c.volts)), [c.volts]);
  useEffect(() => setI(String(c.currentLimit)), [c.currentLimit]);
  const run = (p: Promise<{ text: string }>) => {
    setBusy(true);
    setRefused(undefined);
    p.then((r) => toast(r.text), (e: Error) => (/Refused/.test(e.message) ? setRefused(e.message) : toast(e.message))).finally(() => setBusy(false));
  };
  const apply = () => run(client.call("lab.supply.set", { id, channel: c.channel, volts: Number(v), currentLimit: Number(i), ...(serial ? { serial } : {}) }));
  const toggle = () => run(client.call("lab.supply.output", { id, channel: c.channel, on: !c.output, ...(serial ? { serial } : {}) }));
  const lim = [c.limit?.maxVolts !== undefined && `≤ ${c.limit.maxVolts} V`, c.limit?.maxCurrent !== undefined && `≤ ${amps(c.limit.maxCurrent)}`].filter(Boolean).join(", ");
  return (
    <div className={`supply-card${gone ? " gone" : c.output ? " on" : ""}`} aria-label={`Channel ${c.channel}`}>
      <div className="supply-head">
        <strong>CH{c.channel}</strong>
        {(c.limit?.rail || c.limit?.label) && <span className="muted">{c.limit.rail ?? c.limit.label}</span>}
        <span className={`tag ${c.output && !gone ? modeTag(c.mode) : ""}`} aria-label="Mode">{gone ? (c.output ? "was on" : "was off") : c.output ? `${c.mode}${c.modeSource === "inferred" ? "*" : ""}` : "off"}</span>
      </div>
      <div className="supply-meas" aria-live="polite">
        <span aria-label={`CH${c.channel} measured volts`}>{c.output ? volts(c.measuredVolts) : "—"}</span>
        <span aria-label={`CH${c.channel} measured current`}>{c.output ? amps(c.measuredCurrent) : "—"}</span>
      </div>
      {gone && <p className="small">{LAST_READ}</p>}
      <div className="row">
        <label>V <input className="short" value={v} onChange={(e) => setV(e.target.value)} aria-label={`CH${c.channel} volts`} inputMode="decimal" /></label>
        <label>limit A <input className="short" value={i} onChange={(e) => setI(e.target.value)} aria-label={`CH${c.channel} current limit`} inputMode="decimal" /></label>
      </div>
      <div className="row">
        <button onClick={apply} disabled={busy || gone}>Set</button>
        <button className={c.output ? "" : "primary"} onClick={toggle} disabled={busy || gone} aria-pressed={c.output}>{c.output ? "Turn off" : "Turn on"}</button>
      </div>
      <p className="muted small">{[lim && `card ${lim}`, c.rating && `range ${c.rating.maxVolts} V / ${amps(c.rating.maxCurrent)}`].filter(Boolean).join(" · ")}{c.modeSource === "inferred" && c.output ? " · *CV/CC inferred from the current" : ""}</p>
      {refused && <p className="error-text" role="alert">{refused}</p>}
    </div>
  );
}

const BAUDS = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

/**
 * The DUT console's details (D0118; batch 26 d12, M3: "the DUT console is a device like the others, not a side
 * column"): before it opens, the port, baud and unit; once open, where it is, whether agents may type, Close. Its
 * lines are in the Lab's terminal under its own pill, and the send row sends to it.
 */
export function DutConsoleDetails({ client, units, con, onOpened, onChanged, onClosed }: { client: SessionClient; units: UnitSummary[]; con?: LabConsoleInfo | undefined; onOpened(c: LabConsoleInfo): void; /** A setting changed (Agents may type): no re-read, the send pill stays. */ onChanged(c: LabConsoleInfo): void; onClosed(): void }) {
  const [ports, setPorts] = useState<LabSerialPort[]>([]);
  const [path, setPath] = useState("");
  const [baud, setBaud] = useState(115200);
  const [serial, setSerial] = useState("");
  const loadPorts = useCallback(() => client.call("lab.serial.ports", {}).then((p) => (setPorts(p), setPath((x) => x || p.find((q) => !q.inUse)?.path || "")), (e: Error) => toast(e.message)), [client]);
  useEffect(() => void loadPorts(), [loadPorts]);
  // With a unit and no port picked, the server opens the port that unit used last time.
  const open = () => client.call("lab.console.open", { ...(path ? { path, baud } : {}), ...(serial ? { serial } : {}) }).then(onOpened, (e: Error) => toast(e.message));
  const close = () => con && client.call("lab.console.close", { id: con.id }).then((r) => (toast(r.message), onClosed(), void loadPorts()), (e: Error) => toast(e.message));
  return (
    <section aria-label="DUT console">
      <h4>DUT console</h4>
      {!con?.open ? (
        <div className="row">
          <select value={path} onChange={(e) => setPath(e.target.value)} aria-label="Serial port">
            <option value="">{serial ? "(the unit's saved port)" : "Serial port…"}</option>
            {ports.map((p) => <option key={p.path} value={p.path} disabled={!!p.inUse}>{p.path}{p.product ? ` · ${p.product}` : ""}{p.usbSerial ? ` SN ${p.usbSerial}` : ""}{p.inUse ? " (in use)" : ""}</option>)}
          </select>
          <button className="mini" onClick={() => void loadPorts()} title="Look for serial ports again" aria-label="Look for serial ports again">Rescan</button>
          <select value={baud} onChange={(e) => setBaud(Number(e.target.value))} aria-label="Baud rate">{BAUDS.map((b) => <option key={b} value={b}>{b}</option>)}</select>
          <label>Unit
            <select value={serial} onChange={(e) => setSerial(e.target.value)} aria-label="Console unit">
              <option value="">(none: log not kept)</option>
              {units.map((u) => <option key={u.serial} value={u.serial}>{u.serial}</option>)}
            </select>
          </label>
          <button className="primary" onClick={() => void open()} disabled={!path && !serial}>Open</button>
        </div>
      ) : (
        <div className="row">
          <span className="muted">{con.path} · {con.line}{con.serial ? ` · logging to ${con.serial}` : " · not logged (no unit)"}</span>
          <label title="Agents may send lines here without asking each time, until the console closes"><input type="checkbox" checked={con.agentsMaySend} onChange={(e) => { const allow = e.target.checked; /* read now: React sets the box back until the console says so */ client.call("lab.console.allow", { id: con.id, allow }).then(() => onChanged({ ...con, agentsMaySend: allow }), (er: Error) => toast(er.message)); }} /> Agents may type</label>
          <button className="mini" onClick={close}>Close{con.serial ? " (keep log)" : ""}</button>
        </div>
      )}
    </section>
  );
}
