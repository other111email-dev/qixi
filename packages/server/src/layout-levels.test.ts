/**
 * Cells' layouts more than one level deep, and on the other side of the board (batch 49 item 6, D0541), through the
 * session's commands: "sensor" in "amp" on its bottom, "amp" in "rack". The checks and the fab files of the rack have
 * what is in the sensor; a change in the sensor reaches the rack through the amp, one step a person takes at each level;
 * and the sensor can't take in the rack.
 */
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandBlocks, type Layout, topCell } from "@zhinu/board";
import { type Actor, computeNetlist, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout,system,fab";

const ben: Actor = { kind: "human", id: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
let close: () => void, s: SessionClient;
const ids: Record<string, string> = {};

const project = async () => (await s.call("state.get", {}))!.project as Project;
const lay = async (): Promise<Layout> => (await s.call("layout.get", {})).layout!;
const flat = async () => topCell(expandBlocks(await lay()));
const open = (name: string) => s.call("cell.open", { id: ids[name]! });
const track = (net: string, layer: string, ...points: { x: number; y: number }[]) => ({ op: "add_shape", shape: { layer, net, purpose: "track", geom: { type: "path", points, width: mm(0.4), ends: "round" } } });
const tht = (number: string, y: number) => ({ number, kind: "tht", shape: "circle", at: P(0, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
const smd = (number: string, x: number) => ({ number, kind: "smd", shape: "rect", at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] });
const cell = (name: string, pads: unknown[]) => ({ op: "command", command: { op: "add_cell", cell: { name, shapes: [], instances: [], pads } } });
const place = (name: string, of: string, at: { x: number; y: number }, nets: (string | null)[]) => ({ op: "command", command: { op: "place_instance", cell: "board", instance: { name, cell: of, at, rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: name, nets, labels: [], models: [], dnp: false, testPoint: false } } } });

/** A cell with a header J1 (VIN, GND) and a resistor between them, from a netlist; its id kept by name. */
async function make(name: string) {
  const part = (ref: string) => `[\n${ref}\nFP\nX\n\n\n\n]\n`, net = (n: string, ...pins: string[]) => `(\n${n}\n${pins.join("\n")}\n)\n`;
  await s.call("cell.importNetlist", { another: true, name, text: part("J1") + part("R1") + net("VIN", "J1-1", "R1-1") + net("GND", "J1-2", "R1-2") });
  ids[name] = (await s.call("cells.list", {})).find((c) => c.label === name)!.id;
  return { on: pinNet(await project()) };
}
const pinNet = (p: Project) => {
  const nets = computeNetlist(p).nets;
  return (ref: string, pin: string) => nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === pin))!.name;
};
/** A block of `name` in the open cell, its J1 pins on two nets by label. */
async function block(name: string, vin: string, gnd: string) {
  const b = await s.call("system.placeBlock", { item: (await s.call("system.items", {})).find((i) => i.name === name)!.item, contacts: true });
  const p = await project(), sheet = p.sheets[p.rootFile]!, sym = sheet.symbols.find((x) => x.uuid === b.uuid)!, lib = sheet.libSymbols[sym.libId]!;
  await s.call("dispatch", { commands: Object.entries({ "J1.1": vin, "J1.2": gnd }).map(([n, text]) => {
    const l = lib.pins.find((x) => x.number === n)!;
    return { type: "label.add", args: { sheet: p.rootFile, kind: "global", text, at: { x: sym.at.x + l.at.x, y: sym.at.y - l.at.y }, angle: 0, shape: "passive" } };
  }) as never });
  return b.ref;
}

beforeAll(async () => {
  const http = await serve(0, {});
  close = () => http.close();
  s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);

  let { on } = await make("sensor");
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 20, h: 10 } });
  await s.call("layout.edit", { ops: [
    cell("HDR2", [tht("1", -1.27), tht("2", 1.27)]), cell("R0603", [smd("1", -0.8), smd("2", 0.8)]),
    place("J1", "HDR2", P(4, 5), [on("J1", "1"), on("J1", "2")]), place("R1", "R0603", P(12, 3.73), [on("R1", "1"), on("R1", "2")]),
    track(on("J1", "1"), "F.Cu", P(4, 3.73), P(11.2, 3.73)),
  ] as never });

  ({ on } = await make("amp"));
  const a1 = await block("sensor", "SUP", "RET");
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 40, h: 25 } });
  await s.call("layout.edit", { ops: [cell("HDR2", [tht("1", -1.27), tht("2", 1.27)]), place("J1", "HDR2", P(4, 12), [on("J1", "1"), on("J1", "2")])] as never });
  await s.call("layout.placeCells", { parts: [a1], at: { x: 22, y: 12 } });
  await s.call("layout.edit", { ops: [{ op: "flip", names: [a1] }] });

  await s.call("cell.create", { name: "rack" });
  ids["rack"] = (await s.call("cells.list", {})).find((c) => c.label === "rack")!.id;
  await block("amp", "+5V", "GND");
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 60, h: 40 } });
}, 60_000);
afterAll(() => (s?.close(), close?.()));

