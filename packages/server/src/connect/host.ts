/**
 * "My computer" (Q0270): what a person writes in their own chat goes to the program on their own computer, and what its AI says
 * comes back. The contract is `connect-protocol.ts` in core.
 *
 * Everything here is in memory: a server that starts again knows no job any more, and the program hears "gone" for one it still
 * works on. Bounded by the computers of the people whom `QIXI_CONNECT_FOR` names, and by CONNECT_LIMITS for each.
 *
 * No words of a job, no answer and no credential are ever logged.
 */
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ChatEvent, ChatImage, ChatModel, TurnContext } from "@zhinu/agent";
import { CONNECT_AIS, CONNECT_LATER, CONNECT_LIMITS as MOST, CONNECT_PATHS, CONNECT_SWITCH_FROM, CONNECT_VERSION, CONNECT_WORDS_FROM, type ConnectAi, type ConnectComputer, type ConnectFault, type ConnectJob, type ConnectMine, type ConnectRefusalKind, type ConnectSaid, type NextReply, PART_DONE } from "@zhinu/core";
import { Told } from "@zhinu/rooms-core";
import { z } from "zod";
import { personKey } from "../access/store.ts";
import { HEAD, laterFor, NO_PICTURES, PROGRAM_SAYS, refuse } from "./offer.ts";

/** Chosen: how often it looks at the time, how long after an offer the same is offered again, and how long a Stop waits for the program. */
const LOOK_MS = 5000, AGAIN_MS = 5000, STOP_MS = 10_000;
/** A program that didn't ask for this long is forgotten here; its person's list still has it. */
const FORGET_MS = 3600_000;
const NEXT_BYTES = 16_000;

/**
 * The oldest program that may work here (Q0330). Raised when a newer one mends what its wall or its switches missed: nothing else reaches those who
 * have it, since it takes no new version by itself (then a server could change what runs on somebody's computer). It is the program's
 * own word, so this helps against an old one and not against a false one.
 */
const OLDEST = [0, 3, 0];
const OLD = "Qixi Connect on your computer is too old for this Qixi, so it answers nothing. In Qixi, in Your account, press Update Connect, and paste the line on that computer.";
const olderThan = (program: string, oldest: readonly number[]): boolean => {
  const m = /^(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?$/.exec(program), v = oldest.map((_, i) => Number(m?.[i + 1] ?? 0)), i = v.findIndex((x, k) => x !== oldest[k]);
  return !m || (i >= 0 && v[i]! < oldest[i]!);
};
const tooOld = (program: string): boolean => olderThan(program, OLDEST);
/** The first that knows Claude Code (Q0470). One before goes on with the others. */
const KNOWS_CLAUDE = [0, 4, 0];
const NOT_KNOWN = "Qixi Connect on your computer is older and doesn't know Claude Code. In Qixi, in Your account, press Update Connect, and paste the line on that computer.";
const offFor = (ai: ConnectAi) => `${CONNECT_AIS[ai]} is turned off for your computer. Turn it on in Your account, or choose another AI`;
const asksFor = (ai: ConnectAi) => `${CONNECT_AIS[ai]} waits for your yes on that computer. Type there: ~/.local/bin/qixi-connect allow ${ai}`;
const NOT_OFFERED = "This Qixi doesn't offer Claude Code on your computer to you. Choose another AI";

/** Whether it can be asked without Qixi's tools (Q0570). One before would start its AI with them for a room that strangers write in. */
const knowsWords = (program: string): boolean => !olderThan(program, CONNECT_WORDS_FROM);

/** One that a newer program names and this Qixi doesn't know is passed over, not refused. */
const known = (ai: string): ai is ConnectAi => Object.hasOwn(CONNECT_AIS, ai);
const Id = z.string().regex(/^[\w.:-]{1,100}$/);
/** What a program calls a model or itself: one line, nothing invisible. */
const Name = z.string().max(80).regex(/^[\p{L}\p{N}\p{P}\p{S} ]*$/u);
const Next = z.object({
  v: z.number(), run: Id, program: Name,
  ais: z.array(z.object({ ai: Id, state: z.enum(["ready", "missing", "signedOut"]), model: Name.optional() })).max(10),
  asks: z.array(Id).max(10).optional(),
  jobs: z.array(Id).max(20),
});
const Said = z.discriminatedUnion("type", [
  z.object({ type: z.literal("taken") }), z.object({ type: z.literal("starting") }), z.object({ type: z.literal("working") }),
  z.object({ type: z.literal("model"), model: Name.min(1) }),
  z.object({ type: z.literal("conversation"), id: Id }),
  z.object({ type: z.literal("tool"), id: Id, name: z.string().regex(/^[\w-]{1,80}$/) }),
  z.object({ type: z.literal("toolDone"), id: Id, ok: z.boolean() }),
  z.object({ type: z.literal("text"), text: z.string().max(MOST.block) }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), kind: z.enum(["notInstalled", "notSignedIn", "limit", "tooLong", "stopped", "failed"]), says: z.string().max(1000).optional() }),
]);
const Tell = z.object({ v: z.number(), run: Id, job: Id, n: z.number().int().min(1), said: z.array(Said).min(1).max(MOST.tellSaid) });

