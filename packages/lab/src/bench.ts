/**
 * Bench operations (D0116): identify, read, capture, with the instrument and
 * the unit under test recorded on every result. Captured data is written to
 * CSV (opens anywhere, and in Zhinü's waveform browser) with a sidecar node
 * saying which instrument took it, on which unit and nets, with what settings.
 * Readings go to the unit's log (or lab/readings.jsonl when there is no unit).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type InstrumentSnapshot, type LabReading, type PlotData, unitSubject } from "@zhinu/core";
import { UNITS_DIR, type Writer } from "@zhinu/kb";
import { writeNode } from "@zhinu/kb-host";
import { loadUnits, logUnitEvent } from "@zhinu/kb-zhinu";
import { DMM_FUNCTIONS, type DmmFunction, driverFor, DRIVERS, type Idn, type ScopeSettings, type Waveform } from "./drivers.ts";
import { checkSupplyRequest, describeRequest, type RailLimit, type SupplyChannelState, type SupplyCheck, type SupplyConfig, type SupplyDriver, type SupplyRequest } from "./supply.ts";
import { type InstrumentCard, instrumentSubject, LAB_DIR } from "./registry.ts";
import { parseIdn } from "./scpi.ts";
import { connect, type Transport } from "./transport.ts";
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
    close: () => t.close(),
  };
}

/** Connect, run, always close. Each bench action is its own short connection, so a crash never leaves an instrument locked. */
export async function withInstrument<T>(card: InstrumentCard, fn: (t: Transport) => Promise<T>, opts: { urgent?: boolean } = {}): Promise<T> {
  const release = await lockInstrument(card.id, opts.urgent);
  try {
    const raw = await connect(card.connection);
    const t = tap ? tapped(card.id, raw) : raw;
    try {
      return await fn(t);
    } finally {
      await t.close().catch(() => undefined);
    }
  } finally {
    release();
  }
}

export async function identify(t: Transport): Promise<Idn> {
  return parseIdn(await t.query("*IDN?"));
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
    return d.scope.settings(t);
  });
}

export async function setupScope(card: InstrumentCard, s: ScopeSettings): Promise<void> {
  await withInstrument(card, async (t) => {
    const d = driverFor(await identify(t), card.driver);
    if (!d.scope) throw new Error(`${card.name}: no scope driver for it`);
    await d.scope.setup(t, s);
  });
}

