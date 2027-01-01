/** A cell's table (Qixi Q0007, batch 27 e10): rows "full" and "low-cost" give two BOMs and two netlists. Through the command API. */
import { describe, expect, it } from "vitest";
import { bomRows } from "./bom.ts";
import { applyRow, cellTableText, checkCellTable, defaultRow, effectiveRow, parseCellTable, pickByRule, pickRow, removeRow, rowChoices, schematicRefs, setRow } from "./cell-table.ts";
import type { SimModelEntry } from "./sim-models.ts";
import { LIBRARY_MODEL_FIELD } from "./spice.ts";
import { computeNetlist } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import type { LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { ITEM_FIELD } from "./system.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-05T23:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
const pin = (number: string, x: number, y: number, angle: number) => ({ number, name: "~", type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
const two = (libId: string, ref: string): LibSymbol => ({
  libId, fields: { Reference: ref, Value: ref }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", 0, 3.81, 270), pin("2", 0, -3.81, 90)],
  graphics: [],
});
function board(): Project {
  const p = {
    schemaVersion: 31, name: "amp", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  const e = new Engine(p, host());
  const parts: [string, string, string, Record<string, string>][] = [
    ["Device:R", "R6", "10k", { Footprint: "R_0603" }],
    ["Device:R", "R7", "10k", { Footprint: "R_0603" }],
    ["Device:C", "C3", "10uF", { Footprint: "C_0805" }],
    ["Device:R", "A2", "slot", { [ITEM_FIELD]: "card-a" }],
    ["Amp:Opamp", "U1", "LM358", {}],
    ["Logic:Or", "U3", "MC14071B", {}],
  ];
  parts.forEach(([lib, ref, value, fields], i) => {
    const id = e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: two(lib, ref.replace(/\d+/, "")), at: { x: 20 + 20 * i, y: 50 }, rotation: 0, fields: { Reference: ref, Value: value, ...fields } } }).created[0]!;
    e.dispatch(ben, { type: "symbol.setField", args: { uuid: id, name: "Reference", value: ref } });
  });
  return e.state;
}

const TABLE = [
  `{"schemaVersion":1,"options":[{"id":"slot","title":"Card slot","part":"A2","choices":["card-a","card-b",null]}]}`,
  `{"row":"full","partNumber":"AMP-F","title":"Full"}`,
  `{"row":"low-cost","partNumber":"AMP-L","notFitted":["R7"],"changes":{"C3":{"fields":{"Value":"22uF"}}},"choices":{"slot":null},"leadTime":"4w"}`,
].join("\n");

describe("cell table (Q0007)", () => {
  it("reads and writes table.jsonl: header, rows in order, extra keys kept", () => {
    const t = parseCellTable(TABLE);
    expect(t.options).toEqual([{ id: "slot", title: "Card slot", part: "A2", choices: ["card-a", "card-b", null] }]);
    expect(t.rows.map((r) => r.row)).toEqual(["full", "low-cost"]);
    expect(t.rows[1]!.leadTime).toBe("4w");
    expect(parseCellTable(cellTableText(t))).toEqual(t);
    expect(pickRow(t)!.row).toBe("full");
    expect(() => pickRow(t, "nope")).toThrow(/configs: full, low-cost/);
    expect(rowChoices(t, t.rows[0]!).get("slot")).toBe("card-a");
    expect(rowChoices(t, t.rows[1]!).get("slot")).toBeNull();
    const t2 = setRow(t, { row: "full", partNumber: "AMP-F2" });
    expect(t2.rows.map((r) => [r.row, r.partNumber])).toEqual([["full", "AMP-F2"], ["low-cost", "AMP-L"]]);
    expect(removeRow(t2, "full").rows.map((r) => r.row)).toEqual(["low-cost"]);
    expect(() => parseCellTable("{oops")).toThrow(/line 1/);
    expect(() => parseCellTable(`{"schemaVersion":9}`)).toThrow(/newer Qixi \(format 9;/);
  });

  it("a board with rows full and low-cost gives two BOMs and two netlists", () => {
    const p = board();
    const t = parseCellTable(TABLE);
    const full = applyRow(p, t, "full").project;
    const low = applyRow(p, t, "low-cost");
    expect(low.applied).toEqual(expect.arrayContaining(["R7 not fitted", "C3 Value 22uF", "A2 (slot) empty"]));
    const bom = (q: Project) => bomRows(q, { excludeDnp: true }).map((r) => `${r.refs.join(",")}=${r.value}`).filter((x) => !x.startsWith("U"));
    expect(bom(full)).toEqual(["A2=card-a", "C3=10uF", "R6,R7=10k"]);
    expect(bom(low.project)).toEqual(["C3=22uF", "R6=10k"]);
    // Kept (the layout, the KiCad export): R7 is DNP.
    expect(low.project.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === "R7")!.dnp).toBe(true);
    // The netlist and the simulation: R7 is out.
    const refs = (q: Project) => [...new Set(computeNetlist(q).nets.flatMap((n) => n.nodes.map((x) => x.ref)))].sort();
    expect(refs(full)).toContain("R7");
    expect(refs(applyRow(p, t, "low-cost", { dropUnfitted: true }).project)).not.toContain("R7");
    // The source project is untouched.
    expect(p.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === "R7")!.dnp).toBe(false);
    // An option's choice goes into the block's cell field.
    const b = applyRow(p, setRow(t, { row: "B", choices: { slot: "card-b" } }), "B").project;
    expect(b.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === "A2")!.fields[ITEM_FIELD]).toBe("card-b");
  });

  it("no table: the project as it is", () => {
    const p = board();
    expect(applyRow(p, undefined).project).toBe(p);
  });

  it("checks: unknown parts, choices and duplicates", () => {
    const p = board();
    const t = parseCellTable(TABLE + `\n{"row":"bad","partNumber":"AMP-F","notFitted":["R99"],"choices":{"slot":"card-z","fan":"x"}}\n{"row":"full"}`);
    const f = checkCellTable(t, schematicRefs(p), new Set(["card-a", "card-b"]));
    const msgs = f.map((x) => x.message).join("\n");
    expect(msgs).toMatch(/part number AMP-F is also row "full"/);
    expect(msgs).toMatch(/no R99/);
    expect(msgs).toMatch(/card-z in "slot"/);
    expect(msgs).toMatch(/"fan", which isn't an option/);
    expect(msgs).toMatch(/row "full" is listed twice/);
    expect(checkCellTable(parseCellTable(TABLE), schematicRefs(p), new Set(["card-a", "card-b"]))).toEqual([]);
  });

  it("writes the config view (v2): limits for the options, per-part changes; reads both formats the same", () => {
    const t = parseCellTable(TABLE);
    const text = cellTableText(t);
    const lines = text.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0]).toEqual({ kind: "config", schemaVersion: 2, limits: { A2: { option: "slot", title: "Card slot", replace: ["card-a", "card-b", null] } } });
    expect(lines[2]).toEqual({ config: "low-cost", partNumber: "AMP-L", parts: { A2: { replace: null }, R7: { fitted: false }, C3: { fields: { Value: "22uF" } } }, leadTime: "4w" });
    expect(parseCellTable(text)).toEqual(parseCellTable(TABLE));
    // A replacement by a cell for a part with no limit, the part's own config and its model stay per part.
    const t2 = setRow(t, { row: "x", changes: { B1: { config: "short", replace: "bracket-b" }, U1: { uses: "functional" } } });
    expect(parseCellTable(cellTableText(t2)).rows[2]).toEqual({ row: "x", changes: { B1: { config: "short", replace: "bracket-b" }, U1: { uses: "functional" } } });
  });

  it("a config based on another keeps only its differences and follows its base (Q0021)", () => {
    const text = [
      `{"kind":"config","schemaVersion":2,"default":"WS-B"}`,
      `{"config":"WS-A","partNumber":"WS-A-001","parts":{"C3":{"fields":{"Value":"10uF"}}},"models":{"rule":["electrical"]}}`,
      `{"config":"low-cost","basedOn":"WS-A","partNumber":"WS-L","parts":{"R7":{"fitted":false},"R6":{"fields":{"Value":"4k7"}}}}`,
      `{"config":"lower","basedOn":"low-cost","parts":{"R7":{"fitted":true}}}`,
      `{"config":"WS-B","kind":"simulation"}`,
    ].join("\n");
    let t = parseCellTable(text);
    expect(defaultRow(t)).toBe("WS-B");
    expect(pickRow(t)!.row).toBe("WS-B");
    const low = pickRow(t, "low-cost")!;
    expect(low.notFitted).toEqual(["R7"]);
    expect(low.changes).toEqual({ C3: { fields: { Value: "10uF" } }, R6: { fields: { Value: "4k7" } } });
    expect(low.models).toEqual({ rule: ["electrical"] });
    expect(low.partNumber).toBe("WS-L");
    // Fitted again in "lower"; its part number isn't inherited.
    expect(effectiveRow(t, "lower").notFitted).toBeUndefined();
    expect(effectiveRow(t, "lower").partNumber).toBeUndefined();
    // A change made to the base reaches the configs based on it.
    t = setRow(t, { ...t.rows[0]!, changes: { C3: { fields: { Value: "47uF" } } } });
    expect(pickRow(t, "low-cost")!.changes!.C3).toEqual({ fields: { Value: "47uF" } });
    expect(pickRow(t, "lower")!.changes!.C3).toEqual({ fields: { Value: "47uF" } });
    const p = board();
    const bom = (row: string) => bomRows(applyRow(p, t, row).project, { excludeDnp: true }).map((r) => `${r.refs.join(",")}=${r.value}`);
    expect(bom("low-cost")).toEqual(expect.arrayContaining(["C3=47uF", "R6=4k7"]));
    expect(bom("low-cost").join(" ")).not.toMatch(/R7/);
    expect(bom("lower").join(" ")).toMatch(/R7=10k/);
    // A base can't go while a config is based on it.
    expect(() => removeRow(t, "WS-A")).toThrow(/low-cost is based on "WS-A"/);
    expect(removeRow(t, "WS-B").default).toBeUndefined();
  });

  it("checks bases, kinds and the default", () => {
    const p = board();
    const t = parseCellTable([
      `{"kind":"config","schemaVersion":2,"default":"nope"}`,
      `{"config":"a","basedOn":"b"}`,
      `{"config":"b","basedOn":"a"}`,
      `{"config":"c","basedOn":"zz"}`,
      `{"config":"d","basedOn":"d"}`,
      `{"config":"e","kind":"sold"}`,
      `{"config":"f","kind":"simulation","partNumber":"F-1"}`,
      `{"config":"As drawn"}`,
    ].join("\n"));
    const msgs = checkCellTable(t, schematicRefs(p)).map((x) => `${x.level} ${x.message}`).join("\n");
    expect(msgs).toMatch(/error the default config "nope"/);
    expect(msgs).toMatch(/error config "a"'s bases go round in a loop/);
    expect(msgs).toMatch(/error config "c" is based on "zz", which isn't a config/);
    expect(msgs).toMatch(/error config "d" is based on itself/);
    expect(msgs).toMatch(/error config "e" has kind "sold"/);
    expect(msgs).toMatch(/warning config "f" is Simulation only but has a part number F-1/);
    expect(msgs).toMatch(/"As drawn" is the cell itself/);
    // A loop never hangs the reader.
    expect(pickRow(t, "a")!.row).toBe("a");
  });

  it("the models rule picks each part's entry; a part's own `uses` wins; a missing level falls back (Q0021)", () => {
    const entry = (id: string, mpn: string, level: string, extra: Record<string, unknown> = {}) => ({ text: "", doc: { id, entry: id.split("/")[1], cell: id.split("/")[0], kind: "sim-model", level, part: { mpn, aliases: [] }, form: "subckt", file: "m.lib", name: "M", ports: [], pins: {}, checks: [], numbers: [], default: false, method: "test", ...extra } }) as unknown as Pick<SimModelEntry, "doc" | "text">;
    const models = [entry("lm358/fn", "LM358", "functional"), entry("lm358/el", "LM358", "electrical", { sims: ["ltspice"] }), entry("lm358/el2", "LM358", "electrical", { default: true }), entry("mc14071b/fn", "MC14071B", "functional")];
    const p = board();
    const t = parseCellTable([
      `{"kind":"config","schemaVersion":2}`,
      `{"config":"post-layout","kind":"simulation","models":{"rule":["schematic","electrical","functional"],"mustRunIn":"ngspice"},"parts":{"R7":{"fitted":false}}}`,
      `{"config":"fn","basedOn":"post-layout","parts":{"U1":{"uses":"functional"}}}`,
    ].join("\n"));
    const r = applyRow(p, t, "post-layout", { dropUnfitted: true, models });
    const field = (q: Project, ref: string) => q.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === ref)!.fields[LIBRARY_MODEL_FIELD];
    // U1: the electrical entry that runs in ngspice (el runs only in LTspice), the default first.
    expect(field(r.project, "U1")).toBe("lm358/el2");
    expect(r.uses).toEqual(expect.arrayContaining([{ ref: "U1", entry: "lm358/el2", level: "electrical", via: "electrical" }, { ref: "U3", entry: "mc14071b/fn", level: "functional", via: "functional" }]));
    expect(r.applied).toEqual(expect.arrayContaining(["U3 uses functional (no schematic or electrical entry)"]));
    // R6 has no model entries: not listed, no field.
    expect(r.uses.some((u) => u.ref === "R6")).toBe(false);
    expect(field(r.project, "R6")).toBeUndefined();
    expect(applyRow(p, t, "fn", { models }).project.sheets[SHEET]!.symbols.find((s) => s.fields.Reference === "U1")!.fields[LIBRARY_MODEL_FIELD]).toBe("lm358/fn");
    // Nothing the rule allows: the part keeps its default, with a warning.
    const only = applyRow(p, setRow(t, { row: "vi", models: { rule: ["verilog-a-only"] } }), "vi", { models });
    expect(only.uses).toEqual(expect.arrayContaining([{ ref: "U1", fallback: "no verilog-a-only entry" }]));
    expect(only.warnings.join(" ")).toMatch(/U1: no verilog-a-only entry; it uses its default model/);
    // Without the entries (the BOM, the layout), models are left as drawn.
    expect(field(applyRow(p, t, "post-layout").project, "U1")).toBeUndefined();
    expect(pickByRule(models.slice(0, 1), ["electrical", "functional"]).via).toBe("functional");
    // A config with no rule and one part's own `uses` (review of g10): only that part is picked; the others,
    // with entries of their own (U3), are left alone, with no "no  entry" fallback or warning.
    const own = applyRow(p, setRow(t, { row: "own", changes: { U1: { uses: "functional" } } }), "own", { models });
    expect(own.uses).toEqual([{ ref: "U1", entry: "lm358/fn", level: "functional", via: "functional" }]);
    expect(own.warnings).toEqual(["U1: its functional entry lm358/fn hasn't passed its checks"]); // its own, not a fallback
    expect(field(own.project, "U3")).toBeUndefined();
  });

  it("a config based on a Simulation only one keeps kind build when written (review of g10)", () => {
    const t = parseCellTable([`{"kind":"config","schemaVersion":2}`, `{"config":"sim","kind":"simulation"}`, `{"config":"b","basedOn":"sim","kind":"build"}`, `{"config":"c","kind":"build"}`].join("\n"));
    const again = parseCellTable(cellTableText(t));
    expect(effectiveRow(again, "b").kind).toBe("build");
    expect(pickRow(again, "sim")!.kind).toBe("simulation");
    // Over a Build base (or none), build is still the default and left out.
    expect(cellTableText(t)).toContain(`{"config":"c"}`);
  });
});

it("a config file of a newer Qixi is refused in plain words", () => {
  expect(() => parseCellTable('{"kind":"config","schemaVersion":99}\n{"config":"v"}\n', "config.jsonl")).toThrow(/^config\.jsonl was written by a newer Qixi \(format 99; this one reads up to \d+\): update this one$/);
});