interface Job {
  job: ConnectJob;
  /** The chat it was asked in, by the name its place is found with (chat.ts, `placeOf`). */
  asked: string;
  link: string;
  /** The program that took it; none yet: it may still be taken back without a trace. */
  run?: string;
  takenAt?: number;
  offeredAt?: number;
  at: number;
  /** Last heard of. */
  heard: number;
  n: number;
  letters: number;
  tools: Set<string>;
  stopping?: number;
  emit(e: ChatEvent): void;
  conversation?(id: string): void;
  model?(name: string): void;
  /** It is over, however. `why`: in words, when it wasn't simply done; `fault`: the same for a room, which isn't given a program's own words. */
  end(why: string | undefined, fault: RoomFault): void;
}
/** What became of an answer for a room (Q0570). */
type RoomFault = ConnectFault | "away" | "lost" | "old" | "off" | "asks" | "closed";
const ROOM_SAYS: Record<RoomFault, (ai: string, who: string) => string> = {
  away: (_ai, who) => `${who}'s computer didn't take the question: it may be off or asleep`,
  lost: (ai, who) => `${who}'s computer went away while ${ai} answered. Call it again once it is back`,
  old: (ai, who) => `Qixi Connect on ${who}'s computer has to be updated before ${ai} can answer in rooms: ${who} presses Update Connect in Your account and pastes the line there`,
  off: (ai, who) => `${ai} is turned off for ${who}'s computer: ${who} can turn it on in Your account`,
  asks: (ai, who) => `${ai} waits for ${who}'s yes on their computer: ${who} types there ~/.local/bin/qixi-connect allow antigravity`, // Claude Code waits too, but answers in no room.
  closed: () => "The server stopped meanwhile. Call it again",
  notInstalled: (ai, who) => `${ai} isn't on ${who}'s computer`, notSignedIn: (ai, who) => `${ai} on ${who}'s computer isn't signed in`,
  limit: (ai, who) => `The limit of ${who}'s plan for ${ai} is reached for now`, tooLong: (ai) => `${ai} took too long, so it was ended`,
  stopped: (_ai, who) => `It was stopped on ${who}'s computer`, failed: (ai, who) => `${ai} on ${who}'s computer ended without an answer`,
};
interface Link {
  id: string;
  person: string;
  run: string;
  /** Its version, as it says. */
  program: string;
  /** It has heard which later AIs it may speak of. */
  knows: boolean;
  /** Programs that were started before this one with the same link. */
  before: Set<string>;
  ais: ConnectMine["ais"];
  /** What is there and waits for a yes on that computer (Q0571). */
  asks: ConnectAi[];
  /** What its person turned off, as this program was last told. */
  off: ConnectAi[];
  /** Turned on a moment ago: the program hasn't said yet how it is. */
  soon: Set<ConnectAi>;
  /** The model each AI said it answered with last: newer than what `next` says, which is looked up now and then. */
  models: Map<ConnectAi, string>;
  heard: number;
  /** `next`, held open. */
  held?: { res: ServerResponse; timer: NodeJS.Timeout };
  /** Told to end, and when: not again at once. */
  told: Map<string, number>;
  nexts: number[];
  tells: number[];
  connected: boolean;
}

export interface ConnectHostOptions {
  /** Whose computer it is, as of now; undefined: nobody's any more. */
  person(link: string): string | undefined;
  /** Whether that person may use it here. */
  offered(person: string): boolean;
  /** Whether Claude Code too (Q0470); without this nobody. Asked beside `offered`, never instead. */
  claude?(person: string): boolean;
  /** What its person turned off on that computer (Q0571); without this nothing. */
  off?(link: string): ConnectAi[];
  /** Whether this Qixi has a program to hand out: only then a newer one is spoken of. */
  hands?(): boolean;
  /** Whether there are shared rooms here. */
  rooms?(): boolean;
  /** Whether they have connected one, whether or not it is on. */
  has(person: string): boolean;
  /** Something their pages show is another now. */
  changed(person: string): void;
  now?: () => number;
}

const away = "Your computer isn't connected. Is it on and awake?";
const maybe = `${PART_DONE}: look at it first.`;
const STATE = { missing: (ai: string) => `${ai} isn't on your computer.`, signedOut: (ai: string) => `${ai} on your computer isn't signed in. Open it there and sign in.` };
const FAULT: Record<ConnectFault, (ai: string) => string> = {
  notInstalled: STATE.missing, notSignedIn: STATE.signedOut,
  limit: (ai) => `${ai}'s limit is reached for now.`,
  tooLong: () => `It took longer than ${MOST.jobMinutes} minutes, so your computer ended it. ${maybe}`,
  stopped: () => "Stopped.",
  failed: (ai) => `${ai} on your computer ended without an answer. ${maybe}`,
};

export class ConnectHost {
  private readonly o: ConnectHostOptions;
  private readonly links = new Map<string, Link>();
  private readonly jobs = new Map<string, Job>();
  /** Jobs that are over here while the program hasn't said so, and their link: its AI may still call. */
  private readonly loose = new Map<string, string>();
  /** Links whose program is too old: it asks again only after an hour, and the person should hear why. */
  private readonly old = new Set<string>();
  /** When each person's jobs of the last hour began. */
  private readonly lately = new Map<string, number[]>();
  /** What each person's computer had when it was last heard of, so that a room can say that it is away. Until the server ends. */
  private readonly had = new Map<string, ConnectAi[]>();
  /** Questions of rooms that wait for a place. */
  private readonly queue = new Set<() => void>();
  private timer: NodeJS.Timeout | undefined;
  private readonly now: () => number;

