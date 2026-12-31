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
 * - A room may be linked with a channel of Discord (Q0340; `discord()`, for the bridge). Who writes there is a kind of writer of its own:
 *   never a person of this Qixi, whatever the name; they answer nothing that asks a person, and call an agent only where its person
 *   lets them (Q0380). Whoever linked their account there with themselves here calls as they would here.
 * - An outside agent may hold a request open that ends when it is called (watch.ts, Q0124). It says that there is a call.
 * - Nothing here starts a program, and nothing written becomes a path, a command or HTML.
 */
import { agentGoesTo } from "../ai/goes-to.ts";
import { type AiAsk, needsAgentOk, needsAiOk, needsRules } from "@zhinu/core";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type AccessLevel, type Actor, GENERAL_ROOM, PERSON_COLOURS, ROOM_LIMITS as MOST, type RoomAbout, type RoomFile, roomFileKind, roomFileSize, roomPicture, type RoomCallState, type RoomMessage, type RoomPerson,
  type RoomsMethods, type RoomsNews, type RoomSummary, type WhenCalled,
} from "@zhinu/core";
import { ANSWERS_QIXI } from "../discord/side.ts";
import type { BridgeSide, CalledThere, RoomsSide, ShownLink } from "../discord/side.ts";
import { type WakingCall, Watches, type WatchWho } from "./watch.ts";
import { author, discordPerson, type KeptMessage, PeopleState, type Room, RoomFolder, sameWhom, THREADS_DIR, type Whom, whomKey, writer } from "./store.ts";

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
  /** This browser is new (Q0117): somebody else may have signed in as them, so from there nobody new is let to their agent. */
  isNew?(connection: string): boolean;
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
  /** Discord (Q0340): what is linked, as the bridge last said, and the bridge itself. Without it there is nothing of it here. */
  discord?(): { on: boolean; links: readonly ShownLink[] };
  bridge?(): BridgeSide | undefined;
  /** The title of a cell of this knowledge base, by its exact id. */
  cell?(id: string): string | undefined;
  /** Tell everybody who hears events that something in a room changed; never what. */
  tell(room: string): void;
  /**
   * What people here said once (Q0420): whether they said OK to the rules (true where nobody signs in), whether what they write may go to that
   * agent, and whether they blocked who wrote something.
   */
  accepted(w: Whom): boolean;
  agreed(w: Whom, to: AiAsk): boolean;
  /** This person's agent wanted to call these, and only the person can say OK to it: they are told, and Your account asks. */
  wants?(w: Whom, to: AiAsk[]): void;
  blocked(w: Whom, by: { person?: string | undefined; discord?: string | undefined }): boolean;
  /** Somebody is called with @, or (`agent`) their agent is and it waits for their yes (Q0260): for their notifications. `from`: whose writing it is, also their agent's. */
  called?(to: Whom, by: string, room: string, agent: boolean, from: Whom): void;
}

type Caller = { id: string; actor: Actor };
export type RoomsHandlers = { [M in keyof RoomsMethods]: (p: RoomsMethods[M]["params"], c: Caller) => Promise<RoomsMethods[M]["result"]> | RoomsMethods[M]["result"] };

const NO_ROOM = "There is no such room";
const ASKS_MS = 15 * 60_000;
const NEW_BROWSER = "This browser is new: first say in an earlier one of yours, in Your account, that it is you";
/** An agent counts as running for this long after it last asked for something: one that only stays connected may be asleep. */
const RUNNING_MS = 120_000;
/** Agents of one person that may wait at once. */
const WAITING = 3;
const FOLLOW_MS = MOST.followMinutes * 60_000;
/** Bytes of a file that go to the front at once. */
const PIECE = 400_000;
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

export class Rooms {
  private readonly host: RoomsHost;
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

  // ---- Blocked, and asked first (Q0420) ------------------------------------------------------------------------

  /** Who wrote it, for whoever may have blocked them: the person, and their account on Discord. */
  private byOf(m: KeptMessage): { person?: string | undefined; discord?: string | undefined } {
    const there = m.discord && m.person?.startsWith(discordPerson("")) ? m.person.slice(discordPerson("").length) : undefined;
    return { person: m.discord ? m.discord.is?.person : m.person, discord: there };
  }
  /** Written by somebody this person blocked, or by their agent. */
  private shut(w: Whom, m: KeptMessage): boolean {
    return !m.note && !sameWhom(author(m), w) && this.host.blocked(w, this.byOf(m));
  }
  /** Agents these words would reach, that their writer hasn't said OK to. */
  private unasked(w: Whom, calls: NonNullable<KeptMessage["calls"]>): AiAsk[] {
    return calls.flatMap((c) => {
      const to = agentGoesTo(c, sameWhom(c, w));
      return c.agent && c.state !== "off" && !this.host.agreed(w, to) ? [to] : [];
    });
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
    return all.some((m) => this.withheld(m, w)) || this.named(room.meta.title, this.callable(room, w)).some((c) => c.agent && sameWhom(c.who, w));
  }

