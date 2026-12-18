// scripts/safe-run.sh's sweep of day-old `zhinu-*` temp folders (docs/later.md N), on a folder of its own:
// it must never take a young folder, one with something young inside, or one a live process refers to.
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const SAFE_RUN = join(import.meta.dirname, "../../scripts/safe-run.sh");
const held: ChildProcess[] = [];
afterAll(() => {
  for (const p of held) p.kill("SIGKILL");
});

const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600 * 1000);
/** A folder with a file in it, everything dated two days back (children first: writing one touches its parent). */
function oldDir(root: string, name: string): string {
  const d = join(root, name);
  mkdirSync(join(d, "sub"), { recursive: true });
  writeFileSync(join(d, "sub", "f.txt"), "x");
  for (const p of [join(d, "sub", "f.txt"), join(d, "sub"), d]) utimesSync(p, twoDaysAgo, twoDaysAgo);
  return d;
}

test("sweeps day-old mkdtemp-like zhinu-* folders and nothing else", async () => {
  const root = mkdtempSync(join(tmpdir(), "sweep-root-"));
  const gone = [oldDir(root, "zhinu-ws-abc123"), oldDir(root, "zhinu-e2e-run-Q1w2E3"), oldDir(root, "zhinu-Zz9Yy8")];
  const young = join(root, "zhinu-cfg-young1");
  mkdirSync(young);
  const youngInside = oldDir(root, "zhinu-kb-inner1");
  writeFileSync(join(youngInside, "sub", "new.txt"), "fresh");
  utimesSync(join(youngInside, "sub"), twoDaysAgo, twoDaysAgo);
  utimesSync(youngInside, twoDaysAgo, twoDaysAgo);
  // Hand-made names (all lower case after zhinu-), the fixed ones, and other prefixes stay.
  const keepNames = ["zhinu-batch", "zhinu-export", "zhinu-node-compile-cache", "zhinu-notmkdtemp", "zhinu-backup", "zhinu-design", "zhinu-kb-abcdef", "niulang-cfg-abc123"].map((n) => oldDir(root, n));
  const cwdHeld = oldDir(root, "zhinu-cwd-held01");
  const envHeld = oldDir(root, "zhinu-env-held01");
  held.push(spawn("sleep", ["60"], { cwd: cwdHeld, stdio: "ignore" }));
  held.push(spawn("sleep", ["60"], { env: { ...process.env, ZHINU_KB: envHeld }, stdio: "ignore" }));
  // Named through a link to the root: still in use (compared by resolved path).
  const linkHeld = oldDir(root, "zhinu-link-held1");
  const link = join(mkdtempSync(join(tmpdir(), "sweep-link-")), "root");
  symlinkSync(root, link);
  held.push(spawn("sleep", ["60"], { env: { ...process.env, ZHINU_CONFIG_DIR: join(link, "zhinu-link-held1") }, stdio: "ignore" }));
  await new Promise((r) => setTimeout(r, 200));

  const r = spawnSync("bash", [SAFE_RUN, "--sweep-only"], { env: { ...process.env, ZHINU_SWEEP_DIR: root }, encoding: "utf8" });
  expect(r.status).toBe(0);
  expect(r.stderr).toContain(`swept ${gone.length} temp folder(s)`);
  for (const d of gone) expect(existsSync(d), d).toBe(false);
  for (const d of [young, youngInside, ...keepNames, cwdHeld, envHeld, linkHeld]) expect(existsSync(d), d).toBe(true);
}, 30_000);