  constructor(o: ConnectHostOptions) {
    this.o = o;
    this.now = o.now ?? Date.now;
  }

  // ---- The program's side ----

  /** A request of a program whose link the gate has checked. */
  async handle(req: IncomingMessage, res: ServerResponse, link: string, path: string): Promise<void> {
    try {
      await this.answer(req, res, link, path);
    } catch (e) {
      // The list of people can't be read, say. Not "ended": the program would forget a connection that is good.
      console.error(`Qixi: /computer: ${(e as Error).name}`); // never its words: a job's could be in them
      if (!res.headersSent) res.writeHead(503, HEAD);
      res.end();
    }
  }
  private async answer(req: IncomingMessage, res: ServerResponse, link: string, path: string): Promise<void> {
    if (req.method !== "POST") return refuse(res, "bad", "Only POST");
    if (!this.allowed(link)) return this.refused(res, link);
    const tell = path === CONNECT_PATHS.tell;
    if (!tell && path !== CONNECT_PATHS.next) return refuse(res, "bad", "Qixi doesn't know this address");
    const body = await bodyOf(req, tell ? MOST.tellBytes : NEXT_BYTES);
    if (body === null) return void res.destroy();
    if (body === undefined) return refuse(res, "large", "That is too much at once");
    // Signed out, or no longer offered, while it was read.
    if (!this.allowed(link)) return this.refused(res, link);
    let said: unknown;
    try {
      said = JSON.parse(body);
    } catch {
      return refuse(res, "bad", "That isn't JSON");
    }
    if ((said as { v?: unknown } | null)?.v !== CONNECT_VERSION) return refuse(res, "version", OLD);
    if (tell) {
      const t = Tell.safeParse(said);
      return t.success ? this.tell(res, link, t.data) : refuse(res, "bad", "Qixi can't read that");
    }
    const n = Next.safeParse(said);
    return n.success ? this.next(res, link, n.data) : refuse(res, "bad", "Qixi can't read that");
  }

  /** The same for the timer: a list that can't be read ends nobody. */
  private still(link: string): boolean {
    try {
      return this.allowed(link);
    } catch {
      return true;
    }
  }
  private allowed(link: string): boolean {
    const person = this.o.person(link);
    return person !== undefined && this.o.offered(person);
  }
  private refused(res: ServerResponse, link: string): void {
    this.look();
    if (this.o.person(link) === undefined) refuse(res, "ended", "This computer isn't connected to Qixi any more");
    else refuse(res, "off", "This Qixi doesn't offer that");
  }

  private next(res: ServerResponse, id: string, p: z.infer<typeof Next>): void {
    const now = this.now(), person = this.o.person(id)!;
    if (tooOld(p.program)) {
      if (!this.old.has(id)) this.old.add(id), this.o.changed(person);
      return refuse(res, "version", OLD);
    }
    let l = this.links.get(id);
    if (l && l.run !== p.run) {
      if (l.before.has(p.run)) return refuse(res, "newer", "Qixi Connect was started again: this one ends");
      // Started again: what the one before had taken is nobody's now, and never given to this one.
      l.before.add(l.run);
      if (l.before.size > 100) l.before.delete(l.before.values().next().value!);
      this.letGo(l, () => refuse(l!.held!.res, "newer", "Qixi Connect was started again: this one ends"));
      const was = l.run;
      l.run = p.run;
      l.knows = false;
      l.told.clear();
      for (const [x, link] of this.loose) if (link === id) this.loose.delete(x);
      for (const j of [...this.jobs.values()]) if (j.link === id && j.run === was) this.over(j, `Qixi Connect was started again on your computer while it worked. ${maybe}`);
    }
    this.old.delete(id);
    if (!l) this.links.set(id, (l = { id, person, run: p.run, program: p.program, knows: false, before: new Set(), ais: [], asks: [], off: this.offOn(id), soon: new Set(), models: new Map(), heard: now, told: new Map(), nexts: [], tells: [], connected: false }));
    if (tooMany(l.nexts, now, MOST.nextPerMinute)) return refuse(res, "slow", "Too many requests", { "retry-after": "10" });
    l.heard = now;
    l.program = p.program;
    if (l.off.join() !== this.offOn(id).join()) this.switched(l);
    const asks = (p.asks ?? []).filter(known), asksOther = asks.join() !== l.asks.join();
    l.asks = asks;
    for (const a of [...p.ais.map((x) => x.ai), ...asks]) l.soon.delete(a as ConnectAi);
    const ais = p.ais.flatMap(({ ai, ...x }) => (known(ai) && this.may(person, ai) && !l!.off.includes(ai) ? [{ ai, ...x }] : [])).map(({ ai, state, model }) => ((m) => ({ ai, state, ...(m ? { model: m } : {}) }))(l!.models.get(ai) ?? plain(model ?? "", 60))), other = JSON.stringify(ais) !== JSON.stringify(l.ais);
    l.ais = ais;
    this.had.set(personKey(person), ais.filter((a) => a.state !== "missing").map((a) => a.ai));
    // The one before is a line that broke, and nobody here noticed.
    this.letGo(l);
    for (const j of this.jobs.values()) {
      if (j.link !== id || !j.run) continue;
      if (p.jobs.includes(j.job.id)) j.heard = now;
      // Taken a while ago, and the program doesn't know it.
      else if (now - j.takenAt! > MOST.holdMs) this.over(j, `Your computer lost its work on this. ${maybe}`);
    }
    for (const [x, link] of this.loose) if (link === id && !p.jobs.includes(x)) this.loose.delete(x);
    const unknown = p.jobs.filter((x) => !this.jobs.has(x));
    for (const x of l.told.keys()) if (!p.jobs.includes(x)) l.told.delete(x);
    // One that may speak of Claude Code hears so at once, not only when there is something to do.
    const news = !l.knows && (this.later(person).length > 0 || l.off.length > 0);
    l.knows = true;
    const reply = this.replyTo(l, unknown) ?? (news ? { v: CONNECT_VERSION, jobs: [], stop: [] } : undefined);
    this.tick();
    if (reply) this.reply(l, res, reply);
    else {
      const timer = setTimeout(() => this.letGo(l), MOST.holdMs);
      const held = { res, timer };
      l.held = held;
      res.once("close", () => {
        clearTimeout(timer);
        if (l.held === held) delete l.held;
      });
    }
    if (!l.connected || other || asksOther) (l.connected = true), this.o.changed(person);
  }

