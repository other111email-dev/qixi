/**
 * Scopes people share from their own desks (Qixi Q0116): `lab.shared.*`. A person's browser tab holds the USB device; this
 * asks it one question at a time (event `labAsk`), and Lab's own drivers make settings and traces of the answers.
 *
 * - What may pass to the instrument is decided in that tab (bench-guard.ts), not here. What is refused here as well is
 *   so that people get a sentence.
 * - Whoever shares could answer anything: sizes and kinds are checked here, names are cut to plain characters, numbers
 *   by the driver. Nothing they send becomes a path, a command or HTML.
 * - The end of the tab's connection, or a tab that doesn't answer, ends the instrument for everybody at once.
 * - Who sees an instrument and who changes it is the sharer's choice, by people's ids here. To everybody else it isn't
 *   there: no list, count, event or error tells of it. Being the owner of this Qixi gives nothing.
 * - The server's own instruments (lab.ts) are never reached from here, and nothing here is written but a capture.
 */
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import type { KbIndex } from "@zhinu/kb";
import { type AccessLevel, type Actor, type LabWhoMay, type LabAsk, type LabAsker, type LabMeasured, type LabPerson, type LabScopeSettings, type LabShared, type LabSharedFrame, type LabSharedMethods, SHARED_PREFIX } from "@zhinu/core";
import { AskedTransport, clipWarning, describeWaves, type Driver, driverFor, type Idn, identify, InstrumentCard, measuredOf, SHARED_CAPTURES, thinWave, type Waveform, writeCapture } from "@zhinu/lab";
import { writerOf } from "./units.ts";

type Caller = { id: string; actor: Actor };
export type SharedLabHandlers = { [M in keyof LabSharedMethods]: (p: LabSharedMethods[M]["params"], c: Caller) => Promise<LabSharedMethods[M]["result"]> | LabSharedMethods[M]["result"] };

/**
 * The person behind a connection now, whether it is a window or their agent. `id`: none for a program that says nobody (the server's own
 * bridge). `program`: their own, with a key they made (Q0081): it is that person here, at their level and at most an editor's.
 */
export interface Who { id?: string; name: string; level: AccessLevel; alone?: true; program?: true }

export interface SharedLabHost {
  workspace(): string | undefined;
  /** Send a question to one connection; false: it isn't there. */
  ask(connection: string, q: LabAsk): boolean;
  /** Asked again each time: an owner can change a level or remove somebody. Undefined: nobody any more. */
  who(connection: string): Who | undefined;
  /** Everybody on the list; undefined: it can't be read, or nobody signs in. */
  people(): (LabPerson & { level: AccessLevel })[] | undefined;
  connections(): string[];
  /** What it left on the disk counts as theirs for the day (access/limits.ts). */
  wrote(connection: string, bytes: number): void;
  tell(connection: string, e: { shares: LabShared[]; ended?: { id: string; text: string } }): void;
}

/** At most one trace in this time, however many watch. A choice: a real DSO2C10 gave about one a second (docs/lab-hantek). */
export const FRAME_MS = 500;
/** Settings (a dozen questions, each a way there and back) are read again after this while traces are read: somebody may turn the scope's own knobs. */
const SETTINGS_MS = 10_000;
/** How long the instrument may take for one answer; the tab holds it to that. */
const ANSWER_MS = { write: 3000, text: 3000, bytes: 8000, alive: 3000 } as const;
/** On top of it, for the way there and back and a tab that is putting a stuck device right. After that the tab is gone. */
const TAB_MS = 12_000;
/** A tab nobody asks anything is asked this often whether it is still there. */
const ALIVE_MS = 20_000;
const MAX_TEXT = 4096;
/**
 * All the bytes of one trace, its "nothing yet" answers too, whatever the driver. A real DSO2C10 gave 4128; this leaves room
 * for two channels and a trace begun again. What a trace costs the server grows with it, and anybody can make one up.
 */
