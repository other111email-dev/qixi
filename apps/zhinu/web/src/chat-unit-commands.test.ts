/** Unit and bring-up chat commands (D0148): answered from the unit files through session calls, no model. */
import type { UnitDetail, UnitEvent, UnitSummary } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { type Call, parseRework, parseUnitsFilter, runUnitCommand, unitReply, usageReply } from "./chat-unit-commands.ts";

const sum = (serial: string, x: Partial<UnitSummary> = {}): UnitSummary => ({ serial, type: "board", title: "mainboard", design: "mainboard", revision: "B", rework: 0, events: 1, ...x });
const ev = (id: string, x: Partial<UnitEvent>): UnitEvent => ({ id, unit: "MB-7", at: "2026-11-19T10:00:00Z", by: "Ben", kind: "note", text: "", ...x }) as UnitEvent;
const rework = ev("e2", { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "erratum 3: missing pull-up" } as Partial<UnitEvent>);
const detail = (): UnitDetail => ({
  record: { serial: "MB-7", type: "board", item: "products/mainboard/hardware", design: "mainboard", revision: "B" } as UnitDetail["record"],
  status: "in-test",
  tree: { serial: "MB-7", children: [] } as unknown as UnitDetail["tree"],
  timeline: [ev("e1", { kind: "built" } as Partial<UnitEvent>), rework, ev("e3", { kind: "reading", target: "3V3", value: 3.31, unit: "V" } as Partial<UnitEvent>)],
  asBuilt: [rework],
  slots: [],
  text: "",
});

/** A fake session: answers from a table, records the calls. */
function fake(answers: Record<string, (p: never) => unknown>) {
  const calls: { method: string; params: unknown }[] = [];
  const call = (async (method: string, params: unknown) => {
    calls.push({ method, params });
    const f = answers[method];
    if (!f) throw new Error(`unexpected ${method}`);
    return f(params as never);
  }) as Call;
  return { call, calls };
}
const on = (...ids: string[]) => (id: string) => ids.includes(id);

describe("/units filters", () => {
  it("reads rework, rev, missing, failing, types and statuses", () => {
    expect(parseUnitsFilter("rework R12")).toEqual({ query: { rework: "R12" } });
    expect(parseUnitsFilter("rev B missing erratum 3")).toEqual({ query: {}, revision: "B", missing: "erratum 3" });
    expect(parseUnitsFilter("failing boards")).toEqual({ query: { type: "board" }, failing: true });
    expect(parseUnitsFilter("status in-repair")).toEqual({ query: { status: "in-repair" } });
    expect(parseUnitsFilter("working with bad solder rev A")).toEqual({ query: { status: "working", text: "bad solder" }, revision: "A" });
    expect(parseUnitsFilter("chipped corner")).toEqual({ query: { text: "chipped corner" } });
  });

  it("/units rev B missing erratum 3: rev B units whose files don't mention it", async () => {
    const { call, calls } = fake({
      "units.list": (p: { query?: { text?: string } }) => (p.query?.text ? [sum("MB-7")] : [sum("MB-7"), sum("MB-8"), sum("MB-9", { revision: "A" })]),
    });
    const r = await runUnitCommand("units", "rev B missing erratum 3", { call, has: on("units") });
    expect(r.reply).toContain("**1 unit rev B, not mentioning “erratum 3”:**");
    expect(r.reply).toContain("**MB-8**");
    expect(r.reply).not.toContain("MB-7");
    expect(r.reply).not.toContain("MB-9");
    expect(r.actions).toEqual([{ label: "MB-8", command: "/unit MB-8" }]);
    expect(calls.map((c) => c.method)).toEqual(["units.list", "units.list"]);
  });

  it("/units rework R12 asks the server; /units failing adds failed bring-up runs", async () => {
    const { call, calls } = fake({
      "units.list": () => [sum("MB-7", { rework: 1 }), sum("MB-8", { status: "failed" }), sum("MB-9")],
      "bringup.run.list": (p: { serial: string }) => (p.serial === "MB-7" ? [{ id: "r1", at: "t", passed: 3, failed: 1, steps: 9, closed: false }] : []),
    });
    expect((await runUnitCommand("units", "rework R12", { call, has: on("units") })).reply).toContain("with rework on R12");
    expect(calls[0]!.params).toEqual({ query: { rework: "R12" } });
    const f = await runUnitCommand("units", "failing", { call, has: on("units", "bringup") });
    expect(f.reply).toContain("**2 units failing:**");
    expect(f.reply).toContain("**MB-7** mainboard (board, mainboard rev B) · 1 rework · bring-up r1: 1 failed");
    expect(f.reply).toContain("**MB-8**");
    expect(f.reply).not.toContain("MB-9");
  });

  it("says when nothing matches, and that the add-on is off", async () => {
    const { call } = fake({ "units.list": () => [] });
    expect((await runUnitCommand("units", "rework R99", { call, has: on("units") })).reply).toBe("No units with rework on R99.");
    expect((await runUnitCommand("units", "", { call, has: on() })).error).toBe(true);
  });
});

