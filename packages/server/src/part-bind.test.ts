/**
 * Binding a generic part to a real one through the session (D0206 rule 7 and 8, D0214, D0215; batch 6
 * item 2's done test): R1 generic → bound to the test library's 0603 part → its footprint, MPN and LCSC
 * number in the KiCad export → the JLC BOM lists it → the release check no longer flags R1 but still
 * flags what's generic. The test library (fixtures/libraries/zhinu-test) is made-up test data.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, boundPinPoints, computeNetlist, connectSession, Engine, genericLibrary, type LibraryCell, pinLocation, type Project, releaseCheck } from "@zhinu/core";
import type { Board, Footprint } from "@zhinu/board";
import { jlcAssembly } from "@zhinu/board/fab";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { keepsValue } from "./part-bind.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "bind-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const PART = "ZT0603-330R";

let url = "";
let close: () => void;
beforeAll(async () => {
  cpSync(join(REPO, "fixtures/libraries/zhinu-test"), join(WS, "libraries/zhinu-test"), { recursive: true });
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const symbols = (p: Project) => Object.values(p.sheets).flatMap((d) => d.symbols);
const nodesOf = (p: Project) => computeNetlist(p).nets.map((n) => n.nodes.map((x) => `${x.ref}.${x.pin}`).sort().join(" ")).filter((x) => x.includes(" ")).sort();

it("binds generic R1 to a real 0603 part: footprint and LCSC in the export and the JLC BOM, release check updated", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  try {
    await s.call("cell.create", { name: "bind" });
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "zhinu-test", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    const r = await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value: "330" }, package: "0603", at: { x: 50.8, y: 50.8 } });
    const c = await s.call("libraries.place", { library: "generic", cell: "C", at: { x: 101.6, y: 50.8 } });
    // R1.2 → C1.2 (same height), and a stub off R1.1, so the bind has wires to keep.
    let p = (await s.call("state.get", {}))!.project;
    const a = pinLocation(p, "R1", "2")!.at, b = pinLocation(p, "C1", "2")!.at, top = pinLocation(p, "R1", "1")!.at;
    await s.call("dispatch", { commands: [
      { type: "wire.add", args: { sheet: p.rootFile, a, b } },
      { type: "wire.add", args: { sheet: p.rootFile, a: top, b: { x: top.x, y: top.y - 5.08 } } },
    ] });
    p = (await s.call("state.get", {}))!.project;
    const nets = nodesOf(p);
    expect(nets).toContain("C1.2 R1.2");

    // Before: both generic, blockers that say how to fix them.
    const before = releaseCheck(p);
    expect(before.blockers.filter((x) => x.kind === "generic-part").map((x) => x.where[0])).toEqual(["C1", "R1"]);
    expect(before.blockers.find((x) => x.where[0] === "R1")!.text).toMatch(/still a generic part .*generic:R 0603.*Fix: bind it/);

    // A dry run says what would change; a part of another kind isn't offered silently.
    const dry = await bot.call("part.bind", { part: "R1", library: "zhinu-test", cell: PART, check: true });
    expect(dry).toMatchObject({ applied: false, proposal: true, pinMap: { "1": "1", "2": "2" }, fields: { Footprint: "Resistor_SMD:R_0603_1608Metric", MPN: PART, LCSC: "C0000330" } });
    await expect(bot.call("part.bind", { part: "C1", library: "zhinu-test", cell: PART })).rejects.toThrow(/C1 is a capacitor .* is a resistor/);
    await expect(bot.call("part.bind", { part: "R1", library: "zhinu-test", cell: PART, pinMap: { "1": "2" } })).rejects.toThrow(/both map to pin 2/);

    // The agent's tool says the same in words.
    const link = new SessionLink(() => connectSession(url, agent, WebSocket as never));
    const said = await runTool("bind_part", { ref: "R1", library: "zhinu-test", cell: PART, check: true }, link);
    expect(said.text).toMatch(/Would bind: R1 → zhinu-test:ZT0603-330R \(0603\)\.\nFields: .*LCSC = C0000330/);
    link.close();

    // The agent's bind is a proposal; dropping it puts R1 back, and the release check says it's generic again.
    const prop = await bot.call("part.bind", { part: "R1", library: "zhinu-test", cell: PART, why: "R1 needs a real part for JLC" });
    expect(prop.applied).toBe(true);
    p = (await s.call("state.get", {}))!.project;
    const pending = Object.values(p.proposals).find((x) => x.agent === agent.id)!;
    expect(pending.changes.map((x) => x.decision.status)).toEqual(["pending"]);
    await s.call("dispatch", { commands: { type: "proposal.decide", args: { proposal: pending.uuid, changes: "all", decision: "rejected" } } });
    p = (await s.call("state.get", {}))!.project;
    expect(symbols(p).find((x) => x.uuid === r.uuid)!.libId).toBe("Zhinu_Generic:R");
    expect(releaseCheck(p).blockers.find((x) => x.where[0] === "R1")!.text).toMatch(/binding to zhinu-test:ZT0603-330R.* was dropped/);
    expect(nodesOf(p)).toEqual(nets);

    // Ben binds it himself: one undo step, place and wires kept (its pins are further apart: the wire ends follow).
    const done = await s.call("part.bind", { part: "R1", library: "zhinu-test", cell: PART });
    expect(done).toMatchObject({ applied: true, proposal: false });
    p = (await s.call("state.get", {}))!.project;
    const r1 = symbols(p).find((x) => x.uuid === r.uuid)!;
    expect(r1.libId).toBe("Zhinu_Test:ZT0603-330R");
    expect(r1.at).toEqual({ x: 50.8, y: 50.8 });
    expect(r1.fields).toMatchObject({ Reference: "R1", Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric", MPN: PART, LCSC: "C0000330", Manufacturer: "Zhinu Test Parts (made up)", "Sim.Params": "r=330" });
    // G40 (dry run 2, D0409): the description is the real part's, not the generic cell's "not a buyable part".
    expect(r1.fields["Description"]).toMatch(/^TEST DATA \(made-up part\): thick-film resistor 330/);
    expect(nodesOf(p)).toEqual(nets);
    expect((await s.call("libraries.stack", {})).bindings[r.uuid!]).toMatchObject({ library: "zhinu-test", cell: PART, package: "0603", from: { library: "generic", cell: "R", package: "0603" }, by: "Ben" });
    await s.call("undo", {});
    expect(symbols((await s.call("state.get", {}))!.project).find((x) => x.uuid === r.uuid)!.libId).toBe("Zhinu_Generic:R");
    await s.call("redo", {});

    // The release check: R1 is no longer generic; C1 still is; R1's cell is unverified until a person checks it.
    p = (await s.call("state.get", {}))!.project;
    const rc = releaseCheck(p, undefined, [], (lib, cell) => (lib === "zhinu-test" && cell === PART ? { kind: "resistor", buyable: true, verification: "unverified" } : undefined));
    expect(rc.blockers.filter((x) => x.kind === "generic-part").map((x) => x.where[0])).toEqual(["C1"]);
    expect(rc.warnings.find((x) => x.kind === "unverified-part")).toMatchObject({ where: ["R1"] });
    expect(rc.warnings.find((x) => x.kind === "unverified-part")!.text).toMatch(/verify the cell in zhinu-test/);

    // A person verifies the part in the library (here: the test, as a stand-in person, saves it verified).
    const cell = (await s.call("libraries.cell", { library: "zhinu-test", cell: PART })).cell as LibraryCell;
    await s.call("libraries.putCell", { library: "zhinu-test", cell: { ...cell, provenance: { ...cell.provenance, verification: { level: "verified", stale: false, history: [{ level: "verified", by: "test-person", at: "2026-11-24T09:00:00Z", note: "test stand-in" }] } } } });

    // Export: the bound symbol and its fields go to KiCad.
    const ex = await s.call("cell.export", {});
    const dir = ex.dir as string;
    const sch = readdirSync(dir).filter((f) => f.endsWith(".kicad_sch")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n");
    expect(sch).toContain('(symbol "Zhinu_Test:ZT0603-330R"');
    expect(sch).toMatch(/\(property "Footprint" "Resistor_SMD:R_0603_1608Metric"/);
    expect(sch).toMatch(/\(property "LCSC" "C0000330"/);
    expect(sch).toMatch(/\(property "MPN" "ZT0603-330R"/);

    // The JLC BOM (D0180) of a board whose footprints carry the schematic's fields, as KiCad's Update PCB
    // from Schematic copies them: R1's LCSC number is on its line; C1 has none.
    const fp = (sym: (typeof symbols extends (p: Project) => infer T ? T : never)[number]): Footprint => ({
      id: sym.uuid, refdes: sym.fields["Reference"]!, value: sym.fields["Value"] ?? "", libId: sym.fields["Footprint"], fields: sym.fields,
      at: sym.at, rotation: 0, side: "top", pads: [{ number: "1", at: { x: sym.at.x - 0.8, y: sym.at.y }, rotation: 0, shape: "rect", size: { x: 0.8, y: 0.9 }, kind: "smd", layers: ["F.Cu"], net: "" } as never], graphics: [], models: [], dnp: false, testPoint: false, mount: "smd",
    });
    const board = { footprints: symbols(p).filter((x) => !x.fields["Reference"]!.startsWith("#")).map(fp) } as unknown as Board;
    const jlc = jlcAssembly(board);
    expect(jlc.bomCsv).toMatch(/"?330"?,"?R1"?,.*C0000330/);
    expect(jlc.noLcsc).toEqual(["C1"]);

    // Verified now: nothing about R1 is left in the release check; C1 is still generic.
    p = (await s.call("state.get", {}))!.project;
    const after = releaseCheck(p, undefined, [], () => ({ kind: "resistor", buyable: true, verification: "verified" }));
    expect([...after.blockers, ...after.warnings].filter((x) => x.where.includes("R1") && /part$/.test(x.kind))).toEqual([]);
    expect(after.blockers.filter((x) => x.kind === "generic-part").map((x) => x.where[0])).toEqual(["C1"]);
  } finally {
    s.close();
    bot.close();
  }
});

it("flags parts from a fallback library and n-port blocks", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "fallback" });
    // The test library as the fallback this time: a part from it is flagged (an "all from one library" design).
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "generic", policy: "prefer" }, { library: "zhinu-test", policy: "fallback" }] } } });
    await s.call("libraries.place", { library: "zhinu-test", cell: PART, at: { x: 50.8, y: 50.8 } });
    const p = (await s.call("state.get", {}))!.project;
    const rc = releaseCheck(p);
    expect(rc.warnings.find((x) => x.kind === "fallback-part")).toMatchObject({ where: ["R1"] });
    expect(rc.warnings.find((x) => x.kind === "fallback-part")!.text).toMatch(/only as a fallback.*Fix:/);
    // An n-port block (S4's cell; recognised by its kind, or by name when it isn't a generic cell yet).
    const np: Project = { ...p, libraries: { ...p.libraries!, bindings: Object.fromEntries(Object.entries(p.libraries!.bindings).map(([k]) => [k, { library: "generic", cell: "nport", parameters: {} }])) } };
    expect(releaseCheck(np).blockers.find((x) => x.kind === "nport-part")).toMatchObject({ where: ["R1"] });
  } finally {
    s.close();
  }
});

/** A made-up family of resistors: sizes, values and ratings in a table, each row with its number. */
async function family(s: Awaited<ReturnType<typeof connectSession>>): Promise<LibraryCell> {
  const c = (await s.call("libraries.cell", { library: "zhinu-test", cell: PART })).cell as LibraryCell;
  const row = (size: string, value: string, voltage: string, lcsc: string) => ({ values: { package: size, value, voltage }, identity: { lcsc, mpn: `ZTF-${lcsc}` } });
  const cell = {
    ...c, name: "ZT-FAMILY", description: "Made-up resistors, a family\n\nA long page about them.\n\n## Known gaps",
    parameters: { package: { default: "0402", type: "table" }, value: { default: "10k", field: "Value", type: "table" }, voltage: { default: "50V", type: "table" } },
    views: { ...c.views, footprint: { byPackage: { "0402": { footprint: "Resistor_SMD:R_0402_1005Metric" }, "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } } } },
    sourcing: { manufacturer: "Zhinu Test Parts (made up)", alternates: [], distributors: {} },
    table: { columns: ["package", "value", "voltage"], rows: [row("0402", "10k", "50V", "C1"), row("0603", "10k", "50V", "C2"), row("0603", "330", "50V", "C3"), row("0603", "330", "25V", "C4"), row("0603", "47", "10V", "C5"), row("0603", "47", "25V", "C6"), row("0402", "22", "25V", "C7")] },
  };
  await s.call("libraries.putCell", { library: "zhinu-test", cell: cell as never });
  return (await s.call("libraries.cell", { library: "zhinu-test", cell: "ZT-FAMILY" })).cell as LibraryCell;
}

it("a family bound to a part keeps the part's value and size, or says what it has and changes nothing (D0585)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "keeps" });
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "zhinu-test", policy: "prefer" }, { library: "generic", policy: "fallback" }] } } });
    const cell = await family(s);
    const place = async (value: string, x: number) => (await s.call("libraries.place", { library: "generic", cell: "R", parameters: { value }, package: "0603", at: { x, y: 50.8 } })).reference!;
    const fieldsOf = async (ref: string) => symbols((await s.call("state.get", {}))!.project).find((x) => x.fields["Reference"] === ref)!.fields;
    const [r330, r47, r22, r5] = [await place("330", 50.8), await place("47", 76.2), await place("22", 101.6), await place("5.1k", 127)];
    const bind = (part: string, more = {}) => s.call("part.bind", { part, library: "zhinu-test", cell: "ZT-FAMILY", ...more });
    const b = await bind(r330);
    expect(b.warnings).toEqual([]);
    expect(await fieldsOf(r330)).toMatchObject({ Value: "330", LCSC: "C3", Footprint: "Resistor_SMD:R_0603_1608Metric", Description: "Made-up resistors, a family" });
    // Two ratings, and the design doesn't say which.
    await expect(bind(r47)).rejects.toThrow(/has 47 as 0603 10V, 0603 25V: say which \(package, voltage\)/);
    await bind(r47, { parameters: { voltage: "25V" } });
    expect(await fieldsOf(r47)).toMatchObject({ Value: "47", LCSC: "C6" });
    // Only in another size than the sheet's: that is the person's choice.
    await expect(bind(r22)).rejects.toThrow(/has no 22 as 0603: it has 22 as 0402 25V\. Nothing was changed/);
    await bind(r22, { package: "0402" });
    expect(await fieldsOf(r22)).toMatchObject({ Value: "22", LCSC: "C7", Footprint: "Resistor_SMD:R_0402_1005Metric" });
    await expect(bind(r5)).rejects.toThrow(/ZT-FAMILY has no 5\.1k as 0603\. Nothing was changed/);
    expect(await fieldsOf(r5)).toMatchObject({ Value: "5.1k" });
    // A value asked for wins, and a part without one takes the family's own.
    expect((await bind(r5, { parameters: { value: "10k" } })).fields).toMatchObject({ Value: "10k", LCSC: "C2" });
    expect([keepsValue(cell, "R"), keepsValue(cell, undefined)]).toEqual([{}, {}]);
    // The size is what the footprint says, also of a part no library knows; a rating somebody gave is the design's.
    const at = (value: string, placed: Parameters<typeof keepsValue>[4], given = {}) => keepsValue(cell, value, given, undefined, placed);
    expect(at("10k", { footprint: "Resistor_SMD:R_0603_1608Metric", package: "0402" })).toMatchObject({ package: "0603" });
    expect(at("10k", {})).toMatchObject({ package: "0402" });
    expect(() => at("10k", { footprint: "Resistor_SMD:R_0805_2012Metric" })).toThrow(/no 10k as 0805: it has 10k as 0402 50V, 0603 50V/);
    expect(at("330", { package: "0603", stated: { voltage: "25V" } })).toMatchObject({ parameters: { voltage: "25V" } });
    expect(at("330", { package: "0603", stated: { voltage: "25V" } }, { voltage: "50V" })).toMatchObject({ parameters: { voltage: "50V" } });
    expect(() => at("330", { package: "0603", stated: { voltage: "16V" } })).toThrow(/no 330 as 0603 16V/);
    // Written with its rating: nothing is taken for it.
    for (const v of ["4.7k 1%", "330 50V", "4,7k"]) expect(() => at(v, { package: "0603" })).toThrow(/Only the value belongs in Value/);
    // An IC's Value is its name, also one that reads as a number.
    expect(keepsValue({ ...cell, kind: "ic" }, "7805")).toEqual({});
    // A rating typed on the part.
    await s.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: symbols((await s.call("state.get", {}))!.project).find((x) => x.fields["Reference"] === r47)!.uuid, name: "Voltage", value: "10V" } } as never });
    expect((await bind(r47)).fields).toMatchObject({ Value: "47", LCSC: "C5" });
  } finally {
    s.close();
  }
});

