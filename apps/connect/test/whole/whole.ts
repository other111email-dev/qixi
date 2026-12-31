/**
 * The pasted line from end to end (Qixi Q0330), by hand and not in the test run: a built Qixi of its own on port 7745, a made-up person in a home folder
 * that is empty but for a stand-in Codex, and a real terminal. All of it is in a bubblewrap in which /home is empty and `systemctl` is a stand-in,
 * so nothing of whoever runs this is seen or changed. Linux, with bubblewrap, gcc, curl and script.
 *
 *   node apps/qixi/src/build-node.ts && node apps/connect/test/whole/whole.ts
 */
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { type Actor, type ChatEvent, connectSession, type SessionClient, setupLine } from "../../../../packages/core/src/index.ts";

const ROOT = resolve(import.meta.dirname, "../../../.."), T = mkdtempSync(join(tmpdir(), "zhinu-whole-")), HOME = join(T, "home"), TRIAL = join(T, "trial"), PORT = 7745, QIXI = `http://127.0.0.1:${PORT}`;
for (const d of [HOME, TRIAL, join(T, "kb"), join(T, "config"), join(T, "serverhome"), join(HOME, ".local/bin"), join(HOME, ".codex")]) mkdirSync(d, { recursive: true });
process.env["ZHINU_CONFIG_DIR"] = join(T, "config");
const { AccessStore } = await import("../../../../packages/server/src/access/store.ts");
let failed = 0;
const check = (what: string, ok: unknown, more?: unknown) => {
  console.log(`${ok ? "ok  " : "BAD "} ${what}${ok || more === undefined ? "" : `\n     ${String(more)}`}`);
  if (!ok) failed++;
};
const until = async (is: () => unknown, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await is()) return true;
  return false;
};

execFileSync("gcc", ["-O1", "-o", join(HOME, ".local/bin/codex"), join(import.meta.dirname, "codex.c")]);
writeFileSync(join(HOME, "secret.txt"), "private");
writeFileSync(join(HOME, ".codex/config.toml"), "model = \"mine\"\n");
writeFileSync(join(HOME, ".codex/AGENTS.md"), "mine");
chmodSync(join(HOME, ".codex"), 0o700);
/** Every file with its size, and what it holds where that is short. */
const all = (d = HOME): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => ((p) => (e.isDirectory() ? [`${relative(HOME, p)}/`, ...all(p)] : [`${relative(HOME, p)} ${e.isFile() ? `${statSync(p).size} ${statSync(p).size < 100 ? readFileSync(p, "utf8") : ""}` : ""}`]))(join(d, e.name))).sort();

let server: ChildProcess | undefined;
const serverLog = () => readFileSync(join(T, "server.log"), "utf8");
async function serverOn() {
  const { openSync } = await import("node:fs");
  const log = openSync(join(T, "server.log"), "a");
  server = spawn(process.execPath, [join(ROOT, "apps/qixi/src/main.ts")], { cwd: ROOT, stdio: ["ignore", log, log], env: { PATH: "/usr/bin:/bin", HOME: join(T, "serverhome"), QIXI_NODE: "built", QIXI_NO_PAGES: "1", QIXI_SIGN_IN: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(T, "kb"), ZHINU_CONFIG_DIR: join(T, "config"), QIXI_CONNECT_FOR: "*" } });
  if (!(await until(() => fetch(`${QIXI}/computer/setup`).then((r) => r.ok, () => false), 60_000))) throw new Error(`The server didn't start:\n${serverLog()}`);
}
async function serverOff() {
  const p = server!, gone = new Promise((r) => p.once("exit", r));
  p.kill();
  await gone;
}

const box = (command: string[], node = true) => ["--bind", "/", "/", "--dev-bind", "/dev", "/dev", "--tmpfs", "/home", "--bind", HOME, "/home/tester", "--tmpfs", "/mnt", "--bind", TRIAL, "/mnt", "--ro-bind", join(import.meta.dirname, "systemctl.sh"), "/usr/bin/systemctl", ...(node ? ["--ro-bind", dirname(dirname(process.execPath)), "/home/node"] : []), "--chdir", "/home/tester", ...command];
const ENV = { HOME: "/home/tester", USER: "tester", LANG: "C.UTF-8", TERM: "dumb", PATH: "/home/node/bin:/home/tester/.local/bin:/usr/bin:/bin" };
/** Types into a shell in a terminal, each answer when its question stands there. */
async function terminal(typed: string, answers: [string, string | (() => Promise<string>)][] = [], ms = 60_000) {
  const p = spawn("bwrap", box(["script", "-qec", "bash --norc -i", "/dev/null"]), { env: ENV, stdio: ["pipe", "pipe", "pipe"] });
  let text = "", from = 0;
  const hear = (d: Buffer) => void (text.length < 50_000 && (text += d));
  p.stdout.on("data", hear);
  p.stderr.on("data", hear);
  const over = new Promise((r) => p.on("close", r));
  p.stdin.write(`${typed}; echo "ended $?."\n`);
  for (const [q, a] of answers) {
    if (!(await until(() => text.indexOf(q, from) >= 0, ms))) {
      check(`the terminal asks "${q}"`, false, text);
      break;
    }
    from = text.indexOf(q, from) + q.length;
    p.stdin.write(`${typeof a === "string" ? a : await a()}\n`);
  }
  const done = await until(() => /ended \d+\./.test(text), ms);
  if (!done) check("the command ends", false, text);
  if (!done) p.stdin.write("\x03\x03\n");
  p.stdin.end("exit\n");
  if (!(await Promise.race([over.then(() => true), new Promise((r) => setTimeout(r, 5000))]))) p.kill();
  return { text: text.replaceAll("\r", ""), code: Number(/ended (\d+)\./.exec(text)?.[1] ?? -1) };
}

