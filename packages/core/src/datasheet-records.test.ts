/**
 * The datasheet as records on top of the grammar (Qixi Q0036, batch 37 X1): a v3 reading → records → the same reading;
 * records the reading has no place for survive a save; the record tools (claims, figures, issues, groups); findings
 * (unknown words flagged, not refused; the symbol against the pin claims). Made-up parts (D0135's rule).
 */
import { describe, expect, it } from "vitest";
import { addClaim, addFigure, datasheetFindings, editClaim, groupsByColumn, listClaims, migrateReadingV3, parseDatasheetView, pinFindings, raiseIssue, readingFromView, setGroups, viewFromReading, datasheetViewText, type DatasheetView } from "./datasheet-records.ts";
import { editDatasheet, type DatasheetDoc } from "./datasheet.ts";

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
    expect(v.header).toMatchObject({ kind: "datasheet", schemaVersion: 4, part: { mpn: "ZX1" }, partClass: "ldo", aliases: ["ZX1"] });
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
    JSON.stringify({ kind: "datasheet", schemaVersion: 4, part: { mpn: "ZL1" }, sources: [{ id: "s1", name: "zl.pdf" }] }),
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
