#!/usr/bin/env node
/** Qixi Connect (Qixi Q0271): the commands. `qixi-connect` alone is the first page. */
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { connect as dial, createServer, type Server } from "node:net";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { CONNECT_AIS, readPairingLine } from "../../../packages/core/src/connect-protocol.ts";
import { findProgram, type Agent, type Host, type Look } from "./agent.ts";
import { agy, RUNS as AGY_RUNS } from "./agy.ts";
import { connect, endLink, pair, Refused, whose, type Status } from "./client.ts";
import { clearUp, codex } from "./codex.ts";
import { installed, uninstall } from "./installed.ts";
import { passOn } from "./mcp.ts";
import { putInCodex, takeOutOfCodex } from "./own-codex.ts";
import { dontStartByItself, startByItself, startsByItself, systemctl, UNIT, wontStay } from "./service.ts";
import { setUp } from "./setup.ts";
import { shown, shownLines } from "./shown.ts";
import { forgetLink, loadLink, ownFolder, pastedAddress, saveLink } from "./store.ts";
import { RULE, wallWorks } from "./wall.ts";

const AGY_ANYWAY = "--antigravity-although-not-proven";
const AGY_OFF = `Off: it can't be proven that Antigravity keeps to Qixi's tools (its own web search and helpers are ended only once they begin; your files and commands are out of its reach). To use it as it is, add ${AGY_ANYWAY}`;
const HELP = `Qixi Connect: your own Codex or Antigravity answers what you write in your Qixi chat, also from your phone.

  qixi-connect          shows what is there and what is missing, and connects
  qixi-connect pair     connects to a Qixi with the line copied there
  qixi-connect status   whether it runs and is connected
  qixi-connect run      runs in this window until Ctrl+C
  qixi-connect start    starts by itself from now on, whenever you sign in to this computer
  qixi-connect codex    lets Codex use Qixi too when you open it yourself (codex off takes that back)
  qixi-connect stop     no longer starts by itself, and ends it now
  qixi-connect remove   ends the connection and forgets everything it kept

  ${AGY_ANYWAY}   with run or start: use Antigravity too
`;

/** From the line that was pasted: not an argument, which others on this computer could read, and nothing that is started from here gets it. */
const given = process.env["QIXI_CONNECT_LINE"];
delete process.env["QIXI_CONNECT_LINE"];
const dir = ownFolder(), host: Host = { home: homedir(), own: dir };
const say = (s = "") => console.log(shownLines(s));
const flags = process.argv.slice(2).filter((a) => a.startsWith("--")), [command = "", ...rest] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const agents = (): Agent[] => (flags.includes(AGY_ANYWAY) ? [codex, agy] : [codex]);

/** Undefined: the input has ended. */
async function ask(question: string): Promise<string | undefined> {
  const io = createInterface({ input: process.stdin, output: process.stdout });
  // At the end of the input there is no answer, and no answer is not a yes.
  const closed = new Promise<undefined>((r) => io.once("close", () => r(undefined)));
  try {
    return (await Promise.race([io.question(question), closed]))?.trim();
  } finally {
    io.close();
  }
}
/** An Enter, pressed while it waited for something else, is no answer: asked again. */
async function yes(q: string): Promise<boolean> {
  for (let a = await ask(`${q} (yes/no) `); a !== undefined; a = await ask("Please type yes or no: ")) if (/^(y|yes|n|no)$/i.test(a)) return /^y/i.test(a);
  return false;
}

/** One at a time, by a socket in its own folder, which also says how it is. A socket that nobody answers is an old one. */
const door = join(dir, "door");
function running(): Promise<Status | undefined> {
  return new Promise((r) => {
    let s = "";
    const c = dial(door).setTimeout(2000).setEncoding("utf8");
    c.on("data", (d) => (s += d)).on("error", () => r(undefined)).on("timeout", () => c.destroy()).on("close", () => {
      try {
        r(JSON.parse(s) as Status);
      } catch {
        r(undefined);
      }
    });
  });
}
async function onlyOne(status: () => Status): Promise<Server | undefined> {
  if (await running()) return undefined;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  rmSync(door, { force: true });
  return new Promise((r, no) => {
    const s = createServer((c) => void c.on("error", () => {}).end(JSON.stringify(status())));
    s.once("error", no).listen(door, () => r(s));
  });
}

