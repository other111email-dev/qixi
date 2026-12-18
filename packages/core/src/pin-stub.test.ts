/** Batch 16 item 10 (D0359): every connection has a wire, so every net can be clicked. Through the command API. */
import { describe, expect, it } from "vitest";
import { computeNetlist } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import { runErc } from "./erc.ts";
import type { LibSymbol, Project } from "./model.ts";
import { bareJoins, dropStub, movingPoints, placingPoints, stubFixAll, stubSpot } from "./pin-stub.ts";
import { powerSpot } from "./power-place.ts";
import type { Actor } from "./provenance.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-27T23:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function engine(): Engine {
  const p = {
    schemaVersion: 30, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
  return new Engine(p, host());
}
const pin = (number: string, x: number, y: number, angle: number, type = "passive", hidden = false) => ({ number, name: "~", type, at: { x, y }, angle, length: 2.54, hidden, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }) as LibSymbol["pins"][number];
/** Conn_01x02 as KiCad draws it: pins on the left pointing right (into the body), so wires leave to the left. */
const conn: LibSymbol = {
  libId: "Connector_Generic:Conn_01x02", fields: { Reference: "J", Value: "Conn" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", -5.08, 0, 0), pin("2", -5.08, -2.54, 0)],
  graphics: [{ kind: "rect", a: { x: -1.27, y: 1.27 }, b: { x: 1.27, y: -3.81 }, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }],
};
/** Device:R, vertical: pin 1 at the top (sheet y − 3.81), pin 2 at the bottom. */
const res: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [pin("1", 0, 3.81, 270), pin("2", 0, -3.81, 90)],
  graphics: [{ kind: "rect", a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }],
};
const power = (name: string): LibSymbol => ({
  libId: `power:${name}`, fields: { Reference: "#PWR", Value: name }, power: "global", unitCount: 1, pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: [{ ...pin("1", 0, 0, 90, "power_in", true), name, length: 0 }],
  graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: 1.27 }], width: 0, fill: "none", unit: 0, bodyStyle: 0 }],
});
const place = (e: Engine, lib: LibSymbol, at: { x: number; y: number }, rotation: 0 | 90 | 180 | 270 = 0) =>
  e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: lib, at, rotation, fields: {} } }).created[0]!;
const doc = (e: Engine) => e.state.sheets[SHEET]!;
const netOf = (p: Project, ref: string, pinNo: string) => computeNetlist(p).nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === pinNo))?.name;

/** J1 at (62.23, 140.97) as on Ben's test clock amp: pin 1 at (57.15, 140.97), pin 2 at (57.15, 143.51). */
function j1() {
  const e = engine();
  place(e, conn, { x: 62.23, y: 140.97 });
  return e;
}

describe("powerSpot: never straight on the pin (D0359)", () => {
  it("a GND on a pin already pointing down still gets a one-grid stub", () => {
    const e = engine();
    place(e, res, { x: 50.8, y: 50.8 });
    expect(powerSpot(doc(e), { x: 50.8, y: 54.61 }, 270, power("GND"), "GND")).toEqual({ at: { x: 50.8, y: 57.15 }, wires: [[{ x: 50.8, y: 54.61 }, { x: 50.8, y: 57.15 }]] });
  });
  it("+12V on J1's sideways pin: a stub out to the left, never through another connection point", () => {
    const e = j1();
    const s = powerSpot(doc(e), { x: 57.15, y: 140.97 }, 180, power("+12V"), "+12V");
    expect(s.at).toEqual({ x: 54.61, y: 140.97 });
    // A label of another net one step out: every straight stub would run into it (and join it), so none is "free";
    // the longest is returned and the stub still has a wire (the person or the lint sorts it out).
    e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "X", at: { x: 54.61, y: 140.97 } } });
    expect(stubSpot(doc(e), { x: 57.15, y: 140.97 }, 180, { steps: [1, 2] }).at).toEqual({ x: 52.07, y: 140.97 });
    // A wire end two steps out (not on the line of the first step): the first step is taken.
    const e2 = j1();
    e2.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a: { x: 52.07, y: 140.97 }, b: { x: 52.07, y: 130 } } });
    expect(powerSpot(doc(e2), { x: 57.15, y: 140.97 }, 180, power("+12V"), "+12V").at).toEqual({ x: 54.61, y: 140.97 });
  });
});