export const MAX_TRACE = 16 * 1024;
const MAX_EACH = 2;
/** The one answer about a scope that isn't there for whoever asks, whether it ever was or not. */
const GONE = "That scope isn't shared with you.";
const NOBODY: LabWhoMay = { see: "me", people: [], change: [] };
/** Where a trace is kept that not everybody here may see: a folder of whoever keeps it. */
export const capturesOf = (id: string): string => `${SHARED_CAPTURES}/${id.replace(/[^\w-]/g, "-")}`;
const edits = (w: Who | undefined) => w?.level === "owner" || w?.level === "editor";

const plain = (s: string, max: number) => s.replace(/[^\w.()+ -]/g, "").trim().slice(0, max);
const tooBig = () => new Error(`The scope's trace is bigger than the ${MAX_TRACE / 1024} KB Qixi takes, so none is shown. Is its memory depth above 4000 points? Set it to 4000 on the scope.`);
/** The size an answer says it has: a block's own (#<n><length>), and what all parts of a Hantek's trace come to (digits 11 to 19). */
const saysSize = (cmd: string, b: Uint8Array): number => {
  const head = Buffer.from(b.subarray(0, 20)).toString("latin1"), n = head[0] === "#" ? Number(head[1]) : 0;
  return Math.max(b.length, Number(head.slice(2, 2 + n)) || 0, /^:?PRIVate:WAVeform/i.test(cmd) ? Number(head.slice(11, 20)) || 0 : 0);
};
/** Let the others have their turn between two steps of work. */
const breath = () => new Promise<void>((r) => setImmediate(r));
const sentence = (s: unknown) => String(s).replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);

/** Kept for one person, or the folder it is in: not to be told of to anybody else. */
export const isOwnCapture = (path: string): boolean => new RegExp(`^${SHARED_CAPTURES}/[^/]+(/|$)`).test(path) && !(/\.(csv|json)$/.test(path) && path.split("/").length === 4);

/** A change on disk without what somebody kept for themselves: its path would tell everybody of it. Undefined: nothing else changed. */
export function withoutOwnCaptures<C extends { paths: string[]; items: { created: string[]; removed: string[] } }>(c: C): C | undefined {
  const kept = (list: string[]) => list.filter((x) => !isOwnCapture(x));
  const paths = kept(c.paths), items = { created: kept(c.items.created), removed: kept(c.items.removed) };
  return c.paths.length && !paths.length && !items.created.length && !items.removed.length ? undefined : { ...c, paths, items };
}

/** The knowledge base as somebody sees it: without what others kept for themselves, not even counted. `mine`: their own folder there. */
export function withoutOthersCaptures(index: KbIndex, mine: string | undefined): KbIndex {
  const hidden = (path: string | undefined) => path !== undefined && isOwnCapture(path) && !(mine !== undefined && (path === mine || path.startsWith(`${mine}/`)));
  if (!Object.keys(index.files).some(hidden) && !index.findings.some((f) => hidden(f.path))) return index;
  const gone = new Set(Object.values(index.nodes).filter((n) => hidden(n.path) || hidden(n.sidecar)).map((n) => n.id));
  const but = <T>(o: Record<string, T>, keep: (k: string) => boolean) => Object.fromEntries(Object.entries(o).filter(([k]) => keep(k)));
  return {
    ...index,
    files: but(index.files, (path) => !hidden(path)),
    nodes: but(index.nodes, (id) => !gone.has(id)),
    edges: index.edges.filter((e) => !gone.has(e.from) && !(e.to !== undefined && gone.has(e.to))),
    aliases: Object.fromEntries(Object.entries(index.aliases).map(([a, ids]) => [a, ids.filter((id) => !gone.has(id))] as const).filter(([, ids]) => ids.length)),
    findings: index.findings.filter((f) => !hidden(f.path) && !(f.node !== undefined && gone.has(f.node)) && !(f.others ?? []).some((o) => gone.has(o) || hidden(o))),
  };
}

