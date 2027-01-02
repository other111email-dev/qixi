/** Starts a knowledge base's process and speaks with it (Q0112; line.ts has the words). */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import type { Carrier } from "@zhinu/server/between";
import type { PeopleHere } from "@zhinu/server/behind-front";
import { NOTICE_KINDS } from "@zhinu/core";
import { ASKED, type BridgeSide, type BridgeWord, FORMS, overLine, type RoomsSide, type SideWord } from "@zhinu/server/discord-side";
import type { NoticeFact, NoticeSink } from "@zhinu/server/notices";
import type { LeftForGood } from "@zhinu/server/leave-for-good";
import { type FromKb, type ToKb } from "./line.ts";
import { type KbEntry, KbRefusal } from "./kbs.ts";
import type { Busy, Running } from "./processes.ts";
import { envFor } from "./spawn-env.ts";
import { type Line, lineToChild } from "./socket-line.ts";

export interface KbProcess extends Running {
  /** None for one that systemd started: nobody but root may signal it. */
  pid?: number;
  /** Where it answers, when that is no port of this machine (Q0144). */
  socket?: string;
  /** Who belongs here, when that changed: settles when the process knows. */
  tell(people: PeopleHere): Promise<void>;
  /** Takes away what it has of somebody whose account is deleted (Q0400); throws when it couldn't. */
  leave(who: LeftForGood): Promise<void>;
  /** Erases what was deleted long enough ago (Q0590), and says when there is something to do again; throws when it couldn't. */
  eraseTrash(now: Date): Promise<{ erased: number; next?: number }>;
  /** A project to or from another knowledge base (Q0118). */
  carrier: Carrier;
  /** Where it tells of answers and questions (Q0260). The front asks who that is about. */
  news?(to: NoticeSink): void;
  /** Its rooms, for the bridge to Discord (Q0340), and the bridge for what it asks. */
  rooms?: RoomsSide;
  discord?(to: BridgeSide): void;
}
/** How long an answer may take. One that is busy with something long answers late; it isn't asked to stop then. */
const ANSWER_MS = 20_000;
/** For a project on its way: the largest a file can hold was minutes on a busy laptop at most. Chosen. */
const CARRY_MS = 10 * 60_000;
/** How long a start may take: 3 to 4 s was measured; bringing a large one to a new format takes longer, and nobody measured how much. Chosen. */
const START_MS = 10 * 60_000;
/** One that didn't start in time is asked to end, and after this it is ended by force. Chosen. */
const END_MS = 10_000;

/** What there is of a process, however it was started: a line to it, and word of its end. */
interface There {
  line: Line<ToKb, FromKb>;
  ended: Promise<void>;
  /** What is known of why it ended, besides what it says. */
  why?(): string;
  stop(): void;
  kill(): void;
  startMs?: number;
  endMs?: number;
}

const texts = (x: unknown): string[] => (Array.isArray(x) ? x.filter((t): t is string => typeof t === "string") : []);
const word = (x: unknown): string => {
  if (typeof x !== "string") throw new Error("It gave no proper answer");
  return x;
};
/** What a process says of a project on its way, in its form: it may be somebody else's by now (Q0144). */
const FORM: { [D in keyof Carrier]: (x: Record<string, unknown>) => Awaited<ReturnType<Carrier[D]>> } = {
  send: (x) => ({ title: word(x["title"]), look: word(x["look"]), links: texts(x["links"]), leftOut: texts(x["leftOut"]) }),
  take: (x) => ({ folder: word(x["folder"]), notes: texts(x["notes"]) }) as Awaited<ReturnType<Carrier["take"]>>,
  leave: (x) => (x as unknown) === true,
};
/** What it says happened, in its form: each word is one, and the kind is one of the three. */
export const factOf = (x: unknown): NoticeFact => {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, text = (k: string) => (typeof o[k] === "string" ? { [k]: (o[k] as string).slice(0, 300) } : {});
  return { person: "", ...text("person"), kind: NOTICE_KINDS.find((k) => k === o["kind"]) ?? "answer", ...text("what"), ...text("ai"), ...text("cell"), ...text("who"), ...text("from"), ...text("chat"), ...text("room") } as NoticeFact;
};
const busyForm = (b: Busy | undefined): Busy => (b && typeof b === "object" ? { work: b.work !== false, waits: b.waits === true, ...(b.whose ? { whose: texts(b.whose) } : {}), ...(b.unsaid ? { unsaid: true } : {}) } : { work: true, waits: false });