  /** Whether that person may use that one here. */
  private may = (person: string, ai: ConnectAi): boolean => this.o.offered(person) && (!CONNECT_LATER.includes(ai) || this.later(person).includes(ai));
  private later = (person: string): ConnectAi[] => laterFor(person, (p) => !!this.o.claude?.(p));
  /** False too while the list can't be read. */
  private turned(l: Link): boolean {
    try {
      return this.offOn(l.id).join() !== l.off.join();
    } catch {
      return false;
    }
  }
  private offOn = (link: string): ConnectAi[] => this.o.off?.(link) ?? [];
  /** Its person turned one on or off (Q0571): what goes on with one that is off now ends, and the program hears of it. On is no more than not off: whether it starts is asked there. */
  private switched(l: Link): void {
    const was = l.off;
    l.off = this.offOn(l.id);
    l.ais = l.ais.filter((a) => !l.off.includes(a.ai));
    for (const a of was) if (!l.off.includes(a)) l.soon.add(a);
    for (const a of l.off) l.soon.delete(a);
    for (const j of [...this.jobs.values()]) if (j.link === l.id && l.off.includes(j.job.ai)) this.over(j, `${CONNECT_AIS[j.job.ai]} was turned off in Your account.${j.run ? ` ${maybe}` : ""}`, false, "off");
    this.letGo(l);
    this.o.changed(l.person);
  }
  private reply(l: Link, res: ServerResponse, r: NextReply): void {
    const more = this.later(l.person);
    send(res, { ...r, ...(more.length ? { more } : {}), ...(l.off.length ? { off: l.off } : {}) } satisfies NextReply);
  }
  /** What a program has to hear now, if anything. */
  private replyTo(l: Link, unknown: readonly string[] = []): NextReply | undefined {
    const now = this.now();
    // Another program may be there now than when it was asked for.
    if (!knowsWords(l.program)) for (const j of [...this.jobs.values()]) if (j.link === l.id && j.job.words && !j.run) this.over(j, undefined, false, "old");
    const theirs = [...this.jobs.values()].filter((j) => j.link === l.id);
    const jobs = theirs.filter((j) => !j.run && !j.stopping && now - (j.offeredAt ?? -Infinity) >= AGAIN_MS);
    const stop = [...theirs.filter((j) => j.run && j.stopping).map((j) => j.job.id), ...unknown].filter((x) => now - (l.told.get(x) ?? -Infinity) >= AGAIN_MS);
    if (!jobs.length && !stop.length) return undefined;
    for (const j of jobs) j.offeredAt = now;
    for (const x of stop) l.told.set(x, now);
    return { v: CONNECT_VERSION, jobs: jobs.map((j) => j.job), stop };
  }
  /** Ends the held request: with something for it, or so that it asks again. */
  private letGo(l: Link, how?: () => void): void {
    const h = l.held;
    if (!h) return;
    clearTimeout(h.timer);
    if (how) how();
    else this.reply(l, h.res, { v: CONNECT_VERSION, jobs: [], stop: [] });
    delete l.held;
  }
  private wake(id: string): void {
    const l = this.links.get(id);
    if (!l?.held) return;
    const reply = this.replyTo(l);
    if (reply) this.letGo(l, () => this.reply(l, l.held!.res, reply));
  }

  private tell(res: ServerResponse, id: string, t: z.infer<typeof Tell>): void {
    const now = this.now(), l = this.links.get(id), j = this.jobs.get(t.job);
    if (this.loose.get(t.job) === id && l?.run === t.run && t.said.some((s) => s.type === "done" || s.type === "error")) this.loose.delete(t.job);
    // Another computer's job is one that isn't there.
    if (!l || l.run !== t.run || !j || j.link !== id || (j.run ? j.run !== t.run : t.n !== 1)) return refuse(res, "gone", "This work is over in Qixi");
    if (tooMany(l.tells, now, MOST.tellPerMinute)) return refuse(res, "slow", "Too many requests", { "retry-after": "5" });
    l.heard = j.heard = now;
    if (t.n > j.n) {
      if (t.n !== j.n + 1) return refuse(res, "bad", "Some of it is missing");
      const first = t.n === 1;
      if (first !== t.said.some((s) => s.type === "taken") || (first && t.said.length !== 1)) return refuse(res, "bad", "First a job is taken, and only once");
      // Stopped before anybody took it: it never starts.
      if (first && j.stopping) return this.over(j), refuse(res, "gone", "This work is over in Qixi");
      if (first) (j.run = t.run), (j.takenAt = now);
      j.n = t.n;
      for (const s of t.said) if (this.jobs.has(t.job)) this.heard(j, s);
    }
    if (j.stopping) l.told.set(t.job, now);
    send(res, j.stopping && this.jobs.has(t.job) ? { stop: true } : {});
  }

