/**
 * A person's own agent, in a program with a window of its own, called with an @ in their own chat (Qixi Q0490). Names, waking and who listens
 * are the rooms' (rooms/rooms.ts); here is what they don't have: who gets which words of a private chat.
 *
 * The words are in the chat alone, as notes, so no other AI is ever told of them. What waits is in `<settings>/rooms/own-calls.json`: which program of
 * whose, and where in which chat. A program is given the message that called it and what its person wrote to it in that chat before; nothing
 * that others said there, nor its title.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Actor, type ChatEvent, type ChatExchange, NOTE_ANSWER, type OwnCall, type OwnCallsMethods, type OwnCallState, type OwnShown, ROOM_LIMITS, type RoomsMethods, type SavedAttachment, type ToProgram } from "@zhinu/core";
import { MEMBER_LIMITS } from "@zhinu/rooms-core";
import { readAttachment } from "./chat.ts";
import { appendExchange, changeExchange, findChat, readChat } from "./chat-folder.ts";
import { KEYLESS, keyName } from "./rooms/program-name.ts";
import { ODD, type RoomsHandlers, type RoomsWho } from "./rooms/rooms.ts";
import { alone, sameWhom, type Whom, write } from "./rooms/store.ts";
import type { WakingCall } from "./rooms/watch.ts";

const VERSION = 1;
/** One call that its program hasn't answered. */
interface Open {
  call: string;
  of: Whom;
  program: { id: string; name: string };
  at: string;
  /** The chat: its folder and its id. */
  dir: string;
  chat: string;
  /** Its program was given the words. */
  read?: true;
  /** Its program was told, at the end of another tool's answer, that there is a call. */
  told?: true;
}
export interface OwnCallsHost {
  file: string;
  who(connection: string): RoomsWho | undefined;
  programs(w: Whom): { id: string; name: string; listens: boolean }[];
  /** Whether this person's OK to their own agent stands (Q0420). */
  agreed(w: Whom): boolean;
  now(): string;
  /** To the pages of this person that show this chat. */
  show(w: Whom, chat: { dir: string; id: string }, e: ChatEvent): void;
  /** Something is there for a program of theirs, or isn't any more. */
  changed(w: Whom): void;
  answered(w: Whom, program: string, chat: string): void;
}
type Caller = { id: string; actor: Actor };
type OwnHandlers = { [M in keyof OwnCallsMethods]: (p: OwnCallsMethods[M]["params"], c: Caller) => OwnCallsMethods[M]["result"] };

export class OwnCalls {
  private readonly host: OwnCallsHost;
  constructor(host: OwnCallsHost) {
    this.host = host;
  }

