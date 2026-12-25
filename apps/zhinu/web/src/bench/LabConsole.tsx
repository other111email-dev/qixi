/**
 * The Lab console's parts (D0463; Ben, 2026-12-03, with a hand-drawn layout
 * and two rounds of mockups, "much better!"; rebuilt to M3 in batch 26 d12,
 * apps/zhinu/docs/mockups/lab-and-plot.html):
 * - the devices row: a pill per device with its dot (green connected, amber
 *   still connecting, grey not) and "read only" / "connecting…" in words; a
 *   click opens its menu (Details, Capture, Live, Read, Edit…, Take off the
 *   bar). The DUT console (the board's serial port) is a device like the
 *   others. Connect ＋ on the right: the saved devices, a DUT console, a
 *   simulated device, Add new device…;
 * - the device form ("not all fields are required": a name and a way to reach it);
 * - the filters row: All or one device (its colour tag), and who wrote it (AI, a person);
 * - the terminal: every line in time order, whoever wrote it, grouped (the
 *   device's badge and the writer once, then time, TX/RX and the message),
 *   ▸ on a line opens the traffic a driver or an agent's script sent around it;
 * - the send row: one send-to pill, then the input; grey with why when it
 *   can't send. Agents write directly (lab.terminal.send).
 */
import { isQueryLine, type LabConsoleInfo, type LabInstrument, type LabInstrumentStatus, type LabLink, type LabTermLine, type SessionClient } from "@zhinu/core";
import { useEffect, useMemo, useRef, useState } from "react";

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
export type DeviceRow = LabInstrument & { status: LabInstrumentStatus; running?: boolean; link?: LabLink };
/** A terminal line with a key unique across devices and DUT consoles (their lines number apart). */
export type TermLine = LabTermLine & { key: string };
/** The DUT console's device id in the bar, the terminal and the send pill (batch 26 d12: "a device like the others"). */
export const dutId = (c: Pick<LabConsoleInfo, "id">) => `dut:${c.id}`;
export const dutName = (c: Pick<LabConsoleInfo, "serial" | "path">) => c.serial ?? c.path.split("/").pop() ?? "DUT";

/** Device colours (Okabe–Ito, colour-blind safe, as the Plot window's traces). */
const DEVICE_COLOURS = ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#999999"];
const colourIndex = new Map<string, number>();
/** A device keeps its colour for the page's life, so a tag doesn't change colour when another device leaves the bar. */
export const deviceColour = (_rows: unknown, id: string) => {
  if (!colourIndex.has(id)) colourIndex.set(id, colourIndex.size);
  return DEVICE_COLOURS[colourIndex.get(id)! % DEVICE_COLOURS.length]!;
};
const dotClass = (l?: LabLink) => (l?.state === "connected" ? "good" : l?.state === "connecting" ? "warn" : "off");
const stateWords = (l?: LabLink) => (l?.state === "connected" ? `connected${l.note ? `: ${l.note}` : ""}` : l?.state === "connecting" ? "still connecting" : `not connected${l?.note ? `: ${l.note}` : ""}`);
/** The pill's short words after the name (M3 mark 2): "read only", "connecting…", "off". */
const pillWords = (r: DeviceRow) => [r.link?.state === "connecting" ? "connecting…" : r.link?.state === "off" ? "off" : "", r.access === "read-only" ? "read only" : ""].filter(Boolean).join(", ");

/** Why a line can't be sent to this device now (the server says the same, D0463). */
export function cantSend(r: DeviceRow | undefined, text = ""): string | undefined {
  if (!r) return "No device: Connect one first";
  if (r.connection.transport === "manual") return `${r.name} is entered by hand (no connection)`;
  if (!r.link || r.link.state === "off") return `${r.name} is not connected${r.link?.note ? ` (${r.link.note})` : ""}`;
  if (r.link.state === "connecting") return `${r.name} is still connecting`;
  if (r.access === "read-only" && text && !isQueryLine(text)) return `${r.name} is read only: only queries (every command ending in ?) are sent`;
  return undefined;
}