  private heard(j: Job, s: ConnectSaid): void {
    const ai = CONNECT_AIS[j.job.ai];
    // For a room it has no tool: one that names one isn't what was asked for. What it calls the conversation is kept nowhere.
    if (j.job.words && (s.type === "tool" || s.type === "toolDone")) return this.over(j, undefined, false, "failed");
    if (j.job.words && s.type === "conversation") return;
    if (s.type === "starting") j.emit({ type: "info", text: `Starting ${ai} on your computer…` });
    else if (s.type === "model") {
      const m = plain(s.model, 60), l = this.links.get(j.link), a = l?.ais.find((x) => x.ai === j.job.ai);
      j.model?.(m);
      if (!m || !l || !a || a.model === m) return;
      l.models.set(j.job.ai, m);
      l.ais = l.ais.map((x) => (x === a ? { ...a, model: m } : x));
      this.o.changed(l.person);
    }
    else if (s.type === "conversation") j.conversation?.(s.id);
    else if (s.type === "tool" && !j.tools.has(s.id) && j.tools.size < 2000) j.tools.add(s.id), j.emit({ type: "tool_call", id: `${j.job.id}:${s.id}`, name: s.name, args: {} });
    else if (s.type === "toolDone" && j.tools.has(s.id)) j.emit({ type: "tool_result", id: `${j.job.id}:${s.id}`, text: s.ok ? "Done" : "It didn't work", isError: !s.ok });
    else if (s.type === "text" && s.text.trim()) {
      if ((j.letters += s.text.length) > MOST.answer) return this.over(j, `The answer became too long, so Qixi ended it. ${maybe}`, false, "failed");
      j.emit({ type: "text", text: s.text.replace(/[^\P{Cc}\n\t]/gu, "") });
    } else if (s.type === "done") this.over(j, undefined, true);
    // The person's own Stop needs no reason.
    else if (s.type === "error") this.over(j, s.kind === "stopped" && j.stopping ? undefined : `${FAULT[s.kind](ai)}${plain(s.says ?? "", 300) ? `${PROGRAM_SAYS}“${plain(s.says!, 300)}”` : ""}`, true, s.kind);
  }

  // ---- The chat's side ----

  /** Whether they may choose it; none named: any. */
  offers = (person: string, ai?: ConnectAi): boolean => (ai ? this.may(person, ai) : this.o.offered(person));
  /** What a person's page shows of their computers. */
  mine(person: string): ConnectMine | undefined {
    if (!this.o.offered(person)) return undefined;
    const l = this.linkOf(person);
    return { has: this.o.has(person), ...(this.may(person, "claude") ? { claude: true as const } : {}), connected: !!l, ais: l?.ais ?? [], ...(l ? { computers: this.linksOf(person).map((x) => this.shown(x)) } : this.isOld(person) ? { why: OLD, old: this.oldOf(person) } : {}) };
  }
  private shown(l: Link): ConnectComputer {
    const there = l.ais.some((a) => a.ai === "antigravity" && a.state !== "missing"), says = l.asks.includes("antigravity") ? "asks" : l.off.includes("antigravity") ? "off" : there || l.soon.has("antigravity") ? "on" : undefined;
    const notInRooms = !this.o.rooms?.() ? [] : l.ais.filter((a) => a.state === "ready" && this.roomFault(l.person, a.ai) === "old").map((a) => a.ai);
    const before = !says && olderThan(l.program, CONNECT_SWITCH_FROM);
    const needs = !this.o.hands?.() ? [] : [
      ...(this.may(l.person, "claude") && olderThan(l.program, KNOWS_CLAUDE) ? ["Claude Code"] : []),
      ...(before ? ["Antigravity"] : []),
    ];
    return { id: l.id, ais: l.ais, ...(says ? { antigravity: says } : {}), ...(notInRooms.length ? { notInRooms } : {}), ...(needs.length ? { newer: needs.join(", ").replace(/, (?=[^,]*$)/, " and ") } : {}), ...(before ? { before } : {}) };
  }
  /** The jobs this computer has taken, of those that have a key. `asked`: the chat of one that goes on; none: it is over or being stopped, though its AI may not know. */
  working(link: string): { id: string; asked?: string }[] {
    return [...[...this.jobs.values()].filter((j) => j.link === link && j.run && !j.job.words).map((j) => ({ id: j.job.id, ...(j.stopping ? {} : { asked: j.asked }) })), ...[...this.loose].filter(([, l]) => l === link).map(([id]) => ({ id }))];
  }
  /** Which AI answers when none was picked: the first that can. */
  pick(person: string, wanted?: ConnectAi): ConnectAi {
    const ais = this.linkOf(person)?.ais ?? [];
    return wanted ?? (ais.find((a) => a.state === "ready") ?? ais.find((a) => a.state === "signedOut") ?? ais[0])?.ai ?? "codex";
  }
  /** Why nothing can be asked now, in the person's words; undefined: it can. */
  why(person: string, wanted?: ConnectAi): string | undefined {
    if (!this.o.offered(person)) return "This Qixi doesn't offer that";
    if (wanted && !this.may(person, wanted)) return NOT_OFFERED;
    if (!this.o.has(person)) return "Connect your computer first, in Your account";
    const l = this.linkOf(person, wanted);
    if (!l) return this.isOld(person) ? OLD : away;
    if (wanted && !l.ais.some((a) => a.ai === wanted && a.state !== "missing")) {
      const theirs = this.linksOf(person);
      if (theirs.some((x) => x.off.includes(wanted))) return offFor(wanted);
      if (theirs.some((x) => x.asks.includes(wanted))) return asksFor(wanted);
    }
    const ai = this.pick(person, wanted), state = l.ais.find((a) => a.ai === ai)?.state ?? "missing";
    if (ai === "claude" && !l.ais.some((a) => a.ai === ai)) return olderThan(l.program, KNOWS_CLAUDE) ? NOT_KNOWN : "Your computer still looks for Claude Code. Try again in a moment";
    return state === "ready" ? undefined : STATE[state](CONNECT_AIS[ai]);
  }
  private isOld(person: string): boolean {
    return this.oldOf(person).length > 0;
  }
  private oldOf(person: string): string[] {
    const theirs: string[] = [];
    for (const id of [...this.old]) {
      const p = this.o.person(id);
      if (p === undefined) this.old.delete(id);
      else if (personKey(p) === personKey(person)) theirs.push(id);
    }
    return theirs;
  }
  /** Their computer that is there, one that has the AI first; the one that was heard from last, of several. */
  private linkOf(person: string, ai?: ConnectAi): Link | undefined {
    const ready = (l: Link) => Number(l.ais.some((a) => a.state === "ready" && (!ai || a.ai === ai)));
    return this.linksOf(person).sort((a, b) => ready(b) - ready(a) || b.heard - a.heard)[0];
  }
  private linksOf = (person: string): Link[] => [...this.links.values()].filter((l) => personKey(l.person) === personKey(person) && this.here(l) && this.o.person(l.id) !== undefined);
  private here = (l: Link): boolean => !!l.held || this.now() - l.heard < MOST.awayMs;