function line(l: Look, a: Agent): string {
  const name = CONNECT_AIS[l.ai];
  if (l.off) return `  ${name}: ${l.off}`;
  if (l.state === "ready") return `  ${name}${l.version ? ` ${l.version}` : ""}: ready`;
  if (l.state === "signedOut") return `  ${name}${l.version ? ` ${l.version}` : ""}: there, but not signed in. ${a.signIn}`;
  return `  ${name}: not found. Get it from ${a.from}`;
}
async function found(): Promise<boolean> {
  const wall = wallWorks();
  if (!wall.ok) return say(`  ${wall.says}`), false;
  let ready = false;
  // While it runs it says itself what it found: only one at a time may start Codex.
  const now = await running();
  for (const a of [codex, agy]) {
    // Not even its version is asked: that would start it.
    if (a === agy && !flags.includes(AGY_ANYWAY) && findProgram("agy", host)) {
      say(`  Antigravity: there. ${AGY_OFF}`);
      continue;
    }
    const l = now?.ais.find((x) => x.ai === a.ai) ?? (await a.look(host));
    say(line(l, a));
    if (l.state === "ready" && !l.off) ready = true;
  }
  return ready;
}

/** Its run holds the old connection, and would go on with it. */
const RUNS = "Qixi Connect runs now. End it first (\"qixi-connect stop\", or Ctrl+C in its window), then connect again. The line you copied can still be used.";

async function doPair(from?: string): Promise<boolean> {
  const p = readPairingLine(from ?? (await ask("Paste the line you copied in Qixi (AI list, My computer): ")) ?? "");
  if (!p) return say("That isn't a line from Qixi. It looks like https://…/computer#…"), false;
  const qixi = pastedAddress(p.qixi);
  if (!qixi) return say("That address isn't one of a Qixi. It must start with https:// and hold nothing unusual."), false;
  if (await running()) return say(RUNS), false;
  let who: Awaited<ReturnType<typeof whose>>;
  try {
    who = await whose(qixi, p.code);
  } catch (e) {
    return say(`\n${trouble(e)}`), false;
  }
  const at = qixi.replace(/^https:\/\//, "");
  say(`\nWhoever runs ${at} could then send messages to your AI, too. It reaches Qixi's tools and nothing else on this computer, but it uses up what your plan allows.`);
  if (loadLink(dir)) say("It takes the place of the connection you have now.");
  if (!(await yes(`Connect to ${at}${who ? ` as ${who.person}` : ""}?`))) return say("Nothing was connected."), false;
  try {
    if (await running()) return say(RUNS), false; // Started while the question stood there.
    const old = loadLink(dir), l = await pair(qixi, p.code, hostname().slice(0, 60) || "My computer");
    saveLink(dir, l);
    if (old) await endLink(old).catch(() => {});
    if (who && who.person === l.person) say(`Connected.${l.level === "look" ? " You may only look there, so your AI may too." : ""}`);
    else say(`\nConnected as ${l.person}${l.level === "look" ? ", who may only look there" : ""}. If that isn't you, run "qixi-connect remove" now.`);
    return true;
  } catch (e) {
    say(trouble(e));
    return false;
  }
}
const trouble = (e: unknown) => (e instanceof Refused ? e.message || `Qixi said no (${e.status}).` : `Qixi can't be reached: ${(e as Error).message}`);

const MAIN = fileURLToPath(import.meta.url);
function doStart(): boolean {
  const why = wontStay(MAIN);
  if (why) return say(`It can't start by itself from here: ${why}. Use the copy that stays, or "qixi-connect run" for now.`), false;
  const ok = startByItself(systemctl, process.execPath, MAIN, flags.filter((f) => f === AGY_ANYWAY));
  say(ok ? "It runs now, and starts by itself when you sign in to this computer. \"qixi-connect stop\" ends that." : "This computer didn't take it. Use \"qixi-connect run\" and leave the window open.");
  if (!ok) dontStartByItself(systemctl);
  return ok;
}

async function doRun(): Promise<number> {
  const link = loadLink(dir);
  if (!link) return say("Not connected to a Qixi yet: run \"qixi-connect pair\"."), 0; // 0: a service must not try again and again.
  const wall = wallWorks();
  if (!wall.ok) return say(wall.says), 1;
  let c: ReturnType<typeof connect> | undefined;
  const one = await onlyOne(() => c?.status() ?? { connected: false, says: "Starting.", jobs: 0, ais: [] });
  if (!one) return say("Qixi Connect runs already."), 0;
  rmSync(join(dir, AGY_RUNS), { recursive: true, force: true }); // Of a run that was cut off.
  c = connect({ dir, host, link, agents: agents(), log: (s) => say(`${new Date().toTimeString().slice(0, 8)} ${s}`) });
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => c.stop());
  await c.over;
  one.close();
  rmSync(door, { force: true });
  return 0;
}

async function doStatus() {
  const link = loadLink(dir), now = await running();
  say(link ? `Connected to ${link.qixi} as ${link.person}.` : "Not connected to a Qixi yet.");
  say(now ? `It runs. ${shown(now.says)}${now.jobs ? ` Working on ${Number(now.jobs)}.` : ""}` : "It doesn't run now.");
  say(startsByItself() ? "It starts by itself." : "It doesn't start by itself.");
  say("On this computer:");
  await found();
}