  /** The program of theirs that a page names, before anything is kept. `called`: as the person called it, "Codex 2" where another "Codex" answers in the chat. */
  to(w: Whom, x: { id: string; called: string }): ToProgram {
    const id = x?.id, p = this.host.programs(w).find((y) => y.id === id);
    if (!p) throw new Error("That program isn't connected to this Qixi any more");
    if (this.open(w).filter((o) => o.program.id === id && !o.read && findChat(o.dir, o.chat)).length >= ROOM_LIMITS.calls) throw new Error(`${ROOM_LIMITS.calls} messages wait for ${p.name} already: take one back, or wait until it has looked`);
    return { call: randomUUID(), id: p.id, name: typeof x.called === "string" && x.called.trim() ? keyName(x.called) : p.name };
  }
  /** Before the message is written into the chat: one that couldn't be is dropped again, and once it is there `there` wakes the program. */
  add(w: Whom, x: ToProgram, at: string, chat: { dir: string; id: string }): void {
    this.change((all) => {
      const mine = (o: Open) => sameWhom(o.of, w) && o.program.id === x.id;
      // Those it read and left unanswered make room, the oldest first.
      const read = all.filter((o) => mine(o) && o.read), old = new Set(read.slice(0, Math.max(0, read.length + 1 - ROOM_LIMITS.calls)));
      return [...all.filter((o) => !old.has(o)), { call: x.call, of: { name: w.name, ...(w.person !== undefined ? { person: w.person } : {}) }, program: { id: x.id, name: x.name }, at, dir: chat.dir, chat: chat.id }];
    });
  }
  /** The message stands in the chat. Not sooner: a new chat has no file before, so whoever looks finds nothing, and looks no second time. */
  there(w: Whom): void {
    this.host.changed(w);
  }
  drop(call: string): void {
    this.change((all) => all.filter((x) => x.call !== call));
  }
  /** A saved chat as its person's page has it: with what became of each call. */
  shown(w: Whom, h: ChatExchange[]): ChatExchange[] {
    if (!h.some((x) => x.toProgram)) return h;
    const open = this.open(w), done = new Set(h.flatMap((x) => (x.fromProgram ? [x.fromProgram.call] : []))), here = new Set(this.host.programs(w).map((p) => p.id));
    // One without a key is known only while it was connected since this server started: that it isn't says nothing.
    const state = (t: ToProgram, o = open.find((y) => y.call === t.call)): OwnCallState => (t.back ? "back" : done.has(t.call) ? "answered" : !o ? "none" : o.read ? "has" : !here.has(t.id) && !t.id.startsWith(KEYLESS) ? "gone" : this.host.agreed(w) ? "waits" : "held");
    return h.map((x) => (x.toProgram ? { ...x, toProgram: { ...x.toProgram, state: state(x.toProgram) } } : x));
  }

  /** Whether each one that waits could go when that was last looked at. */
  private readonly could = new Map<string, boolean>();
  /** Somebody gave an OK or took one back: what waits is held or goes on, and its person's pages say so. */
  okChanged(): void {
    const all = this.unread(), of: Whom[] = [];
    for (const o of all) {
      const may = this.host.agreed(o.of);
      if (this.could.get(o.call) === may) continue;
      this.could.set(o.call, may);
      this.host.show(o.of, { dir: o.dir, id: o.chat }, { type: "program", call: o.call, state: may ? "waits" : "held" });
      if (!of.some((w) => sameWhom(w, o.of))) of.push(o.of);
    }
    for (const id of this.could.keys()) if (!all.some((o) => o.call === id)) this.could.delete(id);
    for (const w of of) this.host.changed(w);
  }
  private unread(): Open[] {
    try {
      return this.all().filter((o) => !o.read);
    } catch {
      return [];
    }
  }

