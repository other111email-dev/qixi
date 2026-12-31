/**
 * Bench operations (D0116): identify, read, capture, with the instrument and
 * the unit under test recorded on every result. Captured data is written to
 * CSV (opens anywhere, and in Zhinü's waveform browser) with a sidecar node
 * saying which instrument took it, on which unit and nets, with what settings.
 * Readings go to the unit's log (or lab/readings.jsonl when there is no unit).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cutLine, type InstrumentSnapshot, type LabReading, looksDigital, type PlotData, siFormat, type TraceCut, unitSubject, waveFeatures } from "@zhinu/core";
import { UNITS_DIR, type Writer } from "@zhinu/kb";
import { writeNode } from "@zhinu/kb-host";
import { loadUnits, logUnitEvent } from "@zhinu/kb-zhinu";
import { DMM_FUNCTIONS, type DmmFunction, driverFor, DRIVERS, type Idn, type ScopeSettings, type Waveform } from "./drivers.ts";
import { channelCount, checkSupplyRequest, describeRequest, lineProtocol, type RailLimit, type SupplyChannelState, type SupplyCheck, type SupplyConfig, type SupplyDriver, type SupplyRequest } from "./supply.ts";
import { type InstrumentCard, instrumentSubject, LAB_DIR } from "./registry.ts";
import { parseIdn } from "./scpi.ts";
import { connect, type Framed, LinkLost, NoAnswer, type Transport } from "./transport.ts";
import { resolveUnitPath } from "@zhinu/kb-host";

/**
 * One action at a time per instrument (D0118): a status read, an approved
 * supply write and "all outputs off" must not interleave on one connection
 * (a serial port above all). Urgent actions (all off) go to the front of the
 * queue: they wait only for the action already running, never for queued ones.
 */
const locks = new Map<string, { busy: boolean; queue: { urgent: boolean; go: () => void }[] }>();
export async function lockInstrument(id: string, urgent = false): Promise<() => void> {
  const l = locks.get(id) ?? { busy: false, queue: [] };
  locks.set(id, l);
  if (l.busy) {
    await new Promise<void>((go) => {
      if (urgent) {
        const i = l.queue.findIndex((q) => !q.urgent);
        l.queue.splice(i < 0 ? l.queue.length : i, 0, { urgent, go });
      } else l.queue.push({ urgent, go });
    });
  }
  l.busy = true;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const next = l.queue.shift();
    if (next) next.go();
    else {
      l.busy = false;
      locks.delete(id);
    }
  };
}

/** One line of traffic to or from a device (Zhinü D0463), for the Lab console's ▸ details. */
export type TrafficTap = (device: string, dir: "tx" | "rx", text: string) => void;
let tap: TrafficTap | undefined;
/** Hear everything sent to and read from every device (the Lab console, D0463). One listener: the session's. */
export function onInstrumentTraffic(fn: TrafficTap | undefined) {
  tap = fn;
}

/** A transport that tells the tap what goes through it. Binary blocks are summarised by their length. */
function tapped(id: string, t: Transport): Transport {
  const say = (dir: "tx" | "rx", text: string) => {
    try {
      tap?.(id, dir, text);
    } catch {
      // a listener never breaks a bench action
    }
  };
  return {
    label: t.label,
    write: async (cmd) => (say("tx", cmd), t.write(cmd)),
    query: async (cmd) => {
      say("tx", cmd);
      const r = await t.query(cmd);
      say("rx", r);
      return r;
    },
    queryBlock: async (cmd) => {
      say("tx", cmd);
      const r = await t.queryBlock(cmd);
      say("rx", `<${r.length} bytes of binary data>`);
      return r;
    },
    queryMessage: async (cmd, sizeOf) => {
      say("tx", cmd);
      const r = await t.queryMessage(cmd, sizeOf);
      say("rx", `<${r.length} bytes of binary data>`);
      return r;
    },
    close: () => t.close(),
  };
}

/** Somebody switched a supply off, which ends whatever else is running on it. */
export class Stopped extends Error {}

/** The action running on an instrument, so that "off" can end it and use its connection. */
class Running {
  raw?: Framed;
  stopped?: Error;
  /** What this action was doing to a supply's channels when it was stopped, and whether they were then switched off. */
  cut?: { channels: number[]; off: boolean };
  /** Off commands on their way over this connection: it isn't closed before. */
  offs: Promise<unknown> = Promise.resolve();
  private reject!: (e: Error) => void;
  private readonly gone = new Promise<never>((_r, reject) => (this.reject = reject));
  constructor() {
    this.gone.catch(() => undefined);
  }
  stop(why: Error) {
    this.stopped ??= why;
    this.raw?.halt();
    this.reject(this.stopped);
  }
  /** The transport as the action sees it: once stopped, nothing more goes out and nothing is waited for. */
  guard(t: Transport): Transport {
    const on = <T>(op: () => Promise<T>): Promise<T> => (this.stopped ? Promise.reject(this.stopped) : Promise.race([op(), this.gone]));
    return {
      label: t.label,
      write: (cmd) => on(() => t.write(cmd)),
      query: (cmd) => on(() => t.query(cmd)),
      queryBlock: (cmd) => on(() => t.queryBlock(cmd)),
      queryMessage: (cmd, sizeOf) => on(() => t.queryMessage(cmd, sizeOf)),
      close: () => t.close(),
    };
  }
}
const running = new Map<string, Running>();

/** Off commands on their way, per card: they go one after the other, and no action starts among them. */
const offGate = new Map<string, Promise<unknown>>();
/** Becomes the action running on an instrument, once no off is on its way. The caller holds the lock. */
async function enter(id: string, run: Running) {
  while (offGate.has(id)) await offGate.get(id);
  running.set(id, run);
}

