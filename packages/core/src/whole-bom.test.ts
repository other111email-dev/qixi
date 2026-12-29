/** The whole BOM's walk and adding up (Qixi Q0115) on small made-up cells: what can't be worked out is said, never guessed. The hand-worked rover is packages/server/src/whole-bom.test.ts. */
import { expect, it } from "vitest";
import { buyCsv, buyList, type BuyPlan, changePlan, emptyPlan, makerOf, parsePlan, planText, stillToGet } from "./buy-list.ts";
import { type AddedLine, changeBomLines } from "./bom-lines.ts";
import { type CellRowsTable, cellTableText, checkCellTable, emptyTable, keepGivenFor, parseCellTable, removeRow, setRow } from "./cell-table.ts";
import type { Project } from "./model.ts";
import { type BomCell, childRows, differsInside, findInBom, topRow, wholeBom } from "./whole-bom.ts";

const asm = (id: string, instances: [name: string, cell: string][], more: Partial<BomCell> = {}): BomCell => ({ id, title: id, instances: instances.map(([name, cell], i) => ({ id: `i${i}`, name, cell })), ...more });
const bought = (id: string, maker: string, mpn: string, more: Partial<BomCell> = {}): BomCell => ({ id, title: id, sourcing: { approved: [{ maker, mpn }] }, ...more });
const configs = (rows: CellRowsTable["rows"], def?: string): CellRowsTable => ({ ...emptyTable(), rows, ...(def ? { default: def } : {}) });
const from = (...cells: BomCell[]) => { const m = new Map(cells.map((c) => [c.id, c])); return (ref: string) => m.get(ref); };
const one = { "As drawn": 1 };

it("a loop is said where it closes, and the rest is still counted", () => {
  const w = wholeBom("a", from(asm("a", [["B", "b"], ["Nut", "nut"]]), asm("b", [["A again", "a"], ["Nut", "nut"]]), { id: "nut", title: "nut" }));
  const l = buyList(w, { boards: {} }, one);
  expect(l.lines).toMatchObject([{ part: "cell:nut", need: 2, unsure: [] }]);
  expect(l).toMatchObject({ complete: false, missing: ["A again in b: It goes round in a loop: a → b → a. It isn't counted."] });
  expect(childRows(w, childRows(w, topRow(w, ["As drawn"]).cells)[0]!.cells).map((r) => r.cells[0]!.unsure)).toContain("It goes round in a loop: a → b → a");
});

it("a cell with variants: the parent's, else the written default, else it is said", () => {
  const unit = (def?: string) => asm("unit", [["P", "p"]], { configs: configs([{ row: "x" }, { row: "y", notFitted: ["P"] }], def) });
  const p = { id: "p", title: "p" };
  const need = (c: BomCell, top = asm("top", [["U", "unit"]])) => { const w = wholeBom("top", from(top, c, p)); return { p: buyList(w, { boards: {} }, w.variants[0]!.name === "v" ? { v: 1 } : one).lines.find((l) => l.part === "cell:p")?.need, problem: Object.values(w.parts).find((x) => x.problem)?.problem }; };
  expect(need(unit("x"))).toEqual({ p: 1, problem: undefined });
  expect(need(unit())).toEqual({ p: undefined, problem: "No variant is chosen for unit: x, y" });
  const chooses = (config: string) => asm("top", [["U", "unit"]], { configs: configs([{ row: "v", changes: { U: { config } } }]) });
  expect(need(unit("x"), chooses("y"))).toEqual({ p: undefined, problem: undefined });
  expect(need(unit("x"), chooses("z"))).toEqual({ p: undefined, problem: "unit has no variant called z" });
});

it("one maker's number is one part, whoever leaves the maker out; two makers for it stay apart and are said", () => {
  const w = wholeBom("a", from(asm("a", [["1", "x"], ["2", "y"]]), bought("x", "Maker A", "N-1"), bought("y", "", "N-1")));
  expect(buyList(w, { boards: {} }, one).lines.map((l) => [l.part, l.need])).toEqual([["mpn:N-1", 2]]);
  expect(w.parts["mpn:N-1"]!.approved[0]!.maker).toBe("Maker A");
  expect(w.alike).toEqual([]);
  const v = wholeBom("a", from(asm("a", [["1", "x"], ["2", "y"], ["3", "z"]]), bought("x", "Maker A", "N-1"), bought("y", "Maker B", "N-1"), bought("z", "Maker A", "n1")));
  expect(buyList(v, { boards: {} }, one).lines).toHaveLength(3);
  expect(v.alike.map((a) => a.why)).toEqual(["N-1 and n1 look like one number"]);
  expect(buyList(v, { boards: {} }, one).said[0]).toMatch(/check whether they are one part/);
});

it("a library part is bought, whatever is modelled in it; a part with shapes of its own is to make", () => {
  const w = wholeBom("a", from(asm("a", [["L", "lib"], ["M", "own"]]), asm("lib", [["Inside", "own"]], { library: true }), { id: "own", title: "own", modelled: true, how: "3D print" }));
  expect(buyList(w, { boards: {} }, one).lines.map((l) => [w.parts[l.part]!.name, w.parts[l.part]!.kind, w.parts[l.part]!.how, l.need])).toEqual([["lib", "part", undefined, 1], ["own", "make", "3D print", 1]]);
});

it("differences at any depth, and the search", () => {
  const w = wholeBom("a", from(asm("a", [["U", "u"], ["Q", "q"]], { configs: configs([{ row: "1", changes: { U: { config: "s" } } }, { row: "2", changes: { U: { config: "l" } } }]) }), asm("u", [["M", "m"]], { configs: configs([{ row: "s" }, { row: "l", changes: { M: { replace: "n" } } }]) }), bought("m", "Maker M", "M-1"), bought("n", "Maker M", "N-1"), { id: "q", title: "q" }));
  const top = topRow(w, ["1", "2"]), [q, u] = childRows(w, top.cells);
  expect(differsInside(w, top.cells)).toBe(true);
  expect([q!.differs, differsInside(w, q!.cells), u!.differs, differsInside(w, u!.cells)]).toEqual([false, false, true, true]);
  const f = findInBom(w, "n-1")!;
  expect([f.hit("mpn:N-1"), f.hit("mpn:M-1"), f.inside(top.cells[0]!.part), f.inside(top.cells[1]!.part)]).toEqual([true, false, false, true]);
  expect(findInBom(w, " ")).toBeUndefined();
});

