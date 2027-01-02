/**
 * The shared task list (Q0125): `tasks.*`, for the page and for agents' tools alike. Nothing here knows what a circuit
 * is: `TasksHost` says what a link is about, runs the checks and reads what was changed.
 *
 * - Who does something is what the session knows of the connection, asked anew at every call.
 * - A person adds, gives, accepts and sends back. An agent suggests, takes what it is given or may choose, hands in and
 *   says what it thinks of others' work. It never adds, never accepts, and never judges its own.
 * - A taking is a lease with a number that only goes up. It holds until somebody else takes the task; a hand-in with an
 *   older number is refused.
 * - Whether and what an agent may choose is asked of its person's setting here, not of the agent.
 * - An agent isn't given the words of a task it doesn't have, nor of one sent back to it by somebody else before its
 *   person gave it again.
 * - A person may give a task to one of their programs by its name. Then it is that one's alone: to the others it is as somebody else's.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type Actor, PERSON_COLOURS, type Task, TASK_KINDS, TASK_LIMITS as MOST, TASK_STATES, type TaskChange, type TaskCheck, type TaskChoosing, type TaskCounts, type TaskKind, type TaskLink, type TaskMay,
  TASKS_PER_DAY, type TasksMethods, type TaskWho,
} from "@zhinu/core";
import { line, ODD, type RoomsHost, type RoomsWho } from "../rooms/rooms.ts";
import { KEYLESS } from "../rooms/program-name.ts";
import { sameWhom, type Whom, whomKey } from "../rooms/store.ts";
import { notConfirmed } from "../access/new-browser.ts";
import { answered, type Doer, doerKey, isFor, type KeptTask, sameDoer, type TaskBook, type TaskEvent } from "./log.ts";
import { TaskFiles, TaskPeople, TASKS_DIR, type TaskStore } from "./store.ts";

/** Somebody, or their agent, had it from then to then. */
export interface Span {
  by: Doer;
  from: string;
  to: string;
}
export interface TasksHost extends Pick<RoomsHost, "settings" | "kb" | "who" | "isNew" | "people" | "connected"> {
  /** To the people's pages: how many there are, and whose notice changed. */
  tell(counts: TaskCounts, cells: string[]): void;
  /** To this person's agents, or one connection: there is something to ask `tasks.hint` for. */
  nudge(to: { who: Whom & { programId?: string } } | { connection: string }, counts: TaskCounts): void;
  /** This person's programs, by the names an @ has for them in rooms (Q0220). */
  programs?(w: Whom): { id: string; name: string }[];
  /** Something was given: whoever listens (Q0124) is asked for anew (`Tasks.given`). */
  wake?(): void;
  /** What a person's words for a place mean, if they plainly mean one thing: "george-test, D1". */
  find(where: string): TaskLink | undefined;
  /** A link somebody's page or agent gave, if it is there: with the name it has here. */
  known(link: TaskLink): TaskLink | undefined;
  /** The checks there are for these, run now. */
  check(links: readonly TaskLink[]): Promise<TaskCheck[]>;
  /** What was changed in it, for each time somebody had it; undefined: that can't be listed. */
  changes(link: TaskLink, spans: readonly Span[]): { at: string; text: string }[][] | undefined;
}

/** `unsure`: in a browser that isn't known to be theirs (Q0117). */
type TasksWho = RoomsWho & { unsure?: true };
type Caller = { id: string; actor: Actor };
type Handlers = { [M in keyof TasksMethods]: (p: TasksMethods[M]["params"], c: Caller) => Promise<TasksMethods[M]["result"]> };

const NO_TASK = "There is no such task";
const LOST = "This task isn't yours any more: somebody took it over, or it was handed in or given back. Nothing was written down. tasks_read shows what you have; what you did in the cells is there still";
const QUIET_MS = MOST.quietMinutes * 60_000, HEARD_MS = MOST.heardMinutes * 60_000;
/** Pages are told at most this often. */
const TELL_MS = 1000;
/** Lines of changes shown for one cell. */
const LINES = 200;
/** What one person's agents were told of, kept so that none is told twice. */
const TOLD = 300;
const text = (s: unknown, most: number): string => {
  const t = typeof s === "string" ? s.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim() : "";
  if (t.length > most) throw new Error(`That is ${t.length} characters, and it may have ${most}`);
  return t;
};
const doer = (w: TasksWho): Doer => ({ name: w.name, ...(w.person !== undefined ? { person: w.person } : {}), ...("unsure" in w && w.unsure ? { unsure: true as const } : {}), ...(w.program !== undefined ? { agent: true, program: w.program, ...(w.programId !== undefined ? { programId: w.programId } : {}) } : {}) });
/** That person's agent, whichever program that is. */
const agentOf = (w: Whom): Doer => ({ name: w.name, ...(w.person !== undefined ? { person: w.person } : {}), agent: true });
const kindOf = (k: unknown): TaskKind | undefined => TASK_KINDS.find((x) => x === k);

/**
 * Who may be told of this task: the agents that wait, are allowed to choose it and have nothing to do. A few by chance,
 * not all, each a little later than the other, or a thousand would ask at once for one task. Those who aren't told find
 * it when they next ask. Nobody calls this yet: only who was given a task is woken (`Tasks.given`), never many for one that is open.
 */
export function whoMayBeTold<W extends Whom>(task: Pick<KeptTask, "state" | "kind" | "person" | "suggested" | "gave">, waiting: readonly W[], may: (w: W) => boolean, chance: () => number = Math.random): { who: W; afterMs: number }[] {
  if (task.state !== "open" || !task.kind || task.person || task.suggested) return [];
  const left = waiting.filter((w) => !task.gave.some((g) => sameWhom(g, w)) && may(w)), out: { who: W; afterMs: number }[] = [];
  while (left.length && out.length < MOST.told) {
    const [who] = left.splice(Math.floor(chance() * left.length), 1);
    for (let i = left.length - 1; i >= 0; i--) if (sameWhom(left[i], who)) left.splice(i, 1); // one of theirs is enough
    out.push({ who: who!, afterMs: Math.floor(chance() * MOST.toldSeconds * 1000) });
  }
  return out;
}