it("places a cell that holds a cell, with everything in both, each on its side", { timeout: 60_000 }, async () => {
  const r = await s.call("layout.placeCells", { at: { x: 30, y: 20 } });
  expect(r.text).toMatch(/A1: amp's layout, one block of 3 parts/);
  const top = await flat();
  expect(top.instances.map((i) => [i.name, i.pcb!.side])).toEqual([["A1/J1", "top"], ["A1/A1/J1", "bottom"], ["A1/A1/R1", "bottom"]]);
  expect(top.instances[0]!.pcb!.nets).toEqual(["+5V", "GND"]);
  // The sensor's supply is the amp's own net: the amp's header isn't on it.
  expect(top.instances[1]!.pcb!.nets).toEqual(["A1/SUP", "A1/RET"]);
  expect(top.shapes.find((x) => x.purpose === "track")).toMatchObject({ layer: "B.Cu", net: "A1/SUP" });
  expect((await s.call("layout.get", {})).cells).toEqual([{ part: "A1", cell: "amp", state: "current" }]);
});

it("undo and redo take the whole block over and back", { timeout: 60_000 }, async () => {
  const top = await flat();
  await s.call("layout.edit", { ops: [{ op: "flip", names: ["A1"] }] });
  const flipped = await flat();
  expect(flipped.instances.map((i) => [i.name, i.pcb!.side])).toEqual([["A1/J1", "bottom"], ["A1/A1/J1", "top"], ["A1/A1/R1", "top"]]);
  await s.call("layout.undo", {});
  expect(await flat()).toEqual(top);
  await s.call("layout.redo", {});
  expect(await flat()).toEqual(flipped);
  await s.call("layout.undo", {});
});

it("the check, the fab files and the JLC order have both levels", { timeout: 60_000 }, async () => {
  const drc = await s.call("layout.drc.run", { lvs: true });
  expect(drc.report.findings.filter((f) => f.severity === "error" && !/unconnected|open/i.test(f.check)).map((f) => f.message)).toEqual([]);
  const v = topCell(expandBlocks(await lay())).instances.find((i) => i.name === "A1/A1/J1")!.at;
  await s.call("layout.edit", { ops: [track("GND", "B.Cu", { x: v.x - mm(4), y: v.y }, { x: v.x + mm(4), y: v.y + mm(1.27) })] as never });
  expect((await s.call("layout.drc.run", {})).report.findings.map((f) => f.message).join("\n")).toMatch(/A1\/(SUP|RET)/);
  await s.call("layout.undo", {});

  const dir = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
  await s.call("layout.fab.write", { dir } as never);
  expect(readFileSync(join(dir, readdirSync(dir).find((f) => /B_Cu/.test(f))!), "utf8")).toContain("A1/A1/R1");
  const jlc = await s.call("fab.jlc", {}), cpl = readFileSync(join(jlc.dir, jlc.files.find((f) => f.includes("CPL"))!), "utf8");
  expect(cpl.split("\r\n").find((l) => l.startsWith("A1/A1/R1,"))).toMatch(/,B,/);
});

it("a change in the innermost cell is said here, and comes through the one between", { timeout: 60_000 }, async () => {
  const x = async () => (await flat()).instances.find((i) => i.name === "A1/A1/R1")!.at;
  const was = await x();
  await open("sensor");
  await s.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: P(1, 0) }] });
  await open("rack");
  expect((await s.call("layout.get", {})).cells![0]).toMatchObject({ state: "old", inside: true, why: "inside amp, A1 (sensor) has changed since: open the cell it is placed in and update it there, then here" });
  await expect(s.call("layout.updateCells", {})).rejects.toThrow(/No layout updated. A1: inside amp, A1 \(sensor\) has changed/);
  await open("amp");
  expect((await s.call("layout.updateCells", {})).text).toMatch(/Updated A1: sensor's layout as it is now, same place and turn, on the bottom/);
  await open("rack");
  expect((await s.call("layout.get", {})).cells![0]).toMatchObject({ state: "old", why: "amp's layout has changed since it was placed" });
  await s.call("layout.updateCells", {});
  expect((await s.call("layout.get", {})).cells).toEqual([{ part: "A1", cell: "amp", state: "current" }]);
  const now = await x();
  expect([Math.abs(now.x - was.x), now.y - was.y]).toEqual([mm(1), 0]);
  // The copies of before are gone, the one inside too.
  expect((await lay()).cells.filter((c) => /^(amp|sensor)@/.test(c.name))).toHaveLength(2);
});

it("a cell can't take in one that holds it", { timeout: 60_000 }, async () => {
  await open("sensor");
  await block("rack", "SUP", "RET").catch(() => block("amp", "SUP", "RET"));
  const mine = (await s.call("layout.get", {})).cells!;
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ state: "cannot", why: expect.stringMatching(/layout holds this cell's own .*: a cell can't be inside itself/) });
  await expect(s.call("layout.placeCells", {})).rejects.toThrow(/can't be inside itself/);
});
