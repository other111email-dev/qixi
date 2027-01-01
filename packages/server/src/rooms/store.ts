/**
 * Where shared rooms are kept (Q0122). General is the server's, in its own settings folder; threads are the knowledge
 * base's, in its `chat/`, which git leaves alone and no index reads:
 *
 *   <settings>/rooms/people.json              each person's setting and how far they and their agent have read
 *   <settings>/rooms/ais.json                 what became of calls of AIs (Q0220, members-store.ts)
 *   <settings>/rooms/general/                 a room
 *   <knowledge base>/chat/rooms/<id>/         a room
 *     room.json        { schemaVersion, id, title, about?, finished?, history: who made, renamed, finished it }
 *     messages.jsonl   one message a line with its provenance; a line with `set` says yes or no to a call in an earlier one,
 *                      one with `sent` where a message went in Discord (Q0340)
 *     files/<id>       a file's bytes, without its name or ending
 *
 * A message taken back is written over, not marked: its words and files are gone. Files are private to this account.
 *
 * A room has a most for its words, each person a share of it, and their agent another. Over a share its own oldest
 * messages go, with their files; over the room's most, agents' oldest first, then those of whoever has most there. So
 * nobody pushes out others by writing much, and an agent never a person.
 *
 * Two programs over one folder (two Qixis of one account) don't undo each other: every look compares the file with what
 * was read, and every change holds a lock and compares once more.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { type Actor, type AgentAccess, ROOM_LIMITS, type RoomAbout, type RoomCallState, type RoomFile } from "@zhinu/core";
import { oldAccess, samePerson } from "@zhinu/core/agent-access";

export const ROOMS_SCHEMA_VERSION = 1;
/**
 * A room that is or was linked with Discord (Q0340): it has messages by people who are nobody's of this Qixi, which an older
 * Qixi would show as somebody's who left. A room becomes one when it is linked, never back; all others stay as they are, so
 * going back a version loses only what is linked.
 */
export const LINKED_ROOM_VERSION = 2;
/** The one share that everybody from Discord has together in a room. */
const DISCORD_SHARE = "discord";
/** A room from its first answer of an AI on (Q0220), linked or not. A Qixi from before would take those for the words of a program of somebody who left, so it leaves such a room alone. */
export const WITH_AI_VERSION = 3;
/** Threads, in a knowledge base. */
export const THREADS_DIR = "chat/rooms";

/** Somebody, as a record keeps them: by the id the sign-in list gives them (none where nobody signs in). */
export interface Whom { name: string; person?: string }
export interface KeptCall extends Whom {
  agent?: true;
  /** With `agent`: the one program that the words named ("@Ben's Codex"), the others of that person aren't meant. None: whichever of theirs looks first. */
  program?: { id: string; name: string };
  /** One of this person's AIs that answer from the server (Q0220), and never with `agent`: its id among the room's AIs, which one it is for them, its name there. */
  ai?: { id: string; ai: string; name: string };
  /** Of an agent or an AI: how the words call it. */
  as?: string[];
  state?: RoomCallState;
  /** Who said yes or no, and when; none: by the person's setting. */
  by?: string;
  at?: string;
  /** With a yes of its person: it may change designs for this message, this once (Q0572). Gone with the yes. */
  design?: true;
  /** Of an AI's call of its own person's program that isn't made, or one that waited until a rule said No (Q0572): why, for that person. */
  why?: string;
  /** Only in messages from before 2026-12-30: not named in the words, its own person wrote again soon after its answer (Q0124). */
  follow?: true;
}
export interface KeptMessage {
  id: string;
  at: string;
  by: string;
  person?: string;
  /** What was connected, for an agent's message: its name, and which of its person's programs it is. */
  program?: string;
  programId?: string;
  /** An answer of a person's AI (Q0220): `by` is its name and `person` "ai:" and its id; whose it is, and the message that called it. */
  ai?: { of: Whom; to: string };
  /** Provenance (D0016): the actor the server gave the connection. */
  actor: Actor;
  text: string;
  files?: RoomFile[];
  helpers?: string[];
  calls?: KeptCall[];
  /** From a browser that nobody had said is this person's, or by a program whose key was made in one (Q0572). Never because of somebody else's. */
  fresh?: true;
  /** Of a program that calls another one of its person's: who else had called it before that, by name (Q0570). */
  asked?: string[];
  /** A person's @everyone. */
  everyone?: true;
  removed?: { at: string; by: string };
  /** People's reactions, one each. An older Qixi passes over them. */
  reactions?: (Whom & { emoji: string; at: string })[];
  /** Written in Discord (Q0340): its id there, when it was written and changed, and what each of `files` is there. `person` is then `discord:<their id>`, which no id of this Qixi's list can be. */
  discord?: { id: string; at: string; edited?: string; files?: string[]; /** Whose account it was then, of the people here (Q0380). */ is?: Whom; /** What it answers there: another's words. */ quote?: string };
  /** What Qixi itself says about the link; `discord` is there too. */
  note?: true;
  /** Written here and copied to Discord: the messages it became there. */
  sent?: string[];
}
/** Somebody in Discord, as this Qixi's records name them. Never equal to a person of the list, nor to somebody without an id, whatever their name. */
export const discordPerson = (id: string): string => `discord:${id}`;
export interface RoomMeta {
  schemaVersion: number;
  id: string;
  title: string;
  about?: RoomAbout;
  finished?: true;
  /** Who made it, then each change. */
  history: { at: string; by: string; person?: string; actor?: Actor; did: string }[];
}

