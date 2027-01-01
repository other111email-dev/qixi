/**
 * Server mode (Q0059): `QIXI_SERVER=1`, a Qixi on a machine others reach through a proxy. Its settings come from the
 * environment (docs/server.md; the setup script writes them to /etc/qixi/server.env) and are checked before anything
 * listens. A setting that is missing, wrong or would open another way in stops the start:
 *
 *  - everyone signs in; asking for sign-in to be off is refused;
 *  - QIXI_PUBLIC_URL is the one address people use: https, a name. The gate answers no other Host (gate.ts);
 *  - ZHINU_KB names the one knowledge base, which is there already, apart from the program and the sign-in list;
 *  - built pages only: Vite's dev server serves source files;
 *  - never as root, never with the Wi-Fi door (ZHINU_LAN).
 *
 * The limits (limits.ts) hold for everyone but owners: an owner has a terminal on the server and can change them.
 *
 * Only Node's built-in modules here: server-main.ts reads it before it listens.
 */
import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { severalKbs } from "../several.ts";
import { type Operator, operatorOf } from "./operator.ts";

export interface ServerLimits {
  /** Simulations of one person going on at once (a run with many points counts as one, its points take turns). */
  simulations: number;
  /** Programs of one person running live at once (D0532). The computer's own number, over everyone, is in code/runs.ts. */
  liveRuns: number;
  /** The largest message one may send, in bytes. */
  uploadBytes: number;
  /** Open connections of one person: a page has one, and one more for each of its windows on another cell. */
  connections: number;
  /** What one person may write in a day (UTC), in bytes. Undefined: no limit of their own. */
  dayBytes?: number;
  /** Space on the knowledge base's disk that stays free. Undefined: what a backup needs (limits.ts). */
  freeBytes?: number;
  /** What a knowledge base may take on the disk, on a server with several (Q0119), the shared one aside. Undefined: no limit. */
  kbBytes?: number;
}

const MIB = 1024 * 1024;
export const DEFAULT_LIMITS: ServerLimits = {
  // One ngspice fills one core. With one each, the next person's still gets a turn; the owner raises it for a bigger machine.
  simulations: 1,
  // The same: a live run fills up to one core for as long as it plays.
  liveRuns: 1,
  // The largest file Qixi reads back of those an editor's calls write: a cell's ink, 16 MiB (cell-ink-files.ts). A
  // whiteboard is at most 8 MiB, its largest picture 8 MB as sent.
  uploadBytes: 16 * MIB,
  // A choice: two devices with four pages each, each page with three windows on other cells (2 × 4 × 4).
  connections: 32,
};

export interface ServerMode {
  /** "https://qixi.example.com", no slash at the end. */
  origin: string;
  /** Its Host as browsers send it: "qixi.example.com", with the port when it isn't 443. */
  host: string;
  limits: ServerLimits;
  /** Who runs it, for its page /privacy (Q0410). Undefined: nobody has said. */
  operator?: Operator;
  /** QIXI_RULES=later: whoever runs it hasn't read /terms and /privacy yet, so nobody is shown them, or asked to say OK to the rules (Q0420). */
  rulesLater?: true;
}

type Env = Record<string, string | undefined>;

/** A Host header as `ServerMode.host` spells it; undefined: not one. */
export function hostName(host: string | undefined): string | undefined {
  if (!host || /[/\\@?#\s]/.test(host)) return undefined;
  try {
    return new URL(`https://${host}`).host;
  } catch {
    return undefined;
  }
}

function publicAddress(url: string | undefined): { origin: string; host: string } | string {
  if (!url) return "QIXI_PUBLIC_URL is missing: the https address people open, like https://qixi.example.com";
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `QIXI_PUBLIC_URL isn't an address: ${url}`;
  }
  if (u.protocol !== "https:") return `QIXI_PUBLIC_URL has to start with https:// (a proxy in front does the HTTPS): ${url}`;
  if (u.username || u.password || u.pathname !== "/" || u.search || u.hash) return `QIXI_PUBLIC_URL is only https:// and the name, nothing after it: ${url}`;
  const name = u.hostname;
  // Under a local name the server couldn't tell the public's requests from this computer's.
  if (name === "localhost" || name.endsWith(".localhost") || name.startsWith("[") || /^[\d.]+$/.test(name)) return `QIXI_PUBLIC_URL needs the server's public name, not ${name}`;
  return { origin: u.origin, host: u.host };
}

const LIMITS = {
  QIXI_LIMIT_SIMULATIONS: ["simulations", 1],
  QIXI_LIMIT_LIVE_RUNS: ["liveRuns", 1],
  QIXI_LIMIT_UPLOAD_MB: ["uploadBytes", MIB],
  QIXI_LIMIT_CONNECTIONS: ["connections", 1],
  QIXI_LIMIT_DAY_MB: ["dayBytes", MIB],
  QIXI_LIMIT_FREE_MB: ["freeBytes", MIB],
  QIXI_LIMIT_KB_MB: ["kbBytes", MIB],
} as const satisfies Record<string, [keyof ServerLimits, number]>;

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}
const within = (path: string, dir: string) => {
  const r = relative(real(dir), real(path));
  return r === "" || (r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r));
};

