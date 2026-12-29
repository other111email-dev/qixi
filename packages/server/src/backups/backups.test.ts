/**
 * Backups in Settings (Qixi Q0065): what an owner sees, who is refused, the one-time address, a damaged file, one at a
 * time, and that a large one goes through in pieces. The files are made here; server-setup.test.ts makes real ones.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { get, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { serveApp } from "../http.ts";
import { ASKED_EVERY_MS, askFile, backupFile, backupsState, OLD_MS } from "./folder.ts";

const tmp = mkdtempSync(join(tmpdir(), "zhinu-backups-")), dir = join(tmp, "backups"), home = join(tmp, "home");
const REPO = join(import.meta.dirname, "../../../..");
const was = process.env.HOME;
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

let http: Server, port = 0;
const store = new AccessStore(), gate = new Gate({ signIn: true, store });
const open: SessionClient[] = [];
const socket = (headers: Record<string, string>) =>
  class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never;
const device = (person: string, level: AccessLevel) => {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  return { id: store.byToken(token)!.device, headers: { cookie: `qixi_device_${port}=${token}`, origin: `http://127.0.0.1:${port}` } };
};
async function join_(headers: Record<string, string>, actor: Actor = { kind: "human", id: "x" }): Promise<SessionClient> {
  const c = await connectSession(`ws://127.0.0.1:${port}/rpc`, actor, socket(headers), 5000);
  open.push(c);
  return c;
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
/** `body`: what came; `cut`: the connection ended before the answer did. */
const fetch_ = (path: string, headers: Record<string, string>, method = "GET") =>
  new Promise<{ status: number; headers: IncomingMessage["headers"]; body: Buffer; cut: boolean }>((ok, no) => {
    const r = get({ host: "127.0.0.1", port, path, headers, method }, (res) => {
      const parts: Buffer[] = [];
      res.on("data", (d: Buffer) => parts.push(d));
      res.on("error", () => undefined);
      res.on("close", () => ok({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(parts), cut: !res.complete }));
    });
    r.on("error", no);
  });

const NAME = "nightly-20261224-033000.tar.gz", LONG = `kb/projects/${"a-long-name/".repeat(20)}note.md`;
const seal = (name: string) => writeFileSync(join(dir, `${name}.sha256`), `${createHash("sha256").update(readFileSync(join(dir, name))).digest("hex")}  ${name}\n`);
function made(name = NAME, ...format: string[]) {
  const data = join(tmp, "data");
  for (const [f, t] of [["kb/_kb/kb.json", "{}"], ["kb/projects/config/x.md", "a design's own config folder"], [LONG, "long"], ["config/access.json", "SIGN-IN"], ["config/part-keys.json", "SECRET-KEY"], [`config/${"long/".repeat(30)}kb/x`, "SECRET-LONG"]] as const) {
    mkdirSync(join(data, f, ".."), { recursive: true });
    writeFileSync(join(data, f), t);
  }
  writeFileSync(join(data, "kb/empty"), "");
  writeFileSync(join(data, "kb/big"), Buffer.alloc(700_001, "x"));
  expect(spawnSync("tar", ["-C", data, ...format, "-czf", join(dir, name), "kb", "config"]).status).toBe(0);
  seal(name);
}
const last = (o: object) => writeFileSync(join(dir, "last.json"), JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), kind: "nightly", ok: true, why: "", ...o }));

beforeAll(async () => {
  mkdirSync(home);
  process.env.HOME = home;
  process.env.QIXI_BACKUPS = dir;
  http = await serveApp(0, tmp, { fixtures: join(REPO, "fixtures/kicad") }, { gate });
  port = (http.address() as AddressInfo).port;
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
  process.env.HOME = was;
  delete process.env.QIXI_BACKUPS;
  rmSync(tmp, { recursive: true });
});
beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(askFile(), { force: true });
  mkdirSync(dir);
  made();
});

