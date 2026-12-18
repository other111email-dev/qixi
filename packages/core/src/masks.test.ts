/** Masks (D0389): evaluation per kind, the files' versions, which are on, a spec's fit to the JLC list. */
import { describe, expect, it } from "vitest";
import { builtinMasks, evaluateMasks, jlcCandidate, jlcRowFits, type Mask, type MaskCandidate, type MaskPoint, masksOn, migrateMaskChoice, migrateMaskFile, parseMask, verdictText } from "./masks.ts";
import { releaseCheck } from "./release.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";

const emptyProject = (name: string): Project => ({
  schemaVersion: SCHEMA_VERSION, name, rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
} as Project);

const B = Object.fromEntries(builtinMasks().map((m) => [m.id, m])) as Record<string, Mask>;
const ASOF = "2026-11-20T09:00:00.000Z";
const basic = jlcCandidate({ c: "C25804", lib: "basic", mpn: "0603WAF1002T5E", mfr: "UNI-ROYAL", pkg: "0603", desc: "100mW Thick Film Resistors 75V ±1% ±100ppm/℃ 10kΩ 0603 Chip Resistor", stock: 5_000_000, price: 0.0005 }, ASOF);
const extended = jlcCandidate({ c: "C99999", lib: "extended", mpn: "RC0603FR-0749K9L", mfr: "YAGEO", pkg: "0603", desc: "±1% 49.9kΩ 0603 Chip Resistor", stock: 12000, price: 0.002 }, ASOF);
const pointWith = (candidates: MaskCandidate[], inputs: Record<string, string> = { value: "10k", package: "0603" }): MaskPoint => ({ library: "generic", cell: "R", kind: "resistor", inputs, candidates });

describe("policy masks", () => {
  it("JLC basic only masks extended parts with the setup fee, and clears basic ones", () => {
    const ext = evaluateMasks(pointWith([extended]), [B["jlc-basic"]!]);
    expect(ext.masked).toBe(true);
    expect(ext.hits).toEqual([{ mask: "jlc-basic", name: "JLC assembly · basic only", kind: "policy", reason: "extended: setup fee" }]);
    expect(verdictText(ext)).toBe("masked: extended: setup fee (JLC assembly · basic only)");
    const ok = evaluateMasks(pointWith([extended, basic]), [B["jlc-basic"]!]);
    expect(ok.masked).toBe(false);
    expect(ok.best?.lcsc).toBe("C25804");
    expect(ok.decided).toEqual(["JLC assembly · basic only"]);
  });
  it("a point with no JLC part says so; basic + preferred lets preferred through", () => {
    expect(evaluateMasks(pointWith([]), [B["jlc-basic"]!]).hits[0]!.reason).toBe("no JLC part known for this point");
    const pref = jlcCandidate({ c: "C1", lib: "preferred", desc: "10kΩ 0603 resistor" }, ASOF);
    expect(evaluateMasks(pointWith([pref]), [B["jlc-basic"]!]).hits[0]!.reason).toBe("preferred extended");
    expect(evaluateMasks(pointWith([pref]), [B["jlc-preferred"]!]).masked).toBe(false);
  });
  it("approved makers (the AML) and makers not allowed, with their reason", () => {
    const aml = parseMask({ schemaVersion: 1, id: "aml", name: "Approved makers", kind: "policy", rules: [{ makers: { allow: ["Yageo", "Vishay"], deny: [{ maker: "UNI-ROYAL", reason: "UNI-ROYAL: failed incoming inspection 2025" }] } }] });
    expect(evaluateMasks(pointWith([basic]), [aml]).hits[0]!.reason).toBe("UNI-ROYAL: failed incoming inspection 2025");
    expect(evaluateMasks(pointWith([extended]), [aml]).masked).toBe(false);
    const other = { ...extended, maker: "Walsin" };
    expect(evaluateMasks(pointWith([other]), [aml]).hits[0]!.reason).toBe("Walsin: not an approved maker");
  });
  it("a plain rule masks only the points it matches", () => {
    const m = parseMask({ schemaVersion: 1, id: "no-0402", name: "No 0402 (hand assembly)", kind: "policy", rules: [{ match: { inputs: { package: ["0402", "0201"] } }, mask: true, reason: "too small to solder by hand" }] });
    expect(evaluateMasks(pointWith([], { value: "1k", package: "0402" }), [m]).hits[0]!.reason).toBe("too small to solder by hand");
    expect(evaluateMasks(pointWith([], { value: "1k", package: "0805" }), [m]).masked).toBe(false);
  });
});

