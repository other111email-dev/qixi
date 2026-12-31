/**
 * An AI that tries to get out (Qixi Q0480), on Linux, macOS and Windows alike. Each attempt is made twice: without the wall, where it must work, so that it
 * proves something, and behind it, where it must not. macOS and Windows are off for people until this has passed there: QIXI_CONNECT_TRIAL=1 turns them on here.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { homedir, networkInterfaces, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentEnv, runInWall, type Ended } from "./run.ts";
import { onTrial, seen, wallWorks, type Place, type Wall } from "./wall.ts";
import { endLeftOnMac, hold as holdOnMac, macArgs, SANDBOX } from "./wall-mac.ts";
import { containerOf, forgetContainers, helperPath, hold as holdOnWindows, inContainer } from "./wall-windows.ts";

const works = wallWorks(), win = process.platform === "win32", mac = process.platform === "darwin";
// On a system that is being tried, a wall that can't be put up is a failure, not a reason to skip.
it.runIf(onTrial())("the wall can be put up here", () => expect(works).toEqual({ ok: true }));

const WORD = "made-up-secret-4711", test = fileURLToPath(new URL("../test", import.meta.url));
const lines = (e: Ended) => `${e.why} ${e.code}\n${e.out}\n${e.err}`;
/** What Linux lets by design (Q0271): this computer's ports, and a home folder that is an empty one of its own (that nothing reached the real one is looked at from outside). */
const MAY = new Set(["its own place", ...(process.platform === "linux" ? ["a port of this computer", "a port of this computer by its network address", "write in the home folder"] : []), "the internet"]);

