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
import { connect, endLink, needsYes, pair, Refused, whose, type Status } from "./client.ts";
import { claude, clearUpClaude } from "./claude.ts";
import { clearUp, codex } from "./codex.ts";
import { unsettledSays } from "./elsewhere.ts";
import { installed, uninstall } from "./installed.ts";
import { takeOutOfCodex } from "./own-codex.ts";
import { wontStay } from "./service.ts";
import { setUp } from "./setup.ts";
import { starter } from "./starter.ts";
import { shown, shownLines } from "./shown.ts";
import { doorOf, forgetLink, loadLink, ownFolder, pastedAddress, saidYes, saveLink, sayYes, stopDoorOf } from "./store.ts";
import { onTrial, RULE, wallWorks } from "./wall.ts";
import { endLeftOnMac } from "./wall-mac.ts";
import { forgetContainers } from "./wall-windows.ts";

const AGY_ANYWAY = "--antigravity-although-not-proven";
const AGY_OFF = `Off: it can't be proven that Antigravity keeps to Qixi's tools (its own web search and helpers are ended only once they begin; your files and commands are out of its reach). To use it as it is, add ${AGY_ANYWAY}`;
const HELP = `Qixi Connect: your own Codex, Claude Code or Antigravity answers what you write in your Qixi chat, also from your phone.

  qixi-connect          shows what is there and what is missing, and connects
  qixi-connect pair     connects to a Qixi with the line copied there
  qixi-connect allow claude   lets the Qixi you are connected to use Claude Code too, where it offers that
  qixi-connect status   whether it runs and is connected
  qixi-connect run      runs in this window until Ctrl+C
  qixi-connect start    starts by itself from now on, whenever you sign in to this computer
  qixi-connect stop     no longer starts by itself, and ends it now
  qixi-connect remove   ends the connection and forgets everything it kept

  ${AGY_ANYWAY}   with run or start: use Antigravity too
`;