/** Connect, run, always close. Each bench action is its own short connection, so a crash never leaves an instrument locked. */
export async function withInstrument<T>(card: InstrumentCard, fn: (t: Transport, between: () => Promise<void>) => Promise<T>, opts: { urgent?: boolean; run?: Running } = {}): Promise<T> {
  let release = await lockInstrument(card.id, opts.urgent);
  const run = opts.run ?? new Running();
  /** Let the actions waiting for this instrument go first, then go on. */
  const between = async () => {
    if (!locks.get(card.id)?.queue.length) return;
    release();
    running.delete(card.id);
    release = await lockInstrument(card.id);
    await enter(card.id, run);
  };
  try {
    await enter(card.id, run);
    if (run.stopped) throw run.stopped;
    const raw = (run.raw = (await connect(card.connection)) as Framed);
    if (run.stopped) raw.halt();
    try {
      return await fn(run.guard(tap ? tapped(card.id, raw) : raw), between);
    } finally {
      await run.offs;
      await raw.close().catch(() => undefined);
    }
  } finally {
    if (running.get(card.id) === run) running.delete(card.id);
    release();
  }
}

export async function identify(t: Transport): Promise<Idn> {
  return knownMaker(parseIdn(await t.query("*IDN?")));
}

/** Some instruments don't say who made them (the DSO2C10 says "undefined"): then their driver does. */
export function knownMaker(idn: Idn): Idn {
  const maker = driverFor(idn).maker;
  return maker && (!idn.manufacturer || idn.manufacturer === "undefined") ? { ...idn, manufacturer: maker } : idn;
}

/** The card as it was when it measured: provenance for the measurement. */
export function snapshot(card: InstrumentCard, idn: Idn | undefined, via: string): InstrumentSnapshot {
  return {
    id: card.id, name: card.name,
    ...(idn?.model || card.model ? { model: idn?.model || card.model } : {}),
    ...(idn?.serial || card.serial ? { serial: idn?.serial || card.serial } : {}),
    ...(card.asset ? { asset: card.asset } : {}),
    ...(idn?.firmware || card.firmware ? { firmware: idn?.firmware || card.firmware } : {}),
    ...(card.calibrationDue ? { calibrationDue: card.calibrationDue } : {}),
    via,
  };
}

/** A saved serial that differs from what the device says is worth a warning: a different unit is on that address. */
export function serialMismatch(card: InstrumentCard, idn: Idn): string | undefined {
  if (!card.serial || !idn.serial || card.serial === idn.serial) return undefined;
  return `The card says serial ${card.serial}, but the instrument at ${card.connection.host ?? card.connection.path} says ${idn.serial}: a different instrument is there. Update the card, or check which one you meant.`;
}

export async function readDmm(card: InstrumentCard, fn: DmmFunction): Promise<{ value: number; unit: string; idn: Idn; driver: string }> {
  return withInstrument(card, async (t) => {
    const idn = await identify(t);
    const d = driverFor(idn, card.driver);
    if (!d.dmm) throw new Error(`${card.name}: the ${d.label} driver can't take a reading (it isn't a meter, or Zhinü has no driver for ${idn.model || "it"}; use the ad-hoc route)`);
    if (!d.dmm.functions.includes(fn)) throw new Error(`${card.name} can't measure ${DMM_FUNCTIONS[fn].label}`);
    return { ...(await d.dmm.measure(t, fn)), idn, driver: d.id };
  });
}

export async function scopeSettings(card: InstrumentCard): Promise<ScopeSettings> {
  return withInstrument(card, async (t) => {
    const d = driverFor(await identify(t), card.driver);
    if (!d.scope) throw new Error(`${card.name}: no scope driver for it`);
    const unread: string[] = [];
    const s = await d.scope.settings(t, unread);
    if (unread.length && !flatSettings(s).size) throw new Error(`${card.name} doesn't answer for its settings`);
    return s;
  });
}

/** One flat list of a scope's settings with their names for a person: "CH1 V/div" → 0.5. */
function flatSettings(s: ScopeSettings): Map<string, string | number | boolean> {
  const out = new Map<string, string | number | boolean>();
  const put = (k: string, v: string | number | boolean | undefined) => v !== undefined && out.set(k, v);
  put("s/div", s.timebase);
  for (const [ch, c] of Object.entries(s.channels ?? {})) {
    put(`CH${ch} on`, c.enabled);
    put(`CH${ch} coupling`, c.coupling);
    put(`CH${ch} probe factor`, c.probe);
    put(`CH${ch} V/div`, c.scale);
    put(`CH${ch} offset`, c.offset);
  }
  put("trigger channel", s.trigger?.source);
  put("trigger slope", s.trigger?.slope);
  put("trigger level", s.trigger?.level);
  return out;
}

/** What the scope made of a request: settings that aren't what was asked, and ones that changed without being asked. */
export function settingsReport(asked: ScopeSettings, before: ScopeSettings | undefined, after: ScopeSettings): string[] {
  const a = flatSettings(asked), b = before && flatSettings(before);
  const same = (x: unknown, y: unknown) => (typeof x === "number" && typeof y === "number" ? Math.abs(x - y) <= 1e-6 * Math.max(Math.abs(x), Math.abs(y)) : x === y);
  const out: string[] = [];
  for (const [k, now] of flatSettings(after)) {
    if (a.has(k)) {
      if (!same(a.get(k), now)) out.push(`${k} is ${now} (asked ${a.get(k)})`);
    } else if (b?.has(k) && !same(b.get(k), now)) out.push(`${k} went from ${b.get(k)} to ${now} with it`);
  }
  return out;
}

/** Change a scope's settings and read back what it made of them (it rounds to its own steps, and one setting can move another). */
export async function setupScope(card: InstrumentCard, s: ScopeSettings): Promise<{ settings?: ScopeSettings; report: string[] }> {
  return withInstrument(card, async (t) => {
    const d = driverFor(await identify(t), card.driver);
    if (!d.scope) throw new Error(`${card.name}: no scope driver for it`);
    /** What it answers for. Only a link that failed its check stops the setup: then no answer can be trusted. */
    const read = async (unread: string[]): Promise<ScopeSettings> => {
      try {
        return await d.scope!.settings(t, unread);
      } catch (e) {
        if (e instanceof LinkLost) throw e;
        unread.push(`its settings (${(e as Error).message})`);
        return {};
      }
    };
    const unread: string[] = [], unreadAfter: string[] = [];
    let before: ScopeSettings;
    try {
      before = await read(unread);
    } catch (e) {
      throw new Error(`Nothing changed: ${(e as Error).message}`);
    }
    await d.scope.setup(t, s);
    try {
      const settings = await read(unreadAfter);
      const missing = [...new Set([...unread, ...unreadAfter])];
      return { settings, report: [...settingsReport(s, before, settings), ...(missing.length ? [`no answer for ${missing.join(", ")}, so check that on the scope`] : [])] };
    } catch (e) {
      return { report: [`it couldn't be read back (${(e as Error).message}), so check it on the scope`] };
    }
  });
}