const ROOM_ID = /^[a-z0-9-]{1,40}$/;
/** What a file was when it was last read or written here; another stamp: somebody else wrote. */
export const stampOf = (file: string): string => {
  try {
    const x = statSync(file, { bigint: true });
    return `${x.ino} ${x.size} ${x.mtimeNs}`;
  } catch {
    return "";
  }
};
const LOCK_OLD_MS = 10_000;
/** The change, with nobody else's in between. It is short, so a lock that stands is somebody at this very moment, or one that ended in the middle. */
export function alone<T>(dir: string, run: () => T): T {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = join(dir, ".writing");
  for (let i = 0; ; i++) {
    try {
      closeSync(openSync(lock, "wx", 0o600));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      let at = Date.now();
      try {
        at = statSync(lock).mtimeMs;
      } catch {
        continue; // it went meanwhile
      }
      if (Date.now() - at >= LOCK_OLD_MS) rmSync(lock, { force: true });
      else if (i >= 20) throw new Error(BUSY);
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return run();
  } finally {
    rmSync(lock, { force: true });
  }
}
/** Nothing an agent or an AI writes makes room here. */
export class RoomFull extends Error {}
const BUSY = "Another Qixi over the same folder wrote at the same moment: try again";

export function write(file: string, data: string | Uint8Array): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, file);
}

/** One room. Its messages stay in memory once read. */
export class Room {
  readonly dir: string;
  meta: RoomMeta;
  private kept: KeptMessage[] | undefined;
  private stamp = "";
  private sizes = new WeakMap<KeptMessage, number>();
  constructor(dir: string, meta: RoomMeta) {
    this.dir = dir;
    this.meta = meta;
  }
  private get file(): string {
    return join(this.dir, "messages.jsonl");
  }

  messages(): readonly KeptMessage[] {
    const stamp = stampOf(this.file);
    if (this.kept && stamp === this.stamp) return this.kept;
    const out: KeptMessage[] = [], byId = new Map<string, KeptMessage>();
    for (const line of stamp ? readFileSync(this.file, "utf8").split("\n") : []) {
      let x: Partial<Omit<KeptMessage, "sent">> & { set?: string; call?: Whom & { ai?: string; state: RoomCallState; by: string; at: string }; sent?: string | string[]; to?: string[]; react?: string; who?: Whom; emoji?: string };
      try {
        x = JSON.parse(line);
      } catch {
        continue; // empty, or cut off by a crash: the others are whole
      }
      if (!x || typeof x !== "object") continue;
      if (x.set !== undefined) decide(byId.get(x.set), x.call);
      else if (typeof x.react === "string") react(byId.get(x.react), x.who, x.emoji, x.at);
      else if (typeof x.sent === "string") {
        const m = byId.get(x.sent);
        if (m && Array.isArray(x.to)) m.sent = x.to;
      }
      else if (typeof x.id === "string" && typeof x.at === "string" && typeof x.by === "string" && typeof x.text === "string" && x.actor && !byId.has(x.id)) {
        out.push(x as KeptMessage);
        byId.set(x.id, x as KeptMessage);
      }
    }
    this.stamp = stamp;
    return (this.kept = out);
  }
  /** A change to the messages, made on what is on the disk now. */
  private change(run: (all: KeptMessage[]) => void): void {
    alone(this.dir, () => {
      run(this.messages() as KeptMessage[]);
      this.stamp = stampOf(this.file);
    });
  }

