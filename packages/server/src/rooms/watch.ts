/**
 * One plain request held open until an outside agent is called (Q0124). The agent's own program runs it in the background and
 * wakes the agent when it ends; Qixi starts nothing.
 *
 * A watch has a token of its own: random, only its hash is here, in memory, and it ends with this process. With it one can
 * learn that there is a call, and nothing else: no method takes it, and every answer is one of the fixed lines
 * (`ROOM_WATCH_SAYS`). Whether its agent still may listen is asked anew each time it matters (`who`), so it ends with the
 * key, with the person, with another permission of theirs and with the add-on.
 */
import { createHash, randomBytes } from "node:crypto";
import type { ServerResponse } from "node:http";
import { ROOM_LIMITS as MOST, ROOM_WATCH_HEAD, ROOM_WATCH_SAYS, ROOM_WATCH_TOKEN, type RoomWatchSays } from "@zhinu/core";
import type { RoomsWho } from "./rooms.ts";
import { sameWhom, whomKey } from "./store.ts";

/** Half of the 60 s after which nginx by default gives up on an answer nobody writes in. */
const ALIVE_MS = 30_000;

/** Whom it is for, now; undefined: nobody any more. */
export type WatchWho = () => RoomsWho | undefined;
/** Why it is nobody any more, as far as Qixi knows; undefined: it doesn't. */
export type WatchGone = () => "ended" | "shut" | undefined;
/** `byAgent`: another agent called, and nobody's person said yes to it. `task`: no call, but a task that was given (Q0125). */
export interface WakingCall { id: string; byAgent: boolean; task?: true }
interface Watch {
  /** The connection that asked for it: it has one at a time. */
  of: string;
  was: RoomsWho;
  who: WatchWho;
  gone: WatchGone | undefined;
  until: number;
  starts: number;
  /** The request held open. */
  res?: ServerResponse;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export class Watches {
  private readonly o: {
    /** The calls that should wake this agent now. */
    calls(w: RoomsWho): WakingCall[];
    /** Its line is written, once for all its windows. That it was read isn't known by that: the bytes may be in a buffer of a line that is dead. */
    woke(w: RoomsWho, calls: readonly WakingCall[]): void;
    /** Somebody's agent listens now, or doesn't any more. */
    changed(): void;
  };
  private readonly all = new Map<string, Watch>();
  private timer: NodeJS.Timeout | undefined;

  constructor(o: Watches["o"]) {
    this.o = o;
  }

  /** A new one; one that this connection had ends. */
  make(of: string, who: WatchWho, gone?: WatchGone): { token: string; until: string } {
    this.look();
    const was = who();
    if (!was) throw new Error("Qixi doesn't know which person this is for");
    for (const [k, w] of this.all) if (w.of === of) this.end(k, w, "newer");
    const theirs = [...this.all.entries()].filter(([, w]) => sameWhom(w.was, was));
    if (theirs.length >= MOST.watches) {
      // One of the same program's gives way first, so that a person's programs don't end each other's; of those, or else of all, one that
      // nobody holds open, its command ended or was never started; else the oldest, which is told that there is nothing to do.
      const own = theirs.filter(([, w]) => was.programId !== undefined && w.was.programId === was.programId), from = own.length ? own : theirs;
      const [k, w] = from.find(([, w]) => !w.res) ?? from[0]!;
      this.end(k, w, "newer");
    }
    if (this.all.size >= MOST.allWatches) throw new Error("As many agents listen on this Qixi as may at once. Look now and then with rooms_read");
    const token = `qixi-watch-${randomBytes(32).toString("base64url")}`, until = Date.now() + MOST.watchMinutes * 60_000;
    this.all.set(hash(token), { of, was, who, gone, until, starts: 0 });
    this.timer ??= setInterval(() => this.look(true), ALIVE_MS).unref();
    return { token, until: new Date(until).toISOString() };
  }

  /** Answers a request with this token: holds it open, or says at once why not. */
  answer(res: ServerResponse, token: string): void {
    this.look();
    const key = ROOM_WATCH_TOKEN.test(token) ? hash(token) : "", w = this.all.get(key);
    // Wrong, over, taken away: one answer for all, so a guess learns nothing.
    if (!w) return say(res, 401, "stop");
    if (++w.starts > MOST.watchStarts) return this.end(key, w, "often"), say(res, 429, "often");
    // The one before is a line that broke and that nobody here noticed.
    const old = w.res;
    w.res = res;
    if (old) finish(old, "newer");
    res.once("close", () => {
      if (w.res !== res) return;
      delete w.res;
      this.o.changed();
    });
    res.writeHead(200, ROOM_WATCH_HEAD);
    res.write(`${ROOM_WATCH_SAYS.listening}\n`);
    if (!old) this.o.changed();
    this.look();
  }

  /** Something may have changed: calls, people, the time. `alive`: also a byte for whoever is on the way. */
  look(alive = false): void {
    const woken = new Map<string, { now: RoomsWho; calls: WakingCall[] }>();
    for (const [key, w] of [...this.all]) {
      const now = w.who();
      if (!now) this.end(key, w, w.gone?.() ?? "stop");
      else if (now.program === undefined || !sameWhom(now, w.was)) this.end(key, w, "stop");
      else if (now.level !== w.was.level) this.end(key, w, "changed");
      else if (Date.now() >= w.until) this.end(key, w, "over");
      else if (w.res) {
        let calls: WakingCall[] = [];
        try {
          calls = this.o.calls(now);
        } catch {
          /* the rooms can't be read just now: looked at again */
        }
        if (calls.length) {
          const res = w.res;
          delete w.res; // the token stays: the same command may listen again
          finish(res, calls.every((c) => c.task) ? "task" : "called");
          const had = woken.get(whomKey(now)); // two of a person's programs: each call once
          woken.set(whomKey(now), { now, calls: [...(had?.calls ?? []), ...calls.filter((c) => !had?.calls.some((x) => x.id === c.id))] });
          this.o.changed();
        } else if (alive) {
          if (w.res.writableLength > 0) w.res.destroy(); // not even the last byte went: nobody is there
          else w.res.write(" ");
        }
      }
    }
    for (const { now, calls } of woken.values()) this.o.woke(now, calls);
    if (this.all.size) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Whose agents listen now. */
  open(): RoomsWho[] {
    return [...this.all.values()].filter((w) => w.res).map((w) => w.was);
  }
  close(why: "off" | "away"): void {
    for (const [k, w] of [...this.all]) this.end(k, w, why);
    clearInterval(this.timer);
    this.timer = undefined;
  }
  private end(key: string, w: Watch, says: RoomWatchSays): void {
    this.all.delete(key);
    const res = w.res;
    delete w.res;
    if (!res) return;
    finish(res, says);
    this.o.changed();
  }
}

function finish(res: ServerResponse, says: RoomWatchSays): void {
  res.end(`\n${ROOM_WATCH_SAYS[says]}\n`);
}
/** A refusal, in a line that the agent knows. */
export function say(res: ServerResponse, status: number, says: RoomWatchSays): void {
  res.writeHead(status, ROOM_WATCH_HEAD);
  res.end(`${ROOM_WATCH_SAYS[says]}\n`);
}
