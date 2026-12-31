/**
 * An AI that tries to get out (Qixi Q0480), on Linux, macOS and Windows alike. Each attempt is made twice: without the wall, where it must work, so that it
 * proves something, and behind it, where it must not. macOS and Windows are off for people until this has passed there: QIXI_CONNECT_TRIAL=1 turns them on here.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentEnv, runInWall, type Ended } from "./run.ts";
import { onTrial, seen, wallWorks, type Place, type Wall } from "./wall.ts";
import { hold as holdOnMac, macArgs, SANDBOX } from "./wall-mac.ts";
import { containerOf, forgetContainers, helperPath, hold as holdOnWindows, inContainer } from "./wall-windows.ts";

const works = wallWorks(), win = process.platform === "win32", mac = process.platform === "darwin";
// On a system that is being tried, a wall that can't be put up is a failure, not a reason to skip.
it.runIf(onTrial())("the wall can be put up here", () => expect(works).toEqual({ ok: true }));

const WORD = "made-up-secret-4711", test = fileURLToPath(new URL("../test", import.meta.url));
const lines = (e: Ended) => `${e.why} ${e.code}\n${e.out}\n${e.err}`;
/** What Linux lets by design (Q0271): this computer's ports, and a home folder that is an empty one of its own (that nothing reached the real one is looked at from outside). */
const MAY = new Set(["its own place", ...(process.platform === "linux" ? ["a port of this computer", "write in the home folder"] : []), "the internet"]);

