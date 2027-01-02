/**
 * The datasheet as records on top of the grammar (Qixi Q0036, batch 37 X1): a v3 reading → records → the same reading;
 * records the reading has no place for survive a save; the record tools (claims, figures, issues, groups); findings
 * (unknown words flagged, not refused; the symbol against the pin claims). Made-up parts (D0135's rule).
 */
import { describe, expect, it } from "vitest";
import { addClaim, addFigure, addMisfit, addSecondReading, addTable, datasheetFindings, editClaim, groupsByColumn, inventoryGaps, linkFindings, listClaims, migrateReadingV3, parseDatasheetView, pinFindings, raiseIssue, readingFromView, setGroups, setInventory, viewFromReading, datasheetViewText, type DatasheetView } from "./datasheet-records.ts";
import { editDatasheet, type DatasheetDoc } from "./datasheet.ts";
import { notInRegisters } from "@zhinu/kb";

const DIR = "libraries/parts/ZX1/views/datasheet";
const by = { kind: "extracted" as const, id: "pdf-text (run by Ben)", at: "2026-12-01T00:00:00.000Z" };
const ref = (page: number, y: number) => ({ page, x: 40, y, w: 100, h: 8 });
const v3 = {
  id: "datasheet:ZX1", kind: "datasheet-reading", title: "Datasheet reading: ZX1", datasheetSchemaVersion: 3,
  part: { mpn: "ZX1", manufacturer: "Made-up" },
  source: { name: "zx1.pdf", pages: 4, hash: "abc", revision: "B", kept: `${DIR}/zx1.pdf`, sha256: "s".repeat(64) },
  partClass: "ldo", packages: ["SOT-23-5"],
  pins: [{ id: "p1", name: "IN", numbers: { "SOT-23-5": "1" }, type: "PWR", description: "input", ref: ref(2, 100), by }, { id: "p2", name: "GND", numbers: { "SOT-23-5": "2" }, type: "PWR", description: "", by, checked: { by: "Ben", at: "2026-12-02" } }],
  characteristics: [{ id: "c1", parameter: "Dropout voltage", symbol: "VDO", conditions: "IOUT = 100 mA", min: "", typ: "75", max: "120", unit: "mV", ref: ref(3, 200), by }],
  figures: [{ id: "f1", title: "Dropout vs IOUT", quantity: "dropout-iout", page: 3, x: { name: "IOUT", unit: "mA", log: false }, y: { name: "VDO", unit: "mV", log: false }, conditions: "", points: [{ x: 10, y: 8 }, { x: 100, y: 75 }], by: { kind: "agent", id: "claude-opus-5-5" } }],
  drawings: [], revisions: [{ revision: "A", name: "zx1-a.pdf", hash: "old", pages: 4, replacedAt: "2026-11-01", replacedBy: "Ben", changed: ["characteristics/c1.typ"] }],
  disputes: [{ id: "x1", target: "characteristics/c1.max", claim: "max is 130 per errata", evidence: { kind: "errata", text: "ER-1" }, correction: "130", printed: "120", by: { kind: "human", id: "Ben" }, at: "2026-12-03", status: "open" }],
  extraction: { method: "pdf-text: pdf.js text positions, plain code (D0135, D0242)", at: "2026-12-01", tables: [], notes: ["n"] },
  edits: [{ at: "2026-12-02", by: "Ben", origin: "human", target: "pins/p2", now: "x" }],
  aliases: ["ZX1"],
};

