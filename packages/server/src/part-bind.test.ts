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
import { type Actor, computeNetlist, connectSession, type LibraryCell, pinLocation, type Project, releaseCheck } from "@zhinu/core";
import type { Board, Footprint } from "@zhinu/board";
import { jlcAssembly } from "@zhinu/board/fab";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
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