/** Only the settings a scope driver knows, with numbers a scope could have. Throws a sentence otherwise. */
export function cleanSettings(given: unknown, channels: number): LabScopeSettings {
  const s = (given ?? {}) as { timebase?: unknown; channels?: unknown; trigger?: unknown };
  const out: LabScopeSettings = {};
  const num = (v: unknown, what: string, from: number, to: number) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v < from || v > to) throw new Error(`Nothing was changed: ${what} has to be a number from ${from} to ${to}`);
    return v;
  };
  const channel = (v: unknown) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > channels) throw new Error(`Nothing was changed: this scope has channels 1 to ${channels}`);
    return n;
  };
  if (s.timebase !== undefined) out.timebase = num(s.timebase, "time per division", 1e-9, 1000);
  for (const [k, c0] of Object.entries((s.channels ?? {}) as Record<string, Record<string, unknown>>)) {
    const c: NonNullable<LabScopeSettings["channels"]>[string] = {};
    if (c0["enabled"] !== undefined) c.enabled = c0["enabled"] === true;
    if (c0["probe"] !== undefined) c.probe = num(c0["probe"], "the probe's factor", 0.001, 10_000);
    if (c0["scale"] !== undefined) c.scale = num(c0["scale"], "volts per division", 1e-5, 10_000);
    if (c0["offset"] !== undefined) c.offset = num(c0["offset"], "the position", -100_000, 100_000);
    if (c0["coupling"] !== undefined) {
      if (!["DC", "AC", "GND"].includes(String(c0["coupling"]))) throw new Error("Nothing was changed: coupling is DC, AC or GND");
      c.coupling = c0["coupling"] as "DC";
    }
    (out.channels ??= {})[channel(k)] = c;
  }
  if (s.trigger !== undefined) {
    const t = s.trigger as Record<string, unknown>;
    out.trigger = {
      ...(t["source"] !== undefined ? { source: channel(t["source"]) } : {}),
      ...(t["level"] !== undefined ? { level: num(t["level"], "the trigger's level", -100_000, 100_000) } : {}),
      ...(t["slope"] !== undefined ? { slope: t["slope"] === "fall" ? "fall" as const : "rise" as const } : {}),
    };
  }
  if (!Object.keys(out).length) throw new Error("Nothing was changed: no setting was given");
  return out;
}

/** Somebody wants to change a setting: a trace that is waited for steps aside, since without a trigger that is up to 15 s. */
class StepAside extends Error {}

type Answer = { text?: string; bytes?: string; error?: string };

class Share {
  readonly id = `${SHARED_PREFIX}${randomUUID().slice(0, 8)}`;
  readonly connection: string;
  readonly by: string;
  /** The id of whoever shares it. */
  readonly owner: string;
  access: LabWhoMay = NOBODY;
  readonly since = new Date().toISOString();
  driver!: Driver;
  idn!: Idn;
  /** Why it is over; nothing is asked any more. */
  over?: string;
  private readonly host: SharedLabHost;
  private readonly onDead: (why: string) => void;
  private asked = 0;
  /** Whose change is under way (see setup). */
  private changer?: { who: LabAsker; still(): boolean };
  /** Those who wait for something of this instrument, to be let go when they may not see it any more. */
  readonly waiting = new Set<{ connection: string; no(e: Error): void }>();
  private open?: { ask: number; kind: LabAsk["kind"]; done(a: Answer): void; fail(e: Error): void };
  private queue: Promise<unknown> = Promise.resolve();
  /** Changes that wait for the instrument. */
  private wanting = 0;
  /** What is under way is a trace, which can be begun again. */
  private reading = false;
  private settings?: { at: number; value: LabScopeSettings };
  private last?: { at: number; frame: LabSharedFrame };
  /** Under way for all who asked meanwhile, by their connections. */
  private next?: { for: Set<string>; p: Promise<LabSharedFrame> };
  private asking?: { for: Set<string>; p: Promise<LabScopeSettings> };
  /** Bytes that came for the trace being read. */
  private came = 0;
  private working: Promise<unknown> = Promise.resolve();
  private startedAt = 0;
  private n = 0;
  private heard = Date.now();
  private readonly beat: ReturnType<typeof setInterval>;
  private readonly t: AskedTransport;

