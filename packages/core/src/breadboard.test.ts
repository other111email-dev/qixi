import { expect, test } from "vitest";
import { wiredAnchors, WiredNets, wiredPicked, wiredWords } from "./breadboard.ts";
import type { Connect, WiringPart, WiringView } from "./live-run.ts";

const row = (r: string, y: number, z = 8.5) => Object.fromEntries([1, 2, 3, 4, 5].map((c) => [`${r}${c}`, { at: [c * 2.54, y, z] as [number, number, number], out: [0, 0, 1] as [number, number, number] }]));
const bb: Connect = { schemaVersion: 1, points: { ...row("+", 0), ...row("a", 10), ...row("e", 20), ...row("f", 28) } };
const legs = (n: number): Connect => ({ schemaVersion: 1, points: Object.fromEntries(Array.from({ length: n }, (_, i) => [`${i + 1}`, { at: [i * 2.54, 0, 0], out: [0, 0, -1] }])) });
const parts: WiringPart[] = [
  { ref: "BB1", kind: "breadboard", pins: [], connect: bb },
  { ref: "D1", kind: "led", value: "LED", symbol: { uuid: "d", path: "/" }, pins: [{ number: "1", name: "K", net: "GND", point: "1" }, { number: "2", name: "A", net: "OUT", point: "2" }], connect: legs(2) },
  { ref: "U1", kind: "chip", symbol: { uuid: "ua", path: "/" }, units: [{ uuid: "ua", path: "/", pins: ["1"] }, { uuid: "ub", path: "/x", pins: ["2"] }], pins: [{ number: "1", name: "A", net: "OUT", point: "1" }, { number: "2", name: "B", point: "2" }], connect: legs(2) },
  { ref: "A1", kind: "board", board: "uno", symbol: { uuid: "a", path: "/" }, pins: [{ number: "15", name: "D9", net: "OUT", point: "D9" }, { number: "20", name: "GND", net: "GND", point: "GND" }], connect: { schemaVersion: 1, points: { D9: { at: [0, 0, 10], out: [0, 0, 1] }, D8: { at: [2.54, 0, 10], out: [0, 0, 1] }, GND: { at: [0, 9, 10], out: [0, 0, 1] }, GND2: { at: [5, 9, 10], out: [0, 0, 1] } } } },
];
const view: Pick<WiringView, "wiring" | "parts"> = {
  parts,
  wiring: { schemaVersion: 2, parts: [{ ref: "BB1", at: [0, 0, 0], turn: 0 }, { ref: "A1", at: [-90, 0, 0], turn: 0 }, { ref: "D1", at: [2.54, 10, 8.5], turn: 0 }, { ref: "U1", at: [4 * 2.54, 28, 8.5], turn: 0 }], wires: [{ net: "GND", colour: "#000000", from: { ref: "A1", point: "GND" }, to: { ref: "BB1", point: "+1" } }] },
};
const nets = new WiredNets(view);

test("a hole is its row's net, and says which leg is in it", () => {
  // D1's anode stands in a2: the whole front five of column 2 are its net, the back five aren't.
  expect(nets.hole("BB1", "e2")).toEqual({ net: ["OUT"] });
  expect(nets.hole("BB1", "a2")).toMatchObject({ net: ["OUT"], leg: { ref: "D1", point: "2" } });
  expect(nets.hole("BB1", "f2").net).toEqual([]);
  expect(nets.hole("BB1", "+5").net).toEqual(["GND"]);
  expect(wiredWords(view, nets, { kind: "hole", ref: "BB1", point: "a2" })).toEqual({ name: "Hole a2", about: "OUT, with D1.2 (A)", net: "OUT" });
  expect(wiredWords(view, nets, { kind: "hole", ref: "BB1", point: "f3" })).toEqual({ name: "Hole f3", about: "row 3, f to j: nothing in it" });
  expect(wiredWords(view, nets, { kind: "hole", ref: "BB1", point: "f5" })).toEqual({ name: "Hole f5", about: "row 5, f to j: only U1.2 (B)" });
});

test("a click selects: a hole its net, a leg or a socket its pin on its own symbol, an empty hole nothing", () => {
  const at = (kind: "hole" | "pin", ref: string, point: string) => wiredAnchors(view, nets, { kind, ref, point });
  expect(at("hole", "BB1", "e2")).toEqual([{ type: "net", name: "OUT" }]);
  expect(at("hole", "BB1", "f3")).toEqual([]);
  expect(at("pin", "D1", "1")).toEqual([{ type: "pin", id: "d", pin: "1", path: "/" }]);
  expect(at("pin", "A1", "D9")).toEqual([{ type: "pin", id: "a", pin: "15", path: "/" }]);
  expect(at("pin", "A1", "D8")).toEqual([]);
  // The Uno's grounds are one piece of copper.
  expect(at("pin", "A1", "GND2")).toEqual([{ type: "pin", id: "a", pin: "20", path: "/" }]);
  expect(at("pin", "U1", "2")).toEqual([{ type: "pin", id: "ub", pin: "2", path: "/x" }]);
  expect(wiredAnchors(view, nets, { kind: "part", ref: "U1" }).map((a) => a.type === "symbol" && a.id)).toEqual(["ua", "ub"]);
});

test("a pin, a net or a part picked in the schematic is found on the breadboard", () => {
  expect(wiredPicked(view, nets, [{ type: "pin", id: "a", pin: "15" }]).points).toEqual([{ ref: "A1", point: "D9" }]);
  expect(wiredPicked(view, nets, [{ type: "pin", id: "d", pin: "2" }]).points.map((x) => nets.holeOf(x.ref, x.point))).toEqual([{ ref: "BB1", point: "a2" }]);
  expect([...wiredPicked(view, nets, [{ type: "symbol", id: "ub" }]).parts]).toEqual(["U1"]);
  expect(nets.holesOn("OUT").map((h) => h.point).sort()).toEqual(["a2", "e2", "f4"]);
  expect(nets.pointsOn("OUT")).toEqual([{ ref: "D1", point: "2" }, { ref: "U1", point: "1" }, { ref: "A1", point: "D9" }]);
});
