/**
 * Lab bench (PLAN §5.18, D0116): the instrument registry (serial, asset,
 * calibration, status history), reading a meter and capturing a scope onto a
 * unit, with the probed net per channel, straight into the waveform browser
 * (overlaid on the simulation when there is one). Hardware actions an agent
 * asks for wait here for a person's OK. Simulated instruments (DPO2014B,
 * DSO2C10, 34465A) let it be tried without hardware. Plain code, no AI (D0009).
 * D0118: supply channel cards, an "all outputs off" button that never waits
 * for approval, the DUT console, and a simulated supply and DUT.
 * D0463, the Lab console: a bar of devices (green connected, orange still
 * connecting, grey not), Connect ＋ for the saved ones and the device form,
 * one terminal of everything sent and received (grouped, filterable, ▸
 * details), one send-to pill; the selected device's controls dock beside the
 * terminal, the divider between them drags. Plots open in their own window.
 * Batch 26 d12, to M3 (apps/zhinu/docs/mockups/lab-and-plot.html): the
 * devices row and the filters row (white rows), the terminal, the send row,
 * the bottom toolbar (Capture C, Live L, Keep script); the DUT console is a
 * device pill, its lines in the terminal; a pill's menu has Details (the
 * device's controls, docked beside), Capture, Live, Edit…; Plot docks right.
 */
import type { LabConsoleInfo, LabConsoleLine, LabDmmFunction, LabInstrumentStatus, LabPending, LabTermLine, SessionClient, UnitSummary } from "@zhinu/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useZhinu } from "../context.tsx";
import { openTab } from "../workbench/tabs.ts";
import { isOwner, onQixisComputer, PhoneRows, usePhoneLayout } from "@qixi/workbench";
import { useGone } from "@qixi/workbench/reconnect";
import { BenchLost, BenchPlace, DutConsoleDetails, LAST_READ, SuppliesNotConnected, SupplyCards } from "./SupplyConsole.tsx";
import { DeviceBar, DeviceForm, type DeviceRow, dutId, Filters, SendBox, Terminal, type TermLine, unlinked } from "./LabConsole.tsx";
import { SharedScopes } from "./SharedScope.tsx";
import "./bench.css";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
type Row = DeviceRow;
const STATUSES: LabInstrumentStatus[] = ["in-service", "suspect", "broken", "out-for-calibration", "out-for-repair", "retired"];
const FUNCTIONS: [LabDmmFunction, string][] = [["vdc", "DC V"], ["vac", "AC V"], ["idc", "DC A"], ["iac", "AC A"], ["res", "Ω 2-wire"], ["fres", "Ω 4-wire"], ["freq", "Hz"], ["cont", "Continuity"], ["diode", "Diode"], ["cap", "Capacitance"]];
const statusTag = (s: LabInstrumentStatus) => (s === "in-service" ? "good" : s === "broken" || s === "retired" ? "bad" : "warn");
const calDue = (d?: string) => !!d && d < new Date().toISOString().slice(0, 10);

/** The owner's Lab, or, for everybody else, only the scopes people share from their own desks (Qixi Q0116): the bench itself is the owner's (Q0098). */
export function LabPanel() {
  const client = useZhinu().src.client, gone = useGone(client);
  if (!client) return <div className="panel-empty">The lab bench needs the Qixi server (it talks to the instruments).</div>;
  if (isOwner(client)) return <OwnersLab />;
  return <div className="agents bench lab-console" aria-label="Lab bench"><SharedScopes client={client} gone={gone} alone /></div>;
}