let me!: SessionClient, cookie = "";
async function enter() {
  if (!cookie) {
    const store = new AccessStore();
    cookie = `qixi_device_${PORT}=${store.redeem(store.invite({ person: "Tess", level: "editor", by: "whole.ts" }).code, "")!.token}`;
  }
  me = await connectSession(`${QIXI.replace("http", "ws")}/rpc`, { kind: "human", id: "Tess" } as Actor, class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { cookie, origin: QIXI } } as never);
    }
  } as never, 5000);
}
const line = async () => ((r) => setupLine(r.url ?? QIXI, r.code, r.setup!)!)(await me.call("ai.program.code", { computer: true }));
const state = async () => (await me.call("ai.mine", {})).connect;
const ready = (ms = 40_000) => until(async () => (await me.call("ai.mine", {})).ready && (await state())?.connected, ms);
async function ask(text: string) {
  const got: ChatEvent[] = [];
  const off = me.on("chat", ((e: ChatEvent) => got.push(e)) as never) as () => void;
  await me.call("chat.send", { text });
  await until(() => got.some((e) => e.type === "done"), 30_000);
  off();
  return JSON.stringify(got);
}
const door = () => until(() => existsSync(join(HOME, ".config/qixi-connect/door")), 10_000);

try {
  await serverOn();
  await enter();
  const before = all();

  console.log("\n-- not signed in to Codex yet, then both questions, yes");
  const l = await line();
  const got = await terminal(l, [["as Tess? (yes/no)", "yes"], ["goes on by itself when it is ready", async () => (writeFileSync(join(HOME, ".codex/auth.json"), "sign-in"), "")], ["when you sign in to this computer? (yes/no)", "yes"]]);
  console.log(got.text.split("\n").slice(0, 40).map((x) => `     | ${x}`).join("\n"));
  check("the line ends well", got.code === 0 && got.text.includes("Ready. Go back to Qixi"));
  const signedIn = [...before, ".codex/auth.json 7 sign-in"].sort();
  await me.call("ai.choose", { choice: "connect" }).catch(() => undefined);
  await until(async () => (await state())?.connected);
  await me.call("ai.choose", { choice: "connect" });
  check("Qixi sees the computer", await ready());
  const settings = () => readFileSync(join(HOME, ".codex/config.toml"), "utf8"), MINE = "model = \"mine\"\n";
  check("nothing is in Codex's settings that wasn't there", settings() === MINE, settings());
  /** As 0.2.0 left it after a yes. */
  const entry = () => (writeFileSync(join(HOME, ".codex/config.toml"), `${MINE}#qixi {"name":"qixi","enabled":true,"transport":{"type":"stdio","command":"/home/tester/.local/bin/qixi-connect","args":["mcp"]}}\n`), writeFileSync(join(HOME, ".config/qixi-connect/own-codex.json"), JSON.stringify({ command: ["/home/tester/.local/bin/qixi-connect", "mcp"] })));
  check("no secret in the program's unit", !/qixi-computer|qixi-key/.test(readFileSync(join(HOME, ".config/systemd/user/qixi-connect.service"), "utf8")));

  console.log("\n-- one message");
  const a = await ask("hello there");
  check("the answer comes from Codex, in its wall", a.includes("You said: ") && a.includes("hello there") && a.includes("I see no secret"), a);

  console.log("\n-- restarts");
  await terminal("/usr/bin/systemctl --user restart qixi-connect.service");
  check("the program started again", (await door()) && (await ready()) && (await ask("again")).includes("again"));
  const slow = ask("slow one");
  await until(() => readdirSync(join(HOME, ".codex")).includes("hooks.json"), 10_000);
  await serverOff();
  await slow.catch(() => undefined);
  await serverOn();
  await enter();
  check("the server away in the middle of a message and back: the next one is answered", (await ready(90_000)) && (await ask("after")).includes("after"), serverLog().slice(-500));

  console.log("\n-- the used line once more, while it runs");
  const twice = await terminal(l, []);
  check("it says that the code was used", twice.code === 1 && twice.text.includes("This code doesn't work"), twice.text);
  check("and what runs goes on", (await door()) && (await ready()));

  console.log("\n-- an entry in Codex's settings from an earlier version");
  entry();
  const second = await terminal(await line(), [["as Tess? (yes/no)", "yes"], ["when you sign in to this computer? (yes/no)", "no"], ["It runs now, in this window", "^C"]]);
  check("a second line takes it out, and a no starts nothing by itself", second.code === 0 && settings() === MINE && !existsSync(join(TRIAL, "unit.pid")) && !existsSync(join(HOME, ".config/systemd/user/qixi-connect.service")), second.text + settings());
  await terminal("qixi-connect start");
  check("started by hand it answers", (await ready()) && (await ask("third")).includes("third"));
  entry();
  for (const p of (await me.call("ai.programs", {})).programs) await me.call("ai.program.end", { id: p.id });
  check("ended in Qixi: it is out there too", await until(() => settings() === MINE && !existsSync(join(HOME, ".config/qixi-connect/link.json"))), settings());
  const anew = await terminal(await line(), [["as Tess? (yes/no)", "yes"], ["when you sign in to this computer? (yes/no)", "yes"]]);
  check("and a new line connects again", anew.code === 0 && (await ready()));
  entry();

  console.log("\n-- uninstall");
  const gone = await terminal("qixi-connect remove");
  check("remove says so", gone.text.includes("Removed.") && gone.text.includes("as they were"), gone.text);
  const history = [".bash_history"];
  const left = all().filter((f) => !signedIn.includes(f) && !history.some((h) => f.startsWith(h)));
  // Folders that others use too are the system's: the program made them where they were missing.
  check("nothing of it is left but common folders that are empty", left.every((f) => [".config/", ".config/systemd/", ".config/systemd/user/", ".local/share/"].includes(f)), left.join("\n     "));
  check("and what was there is as it was", signedIn.every((f) => all().includes(f)), all().join("\n     "));
  check("nothing runs any more", !existsSync(join(TRIAL, "unit.pid")));
  check("Qixi knows that it is over", await until(async () => !(await state())?.connected));

  console.log("\n-- what goes wrong");
  const clean = all().filter((f) => !f.startsWith(".bash_history"));
  const same = (what: string) => check(`${what}: nothing changed`, JSON.stringify(all().filter((f) => !f.startsWith(".bash_history"))) === JSON.stringify(clean), all().join("\n     "));
  const installed = async (what: string) => {
    await terminal("qixi-connect remove");
    same(`${what}, after remove`);
  };
  const wrong = await terminal((await line()).replace(/"[0-9a-f]{64}/, `"${"0".repeat(64)}`));
  check("a wrong SHA-256 isn't run", wrong.code !== 0 && !wrong.text.includes("Qixi Connect\n"), wrong.text);
  const kept = all().filter((f) => f.startsWith(".qixi-connect-setup"));
  console.log(`     left by it: ${kept.map((k) => k.slice(0, 40)).join() || "nothing"}`);
  check("a wrong SHA-256 leaves at most the file that wasn't run", all().filter((f) => !clean.includes(f) && !f.startsWith(".bash_history") && !f.startsWith(".qixi-connect-setup")).length === 0);

  const late = await line(), people = join(T, "config/access.json"), file = existsSync(people) ? people : readdirSync(join(T, "config")).map((f) => join(T, "config", f)).find((f) => statSync(f).isFile() && readFileSync(f, "utf8").includes('"codes"'))!;
  const f = JSON.parse(readFileSync(file, "utf8")) as { codes: { expires: string }[] };
  for (const c of f.codes) c.expires = new Date(Date.now() - 1000).toISOString();
  writeFileSync(file, JSON.stringify(f, null, 2));
  const old = await terminal(late);
  check("an expired code says so", old.code === 1 && old.text.includes("older than 15 minutes"), old.text);
  await installed("an expired code");

  const none = await line();
  await serverOff();
  const away = await terminal(none);
  check("no server at all: curl says it and nothing runs", away.code !== 0 && away.text.includes("curl"), away.text);
  same("no server");
  await serverOn();
  await enter();
  const half = await terminal(await line(), [["as Tess? (yes/no)", async () => (await serverOff(), "yes")]]);
  console.log(half.text.split("\n").slice(-6).map((x) => `     | ${x}`).join("\n"));
  check("the server gone between the question and the yes: said, and not connected", half.code === 1 && half.text.includes("can't be reached") && !existsSync(join(HOME, ".config/qixi-connect/link.json")), half.text);
  await serverOn();
  await enter();
  const then = await terminal(await line(), [["as Tess? (yes/no)", "yes"], ["(yes/no)", "no"], ["It runs now, in this window", "^C"]]);
  check("a new line then works, and a no starts nothing", then.code === 0 && !existsSync(join(TRIAL, "unit.pid")) && !readFileSync(join(HOME, ".codex/config.toml"), "utf8").includes("qixi"), then.text);
  await installed("a no");
} catch (e) {
  check("the trial went through", false, (e as Error).stack);
} finally {
  if (existsSync(join(HOME, ".local/bin/qixi-connect"))) await terminal("qixi-connect remove");
  if (server && server.exitCode === null) await serverOff();
}
console.log(`\n${failed ? `${failed} went wrong` : "All as it should be"}. Kept: ${T}`);
process.exit(failed ? 1 : 0);