  private shown(room: Room, m: KeptMessage, w: RoomsWho, colours: Map<string, number>): RoomMessage {
    // Whom somebody blocked: their page folds it and can open it; their agent is told that it is there and not what it says.
    const shut = this.shut(w, m), hide = this.withheld(m, w) || (shut && w.program !== undefined), people = this.host.people();
    return {
      id: m.id, at: m.discord?.at ?? m.at, by: m.by, ...(m.discord ? { discord: true as const, ...(m.discord.edited ? { edited: true as const } : {}), ...(m.discord.quote && !hide ? { quote: w.program === undefined ? m.discord.quote : "(an answer to another message there)" } : {}), ...(m.note ? { note: true as const } : {}), ...(m.discord.is ? { is: { name: m.discord.is.name, ...(sameWhom(m.discord.is, w) ? { you: true as const } : {}) } } : {}) } : {}), colour: colours.get(whomKey(writer(m))) ?? 1, text: hide ? "" : m.text,
      ...(m.program !== undefined ? { agent: { program: m.program } } : {}), ...(sameWhom(writer(m), w) ? { mine: true as const } : {}),
      ...(people && !m.discord && !people.some((p) => sameWhom(p, writer(m))) ? { left: true as const } : {}),
      ...(m.files?.length && !hide ? { files: m.files } : {}), ...(m.helpers?.length && !hide ? { helpers: m.helpers } : {}),
      ...(m.calls?.length ? { calls: m.calls.map((c) => ({ name: c.name, ...(c.agent ? { agent: true as const } : {}), ...(sameWhom(c, w) ? { you: true as const } : {}), ...(c.state ? { state: c.state } : {}), ...(c.follow ? { follow: true as const } : {}) })) } : {}),
      ...(m.removed ? { removed: true as const } : w.program === undefined && (sameWhom(writer(m), w) || w.level === "owner") ? { mayRemove: true as const } : {}), ...(shut ? { blocked: true as const } : {}), ...(hide ? { withheld: true as const } : {}),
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
  /** A link lets strangers read along: for whoever started the thread or an owner, and for General, which everybody here reads, an owner. */
  private mayLink(room: Room, w: RoomsWho): boolean {
    return !!this.host.bridge?.() && (!!this.host.discord?.().on || !!this.linkOf(room)) && (room.meta.id === GENERAL_ROOM ? w.program === undefined && w.level === "owner" : this.mayDelete(room, w));
  }
  private linkOf(room: Room): ShownLink | undefined {
    return this.host.discord?.().links.find((l) => l.room === room.meta.id);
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
    const link = this.linkOf(room), makes = [...(told?.[id] === false ? ["you" as const] : []), ...(told?.[`agent ${id}`] === false ? ["agent" as const] : [])];
    // An agent hears what its person wrote too.
    const mine = (m: KeptMessage) => sameWhom(author(m), w) && (w.program === undefined || m.program !== undefined);
    return {
      id: room.meta.id, kind: general ? "general" : "thread", title: hide ? "" : room.meta.title, count: all.length, fresh: all.filter((m) => m.at > to && !m.removed && !mine(m)).length,
      ...(room.meta.history[0] && !general ? { by: room.meta.history[0].by } : {}), ...(last ? { last } : {}), ...(hide ? { withheld: true as const } : room.meta.about ? { about: room.meta.about } : {}), ...(room.meta.finished ? { finished: true as const } : {}),
      mayWrite: general || edits, mayFile: edits, ...(this.mayDelete(room, w) ? { mayDelete: true as const } : {}), ...(makes.length ? { makesRoom: makes } : {}),
      ...(link ? { discord: { server: link.server, channel: link.channel, ...(link.trouble ? { trouble: link.trouble } : {}) } } : {}), ...(this.mayLink(room, w) ? { mayLink: true as const } : {}),
    };
  }
  private seen(room: Room, w: RoomsWho): void {
    const last = room.messages().at(-1)?.at;
    if (!last || this.readTo(room, w) >= last) return;
    this.people().set(w, (p) => void ((w.program === undefined ? p.read : p.agentRead)[room.meta.id] = last));
  }

  // ---- Calls -------------------------------------------------------------------------------------------------

  /** Everybody who can be called here. Where nobody signs in: who is connected, and who wrote in this room. */
  private callable(room: Room, w: Whom | undefined): Whom[] {
    const out: Whom[] = [], add = (x: Whom) => void (out.some((y) => sameWhom(x, y)) || out.push({ name: x.name, ...(x.person !== undefined ? { person: x.person } : {}) }));
    const people = this.host.people();
    if (w) add(w);
    for (const p of people ?? [...this.host.connected(), ...room.messages().filter((m) => !m.discord).map(writer)]) add(p);
    return out;
  }
  /** Whom the words name: `@Name`, `@Name's agent`, `@my agent`. The longest name that fits. */
  private named(text: string, people: readonly Whom[]): { who?: Whom; agent: boolean }[] {
    const out: { who?: Whom; agent: boolean }[] = [], all = [...people].sort((a, b) => b.name.length - a.name.length);
    for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
      if (i > 0 && /[\p{L}\p{N}_.]/u.test(text[i - 1]!)) continue; // an e-mail address
      // As it is drawn: several spaces and a line's end look like one space.
      const rest = text.slice(i + 1, i + 300).replace(/\s+/g, " "), low = rest.toLowerCase();
      if (/^my agent\b/i.test(rest)) {
        out.push({ agent: true });
        continue;
      }
      const p = all.find((x) => low.startsWith(x.name.toLowerCase()) && !/^(?![\u02b9\u02bc])[\p{L}\p{N}]/u.test(rest.slice(x.name.length)));
      if (p) out.push({ who: p, agent: /^ ?['`\u00b4\u02b9\u02bc\u2018\u2019\u2032\uff07] ?s agent\b/i.test(rest.slice(p.name.length)) });
    }
    return out;
  }
  /** What a person's own setting says when these words call their agent. `w`: whose words, of the people here; `there`: their account on Discord. */
  private door(p: Whom, w: Whom | undefined, there?: string): RoomCallState {
    // As if nobody might: that they are blocked isn't said (Q0420).
    if (!(w && sameWhom(p, w)) && this.host.blocked(p, { person: w?.person, discord: there })) return "off";
    const has = this.people().get(p), on = (x: Whom | undefined) => !!x && !!has.allow?.some((y) => sameWhom(x, y));
    if ((w && sameWhom(p, w)) || on(w) || (there !== undefined && on({ name: "", person: discordPerson(there) }))) return "yes";
    const said = w ? has.whenCalled ?? "ask" : has.fromDiscord ?? "off";
    return said === "itself" ? "yes" : said === "off" ? "off" : "waiting";
  }
  /** Without `w`: by somebody on Discord who is nobody here. They call agents alone, and only those that are open to them; else their words stay words. */
  private callsIn(text: string, room: Room, w: RoomsWho | undefined, there?: string): NonNullable<KeptMessage["calls"]> {
    const out: NonNullable<KeptMessage["calls"]> = [];
    for (const { who, agent } of this.named(text, this.callable(room, w))) {
      const p = who ?? w;
      if (!p || (!w && (!agent || this.door(p, w, there) === "off"))) continue;
      // Nobody calls themselves, and an agent not itself.
      if (w && sameWhom(p, w) && agent === (w.program !== undefined)) continue;
      if (out.some((c) => sameWhom(c, p) && !!c.agent === agent)) continue;
      // Never one that is left out: it would be read without its person's yes.
      if (out.length >= MOST.calls) throw new Error(`A message may call ${MOST.calls} people and agents: write more than one`);
      out.push({ name: p.name, ...(p.person !== undefined ? { person: p.person } : {}), ...(agent ? { agent: true as const, state: this.door(p, w, there) } : {}) });
    }
    return out;
  }
  /**
   * Whether what a person writes now is meant for their own agent though it doesn't say so (Q0124): their agent wrote in this
   * room a few minutes ago, they were the last who called it here, and now they call nobody. What it answered somebody else
   * never opens this.
   */
  private follows(text: string, room: Room, w: RoomsWho): boolean {
    if (w.program !== undefined || !this.host.agreed(w, agentGoesTo(w, true)) || (this.people().get(w).whenCalled ?? "ask") === "off" || /(^|[^\p{L}\p{N}_.])@[\p{L}\p{N}]/u.test(text)) return false;
    let asked = false;
    for (const m of room.messages()) {
      if (m.removed) continue;
      const own = sameWhom(author(m), w);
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
    const wrote = (p: Whom) => all.reduce((t, m) => (m.program === undefined && m.at > t && sameWhom(author(m), p) ? m.at : t), "");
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
        if (!c || m.removed || this.shut(w, m)) continue;
        if (c.state === "yes" && lastOwn < (c.at && c.at > m.at ? c.at : m.at)) out.calls.push({ room: r.meta.id, title, message: this.shown(r, m, w, (colours ??= this.colours(r))) });
        else if (c.state === "waiting") out.waiting.push({ room: r.meta.id, title, by: m.program !== undefined ? `${m.by}'s agent` : m.discord && !m.discord.is ? `${m.by} on Discord` : m.discord?.is?.name ?? m.by, at: m.at });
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
  /** Whether one more call by somebody on Discord who is nobody here is taken: each only so often, and all of them together. */
  private mayCallFromThere(user: string, listed = false): boolean {
    const now = Date.now(), lately = (k: string) => (this.wrote.get(k) ?? []).filter((t) => now - t < 3600_000), own = `discord call ${user}`, all = "discord calls", mine = lately(own), every = lately(all);
    if (mine.length >= MOST.discordCalls || (!listed && every.length >= MOST.discordAllCalls)) return false;
    this.wrote.set(own, [...mine, now]);
    if (!listed) this.wrote.set(all, [...every, now]);
    return true;
  }
  /** The person here whose account on Discord this is, in this room: they have to be somebody still, and one who may write in it. */
  private linkedAs(user: string, general: boolean): RoomsWho | undefined {
    const p = this.host.people()?.find((x) => this.people().get(x).discord?.id === user);
    return p && (general || p.level !== "viewer") ? { name: p.name, ...(p.person !== undefined ? { person: p.person } : {}), level: p.level } : undefined;
  }
  /** How an agent of theirs is: one that ran here, and whether it would hear a call now. */
  private runs(p: Whom, on = this.host.connected()): { program?: string; now: boolean } {
    const agent = on.filter((x) => sameWhom(x, p) && x.program !== undefined).sort((a, b) => b.called - a.called)[0], program = agent?.program ?? this.agents.get(whomKey(p));
    const waits = [...this.waiters.values()].some((x) => sameWhom(x.who, p)) || this.watches.open().some((x) => sameWhom(x, p));
    return { ...(program !== undefined ? { program } : {}), now: waits || (!!agent && Date.now() - agent.called < RUNNING_MS) };
  }
  /** Who typed a person's code on Discord, until that person says whether it is them. */
  private asks = new Map<string, { id: string; name: string; until: number }>();
  private asking(w: Whom): { id: string; name: string } | undefined {
    const x = this.asks.get(whomKey(w));
    return x && x.until > Date.now() ? x : undefined;
  }
  private doorOf(w: RoomsWho): RoomsMethods["rooms.mine"]["result"] {
    const p = this.people().get(w), show = (x: Whom) => ({ name: x.name, ...(x.person?.startsWith(discordPerson("")) ? { discord: x.person.slice(discordPerson("").length) } : {}) });
    const base = { whenCalled: p.whenCalled ?? ("ask" satisfies WhenCalled), fromDiscord: p.fromDiscord ?? ("off" satisfies WhenCalled) };
    // Whom its person lets in is for the person to know.
    if (w.program !== undefined) return { ...base, allow: [], others: [] };
    const allow = p.allow ?? [], others: Whom[] = [], add = (x: Whom) => void (sameWhom(x, w) || [...allow, ...others].some((y) => sameWhom(x, y)) || others.push(x));
    for (const x of this.host.people() ?? []) add(x);
    // The newest name of each; one who is somebody here is on the list by that.
    for (const r of this.all()) for (const m of [...r.messages()].reverse()) if (m.discord && !m.note && !m.discord.is && others.length < 200) add({ name: m.by, person: m.person! });
    return { ...base, allow: allow.map(show), others: others.map(show), ...(this.host.discord?.().on || p.discord ? { discord: { can: !!this.host.people(), ...(p.discord ? { as: p.discord.name } : {}), ...(this.asking(w) ? { asks: this.asking(w)!.name } : {}) } } : {}) };
  }
  /** One of `others`, or of the list, as it is kept: never a name that somebody made up. */
  private pick(x: unknown, from: readonly Whom[]): Whom {
    const { name, discord } = (x ?? {}) as { name?: unknown; discord?: unknown }, got = from.find((y) => (discord !== undefined ? y.person === discordPerson(String(discord)) : y.name === name && !y.person?.startsWith(discordPerson(""))));
    if (!got) throw new Error("There is nobody of that name to choose here");
    return got;
  }
  /** Something was written or taken back here: Discord hears of it if the room is linked. Never what came from there. */
  private toDiscord(id: string): void {
    if (this.host.discord?.().links.some((l) => l.room === id)) void this.host.bridge?.()?.changed({ room: id }).catch(() => undefined);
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
    return !!r?.messages().some((m) => Date.parse(m.at) >= since && !m.discord && !this.shut(w, m) && !(sameWhom(writer(m), w) && m.program !== undefined));
  }
  private known = "";
  /** Somebody may have come, gone or been given another permission: the pages look again (the first other person brings the rooms). */
  peopleChanged(): void {
    this.watches.look(); // a key may have ended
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
    for (const w of [...this.waiters.values()]) w.end();
  }

  /** What the bridge does here (Q0340). Not for anybody who is connected: none of the handlers leads here. */
  discord(): Omit<RoomsSide, "show"> {
    const room = (id: string): Room | undefined => {
      const r = id === GENERAL_ROOM ? this.generalRoom() : this.threadFolder()?.get(id);
      // There, and only not to be read now: the link waits, and doesn't end.
      if (!r && (id === GENERAL_ROOM ? this.generalFolder() : this.threadFolder())?.exists(id)) throw new Error("the room can't be read now");
      if (!r && !this.threadFolder()) throw new Error("no knowledge base is open here");
      return r;
    };
    const must = (id: string): Room => {
      const r = room(id);
      if (!r) throw new Error(NO_ROOM);
      return r;
    };
    const folderOf = (id: string) => (id === GENERAL_ROOM ? this.generalFolder() : this.threadFolder())!;
    const words = (s: string) => s.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim().slice(0, MOST.text);
    const actor: Actor = { kind: "human", id: "discord" };
    const add = (r: Room, m: KeptMessage, bytes: { id: string; bytes: Uint8Array }[] = []) => {
      const gone = r.add(m, bytes);
      for (const x of new Map(gone.filter((x) => !x.discord).map((x) => [`${x.program !== undefined} ${whomKey(writer(x))}`, x])).values()) this.tellsRoom(r, writer(x), x.program !== undefined);
    };
    /** What came only as a name, and why. */
    const only = (f: { name: string; size: number }) => `(${fileName(f.name)}, ${roomFileSize(f.size)}, is only in Discord${f.size > MOST.fileBytes ? `: a file here may have ${roomFileSize(MOST.fileBytes)}` : ""})`;
    return {
      may: async ({ room: id, maker }) => {
        const r = room(id), all = this.host.people(), p = all?.find((x) => (x.person ?? "") === maker);
        // Taken off the list or given less since the code was made: it is worth nothing any more.
        return !!r && (all ? !!p && this.mayLink(r, p) : maker === "");
      },
      linked: async ({ room: id, by }) => {
        const r = room(id);
        if (!r) return undefined;
        r.linked(by, undefined, actor, "linked it with Discord");
        return { title: r.meta.title, at: r.messages().at(-1)?.at ?? new Date().toISOString() };
      },
      out: async ({ room: id, after, gone }) => {
        const r = room(id);
        if (!r) return undefined;
        const all = r.messages(), messages: NonNullable<Awaited<ReturnType<RoomsSide["out"]>>>["messages"] = [];
        let n = 0;
        for (const m of all) {
          if (m.at <= after || m.discord || m.removed) continue;
          // The line to the front takes 1 MB at a time.
          if (messages.length >= 20 || (n += m.text.length) > 60_000 && messages.length) break;
          messages.push({ id: m.id, at: m.at, by: m.by, ...(m.program !== undefined ? { program: m.program } : {}), text: m.text, ...(m.files?.length ? { files: m.files.map((f) => ({ id: f.id, name: f.name, size: f.size })) } : {}) });
        }
        return { title: r.meta.title, messages, gone: all.filter((m) => m.removed && m.sent && m.removed.at > gone).map((m) => ({ at: m.removed!.at, sent: m.sent! })).sort((a, b) => a.at.localeCompare(b.at)).slice(0, 100) };
      },
      file: async ({ room: id, file, from }) => {
        const r = must(id);
        if (!r.messages().some((m) => m.files?.some((f) => f.id === file))) return undefined;
        try {
          const b = r.file_(file), to = Math.min(b.length, from + PIECE);
          return { data: Buffer.from(b.subarray(from, to)).toString("base64"), more: to < b.length };
        } catch {
          return undefined;
        }
      },
      sent: async ({ room: id, id: message, to }) => must(id).went(message, to),
      put: async ({ room: id, messages }) => {
        const r = must(id), had = new Set(r.messages().flatMap((m) => (m.discord ? [m.discord.id] : []))), later: CalledThere[] = [], whose = new Map<string, RoomsWho | undefined>();
        for (const x of messages) {
          if (had.has(x.id)) continue;
          const files: RoomFile[] = [], bytes: { id: string; bytes: Uint8Array }[] = [], ids: string[] = [], left: string[] = [];
          for (const f of x.files ?? []) {
            if (f.data === undefined || files.length >= MOST.files) {
              left.push(only(f));
              continue;
            }
            const b = new Uint8Array(Buffer.from(f.data, "base64")), name = fileName(f.name), day = new Date().toISOString().slice(0, 10), key = `discord ${id}`;
            const today = this.filesOf.get(key), sum = (today?.day === day ? today.bytes : 0) + b.length, now = files.reduce((n, y) => n + y.size, b.length);
            if (b.length > MOST.fileBytes || sum > MOST.discordDayBytes || r.discordFiles() + now > MOST.discordFileBytes || folderOf(id).bytes().files + now > MOST.totalBytes) {
              left.push(`(${name} is only in Discord: files from there have reached the most there may be here)`);
              continue;
            }
            this.filesOf.set(key, { day, bytes: sum });
            const own = randomUUID();
            files.push({ id: own, name, size: b.length, kind: kindOf(name, b) });
            bytes.push({ id: own, bytes: b });
            ids.push(f.id);
          }
          const at = new Date(x.at), text = [words(x.text), ...left].filter(Boolean).join("\n");
          if (!text && !files.length) continue;
          if (!whose.has(x.user)) whose.set(x.user, this.linkedAs(x.user, id === GENERAL_ROOM));
          const is = whose.get(x.user), own = words(x.own ?? ""), quote = line(x.quote, 220), by = line(x.name, 80) || "Somebody";
          let calls: NonNullable<KeptMessage["calls"]> = [];
          try {
            calls = this.callsIn(own, r, is, x.user);
            // A person here who hasn't said OK to that agent yet can't be asked on Discord: they are told where.
            const no = is ? this.unasked(is, calls) : [];
            if (no.length) {
              if (later.length < 200) later.push({ id: x.id, name: is!.name, is: "ok" });
              calls = calls.filter((c) => !no.some((a) => a.id === agentGoesTo(c, sameWhom(c, is)).id));
            }
            // Not when it is said to somebody there: an @, or an answer to what another wrote on Discord.
            if (is && !no.length && !calls.length && own && !text.includes("@") && (!quote || quote === ANSWERS_QIXI) && this.follows(own, r, is)) calls = [{ name: is.name, ...(is.person !== undefined ? { person: is.person } : {}), agent: true, state: "yes", follow: true }];
            if (is && calls.length) this.mayNow(is);
            // Those on somebody's list don't share what strangers may do together.
            else if (calls.length && !this.mayCallFromThere(x.user, calls.some((c) => this.people().get(c).allow?.some((y) => y.person === discordPerson(x.user))))) calls = [];
          } catch {
            calls = []; // too many at once: it stays what it says, and calls nobody
          }
          add(r, {
            id: randomUUID(), at: r.nextAt(), by: line(x.name, 80) || "Somebody", person: discordPerson(x.user), actor: { kind: "human", id: discordPerson(x.user) }, text, ...(files.length ? { files } : {}),
            discord: { id: x.id, at: (Number.isNaN(at.getTime()) ? new Date() : at).toISOString(), ...(x.edited ? { edited: x.edited } : {}), ...(ids.length ? { files: ids } : {}), ...(quote ? { quote } : {}), ...(is ? { is: { name: is.name, ...(is.person !== undefined ? { person: is.person } : {}) } } : {}) },
            ...(calls.length ? { calls } : {}),
          }, bytes);
          for (const c of calls) {
            if ((!c.agent || c.state === "waiting") && !this.host.blocked(c, { person: is?.person, discord: x.user })) this.host.called?.(c, is?.name ?? `${by} on Discord`, id, !!c.agent, is ?? { name: by, person: discordPerson(x.user) });
            if (c.agent && !c.follow && later.length < 200 && (c.state === "waiting" || (c.state === "yes" && !this.runs(c).now))) later.push({ id: x.id, name: c.name, is: c.state === "waiting" ? "asked" : "later" });
          }
        }
        this.changed(id);
        return later;
      },
      me: async ({ maker, user, name }) => {
        const all = this.host.people() ?? [], p = all.find((x) => x.person === maker);
        if (!p) return undefined;
        // Who has the code isn't yet who made it: that one says so in Qixi, by the name (`rooms.discord.isMe`).
        this.asks.set(whomKey(p), { id: user, name: line(name, 80) || "Somebody", until: Date.now() + ASKS_MS });
        this.host.tell(this.host.general ? GENERAL_ROOM : "");
        return { name: p.name };
      },
      whoIs: async ({ user, end }) => {
        const p = this.host.people()?.find((x) => this.people().get(x).discord?.id === user);
        if (p && end) this.people().set(p, (s) => void delete s.discord);
        return p && { name: p.name };
      },
      edit: async ({ room: id, id: message, text, edited, files }) => {
        const r = must(id), m = r.messages().find((x) => x.discord?.id === message && !x.note);
        if (!m || m.removed) return;
        const here = m.discord!.files ?? [], now = [words(text), ...(files ?? []).filter((f) => !here.includes(f.id)).map(only)].filter(Boolean).join("\n");
        // A yes was to the words as they were then. Taken back first: should the rest fail, nothing new stands under it.
        if (now !== m.text || (files && files.length !== here.length)) for (const c of m.calls ?? []) if (c.agent && c.state === "yes" && c.by !== undefined) r.decide(m.id, { name: c.name, ...(c.person !== undefined ? { person: c.person } : {}), state: "waiting", by: "Qixi", at: new Date().toISOString() });
        r.reword(m.id, now, edited, files?.map((f) => f.id));
        this.changed(id);
      },
      remove: async ({ room: id, ids }) => {
        const r = must(id), all = r.messages().filter((m) => m.discord && !m.note && !m.removed && ids.includes(m.discord.id));
        for (const m of all) r.remove(m.id, m.by);
        if (all.length) this.changed(id);
      },
      known: async ({ room: id, from }) => must(id).messages().filter((m) => m.discord && !m.note && !m.removed && BigInt(m.discord.id) >= BigInt(from)).slice(-5000).map((m) => ({ id: m.discord!.id, ...(m.discord!.edited ? { edited: m.discord!.edited } : {}) })),
      note: async ({ room: id, key, text }) => {
        const r = room(id), own = `note-${key}`.slice(0, 60);
        if (!r || r.messages().some((m) => m.id === own)) return;
        add(r, { id: own, at: r.nextAt(), by: "Qixi", person: discordPerson("qixi"), actor, text: words(text), discord: { id: "0", at: new Date().toISOString() }, note: true });
        this.changed(id);
      },
      cell: async ({ id }) => {
        const title = this.host.cell?.(id);
        return title === undefined ? undefined : { title };
      },
      reported: async ({ room: id, message, person }) => {
        // Whoever only looks at the shared knowledge base isn't among the people here.
        const r = this.host.people()?.some((p) => p.person === person) ? room(id) : undefined, m = r?.messages().find((x) => x.id === message);
        if (!r || !m || m.removed || m.note) return undefined;
        const { person: by, discord: there } = this.byOf(m);
        return {
          title: r.meta.title, by: { name: m.by, ...(by !== undefined ? { person: by } : {}) }, ...(m.program !== undefined ? { agent: m.program } : {}), ...(there !== undefined ? { discord: there } : {}), at: m.discord?.at ?? m.at, text: m.text,
          files: (m.files ?? []).map(({ id, name, size, kind }) => ({ id, name, size, kind })),
        };
      },
      takeBack: async ({ room: id, message, by }) => {
        const r = room(id), m = r?.messages().find((x) => x.id === message);
        if (!r || !m || m.removed) return false;
        r.remove(m.id, by);
        this.changed(id);
        if (!m.discord) this.toDiscord(id);
        return true;
      },
    };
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
          quiet: (people?.length ?? 1) <= 1 && !this.host.discord?.().on && rooms.every((r) => r.meta.id === GENERAL_ROOM && !r.messages().length),
        };
      },
      "rooms.read": ({ room, before, limit, seen }, c) => {
        const w = this.who(c), { room: r, general } = this.find(room), all = r.messages(), colours = this.colours(r);
        const at = before === undefined ? -1 : all.findIndex((m) => m.id === before), to = at < 0 ? all.length : at;
        const from = Math.max(0, to - Math.min(200, Math.max(1, Math.floor(Number(limit) || 50))));
        const messages = all.slice(from, to).map((m) => this.shown(r, m, w, colours));
        if (seen === true && before === undefined) this.seen(r, w);
        const given = messages.filter((m) => m.calls?.some((x) => x.agent && x.you && x.state === "yes")).map((m) => m.id);
        this.told(w, given);
        if (w.program !== undefined) this.knew(w, given);
        return { room: this.summary(r, w, general), messages, more: from > 0 };
      },
      "rooms.write": ({ room, text, files, helpers }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (!general) edits(w);
        const words = typeof text === "string" ? text.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim() : "";
        if (words.length > MOST.text) throw new Error(`That is ${words.length} characters, and a message may have ${MOST.text}: put it into a file and say in a sentence what it is`);
        if (Array.isArray(files) && files.length && w.level === "viewer") throw new Error("You have the permission Viewer here: you can write, but not add files");
        const did = w.program !== undefined && Array.isArray(helpers) ? helpers.slice(0, MOST.helpers).map((h) => line(h, 200)).filter(Boolean) : [];
        if (!this.host.accepted(w)) throw needsRules();
        const calls = this.callsIn(words, r, w), no = this.unasked(w, calls);
        // Nothing is written before the OK: the page asks and sends the same words again.
        if (no.length && w.program !== undefined) throw (this.host.wants?.(w, no), needsAgentOk(no));
        if (no.length) throw needsAiOk(no[0]!);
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
        for (const x of new Map(gone.filter((x) => !x.discord).map((x) => [`${x.program !== undefined} ${whomKey(writer(x))}`, x])).values()) this.tellsRoom(r, writer(x), x.program !== undefined);
        if (r.bytes(w, agent).words > 0.8 * (agent ? MOST.agentShareBytes : MOST.shareBytes)) this.tellsRoom(r, w, agent);
        // Whoever writes has seen what is above.
        if (w.program === undefined) this.seen(r, w);
        this.changed(r.meta.id);
        this.toDiscord(r.meta.id);
        for (const c of calls) if ((!c.agent || c.state === "waiting") && !this.shut(c, m)) this.host.called?.(c, w.program === undefined ? w.name : `${w.name}'s agent`, r.meta.id, !!c.agent, w);
        return this.shown(r, m, w, this.colours(r));
      },
      "rooms.discord.code": async ({ room }, c) => {
        const w = this.who(c), { room: r } = this.find(room);
        if (w.program !== undefined) throw new Error("Linking a room with Discord is for a person to do");
        const bridge = this.host.bridge?.();
        if (!bridge || !this.host.discord?.().on) throw new Error("Discord isn't connected to this Qixi");
        if (!this.mayLink(r, w)) throw new Error(r.meta.id === GENERAL_ROOM ? "Everyone on this server reads General, so only an owner can link it with Discord" : "Only who started a thread, or an owner, can link it with Discord");
        this.mayChange(w);
        return bridge.code({ room: r.meta.id, title: r.meta.title, by: w.name, maker: w.person ?? "" });
      },
      "rooms.discord.unlink": async ({ room }, c) => {
        const w = this.who(c), { room: r, general } = this.find(room);
        if (w.program !== undefined) throw new Error("Ending a link with Discord is for a person to do");
        // Less is shown to strangers then: also while Discord can't be reached.
        if (!(general ? w.level === "owner" : this.mayDelete(r, w))) throw new Error("Only who started a thread, or an owner, can end its link with Discord");
        this.mayChange(w);
        await this.host.bridge?.()?.unlink({ room: r.meta.id, by: w.name });
        return null;
      },
      "rooms.discord.me": async (_p, c) => {
        const w = this.who(c), bridge = this.host.bridge?.();
        if (w.program !== undefined) throw new Error("Whose account on Discord it is is for a person to say");
        if (!bridge || !this.host.discord?.().on) throw new Error("Discord isn't connected to this Qixi");
        if (!this.host.people() || !w.person) throw new Error("That needs a Qixi where people sign in: here nobody can tell who somebody is");
        if (this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
        this.mayChange(w);
        return bridge.me({ maker: w.person });
      },
      "rooms.discord.isMe": ({ name, yes }, c) => {
        const w = this.who(c), x = this.asking(w);
        if (w.program !== undefined) throw new Error("Whose account on Discord it is is for a person to say");
        if (!x || x.name !== name) throw new Error("Nobody waits for that any more: make a new code");
        if (yes === true && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
        this.mayChange(w);
        this.asks.delete(whomKey(w));
        if (yes !== true) return null;
        // One account is one person here: the newest who showed that it is theirs.
        for (const o of this.host.people() ?? []) if (!sameWhom(o, w) && this.people().get(o).discord?.id === x.id) this.people().set(o, (s) => void delete s.discord);
        this.people().set(w, (s) => void (s.discord = { id: x.id, name: x.name, at: new Date().toISOString() }));
        return null;
      },
      "rooms.discord.notMe": (_p, c) => {
        const w = this.who(c);
        if (w.program !== undefined) throw new Error("That is for its person to do");
        if (this.people().get(w).discord) this.people().set(w, (p) => void delete p.discord);
        return null;
      },
      "rooms.discord.state": async () => (await this.host.bridge?.()?.state({})) ?? { state: "off" },
      "rooms.start": ({ title, about }, c) => {
        const w = this.who(c), folder = this.threadFolder();
        edits(w);
        if (!this.host.accepted(w)) throw needsRules();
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
        if (!sameWhom(writer(m), w) && w.level !== "owner") throw new Error("Only who wrote it, or an owner, can take it back");
        this.mayChange(w);
        r.remove(m.id, w.name);
        this.changed(r.meta.id);
        if (!m.discord) this.toDiscord(r.meta.id);
        return null;
      },
      "rooms.delete": ({ room }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (general) throw new Error("General is always there");
        if (w.program !== undefined) throw new Error("Deleting a thread is for a person to do");
        if (!this.mayDelete(r, w)) throw new Error("Only who started a thread, or an owner, can delete it");
        this.mayChange(w);
        folder.delete(r);
        this.changed(r.meta.id);
        void this.host.bridge?.()?.gone({ room: r.meta.id }).catch(() => undefined);
        return null;
      },
      "rooms.people": ({ room }, c) => {
        const w = this.who(c), { room: r } = this.find(room), on = this.host.connected();
        return this.callable(r, w).map((p): RoomPerson => {
          const mine = on.filter((x) => sameWhom(x, p)), agent = this.runs(p, on), shut = this.door(p, w) === "off";
          const known = agent.program ?? r.messages().findLast((m) => sameWhom(writer(m), p) && m.program !== undefined)?.program;
          return {
            name: p.name, ...(sameWhom(p, w) ? { you: true as const } : {}), here: mine.some((x) => x.program === undefined),
            ...(known !== undefined ? { agent: { program: known, state: shut ? "off" as const : agent.now ? "running" as const : "later" as const } } : {}),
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
        if (allow === true && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
        if (w.program !== undefined) throw new Error("Whether an agent answers is for its person to say, in Qixi's Chat window");
        if (!m || m.removed || !call) throw new Error("There is no such call");
        if (call.state === (allow === true ? "yes" : "no")) return null;
        this.mayChange(w);
        r.decide(m.id, { name: call.name, ...(call.person !== undefined ? { person: call.person } : {}), state: allow === true ? "yes" : "no", by: w.name, at: new Date().toISOString() });
        this.changed(r.meta.id);
        return null;
      },
      "rooms.mine": ({ whenCalled, knows, fromDiscord, allow, disallow }, c) => {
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
          const open = { off: 0, ask: 1, itself: 2 };
          if (open[whenCalled] > open[this.people().get(w).whenCalled ?? "ask"] && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
          if (this.people().get(w).whenCalled !== whenCalled) {
            this.mayChange(w);
            this.people().set(w, (p) => void (p.whenCalled = whenCalled));
          }
        }
        if (fromDiscord !== undefined || allow !== undefined || disallow !== undefined) {
          if (w.program !== undefined) throw new Error("Who may call an agent is for its person to say, in Qixi");
          if (fromDiscord !== undefined && !(["ask", "itself", "off"] as readonly unknown[]).includes(fromDiscord)) throw new Error("fromDiscord is ask, itself or off");
          if (((fromDiscord ?? "off") !== "off" || allow !== undefined) && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
          const had = this.people().get(w).allow ?? [];
          const more = allow === undefined ? undefined : this.pick(allow, [...(this.host.people() ?? []).filter((x) => !sameWhom(x, w)), ...this.all().flatMap((r) => r.messages()).filter((m) => m.discord && !m.note).reverse().map(writer)]);
          const less = disallow === undefined ? undefined : this.pick(disallow, had);
          if (more && had.length >= MOST.allowed && !had.some((x) => sameWhom(x, more))) throw new Error(`There are ${had.length} on that list, the most there may be`);
          this.mayChange(w);
          this.people().set(w, (p) => {
            if (fromDiscord !== undefined) p.fromDiscord = fromDiscord;
            if (more || less) p.allow = [...(p.allow ?? []).filter((x) => !(more && sameWhom(x, more)) && !(less && sameWhom(x, less))), ...(more ? [{ name: more.name, ...(more.person !== undefined ? { person: more.person } : {}) }] : [])];
          });
          this.host.tell(this.host.general ? GENERAL_ROOM : "");
        }
        return this.doorOf(w);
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
        return { calls: fresh.map(({ room, message: m }) => ({ by: m.is?.name ?? (m.discord ? `${m.by} on Discord` : m.by), ...(m.agent ? { agent: true as const } : {}), ...(room === GENERAL_ROOM ? { general: true as const } : {}) })) };
      },
    };
  }
}