  /**
   * One message of a person to the AI on their computer: `text` as they wrote it. Ends when the AI has, or when nobody can know any more. Throws,
   * in words, when it doesn't come to an answer.
   */
  async run(person: string, ask: { chat: string; asked: string; ai: ConnectAi; text: string; conversation?: string | undefined }, o: { signal: AbortSignal; emit(e: ChatEvent): void; conversation(id: string): void; model(name: string): void }): Promise<void> {
    const no = this.why(person, ask.ai);
    if (no) throw new Error(no);
    if (ask.text.length > MOST.message) throw new Error("That message is too long for your computer's AI: make it shorter");
    const now = this.now(), mine = this.jobsOf(person, false);
    if (mine.some((j) => j.job.chat === ask.chat)) throw new Error("Your computer still works on the message before");
    if (mine.length >= MOST.jobsAtOnce) throw new Error(`Your computer works in ${MOST.jobsAtOnce} chats already: wait for one of them, or stop it`);
    const lately = (this.lately.get(personKey(person)) ?? []).filter((t) => now - t < 3600_000);
    if (lately.length >= MOST.jobsPerHour) throw new Error(`That was ${MOST.jobsPerHour} messages to your computer in an hour: wait a little`);
    this.lately.set(personKey(person), [...lately, now]);
    const l = this.linkOf(person, ask.ai)!, [on, conversation] = splitOnce(ask.conversation);
    const job: ConnectJob = { id: `job-${randomBytes(12).toString("base64url")}`, chat: ask.chat, ai: ask.ai, text: ask.text, ...(on === l.id && conversation ? { conversation } : {}), minutes: MOST.jobMinutes };
    await this.give(l, job, ask.asked, o);
  }
  private jobsOf = (person: string, words: boolean): Job[] => [...this.jobs.values()].filter((j) => !!j.job.words === words && personKey(this.links.get(j.link)?.person ?? "") === personKey(person));
  private give(l: Link, job: ConnectJob, asked: string, o: { signal: AbortSignal; emit(e: ChatEvent): void; conversation(id: string): void; model(name: string): void }): Promise<void> {
    return new Promise<void>((done, failed) => {
      const stop = () => {
        const j = this.jobs.get(job.id);
        if (!j || j.stopping) return;
        j.stopping = this.now();
        if (!j.run) return this.over(j); // nobody took it: nothing to end
        this.wake(l.id);
      };
      this.jobs.set(job.id, {
        job, asked, link: l.id, at: this.now(), heard: this.now(), n: 0, letters: 0, tools: new Set(), emit: o.emit,
        conversation: (id) => o.conversation(`${l.id}|${id}`), model: o.model,
        end: (why, fault) => {
          o.signal.removeEventListener("abort", stop);
          // After a Stop the chat drops what goes wrong, so it is said as a line.
          if (job.words && (why || fault !== "stopped")) failed(new Told(ROOM_SAYS[fault](CONNECT_AIS[job.ai], l.person)));
          else if (why && o.signal.aborted) o.emit({ type: "info", text: why }), done();
          else if (why) failed(new Error(why));
          else done();
        },
      });
      o.signal.addEventListener("abort", stop, { once: true });
      if (o.signal.aborted) return stop();
      this.wake(l.id);
      this.tick();
    });
  }

