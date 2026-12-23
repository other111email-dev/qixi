/** The running Qixi's port file (Q0051): written atomically, read back, ignored when broken, removed only by its owner. */
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isAlive, readServerFile, removeServerFile, renameOver, serverFilePath, writeServerFile } from "./server-file.ts";

const dir = () => mkdtempSync(join(tmpdir(), "qixi-serverfile-"));

describe("server.json", () => {
  it("is written with port, pid, workspace and start time, for this person only, and read back", () => {
    const d = join(dir(), "not-yet");
    const f = writeServerFile({ port: 5173, pid: process.pid, workspace: "/tmp/Qixi" }, d);
    const raw = JSON.parse(readFileSync(serverFilePath(d), "utf8"));
    expect(raw).toEqual({ serverFileVersion: 2, port: 5173, pid: process.pid, workspace: "/tmp/Qixi", startedAt: f.startedAt });
    expect(Number.isNaN(Date.parse(raw.startedAt))).toBe(false);
    if (process.platform !== "win32") expect(statSync(serverFilePath(d)).mode & 0o077).toBe(0);
    expect(readServerFile(d)).toEqual(f);
  });

  it("holds the programs' token when sign-in is on; a file without one still reads (Q0058)", () => {
    const d = dir();
    writeServerFile({ port: 5173, pid: process.pid, workspace: "/w", token: "abc" }, d);
    expect(readServerFile(d)?.token).toBe("abc");
    writeFileSync(serverFilePath(d), JSON.stringify({ serverFileVersion: 1, port: 5173, pid: process.pid, workspace: "/w", startedAt: "" }));
    expect(readServerFile(d)).toMatchObject({ port: 5173 });
    expect(readServerFile(d)?.token).toBeUndefined();
  });

  it("is removed on quit only by the Qixi that wrote it", () => {
    const d = dir();
    writeServerFile({ port: 5174, pid: process.pid + 1, workspace: "/w" }, d);
    expect(removeServerFile(process.pid, d)).toBe(false);
    expect(existsSync(serverFilePath(d))).toBe(true);
    writeServerFile({ port: 5174, pid: process.pid, workspace: "/w" }, d);
    expect(removeServerFile(process.pid, d)).toBe(true);
    expect(existsSync(serverFilePath(d))).toBe(false);
    expect(removeServerFile(process.pid, d)).toBe(false);
  });

  it("a missing or broken file reads as none", () => {
    const d = dir();
    expect(readServerFile(d)).toBeUndefined();
    for (const bad of ["{", "[]", '{"port":"5173","pid":1}', '{"port":0,"pid":1}', '{"port":70000,"pid":1}', '{"port":5173}']) {
      writeFileSync(serverFilePath(d), bad);
      expect(readServerFile(d)).toBeUndefined();
    }
  });

  it("tells a running process from a gone one", () => {
    expect(isAlive(process.pid)).toBe(true);
    expect(isAlive(2 ** 22 + 12345)).toBe(false);
  });
});

describe("renameOver (batch 40 q4: Windows refuses a rename over a file another program has open)", () => {
  const busy = (code: string) => Object.assign(new Error(code), { code });
  it("tries again while the target is busy, then renames", () => {
    let calls = 0;
    renameOver("a", "b", 10, () => {
      if (++calls < 3) throw busy("EPERM");
    });
    expect(calls).toBe(3);
  });
  it("gives up after its tries, removing the temporary file", () => {
    const dir = mkdtempSync(join(tmpdir(), "qixi-rename-"));
    const from = join(dir, "server.json.1.tmp");
    writeFileSync(from, "{}");
    let calls = 0;
    expect(() => renameOver(from, join(dir, "server.json"), 3, () => (calls++, (() => { throw busy("EBUSY"); })()))).toThrow(/EBUSY/);
    expect(calls).toBe(3);
    expect(existsSync(from)).toBe(false);
  });
  it("doesn't retry other errors", () => {
    let calls = 0;
    expect(() => renameOver("a", "b", 10, () => (calls++, (() => { throw busy("ENOENT"); })()))).toThrow(/ENOENT/);
    expect(calls).toBe(1);
  });
});
