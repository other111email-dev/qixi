/**
 * Test helpers for Qixi Setup (Q0049): a fake home (HOME, XDG_*, LOCALAPPDATA, APPDATA all inside one temp folder, so
 * no test ever reads or writes the real home's app configs) and a fake payload.
 */
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Runner } from "./files.ts";
import type { Hooks, PayloadManifest } from "./install.ts";
import type { Platform, SetupEnv } from "./platform.ts";

export function fakeHome(platform: Platform = "linux", extra: Record<string, string> = {}): SetupEnv {
  const home = mkdtempSync(join(tmpdir(), "zhinu-setup-home-"));
  return {
    platform,
    arch: "x64",
    home,
    // Windows simulated on a POSIX host: Windows names, POSIX paths. On a Windows host: real Windows paths (batch 40 q6).
    ...(platform === "win32" && process.platform !== "win32" ? { posixPaths: true } : {}),
    env: {
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_STATE_HOME: join(home, ".local", "state"),
      LOCALAPPDATA: join(home, "AppData", "Local"),
      APPDATA: join(home, "AppData", "Roaming"),
      USERPROFILE: home,
      PATH: "",
      ...extra,
    },
  };
}

export function fakePayload(version: string, opts: Partial<PayloadManifest> & { marker?: string } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-setup-payload-"));
  const app = join(dir, "app");
  mkdirSync(join(app, "resources"), { recursive: true });
  writeFileSync(join(app, "qixi"), `#!/bin/sh\necho Qixi ${version}\n`);
  chmodSync(join(app, "qixi"), 0o755);
  writeFileSync(join(app, "resources", `only-in-${version}.txt`), opts.marker ?? version);
  const { marker: _m, ...m } = opts;
  const manifest: PayloadManifest = { payloadSchemaVersion: 1, product: "Qixi", version, kbSchemaVersion: 21, platform: "linux", arch: "x64", app: "app", executable: "qixi", mcp: { command: "{exe}", args: ["{app}/resources/app/qixi/packages/mcp/src/main.ts"], env: { ELECTRON_RUN_AS_NODE: "1" } }, ...m };
  writeFileSync(join(dir, "qixi-payload.json"), JSON.stringify(manifest, null, 2));
  return dir;
}

export interface Call {
  cmd: string;
  args: string[];
  env?: Record<string, string | undefined>;
}

/** A runner that records calls and answers from a table (exit 0, empty output, by default). */
export function fakeRunner(answers: (c: Call) => { code?: number; stdout?: string; stderr?: string } | undefined = () => undefined): { run: Runner; calls: Call[] } {
  const calls: Call[] = [];
  const run: Runner = async (cmd, args, opts) => {
    const c: Call = { cmd, args, ...(opts?.env ? { env: opts.env } : {}) };
    calls.push(c);
    const a = answers(c) ?? {};
    return { code: a.code ?? 0, stdout: a.stdout ?? "", stderr: a.stderr ?? "" };
  };
  return { run, calls };
}

export function fakeHooks(answers?: Parameters<typeof fakeRunner>[0]): Hooks & { calls: Call[]; trashed: string[]; shortcuts: string[][] } {
  const { run, calls } = fakeRunner(answers);
  const trashed: string[] = [];
  const shortcuts: string[][] = [];
  return {
    run, calls, trashed, shortcuts,
    trash: async (p) => void trashed.push(p),
    writeShortcut: (lnk, target) => (shortcuts.push([lnk, target]), true),
    now: () => new Date("2026-12-17T03:00:00Z"),
    setupVersion: "0.1.0",
  };
}

/**
 * Tests that simulate Linux or macOS with POSIX paths, modes, links or GNU tar on the host's own files: only on a POSIX
 * host. On Windows the host's `join` gives backslashes and its files have no modes (batch 40 q6); Setup's real Windows
 * behaviour is checked by the Windows-simulating tests here and by setup-package-check.sh on the Windows runner.
 */
export const SIMULATES_POSIX = process.platform === "win32";