export class Tasks {
  private readonly host: TasksHost;
  private kept: { kb: string; store: TaskStore } | undefined;
  private readonly peoples: TaskPeople;
  private readonly now: () => number;
  /** When each person's agents last asked for something, by program: a sign of life for what they have. */
  private heard = new Map<string, number>();
  private did = new Map<string, number[]>();
  /** Takings each connection has been told of, and what it is told next. */
  private toldHere = new Map<string, { had: Set<string>; next: Map<string, { task: string; link: TaskLink }> }>();
  private toldGiven = new Map<string, Set<string>>();
  /** What each person's agents were asked to look at and have read. */
  private looked = new Map<string, Set<string>>();
  private checking = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  private telling: { cells: Set<string>; timer?: ReturnType<typeof setTimeout>; last: number } = { cells: new Set(), last: 0 };
  private closed = false;

  constructor(host: TasksHost, now: () => number = Date.now) {
    this.host = host;
    this.now = now;
    this.peoples = new TaskPeople(join(host.settings, "rooms", "tasks.json"));
  }

  private store(): TaskStore {
    const kb = this.host.kb();
    if (!kb) throw new Error("The task list belongs to a knowledge base, and none is open here");
    if (this.kept?.kb !== kb) this.kept = { kb, store: new TaskFiles(join(kb, TASKS_DIR)) };
    return this.kept.store;
  }
  private who(c: Caller): TasksWho {
    const w = this.host.who(c.id);
    if (!w) throw new Error("Qixi doesn't know which person this is for, so the task list is closed to it");
    // Kept with what it writes: an agent reads whose words a task has.
    return this.host.isNew?.(c.id) ? { ...w, unsure: true } : w;
  }
  private counts(book: TaskBook): TaskCounts {
    return Object.fromEntries(TASK_STATES.map((s) => [s, book.count(s)])) as TaskCounts;
  }

  // ---- As one reader sees it ---------------------------------------------------------------------------------