function OwnersLab() {
  const z = useZhinu();
  const client = z.src.client, gone = useGone(client);
  const [rows, setRows] = useState<Row[]>([]);
  const [simulatable, setSimulatable] = useState<string[]>([]);
  const [pending, setPending] = useState<LabPending[]>([]);
  const [units, setUnits] = useState<UnitSummary[]>([]);
  // What the details dock shows: a device's id, a DUT console's (dut:<id>), or "dut:new" (open one).
  const [sel, setSel] = useState<string>();
  const [editing, setEditing] = useState<Row | "new">();
  const [target, setTarget] = useState<string>();
  const [device, setDevice] = useState<string>();
  const [writer, setWriter] = useState<string>();
  const [split, setSplit] = useState(58);
  const [narrow, setNarrow] = useState(true);
  // Each scope's channels and capture options, kept here so the pill menu and the bottom toolbar can capture too.
  const [scopes, setScopes] = useState<Record<string, ScopeSetup>>({});
  const capturing = useRef(false);
  const [capturingNow, setCapturingNow] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < 640));
    ro.observe(el);
    return () => ro.disconnect();
  }, [client]);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    if (!client) return;
    client.call("lab.instruments", {}).then((r) => (setRows(r.instruments), setSimulatable(r.simulatable), setError(undefined)), (e: Error) => setError(e.message));
    client.call("lab.pending", {}).then(setPending, () => undefined);
    client.call("units.list", {}).then(setUnits, () => undefined);
  }, [client]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!client) return;
    const offs = [client.on("labPending", setPending), client.on("lab", load), client.on("units", load)];
    return () => offs.forEach((o) => o());
  }, [client, load]);
  const { lines, consoles, opened, changed, closed } = useTermLines(client);

  if (!client) return <div className="panel-empty">The lab bench needs the Qixi server (it talks to the instruments).</div>;
  const decide = (id: string, approve: boolean) => client.call("lab.decide", { id, approve }).catch((e: Error) => toast(e.message));
  const simulate = (model: string) => {
    if (model === "DUT") {
      // Powered from a simulated supply's CH2 when there is one (it boots when that output goes on).
      const psu = rows.find((r) => r.simulated?.model === "SUPPLY" && r.running);
      return client.call("lab.simulate.dut", psu ? { poweredBy: { id: psu.id, channel: 2 } } : {}).then((r) => (toast(r.message), setSel("dut:new")), (e: Error) => toast(e.message));
    }
    return client.call("lab.simulate", { model: model as never }).then((r) => (toast(r.message), load(), setSel(r.id)), (e: Error) => toast(e.message));
  };
  const allOff = () => client.call("lab.supply.allOff", {}).then((r) => toast(r.message), (e: Error) => toast(e.message));
  const setupOf = (id: string): ScopeSetup => scopes[id] ?? { chans: { 1: { on: true, net: "" } }, single: false, overlay: true, serial: "" };
  const setSetup = (id: string, s: ScopeSetup) => setScopes((x) => ({ ...x, [id]: s }));
  const channelsOf = (id: string) => Object.entries(setupOf(id).chans).filter(([, c]) => c.on).map(([ch, c]) => ({ channel: Number(ch), ...(c.net ? { net: c.net } : {}) }));
  // A capture or Live opens Plot docked to the Lab's right (App's showTab, M3 mark 6). One capture at a time, as the
  // old button disabled while busy (batch 26 G review: holding C must not fire a capture per key repeat).
  const capture = (r: Row) => {
    if (capturing.current) return;
    if (gone) return void toast("No connection: nothing was captured");
    const channels = channelsOf(r.id);
    if (!channels.length) return void toast("Pick at least one channel (Details)");
    const c = setupOf(r.id);
    capturing.current = true;
    setCapturingNow(true);
    const done = () => ((capturing.current = false), setCapturingNow(false));
    return client.call("lab.capture", { id: r.id, channels, ...(c.serial ? { serial: c.serial } : {}), ...(c.single ? { single: c.single } : {}), ...(c.overlay ? { overlaySim: true } : {}) }).then((x) => {
      toast(x.text);
      openTab({ tab: "plot", title: x.path.split("/").pop()!, data: x.plot });
    }, (e: Error) => toast(e.message)).finally(done);
  };
  // A scope has one live window (panelIdOf: plot:live:<id>); Live again brings it forward instead of a second poller.
  const live = (r: Row) => {
    if (gone) return toast("No connection: no live view");
    const channels = channelsOf(r.id);
    if (!channels.length) return toast("Pick at least one channel (Details)");
    openTab({ tab: "plot", title: `Live: ${r.name}`, live: { id: r.id, name: r.name, channels } });
  };
  const onBar = rows.filter((r) => r.link);
  // The bottom toolbar's scope: the one whose details are open, else the send pill's, else the only scope on the bar.
  const scopes_ = onBar.filter((r) => r.kind === "scope");
  const scope = scopes_.find((r) => r.id === sel) ?? scopes_.find((r) => r.id === target) ?? (scopes_.length === 1 ? scopes_[0] : undefined);
  const noScope = scopes_.length ? "Pick a scope: its pill's Details, or the send pill" : "No scope on the bar: Connect ＋ one";
  // Keep script: what the person sent to the send pill's device, kept on its card (lab.keepScript), for next time.
  // Only the send pill's device: never another one in its place (batch 26 G review).
  const keepScript = () => {
    if (target?.startsWith("dut:")) return toast("Keep script keeps a device's commands on its card; what you send to a DUT console stays in its unit's log");
    const r = onBar.find((x) => x.id === target);
    if (!r) return toast(onBar.length ? "Pick the device in the send pill first: Keep script keeps what you sent to it" : "Keep script keeps what you sent to a device: connect one first");
    const me = z.src.me?.id;
    const sent = lines.filter((l) => l.device === r.id && l.dir === "tx" && !l.ai && (!me || l.by === me)).map((l) => l.text);
    if (!sent.length) return toast(`Nothing sent to ${r.name} yet: type its commands in the send row, then keep them`);
    const name = window.prompt(`Keep the ${sent.length} line${sent.length === 1 ? "" : "s"} you sent to ${r.name} as a script on its card. Name:`, "setup");
    if (!name?.trim()) return;
    client.call("lab.keepScript", { id: r.id, name: name.trim(), text: `${sent.join("\n")}\n` }).then((x) => toast(`Kept as ${x.path}`), (e: Error) => toast(e.message));
  };
  // C captures, L goes live (M3 mark 6), while the Lab has the focus and no field does.
  const keys = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
    const k = e.key.toLowerCase();
    if (k !== "c" && k !== "l") return;
    e.preventDefault();
    e.stopPropagation();
    // A held key repeats: one capture or one live view per press.
    if (e.repeat) return;
    if (!scope) return toast(noScope);
    void (k === "c" ? capture(scope) : live(scope));
  };
  const shownRows = gone ? unlinked(rows) : rows;
  const row = rows.find((r) => r.id === sel);
  const dutSel = sel?.startsWith("dut:") ? sel : undefined;
  const dutCon = dutSel && dutSel !== "dut:new" ? consoles.find((c) => dutId(c) === dutSel) : undefined;
  const details = row ? (
    <Instrument key={row.id} r={row} client={client} units={units} setup={setupOf(row.id)} onSetup={(s) => setSetup(row.id, s)} onCapture={() => capture(row)} onLive={() => live(row)} gone={gone} />
  ) : dutSel ? (
    <DutConsoleDetails client={client} units={units} con={dutCon} onOpened={(c) => (opened(c), setSel(dutId(c)), setTarget(dutId(c)))} onChanged={changed} onClosed={() => (dutCon && closed(dutCon), setSel(undefined))} />
  ) : undefined;

  const phone = usePhoneLayout();
  const allOffButton = (cls: string) => rows.some((r) => r.kind === "supply") && <button className={cls} disabled={gone} onClick={allOff} title={gone ? "No connection: switch the outputs off at the supply itself" : "Every output of every supply off, now. Never waits for approval."}>All outputs off</button>;
  return (
    <div className="agents bench lab-console" aria-label="Lab bench" ref={panelRef} tabIndex={-1} onKeyDown={keys}>
      {/* The devices row (M3 mark 2): a pill per device, the DUT console among them; Connect ＋ on the right. */}
      <DeviceBar
        rows={shownRows}
        consoles={consoles.filter((c) => c.open)}
        gone={gone}
        client={client}
        simulatable={simulatable}
        actions={{ details: (id) => setSel(sel === id ? undefined : id), detailsOpen: sel, capture, live, edit: setEditing, closeConsole: (c) => client.call("lab.console.close", { id: c.id }).then((r) => (toast(r.message), closed(c), sel === dutId(c) && setSel(undefined)), (e: Error) => toast(e.message)) }}
        onAdd={() => setEditing("new")}
        onDut={() => setSel("dut:new")}
        onSimulate={(m) => void simulate(m)}
        reload={load}
      />
      <SharedScopes client={client} gone={gone} />
      {!onQixisComputer() && <BenchPlace host={location.hostname} />}
      {/* The filters row (M3 mark 3): All or one device; who wrote it. */}
      <Filters lines={lines} rows={rows} consoles={consoles} device={device} writer={writer} onDevice={setDevice} onWriter={setWriter} />
      {gone ? <BenchLost supply={!rows.length || rows.some((r) => r.kind === "supply")} /> : <SuppliesNotConnected rows={rows} />}
      {pending.map((p) => (
        <div key={p.id} className="pending" role="alert">
          <p><strong>{p.by.kind === "agent" ? p.by.model : p.by.id}</strong> asks to {p.action === "supply" ? "set a supply" : p.summary}.</p>
          {p.supply && (
            <table className="nets supply-ask" aria-label="Supply change">
              <tbody>
                <tr><td>Channel</td><td>{p.summary.split(":")[0]}</td></tr>
                <tr><td>Volts</td><td><strong>{p.supply.volts ?? "?"} V</strong>{p.supply.now?.volts !== undefined && <span className="muted"> (now {p.supply.now.volts} V)</span>}</td></tr>
                <tr><td>Current limit</td><td><strong>{p.supply.currentLimit !== undefined ? `${Number((p.supply.currentLimit * 1000).toFixed(1))} mA` : "?"}</strong>{p.supply.now?.currentLimit !== undefined && <span className="muted"> (now {Number((p.supply.now.currentLimit * 1000).toFixed(1))} mA)</span>}</td></tr>
                <tr><td>Output</td><td><strong>{p.supply.output === undefined ? "unchanged" : p.supply.output ? "ON" : "off"}</strong>{p.supply.now?.output !== undefined && <span className="muted"> (now {p.supply.now.output ? "on" : "off"})</span>}</td></tr>
                <tr><td>Limits</td><td className="via">{p.supply.limits.from.join("; ") || "none known"}</td></tr>
              </tbody>
            </table>
          )}
          <div className="row">
            <button className="primary" disabled={gone} onClick={() => decide(p.id, true)}>Allow</button>
            <button disabled={gone} onClick={() => decide(p.id, false)}>Refuse</button>
          </div>
        </div>
      ))}
      {editing && <DeviceForm key={editing === "new" ? "new" : editing.id} client={client} {...(editing !== "new" ? { card: editing } : {})} onDone={(id) => (setEditing(undefined), load(), id && setSel(id))} />}
      {error && <p className="error-text lab-note">{error}</p>}
      {!rows.length && !consoles.length && !error && <p className="muted lab-note">No devices yet. Connect ＋ → Add new device…, or try a simulated one there without hardware.</p>}
      <div className={`lab-body${narrow ? " stacked" : ""}`} ref={rootRef}>
        {narrow && details && <div className="lab-right">{details}</div>}
        <div className="lab-left" style={narrow || !details ? {} : { flexBasis: `${split}%` }}>
          <Terminal lines={lines} rows={rows} consoles={consoles} device={device} writer={writer} />
        </div>
        {!narrow && details && <Divider onDrag={(pct) => setSplit(Math.min(80, Math.max(25, pct)))} root={rootRef} />}
        {!narrow && details && <div className="lab-right">{details}</div>}
      </div>
      {/* The send row (M3 mark 5): one send-to pill, the command, Send. */}
      <SendBox client={client} rows={shownRows} consoles={gone ? [] : consoles.filter((c) => c.open)} target={target} onTarget={setTarget} />
      {/* The bottom toolbar (M3 mark 6). */}
      <PhoneRows order={2}><div className="key-strip lab-foot" role="toolbar" aria-label="Lab">
        <span className="key-strip-ctx">Lab:</span>
        <button className="chip key-strip-k" disabled={!scope || capturingNow || gone} title={capturingNow ? "Capturing…" : scope ? `Capture ${scope.name}'s channels; Plot opens beside the Lab. Key: C` : noScope} aria-keyshortcuts="C" onClick={() => scope && void capture(scope)}>Capture <kbd>C</kbd></button>
        <button className="chip key-strip-k" disabled={!scope || gone} title={scope ? `A live view of ${scope.name} in Plot, beside the Lab (D0465). Key: L` : noScope} aria-keyshortcuts="L" onClick={() => scope && live(scope)}>Live <kbd>L</kbd></button>
        <button className="chip key-strip-k" onClick={keepScript} title="Keep what you sent to the send pill's device as a script on its card, for you and agents next time">Keep script</button>
        <button className="chip key-strip-k" onClick={() => openTab({ tab: "table", table: "readings" })} title="Every reading recorded (on units and on the bench) in the table viewer: sort, filter, copy, export">Readings</button>
        {/* Pinned to the strip's right edge: never scrolled or pushed out of sight (batch 26 G review). */}
        {!phone && allOffButton("danger lab-alloff key-strip-pin")}
      </div></PhoneRows>
      {/* Never behind a menu: on a phone too it is in the window (Q0126). */}
      {phone && <div className="lab-alloff-phone">{allOffButton("danger lab-alloff")}</div>}
    </div>
  );
}