  constructor(host: SharedLabHost, connection: string, owner: string, by: string, onDead: (why: string) => void) {
    this.host = host;
    this.connection = connection;
    this.by = by;
    this.owner = owner;
    this.onDead = onDead;
    this.t = new AskedTransport({
      write: async (cmd) => void (await this.ask("write", cmd)),
      text: async (cmd) => (await this.ask("text", cmd)).text!,
      bytes: async (cmd) => {
        const b = new Uint8Array(Buffer.from((await this.ask("bytes", cmd)).bytes!, "base64"));
        this.came += b.length;
        if (this.came > MAX_TRACE || saysSize(cmd, b) > MAX_TRACE) throw tooBig();
        return b;
      },
    }, "The scope");
    this.beat = setInterval(() => {
      if (Date.now() - this.heard >= ALIVE_MS) void this.alone(() => this.ask("alive", "")).catch(() => undefined);
    }, ALIVE_MS);
    this.beat.unref?.();
  }

  get model(): string {
    return plain(this.idn.model, 24) || "Scope";
  }

  sees(w: Who | undefined): boolean {
    return !!w && (w.id === this.owner || this.access.see === "everyone" || (w.id !== undefined && this.access.see === "people" && this.access.people.includes(w.id)));
  }
  mayChange(w: Who | undefined): boolean {
    return !!w && w.id !== undefined && edits(w) && this.sees(w) && (w.id === this.owner || this.access.change.includes(w.id));
  }

  /** As the person `w` sees it on `connection`. */
  info(w: Who | undefined, connection: string): LabShared {
    const firmware = plain(this.idn.firmware, 32);
    return {
      id: this.id, model: this.model, ...(firmware ? { firmware } : {}), by: this.by, since: this.since, channels: this.driver.scope!.channels, mayChange: this.mayChange(w),
      ...(w?.id === this.owner ? { mine: true as const } : {}), ...(w?.alone ? { alone: true as const } : {}), ...(connection === this.connection ? { access: this.access, you: this.owner } : {}),
    };
  }

