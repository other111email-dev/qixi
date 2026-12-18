/** `--cell` (D0472): `--item` and `--design`, its old names, still work and say the new one. */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const MAIN = join(import.meta.dirname, "main.ts");
const kb = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
mkdirSync(join(kb, "_kb"));
writeFileSync(join(kb, "_kb", "kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 1, name: "test" }));
const env: NodeJS.ProcessEnv = { ...process.env, ZHINU_CONFIG_DIR: mkdtempSync(join(tmpdir(), "zhinu-cfg-")), ZHINU_KB: kb, ZHINU_WORKSPACE: kb, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? join(tmpdir(), "zhinu-node-compile-cache") };
delete env.ZHINU_FEATURES;

const zhinu = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["--no-warnings", MAIN, ...args, "--actor", "Ben"], { env, encoding: "utf8" });
  return { out: r.stdout, err: r.stderr, code: r.status };
};

it("--cell, and --item as its old name with a note", () => {
  expect(zhinu("features", "on", "units", kb).code).toBe(0);
  const now = zhinu("unit", "create", kb, "SN-1", "--type", "board", "--cell", "projects/demo/board");
  expect(now.code).toBe(0);
  expect(now.err).not.toMatch(/is now --cell/);
  const old = zhinu("unit", "create", kb, "SN-2", "--type", "board", "--item", "projects/demo/board");
  expect(old.code).toBe(0);
  expect(old.err).toMatch(/--item is now --cell/);
  const listed = zhinu("unit", "list", kb, "--cell", "projects/demo/board");
  expect(listed.out).toMatch(/SN-1/);
  expect(listed.out).toMatch(/SN-2/);
}, 120_000); // four CLI runs: ~1 s each alone, much slower when every package tests at once
