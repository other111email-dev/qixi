/** A debug tree's circuits in the ngspice program of this computer (D0068), through the one sandboxed start (Q0095). */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinSolver, circuitOf, injectFault } from "@zhinu/core";
import { expect, it } from "vitest";
import { dividerProject } from "../../../../fixtures/debug/divider.ts";
import { faultSolver, solveCircuit } from "./ngspice.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
const c = injectFault(circuitOf(dividerProject(), { supplies: { "+12V": 12 } }), { kind: "wrong_value", refs: ["R2"], detail: "4k7" });

it("ngspice agrees with the built-in solver (skipped without the ngspice program)", async (t) => {
  const spice = await faultSolver();
  if (!spice) return t.skip();
  expect((await spice.solve(c))!.get("vref")).toBeCloseTo((await builtinSolver(c))!.get("vref")!, 4);
  expect((await solveCircuit(c.elements)).name).toMatch(/ngspice/);
});