/** Says the first words to a process and hears that it serves. */
export async function speak(kb: KbEntry, people: PeopleHere, there: There, stop?: AbortSignal, freeMb?: string): Promise<Omit<KbProcess, "pid">> {
  const { line, ended } = there;
  const key = randomBytes(32).toString("base64url");
  const asked = new Map<number, (m: Extract<FromKb, { say: "answer" }>) => void>();
  let n = 0, why = "", sink: NoticeSink | undefined, bridge: BridgeSide | undefined;
  const say = (m: ToKb) => void line.send(m);
  const ask = (m: (n: number) => ToKb, ms = ANSWER_MS) => new Promise<Extract<FromKb, { say: "answer" }>>((ok, no) => {
    const mine = ++n, over = () => asked.delete(mine);
    const late = setTimeout(() => (over(), no(new Error("It didn't answer"))), ms);
    asked.set(mine, (a) => (over(), clearTimeout(late), ok(a)));
    void ended.then(() => (over(), clearTimeout(late), no(new Error("It ended"))));
    say(m(mine));
  });
  const carry = <D extends keyof Carrier>(d: D) => async (o: Parameters<Carrier[D]>[0]): Promise<Awaited<ReturnType<Carrier[D]>>> => {
    const a = await ask((k) => ({ say: "carry", n: k, do: d, with: o }) as ToKb, CARRY_MS);
    if (a.refused !== undefined) throw new KbRefusal(word(a.refused).slice(0, 500));
    return FORM[d]((a.carried ?? {}) as Record<string, unknown>) as Awaited<ReturnType<Carrier[D]>>;
  };
  /** What it asks of the bridge, in its form; only ever about its own rooms, which `bridge` is made for. */
  const discordAsked = async (m: Extract<FromKb, { say: "discordAsks" }>) => {
    try {
      if (!bridge) throw new Error("Discord isn't set up on this server");
      if (!Object.hasOwn(ASKED, m.do)) throw new Error("There is nothing like that");
      const word: BridgeWord = m.do, is = await (bridge[word] as (o: unknown) => Promise<unknown>)(ASKED[word].parse(m.with));
      say({ say: "discordSays", n: m.n, is });
    } catch (e) {
      say({ say: "discordSays", n: m.n, refused: (e as Error).name === "ZodError" ? "That isn't a question" : (e as Error).message });
    }
  };
  let late: NodeJS.Timeout | undefined;
  const port = await new Promise<number>((ok, no) => {
    late = setTimeout(() => no(new Error("It took too long to start; the server's log may say why")), there.startMs ?? START_MS);
    const unwanted = () => no(new Error("Qixi is stopping"));
    if (stop?.aborted) unwanted();
    stop?.addEventListener("abort", unwanted, { once: true });
    line.on((m) => {
      if (m.say === "ready") Number.isInteger(m.port) && m.port >= 0 && m.port < 65536 ? ok(m.port) : no(new Error("It gave no proper answer"));
      else if (m.say === "failed") why = typeof m.why === "string" ? m.why.slice(0, 500) : "";
      else if (m.say === "notice") sink?.tell(factOf(m.of));
      else if (m.say === "answering") typeof m.person === "string" && Number.isInteger(m.count) && sink?.answering(m.person, m.count);
      else if (m.say === "discordAsks") void (Number.isInteger(m.n) && discordAsked(m));
      else asked.get(m.n)?.(m);
    });
    void ended.then(() => no(new Error(why || there.why?.() || "It couldn't start; the server's log says why")));
    say({ say: "begin", id: kb.id, key, people, ...(freeMb ? { freeMb } : {}) });
  }).catch(async (e: Error) => {
    // Whoever asked hears of it when nothing of it is left: the next start is over the same folder.
    there.stop();
    const force = setTimeout(() => there.kill(), there.endMs ?? END_MS);
    await ended;
    clearTimeout(force);
    throw e;
  }).finally(() => clearTimeout(late));
  return {
    port, key, ended,
    busy: async () => {
      // No answer: it works on something, or hangs. Stopping it might lose work; the next look asks again.
      return busyForm((await ask((k) => ({ say: "busy", n: k })).catch(() => ({ busy: undefined }))).busy);
    },
    tell: async (people) => void (await ask((k) => ({ say: "people", n: k, people }))),
    leave: async (who) => {
      const a = await ask((k) => ({ say: "leave", n: k, who }), CARRY_MS);
      if (a.refused !== undefined) throw new Error(String(a.refused).slice(0, 300));
      if (a.left !== true) throw new Error("It gave no proper answer");
    },
    eraseTrash: async (now) => {
      const a = await ask((k) => ({ say: "trash", n: k, now: now.toISOString() }), CARRY_MS);
      if (a.refused !== undefined) throw new Error(String(a.refused).slice(0, 300));
      const t = a.trash, next = typeof t?.next === "string" ? Date.parse(t.next) : undefined;
      if (!t || !Number.isInteger(t.erased) || t.erased < 0 || Number.isNaN(next)) throw new Error("It gave no proper answer");
      return { erased: t.erased, ...(next === undefined ? {} : { next }) };
    },
    news: (to) => void (sink = to),
    discord: (to) => void (bridge = to),
    rooms: overLine<RoomsSide>(async (word, o) => {
      const a = await ask((k) => ({ say: "discord", n: k, do: word as SideWord, with: o }));
      if (a.refused !== undefined) throw new Error(String(a.refused).slice(0, 300));
      return FORMS[word as SideWord].parse(a.carried);
    }),
    carrier: { send: carry("send"), take: carry("take"), leave: carry("leave") },
    stop: there.stop,
    kill: there.kill,
  };
}

