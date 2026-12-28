/** `zhinu …` and `niulang …` on a knowledge base newer than this Qixi (Q0111): said, exit 1, nothing written. */
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KB_SCHEMA_VERSION } from "@zhinu/kb";
import { afterAll, beforeAll, expect, it } from "vitest";
import { whyNewer } from "./newer.ts";

const REPO = join(import.meta.dirname, "../../..");
const top = mkdtempSync(join(tmpdir(), "qixi-newer-cli-")), kb = join(top, "kb");
beforeAll(() => {
  cpSync(join(REPO, "fixtures/cards/kb"), kb, { recursive: true });
  const f = join(kb, "_kb/kb.json");
  writeFileSync(f, JSON.stringify({ ...(JSON.parse(readFileSync(f, "utf8")) as object), kbSchemaVersion: KB_SCHEMA_VERSION + 1 }));
});
afterAll(() => rmSync(top, { recursive: true, force: true }));
const all = () => readdirSync(kb, { recursive: true, encoding: "utf8" }).sort().map((f) => { const s = statSync(join(kb, f)); return s.isFile() ? `${f} ${s.size} ${s.mtimeMs}` : f; });
const run = (main: string, ...args: string[]) => spawnSync(process.execPath, ["--no-warnings", join(REPO, main), ...args], { encoding: "utf8", cwd: REPO, env: { ...process.env, QIXI_NODE: "source", ZHINU_KB: kb, ZHINU_CONFIG_DIR: join(top, "config"), ZHINU_CACHE_DIR: join(top, "cache") } });

it("commands that write refuse, whether the folder is named, inside it, or only the default", () => {
  const was = all();
  for (const [main, ...args] of [["packages/cli/src/main.ts", "kb", "migrate", kb], ["packages/cli/src/main.ts", "tech", "list"], ["packages/kb-niulang/src/cli.ts", "recompute", kb, "x"]] as const) {
    const r = run(main, ...args);
    expect(`${r.status} ${r.stderr}`, args.join(" ")).toMatch(/^1 .*newer Qixi.*Update Qixi/s);
  }
  expect(all()).toEqual(was);
}, 60_000);

it("every command but the ones that only read is asked about", async () => {
  const cell = join(kb, "projects");
  for (const cmd of ["kb", "cell", "library", "features", "tech", "models", "unit", "some-new-command"]) expect(await whyNewer(cmd, ["list", cell]), cmd).toMatch(/Update Qixi/);
  expect(await whyNewer("import", ["a.kicad_sch", join(cell, "new")])).toMatch(/Update Qixi/);
  expect(await whyNewer("export", [cell, join(top, "out")])).toBeUndefined();
  for (const cmd of ["nets", "netlist", "log", "check", "people"]) expect(await whyNewer(cmd, [cell]), cmd).toBeUndefined();
});