/** `settings: false`: only the traces (the live view asks many times a second). */
export async function captureScope(card: InstrumentCard, channels: number[], opts: { single?: boolean; settings?: boolean } = {}): Promise<{ waves: Waveform[]; settings: ScopeSettings; /** Settings the scope gave no answer for. */ unread: string[]; idn: Idn; driver: string }> {
  return withInstrument(card, async (t, between) => {
    const idn = await identify(t);
    const d = driverFor(idn, card.driver);
    if (!d.scope) throw new Error(`${card.name}: Zhinü has no scope driver for ${idn.model || "it"}; use the ad-hoc route`);
    const bad = channels.filter((c) => c < 1 || c > d.scope!.channels);
    if (bad.length) throw new Error(`${card.name} has channels 1–${d.scope.channels}`);
    if (opts.single) await d.scope.single(t);
    // The trace first: it doesn't need the settings, and one of them without an answer mustn't cost it.
    const waves = await d.scope.capture(t, channels, between);
    const unread: string[] = [];
    const settings = opts.settings === false ? {} : await d.scope.settings(t, unread).catch((e: Error) => (unread.push(`the settings (${e.message})`), {}));
    return { waves, settings, unread, idn, driver: d.id };
  });
}

export interface ChannelLabel {
  channel: number;
  /** The net probed (of the unit's design). */
  net?: string;
  label?: string;
}

const traceName = (w: Waveform, labels: ChannelLabel[]) => {
  const l = labels.find((x) => x.channel === w.channel);
  return `CH${w.channel}${l?.net ? ` ${l.net}` : l?.label ? ` ${l.label}` : ""}`;
};

/** Why a trace that was cut off can't be read off, for the person and the AI alike; undefined when it wasn't. */
export function clipWarning(w: Waveform): string | undefined {
  if (!w.clipped) return undefined;
  const { low, high } = w.clipped;
  const n = low + high;
  return `cut off at the ${low && high ? "top and the bottom" : high ? "top" : "bottom"} of the scope's range (${n} of ${w.y.length} points, left out here): the signal goes further, and the rest of the trace can be wrong too. Set more V/div or move the trace, then capture again`;
}

/** A signal smaller than this many codes of the converter is taken for noise (chosen; ±1 code of noise is 2 to 3 high). */
export const NOISE_CODES = 5;

export interface WaveMeasures {
  /** Nothing but noise: no levels, frequency or duty to speak of, `mean` is its value. */
  flat: boolean;
  /** The two levels of a two-level signal (the middle value of each); else the 1st and 99th percentile, as waveFeatures. */
  low: number;
  high: number;
  mean: number;
  /** Hz. Undefined without two rising edges. */
  frequency?: number;
  duty?: number;
}

/** Height, frequency and duty worked out from the samples (not asked of the scope). Undefined for a trace that was cut off. */
export function measureWave(w: Waveform): WaveMeasures | undefined {
  if (w.clipped || w.y.length < 2) return undefined;
  const t = w.y.map((_, i) => w.t0 + i * w.dt);
  const f = waveFeatures(t, w.y, w.step ? { minAmplitude: NOISE_CODES * w.step } : {});
  const flat = f.amplitude < (w.step ? NOISE_CODES * w.step : 0.05);
  const sorted = [...w.y].sort((a, b) => a - b);
  const at = (xs: number[], p: number) => xs[Math.round(p * (xs.length - 1))]!;
  let low = at(sorted, 0.01), high = at(sorted, 0.99);
  if (!flat && looksDigital(t, w.y)) {
    const mid = (low + high) / 2;
    low = at(sorted.filter((v) => v <= mid), 0.5);
    high = at(sorted.filter((v) => v > mid), 0.5);
  }
  return { flat, low, high, mean: f.dc_level, ...(f.frequency !== undefined ? { frequency: f.frequency } : {}), ...(f.present === "present" && f.duty !== undefined ? { duty: f.duty } : {}) };
}

/** One sentence per trace: "CH1: low 80 mV, high 5 V, 1 kHz, high 50 % of the time." or that it was cut off; then what was assumed. */
export function describeWaves(waves: Waveform[], labels: ChannelLabel[] = [], unread: string[] = []): string {
  const out = waves.map((w) => {
    const cut = clipWarning(w);
    const m = measureWave(w);
    if (cut || !m) return `${traceName(w, labels)}: ${cut ?? "no points"}.`;
    if (m.flat) return `${traceName(w, labels)}: flat at ${siFormat(m.mean, 3)}V.`;
    return `${traceName(w, labels)}: low ${siFormat(m.low, 3)}V, high ${siFormat(m.high, 3)}V${m.frequency !== undefined ? `, ${siFormat(m.frequency, 4)}Hz` : ""}${m.duty !== undefined ? `, high ${Math.round(m.duty * 100)} % of the time` : ""}.`;
  });
  const notes = [...new Set(waves.flatMap((w) => w.notes ?? []))];
  if (notes.length) out.push(`${notes.join("; ").replace(/^./, (c) => c.toUpperCase())}; that isn't checked yet.`);
  if (unread.length) out.push(`The scope gave no answer for: ${unread.join(", ")}.`);
  return out.join(" ");
}

const sidesOf = (s: Int8Array) => Array.from(s, (v) => (v > 0 ? "^" : v < 0 ? "_" : ".")).join("");

