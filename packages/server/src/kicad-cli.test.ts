/**
 * kicad-cli never writes the person's KiCad settings (batch 41 f1, finding F23): found without running it, run with a
 * throwaway copy of the config. With a stand-in kicad-cli (a shell script) everywhere; with the real one when installed:
 * a fake KiCad config folder is unchanged after the server starts (session map) and after an export.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { kicadCliConfig, kicadCliInstalled, kicadCliPath, kicadUserConfigBase, runKicadCli, runKicadCliSync } from "./kicad-cli.ts";
import { memorySocket } from "./memory.ts";
import { Session } from "./session.ts";
process.env.ZHINU_FEATURES = "session-map"; // the map's "KiCad export" box says whether kicad-cli is installed (D0127)

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

/** Every file under `dir`: content hash and mtime (a rewrite with the same content still shows). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(dir, p)] = `${createHash("sha256").update(readFileSync(p)).digest("hex")} ${statSync(p).mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

/** A KiCad config folder as KiCad lays it out (`<base>/9.0/…`), seeded from the test's own throwaway copy when it has one. */
function fakeConfig(): string {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-fake-kicad-"));
  const seed = process.env["KICAD_CONFIG_HOME"];
  if (seed && existsSync(seed)) cpSync(seed, dir, { recursive: true, dereference: true });
  mkdirSync(join(dir, "9.0"), { recursive: true });
  if (!existsSync(join(dir, "9.0", "kicad_common.json"))) writeFileSync(join(dir, "9.0", "kicad_common.json"), `{"system":{"working_dir":"/fake"}}\n`);
  return dir;
}