  /** What this program hasn't been given. */
  waking(w: RoomsWho): WakingCall[] {
    return this.forProgram(w).filter((o) => !o.read).map((o) => ({ id: o.call, byAgent: false }));
  }
  /** The rooms' own answers to an agent, with these calls in them. */
  over(h: RoomsHandlers): Pick<RoomsHandlers, "rooms.news" | "rooms.hint"> {
    return {
      "rooms.news": async (p, c) => {
        const news = await h["rooms.news"](p, c), own = this.give(c);
        return { ...news, ...(own.length ? { own } : {}) } satisfies RoomsMethods["rooms.news"]["result"];
      },
      "rooms.hint": async (p, c) => {
        const { calls } = await h["rooms.hint"](p, c), w = this.host.who(c.id), fresh = w ? this.forProgram(w).filter((o) => !o.read && !o.told) : [];
        if (fresh.length) this.mark(fresh, "told");
        return { calls: [...calls, ...fresh.map((o) => ({ by: o.of.name, own: true as const }))] };
      },
    };
  }
  handlers(): OwnHandlers {
    const person = (c: Caller): RoomsWho => {
      const w = this.host.who(c.id);
      if (!w || w.program !== undefined || c.actor.kind !== "human") throw new Error("That is for the person whose chat it is");
      return w;
    };
    return {
      "rooms.own.programs": (_p, c) => ({ programs: this.host.programs(person(c)).map(({ id, name, listens }) => ({ id, name, ...(listens ? { listens: true as const } : {}) })) }),
      "rooms.own.back": ({ call }, c) => {
        const w = person(c), o = this.open(w).find((x) => x.call === call);
        if (!o) throw new Error("That message doesn't wait any more");
        if (o.read) throw new Error(`${o.program.name} has it already`);
        // First so that it can't be given out while the chat is written.
        this.change((all) => all.filter((x) => x.call !== call));
        changeExchange(o.dir, o.chat, (x) => {
          if (x.toProgram?.call !== call) return undefined;
          // The others that it called keep it, so it isn't a note to oneself (Q0510).
          if (x.toProgram.with?.length) return { ...x, toProgram: { ...x.toProgram, back: true } };
          const { toProgram: _, ...note } = x;
          return note;
        });
        this.host.show(w, { dir: o.dir, id: o.chat }, { type: "program", call, state: "back" });
        this.host.changed(w);
        return null;
      },
      "rooms.own.picture": ({ call, n }, c) => {
        const w = this.host.who(c.id), o = w && this.forProgram(w).find((x) => x.call === call && x.read);
        if (!w || !o) throw new Error("There is no such call to you that you have read and not answered");
        // Taken back, the OK stops what hasn't gone yet; the words it has it may still answer (Q0490).
        if (!this.host.agreed(w)) throw new Error("Your person has taken back their OK for the shared rooms, so no more pictures go out");
        const path = readChat(o.dir, o.chat).find((x) => x.toProgram?.call === call)?.noteAttachments?.[n]?.image;
        if (path === undefined) throw new Error("There is no such picture with that call");
        const { mediaType, data } = readAttachment(o.dir, path);
        if (mediaType !== "image/png" && mediaType !== "image/jpeg") throw new Error("That is no picture");
        return { mediaType, data };
      },
      "rooms.own.answer": ({ call, text }, c) => {
        const w = this.host.who(c.id), o = w && this.forProgram(w).find((x) => x.call === call);
        if (!w || !o) throw new Error("There is no such call to you, or it was answered already: one call has one answer");
        const said = typeof text === "string" ? text.replace(ODD, "").trim() : "";
        if (!said) throw new Error("An answer needs words");
        if (said.length > ROOM_LIMITS.text) throw new Error(`An answer has at most ${ROOM_LIMITS.text} characters, and this has ${said.length}`);
        if (!findChat(o.dir, o.chat)) {
          this.change((all) => all.filter((x) => x.call !== call));
          throw new Error("Your person deleted that chat, so there is nowhere to answer");
        }
        const asked = readChat(o.dir, o.chat).find((x) => x.toProgram?.call === call), model = c.actor.kind === "agent" ? c.actor.model : c.actor.id;
        // Out of the list first: if the chat can't be written it is back.
        this.change((all) => all.filter((x) => x.call !== call));
        try {
          appendExchange(o.dir, o.chat, { at: this.host.now(), by: asked?.by ?? o.of.name, model, question: "", answer: NOTE_ANSWER, tools: [], note: said, fromProgram: { call, name: o.program.name }, ...(asked?.app ? { app: asked.app } : {}) }, undefined, o.of.person);
        } catch (e) {
          this.change((all) => [...all, o]);
          throw e;
        }
        this.host.show(w, { dir: o.dir, id: o.chat }, { type: "program", call, state: "answered", answer: { name: o.program.name, text: said } });
        this.host.answered(w, o.program.name, o.chat);
        return null;
      },
    };
  }
  /** The words, to the program they are for; from then on they can't be taken back. */
  private give(c: Caller): OwnCall[] {
    const w = this.host.who(c.id), out: OwnCall[] = [], fresh: Open[] = [];
    for (const o of w ? this.forProgram(w) : []) {
      const h = readChat(o.dir, o.chat), at = h.findIndex((x) => x.toProgram?.call === o.call), x = h[at];
      if (!x) continue;
      const before: string[] = [];
      let size = 0;
      // One it has read is shown again also after the OK was taken back, but nothing beside it.
      for (const y of this.host.agreed(o.of) ? h.slice(0, at).reverse() : []) {
        if (y.toProgram?.id !== o.program.id || y.toProgram.back || y.note === undefined) continue;
        if ((size += y.note.length) > MEMBER_LIMITS.characters) break;
        before.unshift(`${y.note}${y.noteAttachments?.length ? `\n(With it they showed: ${y.noteAttachments.map((a) => a.title ?? "a picture").join("; ")})` : ""}`);
      }
      out.push({ call: o.call, at: o.at, text: x.note ?? "", before, ...(x.toProgram?.with?.length ? { with: x.toProgram.with } : {}), ...(x.toProgram?.without ? { without: x.toProgram.without } : {}), ...(x.noteAttachments?.length ? { shown: x.noteAttachments.map(shownTo) } : {}), ...(o.read ? {} : { fresh: true as const }) });
      if (!o.read) fresh.push(o);
    }
    if (fresh.length) {
      this.mark(fresh, "read");
      for (const o of fresh) this.host.show(o.of, { dir: o.dir, id: o.chat }, { type: "program", call: o.call, state: "has" });
    }
    return out;
  }
  /**
   * Of this very program: another one of the same person, Qixi's own chat among them, gets nothing. What it hasn't read is held while its
   * person's OK is taken back; what it has read it may still answer.
   */
  private forProgram(w: RoomsWho): Open[] {
    if (w.program === undefined || w.programId === undefined) return [];
    return this.open(w).filter((o) => o.program.id === w.programId && (o.read || this.host.agreed(w)) && findChat(o.dir, o.chat));
  }
  /** A list that can't be read holds up neither the chat nor the rooms: then nothing waits. Adding to it says so (`change`). */
  private open(w: Whom): Open[] {
    try {
      return this.all().filter((o) => sameWhom(o.of, w));
    } catch {
      return [];
    }
  }
  private mark(these: readonly Open[], as: "read" | "told"): void {
    const ids = new Set(these.map((o) => o.call));
    this.change((all) => all.map((o) => (ids.has(o.call) ? { ...o, [as]: true as const } : o)));
  }
  private all = (): Open[] => readOpen(this.host.file);
  private change = (now: (all: Open[]) => Open[]): void => changeOpen(this.host.file, now);
}

