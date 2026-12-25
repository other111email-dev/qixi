/**
 * ngspice fatal errors and paths with spaces (overnight batch item 9,
 * 2026-11-20). In Ben's workspace "~/Desktop/Zhinu Designs" every run failed
 * with "<tmp>/sp<pid>: No such file or directory · Simulation interrupted due
 * to error! · Error: ngspice.dll cannot recover and awaits to be detached":
 * the shared-library helper's `source <deck>` was split at the space. This
 * workspace has a space in its path on purpose.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, voltageOf } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
import { fatalInLibrary, findNgspice, problems } from "./sim/ngspice.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu ws with spaces "));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models";

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const ngspice = await findNgspice(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

describe("ngspice's fatal-error message in plain words (no ngspice needed)", () => {
  it("names the cause and says the next run starts fresh", () => {
    const log = "Netlist line no. 3:\nUndefined parameter [foo]\nCannot compute substitute\nSimulation interrupted due to error!\nError: ngspice.dll cannot recover and awaits to be detached\n";
    expect(fatalInLibrary(log)).toBe(true);
    const said = problems(log);
    expect(said).toMatch(/Undefined parameter \[foo\]/);
    expect(said).not.toMatch(/awaits to be detached/);
    expect(said).toMatch(/fatal error.*each run starts a fresh ngspice/);
  });
  it("knows the ending of the ngspice program Qixi ships too", () => {
    const log = "Undefined parameter [foo]\nCannot compute substitute\n\nERROR: fatal error in ngspice, exit(1)\n";
    expect(problems(log)).toMatch(/Undefined parameter \[foo\].*each run starts a fresh ngspice/);
    expect(fatalInLibrary("fatal error in the deck")).toBe(false);
  });
});

describe.skipIf(!ngspice.available)("ngspice in a workspace whose path has a space", () => {
  it("runs; a fatal error costs one run and the next run in the same session works", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_tube" });
    const first = await c.call("sim.run", { analysis: { kind: "op" } });
    expect(first.run.error, first.log).toBeUndefined();
    expect(voltageOf(first.run, "B+")!.volts).toBeCloseTo(250, 3);
    const dir = (await c.call("sim.files", {})).dir!;
    expect(dir).toMatch(/ /);

    // A fatal error: a parameter that isn't defined (ngspice's shared library can't go on in that process).
    const bad = await c.call("sim.run", { text: "R_FATAL B+ 0 {nosuch*2}\n.op" });
    expect(fatalInLibrary(bad.log)).toBe(true);
    expect(bad.run.error).toMatch(/Undefined parameter/);
    expect(bad.run.error).toMatch(/each run starts a fresh ngspice/);

    // The same session, straight after: works.
    const again = await c.call("sim.run", { sim: "op" });
    expect(again.run.error, again.log).toBeUndefined();
    expect(voltageOf(again.run, "B+")!.volts).toBeCloseTo(250, 3);
    expect(existsSync(join(placeOf(dir, again.run.dir!), "out.raw"))).toBe(true);
    c.close();
  });

  it("a .temp list runs once per temperature (ngspice alone would use 27 °C for all)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_tube" });
    const r = await c.call("sim.run", { text: ".op\n.temp 5 50" });
    expect(r.run.error, r.log).toBeUndefined();
    expect(r.run.step).toEqual({ ref: "temp", values: ["5", "50"] });
    expect(r.log).toMatch(/TEMP = 5\.0+ /);
    expect(r.log).toMatch(/TEMP = 50\.0+ /);
    const deck = readFileSync(join(placeOf((await c.call("sim.files", {})).dir!, r.run.dir!), "deck.cir"), "utf8");
    expect(deck).toMatch(/^option temp = 50$/m);
    c.close();
  });
});