it("the buying file: read, written and changed", () => {
  let p = changePlan(emptyPlan(), { have: { b: 2, a: 1 }, maker: { a: "any", b: { maker: "M", mpn: "1" } } });
  expect(parsePlan(planText(p))).toEqual(p);
  expect(Object.keys(JSON.parse(planText(p)).have)).toEqual(["a", "b"]);
  p = changePlan(p, { have: { a: null, b: 0 }, ordered: { b: 3 } });
  expect([p.have, stillToGet({ part: "b", need: 5 }, p), stillToGet({ part: "b", need: 2 }, p)]).toEqual([{}, 2, 0]);
  expect(makerOf({ id: "a", kind: "part", name: "", approved: [{ maker: "X", mpn: "2" }] }, p)).toBeUndefined();
  expect(() => changePlan(p, { have: { a: 1.5 } })).toThrow(/whole number/);
  expect(() => parsePlan("[]")).toThrow(/isn't a buying file/);
  // What isn't understood would be gone at the next change.
  expect(() => parsePlan('{"schemaVersion":1,"note":"x"}')).toThrow(/"note" that isn't understood/);
  expect(() => parsePlan('{"schemaVersion":1,"have":{"b":"7"}}')).toThrow(/have of b must be/);
});

// ---------- where variants meet, or a drawing and an assembly (the second reading of batch 54) ----------
let uuid = 0;
const sym = (reference: string | null, fields: Record<string, string> = {}, more: { lib?: string; dnp?: boolean; inBom?: boolean; unit?: number; uuid?: string } = {}) => ({ uuid: more.uuid ?? `s${++uuid}`, libId: more.lib ?? "Device:R", at: { x: 0, y: 0 }, angle: 0, unit: more.unit ?? 1, inBom: more.inBom ?? true, onBoard: true, dnp: more.dnp ?? false, fields: { Value: "", ...fields }, pins: {}, annotations: reference === null ? [] : [{ path: "/root", reference, unit: 1 }] });
const drawing = (symbols: unknown[], bindings = {}) => ({ name: "p", rootFile: "r", libraries: { bindings }, sheets: { r: { uuid: "root", file: "r", symbols, sheets: [], libSymbols: {}, wires: [], labels: [], junctions: [] } } }) as unknown as Project;
const drawn = (id: string, symbols: unknown[], more: Partial<BomCell> = {}): BomCell => ({ id, title: id, drawing: drawing(symbols), ...more });
/** What to buy for one of each of `build`: by the first number, else the value or the name. */
const list = (cells: BomCell[], build: string[] = ["As drawn"], plan: Partial<BuyPlan> = {}) => {
  const w = wholeBom(cells[0]!.id, from(...cells)), l = buyList(w, { ...emptyPlan(), ...plan }, Object.fromEntries(build.map((v) => [v, 1])));
  const need = Object.fromEntries(l.lines.filter((x) => x.need).map((x) => { const p = w.parts[x.part]!; return [`${x.part.startsWith("bare:") ? "bare " : ""}${p.approved[0]?.mpn ?? (p.value || p.name)}`, x.need]; }));
  return { w, l, need, missing: l.missing.join("\n"), notes: Object.values(w.nodes).flatMap((n) => n.notes ?? []).join("\n") };
};
const servo = { lib: "Motor:Servo" }, v = ["v"];

it("another part in its place is bought under its own number, however it was replaced", () => {
  expect(list([drawn("t", [sym("M1", { Value: "FS90", MPN: "FS90" }, servo)], { configs: configs([{ row: "v", changes: { M1: { replace: "big" } } }]) }), bought("big", "M", "MG996R")], v).need).toEqual({ MG996R: 1 });
  const slot = { ...configs([{ row: "v", choices: { s: "card-b" } }]), options: [{ id: "s", part: "A1", choices: ["card-a", "card-b"] }] };
  expect(list([drawn("t", [sym("A1", { Value: "X", MPN: "CARD-A", Zhinu_Item: "card-a" }, { lib: "x:Y" })], { configs: slot }), bought("card-a", "M", "CARD-A"), bought("card-b", "M", "CARD-B")], v).need).toEqual({ "CARD-B": 1 });
  // By a board: the board and its parts.
  expect(list([drawn("t", [sym("A1", { Value: "mod", MPN: "MOD-1" }, { lib: "x:Y" })], { configs: configs([{ row: "v", changes: { A1: { replace: "b" } } }]) }), drawn("b", [sym("R1", { Value: "1k" })], { board: true })], v, { boards: { b: "bare" } }).need).toEqual({ "bare b": 1, "1k": 1 });
});

it("another value under the drawn number isn't added to it, and is said", () => {
  const R = { Value: "10k", MPN: "RC-10K", Footprint: "R0603" };
  const r = list([drawn("t", [sym("R1", R), sym("R2", R)], { configs: configs([{ row: "v", changes: { R1: { fields: { Value: "22k" } } } }]) })], v);
  expect(r.need).toEqual({ "RC-10K": 1, "22k": 1 });
  expect(r.l.said.join("\n")).toMatch(/R1 in v: Value 10k → 22k, but still ordered as MPN RC-10K/);
  // Drawn that way: one part, and said.
  expect(list([drawn("t", [sym("R1", R), sym("R2", { ...R, Value: "22k" })])]).l.said.join()).toMatch(/RC-10K is the number of 10k and of 22k/);
});

it("a doubtful number of the config it is based on isn't counted either; a sure one beside a doubtful shop number is", () => {
  const R = { Value: "10k", MPN: "RC-10K" }, base = { row: "b", changes: { R1: { fields: { Value: "22k", MPN: "RC-22K" } } } };
  const r = list([drawn("t", [sym("R1", R)], { configs: configs([base, { row: "v", basedOn: "b", changes: { R1: { fields: { Value: "47k" } } } }]) })], v);
  expect(r.need).toEqual({ "47k": 1 });
  expect(r.l.said.join("\n")).toMatch(/R1 in v: Value 22k → 47k, but still ordered as MPN RC-22K, the number of config b/);
  expect(list([drawn("t", [sym("R1", { Value: "10k", LCSC: "C1" })], { configs: configs([{ row: "v", changes: { R1: { fields: { MPN: "RC-22K" } } } }]) })], v).need).toEqual({ "RC-22K": 1 });
  // Only another shop's number: whether it is the same part isn't known, so it isn't counted as the drawn number, and said.
  const shop = list([drawn("t", [sym("R1", R), sym("R2", R)], { configs: configs([{ row: "v", changes: { R1: { fields: { "Digi-Key_PN": "DK-22" } } } }]) })], v);
  expect(shop.need).toEqual({ "10k": 1, "RC-10K": 1 });
  expect(Object.values(shop.w.nodes).flatMap((n) => n.notes ?? []).join()).toContain("R1 in v: Digi-Key_PN DK-22 is the config's own, but MPN RC-10K is still the drawn part's number");
  // A servo from a library in a resistor's place isn't another 10k resistor.
  const servoPart = list([drawn("t", [sym("R1", { Value: "10k" }), sym("R2", { Value: "10k" })], { configs: configs([{ row: "v", changes: { R1: { part: { library: "motors", cell: "servo", parameters: {} } } } }]) })], v);
  expect(servoPart.need).toEqual({ "10k": 1, servo: 1 });
});

it("a number that stayed when the value was changed later isn't counted, and an older file's is said", () => {
  const symbols = [sym("R1", { Value: "10k" })], p = drawing(symbols), old = configs([{ row: "v", changes: { R1: { fields: { Value: "22k", MPN: "RC-22K" } } } }]);
  const cell = (t: CellRowsTable) => list([{ id: "t", title: "t", drawing: p, configs: t }], v), first = keepGivenFor(p, undefined, old, "v");
  expect(cell(first)).toMatchObject({ need: { "RC-22K": 1 }, notes: "" });
  const later = cell(keepGivenFor(p, first, setRow(first, { row: "v", changes: { R1: { fields: { Value: "47k", MPN: "RC-22K" } } } }), "v"));
  expect(later.need).toEqual({ "47k": 1 });
  expect(later.l.said.join()).toMatch(/R1 in v: Value 22k → 47k, but still ordered as MPN RC-22K/);
  const older = cell(old);
  expect(older.need).toEqual({ "RC-22K": 1 });
  expect(older.l.said.join()).toMatch(/In v, R1: the config doesn't say which part its number was given for/);
});

it("the library part a drawing links is the drawn part: another value or part in a config isn't bought as it", () => {
  const link = { library: "l", cell: "r10k", parameters: {} };
  const of = (change: object, fields: Record<string, string> = { Value: "10k" }) => {
    const p = drawing([sym("R1", fields, { uuid: "linked" })], { linked: link });
    const bound: BomCell["bound"] = (q, id) => { const b = q.libraries?.bindings?.[id]; return b && { id: b.cell, approved: [{ maker: "Y", mpn: `N-${b.cell}` }] }; };
    return list([{ id: "t", title: "t", drawing: p, bound, configs: configs([{ row: "v", changes: { R1: change } }]) }, bought("r10k", "Y", "N-r10k"), bought("big", "B", "BIG-1")], v);
  };
  const r = of({ fields: { Value: "22k" } });
  expect(r.need).toEqual({ "22k": 1 });
  expect(r.l.said.join("\n")).toMatch(/R1 in v: Value 10k → 22k, but the library part it links is still the drawn one/);
  expect(of({ fields: { Value: "22k", MPN: "RC-22K" } }).need).toEqual({ "RC-22K": 1 });
  expect(of({ replace: "big" }).need).toEqual({ "BIG-1": 1 });
  expect(of({ part: { ...link, cell: "r22k" } }).need).toEqual({ "N-r22k": 1 });
  // Written another way, or something that isn't about the part: still the linked one.
  for (const f of [{ Value: "10K" }, { Note: "x" }]) expect(of({ fields: f })).toMatchObject({ need: { "N-r10k": 1 }, missing: "" });
});

it("another voltage or tolerance is another part: not added up, not bought under the old number, and an agent's check is said", () => {
  const C = { Value: "22uF", Voltage: "10V" }, cap = (n: string, f: Record<string, string>) => sym(n, f, { lib: "Device:C" });
  expect(list([drawn("t", [cap("C1", C), cap("C2", { Value: "22uF", "Voltage Rating": "10 V" }), cap("C3", { ...C, Voltage: "50V" }), cap("C4", { Value: "22uF" })])]).need).toEqual({ "22uF 10V": 2, "22uF 50V": 1, "22uF": 1 });
  const N = { ...C, MPN: "CAP-10V" }, p = drawing([cap("C1", N), cap("C2", N)]), row = { row: "v", changes: { C1: { fields: { Voltage: "50V" } } } };
  const cell = (t: CellRowsTable) => list([{ id: "t", title: "t", drawing: p, configs: t }], v), t = keepGivenFor(p, undefined, configs([row]), "v"), r = cell(t);
  expect(r.need).toEqual({ "CAP-10V": 1, "22uF 50V": 1 });
  expect(r.l.said.join("\n")).toMatch(/C1 in v: Voltage 10V → 50V, but still ordered as MPN CAP-10V/);
  const checked = (kind: "agent" | "person") => cell(keepGivenFor(p, t, t, "v", { checked: { refs: ["C1"], by: "some-model", kind, at: "2026-12-27T21:00:00Z" } }));
  expect(checked("agent").need).toEqual({ "CAP-10V": 2 });
  expect(checked("agent").l.said.join("\n")).toMatch(/In v, C1: its number was checked by an agent \(some-model\), and no person has checked it yet/);
  expect(checked("person").notes).toBe("");
  // One number drawn for two voltages is one part, and said.
  expect(list([drawn("t", [cap("C1", N), cap("C2", { ...N, Voltage: "50V" })])]).l.said.join()).toMatch(/CAP-10V is the number of 10V and of 50V/);
});

it("a linked cell's own number isn't bought for another voltage or value", () => {
  const amp = bought("amp", "M", "AMP-1"), u = (link: object) => drawing([sym("U1", { Value: "amp", ...link }, { lib: "x:amp" })]);
  for (const link of [{ Zhinu_Item: "amp", MPN: "AMP-1" }, { Zhinu_Item: "amp" }, { Design: "amp" }]) {
    const of = (fields: Record<string, string>) => { const p = u(link); return list([{ id: "t", title: "t", drawing: p, configs: keepGivenFor(p, undefined, configs([{ row: "v", changes: { U1: { fields } } }]), "v") }, amp], v); };
    const volts = of({ Voltage: "50V" }), other = of({ Value: "other" });
    expect([volts.need, other.need]).toEqual([{ "amp 50V": 1 }, { other: 1 }]);
    for (const r of [volts, other]) expect([r.l.said.join(), r.l.lines[0]!.check.join(), buyCsv(r.w, emptyPlan(), r.l).split("\r\n")[1]]).toEqual([1, 2, 3].map(() => expect.stringContaining("Counted by its value, without that")));
    expect(of({ Note: "x" })).toMatchObject({ need: { "AMP-1": 1 }, notes: "" });
    expect(of({ Voltage: "50V", MPN: "AMP-50" }).need).toEqual({ "AMP-50": 1 });
  }
  // Another cell first, and then another voltage: that cell's number isn't its either.
  const p = u({ Zhinu_Item: "amp" }), t = configs([{ row: "b", changes: { U1: { replace: "amp2" } } }, { row: "v", basedOn: "b", changes: { U1: { fields: { Voltage: "50V" } } } }]);
  expect(list([{ id: "t", title: "t", drawing: p, configs: t }, amp, bought("amp2", "M", "AMP-2")], v).need).toEqual({ "amp2 50V": 1 });
});

it("a cell that only a Design field names is opened, as configs and the layout do", () => {
  const amp = drawn("amp", [sym("R1", { Value: "1k", MPN: "K1" }), sym("R2", { Value: "1k", MPN: "K1" })]);
  const of = (fields: Record<string, string>, ...cells: BomCell[]) => list([drawn("t", [sym("U1", fields, { lib: "x:amp" })]), ...cells], ["As drawn"]).need;
  expect(of({ Value: "amp", Design: "amp" }, amp)).toEqual({ K1: 2 });
  // By its name, as the layout takes it; two of that name can't be told apart.
  const byName = (named: string | { why: string }) => { const w = wholeBom("t", Object.assign(from(drawn("t", [sym("U1", { Value: "x", Design: "My amp" }, { lib: "x:amp" })]), amp), { named: () => named })); return buyList(w, { boards: {} }, one); };
  expect(byName("amp").lines).toMatchObject([{ part: "mpn:K1", need: 2 }]);
  expect(byName({ why: "2 cells are named My amp" })).toMatchObject({ complete: false, missing: [expect.stringContaining("U1: 2 cells are named My amp")] });
  // One that names no cell here is a field like any other.
  expect(of({ Value: "amp", Design: "by Ann" }, amp)).toEqual({ amp: 1 });
});

it("what isn't known of one of two cells with one number is said, whichever comes first", () => {
  const m = (id: string, more: Partial<BomCell> = {}) => ({ ...bought(id, "M", "S-1"), ...more }), hand = { configs: { ...configs([]), lines: [{ id: "b", name: "Battery", qty: 2, kind: "buy" as const, by: "Ben", at: "2026-12-27T00:00:00Z" }] } };
  for (const more of [hand, { problems: ["It can't be read"] }]) {
    const [a, b] = [["m1", "m2"], ["m2", "m1"]].map((o) => list([asm("t", [["A", o[0]!], ["B", o[1]!]]), m("m1"), m("m2", more)]));
    expect([a!.l.complete, b!.l.complete]).toEqual([false, false]);
    expect([b!.missing, b!.w.parts]).toEqual([a!.missing, a!.w.parts]);
    expect(a!.need).toEqual({ "S-1": 2 });
  }
});

it("the copied list says on each line what is to be checked of it", () => {
  const csv = (r: ReturnType<typeof list>) => buyCsv(r.w, emptyPlan(), r.l).split("\r\n");
  const p = drawing([sym("R1", { Value: "10k", MPN: "RC-10K" })]), old = configs([{ row: "v", changes: { R1: { fields: { Value: "22k", MPN: "RC-22K" } } } }]);
  const r = list([{ id: "t", title: "t", drawing: p, configs: keepGivenFor(p, old, setRow(old, { row: "v", changes: { R1: { fields: { Value: "47k", MPN: "RC-22K" } } } }), "v") }], v);
  expect(csv(r)[1]).toMatch(/RC-22K,1,R1 in v: the config doesn't say which part its number was given for/);
  expect([r.l.complete, r.l.sure, csv(r)[2]]).toEqual([true, false, expect.stringMatching(/^"?TO CHECK: In v, R1/)]);
  expect(csv(list([drawn("t", [sym("R1", { Value: "22k", MPN: "X" }), sym("R2", { Value: "47k", MPN: "X" })])]))[1]).toContain("X is the number of 22k and of 47k");
  expect(csv(list([asm("t", [["B", "b"]]), drawn("b", [sym("R1", { Value: "1k", MPN: "K" })], { board: true })]))[1]).toContain("assembled or bare");
  expect(list([drawn("t", [sym("R1", { Value: "1k", MPN: "K" })])]).l.sure).toBe(true);
});

it("parts that only a shop's number tells apart aren't added up", () => {
  const r = list([drawn("t", [sym("R1", { Value: "22k", LCSC: "C22" }), sym("R2", { Value: "22k", LCSC: "C33" }), sym("R3", { Value: "22k", "LCSC Part #": "C22" })])]);
  expect(r.l.lines.map((l) => [r.w.parts[l.part]!.name.replace(/^.*(?=22k)/, ""), l.need])).toEqual([["22k, LCSC C22", 2], ["22k, LCSC C33", 1]]);
  expect(r.l.said.join()).toMatch(/LCSC C22 and .*LCSC C33: They|LCSC C33/);
});

it("who gave a number is kept: a doubtful one taken out and written again by an agent isn't sure", () => {
  const p = drawing([sym("R1", { Value: "10k" })]), at = "2026-12-27T00:00:00Z", agent = { given: { by: "some-model", kind: "agent" as const, at } }, person = { given: { by: "Ben", kind: "person" as const, at } };
  const write = (t: CellRowsTable, fields: Record<string, string>, by: object) => parseCellTable(cellTableText(keepGivenFor(p, t, setRow(t, { row: "v", changes: { R1: { fields } } }), "v", by)));
  let t = write(write(configs([]), { Value: "22k", MPN: "RC-22K" }, person), { Value: "47k", MPN: "RC-22K" }, agent);
  t = write(write(t, { Value: "47k" }, agent), { Value: "47k", MPN: "RC-22K" }, agent);
  const of = (x: CellRowsTable) => list([{ id: "t", title: "t", drawing: p, configs: x }], v);
  expect(of(t).l.lines[0]!.check.join()).toContain("its number was given by an agent (some-model), and no person has checked it yet");
  expect(JSON.parse(cellTableText(t).split("\n")[0]!).schemaVersion).toBe(4);
  expect(of(keepGivenFor(p, t, t, "v", { checked: { refs: ["R1"], ...person.given } })).l.sure).toBe(true);
  expect(of(write(configs([]), { Value: "47k", MPN: "RC-47K" }, person)).l.sure).toBe(true);
});

it("a Design field that leads to no cell is said where it was a link, and left alone where it means something else", () => {
  const of = (fields: Record<string, string>, lib = "Device:R") => { const r = list([drawn("t", [sym("U1", fields, { lib })])]); return { need: r.need, sure: r.l.sure, complete: r.l.complete, said: r.l.said.join(), csv: buyCsv(r.w, emptyPlan(), r.l) }; };
  for (const [fields, lib] of [[{ Value: "nowhere", Design: "nowhere" }], [{ Value: "x", Design: "nowhere" }, "Old_amp:Old_amp"], [{ Value: "x", Design: "my/nowhere" }]] as const) {
    const r = of(fields, lib);
    expect(r).toMatchObject({ need: { [fields.Value]: 1 }, sure: false, complete: true, said: expect.stringMatching(/U1: its Design field names (my\/)?nowhere, and no cell here is called that/) });
    expect(r.csv.split("\r\n")[1]).toContain("no cell here is called that");
    expect(r.csv).toContain("TO CHECK: U1: its Design field");
  }
  // The designer or the product, in somebody's KiCad drawing; and a part with a number, which is bought by it.
  for (const Design of ["Ann", "Rev B", "Amplifier 2"]) expect(of({ Value: "10k", Design })).toMatchObject({ sure: true, said: "" });
  expect(of({ Value: "nowhere", Design: "nowhere", MPN: "K1" })).toMatchObject({ need: { K1: 1 }, sure: true });
});

it("a linked cell whose number is dropped isn't said to have it", () => {
  const amp: BomCell = { ...drawn("amp", [sym("R1", { Value: "1k" })]), sourcing: { approved: [{ maker: "M", mpn: "AMP-1" }] } }, p = drawing([sym("U1", { Value: "amp", Zhinu_Item: "amp" }, { lib: "x:amp" })]);
  const r = list([{ id: "t", title: "t", drawing: p, configs: configs([{ row: "v", changes: { U1: { fields: { Voltage: "50V" } } } }]) }, amp], v), line = buyCsv(r.w, emptyPlan(), r.l).split("\r\n")[1];
  expect(r.need).toEqual({ "amp 50V": 1 });
  expect(line).toContain("U1 is one thing to buy, as amp is: what is in it isn't counted.");
  expect(line).not.toContain("has a number of its own");
  // One the config gives is its own.
  expect(list([{ id: "t", title: "t", drawing: p, configs: configs([{ row: "v", changes: { U1: { fields: { Voltage: "50V", MPN: "AMP-50" } } } }]) }, amp], v).notes).toContain("U1 has a number of its own (AMP-50), so it is bought whole");
});

it("a part met in the drawing and in an assembly stays an electric one, whichever comes first", () => {
  for (const o of [["board", "frame"], ["frame", "board"]]) {
    const { w, need } = list([asm("t", o.map((x): [string, string] => [x, x])), drawn("board", [sym("U1", { Value: "s", MPN: "S-1" })]), asm("frame", [["S", "s"]]), bought("s", "M", "S-1")]);
    expect([need, w.parts["mpn:S-1"]!.electric]).toEqual([{ "S-1": 2 }, true]);
  }
});

it("one servo in the drawing and the assembly: changed on one side only, it is said and not counted", () => {
  const t = (rows: CellRowsTable["rows"]) => [asm("t", [["Servo", "small"]], { drawing: drawing([sym("M1", { Zhinu_Item: "small" }, servo)]), ties: { M1: "i0" }, configs: configs(rows) }), bought("small", "M", "S-1"), bought("big", "M", "B-1")];
  for (const [row, why] of [
    [{ row: "v", changes: { Servo: { replace: "big" } } }, /drawing has it as drawn and the assembly has big there/], [{ row: "v", changes: { Servo: { replace: null } } }, /the assembly leaves it out/], [{ row: "v", notFitted: ["Servo"] }, /the assembly doesn't fit it/],
    [{ row: "v", changes: { M1: { replace: null } } }, /the drawing leaves it out/], [{ row: "v", changes: { M1: { replace: "big" } } }, /the drawing has big there/],
  ] as const) {
    const r = list(t([row as CellRowsTable["rows"][number]]), v);
    expect([r.need, r.l.complete]).toEqual([{}, false]);
    expect(r.missing).toMatch(why);
  }
  expect(list(t([{ row: "v", changes: { Servo: { replace: "big" }, M1: { replace: "big" } } }]), v)).toMatchObject({ need: { "B-1": 1 }, missing: "" });
});

it("two of one name are tied each to its own; two on one thing are said", () => {
  const two = (ties: Record<string, string>) => list([asm("t", [["Servo", "small"], ["Servo", "small"]], { drawing: drawing(["M1", "M2"].map((r) => sym(r, { Zhinu_Item: "small" }, servo))), ties }), bought("small", "M", "S-1")]);
  expect(two({ M1: "i0", M2: "i1" })).toMatchObject({ need: { "S-1": 2 }, missing: "" });
  expect(two({ M1: "i0", M2: "i0" }).missing).toMatch(/M1 and M2 are both Servo/);
});

it("the same number on both sides and nothing that ties them: asked, not guessed", () => {
  const r = list([asm("t", [["Servo", "small"]], { drawing: drawing([sym("M1", { Value: "FS90", MPN: "FS90" }, servo)]) }), bought("small", "M", "FS90")]);
  expect(r.need).toEqual({});
  expect(r.missing).toMatch(/M1 in t: Servo in the assembly has the same part number/);
});

it("what comes with a bought part isn't bought, also when it is drawn", () => {
  const r = list([{ ...asm("t", [["Solenoid", "sol"]], { drawing: drawing([sym("J1", { Zhinu_Item: "plug" }, { lib: "Connector:C" })]), ties: { J1: "p" } }), instances: [{ id: "i0", name: "Solenoid", cell: "sol" }, { id: "p", name: "Plug", cell: "plug", supplied: true }] }, bought("sol", "M", "SOL"), bought("plug", "M", "PHR-2")]);
  expect(r).toMatchObject({ need: { SOL: 1 }, missing: "" });
  expect(r.notes).toMatch(/J1 comes with a bought part/);
});

it("every symbol counts: without a designator, R?, and one designator twice; units of one part count once", () => {
  const r = list([drawn("t", [sym("R?", { Value: "1k" }), sym("R?", { Value: "1k" }), sym(null, { Value: "9k" }), sym("C1", { Value: "1u" }, { lib: "Device:C" }), sym("C1", { Value: "10u" }, { lib: "Device:C" }), sym("U1", { Value: "LM358" }, { lib: "A:LM358" }), sym("U1", { Value: "LM358" }, { lib: "A:LM358", unit: 2 })])]);
  expect(r.need).toEqual({ "1k": 2, "9k": 1, "1u": 1, "10u": 1, LM358: 1 });
  expect(r.notes).toMatch(/3 parts in t have no designator yet: each is counted once\.\nOne designator for several parts in t, each counted: C1 \(2 parts\)/);
});

it("a config's part in a sheet used twice counts for every copy, and is said", () => {
  const d = drawing([]), sheet = (id: string) => ({ uuid: id, file: "c", pins: [], fields: {} }), twice = (a: string, b: string) => [{ path: "/root/a", reference: a, unit: 1 }, { path: "/root/b", reference: b, unit: 1 }];
  Object.assign(d.sheets["r"]!, { sheets: [sheet("a"), sheet("b")] });
  Object.assign(d.sheets, { c: { ...d.sheets["r"], uuid: "cc", file: "c", sheets: [], symbols: [{ ...sym("A101", { Zhinu_Item: "u" }, { lib: "x:U" }), annotations: twice("A101", "A201") }] } });
  const cells = (changes: Record<string, { config: string }>) => [{ id: "t", title: "t", drawing: d, configs: configs([{ row: "v", changes }]) }, asm("u", [["P", "p"]], { configs: configs([{ row: "small" }, { row: "big", changes: { P: { replace: "q" } } }], "small") }), bought("p", "M", "P-1"), bought("q", "M", "Q-1")];
  const r = list(cells({ A101: { config: "big" } }), v);
  expect([r.need, r.missing]).toEqual([{ "Q-1": 2 }, ""]);
  expect(r.notes).toMatch(/A101\/A201: in a sheet used more than once; the config changes every copy/);
  expect(list(cells({ A101: { config: "big" }, A201: { config: "small" } }), v).missing).toMatch(/its change to A201 isn't/);
});

it("a variant that is for simulation only is never built as", () => {
  const u = (def?: string): BomCell => asm("u", [["P", "p"]], { configs: configs([{ row: "b" }, { row: "sim", kind: "simulation" }], def) });
  expect(list([asm("t", [["U", "u"]], { configs: configs([{ row: "v", changes: { U: { config: "sim" } } }]) }), u("b"), bought("p", "M", "P")], v).missing).toMatch(/sim of u is for simulation only/);
  expect(list([asm("t", [["U", "u"]]), u("sim"), bought("p", "M", "P")]).missing).toMatch(/No variant is chosen for u: b/);
});

it("variants of a part with nothing inside: none chosen, one that isn't there, the default's number, and a number that isn't the variant's", () => {
  const screw: BomCell = { id: "screw", title: "Screw", partNumber: "SCR", configs: configs([{ row: "steel", partNumber: "SCR-ST" }, { row: "brass", partNumber: "SCR-BR" }]) };
  const t = asm("t", [["S1", "screw"], ["S2", "screw"], ["S3", "screw"]], { configs: configs([{ row: "v", changes: { S1: { config: "steel" }, S2: { config: "nylon" } } }]) });
  expect(list([t, screw], v).missing).toMatch(/no variant called nylon[^]*No variant is chosen for Screw|No variant is chosen for Screw[^]*no variant called nylon/);
  const d = list([asm("t", [["S1", "screw"]]), { ...screw, configs: { ...screw.configs!, default: "brass" } }]);
  expect(Object.values(d.w.parts).map((p) => p.partNumber)).toContain("SCR-BR");
  const n = list([asm("t", [["S1", "s"], ["S2", "s"]], { configs: configs([{ row: "v", changes: { S1: { config: "brass" } } }]) }), bought("s", "M", "N-1", { configs: configs([{ row: "steel" }, { row: "brass" }], "steel") })], v);
  expect([n.l.lines.map((x) => x.need), n.missing]).toEqual([[1, 1], "brass of s is a variant without a maker's number of its own: N-1 is s's"]);
});

it("the cell's own shapes are made, beside what it holds", () => {
  expect(list([asm("t", [["Case", "case"]]), asm("case", [["Screw", "s"]], { modelled: true, how: "3D print" }), { id: "s", title: "s" }]).need).toEqual({ s: 1, "case: its own shapes": 1 });
});

it("what is loose in a block, and a board on it, don't come with the assembled board it is soldered to", () => {
  const cells = [asm("t", [["B", "b"]]), drawn("b", [sym("A1", { Zhinu_Item: "blk" }, { lib: "x:Y" })], { board: true }), asm("blk", [["Heatsink", "hs"]], { drawing: drawing([sym("Q1", { Value: "FET" }), sym("A9", { Zhinu_Item: "sub" }, { lib: "x:Y" })]) }), drawn("sub", [sym("R1", { Value: "5k" })], { board: true }), bought("hs", "M", "HS-1")];
  expect(list(cells).need).toEqual({ b: 1, sub: 1, "HS-1": 1 });
  expect(list(cells, undefined, { boards: { b: "bare", sub: "bare" } }).need).toEqual({ "bare b": 1, "bare sub": 1, "HS-1": 1, FET: 1, "5k": 1 });
});

it("parts without a value are told apart by their symbol; 10k, 10K and 10 kΩ are one", () => {
  expect(list([drawn("t", [sym("U1", {}, { lib: "MCU:STM32" }), sym("U2", { Value: "~" }, { lib: "Amp:LM358" }), sym("U3", {}, { lib: "Timer:NE555" })])]).l.lines.map((l) => l.need)).toEqual([1, 1, 1]);
  expect(list([drawn("t", ["10k", "10K", "10 kΩ", "10000"].map((Value, i) => sym(`R${i + 1}`, { Value })))]).l.lines.map((l) => l.need)).toEqual([4]);
});

it("what can't be read is missing, wherever it is, and the list and its CSV say so", () => {
  const r = list([asm("t", [["C", "ctrl"], ["P", "p"]]), { id: "ctrl", title: "ctrl", unread: true, problems: ["The schematic of ctrl can't be read: bad."] }, bought("p", "M", "P-1", { problems: ["The variants of p can't be read: newer."] })]);
  expect([r.l.complete, r.l.missing]).toEqual([false, ["The variants of p can't be read: newer.", "The schematic of ctrl can't be read: bad."]]);
  expect(buyCsv(r.w, emptyPlan(), r.l).split("\r\n").filter((x) => x.includes("NOT COMPLETE"))).toHaveLength(2);
  expect(list([asm("t", [["P", "p"]], { problems: ["The variants of t can't be read"] }), bought("p", "M", "P")], ["Standard"]).missing).toMatch(/1 of Standard are to be built, and t has no variant called that now/);
});

it("what one has and ordered stays counted, or is said, when the design or the order changes", () => {
  const cells = (more: BomCell[] = []) => [asm("t", [["S", "x"], ...more.map((c): [string, string] => [c.id, c.id])]), bought("x", "M", "N-1"), ...more], plan = { ordered: { "mpn:N-1": 10 } };
  expect(list(cells(), undefined, plan).missing).toBe("");
  expect(list(cells([bought("z", "Other", "N-1")]), undefined, plan).missing).toBe("10 ordered of N-1: nothing here is that now; it may be x, M or z, Other. They aren't counted.");
  // Two assembled boards in hand, and now the person solders: two bare ones and their parts fewer.
  const b = drawn("b", [sym("R1", { Value: "1k" }), sym("R2", { Value: "1k" })], { board: true }), t = asm("t", [["1", "b"], ["2", "b"], ["3", "b"]]);
  const bare = list([t, b], undefined, { have: { "cell:b@": 2 }, boards: { b: "bare" } });
  expect([bare.need, bare.l.complete, bare.l.said]).toEqual([{ "bare b": 1, "1k": 2 }, true, ["2 b with the parts on, which you have or ordered, count: that many bare boards and their parts fewer."]]);
  // The other way round nobody can know who solders them.
  expect(list([t, b], undefined, { have: { "bare:b": 2 }, boards: { b: "assembled" } }).missing).toMatch(/2 you have of b without parts, and the list orders it with the parts on/);
});

it("thousands of lines: the walk and the adding up stay quick", () => {
  // 40 boards' worth of units, 3 levels, 100 parts in each: 4,000 lines in the graph, a quarter of a million in the tree.
  const leaf = Array.from({ length: 400 }, (_, i) => bought(`p${i}`, "Maker", `P-${i}`));
  const boards = Array.from({ length: 40 }, (_, b) => asm(`b${b}`, Array.from({ length: 100 }, (_, i) => [`X${i}`, `p${(b * 7 + i) % 400}`])));
  const units = Array.from({ length: 8 }, (_, u) => asm(`u${u}`, boards.map((b, i) => [`B${i}`, b.id])));
  const top = asm("top", units.flatMap((u) => Array.from({ length: 8 }, (_, i) => [`${u.id}-${i}`, u.id] as [string, string])));
  const t0 = Date.now(), w = wholeBom("top", from(top, ...units, ...boards, ...leaf)), { lines } = buyList(w, { boards: {} }, one), t2 = Date.now();
  expect(lines.reduce((n, l) => n + l.need, 0)).toBe(64 * 40 * 100);
  expect(t2 - t0).toBeLessThan(2000);
});

// ---------- lines added by hand, bought or made, and what powers it ----------
const line = (id: string, more: Partial<AddedLine> = {}): AddedLine => ({ id, name: id, qty: 1, kind: "buy", ...more });

it("lines added by hand: so many in each, in the variants that have them, got apart from an assembled board, and never bought when they are programs", () => {
  const t = drawn("t", [sym("R1", { Value: "1k" })], { board: true, configs: { ...configs([{ row: "a" }, { row: "b" }]), lines: [line("wire", { qty: 4 }), line("battery", { mpn: "BAT-1", maker: "M", variants: ["b"] }), line("app", { kind: "program", version: "2.1", link: "https://example.org/app" }), line("label", { kind: "make" })] } });
  const r = list([asm("top", [["1", "t"], ["2", "t"]], { configs: configs([{ row: "v", changes: { 1: { config: "a" }, 2: { config: "b" } } }]) }), t], v);
  expect(r).toMatchObject({ missing: "", need: { t: 1, wire: 8, "BAT-1": 1, app: 2, label: 2 } });
  expect(r.w.parts["added:t/wire"]).toMatchObject({ kind: "part", added: [{ cell: "t", id: "wire" }] });
  expect(r.w.parts["program:t/+app"]).toMatchObject({ version: "2.1", link: "https://example.org/app" });
  expect(buyCsv(r.w, emptyPlan(), r.l)).not.toMatch(/app/);
  const top = childRows(r.w, topRow(r.w, ["v"]).cells)[1]!;
  expect(childRows(r.w, top.cells).map((x) => [x.cells[0]!.refs[0], x.cells[0]!.qty])).toContainEqual(["wire", 4]);
});

it("a line added by hand for what is drawn too: both count, and it is said; one for a variant that is gone is said", () => {
  const t = drawn("t", [sym("BT1", { Value: "9V", MPN: "BAT-1" }, { lib: "Device:Battery" })], { configs: { ...configs([{ row: "a" }]), lines: [line("Battery", { mpn: "BAT-1", qty: 2 }), line("Glue", { variants: ["old"] })] } });
  const r = list([t], ["a"]);
  expect([r.need, r.missing]).toEqual([{ "BAT-1": 3 }, "Glue is on the BOM of t for old, and there is no such variant now."]);
  expect(r.notes).toBe("Battery was added by hand and BT1 has the same number: both are counted.");
});

it("lines of a cell that is bought whole are said, not counted", () => {
  const part = bought("motor", "M", "MOT", { configs: { ...emptyTable(), lines: [line("grease")] } });
  expect(list([asm("t", [["Motor", "motor"]]), part])).toMatchObject({ need: { MOT: 1 }, missing: "Lines were added by hand to the BOM of motor, which is one thing here: they aren't counted. Add them to t" });
});

it("bought or made, when somebody corrected it", () => {
  const got = (x: "buy" | "make") => ({ configs: { ...emptyTable(), got: x } }), made = { id: "m", title: "m", modelled: true };
  const kind = (c: BomCell) => { const r = list([asm("t", [["M", c.id]]), c, bought("p", "M", "P")]); return [Object.values(r.w.parts).find((p) => p.cell === c.id)!.kind, r.need, r.missing]; };
  expect(kind(made)).toEqual(["make", { m: 1 }, ""]);
  expect(kind({ ...made, ...got("buy") })).toEqual(["part", { m: 1 }, ""]);
  expect(kind(asm("u", [["P", "p"], ["Q", "p"]], got("buy")))).toEqual(["part", { u: 1 }, ""]);
  expect(kind({ ...asm("u", [["P", "p"], ["Q", "p"]], got("make")), sourcing: { approved: [{ maker: "M", mpn: "U" }] } })).toEqual(["unit", { P: 2 }, ""]);
  expect(Object.values(list([asm("t", [["U", "u"]]), asm("u", [["P", "p"]], got("make")), bought("p", "M", "P")]).w.parts).find((p) => p.cell === "u")).toMatchObject({ got: "make", correctable: true });
});

const wiredUp = (symbols: [ref: string, lib: string, value: string, nets: [string, string]][]): Project => {
  const pin = (number: string, y: number) => ({ number, name: "~", type: "passive", at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
  const p = drawing(symbols.map(([ref, lib, Value], i) => ({ ...sym(ref, { Value }, { lib }), at: { x: 20 * i, y: 0 }, rotation: 0, mirror: null, bodyStyle: 1 })));
  const lib = (libId: string) => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pins: [pin("1", 0), pin("2", -5.08)], pinNames: { offset: 0.5, hidden: false }, pinNumbersHidden: false });
  Object.assign(p.sheets["r"]!, {
    libSymbols: Object.fromEntries(symbols.map(([, l]) => [l, lib(l)])), noConnects: [], buses: [], busEntries: [], busAliases: {}, notes: [],
    labels: symbols.flatMap(([, , , nets], i) => nets.map((text, k) => ({ kind: "global", text, at: { x: 20 * i, y: k * 5.08 }, angle: 0, size: 1.27 }))),
  });
  return p;
};
const VDC = "Simulation_SPICE:VDC";

it("a supply that is only in the simulation and feeds something real: asked, and an added line or \"nothing to buy\" answers it", () => {
  const d = wiredUp([["V1", VDC, "6", ["VIN", "GND"]], ["AM1", "Simulation_SPICE:VAMPERE", "0", ["VIN", "VM"]], ["M1", "Motor:Servo", "FS90", ["VM", "GND"]]]);
  const ask = (more: Partial<CellRowsTable> = {}) => { const { l } = list([{ id: "t", title: "t", drawing: d, configs: { ...emptyTable(), ...more } }]); return { power: l.power.map((x) => [x.sources, x.feeds]), missing: l.missing }; };
  expect(ask().power).toEqual([[["V1 (6)", "AM1 (0)"], ["FS90"]]]);
  expect(ask().missing).toEqual(["V1 (6), AM1 (0) are only in the simulation. What powers FS90 isn't drawn, so it isn't on the list."]);
  expect(ask({ power: "none" })).toEqual({ power: [], missing: [] });
  expect(ask({ lines: [line("holder", { powers: true })] })).toEqual({ power: [], missing: [] });
  expect(ask({ lines: [line("wire")] }).power).toHaveLength(1);
  // Behind a resistor that is only in the way; a resistor alone is what it feeds.
  const through = (more: Parameters<typeof wiredUp>[0]) => list([{ id: "t", title: "t", drawing: wiredUp([["V1", VDC, "6", ["VIN", "GND"]], ["R1", "Device:R", "1", ["VIN", "VM"]], ...more]) }]).l.power[0]!.feeds;
  expect(through([["M1", "Motor:Servo", "FS90", ["VM", "GND"]]])).toEqual(["FS90"]);
  expect(through([])).toEqual(["Resistor 1"]);
});

it("a source that feeds nothing real, or only gives a signal, isn't asked about", () => {
  const of = (symbols: Parameters<typeof wiredUp>[0]) => list([{ id: "t", title: "t", drawing: wiredUp(symbols) }]);
  expect(of([["V1", VDC, "6", ["A", "GND"]], ["R1", "Device:R", "1k", ["B", "GND"]]]).l).toMatchObject({ power: [], missing: [] });
  const s = of([["V1", "Simulation_SPICE:VSIN", "1", ["A", "GND"]], ["R1", "Device:R", "1k", ["A", "GND"]]]).l;
  expect([s.power, s.missing, s.said]).toEqual([[], [], ["V1 (1) is a signal of the simulation. What gives it isn't on the list."]]);
});

it("the lines in the config view: written, read, refused when they aren't understood, and kept when a config goes", () => {
  const t: CellRowsTable = { ...configs([{ row: "a" }, { row: "b" }], "a"), got: "buy", power: "none", lines: [line("battery", { mpn: "B", variants: ["b"], powers: true, by: "Ben", at: "2026-12-27T12:00:00Z" })] };
  const text = cellTableText(t);
  expect(text).toMatch(/"schemaVersion":4/);
  expect(parseCellTable(text)).toEqual(t);
  // As it was before, a file with none of it: any Qixi reads that.
  expect(cellTableText(configs([{ row: "a" }]))).toMatch(/"schemaVersion":2/);
  expect(removeRow(t, "b").lines).toEqual(t.lines);
  expect(checkCellTable(removeRow(t, "b"), new Set()).map((f) => f.message)).toEqual(["battery is on the BOM of b, which isn't a config of this cell"]);
  expect(() => parseCellTable(text.replace('"qty":1', '"qty":0'))).toThrow(/line 4 \(battery\): how many must be a whole number/);
  expect(() => parseCellTable(text.replace('"mpn"', '"sku"'))).toThrow(/"sku" isn't understood/);
  expect(() => parseCellTable(text.replace('"schemaVersion":4', '"schemaVersion":5'))).toThrow();
});

it("changing the lines: only what is named, and the change that takes it back", () => {
  const by = { by: "Ben", at: "2026-12-27T12:00:00Z" }, t = { ...configs([{ row: "a" }]), lines: [line("glue")] };
  const add = changeBomLines(t, { set: [{ name: "Glue", qty: 2, kind: "buy" }], power: "none", got: "make" }, by, ["a"]);
  expect(add.now.lines).toEqual([line("glue"), { ...line("glue-2"), name: "Glue", qty: 2, ...by }]);
  expect(add.undo).toEqual({ remove: ["glue-2"], power: null, got: null, was: { "glue-2": by.at } });
  expect(changeBomLines(add.now, add.undo, by, ["a"]).now).toEqual(t);
  const gone = changeBomLines(add.now, { remove: ["glue-2"] }, by, ["a"]);
  expect(gone.now.lines).toEqual([line("glue")]);
  expect(changeBomLines(gone.now, gone.undo, by, ["a"]).now.lines).toEqual(add.now.lines);
  for (const [bad, why] of [[{ name: "x", qty: 1.5, kind: "buy" }, /whole number/], [{ name: "", qty: 1, kind: "buy" }, /name/], [{ name: "x", qty: 1, kind: "buy", link: "javascript:alert(1)" }, /http/], [{ name: "x", qty: 1, kind: "buy", variants: ["z"] }, /no variant z/]] as const) expect(() => changeBomLines(t, { set: [bad as never] }, by, ["a"])).toThrow(why);
  // Somebody changed it since: not taken over unseen.
  expect(() => changeBomLines(add.now, { remove: ["glue-2"], was: { "glue-2": "2026-12-27T11:00:00Z" } }, by, ["a"])).toThrow(/Glue was changed by Ben since/);
});