/** How to draw a trace that was cut off as the scope's own screen does (`sides` from thinWave, or of every point); undefined when it wasn't, or the driver doesn't say at which end. */
export function cutOf(w: Waveform, sides = w.cut && sidesOf(w.cut.sides)): TraceCut | undefined {
  if (!w.clipped || !w.cut || sides === undefined) return undefined;
  const { low, high } = w.cut;
  return { low: Number(low.toPrecision(5)), high: Number(high.toPrecision(5)), sides };
}

const cutAs = (w: Waveform) => { const cut = cutOf(w); return cut ? { cut } : {}; };

/** Waveforms as Plot tab data (each with its own time axis). */
export function wavesToPlot(waves: Waveform[], labels: ChannelLabel[], title: string): PlotData {
  const first = waves[0];
  const xs = (w: Waveform) => w.y.map((_, i) => w.t0 + i * w.dt);
  return {
    schemaVersion: 1,
    title,
    x: { name: "time", unit: "s", values: first ? xs(first) : [] },
    traces: waves.map((w, i) => ({ name: traceName(w, labels), unit: w.unit, y: w.y, ...(i > 0 ? { x: xs(w) } : {}), ...(w.clipped ? { warning: clipWarning(w)! } : {}), ...cutAs(w) })),
  };
}

function csv(waves: Waveform[], labels: ChannelLabel[]): string {
  const n = Math.max(0, ...waves.map((w) => w.y.length));
  const sameAxis = waves.every((w) => w.t0 === waves[0]!.t0 && w.dt === waves[0]!.dt && w.y.length === n);
  const warnings = waves.filter((w) => w.clipped).map((w) => `# warning: ${traceName(w, labels)} = ${clipWarning(w)}`);
  for (const w of waves) { const { cut } = cutAs(w); if (cut && w.y.length === n) warnings.push(cutLine(traceName(w, labels), cut)); }
  const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(7)).toString() : "");
  if (sameAxis) {
    const rows = [...warnings, `time (s),${waves.map((w) => `${traceName(w, labels)} (${w.unit})`).join(",")}`];
    for (let i = 0; i < n; i++) rows.push(`${fmt(waves[0]!.t0 + i * waves[0]!.dt)},${waves.map((w) => fmt(w.y[i]!)).join(",")}`);
    return rows.join("\n") + "\n";
  }
  // Different time axes: a time column per trace.
  const rows = [...warnings, waves.map((w) => `time CH${w.channel} (s),${traceName(w, labels)} (${w.unit})`).join(",")];
  for (let i = 0; i < n; i++) rows.push(waves.map((w) => (i < w.y.length ? `${fmt(w.t0 + i * w.dt)},${fmt(w.y[i]!)}` : ",")).join(","));
  return rows.join("\n") + "\n";
}

/** Captures of scopes people shared from their own desks (Qixi Q0116): the one folder of the lab's that everybody here may read. */
export const SHARED_CAPTURES = `${LAB_DIR}/captures/shared`;

export interface CaptureRecord {
  /** The CSV, relative to the knowledge base. */
  path: string;
  id: string;
  plot: PlotData;
  message: string;
}

/**
 * Write a capture: `units/<serial>/captures/<time>-<instrument>.csv` (or
 * `lab/captures/` without a unit) + its sidecar node, and a link on the unit's log.
 */
export async function writeCapture(root: string, c: { card: InstrumentCard; idn: Idn; driver: string; waves: Waveform[]; labels: ChannelLabel[]; settings?: ScopeSettings; unread?: string[]; serial?: string; designKey?: string; note?: string; supplies?: InstrumentSnapshot["supplies"]; /** From a scope on somebody's own desk (Qixi Q0116): the folder to keep it in, about no card of the bench's. */ shared?: string }, writer: Writer, at = new Date()): Promise<CaptureRecord> {
  const stamp = at.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  // A unit's captures go in its folder, with its cell (Qixi Q0008).
  const dir = c.shared ?? (c.serial ? resolveUnitPath(root, `${UNITS_DIR}/${c.serial}/captures`) : `${LAB_DIR}/captures`);
  const path = `${dir}/${stamp}-${c.card.id}.csv`;
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), csv(c.waves, c.labels));
  const id = `capture-${stamp}-${c.card.id}`;
  const about: Record<string, unknown>[] = c.shared ? [] : [{ instrument: c.card.id }];
  if (c.serial) about.push({ unit: c.serial });
  for (const l of c.labels) if (l.net && c.designKey) about.push({ net: `${c.designKey}/${l.net}`, alias: l.net });
  const title = `${c.card.name} capture${c.serial ? ` on ${c.serial}` : ""}${c.labels.some((l) => l.net) ? ` (${c.labels.filter((l) => l.net).map((l) => l.net).join(", ")})` : ""}`;
  const node = {
    id, kind: "capture", title, at: at.toISOString(), about,
    instrument: { ...snapshot(c.card, c.idn, `driver ${c.driver}`), ...(c.supplies?.length ? { supplies: c.supplies } : {}) },
    channels: c.waves.map((w) => ({ channel: w.channel, samples: w.y.length, dt: w.dt, t0: w.t0, ...(w.step ? { step: w.step } : {}), ...(w.clipped ? { clipped: w.clipped } : {}), ...(w.notes?.length ? { notes: w.notes } : {}), ...(c.labels.find((l) => l.channel === w.channel)?.net ? { net: c.labels.find((l) => l.channel === w.channel)!.net } : {}) })),
    ...(c.settings ? { settings: c.settings } : {}),
    ...(c.unread?.length ? { settingsUnread: c.unread } : {}),
    ...(c.note ? { note: c.note } : {}),
  };
  const r = await writeNode(root, { path: `${path}.json`, node }, writer);
  if (!r.written) throw new Error(r.message);
  if (c.serial) await logUnitEvent(root, c.serial, { kind: "link", rel: "capture", to: path, text: title }, writer, at.toISOString());
  return { path, id, plot: wavesToPlot(c.waves, c.labels, title), message: r.message };
}