/** A scope's capture setup (its channels and nets, single, overlay, the unit), kept per device in the Lab. */
interface ScopeSetup { chans: Record<number, { on: boolean; net: string }>; single: boolean; overlay: boolean; serial: string }

/** How many terminal lines the Lab keeps (devices and DUT consoles together). */
const MAX_TERM_LINES = 10_000;
const fromTerm = (l: LabTermLine): TermLine => ({ ...l, key: `t${l.n}` });
/**
 * A DUT console line as a terminal line (batch 26 G review): a sent line keeps who sent it and whether an agent did
 * (D0016, M3 mark 3); what the board says back is written by the board; opened / closed notes by Zhinü.
 */
const fromDut = (id: string, l: LabConsoleLine): TermLine => ({
  key: `${id}:${l.n}`, n: l.n, at: l.at, device: `dut:${id}`, dir: l.dir, text: l.text,
  by: l.dir === "tx" ? (l.by ?? "?") : l.dir === "rx" ? "board" : "Zhinü",
  ...(l.dir === "tx" && l.ai ? { ai: true } : {}),
});

/**
 * The terminal's lines (D0463) and the open DUT consoles' (batch 26 d12: the DUT is a device like the others), in
 * time order. New lines are appended (put in place when one arrives late), duplicates dropped by key, so a long boot
 * log costs nothing per event and reading a console again never drops what is already shown.
 */