  // ---- For a shared room (Q0570) ----

  /** The AIs that person has there, also while their computer is away. */
  named(person: string): ConnectAi[] {
    if (!this.o.offered(person) || !this.o.has(person)) return [];
    const now = this.linkOf(person)?.ais.filter((a) => a.state !== "missing").map((a) => a.ai);
    return (now ?? this.had.get(personKey(person)) ?? []).filter((ai) => this.may(person, ai));
  }
  /** Why it can't answer in a room now, for everybody there to read; undefined: it can. */
  notInRoom(person: string, ai: ConnectAi): string | undefined {
    const who = this.called(person), f = this.roomFault(person, ai);
    if (ai === "claude") return `Claude Code on ${who}'s computer answers only ${who}'s own chat`;
    return f === "none" ? `Qixi Connect isn't there for ${who}` : f === "notOn" ? `${who}'s computer isn't connected: it may be off or asleep` : f && ROOM_SAYS[f](CONNECT_AIS[ai], who);
  }
  private called = (person: string): string => this.linksOf(person)[0]?.person ?? person;
  /** The one place that says whether it can answer in a room: the call, Your account and the room's box all ask here (Q0571). */
  private roomFault(person: string, ai: ConnectAi): RoomFault | "none" | "notOn" | undefined {
    if (ai === "claude") return undefined; // never in a room, whatever its version
    if (!this.may(person, ai) || !this.o.has(person)) return "none";
    const l = this.roomLink(person, ai);
    if (!l) return this.isOld(person) ? "old" : "notOn";
    const state = l.ais.find((a) => a.ai === ai)?.state ?? "missing";
    if (state === "missing" && this.linksOf(person).some((x) => x.off.includes(ai))) return "off";
    if (state === "missing" && this.linksOf(person).some((x) => x.asks.includes(ai))) return "asks";
    return state !== "ready" ? (state === "missing" ? "notInstalled" : "notSignedIn") : knowsWords(l.program) ? undefined : "old";
  }
  /** Whether an update would let it answer in rooms; of an answer that ended with `why`: whether that was it, and how it is now. */
  outdated(person: string, ai: ConnectAi, why?: string): "old" | "updated" | undefined {
    if (why !== undefined && why !== ROOM_SAYS.old(CONNECT_AIS[ai], this.called(person))) return undefined;
    const f = this.roomFault(person, ai);
    return f === "old" ? "old" : why !== undefined && f === undefined ? "updated" : undefined;
  }
  /** The model it answered with last, as the program says. */
  modelOf = (person: string, ai: ConnectAi): string | undefined => this.roomLink(person, ai)?.ais.find((a) => a.ai === ai)?.model;
  /** Of several computers the one that can. */
  private roomLink(person: string, ai: ConnectAi): Link | undefined {
    const can = (l: Link) => (l.ais.some((a) => a.ai === ai && a.state === "ready") ? 2 : 0) + Number(knowsWords(l.program));
    return this.linksOf(person).sort((a, b) => can(b) - can(a) || b.heard - a.heard)[0];
  }
  /**
   * One answer in words for a room. The program is given no key, no conversation and no address of Qixi, and says in `ConnectJob.words` why. Its place is
   * not one of the person's own chat; a question over that waits, for as long as whoever asks does. Throws `Told`.
   */
  async words(person: string, ai: ConnectAi, text: string, signal: AbortSignal): Promise<{ text: string; model?: string }> {
    while (!signal.aborted && this.jobsOf(person, true).length >= MOST.wordsAtOnce) await new Promise<void>((go) => {
      const next = () => (this.queue.delete(next), signal.removeEventListener("abort", next), go());
      this.queue.add(next);
      signal.addEventListener("abort", next, { once: true });
    });
    if (signal.aborted) throw new Told("It was stopped");
    const no = this.notInRoom(person, ai);
    if (no) throw new Told(no);
    if (text.length > MOST.message) throw new Told("The messages here are too long for it");
    const l = this.roomLink(person, ai)!, said: string[] = [];
    let model: string | undefined;
    const job: ConnectJob = { id: `job-${randomBytes(12).toString("base64url")}`, chat: `room-${randomBytes(12).toString("base64url")}`, ai, text, minutes: MOST.wordsMinutes, words: true };
    await this.give(l, job, "", { signal, emit: (e) => void (e.type === "text" && said.push(e.text)), conversation: () => undefined, model: (m) => (model = m || undefined) });
    return { text: said.join("\n\n"), ...(model ? { model } : {}) };
  }

  /** `said`: the program itself said that it is over; else it has to hear so. */
  private over(j: Job, why?: string, said = false, fault: RoomFault = said ? "stopped" : "lost"): void {
    if (!this.jobs.delete(j.job.id)) return;
    // One without a key can't call here any more either.
    if (j.run && !said && !j.job.words) this.loose.set(j.job.id, j.link);
    j.end(why, fault);
    for (const next of [...this.queue]) next();
    const l = j.run && !said ? this.links.get(j.link) : undefined;
    if (l?.held && l.run === j.run) this.letGo(l, () => this.reply(l, l.held!.res, { v: CONNECT_VERSION, jobs: [], stop: [j.job.id] }));
  }