  /** What a message takes, in bytes. */
  private size(m: KeptMessage): number {
    let n = this.sizes.get(m);
    if (n === undefined) this.sizes.set(m, (n = Buffer.byteLength(JSON.stringify(m)) + 1));
    return n;
  }
  /** Bytes of words and of files here: all, or one person's own (`agent`: their agent's). */
  bytes(of?: Whom, agent = false): { words: number; files: number } {
    let words = 0, files = 0;
    for (const m of this.messages()) {
      if (of && (!sameWhom(writer(m), of) || agent !== (m.program !== undefined))) continue;
      words += this.size(m);
      for (const f of m.files ?? []) files += f.size;
    }
    return { words, files };
  }

  private append(line: object): void {
    // A line a crash cut off would swallow this one.
    let start = "";
    if (existsSync(this.file)) {
      const fd = openSync(this.file, "r");
      try {
        const size = fstatSync(fd).size, last = Buffer.alloc(1);
        if (size && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 10) start = "\n";
      } finally {
        closeSync(fd);
      }
    }
    appendFileSync(this.file, `${start}${JSON.stringify(line)}\n`, { mode: 0o600 });
  }

  /** The next message's time: later than the last one's, so times order a room and say how far somebody has read. */
  nextAt(): string {
    const last = this.messages().at(-1)?.at;
    return new Date(Math.max(Date.now(), last ? Date.parse(last) + 1 : 0)).toISOString();
  }

  /** Gives back the messages that went to make room. */
  add(m: KeptMessage, files: readonly { id: string; bytes: Uint8Array }[]): KeptMessage[] {
    if (!existsSync(join(this.dir, "room.json"))) this.save(); // General, from its first message on
    let gone = new Set<KeptMessage>();
    this.change((all) => {
      m.at = this.nextAt();
      gone = this.over([...all, m], m);
      for (const f of files) write(join(this.dir, "files", f.id), f.bytes);
      this.append(m);
      all.push(m);
      if (gone.size) this.rewrite(all.filter((x) => !gone.has(x)), gone);
    });
    return [...gone];
  }
  /**
   * What goes because `m` comes: a good piece at once, so the file is seldom written anew. A person's words and their
   * agent's are two shares. What an agent writes never takes a person's words away, its own person's neither.
   */
  private over(all: readonly KeptMessage[], m: KeptMessage): Set<KeptMessage> {
    const gone = new Set<KeptMessage>(), most = ROOM_LIMITS.roomBytes, whose = (x: KeptMessage) => (x.discord ? DISCORD_SHARE : `${x.program === undefined ? "" : "agent "}${whomKey(writer(x))}`);
    // An agent, or somebody in Discord: neither takes the place of what a person here wrote.
    const lesser = (x: KeptMessage) => x.program !== undefined || !!x.discord;
    const of = new Map<string, { bytes: number; agent: boolean }>();
    let sum = 0;
    for (const x of all) {
      const o = of.get(whose(x)) ?? { bytes: 0, agent: lesser(x) };
      o.bytes += this.size(x);
      sum += this.size(x);
      of.set(whose(x), o);
    }
    const drop = (who: string, bytes: number) => {
      const o = of.get(who)!;
      for (const x of all) {
        if (bytes <= 0) break;
        if (x === m || gone.has(x) || whose(x) !== who) continue;
        gone.add(x);
        bytes -= this.size(x);
        sum -= this.size(x);
        o.bytes -= this.size(x);
      }
    };
    const me = whose(m), share = m.discord ? ROOM_LIMITS.discordShareBytes : m.program === undefined ? ROOM_LIMITS.shareBytes : ROOM_LIMITS.agentShareBytes;
    if (of.get(me)!.bytes > share) drop(me, of.get(me)!.bytes - share * 0.75);
    // Those from whom nothing is left to take but `m` itself are passed over.
    const done = new Set<string>();
    while (sum > most) {
      const left = [...of].filter(([who, o]) => o.bytes > 0 && !done.has(who)), agents = left.filter(([, o]) => o.agent);
      if (!agents.length && lesser(m)) throw new RoomFull("This room is full of what people wrote, and an agent's message doesn't take the place of those: write in another room, or tell your person");
      if (!left.length) break;
      const [who, o] = (agents.length ? agents : left).reduce((a, b) => (b[1].bytes > a[1].bytes ? b : a)), had = o.bytes;
      drop(who, ROOM_LIMITS.shareBytes / 4);
      if (o.bytes === had) done.add(who);
    }
    return gone;
  }
  private rewrite(all: KeptMessage[], gone: Iterable<KeptMessage> = []): void {
    write(this.file, all.map((m) => `${JSON.stringify(m)}\n`).join(""));
    this.kept = all;
    for (const m of gone) for (const f of m.files ?? []) rmSync(join(this.dir, "files", f.id), { force: true });
  }

