/**
 * The session's lab.* methods (D0116): the instrument registry, readings and
 * captures with the instrument and unit on each, simulated instruments, and
 * a person's approval for hardware actions an agent asks for (changing a
 * scope's settings, arming it). Reads don't need approval.
 *
 * D0118 adds serial ports, the DUT console and power supplies: every supply
 * write is checked against the supply's range, the card's limits and the
 * rail's limits from the design's knowledge (refused = nothing sent); an
 * agent's supply write always waits for a person, showing channel, volts,
 * limit and output; switching outputs off (one channel, or all) never waits.
 * An agent's line to a DUT console waits too, unless the person allowed
 * agents on that console (until it closes).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { relative } from "node:path";
import { type Actor, designKey, firstCrossing, isQueryLine, type LabLink, type LabPending, type LabSharedMethods, type LabTermLine, type Methods, overlayPlot, type PlotData, type Project, SUPPLY_MAY_BE_ON, traceOfNet } from "@zhinu/core";
import { captureScope, DMM_FUNCTIONS, describeCard, describeWaves, driverFor, DRIVERS, FAKE_MODELS, type FakeInstrument, identify, InstrumentCard, keepScript, loadInstruments, readDmm, saveInstrument, scopeSettings, serialMismatch, setInstrumentStatus, setupScope, type SignalSpec, snapshot, startFake, statusOfCard, withInstrument, writeCapture, writeReading, loadReadings } from "@zhinu/lab";
import { instrumentFiles, onInstrumentTraffic, wavesToPlot } from "@zhinu/lab";
import { applySupply, type ConsoleSettings, describeLine, describeSupplyConditions, DutConsole, type FakeDut, type FakeSupply, fmtA, listSerialPorts, planSupply, railLimitsFromFacts, type RailLimit, saveUnitConsoleSettings, startFakeDut, startFakeSupply, supplyAllOff, type SupplyChannelState, supplyRead, unitConsoleSettings, writeConsoleLog } from "@zhinu/lab";
import type { InstrumentSnapshot, LabConsoleInfo, LabConsoleLine, LabSerialPort, LabSupplyChannel } from "@zhinu/core";
import { loadDesignAt, loadUnits } from "@zhinu/kb-zhinu";
import { moveToTrash, whoOf } from "./trash.ts";
import { writerOf } from "./units.ts";
import { relKey } from "@zhinu/kb-host";

/** The server's own bench; scopes people share from their desks are lab-shared.ts (Q0116). */
type LabMethod = Exclude<Extract<keyof Methods, `lab.${string}`>, keyof LabSharedMethods>;
type Handlers = { [M in LabMethod]: (params: Methods[M]["params"], client: { actor: Actor }) => Promise<Methods[M]["result"]> | Methods[M]["result"] };

export interface LabHost {
  workspace(): string | undefined;
  /** The open design (for simulated traces and net names). */
  open(): { project: Project; dir?: string } | undefined;
  pendingChanged(list: LabPending[]): void;
  changed(id: string): void;
  /** New console lines (D0118). */
  consoleChanged?(e: { id: string; lines: LabConsoleLine[]; open: boolean }): void;
  /** A supply's channels as last read or set (D0118). */
  supplyChanged?(e: { id: string; channels: LabSupplyChannel[] }): void;
  /** New lines in the Lab console's terminal (D0463). */
  terminalChanged?(lines: LabTermLine[]): void;
}