describe("/unit", () => {
  it("answers from the record: what it is, rework, latest results, files, and offers bring-up", () => {
    const r = unitReply(detail(), [{ id: "r1", at: "2026-11-19T11:00:00Z", passed: 2, failed: 1, steps: 9, closed: false }]);
    expect(r.reply).toContain("**MB-7**: mainboard (board, built from mainboard rev B) · **in-test**");
    expect(r.reply).toContain("**Rework in effect (1)**");
    expect(r.reply).toContain("wire U3.7 → R12.1: erratum 3: missing pull-up");
    expect(r.reply).toContain("bring-up r1 (2026-11-19): 2/9 passed, **1 failed**, open");
    expect(r.reply).toContain("3V3: 3.31 V");
    expect(r.reply).toContain("`production/units/MB-7/record.md`");
    expect(r.actions).toContainEqual({ label: "record.md", file: "production/units/MB-7/record.md" });
    expect(r.actions).toContainEqual({ label: "run r1", file: "production/units/MB-7/bringup/r1.json" });
    expect(r.actions).toContainEqual({ label: "Resume bring-up", command: "/bringup MB-7" });
  });

  it("/unit SN selects it for the as-built overlay; no serial uses the unit on the bench", async () => {
    const { call, calls } = fake({ "units.get": () => detail(), "bringup.run.list": () => [], "diagnosis.list": () => [] });
    const r = await runUnitCommand("unit", "", { call, has: on("units", "bringup"), current: "MB-7" });
    expect(r.select).toBe("MB-7");
    expect(calls[0]).toEqual({ method: "units.get", params: { serial: "MB-7" } });
    expect(r.actions).toContainEqual({ label: "Start bring-up", command: "/bringup MB-7" });
    // Without the bring-up add-on, no bring-up button.
    const r2 = await runUnitCommand("unit", "MB-7", { call: fake({ "units.get": () => detail() }).call, has: on("units") });
    expect(r2.actions?.some((a) => "command" in a && a.command.startsWith("/bringup"))).toBe(false);
  });

  it("an unknown serial offers to create it", async () => {
    const { call } = fake({ "units.get": () => { throw new Error("No unit TEST-9"); } });
    const r = await runUnitCommand("unit", "TEST-9", { call, has: on("units") });
    expect(r.error).toBe(true);
    expect(r.reply).toContain("No unit **TEST-9**");
    expect(r.actions).toContainEqual({ label: "Create board", command: "/unit new TEST-9 board" });
  });

  it("writes through units.create and units.log as the person", async () => {
    const { call, calls } = fake({ "units.create": () => ({ serial: "TEST-9", message: "TEST-9 created" }), "units.log": () => ({ id: "e9", message: "Logged" }) });
    const ctx = { call, has: on("units", "bringup") };
    expect((await runUnitCommand("unit", "new TEST-9 assembly rev C", ctx)).select).toBe("TEST-9");
    await runUnitCommand("unit", "TEST-9 note bench supply set to 5 V", ctx);
    await runUnitCommand("unit", "TEST-9 status working", ctx);
    await runUnitCommand("unit", "TEST-9 rework wire U3.7 R12.1 erratum 3", ctx);
    expect(calls.map((c) => c.params)).toEqual([
      { type: "assembly", serial: "TEST-9", revision: "C" },
      { serial: "TEST-9", event: { kind: "note", text: "bench supply set to 5 V" } },
      { serial: "TEST-9", event: { kind: "status", status: "working" } },
      { serial: "TEST-9", event: { kind: "rework", action: "wire", from: "U3.7", to: "R12.1", text: "erratum 3" } },
    ]);
    expect((await runUnitCommand("unit", "TEST-9 status sideways", ctx)).error).toBe(true);
    await runUnitCommand("unit", "new SB-9 board", ctx);
    expect(calls.at(-1)!.params).toEqual({ type: "board", serial: "SB-9" });
  });

  it("parses rework", () => {
    expect(parseRework(["value", "R12", "4k7", "too", "slow"])).toEqual({ kind: "rework", action: "value", ref: "R12", value: "4k7", text: "too slow" });
    expect(parseRework(["remove", "C7", "shorted"])).toEqual({ kind: "rework", action: "remove", ref: "C7", text: "shorted" });
    expect(typeof parseRework(["wire", "U3.7"])).toBe("string");
  });
});