it("every unit of a part is bound, in one undo step; a straight wire stays straight (D0585)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  try {
    await s.call("cell.create", { name: "units" });
    const pins = (sticks: number, out: number) => [1, 2].flatMap((unit) => [["+", -out, 2.54, 0], ["-", -out, -2.54, 0], ["~", out, 0, 180]].map(([name, x, y, angle], i) => ({
      number: String(unit === 1 ? [3, 2, 1][i] : [5, 6, 7][i]), name, type: "passive", at: { x, y }, angle, length: sticks, unit, bodyStyle: 1, hidden: false, nameSize: 1.27, numberSize: 1.27,
    })));
    const c = (await s.call("libraries.cell", { library: "zhinu-test", cell: PART })).cell as LibraryCell;
    for (const [name, out] of [["ZT-DUAL", 7.62], ["ZT-DUAL-LONG", 8.89]] as const) await s.call("libraries.putCell", { library: "zhinu-test", cell: {
      ...c, name, kind: "opamp", description: name, model: undefined, parameters: { value: { default: name, field: "Value", fixed: true } }, views: {}, symbol: { ...c.symbol, unitCount: 2, libId: `Zhinu_Test:${name}`, pins: pins(2.54, out) }, sourcing: { ...c.sourcing, mpn: name, lcsc: name },
    } as never });
    await s.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: "zhinu-test", policy: "prefer" }] } } });
    const a = await s.call("libraries.place", { library: "zhinu-test", cell: "ZT-DUAL", at: { x: 101.6, y: 50.8 } });
    let p = (await s.call("state.get", {}))!.project;
    const one = symbols(p).find((x) => x.uuid === a.uuid)!;
    await s.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet: p.rootFile, libSymbol: p.sheets[p.rootFile]!.libSymbols[one.libId], at: { x: 101.6, y: 101.6 }, unit: 2, reference: one.fields["Reference"], fields: { Value: "ZT-DUAL" } } }] as never });
    p = (await s.call("state.get", {}))!.project;
    const tip = pinLocation(p, one.fields["Reference"]!, "1")!.at;
    await s.call("dispatch", { commands: [{ type: "wire.add", args: { sheet: p.rootFile, a: tip, b: { x: tip.x, y: tip.y + 10.16 } } }] });
    await s.call("part.bind", { part: one.fields["Reference"]!, library: "zhinu-test", cell: "ZT-DUAL-LONG" });
    p = (await s.call("state.get", {}))!.project;
    const both = symbols(p).filter((x) => x.fields["Reference"] === one.fields["Reference"]);
    expect(both.map((x) => [x.unit, x.fields["Value"], x.fields["LCSC"], x.libId])).toEqual([1, 2].map((u) => [u, "ZT-DUAL-LONG", "ZT-DUAL-LONG", "Zhinu_Test:ZT-DUAL-LONG"]));
    const wires = p.sheets[p.rootFile]!.wires, now = pinLocation(p, one.fields["Reference"]!, "1")!.at;
    expect(now.x).toBeCloseTo(tip.x + 1.27);
    expect(wires.every((w) => w.a.x === w.b.x || w.a.y === w.b.y)).toBe(true);
    expect(wires.some((w) => [w.a, w.b].some((e) => e.x === now.x && e.y === now.y))).toBe(true);
    await s.call("undo", {});
    p = (await s.call("state.get", {}))!.project;
    expect(symbols(p).filter((x) => x.fields["Reference"] === one.fields["Reference"]).map((x) => x.fields["Value"])).toEqual(["ZT-DUAL", "ZT-DUAL"]);
    expect(p.sheets[p.rootFile]!.wires).toHaveLength(1);
  } finally {
    s.close();
  }
});