/** Lines the Lab console's terminal keeps in memory (D0463), and bytes of text; readings and captures are kept in the knowledge base as before. */
const TERMINAL_KEEP = 5000;
const TERMINAL_BYTES = 2 * 1024 * 1024;
/** A reply longer than this is shortened in the terminal ("… <N chars>"): an ASCII waveform is megabytes. */
const LINE_CHARS = 2000;
const DETAIL_CHARS = 300;
const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… <${text.length} chars>` : text);
type Detail = { at: string; dir: "tx" | "rx"; text: string };
/**
 * Who hears a bench call's traffic (D0463): the traced action it belongs to collects it, a person's own
 * terminal line or the live view mutes it, else it is its own line by Zhinü. One per call (async context),
 * so actions on one device never take each other's record, and nothing is held while an action waits.
 */
type Listener = { collect: Detail[] } | { mute: true };
const listening = new AsyncLocalStorage<Listener>();
const lineBytes = (l: LabTermLine) => l.text.length + (l.details ?? []).reduce((n, d) => n + d.text.length, 0) + 64;
/** Methods that talk to one device (`id`) and whose traffic the terminal shows under one line with ▸ details (D0463). */
const TRACED: Partial<Record<string, (p: Record<string, unknown>) => string>> = {
  "lab.identify": () => "identify",
  "lab.read": (p) => `read ${String(p.function)}${p.target ? ` on ${String(p.target)}` : ""}`,
  "lab.settings": () => "read the settings",
  "lab.setup": (p) => `set up ${JSON.stringify(p.settings)}`,
  "lab.capture": (p) => `capture ${(p.channels as { channel: number; net?: string }[]).map((c) => `CH${c.channel}${c.net ? ` (${c.net})` : ""}`).join(", ")}${p.single ? ", single" : ""}`,
  "lab.supply.status": () => "read the outputs",
  "lab.supply.set": (p) => `CH${String(p.channel)} set ${[p.volts !== undefined ? `${String(p.volts)} V` : "", p.currentLimit !== undefined ? `limit ${String(p.currentLimit)} A` : "", p.output !== undefined ? (p.output ? "on" : "off") : ""].filter(Boolean).join(", ")}`,
  "lab.supply.output": (p) => `CH${String(p.channel)} ${p.on ? "on" : "off"}`,
  "lab.supply.measure": (p) => `CH${String(p.channel)} measure`,
};
/** A result in a few words for the terminal. */
const resultText = (r: unknown): string => {
  const o = r as { text?: unknown; message?: unknown; manufacturer?: unknown; model?: unknown; serial?: unknown } | null;
  if (o && typeof o.text === "string") return o.text;
  if (o && typeof o.message === "string") return o.message;
  if (o && typeof o.model === "string") return [o.manufacturer, o.model, o.serial].filter(Boolean).join(" ");
  return "done";
};
const actorLabel = (a: Actor) => (a.kind === "agent" ? a.model ?? a.id : a.id);

type ConsoleEntry = { c: DutConsole; agentsMaySend: boolean; by: string; buffer: LabConsoleLine[]; flush?: ReturnType<typeof setTimeout> };

/** How long an agent's hardware action waits for a person. */
const APPROVAL_MS = 10 * 60 * 1000;

/** The newest transient trace of a net in the design's simulation runs. */
export function simTraceOf(project: Project, net: string): { t: number[]; v: number[]; at: string } | undefined {
  const runs = Object.values(project.simulation?.runs ?? {}).filter((r) => r.analysis.kind === "tran").sort((a, b) => b.at.localeCompare(a.at));
  for (const r of runs) {
    for (const p of r.plots) {
      const tr = traceOfNet(p, net) ?? traceOfNet(p, net.startsWith("/") ? net : `/${net}`) ?? traceOfNet(p, net.replace(/^\//, ""));
      if (tr) return { t: tr.x ?? p.x.values, v: tr.y, at: r.at };
    }
  }
  return undefined;
}

export class LabHostState {
  private fakes = new Map<string, FakeInstrument>();
  private supplyFakes = new Map<string, FakeSupply>();
  private duts = new Map<string, FakeDut>();
  private consoles = new Map<string, ConsoleEntry>();
  /** Supplies as last read or set through Zhinü this session, for readings' snapshots (D0118). */
  private supplyState = new Map<string, Map<number, LabSupplyChannel>>();
  private pending = new Map<string, LabPending & { resolve: (ok: boolean) => void }>();
  private host: LabHost;
  /** Devices on the bar (D0463): connected, connecting, or off with why. Not saved: a restart starts with none connected. */
  private links = new Map<string, LabLink>();
  /** The Lab console's terminal (D0463). */
  private term: LabTermLine[] = [];
  private termN = 0;
  private termBytes = 0;
  constructor(host: LabHost) {
    this.host = host;
    onInstrumentTraffic((device, dir, text) => {
      const l = listening.getStore();
      if (l && "mute" in l) return;
      if (l) return void l.collect.push({ at: new Date().toISOString(), dir, text: shorten(text, DETAIL_CHARS) });
      // Traffic outside a traced action (a bring-up step, a driver's own call): its own line, by Zhinü.
      this.say([{ device, dir, text, by: "Zhinü" }]);
    });
  }

  /** Add lines to the terminal and tell the windows. */
  say(lines: Omit<LabTermLine, "n" | "at">[]): LabTermLine[] {
    const at = new Date().toISOString();
    const out = lines.map((l) => ({ ...l, text: shorten(l.text, LINE_CHARS), n: ++this.termN, at }));
    this.term.push(...out);
    for (const l of out) this.termBytes += lineBytes(l);
    // Capped by lines and by bytes: the oldest go first.
    while (this.term.length > TERMINAL_KEEP || (this.termBytes > TERMINAL_BYTES && this.term.length > 1)) this.termBytes -= lineBytes(this.term.shift()!);
    this.host.terminalChanged?.(out);
    return out;
  }

  /** Run a bench action on a device with its traffic collected: one line for the action (▸ the traffic), one for the answer. */
  async traced<T>(device: string, actor: Actor, what: string, fn: () => Promise<T>): Promise<T> {
    if (listening.getStore()) return fn(); // nested (an action inside an action): the outer one collects
    const details: Detail[] = [];
    const by = actorLabel(actor);
    const ai = actor.kind === "agent";
    try {
      const r = await listening.run({ collect: details }, fn);
      if (details.length) this.say([{ device, dir: "tx", text: what, by, ...(ai ? { ai } : {}), details }, { device, dir: "rx", text: resultText(r), by, ...(ai ? { ai } : {}) }]);
      return r;
    } catch (e) {
      this.say([{ device, dir: "tx", text: what, by, ...(ai ? { ai } : {}), ...(details.length ? { details } : {}) }, { device, dir: "error", text: (e as Error).message, by, ...(ai ? { ai } : {}) }]);
      throw e;
    }
  }

  private setLink(id: string, link: Omit<LabLink, "at">) {
    this.links.set(id, { ...link, at: new Date().toISOString() });
    this.host.changed(id);
  }

  /** Put a device on the bar: ask it who it is. */
  async connect(id: string, actor: Actor): Promise<LabLink> {
    const card0 = this.card(id);
    if (card0.connection.transport === "manual") {
      this.setLink(id, { state: "off", note: "manual: readings are typed in, nothing to connect to" });
      return this.links.get(id)!;
    }
    this.setLink(id, { state: "connecting" });
    try {
      const card = await this.ready(card0, writerOf(actor));
      const idn = await this.traced(id, actor, "connect", () => withInstrument(card, identify));
      this.setLink(id, { state: "connected", note: [idn.manufacturer, idn.model, idn.serial].filter(Boolean).join(" ") });
    } catch (e) {
      this.setLink(id, { state: "off", note: (e as Error).message });
    }
    return this.links.get(id)!;
  }

  /** Why a line can't be sent to a device now, or undefined. */
  cantSend(card: InstrumentCard, text: string): string | undefined {
    const link = this.links.get(card.id);
    if (card.connection.transport === "manual") return `${card.name} is entered by hand (no connection)`;
    if (!link || link.state === "off") return `${card.name} is not connected${link?.note ? ` (${link.note})` : ""}: Connect it first`;
    if (link.state === "connecting") return `${card.name} is still connecting`;
    if (card.access === "read-only" && text && !isQueryLine(text)) return `${card.name} is read only: only queries (every command ending in ?) are sent`;
    return undefined;
  }

  /** A read-only device refuses anything that changes it (D0463). */
  writable(card: InstrumentCard, what: string) {
    if (card.access === "read-only") throw new Error(`Refused, nothing sent: ${card.name} is read only (${what} would change it). Change the device's access to read/write first.`);
  }

  close() {
    onInstrumentTraffic(undefined);
    for (const f of this.fakes.values()) void f.close();
    this.fakes.clear();
    for (const e of this.consoles.values()) void e.c.close();
    this.consoles.clear();
    for (const f of this.supplyFakes.values()) void f.close();
    this.supplyFakes.clear();
    for (const d of this.duts.values()) void d.close();
    this.duts.clear();
  }

  private ws() {
    const w = this.host.workspace();
    if (!w) throw new Error("The lab bench needs a knowledge base; this server has none");
    return w;
  }

  card(id: string): InstrumentCard {
    const c = loadInstruments(this.ws()).find((x) => x.id === id);
    if (!c) throw new Error(`No instrument ${id}. Add it in the Lab panel (or lab.instrument.save).`);
    return c;
  }

  /** A simulated instrument whose server isn't running (after a restart) is started again on its port, or a new one. */
  async ready(card: InstrumentCard, writer: ReturnType<typeof writerOf>): Promise<InstrumentCard> {
    if (card.simulated?.model === "SUPPLY") {
      if (this.supplyFakes.has(card.id)) return card;
      const sim = card.simulated;
      const f = await startFakeSupply({ ...(sim.transport ? { transport: sim.transport } : {}), ...(sim.protocol ? { protocol: sim.protocol } : {}), ...(card.serial ? { serial: card.serial } : {}) });
      this.supplyFakes.set(card.id, f);
      const next = InstrumentCard.parse({ ...card, connection: f.path ? { ...card.connection, transport: "serial", path: f.path } : { transport: "tcp", host: f.host, port: f.port } });
      await saveInstrument(this.ws(), next, writer);
      return next;
    }
    if (!card.simulated || this.fakes.has(card.id)) return card;
    let f: FakeInstrument;
    try {
      f = await startFake(card.simulated.model, { ...(card.connection.port ? { port: card.connection.port } : {}), ...(card.serial ? { serial: card.serial } : {}) });
    } catch {
      f = await startFake(card.simulated.model, card.serial ? { serial: card.serial } : {});
    }
    this.fakes.set(card.id, f);
    if (f.port !== card.connection.port) {
      const next = { ...card, connection: { transport: "tcp" as const, host: f.host, port: f.port } };
      await saveInstrument(this.ws(), next, writer);
      return next;
    }
    return card;
  }

  /** Agents' hardware actions wait for a person; people act directly. */
  async approve(actor: Actor, instrument: string, action: LabPending["action"], summary: string, extra: Pick<LabPending, "supply" | "console"> = {}) {
    if (actor.kind === "human") return;
    const id = randomUUID();
    const ok = await new Promise<boolean>((resolve) => {
      this.pending.set(id, { id, by: actor, instrument, action, summary, at: new Date().toISOString(), ...extra, resolve });
      this.host.pendingChanged(this.list());
      setTimeout(() => resolve(false), APPROVAL_MS).unref?.();
    });
    this.pending.delete(id);
    this.host.pendingChanged(this.list());
    if (!ok) throw new Error(`Not done: nobody approved "${summary}" (a person approves hardware actions in the Lab panel)`);
  }

  list(): LabPending[] {
    return [...this.pending.values()].map(({ resolve: _r, ...p }) => p);
  }

  /** Supplies that are on (as last read or set through Zhinü), for a reading's snapshot (D0118). */
  suppliesOn(): NonNullable<InstrumentSnapshot["supplies"]> {
    const out: NonNullable<InstrumentSnapshot["supplies"]> = [];
    let cards: InstrumentCard[] = [];
    try {
      cards = loadInstruments(this.ws());
    } catch {
      return out;
    }
    for (const [id, chans] of this.supplyState) {
      const card = cards.find((c) => c.id === id);
      for (const ch of chans.values()) {
        if (!ch.output) continue;
        const rail = card?.supply?.limits?.[String(ch.channel)]?.rail;
        out.push({ id, ...(card ? { name: card.name } : {}), channel: ch.channel, ...(rail ? { rail } : {}), ...(Number.isFinite(ch.volts) ? { volts: ch.volts } : {}), ...(Number.isFinite(ch.currentLimit) ? { currentLimit: ch.currentLimit } : {}), output: true, ...(ch.measuredVolts !== undefined ? { measuredVolts: ch.measuredVolts } : {}), ...(ch.measuredCurrent !== undefined ? { measuredCurrent: ch.measuredCurrent } : {}), mode: ch.mode });
      }
    }
    return out;
  }

  private remember(card: InstrumentCard, chans: SupplyChannelState[], ratings?: { maxVolts: number; maxCurrent: number }[]): LabSupplyChannel[] {
    const m = this.supplyState.get(card.id) ?? new Map<number, LabSupplyChannel>();
    const out = chans.map((c) => {
      const lim = card.supply?.limits?.[String(c.channel)];
      const r = ratings?.[c.channel - 1] ?? m.get(c.channel)?.rating;
      const x: LabSupplyChannel = { ...c, ...(r ? { rating: r } : {}), ...(lim ? { limit: lim } : {}) };
      m.set(c.channel, x);
      return x;
    });
    this.supplyState.set(card.id, m);
    this.host.supplyChanged?.({ id: card.id, channels: [...m.values()].sort((a, b) => a.channel - b.channel) });
    return out;
  }

  /** The rail's limits from the design's knowledge: the unit's design, or the open one. */
  private railLimit(rail: string | undefined, serial?: string): RailLimit | undefined {
    if (!rail) return undefined;
    let project: Project | undefined;
    if (serial) {
      const item = loadUnits(this.ws()).records.get(serial)?.item;
      if (item) project = loadDesignAt(this.ws(), item);
    }
    project ??= this.host.open()?.project;
    if (!project) return undefined;
    return railLimitsFromFacts(Object.values(project.knowledge ?? {}).filter((f) => !f.retired), rail);
  }

  private consoleInfo(id: string, e: ConsoleEntry): LabConsoleInfo {
    const s = e.c.settings;
    return { id, path: s.path, baud: s.baud, line: describeLine(s), ...(e.c.serial ? { serial: e.c.serial } : {}), open: e.c.open, openedAt: e.c.openedAt, agentsMaySend: e.agentsMaySend, lines: e.c.lines.length };
  }

  private consoleEntry(id: string): ConsoleEntry {
    const e = this.consoles.get(id);
    if (!e) throw new Error(`No console ${id} (lab.console.list shows the open ones)`);
    return e;
  }

  handlers(): Handlers {
    const h = this.rawHandlers();
    // Actions on one device show in the Lab console's terminal, their traffic under ▸ (D0463).
    for (const [m, label] of Object.entries(TRACED)) {
      const f = h[m as LabMethod] as (p: Record<string, unknown>, c: { actor: Actor }) => unknown;
      (h as Record<string, unknown>)[m] = (p: Record<string, unknown>, c: { actor: Actor }) => (typeof p.id === "string" ? this.traced(p.id, c.actor, label!(p), async () => f(p, c)) : f(p, c));
    }
    return h;
  }

  private rawHandlers(): Handlers {
    const ws = () => this.ws();
    const openKey = () => {
      const o = this.host.open();
      return o?.dir ? designKey(relKey(ws(), o.dir)) : undefined;
    };
    /** The design key a unit was built from, for the nets it was probed on. */
    const keyFor = (serial?: string) => {
      if (!serial) return openKey();
      const rec = loadUnits(ws()).records.get(serial);
      return rec?.item ? designKey(rec.item) : openKey();
    };
    const checkUnit = (serial?: string) => {
      if (serial && !loadUnits(ws()).records.has(serial)) throw new Error(`No unit ${serial}; create its record first (/unit new ${serial} in the chat, or units.create)`);
    };
    const signalFor = (net: string): SignalSpec => {
      const o = this.host.open();
      const tr = o && simTraceOf(o.project, net);
      if (!tr) throw new Error(`No simulated waveform of ${net} in the open cell: run a transient simulation first`);
      return { shape: "trace", trace: { t: tr.t, v: tr.v, periodic: true }, noise: 0.01 };
    };
    /** Every supply write: check, show a person (agents), apply, remember. Off never waits (it only makes things safer). */
    const setSupply = async (id: string, req: { channel: number; volts?: number; currentLimit?: number; output?: boolean; ovp?: number; ocp?: number }, serial: string | undefined, actor: Actor) => {
      const offOnly = req.output === false && req.volts === undefined && req.currentLimit === undefined && req.ovp === undefined && req.ocp === undefined;
      if (!offOnly) checkUnit(serial);
      const card = await this.ready(this.card(id), writerOf(actor));
      // Every channel's rail (a global output switch powers them all), from the unit's design or the open one.
      const rails = new Map<number, RailLimit | undefined>();
      const railFor = (ch: number) => {
        if (!rails.has(ch)) rails.set(ch, this.railLimit(card.supply?.limits?.[String(ch)]?.rail, serial));
        return rails.get(ch);
      };
      // Off needs no limits, so nothing about them may hold it up.
      const rail = offOnly ? undefined : railFor(req.channel);
      // Only switching off gets past read only (it only makes things safer); OVP / OCP are settings.
      if (!offOnly) this.writable(card, `CH${req.channel}`);
      if (actor.kind !== "human" && !offOnly) {
        const p = await planSupply(card, req, railFor);
        if (!p.check.ok) throw new Error(`Refused, nothing sent: ${p.check.problems.join("; ")}`);
        await this.approve(actor, id, "supply", p.summary, { supply: { channel: req.channel, ...(p.check.after.volts !== undefined ? { volts: p.check.after.volts } : {}), ...(p.check.after.currentLimit !== undefined ? { currentLimit: p.check.after.currentLimit } : {}), ...(p.check.after.output !== undefined ? { output: p.check.after.output } : {}), now: { volts: p.now.volts, currentLimit: p.now.currentLimit, output: p.now.output }, limits: p.check.limits } });
      }
      let r: Awaited<ReturnType<typeof applySupply>>;
      try {
        r = await applySupply(card, req, railFor);
      } catch (e) {
        // Whatever happened, show (and snapshot) what the supply is doing now; if it can't be read, assume the worst.
        // An off that isn't confirmed is said at once: the person has to go to the supply.
        const st = offOnly ? undefined : await supplyRead(card).catch(() => undefined);
        if (st) this.remember(card, st.channels, st.ratings);
        else if (req.output !== false) {
          const prev = this.supplyState.get(card.id)?.get(req.channel);
          this.remember(card, [{ ...(prev ?? { volts: req.volts ?? Number.NaN, currentLimit: req.currentLimit ?? Number.NaN }), channel: req.channel, output: true, mode: "unknown" } as SupplyChannelState]);
        }
        throw e;
      }
      if (r.also) this.remember(card, r.also);
      const [channel] = this.remember(card, [r.after]);
      const c = channel!;
      return { channel: c, text: `${r.summary.replace(/ \(now .*\)$/, "")}. Now: ${c.output ? `on, ${c.measuredVolts?.toFixed(3) ?? "?"} V, ${c.measuredCurrent !== undefined ? fmtA(c.measuredCurrent) : "?"} (${c.mode})` : r.after.outputKnown === false ? "\"off\" was sent, but it can't report its output, so check by hand" : "off"}.${rail ? ` Rail ${rail.rail}: ${rail.source}.` : ""}${r.note ? ` ${r.note}` : ""}` };
    };
    /** Read a supply's channels; when it can't be read, say what that means for its outputs, not only the socket's error. */
    const readSupply = (card: InstrumentCard, channels?: number[]) =>
      supplyRead(card, channels).catch((e: Error) => {
        throw new Error(`${card.name} ${this.links.get(card.id)?.state === "connected" ? "could not be read: its outputs may be on" : SUPPLY_MAY_BE_ON} (${e.message})`);
      });
    return {
      "lab.instruments": () => ({
        instruments: loadInstruments(ws()).map((c) => ({ ...c, status: statusOfCard(c), ...(c.simulated ? { running: this.fakes.has(c.id) || this.supplyFakes.has(c.id) } : {}), ...(this.links.has(c.id) ? { link: this.links.get(c.id)! } : {}) })),
        drivers: DRIVERS.map((d) => ({ id: d.id, label: d.label, kind: d.kind })),
        simulatable: [...Object.keys(FAKE_MODELS), "SUPPLY"],
      }),
      "lab.instrument.save": async ({ card }, client) => {
        // An agent changing an existing card's limits, address, driver or simulation could take the safety
        // checks away from real hardware: a person approves that first.
        const prev = loadInstruments(ws()).find((c) => c.id === card.id);
        if (prev && client.actor.kind !== "human") {
          const next = InstrumentCard.parse(card);
          const changed = (["supply", "connection", "driver", "simulated", "kind", "access"] as const).filter((k) => JSON.stringify(prev[k] ?? null) !== JSON.stringify(next[k] ?? null));
          if (changed.length) await this.approve(client.actor, card.id, "card", `change ${prev.name}'s ${changed.join(", ")}: ${changed.map((k) => `${k} ${JSON.stringify(prev[k] ?? null)} → ${JSON.stringify(next[k] ?? null)}`).join("; ")}`);
        }
        const r = await saveInstrument(ws(), card, writerOf(client.actor));
        if (!r.written) throw new Error(r.message);
        this.host.changed(card.id);
        return { message: r.message };
      },
      "lab.instrument.delete": async ({ id }, client) => {
        const card = this.card(id);
        if (client.actor.kind !== "human") await this.approve(client.actor, id, "delete", `delete ${card.name}'s card (it goes to the trash; readings and captures keep naming it)`);
        await this.fakes.get(id)?.close();
        this.fakes.delete(id);
        await this.supplyFakes.get(id)?.close();
        this.supplyFakes.delete(id);
        this.links.delete(id);
        // To the trash (D0327), not gone: a person can restore it.
        moveToTrash(ws(), instrumentFiles(ws(), id), { who: whoOf(client.actor), at: new Date().toISOString(), why: `delete device ${card.name}` });
        this.host.changed(id);
        return { message: `${card.name} deleted (in the trash, restorable).` };
      },
      "lab.connect": ({ id }, client) => this.connect(id, client.actor),
      "lab.disconnect": ({ id }) => {
        this.links.delete(id);
        this.host.changed(id);
        return null;
      },
      "lab.terminal.read": ({ since, device, limit }) => {
        const lines = this.term.filter((l) => l.n > (since ?? 0) && (!device || l.device === device));
        return { lines: lines.slice(-Math.min(Math.max(1, limit ?? 1000), TERMINAL_KEEP)) };
      },
      "lab.terminal.send": async ({ id, text }, client) => {
        const card = this.card(id);
        const line = text.replace(/[\r\n]+$/, "");
        if (!line.trim()) throw new Error("Nothing to send");
        const why = this.cantSend(card, line);
        if (why) throw new Error(`Not sent: ${why}`);
        const query = isQueryLine(line);
        // An agent's line that isn't a query may change the device: a person approves it first.
        if (!query && client.actor.kind !== "human") await this.approve(client.actor, id, "terminal", `send "${line}" to ${card.name}`);
        const by = actorLabel(client.actor);
        const ai = client.actor.kind === "agent" ? { ai: true } : {};
        const out: LabTermLine[] = [];
        // The person's own line is the line: the tap is muted for this call only.
        out.push(...this.say([{ device: id, dir: "tx", text: line, by, ...ai }]));
        try {
          const reply = await listening.run({ mute: true }, () => withInstrument(card, async (t) => (query ? t.query(line) : (await t.write(line), undefined))));
          if (reply !== undefined) out.push(...this.say([{ device: id, dir: "rx", text: reply, by, ...ai }]));
        } catch (e) {
          out.push(...this.say([{ device: id, dir: "error", text: (e as Error).message, by, ...ai }]));
        }
        return { lines: out };
      },
      "lab.instrument.status": async ({ id, status, note }, client) => {
        const r = await setInstrumentStatus(ws(), id, status, note, writerOf(client.actor));
        if (!r.written) throw new Error(r.message);
        this.host.changed(id);
        return { message: `${id} is now ${status}.` };
      },
      "lab.identify": async ({ id, connection }, client) => {
        let card: InstrumentCard;
        if (id) card = await this.ready(this.card(id), writerOf(client.actor));
        else if (connection) card = InstrumentCard.parse({ id: "new", name: "new", kind: "other", connection });
        else throw new Error("Give an instrument id or an address");
        const idn = await withInstrument(card, identify);
        const mismatch = id ? serialMismatch(card, idn) : undefined;
        return { ...idn, driver: driverFor(idn, card.driver).id, ...(mismatch ? { mismatch } : {}) };
      },
      "lab.card": ({ id }) => ({ text: describeCard(ws(), this.card(id)) }),
      "lab.read": async ({ id, function: fn, target, serial }, client) => {
        checkUnit(serial);
        const w = writerOf(client.actor);
        const card = await this.ready(this.card(id), w);
        const r = await readDmm(card, fn);
        const mismatch = serialMismatch(card, r.idn);
        let text = `${DMM_FUNCTIONS[fn].label}: ${r.value} ${r.unit} (${card.name})`;
        if (target) {
          const supplies = this.suppliesOn();
          await writeReading(ws(), { ...(serial ? { serial } : {}), target, value: r.value, unit: r.unit, quantity: DMM_FUNCTIONS[fn].label, instrument: { ...snapshot(card, r.idn, `driver ${r.driver}`), ...(supplies.length ? { supplies } : {}) } }, w);
          text += `, recorded on ${serial ?? "lab/readings.jsonl"} at ${target}`;
          if (supplies.length) text += ` (${describeSupplyConditions(supplies)})`;
          if (serial) this.host.changed(serial);
        }
        if (statusOfCard(card) !== "in-service") text += `. Note: this instrument is marked ${statusOfCard(card)}`;
        if (mismatch) text += `. ${mismatch}`;
        return { value: r.value, unit: r.unit, text };
      },
      "lab.recordReading": async ({ id, serial, target, value, unit, quantity, text }, client) => {
        checkUnit(serial);
        const card = id ? this.card(id) : undefined;
        const message = await writeReading(ws(), { ...(serial ? { serial } : {}), target, value, unit, ...(quantity ? { quantity } : {}), ...(text ? { text } : {}), ...(card ? { instrument: snapshot(card, undefined, "manual") } : {}) }, writerOf(client.actor));
        if (serial) this.host.changed(serial);
        return { message };
      },
      "lab.readings": ({ serial, limit }) => ({ readings: loadReadings(ws(), { ...(serial ? { serial } : {}), limit: Math.min(Math.max(1, limit ?? 2000), 10_000) }) }),
      "lab.settings": async ({ id }, client) => scopeSettings(await this.ready(this.card(id), writerOf(client.actor))),
      "lab.setup": async ({ id, settings }, client) => {
        const card = await this.ready(this.card(id), writerOf(client.actor));
        this.writable(card, "changing its settings");
        const summary = `change ${card.name}'s settings: ${JSON.stringify(settings)}`;
        await this.approve(client.actor, id, "setup", summary);
        const { report } = await setupScope(card, settings);
        return { message: `${card.name} set up.${report.length ? ` Read back: ${report.join("; ")}.` : ""}` };
      },
      "lab.capture": async ({ id, channels, serial, single, overlaySim }, client) => {
        checkUnit(serial);
        const w = writerOf(client.actor);
        const card = await this.ready(this.card(id), w);
        if (single) this.writable(card, "arming it");
        if (single) await this.approve(client.actor, id, "single", `arm ${card.name} for one acquisition`);
        const cap = await captureScope(card, channels.map((c) => c.channel), { single: !!single });
        const key = keyFor(serial);
        const supplies = this.suppliesOn();
        const rec = await writeCapture(ws(), { card, idn: cap.idn, driver: cap.driver, waves: cap.waves, labels: channels, settings: cap.settings, unread: cap.unread, ...(serial ? { serial } : {}), ...(key ? { designKey: key } : {}), ...(supplies.length ? { supplies } : {}) }, w);
        let plot: PlotData = rec.plot;
        const notes: string[] = [];
        if (overlaySim) {
          const o = this.host.open();
          for (const c of channels.filter((x) => x.net)) {
            const tr = o && simTraceOf(o.project, c.net!);
            if (!tr) {
              notes.push(`no simulated waveform of ${c.net} to overlay`);
              continue;
            }
            // Line the simulation up with the scope's trigger: its first crossing of the trigger level at t = 0.
            const trig = cap.settings.trigger;
            const shift = trig?.source === c.channel && trig.level !== undefined ? -(firstCrossing(tr.t, tr.v, trig.level, trig.slope ?? "rise") ?? 0) : 0;
            plot = overlayPlot(plot, { schemaVersion: 1, x: { name: "time", unit: "s", values: tr.t }, traces: [{ name: `V(${c.net})`, unit: "V", y: tr.v }] }, { prefix: `sim ${tr.at.slice(0, 10)} `, shift });
          }
        }
        if (serial) this.host.changed(serial);
        const mismatch = serialMismatch(card, cap.idn);
        return { path: rec.path, plot, text: [`Captured ${cap.waves.length} channel(s) from ${card.name} into ${rec.path}.`, describeWaves(cap.waves, channels, cap.unread), ...notes, ...(mismatch ? [mismatch] : [])].join(" ") };
      },
      "lab.frame": async ({ id, channels }, client) => {
        const card = await this.ready(this.card(id), writerOf(client.actor));
        // The live view's traffic stays out of the terminal (muted for this call only; others on the device still show).
        const cap = await listening.run({ mute: true }, () => captureScope(card, channels.map((c) => c.channel), { settings: false }));
        return { plot: wavesToPlot(cap.waves, channels, `Live: ${card.name}`), at: new Date().toISOString() };
      },
      "lab.pending": () => this.list(),
      "lab.decide": ({ id, approve }, client) => {
        if (client.actor.kind !== "human") throw new Error("Only a person approves hardware actions");
        const p = this.pending.get(id);
        if (!p) throw new Error("That request is gone (done, refused or timed out)");
        p.resolve(approve);
        return null;
      },
      "lab.simulate": async ({ model, id, name, signals, fromSim, transport, protocol, loads }, client) => {
        const w = writerOf(client.actor);
        // Never turn a real instrument's card into a simulator (its readings, and "all off", would then go to the fake).
        const target = id ?? (model === "SUPPLY" ? `sim-supply${transport === "serial" ? "-serial" : ""}` : `sim-${model.toLowerCase()}`);
        const existing = loadInstruments(ws()).find((c) => c.id === target);
        if (existing && !existing.simulated) throw new Error(`${target} is a real instrument's card; pick another id for the simulated one`);
        if (model === "SUPPLY") {
          const cid = id ?? `sim-supply${transport === "serial" ? "-serial" : ""}`;
          await this.supplyFakes.get(cid)?.close();
          const ld: Record<number, { ohms: number; amps?: number }> = {};
          for (const [ch, l] of Object.entries(loads ?? {})) ld[Number(ch)] = l;
          const f = await startFakeSupply({ ...(transport ? { transport } : {}), ...(protocol ? { protocol } : {}), loads: ld });
          this.supplyFakes.set(cid, f);
          const line = protocol === "line";
          const r = await saveInstrument(ws(), {
            id: cid, name: name ?? `Simulated supply${line ? " (line protocol)" : ""}`, kind: "supply", manufacturer: "Zhinü", model: line ? "SIM-PSU1" : "SIM-SUPPLY3", serial: f.serial,
            connection: f.path ? { transport: "serial", path: f.path, baud: 9600, ...(line ? { serial: { eol: "", replyEnd: "idle", idleMs: 80 } } : {}) } : { transport: "tcp", host: f.host!, port: f.port! },
            ...(line ? { driver: "line-supply" } : {}),
            supply: { ...(line ? { channels: 1, line: { preset: "korad" as const } } : {}), limits: { "1": { maxVolts: 6, maxCurrent: 0.5, label: "logic" } } },
            simulated: { model: "SUPPLY", ...(transport ? { transport } : {}), ...(protocol ? { protocol } : {}) },
            notes: "A simulated supply (no hardware): each channel drives a resistive load (50 Ω unless set), CC when the load wants more than the limit.",
          }, w);
          if (!r.written) throw new Error(r.message);
          this.setLink(cid, { state: "connected", note: `Zhinü ${line ? "SIM-PSU1" : "SIM-SUPPLY3"} ${f.serial}` });
          return { id: cid, message: `Simulated supply running ${f.path ? `on ${f.path}` : `at ${f.host}:${f.port}`} as ${cid}${line ? " (Korad-style line protocol)" : ""}.` };
        }
        const specs: Record<number, SignalSpec> = {};
        for (const [ch, s] of Object.entries(signals ?? {})) specs[Number(ch)] = s;
        for (const [ch, net] of Object.entries(fromSim ?? {})) specs[Number(ch)] = signalFor(net);
        const cid = id ?? `sim-${model.toLowerCase()}`;
        const old = this.fakes.get(cid);
        if (old) await old.close();
        const f = await startFake(model, Object.keys(specs).length ? { signals: specs } : {});
        this.fakes.set(cid, f);
        const meta = FAKE_MODELS[model];
        const r = await saveInstrument(ws(), {
          id: cid, name: name ?? `Simulated ${model}`, kind: meta.kind, manufacturer: meta.manufacturer, model, serial: f.serial,
          connection: { transport: "tcp", host: f.host, port: f.port }, simulated: { model },
          notes: "A simulated instrument (no hardware), for trying the lab bench.",
        }, w);
        if (!r.written) throw new Error(r.message);
        this.setLink(cid, { state: "connected", note: `${meta.manufacturer} ${model} ${f.serial}` });
        return { id: cid, message: `Simulated ${model} running at ${f.host}:${f.port} as ${cid}${fromSim ? `, fed from the simulation of ${Object.values(fromSim).join(", ")}` : ""}.` };
      },
      "lab.keepScript": ({ id, name, text }, client) => ({ path: keepScript(ws(), id, name, text, writerOf(client.actor)) }),

      // Serial ports and the DUT console (D0118).
      "lab.serial.ports": () => {
        const inUse = new Map([...this.consoles].filter(([, e]) => e.c.open).map(([id, e]) => [e.c.settings.path, id]));
        const ports: LabSerialPort[] = listSerialPorts().map((p) => ({ ...p, ...(inUse.has(p.path) ? { inUse: inUse.get(p.path)! } : {}) }));
        for (const d of this.duts.values()) ports.push({ path: d.path, device: d.path, kind: "pty", product: "Simulated DUT console", simulated: true, ...(inUse.has(d.path) ? { inUse: inUse.get(d.path)! } : {}) });
        return ports;
      },
      "lab.console.open": async ({ path, baud, line, serial }, client) => {
        checkUnit(serial);
        const saved = serial ? unitConsoleSettings(ws(), serial) : undefined;
        const p = path ?? saved?.path;
        if (!p) throw new Error(serial ? `${serial} has no console port saved yet: pick the port and baud rate` : "Pick a serial port");
        for (const [id, e] of this.consoles) if (e.c.open && e.c.settings.path === p) return this.consoleInfo(id, e);
        const settings: ConsoleSettings = { ...(path ? {} : saved), ...line, path: p, baud: baud ?? (path ? undefined : saved?.baud) ?? 115200 };
        const id = randomUUID().slice(0, 8);
        const c = await DutConsole.open(id, settings, serial);
        const entry: ConsoleEntry = { c, agentsMaySend: false, by: client.actor.kind === "agent" ? (client.actor.model ?? client.actor.id) : client.actor.id, buffer: [] };
        this.consoles.set(id, entry);
        c.onLine((l) => {
          entry.buffer.push(l);
          entry.flush ??= setTimeout(() => {
            entry.flush = undefined;
            this.host.consoleChanged?.({ id, lines: entry.buffer.splice(0), open: c.open });
          }, 50);
        });
        if (serial) await saveUnitConsoleSettings(ws(), serial, settings, writerOf(client.actor));
        return this.consoleInfo(id, entry);
      },
      "lab.console.list": () => [...this.consoles].map(([id, e]) => this.consoleInfo(id, e)),
      "lab.console.read": ({ id, since, limit }) => {
        const e = this.consoleEntry(id);
        return { lines: e.c.read(since ?? 0, Math.min(limit ?? 500, 5000)), open: e.c.open };
      },
      "lab.console.send": async ({ id, text }, client) => {
        const e = this.consoleEntry(id);
        if (/[\r\n]/.test(text)) throw new Error("One line at a time (no newlines)");
        if (!e.agentsMaySend) await this.approve(client.actor, id, "console", `send "${text}" to the DUT console on ${e.c.settings.path}${e.c.serial ? ` (${e.c.serial})` : ""}`, { console: { id, path: e.c.settings.path, text } });
        const by = client.actor.kind === "agent" ? `${client.actor.model ?? client.actor.id}${client.actor.onBehalfOf ? ` for ${client.actor.onBehalfOf}` : ""}` : client.actor.id;
        const mark = await e.c.send(text, by, client.actor.kind === "agent");
        return { n: e.c.lines.at(-1)?.n ?? 0, mark };
      },
      "lab.console.expect": async ({ id, pattern, flags, timeoutMs, mark }) => {
        const e = this.consoleEntry(id);
        let re: RegExp;
        try {
          re = new RegExp(pattern, (flags ?? "").replace(/[^imsu]/g, ""));
        } catch (er) {
          throw new Error(`Not a regular expression: ${(er as Error).message}`);
        }
        const r = await e.c.expect(re, Math.min(timeoutMs ?? 10_000, 10 * 60_000), mark);
        return { match: r.match, groups: r.groups, mark: r.mark };
      },
      "lab.console.allow": ({ id, allow }, client) => {
        if (client.actor.kind !== "human") throw new Error("Only a person decides whether agents may type into the DUT");
        this.consoleEntry(id).agentsMaySend = allow;
        return null;
      },
      "lab.console.close": async ({ id }, client) => {
        const e = this.consoleEntry(id);
        await e.c.close();
        this.consoles.delete(id);
        this.host.consoleChanged?.({ id, lines: [], open: false });
        if (!e.c.serial) return { message: `Closed ${e.c.settings.path} (no unit, so the log isn't kept).` };
        const path = await writeConsoleLog(ws(), { serial: e.c.serial, settings: e.c.settings, text: e.c.logText(), openedAt: e.c.openedAt, lines: e.c.lines.length }, writerOf(client.actor));
        this.host.changed(e.c.serial);
        return { message: `Closed ${e.c.settings.path}; the log is kept as ${path}.`, path };
      },

      // Power supplies (D0118).
      "lab.supply.status": async ({ id }, client) => {
        const card = await this.ready(this.card(id), writerOf(client.actor));
        const r = await readSupply(card);
        const channels = this.remember(card, r.channels, r.ratings);
        const text = channels.map((c) => `CH${c.channel}${c.limit?.rail ? ` (${c.limit.rail})` : ""}: set ${c.volts} V, limit ${fmtA(c.currentLimit)}, output ${c.output ? "ON" : "off"}${c.output ? `, measured ${c.measuredVolts?.toFixed(3) ?? "?"} V ${c.measuredCurrent !== undefined ? fmtA(c.measuredCurrent) : "?"} (${c.mode}${c.modeSource === "inferred" ? ", inferred" : ""})` : ""}${c.limit?.maxVolts !== undefined || c.limit?.maxCurrent !== undefined ? `; card limit${c.limit.maxVolts !== undefined ? ` ${c.limit.maxVolts} V` : ""}${c.limit.maxCurrent !== undefined ? ` ${fmtA(c.limit.maxCurrent)}` : ""}` : ""}`).join("\n");
        return { channels, driver: r.driver, text: `${card.name} (${r.driver}):\n${text}` };
      },
      "lab.supply.set": async ({ id, serial, ...req }, client) => setSupply(id, req, serial, client.actor),
      "lab.supply.output": async ({ id, channel, on, serial }, client) => setSupply(id, { channel, output: on }, serial, client.actor),
      "lab.supply.measure": async ({ id, channel }, client) => {
        const card = await this.ready(this.card(id), writerOf(client.actor));
        const r = await readSupply(card, [channel]);
        const c = r.channels[0];
        if (!c) throw new Error(`${card.name} has no channel ${channel}`);
        this.remember(card, [c], r.ratings);
        return { volts: c.measuredVolts ?? Number.NaN, current: c.measuredCurrent ?? Number.NaN, mode: c.mode, text: `${card.name} CH${channel}: ${c.measuredVolts?.toFixed(3) ?? "?"} V, ${c.measuredCurrent !== undefined ? fmtA(c.measuredCurrent) : "?"} (${c.mode})` };
      },
      "lab.supply.allOff": async ({ id }, client) => {
        const w = writerOf(client.actor);
        const cards = id ? [this.card(id)] : loadInstruments(ws()).filter((c) => c.kind === "supply" && c.connection.transport !== "manual");
        const done: string[] = [], unconfirmed: string[] = [], failed: string[] = [];
        // In parallel: every supply at once, and a failing one doesn't hold up the others. Each is read back.
        await Promise.all(cards.map(async (c0) => {
          try {
            const c = await this.ready(c0, w);
            const r = await supplyAllOff(c);
            this.remember(c, r.channels);
            (r.confirmed ? done : unconfirmed).push(c.name);
          } catch (e) {
            failed.push(`${c0.name}: ${(e as Error).message}`);
            // Said at once; what it does now is looked at afterwards.
            void supplyRead(c0).then((st) => this.remember(c0, st.channels, st.ratings), () => undefined);
          }
        }));
        if (!cards.length) return { message: "No supplies on the bench." };
        return {
          message: [
            done.length ? `All outputs off (read back): ${done.join(", ")}.` : "",
            unconfirmed.length ? `Sent "off", but these can't report their outputs, so check by hand: ${unconfirmed.join(", ")}.` : "",
            failed.length ? `NOT CONFIRMED OFF (switch off by hand): ${failed.join("; ")}` : "",
          ].filter(Boolean).join(" "),
        };
      },
      "lab.simulate.dut": async ({ name, poweredBy }) => {
        const supply = poweredBy ? this.supplyFakes.get(poweredBy.id) : undefined;
        if (poweredBy && !supply) throw new Error(`${poweredBy.id} isn't a running simulated supply (start one with lab.simulate SUPPLY)`);
        const d = await startFakeDut({ ...(name ? { name } : {}), powered: supply ? supply.terminal(poweredBy!.channel).mode !== "off" : true });
        this.duts.set(d.path, d);
        supply?.onOutput((ch, on) => ch === poweredBy!.channel && d.power(on));
        return { path: d.path, message: `Simulated DUT console on ${d.path}${supply ? `, powered from ${poweredBy!.id} CH${poweredBy!.channel} (it boots when that output goes on)` : ""}.` };
      },
    };
  }
}
