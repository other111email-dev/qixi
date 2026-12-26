/**
 * Step cards (batch 28 e9, D0493; e12, D0494), on a copy of dry run 2's USB LED (fixtures/led): make_steps refuses a
 * wrong pin with the reason and keeps nothing; a plan is kept with the cell; showing a step leaves exactly that step's
 * probes (earlier ones gone), as the agent and as the person; show_probe is a one-step card; the person's window is
 * told (the `steps` event); the evals' runner scores recorded replies (no model).
 */
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, STEP_CARD_RE, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Events, type JoinOptions, type SessionClient, stepOfGroup } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { marksByCell, placesOf } from "./steps-host.ts";

const REPO = join(import.meta.dirname, "../../..");
const ws = mkdtempSync(join(tmpdir(), "zhinu-steps-kb-"));
cpSync(join(REPO, "fixtures/led/workspace"), ws, { recursive: true });
writeFileSync(join(ws, "projects/usb-led/usb-led/hardware/layout/proposals.json"), "[]");
const cfg = mkdtempSync(join(tmpdir(), "zhinu-steps-cfg-"));
const cache = mkdtempSync(join(tmpdir(), "zhinu-steps-cache-"));
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = cfg;
process.env.ZHINU_CACHE_DIR = cache;
delete process.env.ZHINU_AGENT_EDITS;

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "steps-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const CELL = "usb-led";

let url = "";
let close: () => void;
beforeAll(async () => {
  const { serve } = await import("./index.ts");
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close?.();
  for (const d of [ws, cfg, cache]) rmSync(d, { recursive: true, force: true });
});