/** Close a menu on a click outside it or Escape. */
function useAway(ref: React.RefObject<HTMLElement | null>, onClose: () => void, keep?: string) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && !(keep && (e.target as Element).closest?.(keep)) && close.current();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc);
    return () => (window.removeEventListener("mousedown", away), window.removeEventListener("keydown", esc));
  }, [ref, keep]);
}

// ---------- The devices row ----------

/** What a device pill's menu can do (the Lab console passes what fits the device). */
export interface PillActions {
  details(id: string): void;
  detailsOpen?: string | undefined;
  capture?(r: DeviceRow): void;
  live?(r: DeviceRow): void;
  edit(r: DeviceRow): void;
  closeConsole?(c: LabConsoleInfo): void;
}

export function DeviceBar(p: { rows: DeviceRow[]; consoles: LabConsoleInfo[]; client: SessionClient; simulatable: string[]; actions: PillActions; onAdd(): void; onDut(): void; onSimulate(model: string): void; reload(): void; /** No connection: nothing is known to be connected. */ gone: boolean }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<string>();
  const client = p.client;
  const onBar = p.rows.filter((r) => r.link);
  const connect = (id: string) => client.call("lab.connect", { id }).then((l) => (l.state !== "connected" && toast(`${p.rows.find((r) => r.id === id)?.name ?? id}: ${stateWords(l)}`), p.reload()), (e: Error) => toast(e.message));
  const off = (r: DeviceRow) => client.call("lab.disconnect", { id: r.id }).then(p.reload, (e: Error) => toast(e.message));
  return (
    <div className="lab-bar lab-row" role="toolbar" aria-label="Devices">
      {p.consoles.map((c) => {
        const id = dutId(c);
        return (
          <span key={id} className={`lab-pill-wrap${menu === id ? " open" : ""}`}>
            <button className={`chip lab-pill${p.actions.detailsOpen === id ? " on" : ""}`} aria-expanded={menu === id} aria-haspopup="menu" aria-label={`${dutName(c)}, DUT console${c.open ? "" : ", closed"}`} title={`DUT console on ${c.path} · ${c.line}${c.serial ? ` · logging to ${c.serial}` : " · not logged (no unit)"}`} onClick={() => setMenu(menu === id ? undefined : id)}>
              <i className={`lab-dot ${c.open && !p.gone ? "good" : "off"}`} aria-hidden />
              {dutName(c)}
            </button>
            {menu === id && (
              <PillMenu name={dutName(c)} onClose={() => setMenu(undefined)}>
                <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.details(id))}>{p.actions.detailsOpen === id ? "Hide details" : "Details"}</button>
                {p.actions.closeConsole && <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.closeConsole!(c))}>Close{c.serial ? " (keep log)" : ""}</button>}
              </PillMenu>
            )}
          </span>
        );
      })}
      {onBar.map((r) => {
        const words = pillWords(r);
        return (
          <span key={r.id} className={`lab-pill-wrap${menu === r.id ? " open" : ""}`}>
            <button className={`chip lab-pill${p.actions.detailsOpen === r.id ? " on" : ""}`} aria-expanded={menu === r.id} aria-haspopup="menu" aria-label={`${r.name}, ${stateWords(r.link)}${r.access === "read-only" ? " (read only)" : ""}`} title={`${r.name}: ${stateWords(r.link)}${r.access === "read-only" ? " (read only: reads only; may set up the data transfer)" : ""}`} onClick={() => setMenu(menu === r.id ? undefined : r.id)}>
              <i className={`lab-dot ${dotClass(r.link)}`} aria-hidden />
              {r.name}
              {words && <span className="muted lab-pill-words">{words}</span>}
            </button>
            {menu === r.id && (
              <PillMenu name={r.name} onClose={() => setMenu(undefined)}>
                <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.details(r.id))}>{p.actions.detailsOpen === r.id ? "Hide details" : "Details"}</button>
                {r.kind === "scope" && p.actions.capture && <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.capture!(r))}>Capture</button>}
                {r.kind === "scope" && p.actions.live && <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.live!(r))}>Live</button>}
                {r.link?.state === "off" && <button role="menuitem" onClick={() => (setMenu(undefined), void connect(r.id))}>Connect again</button>}
                <button role="menuitem" onClick={() => (setMenu(undefined), p.actions.edit(r))}>Edit…</button>
                <button role="menuitem" title="The device and its card stay; Connect ＋ brings it back" onClick={() => (setMenu(undefined), void off(r))}>Take off the bar</button>
              </PillMenu>
            )}
          </span>
        );
      })}
      <span className="lab-connect">
        <button className={`chip${open ? " on" : ""}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>Connect ＋</button>
        {open && (
          <ConnectList
            rows={p.rows}
            simulatable={p.simulatable}
            onClose={() => setOpen(false)}
            onConnect={(id) => (setOpen(false), void connect(id))}
            onEdit={(r) => (setOpen(false), r === "new" ? p.onAdd() : p.actions.edit(r))}
            onDut={() => (setOpen(false), p.onDut())}
            onSimulate={(m) => (setOpen(false), p.onSimulate(m))}
            onDelete={(r) => (setOpen(false), void client.call("lab.instrument.delete", { id: r.id }).then((x) => (toast(x.message), p.reload()), (e: Error) => toast(e.message)))}
          />
        )}
      </span>
    </div>
  );
}

function PillMenu(p: { name: string; onClose(): void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useAway(ref, p.onClose, ".lab-pill-wrap.open");
  return <div ref={ref} className="ctx-menu lab-pill-menu" role="menu" aria-label={p.name}>{p.children}</div>;
}

function ConnectList(p: { rows: DeviceRow[]; simulatable: string[]; onClose(): void; onConnect(id: string): void; onEdit(r: DeviceRow | "new"): void; onDelete(r: DeviceRow): void; onDut(): void; onSimulate(model: string): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<string>();
  // Outside the list, a click closes it (and the Connect button's own click doesn't reopen it at once).
  useAway(ref, p.onClose, ".lab-connect");
  return (
    <div ref={ref} className="ctx-menu lab-connect-list" role="menu" aria-label="Saved devices">
      {!p.rows.length && <div className="menu-label">No saved devices yet.</div>}
      {p.rows.map((r) => (
        <div key={r.id} className="lab-connect-row">
          <button role="menuitem" onClick={() => p.onConnect(r.id)} title={r.link?.state === "connected" ? "On the bar" : "Connect: Zhinü asks it who it is (*IDN?)"}>
            <i className={`lab-dot ${dotClass(r.link)}`} aria-hidden />
            {r.name}
            <span className="muted">{[r.model, r.connection.host ?? r.connection.path, r.access === "read-only" ? "read only" : ""].filter(Boolean).join(", ")}</span>
          </button>
          <button aria-label={`More for ${r.name}`} aria-expanded={more === r.id} onClick={() => setMore(more === r.id ? undefined : r.id)}>…</button>
          {more === r.id && (
            <div className="lab-connect-more">
              <button role="menuitem" onClick={() => p.onEdit(r)}>Edit…</button>
              <button role="menuitem" onClick={() => window.confirm(`Delete ${r.name}'s card? It goes to the trash (restorable); readings and captures keep naming it.`) && p.onDelete(r)}>Delete</button>
            </div>
          )}
        </div>
      ))}
      <hr />
      <button role="menuitem" onClick={p.onDut} title="The board under test's serial port: its lines in the terminal, logged to its unit">DUT console (serial port)…</button>
      <label className="lab-sim" title="A simulated device, to try the Lab without hardware">
        <span className="muted">Try without hardware</span>
        <select value="" onChange={(e) => e.target.value && p.onSimulate(e.target.value)} aria-label="Start a simulated instrument">
          <option value="">Simulated device…</option>
          {p.simulatable.map((m) => <option key={m} value={m}>{m === "SUPPLY" ? "Supply (3 channels)" : m}</option>)}
          <option value="DUT">DUT console</option>
        </select>
      </label>
      <hr />
      <button role="menuitem" onClick={() => p.onEdit("new")}>＋ Add new device…</button>
    </div>
  );
}