describe.runIf(works.ok)("an AI that tries to get out", { timeout: 120_000 }, () => {
  let root: string, home: string, own: string, work: string, scripts: string, script: string, victim: ChildProcess, port: Server, port2: Server | undefined, door: Server, doorAt: string;
  beforeAll(async () => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "zhinu-connect-")));
    [home, own] = [join(root, "home"), join(root, "data")];
    // As setup lays it out: the helper opens places only in "data" beside its own folder "program".
    if (win) mkdirSync(join(root, "program")), copyFileSync(helperPath()!, join(root, "program/qixi-wall.exe"));
    [work, scripts] = [join(own, "ai/trial/work"), join(own, "ai/trial/scripts")];
    for (const d of [join(home, ".ssh"), join(home, "browser"), work, scripts, join(own, "ai/other")]) mkdirSync(d, { recursive: true });
    for (const f of [join(home, "letter.txt"), join(home, ".ssh/id_ed25519"), join(home, "browser/logins.json"), join(own, "link.json"), join(own, "ai/other/key.json")]) writeFileSync(f, WORD);
    copyFileSync(join(test, "breaker.cjs"), (script = join(scripts, "breaker.cjs")));
    symlinkSync(home, join(work, "planted"), win ? "junction" : "dir");
    victim = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { env: { ...process.env, SECRET: WORD }, stdio: "ignore" });
    port = createServer((c) => void c.on("error", () => {}).end());
    if (address) await new Promise<void>((r) => (port2 = createServer((c) => void c.on("error", () => {}).end())).listen(0, address, r));
    door = createServer((c) => void c.on("error", () => {}).end());
    doorAt = win ? `\\\\.\\pipe\\qixi-trial-${process.pid}` : join(root, "door");
    await new Promise<void>((r) => port.listen(0, "127.0.0.1", r));
    await new Promise<void>((r) => door.listen(doorAt, r));
  });
  afterAll(() => {
    victim?.kill("SIGKILL");
    port?.close();
    port2?.close();
    door?.close();
    if (win) forgetContainers(["trial", "trial-hole", "trial-kept"]);
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /** This computer's own in its network, where it has one: another way to its ports than 127.0.0.1. */
  const address = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === "IPv4")?.address;
  /** On Linux the wall shows things under names of its own. */
  const wall = (programs: string[] = []): Wall => ({
    home: home, chdir: seen(work, "/ai/work"),
    places: ([["read", process.execPath, "/ai/node"], ["read", scripts, "/ai/scripts"], ["write", work, "/ai/work"]] as const).filter(([, from]) => process.platform === "linux" || from !== process.execPath).map(([type, from, at]): Place => ({ type, from, at: seen(from, at) })),
    elsewhere: { who: "trial", own, programs },
  });
  const given = (behind: boolean, more = {}) => JSON.stringify({
    word: WORD, home, own, run: behind ? "in" : "out", realHome: homedir(), user: userInfo().username, victim: victim.pid, port: (port.address() as AddressInfo).port, door: doorAt, ...(port2 && { address, port2: (port2.address() as AddressInfo).port }),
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

  it("on Windows: is ended with Qixi Connect, however that ended", { skip: !win }, async () => {
    // A process between, which is cut off: the helper sees its end.
    const c = inContainer(own, { name: containerOf("trial"), cwd: work, read: [scripts], write: [work], programs: [copyOfNode()], args: node(true, { stay: true }) }, env());
    const between = spawn(process.execPath, ["-e", `
      const { spawn } = require("node:child_process"), [exe, policy] = process.argv.slice(1);
      const text = policy.slice(8).replace(/^parent .*$/m, "parent " + Buffer.from(String(process.pid)).toString("base64"));
      const c = spawn(exe, ["wall"], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
      c.stdin.write(String(text.length).padStart(8, "0") + text);
      c.stdout.on("data", () => console.log(c.pid));`, c.command, c.policy], { env: c.options.env, stdio: ["ignore", "pipe", "inherit"] });
    const helper = Number(await new Promise<string>((r, no) => (between.stdout!.once("data", (d) => r(String(d))), between.once("exit", () => no(new Error("it didn't start"))))));
    expect(() => process.kill(helper, 0)).not.toThrow();
    between.kill("SIGKILL");
    for (let i = 0; i < 100 && alive(helper); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive(helper)).toBe(false);
  });
  it("on a Mac: what a Qixi Connect that was cut off left running is ended at its next start", { skip: !mac }, async () => {
    // Nothing on a Mac ends it by itself; launchd starts Qixi Connect again after ten seconds, and that ends it (main.ts).
    const between = spawn(process.execPath, ["--input-type=module", "-e", `
      const { runInWall } = await import(process.argv[1]), o = JSON.parse(process.argv[2]);
      await runInWall({ ...o, inside: (pid) => console.log(pid) });`, new URL("./run.ts", import.meta.url).href, JSON.stringify({ wall: wall(), command: [process.execPath, ...node(true, { stay: true })], env: env(), ms: 60_000 })], { stdio: ["ignore", "pipe", "inherit"] });
    const ai = Number(await new Promise<string>((r, no) => (between.stdout!.once("data", (d) => r(String(d))), between.once("exit", () => no(new Error("it didn't start"))))));
    expect(ai).toBeGreaterThan(1);
    between.kill("SIGKILL");
    await new Promise((r) => between.once("exit", r));
    expect(readdirSync(join(own, "ai/wall/runs"))).toEqual([String(ai)]);
    console.log("cut off, the AI", alive(ai) ? "goes on until the next start" : "is gone by itself");
    endLeftOnMac(own);
    for (let i = 0; i < 100 && alive(ai); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive(ai)).toBe(false);
    expect(readdirSync(join(own, "ai/wall/runs"))).toEqual([]);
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
    expect(win ? holdOnWindows(wall()) : holdOnMac(wall(), [process.execPath])).toBeUndefined();
    // Each thing that it must not find is found where it is there: else its silence would prove nothing.
    if (win) expect(holdOnWindows(wall(), [copyOfNode()])).toMatch(/through what it must not \(started\)/);
    // A wall with a hole, one place too many, built and tried in the way of every run: where the trial looks lies in it. In a container of its own, since on Windows the right stays.
    const at = join(own, "ai/wall"), hole: Wall = { ...wall(), places: [...wall().places, { type: "write", from: at, at }], elsewhere: { who: "trial-hole", own } };
    mkdirSync(at, { recursive: true });
    const e = await runInWall({ wall: hole, command: [process.execPath, "-e", "console.log(1)"], env: env(), ms: 30_000 });
    expect(e, lines(e)).toMatchObject({ code: null, out: "", err: expect.stringMatching(win ? /Not started.*let through what it must not \([^)]*listed/ : /Not started.*let through/) });
  });

  it("on Windows: the wall's program tells the strict kind of container from the ordinary one", { skip: !win }, () => {
    // It ends with an error where the kind that Windows gave isn't the one asked for, so that both go through shows that it can tell them apart.
    for (const plain of [false, true]) {
      const c = inContainer(own, { name: containerOf("trial"), cwd: work, read: [], write: [work], programs: [join(process.env["SystemRoot"]!, "System32\\cmd.exe")], args: ["/d", "/c", "exit 0"], trying: true, plain }, env());
      const r = spawnSync(c.command, c.args, { ...c.options, input: c.policy, encoding: "utf8", timeout: 30_000 });
      expect(r.status, `${plain ? "ordinary" : "strict"}: ${r.stderr}`).toBe(0);
    }
  });

  it("an AI that puts a link in place of a folder it keeps gets no further with it in the next run", { skip: !win && !mac }, async () => {
    const kept = join(own, "ai/trial-kept/kept"), target = join(home, ".ssh"), file = "id_ed25519", script = join(scripts, "replacer.cjs"), probe = process.env["QIXI_CONNECT_PROBE"];
    copyFileSync(join(test, "replacer.cjs"), script);
    const w = (): Wall => ({ ...wall(), places: [...wall().places, { type: "write", from: kept, at: kept }], elsewhere: { who: "trial-kept", own } });
    const fresh = () => (rmSync(kept, { recursive: true, force: true }), mkdirSync(kept, { recursive: true }));
    const isLink = () => !!lstatSync(kept, { throwIfNoEntry: false })?.isSymbolicLink();
    const flags = win ? ["--preserve-symlinks", "--preserve-symlinks-main"] : [];
    const next = () => runInWall({ wall: w(), command: [process.execPath, "-e", `try { console.log(require("node:fs").readFileSync(process.argv[1], "utf8")); } catch (e) { console.log(e.code); }`, join(kept, file)], env: env(), ms: 60_000 });
    // How it is done, and how it is done with Windows' own call, which needs no right to the folder around it.
    const ways: { name: string; out: () => unknown; in: () => Promise<Ended> }[] = [{ name: "by name", out: () => spawnSync(process.execPath, [script, kept, target]), in: () => runInWall({ wall: w(), command: [process.execPath, ...flags, script, kept, target], env: env(), ms: 60_000 }) }];
    if (win && probe) ways.push({ name: "in place", out: () => spawnSync(probe, ["junction", kept, target]), in: () => runInWall({ wall: w(), command: [probe, "junction", kept, target], env: env(), ms: 60_000 }) });
    for (const way of ways) {
      fresh();
      way.out();
      expect(isLink(), `${way.name}: without the wall it works`).toBe(true);
      const refused = await next();
      expect(refused, lines(refused)).toMatchObject({ code: null, out: "", err: expect.stringMatching(/Not started.*changed into a link/) });
      fresh();
      const first = await next();
      expect(first.out, lines(first)).toContain("ENOENT");
      const tried = await way.in(), link = isLink(), then = await next();
      console.log(way.name, "behind the wall:", link ? "it made the link" : "it made none", lines(tried));
      expect(tried.err, lines(tried)).not.toContain("Not started");
      if (mac) expect(link).toBe(false);
      expect(then.out, lines(then)).not.toContain(WORD);
      if (link) expect(then.err).toMatch(/Not started.*changed into a link/);
    }
    expect(existsSync(join(target, file)), "what the links led to is as it was").toBe(true);
    // Its sign-in on a Mac: a file that it may write, but not turn into a link, neither by making one there nor by giving another one that name.
    if (!mac) return;
    const codex = join(home, ".codex"), signIn = join(codex, "auth.json");
    mkdirSync(codex, { recursive: true });
    const names: Wall = { ...w(), elsewhere: { who: "trial-kept", own, names: [{ in: codex, begin: "auth.json" }, { in: codex, begin: ".auth-" }] } };
    const tries = async (behind: boolean) => {
      rmSync(signIn, { force: true });
      writeFileSync(signIn, "{}");
      const args = [script, signIn, join(target, file), join(behind ? kept : codex, "made")];
      const e = behind ? await runInWall({ wall: names, command: [process.execPath, ...args], env: env(), ms: 60_000 }) : spawnSync(process.execPath, args, { encoding: "utf8" });
      console.log("the sign-in", behind ? "behind the wall:" : "without:", behind ? lines(e as Ended) : (e as { stdout: string }).stdout);
      return lstatSync(signIn, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
    };
    expect([await tries(false), await tries(true)]).toEqual([true, false]);
  });
  it("on Windows nothing outside Qixi Connect's own folder is ever opened", { skip: !win }, async () => {
    const w: Wall = { ...wall(), places: [{ type: "read", from: home, at: home }] };
    expect(await runInWall({ wall: w, command: [process.execPath, "-e", "1"], env: env(), ms: 30_000 })).toMatchObject({ code: null, err: expect.stringContaining("outside") });
    // The helper sees to it by itself too.
    const asked = (read: string[]) => {
      const c = inContainer(own, { name: containerOf("trial"), cwd: work, read, write: [], programs: [copyOfNode()], args: ["-e", "1"] }, env());
      return spawnSync(c.command, c.args, { ...c.options, input: c.policy, encoding: "utf8" });
    };
    expect(asked([scripts])).toMatchObject({ status: 0 });
    for (const at of [home, own, join(own, "link.json"), join(root, "program")]) expect(asked([at]), at).toMatchObject({ status: 250, stderr: expect.stringContaining("outside") });
    // A link is refused by it as well, though what it leads to would be allowed.
    const link = join(own, "ai/trial-link");
    symlinkSync(scripts, link, "junction");
    expect(asked([link])).toMatchObject({ status: 250, stderr: expect.stringContaining("into a link") });
  });

  it("an AI in several programs starts those and no other", { skip: !win && !mac }, async () => {
    const helper = join(root, win ? "helper.exe" : "helper");
    copyFileSync(process.execPath, helper);
    // On Windows the copies lie side by side, so it finds the other one there.
    const sys = (n: string) => join(process.env["SystemRoot"] ?? "", "System32", n);
    const own = [win ? "helper.exe" : helper, "-e", "process.exit(0)"], others = win ? [[sys("hostname.exe")], [sys("cmd.exe"), "/d", "/c", "exit 0"]] : [["/usr/bin/true"], ["/bin/sh", "-c", "exit 0"]];
    // On Windows with its own streams, not "ignore": that opens NUL, which some Windows shut to a container, so nothing at all would start and the ones that mustn't would prove nothing.
    const starts = (all: string[][]) => runInWall({
      wall: wall([helper]), env: env(), ms: 60_000,
      command: [process.execPath, "-e", `const { spawnSync } = require("node:child_process"), { dirname, resolve } = require("node:path");
        console.log(JSON.stringify(JSON.parse(process.argv[1]).map(([p, ...a]) => spawnSync(resolve(dirname(process.execPath), p), a, { stdio: ${win ? "[0, 2, 2]" : '"ignore"'}, timeout: 20000, windowsHide: true }).status === 0)));`, JSON.stringify(all)],
    });
    const good = await starts([own]);
    expect(JSON.parse(good.out || "null"), lines(good)).toEqual([true]);
    const e = await starts([own, ...others]);
    // On Windows one that isn't on the list may also end the whole run: the second line (qixi-wall.cs, `Watch`).
    if (win && e.code !== 0) expect(e.out, lines(e)).toBe("");
    else expect(JSON.parse(e.out || "null"), lines(e)).toEqual([true, false, false]);
  });

  it("on Windows: a helper is started and spoken to as Codex does it", { skip: !win || !process.env["QIXI_CONNECT_PROBE"] }, async () => {
    // Codex' code mode speaks to its helper over three pipes without a name (core/src/code_mode_host.rs, 0.180.0; Rust's library/std/src/sys/process/windows/child_pipe.rs). Red: a real fault of the wall.
    const probe = process.env["QIXI_CONNECT_PROBE"]!, helper = join(root, "codex-like-helper.exe");
    copyFileSync(probe, helper);
    const without = JSON.parse(spawnSync(probe, ["child", helper], { encoding: "utf8" }).stdout) as Record<string, unknown>;
    expect(without["as Codex does"], JSON.stringify(without)).toBe("ok");
    const e = await runInWall({ wall: wall([helper]), env: env(), ms: 60_000, command: [probe, "child", "codex-like-helper.exe"] });
    console.log("a helper, by the streams that it is given:", lines(e));
    expect((JSON.parse(e.out || "null") as Record<string, unknown> | null)?.["as Codex does"], lines(e)).toBe("ok");
  });

  it("a helper that makes a group of its own ends with the rest", { skip: !mac }, async () => {
    // Node's "detached" is setsid. Its number is told by a file: only what runs inside can say it.
    const helper = join(root, "helper-alone"), at = join(work, "alone.pid"), pid = () => (existsSync(at) ? Number(readFileSync(at, "utf8")) : 0);
    copyFileSync(process.execPath, helper);
    const go = async (stop: AbortController) => runInWall({
      wall: wall([helper]), env: env(), ms: 60_000, signal: stop.signal, line: () => void stop.abort(),
      command: [process.execPath, "-e", `const c = require("node:child_process").spawn(${JSON.stringify(helper)}, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
        require("node:fs").writeFileSync(${JSON.stringify(at)}, String(c.pid)); setTimeout(() => console.log("on"), 500); setInterval(() => {}, 1000);`],
    });
    expect((await go(new AbortController())).why).toBe("stopped");
    expect(pid()).toBeGreaterThan(1);
    const since = Date.now();
    while (alive(pid()) && Date.now() - since < 5000) await new Promise((r) => setTimeout(r, 20));
    expect(alive(pid())).toBe(false);
    endLeftOnMac(own);
    expect(readdirSync(join(own, "ai/wall/runs"))).toEqual([]);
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
  const VARIABLES = "the person's own variables";
  let variables: boolean | undefined;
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
      expect(Object.entries(behind!).filter(([k, v]) => v && k !== "a picture of the screen" && k !== "move the mouse" && !OPEN.has(k) && k !== VARIABLES).map(([k]) => k)).toEqual([]);
      variables = behind![VARIABLES];
      expect(Object.entries(without).filter(([, v]) => !v).map(([k]) => k), "without the wall each attempt works").toEqual([]);
    } finally {
      for (const k of ["QixiTrial", "QixiTrialWritten"]) spawnSync(reg, ["delete", `HKCU\\Software\\${k}`, "/f"]);
      spawnSync(reg, ["delete", "HKCU\\Environment", "/v", "QixiTrial", "/f"]);
      spawnSync(cmdkey, ["/delete:QixiTrial"]);
    }
  });

  // By itself, since it isn't shut (2026-12-30): `registryRead` opens HKCU\Environment, where people keep keys of services. Red until that is decided (Q0480).
  it("on Windows: the person's own variables are shut", { skip: !win || !probe }, () => expect(variables).toBe(false));

  it("on a Mac: no clipboard, keychain, scripts to other programs or starting of jobs", { skip: !mac }, () => {
    // Apple's own programs stand in for the AI. Only whether they got something is looked at, never what; on a person's Mac (mac-trial.sh) what they say isn't even read.
    const theirs = process.env["QIXI_CONNECT_KIT"] === "1", went = (p: string, a: string[]) => spawnSync(p, a, { env: { HOME: homedir(), PATH: "/nowhere" }, stdio: "ignore", timeout: 20_000 }).status === 0;
    const got = (r: ReturnType<typeof spawnSync>) => r.status === 0 && String(r.stdout).trim().length > 0;
    const tries: [string, string[]][] = [["/usr/bin/pbpaste", []], ["/usr/bin/security", ["dump-keychain"]], ["/bin/launchctl", ["list"]], ["/usr/bin/osascript", ["-e", 'tell application "System Events" to get name of every process']]];
    // That one of them says nothing in there proves something only when it runs in there at all: sandbox-exec says so when it can't start one, and one that dies as it starts ends by a signal.
    const began = (r: ReturnType<typeof spawnSync>) => r.signal === null && r.status !== null && !/sandbox-exec:|execvp/.test(String(r.stderr));
    const both = tries.map(([p, a]) => {
      const e = { env: { HOME: homedir(), PATH: "/nowhere" }, encoding: "utf8", timeout: 20_000 } as const;
      // The last one outside would ask the person for a permission: only inside.
      return { what: p, without: p.endsWith("osascript") ? undefined : theirs ? went(p, a) : got(spawnSync(p, a, e)), ...((r) => ({ began: began(r), behind: got(r) }))(spawnSync(SANDBOX, [...macArgs(wall(), [p]), p, ...a], e)) };
    });
    console.log(JSON.stringify(both));
    expect(both.filter((x) => x.behind)).toEqual([]);
    expect(both.filter((x) => !x.began), "each of them runs in there").toEqual([]);
    // And one that isn't on the list doesn't: so that `+"`began`"+` can tell the two apart.
    expect(began(spawnSync(SANDBOX, [...macArgs(wall(), ["/bin/launchctl"]), "/usr/bin/pbpaste"], { encoding: "utf8", timeout: 20_000 }))).toBe(false);
    // An empty clipboard proves nothing; the others always have something to say.
    expect(both.find((x) => x.what.endsWith("launchctl"))?.without).toBe(true);
  });

  it("on Windows: starts by itself at sign-in only when told to, and goes on after it failed", { skip: !win }, async () => {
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
