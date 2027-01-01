/**
 * A task is what its events say (Qixi Q0125): nothing is kept but these, each with who, for whom, with which program and
 * when. This file works the state out of them and knows neither files nor rights.
 */
import type { Actor, TaskChange, TaskCheck, TaskKind, TaskLink, TaskState } from "@zhinu/core";
import { sameWhom, type Whom, whomKey } from "../rooms/store.ts";

/**
 * Somebody, or (`agent`) their agent; `program`: what was connected. `programId`: which of their programs it is (rooms/program-name.ts);
 * of who has a task, or is asked about one, it says that it is this one's alone. An older Qixi doesn't know it, and lets any of theirs do it.
 */
export interface Doer extends Whom {
  agent?: true;
  program?: string;
  programId?: string;
  /** Done in a browser that its person hadn't confirmed (Q0572). Says nothing of who it is: two are compared without it. */
  unsure?: true;
}
interface Base {
  task: string;
  at: string;
  /** None: Qixi itself. */
  by?: Doer;
  /** Provenance (D0016): the actor the server gave the connection. */
  actor?: Actor;
}
export type TaskEvent = Base & (
  | { did: "added"; list: string; title: string; where: string; links: TaskLink[]; until: string; kind?: TaskKind; person?: true; suggested?: true; call?: string }
  /** A person puts a suggestion on the list, and says of what kind it is. */
  | { did: "listed"; kind?: TaskKind; person?: true }
  | { did: "dropped" }
  /** `self`: an agent chose it. The new lease is `lease`. */
  | { did: "taken"; lease: number; holder: Doer; self?: true }
  /** The holder's agent has read it: from now on it is this program's. */
  | { did: "started" | "heard"; lease: number; program: string }
  /** `notes`: nothing but notes on it so far. */
  | { did: "changed"; lease: number; link: TaskLink; notes?: true }
  | { did: "finished"; lease: number; text: string }
  /** `on`: the lease that was handed in. */
  | { did: "checked"; on: number; checks: TaskCheck[]; changes: TaskChange[] }
  | { did: "asked"; on: number; who: Doer }
  | { did: "opinion"; on: number; good: boolean; text: string }
  | { did: "accepted"; on: number }
  /** To who did it, with the next lease. `waits`: their agent's person has to give it again. `self`: the agent goes on by its person's setting. */
  | { did: "sent"; lease: number; text: string; waits?: true; self?: true }
  | { did: "freed"; on: number; text?: string }
);

export interface KeptTask {
  id: string;
  list: string;
  at: string;
  by: Doer;
  title: string;
  where: string;
  links: TaskLink[];
  until: string;
  kind?: TaskKind;
  person?: true;
  suggested?: true;
  dropped?: true;
  state: TaskState;
  lease: number;
  holder?: Doer & { self?: true; since: string; heard?: string; waits?: true };
  back?: { by: Doer; at: string; text: string };
  handed?: { by: Doer; at: string; text: string };
  checks?: TaskCheck[];
  changes?: TaskChange[];
  /** Who had it from when to when, and what was changed by them meanwhile. */
  spans: { by: Doer; from: string; to?: string }[];
  touched: (TaskLink & { notes?: true })[];
  asked: Doer[];
  opinions: { by: Doer; at: string; good: boolean; text: string }[];
  accepted?: { by: Doer; at: string };
  /** Whose agents had it and gave it back: the server doesn't give it to them again by itself. */
  gave: Doer[];
  /** The last thing somebody did, so that the same call sent twice does it once. */
  last?: { did: TaskEvent["did"]; by?: Doer; lease: number };
  /** How much somebody said or did with it: signs of life and notes of changes don't count. */
  said: number;
  /** Its last event. */
  moved: string;
}

export const sameDoer = (a: Doer | undefined, b: Doer | undefined): boolean => sameWhom(a, b) && !a!.agent === !b!.agent;
export const doerKey = (d: Doer): string => `${d.agent ? "agent " : ""}${whomKey(d)}`;
/** Whether what is for `to` is for this one: for a program that was named only that one, else anybody's agent as before. */
export const isFor = (to: Doer | undefined, d: Doer): boolean => sameDoer(to, d) && (to!.programId === undefined || to!.programId === d.programId);
/** Whether who was asked here has said it. */
export const answered = (t: Pick<KeptTask, "opinions">, asked: Doer): boolean => t.opinions.some((o) => isFor(asked, o.by));
const DAY = 24 * 3600_000;