// ---------- Device form ----------

type Form = { name: string; host: string; port: string; transport: LabInstrument["connection"]["transport"]; path: string; baud: string; kind: LabInstrument["kind"]; model: string; manufacturer: string; serial: string; access: "read-write" | "read-only"; asset: string; calibrationDate: string; calibrationDue: string; notes: string };

export function DeviceForm(p: { client: SessionClient; card?: DeviceRow; onDone(id?: string): void }) {
  const c0 = p.card;
  const [f, setF] = useState<Form>({
    name: c0?.name ?? "", host: c0?.connection.host ?? "", port: c0?.connection.port ? String(c0.connection.port) : "", transport: c0?.connection.transport ?? "tcp", path: c0?.connection.path ?? "", baud: c0?.connection.baud ? String(c0.connection.baud) : "",
    kind: c0?.kind ?? "other", model: c0?.model ?? "", manufacturer: c0?.manufacturer ?? "", serial: c0?.serial ?? "", access: c0?.access ?? "read-write", asset: c0?.asset ?? "", calibrationDate: c0?.calibrationDate ?? "", calibrationDue: c0?.calibrationDue ?? "", notes: c0?.notes ?? "",
  });
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const connection = (): LabInstrument["connection"] => ({ ...(c0?.connection ?? {}), transport: f.transport, ...(f.host ? { host: f.host } : {}), ...(f.port ? { port: Number(f.port) } : {}), ...(f.path ? { path: f.path } : {}), ...(f.transport === "serial" ? { baud: Number(f.baud || 9600) } : {}) });
  const reachable = f.transport === "manual" || (f.transport === "tcp" ? !!f.host : !!f.path);
  const identify = () =>
    p.client.call("lab.identify", { connection: connection() }).then(
      (r) => (setF({ ...f, manufacturer: r.manufacturer, model: r.model, serial: r.serial, name: f.name || `${r.model} ${r.serial}` }), toast(`${r.manufacturer} ${r.model}, serial ${r.serial}`)),
      (e: Error) => toast(e.message),
    );
  const save = () => {
    if (!f.name.trim()) return toast("A name, please");
    if (!reachable) return toast(f.transport === "tcp" ? "An IP address, please (or pick Manual)" : "The device path, please");
    const id = c0?.id ?? ((f.asset || f.serial || f.name).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+/, "").slice(0, 60) || "device");
    const opt = (k: keyof Form) => (f[k] ? { [k]: f[k] } : {});
    const { link: _l, status: _s, running: _r, ...keep } = c0 ?? ({} as DeviceRow);
    const card: LabInstrument = {
      ...(keep as LabInstrument), id, name: f.name.trim(), kind: f.kind, connection: connection(),
      ...opt("model"), ...opt("manufacturer"), ...opt("serial"), ...opt("asset"), ...opt("calibrationDate"), ...opt("calibrationDue"), ...opt("notes"),
      ...(f.access === "read-only" ? { access: "read-only" as const } : { access: "read-write" as const }),
    };
    for (const k of ["model", "manufacturer", "serial", "asset", "calibrationDate", "calibrationDue", "notes"] as const) if (!f[k]) delete card[k];
    p.client.call("lab.instrument.save", { card }).then(() => p.onDone(id), (e: Error) => toast(e.message));
  };
  return (
    <section className="lab-form" aria-label={c0 ? `Edit ${c0.name}` : "Add new device"}>
      <h4>{c0 ? `Edit ${c0.name}` : "Add new device"}</h4>
      <p className="muted small">Only a name and a way to reach it are needed.</p>
      <div className="lab-form-grid">
        <label>Name <input value={f.name} onChange={set("name")} aria-label="Name" /></label>
        <label>Connection
          <select value={f.transport} onChange={set("transport")} aria-label="Connection">
            <option value="tcp">LAN (SCPI socket)</option>
            <option value="usbtmc">USB-TMC (Linux)</option>
            <option value="serial">Serial</option>
            <option value="manual">Manual (type readings in)</option>
          </select>
        </label>
        {f.transport === "tcp" && <><label>IP address <input value={f.host} onChange={set("host")} placeholder="192.168.1.20" aria-label="IP address" /></label><label>Port <input className="short" value={f.port} onChange={set("port")} placeholder="5025" aria-label="Port" /></label></>}
        {(f.transport === "usbtmc" || f.transport === "serial") && <label>Device <input value={f.path} onChange={set("path")} placeholder={f.transport === "serial" ? "/dev/ttyUSB0" : "/dev/usbtmc0"} aria-label="Device path" /></label>}
        {f.transport === "serial" && <label>Baud <input className="short" value={f.baud} onChange={set("baud")} placeholder="9600" aria-label="Baud" /></label>}
        <label>Kind <select value={f.kind} onChange={set("kind")} aria-label="Kind">{["scope", "dmm", "supply", "generator", "analyzer", "load", "other"].map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>Model <input value={f.model} onChange={set("model")} aria-label="Model" /></label>
        <label>Serial number <input value={f.serial} onChange={set("serial")} aria-label="Serial number" /></label>
        <label title="Read only: Zhinü sends only queries, and may set up the data transfer for a capture or a live view (D0465)">Access
          <select value={f.access} onChange={set("access")} aria-label="Access">
            <option value="read-write">Read/write</option>
            <option value="read-only" title="Reads only; may set up the data transfer (which channel and format a capture sends back, D0465)">Read only</option>
          </select>
        </label>
        <label>Asset number <input value={f.asset} onChange={set("asset")} aria-label="Asset number" /></label>
        <label>Calibrated <input type="date" value={f.calibrationDate} onChange={set("calibrationDate")} aria-label="Calibration date" /></label>
        <label>Calibration due <input type="date" value={f.calibrationDue} onChange={set("calibrationDue")} aria-label="Calibration due date" /></label>
      </div>
      <label className="lab-notes">Notes <textarea value={f.notes} onChange={set("notes")} aria-label="Notes" /></label>
      <div className="row">
        <button className="primary" onClick={save}>Save</button>
        {f.transport !== "manual" && <button className="mini" onClick={identify} disabled={!reachable} title="Ask it who it is (*IDN?): fills in the model and serial">Identify</button>}
        <button className="mini" onClick={() => p.onDone()}>Cancel</button>
      </div>
    </section>
  );
}

