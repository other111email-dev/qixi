/** The log of a run may be written by a script (Q0095): reading a few MB of it is quick, and what is left out is said. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RAW_MAX } from "@zhinu/core";
import { expect, it } from "vitest";
import { measureIn } from "../probe-live.ts";
import { runFromFolder } from "./files.ts";
import { dcSolveFailed, fatalInLibrary, osdiLoadFailed, problems, shortLog } from "./ngspice.ts";
import { compiledProblem, verilogFinished, verilogProblem } from "./verilog.ts";

const MB = 1_000_000;
const quick = async (what: string, f: () => unknown) => {
  const t0 = performance.now();
  await f();
  expect(performance.now() - t0, what).toBeLessThan(1500);
};
const HOSTILE: Record<string, string> = {
  "distinct errors": Array.from({ length: 4 * MB / 16 }, (_, i) => `error ${1e8 + i}`).join("\n"),
  "one line": "osdi error ".repeat(4 * MB / 11),
  "blank lines": " \n".repeat(2 * MB),
  "one word": "x".repeat(4 * MB),
  "values": Array.from({ length: 4 * MB / 16 }, (_, i) => `v${1e8 + i} = 1`).join("\n"),
  "deciding words": "osdi d_cosim time reversal\n".repeat(4 * MB / 27),
  "osdi without version": "osdi".repeat(MB),
};

it("a hostile log is read quickly, by all that read it", async () => {
  for (const [what, log] of Object.entries(HOSTILE)) {
    // As every run does it (runDeckIn, runNgspice): shortened first.
    await quick(`${what}: shortened`, async () => {
      const s = await shortLog(log);
      expect(s.length).toBeLessThan(3 * MB);
      problems(s);
      osdiLoadFailed(s);
      verilogProblem(s, "marker");
    });
  }
});
it("a value printed in a log is found quickly, or not found", async () => {
  for (const [what, log] of Object.entries({ ...HOSTILE, "empty lines": "\n".repeat(MB / 10) })) {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-log-"));
    mkdirSync(join(dir, "points"));
    writeFileSync(join(dir, "log.txt"), `${log}\n  gain  =  1.5e+01 at= 3\n`);
    await quick(what, () => expect(measureIn(dir, "gain")).toBe(15));
    await quick(`${what}, not there`, () => expect(measureIn(dir, "loss")).toBeUndefined());
  }
});
it("a short log stays as it is; a long one keeps its ends and what it says about errors, and says so", async () => {
  expect(await shortLog("a\n\n\nb")).toBe("a\n\n\nb");
  const noise = "a line that says nothing\n".repeat(60_000);
  const s = await shortLog(`the start\n${noise}Error: node x9 is lost\n${noise}the end`);
  expect(s.length).toBeLessThan(2.1 * MB);
  expect(s).toMatch(/^the start\n/);
  expect(s).toMatch(/\nthe end$/);
  expect(s).toMatch(/MB of the log are left out here, but for what follows\.\nZhinü: its lines about errors:\nError: node x9 is lost\n/);
  expect(problems(s)).toContain("node x9 is lost");
});
it("what decides whether a run is good is found in a shortened log, whatever else is printed around it", async () => {
  const marker = "Zhinu Verilog runs 0123", noise = "a line of $display with an error count of 0, failed 0, x = 1\n".repeat(18_000);
  const verdict = (l: string) => [verilogProblem(l, marker), verilogFinished(l), dcSolveFailed(l), osdiLoadFailed(l), fatalInLibrary(l), /error: circuit not parsed/i.test(l), /d_process/i.test(l) && /unable to find definition|unknown model/i.test(l)];
  const good = verdict(`${noise}${marker}\n${noise}`);
  expect(verdict(await shortLog(`${noise}${marker}\n${noise}`))).toEqual(good);
  for (const said of [
    "XSPICE time reversal", "d_cosim failed to load simulation binary", "no entry function", "Icarus shim failed", "mismatched XSPICE/co-simulator", "it can not be reused", "Cannot open shared library", "Cannot open dynamic library", "Cannot open DLL",
    "d_cosim: unable to find definition of model x", "unknown model type d_cosim", "d_process: unknown model", "a.v:3: $finish called at 5", "FATAL: a.v:3: gone", "Transient op started", "gmin stepping failed\nsource stepping failed", "no convergence in dc", "dc solution failed",
    "iteration limit reached", "Error opening osdi lib", "x.osdi couldn't be loaded", "osdi of another version", "cannot recover and awaits to be detached", "fatal error in ngspice, exit(1)", "Error: circuit not parsed",
  ]) {
    const log = `${noise}${marker}\n${noise}${said}\n${noise}`;
    expect(verdict(log), said).not.toEqual(good);
    expect(verdict(await shortLog(log)), said).toEqual(verdict(log));
    // Another telling line, printed without end, takes none of its room.
    expect(verdict(await shortLog(`${noise}${marker}\n${"d_cosim: and d_process, FATAL: $finish called at\n".repeat(60_000)}${said}\n${noise}`)), said).toEqual(verdict(`${marker}\nd_cosim: and d_process, FATAL: $finish called at\n${said}\n`));
  }
});
it("values printed in the middle of a long log stay, and what is missing of them is said", async () => {
  const noise = "a line that says nothing\n".repeat(60_000);
  const s = await shortLog(`${noise}vmax                =  1.25e+00 at=  3e-3\n${"v(out) = 1.0e+00\n".repeat(5000)}gain = -3\n${noise}`);
  expect(s).toMatch(/^vmax += +1\.25e\+00 at= +3e-3$/m);
  expect(s).toMatch(/^gain = -3$/m);
  expect(s).toMatch(/values it printed \(not all: at most 2000, and 100 of one name\)/);
  expect(s.split("v(out) = ")).toHaveLength(101);
  expect(await shortLog(`${noise}a = 1\n${noise}`)).toMatch(/Zhinü: values it printed:\na = 1\n/);
  expect(await shortLog(noise + noise)).toMatch(/left out here\.\n/);
});
it("a result read again says too that it was cut, once", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-cut-")), most = RAW_MAX.values;
  writeFileSync(join(dir, "out.raw"), `Title: t\nPlotname: Transient Analysis\nFlags: real\nNo. Variables: 2\nNo. Points: 9\nVariables:\n\t0\ttime\ttime\n\t1\tv(out)\tvoltage\nValues:\n${Array.from({ length: 9 }, (_, i) => `${i}\t${i}\n\t1\n`).join("")}`);
  const read = (warnings: string[]) => runFromFolder(dir, { sim: "t", dir: ".", runDir: ".", files: [], hasRaw: true, record: { analyses: ["tran"], nodes: { out: "out" }, analysis: { kind: "tran" }, warnings } } as never)!;
  expect(read([]).warnings).toEqual([]);
  RAW_MAX.values = 6;
  try {
    expect(read(["other"]).warnings).toEqual(["Too much for one run: only the first 6 values were read.", "other"]);
    expect(read(["Too much for one run: only the first 6 values were read."]).warnings).toHaveLength(1);
  } finally {
    RAW_MAX.values = most;
  }
});
it("a compiled file with an open quote is refused, quickly", async () => {
  await quick("quotes", () => expect(compiledProblem(`S_1 "${'\\"'.repeat(MB)}`, "/usr", new Set())).toMatch(/can't read/));
  expect(compiledProblem('S_1 .scope module, "a\\"b" "c";', "/usr", new Set())).toBeUndefined();
});
