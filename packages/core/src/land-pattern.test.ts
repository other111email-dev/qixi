/**
 * Land patterns from package dimensions (D0242): IPC-7351B numbers for the
 * families, the layouts package names imply, the trace back to each
 * dimension, the cross-check (D0244), the parts policy (D0243), and
 * datasheet revisions and disputes marking derived things out of date (D0245).
 */
import { describe, expect, it } from "vitest";
import { compareFootprints } from "./footprint-compare.ts";
import { generateLandPattern, layoutFor, roundBase } from "./land-pattern.ts";
import { changePartsPolicy, DEFAULT_PARTS_POLICY, parsePartsPolicy, planAspect, withPartsPolicyNote } from "./parts-policy.ts";
import { cellOf, DATASHEET_SCHEMA_VERSION, type DatasheetDoc, DatasheetDoc as Schema, diffReadings, editDatasheet, migrateDatasheet } from "./datasheet.ts";
import { derivedState } from "./datasheet-derived.ts";

const SOT23_5 = [
  { symbol: "A", min: 0.9, max: 1.45 }, { symbol: "b", min: 0.3, max: 0.5 }, { symbol: "D", min: 2.8, nom: 2.9, max: 3.0 },
  { symbol: "E", min: 2.6, nom: 2.8, max: 3.0 }, { symbol: "E1", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "e", nom: 0.95 }, { symbol: "L", id: "d1.L", min: 0.3, nom: 0.45, max: 0.6, ref: { page: 4, x: 50, y: 200, w: 100, h: 9 } },
];
const QFN24 = [
  { symbol: "D", min: 3.9, nom: 4, max: 4.1 }, { symbol: "E", min: 3.9, nom: 4, max: 4.1 }, { symbol: "D2", min: 2.5, nom: 2.6, max: 2.7 }, { symbol: "E2", min: 2.5, nom: 2.6, max: 2.7 },
  { symbol: "b", min: 0.18, nom: 0.25, max: 0.3 }, { symbol: "e", nom: 0.5 }, { symbol: "L", min: 0.3, nom: 0.4, max: 0.5 },
];