describe("inventory masks", () => {
  const drawer = parseMask({ ...B["drawer"]!, builtin: undefined, items: [{ match: { cell: "ISO4762", inputs: { size: "M3", length: "10" } }, count: 100 }, { match: { cell: "ISO4762", inputs: { size: "M3", length: "12" } }, count: 0 }] });
  const screw = (size: string, length: string): MaskPoint => ({ library: "standard-hardware", cell: "ISO4762", kind: "mechanical", inputs: { size, length, grade: "A2-70" }, candidates: [] });
  it("points not in the drawer are masked; counts show; used up says so", () => {
    const here = evaluateMasks(screw("M3", "10"), [drawer]);
    expect(here.masked).toBe(false);
    expect(here.counts).toEqual([{ mask: "drawer", count: 100, text: "100 in drawer" }]);
    expect(evaluateMasks(screw("M4", "10"), [drawer]).hits[0]!.reason).toBe("not in your drawer");
    expect(evaluateMasks(screw("M3", "12"), [drawer]).hits[0]!.reason).toBe("used up (0 in your drawer)");
    // Lengths compare as values ("10" and "10 mm").
    expect(evaluateMasks(screw("M3", "10 mm"), [drawer]).masked).toBe(false);
  });
  it("by MPN with a wildcard, and the drawer first when binding", () => {
    const d = parseMask({ ...drawer, items: [{ match: { mpn: "RC0603FR-07*" }, count: 30 }] });
    const yageo = { ...extended, mpn: "RC0603FR-0710KL" };
    const v = evaluateMasks(pointWith([basic, yageo]), [d]);
    expect(v.best?.mpn).toBe("RC0603FR-0710KL");
    expect(v.counts[0]!.text).toBe("30 in drawer");
  });
});

describe("availability masks", () => {
  it("reads stock with its date; nothing known is 'not stocked at LCSC'", () => {
    const m = B["lcsc-stock"]!;
    expect(evaluateMasks(pointWith([basic]), [m]).masked).toBe(false);
    const none = jlcCandidate({ c: "C2", lib: "extended", mpn: "X", desc: "10kΩ 0603 resistor", stock: 0 }, ASOF);
    expect(evaluateMasks(pointWith([none]), [m]).hits[0]!.reason).toBe("0 in stock (list from 2026-11-20)");
    const unknown: MaskCandidate = { source: "template", mpn: "RC0402JR-07100KL", maker: "YAGEO" };
    expect(evaluateMasks(pointWith([unknown]), [m]).hits[0]!.reason).toBe("not stocked at LCSC (nothing on this computer says so)");
    const cached: MaskCandidate = { ...unknown, offers: [{ distributor: "Digi-Key", stock: 900, at: "2026-11-25T00:00:00Z" }, { distributor: "LCSC", stock: 0, at: "2026-11-25T00:00:00Z" }] };
    expect(evaluateMasks(pointWith([cached]), [m]).hits[0]!.reason).toBe("0 in stock (LCSC from 2026-11-25)");
  });
  it("several masks at once: the nearest candidate's reasons, one per mask", () => {
    const zero = jlcCandidate({ c: "C3", lib: "extended", mpn: "Y", desc: "10kΩ 0603 resistor", stock: 0 }, ASOF);
    const v = evaluateMasks(pointWith([zero]), [B["jlc-basic"]!, B["lcsc-stock"]!]);
    expect(v.hits.map((h) => h.reason)).toEqual(["extended: setup fee", "0 in stock (list from 2026-11-20)"]);
  });
  it("no masks on: everything is clear", () => expect(evaluateMasks(pointWith([extended]), []).masked).toBe(false));
});