const connect = (a: Actor, join?: JoinOptions) => connectSession(url, a, WebSocket as never, 5000, undefined, join);
const ctxOf = (c: SessionClient): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const record = <E extends keyof Events>(c: SessionClient, e: E) => {
  const got: Events[E][] = [];
  c.on(e, (d) => got.push(d));
  return got;
};
const settle = () => new Promise((r) => setTimeout(r, 150));
const probesOf = async (c: SessionClient) => Object.values((await c.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe");

const LED_STEPS = {
  title: "The LED doesn't light",
  steps: [
    { title: "5 V in?", text: "VBUS at the connector.", bullets: ["About 5 V: go to step 2", "0 V: the cable"], marks: [{ type: "probe", red: "J1.A9", black: "J1.A12", instrument: "dc_volts" }] },
    { title: "Across R1", text: "Current through R1?", marks: [{ type: "probe", red: "R1.1", black: "R1.2", instrument: "dc_volts" }] },
    { title: "The LED", text: "Diode test.", marks: [{ type: "probe", red: "D1.2", black: "D1.1", instrument: "diode" }] },
  ],
};

describe("step cards (e9, D0493)", () => {
  it("a wrong pin is refused with the reason, and nothing is kept or shown", async () => {
    const w = await connect(ben);
    expect((await w.call("cell.open", { id: "my/usb-led" })).designId).toBe(CELL); // its old name (Q0084)
    const bot = await connect(agent, { follow: w.hello.connection });
    const before = Object.keys((await w.call("state.get", {}))!.project.walkthroughs).length;
    const r = await runTool("make_steps", { ...LED_STEPS, steps: [{ ...LED_STEPS.steps[0]!, marks: [{ type: "probe", red: "J1.A99", black: "GND", instrument: "dc_volts" }] }, LED_STEPS.steps[1]!] }, ctxOf(bot));
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/J1\.A99: J1 has no pin "A99"/);
    expect(r.text).toMatch(/Nothing was shown or kept/);
    expect(Object.keys((await w.call("state.get", {}))!.project.walkthroughs).length).toBe(before);
    // Two pairs in one step, not marked as measured together: split it.
    const two = await runTool("make_steps", { title: "x", steps: [{ title: "both", text: "t", marks: [LED_STEPS.steps[0]!.marks[0]!, LED_STEPS.steps[1]!.marks[0]!] }] }, ctxOf(bot));
    expect(two.isError).toBe(true);
    expect(two.text).toMatch(/2 probe pairs: show one pair a step/);
    w.close();
    bot.close();
  });

  it("is kept with the cell, shows one step's probes at a time, and tells the person's window", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: CELL });
    const told = record(w, "steps");
    const bot = await connect(agent, { follow: w.hello.connection });
    // R1's probes from an earlier question are up (the pile-up Ben saw, e9).
    await runTool("show_probe", { red: "R1.1", black: "R1.2", instrument: "dc_volts" }, ctxOf(bot));
    const r = await runTool("make_steps", LED_STEPS, ctxOf(bot));
    expect(r.isError, r.text).toBe(false);
    const [, cell, id] = STEP_CARD_RE.exec(r.text)!;
    expect(cell).toBe(CELL);
    // Kept with the cell, with its kind, bullets and resolved marks (pages, sides, names).
    const kept = (await w.call("steps.get", { walkthrough: id! })).walkthrough;
    expect(kept).toMatchObject({ title: LED_STEPS.title, kind: "debug" });
    expect(kept.steps[0]).toMatchObject({ bullets: ["About 5 V: go to step 2", "0 V: the cable"], marks: [{ type: "probe", instrument: "dc_volts", red: { text: "J1.A9", page: expect.any(String), side: "top", name: expect.stringContaining("VBUS") }, black: { text: "J1.A12" } }] });
    // Only step 1's pair is up: R1's earlier probes are gone.
    let probes = await probesOf(w);
    expect(probes).toHaveLength(2);
    expect(probes.every((o) => stepOfGroup(o.group)?.n === 1)).toBe(true);
    await settle();
    expect(told.at(-1)).toMatchObject({ cell: CELL, walkthrough: id, step: 1, of: 3, places: [{ cell: CELL, what: "red probe, black probe", side: "top" }], closed: [] });
    // The person clicks Next: step 2's pair only.
    const s2 = await w.call("steps.show", { walkthrough: id!, step: 2 });
    expect(s2).toMatchObject({ step: 2, of: 3, shown: 2 });
    probes = await probesOf(w);
    expect(probes).toHaveLength(2);
    expect(probes.map((o) => stepOfGroup(o.group)?.n)).toEqual([2, 2]);
    // The agent may clear what the person's step showed (they are the steps', not the person's own pills).
    await w.call("steps.clear", { walkthrough: id! });
    expect(await probesOf(w)).toHaveLength(0);
    // It is kept: still there after the steps are taken down.
    expect((await w.call("steps.get", { walkthrough: id! })).walkthrough.steps).toHaveLength(3);
    w.close();
    bot.close();
  });

  it("show_probe is a one-step card", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: CELL });
    const bot = await connect(agent, { follow: w.hello.connection });
    const r = await runTool("show_probe", { red: "J1.A9", black: "GND", instrument: "dc_volts", expected: { value: 5, tolerance: 0.05, unit: "V" }, note: "VBUS at the connector" }, ctxOf(bot));
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/Showing the red probe on J1\.A9 and the black on GND/);
    expect(r.text).toMatch(/don't repeat the steps or the probe places/);
    const [, , id] = STEP_CARD_RE.exec(r.text)!;
    const kept = (await w.call("steps.get", { walkthrough: id! })).walkthrough;
    expect(kept).toMatchObject({ kind: "probe", steps: [{ marks: [{ type: "probe", red: { text: "J1.A9" }, black: { text: "GND", anchor: { type: "net", name: "GND" } } }] }] });
    // Its note stays on the mark, and on the probe as before (ProbeInfo.note: the glyph and its pill show it).
    expect(kept.steps[0]!.marks![0]).toMatchObject({ label: "VBUS at the connector" });
    const shownProbes = await probesOf(w);
    expect(shownProbes).toHaveLength(2);
    expect(shownProbes.map((o) => o.probe!.note)).toEqual(["VBUS at the connector", "VBUS at the connector"]);
    w.close();
    bot.close();
  });

  it("showing a step clears the chat's probes on other open cells too, even with none of the step's marks there", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: CELL });
    const bot = await connect(agent, { follow: w.hello.connection });
    // Another cell, open in the session, where the chat showed a plain probe earlier.
    const maker = await connect(ben);
    const { designId: other } = await maker.call("cell.create", { name: `other-${Date.now().toString(36)}` });
    const there = await connect(agent, { cell: other });
    await there.call("dispatch", { commands: [{ type: "probe.show", args: { red: { anchor: { type: "net", name: "VIN" } }, instrument: "dc_volts" } }] as never, why: "earlier, on the other board" });
    const probesThere = async () => Object.values((await there.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe").length;
    expect(await probesThere()).toBe(1);
    // The person's own probe there stays (D0491).
    const person = await connect(ben, { cell: other });
    await person.call("dispatch", { commands: [{ type: "probe.show", args: { red: { anchor: { type: "net", name: "MINE" } }, instrument: "dc_volts", replace: false } }] as never, why: "mine" });
    expect(await probesThere()).toBe(2);
    const r = await runTool("make_steps", LED_STEPS, ctxOf(bot));
    expect(r.isError, r.text).toBe(false);
    expect(await probesThere()).toBe(1);
    const left = Object.values((await there.call("state.get", {}))!.project.overlays).find((o) => o.kind === "probe")!;
    expect(left.anchor).toEqual({ type: "net", name: "MINE" });
    for (const c of [w, bot, there, person, maker]) c.close();
  });

  it("explain steps use arrows, circles and highlights", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: CELL });
    const bot = await connect(agent, { follow: w.hello.connection });
    const r = await runTool("make_steps", { title: "How it works", kind: "explain", steps: [{ title: "Power", text: "5 V in", marks: [{ type: "circle", at: "J1" }] }, { title: "Current", text: "R1", marks: [{ type: "arrow", from: "J1.A9", to: "R1.1", label: "VBUS" }] }] }, ctxOf(bot));
    expect(r.isError, r.text).toBe(false);
    const ov = Object.values((await w.call("state.get", {}))!.project.overlays).filter((o) => stepOfGroup(o.group));
    expect(ov.map((o) => o.kind)).toEqual(["region"]);
    const [, , id] = STEP_CARD_RE.exec(r.text)!;
    await w.call("steps.show", { walkthrough: id!, step: 2 });
    expect(Object.values((await w.call("state.get", {}))!.project.overlays).filter((o) => stepOfGroup(o.group)).map((o) => o.kind)).toEqual(["arrow"]);
    w.close();
    bot.close();
  });
});

