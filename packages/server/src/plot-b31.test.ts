/**
 * The Plot stands on its own (batch 31 group P, D0505): a run's file named against its own cell (plot.names), the
 * person's Plot windows reported and read (plot.windows, view.plots), view.plot by window, and the agent's plot tools
 * working on the window in use, else the latest run that isn't scratch (f1). The run part needs ngspice.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, kbPathOf, plotViewPathFor, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "plot-b31", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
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

describe("the person's Plot windows (D0505, f1)", () => {
  it("a page reports them, an agent reads them with the one used last, view.plot by window reaches that page", async () => {
    const page = await connect(ben);
    const other = await connect(ben);
    const bot = await connect(agent);
    const got: unknown[] = [];
    page.on("plot", (d) => got.push(d));
    const otherGot: unknown[] = [];
    other.on("plot", (d) => otherGot.push(d));
    await page.call("plot.windows", { windows: [{ id: "plot-a", title: "tran", file: "disk:workspace:p/c/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.raw", label: "tran · 04:31 · c", focused: true }, { id: "plot-b", title: "x.csv", file: "disk:workspace:x.csv" }] });
    const w = (await bot.call("view.plots", {})).windows;
    expect(w.map((x) => [x.id, !!x.focused])).toEqual([["plot-a", true], ["plot-b", false]]);
    await expect(bot.call("plot.windows", { windows: [] })).rejects.toThrow(/person/);
    expect((await bot.call("view.plot", { window: "plot-b", ops: [{ op: "add", signal: "CH1" }] })).delivered).toBe(1);
    await expect.poll(() => got.length).toBe(1);
    expect(got[0]).toMatchObject({ window: "plot-b", ops: [{ op: "add", signal: "CH1" }] });
    expect(otherGot).toHaveLength(0);
    // Review fix 5: another person's page that reported the same id doesn't get it.
    const ann = await connect({ kind: "human", id: "Ann" });
    const annGot: unknown[] = [];
    ann.on("plot", (d) => annGot.push(d));
    await ann.call("plot.windows", { windows: [{ id: "plot-b", title: "x.csv" }] });
    await bot.call("view.plot", { window: "plot-b", ops: [{ op: "add", signal: "CH2" }] });
    await expect.poll(() => got.length).toBe(2);
    expect(annGot).toHaveLength(0);
    ann.close();

    // Review fix 4: a window on a file from this computer (no knowledge base file) is used by its id, no new window.
    const tabs: unknown[] = [];
    page.on("tab", (d) => tabs.push(d));
    await page.call("plot.windows", { windows: [{ id: "plot-a", title: "tran", file: "disk:workspace:p/c/x.raw" }, { id: "plot-c", title: "scope.csv" }] });
    expect((await bot.call("view.plots", {})).windows.map((w) => [w.id, !!w.latest])).toEqual([["plot-a", false], ["plot-c", true]]);
    const r = await runTool("arrange_plot", { ops: [{ op: "add", signal: "CH1" }] }, ctxOf(bot));
    expect(r.text).toMatch(/^Used scope\.csv \(the Plot window opened last\), a file not in the knowledge base\. Sent 1 change/);
    await expect.poll(() => got.length).toBe(3);
    expect(got[2]).toMatchObject({ window: "plot-c" });
    expect(tabs).toHaveLength(0);
    page.close();
    other.close();
    bot.close();
  });
});

describe.skipIf(!ngspice.available)("a run's file and the agent's tools (D0505, f1, f5)", () => {
  it("plot.names reads the run's own cell; with no window the tools use the latest run (not scratch) and keep the view beside its file; with a window, the window", async () => {
    const person = await connect(ben);
    await person.call("cell.open", { id: "fixture/sim_rc" });
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/sim_rc" });
    await person.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true });
    const f = await person.call("plot.runFile", { run: "latest" });
    const path = kbPathOf(f.file);
    expect(path, "the run is kept as files in the knowledge base").toBeTruthy();
    expect(f.label).toMatch(/· sim_rc$/);
    // An agent's scratch run afterwards doesn't become "latest".
    await bot.call("sim.run", { text: "scratch\nV1 a 0 DC 1\nR1 a 0 1k\n.tran 1u 10u\n.end\n", why: "quick check" } as never).catch(() => undefined);
    expect((await bot.call("plot.runFile", { run: "latest" })).file).toBe(f.file);

    // f5: named against sim_rc, from any connection (another cell open on it).
    // Another person's page (Ben's own would pull the agent, which follows his latest window, D0189, onto that cell).
    const elsewhere = await connect({ kind: "human", id: "Ann" });
    await elsewhere.call("cell.open", { id: "fixture/rc_filter" });
    const n = await elsewhere.call("plot.names", { file: f.file!, traces: true });
    expect(n.cell?.name).toBeTruthy();
    expect(n.sheets[0]!.parts.map((p) => p.ref)).toContain("R1");
    expect(n.traces!.map((t) => t.name)).toContain("I(R1)");
    elsewhere.close();

    // f1, no Plot window open: arrange_plot with no run works on that file, keeps the view beside it, says which.
    const r = await runTool("arrange_plot", { ops: [{ op: "clear" }, { op: "add", signal: "/R1" }] }, ctxOf(bot));
    expect(r.text).toMatch(/^Used .*sim_rc/);
    const viewFile = join(process.env.ZHINU_KB!, plotViewPathFor(path!));
    expect(existsSync(viewFile)).toBe(true);
    const v = JSON.parse(readFileSync(viewFile, "utf8")) as { schemaVersion: number; strips: { signals: string[] }[]; by?: Record<string, string> };
    expect(v.schemaVersion).toBe(6);
    expect(v.strips.flatMap((s) => s.signals)).toContain("I(R1)");
    expect(v.by?.["I(R1)"]).toMatch(/qwen3-coder-30b/);

    // f1, a Plot window open on it: the ops go to that window, not a new one.
    const got: { window?: string; ops: unknown[] }[] = [];
    person.on("plot", (d) => got.push(d as never));
    const tabs: unknown[] = [];
    person.on("tab", (d) => tabs.push(d));
    await person.call("plot.windows", { windows: [{ id: "plot-1", title: "tran", file: f.file!, focused: true }] });
    const r2 = await runTool("arrange_plot", { ops: [{ op: "add", signal: "/OUT" }] }, ctxOf(bot));
    expect(r2.text).toMatch(/the Plot window you used last/);
    await expect.poll(() => got.length).toBe(1);
    expect(got[0]!.window).toBe("plot-1");
    expect(JSON.stringify(got[0]!.ops)).toContain("V(/OUT)");
    expect(tabs).toHaveLength(0);
    person.close();
    bot.close();
  }, 60_000);
});
