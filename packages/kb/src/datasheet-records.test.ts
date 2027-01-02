/**
 * The datasheet record grammar (Qixi Q0036, batch 37 X1): valid and invalid lines, CSV sidecars with units, a family
 * through records and back, and a library save's splice that keeps the reading's records and what tools added.
 */
import { describe, expect, it } from "vitest";
import {
  agentBy, csvColumn, csvText, datasheetRecordsText, emptyHeader, FAMILY_CSV, familyFromRecords, familyToRecords, MODEL_NOT_REPORTED, parseCsv, parseDatasheetRecords, spliceFamilyRecords, trimReadmeFm,
} from "./datasheet-records.ts";

const header = { kind: "datasheet", schemaVersion: 5, part: { mpn: "GL5528" }, sources: [{ id: "s1", name: "C125627.pdf", kept: "libraries/parts/GL55-GL56/views/datasheet/source/C125627.pdf" }] };
const lines = (...xs: unknown[]) => `${xs.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n")}\n`;

describe("datasheet.jsonl grammar", () => {
  it("reads a header and records; bad lines are problems kept as they are, never a refusal", () => {
    const t = lines(
      header,
      { kind: "claim", id: "q1", quantity: "dark_resistance", min: "0.5", unit: "MOhm", by: { kind: "human", id: "Ben" } },
      "{not json",
      { kind: "colour", id: "x" },
      { kind: "claim", id: "q2" },
      { kind: "claim", id: "q3", quantity: "brand_new_word", typ: "1" },
      { kind: "figure", id: "f1", x: { quantity: "illuminance" }, y: { quantity: "resistance" }, error: { y: 0.1 } },
      { kind: "issue", id: "i1", type: "missing", about: ["q1"], text: "one spectral curve for two groups" },
    );
    const p = parseDatasheetRecords(t);
    expect(p.header?.part.mpn).toBe("GL5528");
    expect(p.records.map((r) => r.id)).toEqual(["q1", "q3", "i1"]);
    expect(p.problems.map((x) => x.line)).toEqual([3, 4, 5, 7]);
    expect(p.problems.find((x) => x.line === 7)?.message).toMatch(/error.method/);
    // Unreadable lines come back when the file is written again.
    const back = datasheetRecordsText(p.header!, p.records, p.kept);
    expect(back).toContain("{not json");
    expect(parseDatasheetRecords(back).records).toHaveLength(3);
  });

  it("refuses only a newer schema", () => {
    expect(() => parseDatasheetRecords(lines({ ...header, schemaVersion: 99 }))).toThrow(/newer than this Zhinü/);
  });

  it("a later record with the same id wins (an append is an edit)", () => {
    const p = parseDatasheetRecords(lines(header, { kind: "claim", id: "q1", quantity: "gamma", typ: "0.5" }, { kind: "claim", id: "q1", quantity: "gamma", typ: "0.6" }));
    expect(p.records).toHaveLength(1);
    expect(p.records[0]!.typ).toBe("0.6");
  });

  it("an agent with no model id is accepted, marked model not reported", () => {
    expect(agentBy("", "2026-12-14T00:00:00Z")).toMatchObject({ kind: "agent", id: MODEL_NOT_REPORTED, model: MODEL_NOT_REPORTED });
    expect(agentBy("claude-opus-5-5", "t").model).toBe("claude-opus-5-5");
  });
});

describe("CSV sidecars", () => {
  it("reads headers with units and quoted cells", () => {
    const t = parseCsv('when.part,r10 [kOhm],note\nGL5528,10-20,"a, b"\nGL5537-1,20-30,"say ""hi"""\n');
    expect(t.columns.map((c) => [c.name, c.unit])).toEqual([["when.part", ""], ["r10", "kOhm"], ["note", ""]]);
    expect(t.rows[0]).toEqual(["GL5528", "10-20", "a, b"]);
    expect(t.rows[1]![2]).toBe('say "hi"');
    expect(parseCsv(csvText(t))).toEqual(t);
    expect(csvColumn("illuminance [lx]")).toMatchObject({ name: "illuminance", unit: "lx" });
  });
});

const family = {
  parameters: { part: { type: "choice", choices: ["GL5516", "GL5528"], default: "GL5528" } },
  constraints: [],
  mpn: { template: "{part}", fields: {}, examples: [{ inputs: { part: "GL5528" }, mpn: "GL5528" }] },
  data: {
    columns: [{ name: "r10", label: "Light resistance at 10 lux", unit: "kOhm" }, { name: "peak", label: "Spectral peak", unit: "nm" }],
    rows: [
      { when: { part: "GL5516" }, values: { r10: "5-10", peak: "540" }, ref: { page: 3 } },
      { when: { part: "GL5528" }, values: { r10: "10-20", peak: "540" }, ref: { page: 3 } },
    ],
  },
};
const BY = { kind: "extracted" as const, id: "test" };