function useTermLines(client: SessionClient | undefined) {
  const [lines, setLines] = useState<TermLine[]>([]);
  const [consoles, setConsoles] = useState<LabConsoleInfo[]>([]);
  // The source of truth, outside React's updaters (which may run twice): the lines and their keys.
  const store = useRef({ lines: [] as TermLine[], keys: new Set<string>() });
  const add = useCallback((adds: TermLine[]) => {
    const st = store.current;
    const fresh = adds.filter((l) => !st.keys.has(l.key));
    if (!fresh.length) return;
    const out = st.lines.slice();
    for (const l of fresh) {
      st.keys.add(l.key);
      let i = out.length;
      while (i > 0 && out[i - 1]!.at > l.at) i--;
      out.splice(i, 0, l);
    }
    if (out.length > MAX_TERM_LINES) for (const l of out.splice(0, out.length - MAX_TERM_LINES)) st.keys.delete(l.key);
    st.lines = out;
    setLines(out);
  }, []);
  const readConsole = useCallback((id: string) => client?.call("lab.console.read", { id, limit: 5000 }).then((r) => add(r.lines.map((l) => fromDut(id, l))), () => undefined), [client, add]);
  useEffect(() => {
    if (!client) return;
    let live = true;
    store.current = { lines: [], keys: new Set() };
    setLines([]);
    client.call("lab.terminal.read", {}).then((r) => live && add(r.lines.map(fromTerm)), () => undefined);
    // A console already open (by an agent, or before a reload) shows on the bar.
    client.call("lab.console.list", {}).then((l) => {
      if (!live) return;
      const open = l.filter((x) => x.open);
      setConsoles(open);
      for (const c of open) void readConsole(c.id);
    }, () => undefined);
    const offs = [
      client.on("labTerminal", (e) => add(e.lines.map(fromTerm))),
      client.on("labConsole", (e) => {
        if (e.lines.length) add(e.lines.map((l) => fromDut(e.id, l)));
        if (!e.open) setConsoles((cs) => cs.map((c) => (c.id === e.id ? { ...c, open: false } : c)));
        else setConsoles((cs) => (cs.some((c) => c.id === e.id) ? cs : (void client.call("lab.console.list", {}).then((l) => setConsoles((now) => [...now, ...l.filter((x) => x.open && !now.some((y) => y.id === x.id))]), () => undefined), cs)));
      }),
    ];
    return () => ((live = false), offs.forEach((o) => o()));
  }, [client, add, readConsole]);
  /** A console opened here: on the bar, and its lines so far read in. */
  const opened = useCallback((c: LabConsoleInfo) => {
    setConsoles((cs) => (cs.some((x) => x.id === c.id) ? cs.map((x) => (x.id === c.id ? c : x)) : [...cs, c]));
    void readConsole(c.id);
  }, [readConsole]);
  /** A console's settings changed (Agents may type): nothing read again, the send pill stays. */
  const changed = useCallback((c: LabConsoleInfo) => setConsoles((cs) => cs.map((x) => (x.id === c.id ? c : x))), []);
  const closed = useCallback((c: LabConsoleInfo) => setConsoles((cs) => cs.filter((x) => x.id !== c.id)), []);
  return { lines, consoles, opened, changed, closed };
}

