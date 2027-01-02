import { describe, expect, it } from "vitest";
import { genericLibrary, LibraryCell, orderFollows, placeCell, updatedPart } from "./index.ts";

const C = genericLibrary().cells["C"]!;
/** A made-up capacitor family (test data): package, value and voltage pick the row. */
const cap = LibraryCell.parse({
  ...C, name: "TC", role: "family", source: { kind: "datasheet", ref: "made-up" }, sourcing: { manufacturer: "Testmaker" },
  parameters: { package: { type: "table", default: "0402" }, value: { type: "table", default: "1u", field: "Value" }, voltage: { type: "table", default: "25V" } },
  table: { columns: ["package", "value", "voltage"], rows: [
    ["0402", "1u", "25V", "T1", "C1", "basic"], ["0402", "470n", "25V", "T2", "C2", "preferred"], ["0603", "1u", "25V", "T3", "C3", "basic"], ["0603", "1u", "50V", "T4", "C4", "basic"], ["0402", "10u", "6.3V", "T5", "C5", "basic"],
  ].map(([p, v, u, mpn, lcsc, jlc]) => ({ values: { package: p, value: v, voltage: u }, identity: { mpn, lcsc, jlc } })) },
  views: { footprint: { byPackage: { "0402": { footprint: "Capacitor_SMD:C_0402_1005Metric" }, "0603": { footprint: "Capacitor_SMD:C_0603_1608Metric" } } } },
});
const lib = { name: "fam" };
const placed = placeCell(lib, cap, { parameters: { value: "1u", voltage: "25V" }, package: "0402" });
const change = (given: Record<string, string>, before: Record<string, string> = placed.fields, cell = cap) =>
  orderFollows({ reference: "C1", library: "fam", cell, binding: placed.binding, before, after: { ...before, ...given }, given: new Set(Object.keys(given)) });

describe("the order number follows the part (D0557)", () => {
  it("is the row's that fits the new value, footprint or voltage", () => {
    expect(placed.fields).toMatchObject({ LCSC: "C1", MPN: "T1", "JLC Class": "basic" });
    const v = change({ Value: "0.47u" })!;
    expect(v.set).toEqual({ LCSC: "C2", MPN: "T2", "JLC Class": "preferred" });
    expect(v.binding).toMatchObject({ package: "0402", parameters: { value: "0.47u", voltage: "25V" } });
    expect(v.text).toBe("C1 is now 0.47u, 25V, 0402: LCSC number C2 (was C1) and part number T2 (was T1).");
    const p = change({ Footprint: "Capacitor_SMD:C_0603_1608Metric" })!;
    expect(p.set).toEqual({ LCSC: "C3", MPN: "T3" });
    expect(p.binding?.package).toBe("0603");
    expect(change({ Voltage: "50V", Footprint: "Capacitor_SMD:C_0603_1608Metric" })!.set).toMatchObject({ LCSC: "C4", MPN: "T4" });
  });
  it("goes when no row fits, and says what there is; comes back with a value that fits", () => {
    const r = change({ Value: "10u" })!;
    expect(r.set).toEqual({ LCSC: "", MPN: "", Manufacturer: "", "JLC Class": "" });
    expect(r.binding).toBeUndefined();
    expect(r.text).toBe("TC has no 10u, 25V, 0402, so C1's LCSC number C1 and part number T1 were taken off. With 10u it has 0402 6.3V. Undo brings them back.");
    const bare = { ...placed.fields, Value: "10u", ...r.set };
    expect(change({ Value: "470n" }, bare)!.set).toEqual({ LCSC: "C2", MPN: "T2", Manufacturer: "Testmaker", "JLC Class": "preferred" });
    expect(change({ Footprint: "Capacitor_SMD:C_1206_3216Metric" })!.text).toContain("C1's footprint is of no package TC has, so");
  });
  it("is left alone when the part stays the same: the value written otherwise, a hand-solder variant, another field", () => {
    for (const same of [{ Value: "1uF" }, { Value: "1000n" }, { Footprint: "Capacitor_SMD:C_0402_1005Metric_Pad0.74x0.62mm_HandSolder" }, { Note: "near U1" }, { Reference: "C7" }] as Record<string, string>[]) expect(change(same), JSON.stringify(same)).toBeUndefined();
  });
  it("never touches a number someone put in, only points at it; one given with the change stays", () => {
    const own = { ...placed.fields, LCSC: "C999" };
    const r = change({ Value: "470n" }, own)!;
    expect(r.set.LCSC).toBeUndefined();
    expect(r.set.MPN).toBe(""); // T2 would be another part than C999
    expect(r.text).toContain("C1's LCSC number C999 isn't from the library and stayed: check that it fits 470n, 25V, 0402.");
    expect(change({ Value: "470n", LCSC: "C2", MPN: "T2" })!.set).toEqual({ "JLC Class": "preferred" });
    // Another part's number typed in: the library's other number would order the first one.
    expect(change({ MPN: "OTHER-1" })!.set).toMatchObject({ LCSC: "" });
  });
  it("from another program's file, a number that is the library's for another value was nobody's choice", () => {
    const back = (given: Record<string, string>) => orderFollows({ reference: "C1", library: "fam", cell: cap, binding: placed.binding, before: placed.fields, after: { ...placed.fields, ...given }, given: new Set(Object.keys(given)), outside: true });
    // The file was written when the part was 470n; here it is 1u again.
    expect(back({ LCSC: "C2", MPN: "T2" })!.set).toEqual({ LCSC: "C1", MPN: "T1" });
    expect(back({ Value: "470n", LCSC: "C5", MPN: "T5" })!.set).toMatchObject({ LCSC: "C2", MPN: "T2" });
    // Another shop's own number typed there stays.
    expect(back({ Value: "470n", LCSC: "C999", MPN: "X" })!.set).not.toHaveProperty("LCSC");
    expect(back({ Note: "x" })).toBeUndefined();
  });
  it("a generic part has nothing of its own to follow", () => {
    const R = genericLibrary().cells["R"]!, p = placeCell({ name: "generic" }, R, {});
    const at = (fields: Record<string, string>) => orderFollows({ reference: "R1", library: "generic", cell: R, binding: p.binding, before: fields, after: { ...fields, Value: "4k7" }, given: new Set(["Value"]) });
    expect(at(p.fields)?.set ?? {}).toEqual({});
    expect(at(p.fields)?.text).toBeUndefined();
    expect(at({ ...p.fields, LCSC: "C25804" })!.text).toContain("isn't from the library and stayed");
  });
});

