/**
 * The CLI's start (Q0053, batch 41 s1): each command's code is imported only when it runs, and the commands that
 * skip the add-on check are core. Counted modules, not times, so it holds on any machine.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MODULES } from "@zhinu/core";
import { CLASSIC } from "./usage.ts";

const MAIN = join(import.meta.dirname, "main.ts");
const REPO = join(import.meta.dirname, "../../..");
const tmp = mkdtempSync(join(tmpdir(), "zhinu-cli-start-"));
// A preload that lists the files Node loads (file: URLs), written at exit.
const hook = join(tmp, "count.mjs");
writeFileSync(hook, `import { registerHooks } from "node:module"; import { writeFileSync } from "node:fs";
const seen = []; registerHooks({ load(u, c, n) { if (u.startsWith("file:")) seen.push(u); return n(u, c); } });
process.on("exit", () => writeFileSync(process.env.COUNT_OUT, seen.join("\\n")));`);

/** The files one `zhinu …` loads, from source (QIXI_NODE=source: the pre-built bundle would hide them). */
function loaded(...args: string[]): string[] {
  const out = join(tmp, `loaded-${args.join("-").replace(/[^a-z0-9-]/gi, "_")}.txt`);
  const env = { ...process.env, QIXI_NODE: "source", COUNT_OUT: out, ZHINU_CONFIG_DIR: join(tmp, "cfg"), NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE ?? join(tmpdir(), "zhinu-node-compile-cache") };
  execFileSync(process.execPath, ["--no-warnings", "--import", hook, MAIN, ...args], { env, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  return execFileSync("cat", [out], { encoding: "utf8" }).split("\n").filter(Boolean);
}

it("prints usage without loading any command's code (a handful of files, no package from node_modules)", () => {
  const files = loaded();
  expect(files.filter((f) => f.includes("/node_modules/"))).toEqual([]);
  expect(files.length).toBeLessThanOrEqual(6);
});

it("makes a netlist without the agent, the server, ELK or Electron's side", () => {
  const files = loaded("nets", "fixtures/kicad/rc_filter/rc_filter.kicad_sch");
  for (const not of ["/packages/agent/", "/packages/server/", "elkjs", "/packages/lab/", "@anthropic-ai", "openai"]) expect(files.filter((f) => f.includes(not)), not).toEqual([]);
});

it("the commands that skip the add-on check are core: no add-on lists them", () => {
  const addonCli = MODULES.filter((m) => !m.core).flatMap((m) => m.cli);
  for (const c of [...CLASSIC, "board"]) expect(addonCli, c).not.toContain(c);
});