  /** Just those calls of the message `id` that `which` takes get this answer, and no other one of the same person's. False: none does. */
  decide(id: string, which: (c: KeptCall) => boolean, to: { state: RoomCallState; by: string; at: string; why?: string; design?: true }): boolean {
    const hit = (m: KeptMessage | undefined) => (m?.calls ?? []).filter((c) => (c.state !== to.state || c.design !== to.design) && which(c));
    if (!hit(this.messages().find((x) => x.id === id)).length) return false;
    this.change((all) => {
      const m = all.find((x) => x.id === id), now = hit(m);
      if (!m || !now.length) return;
      // A line about a person's agent is for all of theirs that the message calls, in an older Qixi too: where not all are meant, the message itself is written anew.
      const lines = new Map<string, object>(), some = now.some((c) => !c.ai && m.calls!.some((x) => x.agent && sameWhom(x, c) && !now.includes(x)));
      for (const c of now) lines.set(`${whomKey(c)} ${c.ai?.id ?? ""}`, { set: id, call: { name: c.name, ...(c.person !== undefined ? { person: c.person } : {}), ...(c.ai ? { ai: c.ai.id } : {}), ...to } });
      for (const c of now) set(c, to);
      this.sizes.delete(m);
      // Answers are lines of their own; many of them are put into their messages.
      if (some || statSync(this.file).size > this.bytes().words + SPARE) this.rewrite(all);
      else for (const l of lines.values()) this.append(l);
    });
    return true;
  }

  /** `emoji`: undefined takes theirs off. False: it is that already. */
  react(id: string, who: Whom, emoji: string | undefined, at = new Date().toISOString()): boolean {
    const has = this.messages().find((x) => x.id === id);
    if (!has || has.removed || has.reactions?.find((x) => sameWhom(x, who))?.emoji === emoji) return false;
    this.change((all) => {
      const m = all.find((x) => x.id === id);
      if (!m || m.removed) return;
      react(m, who, emoji, at);
      this.sizes.delete(m);
      if (statSync(this.file).size > this.bytes().words + SPARE) this.rewrite(all);
      else this.append({ react: id, who, ...(emoji ? { emoji } : {}), at });
    });
    return true;
  }

  remove(id: string, by: string): void {
    this.change((all) => {
      const m = all.find((x) => x.id === id);
      if (!m) return;
      // Whom it called stays: a thread's title may still have its words (`Rooms.withheld`), and calls are counted.
      const { text: _t, files: _f, helpers: _h, reactions: _r, ...rest } = m;
      this.rewrite(all.map((x) => (x === m ? { ...rest, text: "", removed: { at: new Date().toISOString(), by } } : x)), [m]);
    });
  }

  /** Where a message of this room went in Discord. */
  went(id: string, to: string[]): void {
    this.change((all) => {
      const m = all.find((x) => x.id === id);
      if (!m) return;
      m.sent = to;
      this.sizes.delete(m);
      this.append({ sent: id, to });
    });
  }
  /** Changed in Discord; `files`: the ids there of those that are still with it. */
  reword(id: string, text: string, edited: string, files?: string[]): void {
    this.change((all) => {
      const m = all.find((x) => x.id === id);
      if (!m?.discord || m.removed) return;
      const { files: had = [], ...rest } = m, { files: ids = [], ...discord } = m.discord, stays = (_x: unknown, i: number) => !files || files.includes(ids[i] ?? "");
      const kept = had.filter(stays), keptIds = ids.filter(stays), next: KeptMessage = { ...rest, text, ...(kept.length ? { files: kept } : {}), discord: { ...discord, edited, ...(kept.length ? { files: keptIds } : {}) } };
      this.rewrite(all.map((x) => (x === m ? next : x)), [{ ...m, files: had.filter((f) => !kept.includes(f)) }]);
    });
  }
  /** Bytes of files that came from Discord. */
  discordFiles(): number {
    return this.messages().reduce((n, m) => (m.discord ? (m.files ?? []).reduce((k, f) => k + f.size, n) : n), 0);
  }