/** Write a reading: on the unit's log, or in lab/readings.jsonl when there is no unit. */
export async function writeReading(root: string, r: { serial?: string; target: string; value: number; unit: string; quantity?: string; instrument?: InstrumentSnapshot; text?: string }, writer: Writer, at = new Date().toISOString()): Promise<string> {
  const ev = { kind: "reading" as const, target: r.target, value: r.value, unit: r.unit, ...(r.quantity ? { quantity: r.quantity } : {}), ...(r.instrument ? { instrument: r.instrument } : {}), ...(r.text ? { text: r.text } : {}) };
  if (r.serial) {
    const w = await logUnitEvent(root, r.serial, ev, writer, at);
    if (!w.written) throw new Error(w.message);
    return w.message;
  }
  const id = `reading-${at.replace(/[:.]/g, "-")}`;
  const about: Record<string, unknown>[] = r.instrument ? [{ instrument: r.instrument.id }] : [];
  const w = await writeNode(root, { path: `${LAB_DIR}/readings.jsonl`, node: { id, title: `${r.target} = ${r.value} ${r.unit}`, at, about, ...ev } }, writer);
  if (!w.written) throw new Error(w.message);
  return w.message;
}

const instrumentLabel = (i?: InstrumentSnapshot) => (i ? [i.name ?? i.model ?? i.id, i.serial && `SN ${i.serial}`].filter(Boolean).join(" ") : undefined);

/**
 * Every recorded reading, newest first (the table viewer's lab readings source, D0141): units' logs and
 * lab/readings.jsonl. Read-only; `serial` limits it to one unit.
 */
export function loadReadings(root: string, opts: { serial?: string; limit?: number } = {}): LabReading[] {
  const out: LabReading[] = [];
  for (const [serial, evs] of loadUnits(root).logs) {
    if (opts.serial && serial !== opts.serial) continue;
    for (const e of evs) {
      if (e.kind !== "reading") continue;
      const inst = instrumentLabel(e.instrument);
      out.push({ id: e.id, at: e.at, by: e.model ? `${e.model} (for ${e.by})` : e.by, serial, target: e.target, value: e.value, unit: e.unit, ...(e.quantity ? { quantity: e.quantity } : {}), ...(inst ? { instrument: inst } : {}), ...(e.text ? { text: e.text } : {}) });
    }
  }
  const file = join(root, LAB_DIR, "readings.jsonl");
  if (!opts.serial && existsSync(file)) {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line) as Record<string, unknown>;
        if (r["kind"] !== "reading" || typeof r["value"] !== "number") continue;
        const prov = (r["provenance"] ?? {}) as Record<string, unknown>;
        const inst = instrumentLabel(r["instrument"] as InstrumentSnapshot | undefined);
        out.push({
          id: String(r["id"] ?? ""), at: String(r["at"] ?? prov["date"] ?? ""), by: String(prov["on_behalf_of"] ?? prov["by"] ?? ""), target: String(r["target"] ?? ""), value: r["value"], unit: String(r["unit"] ?? ""),
          ...(typeof r["quantity"] === "string" ? { quantity: r["quantity"] } : {}), ...(inst ? { instrument: inst } : {}), ...(typeof r["text"] === "string" ? { text: r["text"] } : {}),
        });
      } catch {
        // a broken line is reported by `zhinu kb check`
      }
    }
  }
  out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return opts.limit ? out.slice(0, opts.limit) : out;
}

// ---------------------------------------------------------------------------
// Supplies (D0118)

export interface SupplyHandle {
  t: Transport;
  d: SupplyDriver;
  driver: string;
  cfg: SupplyConfig;
  channels: number;
  ratings: { maxVolts: number; maxCurrent: number }[];
  /** One output switch for every channel. */
  global: boolean;
  idn?: Idn;
}

/** A rail's limits for a channel: one rail (the channel asked for), or a lookup per channel (needed when the output switch is global). */
export type RailSource = RailLimit | ((channel: number) => RailLimit | undefined) | undefined;
const railOf = (r: RailSource, ch: number, asked: number) => (typeof r === "function" ? r(ch) : ch === asked ? r : undefined);

/** Connect to a supply and pick its driver (the line-protocol driver is set on the card and skips *IDN?). */
export async function withSupply<T>(card: InstrumentCard, fn: (h: SupplyHandle) => Promise<T>, opts: { urgent?: boolean } = {}): Promise<T> {
  return withInstrument(card, async (t) => fn(await supplyOn(card, t)), opts);
}

/** The supply's handle, by what it answers. */
async function supplyOn(card: InstrumentCard, t: Transport): Promise<SupplyHandle> {
  const h = supplyBy(card, t, card.driver === "line-supply" ? undefined : await identify(t));
  if (h.idn) seen.set(seenKey(card), h.idn);
  return h;
}

/** The names supplies gave, so that "off" knows the commands of one whose card doesn't say what it is. */
const seen = new Map<string, Idn>();
const seenKey = (card: InstrumentCard) => JSON.stringify([card.id, card.connection]);
class NoDriver extends Error {}

function supplyBy(card: InstrumentCard, t: Transport, idn: Idn | undefined): SupplyHandle {
  const drv = idn ? driverFor(idn, card.driver) : DRIVERS.find((x) => x.id === card.driver);
  if (!drv?.supply) throw new NoDriver(`${card.name}: no supply driver for ${idn?.model || "it"} (set the card's driver to scpi-supply, rigol-dp800, siglent-spd or line-supply)`);
  const cfg: SupplyConfig = card.supply ?? {};
  const ratings = drv.supply.ratings(cfg, idn);
  const channels = cfg.channels ?? ratings.length;
  while (ratings.length < channels) ratings.push(ratings.at(-1) ?? { maxVolts: 60, maxCurrent: 10 });
  return { t, d: drv.supply, driver: drv.id, cfg, channels, ratings, global: drv.supply.globalOutput(cfg, idn), ...(idn ? { idn } : {}) };
}