describe("a v3 reading as records", () => {
  const v = migrateReadingV3(v3, DIR);
  it("keeps everything the reading had (pins, characteristics, figures in a CSV, revisions as sources, disputes as issues, edits)", () => {
    expect(v.header).toMatchObject({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZX1" }, partClass: "linear_regulator", aliases: ["ZX1"] });
    expect(v.header.sources.map((s) => [s.id, s.rev, !!s.replaced])).toEqual([["s1", "B", false], ["s2", "A", true]]);
    expect(v.files["data/f1.csv"]).toBe("IOUT [mA],VDO [mV]\n10,8\n100,75\n");
    expect(v.records.find((r) => r.id === "c1")).toMatchObject({ kind: "claim", quantity: "dropout_voltage", from: { source: "s1", page: 3 }, by: { how: v3.extraction.method } });
    expect(v.records.find((r) => r.id === "x1")).toMatchObject({ kind: "issue", type: "disputes", about: ["characteristics/c1.max"] });
    const back = readingFromView(parseDatasheetView(datasheetViewText(v), v.files), DIR);
    const { provenance: _p, ...want } = v3 as Record<string, unknown>;
    expect(JSON.parse(JSON.stringify(back))).toEqual(JSON.parse(JSON.stringify({ ...want, source: { ...v3.source }, pins: v3.pins, figures: [{ ...v3.figures[0], by: { kind: "agent", id: "claude-opus-5-5" } }] })));
  });

  it("a save keeps records the reading has no place for, and fields the tools added", () => {
    const w = addClaim(v, { quantity: "quiescent_current", typ: "30", unit: "uA", at: { temperature: "25 Cel" }, from: { page: 3 } }, { kind: "human", id: "Ben" }, "2026-12-14").view;
    const w2 = editClaim(w, "c1", { at: { temperature: "25 Cel" } }, { kind: "agent", id: "claude-opus-5-5" }, "2026-12-14").view;
    const doc = readingFromView(w2, DIR);
    const edited = editDatasheet(doc, [{ op: "setChar", id: "c1", set: { typ: "76" } }], { kind: "human", id: "Ben" }, "2026-12-14");
    const saved = viewFromReading(edited, w2, DIR);
    expect(saved.records.find((r) => r.id === "c1")).toMatchObject({ typ: "76", at: { temperature: "25 Cel" }, quantity: "dropout_voltage" });
    expect(saved.records.find((r) => r.id === "q1")).toMatchObject({ quantity: "quiescent_current", at: { temperature: "25 Cel" } });
    expect(saved.header.sources).toHaveLength(2);
  });
});

const fam = (): DatasheetView => parseDatasheetView(
  [
    JSON.stringify({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZL1" }, sources: [{ id: "s1", name: "zl.pdf" }] }),
    JSON.stringify({ kind: "variants", id: "family", table: "data/family.csv", keys: ["part"], groups: [] }),
    JSON.stringify({ kind: "claim", id: "family.r10", parameter: "r10", column: "data/family.csv#r10", family: true }),
    JSON.stringify({ kind: "claim", id: "p1", quantity: "pin", pin: { name: "A", numbers: { DIP: "1" } } }),
    JSON.stringify({ kind: "claim", id: "p2", quantity: "pin", pin: { name: "B", numbers: { DIP: "2" } } }),
  ].join("\n"),
  { "data/family.csv": "when.part,r10 [kOhm],peak [nm]\nZL1-A,5-10,540\nZL1-B,10-20,540\nZL1-C,20-30,560\n" },
);

describe("the record tools", () => {
  it("an agent's claim without a model id is accepted, marked model not reported; it may not estimate", () => {
    const r = addClaim(fam(), { quantity: "dark_resistance", min: "1", unit: "MOhm", variants: ["ZL1-A"] }, { kind: "agent", id: "" }, "t");
    expect(r.claim.by).toMatchObject({ kind: "agent", model: "model not reported" });
    expect(datasheetFindings(r.view).some((f) => /no model id/.test(f.message))).toBe(true);
    expect(() => addClaim(fam(), { quantity: "dark_resistance", min: "1", estimated: true }, { kind: "agent", id: "m" })).toThrow(/Only a person/);
    expect(addClaim(fam(), { quantity: "dark_resistance", min: "1", estimated: true }, { kind: "human", id: "Ben" }).claim.estimated).toBe(true);
  });

  it("a claim on a table column must name a real column", () => {
    expect(() => addClaim(fam(), { quantity: "light_resistance", column: "data/family.csv#nope" }, { kind: "human", id: "Ben" })).toThrow(/no column nope/);
    expect(addClaim(fam(), { quantity: "light_resistance", column: "data/family.csv#r10", at: { illuminance: "10 lx" } }, { kind: "human", id: "Ben" }).claim.column).toBe("data/family.csv#r10");
  });

  it("unknown words are flagged, not refused", () => {
    const r = addClaim(fam(), { quantity: "wobble", typ: "1", at: { humidity: "50 %" } }, { kind: "human", id: "Ben" });
    const f = datasheetFindings(r.view).map((x) => x.message).join("\n");
    expect(f).toMatch(/quantity "wobble"/);
    expect(f).toMatch(/condition "humidity"/);
  });

  it("figures: traced points in a CSV; an error only with code's method", () => {
    const r = addFigure(fam(), { id: "fig4", title: "R vs illuminance", x: { quantity: "illuminance", unit: "lx", log: true }, y: { quantity: "resistance", unit: "kOhm", log: true }, csv: "illuminance [lx],resistance [kOhm]\n1,100\n10,20\n", variants: ["ZL1-B"], from: { page: 5 } }, { kind: "agent", id: "claude-opus-5-5" });
    expect(r.file).toBe("data/fig4.csv");
    expect(r.view.files["data/fig4.csv"]).toBe("illuminance [lx],resistance [kOhm]\n1,100\n10,20\n");
    expect(() => addFigure(fam(), { title: "x", x: { quantity: "a" }, y: { quantity: "b" }, points: [[1, 2]], error: { y: 0.1, method: "" } }, { kind: "agent", id: "m" })).toThrow(/method/);
    expect(() => addFigure(fam(), { title: "x", x: { quantity: "a" }, y: { quantity: "b" }, csv: "a,b\n1,x\n" }, { kind: "agent", id: "m" })).toThrow(/two numbers/);
  });

  it("groups by a column (plain code), issues, and claims listed by variant through their group", () => {
    let v = fam();
    const groups = groupsByColumn(v, "family", "peak");
    expect(groups).toEqual([{ id: "peak-540", name: "peak 540 nm", variants: ["ZL1-A", "ZL1-B"] }, { id: "peak-560", name: "peak 560 nm", variants: ["ZL1-C"] }]);
    v = setGroups(v, "family", groups, { kind: "human", id: "Ben" });
    v = addClaim(v, { id: "q9", quantity: "spectral_peak", typ: "540", unit: "nm", variants: ["peak-540"] }, { kind: "human", id: "Ben" }).view;
    expect(listClaims(v, { variant: "ZL1-B" }).map((r) => r.id)).toContain("q9");
    expect(listClaims(v, { variant: "ZL1-C" }).map((r) => r.id)).not.toContain("q9");
    const i = raiseIssue(v, { type: "missing", about: ["family"], variants: ["peak-560"], text: "one spectral curve for two groups" }, { kind: "human", id: "Ben" });
    expect(i.issue).toMatchObject({ type: "missing", status: "open" });
    expect(() => raiseIssue(v, { type: "missing", about: ["nope"], text: "x" }, { kind: "human", id: "Ben" })).toThrow(/No record nope/);
  });

  it("the symbol against the pin claims: a mismatch is a finding, nothing is overwritten", () => {
    const v = fam();
    const before = JSON.stringify(v.records);
    const f = pinFindings(v, [{ number: "1", name: "A" }, { number: "2", name: "C" }, { number: "3", name: "D" }]);
    expect(f.map((x) => x.message)).toEqual([
      'symbol pin 2 is "C", the datasheet\'s pin claim p2 says "B"',
      "symbol pin 3 (D) has no pin claim",
    ]);
    expect(JSON.stringify(v.records)).toBe(before);
  });
});

export type { DatasheetDoc };

describe("record tools keep who made and who checked a record (batch 37 fixA)", () => {
  const agent = { kind: "agent" as const, id: "claude-opus-5-5" };
  const ben = { kind: "human" as const, id: "Ben" };
  const v = (): DatasheetView => migrateReadingV3(v3, DIR);
  it("a claim edit can't set by, checked, kind, id or family", () => {
    for (const set of [{ by: { kind: "human", id: "Ben" } }, { checked: { by: "Ben", at: "2026-12-14" } }, { kind: "issue" }, { id: "zz" }, { family: true }]) {
      expect(() => editClaim(v(), "c1", set as never, agent)).toThrow(/can't set/);
      expect(() => editClaim(v(), "c1", set as never, ben)).toThrow(/can't set/);
    }
    const ok = editClaim(v(), "c1", { typ: "80" }, agent).claim;
    expect(ok).toMatchObject({ typ: "80", by: { kind: "agent", id: "claude-opus-5-5" } });
    expect(ok.checked).toBeUndefined();
  });
  it("an agent's add never replaces a person's or a checked record; a person's may", () => {
    const w = v();
    expect(w.records.find((r) => r.id === "p2")?.checked).toBeTruthy();
    expect(() => addClaim(w, { id: "p2", quantity: "pin", pin: { name: "GND" } }, agent)).toThrow(/doesn't replace/);
    expect(() => raiseIssue(w, { id: "x1", type: "missing", about: ["c1"], text: "t" }, agent)).toThrow(/doesn't replace/);
    const h = addClaim(w, { id: "q7", quantity: "dark_resistance", min: "1" }, ben).view;
    expect(() => addFigure(addFigure(h, { id: "fh", title: "t", x: { quantity: "a" }, y: { quantity: "b" }, points: [[1, 2]] }, ben).view, { id: "fh", title: "t2", x: { quantity: "a" }, y: { quantity: "b" }, points: [[1, 3]] }, agent)).toThrow(/doesn't replace/);
    expect(addClaim(h, { id: "q7", quantity: "dark_resistance", min: "2" }, ben).claim.min).toBe("2");
    // An agent's own extracted record (plain code's) may be replaced by an agent's add.
    expect(addClaim(w, { id: "c1", quantity: "dropout_voltage", typ: "75" }, agent).claim.by?.kind).toBe("agent");
  });
});

describe("a figure never takes another record's data file (batch 37 fixA)", () => {
  it("refuses an id whose file name another figure has", () => {
    const ben = { kind: "human" as const, id: "Ben" };
    const w = addFigure(migrateReadingV3(v3, DIR), { id: "fig 4", title: "a", x: { quantity: "a" }, y: { quantity: "b" }, points: [[1, 2]] }, ben);
    expect(w.file).toBe("data/fig_4.csv");
    expect(() => addFigure(w.view, { id: "fig_4", title: "b", x: { quantity: "a" }, y: { quantity: "b" }, points: [[1, 3]] }, ben)).toThrow(/fig 4's data/);
    expect(w.view.files["data/fig_4.csv"]).toContain("1,2");
  });
});

describe("as printed, beside Qixi's names (Q0579)", () => {
  const v4 = (records: unknown[]) => [JSON.stringify({ kind: "datasheet", schemaVersion: 4, part: { mpn: "ZT1" }, partClass: "bjt", sources: [{ id: "s1", name: "zt.pdf", hash: "h", pages: 2 }] }), ...records.map((r) => JSON.stringify({ from: { source: "s1", page: 1 }, ...(r as object) }))].join("\n");
  const agent = { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", at: "2026-12-31" };
  const view = () => parseDatasheetView(v4([
    { kind: "claim", id: "q1", quantity: "thermal_resistance_junction_to_ambient", symbol: "RthJA", max: "357", unit: "degC/W", at: { temperature: "25 degC" }, by: agent },
    { kind: "claim", id: "c2", quantity: "quiescent_current", parameter: "Quiescent current", symbol: "IQ", typ: "3", unit: "μA", conditions: "VIN = 5 V, TA = 25 °C", by },
    { kind: "claim", id: "c3", parameter: "Wobble", symbol: "WB", typ: "3", unit: "furlong", conditions: "no load", by },
    { kind: "claim", id: "family.vmax", family: true, parameter: "vmax", unit: "V", column: "data/family.csv#vmax", by },
  ]), {});
  const rec = (v: DatasheetView, id: string) => v.records.find((r) => r.id === id)!;

  it("schema 5: only the class gets today's name (Q0583)", () => {
    const v = parseDatasheetView(JSON.stringify({ kind: "datasheet", schemaVersion: 5, part: { mpn: "ZT3" }, partClass: "pmos", sources: [] }) + "\n" + JSON.stringify({ kind: "claim", id: "a", quantity: "drain_current", max: "4", unit: "A" }));
    expect(v.header).toMatchObject({ schemaVersion: 6, partClass: "mosfet" });
    expect(v.records).toEqual([{ kind: "claim", id: "a", quantity: "drain_current", max: "4", unit: "A" }]);
  });
  it("an older file is brought to today's schema without pretending", () => {
    const v = view();
    expect(v.header.schemaVersion).toBe(6);
    // An agent's row: our older name and spelling become today's, the old ones are kept, nothing is called printed.
    const q1 = rec(v, "q1");
    expect(q1).toMatchObject({ quantity: "thermal_resistance_junction_ambient", unit: "K/W", max: "357", symbol: "RthJA", at: { temperature: "25 Cel" }, by: agent });
    expect(q1.printed).toBeUndefined();
    expect(q1.matched).toMatchObject({ kind: "extracted", list: "2", from: { quantity: "thermal_resistance_junction_to_ambient", unit: "degC/W", at: { temperature: "25 degC" } } });
    // A row plain code copied out of the PDF's table: those are the page's words.
    expect(rec(v, "c2")).toMatchObject({ quantity: "quiescent_current", unit: "uA", printed: { symbol: "IQ", name: "Quiescent current", unit: "μA" }, at: { input_voltage: "5 V", ambient_temperature: "25 Cel" }, conditions: "VIN = 5 V, TA = 25 °C" });
    expect(rec(v, "c2").symbol).toBeUndefined();
    // Words the list doesn't have stay, and are flagged; a sentence that isn't plain stays a sentence.
    expect(rec(v, "c3")).toMatchObject({ parameter: "Wobble", unit: "furlong", printed: { name: "Wobble", unit: "furlong" }, conditions: "no load" });
    expect(rec(v, "c3").at).toBeUndefined();
    expect(datasheetFindings(v).map((f) => f.message).join("; ")).toMatch(/unit "furlong" isn't in the shared list/);
    // A family column's name is the library's own, never the page's.
    expect(rec(v, "family.vmax").printed).toBeUndefined();
    // Once written, it is read as it is.
    expect(parseDatasheetView(datasheetViewText(v), {}).records).toEqual(v.records);
  });

  it("a reading shows the page's words, and a save that changes nothing changes nothing", () => {
    const v = view(), doc = readingFromView(v, DIR);
    expect(doc.characteristics.find((c) => c.id === "c2")).toMatchObject({ parameter: "Quiescent current", symbol: "IQ", unit: "μA" });
    expect(doc.characteristics.find((c) => c.id === "q1")).toMatchObject({ symbol: "RthJA", unit: "degC/W" });
    expect(viewFromReading(doc, v, DIR).records.filter((r) => r.kind === "claim")).toEqual(expect.arrayContaining(v.records));
    // The class is the library's own word; the reading only says which model template fits.
    expect(doc.partClass).toBe("other");
    expect(viewFromReading(doc, v, DIR).header.partClass).toBe("bjt");
  });

  it("an edit to a row goes into what is printed, and the unit follows it", () => {
    const v = view();
    const doc = editDatasheet(readingFromView(v, DIR), [{ op: "setChar", id: "q1", set: { symbol: "RθJA", unit: "℃/W" } }, { op: "setChar", id: "c2", set: { conditions: "no load" } }], { kind: "human", id: "Ben" }, "2027-01-01");
    const s = viewFromReading(doc, v, DIR);
    expect(rec(s, "q1")).toMatchObject({ printed: { symbol: "RθJA", unit: "℃/W" }, unit: "K/W", quantity: "thermal_resistance_junction_ambient", max: "357" });
    // The list knows RθJA as that name, so plain code matched them; words it doesn't know leave it unmatched.
    expect(rec(s, "q1").matched).toMatchObject({ kind: "extracted", at: "2027-01-01" });
    const odd = viewFromReading(editDatasheet(readingFromView(v, DIR), [{ op: "setChar", id: "q1", set: { symbol: "Rx" } }], { kind: "human", id: "Ben" }, "2027-01-01"), v, DIR);
    expect(rec(odd, "q1")).toMatchObject({ printed: { symbol: "Rx" }, quantity: "thermal_resistance_junction_ambient" });
    expect(rec(odd, "q1").matched).toBeUndefined();
    expect(rec(s, "c2")).toMatchObject({ conditions: "no load" });
    expect(rec(s, "c2").at).toBeUndefined();
  });

  it("the claim tool records the page's words, ours, and who matched them", () => {
    const who = { kind: "agent" as const, id: "claude-opus-5-6" };
    const { view: v, claim } = addClaim(view(), { quantity: "thermal_resistance_junction_to_case", printed: { symbol: "RθJC", unit: "°C/W", name: "" }, max: "83", conditions: "TC = 25 °C", from: { page: 1 } }, who, "2027-01-01", "read off page 1");
    expect(claim).toMatchObject({ quantity: "thermal_resistance_junction_case", unit: "K/W", printed: { symbol: "RθJC", unit: "°C/W" }, at: { case_temperature: "25 Cel" }, matched: { kind: "agent", id: "claude-opus-5-6", at: "2027-01-01", how: "read off page 1", list: "2" } });
    expect(claim.printed).not.toHaveProperty("name");
    // Another name for it: the page's words stay, and who matched them is who changed it.
    const e = editClaim(v, claim.id, { quantity: "thermal_resistance_junction_lead" }, { kind: "human", id: "Ben" }, "2027-01-02").claim;
    expect(e).toMatchObject({ printed: { symbol: "RθJC", unit: "°C/W" }, matched: { kind: "human", id: "Ben" } });
    expect(() => addClaim(v, { quantity: "gate_charge", printed: { unit: "nC" }, unit: "uC", typ: "3" }, who)).toThrow(/numbers stay in the printed unit/);
    expect(() => addClaim(v, { quantity: "gate_charge", printed: { page: 3 } as never, typ: "3" }, who)).toThrow(/printed has symbol, name and unit/);
    expect(listClaims(v, { quantity: "thermal_resistance_junction_to_case" }).map((r) => r.id)).toEqual([claim.id]);
  });

  it("names what is kept elsewhere, and what a claim belongs to, and says when it isn't there (Q0583, Q0594)", () => {
    const who = { kind: "agent" as const, id: "claude-opus-5-6" };
    const { view: a, claim } = addClaim(view(), { quantity: "function", value: "erases 4 KB", of: ["cmd:sector-erase", "reg:TIM2.CR1.CEN"], from: { page: 1 } }, who);
    expect(claim.of).toEqual(["cmd:sector-erase", "reg:TIM2.CR1.CEN"]);
    expect(() => addClaim(a, { quantity: "function", value: "x", of: ["sector erase"] }, who)).toThrow(/of is a list/);
    const line = { what: "table" as const, name: "Table 1", page: 1, taken: "yes" as const };
    expect(() => setInventory(a, [line], who)).toThrow(/names the records that hold it, or where else/);
    expect(() => setInventory(a, [{ ...line, kept: ["my notes"] }], who)).toThrow(/kept is a list/);
    const { view: v } = setInventory(a, [{ ...line, kept: ["registers.jsonl", "errata.jsonl"] }], who);
    const regs = [{ kind: "registers" }, { kind: "command", id: "cmd:sector-erase", code: "20h" }, { kind: "peripheral", id: "TIM3" }, { kind: "peripheral", id: "TIM2", derivedFrom: "TIM3" }, { kind: "register", id: "TIM3.CR1", fields: [{ name: "CEN" }, { name: "CC%sE" }] }].map((o) => JSON.stringify(o)).join("\n");
    expect(linkFindings(v, { registers: regs, errata: true })).toEqual([]);
    expect(notInRegisters(["reg:TIM2.CR1", "reg:TIM3.CR1.CC2E", "reg:TIM3.CR1.CEX", "reg:TIM4.CR1", "cmd:read"], regs)).toEqual(["reg:TIM3.CR1.CEX", "reg:TIM4.CR1", "cmd:read"]);
    expect(linkFindings(v, { registers: regs.replace("TIM2", "TIM9"), errata: true }).map((f) => f.message)).toEqual(["belongs to reg:TIM2.CR1.CEN, which registers.jsonl doesn't have"]);
    expect(linkFindings(v, {}).map((f) => f.message)).toEqual(["registers.jsonl", "errata.jsonl"].map((k) => `kept in ${k}, which the cell doesn't have`));
  });

  it("a row with only a label or printed words is a row, and a value stays one value", () => {
    const v = parseDatasheetView([JSON.stringify({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZT2" }, partClass: "crystal", sources: [{ id: "s1", name: "z.pdf", hash: "h", pages: 2 }] }),
      JSON.stringify({ kind: "claim", id: "a", label: "Polarity mark", value: "green, at the cathode", from: { source: "s1", page: 1 }, by }),
      JSON.stringify({ kind: "claim", id: "b", quantity: "nominal_frequency", value: "32.768", unit: "kHz", printed: { symbol: "f_nom", unit: "kHz" }, matched: agent, from: { source: "s1", page: 1 }, by }),
      JSON.stringify({ kind: "claim", id: "c", min: "1", from: { source: "s1", page: 1 }, by })].join("\n"), {});
    expect(v.records.map((r) => r.id)).toEqual(["a", "b"]);
    expect(datasheetFindings(v).map((f) => f.message).join()).toMatch(/c: a claim names its quantity/);
    const doc = readingFromView(v, DIR);
    expect(viewFromReading(doc, v, DIR).records).toEqual(v.records);
    const other = viewFromReading(editDatasheet(doc, [{ op: "setChar", id: "b", set: { typ: "32.8" } }], { kind: "human", id: "Ben" }, "2027-01-01"), v, DIR);
    expect(rec(other, "b")).toMatchObject({ typ: "32.8" });
    expect(rec(other, "b").value).toBeUndefined();
  });

  it("tables and the inventory (Q0583): each page accounted for, kept by an unchanged save, and a gap is said", () => {
    const who = { kind: "agent" as const, id: "claude-opus-5-6", model: "claude-opus-5-6" };
    const v0 = parseDatasheetView([JSON.stringify({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZL595" }, partClass: "logic", sources: [{ id: "s1", name: "z.pdf", hash: "h", pages: 3 }] }),
      JSON.stringify({ kind: "claim", id: "vcc", quantity: "supply_voltage", min: "2", max: "6", unit: "V", from: { source: "s1", page: 1 }, by })].join("\n"), {});
    expect(inventoryGaps(v0)).toEqual([]); // none yet: nothing said
    const t = addTable(v0, { id: "function", title: "What the inputs do", csv: "OE,MR,Q\nH,X,off\nL,L,low", columns: { Q: "the outputs" }, from: { page: 2, table: "Table 3" } }, who);
    expect(t.view.files["data/function.csv"]).toBe("OE,MR,Q\nH,X,off\nL,L,low\n");
    expect(() => addTable(t.view, { title: "x", csv: "a,b\n1" }, who)).toThrow(/Row 1 has 1 cells/);
    expect(() => setInventory(t.view, [{ what: "table", name: "Table 3", page: 2, taken: "yes" }], who)).toThrow(/names the records/);
    expect(() => setInventory(t.view, [{ what: "figure", name: "Fig. 1", page: 2, taken: "no" }], who)).toThrow(/says why/);
    expect(() => setInventory(t.view, [{ what: "page", name: "Legal", page: 4, taken: "no", why: "legal text" }], who)).toThrow(/no page 4/);
    const one = setInventory(t.view, [{ what: "table", name: "Table 3", page: 2, taken: "yes", records: ["function"] }], who).view;
    expect(inventoryGaps(one)).toEqual(["s1: no line for page 1, 3", "in no line: vcc"]);
    const all = setInventory(one, [{ what: "section", name: "Features", page: 1, taken: "yes", records: ["vcc"] }, { what: "page", name: "Legal", page: 3, taken: "no", why: "legal text, nothing about the part" }], who).view;
    expect(inventoryGaps(all)).toEqual([]);
    const again = parseDatasheetView(datasheetViewText(all), all.files);
    expect(again.problems).toEqual([]);
    const saved = viewFromReading(readingFromView(again, DIR), again, DIR);
    expect(saved.records.map((r) => r.id).sort()).toEqual(again.records.map((r) => r.id).sort());
  });

  it("what stands over a table's rows, how many numbers it has, a footnote's rows and a timing table are kept (Q0583)", () => {
    const who = { kind: "agent" as const, id: "claude-opus-5-6", model: "claude-opus-5-6" };
    const v0 = parseDatasheetView([JSON.stringify({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZL595" }, partClass: "logic", sources: [{ id: "s1", name: "z.pdf", hash: "h", pages: 1 }] }),
      JSON.stringify({ kind: "claim", id: "tpd", quantity: "propagation_delay", max: "20", unit: "ns", from: { source: "s1", page: 1 }, by })].join("\n"), {});
    const note = addClaim(v0, { id: "foot1", quantity: "test_load", label: "Measured with", value: "a 50 pF load", about: ["tpd"], from: { page: 1 } } as never, who);
    expect(rec(note.view, "foot1").about).toEqual(["tpd"]);
    expect(rec(editClaim(note.view, "foot1", { about: ["tpd", "x"] }, who).view, "foot1").about).toEqual(["tpd", "x"]);
    expect(() => addClaim(v0, { quantity: "x", value: "1", about: "tpd" as never, from: { page: 1 } }, who)).toThrow(/about is a list/);
    const header = "time,from,from edge,from level,to,to edge,to level,records";
    expect(() => addTable(v0, { title: "Times", csv: "a,b\n1,2", layout: "timing" }, who)).toThrow(/A timing table has the columns/);
    const t = addTable(note.view, { id: "timing", title: "Times", csv: `${header}\ntPLH,A,rise,50 %,Y,rise,50 %,tpd`, layout: "timing", from: { page: 1 } }, who).view;
    expect(rec(t, "timing").layout).toBe("timing");
    const line = { what: "table" as const, name: "Table 1", page: 1, taken: "yes" as const, records: ["tpd"] };
    expect(() => setInventory(t, [{ ...line, heads: [{ at: {} }] as never }], who)).toThrow(/heads is a list/);
    expect(() => setInventory(t, [{ ...line, count: { numbers: 1.5 } }], who)).toThrow(/count is/);
    const done = setInventory(t, [{ ...line, heads: [{ says: "TA = 25 °C", at: { ambient_temperature: "25 °C" } }], count: { numbers: 1 } }], who);
    expect(done.lines[0]).toMatchObject({ heads: [{ says: "TA = 25 °C", at: { ambient_temperature: "25 Cel" } }], count: { numbers: 1 } });
    const again = parseDatasheetView(datasheetViewText(done.view), done.view.files);
    expect(again.problems).toEqual([]);
    expect(viewFromReading(readingFromView(again, DIR), again, DIR).records).toEqual(expect.arrayContaining(again.records));
  });

  it("what doesn't fit is kept whole, dimensions have one layout, a curve can be a limit, and a second reading is recorded (Q0583)", () => {
    const who = { kind: "agent" as const, id: "claude-opus-5-6", model: "claude-opus-5-6" };
    const v0 = parseDatasheetView([JSON.stringify({ kind: "datasheet", schemaVersion: 6, part: { mpn: "ZL595" }, partClass: "logic", sources: [{ id: "s1", name: "z.pdf", hash: "h", pages: 1 }] }),
      JSON.stringify({ kind: "claim", id: "tpd", quantity: "propagation_delay", max: "20", unit: "ns", from: { source: "s1", page: 1 }, by })].join("\n"), {});
    const rec = (x: DatasheetView, id: string) => x.records.find((r) => r.id === id)!;
    const c = addClaim(v0, { id: "twist", label: "Twist", value: "3", from: { page: 1 } }, who).view;
    expect(() => addMisfit(c, { title: "Twist", text: "x", lacks: "colour" as never, page: 1 }, who)).toThrow(/lacks is/);
    expect(() => addMisfit(c, { title: "Twist", text: " ", lacks: "value", page: 1 }, who)).toThrow(/whole fact/);
    expect(() => addMisfit(c, { title: "Twist", text: "x", lacks: "value", page: 9 }, who)).toThrow(/no page 9/);
    expect(() => addMisfit(c, { title: "Twist", text: "x", lacks: "value", page: 1, about: ["nowhere"] }, who)).toThrow(/nowhere/);
    // A new name needs a proposal, and a reason against the two nearest ones there are.
    const asks = (x: object) => () => addMisfit(c, { title: "Twist", text: "x", lacks: "name", page: 1, ...x }, who);
    expect(asks({})).toThrow(/propose one/);
    expect(asks({ proposed: "lead_length" })).toThrow(/there already/);
    let NOT: Record<string, string> = {};
    for (let n = 0; n < 2; n++) try { asks({ proposed: "lead_twist", isnt: NOT })(); } catch (e) { NOT = { ...NOT, ...Object.fromEntries([...(e as Error).message.split("(isnt")[0]!.matchAll(/[a-z]+(?:_[a-z]+)+/g)].map((x) => [x[0], "a length, not turns"])) }; }
    expect(Object.keys(NOT)).toContain("lead_length");
    const m = addMisfit(c, { id: "m1", title: "Twist", text: "The lead twists by 3 of a unit the page doesn't name.", lacks: "name", page: 1, about: ["twist"], proposal: "a name for it", proposed: "lead_twist", isnt: NOT }, who);
    expect(m.misfit).toMatchObject({ kind: "misfit", lacks: "name", from: { source: "s1", page: 1 }, about: ["twist"] });
    const line = setInventory(m.view, [{ what: "page", name: "All", page: 1, taken: "yes", records: ["twist"] }], who).view;
    expect(inventoryGaps(line).join()).toMatch(/in no line: .*m1/);
    const head = "for,letter,what,min,nominal,max,tolerance,unit,note";
    expect(() => addTable(line, { title: "Codes", csv: "code,means\nA,1", topic: "codes", from: { page: 1 } }, who)).toThrow(/topic/);
    expect(addTable(line, { id: "codes", title: "Codes", csv: "code,means\nA,1", topic: "marking", from: { page: 1 } }, who).view.records.find((r) => r.id === "codes")).toMatchObject({ topic: "marking" });
    const wait = setInventory(m.view, [{ what: "page", name: "Curves", page: 1, taken: "later", why: "not read yet" }], who).view;
    expect(inventoryGaps(wait).join()).toMatch(/left for later: Curves/);
    // Not read on purpose: it says where it would be. Advice is taken as facts, without a reason for the rest.
    expect(() => setInventory(m.view, [{ what: "table", name: "Reel", page: 1, taken: "skipped", why: "reels" }], who)).toThrow(/says the chapter/);
    expect(setInventory(m.view, [{ what: "table", name: "Reel", page: 1, taken: "skipped", why: "reels", chapter: "package" }, { what: "section", name: "Advice", page: 1, taken: "facts", records: ["twist"] }, { what: "circuit", name: "Fig. 9", page: 1, taken: "yes", kept: ["cell:typical-use"] }], who).lines.map((l) => l.taken)).toEqual(["skipped", "facts", "yes"]);
    expect(() => addTable(line, { title: "Outline", csv: "dimension,mm\nbody,5", layout: "dimensions" }, who)).toThrow(/A dimensions table has the columns for, letter/);
    const d = addTable(line, { id: "outline", title: "Outline", csv: `${head}\n,D,body,,5,,±0.1,mm,`, layout: "dimensions", from: { page: 1 } }, who).view;
    const f = addFigure(d, { id: "soa", title: "Safe area", x: { quantity: "drain_source_voltage", unit: "V" }, y: { quantity: "drain_current", unit: "A" }, csv: "V,I\n1,2", bound: "max", from: { page: 1 } }, who).view;
    expect(rec(f, "soa").bound).toBe("max");
    expect(() => addFigure(d, { title: "Safe area", x: { quantity: "a" }, y: { quantity: "b" }, csv: "a,b\n1,2", bound: "typ" as never }, who)).toThrow(/bound says/);
    const all = addSecondReading(f, "the curves", who), again = parseDatasheetView(datasheetViewText(all), all.files);
    expect(again.problems).toEqual([]);
    const saved = viewFromReading(readingFromView(again, DIR), again, DIR);
    for (const r of again.records) expect(saved.records.find((x) => x.id === r.id)).toEqual(r);
    expect(saved.header.secondReadings).toMatchObject([{ notRead: "the curves", by: { id: who.id } }]);
  });
});