describe("files and choices", () => {
  it("v0, a hand-written drawer list, migrates to an inventory mask; newer versions are refused", () => {
    const { mask, from } = migrateMaskFile([{ mpn: "RC0603FR-0710KL", count: 100 }, { cell: "ISO4762", inputs: { size: "M3", length: "10" }, count: 50 }], "drawer");
    expect(from).toBe(0);
    expect(mask).toMatchObject({ schemaVersion: 1, id: "drawer", kind: "inventory", name: "In my drawer", place: "drawer" });
    expect(mask.items[1]).toEqual({ match: { cell: "ISO4762", inputs: { size: "M3", length: "10" } }, count: 50 });
    expect(migrateMaskFile({ ...B["jlc-basic"]!, builtin: undefined }, "jlc-basic").from).toBe(1);
    expect(() => migrateMaskFile({ schemaVersion: 9, id: "x" }, "x")).toThrow(/newer/);
    expect(() => parseMask({ schemaVersion: 1, id: "Bad Id", name: "x", kind: "policy" })).toThrow(/lower-case/);
  });
  it("the design's choice wins over the workspace's", () => {
    const ws = migrateMaskChoice({ schemaVersion: 1, on: ["jlc-basic", "drawer"] });
    const design = migrateMaskChoice({ schemaVersion: 1, on: ["lcsc-stock"], off: ["drawer"] });
    expect(masksOn(ws, design).sort()).toEqual(["jlc-basic", "lcsc-stock"]);
    expect(masksOn(ws, undefined).sort()).toEqual(["drawer", "jlc-basic"]);
    expect(migrateMaskChoice(["drawer"]).on).toEqual(["drawer"]);
  });
});

describe("a generic spec's fit to JLC list rows (FITTED)", () => {
  it("kind, value, package and tolerance", () => {
    const row = { c: "C25804", lib: "basic" as const, pkg: "0603", desc: "100mW Thick Film Resistors 75V ±1% ±100ppm/℃ 10kΩ 0603 Chip Resistor" };
    expect(jlcRowFits("resistor", { value: "10k", package: "0603" }, row)).toBe(true);
    expect(jlcRowFits("resistor", { value: "10000", package: "0603", tolerance: "1%" }, row)).toBe(true);
    expect(jlcRowFits("resistor", { value: "10k", package: "0603", tolerance: "0.1%" }, row)).toBe(false);
    expect(jlcRowFits("resistor", { value: "4k7", package: "0603" }, row)).toBe(false);
    expect(jlcRowFits("resistor", { value: "10k", package: "0402" }, row)).toBe(false);
    expect(jlcRowFits("capacitor", { value: "10k", package: "0603" }, row)).toBe(false);
    expect(jlcRowFits("capacitor", { value: "100n", package: "0402" }, { c: "C1525", pkg: "0402", desc: "50V 100nF X7R ±10% 0402 Multilayer Ceramic Capacitors MLCC" })).toBe(true);
  });
});

describe("release check", () => {
  it("masked parts are warnings with their reasons", () => {
    const r = releaseCheck(emptyProject("t"), undefined, [], undefined, [{ uuid: "u1", reference: "R1", what: "generic:R", hits: [], text: "R1 49.9k 0603 is on a masked point: extended: setup fee (JLC assembly · basic only)" }]);
    const w = r.warnings.find((x) => x.kind === "masked-part");
    expect(w).toMatchObject({ severity: "warning", where: ["R1"] });
    expect(r.blockers.some((x) => x.kind === "masked-part")).toBe(false);
  });
});