  file_(id: string): Uint8Array {
    return readFileSync(join(this.dir, "files", id));
  }

  edit(by: string, person: string | undefined, actor: Actor, did: string, to: Partial<Pick<RoomMeta, "title">> & { finished?: boolean }, at = new Date().toISOString()): void {
    alone(this.dir, () => {
    const { finished, ...rest } = to, [first, ...later] = [...this.meta.history, { at, by, ...(person ? { person } : {}), actor, did }];
    const next: RoomMeta = { ...this.meta, ...rest, history: [first!, ...later.slice(-HISTORY)] };
    if (finished === true) next.finished = true;
    else if (finished === false) delete next.finished;
    this.save(next);
    });
  }
  /** From now on it may hold what came from Discord. Its time comes after every message that is there, also if the clock was set back. */
  linked(by: string, actor: Actor): void {
    this.meta = { ...this.meta, schemaVersion: Math.max(this.meta.schemaVersion, LINKED_ROOM_VERSION) };
    this.edit(by, undefined, actor, LINKED, {}, this.nextAt());
  }
  /** When the newest link with Discord was made; undefined: never, or that isn't kept any more. A title that somebody gave can't pass for it. */
  linkedAt(): string | undefined {
    return this.meta.history.findLast((h) => h.did === LINKED && h.actor?.id === "discord")?.at;
  }
  /** From here on it has calls of AIs, and answers of theirs. */
  withAi(): void {
    if (this.meta.schemaVersion < WITH_AI_VERSION) alone(this.dir, () => this.save({ ...this.meta, schemaVersion: WITH_AI_VERSION }));
  }
  save(meta = this.meta): void {
    write(join(this.dir, "room.json"), `${JSON.stringify(meta, null, 2)}\n`);
    this.meta = meta;
  }
}
/** Lines with answers that may stand beside the messages before the file is written anew. */
const SPARE = 1024 * 1024;
/** Changes of a thread's title and state that are kept, beside who started it. */
const HISTORY = 50;
const LINKED = "linked it with Discord";

/** Whose words they are among the people here: the person whose AI it is, or the writer, also when they wrote with their linked account on Discord (Q0380). */
export const author = (m: KeptMessage): Whom => m.discord?.is ?? m.ai?.of ?? writer(m);
/** Who wrote it, or whose agent did. */
export const writer = (m: KeptMessage): Whom => ({ name: m.by, ...(m.person !== undefined ? { person: m.person } : {}) });

const meant = (c: KeptCall, call: (Whom & { ai?: string }) | undefined): boolean => (call?.ai === undefined ? !!c.agent && sameWhom(c, call) : c.ai?.id === call.ai);
function decide(m: KeptMessage | undefined, call: (Whom & { ai?: string; state: RoomCallState; by: string; at: string; why?: string; design?: true }) | undefined): void {
  if (call) for (const c of m?.calls ?? []) if (meant(c, call)) set(c, call);
}
function set(c: KeptCall, { state, by, at, why, design }: { state: RoomCallState; by: string; at: string; why?: string; design?: true }): void {
  delete c.design;
  Object.assign(c, { state, by, at, ...(why !== undefined ? { why } : {}), ...(design === true && c.ai && state === "yes" ? { design } : {}) });
}

function react(m: KeptMessage | undefined, who: Whom | undefined, emoji: string | undefined, at = ""): void {
  if (!m || m.removed || !who || typeof who.name !== "string") return;
  const rest = (m.reactions ?? []).filter((x) => !sameWhom(x, who)), next = emoji ? [...rest, { ...who, emoji, at }] : rest;
  if (next.length) m.reactions = next;
  else delete m.reactions;
}

const fold = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
export const sameWhom: (a: Whom | undefined, b: Whom | undefined) => boolean = samePerson;
export const whomKey = (w: Whom): string => w.person ?? `name:${fold(w.name)}`;

/** The rooms of one place: General's folder, or a knowledge base's threads. */
export class RoomFolder {
  private readonly dir: string;
  private open = new Map<string, Room>();
  private stamps = new Map<string, string>();
  constructor(dir: string) {
    this.dir = dir;
  }

