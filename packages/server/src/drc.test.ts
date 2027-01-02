/**
 * DRC and LVS through the live session (D0266–D0268) and the agent tools on top: a KiCad project's board
 * is checked with its own rules, findings name their rule and source, agents' waivers are proposals a
 * person keeps, technicians can't waive (D0069), and the GF180 sample runs through the same engine.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
import { writeFileSync } from "node:fs";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: { Tia: "technician" } }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const tia: Actor = { kind: "human", id: "Tia" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
mkdirSync(join(fixtures, "tiny"));
copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, "tiny/tiny.kicad_sch"));
copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, "tiny/tiny.kicad_pcb"));

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });
const toolCtx = (c: SessionClient): ToolContext => ({ call: ((m: string, p: unknown) => c.call(m as never, p as never)) as ToolContext["call"], project: async () => null as never });

describe("DRC through the session (D0266)", () => {
  it("checks the KiCad project's board with its rules; LVS against the schematic; waivers", async () => {
    const human = await connect(ben);
    await human.call("cell.open", { id: "fixture/tiny" });
    expect(await human.call("layout.drc.get", {})).toBeNull();
    const told = next(human, "drc");
    const r = await human.call("layout.drc.run", {});
    expect(await told).toMatchObject({ designId: "fixture/tiny", by: "Ben" });
    expect(r.from).toBe("kicad_pcb");
    expect(r.files).toEqual(["tiny.kicad_pcb"]);
    // As kicad-cli on this board: 2 clearance, 2 hole clearance, 5 unconnected, dangling (tests/kicad-oracle/drc.test.ts).
    expect(r.report.counts).toMatchObject({ clearance: 2, hole_clearance: 2, unconnected_items: 5, via_dangling: 2, track_dangling: 1 });
    expect(r.lvs?.summary).toMatch(/^LVS: /);
    const clr = r.report.findings.find((f) => f.check === "clearance")!;
    // With zone settings kept (D0273) the GND pour's own clearance from the board file can be the governing rule.
    expect(clr.rule?.source).toMatch(/KiCad|kicad_pro|board file/);
    expect(r.text).toContain(clr.id);

    // An agent's waiver is a proposal: still counted.
    const a = await connect(agent);
    await a.call("cell.open", { id: "fixture/tiny" });
    const before = r.report.errors;
    expect((await human.call("layout.file", { fills: false }))?.designId).toBe("fixture/tiny");
    const w = await a.call("layout.drc.waive", { finding: clr.id, reason: "zone clearance handled by the refill" });
    expect(w.waiver).toMatchObject({ status: "proposed", origin: "ai", by: "qwen3-coder-30b" });
    // That made the cell, and gave it its id (Qixi Q0084): the board comes under it, or the page takes it for another cell's.
    expect((await human.call("layout.file", { fills: false }))?.designId).toBe("tiny");
    expect((await human.call("layout.drc.get", {}))!.report.errors).toBe(before);
    // Ben keeps it: out of the counts, kept in the list with who and why; saved with the design.
    const kept = await human.call("layout.drc.keepWaiver", { finding: clr.id });
    expect(kept.waiver.status).toBe("kept");
    const after = (await human.call("layout.drc.get", {}))!;
    expect(after.report.errors).toBe(before - 1);
    expect(after.report.findings.find((f) => f.id === clr.id)?.waived?.reason).toMatch(/kept by Ben/);
    const file = join(process.env.ZHINU_KB!, "projects", "tiny", "tiny", "views", "layout", "waivers.json") /* the cell's layout view (Qixi Q0008) */;
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).schemaVersion).toBe(1);
    // The agent can't take back a person's waiver; a technician can't waive.
    await expect(a.call("layout.drc.unwaive", { finding: clr.id })).rejects.toThrow(/only a person/);
    const t = await connect(tia);
    await t.call("cell.open", { id: "fixture/tiny" });
    await expect(t.call("layout.drc.waive", { finding: clr.id, reason: "x x x" })).rejects.toThrow();
    // Waivers survive a new run.
    const again = await human.call("layout.drc.run", {});
    expect(again.report.findings.find((f) => f.id === clr.id)?.waived?.status).toBe("kept");
    expect((await human.call("layout.drc.unwaive", { finding: clr.id })).removed).toBe(true);
    [human, a, t].forEach((c) => c.close());
  });

  it("agent tools: run_drc, get/explain findings, rules, waive; the GF180 sample through the same engine", async () => {
    const a = await connect(agent);
    await a.call("cell.open", { id: "fixture/tiny" });
    const ctx = toolCtx(a);
    const run = (await runTool("run_drc", {}, ctx)).text;
    expect(run).toMatch(/Checked the cell's .kicad_pcb \(tiny.kicad_pcb\)/);
    expect(run).toMatch(/clearance 2/);
    expect(run).toMatch(/LVS: /);
    const list = (await runTool("get_drc_findings", { check: "hole_clearance" }, ctx)).text;
    expect(list).toMatch(/^2 findings/);
    const id = /id=(\S+)/.exec(list)![1]!;
    const why = (await runTool("explain_drc_finding", { id }, ctx)).text;
    expect(why).toMatch(/Measured 0 mm; needs 0.25 mm/);
    expect(why).toMatch(/min_hole_clearance/);
    expect((await runTool("get_drc_rules", {}, ctx)).text).toMatch(/setup:min_clearance/);
    expect((await runTool("waive_drc_finding", { id, reason: "test" }, ctx)).text).toMatch(/proposed/);
    expect((await runTool("unwaive_drc_finding", { id }, ctx)).text).toMatch(/removed/);
    const ic = (await runTool("run_drc", { sample: "gf180" }, ctx)).text;
    expect(ic).toMatch(/GF180 sample cell/);
    expect(ic).toMatch(/width 6/);
    expect(ic).toMatch(/µm/);
    expect((await runTool("get_drc_rules", { sample: "gf180" }, ctx)).text).toMatch(/M1\.1/);
    a.close();
  });
});