export async function captureScope(card: InstrumentCard, channels: number[], opts: { single?: boolean } = {}): Promise<{ waves: Waveform[]; settings: ScopeSettings; idn: Idn; driver: string }> {
  return withInstrument(card, async (t) => {
    const idn = await identify(t);
    const d = driverFor(idn, card.driver);
    if (!d.scope) throw new Error(`${card.name}: Zhinü has no scope driver for ${idn.model || "it"}; use the ad-hoc route`);
    const bad = channels.filter((c) => c < 1 || c > d.scope!.channels);
    if (bad.length) throw new Error(`${card.name} has channels 1–${d.scope.channels}`);
    if (opts.single) await d.scope.single(t);
    const settings = await d.scope.settings(t);
    return { waves: await d.scope.capture(t, channels), settings, idn, driver: d.id };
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

/** Waveforms as Plot tab data (each with its own time axis). */
export function wavesToPlot(waves: Waveform[], labels: ChannelLabel[], title: string): PlotData {
  const first = waves[0];
  const xs = (w: Waveform) => w.y.map((_, i) => w.t0 + i * w.dt);
  return {
    schemaVersion: 1,
    title,
    x: { name: "time", unit: "s", values: first ? xs(first) : [] },
    traces: waves.map((w, i) => ({ name: traceName(w, labels), unit: w.unit, y: w.y, ...(i > 0 ? { x: xs(w) } : {}) })),
  };
}

function csv(waves: Waveform[], labels: ChannelLabel[]): string {
  const n = Math.max(0, ...waves.map((w) => w.y.length));
  const sameAxis = waves.every((w) => w.t0 === waves[0]!.t0 && w.dt === waves[0]!.dt && w.y.length === n);
  const fmt = (v: number) => (Number.isFinite(v) ? Number(v.toPrecision(7)).toString() : "");
  if (sameAxis) {
    const rows = [`time (s),${waves.map((w) => `${traceName(w, labels)} (${w.unit})`).join(",")}`];
    for (let i = 0; i < n; i++) rows.push(`${fmt(waves[0]!.t0 + i * waves[0]!.dt)},${waves.map((w) => fmt(w.y[i]!)).join(",")}`);
    return rows.join("\n") + "\n";
  }
  // Different time axes: a time column per trace.
  const rows = [waves.map((w) => `time CH${w.channel} (s),${traceName(w, labels)} (${w.unit})`).join(",")];
  for (let i = 0; i < n; i++) rows.push(waves.map((w) => (i < w.y.length ? `${fmt(w.t0 + i * w.dt)},${fmt(w.y[i]!)}` : ",")).join(","));
  return rows.join("\n") + "\n";
}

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
export async function writeCapture(root: string, c: { card: InstrumentCard; idn: Idn; driver: string; waves: Waveform[]; labels: ChannelLabel[]; settings?: ScopeSettings; serial?: string; designKey?: string; note?: string; supplies?: InstrumentSnapshot["supplies"] }, writer: Writer, at = new Date()): Promise<CaptureRecord> {
  const stamp = at.toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  // A unit's captures go in its folder, with its cell (Qixi Q0008).
  const dir = c.serial ? resolveUnitPath(root, `${UNITS_DIR}/${c.serial}/captures`) : `${LAB_DIR}/captures`;
  const path = `${dir}/${stamp}-${c.card.id}.csv`;
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), csv(c.waves, c.labels));
  const id = `capture-${stamp}-${c.card.id}`;
  const about: Record<string, unknown>[] = [{ instrument: c.card.id }];
  if (c.serial) about.push({ unit: c.serial });
  for (const l of c.labels) if (l.net && c.designKey) about.push({ net: `${c.designKey}/${l.net}`, alias: l.net });
  const title = `${c.card.name} capture${c.serial ? ` on ${c.serial}` : ""}${c.labels.some((l) => l.net) ? ` (${c.labels.filter((l) => l.net).map((l) => l.net).join(", ")})` : ""}`;
  const node = {
    id, kind: "capture", title, at: at.toISOString(), about,
    instrument: { ...snapshot(c.card, c.idn, `driver ${c.driver}`), ...(c.supplies?.length ? { supplies: c.supplies } : {}) },
    channels: c.waves.map((w) => ({ channel: w.channel, samples: w.y.length, dt: w.dt, t0: w.t0, ...(c.labels.find((l) => l.channel === w.channel)?.net ? { net: c.labels.find((l) => l.channel === w.channel)!.net } : {}) })),
    ...(c.settings ? { settings: c.settings } : {}),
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
  return withInstrument(card, async (t) => {
    let idn: Idn | undefined;
    let drv = card.driver && card.driver !== "auto" ? DRIVERS.find((x) => x.id === card.driver) : undefined;
    if (drv?.id !== "line-supply") {
      idn = await identify(t);
      drv = driverFor(idn, card.driver);
    }
    if (!drv?.supply) throw new Error(`${card.name}: no supply driver for ${idn?.model || "it"} (set the card's driver to scpi-supply, rigol-dp800, siglent-spd or line-supply)`);
    const cfg: SupplyConfig = card.supply ?? {};
    const ratings = drv.supply.ratings(cfg, idn);
    const channels = cfg.channels ?? ratings.length;
    while (ratings.length < channels) ratings.push(ratings.at(-1) ?? { maxVolts: 60, maxCurrent: 10 });
    return fn({ t, d: drv.supply, driver: drv.id, cfg, channels, ratings, global: drv.supply.globalOutput(cfg, idn), ...(idn ? { idn } : {}) });
  }, opts);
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

/**
 * Check and apply a write: limits first (refused = nothing sent); current
 * limit before voltage; then the setpoints are read back (and the error
 * queue, where there is one) and compared with the request BEFORE the output
 * goes on, so a dropped command can't switch on at an old setting. If
 * anything fails once an output may be on, the output is switched off again.
 */
export async function applySupply(card: InstrumentCard, req: SupplyRequest, rail?: RailSource): Promise<SupplyPlan & { after: SupplyChannelState; driver: string; idn?: Idn }> {
  return withSupply(card, async (h) => {
    const p = await plan(h, card, req, rail);
    if (!p.check.ok) throw new Error(`Refused, nothing sent: ${p.check.problems.join("; ")}`);
    const mayBeOn = req.output === true || (req.output === undefined && p.now.output);
    const offAgain = async (why: unknown) => {
      if (mayBeOn) {
        try {
          if (h.global) await h.d.allOff(h.t, h.cfg, h.channels);
          else await h.d.output(h.t, req.channel, false, h.cfg);
        } catch (e) {
          throw new Error(`${(why as Error).message}. Switching CH${req.channel} off again FAILED (${(e as Error).message}): switch it off by hand`);
        }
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
 * things safer); goes ahead of queued actions on the same instrument.
 * `confirmed` is false when the supply can't report its outputs (a line
 * protocol without a status query): then a person checks by hand.
 */
export async function supplyAllOff(card: InstrumentCard): Promise<{ channels: SupplyChannelState[]; confirmed: boolean; stillOn: number[] }> {
  return withSupply(card, async (h) => {
    await h.d.allOff(h.t, h.cfg, h.channels);
    const channels: SupplyChannelState[] = [];
    for (let ch = 1; ch <= h.channels; ch++) channels.push(await h.d.read(h.t, ch, h.cfg));
    const stillOn = channels.filter((c) => c.output && c.outputKnown !== false).map((c) => c.channel);
    if (stillOn.length) throw new Error(`${card.name}: CH${stillOn.join(", CH")} still on after "all off": switch it off by hand`);
    return { channels, confirmed: channels.every((c) => c.outputKnown !== false), stillOn };
  }, { urgent: true });
}

export { unitSubject, instrumentSubject };