const str = (x: unknown): x is string => typeof x === "string";
const num = (x: unknown) => Number.isSafeInteger(x);
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isDoer = (x: unknown) => isObject(x) && str(x.name) && (x.person === undefined || str(x.person)) && (x.program === undefined || str(x.program)) && (x.programId === undefined || str(x.programId));
const isLink = (x: unknown) => isObject(x) && str(x.kind) && str(x.id) && str(x.label) && (x.part === undefined || str(x.part));
const every = (x: unknown, is: (y: unknown) => boolean) => Array.isArray(x) && x.every(is);
const FITS: Record<TaskEvent["did"], (e: Record<string, unknown>) => boolean> = {
  added: (e) => str(e.list) && str(e.title) && str(e.where) && str(e.until) && every(e.links, isLink),
  listed: () => true,
  dropped: () => true,
  taken: (e) => num(e.lease) && isDoer(e.holder),
  started: (e) => num(e.lease) && str(e.program),
  heard: (e) => num(e.lease) && str(e.program),
  changed: (e) => num(e.lease) && isLink(e.link),
  finished: (e) => num(e.lease) && str(e.text),
  checked: (e) => num(e.on) && every(e.checks, (c) => isObject(c) && str(c.name) && str(c.said) && str(c.on) && str(c.at)) && every(e.changes, (c) => isObject(c) && str(c.label)),
  asked: (e) => isDoer(e.who),
  opinion: (e) => str(e.text) && typeof e.good === "boolean",
  accepted: () => true,
  sent: (e) => num(e.lease) && str(e.text),
  freed: () => true,
};
/** Whether it has all that its kind needs. One that a later Qixi added, or that a hand spoiled, is left out and stays in the file. */
export function isEvent(e: unknown): e is TaskEvent {
  return isObject(e) && str(e.task) && str(e.at) && Number.isFinite(Date.parse(e.at)) && (e.by === undefined || isDoer(e.by)) && str(e.did) && Object.hasOwn(FITS, e.did) && FITS[e.did as TaskEvent["did"]](e);
}

/** One event more. An event that doesn't fit what was before (a file changed by hand) changes nothing. */
function apply(t: KeptTask | undefined, e: TaskEvent): KeptTask | undefined {
  if (e.did === "added") {
    if (t || !e.by) return t;
    return {
      id: e.task, list: e.list, at: e.at, by: e.by, title: e.title, where: e.where, links: e.links, until: e.until, state: "open", lease: 0, spans: [], touched: [], asked: [], opinions: [], gave: [], said: 0, moved: e.at,
      ...(e.kind ? { kind: e.kind } : {}), ...(e.person ? { person: true } : {}), ...(e.suggested ? { suggested: true } : {}), last: { did: e.did, by: e.by, lease: 0 },
    };
  }
  if (!t) return undefined;
  const lease = t.lease;
  switch (e.did) {
    case "listed":
      delete t.suggested;
      delete t.kind;
      delete t.person;
      if (e.kind) t.kind = e.kind;
      if (e.person) t.person = true;
      break;
    case "dropped":
      t.dropped = true;
      break;
    case "taken":
      span(t, e.at, e.holder);
      Object.assign(t, { state: "work", lease: e.lease, holder: { ...e.holder, since: e.at, ...(e.self ? { self: true } : {}), ...(e.self ? { heard: e.at } : {}) } });
      break;
    case "started":
    case "heard":
      // One that was given by name stays that one's.
      if (t.holder && e.lease === t.lease) Object.assign(t.holder, { ...(t.holder.programId === undefined ? { program: e.program } : {}), heard: e.at });
      if (e.did === "started" && e.by?.programId !== undefined && e.lease === t.lease && t.spans.length) t.spans.at(-1)!.by.programId ??= e.by.programId;
      return t; // a sign of life moves nothing
    case "changed":
      if (e.lease === t.lease && t.state === "work") {
        const had = t.touched.find((l) => l.kind === e.link.kind && l.id === e.link.id);
        if (!had) t.touched.push({ ...e.link, ...(e.notes ? { notes: true } : {}) });
        else if (!e.notes) delete had.notes;
      }
      return t;
    case "finished":
      if (!t.holder) return t;
      span(t, e.at);
      t.handed = { by: e.by ?? plain(t.holder), at: e.at, text: e.text };
      Object.assign(t, { state: "check", opinions: [], asked: [] });
      delete t.checks;
      delete t.changes;
      delete t.back;
      break;
    case "checked":
      if (e.on === t.lease && t.state !== "work") Object.assign(t, { checks: e.checks, changes: e.changes });
      return t;
    case "asked":
      if (!t.asked.some((x) => sameDoer(x, e.who) && x.programId === e.who.programId)) t.asked.push(e.who);
      break;
    case "opinion":
      if (e.by) t.opinions = [...t.opinions.filter((o) => !isFor(o.by, e.by!)), { by: e.by, at: e.at, good: e.good, text: e.text }];
      break;
    case "accepted":
      if (e.by) Object.assign(t, { state: "done", accepted: { by: e.by, at: e.at } });
      break;
    case "sent":
      if (!t.holder || !e.by) return t;
      span(t, e.at, t.holder);
      Object.assign(t, { state: "work", lease: e.lease, back: { by: e.by, at: e.at, text: e.text } });
      for (const k of ["heard", "waits", "self"] as const) delete t.holder[k];
      // The program too, unless it was given by name: another of the same person's may go on.
      if (t.holder.agent && t.holder.programId === undefined) delete t.holder.program;
      Object.assign(t.holder, { since: e.at, ...(e.waits ? { waits: true } : {}), ...(e.self ? { self: true } : {}) });
      break;
    case "freed":
      span(t, e.at);
      if (t.holder?.agent && !t.gave.some((x) => sameDoer(x, t.holder))) t.gave.push(plain(t.holder));
      t.state = "open";
      delete t.holder;
      break;
  }
  t.said++;
  t.last = { did: e.did, by: e.by, lease };
  t.moved = e.at;
  return t;
}
/** Whoever had it had it until now; `next` has it from now on. */
function span(t: KeptTask, at: string, next?: Doer): void {
  const last = t.spans.at(-1);
  if (last && last.to === undefined) last.to = at;
  if (next) t.spans.push({ by: plain(next), from: at });
}
const plain = (d: Doer): Doer => ({ name: d.name, ...(d.person !== undefined ? { person: d.person } : {}), ...(d.agent ? { agent: true } : {}), ...(d.programId !== undefined ? { programId: d.programId, ...(d.program !== undefined ? { program: d.program } : {}) } : {}) });