  /** One action on the instrument at a time: a change of settings never lands inside the reading of a trace. */
  private alone<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.queue.then(() => {
      if (this.over) throw new Error(this.over);
      return fn();
    });
    this.queue = r.catch(() => undefined);
    return r;
  }

  private ask(kind: LabAsk["kind"], cmd: string): Promise<Answer> {
    if (this.over) return Promise.reject(new Error(this.over));
    if (!edits(this.host.who(this.connection))) {
      this.onDead(`${this.by} may only look here now, so their scope isn't shared any more.`);
      return Promise.reject(new Error(this.over));
    }
    if (this.wanting && this.reading) return Promise.reject(new StepAside());
    const change = kind === "write" ? this.changer : undefined;
    if (change && !change.still()) return Promise.reject(new Error("You may not change this scope any more."));
    const ask = ++this.asked, timeoutMs = ANSWER_MS[kind];
    return new Promise<Answer>((ok, no) => {
      const gone = () => this.onDead(`${this.by}'s browser tab doesn't answer any more, so the scope isn't shared.`);
      const timer = setTimeout(gone, timeoutMs + TAB_MS);
      const end = () => (clearTimeout(timer), (this.open = undefined));
      this.open = { ask, kind, done: (a) => (end(), ok(a)), fail: (e) => (end(), no(e)) };
      if (!this.host.ask(this.connection, { share: this.id, ask, kind, cmd, timeoutMs, ...(change ? { who: change.who } : {}) })) gone();
    });
  }

  /** From the tab. What isn't an answer to the one open question is left. */
  answer(ask: number, a: Answer): void {
    const q = this.open;
    if (!q || q.ask !== ask) return;
    this.heard = Date.now();
    if (a.error !== undefined) return q.fail(new Error(sentence(a.error) || "The scope didn't answer"));
    if (q.kind === "text" && (typeof a.text !== "string" || a.text.length > MAX_TEXT)) return q.fail(new Error("The scope's answer isn't one Qixi can use"));
    if (q.kind === "bytes" && typeof a.bytes === "string" && a.bytes.length > MAX_TRACE * 1.4) return q.fail(tooBig());
    if (q.kind === "bytes" && (typeof a.bytes !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.bytes))) return q.fail(new Error("The scope's answer isn't one Qixi can use (not data)"));
    q.done(a);
  }

  end(why: string): void {
    this.over ??= why;
    clearInterval(this.beat);
    this.open?.fail(new Error(this.over));
  }

  /** `p`, or a no in the moment this connection may not see the instrument any more. */
  while<T>(connection: string, p: Promise<T>): Promise<T> {
    return new Promise<T>((ok, no) => {
      const w = { connection, no: (e: Error) => (this.waiting.delete(w), no(e)) };
      this.waiting.add(w);
      p.then(ok, no).finally(() => this.waiting.delete(w));
    });
  }

  /** Who is it, and does a driver here know it? */
  begin(): Promise<void> {
    return this.alone(async () => {
      this.idn = await identify(this.t);
      const d = driverFor(this.idn), model = plain(this.idn.model, 24);
      if (!d.scope) throw new Error(`Qixi has no scope driver for this instrument${model ? ` (${model})` : ""} yet. It isn't shared.`);
      this.driver = d;
      await this.readSettings();
    });
  }

  private async readSettings(): Promise<LabScopeSettings> {
    const unread: string[] = [], was = this.settings?.value;
    // At first every answer is needed, and what went wrong is said as it is; later, one missing answer costs only itself.
    const s = await this.driver.scope!.settings(this.t, was && unread);
    // The driver takes any refusal for a missing answer, also ours to let a change go first, or because it is over.
    if (this.over) throw new Error(this.over);
    if (unread.length && this.wanting && this.reading) throw new StepAside();
    // Which channels are on has to be known to read a trace; anything else without an answer is left out.
    for (const [ch, c] of Object.entries(s.channels ?? {})) if (c.enabled === undefined && was?.channels?.[ch]?.enabled !== undefined) c.enabled = was.channels[ch].enabled!;
    // The answers are somebody else's input: only what a setting can be.
    for (const c of Object.values(s.channels ?? {})) if (c.coupling && !["DC", "AC", "GND"].includes(c.coupling)) delete c.coupling;
    this.settings = { at: Date.now(), value: s };
    return s;
  }

  /** Whether any of these connections still sees it: work that waited its turn for nobody isn't begun. */
  private wanted(by: Iterable<string>): void {
    for (const c of by) if (this.sees(this.host.who(c))) return;
    throw new Error(GONE);
  }

  /** The settings now: one reading for all who ask meanwhile, and none again within half a second. */
  settingsNow(connection: string): Promise<LabScopeSettings> {
    if (this.over) return Promise.reject(new Error(this.over));
    if (this.settings && Date.now() - this.settings.at < FRAME_MS) return Promise.resolve(this.settings.value);
    if (!this.asking) {
      const by = new Set([connection]);
      this.asking = { for: by, p: this.aside(by, () => this.readSettings()).finally(() => (this.asking = undefined)) };
    }
    this.asking.for.add(connection);
    return this.asking.p;
  }

  /** Work on the server itself, one piece at a time for this instrument; `fn` takes a breath between its steps. */
  work<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.working.then(fn);
    this.working = r.catch(() => undefined);
    return r;
  }

  setup(s: LabScopeSettings, who: LabAsker, still: () => boolean): Promise<{ settings: LabScopeSettings; n: number }> {
    this.wanting++;
    let began = false;
    const begin = () => !began && ((began = true), this.wanting--);
    return this.alone(async () => {
      begin();
      if (!still()) throw new Error("You may not change this scope any more.");
      this.changer = { who, still };
      try {
        await this.driver.scope!.setup(this.t, s);
      } finally {
        this.changer = undefined;
        this.last = undefined; // a trace from before it isn't handed out after it
        if (this.settings) this.settings.at = 0; // whatever arrived: what the scope has now is read, never assumed
      }
      return { settings: await this.readSettings(), n: this.n };
    }).finally(begin);
  }

  /** A reading for these connections, begun again when a change of settings came between. */
  private async aside<T>(by: Iterable<string>, fn: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await this.alone(() => {
          this.wanted(by);
          this.reading = true;
          return fn().finally(() => (this.reading = false));
        });
      } catch (e) {
        if (!(e instanceof StepAside)) throw e;
      }
    }
  }

  private async read(): Promise<{ waves: Waveform[]; settings: LabScopeSettings }> {
    const settings = this.settings && Date.now() - this.settings.at < SETTINGS_MS ? this.settings.value : await this.readSettings().catch((e: unknown) => {
      // Settings that don't come don't cost the trace: the last ones stand, and are asked for again.
      if (!this.settings?.at || this.over || e instanceof StepAside) throw e;
      return this.settings.value;
    });
    const on = Object.entries(settings.channels ?? {}).filter(([, c]) => c.enabled).map(([k]) => Number(k));
    if (!on.length) throw new Error("Every channel is switched off on the scope: switch one on");
    this.came = 0;
    try {
      return { settings, waves: await this.driver.scope!.capture(this.t, on) };
    } catch (e) {
      if (this.settings) this.settings.at = 0; // a channel switched off at the scope itself is one reason
      throw e;
    }
  }

  frame(after: number, connection: string): Promise<LabSharedFrame> {
    if (this.over) return Promise.reject(new Error(this.over));
    const l = this.last;
    if (l && l.frame.n > after && Date.now() - l.at < 2 * FRAME_MS) return Promise.resolve(l.frame);
    if (!this.next) {
      const by = new Set([connection]);
      this.next = { for: by, p: this.newFrame(by).finally(() => (this.next = undefined)) };
    }
    this.next.for.add(connection);
    return this.next.p;
  }

  private async newFrame(by: Set<string>): Promise<LabSharedFrame> {
    const wait = this.startedAt + FRAME_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.startedAt = Date.now();
    const { waves, settings } = await this.aside(by, () => this.read());
    const thin: { w: Waveform; warning: string | undefined; x: number[]; y: number[] }[] = [], measured: LabMeasured[] = [];
    await this.work(async () => {
      for (const w of waves) {
        thin.push({ w, warning: clipWarning(w), ...thinWave(w) });
        await breath();
        measured.push(measuredOf(w));
        await breath();
      }
    });
    const frame: LabSharedFrame = {
      n: ++this.n, at: new Date().toISOString(), settings, measured,
      plot: {
        schemaVersion: 1, title: `Live: ${this.model} of ${this.by}`, x: { name: "time", unit: "s", values: thin[0]?.x ?? [] },
        // Joined by a line, as a scope draws it; not where it was cut off, or the line would run straight across what is missing.
        traces: thin.map(({ w, warning, x, y }, i) => ({ name: `CH${w.channel}`, unit: "V", y, ...(warning ? {} : { kind: "function" as const }), ...(i ? { x } : {}), ...(warning ? { warning } : {}) })),
      },
    };
    this.last = { at: Date.now(), frame };
    return frame;
  }

  /** A whole trace, not thinned. */
  full(connection: string): Promise<{ waves: Waveform[]; settings: LabScopeSettings }> {
    return this.aside([connection], () => this.read());
  }
}