describe("IPC-7351B land patterns (D0242)", () => {
  it("rounds like Python's round (half to even) on the class's base", () => {
    expect(roundBase(3.725, 0.05)).toBe(3.7); // 74.5 → 74
    expect(roundBase(3.775, 0.05)).toBe(3.8); // 75.5 → 76
    expect(roundBase(0.589, 0.05)).toBe(0.6);
  });

  it("knows how the leads of common packages sit (KiCad's numbering, anticlockwise from pin 1)", () => {
    expect(layoutFor("SOT-23-5")).toMatchObject({ family: "gullwing", rows: 3, cols: 0, omit: [5] });
    expect(layoutFor("SOT-23")).toMatchObject({ rows: 3, omit: [2, 4, 6] });
    expect(layoutFor("SOIC-8")).toMatchObject({ family: "gullwing", rows: 4, cols: 0 });
    expect(layoutFor("QFN-24")).toMatchObject({ family: "no-lead", rows: 6, cols: 6, ep: true });
    expect(layoutFor("DFN-6")).toMatchObject({ family: "no-lead", rows: 3, cols: 0, ep: true });
    expect(layoutFor("LQFP-48")).toMatchObject({ family: "gullwing", rows: 12, cols: 12 });
    expect(layoutFor("0603")).toMatchObject({ family: "chip" });
  });

  it("SOT-23-5: gull wing pitch 0.95 (large-pitch table), five pads numbered as KiCad's, within 0.1 mm of KiCad's library footprint", () => {
    const fp = generateLandPattern({ package: "SOT-23-5", mpn: "ZL3301", dims: SOT23_5 });
    expect(fp.ipcClass).toMatch(/pitch ≥ 0.625/);
    expect(fp.pads.map((p) => [p.number, p.x, p.y])).toEqual([["1", -1.15, -0.95], ["2", -1.15, 0], ["3", -1.15, 0.95], ["4", 1.15, 0.95], ["5", 1.15, -0.95]]);
    expect([fp.pads[0]!.w, fp.pads[0]!.h]).toEqual([1.4, 0.6]);
    expect(fp.checks.filter((c) => !c.ok)).toEqual([]);
    // KiCad 9's Package_TO_SOT_SMD:SOT-23-5: pads 1.325 × 0.6 at ±1.1375 (its generator's dimensions aren't printed in the file; ours are MO-178's).
    const kicad = [[-0.95, "1"], [0, "2"], [0.95, "3"]].flatMap(([y, n]) => [{ number: n as string, x: -1.1375, y: y as number, w: 1.325, h: 0.6 }]).concat([{ number: "4", x: 1.1375, y: 0.95, w: 1.325, h: 0.6 }, { number: "5", x: 1.1375, y: -0.95, w: 1.325, h: 0.6 }]);
    const side = compareFootprints(fp.pads, kicad, { source: "kicad", name: "Package_TO_SOT_SMD:SOT-23-5" });
    expect(side.differences, side.summary).toEqual([]);
    // Silkscreen 0.11 mm outside the body, kept off the pads: the top and bottom lines and the right side's gap where pin 6 would be (as KiCad's).
    expect(fp.lines.map((l) => [l.a, l.b])).toContainEqual([{ x: -0.91, y: -1.56 }, { x: 0.91, y: -1.56 }]);
    expect(fp.lines.map((l) => [l.a, l.b])).toContainEqual([{ x: 0.91, y: -0.39 }, { x: 0.91, y: 0.39 }]);
  });

  it("every number traces back to the dimensions it came from, with their page", () => {
    const fp = generateLandPattern({ package: "SOT-23-5", dims: SOT23_5 });
    const len = fp.trace.find((t) => t.what === "pads left/right: length")!;
    expect(len.from.map((f) => f.symbol)).toEqual(["E", "L", "b"]);
    expect(len.from.find((f) => f.symbol === "L")).toMatchObject({ id: "d1.L", ref: { page: 4 } });
    expect(fp.trace.find((t) => t.what === "pads left/right: centre span")!.formula).toMatch(/^Z = 2.6 \+ 2·0.35/);
  });

  it("QFN-24 4 × 4: no-lead table, 24 pads on four sides, an exposed pad with 4 paste openings, G at least EP + 0.4", () => {
    const fp = generateLandPattern({ package: "QFN-24", mpn: "ZQ2404", dims: QFN24 });
    expect(fp.ipcClass).toMatch(/no-lead/);
    const at = (n: string) => fp.pads.find((p) => p.number === n)!;
    expect([at("1").x, at("1").y, at("1").w, at("1").h]).toEqual([-1.9375, -1.25, 0.875, 0.25]);
    expect([at("7").x, at("7").y]).toEqual([-1.25, 1.9375]);
    expect([at("13").x, at("13").y]).toEqual([1.9375, 1.25]);
    expect([at("19").x, at("19").y]).toEqual([1.25, -1.9375]);
    expect(at("25")).toMatchObject({ x: 0, y: 0, w: 2.6, h: 2.6, heatsink: true, shape: "rect", layers: ["F.Cu", "F.Mask"] });
    expect(fp.paste).toHaveLength(4);
    expect(fp.trace.find((t) => t.what === "pads left/right: centre span")!.formula).toMatch(/at least EP 2.6/);
    // KiCad's QFN-24-1EP_4x4mm_P0.5mm_EP2.6x2.6mm: 0.825 × 0.25 at ±1.9375.
    const side = compareFootprints(fp.pads.filter((p) => p.number !== "25"), [{ number: "1", x: -1.9375, y: -1.25, w: 0.825, h: 0.25 }, { number: "7", x: -1.25, y: 1.9375, w: 0.25, h: 0.825 }], { source: "kicad", name: "QFN" });
    expect(side.differences.filter((d) => d.what === "size" || d.what === "position")).toEqual([]);
  });

  it("uses the datasheet's own land pattern where it gives one, and says how far it is from IPC", () => {
    const fp = generateLandPattern({ package: "QFN-24", dims: QFN24, land: [{ symbol: "C", value: 3.9 }, { symbol: "X", value: 0.25 }, { symbol: "Y", value: 0.8 }, { symbol: "X2", value: 2.6 }, { symbol: "Y2", value: 2.6 }] });
    const p1 = fp.pads.find((p) => p.number === "1")!;
    expect([p1.x, p1.w, p1.h]).toEqual([-1.95, 0.8, 0.25]);
    expect(fp.trace.find((t) => t.what === "pads left/right: length")!.how).toBe("datasheet land pattern");
    expect(fp.checks.find((c) => c.id === "land-vs-ipc-x")!.message).toMatch(/within 0.15 mm/);
  });

  it("chip parts: 0603 takes the ≥ 0603 table, 0402 the smaller one", () => {
    const r0603 = generateLandPattern({ package: "0603", dims: [{ symbol: "L", min: 1.5, nom: 1.6, max: 1.7 }, { symbol: "W", min: 0.7, nom: 0.8, max: 0.9 }, { symbol: "T", min: 0.2, max: 0.5 }] });
    expect(r0603.ipcClass).toMatch(/0603 and larger/);
    expect(r0603.pads).toHaveLength(2);
    const r0402 = generateLandPattern({ package: "0402", dims: [{ symbol: "L", min: 0.95, nom: 1.0, max: 1.05 }, { symbol: "W", min: 0.45, nom: 0.5, max: 0.55 }, { symbol: "T", min: 0.15, max: 0.35 }] });
    expect(r0402.ipcClass).toMatch(/smaller than 0603/);
  });

  it("says what's missing instead of guessing", () => {
    expect(() => generateLandPattern({ package: "SOT-23-5", dims: SOT23_5.filter((d) => d.symbol !== "e") })).toThrow(/pitch \(e\)/);
    expect(() => generateLandPattern({ package: "MYSTERY-7", dims: SOT23_5 })).toThrow(/Can't tell how the leads/);
  });
});

describe("cross-check (D0244)", () => {
  const ours = [{ number: "1", x: -1, y: -0.5, w: 1, h: 0.5 }, { number: "2", x: -1, y: 0.5, w: 1, h: 0.5 }, { number: "3", x: 1, y: 0.5, w: 1, h: 0.5 }, { number: "4", x: 1, y: -0.5, w: 1, h: 0.5 }];
  it("finds a rotation, pin 1 and size differences", () => {
    // Theirs: the same footprint turned 90° (as JLC's often are), with pad 3 wider.
    const turned = ours.map((p) => ({ ...p, x: p.y, y: -p.x, w: p.h, h: p.w, ...(p.number === "3" ? { h: 1.5 } : {}) }));
    const side = compareFootprints(ours, turned, { source: "jlc", name: "JLC" });
    expect(side.rotation).toBe(270);
    // The wider pad also moves the pads' centre: their origin differs too.
    expect(side.differences.map((d) => d.what)).toEqual(["rotation", "size", "origin"]);
  });
  it("a different pin 1 is an error", () => {
    const mirrored = ours.map((p) => ({ ...p, y: -p.y }));
    expect(compareFootprints(ours, mirrored, { source: "file", name: "x" }).differences.some((d) => d.what === "pin1" || d.what === "position")).toBe(true);
  });
});

describe("parts policy (D0243)", () => {
  it("defaults to D0238's order, walks it with reasons, and changes by command", () => {
    expect(DEFAULT_PARTS_POLICY.symbol.order[0]).toBe("datasheet");
    expect(DEFAULT_PARTS_POLICY.footprint.order).toEqual(["generated", "kicad"]);
    const plan = planAspect(DEFAULT_PARTS_POLICY, "footprint", { generated: { ok: false, why: "no drawing" }, kicad: { ok: true } });
    expect(plan).toMatchObject({ source: "kicad", skipped: [{ source: "generated", why: "no drawing" }] });
    const next = changePartsPolicy(DEFAULT_PARTS_POLICY, { footprint: { order: ["kicad", "generated"] } }, "Ben", "2026-11-26T00:00:00Z");
    expect(next.footprint).toEqual({ order: ["kicad", "generated"], crossCheck: DEFAULT_PARTS_POLICY.footprint.crossCheck });
    expect(next.updatedBy).toBe("Ben");
    expect(() => changePartsPolicy(DEFAULT_PARTS_POLICY, { footprint: { order: ["nonsense" as never] } }, "Ben")).toThrow();
    expect(() => parsePartsPolicy({ ...DEFAULT_PARTS_POLICY, partsPolicySchemaVersion: 9 })).toThrow(/newer/);
  });
  it("keeps the AGENTS.md section between its markers and leaves the rest", () => {
    const a = withPartsPolicyNote("# Mine\n\nMy notes.\n", DEFAULT_PARTS_POLICY);
    expect(a).toMatch(/^# Mine\n\nMy notes\.\n\n<!-- zhinu:parts-policy -->/);
    const b = withPartsPolicyNote(a, changePartsPolicy(DEFAULT_PARTS_POLICY, { footprint: { order: ["kicad"] } }, "Ben"));
    expect(b.match(/zhinu:parts-policy -->/g)).toHaveLength(2);
    expect(b).toMatch(/\*\*Footprint\*\* \(density: nominal\)\n1\. `kicad`/);
    expect(b).toContain("My notes.");
  });
});

describe("revisions and disputes (D0245)", () => {
  const base = (): DatasheetDoc => Schema.parse({
    id: "datasheet:ZL3301", kind: "datasheet-reading", title: "t", datasheetSchemaVersion: DATASHEET_SCHEMA_VERSION, part: { mpn: "ZL3301" },
    source: { name: "ZL3301.pdf", pages: 4, hash: "aaa", revision: "A" },
    pins: [{ id: "p1", name: "VIN", numbers: { "SOT-23-5": "1" }, by: { kind: "extracted", id: "pdf" } }],
    characteristics: [{ id: "c1", parameter: "Dropout voltage", conditions: "IOUT = 300 mA", typ: "230", max: "350", unit: "mV", by: { kind: "extracted", id: "pdf" } }],
    drawings: [{ id: "d1", package: "SOT-23-5", by: { kind: "extracted", id: "pdf" }, dims: [{ id: "d1.E1", symbol: "E1", min: "1.50", nom: "1.60", max: "1.75", by: { kind: "extracted", id: "pdf" } }] }],
    extraction: { method: "x", at: "2026-11-26" },
  });

  it("migrates a schema-1 reading (D0013)", () => {
    const v1 = { ...base(), datasheetSchemaVersion: 1 } as Record<string, unknown>;
    delete v1["drawings"];
    delete v1["disputes"];
    delete v1["revisions"];
    const m = migrateDatasheet(v1);
    expect(m.datasheetSchemaVersion).toBe(DATASHEET_SCHEMA_VERSION);
    expect(m.drawings).toEqual([]);
    expect(m.extraction.notes.at(-1)).toMatch(/schema 1/);
  });

  it("diffs two revisions by what the rows are, not where they sit", () => {
    const a = base(), b = base();
    b.drawings[0]!.dims[0]!.max = "1.70";
    b.characteristics[0]!.typ = "250";
    expect(diffReadings(a, b).map((c) => [c.target, c.was, c.now])).toEqual([["characteristics/c1.typ", "230", "250"], ["dims/d1.E1.max", "1.75", "1.70"]]);
  });

  it("a dispute an agent raises is open until a person accepts it; accepting applies the correction and marks what used the row out of date", () => {
    const d = base();
    const footprint = { hash: "aaa", revision: "A", at: "2026-11-26T10:00:00Z", rows: ["dims/d1.E1"] };
    const symbol = { hash: "aaa", at: "2026-11-26T10:00:00Z", rows: ["pins/p1"] };
    const agent = { kind: "agent" as const, id: "claude-opus-5-5" }, ben = { kind: "human" as const, id: "Ben" };
    const d1 = editDatasheet(d, [{ op: "dispute", target: "dims/d1.E1.max", claim: "errata says 1.70", evidence: { kind: "errata", text: "ER-12 item 3" }, correction: "1.70" }], agent, "2026-11-26T11:00:00Z");
    expect(d1.disputes[0]).toMatchObject({ id: "x1", status: "open", printed: "1.75", by: { kind: "agent" } });
    expect(derivedState(d1, footprint).state).toBe("disputed");
    expect(derivedState(d1, symbol).state).toBe("current");
    expect(() => editDatasheet(d1, [{ op: "decideDispute", id: "x1", accept: true }], agent)).toThrow(/Only a person/);
    const d2 = editDatasheet(d1, [{ op: "decideDispute", id: "x1", accept: true, note: "errata confirmed" }], ben, "2026-11-26T12:00:00Z");
    expect(cellOf(d2, "dims/d1.E1.max").get()).toBe("1.70");
    const st = derivedState(d2, footprint);
    expect(st.state).toBe("out-of-date");
    expect(st.why[0]).toMatch(/dispute x1 accepted: E1 max 1.75 → 1.70/);
  });

  it("a newer revision makes everything from the old one out of date, naming the changed cells it used", () => {
    const d = base();
    const now: DatasheetDoc = { ...base(), source: { ...d.source, hash: "bbb", revision: "B" }, revisions: [{ revision: "A", name: "ZL3301.pdf", hash: "aaa", pages: 4, replacedAt: "2026-11-26T13:00:00Z", replacedBy: "Ben", changed: ["dims/d1.E1.max", "characteristics/c1.typ"] }] };
    expect(derivedState(now, { hash: "aaa", at: "x", rows: ["dims/d1.E1"] }).why[0]).toBe("made from revision A; revision B changed E1 max");
    expect(derivedState(now, { hash: "aaa", at: "x", rows: ["pins/p1"] })).toMatchObject({ state: "out-of-date", why: ["made from revision A; revision B changed nothing it used"] });
    expect(derivedState(now, { hash: "bbb", at: "x", rows: ["pins/p1"] }).state).toBe("current");
  });
});

describe("real datasheets' layouts (FITTED to TI, batch 11)", () => {
  it("joins a pin count and a family name the way KiCad names packages", async () => {
    const { packageWithPins } = await import("./datasheet.ts");
    expect(packageWithPins("5-Pin SOT-23")).toBe("SOT-23-5");
    expect(packageWithPins("Figure 5-1. RGE Package, 24-PIN VQFN (Top View)")).toBe("VQFN-24");
    expect(packageWithPins("Top View")).toBeUndefined();
  });
  it("reads a TI literature number's letter as the revision and REVISED as its date", async () => {
    const { readRevision } = await import("./datasheet.ts");
    const it = (str: string) => [{ page: 1, str, x: 50, y: 50, w: 300, h: 8 }];
    expect(readRevision(it("SBVS235C – OCTOBER 2014 – REVISED JULY 2019"))).toEqual({ revision: "C", date: "JULY 2019", literature: "SBVS235" });
    expect(readRevision(it("SLVS493 – MARCH 2004"))).toEqual({ revision: "original", literature: "SLVS493" });
    expect(readRevision(it("Revision B, 2026-06-02"))).toEqual({ revision: "B", date: "2026-06-02" });
  });
});