it("a swapped part never joins two nets: a wire ends at the old place only where nothing else is (D0585)", () => {
  const op = genericLibrary().cells["OpAmp"]!.symbol, at = Object.fromEntries(op.pins.map((p) => [p.number, p.at]));
  const swapped = { ...op, libId: "X:SWAPPED", pins: op.pins.map((p) => ({ ...p, at: p.number === "2" ? at["3"]! : p.number === "3" ? at["2"]! : p.at })) };
  const taller = { ...op, libId: "X:TALLER", pins: op.pins.map((p) => ({ ...p, at: { x: p.at.x, y: p.at.y * 1.5 } })) };
  for (const [next, straight] of [[swapped, false], [taller, true]] as const) {
    let n = 0;
    const sheet = { file: "r", uuid: "root", libSymbols: {}, symbols: [], labels: [], wires: [], junctions: [{ x: 10.16, y: 10.16 }], noConnects: [{ x: 12.7, y: 10.16 }], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } };
    const project = { schemaVersion: 32, name: "t", rootFile: "r", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {}, sheets: { r: sheet } };
    const e = new Engine(project as never, { now: () => "2027-01-01T00:00:00Z", newId: () => `id-${++n}` } as never);
    e.dispatch(ben, { type: "symbol.place", args: { sheet: "r", libSymbol: op, at: { x: 101.6, y: 101.6 }, reference: "U1", fields: {} } } as never);
    const sym = e.state.sheets["r"]!.symbols[0]!;
    for (const [num, p] of boundPinPoints(sym, op)) {
      const b = { x: p.x + (p.x < sym.at.x ? -10.16 : 10.16), y: p.y };
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: "r", a: p, b } }, { type: "label.add", args: { sheet: "r", kind: "local", text: `N${num}`, at: b } }] as never);
    }
    const nets = () => computeNetlist(e.state).nets.map((x) => `${x.name} ${x.nodes.map((y) => y.pin).join()}`).sort();
    const before = nets();
    e.dispatch(ben, { type: "libraries.bindPart", args: { uuid: sym.uuid, libSymbol: next, fields: {}, pinMap: {}, binding: { library: "x", cell: "REAL", parameters: {} } } } as never);
    expect(nets()).toEqual(before);
    expect(e.state.sheets["r"]!.wires.every((w) => Math.abs(w.a.x - w.b.x) < 1e-4 || Math.abs(w.a.y - w.b.y) < 1e-4)).toBe(straight);
  }
});
