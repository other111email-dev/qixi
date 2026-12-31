/**
 * A knowledge base's process as a Linux user of its own (Q0144), on a server that has QIXI_KB_USERS=1: systemd starts it (qixi-kb@<id>.service),
 * because the front may not become anybody else. The front asks for it at the helper's socket (scripts/qixi-helper.sh), in four of its words, and meets
 * the process in /run/qixi/<id>, which that one user writes and the front may go into.
 */
import { lstatSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import { NOBODY_HERE, type PeopleHere } from "@zhinu/server/behind-front";
import type { KbEntry } from "./kbs.ts";
import type { FromKb, ToKb } from "./line.ts";
import { lineOver } from "./socket-line.ts";
import { type KbProcess, speak } from "./spawn.ts";

export type Word = "make" | "start" | "stop" | "remove";
/** How long the helper may take: one that is still stopping is waited for, and systemd ends that by force after its 60 s. Chosen. */
const HELP_MS = 90_000;
/** By when a process that was started takes the front's line: Node alone, before anything of Qixi is loaded. Chosen. */
const MEET_MS = 60_000, AGAIN_MS = 100;

/** Asks the helper; throws with its words, which are for the log. */
export function helper(path: string, ms = HELP_MS): (word: Word, id: string) => Promise<void> {
  return (word, id) => new Promise((ok, no) => {
    const s = connect(path);
    let said = "";
    const late = setTimeout(() => s.destroy(new Error("the helper didn't answer")), ms);
    s.setEncoding("utf8");
    s.on("connect", () => void s.write(`${word} ${id}\n`));
    s.on("data", (d: string) => said.length < 1000 && (said += d));
    s.on("error", (e) => (clearTimeout(late), no(new Error(`${word} ${id}: ${e.message}`))));
    s.on("close", () => {
      clearTimeout(late);
      if (said === "ok\n") ok();
      else no(new Error(`${word} ${id}: ${said.trim().replace(/^no /, "") || "no answer"}`));
    });
  });
}

/** The socket itself, never a link that its process put there to lead the front to somebody else's. */
export function isSocket(path: string): boolean {
  return !!lstatSync(path, { throwIfNoEntry: false })?.isSocket();
}

/** How long one may take to empty its folders (Q0400). Chosen. */
const EMPTY_MS = 10 * 60_000;
/** Empties a knowledge base's folders, by the only user who may open them, and has the helper take them away; throws when something is left. */
export function emptyUnit(o: { run: string; help: (word: Word, id: string) => Promise<void>; meetMs?: number; emptyMs?: number }): (kb: { id: string }) => Promise<void> {
  return async ({ id }) => {
    await o.help("make", id); // also after a part of it was gone already
    await o.help("start", id);
    let late: NodeJS.Timeout | undefined;
    try {
      const socket = await meet(join(o.run, id, "line"), Date.now() + (o.meetMs ?? MEET_MS)), line = lineOver<ToKb, FromKb>(socket);
      const ended = new Promise<void>((ok) => (socket.destroyed ? ok() : socket.once("close", () => ok())));
      void line.send({ say: "begin", id, key: "", people: NOBODY_HERE, empty: true });
      await Promise.race([ended, new Promise((_, no) => (late = setTimeout(() => no(new Error("It took too long")), o.emptyMs ?? EMPTY_MS)))]);
    } catch (e) {
      await o.help("stop", id).catch(() => undefined);
      throw e;
    } finally {
      clearTimeout(late);
    }
    await o.help("remove", id);
  };
}

async function meet(path: string, until: number, stop?: AbortSignal): Promise<Socket> {
  for (;;) {
    if (stop?.aborted) throw new Error("Qixi is stopping");
    const s = isSocket(path) ? await new Promise<Socket | undefined>((ok) => {
      const c = connect(path);
      c.once("connect", () => ok(c));
      c.once("error", () => ok(undefined));
    }) : undefined;
    if (s) return s;
    if (Date.now() > until) throw new Error("It couldn't start; the server's log says why");
    await new Promise((go) => setTimeout(go, AGAIN_MS));
  }
}

export function startUnit(o: { run: string; help: (word: Word, id: string) => Promise<void>; people: (kb: KbEntry) => PeopleHere; freeMb?: () => Promise<string | undefined>; meetMs?: number; startMs?: number }): (kb: KbEntry, stop?: AbortSignal) => Promise<KbProcess> {
  return async (kb, stop) => {
    const say = (e: unknown) => console.error(`Qixi: ${kb.id}: ${(e as Error).message}`);
    let people: PeopleHere, freeMb: string | undefined, socket: Socket;
    const end = () => void o.help("stop", kb.id).catch(say);
    try {
      people = o.people(kb);
      freeMb = await o.freeMb?.();
      await o.help("make", kb.id);
      await o.help("start", kb.id);
    } catch (e) {
      say(e);
      throw new Error("It couldn't start; the server's log says why");
    }
    try {
      socket = await meet(join(o.run, kb.id, "line"), Date.now() + (o.meetMs ?? MEET_MS), stop);
    } catch (e) {
      end();
      throw e;
    }
    const line = lineOver<ToKb, FromKb>(socket);
    // It holds the line as long as it lives. systemd doesn't start the next one before this one is gone.
    const ended = new Promise<void>((ok) => (socket.destroyed ? ok() : socket.once("close", () => ok())));
    const p = await speak(kb, people, { line, ended, stop: end, kill: () => (end(), socket.destroy()), ...(o.startMs !== undefined ? { startMs: o.startMs } : {}) }, stop, freeMb);
    return { ...p, socket: join(o.run, kb.id, "http") };
  };
}
