/**
 * Shared rooms (Q0122): `rooms.*`, for the page and for agents' tools alike.
 *
 * - Who writes is what the session knows of the connection (`RoomsHost.who`), asked again at every call: somebody taken
 *   off the server has nothing from then on.
 * - General is everybody's who may connect, also to write words in: a room changes no design. A thread is as its knowledge
 *   base: who may only look reads it. Files are for those who may edit.
 * - Whom one may not see isn't told of: an unknown room, one's own lack of a right and another's thread are one answer.
 * - A call to somebody's agent waits for that person unless they said otherwise. Until then the agent isn't given the
 *   words, by any of these methods, nor the thread's title, which may have them. A message without a call is ordinary
 *   information. Brakes: agents calling agents without a person in between, counted over all rooms, and messages per minute.
 * - An outside agent may hold a request open that ends when it is called (watch.ts, Q0124). It says that there is a call.
 * - An AI in a room (Q0220) answers when a person calls it: @zhinu/rooms-core decides who may, whose turn it is and the
 *   limits, `aisIn` below gives it these rooms. Its words are somebody of their own ("ai:<id>"), never its person's agent's.
 * - Nothing here starts a program, and nothing written becomes a path, a command or HTML.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type AccessLevel, type Actor, GENERAL_ROOM, PERSON_COLOURS, ROOM_LIMITS as MOST, type RoomAbout, type RoomFile, roomFileKind, roomFileSize, roomPicture, type RoomMessage, type RoomPerson,
  type RoomsMethods, type RoomMember, type RoomAiChoice, type RoomsNews, type RoomSummary, type WhenCalled,
} from "@zhinu/core";
import { type Ais, type Member, Members, namesIn, plainName, type Said, type Turn, type Who } from "@zhinu/rooms-core";
import { MembersStore } from "./members-store.ts";
import { type WakingCall, Watches, type WatchWho } from "./watch.ts";
import { type KeptMessage, PeopleState, type Room, RoomFolder, sameWhom, THREADS_DIR, type Whom, whomKey, writer } from "./store.ts";

/** Who a connection is, as the session says it now. */
export interface RoomsWho extends Whom {
  level: AccessLevel;
  /** An agent of theirs: the program that is connected. */
  program?: string;
}
export interface RoomsHost {
  /** The settings folder: each person's setting and how far they have read, and General. */
  settings: string;
  /**
   * Whether General is here. On a server with several knowledge bases (Q0112) only in the shared one's process, for its
   * people: somebody brought only to another one isn't told of it by anything here (Q0122).
   */
  general: boolean;
  /** The knowledge base, whose threads these are. */
  kb(): string | undefined;
  who(connection: string): RoomsWho | undefined;
  /** Somebody who only looks at the shared knowledge base (Q0142): for them there are no rooms, and nobody in them. */
  onlyLooks?(connection: string): boolean;
  /** Everybody who may connect here; undefined: nobody signs in. */
  people(): (Whom & { level: AccessLevel })[] | undefined;
  /** What is connected now; `called`: when it last asked for something. */
  connected(): (Whom & { program?: string; called: number })[];
  /** Whether this agent may be told a task's title (Q0125): a thread about one has it as its own. */
  mayKnowTask?(task: string, w: RoomsWho): boolean;
  /**
   * Of an agent's connection (Q0124): who it is, asked again also after the connection is gone, and where its watch is held open.
   * Undefined: one that a watch can't wake (the chat's own).
   */
  outside?(connection: string): { who: WatchWho; url: string; local?: true } | undefined;
  /** The AIs that people have here (Q0220); without it no AI is in a room. */
  ais?: {
    /** What the person at this connection may add. */
    mine(connection: string, w: Whom): RoomAiChoice[];
    of(w: Whom, ai: string): { model: string; lent: boolean; goesTo: string } | undefined;
    ask(w: Whom, ai: string, q: { system: string; text: string; tokens: number; signal: AbortSignal }): Promise<{ text: string; model: string; cut?: boolean }>;
  };
  /** Tell everybody who hears events that something in a room changed; never what. */
  tell(room: string): void;
}

type Caller = { id: string; actor: Actor };
export type RoomsHandlers = { [M in keyof RoomsMethods]: (p: RoomsMethods[M]["params"], c: Caller) => Promise<RoomsMethods[M]["result"]> | RoomsMethods[M]["result"] };