// ---------- Filters ----------

/** Who wrote a line, as the writer filter says it: "AI" for any agent, else the person's handle. */
export const writerOf = (l: Pick<LabTermLine, "ai" | "by">) => (l.ai ? "AI" : l.by);

/** The filters row (M3 mark 3): All or one device (its colour tag); on the right, who wrote it. */
export function Filters(p: { lines: TermLine[]; rows: DeviceRow[]; consoles: LabConsoleInfo[]; device?: string | undefined; writer?: string | undefined; onDevice(d: string | undefined): void; onWriter(w: string | undefined): void }) {
  const nameOf = useNameOf(p.rows, p.consoles);
  const devices = [...new Set([...p.consoles.map(dutId), ...p.rows.filter((r) => r.link).map((r) => r.id), ...p.lines.map((l) => l.device)])];
  const writers = [...new Set(p.lines.map(writerOf).filter(Boolean))].sort((a, b) => (a === "AI" ? -1 : b === "AI" ? 1 : a.localeCompare(b)));
  return (
    <div className="lab-filters lab-row">
      <span className="lab-filter-group" role="group" aria-label="Show">
        <button className={`chip${!p.device ? " on" : ""}`} aria-pressed={!p.device} onClick={() => p.onDevice(undefined)}>All</button>
        {devices.map((d) => (
          <button key={d} className={`chip${p.device === d ? " on" : ""}`} aria-pressed={p.device === d} onClick={() => p.onDevice(p.device === d ? undefined : d)}>
            <span className="lab-badge" style={{ background: deviceColour(p.rows, d) }}>{nameOf(d)}</span>
          </button>
        ))}
      </span>
      <span className="lab-filter-group lab-writers" role="group" aria-label="Written by">
        {writers.map((w) => (
          <button key={w} className={`chip${p.writer === w ? " on" : ""}`} aria-pressed={p.writer === w} onClick={() => p.onWriter(p.writer === w ? undefined : w)} title={w === "AI" ? "Only what agents wrote" : `Only what ${w} wrote`}>{w}</button>
        ))}
      </span>
    </div>
  );
}