  private left(d: Whom, people = this.host.people()): boolean {
    return !!people && !people.some((p) => sameWhom(p, d));
  }
  /** `one`: it is that program's alone, so it goes by its name. */
  private shownWho(d: Doer, w: RoomsWho, one = d.programId !== undefined): TaskWho {
    const people = this.host.people(), i = people?.findIndex((p) => sameWhom(p, d)) ?? 0;
    return {
      name: d.name, colour: (Math.max(0, i) % PERSON_COLOURS) + 1, ...(d.agent ? { agent: { ...(d.program !== undefined ? { program: d.program } : {}), ...(one ? { one: true as const } : {}), ...(w.program !== undefined && sameWhom(d, w) && d.programId !== undefined && d.programId !== w.programId ? { other: true as const } : {}) } } : {}), ...(sameWhom(d, w) ? { you: true } : {}), ...(d.unsure ? { unconfirmed: true } : {}), ...(this.left(d, people) ? { left: true } : {}),
    };
  }
  /** The last sign of life of who has it, for an agent. */
  private lastHeard(h: NonNullable<KeptTask["holder"]>): number {
    // Not before it has looked at it: that its program runs says nothing of this task.
    const mine = h.heard !== undefined && h.program !== undefined ? this.heard.get(`${whomKey(h)}|${h.programId ?? h.program}`) : undefined;
    return Math.max(Date.parse(h.heard ?? h.since), mine !== undefined && mine > Date.parse(h.since) ? mine : 0);
  }
  /** An agent without a sign of life, or somebody who isn't here any more. A person who took one keeps it: they said so themselves. */
  private quiet(t: KeptTask): boolean {
    const h = t.holder;
    return t.state === "work" && !!h && (this.left(h) || this.ended(h) || (!!h.agent && this.now() - this.lastHeard(h) >= QUIET_MS));
  }
  /** The key of the program it was given to is no more: nobody else hands it in. */
  private ended(h: Doer): boolean {
    if (h.programId === undefined || h.programId.startsWith(KEYLESS) || !this.host.programs) return false;
    try {
      return !this.host.programs(h).some((p) => p.id === h.programId);
    } catch {
      return false; // the list can't be read just now
    }
  }
  /** Asked what it thinks of this, and it hasn't said. */
  private asks(t: KeptTask, me: Doer): boolean {
    return t.asked.some((x) => isFor(x, me) && !answered(t, x));
  }
  /** Those of this person's programs that they may ask by name to look at it. */
  private lookers(t: KeptTask, w: RoomsWho): string[] {
    if (w.program !== undefined || w.level === "viewer" || t.state !== "check" || t.asked.some((x) => sameWhom(x, w) && x.programId === undefined)) return [];
    return (this.host.programs?.(w) ?? []).filter((p) => !t.asked.some((x) => sameWhom(x, w) && x.programId === p.id) && this.mayJudge(t, { ...agentOf(w), programId: p.id })).map((p) => p.name);
  }
  /** One of a person's own programs, by its name in rooms. */
  private one(w: RoomsWho, name: unknown): Doer {
    if (name === undefined) return agentOf(w);
    const said = line(name, 80).toLowerCase(), p = (this.host.programs?.(w) ?? []).find((x) => x.name.toLowerCase() === said);
    if (!p) throw new Error("You have no program of that name: Your account shows those that you added");
    return { ...agentOf(w), program: p.name, programId: p.id };
  }
  /** Whether an agent is given the words: what it has, was asked to look at, handed in or suggested. */
  private knows(t: KeptTask, w: RoomsWho): boolean {
    if (w.program === undefined) return true;
    const me = doer(w);
    if (t.state === "work") return isFor(t.holder, me) && !t.holder!.waits;
    return (t.state === "check" && t.asked.some((x) => isFor(x, me))) || (t.state !== "open" && (t.holder?.programId !== undefined ? isFor : sameDoer)(t.handed?.by, me)) || (!!t.suggested && sameDoer(t.by, me));
  }
  private may(t: KeptTask, w: RoomsWho): TaskMay[] {
    if (w.program !== undefined || w.level === "viewer") return [];
    const owns = w.level === "owner", mine = sameWhom(t.holder, w), drop = owns || sameWhom(t.by, w) ? (["drop"] as const) : [];
    if (t.suggested) return ["add", "drop"];
    if (t.state === "open") return ["take", ...(t.person ? [] : (["give"] as const)), "ask", ...drop];
    if (t.state === "check") return ["accept", "send", ...((this.mayJudge(t, agentOf(w)) && !t.asked.some((x) => sameWhom(x, w))) || this.lookers(t, w).length ? (["look"] as const) : []), "ask"];
    if (t.state === "done") return [];
    if (t.holder?.waits && mine) return ["give", "over", "back", "ask"];
    if (this.quiet(t)) return ["over", ...(mine && t.holder?.agent ? (["give"] as const) : []), "free", "ask"];
    if (mine) return [...(t.holder?.agent ? [] : (["finish"] as const)), "back", "ask"];
    return owns ? ["free", "ask"] : ["ask"];
  }
  /**
   * An agent never checks its own work, nor what another program of the same person's did, unless that person asks this one by name: then
   * it is an opinion that says so. Never one that had the task itself, nor where it isn't known which program did it.
   */
  private mayJudge(t: KeptTask, d: Doer): boolean {
    if (!t.handed?.by.agent || !sameWhom(t.handed.by, d)) return true;
    return d.programId !== undefined && t.handed.by.programId !== undefined && ![t.handed.by, ...t.spans.map((s) => s.by)].some((b) => b.agent && sameWhom(b, d) && b.programId === d.programId);
  }
  private shown(t: KeptTask, w: RoomsWho): Task {
    const who = (d: Doer, one?: boolean) => this.shownWho(d, w, one), h = t.state === "work" ? t.holder : undefined, changes = t.changes, look = this.lookers(t, w), waiting = t.state === "check" ? t.asked.filter((x) => !answered(t, x)) : [];
    return {
      id: t.id, list: t.list, state: t.state, at: t.at, by: who(t.by), title: t.title, where: t.where, links: t.links, until: t.until, lease: t.lease, may: this.may(t, w),
      ...(t.kind ? { kind: t.kind } : {}), ...(t.person ? { person: true } : {}), ...(t.suggested ? { suggested: true } : {}),
      ...(h ? { holder: {
        ...who(h), since: h.since, ...(h.self ? { self: true } : {}), ...(h.agent && h.heard !== undefined ? { heard: new Date(this.lastHeard(h)).toISOString() } : {}), ...(h.agent && h.heard === undefined && !h.waits ? { fresh: true } : {}),
        ...(this.quiet(t) ? { quiet: true } : {}), ...(h.waits ? { waits: true } : {}),
      } } : {}),
      ...(t.back ? { back: { by: who(t.back.by), at: t.back.at, text: t.back.text } } : {}),
      ...(t.handed && t.state !== "work" && t.state !== "open" ? { handed: { by: who(t.handed.by, t.holder?.programId !== undefined), at: t.handed.at, text: t.handed.text }, ...(t.checks ? { checks: t.checks } : {}), ...(changes ? { changes } : {}) } : {}),
      ...(t.kind && t.kind !== "change" && t.touched.some((l) => !l.notes) ? { beyond: true } : {}),
      ...(t.opinions.length && t.state !== "work" && t.state !== "open" ? { opinions: t.opinions.map((o) => ({ by: who(o.by, t.asked.some((x) => x.programId !== undefined && isFor(x, o.by))), at: o.at, good: o.good, text: o.text, ...(t.handed?.by.agent && sameWhom(t.handed.by, o.by) ? { own: true as const } : {}) })) } : {}),
      ...(waiting.length ? { asked: waiting.map((x) => who(x)) } : {}), ...(look.length ? { look } : {}),
      ...(t.accepted && t.state === "done" ? { accepted: { by: who(t.accepted.by), at: t.accepted.at } } : {}),
    };
  }

  // ---- What may be done ----------------------------------------------------------------------------------------

  private edits(w: RoomsWho): void {
    if (w.level === "viewer") throw new Error("You have the permission Viewer here: you can read the task list, and nothing more");
  }
  private human(w: RoomsWho, what: string): void {
    if (w.program !== undefined) throw new Error(`${what} is for a person to do, in Qixi's Chat window, under Shared, Tasks`);
  }
  private agent(w: RoomsWho): void {
    if (w.program === undefined) throw new Error("That is for agents: a person has the task list in the Chat window, under Shared");
  }
  /** Whatever writes something down. */
  private mayNow(w: RoomsWho): void {
    const agent = w.program !== undefined, key = `${agent ? "agent " : ""}${whomKey(w)}`, now = this.now(), at = (this.did.get(key) ?? []).filter((t) => now - t < 60_000);
    if (at.length >= (agent ? MOST.agentPerMinute : MOST.personPerMinute)) throw new Error(`That is ${at.length} changes to the task list in a minute, the most there may be: wait a little`);
    this.did.set(key, [...at, now]);
  }
  private get(book: TaskBook, id: unknown, w: RoomsWho): KeptTask {
    const t = book.get(String(id));
    if (!t || !this.knows(t, w)) throw new Error(NO_TASK);
    return t;
  }
  /** Why this person's agent may not choose one by itself now; undefined: it may. */
  private whyNot(book: TaskBook, w: Whom, mine: TaskChoosing): string | undefined {
    if (mine.choose !== "self") return `Your person gives you each task: you don't choose any. They do that in Qixi's Chat window, under Shared, Tasks`;
    if (!mine.kinds.length) return "Your person hasn't said which kinds of task you may choose";
    const n = book.chosenBy(w, this.now());
    if (n >= mine.perDay) return `You chose ${n} task${n === 1 ? "" : "s"} in the last 24 hours, the most your person allows`;
    return undefined;
  }
  /** What this agent has and is on; of one that isn't named, whatever any of its person's has. */
  private busy(book: TaskBook, d: Doer): KeptTask[] {
    return book.heldBy(d).filter((t) => !t.holder!.waits && !this.quiet(t) && (d.programId === undefined || isFor(t.holder, d)));
  }

