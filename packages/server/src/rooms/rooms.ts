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
 * - `@Ben's Gemini` calls an AI of Ben's that answers from this server (Q0220), with words alone unless Ben lets it change designs for whoever asks (`mayWork`, Q0572): nobody adds it to a room. Who may is asked
 *   here (`aiDoor`): its person, and others only once that person said so. @zhinu/rooms-core has whose turn it is and the limits; `aisIn` gives
 *   it these rooms. Its words are somebody's of their own ("ai:<id>"), never those of its person's coding agent.
 * - Who may call whose agents is each person's to say, as rules (`may`, Q0572; agent-access.ts in core). What stands above them is here.
 * - A person's own agents call each other only as that person said (Q0570), and at most MOST.ownAgentCalls times until they write
 *   again. Their AIs on their own computer (Qixi Connect) answer them at their own page and those agents, and nobody else by any setting.
 * - Nothing here starts a program, and nothing written becomes a path, a command or HTML.
 */
import { NEW_BROWSER, notConfirmed } from "../access/new-browser.ts";
import { agentGoesTo } from "../ai/goes-to.ts";
import { agentCall, agentsNamed, type AiAsk, aiNames, ALL_AGENTS, allAgents, EVERYONE, saysAll, needsAgentOk, needsAiOk, needsRules } from "@zhinu/core";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  type AccessCaller, type AccessChange, type AccessLevel, type AccessWhom, type Actor, type AgentAccess, type CallRow, type DoorAgent, type DoorPerson, GENERAL_ROOM, type MayAll, type MayCall, type ShownCallRow, type ToolPlace, type ToolRow, PERSON_COLOURS, ROOM_LIMITS as MOST, ROOM_REACTIONS, type RoomAbout, type RoomFile, roomFileKind, roomFileSize, roomPicture, type RoomCallState, type RoomMessage, type RoomReaction, type RoomPerson,
  type RoomPersonAi, type RoomsMethods, type RoomsNews, type RoomSummary, type RoomTurn, type WhenCalled,
} from "@zhinu/core";
import { accessOf, mayCall, mayDesignFor, mayUseTools, opensMore, samePerson, plain, stricter } from "@zhinu/core/agent-access";
import { type Ais, type Caller as AiCaller, MEMBER_LIMITS, type Member, Members, ownWords, type Said, Told, type Turn, type Who, type Whose } from "@zhinu/rooms-core";
import type { RoomAiFacts } from "../ai/host.ts";
import { agentKey, type BridgeSide, type CalledThere, type RoomsSide, type ShownLink } from "../discord/side.ts";
import { MembersStore } from "./members-store.ts";
import { KEYLESS } from "./program-name.ts";
import { type WakingCall, Watches, type WatchGone, type WatchWho } from "./watch.ts";
import { author, discordPerson, type KeptMessage, PeopleState, type Room, RoomFolder, RoomFull, sameWhom, setAccess, THREADS_DIR, type Whom, whomKey, writer } from "./store.ts";