describe("where a step's marks go (steps-host)", () => {
  const end = (text: string, cell?: string, page?: string, side?: "top" | "bottom") => ({ anchor: { type: "net" as const, name: text }, text, ...(cell ? { cell } : {}), ...(page ? { page } : {}), ...(side ? { side } : {}) });
  it("probes on two boards: the red on one, the black on the other, and two places", () => {
    const m = { type: "probe" as const, red: end("J1.1"), black: end("J3.1", "power-board"), instrument: "continuity" as const, conditions: [] };
    const by = marksByCell([m], "led");
    expect(by.get("led")).toMatchObject({ marks: [{ red: { text: "J1.1" } }], blackOnly: [] });
    expect(by.get("power-board")).toMatchObject({ marks: [{ red: { text: "J3.1" } }], blackOnly: [0] });
    expect(placesOf([m], "led")).toEqual([{ cell: "led", what: "red probe" }, { cell: "power-board", what: "black probe" }]);
  });
  it("same board, two pages; same page, two sides", () => {
    const pages = { type: "probe" as const, red: end("U1.1", undefined, "a.kicad_sch", "top"), black: end("U2.1", undefined, "b.kicad_sch", "top"), instrument: "dc_volts" as const, conditions: [] };
    expect(placesOf([pages], "c").map((p) => p.page)).toEqual(["a.kicad_sch", "b.kicad_sch"]);
    const sides = { type: "probe" as const, red: end("U1.1", undefined, "a.kicad_sch", "top"), black: end("U9.1", undefined, "a.kicad_sch", "bottom"), instrument: "dc_volts" as const, conditions: [] };
    expect(placesOf([sides], "c").map((p) => p.side)).toEqual(["top", "bottom"]);
  });
});

describe("agent evals on recorded replies (e12, D0494)", () => {
  it("the good replies pass, the text-only one fails and gets Make steps", async () => {
    const { readCases, recordedModel, readRecorded, runEvals } = await import("./agent-eval.ts");
    const cases = readCases();
    const actor: Actor = { kind: "agent", id: "eval-recorded", model: "recorded reply", provider: "fixtures (not an AI)", onBehalfOf: "eval" };
    const good = await runEvals({ cases, model: recordedModel(), actor });
    expect(good.map((r) => [r.id, r.pass, r.misses])).toEqual(cases.map((c) => [c.id, true, []]));
    expect(good.find((r) => r.id === "led-doesnt-light")!.steps).toBe(3);
    let events: { type: string; actions?: unknown }[] = [];
    const bad = await runEvals({ cases: cases.filter((c) => c.id === "led-doesnt-light"), model: recordedModel({ "led-doesnt-light": readRecorded("led-text-only") }), actor, onEvents: (_c, e) => (events = e) });
    expect(bad[0]).toMatchObject({ pass: false });
    expect(bad[0]!.misses.join("; ")).toMatch(/no step card.*the text lists probe places/);
    expect(events.filter((e) => e.type === "info").at(-1)).toMatchObject({ actions: [{ label: "Make steps" }] });
  }, 120_000);
});