describe("a number of the cell itself is for what the cell is as it comes (D0557)", () => {
  const byRow = (rows: [string, string, string?, string?][], sourcing: object) => LibraryCell.parse({
    ...C, name: "TR", role: "family", source: { kind: "datasheet", ref: "made-up" }, sourcing, parameters: { value: { type: "table", default: "10k", field: "Value" } },
    table: { columns: ["value"], rows: rows.map(([value, mpn, lcsc]) => ({ values: { value }, identity: { ...(mpn ? { mpn } : {}), ...(lcsc ? { lcsc } : {}) } })) }, views: {},
  });
  const at = (cell: LibraryCell, value: string) => { const f = placeCell(lib, cell, { parameters: { value } }).fields; return [f["LCSC"] ?? "", f["MPN"] ?? ""]; };
  it("a row with an LCSC number and no part number doesn't get the 10k's part number", () => {
    const cell = byRow([["10k", "", "C1"], ["4k7", "", "C2"]], { manufacturer: "Testmaker", mpn: "T-10K" });
    expect(at(cell, "10k")).toEqual(["C1", "T-10K"]);
    expect(at(cell, "4k7")).toEqual(["C2", ""]);
    expect(at(byRow([["10k", "T-10K", "C1"], ["4k7", "", "C2"]], { mpn: "T-10K", lcsc: "C1" }), "4k7")).toEqual(["C2", ""]);
  });
  const follow = (cell: LibraryCell, before: Record<string, string>, given: Record<string, string>, binding = placeCell(lib, cell, {}).binding) =>
    orderFollows({ reference: "R1", library: "fam", cell, binding, before, after: { ...before, ...given }, given: new Set(Object.keys(given)) });
  it("a free value: the number goes when it changes, with words, and comes back with the cell's own value", () => {
    const cell = LibraryCell.parse({ ...C, name: "TF", sourcing: { mpn: "T-10K", lcsc: "C1" }, parameters: { value: { type: "free", default: "10k", field: "Value" }, position: { type: "free", default: "1", field: "Position" } }, views: {} });
    const p = placeCell(lib, cell, {});
    expect(p.fields).toMatchObject({ LCSC: "C1", MPN: "T-10K" });
    expect(placeCell(lib, cell, { parameters: { value: "4k7" } }).fields).not.toHaveProperty("LCSC");
    const r = follow(cell, p.fields, { Value: "4k7" })!;
    expect(r.set).toEqual({ LCSC: "", MPN: "" });
    expect(r.text).toBe("TF gives no number for 4k7, 1, so R1's LCSC number C1 and part number T-10K were taken off. Undo brings them back.");
    const bare = { ...p.fields, Value: "4k7", LCSC: "", MPN: "" };
    expect(follow(cell, bare, { Value: "10k" }, { ...p.binding, ...r.binding })!.set).toEqual({ LCSC: "C1", MPN: "T-10K" });
    // Where a switch stands, or how a motor was measured, doesn't say which part it is.
    expect(follow(cell, p.fields, { Position: "2" })?.set ?? {}).toEqual({});
  });
  it("no value parameter: another Value is another part; the part's own number or name as its value isn't", () => {
    const cell = LibraryCell.parse({ ...C, name: "SS8550", sourcing: { mpn: "SS8550 Y2", lcsc: "C8542" }, parameters: {}, views: {}, symbol: { ...C.symbol, fields: { ...C.symbol.fields, Value: "SS8550" } } });
    const p = placeCell(lib, cell, {}), on = { ...cell.symbol.fields, ...p.fields };
    const r = follow(cell, on, { Value: "S8050" })!;
    expect(r.set).toEqual({ LCSC: "", MPN: "" });
    expect(r.text).toBe("SS8550 gives no number for S8050, so R1's LCSC number C8542 and part number SS8550 Y2 were taken off. Undo brings them back.");
    expect(follow(cell, { ...on, Value: "S8050", ...r.set }, { Value: "SS8550" })!.set).toEqual({ LCSC: "C8542", MPN: "SS8550 Y2" });
    for (const Value of ["ss8550", "SS8550  Y2"]) expect(follow(cell, on, { Value }), Value).toBeUndefined();
  });
  it("a value that only begins like the cell's name or number is another part: the whole number counts", () => {
    const cell = LibraryCell.parse({ ...C, name: "AMS1117", sourcing: { mpn: "AMS1117-3.3", lcsc: "C6186" }, parameters: {}, views: {}, symbol: { ...C.symbol, fields: { ...C.symbol.fields, Value: "AMS1117-3.3" } } });
    const on = { ...cell.symbol.fields, ...placeCell(lib, cell, {}).fields };
    expect(on["LCSC"]).toBe("C6186");
    for (const Value of ["AMS1117-5.0", "AMS1117-3", "AMS1117-3.3 or 5.0"]) {
      const r = follow(cell, on, { Value })!;
      expect(r.set, Value).toEqual({ LCSC: "", MPN: "" });
      expect(r.text).toBe(`AMS1117 gives no number for ${Value}, so R1's LCSC number C6186 and part number AMS1117-3.3 were taken off. Undo brings them back.`);
    }
  });
});

