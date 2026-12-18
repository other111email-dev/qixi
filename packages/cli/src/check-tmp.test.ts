/** `zhinu check` removes the temp folder kicad-cli writes its netlist into (batch 29 c2: one `zhinu-*` folder was left per run). */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const MAIN = join(import.meta.dirname, "main.ts");
const SCH = join(import.meta.dirname, "../../../fixtures/kicad/rc_filter/rc_filter.kicad_sch");
let hasKicad = true;
try {
  execFileSync("kicad-cli", ["version"], { stdio: "pipe" });
} catch {
  hasKicad = false;
}
// The CLI's own temp root. kicad-cli keeps its own `org.kicad.kicad` folder there too (not ours): only `zhinu-*` counts.
const ours = () => readdirSync(tmp).filter((n) => n.startsWith("zhinu-"));
const tmp = mkdtempSync(join(tmpdir(), "zhinu-checktmp-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const zhinu = (...args: string[]) => {
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: tmp, NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? join(tmpdir(), "zhinu-node-compile-cache") };
  const r = spawnSync(process.execPath, ["--no-warnings", MAIN, ...args], { env, encoding: "utf8" });
  return { out: r.stdout, err: r.stderr, code: r.status };
};

it.skipIf(!hasKicad)("zhinu check leaves no temp folder, passing or failing", () => {
  const ok = zhinu("check", SCH);
  expect(ok.out).toMatch(/identical to kicad-cli/);
  expect(ours()).toEqual([]);
  // kicad-cli fails on a schematic that isn't there: the folder goes too.
  const bad = zhinu("check", join(tmp, "missing.kicad_sch"));
  expect(bad.code).toBe(1);
  expect(ours()).toEqual([]);
}, 120_000);
