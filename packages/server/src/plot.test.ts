/**
 * The Plot tab's agent path (D0123): an agent arranges a plot through the
 * same plot ops as the tab, by `view.plot` (any plot in the person's view) or
 * `sim.run.plotView` (a run's plot, kept in the design and labelled with the
 * agent's name). With ngspice: a "save all" run has pin currents, and the
 * agent's arrange_plot tool puts signals into strips by unit.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, checkPlotView, chipOfTrace, connectSession, plotFromRaw, type SessionClient, shownSignals } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { placeOf } from "./workspace.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "plot-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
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

describe("plot ops for the person's view (no ngspice needed)", () => {
  it("view.plot reaches the person the agent acts for, marked as the agent's; bad ops are refused", async () => {
    const person = await connect(ben);
    await person.call("cell.open", { id: "fixture/sim_rc" });
    const got: unknown[] = [];
    person.on("plot", (d) => got.push(d));
    const bot = await connect(agent);
    const r = await bot.call("view.plot", { title: "RC step", ops: [{ op: "add", signal: "V(out)" }, { op: "layout", layout: "each" }] });
    expect(r.delivered).toBe(1);
    await expect.poll(() => got.length).toBe(1);
    expect(got[0]).toMatchObject({ title: "RC step", ops: [{ op: "add", signal: "V(out)" }, { op: "layout", layout: "each" }], by: { kind: "agent", model: "qwen3-coder-30b" } });
    await expect(bot.call("view.plot", { ops: [{ op: "spin" }] } as never)).rejects.toThrow(/unknown op/);
    // The tool says the same without a run: by title.
    expect((await runTool("arrange_plot", { title: "RC step", ops: [{ op: "zoom", x: null }] }, ctxOf(bot))).text).toMatch(/Sent 1 change/);
    // Prefs: the mouse bindings are checked.
    await person.call("prefs.set", { prefs: { plotMouse: { wheel: "zoomY" } } });
    expect((await person.call("prefs.get", {})).plotMouse).toEqual({ wheel: "zoomY" });
    await expect(person.call("prefs.set", { prefs: { plotMouse: { wheel: "spin" } } } as never)).rejects.toThrow(/No plot action/);
    bot.close();
    person.close();
  });
});

describe("a run kept as files (D0124): the view beside out.raw", () => {
  it("files.writePlotView writes plot-view.json next to the raw file, checked, and nothing else", async () => {
    const ws = process.env.ZHINU_KB!;
    const dir = join(ws, "sims/rc/runs/2026-11-19T20-00-00");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "out.raw"), "Title: x\n");
    const person = await connect(ben);
    const view = { schemaVersion: 1, layout: "each", strips: [{ id: "s1", signals: ["V(/OUT)"] }], styles: { "V(/OUT)": { color: "#d55e00" } } };
    const r = await person.call("files.writePlotView", { root: "workspace", path: "sims/rc/runs/2026-11-19T20-00-00/out.raw", view: view as never });
    expect(r.path).toBe("sims/rc/runs/2026-11-19T20-00-00/plot-view.json");
    // A version 1 view (D0123) is written as the current version (D0464, D0501: migrated).
    expect(JSON.parse(readFileSync(join(dir, "plot-view.json"), "utf8"))).toMatchObject({ ...view, schemaVersion: 7 });
    // Kept whole (batch 35 k6): the next keep replaces the file by a rename, never rewrites it in place, so a
    // reader (the Plot window, an agent's ops, the e2e) never sees half of it; no temp file is left behind.
    const ino = statSync(join(dir, "plot-view.json")).ino;
    await person.call("files.writePlotView", { root: "workspace", path: "sims/rc/runs/2026-11-19T20-00-00/out.raw", view: { ...view, styles: {} } as never });
    expect(statSync(join(dir, "plot-view.json")).ino).not.toBe(ino);
    expect(JSON.parse(readFileSync(join(dir, "plot-view.json"), "utf8")).styles).toEqual({});
    expect(readdirSync(dir).sort()).toEqual(["out.raw", "plot-view.json"]);
    await expect(person.call("files.writePlotView", { root: "workspace", path: "sims/rc/runs/nope/out.raw", view: view as never })).rejects.toThrow(/No plot file/);
    await expect(person.call("files.writePlotView", { root: "workspace", path: "../../etc/out.raw", view: view as never })).rejects.toThrow(/Not allowed/);
    await expect(person.call("files.writePlotView", { root: "workspace", path: "sims/rc/runs/2026-11-19T20-00-00/out.raw", view: { schemaVersion: 9 } as never })).rejects.toThrow(/schemaVersion 9/);
    person.close();
  });
});

describe.skipIf(!ngspice.available)(`plot views of runs with ${ngspice.version ?? "ngspice"}`, () => {
  it("save all keeps pin currents; the agent arranges strips by unit, styles, zoom; stored in the run, labelled as AI-made", async () => {
    const person = await connect(ben);
    await person.call("cell.open", { id: "fixture/sim_opamp" });
    const bot = await connect(agent);
    const ctx = ctxOf(bot);
    // U1 simulates as the ideal op-amp stand-in (a sub-circuit, so it has pins and an inside).
    expect((await runTool("pick_stand_in", { ref: "U1", stand_in: "opamp" }, ctx)).isError).toBe(false);
    const tabs: unknown[] = [];
    person.on("tab", (d) => tabs.push(d));

    const plain = (await bot.call("sim.run", { analysis: { kind: "tran", stop: "5m" } })).run;
    const all = (await bot.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true })).run;
    const plainNames = plain.plots[0]!.traces.map((t) => t.name);
    const allNames = all.plots[0]!.traces.map((t) => t.name);
    expect(all.plots[0]!.saved).toBe("all");
    const extra = /^(I\(U1\.\d+\)|V\(XU1A?\..+\))$/i;
    expect(plainNames.some((n) => extra.test(n)), plainNames.join(", ")).toBe(false);
    expect(allNames.some((n) => extra.test(n)), allNames.join(", ")).toBe(true);
    expect(allNames.length).toBeGreaterThan(plainNames.length);

    // The run folder (D0124) on its own: deck.cir saves all, run.json says so, and out.raw with run.json gives the same signals the Plot tab browses.
    const { dir } = await person.call("sim.files", {});
    expect(all.dir, "a run folder").toMatch(/^sims\/runs\/[^/]+\/points\/1\/tran$/); // Qixi Q0016: the one run shape
    const folder = placeOf(dir!, all.dir!); // run.dir is design-relative; on disk the spice view's (Qixi Q0008)
    expect(readFileSync(join(folder, "deck.cir"), "utf8")).toMatch(/^\.save all/m);
    expect(readFileSync(join(placeOf(dir!, plain.dir!), "deck.cir"), "utf8")).not.toMatch(/^\.save all/m);
    // Qixi Q0016: run.json is the run folder's (runs/<time>/), three up from the point's test folder.
    const rec = JSON.parse(readFileSync(join(folder, "../../..", "run.json"), "utf8")) as { saveAll?: boolean; nodes: Record<string, string>; tests: string[] };
    expect(rec).toMatchObject({ saveAll: true, tests: ["tran"] });
    const fromFile = plotFromRaw(new Uint8Array(readFileSync(join(folder, "out.raw"))), { deck: readFileSync(join(folder, "deck.cir"), "utf8"), nodes: rec.nodes })[0]!;
    const fileNames = fromFile.traces.map((t) => t.name);
    expect(fileNames).toContain("V(/OUT)");
    expect(fileNames.some((n) => extra.test(n)), fileNames.join(", ")).toBe(true);
    // Its view goes beside it, not into the design.
    const w = await person.call("files.writePlotView", { root: "design", path: `${all.dir}/out.raw`, view: { schemaVersion: 7, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)"] }], styles: {} } });
    expect(w.path).toBe(`${all.dir}/plot-view.json`);
    expect(checkPlotView(JSON.parse(readFileSync(join(folder, "plot-view.json"), "utf8"))).strips[0]!.signals).toEqual(["V(/OUT)"]);

    // Listing: signals and the tree.
    const list = (await runTool("arrange_plot", { run: "latest", show: false }, ctx)).text;
    expect(list).toMatch(/Signals in this plot .*saved with save all/);
    expect(list).toContain("V(OUT) [V]"); // people's names (D0502)

    // Arrange: a current goes into a strip of its own (by unit), a style, a zoom.
    const current = allNames.find((n) => n.startsWith("I("))!;
    const r = await runTool("arrange_plot", { run: all.uuid.slice(0, 8), ops: [{ op: "clear" }, { op: "add", signal: "V(OUT)" }, { op: "add", signal: current }, { op: "style", signal: "/OUT", style: { color: "#d55e00", width: 3, dash: "dash" } }, { op: "zoom", x: { min: 0, max: 1e-3 } }] }, ctx);
    expect(r.isError, r.text).toBe(false);
    // Written as V(OUT) and /OUT (D0502), kept as the run's V(/OUT); listed as people read them.
    expect(r.text).toMatch(new RegExp(`s\\d: ${chipOfTrace(current).replace(/[()]/g, "\\$&")} \\[added by qwen3-coder-30b`));
    const p = (await person.call("state.get", {}))!.project;
    // Kept beside the run's file (D0505: the agent's tools work on a run by its file).
    const v = checkPlotView(JSON.parse(readFileSync(join(folder, "plot-view.json"), "utf8")));
    const iStrip = v.strips.find((s) => s.signals.includes(current))!;
    expect(iStrip.signals.every((s) => s.startsWith("I("))).toBe(true);
    expect(v.strips.find((s) => s.signals.includes("V(/OUT)"))).not.toBe(iStrip);
    expect(v.styles["V(/OUT)"]).toEqual({ color: "#d55e00", width: 3, dash: "dash" });
    // Each strip has its own x (D0501): a zoom without a strip sets every one.
    expect(v.strips.map((s) => s.x)).toEqual(v.strips.map(() => ({ min: 0, max: 1e-3 })));
    expect(v.by?.[current]).toMatch(/qwen3-coder-30b/);
    expect(shownSignals(v)).toContain(current);
    expect(p.provenance[all.uuid]?.createdBy).toMatchObject({ kind: "agent" });
    // The agent worked in the background (D0598): the person's tab opens only when it asks for that.
    expect(tabs).toEqual([]);
    expect((await runTool("arrange_plot", { run: all.uuid.slice(0, 8), show: true }, ctx)).isError).toBe(false);
    await expect.poll(() => tabs.length).toBeGreaterThan(0);
    expect(tabs.at(-1)).toMatchObject({ tab: "plot", kbFile: expect.stringMatching(/out\.raw$/) });

    // The person's own change clears the AI label of that signal (the same ops, on the file's view).
    const kbRel = (tabs.at(-1) as { kbFile: string }).kbFile;
    await person.call("files.writePlotView", { root: "kb", path: kbRel, ops: [{ op: "move", signal: current, strip: "new" }, { op: "add", signal: current, strip: "new" }] });
    const v2 = checkPlotView(JSON.parse(readFileSync(join(folder, "plot-view.json"), "utf8")));
    expect(v2.by?.[current]).toBeUndefined();
    await expect(person.call("dispatch", { commands: { type: "sim.run.plotView", args: { run: all.uuid, ops: [{ op: "add", signal: "V(nope)" }] } } })).rejects.toThrow(/No signal "V\(nope\)"/);
    bot.close();
    person.close();
  });
});
