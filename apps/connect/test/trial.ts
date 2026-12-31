/**
 * Qixi Connect from the pasted line to its removal, on Windows or a Mac (Qixi Q0480): with a stand-in for Codex and a stand-in for a Qixi on this same computer, no
 * real AI, no account, no secret. All of it lies in one new folder in the person's home, which is deleted at the end; and besides it only the entry that starts it at
 * sign-in is made, and taken away by "qixi-connect remove", as is looked at here. Needs QIXI_CONNECT_TRIAL=1.
 *
 *   node test/trial.ts [--fetch-node]     --fetch-node: this computer's own Node.js is hidden, so that setup asks and gets one from nodejs.org
 */
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type ConnectJob, type ConnectSaid, type NextReply, setupLine, type TellRequest } from "../../../packages/core/src/connect-protocol.ts";
import { buildConnect, CONNECT_FILE_WINDOWS } from "../../qixi/src/build-connect.ts";
import { CODEX } from "./stand-ins.ts";

const win = process.platform === "win32", mac = process.platform === "darwin", fetchNode = process.argv.includes("--fetch-node");
if ((!win && !mac) || process.env["QIXI_CONNECT_TRIAL"] !== "1") throw new Error("Only for the trials on Windows and a Mac, with QIXI_CONNECT_TRIAL=1");
const LABEL = "app.qixi.connect", RUN = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", CODE = "abcd-efgh-jkmn", SIGN_IN = "made-up-sign-in-4711";
const domain = `gui/${process.getuid?.() ?? ""}`, reg = win ? join(process.env["SystemRoot"]!, "System32\\reg.exe") : "";
const atSignIn = () => (win ? spawnSync(reg, ["query", RUN, "/v", "Qixi Connect"], { stdio: "ignore" }).status === 0 : spawnSync("/bin/launchctl", ["print", `${domain}/${LABEL}`], { stdio: "ignore" }).status === 0);
if (atSignIn()) throw new Error("Qixi Connect is installed on this computer already. Nothing was tried, so that it isn't disturbed.");

// Not in the system's folder for temporary files: from there nothing is started at sign-in, on purpose.
const root = realpathSync.native(mkdtempSync(join(realpathSync.native(homedir()), "qixi-trial-")));
// Also when it ends before it has begun.
process.on("exit", () => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    /* said below */
  }
});
const home = join(root, "h"), local = join(root, "l"), temp = join(root, "t"), signIn = join(home, ".codex/auth.json");
/** What is shown may be pasted to others. */
const plain = (s: string) => [root, homedir(), userInfo().username].reduce((t, x) => (x.length > 2 ? t.replaceAll(x, "…") : t), s);
let bad = 0;
function check(what: string, ok: unknown, more = "") {
  if (!ok) bad++;
  console.log(`${ok ? "ok      " : "NOT OK  "}${what}${ok || !more ? "" : `\n${plain(more).trim().split("\n").slice(-25).map((l) => `          ${l}`).join("\n")}`}`);
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(ok: () => unknown, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await ok()) return true;
  return false;
}