  /** The time went on, or somebody was signed out. */
  look(): void {
    const now = this.now();
    for (const j of [...this.jobs.values()]) {
      const l = this.links.get(j.link);
      if (!l || !this.still(j.link)) this.over(j, `Your computer isn't connected to Qixi any more.${j.run ? ` ${maybe}` : ""}`);
      else if (!j.run) {
        if (now - j.at >= MOST.takeMs) this.over(j, `${away} Your message wasn't started.`, false, "away");
        else this.wake(j.link);
      } else if (j.stopping && now - j.stopping >= STOP_MS) this.over(j, `Your computer hasn't said that it stopped. ${maybe}`);
      else if (now - Math.max(j.heard, this.here(l) ? l.heard : 0) >= MOST.lostMs) this.over(j, `Your computer went away while it worked. ${maybe}`);
      else if (now - j.takenAt! >= (MOST.jobMinutes + 1) * 60_000) this.over(j, FAULT.tooLong(CONNECT_AIS[j.job.ai]), false, "tooLong");
      else if (j.stopping) this.wake(j.link);
    }
    for (const l of [...this.links.values()]) {
      const ended = !this.still(l.id);
      if (ended && l.held) this.letGo(l, () => refuse(l.held!.res, this.o.person(l.id) === undefined ? "ended" : "off", "This computer isn't connected to Qixi any more"));
      if (!ended && this.turned(l)) this.switched(l);
      const here = !ended && this.here(l);
      if (ended || now - l.heard > FORGET_MS) {
        this.links.delete(l.id);
        for (const [x, link] of this.loose) if (link === l.id) this.loose.delete(x);
      }
      if (l.connected !== here) (l.connected = here), this.o.changed(l.person);
    }
    for (const [p, at] of this.lately) if (at.every((t) => now - t >= 3600_000)) this.lately.delete(p);
    if (this.links.size || this.jobs.size) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }
  private tick(): void {
    this.timer ??= setInterval(() => this.look(), LOOK_MS).unref();
  }

  /** The server stops: a program asks again soon, and hears then that its jobs are gone. */
  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const j of [...this.jobs.values()]) this.over(j, `Qixi was started again while your computer worked. ${maybe}`, false, "closed");
    for (const l of this.links.values()) this.letGo(l);
    this.links.clear();
    this.loose.clear();
  }

  /** A chat's model that is the AI on `person`'s computer. */
  model(person: string, ai: ConnectAi, chat: string, asked: string): ChatModel & { answeredBy(): string } {
    return new ComputerModel(this, person, ai, chat, asked);
  }
}

/** One chat with the AI on a person's computer. It gets their words and nothing of what the chat's other AIs are told. */
class ComputerModel implements ChatModel {
  private readonly host: ConnectHost;
  private readonly person: string;
  private readonly ai: ConnectAi;
  /** For the program: the same for one chat, and nothing can be read off it. */
  private readonly chat: string;
  /** For Qixi: where its AI works. */
  private readonly asked: string;
  private conversation: string | undefined;
  private model: string | undefined;

  constructor(host: ConnectHost, person: string, ai: ConnectAi, chat: string, asked: string) {
    this.asked = asked;
    this.chat = `chat-${createHash("sha256").update(chat).digest("base64url").slice(0, 16)}`;
    this.host = host;
    this.person = person;
    this.ai = ai;
  }
  async send(text: string, ctx: TurnContext, images?: ChatImage[]): Promise<void> {
    if (images?.length) throw new Error(NO_PICTURES);
    await this.host.run(this.person, { chat: this.chat, asked: this.asked, ai: this.ai, text, conversation: this.conversation }, { signal: ctx.signal, emit: ctx.emit, conversation: (id) => (this.conversation = id), model: (m) => (this.model = m || undefined) });
  }
  /** Its tools aren't the chat's: so the chat never asks it anything by itself. */
  callsTools(): boolean {
    return false;
  }
  reset(): void {
    this.conversation = undefined;
  }
  conversationId(): string | undefined {
    return this.conversation;
  }
  resume(id: string): void {
    this.conversation = id;
  }
  /** As the program says it, for the history. */
  answeredBy(): string {
    return `${CONNECT_AIS[this.ai]}, ${this.model ? `model “${this.model}” as the program on their computer says` : "model not reported"}`;
  }
}

/** Words of the program's own, in one line of plain text: nothing that breaks a line, hides, turns or draws, nor ends the quotation. */
const plain = (s: string, most: number) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\s]+/gu, " ").replace(/[`*“”„"]/g, "'").trim().slice(0, most);
const splitOnce = (s: string | undefined): [string?, string?] => {
  const i = s?.indexOf("|") ?? -1;
  return i < 0 ? [] : [s!.slice(0, i), s!.slice(i + 1)];
};
/** Counts one; whether it is too many in this minute. */
function tooMany(at: number[], now: number, most: number): boolean {
  while (at.length && now - at[0]! >= 60_000) at.shift();
  if (at.length >= most) return true;
  at.push(now);
  return false;
}
async function bodyOf(req: IncomingMessage, most: number): Promise<string | undefined | null> {
  const parts: Buffer[] = [];
  let size = 0;
  const late = setTimeout(() => req.destroy(), 20_000);
  try {
    for await (const b of req.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      if ((size += b.length) > most) return undefined;
      parts.push(b);
    }
    return Buffer.concat(parts).toString("utf8");
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}
function send(res: ServerResponse, body: unknown): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(200, HEAD);
  res.end(JSON.stringify(body));
}
