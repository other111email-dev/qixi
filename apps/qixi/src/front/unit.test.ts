/** A process that systemd started (Q0144), without systemd: a real one of Qixi over its two sockets, and a stand-in for the helper. */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NOBODY_HERE } from "@zhinu/server/behind-front";
import { afterEach, beforeEach, expect, it } from "vitest";
import { REPO } from "../built-files.ts";
import type { Carrier } from "@zhinu/server/between";
import { carrying, handOver } from "./carry.ts";
import { apartSettings } from "./front-main.ts";
import { found, type KbEntry } from "./kbs.ts";
import { lineOver } from "./socket-line.ts";
import { emptyUnit, helper, isSocket, startUnit } from "./unit.ts";

const A = "aaaaaaaaa2";
let top: string, servers: Server[], children: ChildProcess[];
const at = (...p: string[]) => join(top, ...p);
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), "qixi-u-"));
  servers = [], children = [];
});
afterEach(async () => {
  for (const s of servers) s.close();
  for (const c of children) if (c.exitCode === null && c.signalCode === null) await new Promise((ok) => (c.once("exit", ok), c.kill("SIGKILL")));
  rmSync(top, { recursive: true, force: true });
});
const listen = (path: string, on: (s: Socket) => void) => new Promise<void>((ok) => {
  const s = createServer(on);
  servers.push(s);
  s.listen(path, () => ok());
});