describe("the lint: a connection with no wire can't be clicked", () => {
  it("finds J1's old +12V (straight on pin 1) and its fix adds the stub, one undo step, same net", () => {
    const e = j1();
    place(e, power("+12V"), { x: 57.15, y: 140.97 });
    const found = runErc(e.state).filter((v) => v.rule === "net_no_wire");
    expect(found.map((v) => v.message)).toEqual(["+12V and J1.1 join with no wire: net +12V can't be clicked"]);
    expect(found[0]!.severity).toBe("warning");
    expect(netOf(e.state, "J1", "1")).toBe("+12V");
    const fix = stubFixAll(doc(e), SHEET);
    expect(fix.map((c) => c.type)).toEqual(["objects.drag", "wire.add"]);
    const before = doc(e).symbols.length;
    e.dispatch(ben, fix as never, { why: "stub" });
    expect(bareJoins(doc(e))).toEqual([]);
    expect(runErc(e.state).filter((v) => v.rule === "net_no_wire")).toEqual([]);
    expect(netOf(e.state, "J1", "1")).toBe("+12V");
    // The symbol moved out to the left by one grid step; the wire joins it to the pin.
    const pwr = doc(e).symbols.find((s) => s.fields["Value"] === "+12V")!;
    expect(pwr.at).toEqual({ x: 54.61, y: 140.97 });
    expect(doc(e).wires.map((w) => [w.a, w.b])).toEqual([[{ x: 57.15, y: 140.97 }, { x: 54.61, y: 140.97 }]]);
    expect(doc(e).symbols.length).toBe(before);
    e.undo(ben);
    expect(doc(e).wires).toEqual([]);
    expect(doc(e).symbols.find((s) => s.fields["Value"] === "+12V")!.at).toEqual({ x: 57.15, y: 140.97 });
  });

  it("a label on a pin and two resistors end to end; fixed all at once; a wire already there is fine", () => {
    const e = j1();
    e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "SIG", at: { x: 57.15, y: 143.51 } } });
    place(e, res, { x: 100, y: 100 });
    place(e, res, { x: 100, y: 107.62 }); // R2.1 on R1.2
    const rules = runErc(e.state).map((v) => v.rule);
    expect(rules.filter((r) => r === "net_no_wire")).toHaveLength(1);
    expect(rules.filter((r) => r === "pin_touch")).toHaveLength(1);
    e.dispatch(ben, stubFixAll(doc(e), SHEET) as never);
    expect(bareJoins(doc(e))).toEqual([]);
    expect(netOf(e.state, "R1", "2")).toBe(netOf(e.state, "R2", "1"));
    expect(doc(e).labels[0]!.at).toEqual({ x: 54.61, y: 143.51 });
    // A wire end at the point already gives the net something to click.
    const e2 = j1();
    e2.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a: { x: 57.15, y: 140.97 }, b: { x: 50.8, y: 140.97 } } });
    place(e2, power("+12V"), { x: 57.15, y: 140.97 });
    expect(bareJoins(doc(e2))).toEqual([]);
  });

  it("a sheet pin with a label on it: the label moves out of the box's edge", () => {
    const e = engine();
    e.dispatch(ben, { type: "sheet.add", args: { parent: SHEET, name: "PSU", file: "psu.kicad_sch", at: { x: 50.8, y: 50.8 }, size: { x: 25.4, y: 20.32 } } });
    const sh = doc(e).sheets[0]!;
    e.dispatch(ben, { type: "sheetPin.add", args: { sheet: sh.uuid, name: "VIN", side: "left", offset: 5.08, shape: "input" } });
    e.dispatch(ben, { type: "label.add", args: { sheet: SHEET, kind: "local", text: "VIN", at: { x: 50.8, y: 55.88 } } });
    expect(bareJoins(doc(e))).toHaveLength(1);
    e.dispatch(ben, stubFixAll(doc(e), SHEET) as never);
    expect(doc(e).labels[0]!.at).toEqual({ x: 48.26, y: 55.88 });
    expect(bareJoins(doc(e))).toEqual([]);
  });
});

describe("dropStub / stubSpot: the shared helper for placing, moving and pasting", () => {
  it("R2 dropped with its pin on R1's: shifted down a grid step, one wire between", () => {
    const e = engine();
    place(e, res, { x: 100, y: 100 });
    const s = dropStub(doc(e), placingPoints(res, { x: 100, y: 107.62 }, 0))!;
    expect(s.delta).toEqual({ x: 0, y: 2.54 });
    expect(s.wires).toEqual([[{ x: 100, y: 103.81 }, { x: 100, y: 106.35 }]]);
    // Nothing under it: no stub.
    expect(dropStub(doc(e), placingPoints(res, { x: 120, y: 100 }, 0))).toBeUndefined();
  });

  it("a label dropped on J1's pin: out along the pin; the stub points the way it leaves", () => {
    const e = j1();
    const s = dropStub(doc(e), [{ at: { x: 57.15, y: 140.97 } }])!;
    expect(s).toEqual({ delta: { x: -2.54, y: 0 }, wires: [[{ x: 57.15, y: 140.97 }, { x: 54.61, y: 140.97 }]], dir: 180 });
    expect(stubSpot(doc(e), { x: 57.15, y: 140.97 }, 180)).toEqual(s && { at: { x: 54.61, y: 140.97 }, wires: [[{ x: 57.15, y: 140.97 }, { x: 54.61, y: 140.97 }]] });
  });

  it("moving a part: a dragged pin with a wire stays wired; a bare one landing on a pin end gets a stub", () => {
    const e = engine();
    const r1 = place(e, res, { x: 100, y: 100 });
    const r2 = place(e, res, { x: 120, y: 100 });
    e.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a: { x: 120, y: 96.19 }, b: { x: 120, y: 90 } } });
    // R2 moved so its pin 1 lands on R1's pin 2 (its pin 1 has a wire that follows on a drag).
    const delta = { x: -20, y: 7.62 };
    const pts = movingPoints(doc(e), new Set([r2]), delta, true);
    expect(pts).toEqual([{ at: { x: 100, y: 111.43 }, outward: 270 }]);
    expect(dropStub(doc(e), pts, { except: new Set([r2]) })).toBeUndefined();
    // Moved (M) instead: the wire stays behind, pin 1 is bare and lands on R1.2: shifted.
    const moved = movingPoints(doc(e), new Set([r2]), delta, false);
    expect(dropStub(doc(e), moved, { except: new Set([r2]) })?.delta).toEqual({ x: 0, y: 2.54 });
    expect(r1).toBeTruthy();
  });
});
