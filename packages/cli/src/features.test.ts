/**
 * `zhinu features` and add-on subcommands (D0127): refused where the add-on is
 * off, working once it is on, and its data kept when it goes off again.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const MAIN = join(import.meta.dirname, "main.ts");
const kb = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
mkdirSync(join(kb, "_kb"));
writeFileSync(join(kb, "_kb", "kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 1, name: "test" }));
// NODE_COMPILE_CACHE: the ~15 runs share Node's cache of compiled (type-stripped) modules instead of each compiling ~340 again.
const env: NodeJS.ProcessEnv = { ...process.env, ZHINU_CONFIG_DIR: mkdtempSync(join(tmpdir(), "zhinu-cfg-")), ZHINU_KB: kb, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? join(tmpdir(), "zhinu-node-compile-cache") };
delete env.ZHINU_FEATURES;

const zhinu = (...args: string[]): { out: string; code: number } => {
  try {
    return { out: execFileSync(process.execPath, ["--no-warnings", MAIN, ...args, "--actor", "Ben"], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }), code: 0 };
  } catch (e) {
    const x = e as { stdout: string; stderr: string; status: number };
    return { out: `${x.stdout}${x.stderr}`, code: x.status };
  }
};

it("lists, refuses add-on commands while off, and turns add-ons on and off keeping their data", () => {
  expect(zhinu("features", "list", kb).out).toMatch(/\[off\] units/);
  const refused = zhinu("unit", "list", kb);
  expect(refused.code).toBe(1);
  expect(refused.out).toMatch(/Units and travelers add-on, which is off.*zhinu features on units/);
  expect(zhinu("faults", kb, "nowhere").out).toMatch(/Fault library \(FMEA\) add-on/);

  expect(zhinu("features", "on", "units", kb).out).toMatch(/On in workspace .*: Units and travelers/);
  expect(JSON.parse(readFileSync(join(kb, "_kb", "features.json"), "utf8"))).toMatchObject({ schemaVersion: 3, on: ["units"], updatedBy: "Ben" });
  const made = zhinu("unit", "create", kb, "MB-1", "--type", "board");
  expect(made.code, made.out).toBe(0);
  expect(zhinu("unit", "list", kb).out).toContain("MB-1");

  // Dependencies: bring-up brings the fault library; the fault library can't go while bring-up needs it.
  expect(zhinu("features", "on", "bringup", kb).out).toMatch(/Fault library/);
  const blocked = zhinu("features", "off", "faults", kb);
  expect(blocked.code).toBe(1);
  expect(blocked.out).toMatch(/needed by Bring-up/);
  zhinu("features", "off", "bringup", kb);

  expect(zhinu("features", "off", "units", kb).out).toMatch(/data stays/);
  expect(zhinu("unit", "list", kb).code).toBe(1);
  expect(existsSync(join(kb, "production", "units", "MB-1"))).toBe(true);
  zhinu("features", "on", "units", kb);
  expect(zhinu("unit", "list", kb).out).toContain("MB-1");
  expect(JSON.parse(zhinu("features", "list", kb, "--json").out).modules.find((m: { id: string }) => m.id === "units").files).toBeGreaterThan(0);
}, 400_000); // ~15 CLI runs: ~1 s each alone; much slower when every package tests at once (pnpm check)
