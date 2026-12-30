/**
 * The system level in a session (D0114): boards from the workspace placed as
 * blocks, wired on the system sheet, and the netlist one layer up.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Project } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "system"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

it("places two boards as blocks, wires them, and finds what's on the other end", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "mainboard", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "motorboard", text: part("J5", "Conn") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") + net("GND", "J5-2", "U9-2") });
  await s.call("cell.create", { name: "robot" });
  const items = await s.call("system.items", {});
  const main = items.find((i) => i.name === "mainboard")!, motor = items.find((i) => i.name === "motorboard")!;
  expect(main.item).toBe("projects/mainboard/mainboard/views/schematic"); // the cell's schematic view (Qixi Q0008)
  expect(main).toMatchObject({ connectors: 1, pins: 2, system: false });
  expect(items.find((i) => i.name === "robot")!.open).toBe(true);
  const a = await s.call("system.placeBlock", { item: main.item, contacts: true });
  const b = await s.call("system.placeBlock", { item: motor.item, contacts: true });
  expect([a.ref, b.ref]).toEqual(["A1", "A2"]);
  // A block links its cell by id (Qixi Q0007); system.items says so, so the web can open a block's board.
  const placed = (await s.call("state.get", {}))!.project as Project;
  const blockA = Object.values(placed.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === a.uuid)!;
  expect(blockA.fields["Zhinu_Item"]).toBe(main.link);
  expect(main.link).toBe("mainboard");
  // Wire J1.1 to J5.1 and J1.2 to J5.2 with labels at the block pins (as a cable or mating connectors).
  const state = (await s.call("state.get", {}))!.project as Project;
  const sheet = state.sheets[state.rootFile]!;
  const end = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  for (const [name, pa, pb] of [["PWR", "J1.1", "J5.1"], ["RET", "J1.2", "J5.2"]] as const) {
    await s.call("dispatch", { commands: [
      { type: "label.add", args: { sheet: state.rootFile, kind: "global", text: name, at: end(a.uuid, pa), angle: 0, shape: "passive" } },
      { type: "label.add", args: { sheet: state.rootFile, kind: "global", text: name, at: end(b.uuid, pb), angle: 0, shape: "passive" } },
    ] });
  }
  const sn = await s.call("system.netlist", {});
  expect(sn.netlist.nets).toHaveLength(2);
  expect(sn.text).toContain("A1 (mainboard) VBAT");
  expect(sn.text).toContain("via A1 (mainboard) J1.1, A2 (motorboard) J5.1"); // ref and board name both there (D0154)
  const other = await s.call("system.otherEnd", { path: "A1", what: "VBAT" });
  expect(other.text).toContain("A2 (motorboard): VIN");
  expect(other.text).toContain("A2 (motorboard) J5.1");
  expect(other.text).toContain("Connection: A1 (mainboard) J1 ↔ A2 (motorboard) J5, mated");
  expect((await s.call("system.updateBlocks", {})).updated).toEqual([]);
  await expect(s.call("system.placeBlock", { item: "projects/robot/robot/views/schematic" })).rejects.toThrow(/itself/);
  // An old design path (before v6) is followed to the same design.
  await expect(s.call("system.placeBlock", { item: "projects/robot/robot/hardware" })).rejects.toThrow(/itself/);
  s.close();
});

it("looks one layer up from a board, traces across boards, and caches loaded designs (D0120)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "ctrlboard", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "drvboard", text: part("J5", "Conn") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") + net("GND", "J5-2", "U9-2") });
  const rig = await s.call("cell.create", { name: "rig" });
  const items = await s.call("system.items", {});
  const ctrl = items.find((i) => i.name === "ctrlboard")!, drv = items.find((i) => i.name === "drvboard")!;
  expect(ctrl.id).toBe("ctrlboard"); // the id design.open takes, so a block can open its board
  const a = await s.call("system.placeBlock", { item: ctrl.item, contacts: true });
  const b = await s.call("system.placeBlock", { item: drv.item, contacts: true });
  const state = (await s.call("state.get", {}))!.project as Project;
  const sheet = state.sheets[state.rootFile]!;
  const end = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  await s.call("dispatch", { commands: [
    { type: "label.add", args: { sheet: state.rootFile, kind: "global", text: "PWR", at: end(a.uuid, "J1.1"), angle: 0, shape: "passive" } },
    { type: "label.add", args: { sheet: state.rootFile, kind: "global", text: "PWR", at: end(b.uuid, "J5.1"), angle: 0, shape: "passive" } },
  ] });

  // From the system: plain endpoints are its own sheet's, "A2:U9" is on a board.
  const fromSystem = await s.call("system.trace", { from: "A1:U1", to: "A2:U9" });
  expect(fromSystem.trace).not.toBeNull();
  expect(fromSystem.trace!.crossings[0]!.members.map((m) => `${m.path}:${m.net}`)).toEqual(expect.arrayContaining(["A1:VBAT", "A2:VIN"]));
  expect(fromSystem.text).toContain("A2 (drvboard) VIN");

  // From the board: the system is found, and where VBAT goes one layer up.
  await s.call("cell.open", { id: ctrl.id! });
  const up = await s.call("system.upstream", { what: "VBAT" });
  expect(up.systems.map((x) => x.name)).toEqual(["rig"]);
  expect(up.chosen).toMatchObject({ name: "rig", paths: ["A1"], id: rig.designId });
  expect(up.text).toContain("A2 (drvboard): VIN");
  expect(up.text).toContain("Connection: A1 (ctrlboard) J1 ↔ A2 (drvboard) J5, mated");
  expect((await s.call("system.upstream", { what: "U1.1" })).text).toMatch(/doesn't leave the board/);
  const across = await s.call("system.trace", { from: "U1", to: "A2:U9" });
  expect(across.trace!.steps.map((x) => (x.kind === "pin" ? `${x.ref}.${x.pin}` : x.kind))).toEqual(["A1:U1.1", "net", "A2:U9.1"]);
  expect(across.chosen?.paths).toEqual(["A1"]);
  // A board that no system places has no other end.
  await s.call("cell.open", { id: rig.designId });
  const solo = await s.call("system.upstream", { what: "PWR" });
  expect(solo.systems).toEqual([]);

  // Loading designs again reads nothing from disk until a file changes.
  const { designCacheStats } = await import("@zhinu/kb-zhinu");
  await new Promise((r) => setTimeout(r, 2200)); // files written in the last 2 s aren't cached (racy-clean rule)
  await s.call("system.items", {});
  const before = designCacheStats();
  await s.call("system.items", {});
  await s.call("system.netlist", {});
  const after = designCacheStats();
  expect(after.misses).toBe(before.misses);
  expect(after.hits).toBeGreaterThan(before.hits);
  // A change to a board on disk is seen on the next call (the stamp changed).
  await s.call("cell.open", { id: ctrl.id! });
  await s.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "net", name: "VBAT" }, kind: "role", text: "Battery rail" } } });
  await s.call("system.items", {}); // flushes the change to disk
  await s.call("cell.open", { id: rig.designId });
  const mid = designCacheStats();
  await s.call("system.items", {});
  expect(designCacheStats().misses).toBeGreaterThan(mid.misses);
  s.close();
});

it("a board inside a sub-assembly has one system: the outermost (D0120)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "nestboard", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") });
  await s.call("cell.importNetlist", { another: true, name: "nestinner", text: part("J9", "Conn") + net("NC", "J9-1") });
  const inner = (await s.call("system.items", {})).find((i) => i.name === "nestinner")!;
  const board = (await s.call("system.items", {})).find((i) => i.name === "nestboard")!;
  await s.call("cell.open", { id: inner.id! });
  await s.call("system.placeBlock", { item: board.item, contacts: true });
  await s.call("cell.create", { name: "nestouter" });
  await s.call("system.items", {});
  const items = await s.call("system.items", {});
  await s.call("system.placeBlock", { item: items.find((i) => i.name === "nestinner")!.item, contacts: true });
  await s.call("cell.open", { id: board.id! });
  const up = await s.call("system.upstream", { what: "VBAT" });
  expect(up.systems.map((x) => x.name)).toEqual(["nestouter"]);
  expect(up.systems[0]!.paths).toEqual(["A1/A1"]);
  s.close();
});

it("interconnect table: a pin mapped through a cable, name grades, cable fields and row checks (D0126)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "icmain", text: part("J1", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("CAN_TX", "J1-2", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "icmotor", text: part("J5", "Conn") + part("U9", "DRV") + net("VBAT", "J5-6", "U9-1") + net("C3_net5", "J5-2", "U9-2") });
  // A cable is a design with two connectors wired together: pin 1 of one end is pin 6 of the other.
  await s.call("cell.importNetlist", { another: true, name: "iccable", text: part("J1", "Conn") + part("J2", "Conn") + net("W1", "J1-1", "J2-6") + net("W2", "J1-2", "J2-2") });
  await s.call("cell.create", { name: "icrig" });
  const items = await s.call("system.items", {});
  const at = (n: string) => items.find((i) => i.name === n)!.item;
  const a = await s.call("system.placeBlock", { item: at("icmain"), contacts: true });
  const b = await s.call("system.placeBlock", { item: at("icmotor"), contacts: true });
  const w = await s.call("system.placeBlock", { item: at("iccable"), contacts: true });
  const state = (await s.call("state.get", {}))!.project as Project;
  const sheet = state.sheets[state.rootFile]!;
  const end = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  const tie = (name: string, x: { uuid: string; pin: string }, y: { uuid: string; pin: string }) => ({ type: "label.add", args: { sheet: state.rootFile, kind: "global", text: name, at: end(x.uuid, x.pin), angle: 0, shape: "passive" } });
  await s.call("dispatch", { commands: [
    ...[["S1", a.uuid, "J1.1", w.uuid, "J1.1"], ["S2", a.uuid, "J1.2", w.uuid, "J1.2"], ["S3", w.uuid, "J2.6", b.uuid, "J5.6"], ["S4", w.uuid, "J2.2", b.uuid, "J5.2"]].flatMap(([n, u1, p1, u2, p2]) => [
      tie(n!, { uuid: u1!, pin: p1! }, { uuid: u2!, pin: p2! }),
      tie(n!, { uuid: u2!, pin: p2! }, { uuid: u1!, pin: p1! }),
    ]),
  ] as never });

  let r = await s.call("interconnect.get", {});
  expect(r.table.cables).toMatchObject([{ ref: w.ref, conductors: 2 }]);
  expect(r.table.boards.map((x) => x.ref)).toEqual([a.ref, b.ref]);
  expect(r.table.connections).toHaveLength(1);
  const c = r.table.connections[0]!;
  expect(c).toMatchObject({ key: `${a.ref}.J1>${b.ref}.J5~${w.ref}`, via: [w.ref] });
  expect(c.near.pinCount).toBe(2);
  expect(c.pins[0]).toMatchObject({ nearPin: "1", nearNet: "VBAT", farPin: "6", farNet: "VBAT", match: "exact" });
  expect(c.pins[0]!.conductor).toBe(`${w.ref} J1.1 → ${w.ref} J2.6`);
  expect(c.pins[1]).toMatchObject({ nearPin: "2", nearNet: "CAN_TX", farPin: "2", farNet: "C3_net5", match: "different" });
  // The mismatch is a design problem with a rename suggestion; the pin counts differ too (2 vs 2: no).
  const sn = await s.call("system.netlist", {});
  expect(sn.netlist.problems.find((p) => p.code === "name-mismatch")!.message).toContain("Suggest renaming");

  // Cable metadata is ordinary fields on the cable's block.
  await s.call("dispatch", { commands: [
    { type: "symbol.setField", args: { uuid: w.uuid, name: "Cable_PartNumber", value: "RC-10" } },
    { type: "symbol.setField", args: { uuid: w.uuid, name: "Cable_Type", value: "ribbon" } },
    { type: "symbol.setField", args: { uuid: w.uuid, name: "Cable_Source", value: "purchased" } },
  ] as never });
  r = await s.call("interconnect.get", {});
  expect(r.table.cables[0]).toMatchObject({ partNumber: "RC-10", type: "ribbon", source: "purchased" });
  expect((await s.call("interconnect.csv", {})).csv).toContain("RC-10,,ribbon,purchased");

  // Only a person verifies; an agent can dispute. A check on old content does nothing.
  const p0 = r.table.connections[0]!.pins[0]!;
  const agent = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "test" }, WebSocket as never);
  await agent.call("cell.open", { id: (await s.call("interconnect.get", {})) && (await agent.call("cells.list", {})).find((d) => d.label.includes("icrig"))!.id });
  await expect(agent.call("dispatch", { commands: { type: "interconnect.check", args: { key: p0.key, hash: p0.hash, level: "verified" } } as never })).rejects.toThrow(/Only a person/);
  await agent.call("dispatch", { commands: { type: "interconnect.check", args: { key: p0.key, hash: p0.hash, level: "disputed", note: "check the pinout" } } as never });
  expect((await s.call("interconnect.get", {})).states[p0.key]).toMatchObject({ level: "disputed" });
  await s.call("dispatch", { commands: { type: "interconnect.check", args: { key: p0.key, hash: p0.hash, level: "verified", note: "checked the drawing" } } as never });
  r = await s.call("interconnect.get", {});
  expect(r.states[p0.key]).toMatchObject({ level: "verified", by: "Ben" });
  expect(r.progress).toMatchObject({ total: 2, verified: 1 });
  await s.call("dispatch", { commands: { type: "interconnect.check", args: { key: p0.key, hash: "stale-content", level: "verified" } } as never });
  expect((await s.call("interconnect.get", {})).states[p0.key]!.level).toBe("unverified"); // that check was for other content
  agent.close();

  s.close();
});

it("interconnect table: only what's drawn makes a link; nets joined inside a board don't (D0126, D0154)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  // A DB25 on each board: pins 18–25 are GND, joined inside each board, and GND also reaches a second connector (A1 JP1, A2 J2).
  const db25 = (conn: string, extra: string) => part(conn, "DB25") + extra + part("U1", "MCU") + Array.from({ length: 17 }, (_, i) => net(`SIG${i + 1}`, `${conn}-${i + 1}`, `U1-${i + 1}`)).join("") + net("GND", ...Array.from({ length: 8 }, (_, i) => `${conn}-${i + 18}`), "U1-99");
  await s.call("cell.importNetlist", { another: true, name: "gdA", text: db25("P1", part("JP1", "Header")).replace(/U1-99/, "U1-99\nJP1-1\nJP1-3\nJP1-5") });
  await s.call("cell.importNetlist", { another: true, name: "gdB", text: db25("J1", part("J2", "Header")).replace(/U1-99/, "U1-99\nJ2-1\nJ2-2") });
  // A cable whose drain wire is tied to two pins at one end (J1.2 and J1.3) and one at the other (J2.2).
  await s.call("cell.importNetlist", { another: true, name: "gdcable", text: part("J1", "Conn") + part("J2", "Conn") + net("W1", "J1-1", "J2-1") + net("DRAIN", "J1-2", "J1-3", "J2-2") });
  await s.call("cell.importNetlist", { another: true, name: "gdC", text: part("J3", "Conn") + part("U1", "MCU") + net("SIG", "J3-1", "U1-1") + net("GND", "J3-2", "J3-3", "U1-2") });
  await s.call("cell.importNetlist", { another: true, name: "gdD", text: part("J4", "Conn") + part("U1", "MCU") + net("SIG", "J4-1", "U1-1") + net("GND", "J4-2", "U1-2") });
  await s.call("cell.create", { name: "gdrig" });
  const items = await s.call("system.items", {});
  const at = (n: string) => items.find((i) => i.name === n)!.item;
  const a = await s.call("system.placeBlock", { item: at("gdA"), at: { x: 50.8, y: 101.6 }, contacts: true });
  const b = await s.call("system.placeBlock", { item: at("gdB"), at: { x: 304.8, y: 101.6 }, contacts: true });
  const c = await s.call("system.placeBlock", { item: at("gdC"), at: { x: 50.8, y: 254 }, contacts: true });
  const d = await s.call("system.placeBlock", { item: at("gdD"), at: { x: 304.8, y: 254 }, contacts: true });
  const w = await s.call("system.placeBlock", { item: at("gdcable"), at: { x: 177.8, y: 254 }, contacts: true });
  const state = (await s.call("state.get", {}))!.project as Project;
  const sheet = state.sheets[state.rootFile]!;
  const end = (uuid: string, pin: string) => {
    const sym = sheet.symbols.find((x) => x.uuid === uuid)!;
    const lp = sheet.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
    return { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y };
  };
  const tie = (name: string, uuid: string, pin: string) => ({ type: "label.add", args: { sheet: state.rootFile, kind: "global", text: name, at: end(uuid, pin), angle: 0, shape: "passive" } });
  await s.call("dispatch", { commands: [
    ...Array.from({ length: 25 }, (_, i) => [tie(`DB${i + 1}`, a.uuid, `P1.${i + 1}`), tie(`DB${i + 1}`, b.uuid, `J1.${i + 1}`)]).flat(),
    ...["1", "2", "3"].flatMap((n) => [tie(`CW${n}`, c.uuid, `J3.${n}`), tie(`CW${n}`, w.uuid, `J1.${n}`)]),
    ...["1", "2"].flatMap((n) => [tie(`DW${n}`, w.uuid, `J2.${n}`), tie(`DW${n}`, d.uuid, `J4.${n}`)]),
  ] as never });

  const t = (await s.call("interconnect.get", {})).table;
  const ab = t.connections.filter((x) => [x.near.ref, x.far.ref].sort().join() === [a.ref, b.ref].sort().join());
  expect(ab.map((x) => x.key)).toEqual([`${a.ref}.P1>${b.ref}.J1`]); // no A1.JP1 ↔ A2.J2 or P1 ↔ J2
  expect(ab[0]!.pins).toHaveLength(25);
  expect(ab[0]!.pins.find((p) => p.nearPin === "20")).toMatchObject({ farPin: "20", nearNet: "GND", farNet: "GND", key: `${a.ref}.P1>${b.ref}.J1#20` });
  expect(new Set(t.connections.flatMap((x) => x.pins.map((p) => p.key))).size).toBe(t.connections.reduce((n, x) => n + x.pins.length, 0)); // row keys unique
  // Through the cable: one row per conductor end (the drain's two pins on gdC each get a row), never via the boards' GND.
  const cd = t.connections.filter((x) => x.via.includes(w.ref));
  expect(cd.map((x) => x.key)).toEqual([`${c.ref}.J3>${d.ref}.J4~${w.ref}`]);
  expect(cd[0]!.pins.map((p) => [p.nearPin, p.farPin])).toEqual([["1", "1"], ["2", "2"], ["3", "2"]]);
  expect(cd[0]!.pins[1]!.conductor).toBe(`${w.ref} J1.2 → ${w.ref} J1.3 → ${w.ref} J2.2`);
  expect(t.connections).toHaveLength(2);
  const ct = t.cableTables.find((x) => x.cable.ref === w.ref)!;
  expect(ct.rows.find((r) => r.conductor === "DRAIN")!.cells[0]).toMatchObject({ refs: [c.ref], boards: ["gdC"], headers: ["J3"], matePins: ["2", "3"] });
  const csv = (await s.call("interconnect.csv", {})).csv.split("\n");
  expect(csv[0]).toMatch(/^Ref,Board,Connector,Connection,Cable part number,.*,Far ref,Far board,Far connector,/);
  expect(csv.find((l) => l.startsWith(`${a.ref},gdA,P1,Mated,`))).toBeTruthy();
  expect(csv.find((l) => l.startsWith(`${c.ref},gdC,J3,${w.ref},`))).toBeTruthy();
  s.close();
});

it("agents: block pins with dots work in connect, links on contact blocks are one bus per connector pair, cable part numbers reach the knowledge base (D0126)", async () => {
  const { runTool } = await import("@zhinu/agent");
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", { another: true, name: "lkmain", text: part("J1", "Conn") + part("J2", "Conn") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("CAN", "J1-2", "U1-2") + net("SPI", "J2-1", "U1-3") });
  await s.call("cell.importNetlist", { another: true, name: "lkmotor", text: part("J5", "Conn") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") + net("CAN", "J5-2", "U9-2") });
  await s.call("cell.importNetlist", { another: true, name: "lkcable", text: part("J1", "Conn") + part("J2", "Conn") + part("J3", "Conn") + net("W1", "J1-1", "J2-1", "J3-1") + net("W2", "J1-2", "J2-2") });
  await s.call("cell.create", { name: "lkrig" });
  const items = await s.call("system.items", {});
  const at = (n: string) => items.find((i) => i.name === n)!.item;
  const a = await s.call("system.placeBlock", { item: at("lkmain"), at: { x: 50.8, y: 76.2 }, contacts: true });
  const b = await s.call("system.placeBlock", { item: at("lkmotor"), at: { x: 254, y: 76.2 }, contacts: true });
  const w = await s.call("system.placeBlock", { item: at("lkcable"), at: { x: 152.4, y: 152.4 }, contacts: true });
  const ctx = { call: (m: never, p: never) => s.call(m, p), project: async () => (await s.call("state.get", {}))!.project as Project };
  // The pin "A1.J1.2" is block A1's pin "J1.2" (the first dot ends the designator).
  const r1 = await runTool("link_connectors", { from: `${a.ref}.J1`, to: `${b.ref}.J5`, pins: [["1", "1"], ["2", "2"]], source: "PDF p.3, inferred" }, ctx as never);
  expect(r1.text).toContain(`${a.ref}_J1`);
  expect(r1.isError).toBe(false);
  const t = (await s.call("interconnect.get", {})).table;
  const c = t.connections.find((x) => x.near.ref === a.ref && x.far.ref === b.ref)!;
  expect(c.pins.map((p) => [p.nearPin, p.nearNet, p.farPin, p.farNet])).toEqual([["1", "VBAT", "1", "VIN"], ["2", "CAN", "2", "CAN"]]);
  const st = (await s.call("state.get", {}))!.project as Project;
  expect(Object.values(st.sheets).some((d) => d.buses.some((x) => x) && d.busEntries.length >= 4)).toBe(true);
  // A single wire from a dotted block pin works through the connect tool.
  const one = await runTool("connect", { from: `${a.ref}.J2.1`, to: `${w.ref}.J2.1` }, ctx as never);
  expect(one.text).not.toContain("No pin");

  // Cable: a Y cable has three ends; part number and description reach the block and one knowledge-base entry.
  const set1 = await s.call("interconnect.setCable", { uuid: w.uuid, partNumber: "PWR-2P-300", description: "power, 2-pin, 300 mm" });
  expect(set1.node).toBe("parts/cables/PWR-2P-300.md");
  await s.call("interconnect.setCable", { uuid: w.uuid, description: "power, 2-pin, 300 mm, Y" });
  const ic = await s.call("interconnect.get", {});
  expect(ic.table.cables[0]).toMatchObject({ partNumber: "PWR-2P-300", description: "power, 2-pin, 300 mm, Y" });
  const ct = ic.table.cableTables.find((x) => x.cable.ref === w.ref)!;
  expect(ct.ends.map((e) => e.connector)).toEqual(["J1", "J2", "J3"]);
  expect(ct.rows.find((r) => r.conductor === "W1")!.cells.map((x) => x.pins.length)).toEqual([1, 1, 1]); // splice: one conductor to three ends
  expect(ct.rows.find((r) => r.conductor === "W2")!.cells[2]!.pins).toEqual([]); // doesn't reach J3
  s.close();
});