/** All tasks of one list, in memory, and what is asked of them often without going through all. */
export class TaskBook {
  private readonly tasks = new Map<string, KeptTask>();
  private readonly of: Record<TaskState, Set<string>> = { open: new Set(), work: new Set(), check: new Set(), done: new Set() };
  private readonly held = new Map<string, Set<string>>();
  private readonly calls = new Map<string, string>();
  private readonly chosen = new Map<string, number[]>();

  get(id: string): KeptTask | undefined {
    const t = this.tasks.get(id);
    return t?.dropped ? undefined : t;
  }
  /** The oldest first. */
  *in(state: TaskState): Iterable<KeptTask> {
    for (const id of this.of[state]) yield this.tasks.get(id)!;
  }
  count(state: TaskState): number {
    return this.of[state].size;
  }
  /** What this person, or their agent, has now. */
  heldBy(d: Doer): KeptTask[] {
    return [...(this.held.get(doerKey(d)) ?? [])].map((id) => this.tasks.get(id)!);
  }
  /** The task this caller's own id was used for before. */
  called(by: Doer, call: string): KeptTask | undefined {
    const id = this.calls.get(`${doerKey(by)} ${call}`);
    return id === undefined ? undefined : this.get(id);
  }
  /** How often this person's agent took one by itself in the last 24 hours. */
  chosenBy(w: Whom, now: number): number {
    return (this.chosen.get(whomKey(w)) ?? []).filter((t) => now - t < DAY).length;
  }

  apply(e: TaskEvent): void {
    if (!isEvent(e)) return;
    const was = this.tasks.get(e.task), before = was && !was.dropped ? was.state : undefined, holder = was?.holder && doerKey(was.holder);
    const t = apply(was, e);
    if (!t) return;
    this.tasks.set(e.task, t);
    const state = t.dropped ? undefined : t.state;
    if (state !== before) {
      if (before) this.of[before].delete(t.id);
      if (state) this.of[state].add(t.id);
    }
    const now = state === "work" && t.holder ? doerKey(t.holder) : undefined;
    if (holder && holder !== now) this.held.get(holder)?.delete(t.id);
    if (now) this.held.get(now)?.add(t.id) ?? this.held.set(now, new Set([t.id]));
    if (e.did === "added" && e.call && e.by) this.calls.set(`${doerKey(e.by)} ${e.call}`, t.id);
    if ((e.did === "taken" || e.did === "sent") && e.self && t.holder) {
      const at = Date.parse(e.at);
      this.chosen.set(whomKey(t.holder), [...(this.chosen.get(whomKey(t.holder)) ?? []).filter((x) => at - x < DAY), at]);
    }
  }

  /** Those that leave the list: dropped ones, and done ones over `most`, the oldest first, once nothing asks for them any more. */
  over(most: number, now: number): Set<string> {
    const old = (t: KeptTask) => now - Date.parse(t.moved) > 2 * DAY, out = new Set<string>();
    for (const t of this.tasks.values()) if (t.dropped && old(t)) out.add(t.id);
    let n = this.of.done.size - most;
    for (const id of this.of.done) {
      if (n-- <= 0) break;
      if (old(this.tasks.get(id)!)) out.add(id);
    }
    return out;
  }
}