  /** The answer after a change, to the caller; the others hear that there was one. */
  private after(book: TaskBook, cells: readonly TaskLink[]): void {
    this.tell(book, cells.map((l) => l.id));
  }
  private tell(book: TaskBook, cells: readonly string[]): void {
    const t = this.telling;
    for (const c of cells) t.cells.add(c);
    if (t.timer) return;
    const say = () => {
      t.timer = undefined;
      if (this.closed) return;
      t.last = this.now();
      const now = [...t.cells];
      t.cells.clear();
      this.host.tell(this.counts(book), now);
    };
    const wait = t.last + TELL_MS - this.now();
    // Not at once in any case: the change that is told of isn't written yet.
    t.timer = setTimeout(say, Math.min(TELL_MS, Math.max(0, wait)));
    t.timer.unref?.();
  }
  /** Tells this person's agents, once it is written and before the call is answered: whoever hears that a task was given can count on the agent's next answer saying so. */
  private nudge(book: TaskBook, w: Whom & { programId?: string }): void {
    if (this.closed) return;
    this.host.nudge({ who: w }, this.counts(book));
    this.host.wake?.();
  }

  // ---- What the session tells of ---------------------------------------------------------------------------------

  /**
   * An agent asked for something, in this cell: a sign of life for what it has, and if somebody else works on the cell,
   * one line about it for the end of an answer. Called for every call, so it writes at most every few minutes.
   */
  async alive(connection: string, w: RoomsWho, cell: string | undefined): Promise<void> {
    if (w.program === undefined || !this.host.kb()) return;
    const now = this.now(), program = w.program, me = doer(w);
    for (const k of [program, w.programId]) if (k !== undefined) this.heard.set(`${whomKey(w)}|${k}`, now);
    // One it hasn't looked at yet isn't what it is working on.
    const its = (t: KeptTask) => isFor(t.holder, me) && t.holder!.heard !== undefined && (t.holder!.programId !== undefined || t.holder!.program === program);
    const store = this.store(), found = await store.read((book) => ({
      old: book.heldBy(me).filter((t) => its(t) && now - Date.parse(t.holder!.heard ?? t.holder!.since) >= HEARD_MS).map((t) => t.id),
      here: cell === undefined ? [] : [...this.on(book, cell)].filter(({ t }) => this.elses(t, w)).map(({ t, link }) => ({ key: `${t.id} ${t.lease}`, task: t.id, link })), counts: this.counts(book),
    }));
    if (found.old.length) {
      await store.change((book, put) => {
        for (const id of found.old) {
          const t = book.get(id);
          if (!t || t.state !== "work" || !its(t)) continue;
          const was = this.wasQuiet(t, now);
          put({ task: id, at: new Date(now).toISOString(), by: doer(w), did: "heard", lease: t.lease, program });
          if (was) this.after(book, [...t.links, ...t.touched]);
        }
      });
    }
    const told = this.toldHere.get(connection) ?? { had: new Set<string>(), next: new Map<string, { task: string; link: TaskLink }>() }, fresh = found.here.filter((x) => !told.had.has(x.key));
    if (!fresh.length) return;
    for (const { key, task, link } of fresh) {
      told.had.add(key);
      told.next.set(key, { task, link });
    }
    this.toldHere.set(connection, told);
    this.host.nudge({ connection }, found.counts);
  }
  /** Somebody else has it, to this agent: also another program of its own person's, if it was given to that one. */
  private elses(t: KeptTask, w: RoomsWho): boolean {
    return !sameWhom(t.holder, w) || (t.holder!.programId !== undefined && t.holder!.programId !== w.programId);
  }
  private wasQuiet(t: KeptTask, now: number): boolean {
    return now - Date.parse(t.holder!.heard ?? t.holder!.since) >= QUIET_MS;
  }
  /** Tasks somebody is on in this cell: those about it, and those whose holder changed something in it. */
  private *on(book: TaskBook, cell: string): Iterable<{ t: KeptTask; link: TaskLink }> {
    for (const t of book.in("work")) {
      const link = [...t.links, ...t.touched].find((l) => l.id === cell);
      if (link && t.holder && !t.holder.waits) yield { t, link };
    }
  }
  /** Somebody changed something in it: noted with what they have, once for each taking. */
  async changed(by: Doer, link: TaskLink, notes = false): Promise<void> {
    if (!this.host.kb()) return;
    const mine = (book: TaskBook) => book.heldBy(by).filter((t) => !t.holder!.waits && isFor(t.holder, by) && t.touched.length < MOST.touched && !t.touched.some((l) => l.kind === link.kind && l.id === link.id && (notes || !l.notes)));
    const store = this.store();
    if (!(await store.read((book) => mine(book).length))) return;
    await store.change((book, put) => {
      for (const t of mine(book)) put({ task: t.id, at: new Date(this.now()).toISOString(), by, did: "changed", lease: t.lease, link, ...(notes ? { notes: true } : {}) });
      this.after(book, [link]);
    });
  }
  /** Whether an agent may be told this task's title (a thread about a task has it as its own). */
  mayKnow(task: string, w: RoomsWho): boolean {
    if (!this.host.kb()) return false;
    let knows = false;
    // The files' store answers at once; another one would have to be asked before. No answer: no.
    void this.store().read((book) => {
      const t = book.get(task);
      knows = !!t && this.knows(t, w);
    }).catch(() => undefined);
    return knows;
  }
  /**
   * What this agent was given, or is asked about, and hasn't looked at (`tasks.forMe`): each wakes one that listens (Q0124). A person
   * gave it, or lets their agent go on with it.
   */
  given(w: RoomsWho): string[] {
    if (w.program === undefined || w.level === "viewer" || !this.host.kb()) return [];
    const me = doer(w), had = this.looked.get(whomKey(w));
    let out: string[] = [];
    void this.store().read((book) => {
      out = [
        ...book.heldBy(me).filter((t) => isFor(t.holder, me) && !t.holder!.waits && t.holder!.heard === undefined).map((t) => this.mark(t, t.holder!)),
        ...[...book.in("check")].flatMap((t) => (this.asks(t, me) ? [this.mark(t, t.asked.find((x) => isFor(x, me) && !answered(t, x))!)] : [])).filter((k) => !had?.has(k)),
      ];
    }).catch(() => undefined);
    return out;
  }
  /** One giving, or asking, of one task: to all of a person's programs, or to one. */
  private mark(t: KeptTask, to: Doer): string {
    return `${t.id} ${t.lease}${to.programId === undefined ? "" : ` ${to.programId}`}`;
  }
  gone(connection: string): void {
    this.toldHere.delete(connection);
  }
  close(): void {
    this.closed = true;
    clearTimeout(this.telling.timer);
  }