export async function supplyRead(card: InstrumentCard, only?: number[]): Promise<{ channels: SupplyChannelState[]; driver: string; ratings: { maxVolts: number; maxCurrent: number }[]; idn?: Idn }> {
  return withSupply(card, async (h) => {
    const out: SupplyChannelState[] = [];
    for (let ch = 1; ch <= h.channels; ch++) if (!only || only.includes(ch)) out.push(await h.d.read(h.t, ch, h.cfg));
    return { channels: out, driver: h.driver, ratings: h.ratings, ...(h.idn ? { idn: h.idn } : {}) };
  });
}

export interface SupplyPlan {
  check: SupplyCheck;
  now: SupplyChannelState;
  /** For the person approving: channel, volts, limit, output, and what it is now. */
  summary: string;
}

const plan = async (h: SupplyHandle, card: InstrumentCard, req: SupplyRequest, rail?: RailSource): Promise<SupplyPlan> => {
  if (req.channel < 1 || req.channel > h.channels) throw new Error(`${card.name} has channels 1–${h.channels}`);
  const now = await h.d.read(h.t, req.channel, h.cfg);
  const lim = card.supply?.limits?.[String(req.channel)];
  const r = railOf(rail, req.channel, req.channel);
  const check = checkSupplyRequest(req, { rating: h.ratings[req.channel - 1], ...(lim ? { card: lim } : {}), ...(r ? { rail: r } : {}), now, channels: h.channels });
  if ((req.ovp !== undefined && !h.d.protection.ovp) || (req.ocp !== undefined && !h.d.protection.ocp)) {
    check.ok = false;
    check.problems.push(`${card.name} (${h.driver}) has no ${req.ovp !== undefined && !h.d.protection.ovp ? "OVP" : "OCP"} command`);
  }
  // One switch for every channel: switching on powers them all, so each must pass at its present setting.
  if (req.output === true && h.global) {
    for (let ch = 1; ch <= h.channels; ch++) {
      if (ch === req.channel) continue;
      const other = await h.d.read(h.t, ch, h.cfg);
      const l = card.supply?.limits?.[String(ch)];
      const rr = railOf(rail, ch, req.channel);
      const c = checkSupplyRequest({ channel: ch, output: true }, { rating: h.ratings[ch - 1], ...(l ? { card: l } : {}), ...(rr ? { rail: rr } : {}), now: other, channels: h.channels });
      if (!c.ok) {
        check.ok = false;
        check.problems.push(`this supply's output switch is global, so CH${ch} goes on too: ${c.problems.join("; ")}`);
      }
    }
    check.limits.from.push("global output: every channel checked");
  }
  const summary = describeRequest(card.name, req, check, now, lim?.rail ?? r?.rail ?? lim?.label) + (req.output === true && h.global ? ". NOTE: the output switch is global, every channel goes on" : "");
  return { check, now, summary };
};

/** Check a write without sending anything (what an approval shows). */
export async function planSupply(card: InstrumentCard, req: SupplyRequest, rail?: RailSource): Promise<SupplyPlan> {
  return withSupply(card, (h) => plan(h, card, req, rail));
}

/** Setpoints read back within this of what was asked count as set (the supply's resolution). */
const close = (got: number, want: number) => Number.isFinite(got) && Math.abs(got - want) <= Math.max(2e-3, Math.abs(want) * 5e-3);

const OFF_SEND_MS = 6_000, OFF_TELL_MS = 12_000;
/** How often a supply was switched off from here: what was asked for before that isn't done after it. */
const offs = new Map<string, number>();
const errorText = (e: unknown) => (e as Error).message;
const within = <T>(p: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_r, reject) => (timer = setTimeout(() => reject(new Error(`not done within ${ms / 1000} s`, { cause: "slow" })), ms)))]).finally(() => clearTimeout(timer));
};
const channelsOf = (h: SupplyHandle) => Array.from({ length: h.channels }, (_, i) => i + 1);

/**
 * The one way an output is switched off: the commands alone, each channel for itself, before any queue, name or check.
 * They go over the connection of the action running on the supply (`cutIn` has stopped it, unless it is the caller's
 * own); where that fails, over connections of their own, for some seconds. They wait only for another off, whose channel
 * select they would mix with, and no action starts before they are through. Returns the channels they didn't reach, with why.
 */
function sendOff(card: InstrumentCard, h: SupplyHandle, channels: number[]): Promise<Map<number, string>> {
  const mine: Promise<Map<number, string>> = (offGate.get(card.id) ?? Promise.resolve()).then(() => sendOffNow(card, h, channels));
  const gate = mine.catch(() => undefined).then(() => {
    if (offGate.get(card.id) === gate) offGate.delete(card.id);
  });
  offGate.set(card.id, gate);
  return mine;
}
/** Stop what is running on a supply, and what was asked of it before now. */
function cutIn(card: InstrumentCard, what: string): Running | undefined {
  offs.set(card.id, (offs.get(card.id) ?? 0) + 1);
  const run = running.get(card.id);
  run?.stop(new Stopped(`${card.name}: stopped part-way, because ${what} switched off meanwhile`));
  return run;
}
async function sendOffNow(card: InstrumentCard, h: SupplyHandle, channels: number[]): Promise<Map<number, string>> {
  const run = running.get(card.id);
  const gap = h.driver === "line-supply" ? (lineProtocol(h.cfg).gapMs ?? 0) : 0;
  const left = new Map(channels.map((ch) => [ch, "not sent"]));
  const over = async (t: Framed) => {
    const out: number[] = [];
    const sent = new Set<string>();
    for (const ch of [...left.keys()]) {
      try {
        const lines = h.d.off(h.cfg, ch);
        if (!sent.has(lines.join())) {
          for (const line of lines) {
            // A protocol without line ends would run it together with the command before.
            if (gap) await new Promise((r) => setTimeout(r, gap));
            tap?.(card.id, "tx", line);
            await within(t.now(line), 6000);
          }
        }
        sent.add(lines.join());
        out.push(ch);
      } catch (e) {
        left.set(ch, errorText(e));
        // This connection hangs: the rest go over another.
        if ((e as Error).cause === "slow") break;
      }
    }
    if (gap) await new Promise((r) => setTimeout(r, gap));
    if (!out.length) return;
    try {
      await t.settled();
      for (const ch of out) left.delete(ch);
    } catch (e) {
      for (const ch of out) left.set(ch, errorText(e));
    }
  };
  if (run?.raw) await (run.offs = over(run.raw));
  const until = Date.now() + OFF_SEND_MS;
  while (left.size && Date.now() < until) {
    const opening = connect(card.connection) as Promise<Framed>;
    try {
      const t = await within(opening, until - Date.now());
      await over(t);
      await within(t.close(), 1000).catch(() => undefined);
    } catch (e) {
      opening.then((t) => t.close()).catch(() => undefined);
      for (const ch of left.keys()) left.set(ch, errorText(e));
    }
    if (left.size) await new Promise((r) => setTimeout(r, 200));
  }
  return left;
}