async function first() {
  say("Qixi Connect\n\nYour own AI on this computer answers what you write in your Qixi chat, also from your phone.\n\nOn this computer:");
  const ready = await found();
  if (!ready) return say("\nWhen that is done, start Qixi Connect again.");
  say();
  if (!loadLink(dir) && !(await doPair())) return;
  if ((await running()) && startsByItself()) return say("Ready. In Qixi on your phone, choose \"My computer\" in the AI list.");
  if (wontStay(MAIN) || !(await yes("Start by itself whenever you sign in to this computer?"))) return say("Start it with \"qixi-connect run\" when you want it, and leave the window open.");
  if (doStart()) say("Ready. In Qixi on your phone, choose \"My computer\" in the AI list. This computer must be on and awake.");
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** What Codex starts for Qixi's tools: the installed command, or this very program in a checkout that stays. */
const bridge = () => ((i) => (i ? [i.command, "mcp"] : wontStay(MAIN) ? undefined : [process.execPath, MAIN, "mcp"]))(installed(MAIN));
async function doCodex(): Promise<{ ok: boolean; says: string }> {
  const command = bridge();
  if (!command) return { ok: false, says: `Not from here: ${wontStay(MAIN)}.` };
  try {
    return await putInCodex(host, command);
  } catch (e) {
    return { ok: false, says: (e as Error).message };
  }
}

async function doSetup(): Promise<boolean> {
  let paused = false;
  return setUp({
    say, yes, wait: sleep,
    async look(quiet) {
      const wall = wallWorks();
      const l = wall.ok ? await codex.look(host) : undefined, says = wall.ok ? line(l!, codex) : `  ${wall.says}`;
      if (!quiet) say(says);
      return { ready: !!l && l.state === "ready" && !l.off, says, ...(l && { look: l }) };
    },
    async pause() {
      if (!(await running())) return true;
      if (!startsByItself()) return false;
      paused = true;
      systemctl("stop", UNIT);
      return !(await running());
    },
    goOn: () => void (paused && loadLink(dir) && systemctl("start", UNIT)),
    pair: () => doPair(given),
    start: doStart,
    dont: () => dontStartByItself(systemctl),
    codexToo: async () => (await doCodex()).says,
  });
}

async function doRemove() {
  dontStartByItself(systemctl);
  // Whatever goes wrong with Codex, the connection is ended.
  const out = await takeOutOfCodex(host).catch(() => false);
  const link = loadLink(dir);
  let told = true;
  if (link) await endLink(link).catch((e) => (told = e instanceof Refused && e.status === 401));
  if (link) forgetLink(dir, link.link);
  if (await running()) return say("It is connected no more. It still runs in another window: close that one, then run this again to delete what it kept.");
  await clearUp(host).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
  const here = installed(MAIN);
  if (here) uninstall(here);
  say(`Removed.${told ? "" : " Qixi couldn't be told: end it there too, in the AI list."}${out ? " Codex and Antigravity are as they were." : " Codex still has Qixi in its settings. Take it out with: codex mcp remove qixi"}`);
  if (here && existsSync(RULE)) say(`If you allowed bubblewrap for this, this takes it back: sudo apparmor_parser -R ${RULE} && sudo rm ${RULE}`);
}

const unknown = flags.find((f) => ![AGY_ANYWAY, "--help"].includes(f));
if (unknown) say(`Unknown: ${unknown}\n\n${HELP}`), (process.exitCode = 2);
else if (flags.includes("--help") || command === "help") say(HELP);
else if (command === "") await first();
else if (command === "pair") process.exitCode = (await doPair(rest[0])) ? 0 : 1;
else if (command === "status") await doStatus();
else if (command === "run") process.exit(await doRun());
else if (command === "start") {
  if (!loadLink(dir)) say("Not connected to a Qixi yet: run \"qixi-connect pair\"."), (process.exitCode = 1);
  else process.exitCode = doStart() ? 0 : 1;
} else if (command === "stop") dontStartByItself(systemctl), say((await running()) ? "It no longer starts by itself. It still runs in another window: press Ctrl+C there." : "It doesn't run, and no longer starts by itself.");
else if (command === "remove") await doRemove();
else if (command === "setup") process.exitCode = (await doSetup()) ? 0 : 1;
else if (command === "mcp") await passOn(() => loadLink(dir), process.stdin, process.stdout), process.exit(0);
else if (command === "codex") {
  if (rest[0] === "off") say((await takeOutOfCodex(host).catch(() => false)) ? "Codex no longer has Qixi from here." : "That didn't work. Take it out with: codex mcp remove qixi");
  else if (!loadLink(dir)) say("Not connected to a Qixi yet: run \"qixi-connect pair\"."), (process.exitCode = 1);
  else ((r) => (say(r.says), (process.exitCode = r.ok ? 0 : 1)))(await doCodex());
}
else say(HELP), (process.exitCode = 2);