  // ---- Checks -----------------------------------------------------------------------------------------------------

  /** One task has an end too, or its events fill the disk. What brings it to an end can always be said. */
  private room(t: KeptTask, events: readonly TaskEvent[]): void {
    if (t.lease >= MOST.turns && events.some((e) => e.did === "taken" || e.did === "sent")) throw new Error(`This task changed hands ${MOST.turns} times, the most there may be. Accept it, or take it off the list and add a new one`);
    if (t.said >= MOST.events && events.some((e) => !["finished", "freed", "accepted", "dropped", "heard"].includes(e.did))) throw new Error(`So much was said and done with this task that no more fits (${MOST.events} entries). Accept it, or take it off the list and add a new one`);
  }
  /** One after the other, behind whoever handed in: they don't wait for it. Asked for again when somebody looks and none came (a server that was stopped). */
  private runChecks(id: string, lease: number): void {
    const key = `${id} ${lease}`;
    if (this.checking.has(key)) return;
    this.checking.add(key);
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      const store = this.store(), t = await store.read((book) => structuredClone(book.get(id)));
      if (!t || t.lease !== lease || t.state === "work" || t.state === "open" || t.checks || !t.handed) return;
      const links = this.cellsOf(t).slice(0, MOST.cells);
      const checks = await this.host.check(links);
      const changes: TaskChange[] = links.flatMap((l) => {
        const n = this.linesOf(t, l)?.length;
        return n || t.touched.some((x) => x.id === l.id) ? [{ label: l.label, ...(n ? { count: n } : {}) }] : [];
      });
      await store.change((book, put) => {
        const now = book.get(id);
        if (!now || now.lease !== lease || now.state === "work" || now.state === "open") return;
        put({ task: id, at: new Date(this.now()).toISOString(), did: "checked", on: lease, checks, changes });
        this.after(book, []);
      });
    }).catch((e: Error) => console.error(`Qixi: the checks for a task didn't run: ${e.message}`)).finally(() => this.checking.delete(key));
  }
  /** What everybody who had it changed there while they had it. */
  private linesOf(t: KeptTask, l: TaskLink): { at: string; text: string; by?: string }[] | undefined {
    const now = new Date(this.now()).toISOString(), named = new Set(t.spans.map((s) => doerKey(s.by))).size > 1;
    return this.host.changes(l, t.spans.map((s) => ({ by: s.by, from: s.from, to: s.to ?? now })))
      ?.flatMap((lines, i) => (named ? lines.map((x) => ({ ...x, by: `${t.spans[i]!.by.name}${t.spans[i]!.by.agent ? "'s agent" : ""}` })) : lines));
  }
  /** Its cells: those it is about, then those that were changed. Each may have to be read from the disk. */
  private cellsOf(t: KeptTask): TaskLink[] {
    return [...t.links, ...t.touched.filter((x) => !t.links.some((l) => l.kind === x.kind && l.id === x.id))];
  }
  private noted(all: Map<string, Set<string>>, w: Whom, marks: readonly string[]): void {
    all.set(whomKey(w), new Set([...[...(all.get(whomKey(w)) ?? [])].filter((k) => !marks.includes(k)), ...marks].slice(-TOLD)));
  }
  /** For tests, and whoever stops the server: the checks that were asked for are through. */
  async settled(): Promise<void> {
    await this.queue;
  }

  // ---- Methods ------------------------------------------------------------------------------------------------------

  handlers(): Handlers {
    const at = () => new Date(this.now()).toISOString();
    const read = <T>(run: (book: TaskBook) => T) => this.store().read(run);
    /** The event is put, and the task as it is then is given back. */
    const act = async (id: unknown, c: Caller, run: (t: KeptTask, book: TaskBook, w: TasksWho) => TaskEvent[] | undefined, lost = NO_TASK): Promise<Task> => {
      const store = this.store();
      const key = await store.change((book, put) => {
        // Asked in here: what they may do now is what counts.
        const w = this.who(c);
        this.edits(w);
        const t = book.get(String(id));
        // Its own last word may have been that it has it no more: said twice, it is the same.
        if (!t || !(this.knows(t, w) || isFor(t.last?.by, doer(w)))) throw new Error(t ? lost : NO_TASK);
        const events = run(t, book, w);
        if (events) {
          this.room(t, events);
          this.mayNow(w);
          for (const e of events) put(e);
          this.after(book, [...t.links, ...t.touched]);
        }
        return t.id;
      });
      const t = await store.read((book) => book.get(key)), w = this.who(c);
      if (t) return this.shown(t, w);
      return { id: key, list: "", state: "done", at: at(), by: { name: w.name, colour: 1, you: true }, title: "", where: "", links: [], until: "", lease: 0, may: [] }; // dropped
    };
    const sum = (list: string, w: Whom): TaskChoosing => {
      const { choose, kinds, perDay } = this.peoples.get(list, w);
      return { choose, kinds, perDay };
    };
    /** The same thing said again by the same one, because the first answer got lost. */
    const again = (t: KeptTask, did: TaskEvent["did"], w: RoomsWho, lease: unknown) => t.last?.did === did && isFor(t.last.by, doer(w)) && t.last.lease === lease;
    const fresh = (t: KeptTask, lease: unknown) => {
      if (t.lease !== lease) throw new Error("Somebody did something with this task meanwhile: look at it again");
    };

    return {
      "tasks.list": async ({ state, before, limit }, c) => {
        const w = this.who(c), store = this.store(), list = await store.list();
        if (!TASK_STATES.includes(state)) throw new Error(`state is one of ${TASK_STATES.join(", ")}`);
        const most = Math.min(200, Math.max(1, Math.floor(Number(limit) || MOST.page))), me = this.peoples.get(list, w);
        const r = await store.read((book) => {
          const all = [...book.in(state)].filter((t) => this.knows(t, w)).reverse(), from = before === undefined ? 0 : all.findIndex((t) => t.id === before) + 1;
          return { tasks: all.slice(from, from + most).map((t) => this.shown(t, w)), more: all.length > from + most, counts: this.counts(book) };
        });
        if (state === "check") for (const t of r.tasks) if (!t.checks) this.runChecks(t.id, t.lease);
        const on = this.host.connected().find((x) => x.program !== undefined && sameWhom(x, w))?.program ?? me.program, programs = w.program === undefined ? (this.host.programs?.(w) ?? []).map((p) => p.name) : [];
        return { ...r, mine: sum(list, w), mayAdd: w.level !== "viewer", ...(on !== undefined ? { agent: { program: on, ...(programs.length ? { programs } : {}) } } : {}) };
      },
      "tasks.get": async ({ task }, c) => {
        const w = this.who(c);
        return read((book) => this.shown(this.get(book, task, w), w));
      },
      "tasks.add": async ({ title, where, link, until, kind, person, call }, c) => {
        const store = this.store(), id = randomUUID();
        const of = await store.change((book, put, list) => {
          const w = this.who(c), by = doer(w), agent = w.program !== undefined;
          this.edits(w);
          const what = line(title, MOST.title + 1), at0 = line(where, MOST.where), done = text(until, MOST.until), mark = line(call, 80);
          if (!what) throw new Error("A task needs a sentence that says what to do");
          if (what.length > MOST.title) throw new Error(`What to do may have ${MOST.title} characters: the rest goes into "Done when", or a thread about it`);
          const had = mark ? book.called(by, mark) : agent ? [...book.in("open")].find((t) => t.suggested && sameDoer(t.by, by) && t.title === what && t.where === (at0 || t.where)) : undefined;
          if (had) return had.id;
          if (book.count("open") + book.count("work") + book.count("check") >= MOST.open) throw new Error(`There are ${MOST.open} tasks here that aren't done, the most there may be`);
          const mine = TASK_STATES.slice(0, 3).flatMap((s) => [...book.in(s)]).filter((t) => sameDoer(t.by, by) && (!agent || t.suggested)).length;
          if (mine >= (agent ? MOST.agentSuggests : MOST.personOpen)) throw new Error(agent ? `You have ${mine} suggestions here that nobody has decided on, the most there may be` : `You have ${mine} tasks here that aren't done, the most one person may add`);
          const l = link && typeof link === "object" ? this.host.known({ kind: line(link.kind, 20), id: line(link.id, 200), label: line(link.label, 100), ...(line(link.part, 60) ? { part: line(link.part, 60) } : {}) }) : at0 ? this.host.find(at0) : undefined;
          const k = kindOf(kind), place = at0 || (l ? [l.label, l.part].filter(Boolean).join(", ") : "");
          this.mayNow(w);
          put({
            task: id, at: at(), by, actor: c.actor, did: "added", list, title: what, where: place, links: l ? [l] : [], until: done, ...(person === true ? { person: true } : k ? { kind: k } : {}), ...(agent ? { suggested: true } : {}), ...(mark ? { call: mark } : {}),
          });
          this.after(book, []);
          return id;
        });
        const w = this.who(c);
        return store.read((book) => this.shown(this.get(book, of, w), w));
      },
      "tasks.do": async ({ task, lease, what, text: words, kind, person, program }, c) => {
        const said = text(words, MOST.text);
        let given: Doer | undefined, check = false;
        /** An agent is set going. One of their own only from a browser that is known to be theirs: nothing of it is written otherwise. */
        const wakes = (to: Doer, w: TasksWho) => {
          if (w.unsure && sameWhom(to, w)) throw new Error(notConfirmed(w.program !== undefined));
          given = to;
        };
        const list = await this.store().list();
        const out = await act(task, c, (t, book, w) => {
          this.human(w, "That");
          const base = { task: t.id, at: at(), by: doer(w), actor: c.actor }, me: Doer = doer(w), may = this.may(t, w);
          const ask = (m: TaskMay, did: TaskEvent["did"], also = true) => {
            if (also && again(t, did, w, lease)) return false;
            fresh(t, lease);
            if (!may.includes(m)) throw new Error("That can't be done with this task now: look at it again");
            return true;
          };
          const take = (holder: Doer): TaskEvent[] => [{ ...base, did: "taken", lease: t.lease + 1, holder }];
          switch (what) {
            case "add": {
              const k = kindOf(kind);
              return ask("add", "listed") ? [{ ...base, did: "listed", ...(person === true ? { person: true as const } : k ? { kind: k } : {}) }] : undefined;
            }
            case "drop": return ask("drop", "dropped") ? [{ ...base, did: "dropped" }] : undefined;
            // Sent twice, the second finds what the first did: the same holder with the next number.
            case "take":
            case "over": return ask(what, "taken", sameDoer(t.holder, me)) ? take(me) : undefined;
            case "give": {
              const to = this.one(w, program);
              if (!ask("give", "taken", sameDoer(t.holder, to) && t.holder!.programId === to.programId)) return undefined;
              wakes(to, w);
              return take(to);
            }
            case "back":
            case "free": return ask(what, "freed") ? [{ ...base, did: "freed", on: t.lease, ...(said ? { text: said } : {}) }] : undefined;
            case "finish": {
              check = true;
              return ask("finish", "finished") ? [{ ...base, did: "finished", lease: t.lease, text: said }] : undefined;
            }
            case "accept": return ask("accept", "accepted") ? [{ ...base, did: "accepted", on: t.lease }] : undefined;
            case "look": {
              const to = this.one(w, program);
              if (!ask("look", "asked", t.asked.some((x) => sameDoer(x, to) && x.programId === to.programId))) return undefined;
              if (!this.mayJudge(t, to)) throw new Error(program === undefined ? "Your own agent did it: ask another of your programs, by its name" : "An agent never checks its own work");
              if (t.asked.some((x) => sameWhom(x, w) && (x.programId === undefined || x.programId === to.programId || to.programId === undefined))) throw new Error("It is asked already");
              wakes(to, w);
              return [{ ...base, did: "asked", on: t.lease, who: to }];
            }
            case "send": {
              if (!ask("send", "sent")) return undefined;
              if (!said) throw new Error("Say what is missing");
              const h = t.holder!;
              if (!h.agent) return [{ ...base, did: "sent", lease: t.lease + 1, text: said }];
              // Its own person's word is enough. Somebody else's sets it to work again only as far as its person lets it choose.
              const own = sameWhom(h, w), theirs = this.peoples.get(list, h);
              const self = !own && !!t.kind && theirs.kinds.includes(t.kind) && this.whyNot(book, h, theirs) === undefined && !this.busy(book, h).length;
              if (own || self) wakes(h, w);
              return [{ ...base, did: "sent", lease: t.lease + 1, text: said, ...(self ? { self: true as const } : own ? {} : { waits: true as const }) }];
            }
            default: throw new Error("There is nothing of that name to do with a task");
          }
        });
        if (check) this.runChecks(out.id, out.lease);
        if (given) await read((book) => this.nudge(book, given!));
        return out;
      },
      "tasks.mine": async ({ choose, kinds, perDay }, c) => {
        const w = this.who(c), list = await this.store().list();
        if (choose === undefined && kinds === undefined && perDay === undefined) return sum(list, w);
        if (w.program !== undefined) throw new Error("What an agent may choose by itself is for its person to say, in Qixi's Chat window, under Shared, Tasks");
        this.edits(w);
        if (choose !== undefined && choose !== "told" && choose !== "self") throw new Error("choose is told or self");
        if (kinds !== undefined && !(Array.isArray(kinds) && kinds.every((k) => kindOf(k)))) throw new Error(`kinds has only ${TASK_KINDS.join(", ")}`);
        if (perDay !== undefined && !TASKS_PER_DAY.includes(perDay)) throw new Error(`perDay is ${TASKS_PER_DAY.join(", ")}`);
        const was = sum(list, w);
        if (w.unsure && ((choose === "self" && was.choose !== "self") || kinds?.some((k) => !was.kinds.includes(k)) || (perDay !== undefined && perDay > was.perDay))) throw new Error(notConfirmed(w.program !== undefined));
        this.mayNow(w);
        this.peoples.set(list, w, { ...(choose !== undefined ? { choose } : {}), ...(kinds !== undefined ? { kinds: TASK_KINDS.filter((k) => kinds.includes(k)) } : {}), ...(perDay !== undefined ? { perDay } : {}) });
        return sum(list, w);
      },
      "tasks.changes": async ({ task }, c) => {
        const w = this.who(c), t = await read((book) => structuredClone(this.get(book, task, w)));
        type Cells = TasksMethods["tasks.changes"]["result"]["cells"];
        const all = this.cellsOf(t), cells = all.slice(0, MOST.cells).flatMap((l): Cells => {
          const lines = this.linesOf(t, l), was = t.touched.some((x) => x.id === l.id);
          if (!lines?.length) return was ? [{ label: l.label, lines: [], note: "Something was changed here that this list can't show. Open it to look" }] : [];
          return [{ label: l.label, lines: lines.slice(-LINES), ...(lines.length > LINES ? { more: lines.length - LINES } : {}) }];
        });
        if (all.length > MOST.cells) cells.push({ label: `${all.length - MOST.cells} more`, lines: [], note: "Only the first cells are read here. Open the others to look" });
        return { cells };
      },
      "tasks.here": async ({ id }, c) => {
        const w = this.who(c);
        if (!this.host.kb()) return [];
        return read((book) => [...this.on(book, String(id))].filter(({ t }) => w.program === undefined || this.knows(t, w)).slice(0, 20)
          .map(({ t, link }) => ({ task: t.id, who: this.shownWho(t.holder!, w), ...(link.part ? { part: link.part } : {}), ...(this.quiet(t) ? { quiet: true as const } : {}) })));
      },

      "tasks.forMe": async (_p, c) => {
        const w = this.who(c), me = doer(w), store = this.store(), list = await store.list();
        this.agent(w);
        const fresh = (t: KeptTask) => isFor(t.holder, me) && !t.holder!.waits && t.holder!.heard === undefined;
        const program = w.program!;
        if (this.peoples.get(list, w).program !== program) this.peoples.set(list, w, { program });
        // What it reads here it has from now on: another program of the same person's is told so.
        if (w.level !== "viewer" && (await store.read((book) => book.heldBy(me).some(fresh))))
          await store.change((book, put) => {
            for (const t of book.heldBy(me)) if (fresh(t)) put({ task: t.id, at: at(), by: me, did: "started", lease: t.lease, program });
            this.after(book, []);
          });
        return store.read((book) => {
          const held = book.heldBy(me).filter((t) => isFor(t.holder, me)), mine = held.filter((t) => !t.holder!.waits), look = [...book.in("check")].filter((t) => this.asks(t, me)), asked = look.flatMap((t) => t.asked.filter((x) => isFor(x, me)).map((x) => this.mark(t, x)));
          this.noted(this.toldGiven, w, [...mine.map((t) => this.mark(t, t.holder!)), ...asked]);
          this.noted(this.looked, w, asked);
          return { tasks: mine.map((t) => this.shown(t, w)), look: look.map((t) => this.shown(t, w)), waits: held.length - mine.length, counts: this.counts(book), mine: sum(list, w) };
        });
      },
      "tasks.next": async (_p, c) => {
        const store = this.store(), first = this.who(c);
        this.agent(first);
        const mine = sum(await store.list(), first);
        // Taken in the same step as it is found, so two that ask at the same moment never get the same one.
        const r = await store.change((book, put): { id?: string; why?: string } => {
          const w = this.who(c), me = doer(w);
          this.edits(w);
          const has = book.heldBy(me).filter((t) => isFor(t.holder, me) && !t.holder!.waits && (!this.quiet(t) || t.holder!.program === me.program));
          // Asked again because the answer got lost: the one it has.
          const same = has.find((t) => t.holder!.self && t.holder!.program === me.program);
          if (same && mine.choose === "self") return { id: same.id };
          if (has.length) return { why: `One task at a time: you have one that isn't handed in. tasks_read shows it` };
          const no = this.whyNot(book, w, mine);
          if (no) return { why: no };
          const fits = (t: KeptTask) => !!t.kind && mine.kinds.includes(t.kind) && !t.person && !t.suggested && !t.gave.some((g) => sameDoer(g, me)) && t.lease < MOST.turns && t.said < MOST.events;
          let t: KeptTask | undefined;
          for (const x of book.in("open")) if (fits(x)) { t = x; break; }
          // One an agent chose itself and went quiet with: nobody has to give it free first.
          if (!t) for (const x of book.in("work")) if (x.holder?.self && !sameWhom(x.holder, w) && this.quiet(x) && fits(x)) { t = x; break; }
          if (!t) return { why: "There is no open task that you may choose now" };
          this.mayNow(w);
          put({ task: t.id, at: at(), by: me, actor: c.actor, did: "taken", lease: t.lease + 1, holder: me, self: true });
          this.after(book, [...t.links, ...t.touched]);
          return { id: t.id };
        });
        if (r.id === undefined) return { why: r.why };
        const w = this.who(c);
        return { task: await store.read((book) => this.shown(book.get(r.id!)!, w)) };
      },
      "tasks.say": async ({ task, lease, what, text: words, good }, c) => {
        const said = text(words, MOST.text);
        this.agent(this.who(c));
        let check = false;
        const out = await act(task, c, (t, _book, w) => {
          const me = doer(w), base = { task: t.id, at: at(), by: me, actor: c.actor }, has = t.state === "work" && isFor(t.holder, me);
          if (what === "opinion") {
            if (t.state !== "check") throw new Error("Only what is handed in and not accepted yet can be looked at");
            if (!this.mayJudge(t, me)) throw new Error("An agent never checks its own work");
            if (!t.asked.some((x) => isFor(x, me))) throw new Error(NO_TASK);
            if (again(t, "opinion", w, lease)) return undefined;
            fresh(t, lease);
            if (typeof good !== "boolean" || !said) throw new Error("Say in good whether it is all right, and in text what you looked at and found");
            if (t.opinions.length >= MOST.opinions && !t.opinions.some((o) => isFor(o.by, me))) throw new Error(`${MOST.opinions} agents have looked at it already`);
            return [{ ...base, did: "opinion", on: t.lease, good, text: said }];
          }
          const did = what === "done" ? "finished" : what === "back" ? "freed" : "heard";
          if (did !== "heard" && again(t, did, w, lease)) {
            check = what === "done";
            return undefined;
          }
          if (!has || t.lease !== lease) throw new Error(has ? `Your number for this task is ${t.lease} now, not ${String(lease)}: tasks_read shows why` : LOST);
          if (what === "still") return !this.wasQuiet(t, this.now()) && t.holder!.program === me.program ? undefined : [{ ...base, did: "heard", lease: t.lease, program: me.program! }];
          if (!said) throw new Error(what === "done" ? "Say in text what you did and what came out" : "Say in text how far you got, for whoever takes it next");
          if (what === "back") return [{ ...base, did: "freed", on: t.lease, text: said }];
          if (what !== "done") throw new Error("what is still, done, back or opinion");
          check = true;
          return [{ ...base, did: "finished", lease: t.lease, text: said }];
        }, what === "opinion" ? NO_TASK : LOST);
        if (check) this.runChecks(out.id, out.lease);
        return out;
      },
      "tasks.hint": async (_p, c) => {
        const w = this.who(c), me = doer(w);
        if (w.program === undefined || !this.host.kb()) return { given: 0, here: [] };
        const here = this.toldHere.get(c.id), next = [...(here?.next.values() ?? [])], had = this.toldGiven.get(whomKey(w)) ?? new Set<string>();
        here?.next.clear();
        return read((book) => {
          const mine = [...book.heldBy(me).filter((t) => isFor(t.holder, me) && !t.holder!.waits && !t.holder!.self).map((t) => this.mark(t, t.holder!)), ...[...book.in("check")].flatMap((t) => (this.asks(t, me) ? [this.mark(t, t.asked.find((x) => isFor(x, me) && !answered(t, x))!)] : []))];
          const fresh = mine.filter((k) => !had.has(k));
          this.noted(this.toldGiven, w, fresh);
          return {
            given: fresh.length,
            // The cell's name is Qixi's; of what is in it only what looks like a part's name, since a person typed it.
            here: next.flatMap(({ task, link }) => {
              const t = book.get(task);
              return t?.state === "work" && t.holder && this.elses(t, w) ? [{ label: link.label, who: this.shownWho(t.holder, w), ...(link.part && /^[\w.+-]{1,12}$/.test(link.part) ? { part: link.part } : {}) }] : [];
            }),
          };
        });
      },
    };
  }
}