export class SharedLab {
  private readonly host: SharedLabHost;
  private readonly shares = new Map<string, Share>();
  /** Being asked who they are: they answer already, and aren't in the list yet. */
  private readonly starting = new Set<Share>();
  /** Why the last ones ended, for a window that asks after them. */
  private readonly ended = new Map<string, { share: Share; why: string }>();
  /** Who has a trace being kept, by person: one at a time each. */
  private readonly keeping = new Set<string>();
  /** What each connection was told last, by share: who sees nothing new hears nothing, not even that something happened. */
  private readonly told = new Map<string, Map<string, string>>();
  constructor(host: SharedLabHost) {
    this.host = host;
  }

  list(connection: string): LabShared[] {
    const w = this.host.who(connection), list = [...this.shares.values()].filter((s) => s.sees(w)).map((s) => s.info(w, connection));
    this.told.set(connection, new Map(list.map((s) => [s.id, JSON.stringify(s)])));
    return list;
  }

  /** Who may do what may have changed: each connection hears what is different for it, and who waits for what they may not see is let go. */
  private notify(over?: { id: string; why: string }): void {
    for (const s of this.shares.values()) for (const w of [...s.waiting]) if (!s.sees(this.host.who(w.connection))) w.no(new Error(GONE));
    for (const c of this.host.connections()) {
      const was = this.told.get(c) ?? new Map<string, string>(), shares = this.list(c), now = this.told.get(c)!;
      const gone = [...was.keys()].filter((id) => !now.has(id));
      for (const id of gone) this.host.tell(c, { shares, ended: { id, text: over?.id === id ? over.why : GONE } });
      if (!gone.length && (was.size !== now.size || [...now].some(([id, v]) => was.get(id) !== v))) this.host.tell(c, { shares });
    }
  }

