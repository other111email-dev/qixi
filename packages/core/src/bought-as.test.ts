/** What a config's parts are ordered as (batch 52): the number of the part that is really in it, or it is said. */
import { describe, expect, it } from "vitest";
import { boughtAs, isMpnField, isOrderNumber, numberOf, ratingOf, sameWritten, withoutNumbers } from "./bought-as.ts";
import { applyRow, type ApplyRowOptions, type CellRow, type CellRowsTable, cellTableText, keepGivenFor, parseCellTable, pickRow, sameCell, setRow } from "./cell-table.ts";
import { checksText, bomCsvOf, configChecks, configParts } from "./config-bom.ts";
import type { Project } from "./model.ts";
import { tableReleaseItems } from "./release.ts";
import { LIBRARY_MODEL_FIELD } from "./spice.ts";
import { ITEM_FIELD } from "./system.ts";

const part = (ref: string, fields: Record<string, string>, more: { lib?: string; dnp?: boolean; copies?: string[] } = {}) => ({
  uuid: ref, libId: more.lib ?? "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: 1, inBom: true, onBoard: true, dnp: !!more.dnp, fields, pins: {},
  annotations: (more.copies ?? [ref]).map((reference, i) => ({ path: more.copies ? `/root/s${i + 1}` : "/root", reference, unit: 1 })),
});
const sheet = (file: string, uuid: string, symbols: unknown[], sheets: unknown[] = []) => ({ uuid, file, symbols, sheets, libSymbols: {}, wires: [], labels: [], junctions: [] });
const drawing = (symbols: unknown[]): Project => ({ name: "p", rootFile: "r", sheets: { r: sheet("r", "root", symbols) }, libraries: { bindings: {} } }) as unknown as Project;
const configs = (...rows: CellRow[]): CellRowsTable => ({ schemaVersion: 2, options: [], rows });
/** As written by `cell.setRow`: with what each number was given for. */
const given = (p: Project, t: CellRowsTable, row: string, opts?: Parameters<typeof keepGivenFor>[4]) => keepGivenFor(p, undefined, t, row, opts);
const one = (p: Project, ref: string) => p.sheets["r"]!.symbols.find((s) => s.uuid === ref)!;

const SERVO = { Value: "FS90", MPN: "FS90", Manufacturer: "Feetech", LCSC: "C1", "Digi-Key_PN": "DK-1", Datasheet: "fs90.pdf", Footprint: "Servo" };

