/** Starts a knowledge base's process and speaks with it (Q0112; line.ts has the words). */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Carrier } from "@zhinu/server/between";
import type { KbMember } from "@zhinu/server/behind-front";
import { BEHIND, type FromKb, type ToKb } from "./line.ts";
import { type KbEntry, KbRefusal, SHARED } from "./kbs.ts";
import type { Running } from "./processes.ts";

export interface KbProcess extends Running {
  pid: number;
  /** Who belongs here, when that changed: settles when the process knows. */
  tell(members: readonly KbMember[]): Promise<void>;
  /** A project to or from another knowledge base (Q0118). */
  carrier: Carrier;
}
/** How long an answer may take. One that is busy with something long answers late; it isn't asked to stop then. */
const ANSWER_MS = 20_000;
/** For a project on its way: the largest a file can hold was minutes on a busy laptop at most. Chosen. */
const CARRY_MS = 10 * 60_000;
/** How long a start may take: 3 to 4 s was measured; bringing a large one to a new format takes longer, and nobody measured how much. Chosen. */
const START_MS = 10 * 60_000;
/** One that didn't start in time is asked to end, and after this it is ended by force. Chosen. */
const END_MS = 10_000;

/** What a process gets of the front's own environment, and what is its own. QIXI_SEVERAL_KBS stays, so that it knows it is one of several (`severalKbs`). */
export function envFor(kb: KbEntry, env: NodeJS.ProcessEnv, signInDir: string): NodeJS.ProcessEnv {
  const e: NodeJS.ProcessEnv = { ...env, [BEHIND]: "1", QIXI_PORT: "0", ZHINU_KB: kb.folder, ZHINU_CONFIG_DIR: kb.config, QIXI_SIGN_IN_DIR: signInDir };
  for (const k of ["QIXI_KBS_DIR", "QIXI_KB_SLEEP_MINUTES", "QIXI_KBS_AWAKE", "ZHINU_WORKSPACE"]) delete e[k];
  // Results of calculations are kept by what went in, but their folders are listed and shown: each its own. The shared one keeps its.
  if (kb.id !== SHARED) {
    e["NIULANG_STRENGTH_DIR"] = join(kb.config, "cache", "strength");
    // One solver at a time on the whole computer, as before: they all look at the shared one's lock.
    e["NIULANG_LOCK_DIR"] = env["NIULANG_STRENGTH_DIR"] || join(env["HOME"] || homedir(), ".cache", "niulang", "strength");
  }
  else delete e["QIXI_LIMIT_KB_MB"]; // how large one may get is for the others
  return e;
}

export function startProcess(o: { program: string; signInDir: string; members: (kb: KbEntry) => readonly KbMember[]; env?: NodeJS.ProcessEnv | (() => Promise<NodeJS.ProcessEnv>); startMs?: number; endMs?: number }): (kb: KbEntry, stop?: AbortSignal) => Promise<KbProcess> {
  return async (kb, stop) => {
    // All that can go wrong here goes wrong before there is a process. What it says may name folders: that is for the log.
    let env: NodeJS.ProcessEnv, members: readonly KbMember[];
    try {
      mkdirSync(kb.config, { recursive: true, mode: 0o700 });
      env = typeof o.env === "function" ? await o.env() : (o.env ?? process.env);
      members = o.members(kb);
    } catch (e) {
      console.error(`Qixi: ${kb.id} can't be started: ${(e as Error).message}`);
      throw new Error("It couldn't start; the server's log says why");
    }
    // Its words go where the front's go (the system's log), not through the front: they don't end with it.
    const child = spawn(process.execPath, [o.program], { env: envFor(kb, env, o.signInDir), stdio: ["ignore", "inherit", "inherit", "ipc"] });
    const key = randomBytes(32).toString("base64url");
    const asked = new Map<number, (m: Extract<FromKb, { say: "answer" }>) => void>();
    let n = 0, why = "";
    const say = (m: ToKb) => void (child.connected && child.send(m, () => undefined));
    const ended = new Promise<void>((ok) => {
      child.once("exit", () => ok());
      child.on("error", (e) => {
        why ||= e.message;
        if (child.pid === undefined) ok(); // it never began
      });
    });
    const ask = (m: (n: number) => ToKb, ms = ANSWER_MS) => new Promise<Extract<FromKb, { say: "answer" }>>((ok, no) => {
      const mine = ++n, over = () => asked.delete(mine);
      const late = setTimeout(() => (over(), no(new Error("It didn't answer"))), ms);
      asked.set(mine, (a) => (over(), clearTimeout(late), ok(a)));
      void ended.then(() => (over(), clearTimeout(late), no(new Error("It ended"))));
      say(m(mine));
    });
    const carry = <D extends keyof Carrier>(d: D) => async (o: Parameters<Carrier[D]>[0]): Promise<Awaited<ReturnType<Carrier[D]>>> => {
      const a = await ask((k) => ({ say: "carry", n: k, do: d, with: o }) as ToKb, CARRY_MS);
      if (a.refused !== undefined) throw new KbRefusal(a.refused);
      return a.carried as Awaited<ReturnType<Carrier[D]>>;
    };
    let late: NodeJS.Timeout | undefined;
    const port = await new Promise<number>((ok, no) => {
      late = setTimeout(() => no(new Error("It took too long to start; the server's log may say why")), o.startMs ?? START_MS);
      const unwanted = () => no(new Error("Qixi is stopping"));
      if (stop?.aborted) unwanted();
      stop?.addEventListener("abort", unwanted, { once: true });
      child.on("message", (m: FromKb) => {
        if (m.say === "ready") ok(m.port);
        else if (m.say === "failed") why = m.why;
        else asked.get(m.n)?.(m);
      });
      void ended.then(() => no(new Error(why || "It couldn't start; the server's log says why")));
      say({ say: "begin", id: kb.id, key, signInDir: o.signInDir, members });
    }).catch(async (e: Error) => {
      // Whoever asked hears of it when nothing of it is left: the next start is over the same folder.
      child.kill("SIGTERM");
      const force = setTimeout(() => child.kill("SIGKILL"), o.endMs ?? END_MS);
      await ended;
      clearTimeout(force);
      throw e;
    }).finally(() => clearTimeout(late));
    return {
      port, key, ended, pid: child.pid!,
      busy: async () => {
        // No answer: it works on something, or hangs. Stopping it might lose work; the next look asks again.
        return (await ask((k) => ({ say: "busy", n: k })).catch(() => ({ busy: undefined }))).busy ?? { work: true, waits: false };
      },
      tell: async (members) => void (await ask((k) => ({ say: "members", n: k, members }))),
      carrier: { send: carry("send"), take: carry("take"), leave: carry("leave") },
      // Only ever this child, by the handle Node has for it.
      stop: () => void child.kill("SIGTERM"),
      kill: () => void child.kill("SIGKILL"),
    };
  };
}