  get(id: string): Room | undefined {
    if (!ROOM_ID.test(id)) return undefined;
    const have = this.open.get(id), dir = join(this.dir, id);
    try {
      if (!lstatSync(dir).isDirectory()) throw new Error("not a folder"); // nor a link to one
      const stamp = stampOf(join(dir, "room.json"));
      if (have && this.stamps.get(id) === stamp) return have;
      const meta = JSON.parse(readFileSync(join(dir, "room.json"), "utf8")) as RoomMeta;
      // One that a newer Qixi wrote is left alone: written by this one, it might lose something.
      if (![ROOMS_SCHEMA_VERSION, LINKED_ROOM_VERSION, WITH_AI_VERSION].includes(meta.schemaVersion) || meta.id !== id || typeof meta.title !== "string" || !Array.isArray(meta.history)) return undefined;
      const r = have ?? new Room(dir, meta);
      r.meta = meta;
      this.open.set(id, r);
      this.stamps.set(id, stamp);
      return r;
    } catch {
      this.open.delete(id);
      return undefined;
    }
  }
  list(): Room[] {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      /* none yet */
    }
    return names.flatMap((n) => this.get(n) ?? []);
  }
  make(meta: Omit<RoomMeta, "schemaVersion">): Room {
    const r = new Room(join(this.dir, meta.id), { schemaVersion: ROOMS_SCHEMA_VERSION, ...meta });
    r.save();
    this.open.set(meta.id, r);
    return r;
  }
  /** Gone at once, also if a program ends in the middle: out of the way first, under a name that is no room's. */
  delete(r: Room): void {
    const away = join(this.dir, `.gone-${randomUUID().slice(0, 8)}`);
    renameSync(r.dir, away);
    this.open.delete(r.meta.id);
    this.stamps.delete(r.meta.id);
    rmSync(away, { recursive: true, force: true });
  }
  /** A room that is written down with its first message. */
  draft(meta: Omit<RoomMeta, "schemaVersion">): Room {
    return new Room(join(this.dir, meta.id), { schemaVersion: ROOMS_SCHEMA_VERSION, ...meta });
  }
  exists(id: string): boolean {
    return existsSync(join(this.dir, id));
  }
  /** Bytes of words and of files in all of them: everybody's, one person's own, or (`agent`) their agent's. */
  bytes(of?: Whom, agent = false): { words: number; files: number } {
    return this.list().map((r) => r.bytes(of, agent)).reduce((a, b) => ({ words: a.words + b.words, files: a.files + b.files }), { words: 0, files: 0 });
  }
}