describe("a family as records", () => {
  it("goes to ordering + variants + one claim a column + family.csv, and back unchanged", () => {
    const { records, files } = familyToRecords(family, BY, "s1");
    expect(records.map((r) => `${r.kind}:${r.id}`)).toEqual(["ordering:ordering", "variants:family", "claim:family.r10", "claim:family.peak"]);
    expect(files[FAMILY_CSV]).toBe("when.part,r10 [kOhm],peak [nm]\nGL5516,5-10,540\nGL5528,10-20,540\n");
    expect(records.find((r) => r.id === "variants:family" || r.id === "family")?.from).toEqual({ source: "s1", page: 3 });
    expect(familyFromRecords(records, files)).toEqual(family);
  });

  it("a library table (ordering codes) round-trips through data/ordering.csv", () => {
    const f = { table: { columns: ["package", "value"], rows: [{ values: { package: "0603", value: "10k" }, identity: { mpn: "RC0603FR-0710KL" } }, { values: { package: "0402", value: "1k" } }] } };
    const { records, files } = familyToRecords(f, BY);
    expect(familyFromRecords(records, files)).toEqual(f);
  });

  it("rules not yet claims are kept with a missing issue (no guessing)", () => {
    const { records } = familyToRecords({ parameters: { a: {} }, constraints: [{ expr: "a > 1" }] }, BY);
    expect(records.find((r) => r.kind === "issue")).toMatchObject({ type: "missing", about: ["ordering"] });
  });
});

describe("a library save's splice", () => {
  it("replaces only the family records; the reading's records, tool-added fields and unreadable lines stay", () => {
    const fam = familyToRecords(family, BY, "s1");
    const onDisk = datasheetRecordsText(header as never, [
      { kind: "claim", id: "p1", quantity: "pin", pin: { name: "1", numbers: { DIP: "1" } }, by: { kind: "human", id: "Ben" } },
      // A tool added conditions and a quantity to the family's r10 claim, and groups to its variants.
      ...fam.records.map((r) => (r.id === "family.r10" ? { ...r, quantity: "light_resistance", at: { illuminance: "10 lx" } } : r.id === "family" ? { ...r, groups: [{ id: "g540", variants: ["GL5516", "GL5528"] }] } : r)),
    ], [{ text: "{broken" }]);
    // The save drops the peak column and changes r10's unit.
    const next = familyToRecords({ ...family, data: { columns: [{ name: "r10", unit: "Ohm" }], rows: family.data.rows.map((r) => ({ ...r, values: { r10: r.values.r10 } })) } }, BY, "s1");
    const out = parseDatasheetRecords(spliceFamilyRecords(onDisk, datasheetRecordsText(emptyHeader("x"), next.records))!);
    expect(out.header?.part.mpn).toBe("GL5528");
    expect(out.records.find((r) => r.id === "p1")).toBeTruthy();
    expect(out.records.find((r) => r.id === "family.peak")).toBeUndefined();
    expect(out.records.find((r) => r.id === "family.r10")).toMatchObject({ quantity: "light_resistance", at: { illuminance: "10 lx" }, unit: "Ohm" });
    expect(out.records.find((r) => r.id === "family")?.groups).toEqual([{ id: "g540", variants: ["GL5516", "GL5528"] }]);
    expect(out.kept.map((k) => k.text)).toEqual(["{broken"]);
  });

  it("an empty view (no sources, no records) is not written", () => {
    expect(spliceFamilyRecords(undefined, datasheetRecordsText(emptyHeader("x"), []))).toBeUndefined();
  });

  it("a README loses what the header holds, keeps the rest", () => {
    const fm = { id: "parts-gl55-gl56", datasheet: header.sources[0]!.kept, datasheetFile: { path: header.sources[0]!.kept, sha256: "x" }, source: { kind: "datasheet", ref: "Senba" }, keywords: ["LDR", "GL5528", "GL5516"] };
    expect(trimReadmeFm(fm, header as never, ["GL5516", "GL5528"])).toEqual({ id: "parts-gl55-gl56", keywords: ["LDR"] });
    // A datasheet elsewhere (a URL) stays.
    expect(trimReadmeFm({ datasheet: "https://example.com/x.pdf" }, header as never, [])).toEqual({ datasheet: "https://example.com/x.pdf" });
  });
});

describe("as printed and who matched it (schema 5, Q0579)", () => {
  const line = (x: object) => parseDatasheetRecords(lines(header, { kind: "claim", id: "q1", quantity: "gate_charge", typ: "6", ...x })).problems.map((p) => p.message).join();
  it("printed holds the page's symbol, name and unit, nothing else and nothing empty", () => {
    expect(line({ printed: { symbol: "Qg", name: "Total Gate Charge", unit: "nC" }, matched: { kind: "agent", id: "claude-opus-5-6", at: "2027-01-01", list: "1" } })).toBe("");
    expect(line({ printed: { symbol: "" } })).toMatch(/leave out what isn't known/);
    expect(line({ printed: { page: "3" } })).toMatch(/printed has symbol, name and unit/);
    expect(line({ printed: "Qg" })).toMatch(/printed is/);
    expect(line({ matched: { by: "x" } })).toMatch(/matched is who matched it/);
  });
});
