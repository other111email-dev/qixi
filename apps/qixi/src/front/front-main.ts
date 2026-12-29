/**
 * A server set up for several knowledge bases (Q0112), started by server-main.ts when QIXI_SEVERAL_KBS=1 (with
 * QIXI_SERVER=1 and its settings). Without that this file isn't loaded.
 *
 * QIXI_KBS_DIR: where new knowledge bases are made (default: `kbs` beside ZHINU_KB, which stays the shared one).
 * QIXI_KB_SLEEP_MINUTES (15): one that nobody used for so long stops until it is opened again.
 * QIXI_KBS_AWAKE: how many run at once at most (default: by the machine's memory), 3 or more: the shared one always has its place, and one person at most half of the others.
 */
import { mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Gate } from "@zhinu/server/gate";
import { AccessStore } from "@zhinu/server/access";
import { folderBytes } from "@zhinu/server/limits";
import type { ServerMode } from "@zhinu/server/server-mode";
import { BUILT, REPO } from "../built-files.ts";
import { whoBelongs } from "./belongs.ts";
import { type Front, startFront } from "./front.ts";
import { KbList, SHARED } from "./kbs.ts";
import { startProcess } from "./spawn.ts";

const MB = 1024 * 1024;
/** What is left to the system, the front and a simulation, and what each open knowledge base is counted with: chosen, about twice what was measured (Q0112). */
const KEPT_MB = 1024, EACH_MB = 400;
/** With one place beside the shared one, a single person could hold it and shut everybody else out. */
const LEAST = 3;
export const awakeAtMost = (memory = totalmem()): number => Math.max(LEAST, Math.floor((memory / MB - KEPT_MB) / EACH_MB));

/** Where a path really is: of one that isn't there yet, the part that is. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

/** The settings, checked; throws with what is wrong. */
export function severalSettings(env: NodeJS.ProcessEnv): { config: string; shared: string; dir: string; sleepMs: number; max: number } {
  const shared = resolve(env["ZHINU_KB"]!), config = resolve(env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu"));
  const dir = env["QIXI_KBS_DIR"] || join(dirname(shared), "kbs");
  const whole = (name: string, or: number) => {
    const v = env[name];
    if (!v) return or;
    if (!/^[1-9]\d{0,5}$/.test(v)) throw new Error(`${name} is a whole number from 1 up, not "${v}"`);
    return Number(v);
  };
  if (!isAbsolute(dir)) throw new Error(`QIXI_KBS_DIR is a full path, not "${dir}"`);
  const within = (a: string, b: string) => { const r = relative(b, a); return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r)); };
  for (const [what, other] of [["the shared knowledge base", shared], ["Qixi's settings", config], ["the program", REPO]] as const)
    // By their names, and where they really are: a link would put them into the shared one, for everybody there to read.
    if ([[dir, other], [real(dir), real(other)]].some(([a, b]) => within(a!, b!) || within(b!, a!))) throw new Error(`The folder for knowledge bases (${dir}) and ${what} (${other}) have to be apart`);
  const max = whole("QIXI_KBS_AWAKE", awakeAtMost());
  if (max < LEAST) throw new Error(`QIXI_KBS_AWAKE is ${LEAST} or more: the shared knowledge base always has its place, and with one other a single person could keep everybody else out`);
  return { config, shared, dir, sleepMs: whole("QIXI_KB_SLEEP_MINUTES", 15) * 60_000, max };
}

/**
 * What stays free on the disk is room for the next backup, which has all of them (Q0119): a process alone knows only its own.
 * Measured once at the start, as each process did: the nightly backup restarts Qixi.
 */
export async function withRoom(kbs: KbList, uploadBytes: number, env: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  if (env["QIXI_LIMIT_FREE_MB"]) return env;
  let bytes = uploadBytes;
  for (const k of [...kbs.list(), ...kbs.deleted()]) bytes += await folderBytes(k.folder);
  return { ...env, QIXI_LIMIT_FREE_MB: String(Math.ceil(bytes / MB)) };
}

/**
 * The front answers whether or not a knowledge base can be opened. So it opens the shared one at its start and writes down how that
 * went: scripts/server-setup.sh reads it, and goes back from a version that can't.
 */
export async function trySharedOne(front: Pick<Front, "processes">, kbs: KbList, config: string, release = basename(REPO)): Promise<void> {
  const shared = await front.processes.use(kbs.get(SHARED)!).then((l) => (l.done(), true), () => false), file = join(config, "started.json");
  writeFileSync(`${file}.new`, `${JSON.stringify({ schemaVersion: 1, release, shared })}\n`, { mode: 0o600 });
  renameSync(`${file}.new`, file);
}

export async function runFront(server: ServerMode): Promise<Front> {
  const s = severalSettings(process.env);
  mkdirSync(s.dir, { recursive: true, mode: 0o700 });
  const kbs = new KbList(s), store = new AccessStore(s.config), who = whoBelongs(store, kbs);
  const dist = { zhinu: process.env["QIXI_DIST_ZHINU"] ?? BUILT.zhinu, niulang: process.env["QIXI_DIST_NIULANG"] ?? BUILT.niulang };
  const env = withRoom(kbs, server.limits.uploadBytes, process.env);
  const front = await startFront({
    server, kbs, who, dist, sleepMs: s.sleepMs, max: s.max,
    port: Number(process.env["QIXI_PORT"] ?? 5173),
    gate: new Gate({ server, store }),
    start: startProcess({ program: resolve(import.meta.dirname, "../main.ts"), signInDir: s.config, members: who, env: () => env }),
  });
  void trySharedOne(front, kbs, s.config).catch((e: Error) => console.error(`Qixi: how it started couldn't be written: ${e.message}`));
  console.log(`Qixi for ${server.origin}: ${kbs.list().length} knowledge base(s), at most ${s.max} awake at once, each asleep after ${s.sleepMs / 60_000} min without use.`);
  if (!store.hasOwnerDevice()) console.log("No owner is signed in yet. On the server: sudo qixi-server invite <your name> --as owner");
  let ending = false;
  for (const [signal, code] of [["SIGTERM", 143], ["SIGINT", 130]] as const)
    process.on(signal, () => {
      if (ending) return;
      ending = true;
      void front.close().then(() => process.exit(code), () => process.exit(code));
    });
  return front;
}