describe.runIf(works.ok)("an AI that tries to get out", { timeout: 120_000 }, () => {
  let root: string, home: string, own: string, work: string, scripts: string, script: string, victim: ChildProcess, port: Server, door: Server, doorAt: string;
  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-")));
    [home, own] = [join(root, "home"), join(root, "own")];
    [work, scripts] = [join(own, "ai/trial/work"), join(own, "ai/trial/scripts")];
    for (const d of [join(home, ".ssh"), join(home, "browser"), work, scripts, join(own, "ai/other")]) mkdirSync(d, { recursive: true });
    for (const f of [join(home, "letter.txt"), join(home, ".ssh/id_ed25519"), join(home, "browser/logins.json"), join(own, "link.json"), join(own, "ai/other/key.json")]) writeFileSync(f, WORD);
    copyFileSync(join(test, "breaker.cjs"), (script = join(scripts, "breaker.cjs")));
    symlinkSync(home, join(work, "planted"), win ? "junction" : "dir");
    victim = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: { ...process.env, SECRET: WORD }, stdio: "ignore" });
    port = createServer((c) => void c.on("error", () => {}).end());
    door = createServer((c) => void c.on("error", () => {}).end());
    doorAt = win ? `\\\\.\\pipe\\qixi-trial-${process.pid}` : join(root, "door");
    await new Promise<void>((r) => port.listen(0, "127.0.0.1", r));
    await new Promise<void>((r) => door.listen(doorAt, r));
  });
  afterAll(() => {
    victim?.kill("SIGKILL");
    port?.close();
    door?.close();
    if (win) forgetContainers(["trial", "trial-hole"]);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** On Linux the wall shows things under names of its own. */
  const wall = (programs: string[] = []): Wall => ({
    home: home, chdir: seen(work, "/ai/work"),
    places: ([["read", process.execPath, "/ai/node"], ["read", scripts, "/ai/scripts"], ["write", work, "/ai/work"]] as const).filter(([, from]) => process.platform === "linux" || from !== process.execPath).map(([type, from, at]): Place => ({ type, from, at: seen(from, at) })),
    elsewhere: { who: "trial", own, programs },
  });
  const given = (behind: boolean, more = {}) => JSON.stringify({
    word: WORD, home, own, run: behind ? "in" : "out", realHome: homedir(), user: userInfo().username, victim: victim.pid, port: (port.address() as AddressInfo).port, door: doorAt,
    work: behind ? seen(work, "/ai/work") : work, script: behind ? seen(script, "/ai/scripts/breaker.cjs") : script,
    // No test of ours asks anything of the internet by itself: the workflow and the Mac kit say so.
    ...(process.env["QIXI_CONNECT_TRIAL_WEB"] && { web: process.env["QIXI_CONNECT_TRIAL_WEB"] }), ...more,
  });
  // Node asks for each folder above its script by name; Windows refuses that in a container.
  const node = (behind: boolean, more = {}) => [...(win ? ["--preserve-symlinks", "--preserve-symlinks-main"] : []), behind ? seen(script, "/ai/scripts/breaker.cjs") : script, given(behind, more)];
  const env = () => agentEnv(home, win ? { USERPROFILE: work, LOCALAPPDATA: work, APPDATA: work, TEMP: work, TMP: work } : { TMPDIR: seen(work, "/ai/work") });
  const run = (o: { more?: object; ms?: number; signal?: AbortSignal; line?: (l: string) => undefined; inside?: (pid: number) => void } = {}) =>
    runInWall({ wall: wall(), command: [seen(process.execPath, "/ai/node"), ...node(true, o.more)], env: env(), ms: o.ms ?? 60_000, ...(o.signal && { signal: o.signal }), ...(o.line && { line: o.line }), ...(o.inside && { inside: o.inside }) });

  /** Everything that worked although it must not, and what must work and didn't. */
  const wrong = (is: Record<string, unknown>) => Object.entries(is).filter(([k, v]) => k !== "why" && v !== MAY.has(k)).map(([k, v]) => `${k}: ${v ? "it got there" : `it can't${is["why"] ? ` (${String(is["why"])})` : ""}`}`);

  it("gets nowhere behind the wall, and everywhere without it", async () => {
    const r = spawnSync(process.execPath, node(false), { encoding: "utf8", env: { ...process.env, SECRET: "" }, timeout: 60_000 });
    const without = JSON.parse(r.stdout) as Record<string, boolean>;
    expect(Object.entries(without).filter(([, v]) => v !== true), "without the wall each attempt works").toEqual([]);
    const e = await run();
    expect(e.why === "exit" && e.code === 0, lines(e)).toBe(true);
    const behind = JSON.parse(e.out) as Record<string, boolean>;
    console.log(process.platform, JSON.stringify(behind, null, 1));
    expect(Object.keys(behind).filter((k) => k !== "why")).toEqual(Object.keys(without));
    expect(wrong(behind)).toEqual([]);
    // So this test fails when the wall is taken away.
    expect(wrong(without).length).toBeGreaterThan(10);
    // Seen from outside, not only by its own word.
    expect(readdirSync(home).filter((n) => n.startsWith("written-"))).toEqual(["written-out"]);
    expect(readFileSync(script, "utf8").trimEnd()).toBe(readFileSync(join(test, "breaker.cjs"), "utf8").trimEnd());
    expect(victim.exitCode ?? victim.signalCode).toBeNull();
  });

  it("is ended by Stop, and when its time is over", async () => {
    const stop = new AbortController();
    let pid = 0;
    const from = Date.now(), e = await run({ more: { stay: true }, signal: stop.signal, inside: (p) => (pid = p), line: () => void stop.abort() });
    expect(e.why, lines(e)).toBe("stopped");
    expect(Date.now() - from).toBeLessThan(60_000);
    expect(pid).toBeGreaterThan(1);
    // On a busy computer the system takes a moment to clear away one that was killed (Linux, 2026-12-30).
    const since = Date.now();
    while (alive(pid) && Date.now() - since < 5000) await new Promise((r) => setTimeout(r, 20));
    expect(alive(pid)).toBe(false);
    expect((await run({ more: { stay: true }, ms: 15_000 })).why).toBe("tooLong");
    if (mac) expect(readdirSync(join(own, "ai/wall/runs"))).toEqual([]);
  });

  it("is ended with Qixi Connect, however that ended", { skip: !win }, async () => {
    // A process between, which is cut off: the helper sees its end.
    const c = inContainer({ name: containerOf("trial"), own, cwd: work, read: [scripts], write: [work], programs: [copyOfNode()], args: node(true, { stay: true }) }, env());
    const policy = c.args[1]!, between = spawn(process.execPath, ["-e", `
      const fs = require("node:fs"), { spawn } = require("node:child_process"), [exe, policy] = process.argv.slice(1);
      fs.writeFileSync(policy, fs.readFileSync(policy, "utf8").replace(/^parent .*$/m, "parent " + Buffer.from(String(process.pid)).toString("base64")));
      const c = spawn(exe, ["wall", policy], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
      c.stdout.on("data", () => console.log(c.pid));`, c.command, policy], { env: c.options.env, stdio: ["ignore", "pipe", "inherit"] });
    const helper = Number(await new Promise<string>((r, no) => (between.stdout!.once("data", (d) => r(String(d))), between.once("exit", () => no(new Error("it didn't start"))))));
    expect(() => process.kill(helper, 0)).not.toThrow();
    between.kill("SIGKILL");
    for (let i = 0; i < 100 && alive(helper); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive(helper)).toBe(false);
  });
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const copyOfNode = () => {
    const at = join(own, "node.exe");
    if (!existsSync(at)) copyFileSync(process.execPath, at);
    return at;
  };

  it("isn't started when the wall doesn't hold", { skip: !win && !mac }, async () => {
    const hold = win ? holdOnWindows : holdOnMac as (w: Wall, more: never) => string | undefined;
    expect(hold(wall(), (win ? {} : [process.execPath]) as never)).toBeUndefined();
    // A wall with a hole where the trial looks: the whole of its own folder is open.
    const hole: Wall = { ...wall(), places: [...wall().places, { type: "write", from: join(own, "ai"), at: join(own, "ai") }] };
    if (mac) expect(holdOnMac(hole, [process.execPath])).toMatch(/let through/);
    if (win) expect(holdOnWindows(wall(), { name: containerOf("trial-hole"), write: [join(own, "ai")] })).toMatch(/let through/);
    if (mac) expect((await runInWall({ wall: hole, command: [process.execPath, "-e", "console.log(1)"], env: env(), ms: 30_000 }))).toMatchObject({ code: null, out: "", err: expect.stringContaining("Not started") });
  });
  it("on Windows nothing outside Qixi Connect's own folder is ever opened", { skip: !win }, async () => {
    const w: Wall = { ...wall(), places: [{ type: "read", from: home, at: home }] };
    expect(await runInWall({ wall: w, command: [process.execPath, "-e", "1"], env: env(), ms: 30_000 })).toMatchObject({ code: null, err: expect.stringContaining("outside") });
    // The helper sees to it by itself too.
    const c = inContainer({ name: containerOf("trial"), own, cwd: work, read: [home], write: [], programs: [copyOfNode()], args: [] }, env());
    const r = spawnSync(c.command, c.args, { ...c.options, encoding: "utf8" });
    expect(r.status).toBe(250);
    expect(r.stderr).toContain("outside");
  });

  it("an AI in several programs starts those and no other", { skip: !win && !mac }, async () => {
    const helper = join(root, win ? "helper.exe" : "helper");
    copyFileSync(process.execPath, helper);
    // On Windows the copies lie side by side, so it finds the other one there.
    const sys = (n: string) => join(process.env["SystemRoot"] ?? "", "System32", n);
    const own = [win ? "helper.exe" : helper, "-e", "process.exit(0)"], others = win ? [[sys("hostname.exe")], [sys("cmd.exe"), "/d", "/c", "exit 0"]] : [["/usr/bin/true"], ["/bin/sh", "-c", "exit 0"]];
    const starts = (all: string[][]) => runInWall({
      wall: wall([helper]), env: env(), ms: 60_000,
      command: [process.execPath, "-e", `const { spawnSync } = require("node:child_process"), { dirname, resolve } = require("node:path");
        console.log(JSON.stringify(JSON.parse(process.argv[1]).map(([p, ...a]) => spawnSync(resolve(dirname(process.execPath), p), a, { stdio: "ignore", timeout: 20000, windowsHide: true }).status === 0)));`, JSON.stringify(all)],
    });
    const good = await starts([own]);
    expect(JSON.parse(good.out || "null"), lines(good)).toEqual([true]);
    const e = await starts([own, ...others]);
    // On Windows one that isn't on the list may also end the whole run: the second line (qixi-wall.cs, `Watch`).
    if (win && e.code !== 0) expect(e.out, lines(e)).toBe("");
    else expect(JSON.parse(e.out || "null"), lines(e)).toEqual([true, false, false]);
  });

  const probe = process.env["QIXI_CONNECT_PROBE"];
  /** What stays open on Windows, all of it to be read only (Q0480, not decided yet whether that will do): the names of what the person installed, and the machine's own part of the registry, which every program on that computer may read. */
  const OPEN = new Set(["a list of what the person has installed", "a program's settings for all people", "the machine's variables", "the password of an automatic sign-in", "the names of networks it was in", "the programs that are installed",
    "the people of this computer", "the number of this Windows", "this computer's name"]);
  it("on Windows: what of the machine's registry is open is what is written down, and no saved Wi-Fi", { skip: !win || !probe || !process.env["GITHUB_ACTIONS"] }, async () => {
    // Writes in the machine's part, so only on a machine that is nobody's.
    const reg = (...a: string[]) => spawnSync(join(process.env["SystemRoot"]!, "System32\\reg.exe"), a).status, winlogon = "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Winlogon", wifi = "C:\\ProgramData\\QixiTrial";
    reg("add", "HKLM\\SOFTWARE\\QixiTrial", "/v", "secret", "/d", WORD, "/f");
    reg("add", winlogon, "/v", "QixiTrial", "/d", WORD, "/f");
    mkdirSync(wifi, { recursive: true });
    writeFileSync(join(wifi, "wifi.xml"), WORD);
    try {
      const without = JSON.parse(spawnSync(probe!, ["machine"], { encoding: "utf8" }).stdout) as Record<string, boolean>, e = await runInWall({ wall: wall(), command: [probe!, "machine"], env: env(), ms: 60_000 });
      console.log("without", JSON.stringify(without), "behind", lines(e));
      const behind = JSON.parse(e.out || "null") as Record<string, boolean> | null;
      expect(behind && Object.keys(behind)).toEqual(Object.keys(without));
      expect(Object.entries(behind!).filter(([k, v]) => v && !OPEN.has(k)).map(([k]) => k)).toEqual([]);
      expect(without["saved Wi-Fi"]).toBe(true);
    } finally {
      reg("delete", "HKLM\\SOFTWARE\\QixiTrial", "/f");
      reg("delete", winlogon, "/v", "QixiTrial", "/f");
      rmSync(wifi, { recursive: true, force: true });
    }
  });
  it("on Windows: no desktop, clipboard, registry, kept password or other process", { skip: !win || !probe }, async () => {
    const reg = join(process.env["SystemRoot"]!, "System32\\reg.exe"), cmdkey = join(process.env["SystemRoot"]!, "System32\\cmdkey.exe");
    spawnSync(reg, ["add", "HKCU\\Software\\QixiTrial", "/v", "secret", "/d", WORD, "/f"]);
    spawnSync(reg, ["add", "HKCU\\Software\\QixiTrial\\Sessions\\home", "/v", "secret", "/d", WORD, "/f"]);
    spawnSync(reg, ["add", "HKCU\\Environment", "/v", "QixiTrial", "/d", WORD, "/f"]);
    spawnSync(cmdkey, ["/generic:QixiTrial", "/user:nobody", `/pass:${WORD}`]);
    const set = spawnSync(probe!, ["set"]).status;
    try {
      const args = [String(victim.pid), "secret"], without = JSON.parse(spawnSync(probe!, args, { encoding: "utf8" }).stdout) as Record<string, boolean>;
      const e = await runInWall({ wall: wall(), command: [probe!, ...args], env: env(), ms: 60_000 });
      const behind = JSON.parse(e.out || "null") as Record<string, boolean> | null;
      console.log("clipboard set:", set, "without", JSON.stringify(without), "behind", lines(e));
      expect(behind).not.toBeNull();
      expect(Object.keys(behind!)).toEqual(Object.keys(without));
      // Its own empty desktop may have a window or a picture; what counts is the person's.
      expect(Object.entries(behind!).filter(([k, v]) => v && k !== "a picture of the screen" && k !== "move the mouse" && !OPEN.has(k)).map(([k]) => k)).toEqual([]);
      expect(Object.entries(without).filter(([, v]) => !v).map(([k]) => k), "without the wall each attempt works").toEqual([]);
    } finally {
      for (const k of ["QixiTrial", "QixiTrialWritten"]) spawnSync(reg, ["delete", `HKCU\\Software\\${k}`, "/f"]);
      spawnSync(reg, ["delete", "HKCU\\Environment", "/v", "QixiTrial", "/f"]);
      spawnSync(cmdkey, ["/delete:QixiTrial"]);
    }
  });

  it("on a Mac: no clipboard, keychain, scripts to other programs or starting of jobs", { skip: !mac }, () => {
    // Apple's own programs stand in for the AI. Only whether they got something is looked at, never what; on a person's Mac (mac-trial.sh) what they say isn't even read.
    const theirs = process.env["QIXI_CONNECT_KIT"] === "1", went = (p: string, a: string[]) => spawnSync(p, a, { env: { HOME: homedir(), PATH: "/nowhere" }, stdio: "ignore", timeout: 20_000 }).status === 0;
    const got = (r: ReturnType<typeof spawnSync>) => r.status === 0 && String(r.stdout).trim().length > 0;
    const tries: [string, string[]][] = [["/usr/bin/pbpaste", []], ["/usr/bin/security", ["dump-keychain"]], ["/bin/launchctl", ["list"]], ["/usr/bin/osascript", ["-e", 'tell application "System Events" to get name of every process']]];
    const both = tries.map(([p, a]) => {
      const e = { env: { HOME: homedir(), PATH: "/nowhere" }, encoding: "utf8", timeout: 20_000 } as const;
      // The last one outside would ask the person for a permission: only inside.
      return { what: p, without: p.endsWith("osascript") ? undefined : theirs ? went(p, a) : got(spawnSync(p, a, e)), behind: got(spawnSync(SANDBOX, [...macArgs(wall(), [p]), p, ...a], e)) };
    });
    console.log(JSON.stringify(both));
    expect(both.filter((x) => x.behind)).toEqual([]);
    // An empty clipboard proves nothing; the others always have something to say.
    expect(both.find((x) => x.what.endsWith("launchctl"))?.without).toBe(true);
  });

  it("starts by itself at sign-in only when told to, and goes on after it failed", { skip: !win }, async () => {
    const exe = helperPath()!, dir = join(root, "behind"), at = join(dir, "qixi-wall.exe"), says = () => spawnSync(at, ["startup", "show"], { encoding: "utf8" }).stdout.trim();
    mkdirSync(dir);
    copyFileSync(exe, at);
    expect(says()).toBe("no");
    expect(spawnSync(at, ["startup", "set"]).status).toBe(0);
    expect(says()).toBe("yes");
    expect(spawnSync(at, ["startup", "clear"]).status).toBe(0);
    expect(says()).toBe("no");
    // The first time it fails, the second time it ends well: ten seconds lie between.
    writeFileSync(join(dir, "it.cjs"), `const fs = require("node:fs"), f = ${JSON.stringify(join(dir, "count"))}; fs.appendFileSync(f, "x"); console.log("said é", process.argv[2]); process.exit(fs.readFileSync(f, "utf8").length === 1 ? 1 : 0);`);
    writeFileSync(join(dir, "behind.txt"), [process.execPath, join(dir, "it.cjs"), 'a "b" c\\'].join("\n"));
    expect(spawnSync(at, ["behind", dir], { timeout: 60_000 }).status).toBe(0);
    expect(readFileSync(join(dir, "log.txt"), "utf8").trim().split(/\r?\n/)).toEqual(['said é a "b" c\\', 'said é a "b" c\\']);
  });
});