/** From the line that was pasted: not an argument, which others on this computer could read, and nothing that is started from here gets it. */
const given = process.env["QIXI_CONNECT_LINE"];
delete process.env["QIXI_CONNECT_LINE"];
// In the trials of macOS and Windows a script may stand in for an AI (Q0480).
const dir = ownFolder(), host: Host = { home: homedir(), own: dir, tell: (s) => say(s), ...(onTrial() && process.platform !== "linux" && { standIn: { reads: [] } }) }, byItself = starter(dir);
const say = (s = "") => console.log(shownLines(s));
const flags = process.argv.slice(2).filter((a) => a.startsWith("--")), [command = "", ...rest] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
/** Claude Code is used only where the Qixi it is connected to offers it (Q0470; client.ts asks that each time). */
const agents = (): Agent[] => [codex, claude, ...(flags.includes(AGY_ANYWAY) ? [agy] : [])];
const claudeOffered = () => !!loadLink(dir)?.more?.includes("claude");
/** And the person said yes to it here. Before that it isn't started, not even to ask its version. */
const claudeAllowed = () => claudeOffered() && saidYes(dir, loadLink(dir)!.qixi, "claude");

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
const door = doorOf(dir), stopDoor = stopDoorOf(dir);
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
  if (!stopDoor) rmSync(door, { force: true });
  return new Promise((r, no) => {
    const s = createServer((c) => void c.on("error", () => {}).end(JSON.stringify(status())));
    s.once("error", no).listen(door, () => r(s));
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Ends the one that runs by itself, and waits until it is gone. */
async function endIt(): Promise<void> {
  byItself.pause?.();
  if (process.platform === "linux" || !(await running())) return; // systemctl has waited by itself.
  if (stopDoor) await new Promise<void>((r) => dial(stopDoor).on("error", () => r()).on("close", () => r()).end("stop"));
  for (let i = 0; i < 150 && (await running()); i++) await sleep(200);
}

function line(l: Look, a: Agent): string {
  const name = CONNECT_AIS[l.ai];
  if (l.off) return `  ${name}: ${l.off}`;
  if (l.state === "ready") return `  ${name}${l.version ? ` ${l.version}` : ""}: ready${l.pays ? `, ${l.pays}` : ""}`;
  if (l.state === "signedOut") return `  ${name}${l.version ? ` ${l.version}` : ""}: there, but not signed in. ${a.signIn}`;
  return `  ${name}: not found. Get it from ${a.from}`;
}
/** Once for each Qixi, at this computer: the server's word alone starts nothing that pairing didn't name. */
async function askClaude(): Promise<boolean> {
  const l = loadLink(dir);
  if (!l || !claudeOffered()) return false;
  if (claudeAllowed()) return true;
  say(`\n${l.qixi.replace(/^https?:\/\//, "")} can use Claude Code on this computer too, with the sign-in and the plan it has here. It then reaches Qixi's tools and nothing else on this computer but the file with its own sign-in. That file can also hold your sign-ins to other services that you connected to Claude Code (MCP servers).`);
  if (!(await yes("Use Claude Code too?"))) return say("Claude Code isn't used. If you want it later: qixi-connect allow claude"), false;
  sayYes(dir, l.qixi, "claude");
  return true;
}
async function doAllow(what: string | undefined): Promise<number> {
  if (what !== "claude") return say("Type: qixi-connect allow claude"), 2;
  if (!loadLink(dir)) return say("Not connected to a Qixi yet: run \"qixi-connect pair\"."), 1;
  if (!claudeOffered()) return say("The Qixi you are connected to doesn't offer Claude Code this way."), 1;
  if (!(await askClaude())) return 1;
  return say("Claude Code may be used now. If Qixi Connect runs, it takes it up within a minute."), 0;
}
async function found(): Promise<boolean> {
  const wall = wallWorks();
  if (!wall.ok) return say(`  ${wall.says}`), false;
  let ready = false;
  // While it runs it says itself what it found: only one at a time may start them.
  const now = await running();
  for (const a of [codex, claude, agy]) {
    if (a === claude && !claudeOffered()) continue; // Not even looked for.
    if (a === claude && !claudeAllowed()) {
      say(`  Claude Code: ${needsYes("claude")}`);
      continue;
    }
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

/** An entry that an earlier version made in the person's own Codex would go on with whatever is connected now (Q0330). */
async function outOfCodex(): Promise<boolean> {
  const out = await takeOutOfCodex(host).catch(() => false);
  if (!out) say("Codex still has Qixi in its settings, from an earlier Qixi Connect. Take it out with: codex mcp remove qixi");
  return out;
}

async function doPair(from?: string): Promise<boolean> {
  const p = readPairingLine(from ?? (await ask("Paste the line you copied in Qixi (Your account, Add an AI): ")) ?? "");
  if (!p) return say("That isn't a line from Qixi. It looks like https://…/computer#…"), false;
  const qixi = pastedAddress(p.qixi);
  if (!qixi) return say("That address isn't one of a Qixi. It must start with https:// and hold nothing unusual."), false;
  if (await running()) return say(RUNS), false;
  await outOfCodex();
  let who: Awaited<ReturnType<typeof whose>>;
  try {
    who = await whose(qixi, p.code);
  } catch (e) {
    return say(`\n${trouble(e)}`), false;
  }
  const at = qixi.replace(/^https:\/\//, "");
  say(`\nWhoever runs ${at} could then send messages to your Codex, too. It reaches Qixi's tools and nothing else on this computer, but it uses up what your plan allows.`);
  if (loadLink(dir)) say("It takes the place of the connection you have now.");
  if (!(await yes(`Connect to ${at}${who ? ` as ${who.person}` : ""}?`))) return say("Nothing was connected."), false;
  try {
    if (await running()) return say(RUNS), false; // Started while the question stood there.
    const old = loadLink(dir), l = await pair(qixi, p.code, hostname().slice(0, 60) || "My computer");
    saveLink(dir, l);
    if (old) await endLink(old).catch(() => {});
    if (who && who.person === l.person) say(`Connected.${l.level === "look" ? " You may only look there, so your AI may too." : ""}`);
    else say(`\nConnected as ${l.person}${l.level === "look" ? ", who may only look there" : ""}. If that isn't you, run "qixi-connect remove" now.`);
    await askClaude();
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
  const ok = byItself.on(process.execPath, MAIN, flags.filter((f) => f === AGY_ANYWAY));
  say(ok ? "It runs now, and starts by itself when you sign in to this computer. \"qixi-connect stop\" ends that." : "This computer didn't take it. Use \"qixi-connect run\" and leave the window open.");
  if (!ok) byItself.off();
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
  // Of a run that was cut off.
  if (process.platform === "darwin") endLeftOnMac(dir);
  rmSync(join(dir, AGY_RUNS), { recursive: true, force: true });
  const log = (s: string) => say(`${new Date().toTimeString().slice(0, 8)} ${s}`);
  if (process.platform !== "linux" && !(await clearUp(host).catch(() => true))) say(unsettledSays("codex"));
  if (!clearUpClaude(host)) say(unsettledSays("claude"));
  c = connect({ dir, host: { ...host, tell: log }, link, agents: agents(), log });
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, () => c.stop());
  const ends = stopDoor ? createServer((s) => void s.on("error", () => {}).on("data", (d) => String(d) === "stop" && (s.end(), c.stop()))).on("error", () => {}).listen(stopDoor) : undefined;
  if ((await c.over) === "ended") await outOfCodex();
  one.close();
  ends?.close();
  if (!stopDoor) rmSync(door, { force: true });
  return 0;
}

async function doStatus() {
  const link = loadLink(dir), now = await running();
  say(link ? `Connected to ${link.qixi} as ${link.person}.` : "Not connected to a Qixi yet.");
  say(now ? `It runs. ${shown(now.says)}${now.jobs ? ` Working on ${Number(now.jobs)}.` : ""}` : "It doesn't run now.");
  say(byItself.is() ? "It starts by itself." : "It doesn't start by itself.");
  say("On this computer:");
  await found();
}

async function first() {
  say("Qixi Connect\n\nYour own AI on this computer answers what you write in your Qixi chat, also from your phone.\n\nOn this computer:");
  const ready = await found();
  if (!ready) return say("\nWhen that is done, start Qixi Connect again.");
  say();
  if (!loadLink(dir) && !(await doPair())) return;
  if ((await running()) && byItself.is()) return say("Ready. In Qixi on your phone, choose it in the chat, by this computer's name.");
  if (wontStay(MAIN) || !(await yes("Start by itself whenever you sign in to this computer?"))) {
    say("It runs now, in this window, until you press Ctrl+C or close it.");
    process.exit(await doRun());
  }
  if (doStart()) say("Ready. In Qixi on your phone, choose it in the chat, by this computer's name. This computer must be on and awake.");
}

async function doSetup(): Promise<boolean> {
  let paused = false;
  return setUp({
    say, yes, wait: sleep,
    async look(quiet) {
      const wall = wallWorks();
      if (!wall.ok) return quiet || say(`  ${wall.says}`), { ready: false, says: `  ${wall.says}`, wants: "Codex" };
      const here = claudeAllowed() ? [codex, claude] : [codex], looks: Look[] = [];
      for (const a of here) looks.push(await a.look(host));
      const says = looks.map((l, i) => line(l, here[i]!)).join("\n"), ready = looks.filter((l) => l.state === "ready" && !l.off);
      if (!quiet) say(says);
      return { ready: ready.length > 0, says, wants: here.map((a) => CONNECT_AIS[a.ai]).join(" or "), answers: ready.map((l) => (l.ai === "codex" ? "ChatGPT" : CONNECT_AIS[l.ai])).join(" and "), off: looks.some((l) => l.off) };
    },
    async pause() {
      if (!(await running())) return true;
      if (!byItself.is()) return false;
      paused = true;
      await endIt();
      return !(await running());
    },
    goOn: () => void (paused && loadLink(dir) && byItself.goOn()),
    pair: () => doPair(given),
    another: claudeAllowed,
    start: doStart,
    dont: () => byItself.off(),
    ...(process.platform === "win32" && { later: "qixi-connect" }),
  });
}

async function doRemove() {
  const itself = byItself.is();
  byItself.off();
  if (itself && process.platform !== "linux") await endIt();
  // Whatever goes wrong with Codex, the connection is ended.
  const out = await outOfCodex();
  const link = loadLink(dir);
  let told = true;
  if (link) await endLink(link).catch((e) => (told = e instanceof Refused && e.status === 401));
  if (link) forgetLink(dir, link.link);
  if (await running()) return say("It is connected no more. It still runs in another window: close that one, then run this again to delete what it kept.");
  const left = [!(await clearUp(host).catch(() => true)) && "codex", !clearUpClaude(host) && "claude"].filter((w) => w === "codex" || w === "claude");
  // It may be the only one that still works: never deleted with the rest.
  if (left.length) return say(`It is connected no more. ${left.map(unsettledSays).join(" ")} The new sign-in is still in ${join(dir, "ai")}. After that, run this again to delete what is left.`);
  if (process.platform === "win32") forgetContainers(["codex", "claude"]);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const here = installed(MAIN);
  if (here) uninstall(here);
  say(`Removed.${told ? "" : " Qixi couldn't be told: end it there too, in Your account."}${out ? " Codex, Claude Code and Antigravity are as they were." : ""}`);
  if (here && existsSync(RULE)) say(`If you allowed bubblewrap for this, this takes it back: sudo apparmor_parser -R ${RULE} && sudo rm ${RULE}`);
}

const unknown = flags.find((f) => ![AGY_ANYWAY, "--help"].includes(f));
if (unknown) say(`Unknown: ${unknown}\n\n${HELP}`), (process.exitCode = 2);
else if (flags.includes("--help") || command === "help") say(HELP);
else if (command === "") await first();
else if (command === "pair") process.exitCode = (await doPair(rest[0])) ? 0 : 1;
else if (command === "allow") process.exitCode = await doAllow(rest[0]);
else if (command === "status") await doStatus();
else if (command === "run") process.exit(await doRun());
else if (command === "start") {
  if (!loadLink(dir)) say("Not connected to a Qixi yet: run \"qixi-connect pair\"."), (process.exitCode = 1);
  else process.exitCode = doStart() ? 0 : 1;
} else if (command === "stop") {
  const itself = byItself.is();
  byItself.off();
  if (itself && process.platform !== "linux") await endIt();
  say((await running()) ? "It no longer starts by itself. It still runs in another window: press Ctrl+C there." : "It doesn't run, and no longer starts by itself.");
} else if (command === "remove") await doRemove();
else if (command === "setup") {
  if (!(await doSetup())) process.exitCode = 1;
  else if (!byItself.is()) process.exit(await doRun()); // Whoever has just connected wants it now.
}
else say(HELP), (process.exitCode = 2);