export function startProcess(o: { program: string; people: (kb: KbEntry) => PeopleHere; env?: NodeJS.ProcessEnv | (() => Promise<NodeJS.ProcessEnv>); startMs?: number; endMs?: number }): (kb: KbEntry, stop?: AbortSignal) => Promise<KbProcess> {
  return async (kb, stop) => {
    // All that can go wrong here goes wrong before there is a process. What it says may name folders: that is for the log.
    let env: NodeJS.ProcessEnv, people: PeopleHere;
    try {
      mkdirSync(kb.config, { recursive: true, mode: 0o700 });
      env = typeof o.env === "function" ? await o.env() : (o.env ?? process.env);
      people = o.people(kb);
    } catch (e) {
      console.error(`Qixi: ${kb.id} can't be started: ${(e as Error).message}`);
      throw new Error("It couldn't start; the server's log says why");
    }
    // Its words go where the front's go (the system's log), not through the front: they don't end with it.
    const child = spawn(process.execPath, [o.program], { env: envFor(kb, env), stdio: ["ignore", "inherit", "inherit", "ipc"] });
    let why = "";
    const ended = new Promise<void>((ok) => {
      child.once("exit", () => ok());
      child.on("error", (e) => {
        why ||= e.message;
        if (child.pid === undefined) ok(); // it never began
      });
    });
    const p = await speak(kb, people, {
      line: lineToChild(child), ended, why: () => why,
      // Only ever this child, by the handle Node has for it.
      stop: () => void child.kill("SIGTERM"),
      kill: () => void child.kill("SIGKILL"),
      ...(o.startMs !== undefined ? { startMs: o.startMs } : {}), ...(o.endMs !== undefined ? { endMs: o.endMs } : {}),
    }, stop);
    return { ...p, pid: child.pid! };
  };
}
