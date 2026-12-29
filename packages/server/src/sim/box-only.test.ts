/**
 * ngspice runs commands, so it is started in one place only, in its sandbox: box.ts (Q0095). This test fails when a file
 * that starts programs also speaks of ngspice and isn't listed here with its reason, and when anything goes round box.ts.
 * Adding a way to simulate? Call `runNgspice`, `runDeckIn` or `solveCircuit` (ngspice.ts) and leave this list alone.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../../..");
/** Files that start programs and name ngspice: how many times each starts one, and what. One more is one to look at. */
const MAY: Record<string, [number, string]> = {
  "packages/server/src/sim/box.ts": [3, "the one place: a look at a version, a run in the sandbox, a run where there is none"],
  "packages/server/src/sim/ngspice-shared.py": [0, "loads the library; box.ts starts it in the sandbox"],
  "packages/server/src/sim/models.ts": [2, "OpenVAF: its version, and compiling a Verilog-A model"],
  "packages/server/src/sim/verilog.ts": [3, "Icarus, compiling Verilog in its own box"],
  "packages/server/src/session.ts": [4, "KiCad, and opening a folder or a file with the computer's own program"],
  "apps/zhinu/desktop/app.mjs": [1, "itself, again"],
};
const files: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!/^(node_modules|dist|build|out|vendor|coverage|\..*)$/.test(e.name)) walk(`${dir}/${e.name}`);
    } else if (/\.(ts|tsx|mts|cts|js|mjs|cjs|py|sh)$/.test(e.name) && !/\.(test|spec|bench)\.\w+$/.test(e.name)) files.push(`${dir}/${e.name}`);
  }
};
for (const d of ["packages", "apps", "scripts"]) walk(d);
const text = (f: string) => readFileSync(join(ROOT, f), "utf8");
/** Comments don't start anything. */
const code = (f: string) => (/\.(py|sh)$/.test(f) ? text(f).replace(/^\s*#.*$/gm, "") : text(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, ""));
const STARTS = /child_process|\bjobs\.(run|start)\(|\bimport subprocess\b|\bos\.(system|exec|popen|spawn)|^import ctypes\b/m;
const EACH = /(?<![.\w])(?:spawn|spawnSync|execFile|execFileSync|exec|execSync|fork|run)\(|\bjobs\.(?:run|start)\(/g;

it("only box.ts starts ngspice", () => {
  const found = files.filter((f) => !f.endsWith(".sh")).filter((f) => ((c) => STARTS.test(c) && /ngspice/i.test(c))(code(f)));
  expect(found.filter((f) => !(f in MAY)), "these start programs and name ngspice: go through packages/server/src/sim/ngspice.ts, or list them here with the reason").toEqual([]);
  expect(Object.keys(MAY).filter((f) => !found.includes(f)), "listed, and no longer so").toEqual([]);
  for (const [f, [n, what]] of Object.entries(MAY)) expect(code(f).match(EACH)?.length ?? 0, `${f} starts programs for: ${what}. A new one there isn't ngspice? Then change the number`).toBe(n);
});
it("only ngspice.ts asks box.ts to, and only it knows the library's helper", () => {
  const using = (re: RegExp, but: string[]) => files.filter((f) => !but.includes(f) && re.test(code(f)));
  expect(using(/\b(startNgspice|askNgspice)\b/, ["packages/server/src/sim/box.ts", "packages/server/src/sim/ngspice.ts"])).toEqual([]);
  expect(using(/ngspice-shared/, ["packages/server/src/sim/ngspice.ts", "packages/server/src/sim/ngspice-shared.py"])).toEqual([]);
  expect(using(/kind:\s*["']ngspice["'],\s*label/, ["packages/server/src/sim/box.ts"])).toEqual([]);
});
it("what reads a text an editor wrote is started in a box on a server, or not at all: OpenVAF and Icarus", () => {
  const eats = files.filter((f) => !f.endsWith(".sh") && STARTS.test(code(f)) && /openvaf|iverilog/i.test(code(f)));
  expect(eats.sort(), "a new one? It goes through startCompiler (box.ts)").toEqual(["packages/server/src/sim/models.ts", "packages/server/src/sim/verilog.ts"]);
  const vaf = code("packages/server/src/sim/models.ts");
  expect(vaf).toMatch(/if \(boxNeeded\(\)\) \{\s*const r = await startCompiler\([\s\S]*?\} else await run\(info\.path!/);
  expect(vaf.match(EACH)!.length, "its version, and the one compile after that `else`").toBe(2);
  expect(code("packages/server/src/sim/verilog.ts")).toMatch(/if \(box\.needed && \(!box\.works \|\| detectContainment\(\) !== "bubblewrap"\)\) return fail\(NO_BOX/);
});
it("shell scripts start it only to install or check it, with a deck of their own", () => {
  const found = files.filter((f) => f.endsWith(".sh") && /(^|[\s;&|("'$/])ngspice"?\s+(-b|--version|-v)\b|\$\{?(NGSPICE|NG|BIN|bin|exe)\}?"?\s+(-b|--version)\b/m.test(code(f)));
  expect(found.filter((f) => !/^scripts\/(ngspice-|server-setup|build-ngspice)/.test(f))).toEqual([]);
});