/** What Qixi keeps about each person for the rooms. */
export interface PersonState {
  name: string;
  whenCalled?: "ask" | "itself" | "off";
  /** Q0380, optional: for who is only on Discord ("off" if none), who may always, and the person's own account there. An older Qixi leaves them as they are and lets nobody more in. */
  fromDiscord?: "ask" | "itself" | "off";
  allow?: Whom[];
  discord?: { id: string; name: string; at: string };
  /** Q0220, optional: whom they let call their agent may call their AIs that answer from the server too. Until they say so those answer only them. */
  chatAis?: true;
  /** Q0570, optional: their own agents may call each other. An older Qixi leaves it as it is and lets none. */
  agentsCall?: true;
  /** Q0572, optional: all of the above as rules (`accessOf` reads those until this is there). With it they are only what comes nearest, for an older Qixi. */
  access?: AgentAccess;
  /** Beside `access`: the five as they were written with it. Others there now mean that the person chose again in an older Qixi, which counts. */
  accessWith?: string;
  /** Beside `access`: the rows that the person has set since. Until then nobody is shown the names of their AIs with a key by that row, unless `chatAis` had opened them. */
  accessSaid?: ("here" | "discord")[];
  /** Q0570, optional: something was written in a room from a browser that nobody has said is theirs, and nothing since from one that is. */
  fromNew?: true;
  /** By room: the time of the last message read. */
  read: Record<string, string>;
  agentRead: Record<string, string>;
  /** Calls their agent has been told of. */
  told?: string[];
  /** By room, "agent <room>" for their agent's: their oldest messages go or are about to; `true` once they know. */
  makesRoom?: Record<string, boolean>;
}
/** The rules, and beside them what an older Qixi reads, which lets in nobody more. */
export function setAccess(p: PersonState, access: AgentAccess): void {
  for (const k of BEFORE) delete p[k];
  Object.assign(p, oldAccess(access), { access });
  // It would show the names of their AIs with a key, in both places.
  const said = (k: "here" | "discord") => !!p.accessSaid?.includes(k);
  if (!said("here") || (access.discord.is !== "off" && !said("discord"))) delete p.chatAis;
  p.accessWith = before(p);
}
const BEFORE = ["whenCalled", "fromDiscord", "allow", "chatAis", "agentsCall"] as const;
const before = (p: PersonState): string => JSON.stringify(BEFORE.map((k) => p[k] ?? null));
/** An older Qixi was put back for a while and its person set something there: the rules, which it couldn't show, don't open again what was closed. */
function newest(p: PersonState): PersonState {
  if (!p.access || p.accessWith === before(p)) return p;
  const { access: _a, accessWith: _w, accessSaid: _s, ...rest } = p;
  return rest;
}
export class PeopleState {
  private readonly file: string;
  private people: Map<string, PersonState> | undefined;
  private stamp = "";
  constructor(file: string) {
    this.file = file;
  }
  private all(): Map<string, PersonState> {
    const stamp = stampOf(this.file);
    if (this.people && stamp === this.stamp) return this.people;
    this.stamp = stamp;
    const m = new Map<string, PersonState>();
    if (existsSync(this.file)) {
      const raw = JSON.parse(readFileSync(this.file, "utf8")) as { schemaVersion?: number; people?: Record<string, PersonState> };
      if (raw.schemaVersion !== ROOMS_SCHEMA_VERSION) throw new Error("The rooms' settings were written by another version of Qixi: update Qixi");
      for (const [k, p] of Object.entries(raw.people ?? {})) m.set(k, { ...newest(p), read: p.read ?? {}, agentRead: p.agentRead ?? {} });
    }
    return (this.people = m);
  }
  get(w: Whom): Readonly<PersonState> {
    return this.all().get(whomKey(w)) ?? { name: w.name, read: {}, agentRead: {} };
  }
  /** Their account is deleted (Q0400): what they read, what they set for their agent, and their account at Discord. */
  forget(w: Whom): void {
    const names = (p: PersonState) => !!p.access && [p.access.here, p.access.discord].some((r) => r.rules.some((x) => "who" in x.who && sameWhom(x.who.who, w)));
    if (this.all().has(whomKey(w)) || [...this.all().values()].some(names)) alone(dirname(this.file), () => {
      const people = this.all();
      people.delete(whomKey(w));
      for (const [k, p] of people) if (names(p)) {
        const next = structuredClone(p), a = next.access!;
        for (const r of [a.here, a.discord]) r.rules = r.rules.filter((x) => !("who" in x.who && sameWhom(x.who.who, w)));
        setAccess(next, a);
        people.set(k, next);
      }
      write(this.file, `${JSON.stringify({ schemaVersion: ROOMS_SCHEMA_VERSION, people: Object.fromEntries(people) }, null, 1)}\n`);
      this.stamp = stampOf(this.file);
    });
  }
  set(w: Whom, change: (p: PersonState) => void): void {
    alone(dirname(this.file), () => {
    const p = structuredClone(this.get(w)) as PersonState;
    change(p);
    this.all().set(whomKey(w), { ...p, name: w.name });
    write(this.file, `${JSON.stringify({ schemaVersion: ROOMS_SCHEMA_VERSION, people: Object.fromEntries(this.all()) }, null, 1)}\n`);
    this.stamp = stampOf(this.file);
    });
  }
}

/** Whether this is a file of a room (or a link to one): nothing else in Qixi reads those, since an agent might be shown what is kept from it. */
export function isRoomFile(file: string): boolean {
  let at = file;
  try {
    at = realpathSync(file);
  } catch {
    /* not there */
  }
  let dir = dirname(at);
  if (basename(dir) === "files") dir = dirname(dir);
  if (basename(dir) === "rooms") return ["people.json", "tasks.json", "ais.json"].includes(basename(at));
  // The shared task list (Q0125) keeps words from an agent too.
  if (basename(dir) === "tasks" && basename(dirname(dir)) === "chat") return existsSync(join(dir, "list.json"));
  return basename(dirname(dir)) === "rooms" && existsSync(join(dir, "room.json"));
}
