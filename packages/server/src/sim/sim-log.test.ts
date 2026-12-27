/** The log of a run may be written by a script (Q0095): reading a few MB of it is quick, and what is left out is said. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { measureIn } from "../probe-live.ts";
import { osdiLoadFailed, problems, shortLog } from "./ngspice.ts";
import { compiledProblem, verilogProblem } from "./verilog.ts";

const MB = 1_000_000;
const quick = (what: string, f: () => unknown) => {
  const t0 = performance.now();
  f();
  expect(performance.now() - t0, what).toBeLessThan(1500);
};
const HOSTILE: Record<string, string> = {
  "distinct errors": Array.from({ length: 4 * MB / 16 }, (_, i) => `error ${1e8 + i}`).join("\n"),
  "one line": "osdi error ".repeat(4 * MB / 11),
  "blank lines": " \n".repeat(2 * MB),
  "one word": "x".repeat(4 * MB),
};

it("a hostile log is read quickly, by all that read it", () => {
  for (const [what, log] of Object.entries(HOSTILE)) {
    // As every run does it (runDeckIn, runNgspice): shortened first.
    quick(`${what}: shortened`, () => {
      const s = shortLog(log);
      expect(s.length).toBeLessThan(3 * MB);
      problems(s);
      osdiLoadFailed(s);
      verilogProblem(s, "marker");
    });
  }
});
it("a value printed in a log is found quickly, or not found", () => {
  for (const [what, log] of Object.entries({ ...HOSTILE, "empty lines": "\n".repeat(MB / 10) })) {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-log-"));
    mkdirSync(join(dir, "points"));
    writeFileSync(join(dir, "log.txt"), `${log}\n  gain  =  1.5e+01 at= 3\n`);
    quick(what, () => expect(measureIn(dir, "gain")).toBe(15));
    quick(`${what}, not there`, () => expect(measureIn(dir, "loss")).toBeUndefined());
  }
});
it("a short log stays as it is; a long one keeps its ends and what it says about errors, and says so", () => {
  expect(shortLog("a\n\n\nb")).toBe("a\n\n\nb");
  const noise = "a line that says nothing\n".repeat(60_000);
  const s = shortLog(`the start\n${noise}Error: node x9 is lost\n${noise}the end`);
  expect(s.length).toBeLessThan(2.1 * MB);
  expect(s).toMatch(/^the start\n/);
  expect(s).toMatch(/\nthe end$/);
  expect(s).toMatch(/MB of the log are left out here; its lines about errors:\nError: node x9 is lost\n/);
  expect(problems(s)).toContain("node x9 is lost");
});
it("a compiled file with an open quote is refused, quickly", () => {
  quick("quotes", () => expect(compiledProblem(`S_1 "${'\\"'.repeat(MB)}`, "/usr", new Set())).toMatch(/can't read/));
  expect(compiledProblem('S_1 .scope module, "a\\"b" "c";', "/usr", new Set())).toBeUndefined();
});
