// scripts/check-deployed-lock.mjs (batch 40 rf): build-setup.sh's check that Setup's deployed packages are the
// lockfile's versions, in both layouts pnpm deploys (its own `.pnpm`, and hoisted flat as Setup is now built).
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script: string = join(import.meta.dirname, "../../../scripts/check-deployed-lock.mjs");
const { notInLock, packageOf } = (await import(script)) as {
  notInLock(dir: string, lock: string): string[];
  packageOf(d: string): { name: string; version: string } | undefined;
};

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      cors:
        specifier: ^2.8.5
        version: 2.8.6

packages:

  '@modelcontextprotocol/sdk@1.32.2':
    resolution: {integrity: sha512-x}

  cors@2.8.6:
    resolution: {integrity: sha512-y}

  vary@1.1.2:
    resolution: {integrity: sha512-z}

snapshots:

  cors@2.8.7:
    dependencies: {}
`;

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "qixi-deploylock-")); dirs.push(d); return d; };
const pkg = (dir: string, name: string, version: string, extra: Record<string, unknown> = {}) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version, ...extra }));
};

describe("check-deployed-lock", () => {
  it("reads .pnpm folder names: scoped, peers, workspace packages skipped", () => {
    expect(packageOf("@modelcontextprotocol+sdk@1.32.2_supports-color@7.2.0_zod@4.6.7")).toEqual({ name: "@modelcontextprotocol/sdk", version: "1.32.2" });
    expect(packageOf("cors@2.8.6")).toEqual({ name: "cors", version: "2.8.6" });
    expect(packageOf("@qixi+ui@file+packages+ui_react@19.3.1")).toBeUndefined();
  });

  it("pnpm's own layout: a version the lockfile's packages don't name is reported (snapshots don't count)", () => {
    const d = tmp();
    mkdirSync(join(d, "node_modules", ".pnpm", "cors@2.8.6", "node_modules", "cors"), { recursive: true });
    mkdirSync(join(d, "node_modules", ".pnpm", "@modelcontextprotocol+sdk@1.32.2_zod@4"), { recursive: true });
    symlinkSync(join(d, "node_modules", ".pnpm", "cors@2.8.6", "node_modules", "cors"), join(d, "node_modules", "cors"));
    expect(notInLock(d, LOCK)).toEqual([]);
    mkdirSync(join(d, "node_modules", ".pnpm", "cors@2.8.7"));
    expect(notInLock(d, LOCK)).toEqual(["cors@2.8.7"]);
  });

  it("hoisted (flat): package folders, nested node_modules, private workspace packages skipped", () => {
    const d = tmp();
    const nm = join(d, "node_modules");
    mkdirSync(join(nm, ".pnpm"), { recursive: true });
    writeFileSync(join(nm, ".pnpm", "lock.yaml"), "");
    pkg(join(nm, "cors"), "cors", "2.8.6");
    pkg(join(nm, "@modelcontextprotocol", "sdk"), "@modelcontextprotocol/sdk", "1.32.2");
    pkg(join(nm, "@qixi", "ui"), "@qixi/ui", "0.0.0", { private: true });
    expect(notInLock(d, LOCK)).toEqual([]);
    pkg(join(nm, "@modelcontextprotocol", "sdk", "node_modules", "vary"), "vary", "1.1.3");
    expect(notInLock(d, LOCK)).toEqual(["vary@1.1.3"]);
  });
});