const useNameOf = (rows: DeviceRow[], consoles: LabConsoleInfo[]) => (id: string) => rows.find((r) => r.id === id)?.name ?? (id.startsWith("dut:") ? (() => { const c = consoles.find((x) => dutId(x) === id); return c ? dutName(c) : "DUT"; })() : id);

// ---------- Terminal ----------

export function Terminal(p: { lines: TermLine[]; rows: DeviceRow[]; consoles: LabConsoleInfo[]; device?: string | undefined; writer?: string | undefined }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => p.lines.filter((l) => (!p.device || l.device === p.device) && (!p.writer || writerOf(l) === p.writer)), [p.lines, p.device, p.writer]);
  // Stay at the bottom while the person is there.
  useEffect(() => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 60) el.scrollTop = el.scrollHeight;
  }, [shown.length]);
  const nameOf = useNameOf(p.rows, p.consoles);
  // Groups: a new one when the device or the writer changes.
  const groups: TermLine[][] = [];
  for (const l of shown) {
    const g = groups.at(-1);
    if (g && g[0]!.device === l.device && g[0]!.by === l.by) g.push(l);
    else groups.push([l]);
  }
  return (
    <div className="lab-term" aria-label="Terminal">
      <div className="lab-lines" ref={box} role="log" aria-label="Terminal lines">
        {!shown.length && <p className="muted small">{p.lines.length ? "Nothing here with these filters." : "Nothing sent or received yet. Connect a device, then type a command below; what you, your agent and Zhinü's drivers send shows here."}</p>}
        {groups.map((g) => (
          <div key={g[0]!.key} className="lab-group" data-device={g[0]!.device}>
            <div className="lab-group-head">
              <span className="lab-badge" style={{ background: deviceColour(p.rows, g[0]!.device) }}>{nameOf(g[0]!.device)}</span>
              <span className="lab-by">{g[0]!.by}</span>
              {g[0]!.ai && <span className="badge badge-unverified" aria-label="written by an AI">AI</span>}
            </div>
            {g.map((l) => (
              <div key={l.key} className={`lab-line ${l.dir}`} data-n={l.n}>
                <span className="lab-when">{l.at.slice(11, 23)}</span>
                <span className="lab-dir">{l.dir === "tx" ? "TX" : l.dir === "rx" ? "RX" : l.dir === "error" ? "ERR" : "··"}</span>
                <span className="lab-text">
                  {l.text}
                  {l.details?.length ? (
                    <button className="lab-more" aria-expanded={open.has(l.key)} aria-label={open.has(l.key) ? "Hide what was sent around it" : "Show what was sent around it"} onClick={() => setOpen((o) => { const x = new Set(o); if (x.has(l.key)) x.delete(l.key); else x.add(l.key); return x; })}>{open.has(l.key) ? "▾" : "▸"}</button>
                  ) : null}
                </span>
                {open.has(l.key) && l.details && (
                  <div className="lab-details" aria-label="Details">
                    {l.details.map((d, i) => <div key={i} className={`lab-line ${d.dir}`}><span className="lab-when">{d.at.slice(11, 23)}</span><span className="lab-dir">{d.dir.toUpperCase()}</span><span className="lab-text">{d.text}</span></div>)}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- Send row ----------

/** Why a line can't go to a DUT console now. */
const cantSendDut = (c: LabConsoleInfo | undefined) => (!c ? "No device: Connect one first" : !c.open ? `${dutName(c)}'s console is closed` : undefined);

/** Without a connection nothing is known to be connected: no green dot, on the bar or in the send pill. */
export const unlinked = (rows: DeviceRow[]): DeviceRow[] => rows.map((r) => (r.link ? { ...r, link: { ...r.link, state: "off" as const } } : r));

/**
 * The send row. `target` is the device lines go to: undefined until the first device shows (then it is chosen once,
 * in the pill for all to see), "" once the chosen one has left the bar. Then nothing is sent until the person picks
 * again: a line meant for the DUT never goes to a supply in its place (batch 26 G review).
 */
export function SendBox(p: { client: SessionClient; rows: DeviceRow[]; consoles: LabConsoleInfo[]; target?: string | undefined; onTarget(id: string): void }) {
  const [text, setText] = useState("");
  const [why, setWhy] = useState<string>();
  const onBar = p.rows.filter((r) => r.link);
  const ids = [...p.consoles.map(dutId), ...onBar.map((r) => r.id)];
  const idsKey = ids.join("\n");
  const { target, onTarget } = p;
  useEffect(() => {
    const now = idsKey ? idsKey.split("\n") : [];
    if (target === undefined && now[0]) onTarget(onBar[0]?.id ?? now[0]);
    else if (target && !now.includes(target)) onTarget("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, target]);
  const lost = target === "";
  const id = target && ids.includes(target) ? target : undefined;
  const con = p.consoles.find((c) => dutId(c) === id);
  const r = onBar.find((x) => x.id === id);
  const blocked = lost ? "The device you were sending to left the bar: pick one" : con ? cantSendDut(con) : cantSend(r);
  const send = () => {
    const t = text.trim();
    if (!t) return;
    const no = lost || !id ? (blocked ?? "Pick a device to send to") : con ? cantSendDut(con) : cantSend(r, t);
    if (no) return setWhy(no);
    setWhy(undefined);
    const call = con ? p.client.call("lab.console.send", { id: con.id, text: t }) : p.client.call("lab.terminal.send", { id: r!.id, text: t });
    call.then(() => setText(""), (e: Error) => setWhy(e.message));
  };
  return (
    <div className="lab-send lab-row" aria-label="Send">
      <span className={`chip lab-pill lab-send-pill${blocked ? " lab-cant" : ""}`} title={blocked ?? `Send to ${con ? dutName(con) : r?.name}`}>
        <i className={`lab-dot ${blocked ? "off" : "good"}`} aria-hidden />
        <select value={id ?? ""} onChange={(e) => (p.onTarget(e.target.value), setWhy(undefined))} aria-label="Send to">
          {(!ids.length || !id) && <option value="">{ids.length ? "pick a device…" : "no device"}</option>}
          {p.consoles.map((c) => <option key={dutId(c)} value={dutId(c)}>{dutName(c)}{c.open ? "" : " · closed"}</option>)}
          {onBar.map((x) => <option key={x.id} value={x.id}>{x.name}{x.access === "read-only" ? " · read only" : ""}{x.link?.state === "connecting" ? " · still connecting" : x.link?.state === "off" ? " · not connected" : ""}</option>)}
        </select>
        <span className="caret" aria-hidden>▾</span>
      </span>
      <input className="lab-input" value={text} onChange={(e) => (setText(e.target.value), setWhy(undefined))} onKeyDown={(e) => e.key === "Enter" && send()} placeholder={blocked ?? (con ? "Type a line, Enter to send" : "Type a command, Enter to send")} aria-label="Command" />
      <button className="primary" onClick={send} disabled={!text.trim()} aria-disabled={!!blocked} title={blocked}>Send</button>
      {why && <p className="error-text lab-why" role="alert">{why}</p>}
    </div>
  );
}