/** The settings of server mode; undefined when it is off. Throws with everything that is wrong, one per line. */
export function serverMode(env: Env = process.env, o: { program?: string; uid?: number | undefined } = {}): ServerMode | undefined {
  const on = env["QIXI_SERVER"];
  if (on === undefined || on === "" || on === "0") return undefined;
  const wrong: string[] = [];
  if (on !== "1") wrong.push(`QIXI_SERVER is 1 or not set, not "${on}"`);
  if (env["QIXI_SIGN_IN"] !== undefined && env["QIXI_SIGN_IN"] !== "1") wrong.push("QIXI_SIGN_IN is off: a server never runs without sign-in. Remove the setting");
  if (env["ZHINU_LAN"] === "1") wrong.push("ZHINU_LAN=1 opens a second door on every network of this machine: remove it, people come in through the proxy");
  if (env["QIXI_DEV"] === "1" || (env["QIXI_PAGES"] !== undefined && env["QIXI_PAGES"] !== "built")) wrong.push("A server serves built pages only: remove QIXI_DEV and QIXI_PAGES");
  if ((o.uid ?? process.getuid?.()) === 0) wrong.push("Qixi doesn't run as root: give it a user of its own (scripts/server-setup.sh does)");
  const address = publicAddress(env["QIXI_PUBLIC_URL"]);
  if (typeof address === "string") wrong.push(address);

  const kb = env["ZHINU_KB"], config = env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu");
  if (!kb || !isAbsolute(kb)) wrong.push("ZHINU_KB is missing: the full path of this server's own knowledge base");
  else {
    let there = false;
    try {
      there = statSync(kb).isDirectory();
    } catch {
      /* not there */
    }
    // A mistyped path would otherwise start an empty knowledge base.
    if (!there) wrong.push(`ZHINU_KB isn't a folder: ${kb}`);
    // Files of the knowledge base are readable to the people in it, and its folders to the owner's agents.
    if (within(config, kb) || within(kb, config)) wrong.push(`The knowledge base (${kb}) and Qixi's settings with the sign-in list (${config}) have to be apart`);
    if (o.program && (within(kb, o.program) || within(o.program, kb))) wrong.push(`The knowledge base (${kb}) and the program (${o.program}) have to be apart`);
  }

  const limits: ServerLimits = { ...DEFAULT_LIMITS };
  for (const [name, [key, unit]] of Object.entries(LIMITS)) {
    const v = env[name];
    if (v === undefined || v === "") continue;
    if (!/^[1-9]\d{0,8}$/.test(v)) wrong.push(`${name} is a whole number from 1 up, not "${v}"`);
    else limits[key] = Number(v) * unit;
  }
  if (!severalKbs(env)) delete limits.kbBytes; // the only one is as large as the disk lets it
  const known = new Set<string>(Object.keys(LIMITS));
  for (const name of Object.keys(env)) if (name.startsWith("QIXI_LIMIT_") && !known.has(name)) wrong.push(`${name} isn't a limit Qixi has (there are ${[...known].join(", ")})`);

  const { operator, wrong: unclear } = operatorOf(env);
  wrong.push(...unclear);
  const rules = env["QIXI_RULES"] ?? "";
  if (rules !== "" && rules !== "later") wrong.push(`QIXI_RULES is "later" or not set, not "${rules}"`);
  if (rules === "later" && operator) wrong.push("QIXI_RULES=later goes without QIXI_OPERATOR: who runs the server is said on the pages that it holds back");
  if (wrong.length || typeof address === "string") throw new Error(`Qixi can't start as a server (QIXI_SERVER=1):\n${wrong.map((w) => `  - ${w}`).join("\n")}`);
  return { ...address, limits, ...(operator ? { operator } : {}), ...(rules === "later" ? { rulesLater: true as const } : {}) };
}