// ---------------------------------------------------------------- the stand-in Qixi
const files = join(root, "files"), paths: string[] = [], tells: TellRequest[] = [];
let held: ServerResponse | undefined, away = false, waiting: NextReply | undefined;
const { sha256 } = await buildConnect(resolve(import.meta.dirname, "../../.."), join(files, "setup.sh"), createRequire(import.meta.url).resolve("vitest"));
const sum = win ? createHash("sha256").update(readFileSync(join(files, CONNECT_FILE_WINDOWS))).digest("hex") : sha256;
const server = createServer((req, res) => {
  if (away) return void req.socket.destroy();
  paths.push(req.url!);
  if (req.url === "/computer/setup") return void res.end(readFileSync(join(files, "setup.sh")));
  if (req.url === "/computer/setup.ps1") return void res.end(readFileSync(join(files, CONNECT_FILE_WINDOWS)));
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    const send = (v: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (req.url === "/computer/who") return send({ v: 1, person: "Trial", level: "edit" });
    if (req.url === "/computer/pair") return send({ v: 1, link: `qixi-computer-${"a".repeat(43)}`, key: "qixi-key-0123456789abcdef", mcp: `${qixi}/mcp`, person: "Trial", level: "edit" });
    if (req.url === "/computer/tell") tells.push(JSON.parse(body) as TellRequest);
    if (req.url !== "/computer/next") return send({});
    if (waiting) return send(waiting), void (waiting = undefined);
    held = res;
    const over = setTimeout(() => (held === res && (held = undefined), send({ v: 1, jobs: [], stop: [] })), 20_000);
    res.on("close", () => (clearTimeout(over), held === res && (held = undefined)));
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const qixi = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
function offer(more: Partial<NextReply>) {
  const r: NextReply = { v: 1, jobs: [], stop: [], ...more }, to = held;
  held = undefined;
  if (to) to.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r));
  else waiting = r;
}
const job = (id: string, text: string): ConnectJob => ({ id, chat: "c", ai: "codex", text, minutes: 5 });
const said = (id: string): ConnectSaid[] => [...new Map(tells.filter((t) => t.job === id).map((t) => [t.n, t])).values()].sort((a, b) => a.n - b.n).flatMap((t) => t.said);
const over = (id: string) => said(id).some((s) => s.type === "done" || s.type === "error");
const asks = () => paths.filter((p) => p === "/computer/next").length;

// ---------------------------------------------------------------- the person's computer
for (const d of [join(home, ".local/bin"), join(home, ".codex"), join(home, ".ssh"), local, temp]) mkdirSync(d, { recursive: true });
writeFileSync(join(home, ".local/bin/codex"), `#!/usr/bin/env node\n${CODEX}`);
chmodSync(join(home, ".local/bin/codex"), 0o755);
writeFileSync(signIn, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: SIGN_IN, access_token: SIGN_IN, refresh_token: SIGN_IN, account_id: "a1" }, last_refresh: "2026-12-01T00:00:00Z" }), { mode: 0o600 });
writeFileSync(join(home, ".codex/config.toml"), "mine");
writeFileSync(join(home, ".ssh/id_ed25519"), SIGN_IN);
const list = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true }).map(String).filter((f) => !/Microsoft.Windows.PowerShell|ModuleAnalysisCache|StartupProfile/i.test(f)).sort() : []);
const before = [list(home), list(local)], beside = fetchNode ? "" : dirname(process.execPath);
const env: Record<string, string> = win
  ? { ...(Object.fromEntries(["SystemRoot", "windir", "SystemDrive", "ComSpec", "PATHEXT", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS", "ProgramData", "ProgramFiles", "ALLUSERSPROFILE", "PSModulePath"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))) as Record<string, string>),
      PATH: [beside, `${process.env["SystemRoot"]}\\System32`, process.env["SystemRoot"]!, `${process.env["SystemRoot"]}\\System32\\WindowsPowerShell\\v1.0`].filter(Boolean).join(";"), USERPROFILE: home, LOCALAPPDATA: local, APPDATA: join(root, "r"), TEMP: temp, TMP: temp, QIXI_CONNECT_TRIAL: "1", ...(process.env["QIXI_CONNECT_TRIAL_ADMIN"] && { QIXI_CONNECT_TRIAL_ADMIN: "1" }) }
  : { HOME: home, PATH: [beside, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter(Boolean).join(":"), TMPDIR: temp, LANG: "en_US.UTF-8", QIXI_CONNECT_TRIAL: "1" };

/** Types each answer when its question stands there. */
async function type(program: string, args: string[], answers: [string, string][], more: Record<string, string> = {}, ms = 240_000) {
  const p = spawn(program, args, { env: { ...env, ...more }, cwd: root, stdio: ["pipe", "pipe", "pipe"], windowsHide: true }), left = [...answers];
  let text = "", from = 0;
  const hear = (d: Buffer) => {
    text += d;
    while (left.length && text.indexOf(left[0]![0], from) >= 0) {
      const [q, a] = left.shift()!;
      from = text.indexOf(q, from) + q.length;
      p.stdin.write(`${a}\n`);
      if (!left.length) p.stdin.end();
    }
  };
  p.stdin.on("error", () => {});
  p.stdout.on("data", hear);
  // The stand-in is signed in, so where setup goes on waiting for it, no waiting will help: the wall refused it, say.
  let vain: NodeJS.Timeout | undefined;
  p.stdout.on("data", () => { if (!vain && /This goes on by itself when it is ready/.test(text)) vain = setTimeout(() => ((text += "\n(it waits for an AI that is there already, and was ended)"), p.kill("SIGKILL")), 15_000); });
  p.stderr.on("data", hear);
  p.on("error", (e) => (text += e.message));
  if (!answers.length) p.stdin.end();
  const timer = setTimeout(() => ((text += "\n(it took too long and was ended)"), p.kill("SIGKILL")), ms);
  // "exit", not "close": what it left running may hold on to its output.
  const code = await new Promise<number | null>((r) => (p.on("exit", r), p.on("error", () => r(-1))));
  clearTimeout(timer);
  clearTimeout(vain);
  await wait(300);
  return { code, text };
}
const shell = (line: string, answers: [string, string][]) => (win ? type("powershell.exe", ["-NoProfile", "-Command", line], answers) : type("/bin/zsh", ["-f", "-c", line], answers));
const own = win ? join(local, "qixi-connect") : join(home, "Library/Application Support/qixi-connect"), program = join(own, "program/qixi-connect.mjs"), itsNode = join(own, win ? "program/node.exe" : "program/node/bin/node"), node = () => (existsSync(itsNode) ? itsNode : process.execPath);
const connect = (...a: string[]) => type(node(), [program, ...a], []);
const system = win ? "windows" : "mac", fetched: [string, string][] = fetchNode ? [["(yes/no)", "yes"]] : [];

try {
  const wrong = await shell(setupLine(qixi, CODE, "b".repeat(64), system)!, []);
  check("a file that isn't the one the page means isn't run", !existsSync(own), wrong.text);

  // The file by itself, under another name: by its own it takes itself away.
  const byItself = join(files, "by-itself.ps1");
  if (win) writeFileSync(byItself, readFileSync(join(files, CONNECT_FILE_WINDOWS)));
  if (win && fetchNode) {
    const mute = await type("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", byItself], []);
    check("nobody there to answer is no yes: nothing is fetched", mute.code === 1 && /Nothing was changed/.test(mute.text) && !existsSync(own), mute.text);
  }
  const yes: [string, string][] = [...fetched, ["as Trial? (yes/no)", "yes"], ["sign in to this computer? (yes/no)", "yes"]];
  let set = await shell(setupLine(qixi, CODE, sum, system)!, yes);
  check("the pasted line installs, says whose Qixi it is, asks, and connects", /Connected\./.test(set.text) && /Ready\. Go back to Qixi/.test(set.text), set.text);
  if (!/Ready\./.test(set.text)) {
    // One that waits for an answer goes on for a moment when its window is gone.
    await wait(5000);
    // So that one mistake doesn't hide the rest: the same without the line around it.
    const line = { QIXI_CONNECT_LINE: `${qixi}/computer#${CODE}` };
    set = win ? await type("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", byItself], yes, line) : await type("/bin/sh", [join(files, "setup.sh")], yes, line);
    check("the setup file by itself, without the line around it", /Ready\./.test(set.text), set.text);
  }
  if (!/Ready\./.test(set.text)) throw new Error("Without an AI that is ready there is nothing more to try, so the rest was left out.");
  check("Codex was found and is signed in", /Codex 0\.180\.0: ready/.test(set.text), set.text);
  if (fetchNode) check("Node.js was fetched, and its checksum was right", node() !== process.execPath, set.text);
  check("it is in the list of what starts at sign-in", atSignIn());
  const runs = await until(() => held, 60_000);
  const logAt = win ? join(own, "program/log.txt") : join(own, "data/log.txt"), log = () => (existsSync(logAt) ? readFileSync(logAt, "utf8") : "(no log)");
  check("it runs in the background, and asks Qixi for work", runs, log());
  // It calls itself connected once Qixi has answered.
  const first = asks();
  offer({});
  await until(() => asks() > first, 10_000);
  const status = await connect("status");
  check("it says how it is", /It runs\. Connected\./.test(status.text) && /It starts by itself\./.test(status.text), status.text);

  offer({ jobs: [job("j1", "hello")] });
  check("a message is answered by the AI behind the wall", (await until(() => over("j1"), 90_000)) && JSON.stringify(said("j1")).includes("You said: hello"), `${JSON.stringify(said("j1"))}\n${log()}`);
  offer({ jobs: [job("j2", "renew for real")] });
  await until(() => over("j2"), 90_000);
  check("a sign-in that the AI renewed is the person's own from then on", await until(() => { try { return (JSON.parse(readFileSync(signIn, "utf8")) as { tokens: { refresh_token: string } }).tokens.refresh_token === "renewed"; } catch { return false; } }, 5000), `${JSON.stringify(said("j2"))}\n${log()}`);
  offer({ jobs: [job("j3", "hang")] });
  await until(() => said("j3").length > 0, 90_000);
  offer({ stop: ["j3"] });
  check("Stop ends it", (await until(() => over("j3"), 30_000)) && JSON.stringify(said("j3")).includes("stopped"), `${JSON.stringify(said("j3"))}\n${log()}`);
  check("nothing of the runs is left lying about", await until(() => list(join(own, "data/ai/codex/runs")).length === 0, 10_000), list(join(own, "data/ai/codex/runs")).join("\n"));

  // As when the computer slept: the connection is gone, and for a while there is none.
  away = true;
  server.closeAllConnections();
  await wait(15_000);
  away = false;
  const n = asks();
  check("after a time without a connection it comes back by itself", await until(() => asks() > n, 90_000), log());

  let ended = false;
  if (mac) ended = spawnSync("/bin/launchctl", ["kill", "SIGKILL", `${domain}/${LABEL}`]).status === 0;
  else {
    // Only the one whose words name this trial's own folder.
    const found = spawnSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:QIXI_P) -and $_.CommandLine -match ' \"?run\"?\\s*$' } | ForEach-Object { $_.ProcessId }"], { env: { ...process.env, QIXI_P: program }, encoding: "utf8" }).stdout.trim();
    if (/^\d+$/.test(found) && Number(found) > 4) ended = process.kill(Number(found), "SIGKILL");
    else console.log(`          processes found: ${JSON.stringify(found)}`);
  }
  const m = asks();
  check("cut off, it is started again", ended && (await until(() => asks() > m, 60_000)), log());

  const stop = await connect("stop");
  check("\"stop\" ends it, and it no longer starts at sign-in", /It doesn't run, and no longer starts/.test(stop.text) && !atSignIn(), stop.text);
  const k = asks();
  await wait(14_000);
  check("and it stays ended", asks() === k);
  const start = await connect("start");
  check("\"start\" lets it go on", /It runs now/.test(start.text) && (await until(() => asks() > k, 60_000)), `${start.text}\n${log()}`);
  const gone = await connect("remove");
  check("\"remove\" says so, and tells Qixi", /Removed\./.test(gone.text) && paths.includes("/computer/end"), gone.text);
  check("nothing starts at sign-in any more", !atSignIn());
  await until(() => !existsSync(own), 40_000);
  const extra = [list(home).filter((f) => !before[0]!.includes(f)), list(local).filter((f) => !before[1]!.includes(f))].flat().filter((f) => !/^(Library|Library.LaunchAgents|Library.Application Support|\.local.share|Microsoft|Microsoft.WindowsApps)$/.test(f))
    // Folders that Windows itself makes for whoever is new on it, as this made-up person is.
    .filter((f) => !win || !/^(AppData|AppData.Roaming|Microsoft.Windows|Microsoft.Windows.Caches(.[^\\]*)?)$/.test(f));
  check("all of it is gone, and the person's own files are as they were", !existsSync(own) && !extra.length && before[0]!.every((f) => existsSync(join(home, f))) && readFileSync(join(home, ".codex/config.toml"), "utf8") === "mine", extra.join("\n"));
} catch (e) {
  check("the trial itself went through", false, (e as Error).message.startsWith("Without an AI") ? (e as Error).message : String((e as Error).stack));
} finally {
  // Whatever went wrong above, nothing stays.
  if (atSignIn()) {
    if (win) spawnSync(reg, ["delete", RUN, "/v", "Qixi Connect", "/f"], { stdio: "ignore" });
    else spawnSync("/bin/launchctl", ["bootout", `${domain}/${LABEL}`], { stdio: "ignore" });
  }
  if (existsSync(program)) await connect("remove").catch(() => {});
  server.closeAllConnections();
  server.close();
  for (let i = 0; i < 20 && existsSync(root); i++) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      await wait(1000);
    }
  }
  check("the trial's own folder is deleted", !existsSync(root));
}
console.log(bad ? `\n${bad} not ok` : "\nAll ok");
process.exit(bad ? 1 : 0);