describe("a config's parts are ordered as what they are", () => {
  it("a replaced part keeps none of the drawn part's numbers, and says so", () => {
    const p = drawing([part("M1", SERVO, { lib: "Motor:Servo" })]);
    const r = applyRow(p, configs({ row: "v", changes: { M1: { replace: "big" } } }), "v");
    expect(one(r.project, "M1").fields).toEqual({ Value: "big", Footprint: "Servo", [ITEM_FIELD]: "big" });
    expect(r.numbers).toEqual(["M1: big is in its place and the config gives no part number for it (left out: MPN FS90, LCSC C1, Digi-Key_PN DK-1)"]);
    expect(r.parts.get("M1")!.is).toMatchObject({ sure: false, identity: { place: "big" } });
    expect(configParts(p, configs({ row: "v", changes: { M1: { replace: "big" } } }), "v").get("M1")).toMatchObject({ part: "big", mpn: "" });
    // The drawing itself isn't touched.
    expect(one(p, "M1").fields).toEqual(SERVO);
  });

  it("the numbers the config gives are the part's", () => {
    const p = drawing([part("M1", SERVO)]);
    const r = applyRow(p, configs({ row: "v", changes: { M1: { replace: "big", fields: { MPN: "MG996R" } } } }), "v");
    expect(one(r.project, "M1").fields).toEqual({ Value: "big", Footprint: "Servo", MPN: "MG996R", [ITEM_FIELD]: "big" });
    expect(r.numbers).toEqual(["M1: another part than before, so LCSC C1, Digi-Key_PN DK-1 were left out: give the config its own if you order by it"]);
  });

  it("another library part is another part; the one it already is isn't", () => {
    const p = drawing([part("M1", SERVO)]);
    const to = { library: "motors", cell: "servo", parameters: { size: "9g" } };
    p.libraries!.bindings["M1"] = to;
    const same = applyRow(p, configs({ row: "v", changes: { M1: { part: { ...to } } } }), "v");
    expect([one(same.project, "M1").fields["MPN"], same.numbers]).toEqual(["FS90", []]);
    const other = applyRow(p, configs({ row: "v", changes: { M1: { part: { ...to, parameters: { size: "20g" } } } } }), "v");
    expect(one(other.project, "M1").fields["MPN"]).toBeUndefined();
    expect(other.numbers[0]).toContain("motors/servo (size 20g) is in its place");
    // Its value and footprint are its own too, not the drawn part's.
    expect(one(other.project, "M1").fields).toEqual({ Value: "servo" });
  });

  it("an option that picks the drawn cell keeps its numbers, another one doesn't; none says nothing", () => {
    const p = drawing([part("A2", { Value: "card-a", [ITEM_FIELD]: "card-a", MPN: "CARD-A" })]);
    const t: CellRowsTable = { schemaVersion: 2, options: [{ id: "slot", part: "A2", choices: ["card-a", "card-b", null] }], rows: [{ row: "a" }, { row: "b", choices: { slot: "card-b" } }, { row: "0", choices: { slot: null } }] };
    expect(one(applyRow(p, t, "a").project, "A2").fields["MPN"]).toBe("CARD-A");
    expect(one(applyRow(p, t, "b").project, "A2").fields["MPN"]).toBeUndefined();
    expect([applyRow(p, t, "a").numbers.length, applyRow(p, t, "b").numbers.length, applyRow(p, t, "0").numbers.length]).toEqual([0, 1, 0]);
  });

  it("a changed value with the drawn number is said, in the BOM's checks and the release check", () => {
    const p = drawing([part("R1", { Value: "10k", MPN: "RC-10K" })]);
    const t = configs({ row: "v", changes: { R1: { fields: { Value: "22k" } } } }, { row: "try", kind: "simulation", changes: { R1: { fields: { Value: "47k" } } } });
    const said = "R1: Value 10k → 22k, but still ordered as MPN RC-10K, the drawn part's number: check it, or give the config its own";
    expect(configChecks(p, t, "v")).toEqual([said]);
    // Simulation only configs aren't ordered.
    expect(tableReleaseItems(p, t).map((x) => x.text).filter((x) => x.includes("R1"))).toEqual([`Table row v: ${said}`]);
  });

  const R = { Value: "10k", MPN: "RC-10K", LCSC: "C1", Manufacturer: "Yageo", Datasheet: "y.pdf" };
  const once = (drawn: Record<string, string>, fields: Record<string, string>) => {
    const { fields: f, sure, say } = boughtAs(drawn, [{ config: "v", fields }]);
    return { fields: f, sure, ...(say ? { say } : {}) };
  };

  it("another maker's number, or another value with a number, is another part: the others go, and it is said which", () => {
    const drawn = { Value: "10k", "Manufacturer Part Number": "RC-10K", LCSC: "C1", Manufacturer: "Yageo" };
    expect(once(drawn, { Value: "22k", MPN: "RC-22K" })).toEqual({ sure: true, fields: { Value: "22k", MPN: "RC-22K" }, say: "another part than before, so LCSC C1 was left out: give the config its own if you order by it" });
    expect(once(drawn, { MPN: "RC-22K" }).fields).toEqual({ Value: "10k", MPN: "RC-22K" });
    expect(once(drawn, { Value: "22k", LCSC: "C22" })).toMatchObject({ sure: true, fields: { Value: "22k", LCSC: "C22" }, say: expect.stringContaining("Manufacturer Part Number RC-10K was left out") });
    // Everything given: nothing to say.
    expect(once(drawn, { Value: "22k", MPN: "RC-22K", LCSC: "C22" }).say).toBeUndefined();
  });

  it("another shop's number alone may be another part: both are listed and said; the same number again means the same part", () => {
    expect(once({ ...R, "Digi-Key_PN": "CT" }, { "Digi-Key_PN": "TR" })).toEqual({ sure: false, fields: { ...R, "Digi-Key_PN": "TR" }, say: "Digi-Key_PN TR is the config's own, but MPN RC-10K, LCSC C1, Manufacturer Yageo are still the drawn part's numbers: check that it is the same part, or give the config all of them" });
    // Under another name it goes in the place of the drawn one: JLC's files read LCSC first.
    const { LCSC: _l, ...rest } = R;
    expect(once(R, { "LCSC Part #": "C9" })).toMatchObject({ sure: false, fields: { ...rest, "LCSC Part #": "C9" } });
    expect(once(R, { "LCSC Part #": "C9" }).fields).not.toHaveProperty("LCSC");
    expect(once(R, { "Digi-Key_PN": "DK" })).toMatchObject({ sure: false, fields: { ...R, "Digi-Key_PN": "DK" } });
    expect(once(R, { Value: "10k 1%", MPN: "RC-10K" })).toEqual({ sure: true, fields: { ...R, Value: "10k 1%" } });
    // Fields that aren't about ordering are as they were, and nothing is said.
    expect(once(R, { Note: "x" })).toEqual({ sure: true, fields: { ...R, Note: "x" } });
  });

  it("only a shop's number is drawn: a maker's number or a footprint from the config leaves it, and says so", () => {
    const drawn = { Value: "10k", Footprint: "0402", LCSC: "C1" };
    expect(once(drawn, { MPN: "RC-22K" })).toMatchObject({ sure: false, fields: { LCSC: "C1", MPN: "RC-22K" }, say: "MPN RC-22K is the config's own, but LCSC C1 is still the drawn part's number: check that it is the same part, or give the config all of them" });
    expect(once(drawn, { Footprint: "0603" }).say).toContain("Footprint 0402 → 0603, but still ordered as LCSC C1");
    expect(once(drawn, { MPN: "RC-10K", LCSC: "C5" }).say).toBeUndefined();
  });

  it("a config based on another goes on from what that one orders", () => {
    const p = drawing([part("R1", R)]);
    const base = { row: "b", changes: { R1: { fields: { Value: "22k", MPN: "RC-22K", LCSC: "C22" } } } };
    const child = applyRow(p, configs(base, { row: "c", basedOn: "b", changes: { R1: { fields: { Value: "47k" } } } }), "c");
    expect(one(child.project, "R1").fields).toEqual({ Value: "47k", MPN: "RC-22K", LCSC: "C22" });
    expect(child.numbers).toEqual(["R1: Value 22k → 47k, but still ordered as MPN RC-22K, LCSC C22, the numbers of config b: check it, or give the config its own"]);
    const own = applyRow(p, configs(base, { row: "c", basedOn: "b", changes: { R1: { fields: { Value: "47k", MPN: "RC-47K" } } } }), "c");
    expect([one(own.project, "R1").fields, own.numbers[0]]).toEqual([{ Value: "47k", MPN: "RC-47K" }, expect.stringContaining("LCSC C22 was left out")]);

    // A number the drawing didn't have is the base's, not the drawn part's; both kinds together are neither's.
    const none = (fields: Record<string, string>) => applyRow(drawing([part("R1", fields)]), configs({ row: "b", changes: { R1: { fields: { MPN: "RC-22K" } } } }, { row: "c", basedOn: "b", changes: { R1: { fields: { Value: "47k" } } } }), "c").numbers[0];
    expect([none({ Value: "10k" }), none({ Value: "10k", LCSC: "C1" })]).toEqual([expect.stringContaining("MPN RC-22K, the number of config b"), expect.stringContaining("LCSC C1, MPN RC-22K, numbers given before")]);

    const big = { row: "b", changes: { R1: { replace: "big", fields: { MPN: "BIG-1", LCSC: "C22" } } } };
    const huge = applyRow(p, configs(big, { row: "c", basedOn: "b", changes: { R1: { replace: "huge" } } }), "c");
    expect(one(huge.project, "R1").fields).toEqual({ Value: "huge", [ITEM_FIELD]: "huge" });
    expect(huge.numbers).toEqual(["R1: huge is in its place and the config gives no part number for it (left out: MPN BIG-1, LCSC C22)"]);
    expect(huge.applied).toEqual(["R1 ← huge"]);
    // Nothing more said by a config that changes nothing of it; and the drawn cell put back has its own numbers again.
    expect(applyRow(p, configs(big, { row: "c", basedOn: "b" }), "c").numbers).toEqual([]);
    const card = drawing([part("A2", { Value: "card-a", [ITEM_FIELD]: "card-a", MPN: "CARD-A" })]);
    const back = applyRow(card, configs({ row: "b", changes: { A2: { replace: "card-b", fields: { MPN: "CARD-B" } } } }, { row: "c", basedOn: "b", changes: { A2: { replace: "card-a" } } }), "c");
    expect([one(back.project, "A2").fields["MPN"], back.parts.get("A2")!.is.sure, back.numbers]).toEqual(["CARD-A", true, []]);
  });

  it("an option that picks the drawn cell by another name, or for a block without a link, replaces nothing", () => {
    const t: CellRowsTable = { schemaVersion: 2, options: [{ id: "slot", part: "A2", choices: ["card-a", "card-b"] }], rows: [{ row: "a" }, { row: "b", choices: { slot: "card-b" } }] };
    const mpn = (fields: Record<string, string>, row = "a", opts?: ApplyRowOptions) => one(applyRow(drawing([part("A2", { MPN: "CARD-A", ...fields })]), t, row, opts).project, "A2").fields["MPN"];
    expect([mpn({ Value: "x", [ITEM_FIELD]: "boards/card-a" }), mpn({ Value: "x", [ITEM_FIELD]: "projects/p/card-a/hardware" }), mpn({ Value: "card-a" }), mpn({ Value: "x", Design: "card-a" })]).toEqual(["CARD-A", "CARD-A", "CARD-A", "CARD-A"]);
    expect(mpn({ Value: "x", [ITEM_FIELD]: "boards/card-a" }, "b")).toBeUndefined();
    // The knowledge base knows: a folder may have another id, and two folders of one name aren't one cell.
    const cellOf = (n: string) => ({ "boards/one": "A", "card-a": "A", "old/card-a": "B" })[n];
    expect([mpn({ Value: "x", [ITEM_FIELD]: "boards/one" }, "a", { cellOf }), mpn({ Value: "x", [ITEM_FIELD]: "old/card-a" }, "a", { cellOf })]).toEqual(["CARD-A", undefined]);
    expect(sameCell("a/card", "b/card")).toBe(false);
  });

  it("knows the names other tools give a part number, so another part keeps none of them", () => {
    const names = ["Manufacturer Part Number 1", "Mfr P/N", "Mfg_PN", "Part_Number", "MPN1", "manf#", "Mfr. Part Number", "PN"];
    expect(names.filter((n) => !isMpnField(n) || !isOrderNumber(n))).toEqual([]);
    expect(["Supplier Part Number 1", "Farnell", "RS Part Number", "Digi-Key Part Number", "Mouser_PN", "TME"].filter((n) => !isOrderNumber(n) || isMpnField(n))).toEqual([]);
    expect(["Value", "Footprint", "Description", "RS", "Rs", "Part", "Pins", "Power", "Supplier 1", "manf", "Tolerance", "Code", "Sim.Library"].filter(isOrderNumber)).toEqual([]);
    // What Digi-Key's KiCad library, SnapEDA and Mouser's loader leave in a drawing.
    const left = ["DK_Detail_Page", "DK_Datasheet_Link", "Allied_Number", "SKU", "Order Code", "Mouser Price/Stock", "Part #", "P/N", "JLC PN", "JLCPCB#", "Component Manufacturer Part Number", "MP", "RS Stock No"];
    expect(boughtAs(Object.fromEntries([["Value", "x"], ...left.map((n) => [n, "1"])]), [{ place: { cell: "big" } }]).fields).toEqual({ Value: "big" });
    expect(once({ Value: "x", ...Object.fromEntries(names.map((n) => [n, "RC"])), "Supplier 1": "Digi-Key" }, { MPN: "B" }).fields).toEqual({ Value: "x", MPN: "B" });
  });

  it("a config of the part's own cell is another part: said, and in the CSV", () => {
    const p = drawing([part("H1", { Value: "screw", [ITEM_FIELD]: "screw", MPN: "SCREW-M3", LCSC: "C1" }), part("H2", { Value: "screw", [ITEM_FIELD]: "screw", MPN: "SCREW-M3" })]);
    const t = configs({ row: "v", changes: { H1: { config: "brass" } } }, { row: "own", changes: { H1: { config: "brass", fields: { MPN: "SCREW-M3-BR", LCSC: "C2" } } } }, { row: "other", basedOn: "own", changes: { H1: { replace: "bolt" } } });
    expect(configChecks(p, t, "v")).toEqual([expect.stringMatching(/^H1: its own config .*brass, but still ordered as MPN SCREW-M3, LCSC C1/)]);
    expect(bomCsvOf(p, t, "v").split("\n").filter((l) => l.includes("screw"))).toEqual([expect.stringContaining('"H1","screw · brass"'), expect.stringContaining('"H2","screw"')]);
    expect([configChecks(p, given(p, t, "own"), "own"), one(applyRow(p, t, "own").project, "H1").fields["MPN"]]).toEqual([[], "SCREW-M3-BR"]);
    // Another cell put there by a config on top: the screw's brass isn't the bolt's.
    expect(applyRow(p, t, "other").partConfigs).toEqual({});
    expect(configChecks(p, t, "other")[0]).toContain("bolt is in its place and the config gives no part number for it (left out: MPN SCREW-M3-BR, LCSC C2)");
  });

  it("no number at all is said, also when the drawing had none to lose; the BOM reads every tool's name for it", () => {
    const p = drawing([part("R1", { Value: "10k" }), part("R2", { Value: "10k" }), part("R3", { Value: "10k", "Manufacturer Part Number": "RC-10K" })]);
    const t = configs({ row: "v", changes: { R1: { fields: { Value: "22k" } }, R2: { fields: { Value: "47k" } } } });
    expect(configChecks(p, t, "v")).toEqual([expect.stringMatching(/^R1,R2: another part than drawn, and no part number/)]);
    expect(configParts(p, t, "v").get("R3")!.mpn).toBe("RC-10K");
    expect(withoutNumbers({ config: "a", fields: { MPN: "X", LCSC: "C1", Tolerance: "1%" } })).toEqual({ config: "a", fields: { Tolerance: "1%" } });
    expect(withoutNumbers({ fields: { MPN: "X" } })).toEqual({});
  });

  it("a value written another way isn't a change; m and M are", () => {
    expect([sameWritten("10k", "10K"), sameWritten("10 k", "10k"), sameWritten("10µF", "10uF"), sameWritten("10m", "10M"), sameWritten("K", "k")]).toEqual([true, true, true, false, false]);
    expect([once(R, { Value: "10K" }).say, once({ ...R, Value: "10m" }, { Value: "10M" }).say?.slice(0, 15)]).toEqual([undefined, "Value 10m → 10M"]);
  });

  it("what is said of many parts, in many configs, is one line", () => {
    const many = Array.from({ length: 12 }, (_, i) => part(`Q${i}`, { Value: "1k" }, { copies: [`R${100 + i}`, `R${200 + i}`] }));
    const p = { ...drawing([]), sheets: { r: sheet("r", "root", [], [{ uuid: "s1", file: "c", pins: [] }, { uuid: "s2", file: "c", pins: [] }]), c: sheet("c", "c", many) } } as unknown as Project;
    const off = many.map((m) => m.annotations[0]!.reference);
    const t = configs({ row: "a", notFitted: off }, { row: "b", basedOn: "a" }, { row: "c", basedOn: "a" });
    expect(tableReleaseItems(p, t).map((x) => x.text)).toEqual(["Table rows a, b, c: R100/R200, R101/R201, R102/R202, R103/R203, R104/R204, R105/R205 and 6 more: in a sheet used more than once; the config changes every copy"]);
    // Every copy named by the config: nothing it didn't mean.
    expect(tableReleaseItems(p, configs({ row: "a", notFitted: many.flatMap((m) => m.annotations.map((a) => a.reference)) }))).toEqual([]);
    const four = drawing(["R1", "R2", "R3", "R7"].map((r) => part(r, { Value: "10k", MPN: "RC-10K" })));
    const said = configChecks(four, configs({ row: "v", changes: Object.fromEntries(["R1", "R2", "R3", "R7"].map((r) => [r, { fields: { Value: "22k" } }])) }), "v");
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^R1-R3,R7: Value 10k → 22k/);
    expect([checksText("p", "v", said), checksText("p", "v", [])]).toEqual([`p, config v: check before ordering\n\n- ${said[0]}\n`, undefined]);
  });

  it("a part that isn't fitted has nothing to check, and a model that is still the drawn part's gets a word", () => {
    const p = drawing([part("M1", { ...SERVO, [LIBRARY_MODEL_FIELD]: "fs90/typical" }), part("M2", { Value: "ZQ1", MPN: "ZQ1" }), part("M3", { Value: "servo", MPN: "ZQ1", "Digi-Key_PN": "CT" })]);
    const models = [{ doc: { id: "zq1/typical", part: { mpn: "ZQ1", aliases: [] } }, text: "" }] as unknown as NonNullable<ApplyRowOptions["models"]>;
    const t = configs({ row: "v", changes: { M1: { replace: "big" }, M2: { part: { library: "x", cell: "y", parameters: {} } }, M3: { fields: { "Digi-Key_PN": "TR" } } } }, { row: "off", basedOn: "v", notFitted: ["M1", "M2", "M3"] });
    const r = applyRow(p, t, "v", { models });
    expect(r.warnings).toEqual([expect.stringMatching(/^M1: big is in its place, but the model picked for the drawn part \(fs90\/typical\)/), /* M2 has the library part's value now, so the drawn part's model isn't found by it any more. */]);
    expect(r.modelWarnings).toEqual(r.warnings);
    // Not about ordering; and only another shop's number keeps the part, so its model.
    expect(r.checks.some((x) => x.includes("model"))).toBe(false);
    expect(one(r.project, "M3").fields).toMatchObject({ MPN: "ZQ1", "Digi-Key_PN": "TR" });
    expect([applyRow(p, t, "off", { models }).warnings, applyRow(p, t, "off").checks]).toEqual([[], []]);
  });

  it("a number stays with what it was given for: the value, the option, the base or the drawing changing under it is said", () => {
    const p = drawing([part("R1", { Value: "10k", MPN: "RC-10K" }), part("A1", { Value: "card-a", [ITEM_FIELD]: "card-a", MPN: "CARD-A" })]);
    const RC22 = { Value: "22k", MPN: "RC-22K", LCSC: "C22" };
    const t = given(p, configs({ row: "v", changes: { R1: { fields: RC22 } } }), "v");
    expect(configChecks(p, t, "v")).toEqual([]);
    const edit = (before: CellRowsTable, row: CellRow, confirm?: string[]) => keepGivenFor(p, before, setRow(before, row), row.row, confirm ? { checked: { refs: confirm, by: "Ben", kind: "person", at: "2026-12-27T21:00:00Z" } } : {});
    // Sent whole without the marks, as an agent does.
    const value = edit(t, { row: "v", changes: { R1: { fields: { ...RC22, Value: "47k" } } } });
    expect(configChecks(p, value, "v")).toEqual([expect.stringMatching(/^R1: Value 22k → 47k, but still ordered as MPN RC-22K, LCSC C22/)]);
    // One of them new, the other left; both new; or somebody has checked them.
    expect(configChecks(p, edit(value, { row: "v", changes: { R1: { fields: { Value: "47k", MPN: "RC-47K", LCSC: "C22" } } } }), "v")[0]).toContain("still ordered as LCSC C22");
    expect(configChecks(p, edit(value, { row: "v", changes: { R1: { fields: { Value: "47k", MPN: "RC-47K", LCSC: "C47" } } } }), "v")).toEqual([]);
    expect(configChecks(p, edit(value, value.rows[0]!, ["R1"]), "v")).toEqual([]);
    // Back to what they were given for: right again.
    expect(configChecks(p, edit(value, { row: "v", changes: { R1: { fields: RC22 } } }), "v")).toEqual([]);

    // The base changes under a config's number.
    const base = configs({ row: "b", changes: { R1: { fields: { Value: "22k" } } } }, { row: "v", basedOn: "b", changes: { R1: { fields: { MPN: "RC-22K" } } } });
    const under = edit(given(p, base, "v"), { row: "b", changes: { R1: { fields: { Value: "47k" } } } });
    expect([configChecks(p, given(p, base, "v"), "v"), configChecks(p, under, "v")]).toEqual([[], [expect.stringContaining("Value 22k → 47k, but still ordered as MPN RC-22K")]]);

    // The option's choice changes: another cell's number is left out, and named.
    const slot: CellRowsTable = { schemaVersion: 2, options: [{ id: "s", part: "A1", choices: ["card-a", "card-b", "card-c"] }], rows: [{ row: "v", choices: { s: "card-b" }, changes: { A1: { fields: { MPN: "CARD-B" } } } }] };
    const other = edit(given(p, slot, "v"), { ...slot.rows[0]!, choices: { s: "card-c" } });
    expect(configChecks(p, other, "v")).toEqual([expect.stringMatching(/^A1: card-c is in its place and the config gives no part number for it \(left out: MPN CARD-B/)]);
    expect(one(applyRow(p, other, "v").project, "A1").fields["MPN"]).toBeUndefined();

    // The drawing changes: its value, or the block's cell.
    const now = drawing([part("R1", { Value: "12k", MPN: "RC-12K" }), part("A1", { Value: "card-c", [ITEM_FIELD]: "card-c", MPN: "CARD-C" })]);
    const drawn = given(p, configs({ row: "v", changes: { R1: { fields: { MPN: "RC-10K-1%" } }, A1: { fields: { MPN: "CARD-A2" } } } }), "v");
    expect(configChecks(p, drawn, "v")).toEqual([]);
    expect(configChecks(now, drawn, "v")).toEqual([expect.stringContaining("R1: Value 10k → 12k, but still ordered as MPN RC-10K-1%"), expect.stringMatching(/^A1: .*MPN CARD-A2 was left out/)]);
    expect(configParts(now, drawn, "v").get("A1")!.mpn).toBe("CARD-C");
  });

  it("a doubtful number written again, under another name or in another config, is no surer", () => {
    const p = drawing([part("R1", { Value: "10k", MPN: "RC-10K" })]), write = (t: CellRowsTable, name: string, fields: Record<string, string>) => keepGivenFor(p, t, setRow(t, { row: name, changes: { R1: { fields } } }), name);
    const t = write(write(configs(), "v", { Value: "22k", MPN: "RC-22K" }), "v", { Value: "47k", MPN: "RC-22K" });
    const doubt = [expect.stringContaining("Value 22k → 47k, but still ordered as")];
    expect(configChecks(p, write(t, "w", { Value: "47k", MPN: "RC-22K" }), "w")).toEqual(doubt);
    expect(configChecks(p, write(t, "w", { Value: "47k", "Part #": "rc-22k" }), "w")).toEqual(doubt);
    expect(configChecks(p, write(t, "v", { Value: "47k", "Manufacturer Part Number": "RC-22K" }), "v")).toEqual(doubt);
    // The drawn number too; and one written for what it was given for is right.
    expect(configChecks(p, write(t, "w", { Value: "47k", MPN: "RC-10K" }), "w")).toEqual([expect.stringContaining("Value 10k → 47k")]);
    expect(configChecks(p, write(t, "w", { Value: "22k", MPN: "RC-22K" }), "w")).toEqual([]);
    expect(configChecks(p, write(t, "w", { Value: "47k", MPN: "RC-47K" }), "w")).toEqual([]);
  });

  it("another voltage, tolerance or power is another part", () => {
    const p = drawing([part("C1", { Value: "22uF", Voltage: "10V", MPN: "CAP-10V", LCSC: "C5" }), part("R1", { Value: "10k", MPN: "RC-10K", "Power (Watts)": "0.1W" })]);
    const of = (ref: string, fields: Record<string, string>) => configChecks(p, given(p, configs({ row: "v", changes: { [ref]: { fields } } }), "v"), "v");
    expect(of("C1", { Voltage: "50V" })).toEqual([expect.stringMatching(/^C1: Voltage 10V → 50V, but still ordered as MPN CAP-10V, LCSC C5/)]);
    expect([of("C1", { "Voltage - Rated": "50V" }).length, of("C1", { Tolerance: "0.1%" }).length, of("R1", { Wattage: "1W" }).length]).toEqual([1, 1, 1]);
    expect([of("C1", { Voltage: "10 v" }), of("C1", { Voltage: "50V", MPN: "CAP-50V", LCSC: "C6" }), of("C1", { Note: "x" })]).toEqual([[], [], []]);
    // A config's own number for 25V, and then 50V.
    const t = given(p, configs({ row: "v", changes: { C1: { fields: { Voltage: "25V", MPN: "CAP-25V", LCSC: "C7" } } } }), "v"), row = { row: "v", changes: { C1: { fields: { Voltage: "50V", MPN: "CAP-25V", LCSC: "C7" } } } };
    expect(configChecks(p, keepGivenFor(p, t, setRow(t, row), "v"), "v")).toEqual([expect.stringContaining("Voltage 25V → 50V, but still ordered as MPN CAP-25V")]);
    // Another library part isn't rated as the drawn one was.
    const swap = applyRow(p, configs({ row: "v", changes: { C1: { part: { library: "l", cell: "servo", parameters: {} } } } }), "v");
    expect(one(swap.project, "C1").fields["Voltage"]).toBeUndefined();
    expect(["Voltage Rating", "Rated Voltage", "Voltage - Rated", "Tolerance", "Power Rating", "Dielectric", "Vds", "Current Rating (Amps)", "ESR"].map(ratingOf)).toEqual(["voltage", "voltage", "voltage", "tolerance", "power", "dielectric", "vds", "current", "esr"]);
    expect(["Value", "MPN", "Description", "Note", "Sim.Params", "Footprint", "Reference"].filter((k) => ratingOf(k))).toEqual([]);
  });

  it("somebody's check covers a drawn number too; an agent's is said until a person's", () => {
    const p = drawing([part("R1", { Value: "10k", MPN: "RC-10K", LCSC: "C1" })]), t = given(p, configs({ row: "v", changes: { R1: { fields: { Value: "22k" } } } }), "v");
    const check = (x: CellRowsTable, kind: "person" | "agent") => keepGivenFor(p, x, x, "v", { checked: { refs: ["R1"], by: kind === "person" ? "Ben" : "some-model", kind, at: "2026-12-27T21:00:00Z" } });
    const agent = parseCellTable(cellTableText(check(t, "agent")));
    expect(configChecks(p, agent, "v")).toEqual(["R1: its number was checked by an agent (some-model), and no person has checked it yet"]);
    expect(agent.rows[0]!.changes!["R1"]!.fields).toEqual({ Value: "22k", MPN: "RC-10K", LCSC: "C1" });
    const person = check(agent, "person");
    expect(configChecks(p, person, "v")).toEqual([]);
    expect(check(person, "agent")).toEqual(person);
    // The check was of 22k: 47k is doubted again.
    const later = keepGivenFor(p, person, setRow(person, { row: "v", changes: { R1: { fields: { Value: "47k", MPN: "RC-10K", LCSC: "C1" } } } }), "v");
    expect(configChecks(p, later, "v")).toEqual([expect.stringContaining("Value 22k → 47k, but still ordered as")]);
  });

  it("a cell renamed since is still the cell its number was given for", () => {
    const cellOf = (x: string) => (["lm-board", "buck-board"].includes(x) ? "dir" : ["other", "another"].includes(x) ? "dir2" : undefined);
    const block = (name: string) => drawing([part("A1", { Value: name, [ITEM_FIELD]: name, MPN: "X" })]);
    const t = given(block("lm-board"), configs({ row: "v", changes: { A1: { fields: { MPN: "Y" } } } }, { row: "w", changes: { A1: { replace: "other", fields: { MPN: "Z" } } } }), "v", { cellOf });
    expect(applyRow(block("buck-board"), t, "v", { cellOf }).checks).toEqual([]);
    const w = given(block("lm-board"), t, "w", { cellOf }), now = { ...w, rows: w.rows.map((r) => (r.row === "w" ? { ...r, changes: { A1: { ...r.changes!["A1"], replace: "another" } } } : r)) };
    expect(applyRow(block("buck-board"), now, "w", { cellOf }).checks).toEqual([]);
  });

  it("an older file's numbers are taken as now and said once; it stays v2 until there is something to keep", () => {
    const p = drawing(["R1", "R2", "R10"].map((r) => part(r, { Value: "10k", MPN: "RC-10K" })));
    const row = { row: "v", changes: Object.fromEntries(["R10", "R2", "R1"].map((r) => [r, { fields: { Value: "22k", MPN: "RC-22K" } }])) }, old = configs(row);
    expect(cellTableText(old)).toContain('"schemaVersion":2');
    expect(configChecks(p, old, "v")).toEqual([expect.stringMatching(/^R1,R2,R10: the config doesn't say which part their numbers were given for/)]);
    // Written again, or copied to a new name: nothing is made up.
    const again = keepGivenFor(p, old, setRow(old, row), "v"), copy = keepGivenFor(p, old, setRow(old, { ...row, row: "w" }), "w");
    expect([configChecks(p, again, "v").length, configChecks(p, copy, "w").length]).toEqual([1, 1]);
    const text = cellTableText(given(p, old, "v"));
    expect(text).toContain('"schemaVersion":3');
    expect(cellTableText(parseCellTable(text))).toBe(text);
    expect(configChecks(p, parseCellTable(text), "v")).toEqual([]);
  });

  it("of several numbers the maker's counts, in any order; a class isn't an LCSC number", () => {
    expect([numberOf({ "Part Number": "ACME-001", "Mfr P/N": "RC-10K-B", MPN: "RC-10K" }, "mpn"), numberOf({ "Part Number": "ACME-001", "Mfr P/N": "RC-10K-B" }, "mpn"), numberOf({ "Part Number": "ACME-001" }, "mpn")]).toEqual(["RC-10K", "RC-10K-B", "ACME-001"]);
    expect([numberOf({ JLC: "Basic", "LCSC Part #": "C2" }, "lcsc"), numberOf({ JLC: "Basic" }, "lcsc")]).toEqual(["C2", undefined]);
  });

  it("another maker's number with the drawn part's model is said, and so is a resistor swapped without a value", () => {
    const p = drawing([part("U1", { Value: "OP", MPN: "ZQ1", [LIBRARY_MODEL_FIELD]: "zq1/typical" }), part("R1", { Value: "10k", "Sim.Device": "R" })]);
    const t = configs({ row: "v", changes: { U1: { fields: { MPN: "ZQ2" } }, R1: { part: { library: "x", cell: "RC0402-10K", parameters: {} } } } }, { row: "ok", changes: { R1: { part: { library: "x", cell: "RC0402-10K", parameters: { value: "10k" } } } } });
    expect(applyRow(p, t, "v").modelWarnings).toEqual([expect.stringMatching(/^U1: it is ZQ2 here, but the model picked for the drawn part/), expect.stringMatching(/^R1: .*its value isn't given, so it can't be simulated: give the config its Value/)]);
    expect(applyRow(p, t, "ok").modelWarnings).toEqual([]);
  });

  it("fitted: true fits a part the drawing marks DNP, until a config on top leaves it off", () => {
    const p = drawing([part("R2", { Value: "1k" }, { dnp: true })]);
    const t = configs({ row: "v", changes: { R2: { fitted: true } } }, { row: "w", basedOn: "v" }, { row: "x", basedOn: "w", notFitted: ["R2"] }, { row: "y" });
    expect(["v", "w", "x", "y"].map((c) => configParts(p, t, c).get("R2")!.fitted)).toEqual([true, true, false, false]);
    expect(pickRow(t, "x")).toEqual({ row: "x", basedOn: "w", notFitted: ["R2"] });
    expect(applyRow(p, t, "v").applied).toEqual(["R2 fitted"]);
  });

  it("a part in a sheet used twice has its config on both copies; two different changes are said", () => {
    const p = { name: "p", rootFile: "r", libraries: { bindings: {} }, sheets: {
      r: sheet("r", "root", [], [{ uuid: "s1", file: "c", pins: [] }, { uuid: "s2", file: "c", pins: [] }]),
      c: sheet("c", "c", [part("M", { Value: "FS90", [ITEM_FIELD]: "servo" }, { copies: ["M101", "M201"] })]),
    } } as unknown as Project;
    const r = applyRow(p, configs({ row: "v", changes: { M101: { config: "steel" } } }), "v");
    expect(r.partConfigs).toEqual({ M101: "steel", M201: "steel" });
    const two = configChecks(p, configs({ row: "v", changes: { M101: { config: "steel" }, M201: { config: "brass" } } }), "v");
    expect(two.some((x) => x.includes("its change to M201 isn't"))).toBe(true);
  });
});