describe("a part taken to a new version of its cell (D0557)", () => {
  const to = (fields: Record<string, string>, cell: unknown, over: Partial<typeof placed.binding> = {}) =>
    updatedPart({ reference: "C1", library: "fam", cell: LibraryCell.parse(cell), binding: { ...placed.binding, ...over }, fields: { ...placed.fields, ...fields } });
  const rows = (change: (r: NonNullable<typeof cap.table>["rows"][number]) => typeof r | undefined) => ({ ...cap, revision: 2, table: { ...cap.table!, rows: cap.table!.rows.flatMap((r) => change(r) ?? []) } });
  it("says nothing when nothing of it changed", () => {
    expect(to({}, rows((r) => r))).toEqual({ point: { parameters: { value: "1u", voltage: "25V" } }, package: "0402", keep: {}, drop: [], notes: [] });
  });
  it("a typed rating and a hand-solder footprint stay; its numbers are that rating's", () => {
    const r = to({ Voltage: "50V", Footprint: "Capacitor_SMD:C_0603_1608Metric_Pad1.08x0.95mm_HandSolder" }, rows((x) => x));
    expect(r.point).toEqual({ parameters: { value: "1u", voltage: "50V" } });
    expect(r).toMatchObject({ package: "0603", keep: { Voltage: "50V", Footprint: "Capacitor_SMD:C_0603_1608Metric_Pad1.08x0.95mm_HandSolder" }, drop: [] });
    expect(r.notes).toEqual(["C1: LCSC number C4 (was C1) and part number T4 (was T1)."]);
  });
  it("a value the new version has no more stays on the part, without a number", () => {
    const r = to({}, rows((x) => (x.identity?.lcsc === "C1" ? undefined : x)));
    expect(r.point).toBeUndefined();
    expect(r.keep).toEqual({ Value: "1u" });
    expect(r.drop.sort()).toEqual(["JLC Class", "LCSC", "MPN", "Manufacturer"]);
    expect(r.notes[0]).toBe("C1 stays 1u, 25V, 0402, which TC doesn't have.");
  });
  it("a number the library gave and takes back goes, also when its cell never says it again; one from before that was noted is only pointed at", () => {
    const without = rows((x) => ({ ...x, identity: { mpn: x.identity!.mpn! } }));
    expect(to({}, without)).toMatchObject({ keep: {}, drop: ["LCSC", "JLC Class"] });
    const { gave: _g, ...before } = placed.binding;
    const r = updatedPart({ reference: "C1", library: "fam", cell: LibraryCell.parse(without), binding: before, fields: placed.fields });
    expect(r.keep).toMatchObject({ LCSC: "C1" });
    expect(r.notes.join()).toContain("C1's LCSC number C1 isn't one TC gives and stayed");
    // With the version it was made with at hand (a shared part), it is known.
    expect(updatedPart({ reference: "C1", library: "fam", cell: LibraryCell.parse(without), old: cap, binding: before, fields: placed.fields }).drop).toContain("LCSC");
  });
});