/** Who a connection is, as the session says it now. */
export interface RoomsWho extends Whom {
  level: AccessLevel;
  /** An agent of theirs: the program that is connected, and which of theirs it is (none: one that no @ can name). */
  program?: string;
  programId?: string;
}
/** An answer in a room that may use tools and change designs (Q0572, section 3): for whom, and whether it still may, asked at every tool call. */
export interface RoomWork {
  /** The AI, as the room names it, and its id there. */
  name: string;
  /** Another one for each who asks: what one had changed is no other's to undo. */
  id: string;
  asked: { name: string; message: string };
  /** Why it may not any more, for the AI. */
  not(): string | undefined;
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
  /** This browser is new (Q0117), or the program's key was made in one that is: somebody else may have signed in as them, so from there nobody new is let to their agent. */
  isNew?(connection: string): boolean;
  /** Everybody who may connect here; undefined: nobody signs in. */
  people(): (Whom & { level: AccessLevel })[] | undefined;
  /** What is connected now; `called`: when it last asked for something. */
  connected(): (Whom & { program?: string; programId?: string; called: number })[];
  /** This person's programs that have a key, running or not, by the names their keys have. */
  programs?(w: Whom): { id: string; name: string }[];
  /** Calls to this very program from its person's own chat, which it hasn't been given (Q0490, own-calls.ts). */
  own?(w: RoomsWho): WakingCall[];
  /** Whether this agent may be told a task's title (Q0125): a thread about one has it as its own. */
  mayKnowTask?(task: string, w: RoomsWho): boolean;
  /** What of the task list wakes this agent, if it listens (Q0125): given to it, and not looked at yet. */
  given?(w: RoomsWho): string[];
  /**
   * Of an agent's connection (Q0124): who it is, asked again also after the connection is gone, and where its watch is held open.
   * Undefined: one that a watch can't wake (the chat's own).
   */
  outside?(connection: string): { who: WatchWho; gone?: WatchGone; url: string; local?: true } | undefined;
  /** Discord (Q0340): what is linked, as the bridge last said, and the bridge itself. Without it there is nothing of it here. */
  discord?(): { on: boolean; links: readonly ShownLink[]; /** It hasn't said anything since Qixi started. */ notYet?: true };
  bridge?(): BridgeSide | undefined;
  /** The title of a cell of this knowledge base, by its exact id. */
  cell?(id: string): string | undefined;
  /** The AIs that people have here (Q0220); without it an @ calls coding agents alone. */
  ais?: {
    /**
     * This person's, by the names an @ has for them ("program" is their coding agent), and which one "agent" is (none: the coding agent).
     * `connection`: a page of theirs, whose device may hold a key that the server doesn't have.
     */
    named(w: Whom, connection?: string): { main?: string; ais: { id: string; name: string }[] };
    of(w: Whom, ai: string): RoomAiFacts | undefined;
    /** An old Qixi Connect keeps it from answering in rooms; or kept it when it said `why`, and was updated since. */
    outdated?(w: Whom, ai: string, why?: string): "old" | "updated" | undefined;
    ask(w: Whom, ai: string, q: { system: string; text: string; tokens: number; signal: AbortSignal; work?: RoomWork }): Promise<{ text: string; model: string; cut?: boolean }>;
  };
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
/** An agent counts as running for this long after it last asked for something: one that only stays connected may be asleep. */
const RUNNING_MS = 120_000;
/** Agents of one person that may wait at once. */
const WAITING = 3;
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

/** A person for the AIs' rules, and back: by their id, or by name where nobody signs in. */
const whoOf = (w: Whom): Who => ({ id: whomKey(w), name: w.name });
const whomOf = (w: Who): Whom => ({ name: w.name, ...(w.id.startsWith("name:") ? {} : { person: w.id }) });
const AI = "ai:", THERE = discordPerson("");
/** Their coding agent, among a person's AIs. */
const CODING = "program";
/** One program of theirs, called by its own name; its ids begin so. */
const PROGRAM = "program:";
/** What an @ calls: a person, or an agent of `who`'s: their coding agent (`program`: that one of theirs), or `ai`. `as`: how the words say it. */
type Named = { who: Whom; agent?: true; program?: { id: string; name: string }; ai?: { id: string; name: string }; as: string };
/** Whether a call of `w`'s agent is one of this very program, when an agent looks. */
const meant = (c: { agent?: true; program?: { id: string } }, w: RoomsWho): boolean => !!c.agent && (w.program === undefined || !c.program || c.program.id === w.programId);
/** One and the same call of a message. */
const same = (x: Calls[number], y: Calls[number]): boolean => sameWhom(x, y) && !!x.agent === !!y.agent && x.program?.id === y.program?.id && x.ai?.id === y.ai?.id;
/** Written by this very agent, and not by another one of its person's. */
const itself = (m: KeptMessage, w: RoomsWho): boolean => m.program !== undefined && w.program !== undefined && sameWhom(writer(m), w) && (m.programId !== undefined && w.programId !== undefined ? m.programId === w.programId : m.program === w.program);
/** In `KeptMessage.asked`, for those beyond the first five. */
const OTHERS = "others";
/** There too: what ends so came from outside. */
const ON_DISCORD = " on Discord";
/** Where every tool call of a person's AI is checked against their rules (Q0572, section 3): in rooms those that answer from here on a key, in Only me every one that answers in the chat. */
const TOOL_PLACES: readonly ToolPlace[] = ["me", "here", "discord"];
/** Which AIs may use tools in a room: those on a key of their person's. Not one that costs whoever runs the server, nor one on somebody's computer, which is given words. */
const hasTools = (ai: string): boolean => ai.startsWith("own:");
const DESIGN_OVER = "Your person doesn't let you change designs for this call any more. Say what is done so far and stop";
/** When this person last wrote themselves, here in a browser that is known to be theirs, or from their account on Discord. */
const lastWrote = (all: readonly KeptMessage[], p: Whom): string => all.reduce((t, m) => (m.program === undefined && !m.fresh && m.at > t && sameWhom(author(m), p) ? m.at : t), "");
/** It costs whoever runs this server: lent by an admin, or the one in Qixi's own file. */
const byServer = (ai: string): boolean => ai.startsWith("server:") || ai === "computer";
/** On its person's own computer, through Qixi Connect. */
const atHome = (ai: string): boolean => ai.startsWith("connect:");
/** How a call is remembered as read or told: one that names a program for that program alone, else for all of its person's. */
const told = (m: RoomMessage, w: RoomsWho): string => (m.calls?.some((c) => c.agent && c.you && c.program !== undefined) ? `${m.id} ${w.programId ?? ""}` : m.id);
/** One of a person's AIs in the rooms. Its id is made from whose it is, and doesn't say it. */
const memberOf = (who: Whom, ai: { id: string; name: string }): Member => ({ id: createHash("sha256").update(JSON.stringify([whomKey(who), ai.id])).digest("hex").slice(0, 16), name: `${who.name}'s ${ai.name}`, ai: ai.id, by: whoOf(who) });
/** Who somebody is, for the page of `w`, who sets rules about them: their lasting id, without saying it. */
const keyFor = (w: Whom, x: Whom): string => createHash("sha256").update(JSON.stringify(["rule", whomKey(w), whomKey(x)])).digest("hex").slice(0, 16);
/** Other rules, another version. */
const versionOf = (a: AgentAccess): string => createHash("sha256").update(JSON.stringify(a)).digest("hex").slice(0, 16);
const OLD_RULES = "These settings were changed somewhere else meanwhile, so nothing was changed here. They are shown now as they are: look, and choose again";
const stateOf = (x: MayCall): RoomCallState => (x === "ask" ? "waiting" : x === "design" ? "yes" : x);
const least = <T extends MayCall>(l: readonly T[]) => stricter(...l);
type Calls = NonNullable<KeptMessage["calls"]>;
const memberOfCall = (c: Calls[number]): Member => ({ id: c.ai!.id, name: c.ai!.name, ai: c.ai!.ai, by: whoOf(c) });

export class Rooms {
  private readonly host: RoomsHost;
  /** People's AIs in these rooms; undefined: this Qixi gives none. */
  private readonly ais: Members | undefined;
  private general: RoomFolder | undefined;
  private threads: { kb: string; folder: RoomFolder } | undefined;
  private state: PeopleState | undefined;
  private waiters = new Map<string, { who: RoomsWho; room?: string; since: number; end(): void }>();
  private wrote = new Map<string, number[]>();
  private filesOf = new Map<string, { day: string; bytes: number }>();
  /** Whose agents were connected since this server started, so the @ list can say that there is one. */
  private agents = new Map<string, string | undefined>();
  /** Those of them that have no key, by which they could be found when they aren't connected. */
  private keyless = new Map<string, Map<string, string>>();
  /** Programs that were connected since then, by their ids. */
  private wereHere = new Set<string>();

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
    calls: (w) => [...this.wakes(w), ...(this.host.own?.(w) ?? []).filter((x) => (this.tellings.get(whomKey(w))?.get(x.id) ?? 0) < MOST.tellings)],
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
  /** `me`: as this AI may have it, called by `from`; nothing up to `after` (`publicAfter`). */
  // A program's name is a key's name, and an AI's answer may go to Discord: only one that the message itself has is told (Q0460, Q0510).
  private said = (m: KeptMessage, me?: Member, from?: Who, after?: string, all: readonly KeptMessage[] = []): Said => ({
    id: m.id, at: m.discord?.at ?? m.at, text: m.text, by: m.ai ? { id: m.person!.slice(AI.length), name: m.by, kind: "member" } : { ...whoOf(author(m)), kind: m.program === undefined && !m.note ? "person" : "agent" },
    ...(m.files?.length ? { files: m.files.map((f) => f.name) } : {}), ...(m.removed ? { removed: true as const } : {}), ...(m.ai ? { to: m.ai.to } : {}),
    ...(m.calls?.some((c) => c.state !== "off") ? { calls: [...new Set(m.calls.filter((c) => c.state !== "off").map((c) => c.ai?.name ?? (c.agent ? `${c.name}'s ${c.program && m.text.includes(c.program.name) ? c.program.name : "agent"}` : c.name)))] } : {}),
    ...(me && ((after !== undefined && m.at <= after) || this.keptFrom(m, me, from)) ? { hidden: true as const } : {}),
    ...(me ? { whose: this.whose(m, whomOf(me.by), all) } : {}),
  });
  /**
   * Whose words these are to an agent of this person's (Q0572, section 4): of what is kept with the message, never of its text. What an own
   * agent wrote to somebody else's call is no more than that call was; where that can't be seen, it is as somebody else's. So is what the person
   * themself wrote in a browser that wasn't known to be theirs; from Discord it is from outside, whoever linked that account.
   */
  private whose(m: KeptMessage, p: Whom, all: readonly KeptMessage[], n = 0): Whose {
    if (m.discord) return "outside";
    if (m.ai) {
      const to = m.ai.to, called = n < 20 ? all.find((x) => x.id === to) : undefined, by = called ? this.whose(called, p, all, n + 1) : "here";
      return by === "outside" ? by : sameWhom(m.ai.of, p) && !m.asked?.length && (by === "person" || by === "mate") ? "mate" : "here";
    }
    if (!sameWhom(author(m), p)) return "here";
    if (m.program !== undefined && m.asked?.some((x) => x.endsWith(ON_DISCORD))) return "outside";
    if (m.fresh) return m.program === undefined ? "unsure" : "here";
    return m.program === undefined ? "person" : m.asked?.length ? "here" : "mate";
  }
  /** Not for this AI: Qixi's own words, those of somebody whom its person or its caller blocked, and a call to an agent of its person's that they haven't said yes to. */
  private keptFrom(m: KeptMessage, me: Member, from: Who | undefined): boolean {
    const p = whomOf(me.by);
    return !!m.note || this.shut(p, m) || (!!from && !from.id.startsWith(THERE) && this.shut(whomOf(from), m)) || this.unread(m, p, me.id);
  }
  /**
   * An answer to a call from Discord is for whoever asked there, stranger or linked account, and stands in the channel. So it is made from
   * what the channel could read already: the time of the link now. An agent's call here is held to the same in a linked room: somebody on
   * Discord may have asked it to. "" : called here by a person, all of it. Where the time can't be told, nothing but the call.
   */
  private publicAfter(r: Room, root: string | undefined): string {
    const m = r.messages().find((x) => x.id === root);
    return m && !m.discord && (m.program === undefined || !this.mayBeLinked(r)) ? "" : r.linkedAt() ?? "\uffff";
  }
  /** What became of the calls of AIs, as `Members` keeps it. */
  private kept: MembersStore | undefined;
  private at(id: string): Room | undefined {
    try {
      return this.find(id).room;
    } catch {
      return undefined;
    }
  }
  private aisIn(ais: NonNullable<RoomsHost["ais"]>): Members {
    this.kept = new MembersStore(this.host.settings);
    const given: Ais = {
      of: (p, ai) => ais.of(whomOf(p), ai),
      ask: ({ ai, payer, stop, work, ...q }) => {
        const a = new AbortController();
        stop.on(() => a.abort());
        return ais.ask(whomOf(payer), ai, { ...q, signal: a.signal, ...(work ? { work: this.workOf(work) } : {}) });
      },
    };
    return new Members({
      ais: given, store: this.kept, newId: () => randomUUID().slice(0, 13),
      fault: (e) => console.error(`Qixi: an AI in a room couldn't answer: ${(e as Error).message}`),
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
        read: (id, most, me, from, root, tools) => {
          const r = this.at(id), after = r && me && this.publicAfter(r, root);
          return r?.messages().slice(-most).map((m, _i, all) => {
            const x = this.said(m, me, from, after, all);
            // An answer that may change designs has only the words of people who may have that from it (Q0572): others' would ask through the caller.
            return tools && me && !x.hidden && !m.removed && this.behind(r, me, m) !== "design" ? { ...x, hidden: true as const, wordsOnly: true as const } : x;
          });
        },
        tools: (m, call) => this.mayWork(m, call),
        mayWrite: (id, p) => {
          // Somebody on Discord writes here as long as the room is linked.
          if (p.id.startsWith(THERE)) return !!this.host.discord?.().links.some((l) => l.room === id);
          const people = this.host.people();
          if (!people) return p.id.startsWith("name:");
          const x = people.find((y) => whomKey(y) === p.id);
          return !!x && (id === GENERAL_ROOM || x.level !== "viewer");
        },
        called: (id, m) => this.aisCalled(id, m),
        may: (m, by, call) => this.aiMay(m, by, call),
        among: (m, call) => this.amongOwn(m, call),
        write: (id, a) => this.answer(id, a),
        listen: (f) => void this.heard.push(f),
        changed: (id) => this.host.tell(id),
      },
    });
  }
  /** The AIs that a message calls: as it was written down for a person's or a program's; from the words for an AI's, which call no coding agent and nobody who is asked first. */
  private aisCalled(id: string, m: Said): Member[] {
    const r = this.at(id), kept = r?.messages().find((x) => x.id === m.id);
    if (!r || !kept) return [];
    if (!kept.ai) return (kept.calls ?? []).flatMap((c) => (c.ai && c.state === "yes" ? [memberOfCall(c)] : []));
    const out = new Map<string, Member>();
    for (const { who, ai } of this.named(ownWords(kept.text), this.callable(r, undefined), kept.ai.of)) if (ai) { const x = memberOf(who, ai); out.set(x.id, x); }
    return [...out.values()];
  }
  private aiMay(m: Member, by: AiCaller, call: { room: string; message: string; root: string }): "yes" | "ask" | "no" | { not: string } {
    const p = whomOf(m.by), there = by.id.startsWith(THERE) ? by.id.slice(THERE.length) : undefined, w = there === undefined ? whomOf(by) : undefined;
    // Whoever wrote it, and whoever began: an AI's words don't spend the money of whoever runs this server.
    if (byServer(m.ai) && call.root !== call.message) return { not: "It is an AI of this server: a person can call it, and what another AI writes doesn't" };
    const closed = atHome(m.ai) ? this.notHome(p, call) : undefined;
    if (closed !== undefined) return { not: closed };
    // What an AI wrote calls this one as an agent of its person's does.
    const own = !!w && sameWhom(p, w), first = this.aiDoor(p, m.ai, w, by.kind === "agent" || (atHome(m.ai) && call.root !== call.message), there), to = this.host.ais?.of(p, m.ai)?.to;
    // An AI's answer is an agent of its person's too: a rule about those holds for it. One's own AIs go on as the person's own call, as ever, unless the person said No.
    const wrote = this.at(call.room)?.messages().find((x) => x.id === call.message)?.ai?.of, asAgent = w && wrote && sameWhom(wrote, w) ? this.aiDoor(p, m.ai, w, true) : undefined;
    const state = asAgent === undefined || asAgent === first ? first : !own ? (first === "off" || asAgent === "off" ? "off" : "waiting") : asAgent === "off" && this.people().get(p).access ? "off" : first;
    if (state === "off") return own && (atHome(m.ai) || first !== "off") ? { not: `${p.name} hasn't let their agents call each other` } : "no";
    // Asked before their own message was sent; an AI that another AI calls may be somewhere else (Q0420).
    if (w && to && !this.host.agreed(w, to)) return { not: `${by.name} hasn't said OK yet to what they write going to ${to.name}. They do when they call it themselves` };
    return state === "waiting" ? "ask" : "yes";
  }
  /**
   * Why an AI on this person's own computer doesn't answer such a call, whatever is set: every step to it has to be this person's own, from the
   * message that began it, written here and not on Discord, in a browser that is known to be theirs. Where a step can't be found any more, it doesn't either.
   */
  private notHome(p: Whom, call: { room: string; message: string; root: string }, direct = call.root === call.message): string | undefined {
    const all = this.at(call.room)?.messages() ?? [], only = `Only ${p.name} and their own agents can call it, here in Qixi`;
    let x = all.find((m) => m.id === call.message);
    for (let n = 0; x?.ai && n < 20; n++) {
      if (!sameWhom(x.ai.of, p)) return only;
      const to = x.ai.to;
      x = all.find((m) => m.id === to);
    }
    if (!x || x.ai || x.id !== call.root || x.discord || !sameWhom(writer(x), p)) return only;
    // Whom a program speaks for, or an AI, can't be followed (a call taken back, words without an @): so nothing but the person's own call, until they wrote from a browser of theirs.
    const byPerson = x.program === undefined && direct;
    return x.fresh || (!byPerson && this.people().get(p).fromNew) ? `Somebody wrote here as ${p.name} from a browser that isn't confirmed, or a program with a key made there, so agents can't call it now. ${p.name} writes once in a room from a browser that is confirmed, or confirms that one in Your account and writes there` : undefined;
  }
  /** Something was written from this window, by the person or an AI in it: whether the browser is known to be theirs is kept, also over a restart. */
  private wroteFrom(w: RoomsWho, connection: string): void {
    const fresh = !!this.host.isNew?.(connection);
    if ((fresh || w.program === undefined) && fresh !== !!this.people().get(w).fromNew) this.people().set(w, (p) => { if (fresh) p.fromNew = true; else delete p.fromNew; });
  }
  /** A call among one person's own agents (Q0570), those that AIs write too: how often there may be one is `ownAgentCalls`. */
  private amongOwn(m: Member, call: { room: string; message: string }): { row?: true; not?: string } | undefined {
    const p = whomOf(m.by), x = this.at(call.room)?.messages().find((y) => y.id === call.message);
    if (!x || !this.among(p)) return undefined;
    // A program's were counted before its message was written. With its person's AI at home it may talk on past the few answers in a row.
    if (!x.ai) return x.program !== undefined && !x.discord && sameWhom(writer(x), p) && atHome(m.ai) ? { row: true } : undefined;
    if (!sameWhom(x.ai.of, p)) return undefined;
    return this.ownCalls(p) >= MOST.ownAgentCalls ? { not: `${p.name}'s agents have called each other ${MOST.ownAgentCalls} times since ${p.name} last wrote in a room, the most they may` } : {};
  }
  /** Whether any of a person's agents may be called by another of theirs, AIs on a key apart. `freely`: without a yes each time. */
  private among(p: Whom, freely = false): boolean {
    return [...this.programsOf(p).map((a) => a.id), ...this.aisOf(p).ais.map((a) => a.id).filter(atHome)].some((id) => { const x = this.may(p, p, true, id); return x === "yes" || x === "design" || (!freely && x === "ask"); });
  }
  /** How often this person's agents have called each other since the person last wrote: what programs wrote, and what their AIs did. */
  private ownCalls(p: Whom): number {
    const all = this.all().flatMap((r) => r.messages()), own = lastWrote(all, p), id = whoOf(p).id, by = new Map(all.map((m) => [m.id, m]));
    const written = all.reduce((n, m) => n + (m.program !== undefined && !m.ai && m.at > own && sameWhom(writer(m), p) ? (m.calls ?? []).filter((c) => sameWhom(c, p) && (!!c.agent || (!!c.ai && c.state !== "off"))).length : 0), 0);
    const answered = all.reduce((n, m) => n + (m.ai && m.at > own && sameWhom(m.ai.of, p) ? (m.calls ?? []).filter((c) => c.state !== "off").length : 0), 0);
    return written + answered + (this.kept?.get().turns ?? []).filter((t) => {
      const m = t.tries > 0 && t.by.id === id ? by.get(t.message) : undefined;
      return !!m?.ai && sameWhom(m.ai.of, p) && m.at > own;
    }).length;
  }
  /**
   * Who else ever called this program, as far as the rooms still have it: it may be speaking for them whenever it writes. It can't be known for
   * which call a program writes, nor when it has done with one: what it wrote since, or its person, doesn't say so. So they stay. Also over an AI
   * of its person's whose answer called it.
   */
  private askedBy(w: RoomsWho): string[] {
    const asked = new Set<string>();
    let more = false;
    for (const m of this.all().flatMap((r) => r.messages())) {
      if (itself(m, w) || !m.calls?.some((x) => x.agent && x.state === "yes" && sameWhom(x, w) && meant(x, w))) continue;
      // From there it is from outside, whoever linked that account.
      if (m.discord) asked.add(m.discord.is ? `${m.discord.is.name}${ON_DISCORD}` : `somebody${ON_DISCORD}`);
      else if (!sameWhom(author(m), w)) asked.add(m.ai ? m.by : `${m.by}${m.program !== undefined ? "'s agent" : ""}`);
      for (const x of m.asked ?? []) if (x === OTHERS) more = true; else asked.add(x);
    }
    // That one came from outside is never among those left out.
    const out = [...asked].sort((a, b) => Number(b.endsWith(ON_DISCORD)) - Number(a.endsWith(ON_DISCORD)));
    return [...out.slice(0, 5), ...(more || asked.size > 5 ? [OTHERS] : [])];
  }
  /**
   * What a person's own setting says when these words call one of their AIs that answer from here. An AI answers its person, and on their key:
   * so others, their programs and the person's own programs have it only once the person opened these AIs, which no update does.
   */
  private aiDoor(p: Whom, ai: string, w: Whom | undefined, program: boolean, there?: string): RoomCallState {
    const own = !!w && sameWhom(p, w);
    // On their computer and their plan: for nobody else, whatever is set.
    if (atHome(ai) && (!own || there !== undefined)) return "off";
    if (own && !program) return "yes";
    // One that costs whoever runs this server isn't for a program; and what an admin lent to people here isn't for somebody who is nobody here.
    if (byServer(ai) && (program || (ai.startsWith("server:") && !w))) return "off";
    return stateOf(this.may(p, w, program, ai, there));
  }
  /**
   * The programs of its own person's that an AI's answer names (Q0572): called as by another agent of theirs, and only where every step back to the
   * first message is that person's own. Nobody else's program is ever called so, nor whichever "@my agent" is. With who had called before, for the called one to hear.
   */
  private callsInAnswer(a: { member: Member; to: string }, room: string, text: string): { calls: Calls; asked?: string[] } {
    const p = whomOf(a.member.by), seen = new Map<string, { program: { id: string; name: string }; as: string }>();
    for (const x of this.named(ownWords(text), [p], p)) if (x.program && !seen.has(x.program.id)) seen.set(x.program.id, { program: x.program, as: x.as });
    const turn = seen.size ? this.kept?.get().turns.find((t) => t.room === room && t.message === a.to && t.member === a.member.id) : undefined;
    if (!turn || this.notHome(p, { room, message: a.to, root: turn.root }, false) !== undefined) return { calls: [] };
    let left = MOST.ownAgentCalls - this.ownCalls(p);
    const calls = [...seen.values()].slice(0, MOST.calls).map(({ program, as }): Calls[number] => {
      const state = this.door(p, p, true, undefined, program.id), over = state !== "off" && left-- <= 0;
      return {
        name: p.name, ...(p.person !== undefined ? { person: p.person } : {}), agent: true, program, as: [as], state: over ? "off" : state,
        ...(over ? { why: `${program.name} wasn't called: ${p.name}'s agents have called each other ${MOST.ownAgentCalls} times since ${p.name} last wrote in a room, the most they may` } : state === "off" ? { why: this.offWhy(program.name, program.id, p) } : {}),
      };
    });
    const asked = this.at(room)?.messages().find((m) => m.id === turn.root)?.asked;
    return { calls, ...(asked?.length ? { asked } : {}) };
  }
  /**
   * What the rules say of everybody behind this message, for an answer of this AI that may use tools (Q0572, section 3): whoever wrote it, and where
   * that was an AI, every step back to whoever began; the least counts. `once`: its person said "Change designs, this once" to this very message, which
   * stands in the place of a rule about who wrote it. "no": nothing opens it, as it can't be told who asks: a browser that isn't confirmed, or an agent
   * that others had called before.
   */
  private behind(r: Room, m: Pick<Member, "by" | "ai">, from: KeptMessage, once = false): "design" | "words" | "no" {
    const p = whomOf(m.by), all = r.messages(), access = this.access(p);
    let x: KeptMessage | undefined = from, out: "design" | "words" = "design";
    for (let n = 0; ; n++) {
      if (!x || x.removed || x.note || n >= 20 || x.fresh || x.asked?.length) return "no";
      const who = author(x), agents = x.program !== undefined, own = sameWhom(who, p), there = x.discord && x.person?.startsWith(THERE) ? x.person.slice(THERE.length) : undefined;
      if (!own && this.host.blocked(p, this.byOf(x))) return "no";
      // From Discord only a rule there about that very account counts: whoever has the account may be another than who linked it.
      const account: AccessWhom | undefined = there === undefined ? undefined : { name: "", person: discordPerson(there) }, listed = access.discord.is === "rules" && access.discord.rules.some((y) => "who" in y.who && samePerson(y.who.who, account));
      if (x.discord && !listed) return "no";
      const may = x.discord ? mayCall(access.discord, { who: account, agents: false, own: false }, m.ai) : own && !agents ? "design" : mayCall(access.here, { who, agents, own }, m.ai);
      if (may === "off") return "no";
      if (may !== "design" && !(once && x === from)) out = "words";
      if (!x.ai) return out;
      const to: string = x.ai.to;
      x = all.find((y) => y.id === to);
    }
  }
  /** Whether the AI that answers in this window's own chat, Only me, may use tools there. */
  toolsAlone(window: string, ai: string): boolean {
    const w = this.host.who(window);
    return !w || mayUseTools(this.access(w).tools.me, ai);
  }
  /** Whether that place's row lets this AI of theirs use tools; a room that is linked with Discord, or may be, is Discord's. */
  private toolsIn(p: Whom, r: Room, ai: string): boolean {
    return hasTools(ai) && mayUseTools(this.access(p).tools[this.mayBeLinked(r) ? "discord" : "here"], ai);
  }
  private mayWork(m: Member, call: { room: string; message: string; root: string }): { title: string } | undefined {
    const p = whomOf(m.by), r = this.at(call.room), x = r?.messages().find((y) => y.id === call.message);
    if (!r || !x || !this.toolsIn(p, r, m.ai) || this.behind(r, m, x, x.calls?.some((c) => c.ai?.id === m.id && c.state === "yes" && c.design)) !== "design") return undefined;
    // A thread's title is the words of whoever began it, perhaps somebody who may not have changes.
    const s = this.starter(r);
    return { title: r.meta.id === GENERAL_ROOM || (sameWhom(s?.who, p) && !s!.agent) ? r.meta.title : "" };
  }
  private workOf({ member: m, ...call }: { member: Member; room: string; message: string; root: string }): RoomWork {
    const all = this.at(call.room)?.messages() ?? [], x = all.find((y) => y.id === (all.find((z) => z.id === call.message)?.ai ? call.root : call.message)), by = x ? (x.discord && !x.discord.is ? `${x.by} on Discord` : author(x).name) : m.by.name;
    return {
      name: m.name, id: `room-ai-${m.id}-${createHash("sha256").update(x?.person ?? by).digest("hex").slice(0, 8)}`, asked: { name: by, message: call.message },
      not: () => (this.mayWork(m, call) ? undefined : DESIGN_OVER),
    };
  }
  /** An AI's answer. It calls nobody else's coding agent, whatever stands in it, and takes no person's place in the room. */
  private answer(id: string, a: { member: Member; model: string; text: string; to: string }): Said {
    const { room: r, general, folder } = this.find(id), who: Whom = { name: a.member.name, person: `${AI}${a.member.id}` };
    if (!general && folder.bytes(who, true).words > MOST.agentBytes) throw new Told(`Its words in the threads here have reached ${roomFileSize(MOST.agentBytes)}, the most there may be`);
    const text = a.text.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim().slice(0, MOST.text);
    if (!text) throw new Told("It gave no answer");
    r.withAi();
    // Counted in the same step as it is written down.
    const { calls, asked } = this.callsInAnswer(a, id, text);
    const m: KeptMessage = {
      id: randomUUID(), at: r.nextAt(), by: who.name, person: who.person!, ...(calls.length ? { calls } : {}), ...(asked ? { asked } : {}), program: a.model.slice(0, 200), ai: { of: whomOf(a.member.by), to: a.to },
      actor: { kind: "agent", id: `room-ai-${a.member.id}`, model: a.model.slice(0, 200) || "model not reported", provider: `an AI in a shared room, ${a.member.ai.replace(/^server:.*/, "of this server")}`, onBehalfOf: a.member.by.name }, text,
    };
    try {
      r.add(m, []);
    } catch (e) {
      throw e instanceof RoomFull ? new Told("This room is full of what people wrote, and an AI's answer doesn't take the place of that") : e;
    }
    this.changed(r.meta.id);
    this.toDiscord(r.meta.id);
    this.tellCalled(r, m, who.name, whomOf(a.member.by));
    return this.said(m);
  }
  /** A program with a window of its own hears with the call whether its person lets this caller have changes: Qixi can only tell it. */
  private toldDesign(r: Room, m: KeptMessage, c: Calls[number], w: RoomsWho): boolean {
    const ai = c.program?.id ?? w.programId;
    return w.program !== undefined && !!c.agent && c.state === "yes" && ai !== undefined && this.behind(r, { by: whoOf(w), ai }, m) === "design";
  }
  /** Which of these calls may still get "Change designs, this once": of AIs that may use tools here, and not where a rule or another step is in the way. */
  private mayLetDesign(r: Room, m: KeptMessage, c: Calls[number], w: Whom): boolean {
    return !!c.ai && !c.design && !m.ai && !m.removed && c.state !== undefined && c.state !== "off" && sameWhom(c, w) && this.toolsIn(w, r, c.ai.ai) && this.stillAsked(m, c) && this.behind(r, memberOfCall(c), m) === "words"
      && !this.kept?.get().turns.some((t) => t.room === r.meta.id && t.message === m.id && t.member === c.ai!.id && t.tools);
  }
  private letDesign(r: Room, m: KeptMessage, theirs: Calls, w: RoomsWho): null {
    const now = theirs.filter((c) => this.mayLetDesign(r, m, c, w));
    if (!now.length) throw new Error("This call can't change designs: see Your agents, in Your account");
    this.mayChange(w);
    const ais = now.map(memberOfCall);
    r.decide(m.id, (x) => now.some((y) => sameWhom(x, y) && x.ai?.id === y.ai?.id && !x.agent), { state: "yes", by: w.name, at: new Date().toISOString(), design: true });
    this.changed(r.meta.id);
    this.withAis((a) => a.allowed(r.meta.id, this.said(m), ais, true), undefined);
    return null;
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
  /** Whoever pauses or stops AIs in a room: a person who may write there, never an agent in their place. */
  private person(room: unknown, c: Caller): { w: RoomsWho; r: Room; ais: Members } {
    const w = this.who(c);
    if (w.program !== undefined) throw new Error("Stopping AIs in a room is for people to do, in Qixi's Chat window");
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
    const all = this.newsFor(w).calls.filter((x) => !knows?.has(told(x.message, w)) && (n?.get(told(x.message, w)) ?? 0) < MOST.tellings).map((x) => ({ id: told(x.message, w), byAgent: !!x.message.agent && !x.message.mine && !this.allowed(x.room, x.message.id, w) }));
    const calls = all.some((x) => !x.byAgent) || this.wokenLately(w).length < MOST.wakesByAgents ? all : all.filter((x) => n?.has(x.id));
    return [...calls, ...(this.host.given?.(w) ?? []).map((k) => `task ${k}`).filter((id) => (n?.get(id) ?? 0) < MOST.tellings).map((id) => ({ id, byAgent: false, task: true as const }))];
  }
  /** Its person said yes to this very call. */
  private allowed(room: string, id: string, w: Whom): boolean {
    return !!this.all().find((r) => r.meta.id === room)?.messages().find((m) => m.id === id)?.calls?.some((c) => c.agent && c.by !== undefined && sameWhom(c, w));
  }
  /** Who listened when the pages were last told. */
  private listened = "";
  private listens(): void {
    const now = [...new Set(this.watches.open().map((w) => `${whomKey(w)} ${w.programId ?? ""}`))].sort().join("\n");
    if (now === this.listened) return;
    this.listened = now;
    this.host.tell(this.host.general ? GENERAL_ROOM : "");
  }

  private who(c: Caller): RoomsWho {
    const w = this.host.who(c.id);
    if (!w) throw new Error("Qixi doesn't know which person this is for, so the shared rooms are closed to it");
    if (w.program !== undefined) (this.agents.set(whomKey(w), w.program), this.met(w));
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
    return { person: m.discord ? m.discord.is?.person : m.ai ? m.ai.of.person : m.person, discord: there };
  }
  /** Written by somebody this person blocked, or by their agent. */
  private shut(w: Whom, m: KeptMessage): boolean {
    return !m.note && !sameWhom(author(m), w) && this.host.blocked(w, this.byOf(m));
  }
  /** Whom these words would go to, and their writer hasn't said OK to. */
  private unasked(w: Whom, calls: Calls): AiAsk[] {
    return calls.flatMap((c) => {
      const to = this.callGoesTo(c, w);
      return to && c.state !== "off" && !this.host.agreed(w, to) ? [to] : [];
    });
  }
  /** Nothing for a person who is called, nor for an AI on this very computer. */
  private callGoesTo(c: Calls[number], w: Whom): AiAsk | undefined {
    return c.ai ? this.host.ais?.of(c, c.ai.ai)?.to : c.agent ? agentGoesTo(c, sameWhom(c, w)) : undefined;
  }

  // ---- As one reader sees it -------------------------------------------------------------------------------

  /**
   * The messages kept from this agent: somebody else calls it, and its person hasn't said yes; and the answer of an AI
   * (Q0220) that was given such a message, since it may repeat it. The yes opens both.
   */
  private withheld(room: Room, w: RoomsWho): ReadonlySet<string> {
    return new Set([...this.unsaid(room, w), ...this.older(room, w)]);
  }
  /**
   * In a room linked with Discord: what is older than the link, from an agent that somebody there may call, or has called. What it writes in
   * the room stands in the channel, and it reads with its own key, so which call it reads for can't be told: it is held to it always, not
   * only while a call is open. One that is closed to Discord and was called by its person from there is held to it too, answered or not, for the
   * time of this link: its first answer mustn't open what the second could carry over. Where the link's time isn't kept, everything but what came from Discord.
   */
  private older(room: Room, w: RoomsWho): ReadonlySet<string> {
    const out = new Set<string>();
    if (w.program === undefined || !this.mayBeLinked(room)) return out;
    const all = room.messages(), since = room.linkedAt();
    const called = () => all.some((m) => m.discord && m.calls?.some((c) => c.agent && c.state === "yes" && (since === undefined || m.at > since || (c.at ?? "") > since) && sameWhom(c, w) && (meant(c, w) || this.among(w, true))));
    const row = this.access(w).discord, shut = row.is === "rules" ? row.rest === "off" && row.rules.every((x) => x.may === "off") : row.is === "off";
    if (shut && !called()) return out;
    // What another channel said before this link isn't this one's either.
    for (const m of all) if (since === undefined ? !m.discord : m.at <= since) out.add(m.id);
    return out;
  }
  private unsaid(room: Room, w: RoomsWho): Set<string> {
    const out = new Set<string>();
    if (w.program === undefined) return out;
    // Up to each message: how many an AI could be given, and which of those was the last one kept back. One taken back since isn't counted, which keeps back rather more.
    const upTo = new Map<string, { n: number; last: number }>();
    let n = 0, last = -Infinity;
    for (const m of room.messages()) {
      const given = m.ai && (upTo.get(m.ai.to) ?? { n, last });
      if (given ? given.last > given.n - MEMBER_LIMITS.messages : this.unread(m, w)) out.add(m.id);
      if (!m.removed) n++;
      if (out.has(m.id)) last = n;
      upTo.set(m.id, { n, last });
    }
    return out;
  }

  /** Whether the person's rules let this call be asked about now. */
  private stillAsked(m: KeptMessage, c: Calls[number]): boolean {
    const by = author(m), there = m.discord && !m.discord.is ? m.person!.slice(THERE.length) : undefined, w = there === undefined ? by : undefined, program = m.program !== undefined;
    return (c.ai ? this.aiDoor(c, c.ai.ai, w, program, there) : this.door(c, w, program, there, c.program?.id)) !== "off";
  }
  /** Somebody else calls an agent of this person's in it, and the person hasn't said yes. Whoever is called in it by a yes of its own reads it, whatever the others may. */
  private unread(m: KeptMessage, w: Whom & { program?: string; programId?: string }, ai?: string): boolean {
    if (m.calls?.some((c) => c.state === "yes" && sameWhom(c, w) && (ai !== undefined ? c.ai?.id === ai : w.program !== undefined && meant(c, { ...w, level: "viewer" })))) return false;
    return !sameWhom(writer(m), w) && !!m.calls?.some((c) => sameWhom(c, w) && (c.agent ? c.state !== "yes" : !!c.ai && (c.state === "waiting" || c.state === "no")));
  }

  /** Whether a thread's title and what it is about are kept from this agent: its page makes them from the first message. */
  private untitled(room: Room, w: RoomsWho): boolean {
    if (w.program === undefined || room.meta.id === GENERAL_ROOM) return false;
    if (room.meta.about?.task && !this.host.mayKnowTask?.(room.meta.about.task, w)) return true;
    const all = room.messages();
    // Nothing written yet: the message with the call may be on its way.
    if (!all.length) return !room.meta.history.every((h) => sameWhom({ name: h.by, ...(h.person !== undefined ? { person: h.person } : {}) }, w));
    return this.unsaid(room, w).size > 0 || this.named(room.meta.title, this.callable(room, w), undefined).some((c) => (c.agent || c.ai) && sameWhom(c.who, w));
  }

  private shown(room: Room, m: KeptMessage, w: RoomsWho, colours: Map<string, number>, turns: readonly Turn[] = [], kept = this.withheld(room, w), old = this.older(room, w)): RoomMessage {
    // Whom somebody blocked: their page folds it and can open it; their agent is told that it is there and not what it says.
    const faces = this.reactions(m, w), shut = this.shut(w, m), hide = kept.has(m.id) || (shut && w.program !== undefined), people = this.host.people(), of = m.ai?.of ?? writer(m), its = hide ? [] : turns.filter((t) => t.message === m.id);
    return {
      id: m.id, at: m.discord?.at ?? m.at, by: m.by, ...(m.discord ? { discord: true as const, ...(m.discord.edited ? { edited: true as const } : {}), ...(m.discord.quote && !hide ? { quote: w.program === undefined ? m.discord.quote : "(an answer to another message there)" } : {}), ...(m.note ? { note: true as const } : {}), ...(m.discord.is ? { is: { name: m.discord.is.name, ...(sameWhom(m.discord.is, w) ? { you: true as const } : {}) } } : {}) } : {}), colour: colours.get(whomKey(writer(m))) ?? 1, text: hide ? "" : m.text,
      ...(m.fresh && w.program !== undefined ? { unconfirmed: true as const } : {}),
      ...(m.ai ? { ai: { model: m.program ?? "", of: m.ai.of.name, ...(sameWhom(m.ai.of, w) ? { yours: true as const, ...(m.asked && !hide && w.program !== undefined ? { asked: m.asked } : {}) } : {}) } } : m.program !== undefined ? { agent: { program: m.program, ...(w.program !== undefined && !itself(m, w) && sameWhom(writer(m), w) ? { other: true as const, ...(m.asked && !hide ? { asked: m.asked } : {}) } : {}) } } : {}), ...(sameWhom(writer(m), w) ? { mine: true as const } : {}),
      ...(people && !m.discord && !people.some((p) => sameWhom(p, of)) ? { left: true as const } : {}),
      ...(m.files?.length && !hide ? { files: m.files } : {}), ...(m.helpers?.length && !hide ? { helpers: m.helpers } : {}),
      ...(m.calls?.length ? { calls: m.calls.map((c) => ({ name: c.name, ...(c.agent ? { agent: true as const } : {}), ...(c.ai ? { ai: c.ai.name, ...(atHome(c.ai.ai) ? { home: true as const } : {}), ...(c.state === "off" && w.program === undefined && !m.ai && m.program !== undefined && sameWhom(c, w) && sameWhom(writer(m), w) ? { why: this.offWhy(c.ai.name, c.ai.ai, w) } : {}) } : {}), ...(c.as && !hide ? { as: c.as } : {}), ...(c.program && !hide ? { program: c.program.name } : {}), ...(c.why && w.program === undefined && sameWhom(c, w) ? { why: c.why } : {}), ...(!sameWhom(c, w) ? {} : !c.agent || meant(c, w) ? { you: true as const } : { other: true as const }), ...(c.state ? { state: c.state } : {}), ...(!sameWhom(c, w) ? {} : c.design || this.toldDesign(room, m, c, w) ? { design: "yes" as const } : w.program === undefined && this.mayLetDesign(room, m, c, w) ? { design: "may" as const } : {}), ...(c.follow ? { follow: true as const } : {}) })) } : {}),
      ...(m.everyone ? { everyone: true as const } : {}), ...(faces.length ? { reactions: faces } : {}),
      ...(its.length ? { turns: its.map((t) => ({ ...this.outdated(t, w), member: t.member, name: t.name, state: t.state, ...(t.goesTo ? { goesTo: t.goesTo } : {}), ...(t.why ? { why: t.why } : {}) })) } : {}),
      ...(m.removed ? { removed: true as const } : w.program === undefined && (sameWhom(of, w) || w.level === "owner") ? { mayRemove: true as const } : {}), ...(shut ? { blocked: true as const } : {}), ...(hide ? { withheld: true as const } : {}), ...(old.has(m.id) ? { older: true as const } : {}),
    };
  }
  private outdated(t: Turn, w: RoomsWho): Pick<RoomTurn, "connect"> {
    const connect = t.why !== undefined && atHome(t.ai) && w.program === undefined && sameWhom(whomOf(t.by), w) ? this.host.ais?.outdated?.(w, t.ai, t.why) : undefined;
    return connect ? { connect } : {};
  }
  /** Why a program of this person's didn't reach that AI of theirs, for that person. */
  private offWhy(name: string, ai: string, w: Whom): string {
    if (byServer(ai)) return `${name} wasn't called: it is an AI of this server, which your agents can't call`;
    return this.may(w, w, true, ai) !== "off" ? `${name} wasn't called: your agents couldn't call each other yet` : `${name} wasn't called: your agents may not call each other. You can let them in Your account, under Your agents`;
  }
  /** For a person: without those whom they blocked. */
  private reactions(m: KeptMessage, w: RoomsWho): RoomReaction[] {
    const out: RoomReaction[] = [];
    for (const x of w.program === undefined && !m.removed ? m.reactions ?? [] : []) {
      const mine = sameWhom(x, w);
      if (!mine && this.host.blocked(w, { person: x.person })) continue;
      let r = out.find((o) => o.emoji === x.emoji);
      if (!r) out.push((r = { emoji: x.emoji, by: [] }));
      r.by.push(x.name);
      if (mine) r.mine = true;
    }
    return out;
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
  /** For what is kept back: until the bridge has said what is linked, a room that ever was counts. It may start later, and what was written meanwhile goes over then. */
  private mayBeLinked(room: Room): boolean {
    return !!this.linkOf(room) || (!!this.host.discord?.().notYet && room.linkedAt() !== undefined);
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
    // An agent hears what its person wrote too, and what another program of theirs did. An AI's answer is news to everybody, its person among them.
    const mine = (m: KeptMessage) => !m.ai && sameWhom(author(m), w) && (w.program === undefined || itself(m, w));
    return {
      id: room.meta.id, kind: general ? "general" : "thread", title: hide ? "" : room.meta.title, count: all.length, fresh: all.filter((m) => m.at > to && !m.removed && !mine(m)).length,
      ...(room.meta.history[0] && !general ? { by: room.meta.history[0].by } : {}), ...(last ? { last } : {}), ...(hide ? { withheld: true as const } : room.meta.about ? { about: room.meta.about } : {}), ...(room.meta.finished ? { finished: true as const } : {}),
      mayWrite: general || edits, mayFile: edits, ...(this.mayDelete(room, w) ? { mayDelete: true as const } : {}), ...(makes.length ? { makesRoom: makes } : {}),
      ...(link ? { discord: { server: link.server, channel: link.channel, ...(link.trouble ? { trouble: link.trouble } : {}), ...(link.hint ? { hint: link.hint } : {}) } } : {}), ...(this.mayLink(room, w) ? { mayLink: true as const } : {}),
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
    for (const p of people ?? [...this.host.connected(), ...room.messages().filter((m) => !m.discord && !m.ai).map(writer)]) add(p);
    return out;
  }
  /** Those of `p` that this reader may call; of their own, those that can't answer here too. */
  private shownAis(p: Whom, w: RoomsWho, coding: boolean, connection: string, wrote: ReadonlySet<string | undefined>): { ais?: RoomPersonAi[] } {
    const program = w.program !== undefined, mate = sameWhom(p, w) && program;
    const own = sameWhom(p, w) && w.program === undefined, all = this.aisOf(p, own ? connection : undefined);
    const ais = all.ais.flatMap((a): RoomPersonAi[] => {
      // From a browser that isn't confirmed nobody starts what has its person's rights.
      const main = (all.main ?? CODING) === a.id ? { main: true as const } : {}, closed = own && this.host.isNew?.(connection) ? { not: NEW_BROWSER } : {};
      if (a.id.startsWith(PROGRAM)) {
        // Others see those that were here, as the tag of what they wrote has it; its person all of them.
        const run = this.runs(p, undefined, a.id), state = this.door(p, w, program, undefined, a.id);
        return !coding || (mate && a.id === w.programId) || state === "off" || (!own && !a.id.startsWith(KEYLESS) && !this.wereHere.has(a.id) && !wrote.has(a.id)) ? [] : [{ name: a.name, runs: run.now, ...closed, ...(own && !this.wereHere.has(a.id) && !wrote.has(a.id) && !a.id.startsWith(KEYLESS) ? { unused: true as const } : {}), ...(state === "waiting" ? { asks: true as const } : {}) }];
      }
      if (a.id === CODING) {
        const state = this.door(p, w, program);
        return coding && !mate && state !== "off" ? [{ name: a.name, ...main, ...closed, ...(state === "waiting" ? { asks: true as const } : {}) }] : [];
      }
      const x = this.host.ais!.of(p, a.id), state = this.aiDoor(p, a.id, w, w.program !== undefined);
      // That somebody has it is theirs to say: no update shows others its name.
      if (!x || state === "off" || (!sameWhom(p, w) && !byServer(a.id) && !this.saidOpen(p, "here")) || (x.not !== undefined && !own) || (x.lent && !own && !this.host.ais!.of(w, a.id))) return [];
      // As in their own chat: somebody else may have signed in as them there.
      const fresh = own && atHome(a.id) && this.host.isNew?.(connection) ? NEW_BROWSER : undefined, not = fresh ?? x.not;
      return [{ name: a.name, ...main, ...(not !== undefined ? { not, ...(not === x.not && this.host.ais!.outdated?.(p, a.id) === "old" ? { update: true as const } : {}) } : { goesTo: x.goesTo }), ...(state === "waiting" ? { asks: true as const } : {}) }];
    });
    return ais.length ? { ais } : {};
  }
  /** One of those who can be called here, as the box and `@all agents` have them. */
  private personHere(room: Room, p: Whom, w: RoomsWho, connection: string, on = this.host.connected(), wrote: ReadonlySet<string | undefined> = new Set(room.messages().map((m) => m.programId))): RoomPerson {
    const mine = on.filter((x) => sameWhom(x, p)), agent = this.runs(p, on);
    const shut = !(sameWhom(p, w) && w.program !== undefined) && [undefined, ...this.programsOf(p).map((a) => a.id)].every((id) => this.door(p, w, w.program !== undefined, undefined, id) === "off");
    const known = agent.program ?? room.messages().findLast((m) => sameWhom(writer(m), p) && m.program !== undefined)?.program;
    return {
      name: p.name, ...(sameWhom(p, w) ? { you: true as const } : {}), here: mine.some((x) => x.program === undefined),
      ...this.shownAis(p, w, known !== undefined && !shut, connection, wrote),
      ...(known !== undefined ? { agent: { program: known, state: shut ? "off" as const : agent.now ? "running" as const : "later" as const } } : {}),
    };
  }
  /** `@all agents`, by a person in Qixi: just those that their box named before. */
  private everyAgent(room: Room, people: readonly Whom[], w: RoomsWho, connection: string, said: readonly string[]): Named[] {
    const names: string[] = [], out = people.flatMap((p) => {
      const ais = this.aisOf(p, sameWhom(p, w) ? connection : undefined).ais;
      return allAgents(this.personHere(room, p, w, connection).ais).flatMap((a): Named[] => {
        const ai = ais.find((x) => x.name === a.name);
        if (ai) names.push(`${p.name}'s ${a.name}`);
        return ai ? [{ who: p, ...(ai.id === CODING ? { agent: true as const } : ai.id.startsWith(PROGRAM) ? { agent: true as const, program: ai } : { ai }), as: ALL_AGENTS }] : [];
      });
    });
    if (out.length > MOST.calls) throw new Error(`${ALL_AGENTS} would call ${out.length} here, and a message may call ${MOST.calls} people and agents: write the names of those you mean`);
    if (!out.length) throw new Error(`There is no agent here that you may call, so ${ALL_AGENTS} would reach nobody`);
    const more = names.filter((n) => !said.includes(n));
    if (more.length) throw new Error(`${ALL_AGENTS} would call more than your box named: ${more.join(", ")} too. Send it again if that is right`);
    return out;
  }
  /** Who is called with a message, or asked whether their agent may answer it: for their notifications. */
  private tellCalled(r: Room, m: KeptMessage, by: string, from: Whom): void {
    const told = new Set<string>();
    if (m.everyone) {
      for (const p of this.callable(r, from)) {
        if (sameWhom(p, from) || this.shut(p, m)) continue;
        told.add(`false ${whomKey(p)}`);
        this.host.called?.(p, by, r.meta.id, false, from);
      }
    }
    for (const c of m.calls ?? []) {
      const agent = !!(c.agent || c.ai), key = `${agent} ${whomKey(c)}`;
      if ((agent && c.state !== "waiting") || told.has(key) || this.shut(c, m)) continue;
      told.add(key);
      this.host.called?.(c, by, r.meta.id, agent, from);
    }
  }
  /** The AIs hear what a person, a program or somebody on Discord wrote. */
  private hear(r: Room, m: KeptMessage): void {
    this.withAis(() => { for (const f of this.heard) f(r.meta.id, this.said(m)); }, undefined);
  }
  /** This person's AIs, their coding agent always among them. */
  private aisOf(p: Whom, connection?: string): { main?: string; ais: { id: string; name: string }[] } {
    const x = this.host.ais?.named(p, connection) ?? { ais: [] }, ais = x.ais.some((a) => a.id === CODING) ? x.ais : [...x.ais, { id: CODING, name: "coding agent" }], programs = this.programsOf(p);
    if (!programs.length) return { ...x, ais };
    // Where an AI on their own computer and a program have one name, the program has it here and the AI is "Codex 2".
    const has = new Set(programs.map((a) => a.name.toLowerCase())), gives = (a: { id: string; name: string }) => a.id.startsWith("connect:") && has.has(a.name.toLowerCase());
    return { ...x, ais: aiNames([...ais.filter((a) => !gives(a)), ...programs, ...ais.filter(gives)]) };
  }
  /** A person's programs by the names an @ has for them here, for whoever gives one of them something else to do. */
  programNames(p: Whom): { id: string; name: string }[] {
    return this.aisOf(p).ais.filter((a) => a.id.startsWith(PROGRAM));
  }
  /** A person's programs, one for each key, and those without one that were connected since this server started. */
  private programsOf(p: Whom): { id: string; name: string }[] {
    for (const x of this.host.connected()) if (sameWhom(x, p)) this.met(x);
    return [...(this.host.programs?.(p) ?? []), ...[...(this.keyless.get(whomKey(p)) ?? [])].map(([id, name]) => ({ id, name }))];
  }
  /** The same for their own chat (Q0490): `listens`: one that hears a call at once. */
  programsNow(p: Whom): { id: string; name: string; listens: boolean }[] {
    const open = [...this.watches.open(), ...[...this.waiters.values()].map((x) => x.who)];
    return this.programsOf(p).map((x) => ({ ...x, listens: open.some((w) => sameWhom(w, p) && w.programId === x.id) }));
  }
  private met(w: Whom & { program?: string; programId?: string }): void {
    if (w.program === undefined || w.programId === undefined) return;
    if (!w.programId.startsWith(KEYLESS)) return void this.wereHere.add(w.programId);
    const had = this.keyless.get(whomKey(w)) ?? new Map<string, string>();
    if (had.size < MOST.calls || had.has(w.programId)) this.keyless.set(whomKey(w), had.set(w.programId, w.program));
  }
  /**
   * Whom the words call, in their order: agents as `agentsNamed` has it everywhere, and between those `@Name`, the longest name that fits.
   * `w`: whose words, so whose "my" is. `connection`: the page they come from.
   */
  private named(text: string, people: readonly Whom[], w: Whom | undefined, connection?: string): Named[] {
    const have = new Map(people.map((p) => [whomKey(p), this.aisOf(p)])), mine = w && this.aisOf(w, connection);
    const agents = agentsNamed(text, people.map((who) => ({ who, name: who.name, ais: have.get(whomKey(who))!.ais })), mine ? { ais: mine.ais } : {});
    const out: (Named & { at: number })[] = agents.flatMap(({ who, ai, at, end }) => {
      const p = who ?? w, all = !p ? undefined : w && sameWhom(p, w) ? mine : have.get(whomKey(p));
      if (!p || !all) return [];
      const id = ai?.id ?? all.main ?? CODING, name = all.ais.find((a) => a.id === id)?.name ?? "agent", as = text.slice(at, end);
      return [{ who: p, ...(id === CODING ? { agent: true as const } : id.startsWith(PROGRAM) ? { agent: true as const, program: { id, name } } : { ai: { id, name } }), as, at }];
    });
    const longest = [...people].sort((a, b) => b.name.length - a.name.length);
    for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
      if (agents.some((a) => a.at === i) || (i > 0 && /[\p{L}\p{N}_.]/u.test(text[i - 1]!))) continue; // or an e-mail address
      // As it is drawn: several spaces and a line's end look like one space.
      const rest = text.slice(i + 1, i + 300).replace(/\s+/g, " "), low = rest.toLowerCase();
      const p = longest.find((x) => low.startsWith(x.name.toLowerCase()) && !/^(?![\u02b9\u02bc])[\p{L}\p{N}]/u.test(rest.slice(x.name.length)));
      if (p) out.push({ who: p, as: `@${p.name}`, at: i });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /** Those of a person's agents that these keys name (`agentKey`): the primary one has a key of its own, whichever it is now. */
  private byKeys(p: Whom, keys: readonly string[]): Named[] {
    const all = this.aisOf(p), main = all.main ?? CODING;
    return [...(keys.includes(agentKey(whomKey(p))) ? [main] : []), ...all.ais.map((a) => a.id).filter((id) => id !== main && keys.includes(agentKey(whomKey(p), id)))].map((id) => {
      const ai = { id, name: all.ais.find((a) => a.id === id)?.name ?? "agent" };
      return { who: p, ...(id === CODING ? { agent: true as const } : id.startsWith(PROGRAM) ? { agent: true as const, program: ai } : { ai }), as: agentCall(p, id === main ? undefined : ai) };
    });
  }
  /**
   * A person's agents that somebody on Discord may call by a role there (Q0460). A program that isn't the primary one is left out: its name is
   * the name of a key, and a role shows it to a whole Discord server.
   */
  private openThere(p: Whom): { key: string; name: string; person: string; ai?: string }[] {
    const all = this.aisOf(p), main = all.main ?? CODING;
    return all.ais.filter((a) => {
      if (a.id === CODING || a.id.startsWith(PROGRAM)) return (a.id === main || a.id === CODING) && this.door(p, undefined, false, undefined, a.id === CODING ? undefined : a.id) !== "off";
      // Its name stands on Discord then: not before its person opened these AIs to somebody, which no update does.
      const now = this.host.ais?.of(p, a.id);
      return !!now && now.not === undefined && this.saidOpen(p, "discord") && this.aiDoor(p, a.id, undefined, false) !== "off";
    }).map((a) => (a.id === main ? { key: agentKey(whomKey(p)), name: agentCall(p).slice(1), person: p.name } : { key: agentKey(whomKey(p), a.id), name: agentCall(p, a).slice(1), person: p.name, ai: a.name }));
  }
  /** What a person's own setting says when these words call their agent. `w`: whose words, of the people here; `there`: their account on Discord. */
  /** `program`: an agent of theirs calls. `one`: the program that is called; none: whichever of `p`'s looks first, so what holds for all of them. */
  private door(p: Whom, w: Whom | undefined, program: boolean, there?: string, one?: string): RoomCallState {
    return stateOf(least((one !== undefined ? [one] : [CODING, ...this.programsOf(p).map((a) => a.id)]).map((id) => this.may(p, w, program, id, there))));
  }
  private access = (p: Whom): AgentAccess => accessOf(this.people().get(p));
  /** This person said themselves who may call their AIs with a key there, in the settings of before or with the card. */
  private saidOpen(p: Whom, row: "here" | "discord"): boolean {
    const s = this.people().get(p);
    return s.access ? !!s.accessSaid?.includes(row) : !!s.chatAis;
  }
  /** The one place that asks a person's rules (Q0572), and what goes before them: the person themself, and whom they blocked. */
  private may(p: Whom, w: Whom | undefined, program: boolean, id: string, there?: string): MayCall {
    const own = !!w && sameWhom(p, w);
    if (own && !program) return "yes";
    // As if nobody might: that they are blocked isn't said (Q0420).
    if (!own && this.host.blocked(p, { person: w?.person, discord: there })) return "off";
    // Whoever linked their account on Discord is that person, here as there.
    const c: AccessCaller = { who: w ?? (there === undefined ? undefined : { name: "", person: discordPerson(there) }), agents: program, own };
    const a = this.access(p), here = mayCall(w ? a.here : a.discord, c, id);
    // Their account there may stand in Discord's row by itself: what that says less holds too.
    const account = w && there !== undefined && this.people().get(p).access && a.discord.is === "rules" ? a.discord.rules.filter((r) => "who" in r.who && r.who.who.person === discordPerson(there)) : [];
    return account.length ? least([here, mayCall({ ...a.discord, rules: account, rest: here === "design" ? "yes" : here }, { who: { name: "", person: discordPerson(there!) }, agents: false, own: false }, id)]) : here;
  }
  /** Without `w`: by somebody on Discord who is nobody here. They call agents alone, and only those that are open to them; else their words stay words. */
  private callsIn(text: string, room: Room, w: RoomsWho | undefined, there?: string, connection?: string, keys: readonly string[] = [], said: readonly string[] = [], not: string[] = []): Calls {
    const out: Calls = [], people = this.callable(room, w), program = w?.program !== undefined;
    // What is quoted, or stands as code, has called its AI already where it was written; it doesn't spend somebody's key again.
    // An agent's role on Discord (Q0460) is another way to write its name, and lets nobody do more. The bridge takes only a real one, so it is nobody's quote.
    const roles = keys.length ? people.flatMap((p) => this.byKeys(p, keys)) : [];
    // Only a person in Qixi, whose connection it is: an agent may not, and from Discord it is words.
    const every = w && !program && there === undefined && connection !== undefined && saysAll(text).some((x) => x.all === ALL_AGENTS) ? this.everyAgent(room, people, w, connection, said) : [];
    const spoken = this.named(ownWords(text), people, w, connection), said_ = new Set(spoken.map((x) => x.as));
    const typed = new Set([...spoken, ...roles, ...every].flatMap((x) => (x.ai ? [memberOf(x.who, x.ai).id] : [])));
    for (const { who: p, agent, program: one, ai, as } of [...this.named(text, people, w, connection), ...roles, ...every]) {
      const base = { name: p.name, ...(p.person !== undefined ? { person: p.person } : {}) }, m = ai && memberOf(p, ai);
      if (m && !typed.has(m.id)) continue;
      const state = m ? this.aiDoor(p, m.ai, w, program, there) : agent ? this.door(p, w, program, there, one?.id) : undefined;
      if (!w && (state === undefined || state === "off")) continue;
      const had = out.find((c) => (m ? c.ai?.id === m.id : !c.ai && sameWhom(c, p) && !!c.agent === !!agent && c.program?.id === one?.id));
      if (had) {
        if (had.as && !had.as.includes(as)) had.as.push(as);
        continue;
      }
      // Nobody calls themselves.
      if (!m && w && sameWhom(p, w) && !agent && !program) continue;
      if (w && program && sameWhom(p, w) && (agent || m)) {
        if (!said_.has(as)) continue; // Quoted from the call it answers, say: that would go round.
        const no = this.notAmong(w, as, m ? m.ai : one?.id);
        if (no !== undefined) not.push(no);
        if (no !== undefined && !m) continue;
      }
      if (w && m && atHome(m.ai) && state === "yes" && connection !== undefined && this.host.isNew?.(connection)) throw new Error(NEW_BROWSER);
      // Never one that is left out: it would be read without its person's yes.
      if (out.length >= MOST.calls) throw new Error(`A message may call ${MOST.calls} people and agents: write more than one`);
      out.push({ ...base, ...(agent ? { agent: true as const } : {}), ...(one ? { program: one } : {}), ...(m ? { ai: { id: m.id, ai: m.ai, name: m.name } } : {}), ...(state ? { state, as: [as] } : {}) });
    }
    return out;
  }
  /** Why this agent doesn't call that one of its own person's, for it to say so; undefined: it does. `id`: none, whichever "agent" is. */
  private notAmong(w: RoomsWho, as: string, id: string | undefined): string | undefined {
    if (id !== undefined && id === w.programId) return `${as} is you`;
    if (id !== undefined && byServer(id)) return `${as} is an AI of this server, which only a person can call`;
    if (id === undefined ? !this.among(w) : this.may(w, w, true, id) === "off") return `${as} isn't called: ${w.name} hasn't let their agents call each other. They can, in Your account, under Your agents`;
    return id === undefined ? `${as} calls nobody, since you are one of ${w.name}'s agents yourself: call another one by its name` : undefined;
  }
  /**
   * The brake on agents that keep each other going, over all rooms here, so a new thread doesn't start it again. A call
   * that a person said yes to doesn't count, and a person's own message lets their agent go on.
   */
  private brake(w: RoomsWho, calls: NonNullable<KeptMessage["calls"]>): void {
    if (w.program === undefined) return;
    const among = this.among(w), own_ = (c: Calls[number], p: Whom) => sameWhom(c, p) && (!!c.agent || (among && !!c.ai && c.state !== "off"));
    const mates = calls.filter((c) => own_(c, w)).length, to = calls.filter((c) => c.agent && !sameWhom(c, w)), ais = calls.filter((c) => c.ai && c.state !== "off" && !own_(c, w));
    if (!(to.length + ais.length + mates)) return;
    const all = this.all().flatMap((r) => r.messages()), wrote = (p: Whom) => lastWrote(all, p);
    const own = wrote(w), after = (since: string, from: Whom, to?: Whom) => all.filter((m) => m.program !== undefined && m.at > since && sameWhom(writer(m), from))
      .reduce((n, m) => n + (m.calls ?? []).filter((c) => c.by === undefined && (c.agent ? !sameWhom(c, from) && (!to || sameWhom(c, to)) : !!c.ai && c.state !== "off" && !to && !own_(c, from))).length, 0);
    // All of theirs together, so no way round through a third one starts it anew. Nothing is awaited between this and writing it down: two answers at the same time are one after the other here.
    if (mates) {
      const n = this.ownCalls(w);
      if (n + mates > MOST.ownAgentCalls) throw new Error(`${w.name}'s agents have called each other ${n} times since ${w.name} last wrote in a room, and ${MOST.ownAgentCalls} is the most. Write without calling one, or wait until ${w.name} has written in a room`);
    }
    for (const c of to) {
      const theirs = wrote(c), since = own > theirs ? own : theirs;
      if (after(since, w, c) + after(since, c, w) >= MOST.agentRounds)
        throw new Error(`You and ${c.name}'s agent have called each other ${MOST.agentRounds} times since ${w.name} or ${c.name} last wrote in a room. Write without calling it, or wait until one of them has written`);
    }
    if (after(own, w) + to.length + ais.length > MOST.agentCalls) throw new Error(`An agent may call others ${MOST.agentCalls} times before its own person writes in a room again. Write without calling an agent, or ask ${w.name}`);
  }

  /** The calls among these that its agent was given now: no other answer needs to speak of them (`rooms.hint`). */
  private told(w: RoomsWho, ids: readonly string[]): void {
    const had = this.people().get(w).told ?? [], more = ids.filter((i) => !had.includes(i));
    if (w.program !== undefined && more.length) this.people().set(w, (p) => void (p.told = [...had, ...more].slice(-TOLD)));
  }
  private newsFor(w: RoomsWho): RoomsNews {
    const out: RoomsNews = { calls: [], waiting: [], rooms: [] }, mate = this.door(w, w, true, undefined, w.programId);
    for (const r of this.all()) {
      const all = r.messages(), sum = this.summary(r, w), title = sum.title;
      let colours: Map<string, number> | undefined, kept: ReadonlySet<string> | undefined, old: ReadonlySet<string> | undefined;
      // Answered once the agent wrote in the room after the call, or after the yes to it: the one that was named, else any of theirs.
      const own = all.filter((m) => sameWhom(writer(m), w) && m.program !== undefined), lastOwn = (c: Calls[number]) => own.findLast((m) => !c.program || m.programId === c.program.id)?.at ?? "";
      for (const m of all) {
        const its = (m.calls ?? []).filter((x) => sameWhom(x, w) && meant(x, w)), c = its.find((x) => x.program) ?? its[0];
        if (!c || c.follow || m.removed || this.shut(w, m)) continue;
        // By another agent of theirs: only while they let it, or said yes to this very call, and never its own words.
        if (c.agent && m.program !== undefined && sameWhom(author(m), w) && (itself(m, w) || mate === "off" || (mate === "waiting" && c.state === "yes" && c.by === undefined))) continue;
        if (c.state === "yes" && lastOwn(c) < (c.at && c.at > m.at ? c.at : m.at)) out.calls.push({ room: r.meta.id, title, message: this.shown(r, m, w, (colours ??= this.colours(r)), [], (kept ??= this.withheld(r, w)), (old ??= this.older(r, w))) });
        else if (c.state === "waiting") out.waiting.push({ room: r.meta.id, title, by: m.ai ? m.by : m.program !== undefined ? `${m.by}'s agent` : m.discord && !m.discord.is ? `${m.by} on Discord` : m.discord?.is?.name ?? m.by, at: m.at });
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
  private runs(p: Whom, on = this.host.connected(), one?: string): { program?: string; now: boolean } {
    const its = (x: Whom & { program?: string; programId?: string }) => sameWhom(x, p) && x.program !== undefined && (one === undefined || x.programId === one);
    const agent = on.filter(its).sort((a, b) => b.called - a.called)[0], program = agent?.program ?? (one === undefined ? this.agents.get(whomKey(p)) : undefined);
    const waits = [...this.waiters.values()].some((x) => its(x.who)) || this.watches.open().some(its);
    return { ...(program !== undefined ? { program } : {}), now: waits || (!!agent && Date.now() - agent.called < RUNNING_MS) };
  }
  /** Who typed a person's code on Discord, until that person says whether it is them. */
  private asks = new Map<string, { id: string; name: string; until: number }>();
  private asking(w: Whom): { id: string; name: string } | undefined {
    const x = this.asks.get(whomKey(w));
    return x && x.until > Date.now() ? x : undefined;
  }
  private doorOf(w: RoomsWho): RoomsMethods["rooms.mine"]["result"] {
    const p = this.people().get(w), show = (x: Whom): DoorPerson => ({ name: x.name, key: keyFor(w, x), ...(x.person?.startsWith(discordPerson("")) ? { discord: x.person.slice(discordPerson("").length) } : {}) });
    const base = { whenCalled: p.whenCalled ?? ("ask" satisfies WhenCalled), fromDiscord: p.fromDiscord ?? ("off" satisfies WhenCalled) }, access = this.access(w);
    // Whom its person lets in is for the person to know.
    if (w.program !== undefined) return { ...base, allow: [], others: [] };
    const allow = p.allow ?? [], others = this.others(w).filter((x) => p.access || !allow.some((y) => sameWhom(x, y)));
    const ais = this.aisOf(w).ais.filter((a) => a.id !== CODING && !atHome(a.id) && this.host.ais?.of(w, a.id)?.not === undefined && this.host.ais?.of(w, a.id)).map((a) => a.name);
    const agents = this.agentsOf(w), isHere = (x: Whom) => !this.host.people() || !!x.person?.startsWith(THERE) || this.host.people()!.some((y) => sameWhom(x, y));
    const row = (r: CallRow): ShownCallRow => ({ ...r, rules: r.rules.map((x) => ({ ...x, who: "who" in x.who ? { kind: x.who.kind, who: show(x.who.who) } : x.who, ...(("who" in x.who && !isHere(x.who.who)) || (typeof x.which === "object" && !agents.some((a) => a.id === (x.which as { one: string }).one)) ? { gone: true as const } : {}) })) });
    return { ...base, access: { here: row(access.here), discord: row(access.discord), tools: access.tools }, version: versionOf(access), agents, ...(TOOL_PLACES.length ? { toolPlaces: [...TOOL_PLACES] } : {}), ...(p.chatAis ? { chatAis: true as const } : {}), ...(p.agentsCall ? { agentsCall: true as const } : {}), ...(ais.length ? { ais } : {}), allow: allow.map(show), others: others.map(show), ...(this.host.discord?.().on || p.discord ? { discord: { can: !!this.host.people(), ...(p.discord ? { as: p.discord.name } : {}), ...(this.asking(w) ? { asks: this.asking(w)!.name } : {}) } } : {}) };
  }
  /** Their agents that a rule can name. */
  private agentsOf(w: Whom): DoorAgent[] {
    return this.aisOf(w).ais.filter((a) => a.id !== CODING).map(({ id, name }) => ({ id, name, is: id.startsWith(PROGRAM) ? "program" : atHome(id) ? "connect" : byServer(id) ? "server" : "key" }));
  }
  /** Rules as the page sends them: every person is one that could be picked, or stood there already, and nothing else of it is taken. */
  private accessFrom(w: RoomsWho, x: AccessChange): AgentAccess {
    // Nobody is to believe in a No that nothing holds.
    if (x.tools !== undefined && Object.keys(x.tools).some((p) => !TOOL_PLACES.includes(p as ToolPlace))) throw new Error("This Qixi can't hold agents to that yet, so it isn't kept");
    const bad = (): never => { throw new Error("Qixi can't read these rules: load the page again"); }, was = this.access(w), list = (v: unknown) => (!Array.isArray(v) ? bad() : v.length > MOST.allowed ? (() => { throw new Error(`There are ${v.length} rules, and ${MOST.allowed} is the most there may be`); })() : v as Record<string, unknown>[]);
    const may = (v: unknown): MayAll => (["off", "ask", "yes"].includes(v as string) ? (v as MayAll) : bad()), yes = (v: unknown): boolean => (typeof v === "boolean" ? v : bad());
    const one = (v: unknown): { one: string } => (typeof v === "string" && /^[\w:.-]{1,200}$/.test(v) ? { one: v } : bad());
    const row = (r: ShownCallRow, there: boolean): CallRow => {
      const had = (there ? was.discord : was.here).rules.flatMap((y) => ("who" in y.who ? [y.who.who] : [])), from = [...had, ...this.others(w)].filter((y) => !!y.person?.startsWith(THERE) === there);
      const who = (v: { kind?: unknown; who?: unknown } | undefined): CallRow["rules"][number]["who"] => {
        const kinds = there ? ["person", "people"] : ["person", "personsAgents", "myAgents", "people", "agents"], kind = v?.kind as "person";
        if (!kinds.includes(kind)) bad();
        if (kind !== "person" && (kind as string) !== "personsAgents") return { kind } as { kind: "people" };
        const p = this.pick(v!.who, from, w);
        return { kind, who: { name: p.name, ...(p.person !== undefined ? { person: p.person } : {}) } satisfies AccessWhom };
      };
      return plain({ is: (r?.is as unknown) === "rules" ? "rules" : may(r?.is), rest: may(r?.rest), rules: list(r?.rules).map((y) => {
        const about = who(y["who"] as never);
        if (y["may"] === "design" && !mayDesignFor(about)) throw new Error("Change designs is for somebody you name, or for your own agents, and not for all at once");
        return { who: about, which: y["which"] === "any" || y["which"] === "keys" ? y["which"] : one((y["which"] as { one?: unknown } | undefined)?.one), may: y["may"] === "design" ? "design" as const : may(y["may"]) };
      }) });
    };
    const tool = (t: ToolRow): ToolRow => ({ is: ["no", "yes", "rules"].includes(t?.is) ? t.is : bad(), rest: yes(t?.rest), rules: list(t?.rules).map((y) => ({ ...one(y["one"]), may: yes(y["may"]) })) });
    const tools = { ...was.tools };
    for (const k of ["me", "here", "discord"] as const satisfies ToolPlace[]) if (x.tools?.[k] !== undefined) tools[k] = tool(x.tools[k]);
    return { here: x.here === undefined ? was.here : row(x.here, false), discord: x.discord === undefined ? was.discord : row(x.discord, true), tools };
  }
  /** Whom a rule can name: people here, and who wrote from Discord, with the newest name of each. */
  private others(w: Whom): Whom[] {
    const out: Whom[] = [], add = (x: Whom) => void (sameWhom(x, w) || out.some((y) => sameWhom(x, y)) || out.push(x));
    for (const x of this.host.people() ?? []) add(x);
    // Accounts there, also of people here and one's own: what may change designs from there is a rule about the account.
    for (const r of this.all()) for (const m of [...r.messages()].reverse()) if (m.discord && !m.note && out.length < 200) add({ name: m.by, person: m.person! });
    return out;
  }
  /** One of `others`, or of the list, as it is kept: never a name that somebody made up. By their key; by name alone only where that is one person's. */
  private pick(x: unknown, from: readonly Whom[], w: Whom): Whom {
    const { name, discord, key } = (x ?? {}) as { name?: unknown; discord?: unknown; key?: unknown };
    const got = from.filter((y) => (key !== undefined ? keyFor(w, y) === key : discord !== undefined ? y.person === discordPerson(String(discord)) : y.name === name && !y.person?.startsWith(discordPerson("")))).filter((y, i, all) => all.findIndex((z) => sameWhom(y, z)) === i);
    if (!got.length) throw new Error("There is nobody of that name to choose here");
    if (got.length > 1) throw new Error("Two had that name here, one after the other: load the page again and choose once more");
    return got[0]!;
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
    this.wake();
  }
  /** Something may be there for an agent that waits or listens. */
  wake(): void {
    for (const [c, w] of [...this.waiters]) {
      const now = this.host.who(c);
      if (!now) this.gone(c);
      else if (this.something(now, w.room, w.since)) w.end();
    }
    this.watches.look();
  }
  private something(w: RoomsWho, room: string | undefined, since: number): boolean {
    if (this.newsFor(w).calls.length || this.host.own?.(w).length) return true;
    const r = room === undefined ? undefined : this.all().find((x) => x.meta.id === room);
    return !!r?.messages().some((m) => Date.parse(m.at) >= since && !m.discord && !this.shut(w, m) && !(sameWhom(writer(m), w) && (w.program === undefined ? m.program === undefined : itself(m, w))));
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
  /** Somebody's AIs changed: what one of them writes just now may be theirs no more. */
  aisChanged(): void {
    this.withAis((a) => a.peopleChanged(), undefined);
  }
  /** Their account is deleted (Q0400). */
  forget(w: Whom): void {
    this.withAis((a) => a.forget(whoOf(w)), undefined);
  }
  /** A connection closed. */
  gone(connection: string): void {
    this.waiters.get(connection)?.end();
  }
  /** `why`: the add-on was turned off, or this Qixi stops. */
  close(why: "off" | "away" = "off"): void {
    this.watches.close(why);
    this.withAis((a) => a.close(), undefined);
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
      for (const x of new Map(gone.filter((x) => !x.discord && !x.ai).map((x) => [`${x.program !== undefined} ${whomKey(writer(x))}`, x])).values()) this.tellsRoom(r, writer(x), x.program !== undefined);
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
        r.linked(by, actor);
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
          messages.push({ id: m.id, at: m.at, by: m.ai ? `${m.by.slice(0, 70)} (AI)` : m.by, ...(m.program !== undefined && !m.ai ? { program: m.program } : {}), text: m.text, ...(m.files?.length ? { files: m.files.map((f) => ({ id: f.id, name: f.name, size: f.size })) } : {}) });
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
            calls = this.callsIn(own, r, is, x.user, undefined, x.calls);
            // A person here who hasn't said OK to that agent yet can't be asked on Discord: they are told where.
            const no = is ? this.unasked(is, calls) : [];
            if (no.length) {
              if (later.length < 200) later.push({ id: x.id, name: is!.name, is: "ok" });
              calls = calls.filter((c) => !no.some((a) => a.id === this.callGoesTo(c, is!)?.id));
            }
            if (is && calls.length) this.mayNow(is);
            // Those on somebody's list don't share what strangers may do together.
            else if (calls.length && !this.mayCallFromThere(x.user, calls.some((c) => this.access(c).discord.rules.some((y) => "who" in y.who && (y.may === "yes" || y.may === "design") && y.who.who.person === discordPerson(x.user))))) calls = [];
          } catch {
            calls = []; // too many at once: it stays what it says, and calls nobody
          }
          const m: KeptMessage = {
            id: randomUUID(), at: r.nextAt(), by: line(x.name, 80) || "Somebody", person: discordPerson(x.user), actor: { kind: "human", id: discordPerson(x.user) }, text, ...(files.length ? { files } : {}),
            discord: { id: x.id, at: (Number.isNaN(at.getTime()) ? new Date() : at).toISOString(), ...(x.edited ? { edited: x.edited } : {}), ...(ids.length ? { files: ids } : {}), ...(quote ? { quote } : {}), ...(is ? { is: { name: is.name, ...(is.person !== undefined ? { person: is.person } : {}) } } : {}) },
            ...(calls.length ? { calls } : {}),
          };
          if (calls.some((c) => c.ai)) r.withAi();
          add(r, m, bytes);
          this.tellCalled(r, m, is?.name ?? `${by} on Discord`, is ?? { name: by, person: discordPerson(x.user) });
          this.hear(r, m);
          for (const c of calls) if (later.length < 200 && (c.state === "waiting" || (c.agent && c.state === "yes" && !this.runs(c, undefined, c.program?.id).now))) later.push({ id: x.id, name: c.name, is: c.state === "waiting" ? "asked" : "later" });
        }
        this.changed(id);
        return later;
      },
      // Open to whoever is there, or after a yes. Single people on a list write its name: a role would show it to all.
      open: async ({ room: id }) => this.callable(must(id), undefined).flatMap((p) => this.openThere(p)).slice(0, 200),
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
        if (now !== m.text || (files && files.length !== here.length)) r.decide(m.id, (c) => (!!c.agent || !!c.design) && c.state === "yes" && c.by !== undefined, { state: "waiting", by: "Qixi", at: new Date().toISOString() });
        r.reword(m.id, now, edited, files?.map((f) => f.id));
        if (now !== m.text) this.withAis((a) => a.taken(id, m.id, "The message was changed meanwhile. Call it again"), undefined);
        this.changed(id);
      },
      remove: async ({ room: id, ids }) => {
        const r = must(id), all = r.messages().filter((m) => m.discord && !m.note && !m.removed && ids.includes(m.discord.id));
        for (const m of all) (r.remove(m.id, m.by), this.withAis((a) => a.taken(id, m.id), undefined));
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
          title: r.meta.title, by: { name: m.ai?.of.name ?? m.by, ...(by !== undefined ? { person: by } : {}) }, ...(m.program !== undefined ? { agent: m.ai ? `${m.by}, ${m.program}` : m.program } : {}), ...(there !== undefined ? { discord: there } : {}), at: m.discord?.at ?? m.at, text: m.text,
          files: (m.files ?? []).map(({ id, name, size, kind }) => ({ id, name, size, kind })),
        };
      },
      takeBack: async ({ room: id, message, by }) => {
        const r = room(id), m = r?.messages().find((x) => x.id === message);
        if (!r || !m || m.removed) return false;
        r.remove(m.id, by);
        this.withAis((a) => a.taken(id, m.id), undefined);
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
          rooms: rooms.map((r) => this.summary(r, w)), mayStart: w.level !== "viewer" && !!this.threadFolder(), whenCalled: this.people().get(w).whenCalled ?? "ask", here: this.access(w).here.is,
          ...(this.watches.open().some((x) => sameWhom(x, w)) ? { listening: true as const } : {}),
          quiet: (people?.length ?? 1) <= 1 && !this.host.discord?.().on && rooms.every((r) => r.meta.id === GENERAL_ROOM && !r.messages().length),
        };
      },
      "rooms.read": ({ room, before, limit, seen }, c) => {
        const w = this.who(c), { room: r, general } = this.find(room), all = r.messages(), colours = this.colours(r);
        const at = before === undefined ? -1 : all.findIndex((m) => m.id === before), to = at < 0 ? all.length : at;
        const from = Math.max(0, to - Math.min(200, Math.max(1, Math.floor(Number(limit) || 50))));
        const turns = this.withAis((a) => a.turns(r.meta.id), []), paused = this.withAis((a) => a.paused(r.meta.id)?.by, undefined);
        const kept = this.withheld(r, w), old = this.older(r, w), messages = all.slice(from, to).map((m) => this.shown(r, m, w, colours, turns, kept, old));
        if (seen === true && before === undefined) this.seen(r, w);
        const given = w.program === undefined ? [] : messages.filter((m) => m.calls?.some((x) => x.agent && x.you && x.state === "yes")).map((m) => told(m, w));
        this.told(w, given);
        this.knew(w, given);
        return { room: this.summary(r, w, general), messages, more: from > 0, ...(paused !== undefined ? { paused } : {}) };
      },
      "rooms.write": ({ room, text, files, helpers, all }, c) => {
        const w = this.who(c), { room: r, general, folder } = this.find(room);
        if (!general) edits(w);
        const words = typeof text === "string" ? text.normalize("NFC").replace(/\r\n?/g, "\n").replace(ODD, "").trim() : "";
        if (words.length > MOST.text) throw new Error(`That is ${words.length} characters, and a message may have ${MOST.text}: put it into a file and say in a sentence what it is`);
        if (Array.isArray(files) && files.length && w.level === "viewer") throw new Error("You have the permission Viewer here: you can write, but not add files");
        const did = w.program !== undefined && Array.isArray(helpers) ? helpers.slice(0, MOST.helpers).map((h) => line(h, 200)).filter(Boolean) : [];
        if (!this.host.accepted(w)) throw needsRules();
        const every = saysAll(words);
        if (every.length && w.program !== undefined) throw new Error(`${every[0]!.all} is for a person to write. Write the message without it, and call by name whom you need`);
        const everyone = every.some((x) => x.all === EVERYONE);
        if (everyone) edits(w);
        const uncalled: string[] = [], calls = this.callsIn(words, r, w, undefined, w.program === undefined ? c.id : undefined, [], Array.isArray(all) ? all : [], uncalled), no = this.unasked(w, calls);
        // Nothing is written before the OK: the page asks and sends the same words again.
        if (no.length && w.program !== undefined) throw (this.host.wants?.(w, no), needsAgentOk(no));
        if (no.length) throw needsAiOk(no[0]!);
        // It would start on that computer with its person's rights, at the word of whoever sits here.
        if (this.host.isNew?.(c.id) && calls.some((x) => x.agent && sameWhom(x, w))) throw new Error(notConfirmed(w.program !== undefined));
        this.brake(w, calls);
        // General drops one's oldest words; many threads would each keep a share.
        const bytes = w.program === undefined ? MOST.personBytes : MOST.agentBytes;
        if (!general && folder.bytes(w, w.program !== undefined).words > bytes) throw new Error(`${w.program === undefined ? "Your" : "An agent's"} words in the threads here have reached ${roomFileSize(bytes)}, the most there may be: ${w.program === undefined ? "take back messages or delete threads that nobody needs" : "its person can delete threads that nobody needs"}`);
        if (!words && !(Array.isArray(files) && files.length)) throw new Error("There is nothing to send");
        this.mayNow(w);
        // Whether it calls anybody or not: others read whose words these may be.
        const asked = w.program !== undefined ? this.askedBy(w) : [], fresh = !!this.host.isNew?.(c.id);
        const f = this.takeFiles(files, w, folder);
        const m: KeptMessage = {
          id: randomUUID(), at: r.nextAt(), by: w.name, ...(w.person !== undefined ? { person: w.person } : {}), ...(w.program !== undefined ? { program: w.program } : {}), ...(w.programId !== undefined ? { programId: w.programId } : {}), actor: c.actor, text: words,
          ...(f.files.length ? { files: f.files } : {}), ...(did.length ? { helpers: did } : {}), ...(calls.length ? { calls } : {}), ...(everyone ? { everyone: true as const } : {}), ...(fresh ? { fresh: true as const } : {}), ...(asked.length ? { asked } : {}),
        };
        if (calls.some((c) => c.ai)) r.withAi();
        if (this.host.isNew?.(c.id)) this.wroteFrom(w, c.id);
        const gone = r.add(m, f.bytes), agent = w.program !== undefined;
        this.wroteFrom(w, c.id);
        // Told before it happens where one's own writing leads there; else as it happens.
        for (const x of new Map(gone.filter((x) => !x.discord && !x.ai).map((x) => [`${x.program !== undefined} ${whomKey(writer(x))}`, x])).values()) this.tellsRoom(r, writer(x), x.program !== undefined);
        if (r.bytes(w, agent).words > 0.8 * (agent ? MOST.agentShareBytes : MOST.shareBytes)) this.tellsRoom(r, w, agent);
        // Whoever writes has seen what is above.
        if (w.program === undefined) this.seen(r, w);
        this.changed(r.meta.id);
        this.toDiscord(r.meta.id);
        this.tellCalled(r, m, w.program === undefined ? w.name : `${w.name}'s agent`, w);
        this.hear(r, m);
        return { ...this.shown(r, m, w, this.colours(r), this.withAis((a) => a.turns(r.meta.id), [])), ...(uncalled.length ? { uncalled: [...new Set(uncalled)] } : {}) };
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
        // Its title is words that agents read.
        if (this.host.isNew?.(c.id)) this.wroteFrom(w, c.id);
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
          if (to.title && this.host.isNew?.(c.id)) this.wroteFrom(w, c.id);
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
        if (!m.discord) this.toDiscord(r.meta.id);
        return null;
      },
      "rooms.react": ({ room, message, emoji }, c) => {
        const w = this.who(c), { room: r, general } = this.find(room), m = r.messages().find((x) => x.id === message);
        if (w.program !== undefined) throw new Error("Reacting to a message is for a person to do: write what you think of it");
        if (!general) edits(w);
        // No words, one of six: the rules for writing to others (Q0420) needn't be read for it.
        if (!m || m.removed || m.note) throw new Error("There is no such message");
        if (emoji !== null && !(ROOM_REACTIONS as readonly string[]).includes(emoji)) throw new Error("There is no such reaction");
        this.mayChange(w);
        if (r.react(m.id, { name: w.name, ...(w.person !== undefined ? { person: w.person } : {}) }, emoji ?? undefined)) this.changed(r.meta.id);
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
        void this.host.bridge?.()?.gone({ room: r.meta.id }).catch(() => undefined);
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
        const w = this.who(c), { room: r } = this.find(room), on = this.host.connected(), wrote = new Set(r.messages().map((m) => m.programId));
        return this.callable(r, w).map((p) => this.personHere(r, p, w, c.id, on, wrote));
      },
      "rooms.file": ({ room, file }, c) => {
        const w = this.who(c), { room: r } = this.find(room), m = r.messages().find((x) => x.files?.some((f) => f.id === file)), f = m?.files?.find((x) => x.id === file);
        // The id is one of this room's own, so nothing a caller says becomes a path.
        if (!m || !f || this.withheld(r, w).has(m.id)) throw new Error("There is no such file");
        if (w.program !== undefined && f.kind === "other") throw new Error(`${f.name} is neither a text file nor a picture: its person can download it in Qixi's Chat window`);
        let data: string;
        try {
          data = Buffer.from(r.file_(f.id)).toString("base64");
        } catch {
          throw new Error(`${f.name} isn't there any more`);
        }
        return { ...f, data };
      },
      "rooms.answer": ({ room, message, allow, design, text }, c) => {
        const w = this.who(c), { room: r } = this.find(room), m = r.messages().find((x) => x.id === message), state = allow === true ? "yes" as const : "no" as const;
        if (allow === true && this.host.isNew?.(c.id)) throw new Error(notConfirmed(w.program !== undefined));
        if (w.program !== undefined) throw new Error("Whether an agent answers is for its person to say, in Qixi's Chat window");
        const theirs = (m?.calls ?? []).filter((x) => (x.agent || (x.ai && x.state !== "off")) && sameWhom(x, w));
        if (!m || m.removed || !theirs.length) throw new Error("There is no such call");
        // One answer for all of theirs that it asks about, and for no other: what a rule refused ("off") was never asked, so a yes doesn't open it, nor does a no
        // make it one that a yes could. What an AI has begun is ended with its Stop.
        // A yes is to the words that its person read: on Discord a message can be changed right before the click.
        if (state === "yes" && (text !== undefined || design) && text !== m.text) throw new Error(text === undefined ? "This page is from before this was made new: load it again" : "The message was changed meanwhile. Read it again, then answer");
        if (design && state === "yes") return this.letDesign(r, m, theirs, w);
        const asks = theirs.filter((x) => x.state === "waiting" || (x.state === "no" && state === "yes") || (!!x.agent && x.state === "yes" && state === "no"));
        // A rule made since the question stands over a yes to it.
        const now = state === "no" ? asks : asks.filter((x) => this.stillAsked(m, x));
        // What a rule refuses by now waits no longer, whatever becomes of the rest.
        const over = asks.filter((x) => x.state === "waiting" && !now.includes(x));
        if (over.length) this.mayChange(w);
        for (const x of over) r.decide(m.id, (y) => same(x, y), { state: "off", by: w.name, at: new Date().toISOString(), why: `${x.ai?.name ?? x.program?.name ?? "Your agent"} wasn't called: your rules say No to it by now. They are in Your account, under Your agents` });
        if (over.length) this.changed(r.meta.id);
        if (asks.length && !now.length) throw new Error("Your rules say No to this call by now. They are in Your account, under Your agents");
        if (!now.length) return null;
        if (!over.length) this.mayChange(w);
        const ais = now.flatMap((x) => (x.ai ? [memberOfCall(x)] : []));
        r.decide(m.id, (x) => now.some((y) => same(x, y)), { state, by: w.name, at: new Date().toISOString() });
        this.changed(r.meta.id);
        if (state === "yes" && ais.length) this.withAis((a) => a.allowed(r.meta.id, this.said(m), ais), undefined);
        return null;
      },
      "rooms.mine": ({ whenCalled, knows, fromDiscord, allow, disallow, chatAis, agentsCall, access }, c) => {
        const w = this.who(c);
        if (this.people().get(w).access && [whenCalled, fromDiscord, allow, disallow, chatAis, agentsCall].some((x) => x !== undefined)) throw new Error("This page is from before these settings were made new: load it again");
        if (access !== undefined) {
          if (w.program !== undefined) throw new Error("Who may call a person's agents, and what these may use, is for that person to say, in Qixi");
          const was = this.access(w), fresh = !!this.host.isNew?.(c.id);
          if (access.of !== versionOf(was)) throw new Error(OLD_RULES);
          const now = this.accessFrom(w, access);
          if (fresh && opensMore(was, now)) throw new Error(NEW_BROWSER);
          this.mayChange(w);
          this.people().set(w, (p) => {
            // Another Qixi over the same folder may have written at this moment.
            if (access.of !== versionOf(accessOf(p))) throw new Error(OLD_RULES);
            // From the card, which says that it is about their AIs with a key too. A browser that isn't confirmed shows nobody anything.
            const said = new Set(p.access ? p.accessSaid : p.chatAis ? ["here", "discord"] as const : []);
            if (!fresh) for (const k of ["here", "discord"] as const) if (access[k] !== undefined) said.add(k);
            p.accessSaid = [...said].sort();
            setAccess(p, now);
          });
          this.host.tell(this.host.general ? GENERAL_ROOM : "");
          // An agent that listens may have a call now that it hadn't.
          this.wake();
          void this.host.bridge?.()?.agents({}).catch(() => undefined);
          this.withAis((a) => a.peopleChanged(), undefined);
        }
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
          const more = allow === undefined ? undefined : this.pick(allow, [...(this.host.people() ?? []).filter((x) => !sameWhom(x, w)), ...this.all().flatMap((r) => r.messages()).filter((m) => m.discord && !m.note).reverse().map(writer)], w);
          const less = disallow === undefined ? undefined : this.pick(disallow, had, w);
          if (more && had.length >= MOST.allowed && !had.some((x) => sameWhom(x, more))) throw new Error(`There are ${had.length} on that list, the most there may be`);
          this.mayChange(w);
          this.people().set(w, (p) => {
            if (fromDiscord !== undefined) p.fromDiscord = fromDiscord;
            if (more || less) p.allow = [...(p.allow ?? []).filter((x) => !(more && sameWhom(x, more)) && !(less && sameWhom(x, less))), ...(more ? [{ name: more.name, ...(more.person !== undefined ? { person: more.person } : {}) }] : [])];
          });
          this.host.tell(this.host.general ? GENERAL_ROOM : "");
        }
        if (chatAis !== undefined) {
          if (w.program !== undefined) throw new Error("Who may call an AI is for its person to say, in Qixi");
          if (chatAis === true && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
          if (!!this.people().get(w).chatAis !== (chatAis === true)) {
            this.mayChange(w);
            this.people().set(w, (p) => { if (chatAis === true) p.chatAis = true; else delete p.chatAis; });
            this.host.tell(this.host.general ? GENERAL_ROOM : "");
          }
        }
        if (agentsCall !== undefined) {
          if (w.program !== undefined) throw new Error("Whether a person's agents call each other is for that person to say, in Qixi");
          if (agentsCall === true && this.host.isNew?.(c.id)) throw new Error(NEW_BROWSER);
          if (!!this.people().get(w).agentsCall !== (agentsCall === true)) {
            this.mayChange(w);
            this.people().set(w, (p) => { if (agentsCall === true) p.agentsCall = true; else delete p.agentsCall; });
            this.host.tell(this.host.general ? GENERAL_ROOM : "");
          }
        }
        if (fromDiscord !== undefined || chatAis !== undefined) void this.host.bridge?.()?.agents({}).catch(() => undefined);
        // Whoever may no more has no answer coming either.
        if (whenCalled !== undefined || fromDiscord !== undefined || disallow !== undefined || chatAis !== undefined || agentsCall !== undefined) this.withAis((a) => a.peopleChanged(), undefined);
        return this.doorOf(w);
      },
      "rooms.news": async ({ seconds, room }, c) => {
        const w = this.who(c), ms = Math.min(MOST.waitSeconds, Math.max(0, Number(seconds) || 0)) * 1000, since = Date.now();
        if (room !== undefined) this.find(room);
        if (ms && !this.something(w, undefined, since)) {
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
        if (now.program !== undefined) for (const f of [this.told, this.knew]) f.call(this, now, news.calls.map((x) => told(x.message, now)));
        return news;
      },
      "rooms.watch": (_p, c) => {
        const w = this.who(c);
        if (w.program === undefined) throw new Error("Listening is for a person's agent: a page is told by itself");
        const at = this.host.outside?.(c.id);
        if (!at) throw new Error("Only an agent in a program of its person's own can listen so. The chat in Qixi's window can't: nothing wakes it");
        this.mayChange(w);
        const { token, until } = this.watches.make(c.id, at.who, at.gone);
        return { url: at.url, token, until, ...(at.local ? { local: true as const } : {}) };
      },
      // For the end of another tool's answer: who called, once for each call; never a word of what was written, a
      // thread's title among it. A call whose person hasn't said yes isn't spoken of.
      "rooms.hint": (_p, c) => {
        const w = this.who(c);
        if (w.program === undefined) return { calls: [] };
        const had = this.people().get(w).told ?? [], fresh = this.newsFor(w).calls.filter((x) => !had.includes(told(x.message, w)));
        this.told(w, fresh.map((x) => told(x.message, w)));
        return { calls: fresh.map(({ room, message: m }) => ({ by: m.ai?.of ?? m.is?.name ?? (m.discord ? `${m.by} on Discord` : m.by), ...(m.agent ? { agent: true as const } : {}), ...((m.agent && m.mine) || m.ai?.yours ? { mate: true as const } : {}), ...(room === GENERAL_ROOM ? { general: true as const } : {}) })) };
      },
    };
  }
}