  /** People were removed or their level changed: who isn't here is taken off every list for good, and who only looks loses the settings. */
  refresh(): void {
    for (const s of [...this.shares.values()]) if (!edits(this.host.who(s.connection))) this.end(s, `${s.by} may only look here now, so their scope isn't shared any more.`);
    if (!this.shares.size) return;
    const people = this.host.people();
    if (people) {
      const here = new Set(people.map((p) => p.id)), may = new Set(people.filter((p) => p.edits).map((p) => p.id));
      for (const s of this.shares.values()) s.access = { ...s.access, people: s.access.people.filter((id) => here.has(id)), change: s.access.change.filter((id) => may.has(id)) };
    }
    this.notify();
  }

  /** A connection closed: what it shared ends, for everybody, now. */
  gone(connection: string): void {
    this.told.delete(connection);
    for (const s of this.of(connection)) this.end(s, `${s.by}'s browser tab was closed or lost its connection, so the scope isn't shared any more.`);
  }

  close(): void {
    for (const s of [...this.shares.values(), ...this.starting]) this.end(s, "The Lab was switched off on this Qixi, so the scope isn't shared any more.");
  }

  private of(connection: string): Share[] {
    return [...this.shares.values(), ...this.starting].filter((s) => s.connection === connection);
  }

  private end(s: Share, why: string): void {
    if (s.over) return;
    s.end(why);
    this.starting.delete(s);
    if (!this.shares.delete(s.id)) return;
    this.ended.set(s.id, { share: s, why });
    while (this.ended.size > 50) this.ended.delete(this.ended.keys().next().value!);
    this.notify({ id: s.id, why });
  }

  private get(id: string, c: Caller): Share {
    const s = this.shares.get(id), w = this.host.who(c.id);
    if (s?.sees(w)) return s;
    const e = this.ended.get(id);
    throw new Error(e?.share.sees(w) ? e.why : GONE);
  }

  /** The sharing connection's own instrument; nobody else's connection steers it. */
  private own(id: string, c: Caller): Share {
    const s = this.of(c.id).find((x) => x.id === id);
    if (!s) throw new Error("Only the browser tab that shares a scope can do that");
    return s;
  }