/** The divider between the terminal and what is docked beside it: drag to share the width (D0463). */
function Divider({ onDrag, root }: { onDrag(pct: number): void; root: React.RefObject<HTMLDivElement | null> }) {
  const down = (e: React.PointerEvent) => {
    const el = root.current;
    if (!el) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const move = (m: PointerEvent) => {
      const r = el.getBoundingClientRect();
      onDrag(((m.clientX - r.left) / r.width) * 100);
    };
    const up = () => (window.removeEventListener("pointermove", move), window.removeEventListener("pointerup", up));
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return <div className="lab-divider" role="separator" aria-orientation="vertical" aria-label="Drag to resize" onPointerDown={down} />;
}

function Instrument({ r, client, units, setup, onSetup, onCapture, onLive, gone }: { gone: boolean; r: Row; client: SessionClient; units: UnitSummary[]; setup: ScopeSetup; onSetup(s: ScopeSetup): void; onCapture(): Promise<unknown> | void; onLive(): void }) {
  const z = useZhinu();
  const serial = setup.serial;
  const setSerial = (v: string) => onSetup({ ...setup, serial: v });
  const [fn, setFn] = useState<LabDmmFunction>("vdc");
  const [target, setTarget] = useState("");
  const [value, setValue] = useState<string>();
  const [manual, setManual] = useState({ value: "", unit: "V" });
  const { chans, single, overlay } = setup;
  const setChans = (c: ScopeSetup["chans"]) => onSetup({ ...setup, chans: c });
  const setSingle = (v: boolean) => onSetup({ ...setup, single: v });
  const setOverlay = (v: boolean) => onSetup({ ...setup, overlay: v });
  const [busy, setBusy] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const [card, setCard] = useState<string>();
  const nChannels = r.simulated?.model === "DSO2C10" || /DSO2/i.test(r.model ?? "") ? 2 : 4;
  const nets = (z.netlist?.nets ?? []).map((n) => n.name).filter((n) => !n.startsWith("unconnected-") && !n.startsWith("Net-("));
  const run = <T,>(p: Promise<T>, then: (x: T) => void) => {
    setBusy(true);
    p.then(then, (e: Error) => toast(e.message)).finally(() => setBusy(false));
  };
  const read = () => run(client.call("lab.read", { id: r.id, function: fn, ...(target ? { target } : {}), ...(serial ? { serial } : {}) }), (x) => (setValue(`${x.value} ${x.unit}`), toast(x.text)));
  const capture = () => {
    setBusy(true);
    void Promise.resolve(onCapture()).finally(() => setBusy(false));
  };
  const record = () => {
    const v = Number(manual.value);
    if (!Number.isFinite(v) || !target) return toast("A value and what it was measured on (net, pin or part)");
    run(client.call("lab.recordReading", { id: r.id, target, value: v, unit: manual.unit, ...(serial ? { serial } : {}) }), (x) => toast(x.message));
  };
  return (
    <section aria-label={r.name}>
      <h4>{r.name}</h4>
      <p className="muted">{[r.manufacturer, r.model].filter(Boolean).join(" ")}{r.connection.host ? ` at ${r.connection.host}:${r.connection.port ?? 5025}` : r.connection.path ? ` at ${r.connection.path}` : ""}{r.calibrationDue ? `, calibration due ${r.calibrationDue}` : ""}</p>
      <div className="row">
        <button onClick={() => run(client.call("lab.identify", { id: r.id }), (x) => toast(x.mismatch ?? `${x.manufacturer} ${x.model}, serial ${x.serial}, firmware ${x.firmware}`))} disabled={busy || r.connection.transport === "manual"}>Identify</button>
        <button onClick={() => client.call("lab.card", { id: r.id }).then((x) => setCard(card ? undefined : x.text), (e: Error) => toast(e.message))}>Card</button>
        <label>On unit
          <select value={serial} onChange={(e) => setSerial(e.target.value)} aria-label="Unit under test">
            <option value="">(none)</option>
            {units.map((u) => <option key={u.serial} value={u.serial}>{u.serial} {u.title}</option>)}
          </select>
        </label>
      </div>
      {card && <pre className="muted" style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>{card}</pre>}
      <datalist id={`nets-${r.id}`}>{nets.map((n) => <option key={n} value={n} />)}</datalist>
      {r.kind === "dmm" && r.connection.transport !== "manual" && (
        <div className="row">
          <select value={fn} onChange={(e) => setFn(e.target.value as LabDmmFunction)} aria-label="Function">{FUNCTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input className="mid" list={`nets-${r.id}`} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="on net / pin (records it)" aria-label="Measured on" />
          <button className="primary" onClick={read} disabled={busy || gone}>Read</button>
          {value && <span className={gone ? "muted" : "value"} aria-live="polite">{value}{gone && `, ${LAST_READ}`}</span>}
        </div>
      )}
      {r.kind === "supply" && r.connection.transport !== "manual" && <SupplyCards id={r.id} client={client} serial={serial} gone={gone} />}
      {r.kind === "scope" && (
        <>
          {Array.from({ length: nChannels }, (_, i) => i + 1).map((ch) => (
            <div key={ch} className="row">
              <label><input type="checkbox" checked={!!chans[ch]?.on} onChange={(e) => setChans({ ...chans, [ch]: { on: e.target.checked, net: chans[ch]?.net ?? "" } })} /> CH{ch}</label>
              <input className="mid" list={`nets-${r.id}`} value={chans[ch]?.net ?? ""} onChange={(e) => setChans({ ...chans, [ch]: { on: true, net: e.target.value } })} placeholder="probed net" aria-label={`CH${ch} net`} />
            </div>
          ))}
          <div className="row">
            <label><input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} /> Single (arm first)</label>
            <label><input type="checkbox" checked={overlay} onChange={(e) => setOverlay(e.target.checked)} /> Overlay simulation</label>
            <button className="primary" onClick={capture} disabled={busy || gone}>Capture</button>
            <button className="mini" title="A live view: the scope's traces read again and again (5–20 a second) in a Plot window beside the console; keep any frame as a capture (D0465). A read-only scope still gives frames: reads only; may set up the data transfer" onClick={onLive}>Live</button>
          </div>
        </>
      )}
      <details>
        <summary>Type a reading in (manual)</summary>
        <div className="row">
          <input className="mid" list={`nets-${r.id}`} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="net / pin / part" aria-label="Measured on" />
          <input className="short" value={manual.value} onChange={(e) => setManual({ ...manual, value: e.target.value })} placeholder="value" aria-label="Value" />
          <input className="short" value={manual.unit} onChange={(e) => setManual({ ...manual, unit: e.target.value })} aria-label="Unit" />
          <button onClick={record} disabled={busy}>Record</button>
        </div>
      </details>
      <details>
        <summary>Status: {r.status}</summary>
        <div className="row">
          <input className="mid" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder="what happened (e.g. dropped)" aria-label="Status note" />
          <select value="" onChange={(e) => e.target.value && client.call("lab.instrument.status", { id: r.id, status: e.target.value as LabInstrumentStatus, ...(statusNote ? { note: statusNote } : {}) }).then((x) => (toast(x.message), setStatusNote("")), (er: Error) => toast(er.message))} aria-label="Set status">
            <option value="">Set status…</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <ul className="timeline">{(r.statusLog ?? []).slice().reverse().map((s, i) => <li key={i}><span className="when">{s.at.slice(0, 10)}</span>{s.status} ({s.by}){s.note ? `: ${s.note}` : ""}</li>)}</ul>
      </details>
    </section>
  );
}