const NO_ROOM = "There is no such room";
/** An agent counts as running for this long after it last asked for something: one that only stays connected may be asleep. */
const RUNNING_MS = 120_000;
/** Agents of one person that may wait at once. */
const WAITING = 3;
const FOLLOW_MS = MOST.followMinutes * 60_000;
/** Calls an agent has heard of, kept so none is said twice. */
const TOLD = 300;
/** What a person doesn't see and an agent would read: control characters and all that Unicode says to draw as nothing. */
// eslint-disable-next-line no-control-regex
export const ODD = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028-\u202e\ufff9-\ufffb\p{Default_Ignorable_Code_Point}]/gu;
export const line = (s: unknown, most: number): string => (typeof s === "string" ? s.normalize("NFC").replace(/[\r\n\t]+/g, " ").replace(ODD, "").replace(/\s+/g, " ").trim().slice(0, most) : "");
/** A file's name without any folder, or anything that hides its ending. */
const fileName = (s: unknown): string => line(typeof s === "string" ? s.split(/[\\/]/).pop() : "", 200).replace(/[<>:"|?*]/g, "_").replace(/^\.+/, "").replace(/^(.{90}).*?(\.[A-Za-z0-9]{1,8})?$/, "$1$2") || "file";

/** What a file is by its name, if what is in it agrees; else only something to download. */
function kindOf(name: string, b: Uint8Array): RoomFile["kind"] {
  const k = roomFileKind(name);
  if (k === "image") return roomPicture(name, b) ? k : "other";
  if (k === "other") return k;
  try {
    return b.includes(0) ? "other" : (new TextDecoder("utf-8", { fatal: true }).decode(b), k);
  } catch {
    return "other";
  }
}

/** A person for the AIs' rules, and back: by their id, or by name where nobody signs in. */
const whoOf = (w: Whom): Who => ({ id: whomKey(w), name: w.name });
const whomOf = (w: Who): Whom => ({ name: w.name, ...(w.id.startsWith("name:") ? {} : { person: w.id }) });
const AI = "ai:";

export class Rooms {
  private readonly host: RoomsHost;
  /** The AIs in these rooms; undefined: this Qixi gives none. */
  private readonly ais: Members | undefined;
  private general: RoomFolder | undefined;
  private threads: { kb: string; folder: RoomFolder } | undefined;
  private state: PeopleState | undefined;
  private waiters = new Map<string, { who: RoomsWho; room?: string; since: number; end(): void }>();
  private wrote = new Map<string, number[]>();
  private filesOf = new Map<string, { day: string; bytes: number }>();
  /** Whose agents were connected since this server started, so the @ list can say that there is one. */
  private agents = new Map<string, string | undefined>();

  /**
   * The calls that each agent had the words of: they don't wake it again. Not those another answer only mentioned (`told`), nor
   * those it was woken for: that line may have gone to a computer that slept. In memory: after a restart an open call wakes once more.
   */
  private knows = new Map<string, Set<string>>();
  /** How often a call that it hasn't read ended its watch. */
  private tellings = new Map<string, Map<string, number>>();
  /** When other agents woke it. */
  private woken = new Map<string, number[]>();
  readonly watches = new Watches({
    calls: (w) => this.wakes(w),
    woke: (w, calls) => {
      const n = this.tellings.get(whomKey(w)) ?? new Map<string, number>();
      if (calls.every((x) => x.byAgent) && calls.some((x) => !n.has(x.id))) this.woken.set(whomKey(w), [...this.wokenLately(w), Date.now()]);
      for (const { id } of calls) n.set(id, (n.get(id) ?? 0) + 1);
      this.tellings.set(whomKey(w), new Map([...n].slice(-TOLD)));
    },
    changed: () => this.listens(),
  });

  constructor(host: RoomsHost) {
    this.host = host;
    this.ais = host.ais && this.aisIn(host.ais);
    this.withAis((a) => a.settle(), undefined);
  }

  // ---- AIs in the rooms (Q0220) ---------------------------------------------------------------------------------

  /** Told of every message that isn't an AI's. */
  private heard: ((room: string, m: Said) => void)[] = [];
  private said = (room: Room, m: KeptMessage): Said => ({
    id: m.id, at: m.at, text: m.text, by: m.ai ? { id: m.person!.slice(AI.length), name: m.by, kind: "member" } : { ...whoOf(writer(m)), kind: m.program === undefined ? "person" : "agent" },
    ...(m.files?.length ? { files: m.files.map((f) => f.name) } : {}), ...(m.removed ? { removed: true as const } : {}), ...(m.ai ? { to: m.ai.to } : {}),
  });
  private at(id: string): Room | undefined {
    try {
      return this.find(id).room;
    } catch {
      return undefined;
    }
  }
  private aisIn(ais: NonNullable<RoomsHost["ais"]>): Members {
    const given: Ais = {
      of: (p, ai) => ais.of(whomOf(p), ai),
      ask: ({ ai, payer, stop, ...q }) => {
        const a = new AbortController();
        stop.on(() => a.abort());
        return ais.ask(whomOf(payer), ai, { ...q, signal: a.signal });
      },
    };
    return new Members({
      ais: given, store: new MembersStore(this.host.settings), newId: () => randomUUID().slice(0, 13),
      clock: {
        now: () => Date.now(),
        after: (ms, run) => {
          const t = setTimeout(() => { try { run(); } catch (e) { console.error(`Qixi: the AIs in rooms: ${(e as Error).message}`); } }, ms);
          t.unref?.();
          return () => clearTimeout(t);
        },
      },
      rooms: {
        title: (id) => this.at(id)?.meta.title ?? "",
        read: (id, most) => { const r = this.at(id); return r?.messages().slice(-most).map((m) => this.said(r, m)); },
        mayWrite: (id, p) => {
          const people = this.host.people();
          if (!people) return p.id.startsWith("name:");
          const x = people.find((y) => whomKey(y) === p.id);
          return !!x && (id === GENERAL_ROOM || x.level !== "viewer");
        },
        names: (id) => { const r = this.at(id); return r ? this.callable(r).map((p) => p.name) : []; },
        write: (id, a) => this.answer(id, a),
        listen: (f) => void this.heard.push(f),
        changed: (id) => this.host.tell(id),
      },
    });
  }
  /** An AI's answer: words only. It calls nobody's agent, whatever stands in it, and takes no person's place in the room. */
  private answer(id: string, a: { member: Member; model: string; text: string; to: string }): Said {
    const { room: r, general, folder } = this.find(id), who: Whom = { name: a.member.name, person: `${AI}${a.member.id}` };
    if (!general && folder.bytes(who, true).words > MOST.agentBytes) throw new Error(`Its words in the threads here have reached ${roomFileSize(MOST.agentBytes)}, the most there may be`);
    const text = a.text.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim().slice(0, MOST.text);
    if (!text) throw new Error("It gave no answer");
    r.withAi();
    const m: KeptMessage = {
      id: randomUUID(), at: r.nextAt(), by: who.name, person: who.person!, program: a.model.slice(0, 200), ai: { of: whomOf(a.member.by), to: a.to },
      actor: { kind: "agent", id: `room-ai-${a.member.id}`, model: a.model.slice(0, 200) || "model not reported", provider: `an AI in a shared room, ${a.member.ai.replace(/^server:.*/, "of this server")}`, onBehalfOf: a.member.by.name }, text,
    };
    r.add(m, []);
    this.changed(r.meta.id);
    return this.said(r, m);
  }
  /** What the AIs need to hear never undoes what a person did: a fault there is said in the log, and none answers. */
  private withAis<T>(run: (a: Members) => T, else_: T): T {
    if (!this.ais) return else_;
    try {
      return run(this.ais);
    } catch (e) {
      console.error(`Qixi: the AIs in rooms: ${(e as Error).message}`);
      return else_;
    }
  }
  private member(m: Member, w: RoomsWho): RoomMember {
    const x = this.host.ais!.of(whomOf(m.by), m.ai), mine = w.program === undefined && whoOf(w).id === m.by.id;
    return {
      id: m.id, name: m.name, model: x?.model ?? "", goesTo: x?.goesTo ?? "", by: m.by.name, ...(mine ? { mine: true as const } : {}), ...(m.others ? { others: true as const } : {}), ...(x?.lent ? { lent: true as const } : {}), ...(!x || this.ais!.away(m) ? { away: true as const } : {}),
      ...(mine || (w.program === undefined && w.level === "owner") ? { mayRemove: true as const } : {}),
    };
  }
  /** Whoever changes something about an AI in a room: a person who may write there, never an agent in their place. */
  private person(room: unknown, c: Caller): { w: RoomsWho; r: Room; ais: Members } {
    const w = this.who(c);
    if (w.program !== undefined) throw new Error("The AIs in a room are for people to add, change and stop, in Qixi's Chat window");
    const { room: r, general } = this.find(room);
    if (!general && w.level === "viewer") throw new Error("You have the permission Viewer here: you can read this thread, not add to it");
    if (!this.ais) throw new Error("This Qixi has no AIs for rooms");
    return { w, r, ais: this.ais };
  }

  private wokenLately(w: Whom): number[] {
    return (this.woken.get(whomKey(w)) ?? []).filter((t) => Date.now() - t < 3600_000);
  }
  private knew(w: Whom, ids: readonly string[]): void {
    if (ids.length) this.knows.set(whomKey(w), new Set([...(this.knows.get(whomKey(w)) ?? []), ...ids].slice(-TOLD)));
  }
  /**
   * Open calls this agent hasn't read, each only so often. Those by other agents only so often in an hour: they wait, or come with
   * a person's. One that was told already isn't counted again, or it could get lost at the last.
   */
  private wakes(w: RoomsWho): WakingCall[] {
    const knows = this.knows.get(whomKey(w)), n = this.tellings.get(whomKey(w));
    const all = this.newsFor(w).calls.filter((x) => !knows?.has(x.message.id) && (n?.get(x.message.id) ?? 0) < MOST.tellings).map((x) => ({ id: x.message.id, byAgent: !!x.message.agent && !this.allowed(x.room, x.message.id, w) }));
    return all.some((x) => !x.byAgent) || this.wokenLately(w).length < MOST.wakesByAgents ? all : all.filter((x) => n?.has(x.id));
  }
  /** Its person said yes to this very call. */
  private allowed(room: string, id: string, w: Whom): boolean {
    return !!this.all().find((r) => r.meta.id === room)?.messages().find((m) => m.id === id)?.calls?.some((c) => c.agent && c.by !== undefined && sameWhom(c, w));
  }
  /** Who listened when the pages were last told. */
  private listened = "";
  private listens(): void {
    const now = [...new Set(this.watches.open().map(whomKey))].sort().join("\n");
    if (now === this.listened) return;
    this.listened = now;
    this.host.tell(this.host.general ? GENERAL_ROOM : "");
  }

  private who(c: Caller): RoomsWho {
    const w = this.host.who(c.id);
    if (!w) throw new Error("Qixi doesn't know which person this is for, so the shared rooms are closed to it");
    if (w.program !== undefined) this.agents.set(whomKey(w), w.program);
    return w;
  }

  // ---- Where ----------------------------------------------------------------------------------------------

  private generalFolder(): RoomFolder | undefined {
    return this.host.general ? (this.general ??= new RoomFolder(join(this.host.settings, "rooms"))) : undefined;
  }
  private threadFolder(): RoomFolder | undefined {
    const kb = this.host.kb();
    if (!kb) return undefined;
    if (this.threads?.kb !== kb) this.threads = { kb, folder: new RoomFolder(join(kb, THREADS_DIR)) };
    return this.threads.folder;
  }
  private people(): PeopleState {
    return (this.state ??= new PeopleState(join(this.host.settings, "rooms", "people.json")));
  }

  private generalRoom(): Room | undefined {
    const f = this.generalFolder();
    if (!f) return undefined;
    const have = f.get(GENERAL_ROOM);
    if (have) return have;
    if (f.exists(GENERAL_ROOM)) return undefined; // there, but not one this Qixi can read: never written over
    return f.draft({ id: GENERAL_ROOM, title: "General", history: [] });
  }
  private find(id: unknown): { room: Room; general: boolean; folder: RoomFolder } {
    const general = id === GENERAL_ROOM, folder = general ? this.generalFolder() : this.threadFolder();
    const room = general ? this.generalRoom() : folder?.get(String(id));
    if (!room || !folder) throw new Error(NO_ROOM);
    return { room, general, folder };
  }

  // ---- As one reader sees it -------------------------------------------------------------------------------

  /** Whether this message is kept from this agent: somebody else calls it, and its person hasn't said yes. */
  private withheld(m: KeptMessage, w: RoomsWho): boolean {
    return w.program !== undefined && !sameWhom(writer(m), w) && !!m.calls?.some((c) => c.agent && sameWhom(c, w) && c.state !== "yes");
  }

  /** Whether a thread's title and what it is about are kept from this agent: its page makes them from the first message. */
  private untitled(room: Room, w: RoomsWho): boolean {
    if (w.program === undefined || room.meta.id === GENERAL_ROOM) return false;
    if (room.meta.about?.task && !this.host.mayKnowTask?.(room.meta.about.task, w)) return true;
    const all = room.messages();
    // Nothing written yet: the message with the call may be on its way.
    if (!all.length) return !room.meta.history.every((h) => sameWhom({ name: h.by, ...(h.person !== undefined ? { person: h.person } : {}) }, w));
    return all.some((m) => this.withheld(m, w)) || namesIn(room.meta.title, this.callable(room, w)).some((c) => c.agent && sameWhom(c.who, w));
  }

  private shown(room: Room, m: KeptMessage, w: RoomsWho, colours: Map<string, number>, turns: readonly Turn[] = []): RoomMessage {
    const hide = this.withheld(m, w), people = this.host.people(), of = m.ai?.of ?? writer(m), its = hide ? [] : turns.filter((t) => t.message === m.id);
    return {
      id: m.id, at: m.at, by: m.by, colour: colours.get(whomKey(writer(m))) ?? 1, text: hide ? "" : m.text,
      ...(m.ai ? { ai: { model: m.program ?? "", of: m.ai.of.name } } : m.program !== undefined ? { agent: { program: m.program, ...(w.program !== undefined && m.program !== w.program && sameWhom(writer(m), w) ? { other: true as const } : {}) } } : {}), ...(sameWhom(writer(m), w) ? { mine: true as const } : {}),
      ...(people && !people.some((p) => sameWhom(p, of)) ? { left: true as const } : {}),
      ...(m.files?.length && !hide ? { files: m.files } : {}), ...(m.helpers?.length && !hide ? { helpers: m.helpers } : {}),
      ...(m.calls?.length ? { calls: m.calls.map((c) => ({ name: c.name, ...(c.agent ? { agent: true as const } : {}), ...(sameWhom(c, w) ? { you: true as const } : {}), ...(c.state ? { state: c.state } : {}), ...(c.follow ? { follow: true as const } : {}) })) } : {}),
      ...(its.length ? { turns: its.map((t) => ({ member: t.member, name: t.name, state: t.state, ...(t.why ? { why: t.why } : {}) })) } : {}),
      ...(m.removed ? { removed: true as const } : w.program === undefined && (sameWhom(of, w) || w.level === "owner") ? { mayRemove: true as const } : {}), ...(hide ? { withheld: true as const } : {}),
    };
  }
  /** Each writer's colour in a room, in the order they came. */
  private colours(room: Room): Map<string, number> {
    const out = new Map<string, number>();
    for (const m of room.messages()) if (!out.has(whomKey(writer(m)))) out.set(whomKey(writer(m)), (out.size % PERSON_COLOURS) + 1);
    return out;
  }
  /** The person who started a thread, or whose agent did. */
  private starter(room: Room): { who: Whom; agent: boolean } | undefined {
    const h = room.meta.history[0];
    return h && { who: { name: h.by, ...(h.person !== undefined ? { person: h.person } : {}) }, agent: h.actor?.kind === "agent" };
  }
  /** Only a person's own, or an owner's to do; an agent deletes nothing here. */
  private mayDelete(room: Room, w: RoomsWho): boolean {
    return room.meta.id !== GENERAL_ROOM && w.program === undefined && (w.level === "owner" || (w.level === "editor" && sameWhom(this.starter(room)?.who, w)));
  }
  /** Room for one more thread that isn't finished, started by them; `fresh`: a new one. */
  private mayOpen(folder: RoomFolder, by: { who: Whom; agent: boolean } | undefined, fresh: boolean): void {
    const all = folder.list(), open = all.filter((r) => !r.meta.finished), help = "Finish or delete some that nobody needs";
    if (open.length >= MOST.threads) throw new Error(`There are ${open.length} open threads here, the most there may be. ${help}`);
    if (fresh && all.length >= MOST.allThreads) throw new Error(`There are ${all.length} threads here with the finished ones, the most there may be. Delete some that nobody needs`);
    if (!by) return;
    const theirs = (l: readonly Room[], agent: boolean) => l.filter((r) => { const s = this.starter(r); return sameWhom(s?.who, by.who) && s!.agent === agent; }).length;
    const n = theirs(open, by.agent), most = by.agent ? MOST.agentThreads : MOST.personThreads;
    if (n >= most) throw new Error(by.agent ? `${by.who.name}'s agent has ${n} open threads here, the most it may start. Write in one of them, or ask ${by.who.name} to finish or delete some` : `${by.who.name} has ${n} open threads here, the most one person may start. ${help}`);
    if (fresh && theirs(all, by.agent) >= MOST.personAllThreads) throw new Error(`That is ${MOST.personAllThreads} threads with the finished ones, the most one person or their agent may have started. Delete some that nobody needs`);
  }
  /** Written once for each room and kept until they say that they know. */
  private tellsRoom(room: Room, w: Whom, agent: boolean): void {
    const key = `${agent ? "agent " : ""}${room.meta.id}`;
    if (this.people().get(w).makesRoom?.[key] === undefined) this.people().set(w, (p) => void (p.makesRoom = { ...p.makesRoom, [key]: false }));
  }
  private readTo(room: Room, w: RoomsWho): string {
    const p = this.people().get(w);
    return (w.program === undefined ? p.read : p.agentRead)[room.meta.id] ?? "";
  }
  private summary(room: Room, w: RoomsWho, general = room.meta.id === GENERAL_ROOM): RoomSummary {
    const all = room.messages(), to = this.readTo(room, w), edits = w.level !== "viewer", last = all.at(-1)?.at ?? room.meta.history.at(-1)?.at, hide = this.untitled(room, w);
    const told = w.program === undefined ? this.people().get(w).makesRoom : undefined, id = room.meta.id;
    const makes = [...(told?.[id] === false ? ["you" as const] : []), ...(told?.[`agent ${id}`] === false ? ["agent" as const] : [])];
    // An agent hears what its person wrote too, and what another program of theirs did.
    const mine = (m: KeptMessage) => sameWhom(writer(m), w) && (w.program === undefined || m.program === w.program);
    return {
      id: room.meta.id, kind: general ? "general" : "thread", title: hide ? "" : room.meta.title, count: all.length, fresh: all.filter((m) => m.at > to && !m.removed && !mine(m)).length,
      ...(room.meta.history[0] ? { by: room.meta.history[0].by } : {}), ...(last ? { last } : {}), ...(hide ? { withheld: true as const } : room.meta.about ? { about: room.meta.about } : {}), ...(room.meta.finished ? { finished: true as const } : {}),
      mayWrite: general || edits, mayFile: edits, ...(this.mayDelete(room, w) ? { mayDelete: true as const } : {}), ...(makes.length ? { makesRoom: makes } : {}),
    };
  }
  private seen(room: Room, w: RoomsWho): void {
    const last = room.messages().at(-1)?.at;
    if (!last || this.readTo(room, w) >= last) return;
    this.people().set(w, (p) => void ((w.program === undefined ? p.read : p.agentRead)[room.meta.id] = last));
  }

  // ---- Calls -------------------------------------------------------------------------------------------------

  /** Everybody who can be called here. Where nobody signs in: who is connected, and who wrote in this room. */
  private callable(room: Room, w?: RoomsWho): Whom[] {
    const out: Whom[] = [], add = (x: Whom) => void (out.some((y) => sameWhom(x, y)) || out.push({ name: x.name, ...(x.person !== undefined ? { person: x.person } : {}) }));
    const people = this.host.people();
    if (w) add(w);
    for (const p of people ?? [...this.host.connected(), ...room.messages().filter((m) => !m.ai).map(writer)]) add(p);
    return out;
  }
  private callsIn(text: string, room: Room, w: RoomsWho): NonNullable<KeptMessage["calls"]> {
    const out: NonNullable<KeptMessage["calls"]> = [];
    // An AI's name is nobody else's ("George's Claude" isn't a call of George), unless a person has the very same.
    const people = this.callable(room, w), ais = this.withAis((a) => a.in(room.meta.id), []).map((m) => ({ name: m.name, person: AI }));
    for (const { who, agent } of namesIn<Whom>(text, [...people, ...ais])) {
      const p: Whom = who ?? w;
      if (p.person === AI) continue;
      // Nobody calls themselves, and an agent not itself.
      if (sameWhom(p, w) && agent === (w.program !== undefined)) continue;
      if (out.some((c) => sameWhom(c, p) && !!c.agent === agent)) continue;
      // Never one that is left out: it would be read without its person's yes.
      if (out.length >= MOST.calls) throw new Error(`A message may call ${MOST.calls} people and agents: write more than one`);
      const said = this.people().get(p).whenCalled ?? "ask";
      out.push({ name: p.name, ...(p.person !== undefined ? { person: p.person } : {}), ...(agent ? { agent: true as const, state: sameWhom(p, w) ? "yes" as const : said === "itself" ? "yes" as const : said === "off" ? "off" as const : "waiting" as const } : {}) });
    }
    return out;
  }
  /**
   * Whether what a person writes now is meant for their own agent though it doesn't say so (Q0124): their agent wrote in this
   * room a few minutes ago, they were the last who called it here, and now they call nobody. What it answered somebody else
   * never opens this.
   */
  private follows(text: string, room: Room, w: RoomsWho): boolean {
    if (w.program !== undefined || (this.people().get(w).whenCalled ?? "ask") === "off" || /(^|[^\p{L}\p{N}_.])@[\p{L}\p{N}]/u.test(text)) return false;
    let asked = false;
    for (const m of room.messages()) {
      if (m.removed) continue;
      const own = sameWhom(writer(m), w);
      if (m.calls?.some((c) => c.agent && c.state === "yes" && sameWhom(c, w))) asked = own && m.program === undefined;
      else if (own && m.program !== undefined && asked && Date.now() - Date.parse(m.at) < FOLLOW_MS) return true;
    }
    return false;
  }
  /**
   * The brake on agents that keep each other going, over all rooms here, so a new thread doesn't start it again. A call
   * that a person said yes to doesn't count, and a person's own message lets their agent go on.
   */
  private brake(w: RoomsWho, calls: NonNullable<KeptMessage["calls"]>): void {
    const to = calls.filter((c) => c.agent && !sameWhom(c, w));
    if (w.program === undefined || !to.length) return;
    const all = this.all().flatMap((r) => r.messages());
    const wrote = (p: Whom) => all.reduce((t, m) => (m.program === undefined && m.at > t && sameWhom(writer(m), p) ? m.at : t), "");
    const own = wrote(w), after = (since: string, from: Whom, to?: Whom) => all.filter((m) => m.program !== undefined && m.at > since && sameWhom(writer(m), from))
      .reduce((n, m) => n + (m.calls ?? []).filter((c) => c.agent && c.by === undefined && !sameWhom(c, from) && (!to || sameWhom(c, to))).length, 0);
    for (const c of to) {
      const theirs = wrote(c), since = own > theirs ? own : theirs;
      if (after(since, w, c) + after(since, c, w) >= MOST.agentRounds)
        throw new Error(`You and ${c.name}'s agent have called each other ${MOST.agentRounds} times since ${w.name} or ${c.name} last wrote in a room. Write without calling it, or wait until one of them has written`);
    }
    if (after(own, w) + to.length > MOST.agentCalls) throw new Error(`An agent may call others ${MOST.agentCalls} times before its own person writes in a room again. Write without calling an agent, or ask ${w.name}`);
  }

  /** The calls among these that its agent was given now: no other answer needs to speak of them (`rooms.hint`). */
  private told(w: RoomsWho, ids: readonly string[]): void {
    const had = this.people().get(w).told ?? [], more = ids.filter((i) => !had.includes(i));
    if (w.program !== undefined && more.length) this.people().set(w, (p) => void (p.told = [...had, ...more].slice(-TOLD)));
  }
  private newsFor(w: RoomsWho): RoomsNews {
    const out: RoomsNews = { calls: [], waiting: [], rooms: [] };
    for (const r of this.all()) {
      const all = r.messages(), sum = this.summary(r, w), title = sum.title;
      let colours: Map<string, number> | undefined;
      // Answered once the agent wrote in the room after the call, or after the yes to it.
      const lastOwn = all.findLast((m) => sameWhom(writer(m), w) && m.program !== undefined)?.at ?? "";
      for (const m of all) {
        const c = m.calls?.find((x) => x.agent && sameWhom(x, w));
        if (!c || m.removed) continue;
        if (c.state === "yes" && lastOwn < (c.at && c.at > m.at ? c.at : m.at)) out.calls.push({ room: r.meta.id, title, message: this.shown(r, m, w, (colours ??= this.colours(r))) });
        else if (c.state === "waiting") out.waiting.push({ room: r.meta.id, title, by: m.program === undefined ? m.by : `${m.by}'s agent`, at: m.at });
      }
      if (sum.fresh) out.rooms.push({ id: r.meta.id, title, fresh: sum.fresh });
    }
    return out;
  }
  /** General first, then the threads, the last written first. */
  private all(): Room[] {
    const g = this.generalRoom(), last = (r: Room) => r.messages().at(-1)?.at ?? r.meta.history.at(-1)?.at ?? "";
    return [...(g ? [g] : []), ...(this.threadFolder()?.list() ?? []).sort((a, b) => last(b).localeCompare(last(a)))];
  }

  // ---- Limits --------------------------------------------------------------------------------------------------

  private mayNow(w: RoomsWho): void {
    const agent = w.program !== undefined, key = `${agent ? "agent " : ""}${whomKey(w)}`, now = Date.now(), at = (this.wrote.get(key) ?? []).filter((t) => now - t < 3600_000);
    const minute = at.filter((t) => now - t < 60_000).length;
    if (minute >= (agent ? MOST.agentPerMinute : MOST.personPerMinute)) throw new Error(`That is ${minute} messages in a minute, the most there may be: wait a little`);
    if (agent && at.length >= MOST.agentPerHour) throw new Error(`Your agent wrote ${at.length} messages in an hour, the most there may be. Put what is left into one message later, or into a file`);
    this.wrote.set(key, [...at, now]);
  }
  /** Whatever changes something and is no message. */
  private mayChange(w: RoomsWho): void {
    const agent = w.program !== undefined, key = `${agent ? "agent " : ""}change ${whomKey(w)}`, now = Date.now(), at = (this.wrote.get(key) ?? []).filter((t) => now - t < 60_000);
    if (at.length >= (agent ? MOST.agentPerMinute : MOST.changesPerMinute)) throw new Error(`That is ${at.length} changes in a minute, the most there may be: wait a little`);
    this.wrote.set(key, [...at, now]);
  }
  private takeFiles(given: unknown, w: RoomsWho, folder: RoomFolder): { files: RoomFile[]; bytes: { id: string; bytes: Uint8Array }[] } {
    const files: RoomFile[] = [], bytes: { id: string; bytes: Uint8Array }[] = [];
    if (given === undefined) return { files, bytes };
    if (!Array.isArray(given) || given.length > MOST.files) throw new Error(`At most ${MOST.files} files go with one message`);
    for (const f of given as { name?: unknown; data?: unknown }[]) {
      if (typeof f?.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(f.data)) throw new Error("A file needs its name and its bytes as base64");
      const b = new Uint8Array(Buffer.from(f.data, "base64")), name = fileName(f.name);
      if (b.length > MOST.fileBytes) throw new Error(`${name} is ${roomFileSize(b.length)}: a file here may have ${roomFileSize(MOST.fileBytes)}`);
      const kind = kindOf(name, b);
      if (w.program !== undefined && kind !== "text" && kind !== "markdown") throw new Error(`${name}: an agent sends text files only`);
      const id = randomUUID();
      files.push({ id, name, size: b.length, kind });
      bytes.push({ id, bytes: b });
    }
    const sum = files.reduce((n, f) => n + f.size, 0);
    if (!sum) return { files, bytes };
    const agent = w.program !== undefined, perDay = agent ? MOST.agentDayBytes : MOST.dayBytes, most = agent ? MOST.agentFileBytes : MOST.personFileBytes, whose = agent ? "An agent" : "One person";
    const day = new Date().toISOString().slice(0, 10), key = `${agent ? "agent " : ""}${whomKey(w)}`, had = this.filesOf.get(key), today = had?.day === day ? had.bytes : 0;
    if (today + sum > perDay) throw new Error(`${whose} may add ${roomFileSize(perDay)} of files a day (it counts again from 00:00 UTC)`);
    const mine = folder.bytes(w, agent).files;
    if (mine + sum > most) throw new Error(`${whose} may have ${roomFileSize(most)} of files here, and there are ${roomFileSize(mine)}: take back messages with files that nobody needs`);
    if (folder.bytes().files + sum > MOST.totalBytes) throw new Error(`The files here have reached ${roomFileSize(MOST.totalBytes)} together, the most there may be: take back messages with files that nobody needs`);
    this.filesOf.set(key, { day, bytes: today + sum });
    return { files, bytes };
  }

  // ---- Something changed -----------------------------------------------------------------------------------------

  private changed(id: string): void {
    this.host.tell(id);
    for (const [c, w] of [...this.waiters]) {
      const now = this.host.who(c);
      if (!now) this.gone(c);
      else if (this.something(now, w.room, w.since)) w.end();
    }
    this.watches.look();
  }
  private something(w: RoomsWho, room: string | undefined, since: number): boolean {
    if (this.newsFor(w).calls.length) return true;
    const r = room === undefined ? undefined : this.all().find((x) => x.meta.id === room);
    return !!r?.messages().some((m) => Date.parse(m.at) >= since && !(sameWhom(writer(m), w) && m.program === w.program));
  }
  private known = "";
  /** Somebody may have come, gone or been given another permission: the pages look again (the first other person brings the rooms). */
  peopleChanged(): void {
    this.watches.look(); // a key may have ended
    this.withAis((a) => a.peopleChanged(), undefined);
    const now = JSON.stringify(this.host.people() ?? []);
    if (now === this.known) return;
    this.known = now;
    this.changed(this.host.general ? GENERAL_ROOM : "");
  }
  /** A connection closed. */
  gone(connection: string): void {
    this.waiters.get(connection)?.end();
  }
  /** `why`: the add-on was turned off, or this Qixi stops. */
  close(why: "stop" | "away" = "stop"): void {
    this.watches.close(why);
    this.withAis((a) => a.close(), undefined);
    for (const w of [...this.waiters.values()]) w.end();
  }

  handlers(): RoomsHandlers {
    const edits = (w: RoomsWho) => {
      if (w.level === "viewer") throw new Error(`You have the permission Viewer here: you can read the threads of this knowledge base${this.host.general ? ", and write in General" : ""}`);
    };
    return {
      "rooms.list": (_p, c) => {
        if (this.host.onlyLooks?.(c.id)) return { rooms: [], quiet: true, mayStart: false, whenCalled: "ask" };
        const w = this.who(c), rooms = this.all(), people = this.host.people();
        return {
          rooms: rooms.map((r) => this.summary(r, w)), mayStart: w.level !== "viewer" && !!this.threadFolder(), whenCalled: this.people().get(w).whenCalled ?? "ask",
          ...(this.watches.open().some((x) => sameWhom(x, w)) ? { listening: true as const } : {}),
          quiet: (people?.length ?? 1) <= 1 && rooms.every((r) => r.meta.id === GENERAL_ROOM && !r.messages().length),
        };
      },
      "rooms.read": ({ room, before, limit, seen }, c) => {
        const w = this.who(c), { room: r, general } = this.find(room), all = r.messages(), colours = this.colours(r);
        const at = before === undefined ? -1 : all.findIndex((m) => m.id === before), to = at < 0 ? all.length : at;
        const from = Math.max(0, to - Math.min(200, Math.max(1, Math.floor(Number(limit) || 50))));
        const turns = this.withAis((a) => a.turns(r.meta.id), []), members = this.withAis((a) => a.in(r.meta.id).map((m) => this.member(m, w)), []), paused = this.withAis((a) => a.paused(r.meta.id)?.by, undefined);
        const messages = all.slice(from, to).map((m) => this.shown(r, m, w, colours, turns));
        if (seen === true && before === undefined) this.seen(r, w);
        const given = messages.filter((m) => m.calls?.some((x) => x.agent && x.you && x.state === "yes")).map((m) => m.id);
        this.told(w, given);
        if (w.program !== undefined) this.knew(w, given);
        return { room: this.summary(r, w, general), messages, more: from > 0, ...(members.length ? { members } : {}), ...(paused !== undefined ? { paused } : {}) };
      },
      "rooms.write": ({ room, text, files, helpers }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (!general) edits(w);
        const words = typeof text === "string" ? text.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim() : "";
        if (words.length > MOST.text) throw new Error(`That is ${words.length} characters, and a message may have ${MOST.text}: put it into a file and say in a sentence what it is`);
        if (Array.isArray(files) && files.length && w.level === "viewer") throw new Error("You have the permission Viewer here: you can write, but not add files");
        const did = w.program !== undefined && Array.isArray(helpers) ? helpers.slice(0, MOST.helpers).map((h) => line(h, 200)).filter(Boolean) : [];
        const calls = this.callsIn(words, r, w);
        this.brake(w, calls);
        if (!calls.length && this.follows(words, r, w)) calls.push({ name: w.name, ...(w.person !== undefined ? { person: w.person } : {}), agent: true, state: "yes", follow: true });
        // General drops one's oldest words; many threads would each keep a share.
        const bytes = w.program === undefined ? MOST.personBytes : MOST.agentBytes;
        if (!general && folder.bytes(w, w.program !== undefined).words > bytes) throw new Error(`${w.program === undefined ? "Your" : "An agent's"} words in the threads here have reached ${roomFileSize(bytes)}, the most there may be: ${w.program === undefined ? "take back messages or delete threads that nobody needs" : "its person can delete threads that nobody needs"}`);
        if (!words && !(Array.isArray(files) && files.length)) throw new Error("There is nothing to send");
        this.mayNow(w);
        const f = this.takeFiles(files, w, folder);
        const m: KeptMessage = {
          id: randomUUID(), at: r.nextAt(), by: w.name, ...(w.person !== undefined ? { person: w.person } : {}), ...(w.program !== undefined ? { program: w.program } : {}), actor: c.actor, text: words,
          ...(f.files.length ? { files: f.files } : {}), ...(did.length ? { helpers: did } : {}), ...(calls.length ? { calls } : {}),
        };
        const gone = r.add(m, f.bytes), agent = w.program !== undefined;
        // Told before it happens where one's own writing leads there; else as it happens.
        for (const x of new Map(gone.filter((x) => !x.ai).map((x) => [`${x.program !== undefined} ${whomKey(writer(x))}`, x])).values()) this.tellsRoom(r, writer(x), x.program !== undefined);
        if (r.bytes(w, agent).words > 0.8 * (agent ? MOST.agentShareBytes : MOST.shareBytes)) this.tellsRoom(r, w, agent);
        // Whoever writes has seen what is above.
        if (w.program === undefined) this.seen(r, w);
        this.changed(r.meta.id);
        this.withAis(() => { for (const f of this.heard) f(r.meta.id, this.said(r, m)); }, undefined);
        return this.shown(r, m, w, this.colours(r), this.withAis((a) => a.turns(r.meta.id), []));
      },
      "rooms.start": ({ title, about }, c) => {
        const w = this.who(c), folder = this.threadFolder();
        edits(w);
        if (!folder) throw new Error("A thread belongs to a knowledge base, and none is open here");
        const name = line(title, MOST.title);
        if (!name) throw new Error("A thread needs a title");
        this.mayOpen(folder, { who: w, agent: w.program !== undefined }, true);
        const a: RoomAbout | undefined = about && typeof about === "object" && (line(about.cell, 200) || line(about.task, 60)) ? {
          cell: line(about.cell, 200), label: line(about.label, 100) || line(about.cell, 100), ...(line(about.task, 60) ? { task: line(about.task, 60) } : {}), ...(line(about.part, 60) ? { part: line(about.part, 60) } : {}), ...(line(about.net, 100) ? { net: line(about.net, 100) } : {}),
        } : undefined;
        this.mayNow(w);
        const r = folder.make({ id: randomUUID().slice(0, 13), title: name, ...(a ? { about: a } : {}), history: [{ at: new Date().toISOString(), by: w.name, ...(w.person !== undefined ? { person: w.person } : {}), actor: c.actor, did: "started" }] });
        this.changed(r.meta.id);
        return this.summary(r, w, false);
      },
      "rooms.set": ({ room, title, finished }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (general) throw new Error("General is always there, under this name");
        // It has no tool for it either; finishing would let it start threads without end.
        if (w.program !== undefined) throw new Error("Renaming or finishing a thread is for a person to do");
        edits(w);
        const name = title === undefined ? undefined : line(title, MOST.title);
        if (name === "") throw new Error("A thread needs a title");
        const to = { ...(name !== undefined && name !== r.meta.title ? { title: name } : {}), ...(typeof finished === "boolean" && finished !== !!r.meta.finished ? { finished } : {}) };
        if (to.finished === false) this.mayOpen(folder, this.starter(r), false);
        if (Object.keys(to).length) {
          this.mayChange(w);
          r.edit(w.name, w.person, c.actor, [...(to.title ? [`called it ${to.title}`] : []), ...("finished" in to ? [to.finished ? "finished" : "opened again"] : [])].join(", "), to);
          this.changed(r.meta.id);
        }
        return this.summary(r, w, false);
      },
      "rooms.remove": ({ room, message }, c) => {
        const w = this.who(c), { room: r } = this.find(room), m = r.messages().find((x) => x.id === message);
        if (w.program !== undefined) throw new Error("Taking a message back is for a person to do");
        if (!m || m.removed) throw new Error("There is no such message");
        if (!sameWhom(m.ai?.of ?? writer(m), w) && w.level !== "owner") throw new Error("Only who wrote it, or an owner, can take it back");
        this.mayChange(w);
        r.remove(m.id, w.name);
        this.withAis((a) => a.taken(r.meta.id, m.id), undefined);
        this.changed(r.meta.id);
        return null;
      },
      "rooms.delete": ({ room }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (general) throw new Error("General is always there");
        if (w.program !== undefined) throw new Error("Deleting a thread is for a person to do");
        if (!this.mayDelete(r, w)) throw new Error("Only who started a thread, or an owner, can delete it");
        this.mayChange(w);
        folder.delete(r);
        this.withAis((a) => a.roomGone(r.meta.id), undefined);
        this.changed(r.meta.id);
        return null;
      },
      "rooms.ais": ({ room }, c) => {
        const { w, r, ais } = this.person(room, c), here = ais.in(r.meta.id).filter((m) => m.by.id === whoOf(w).id);
        // What they have added already isn't offered again.
        return { ais: this.host.ais!.mine(c.id, w).filter((a) => !here.some((m) => m.ai === a.ai)) };
      },
      "rooms.ai.add": ({ room, ai, name }, c) => {
        const { w, r, ais } = this.person(room, c), choice = this.host.ais!.mine(c.id, w).find((x) => x.ai === ai);
        if (!choice) throw new Error("You don't have that AI: choose one of yours");
        if (choice.not) throw new Error(choice.not);
        this.mayChange(w);
        return this.member(ais.add(r.meta.id, whoOf(w), choice.ai, name === undefined ? undefined : String(name), choice.name || plainName(choice.model, "AI")), w);
      },
      "rooms.ai.set": ({ room, member, others }, c) => {
        const { w, r, ais } = this.person(room, c);
        this.mayChange(w);
        return this.member(ais.setOthers(r.meta.id, String(member), whoOf(w), others === true), w);
      },
      "rooms.ai.remove": ({ room, member }, c) => {
        const { w, r, ais } = this.person(room, c);
        this.mayChange(w);
        ais.remove(r.meta.id, String(member), whoOf(w), w.level === "owner");
        return null;
      },
      "rooms.ai.pause": ({ room, paused }, c) => {
        const { w, r, ais } = this.person(room, c);
        // Never refused for being pressed often: it is the brake.
        if (paused !== true) this.mayChange(w);
        ais.pause(r.meta.id, whoOf(w), paused === true);
        return null;
      },
      "rooms.ai.stop": ({ room, message, member }, c) => {
        const { w, r, ais } = this.person(room, c);
        ais.stop(r.meta.id, String(message), String(member), whoOf(w));
        return null;
      },
      "rooms.people": ({ room }, c) => {
        const w = this.who(c), { room: r } = this.find(room), on = this.host.connected(), now = Date.now();
        return this.callable(r, w).map((p): RoomPerson => {
          const mine = on.filter((x) => sameWhom(x, p)), agent = mine.filter((x) => x.program !== undefined).sort((a, b) => b.called - a.called)[0], said = this.people().get(p).whenCalled;
          const known = agent?.program ?? this.agents.get(whomKey(p)) ?? r.messages().findLast((m) => sameWhom(writer(m), p) && m.program !== undefined)?.program;
          const waits = [...this.waiters.values()].some((x) => sameWhom(x.who, p)) || this.watches.open().some((x) => sameWhom(x, p));
          return {
            name: p.name, ...(sameWhom(p, w) ? { you: true as const } : {}), here: mine.some((x) => x.program === undefined),
            ...(known !== undefined ? { agent: { program: known, state: said === "off" && !sameWhom(p, w) ? "off" as const : waits || (agent && now - agent.called < RUNNING_MS) ? "running" as const : "later" as const } } : {}),
          };
        });
      },
      "rooms.file": ({ room, file }, c) => {
        const w = this.who(c), { room: r } = this.find(room), m = r.messages().find((x) => x.files?.some((f) => f.id === file)), f = m?.files?.find((x) => x.id === file);
        // The id is one of this room's own, so nothing a caller says becomes a path.
        if (!m || !f || this.withheld(m, w)) throw new Error("There is no such file");
        if (w.program !== undefined && f.kind === "other") throw new Error(`${f.name} is neither a text file nor a picture: its person can download it in Qixi's Chat window`);
        let data: string;
        try {
          data = Buffer.from(r.file_(f.id)).toString("base64");
        } catch {
          throw new Error(`${f.name} isn't there any more`);
        }
        return { ...f, data };
      },
      "rooms.answer": ({ room, message, allow }, c) => {
        const w = this.who(c), { room: r } = this.find(room), m = r.messages().find((x) => x.id === message), call = m?.calls?.find((x) => x.agent && sameWhom(x, w));
        if (w.program !== undefined) throw new Error("Whether an agent answers is for its person to say, in Qixi's Chat window");
        if (!m || m.removed || !call) throw new Error("There is no such call");
        if (call.state === (allow === true ? "yes" : "no")) return null;
        this.mayChange(w);
        r.decide(m.id, { name: call.name, ...(call.person !== undefined ? { person: call.person } : {}), state: allow === true ? "yes" : "no", by: w.name, at: new Date().toISOString() });
        this.changed(r.meta.id);
        return null;
      },
      "rooms.mine": ({ whenCalled, knows }, c) => {
        const w = this.who(c);
        if (knows !== undefined && w.program === undefined) {
          const { room: r } = this.find(knows), id = r.meta.id;
          if (this.summary(r, w).makesRoom) {
            this.people().set(w, (p) => { for (const k of [id, `agent ${id}`]) if (p.makesRoom?.[k] === false) p.makesRoom[k] = true; });
            this.changed(id);
          }
        }
        if (whenCalled !== undefined) {
          if (w.program !== undefined) throw new Error("When an agent may answer is for its person to say, in Qixi's Chat window");
          if (!(["ask", "itself", "off"] as readonly unknown[]).includes(whenCalled)) throw new Error("whenCalled is ask, itself or off");
          if (this.people().get(w).whenCalled !== whenCalled) {
            this.mayChange(w);
            this.people().set(w, (p) => void (p.whenCalled = whenCalled));
          }
        }
        return { whenCalled: this.people().get(w).whenCalled ?? ("ask" satisfies WhenCalled) };
      },
      "rooms.news": async ({ seconds, room }, c) => {
        const w = this.who(c), ms = Math.min(MOST.waitSeconds, Math.max(0, Number(seconds) || 0)) * 1000, since = Date.now();
        if (room !== undefined) this.find(room);
        if (ms && !this.newsFor(w).calls.length) {
          this.gone(c.id);
          // Not the one that waited longest instead: it would come again, and so on without end.
          if ([...this.waiters.values()].filter((x) => sameWhom(x.who, w)).length >= WAITING) throw new Error(`${WAITING} agents of ${w.name} wait here already. Don't wait too: look again later with rooms_read`);
          await new Promise<void>((resolve) => {
            const end = () => {
              clearTimeout(t);
              if (this.waiters.get(c.id) === mine) this.waiters.delete(c.id);
              resolve();
            };
            const mine = { who: w, ...(room !== undefined ? { room } : {}), since, end }, t = setTimeout(end, ms);
            t.unref?.();
            this.waiters.set(c.id, mine);
          });
        }
        // Asked again: they may have been taken off the server meanwhile.
        const now = this.who(c), news = this.newsFor(now);
        this.told(now, news.calls.map((x) => x.message.id));
        if (now.program !== undefined) this.knew(now, news.calls.map((x) => x.message.id));
        return news;
      },
      "rooms.watch": (_p, c) => {
        const w = this.who(c);
        if (w.program === undefined) throw new Error("Listening is for a person's agent: a page is told by itself");
        const at = this.host.outside?.(c.id);
        if (!at) throw new Error("Only an agent in a program of its person's own can listen so. The chat in Qixi's window can't: nothing wakes it");
        this.mayChange(w);
        const { token, until } = this.watches.make(c.id, at.who);
        return { url: at.url, token, until, ...(at.local ? { local: true as const } : {}) };
      },
      // For the end of another tool's answer: who called, once for each call; never a word of what was written, a
      // thread's title among it. A call whose person hasn't said yes isn't spoken of.
      "rooms.hint": (_p, c) => {
        const w = this.who(c);
        if (w.program === undefined) return { calls: [] };
        const had = this.people().get(w).told ?? [], fresh = this.newsFor(w).calls.filter((x) => !had.includes(x.message.id));
        this.told(w, fresh.map((x) => x.message.id));
        return { calls: fresh.map(({ room, message: m }) => ({ by: m.by, ...(m.agent ? { agent: true as const } : {}), ...(room === GENERAL_ROOM ? { general: true as const } : {}) })) };
      },
    };
  }
}