describe("what an owner sees", () => {
  it("each backup, when, how big and whether it was checked; how the last try went; when the last good one is old", () => {
    writeFileSync(join(dir, "before-20261220-101010-abcdef.tar.gz"), "x");
    writeFileSync(join(dir, "qixi-20261219-101010.tar.gz.damaged"), "x");
    for (const no of ["nightly-20261224-040000.tar.gz.part", "hello.tar.gz", ".asked"]) writeFileSync(join(dir, no), "x");
    last({ kind: "asked", ok: false, why: "there was no room on the disk" });
    const s = backupsState(dir);
    expect(s.backups.map((b) => [b.name.slice(0, 6), b.kind, b.state]).sort()).toEqual([["before", "update", "unchecked"], ["nightl", "nightly", "checked"], ["qixi-2", "hand", "damaged"]]);
    expect(s.backups.find((b) => b.name === NAME)!.bytes).toBe(statSync(join(dir, NAME)).size);
    expect(s.last).toMatchObject({ kind: "asked", ok: false, why: "there was no room on the disk" });
    expect(s.old).toBe(false);
    // A newer one that wasn't checked doesn't make the last good one newer.
    const then = new Date(Date.now() - OLD_MS - 60_000);
    utimesSync(join(dir, NAME), then, then);
    expect(backupsState(dir)).toMatchObject({ old: true, lastGood: then.toISOString() });
    // A checksum file that the power cut short says nothing: neither good nor damaged.
    writeFileSync(join(dir, `${NAME}.sha256`), "");
    expect(backupsState(dir).backups.find((b) => b.name === NAME)!.state).toBe("unchecked");
    expect(backupFile(dir, NAME).sha256).toBeUndefined();
    rmSync(join(dir, `${NAME}.sha256`));
    // What an interrupted one left is named, once it can't be one that is being made.
    const part = join(dir, "nightly-20261224-040000.tar.gz.part");
    expect(backupsState(dir).unfinished).toBeUndefined();
    utimesSync(part, then, then);
    expect(backupsState(dir).unfinished).toEqual({ at: then.toISOString(), bytes: 1 });
    expect(backupsState(dir).lastGood).toBeUndefined();
    expect(backupsState(dir).old).toBe(true);
    expect(backupsState(join(dir, "none")).problem).toMatch(/sudo qixi-server backup/);
  });
});