const saved = { ...process.env };
afterEach(() => {
  for (const k of ["PATH", "KICAD_CONFIG_HOME", "ZHINU_KICAD_CLI"]) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("a stand-in kicad-cli", () => {
  /** A `kicad-cli` that records the config folder it was given, lists it, and writes into it, as the real one does. */
  function standIn(): { bin: string; mark: string } {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-fake-bin-"));
    const mark = join(dir, "ran.txt");
    const bin = join(dir, "kicad-cli");
    writeFileSync(bin, `#!/bin/sh\necho "$KICAD_CONFIG_HOME" > "${mark}"\nls "$KICAD_CONFIG_HOME/9.0" >> "${mark}"\necho '{"rewritten":true}' > "$KICAD_CONFIG_HOME/9.0/kicad_common.json"\necho '{"rewritten":true}' > "$KICAD_CONFIG_HOME/9.0/linked.json"\n`);
    chmodSync(bin, 0o755);
    process.env["PATH"] = `${dir}${delimiter}${process.env["PATH"] ?? ""}`;
    delete process.env["ZHINU_KICAD_CLI"];
    return { bin, mark };
  }

  it.skipIf(process.platform === "win32")("is found on PATH without being run", () => {
    const { bin, mark } = standIn();
    expect(kicadCliPath()).toBe(bin);
    expect(kicadCliInstalled()).toBe(true);
    expect(existsSync(mark)).toBe(false);
    process.env["ZHINU_KICAD_CLI"] = "none";
    expect(kicadCliPath()).toBeUndefined();
    process.env["ZHINU_KICAD_CLI"] = "/nonexistent/kicad-cli";
    expect(kicadCliPath()).toBeUndefined();
    expect(() => runKicadCliSync(["version"])).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });

  it.skipIf(process.platform === "win32")("runs with a copy of the person's config, removed after; the person's folder (and a file it links to) unchanged", async () => {
    const { mark } = standIn();
    const fake = fakeConfig();
    const target = join(mkdtempSync(join(tmpdir(), "zhinu-fake-target-")), "linked.json");
    writeFileSync(target, `{"mine":true}\n`);
    symlinkSync(target, join(fake, "9.0", "linked.json"));
    process.env["KICAD_CONFIG_HOME"] = fake;
    expect(kicadUserConfigBase()).toBe(fake);
    const before = snapshot(fake), targetBefore = readFileSync(target, "utf8");

    runKicadCliSync(["version"], { stdio: "ignore" });
    const [used, ...listed] = readFileSync(mark, "utf8").trim().split("\n");
    expect(used).not.toBe(fake);
    expect(listed).toEqual(expect.arrayContaining(["kicad_common.json", "linked.json"]));
    expect(existsSync(used!)).toBe(false);

    rmSync(mark);
    await runKicadCli(["version"]);
    expect(readFileSync(mark, "utf8").split("\n")[0]).not.toBe(fake);

    expect(snapshot(fake)).toEqual(before);
    expect(readFileSync(target, "utf8")).toBe(targetBefore);
  });
});

describe("a KiCad config folder that can't all be read (batch 41 ra review)", () => {
  // Unreadable files need a non-root user on a system with file modes.
  const modes = process.platform !== "win32" && process.getuid?.() !== 0;

  it.skipIf(!modes)("leaves out an unreadable file, copies the rest, and runs", () => {
    const fake = fakeConfig();
    const secret = join(fake, "9.0", "secret.json");
    writeFileSync(secret, "{}\n");
    chmodSync(secret, 0o000);
    try {
      const cfg = kicadCliConfig({ ...process.env, KICAD_CONFIG_HOME: fake });
      expect(existsSync(join(cfg.dir, "9.0", "kicad_common.json"))).toBe(true);
      expect(existsSync(join(cfg.dir, "9.0", "secret.json"))).toBe(false);
      cfg.dispose();
      expect(existsSync(cfg.dir)).toBe(false);
    } finally {
      chmodSync(secret, 0o644);
    }
  });

  it.skipIf(!modes)("an unreadable config folder: an empty one, nothing left behind after", () => {
    const fake = fakeConfig();
    chmodSync(fake, 0o000);
    try {
      const cfg = kicadCliConfig({ ...process.env, KICAD_CONFIG_HOME: fake });
      expect(readdirSync(cfg.dir)).toEqual([]);
      expect(cfg.env["KICAD_CONFIG_HOME"]).toBe(cfg.dir);
      cfg.dispose();
      expect(existsSync(cfg.dir)).toBe(false);
    } finally {
      chmodSync(fake, 0o755);
    }
  });
});

const real = kicadCliPath(saved);
describe.skipIf(!real)("the real kicad-cli", () => {
  it("rewrites the config folder it is given (so the check below can see a write)", () => {
    const fake = fakeConfig();
    const before = snapshot(fake);
    execFileSync(real!, ["version"], { stdio: "ignore", env: { ...process.env, KICAD_CONFIG_HOME: fake } });
    expect(snapshot(fake)).not.toEqual(before);
  });

  const sessions: Session[] = [];
  const clients: SessionClient[] = [];
  afterEach(() => {
    for (const c of clients.splice(0)) c.close();
    for (const s of sessions.splice(0)) s.close();
  });

  it("leaves a fake KiCad config folder unchanged after the server starts and after an export", async () => {
    const fake = fakeConfig();
    process.env["KICAD_CONFIG_HOME"] = fake;
    const before = snapshot(fake);

    const session = new Session({ fixtures: join(REPO, "fixtures/kicad") }, { configDir: mkdtempSync(join(tmpdir(), "zhinu-kcfg-")), workspace: mkdtempSync(join(tmpdir(), "zhinu-kws-")), rpcUrl: () => "ws://localhost:5980/rpc" });
    sessions.push(session);
    const c = await connectSession("memory://session", ben, memorySocket((ws) => session.connect(ws, {})), 5000);
    clients.push(c);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const map = await c.call("session.map", {});
    expect(map.nodes.find((n) => n.id === "out:kicad")?.lines).toContain("kicad-cli installed");
    expect(snapshot(fake)).toEqual(before);

    const r = await c.call("cell.export", {});
    expect(r.check, "kicad-cli is installed, so the export is checked").toMatchObject({ ok: true });
    expect(snapshot(fake)).toEqual(before);
  });
});

describe("every kicad-cli run goes through kicad-cli.ts", () => {
  it("no product code runs kicad-cli itself (tests get a throwaway config from tests/tmp-cleanup/setup.ts)", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: REPO, encoding: "utf8" }).split("\n")
      .filter((f) => /^(packages|apps|scripts|fixtures)\/.*\.(ts|mts|mjs|js|cjs)$/.test(f) && !/\.(test|spec)\.[cm]?[jt]s$/.test(f) && !f.endsWith("/kicad-cli.ts") && existsSync(join(REPO, f)));
    const SPAWN = /\b(execFile|execFileSync|spawn|spawnSync|exec|execSync|run)\s*\(\s*["'`]kicad-cli["'`]/;
    expect(files.filter((f) => SPAWN.test(readFileSync(join(REPO, f), "utf8")))).toEqual([]);
  });
});