const shownTo = (a: SavedAttachment): OwnShown => ({
  ...(a.title ? { title: a.title } : {}), ...(a.text ? { text: a.text } : {}), ...(a.anchors?.length ? { anchors: a.anchors } : {}),
  ...(a.codes?.length ? { codes: a.codes.map((x) => x.text) } : {}), ...(a.kind === "image" ? { photo: true as const } : {}), ...(a.image ? { picture: true as const } : {}),
});

function readOpen(file: string): Open[] {
  if (!existsSync(file)) return [];
  const raw = JSON.parse(readFileSync(file, "utf8")) as { schemaVersion?: number; calls?: Open[] };
  if (raw.schemaVersion !== VERSION) throw new Error("What waits for your programs was written by another version of Qixi: update Qixi");
  return Array.isArray(raw.calls) ? raw.calls : [];
}
const changeOpen = (file: string, now: (all: Open[]) => Open[]): void => alone(dirname(file), () => write(file, `${JSON.stringify({ schemaVersion: VERSION, calls: now(readOpen(file)) }, null, 1)}\n`));
/** Their account is deleted (Q0400). */
export function forgetOwnCalls(file: string, w: Whom): void {
  if (readOpen(file).some((o) => sameWhom(o.of, w))) changeOpen(file, (all) => all.filter((o) => !sameWhom(o.of, w)));
}