describe("who may", () => {
  it("viewers, editors and every agent are refused, and the page isn't offered to them; an owner isn't", async () => {
    const o = device("Ben", "owner");
    const others: SessionClient[] = [
      await join_(device("Vi", "viewer").headers), await join_(device("Ed", "editor").headers),
      await join_(o.headers, { kind: "agent", id: "bens", model: "m", provider: "p", onBehalfOf: "Ben" }),
      await join_({ authorization: `Bearer ${gate.programToken}` }, { kind: "agent", id: "bridge", model: "m", provider: "p" }),
    ];
    for (const c of others) {
      for (const [m, p] of [["backups.list", {}], ["backups.make", {}], ["backups.download", { name: NAME }], ["backups.download", { name: NAME, designsOnly: true }]] as const)
        expect(await why(c.call(m, p as never)), m).toMatch(/Only the server admin|only a person/);
    }
    expect(() => statSync(askFile())).toThrow();
    const ben = await join_(o.headers);
    expect(ben.hello.access!.backups).toBe(true);
    expect((await ben.call("backups.list", {})).backups).toHaveLength(1);
    for (const name of ["../config/access.json", "/etc/passwd", "last.json", `${NAME}.sha256`, "nightly-20000101-000000.tar.gz"]) expect(await why(ben.call("backups.download", { name })), name).toMatch(/isn't there/);
  });
});

describe("a download", () => {
  it("works once, for the device that asked, and is never cached", async () => {
    const o = device("Ben", "owner"), other = device("Ben", "owner"), ed = device("Ed", "editor"), ben = await join_(o.headers);
    const l = await ben.call("backups.download", { name: NAME });
    expect(l.file).toMatch(/^qixi-full-backup-with-keys-\d{8}-\d{6}\.tar\.gz$/);
    expect((await fetch_(l.path, {})).status).toBe(403);
    for (const h of [other.headers, ed.headers, { authorization: `Bearer ${gate.programToken}` }]) expect((await fetch_(l.path, h)).status).toBe(404);
    expect((await fetch_(l.path, o.headers, "HEAD")).status).toBe(405);
    const r = await fetch_(l.path, o.headers);
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toContain("no-store");
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="${l.file}"`);
    expect(r.body.equals(readFileSync(join(dir, NAME)))).toBe(true);
    expect((await fetch_(l.path, o.headers)).status).toBe(404);
    // Asked for, then no longer an owner. (The connection ends a moment before the server is done with it.)
    await expect.poll(async () => (await ben.call("backups.list", {})).downloading).toBeUndefined();
    const l2 = await ben.call("backups.download", { name: NAME });
    store.setLevel("Ben", "editor");
    expect((await fetch_(l2.path, o.headers)).status).toBe(404);
    store.setLevel("Ben", "owner");
  });

  it.each([["gnu"], ["pax"], ["ustar"]])("designs only (%s): every design, nothing of the settings", async (format) => {
    if (format !== "ustar") made(NAME, `--format=${format}`);
    else {
      // No room in this format for the longest names.
      const data = join(tmp, "short");
      for (const [f, t] of [["kb/a.md", "a"], [`kb/${"d/".repeat(60)}a.md`, "deep"], [`config/${"d/".repeat(60)}kb/a`, "SECRET"]] as const) {
        mkdirSync(join(data, f, ".."), { recursive: true });
        writeFileSync(join(data, f), t);
      }
      expect(spawnSync("tar", ["-C", data, "--format=ustar", "-czf", join(dir, NAME), "kb", "config"]).status).toBe(0);
      seal(NAME);
    }
    const o = device("Ben", "owner"), ben = await join_(o.headers);
    const l = await ben.call("backups.download", { name: NAME, designsOnly: true });
    expect(l.file).toMatch(/^qixi-designs-only-\d{8}-\d{6}\.tar\.gz$/);
    const got = join(tmp, "got.tar.gz"), r = await fetch_(l.path, o.headers);
    writeFileSync(got, r.body);
    const names = (f: string) => spawnSync("tar", ["-tvzf", f], { encoding: "utf8" });
    const mine = names(got);
    expect(mine.status).toBe(0);
    expect(mine.stderr).toBe("");
    const want = names(join(dir, NAME)).stdout.split("\n").filter((line) => / kb\//.test(line));
    expect(want.length).toBeGreaterThan(5);
    expect(mine.stdout.split("\n").filter(Boolean)).toEqual(want);
    const raw = spawnSync("gzip", ["-dc", got]).stdout.toString("latin1");
    expect(raw).not.toMatch(/SECRET|SIGN-IN|config\/(access|part-keys)/);
    const to = mkdtempSync(join(tmp, "out-"));
    expect(spawnSync("tar", ["-C", to, "-xzf", got]).status).toBe(0);
    if (format !== "ustar") expect(readFileSync(join(to, LONG), "utf8")).toBe("long");
  });

  it("one that isn't what was written ends as a failed download, either way", async () => {
    const o = device("Ben", "owner"), ben = await join_(o.headers), bytes = readFileSync(join(dir, NAME));
    // A byte of the header that says when: gzip itself wouldn't notice.
    bytes[5]! ^= 1;
    writeFileSync(join(dir, NAME), bytes);
    for (const designsOnly of [false, true]) {
      const r = await fetch_((await ben.call("backups.download", { name: NAME, designsOnly })).path, o.headers).catch(() => ({ cut: true }));
      expect(r.cut, String(designsOnly)).toBe(true);
      // The connection ends a moment before the server is done with it.
      await expect.poll(async () => (await ben.call("backups.list", {})).downloading).toBeUndefined();
    }
  });

  it("a large one goes through in pieces, one at a time, and ends when its person is no longer an owner", async () => {
    const big = "qixi-20261224-120000.tar.gz", size = 600 << 20, f = openSync(join(dir, big), "w");
    ftruncateSync(f, size); // no room taken on the disk
    closeSync(f);
    const o = device("Ann", "owner"), ann = await join_(o.headers), ben = await join_(device("Ben", "owner").headers);
    const start = async () => {
      const l = await ann.call("backups.download", { name: big });
      return new Promise<IncomingMessage>((ok, no) => get({ host: "127.0.0.1", port, path: l.path, headers: o.headers }, ok).on("error", no));
    };
    const res = await start(), before = process.memoryUsage().rss;
    await new Promise((r) => setTimeout(r, 500)); // nobody reads yet: it waits
    expect(await why(ben.call("backups.download", { name: NAME }))).toMatch(/Ann is downloading/);
    expect(await why(ben.call("backups.make", {}))).toMatch(/one at a time/);
    expect((await ben.call("backups.list", {})).downloading).toEqual({ name: big, person: "Ann" });
    let most = process.memoryUsage().rss, n = 0;
    for await (const d of res) {
      n += (d as Buffer).length;
      most = Math.max(most, process.memoryUsage().rss);
    }
    expect(n).toBe(size);
    expect(most - before).toBeLessThan(200 << 20);
    await expect.poll(async () => (await ben.call("backups.list", {})).downloading).toBeUndefined();

    const cut = await start();
    await new Promise((r) => setTimeout(r, 1100));
    store.setLevel("Ann", "viewer");
    let got = 0;
    await (async () => { for await (const d of cut) got += (d as Buffer).length; })().catch(() => undefined);
    expect(got).toBeLessThan(size);
    await expect.poll(async () => (await ben.call("backups.list", {})).downloading).toBeUndefined();
  }, 60_000);
});

describe("one now", () => {
  it("asks the server by a file it watches, once until it answered, and not again for five minutes", async () => {
    const ben = await join_(device("Ben", "owner").headers);
    expect((await ben.call("backups.make", {})).asked).toBeTruthy();
    expect(statSync(askFile()).mode & 0o777).toBe(0o600);
    expect(await why(ben.call("backups.make", {}))).toMatch(/being made already/);
    // The server did it.
    writeFileSync(join(dir, ".asked"), "");
    last({ kind: "asked", at: new Date(Date.now() + 1000).toISOString() });
    expect((await ben.call("backups.list", {})).asked).toBeUndefined();
    expect(await why(ben.call("backups.make", {}))).toMatch(/five minutes/);
    const then = new Date(Date.now() - ASKED_EVERY_MS - 1000);
    utimesSync(join(dir, ".asked"), then, then);
    expect(await why(ben.call("backups.make", {}))).toBe("");
  });
});
