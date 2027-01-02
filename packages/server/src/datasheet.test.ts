/**
 * Datasheet → symbol (D0135) and datasheet → model (D0136) through the live
 * session: the three test datasheets (fixtures/datasheets, made-up parts) are
 * read by plain code, fixed by hand, turned into a symbol proposal that KiCad
 * re-reads, kept by a person into the design's project library, placed and
 * exported; and fitted models whose checks pass in ngspice. ngspice parts skip
 * without ngspice, Verilog-A without OpenVAF, KiCad checks without kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, DATASHEET_LIB, type SessionClient } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findOpenvaf } from "./sim/models.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("datasheet test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const PDFS = join(import.meta.dirname, "../../../fixtures/datasheets");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "ds-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);
const openvaf = await findOpenvaf(true);
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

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

describe("reading a datasheet (D0135)", () => {
  it("reads the pin table and characteristics by plain code, with where each row came from, and keeps the reading", async () => {
    const c = await connect(ben);
    const r = await c.call("datasheet.read", { base64: pdf("ZL3301"), name: "ZL3301.pdf" });
    expect(r.isNew).toBe(true);
    const d = r.datasheet;
    expect(d.part.mpn).toBe("ZL3301");
    expect(d.partClass).toBe("ldo");
    expect(d.packages).toEqual(["SOT-23-5", "DFN-6"]);
    expect(d.pins.map((p) => p.name)).toEqual(["VIN", "GND", "EN", "NC", "VOUT", "Thermal pad"]);
    expect(d.pins.find((p) => p.name === "NC")!.numbers).toEqual({ "SOT-23-5": "4", "DFN-6": "2, 5" });
    // A description wrapped over two lines is one row.
    expect(d.pins.find((p) => p.name === "EN")!.description).toMatch(/turn it off\. Do not leave floating\.$/);
    expect(d.pins.every((p) => p.ref?.page === 1 && p.by.kind === "extracted")).toBe(true);
    // Characteristics continued on page 3, a second condition row, a parameter wrapped over two lines.
    const ch = d.characteristics;
    expect(ch.filter((x) => x.parameter === "Dropout voltage").map((x) => [x.conditions, x.typ, x.max, x.unit])).toEqual([["IOUT = 100 mA", "75", "120", "mV"], ["IOUT = 300 mA", "230", "350", "mV"]]);
    expect(ch.find((x) => x.symbol === "ILIM")!.ref!.page).toBe(3);
    expect(ch.find((x) => x.symbol === "PSRR")!.parameter).toBe("Power-supply rejection ratio");
    expect(d.extraction.tables.map((t) => [t.kind, t.pages])).toEqual([["pins", [1]], ["characteristics", [2, 3]]]);
    expect(r.path).toBe("common/datasheets/ZL3301/datasheet.jsonl");
    // Records since kbSchemaVersion 18 (Q0036): the header line holds the reading's kind and provenance.
    const stored = JSON.parse(readFileSync(join(WS, r.path!), "utf8").split("\n")[0]!);
    expect(stored.kind).toBe("datasheet");
    expect(stored.provenance).toMatchObject({ origin: "human", by: "Ben" });
    // Read again: the reading (with any edits) is kept.
    expect((await c.call("datasheet.read", { base64: pdf("ZL3301"), name: "ZL3301.pdf" })).isNew).toBe(false);
    expect((await c.call("datasheet.list", {})).datasheets.map((x) => x.mpn)).toContain("ZL3301");
    c.close();
  }, 90_000); // first use loads pdf.js

  it("reads a PDF in the workspace by its file id, like the PDF tab", async () => {
    const c = await connect(ben);
    mkdirSync(join(WS, "docs"), { recursive: true });
    copyFileSync(join(PDFS, "ZD4150.pdf"), join(WS, "docs", "ZD4150.pdf"));
    const r = await c.call("datasheet.read", { fileId: "disk:workspace:docs/ZD4150.pdf" });
    expect(r.datasheet.part.mpn).toBe("ZD4150");
    expect(r.datasheet.source.file).toBe("disk:workspace:docs/ZD4150.pdf");
    expect(r.datasheet.partClass).toBe("diode");
    expect(r.datasheet.packages).toEqual(["SOD-123"]);
    c.close();
  });

  it("people and agents fix cells; every edit is logged with who; only people mark rows checked", async () => {
    const a = await connect(agent);
    const d0 = (await a.call("datasheet.get", { mpn: "ZL3301" })).datasheet!;
    const row = d0.characteristics.find((x) => x.symbol === "IQ")!;
    const d1 = (await a.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "setChar", id: row.id, set: { typ: "55" } }] })).datasheet;
    expect(d1.characteristics.find((x) => x.id === row.id)!.typ).toBe("55");
    expect(d1.characteristics.find((x) => x.id === row.id)!.by).toMatchObject({ kind: "agent", id: "claude-opus-5-5" });
    expect(d1.edits.at(-1)).toMatchObject({ origin: "ai", target: `characteristics/${row.id}.typ`, was: "50", now: "55" });
    await expect(a.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "check", id: row.id }] })).rejects.toThrow(/Only a person/);
    const b = await connect(ben);
    const d2 = (await b.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "setChar", id: row.id, set: { typ: "50" } }, { op: "check", id: row.id }] })).datasheet;
    expect(d2.characteristics.find((x) => x.id === row.id)!.checked).toMatchObject({ by: "Ben" });
    expect(d2.edits.at(-2)).toMatchObject({ origin: "human", by: "Ben" });
    a.close();
    b.close();
  });

  it("the page's words stay beside the shared name and unit, with who matched them, on disk too (Q0579)", async () => {
    const c = await connect(agent), stored = () => readFileSync(join(WS, "common/datasheets/ZL3301/datasheet.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(stored()[0]!.schemaVersion).toBe(6);
    // Plain code's rows are the page's own words, and plain code matched them.
    const iq = stored().find((r) => (r.printed as { symbol?: string } | undefined)?.symbol === "IQ")!;
    expect(iq).toMatchObject({ quantity: "quiescent_current", unit: "uA", printed: { symbol: "IQ" } });
    expect(iq.symbol).toBeUndefined();
    const { claim } = await c.call("datasheet.claim.add", { mpn: "ZL3301", claim: { quantity: "thermal_resistance_junction_ambient", printed: { symbol: "RθJA", unit: "°C/W" }, typ: "180", conditions: "TA = 25 °C, no airflow", from: { page: 2 } }, how: "read off page 2" });
    expect(stored().find((r) => r.id === claim.id)).toMatchObject({ unit: "K/W", typ: "180", printed: { symbol: "RθJA", unit: "°C/W" }, matched: { kind: "agent", model: "claude-opus-5-5", how: "read off page 2", list: "2" } });
    await expect(c.call("datasheet.claim.add", { mpn: "ZL3301", claim: { quantity: "quiescent_current", printed: { unit: "µA" }, unit: "mA", typ: "1" } })).rejects.toThrow(/numbers stay in the printed unit/);
    const b = await connect(ben);
    await b.call("datasheet.claim.edit", { mpn: "ZL3301", id: claim.id, set: { quantity: "thermal_resistance_junction_case" } });
    expect(stored().find((r) => r.id === claim.id)).toMatchObject({ quantity: "thermal_resistance_junction_case", printed: { symbol: "RθJA", unit: "°C/W" }, matched: { kind: "human", id: "Ben" } });
    b.close();
    c.close();
  });

  it("facts in words, tables and the inventory of what was taken are kept, and it says which pages nothing is said about (Q0583)", async () => {
    const c = await connect(agent), mpn = "ZL3301", stored = () => readFileSync(join(WS, "common/datasheets/ZL3301/datasheet.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    await expect(c.call("datasheet.claim.add", { mpn, claim: { quantity: "rohs", value: "surely", from: { page: 1 } } })).rejects.toThrow(/compliant/);
    const { claim } = await c.call("datasheet.claim.add", { mpn, claim: { quantity: "rohs", value: "not stated" } });
    const { table, file } = await c.call("datasheet.table.add", { mpn, table: { title: "Reel", csv: "what,value\nparts,3000\n", from: { page: 2 } } });
    expect(readFileSync(join(WS, "common/datasheets/ZL3301", file), "utf8")).toContain("parts,3000");
    await expect(c.call("datasheet.inventory.set", { mpn, lines: [{ what: "table", name: "Table 9", page: 2, taken: "part", records: [table.id] }] })).rejects.toThrow(/why/);
    const { open } = await c.call("datasheet.inventory.set", { mpn, lines: [{ what: "table", name: "Table 9", page: 2, taken: "yes", records: [table.id, claim.id] }] });
    expect(open.join("\n")).toMatch(/page/);
    const { misfit } = await c.call("datasheet.misfit.add", { mpn, misfit: { title: "Sketch", text: "A sketch without numbers.", lacks: "drawing", page: 2, about: [table.id] } });
    expect((await c.call("datasheet.reading.second", { mpn, notRead: "page 1" })).readings).toBe(1);
    expect(stored().find((r) => r.id === misfit.id)).toMatchObject({ kind: "misfit", lacks: "drawing", by: { kind: "agent" } });
    expect(stored()[0]!.secondReadings).toMatchObject([{ notRead: "page 1", by: { kind: "agent" } }]);
    expect(stored().find((r) => r.kind === "inventory")).toMatchObject({ what: "table", name: "Table 9", taken: "yes", records: [table.id, claim.id], by: { kind: "agent" } });
    c.close();
  });
});

describe("make_symbol: a box symbol from a pin list (item 23)", () => {
  it("an agent makes S1 'Main Switch' with its terminals B, BR, C, R1 as printed; Ben keeps it; it places, wires and exports", async () => {
    const a = await connect(agent);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    const ctx: ToolContext = { call: (m, p) => a.call(m, p), project: async () => (await a.call("state.get", {}))?.project };
    const text = (await runTool("make_symbol", { name: "Main Switch", reference: "S", value: "Main Switch", pins: [{ number: "B" }, { number: "BR" }, { number: "C" }, { number: "R1" }] }, ctx)).text;
    expect(text).toMatch(/Symbol Zhinu_Datasheet:Main_Switch for Main Switch \(a box from a pin list\)/);
    expect(text).toMatch(/ {2}BR BR: passive, (left|right)/);
    if (kicadCli) expect(text).toMatch(/KiCad \(kicad-cli\) read and re-saved the symbol with the same 4 pins/);
    expect(text).toMatch(/Add a part → Make symbol/);
    // Duplicate pin numbers fail the check, and can't be kept.
    const dup = await a.call("datasheet.symbol.make", { name: "Bad", pins: [{ number: "1" }, { number: "1" }] });
    expect(dup.proposal.checks.find((c) => c.id === "duplicates")!.ok).toBe(false);
    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    await expect(b.call("datasheet.symbol.decide", { name: "Bad", keep: true })).rejects.toThrow(/Fix the pin table first/);
    const kept = await b.call("datasheet.symbol.decide", { name: "Main_Switch", keep: true });
    expect(kept.entry!.symbol.pins.map((p) => p.number).sort()).toEqual(["B", "BR", "C", "R1"]);
    expect(kept.entry!.symbol.fields["Reference"]).toBe("S");
    const st = (await b.call("state.get", {}))!.project;
    const r = await b.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: st.rootFile, libSymbol: kept.entry!.symbol, kicad: kept.entry!.kicad, at: { x: 152.4, y: 50.8 }, rotation: 0, fields: { Value: "Main Switch" } } }] as never });
    const placed = (await b.call("state.get", {}))!.project.sheets[st.rootFile]!.symbols.find((x) => x.uuid === r.created[0])!;
    expect(placed.annotations[0]!.reference).toBe("S1");
    const ex = await b.call("cell.export", {}) as { dir: string; check?: { ok: boolean; message: string } };
    if (kicadCli) expect(ex.check?.ok, ex.check?.message).toBe(true);
    a.close();
    b.close();
  }, 180_000);
});

describe("datasheet → symbol (D0135)", () => {
  it("draws the DFN-6 symbol with checks, KiCad re-reads it, a person keeps it, and it places and exports", async () => {
    const a = await connect(agent);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    const { proposal } = await a.call("datasheet.symbol.propose", { mpn: "ZL3301", package: "DFN-6" });
    expect(proposal.status).toBe("proposed");
    expect(proposal.verification).toBe("unverified");
    expect(proposal.proposedBy).toMatch(/claude-opus-5-5/);
    const pin = (n: string) => proposal.pins.find((p) => p.number === n)!;
    expect([pin("6").name, pin("6").type, pin("6").side]).toEqual(["VIN", "power_in", "left"]);
    expect([pin("1").name, pin("1").type, pin("1").side]).toEqual(["VOUT", "power_out", "right"]);
    expect([pin("3").type, pin("3").side]).toEqual(["power_in", "bottom"]);
    expect([pin("2").type, pin("5").type]).toEqual(["no_connect", "no_connect"]);
    // The exposed pad: DFN-6 → pin 7 (KiCad's footprints number it N + 1), to ground, a name without spaces.
    expect([pin("7").name, pin("7").type, pin("7").side]).toEqual(["Thermal_pad", "power_in", "bottom"]);
    // Each pin links back to its datasheet row and where it is in the PDF.
    expect(pin("6").ref).toMatchObject({ page: 1 });
    expect(proposal.checks.filter((x) => !x.ok)).toEqual([]);
    expect(proposal.checks.find((x) => x.id === "pin-count")!.message).toMatch(/6 pins, as DFN-6 has \(and the exposed pad\)/);
    if (kicadCli) expect(proposal.checks.find((x) => x.id === "kicad")!.message).toMatch(/KiCad \(kicad-cli\) read and re-saved the symbol with the same 7 pins/);
    // Only a person keeps it.
    await expect(a.call("datasheet.symbol.decide", { name: "ZL3301", keep: true })).rejects.toThrow(/Only a person/);
    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const kept = await b.call("datasheet.symbol.decide", { name: "ZL3301", keep: true, note: "pins checked against the DFN-6 drawing" });
    expect(kept.proposal).toMatchObject({ status: "kept", verification: "verified", decided: { by: "Ben", keep: true } });
    expect(kept.entry!.symbol.libId).toBe(`${DATASHEET_LIB}:ZL3301`);
    expect(kept.entry!.symbol.pins).toHaveLength(7);
    const dir = (await b.call("files.list", {})).design!.dir;
    expect(readFileSync(join(dir, "sym-lib-table"), "utf8")).toContain(`(name "${DATASHEET_LIB}")`);
    expect(readFileSync(join(dir, `${DATASHEET_LIB}.kicad_sym`), "utf8")).toContain('(symbol "ZL3301"');
    // The project library is searchable and placeable like KiCad's.
    const hits = (await b.call("library.search", { query: "ZL3301" })).hits;
    expect(hits[0]!.libId).toBe(`${DATASHEET_LIB}:ZL3301`);
    const entry = await b.call("library.get", { libId: `${DATASHEET_LIB}:ZL3301` });
    const st = (await b.call("state.get", {}))!.project;
    const sheet = st.rootFile;
    await b.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet, libSymbol: entry.symbol, kicad: entry.kicad, at: { x: 152.4, y: 101.6 }, rotation: 0, mirror: null, unit: 1, fields: {} } }], why: "place the regulator from its datasheet" });
    const ex = await b.call("cell.export", {}) as { dir: string; check?: { ok: boolean; message: string } };
    expect(existsSync(join(ex.dir, `${DATASHEET_LIB}.kicad_sym`))).toBe(true);
    expect(readFileSync(join(ex.dir, "sym-lib-table"), "utf8")).toContain(DATASHEET_LIB);
    if (kicadCli) expect(ex.check?.ok, ex.check?.message).toBe(true);
    a.close();
    b.close();
  }, 180_000); // kicad-cli re-reads the symbol, then checks the export's netlist

  it("splits a dual op-amp into units A, B and power; a pin table with a wrong pin count can't be kept", async () => {
    const b = await connect(ben);
    await b.call("cell.open", { id: "fixture/rc_filter" });
    await b.call("datasheet.read", { base64: pdf("ZA6202"), name: "ZA6202.pdf" });
    const { proposal } = await b.call("datasheet.symbol.propose", { mpn: "ZA6202" });
    expect(proposal.package).toBe("SOIC-8");
    expect(proposal.unitNames).toEqual(["A", "B", "power"]);
    expect(proposal.pins.filter((p) => p.unit === 1).map((p) => p.name).sort()).toEqual(["+INA", "-INA", "OUTA"]);
    expect(proposal.pins.filter((p) => p.unit === 3).map((p) => [p.name, p.side])).toEqual([["V-", "bottom"], ["V+", "top"]]);
    expect(proposal.kicad).toContain("(pin_names (hide yes))");
    if (kicadCli) expect(proposal.checks.find((x) => x.id === "kicad")!.ok).toBe(true);
    // Remove a row: the SOIC-8 has 8 pins, the table now 7.
    const d = (await b.call("datasheet.get", { mpn: "ZA6202" })).datasheet!;
    await b.call("datasheet.edit", { mpn: "ZA6202", ops: [{ op: "removePin", id: d.pins.find((p) => p.name === "OUTB")!.id }] });
    const bad = (await b.call("datasheet.symbol.propose", { mpn: "ZA6202" })).proposal;
    expect(bad.checks.find((x) => x.id === "pin-count")).toMatchObject({ ok: false, message: "SOIC-8 has 8 pins, the table gives 7" });
    expect(bad.checks.find((x) => x.id === "missing")!.message).toBe("No row for pin 7");
    await expect(b.call("datasheet.symbol.decide", { name: "ZA6202", keep: true })).rejects.toThrow(/Fix the pin table first/);
    expect((await b.call("datasheet.symbol.decide", { name: "ZA6202", keep: false })).proposal.status).toBe("dropped");
    b.close();
  }, 120_000);
});

describe.skipIf(!ngspice.available)("datasheet → model (D0136)", () => {
  it("fits the regulator to its characteristics and the figure's points; the checks pass in ngspice and it becomes the default", async () => {
    const b = await connect(ben);
    // Dropout vs output current, clicked on Figure 1 (page 3): axes calibrated on two ticks each.
    const page = { x: (ma: number) => 100 + ma, y: (mv: number) => 560 - (230 * mv) / 400 };
    await b.call("datasheet.edit", { mpn: "ZL3301", ops: [{ op: "figure", figure: {
      title: "Figure 1. Dropout Voltage vs Output Current", quantity: "dropout-iout", page: 3,
      x: { name: "IOUT", unit: "mA", log: false }, y: { name: "VDO", unit: "mV", log: false }, conditions: "",
      calibration: { x: { a: { at: page.x(0), value: 0 }, b: { at: page.x(300), value: 300 } }, y: { a: { at: page.y(0), value: 0 }, b: { at: page.y(400), value: 400 } } },
      pagePoints: [50, 150, 250].map((ma) => ({ x: page.x(ma), y: page.y(2 + 0.76 * ma) })),
    } }] });
    const pre = await b.call("datasheet.checks", { mpn: "ZL3301" });
    expect(pre.checks.map((c) => c.id)).toEqual(["vout", "dropout", "dropout2", "iq", "iq2", "ilim", "f1_1", "f1_2", "f1_3"]);
    expect(pre.skipped.map((s) => s.row)).toContain(d0row(pre, "PSRR"));
    const r = await b.call("sim.model.fit", { mpn: "ZL3301" });
    expect(r.fit.pass, JSON.stringify(r.fit.results.filter((c) => !c.pass))).toBe(true);
    expect(r.validation!.pass, JSON.stringify(r.validation!.checks.filter((c) => !c.pass))).toBe(true);
    expect(r.model!.usable).toBe(true);
    expect(r.model!.verification).toBe("unverified");
    expect(r.model!.doc.form).toBe("behavioural");
    expect(r.model!.doc.numbers.find((n) => n.name === "vref")!.where).toMatch(/datasheet/);
    expect(r.model!.doc.checks.find((c) => c.id === "dropout2")!.points[0]!.where).toMatch(/Dropout voltage, IOUT = 300 mA \(row c\d+, page 2\), typical/);
    expect(r.message).toMatch(/default model/);
    // The ZL3301 placed from its kept symbol (above) now simulates with it: pins mapped by name to the model's ports.
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const st = (await b.call("state.get", {}))!.project;
    const u = Object.values(st.sheets).flatMap((d) => d.symbols).find((x) => x.libId === `${DATASHEET_LIB}:ZL3301`)!;
    const part = await b.call("sim.part", { symbol: u.uuid });
    expect(part.source).toBe("library");
    expect(part.lines.join("\n")).toMatch(/^XU\d+ \S+ \S+ \S+ zh_zl3301$/m);
    expect(part.defs.join("\n")).toContain(".subckt zh_zl3301 vin vout com");
    b.close();
  }, 120_000);

  it("fits the diode's junction parameters by Levenberg–Marquardt (they move) and the op-amp's sections", async () => {
    const b = await connect(ben);
    const d = await b.call("sim.model.fit", { mpn: "ZD4150" });
    expect(d.fit.pass).toBe(true);
    expect(d.validation!.pass, JSON.stringify(d.validation!.checks.filter((c) => !c.pass))).toBe(true);
    expect(d.model!.usable).toBe(true);
    expect(d.fit.evaluations).toBeGreaterThan(3);
    expect(d.fit.values["rs"]).not.toBeCloseTo(d.fit.start["rs"]!, 3);
    expect(d.model!.doc.form).toBe("subckt");
    await b.call("datasheet.read", { base64: pdf("ZA6202"), name: "ZA6202.pdf", replace: true });
    const o = await b.call("sim.model.fit", { mpn: "ZA6202" });
    expect(o.fit.pass, JSON.stringify(o.fit.results.filter((c) => !c.pass))).toBe(true);
    expect(o.validation!.pass, JSON.stringify(o.validation!.checks.filter((c) => !c.pass))).toBe(true);
    expect(o.model!.doc.ports).toEqual(["inp_a", "inn_a", "out_a", "inp_b", "inn_b", "out_b", "vcc", "vee"]);
    expect(o.model!.doc.pins).toMatchObject({ "+INA": "inp_a", "-INB": "inn_b", "V+": "vcc", "V-": "vee" });
    // Per-amplifier supply current, checked for both sections together.
    expect(o.fit.checks.find((c) => c.id === "iq")!.points[0]!.expect).toBeCloseTo(1e-3, 9);
    b.close();
  }, 120_000);

  it.skipIf(!openvaf.available)("fits the Verilog-A regulator (OSDI 0.3 for ngspice-43), compiled once", async () => {
    const b = await connect(ben);
    const r = await b.call("sim.model.fit", { mpn: "ZL3301", form: "verilog-a" });
    expect(r.fit.pass, JSON.stringify(r.fit.results.filter((c) => !c.pass))).toBe(true);
    expect(r.model!.doc.form).toBe("verilog-a");
    expect(r.model!.doc.vaParams).toMatch(/vref=3\.\d+ ilim=/);
    expect(r.validation!.pass, JSON.stringify(r.validation!.checks.filter((c) => !c.pass))).toBe(true);
    b.close();
  }, 180_000);

  it("the agent tools read, propose and fit; a fit with nothing to check says why", async () => {
    const c = await connect(agent);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
    const read = await runTool("datasheet_read", { base64: pdf("ZD4150"), name: "ZD4150.pdf" }, ctx);
    expect(read.isError, read.text).toBe(false);
    expect(read.text).toMatch(/ZD4150 was read before|Read ZD4150/);
    expect(read.text).toMatch(/c1 \| Forward voltage \| VF \| IF = 1 mA/);
    const prop = await runTool("datasheet_propose_symbol", { mpn: "ZD4150" }, ctx);
    expect(prop.text).toMatch(/proposed by .*claude-opus-5-5/);
    expect(prop.text).toMatch(/person keeps or drops it/);
    await c.call("datasheet.edit", { mpn: "ZD4150", ops: [{ op: "setClass", partClass: "other" }] });
    await expect(c.call("sim.model.fit", { mpn: "ZD4150" })).rejects.toThrow(/No model template for "other" parts/);
    c.close();
  }, 60_000);
});

function d0row(pre: { skipped: { row: string; why: string }[] }, what: string) {
  return pre.skipped.find((s) => s.why.includes(what === "PSRR" ? "Power-supply rejection" : what))?.row;
}