/**
 * Off, for one channel or all: sent first (by the driver the card names, or the name the supply gave before), then read
 * back; what is still on is sent off once more. What can't be confirmed throws, with what is known.
 */
async function switchOff(card: InstrumentCard, only?: number): Promise<{ h: SupplyHandle; channels: SupplyChannelState[]; /** What the person should know besides. */ note?: string }> {
  let known: SupplyHandle | undefined;
  try {
    known = supplyBy(card, undefined as unknown as Transport, card.driver === "line-supply" ? undefined : (seen.get(seenKey(card)) ?? { manufacturer: card.manufacturer ?? "", model: card.model ?? "", serial: "", firmware: "" }));
  } catch {
    // no driver to go by: it has to be asked first
  }
  // A supply would take a select it doesn't know for an error, and "off" for the channel selected before.
  const count = known && channelCount(known.cfg, known.idn);
  if (only && count && only > count) throw new Error(`${card.name} has channels 1–${count}, so nothing was sent for CH${only}`);
  const from = Date.now(), until = from + OFF_TELL_MS;
  const first = known ? (only ? [only] : channelsOf(known)) : [];
  const cut = cutIn(card, only ? `CH${only} was` : "all outputs were");
  let left = known ? await sendOff(card, known, first) : new Map<number, string>();
  const took = Date.now() - from;
  const late = known && took > 1500 ? `"Off" went out only after ${(took / 1000).toFixed(1)} s${card.connection.transport === "usbtmc" ? " (over USB it waits, up to 5 s, behind a question the supply doesn't answer)" : ""}.` : undefined;
  let sent = !!known;
  const at = card.connection.host ? `${card.connection.host}:${card.connection.port ?? 5025}` : (card.connection.path ?? "its address");
  const byHand = (why: string) => {
    const missed = [...left].map(([ch, w]) => `CH${ch} (${w})`);
    if (!sent) return new Error(`${card.name}: "off" was NOT sent, because Qixi doesn't know this supply's commands (${why}). Switch it off by hand`);
    if (missed.length) return new Error(`${card.name}: "off" did NOT reach ${missed.join(", ")}. Switch it off by hand`);
    if (late) why += `. ${late.slice(0, -1)}`;
    return new Error(`${card.name}: "off" was sent to whatever is at ${at}, but the supply doesn't confirm it (${why}): check it, and switch it off by hand`);
  };
  let run = new Running();
  const check = () => withInstrument(card, async (t) => {
    const h = await supplyOn(card, t);
    if (only && only > h.channels) throw new NoDriver(`${card.name} has channels 1–${h.channels}`);
    // An action that was stopped with its channel on has switched that off too: seen to here as well.
    const want = only ? [only, ...(cut?.cut?.off ? cut.cut.channels.filter((c) => c !== only) : [])] : channelsOf(h);
    const todo = known?.driver === h.driver ? want.filter((c) => !first.includes(c) || left.has(c)) : want;
    if (todo.length) {
      left = await sendOff(card, h, todo);
      sent = true;
    }
    const read = async (chs: number[]) => {
      const out: SupplyChannelState[] = [];
      for (const ch of chs) out.push(await h.d.read(t, ch, h.cfg));
      return out;
    };
    let channels = await read(want);
    const on = channels.filter((c) => c.output && c.outputKnown !== false).map((c) => c.channel);
    if (on.length) {
      left = await sendOff(card, h, on);
      channels = await read(want);
    }
    return { h, channels };
  }, { urgent: true, run });
  let r: Awaited<ReturnType<typeof check>>;
  for (;;) {
    try {
      r = await within(check(), Math.max(1000, until - Date.now()));
      break;
    } catch (e) {
      run.stop(e as Error);
      // Stopped: another off came in between. A refused or dropped connection may be the one before, not yet let go; an instrument that doesn't answer won't soon.
      const again = !(e instanceof NoAnswer || e instanceof LinkLost || e instanceof NoDriver) && Date.now() < until - 1000;
      if (!again) throw byHand(errorText(e));
      await new Promise((ok) => setTimeout(ok, 300));
      run = new Running();
    }
  }
  const stillOn = r.channels.filter((c) => c.output && c.outputKnown !== false).map((c) => c.channel);
  if (stillOn.length) throw new Error(`${card.name}: CH${stillOn.join(", CH")} still on after "${only ? "off" : "all off"}": switch it off by hand`);
  const others = cut?.cut?.channels.filter((c) => only && c !== only).map((c) => `CH${c}`).join(", ");
  const notes = [others && `A setting of ${others} was going on: it was stopped part-way${cut!.cut!.off ? `, and ${others} was switched off too` : ""}.`, late].filter(Boolean).join(" ");
  return { ...r, ...(notes ? { note: notes } : {}) };
}

/**
 * Check and apply a write: limits first (refused = nothing sent); current
 * limit before voltage; then the setpoints are read back (and the error
 * queue, where there is one) and compared with the request BEFORE the output
 * goes on, so a dropped command can't switch on at an old setting. If
 * anything fails once an output may be on, the output is switched off again.
 * Switching off alone passes no limits and waits for nothing but another off (`sendOff`).
 */