it("asks the helper one line at a time, and throws with what it says", async () => {
  const asked: string[] = [];
  await listen(at("h"), (s) => s.on("data", (d) => (asked.push(String(d)), s.end(String(d).startsWith("make") ? "ok\n" : "no it has no user yet\n"))));
  const h = helper(at("h"));
  await h("make", A);
  await expect(h("start", A)).rejects.toThrow(`start ${A}: it has no user yet`);
  expect(asked).toEqual([`make ${A}\n`, `start ${A}\n`]);
  await expect(helper(at("none"))("stop", A)).rejects.toThrow(/ENOENT/);
  await listen(at("mute"), () => undefined);
  await expect(helper(at("mute"), 50)("stop", A)).rejects.toThrow(/didn't answer/);
});

it("a line takes messages in any pieces, and ends at what isn't one or has no end", async () => {
  const got: unknown[] = [];
  let there!: Socket;
  await listen(at("l"), (s) => (there = s));
  const open = async () => {
    const s = connect(at("l")), l = lineOver<{ say: string }, { say: string }>(s, 1000);
    l.on((m) => void got.push(m));
    await new Promise((ok) => s.once("connect", ok));
    await expect.poll(() => there && !there.destroyed).toBe(true);
    return { s, l };
  };
  let { s, l } = await open();
  there.write('{"say":"a"}\n{"say":"ü');
  await new Promise((go) => setTimeout(go, 20));
  there.write('b"}\n');
  await expect.poll(() => got).toEqual([{ say: "a" }, { say: "üb" }]);
  const back = new Promise((ok) => there.once("data", (d) => ok(String(d))));
  await l.send({ say: "x\ny" });
  expect(await back).toBe('{"say":"x\\ny"}\n');
  there.write("GET / HTTP/1.1\n");
  await expect.poll(() => s.destroyed).toBe(true);
  await l.send({ say: "nobody there" });
  for (const bad of ["null\n", "3\n", '{"no":1}\n', "x".repeat(1500)]) {
    there = undefined as never;
    ({ s, l } = await open());
    there.write(bad);
    await expect.poll(() => s.destroyed).toBe(true);
  }
  expect(got).toHaveLength(2);
  // A form that nobody expects, in a message that is one.
  there = undefined as never;
  ({ s, l } = await open());
  l.on((m) => void `${m.say === "failed" ? (m as unknown as { why: string }).why : ""}`);
  there.write('{"say":"failed","why":{"toString":1}}\n');
  await expect.poll(() => s.destroyed).toBe(true);
});

it("a file goes on from one folder to another, and nothing that a link leads to", async () => {
  writeFileSync(at("a"), "a project");
  await handOver(at("a"), at("b"));
  expect([readFileSync(at("b"), "utf8"), statSync(at("b")).mode & 0o777]).toEqual(["a project", 0o644]);
  symlinkSync(at("a"), at("link"));
  await expect(handOver(at("link"), at("c"))).rejects.toThrow();
  await expect(handOver(at("a"), at("link"))).rejects.toThrow(); // nor written through one
  mkdirSync(at("dir"));
  await expect(handOver(at("dir"), at("c"))).rejects.toThrow(/isn't a file/);
  expect(existsSync(at("c"))).toBe(false);
  await expect(handOver(at("a"), at("c"), 5)).rejects.toThrow(/too large/);
  await expect(handOver("/dev/zero", at("c"), 5)).rejects.toThrow(/isn't a file/);
});

it("a project that arrived is there, also when what is left of it can't be removed (Q0144)", async () => {
  const log: string[] = [], kb = (id: string): KbEntry => ({ id, name: id, folder: at(id), config: at(id) });
  let left = "";
  const carrier = {
    send: async ({ file }: { file: string }) => (writeFileSync(file, "x"), left = file, { title: "T", look: "", links: [], leftOut: [] }),
    take: async () => (rmSync(left), mkdirSync(join(left, "in"), { recursive: true }), { folder: "t", notes: [] }),
  } as unknown as Carrier;
  for (const id of ["a", "b"]) mkdirSync(at(id));
  const carry = carrying({ dir: at("way"), apart: (k) => at(k.id), use: async () => ({ carrier, done: () => undefined }), log: (l) => void log.push(l) })!;
  const r = await carry({ from: kb("a"), to: kb("b"), project: "p", person: "Mei", by: "m", move: false, sure: false, may: () => true });
  expect(r).toMatchObject({ title: "T", folder: "t" });
  expect(log.join()).toMatch(/what was left of a project/);
});

it("the settings and what root found", () => {
  expect(apartSettings({}, "/v/kb")).toBeUndefined();
  expect(() => apartSettings({ QIXI_KB_USERS: "yes" }, "/v/kb")).toThrow(/1 or not set/);
  writeFileSync(at("found"), `shared 1200 21 -\n${A} 5 - keys\n../x 5 - -\n${A} five - -\n`);
  const a = apartSettings({ QIXI_KB_USERS: "1", QIXI_KB_RUN: top }, "/v/kb")!;
  expect([a.settings, a.carry({ id: A }), a.helper]).toEqual(["/v/settings", `/v/carry/${A}`, "/run/qixi-helper.sock"]);
  expect([...a.found()]).toEqual([["shared", { bytes: 1200, format: 21 }], [A, { bytes: 5, keys: true }]]);
  expect(found("").size).toBe(0);
});

it("a real process serves over its sockets for the front alone, says so, and ends when the front asks", async () => {
  const run = at("run"), kb: KbEntry = { id: A, name: "x", folder: at("kbs", A), config: at("settings", A) };
  for (const d of [join(run, A), at("kb"), kb.folder, kb.config, at("home"), at("cache")]) mkdirSync(d, { recursive: true });
  mkdirSync(at("dist"));
  writeFileSync(at("dist/index.html"), "<!doctype html><title>x</title>");
  const words: string[] = [];
  const help = async (word: string, id: string) => {
    words.push(`${word} ${id}`);
    if (word === "stop") return void children.at(-1)!.kill("SIGTERM");
    if (word !== "start") return;
    children.push(spawn(process.execPath, [join(REPO, "apps/qixi/src/main.ts")], {
      stdio: ["ignore", "ignore", "inherit"],
      env: { PATH: process.env["PATH"], HOME: at("home"), ZHINU_CACHE_DIR: at("cache"), QIXI_SERVER: "1", QIXI_SEVERAL_KBS: "1", QIXI_KB_USERS: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", QIXI_DIST_ZHINU: at("dist"), QIXI_DIST_NIULANG: at("dist"), ZHINU_KB: at("kb"), ZHINU_CONFIG_DIR: kb.config, QIXI_KB_ID: id, QIXI_KB_SOCKETS: join(run, id) },
    }));
  };
  const start = startUnit({ run, help, people: () => NOBODY_HERE, freeMb: async () => "7" });
  const p = await start(kb), child = children[0]!;
  expect(words).toEqual([`make ${A}`, `start ${A}`]);
  expect(p.socket).toBe(join(run, A, "http"));
  expect([isSocket(p.socket!), statSync(p.socket!).mode & 0o777]).toEqual([true, 0o660]);
  const ask = (headers: Record<string, string>) => new Promise<number>((ok, no) => void request({ socketPath: p.socket!, path: "/api/whoami", headers: { host: "qixi.example.com", "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9", ...headers } }, (r) => (r.resume(), ok(r.statusCode!))).once("error", no).end());
  expect(await ask({})).toBe(403);
  expect(await ask({ "x-qixi-front": p.key, "x-qixi-who": "nobody" })).toBe(403);
  expect(existsSync(join(kb.config, "server.json"))).toBe(false);
  expect(existsSync(join(kb.folder, "_kb"))).toBe(true);
  expect(untouched(at("kb"))).toBe(true); // the shared one's
  // A second front gets no line.
  expect(await new Promise((ok) => connect(join(run, A, "line")).once("error", () => ok("no")).once("connect", () => ok("yes")))).toBe("no");
  await p.tell(NOBODY_HERE);
  expect((await p.busy()).work).toBe(false);
  p.stop();
  await p.ended;
  await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 20_000 }).not.toBeNull();
}, 120_000);
it("one that nobody is left in is emptied by its own process, which doesn't open it, and then the helper takes its folders (Q0400)", async () => {
  const run = at("run"), dirs = ["kbs", "settings", "homes", "cache"].map((d) => at(d, A)), words: string[] = [];
  let seen: string[] = [], starts = true;
  const help = async (word: string, id: string) => {
    words.push(`${word} ${id}`);
    if (word === "make") for (const d of [...dirs, join(run, A)]) mkdirSync(d, { recursive: true });
    if (word === "remove") seen = dirs.flatMap((d) => readdirSync(d));
    if (word !== "start" || !starts) return;
    children.push(spawn(process.execPath, [join(REPO, "apps/qixi/src/main.ts")], {
      stdio: ["ignore", "ignore", "inherit"],
      env: { PATH: process.env["PATH"], HOME: dirs[2], ZHINU_CACHE_DIR: dirs[3], QIXI_SERVER: "1", QIXI_SEVERAL_KBS: "1", QIXI_KB_USERS: "1", QIXI_PUBLIC_URL: "https://qixi.example.com", ZHINU_KB: at("kb"), QIXI_KB_ID: A, QIXI_KB_SOCKETS: join(run, A), ZHINU_CONFIG_DIR: dirs[1], QIXI_NODE: "source" },
    }));
  };
  for (const d of dirs) mkdirSync(join(d, "deep"), { recursive: true }), writeFileSync(join(d, "deep", "file"), "x");
  mkdirSync(at("kb"));
  writeFileSync(at("kb", "everybodys"), "x");
  await emptyUnit({ run, help })({ id: A });
  expect(words).toEqual([`make ${A}`, `start ${A}`, `remove ${A}`]);
  expect([seen, readdirSync(at("kb"))]).toEqual([[], ["everybodys"]]);
  // One that doesn't start is stopped, and never taken away.
  words.length = 0;
  starts = false;
  await expect(emptyUnit({ run, help, meetMs: 300 })({ id: A })).rejects.toThrow();
  expect(words).toEqual([`make ${A}`, `start ${A}`, `stop ${A}`]);
}, 60_000);
const untouched = (d: string) => !existsSync(join(d, "_kb"));
