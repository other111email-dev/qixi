/**
 * The python.* session methods (D0503) through the command API: Settings →
 * Python is a person's preference, checked and merged; an agent runs a script
 * on signals and gets numbers back; only a person downloads or installs; with
 * ngspice, sim_evaluate does maths on the divider's run.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "../index.ts";
import { findNgspice } from "../sim/ngspice.ts";
import { probePython } from "./native.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const FIX = join(import.meta.dirname, "../../../../fixtures/kicad");
const VENV = process.env.ZHINU_TEST_PYTHON ?? join(homedir(), ".cache/zhinu/py-venv/bin/python");
const hasNative = existsSync(VENV) && !!probePython(VENV).py?.scipy;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "calc-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });

describe("python.* through the session", () => {
  it("Settings → Python is checked and merged; status reports it", async () => {
    const person = await connect(ben);
    await expect(person.call("prefs.set", { prefs: { python: { engine: "fast" } } } as never)).rejects.toThrow(/engine is/);
    await expect(person.call("prefs.set", { prefs: { python: { memoryMb: 10 } } } as never)).rejects.toThrow(/memoryMb/);
    await person.call("prefs.set", { prefs: { python: { timeoutS: 15 } } });
    await person.call("prefs.set", { prefs: { python: { path: hasNative ? VENV : "/nonexistent/python3" } } });
    expect((await person.call("prefs.get", {})).python).toEqual({ timeoutS: 15, path: hasNative ? VENV : "/nonexistent/python3" });
    const st = await person.call("python.status", { fresh: true });
    expect(st.prefs.timeoutS).toBe(15);
    expect(st.native.found).toBe(hasNative);
    expect(st.pyodide.available).toBe(true);
    person.close();
  });

  it("only a person downloads, installs, or changes Settings → Python", async () => {
    const bot = await connect(agent);
    await expect(bot.call("prefs.set", { prefs: { python: { allowUncontained: true } } })).rejects.toThrow(/Only the person changes Settings → Python/);
    await expect(bot.call("prefs.set", { prefs: { python: { path: "/bin/sh" } } })).rejects.toThrow(/Only the person/);
    await expect(bot.call("python.fetchPyodide", {})).rejects.toThrow(/Only a person/);
    await expect(bot.call("python.install", {})).rejects.toThrow(/Only a person/);
    bot.close();
  });

  it.skipIf(!hasNative)("an agent runs a script on signals it sends and gets the result, contained", async () => {
    const bot = await connect(agent);
    const x = Array.from({ length: 200 }, (_, i) => i * 1e-5);
    const vin = x.map((t) => Math.sin(2 * Math.PI * 1000 * t));
    const a = await bot.call("python.evaluate", { code: 'rms(V("OUT"))', data: { x, xName: "time", xUnit: "s", signals: [{ name: "V(/IN)", unit: "V", y: vin }, { name: "V(/OUT)", unit: "V", y: vin.map((v) => v / 2) }] } });
    expect(a).toMatchObject({ ok: true, kind: "scalar", engine: "native", reads: ["V(/OUT)"] });
    expect(a.value).toBeCloseTo(0.5 / Math.SQRT2, 2);
    await expect(bot.call("python.evaluate", { code: "" })).rejects.toThrow(/needs code/);
    bot.close();
  });
});

describe.skipIf(!ngspice.available || !hasNative)("sim_evaluate on the divider's run (ngspice; its nets are VIN and VOUT)", () => {
  it("does maths on the saved run without re-simulating, with the formula", async () => {
    const person = await connect(ben);
    await person.call("cell.open", { id: "fixture/sim_divider" });
    const bot = await connect(agent);
    const ctx = ctxOf(bot);
    await bot.call("sim.run", { analysis: { kind: "tran", stop: "4m" } });
    const r = await runTool("sim_evaluate", { code: 'V("VIN") + np.imag(hilbert(V("VOUT")))', unit: "V" }, ctx);
    expect(r.text).toMatch(/Formula \(LaTeX/);
    expect(r.text).toMatch(/mathcal\{H\}/);
    expect(r.text).toMatch(/Result: \d+ points/);
    expect(r.text).toMatch(/Ran in the person's Python/);
    bot.close();
    person.close();
  }, 120_000);
});
