/**
 * A server set up for several knowledge bases (Q0112), started by server-main.ts when QIXI_SEVERAL_KBS=1 (with
 * QIXI_SERVER=1 and its settings). Without that this file isn't loaded.
 *
 * QIXI_KBS_DIR: where new knowledge bases are made (default: `kbs` beside ZHINU_KB, which stays the shared one).
 * QIXI_KB_SLEEP_MINUTES (15): one that nobody used for so long stops until it is opened again.
 * QIXI_KBS_AWAKE: how many run at once at most (default: by the memory they have), 3 or more: the shared one always has its place, and one person at most half of the others.
 * QIXI_KBS_MEMORY_MB: what they may take together; root's script works it out and holds them to it where each is a Linux user of its own (`shares`).
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, statfsSync, writeFileSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Gate } from "@zhinu/server/gate";
import { AccessStore } from "@zhinu/server/access";
import { folderBytes } from "@zhinu/server/limits";
import type { ServerMode } from "@zhinu/server/server-mode";
import { BUILT, REPO } from "../built-files.ts";
import { whoBelongs } from "./belongs.ts";
import { sharedSettingsApart } from "./own-settings.ts";
import { type Front, peopleIn, startFront } from "./front.ts";
import { type Found, found, type KbEntry, KbList, SHARED } from "./kbs.ts";
import { startProcess } from "./spawn.ts";
import { emptyUnit, helper, startUnit } from "./unit.ts";

const MB = 1024 * 1024;
/**
 * What is left to the system and the front, and what each open knowledge base is counted with: one with a live run in it. Measured: 297 MB with an Uno,
 * up to 582 MB with an ESP32-CAM; 200 MB with none.
 */
const KEPT_MB = 1024, EACH_MB = 600;
/** With one place beside the shared one, a single person could hold it and shut everybody else out. */
const LEAST = 3;
export const awakeAtMost = (memory = totalmem(), togetherMb = memory / MB - KEPT_MB): number => Math.max(LEAST, Math.floor(togetherMb / EACH_MB));

/** Where a path really is: of one that isn't there yet, the part that is. */
function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
}

/**
 * Each knowledge base is a Linux user of its own (Q0144), as scripts/server-setup.sh set this server up: QIXI_KB_USERS=1. Their folders are closed to the
 * front, but for one that a project goes through. Settings for tests alone: QIXI_KB_RUN, QIXI_KB_HELPER.
 */
export interface Apart {
  settings: string;
  run: string;
  helper: string;
  carry(kb: { id: string }): string;
  /** What root found when Qixi started: sizes, and who has keys. */
  found(): Map<string, Found>;
}
export function apartSettings(env: NodeJS.ProcessEnv, shared: string): Apart | undefined {
  if (["", "0", undefined].includes(env["QIXI_KB_USERS"])) return undefined;
  if (env["QIXI_KB_USERS"] !== "1") throw new Error(`QIXI_KB_USERS is 1 or not set, not "${env["QIXI_KB_USERS"]}"`);
  const top = dirname(shared), run = env["QIXI_KB_RUN"] || "/run/qixi";
  let text = "";
  try {
    text = readFileSync(join(run, "found"), "utf8");
  } catch {
    // the first start, or it couldn't be measured: nothing is known of their sizes
  }
  const f = found(text);
  return { settings: join(top, "settings"), run, helper: env["QIXI_KB_HELPER"] || "/run/qixi-helper.sock", carry: (kb) => join(top, "carry", kb.id), found: () => f };
}

/** The settings, checked; throws with what is wrong. */
export function severalSettings(env: NodeJS.ProcessEnv): { config: string; shared: string; dir: string; sleepMs: number; max: number; apart?: Apart } {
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
  const max = whole("QIXI_KBS_AWAKE", awakeAtMost(totalmem(), env["QIXI_KBS_MEMORY_MB"] ? whole("QIXI_KBS_MEMORY_MB", 0) : undefined));
  if (max < LEAST) throw new Error(`QIXI_KBS_AWAKE is ${LEAST} or more: the shared knowledge base always has its place, and with one other a single person could keep everybody else out`);
  const apart = apartSettings(env, shared);
  return { config, shared, dir, sleepMs: whole("QIXI_KB_SLEEP_MINUTES", 15) * 60_000, max, ...(apart ? { apart } : {}) };
}

/**
 * What stays free on the disk is room for the next backup, which has all of them (Q0119): a process alone knows only its own.
 * Measured once at the start, as each process did: the nightly backup restarts Qixi. One that isn't the shared one counts up to what one may take, else to
 * a tenth of the disk (chosen): whoever fills theirs doesn't stop the others (Q0144).
 */
export async function withRoom(kbs: KbList, uploadBytes: number, env: NodeJS.ProcessEnv, sizes?: Map<string, Found>): Promise<NodeJS.ProcessEnv> {
  if (env["QIXI_LIMIT_FREE_MB"]) return env;
  const disk = statfsSync(kbs.get(SHARED)!.folder), most = Number(env["QIXI_LIMIT_KB_MB"]) * MB || (disk.blocks * disk.bsize) / 10;
  let bytes = uploadBytes;
  for (const k of [...kbs.list(), ...kbs.deleted()]) {
    const its = sizes ? (sizes.get(k.id)?.bytes ?? 0) : await folderBytes(k.folder);
    bytes += k.id === SHARED ? its : Math.min(its, most);
  }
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

/** `gate`: more for the gate, a made-up service's addresses in a test. */
export async function runFront(server: ServerMode, more: Pick<NonNullable<ConstructorParameters<typeof Gate>[0]>, "endpoints"> = {}): Promise<Front> {
  const s = severalSettings(process.env);
  mkdirSync(s.dir, { recursive: true, mode: 0o700 });
  // With a user for each, root has done it before the front starts.
  const apart = s.apart ? [] : sharedSettingsApart(s.config);
  if (apart.length) console.log(`Qixi: the shared knowledge base's settings have a folder of their own now (kbs/shared): ${apart.length} moved.`);
  const kbs = new KbList({ ...s, ...(s.apart ? { settings: s.apart.settings } : {}) }), store = new AccessStore(s.config), who = whoBelongs(store, kbs);
  const dist = { zhinu: process.env["QIXI_DIST_ZHINU"] ?? BUILT.zhinu, niulang: process.env["QIXI_DIST_NIULANG"] ?? BUILT.niulang };
  const env = withRoom(kbs, server.limits.uploadBytes, process.env, s.apart?.found());
  const gate = new Gate({ server, store, ...more });
  const people = (kb: KbEntry) => peopleIn(gate, kb, who(kb));
  const { DISCORD_ENV } = await import("@zhinu/server/discord-settings");
  const discord = DISCORD_ENV.some((k) => process.env[k]) ? (await import("@zhinu/server/discord")).startDiscord({ dir: s.config, origin: server.origin, several: true }) : undefined;
  const front = await startFront({
    ...(discord ? { discord } : {}),
    ...(s.apart ? { apart: { ...s.apart, empty: emptyUnit({ run: s.apart.run, help: helper(s.apart.helper) }) } } : {}),
    server, kbs, who, dist, sleepMs: s.sleepMs, max: s.max,
    port: Number(process.env["QIXI_PORT"] ?? 5173),
    gate,
    start: s.apart ? startUnit({ run: s.apart.run, help: helper(s.apart.helper), people, freeMb: async () => (await env)["QIXI_LIMIT_FREE_MB"] })
      : startProcess({ program: resolve(import.meta.dirname, "../main.ts"), people, env: () => env }),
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
