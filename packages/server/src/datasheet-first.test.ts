/**
 * Parts from the datasheet first (D0238) through the live session: package
 * drawings read by plain code (D0242), footprints generated, checked by
 * kicad-cli and cross-checked against KiCad's library (D0244), kept by a
 * person; the parts policy (D0243) changing what an agent does; a dispute
 * and a newer revision marking the right things out of date (D0245).
 * Uses the made-up test datasheets in fixtures/datasheets (ZL3301 SOT-23-5
 * revisions A and B, ZQ2404 QFN-24). KiCad checks skip without kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, PARTS_POLICY_FILE } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("datasheet-first test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const PDFS = join(import.meta.dirname, "../../../fixtures/datasheets");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "ds-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const kicadLib = existsSync("/usr/share/kicad/footprints/Package_TO_SOT_SMD.pretty/SOT-23-5.kicad_mod");

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const pdf = (name: string) => readFileSync(join(PDFS, `${name}.pdf`)).toString("base64");
const toolCtx = (c: Awaited<ReturnType<typeof connect>>): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });

describe("package drawings and footprints from the datasheet (D0242, D0244)", () => {
  it("reads the SOT-23-5 drawing with each dimension's page and box, and the revision", async () => {
    const c = await connect(ben);
    const r = await c.call("datasheet.read", { base64: pdf("ZL3301"), name: "ZL3301.pdf" });
    const d = r.datasheet;
    expect(d.datasheetSchemaVersion).toBe(3);
    expect(d.source).toMatchObject({ revision: "A", date: "2026-01-15" });
    expect(d.drawings).toHaveLength(1);
    const dr = d.drawings[0]!;
    expect(dr).toMatchObject({ id: "d1", package: "SOT-23-5", page: 4, unit: "mm" });
    expect(dr.dims.map((x) => `${x.symbol} ${x.min}/${x.nom}/${x.max}`)).toEqual(["A 0.90//1.45", "A1 0.00//0.15", "b 0.30//0.50", "c 0.08//0.22", "D 2.80/2.90/3.00", "E 2.60/2.80/3.00", "E1 1.50/1.60/1.75", "e /0.95 BSC/", "L 0.30/0.45/0.60"]);
    expect(dr.dims.find((x) => x.symbol === "E1")!.ref).toMatchObject({ page: 4 });
    // The pins and characteristics are read as before (D0135).
    expect(d.pins).toHaveLength(6);
    c.close();
  });

  it("an agent proposes the SOT-23-5 footprint: IPC-7351B, traced to page 4, KiCad reads it, it matches KiCad's library footprint", async () => {
    const a = await connect(agent);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    const { proposal: p } = await a.call("datasheet.footprint.propose", { mpn: "ZL3301" });
    expect(p).toMatchObject({ name: "ZL3301_SOT-23-5", libId: "Zhinu_Datasheet:ZL3301_SOT-23-5", status: "proposed", verification: "unverified", package: "SOT-23-5" });
    expect(p.proposedBy).toMatch(/claude-opus-5-5/);
    expect(p.footprint.pads.map((x) => x.number)).toEqual(["1", "2", "3", "4", "5"]);
    expect(p.rows).toContain("dims/d1.E1");
    expect(p.footprint.trace.find((t) => t.what === "pads left/right: length")!.from.every((f) => f.ref?.page === 4)).toBe(true);
    expect(p.kicad).toMatch(/^\(footprint "ZL3301_SOT-23-5"\n\t\(version 20241229\)/);
    if (kicadCli) expect(p.checks.find((c) => c.id === "kicad")!.message).toMatch(/read and re-saved the footprint with the same 5 pads/);
    if (kicadLib) {
      const k = p.crossCheck!.sides.find((s) => s.source === "kicad")!;
      expect(k).toMatchObject({ available: true, name: "Package_TO_SOT_SMD:SOT-23-5", rotation: 0 });
      expect(k.differences, k.summary).toEqual([]);
    }
    // JLC/EasyEDA aren't fetched (their terms); the cross-check says so.
    expect(p.crossCheck!.sides.find((s) => s.source === "jlc")).toMatchObject({ available: false });
    // Only a person keeps it.
    await expect(a.call("datasheet.footprint.decide", { name: p.name, keep: true })).rejects.toThrow(/Only a person/);
    a.close();
  }, 120_000);

  it("QFN-24 with exposed pad: the datasheet's land pattern, 25 pads + paste, within KiCad's QFN-24-1EP_4x4mm EP2.6", async () => {
    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    await b.call("datasheet.read", { base64: pdf("ZQ2404"), name: "ZQ2404.pdf" });
    const { proposal: p } = await b.call("datasheet.footprint.propose", { mpn: "ZQ2404" });
    expect(p.footprint.pads).toHaveLength(25);
    expect(p.footprint.pads.find((x) => x.number === "25")).toMatchObject({ w: 2.6, h: 2.6, heatsink: true });
    expect(p.footprint.trace.find((t) => t.what === "pads left/right: length")).toMatchObject({ value: 0.8, how: "datasheet land pattern" });
    expect(p.checks.find((c) => c.id === "land-vs-ipc-x")!.ok).toBe(true);
    if (kicadCli) expect(p.checks.find((c) => c.id === "kicad")!.ok).toBe(true);
    if (kicadLib) {
      const k = p.crossCheck!.sides.find((s) => s.source === "kicad")!;
      expect(k.name).toBe("Package_DFN_QFN:QFN-24-1EP_4x4mm_P0.5mm_EP2.6x2.6mm");
      expect(k.differences.filter((d) => d.level === "error"), k.summary).toEqual([]);
    }
    // A footprint a person exported from elsewhere, turned 90°: the cross-check finds the rotation.
    const turned = p.kicad.replace(/\(at (-?[\d.]+) (-?[\d.]+)\)\n(\t+)\(size ([\d.]+) ([\d.]+)\)/g, (_m, x, y, t, w, h) => `(at ${y} ${-Number(x)})\n${t}(size ${h} ${w})`);
    const again = (await b.call("datasheet.footprint.crossCheck", { name: p.name, others: [{ source: "jlc", name: "QFN-24_L4.0-W4.0-P0.50 (exported by Ben)", text: turned }] })).proposal;
    const jlc = again.crossCheck!.sides.find((s) => s.source === "jlc")!;
    expect(jlc.available).toBe(true);
    expect([90, 270]).toContain(jlc.rotation);
    expect(jlc.differences[0]!.what).toBe("rotation");
    b.close();
  }, 120_000);

  it("a person keeps the SOT-23-5 footprint; the symbol drawn after takes it; the export carries the library", async () => {
    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const kept = await b.call("datasheet.footprint.decide", { name: "ZL3301_SOT-23-5", keep: true, note: "pads checked against page 4" });
    expect(kept.proposal).toMatchObject({ status: "kept", verification: "verified", decided: { by: "Ben" } });
    const dir = (await b.call("files.list", {})).design!.dir;
    expect(existsSync(join(dir, "Zhinu_Datasheet.pretty", "ZL3301_SOT-23-5.kicad_mod"))).toBe(true);
    expect(readFileSync(join(dir, "fp-lib-table"), "utf8")).toContain('(uri "${KIPRJMOD}/Zhinu_Datasheet.pretty")');
    const { proposal: sym } = await b.call("datasheet.symbol.propose", { mpn: "ZL3301", package: "SOT-23-5" });
    expect(sym.footprint).toBe("Zhinu_Datasheet:ZL3301_SOT-23-5");
    const ex = await b.call("cell.export", {}) as { dir: string };
    expect(existsSync(join(ex.dir, "Zhinu_Datasheet.pretty", "ZL3301_SOT-23-5.kicad_mod"))).toBe(true);
    expect(readFileSync(join(ex.dir, "fp-lib-table"), "utf8")).toContain("Zhinu_Datasheet");
    b.close();
  }, 120_000);
});

describe("disputes and revisions (D0245)", () => {
  it("a dispute on E1 marks the footprint disputed, accepted it's out of date; revision B marks the symbol and footprint out of date with what changed", async () => {
    const a = await connect(agent), b = await connect(ben);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    await b.call("cell.open", { id: "fixture/rc_filter" });
    await a.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "dispute", target: "dims/d1.E1.max", claim: "E1 max is 1.70, not 1.75", evidence: { kind: "measurement", text: "10 parts measured with calipers: 1.62–1.68 mm" }, correction: "1.70" }] });
    const fpState = async () => (await b.call("datasheet.derived", { mpn: "ZL3301" })).items.find((i) => i.kind === "footprint")!.state;
    expect((await fpState()).state).toBe("disputed");
    await expect(a.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "decideDispute", id: "x1", accept: true }] })).rejects.toThrow(/Only a person/);
    await b.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "decideDispute", id: "x1", accept: true, note: "matches our parts" }] });
    expect(await fpState()).toMatchObject({ state: "out-of-date", why: [expect.stringMatching(/dispute x1 accepted: E1 max 1.75 → 1.70/)] });
    // Revision B: E1 max and the dropout at 300 mA changed.
    const r = await b.call("datasheet.read", { base64: pdf("ZL3301_revB"), name: "ZL3301_revB.pdf", mpn: "ZL3301", newRevision: true });
    expect(r.datasheet.source.revision).toBe("B");
    expect(r.datasheet.revisions).toHaveLength(1);
    expect(r.datasheet.revisions[0]).toMatchObject({ revision: "A", replacedBy: "Ben" });
    // E1 max was already corrected by the accepted dispute, and revision B prints the same: only the dropout changed.
    expect(r.datasheet.revisions[0]!.changed).toEqual([expect.stringMatching(/^characteristics\/c\d+\.typ$/)]);
    expect(r.message).toMatch(/revision B of ZL3301 \(was revision A\)/);
    expect(r.message).toMatch(/prints the correction of dispute x1/);
    expect(r.datasheet.disputes[0]).toMatchObject({ id: "x1", status: "accepted", fixedIn: "B" });
    const items = (await b.call("datasheet.derived", { mpn: "ZL3301" })).items;
    expect(items.find((i) => i.kind === "footprint")!.state.why).toEqual(["made from revision A; revision B changed nothing it used", expect.stringMatching(/dispute x1 accepted/)]);
    expect(items.find((i) => i.kind === "symbol")!.state).toMatchObject({ state: "out-of-date", why: ["made from revision A; revision B changed nothing it used"] });
    a.close();
    b.close();
  }, 120_000);

  it("a schema-1 reading on disk is read as schema 2 (D0013)", async () => {
    const dir = join(WS, "common/datasheets/OLD1");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "OLD1.datasheet.json"), JSON.stringify({ id: "datasheet:OLD1", kind: "datasheet-reading", title: "Datasheet reading: OLD1", datasheetSchemaVersion: 1, part: { mpn: "OLD1" }, source: { name: "old.pdf", pages: 1, hash: "h" }, extraction: { method: "x", at: "2026-11-20" } }));
    const c = await connect(ben);
    const d = (await c.call("datasheet.get", { mpn: "OLD1" })).datasheet!;
    expect(d.datasheetSchemaVersion).toBe(3);
    expect(d.drawings).toEqual([]);
    c.close();
  });
});

describe("the parts policy decides what the agent does (D0243)", () => {
  it("default: datasheet first; a person changes it; agents can't; AGENTS.md says it", async () => {
    const a = await connect(agent), b = await connect(ben);
    const g = await a.call("partsPolicy.get", {});
    expect(g.source).toBe("default");
    expect(g.policy.symbol.order[0]).toBe("datasheet");
    await expect(a.call("partsPolicy.set", { footprint: { order: ["kicad"] } })).rejects.toThrow(/Only a person/);
    a.close();
    b.close();
  });

  it("with the datasheet first, place_library_part proposes the symbol and footprint and places a stand-in with the datasheet's pins; with KiCad first it uses KiCad's footprint", async () => {
    const a = await connect(agent), b = await connect(ben);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    const ctx = toolCtx(a);
    const r1 = await runTool("place_library_part", { kind: "ic", mpn: "ZQ2404", why: "the USB hub" }, ctx);
    expect(r1.isError, r1.text).toBe(false);
    expect(r1.text).toMatch(/symbol from the datasheet: proposal ZQ2404/);
    expect(r1.text).toMatch(/footprint generated from the package drawing: proposal ZQ2404_QFN-24/);
    expect(r1.text).toMatch(/STAND-IN/);
    expect(r1.text).toMatch(/model: fitted|skipped fitted/);
    const placed = (await a.call("state.get", {}))!.project;
    const sheet = placed.sheets[placed.rootFile]!;
    const standIn = sheet.symbols.at(-1)!;
    // The stand-in has the datasheet's 25 pins (24 and the exposed pad), named as the pin table names them.
    const lib = placed.sheets[placed.rootFile]!.libSymbols[standIn.libId]!;
    expect(lib.pins).toHaveLength(25);
    expect(lib.pins.map((p) => p.name)).toEqual(expect.arrayContaining(["DP0", "VDD33_4", "VDD33_9", "GND"]));
    // Ben puts KiCad first for footprints.
    const set = await b.call("partsPolicy.set", { footprint: { order: ["kicad", "generated"] }, note: "trying KiCad's first" });
    expect(set.message).toMatch(/footprint kicad → generated/);
    expect(readFileSync(join(WS, PARTS_POLICY_FILE), "utf8")).toContain('"kicad",\n      "generated"');
    expect(readFileSync(join(WS, "AGENTS.md"), "utf8")).toMatch(/<!-- zhinu:parts-policy -->[\s\S]*\*\*Footprint\*\* \(density: nominal\)\n1\. `kicad`/);
    const r2 = await runTool("add_library_cell", { library: "real-parts", mpn: "ZL3301", package: "SOT-23-5" }, ctx).catch((e) => ({ isError: true, text: String(e) }));
    // add_library_cell needs the library: make it, then add.
    if (r2.isError && /library/i.test(r2.text)) await runTool("create_library", { name: "real-parts" }, ctx);
    const r3 = await runTool("add_library_cell", { library: "real-parts", mpn: "ZL3301", package: "SOT-23-5" }, ctx);
    expect(r3.isError, r3.text).toBe(false);
    expect(r3.text).toMatch(/footprint Package_TO_SOT_SMD:SOT-23-5 \(kicad\)/);
    a.close();
    b.close();
  }, 180_000);
});