  handlers(): SharedLabHandlers {
    const person = (c: Caller, what: string) => {
      if (c.actor.kind !== "human") throw new Error(`Only a person ${what}`);
    };
    return {
      "lab.shared.list": (_p, c) => this.list(c.id),
      "lab.shared.start": async (_p, c) => {
        person(c, "shares an instrument");
        if (this.of(c.id).length) throw new Error("This tab shares a scope already: stop sharing it first");
        const me = this.host.who(c.id);
        if (me?.id === undefined) throw new Error("Sign in to share an instrument: this Qixi doesn't know whose it is");
        if ([...this.shares.values(), ...this.starting].filter((s) => s.owner === me.id).length >= MAX_EACH) throw new Error(`You share ${MAX_EACH} scopes already: stop sharing one first`);
        const s: Share = new Share(this.host, c.id, me.id, me.name, (why) => this.end(s, why));
        this.starting.add(s);
        try {
          await s.begin();
        } catch (e) {
          s.end((e as Error).message);
          throw e;
        } finally {
          this.starting.delete(s);
        }
        if (s.over) throw new Error(s.over);
        this.shares.set(s.id, s);
        this.notify();
        return s.info(me, c.id);
      },
      "lab.shared.answer": (p, c) => {
        this.of(c.id).find((s) => s.id === p.share)?.answer(p.ask, p);
        return null;
      },
      "lab.shared.access": ({ id, access }, c) => {
        person(c, "decides who sees an instrument and who changes it");
        const s = this.own(id, c), here = (this.host.people() ?? []).filter((p) => p.id !== s.owner);
        const chosen = (list: unknown, from: { id: string }[]) => from.map((p) => p.id).filter((x) => Array.isArray(list) && list.includes(x));
        const see = access?.see === "everyone" || access?.see === "people" ? access.see : "me";
        const people = see === "people" ? chosen(access.people, here) : [];
        s.access = { see, people, change: see === "me" ? [] : chosen(access.change, here.filter((p) => p.edits && (see === "everyone" || people.includes(p.id)))) };
        this.notify();
        return s.access;
      },
      "lab.shared.people": ({ id }, c) => {
        const s = this.own(id, c);
        return (this.host.people() ?? []).filter((p) => p.id !== s.owner).map(({ id, name, edits }) => ({ id, name, edits }));
      },
      "lab.shared.stop": ({ id, why }, c) => {
        const s = this.own(id, c);
        this.end(s, why === "unplugged" ? `${s.by}'s scope was unplugged or switched off, so it isn't shared any more.` : why === "no answer" ? `${s.by}'s scope stopped answering, so it isn't shared any more.` : `${s.by} stopped sharing the scope.`);
        return null;
      },
      "lab.shared.frame": ({ id, after }, c) => {
        const s = this.get(id, c);
        return s.while(c.id, s.frame(typeof after === "number" ? after : 0, c.id));
      },
      "lab.shared.settings": ({ id }, c) => {
        const s = this.get(id, c);
        return s.while(c.id, s.settingsNow(c.id));
      },
      "lab.shared.setup": async ({ id, settings }, c) => {
        const s = this.get(id, c), me = this.host.who(c.id)!, still = () => s.mayChange(this.host.who(c.id));
        if (!still()) throw new Error(`${s.by} hasn't let you change this scope's settings.`);
        const who: LabAsker = { id: me.id!, name: me.name, ...(c.actor.kind === "agent" ? { agent: true as const } : {}), ...(me.program ? { program: true as const } : {}) };
        return s.while(c.id, s.setup(cleanSettings(settings, s.driver.scope!.channels), who, still));
      },
      "lab.shared.capture": async ({ id }, c) => {
        const ws = this.host.workspace();
        if (!ws) throw new Error("There is no knowledge base here to keep a capture in");
        const s = this.get(id, c);
        const asker = this.host.who(c.id)!, key = asker.id ?? asker.name;
        if (this.keeping.has(key)) throw new Error("Your last trace is still being kept: wait for it, then keep another");
        this.keeping.add(key);
        try {
          const { waves, settings } = await s.while(c.id, s.full(c.id));
          return await s.work(async () => {
            const me = this.host.who(c.id);
            if (!s.sees(me)) throw new Error(GONE);
            const all = s.access.see === "everyone" || !!me!.alone, folder = all ? SHARED_CAPTURES : capturesOf(me!.id!);
            const name = `${s.model} of ${s.by}`;
            const labels = waves.map((w) => ({ channel: w.channel }));
            // No card of the server's bench: the capture itself says whose scope it was. Its serial number stays with its owner.
            const card = InstrumentCard.parse({ id: `shared-${s.model.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "scope"}`, name: name.slice(0, 120), kind: "scope", connection: { transport: "manual" } });
            const idn = { manufacturer: s.driver.maker ?? "", model: s.model, serial: "", firmware: plain(s.idn.firmware, 32) };
            const rec = await writeCapture(ws, { card, idn, driver: s.driver.id, waves, labels, settings, shared: folder, note: `Read through ${s.by}'s browser, from the scope on their own desk` }, writerOf(c.actor));
            this.host.wrote(c.id, [rec.path, `${rec.path}.json`].reduce((n, f) => n + statSync(join(ws, f)).size, 0));
            const measured: LabMeasured[] = [];
            for (const w of waves) (await breath(), measured.push(measuredOf(w)));
            await breath();
            return { path: rec.path, plot: { ...rec.plot, title: name }, measured, text: `Kept a trace of ${name} as ${rec.path}. ${describeWaves(waves, labels)}${all ? "" : " Only you can open it here, and the owner of this Qixi, whose disk it is on."}` };
          });
        } finally {
          this.keeping.delete(key);
        }
      },
    };
  }
}