describe("/bringup", () => {
  const view = (next = true) => ({ run: { id: "r1", plan: { steps: [{ id: "a" }, { id: "b" }] } }, results: next ? {} : { a: {}, b: {} }, blocked: [], ...(next ? { next: { id: "a" } } : {}), text: "" });

  it("resumes an open run, starts one when there is none, starts over with new", async () => {
    const open = fake({ "bringup.run.get": () => view() });
    const r = await runUnitCommand("bringup", "MB-7", { call: open.call, has: on("units", "bringup") });
    expect(r.reply).toContain("Resuming bring-up r1 on MB-7");
    expect(r.card).toEqual({ type: "bringup", serial: "MB-7" });

    const none = fake({ "bringup.run.get": () => { throw new Error("No run"); }, "bringup.run.start": () => view() });
    const s = await runUnitCommand("bringup", "", { call: none.call, has: on("units", "bringup"), current: "MB-7" });
    expect(s.reply).toContain("**Bring-up r1 on MB-7**: 2 steps");
    expect(none.calls.map((c) => c.method)).toEqual(["bringup.run.get", "bringup.run.start"]);

    const again = fake({ "bringup.run.start": () => view() });
    await runUnitCommand("bringup", "MB-7 new", { call: again.call, has: on("units", "bringup") });
    expect(again.calls.map((c) => c.method)).toEqual(["bringup.run.start"]);
  });

  it("needs a unit and the add-on", async () => {
    const { call } = fake({});
    expect((await runUnitCommand("bringup", "", { call, has: on("units", "bringup") })).reply).toContain("Which unit?");
    expect((await runUnitCommand("bringup", "MB-7", { call, has: on("units") })).reply).toContain("add-on");
  });
});

describe("/usage", () => {
  it("shows the local counts and where the file is", () => {
    expect(usageReply({ counts: {}, path: "/home/x/.config/zhinu/command-usage.json" })).toContain("No commands counted yet");
    const r = usageReply({ counts: { "/unit": 2, "/bringup": 5 }, path: "/p.json", since: "2026-11-20T01:00:00Z" });
    expect(r.indexOf("/bringup")).toBeLessThan(r.indexOf("/unit"));
    expect(r).toContain("since 2026-11-20");
    expect(r).toContain("never sent anywhere");
  });
});