export async function applySupply(card: InstrumentCard, req: SupplyRequest, rail?: RailSource): Promise<SupplyPlan & { after: SupplyChannelState; /** Other channels an off also saw to. */ also?: SupplyChannelState[]; note?: string; driver: string; idn?: Idn }> {
  if (req.output === false && req.volts === undefined && req.currentLimit === undefined && req.ovp === undefined && req.ocp === undefined) {
    if (!Number.isInteger(req.channel) || req.channel < 1) throw new Error(`channel ${req.channel} doesn't exist`);
    const { h, channels, note } = await switchOff(card, req.channel);
    const after = channels[0]!;
    const check = checkSupplyRequest(req, { now: after, channels: h.channels });
    return { check, now: after, summary: describeRequest(card.name, req, check, undefined, card.supply?.limits?.[String(req.channel)]?.rail), after, ...(channels.length > 1 ? { also: channels.slice(1) } : {}), ...(note ? { note } : {}), driver: h.driver, ...(h.idn ? { idn: h.idn } : {}) };
  }
  const asked = offs.get(card.id);
  return withSupply(card, async (h) => {
    if (offs.get(card.id) !== asked) throw new Error(`Refused, nothing sent: ${card.name} was switched off after this was asked for. Ask again if it is still wanted`);
    const p = await plan(h, card, req, rail);
    if (!p.check.ok) throw new Error(`Refused, nothing sent: ${p.check.problems.join("; ")}`);
    const mayBeOn = req.output === true || (req.output === undefined && p.now.output);
    const offAgain = async (why: unknown) => {
      const which = h.global ? channelsOf(h) : [req.channel];
      const me = running.get(card.id);
      if (why instanceof Stopped && me) me.cut = { channels: which, off: mayBeOn };
      if (mayBeOn) {
        const read = () => within(h.d.read(h.t, req.channel, h.cfg), OFF_TELL_MS).catch(() => undefined);
        let left = await sendOff(card, h, which);
        // Its connection is given up; whoever switched off reads this channel back too.
        if (why instanceof Stopped && !left.size) throw new Stopped(`${errorText(why)}. "Off" was sent to ${which.map((c) => `CH${c}`).join(", ")} too, because this setting wasn't finished: check it before going on`);
        let now = await read();
        if (now?.output && now.outputKnown !== false) {
          left = await sendOff(card, h, which);
          now = await read();
        }
        if (left.size) throw new Error(`${errorText(why)}. Switching CH${req.channel} off again FAILED (${[...left.values()].join("; ")}): switch it off by hand`);
        // Off was sent; whether it is off is known only from the supply.
        if (now?.output && now.outputKnown !== false) throw new Error(`${errorText(why)}. CH${req.channel} is still on after switching it off: switch it off by hand`);
        if (!now || now.outputKnown === false) throw new Error(`${errorText(why)}. "Off" was sent to CH${req.channel}, but the supply doesn't say whether it is off: check it, and switch it off by hand`);
        throw new Error(`${(why as Error).message}. CH${req.channel} was switched off.`);
      }
      throw why;
    };
    try {
      const setting = req.volts !== undefined || req.currentLimit !== undefined || req.ovp !== undefined || req.ocp !== undefined;
      if (setting) {
        // Start from an empty error queue, so an old error isn't blamed on this setting.
        if (h.d.error) await h.t.write("*CLS");
        await h.d.set(h.t, req.channel, { ...(req.volts !== undefined ? { volts: req.volts } : {}), ...(req.currentLimit !== undefined ? { currentLimit: req.currentLimit } : {}), ...(req.ovp !== undefined ? { ovp: req.ovp } : {}), ...(req.ocp !== undefined ? { ocp: req.ocp } : {}) }, h.cfg);
        const err = await h.d.error?.(h.t);
        if (err) throw new Error(`${card.name} reported an error after the setting: ${err}`);
        const back = await h.d.read(h.t, req.channel, h.cfg);
        const bad: string[] = [];
        if (req.volts !== undefined && !close(back.volts, req.volts)) bad.push(`volts read back ${back.volts} (asked ${req.volts})`);
        if (req.currentLimit !== undefined && !close(back.currentLimit, req.currentLimit)) bad.push(`current limit read back ${back.currentLimit} (asked ${req.currentLimit})`);
        if (bad.length) throw new Error(`${card.name} CH${req.channel} didn't take the setting: ${bad.join(", ")}${Number.isNaN(back.volts) || Number.isNaN(back.currentLimit) ? " (the card has no setpoint query, so it can't be checked: add getVolts/getCurrent)" : ""}`);
      } else if (req.output === true) {
        // Switching on at the present setting: it must be readable (checked against the limits in plan()).
        if (!Number.isFinite(p.now.volts) || !Number.isFinite(p.now.currentLimit)) throw new Error(`${card.name} CH${req.channel}: can't read the present setting back, so it isn't switched on`);
      }
      if (req.output !== undefined) await h.d.output(h.t, req.channel, req.output, h.cfg);
      // Give the output a moment to settle before reading back.
      if (req.output) await new Promise((r) => setTimeout(r, 50));
      const after = await h.d.read(h.t, req.channel, h.cfg);
      if (req.output !== undefined && after.outputKnown !== false && after.output !== req.output) throw new Error(`${card.name} CH${req.channel} reads output ${after.output ? "on" : "off"} after switching it ${req.output ? "on" : "off"}`);
      return { ...p, after, driver: h.driver, ...(h.idn ? { idn: h.idn } : {}) };
    } catch (e) {
      if (req.output === false) throw e;
      return offAgain(e);
    }
  });
}

/**
 * Every output off, then read back. Never refused by limits (it only makes
 * things safer, also at whatever else may be at that address); waits only for
 * another off, and ends the action running on the supply.
 * `confirmed` is false when the supply can't report its outputs (a line
 * protocol without a status query): then a person checks by hand.
 */
export async function supplyAllOff(card: InstrumentCard): Promise<{ channels: SupplyChannelState[]; confirmed: boolean; stillOn: number[] }> {
  const { channels } = await switchOff(card);
  return { channels, confirmed: channels.every((c) => c.outputKnown !== false), stillOn: [] };
}

export { unitSubject, instrumentSubject };
