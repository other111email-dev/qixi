import { boardInterface, type CommandCall, describeSystem, Engine, interconnectProblems, interconnectTable, isCableDesign, otherEnd, type Project, SCHEMA_VERSION, systemBlocks, systemNetlist } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { exportSheet } from "./export.ts";
import { netlistCommands, parseNetlist } from "./netlist-import.ts";
import { blockSymbol } from "./system-block.ts";

let n = 0;
const host = () => ({ now: () => "2026-11-19T10:00:00Z", newId: () => `id-${++n}` });
const ben = { kind: "human" as const, id: "Ben" };

function empty(name: string): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name, rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: `root-${name}`, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

/** A design drawn from a Protel netlist (parts and nets). */
function fromNetlist(name: string, text: string): Project {
  const e = new Engine(empty(name), host());
  e.dispatch(ben, netlistCommands(parseNetlist(text), "r.kicad_sch") as CommandCall[]);
  return e.state;
}

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

// Main board: J1 (power out to the motor board), U1 the MCU.
const MAIN = part("J1", "Conn_01x03") + part("U1", "MCU") + net("VBAT", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") + net("PWM", "J1-3", "U1-3");
// Motor board: J5 in, U9 the driver.
const MOTOR = part("J5", "Conn_01x03") + part("U9", "DRV") + net("VIN", "J5-1", "U9-1") + net("GND", "J5-2", "U9-2") + net("IN1", "J5-3", "U9-3");
// A cable: P1 to P2, straight through, as its own little design.
const CABLE = part("P1", "Plug_3") + part("P2", "Plug_3") + net("W1", "P1-1", "P2-1") + net("W2", "P1-2", "P2-2") + net("W3", "P1-3", "P2-3");

/** A system: blocks placed, and block pins joined by global labels (as wires would). */
function system(items: Record<string, Project>, links: [string, string][], opts: { cablesAsW?: boolean } = {}): Project {
  const e = new Engine(empty("robot"), host());
  let x = 50;
  const refs: Record<string, string> = {};
  for (const [item, p] of Object.entries(items)) {
    const iface = boardInterface(p);
    // One pin per contact (D0114): these systems label single contacts. Connector pins (D0508): core bundles.test.ts.
    const b = blockSymbol(p.name, item, iface, { contacts: true, ...(opts.cablesAsW ? { cable: isCableDesign(p) } : {}) });
    e.dispatch(ben, { type: "symbol.place", args: { sheet: "r.kicad_sch", libSymbol: b.symbol, kicad: b.kicad, at: { x, y: 80 }, fields: { Zhinu_Item: item, Zhinu_Interface: iface.hash } } });
    refs[item] = systemBlocks(e.state).find((bl) => bl.item === item)!.ref;
    x += 80;
  }
  // Each link: "item:J1.1" ↔ "item:P1.1", joined by a global label at both pin ends.
  let k = 0;
  for (const [a, b] of links) {
    const name = `L${++k}`;
    for (const end of [a, b]) {
      const [item, pin] = end.split(":") as [string, string];
      const sym = e.state.sheets["r.kicad_sch"]!.symbols.find((s) => s.fields["Zhinu_Item"] === item)!;
      const lp = e.state.sheets["r.kicad_sch"]!.libSymbols[sym.libId]!.pins.find((p) => p.number === pin)!;
      e.dispatch(ben, { type: "label.add", args: { sheet: "r.kicad_sch", kind: "global", text: name, at: { x: sym.at.x + lp.at.x, y: sym.at.y - lp.at.y }, angle: 0, shape: "passive" } });
    }
  }
  void refs;
  return e.state;
}

describe("system level: a netlist one layer up (D0114)", () => {
  const items: Record<string, Project> = {
    "products/main/hardware": fromNetlist("Main board", MAIN),
    "products/motor/hardware": fromNetlist("Motor board", MOTOR),
    "products/cable/hardware": fromNetlist("Motor cable", CABLE),
  };
  const resolve = (item: string) => items[item];

  it("a board's interface is its connectors, with the board net on each pin", () => {
    const iface = boardInterface(items["products/main/hardware"]!);
    expect(iface.connectors.map((c) => c.ref)).toEqual(["J1"]);
    expect(iface.connectors[0]!.pins.map((p) => `${p.number}=${p.net}`)).toEqual(["J1.1=VBAT", "J1.2=GND", "J1.3=PWM"]);
  });

  it("joins board nets through a cable that is itself an item", () => {
    const sys = system(items, [
      ["products/main/hardware:J1.1", "products/cable/hardware:P1.1"], ["products/main/hardware:J1.2", "products/cable/hardware:P1.2"], ["products/main/hardware:J1.3", "products/cable/hardware:P1.3"],
      ["products/cable/hardware:P2.1", "products/motor/hardware:J5.1"], ["products/cable/hardware:P2.2", "products/motor/hardware:J5.2"], ["products/cable/hardware:P2.3", "products/motor/hardware:J5.3"],
    ]);
    const sn = systemNetlist(sys, resolve);
    expect(sn.instances.map((i) => i.name)).toEqual(["robot", "Main board", "Motor board", "Motor cable"]);
    const blocks = systemBlocks(sys);
    const main = blocks.find((b) => b.item === "products/main/hardware")!.ref;
    const motor = blocks.find((b) => b.item === "products/motor/hardware")!.ref;
    // VBAT on the main board is VIN on the motor board.
    const vbat = otherEnd(sn, main, "VBAT");
    expect(vbat).toHaveLength(1);
    expect(vbat[0]!.members.filter((m) => m.path === motor).map((m) => m.net)).toEqual(["VIN"]);
    // Asking by connector pin gives the same net.
    expect(otherEnd(sn, motor, "J5.3")[0]!.members.find((m) => m.path === main)!.net).toBe("PWM");
    expect(sn.problems.filter((p) => p.severity !== "info")).toEqual([]);
    expect(describeSystem(sn)).toContain("A1 (Main board) VBAT");
  });

  it("reports a block whose board changed, and pins wired nowhere", () => {
    const sys = system({ "products/main/hardware": items["products/main/hardware"]!, "products/motor/hardware": items["products/motor/hardware"]! }, [["products/main/hardware:J1.1", "products/motor/hardware:J5.1"]]);
    const changed: Record<string, Project> = { ...items, "products/motor/hardware": fromNetlist("Motor board", MOTOR + part("J6", "Conn_01x02") + net("ENC", "J6-1", "U9-4")) };
    const sn = systemNetlist(sys, (i) => changed[i]);
    expect(sn.problems.some((p) => p.code === "block-stale")).toBe(true);
    expect(sn.problems.some((p) => p.code === "pin-not-on-block" && p.message.includes("J6.1"))).toBe(true);
    expect(sn.problems.some((p) => p.code === "unconnected-interface" && p.message.includes("J1.3"))).toBe(true);
    expect(systemNetlist(sys, () => undefined).problems.filter((p) => p.code === "item-missing")).toHaveLength(2);
  });

  it("a system can be a block one layer up; cycles are refused", () => {
    const sub = system({ "products/main/hardware": items["products/main/hardware"]!, "products/cable/hardware": items["products/cable/hardware"]! }, [["products/main/hardware:J1.1", "products/cable/hardware:P1.1"]]);
    // The sub-assembly needs its own connector to the outside: give the top level only the motor board, wired to nothing, plus the sub-assembly.
    const all: Record<string, Project> = { ...items, "products/arm/hardware": sub };
    const top = system({ "products/arm/hardware": sub, "products/motor/hardware": items["products/motor/hardware"]! }, []);
    const sn = systemNetlist(top, (i) => all[i]);
    expect(sn.instances.map((i) => i.path).sort()).toEqual(["", "A1", "A1/A1", "A1/A2", "A2"]);
    // The main board's VBAT crosses into the cable inside the sub-assembly.
    expect(sn.nets.some((x) => x.members.some((m) => m.path === "A1/A1" && m.net === "VBAT") && x.members.some((m) => m.path === "A1/A2"))).toBe(true);
    const loop = system({ "products/loop/hardware": empty("x") }, []);
    expect(systemNetlist(loop, () => loop, { item: "products/loop/hardware" }).problems.some((p) => p.code === "item-cycle")).toBe(true);
  });

  it("a cable's block is a W, a board's an A (D0114; batch 32 g5: the Y harness's cable came in as A2)", () => {
    const cable = items["products/cable/hardware"]!, main = items["products/main/hardware"]!;
    expect(isCableDesign(cable)).toBe(true);
    expect(blockSymbol(cable.name, "c", boardInterface(cable), { cable: true }).symbol.fields["Reference"]).toBe("W");
    expect(blockSymbol(main.name, "m", boardInterface(main), { cable: false }).symbol.fields["Reference"]).toBe("A");
    // D0508: one connector pin per connector, its contacts as members; a cable's box in a light bus colour.
    const c = blockSymbol(cable.name, "c", boardInterface(cable), { cable: true }).symbol;
    expect(c.pins.every((p) => p.members && p.members.length > 0 && p.length === 0)).toBe(true);
    expect(c.graphics.find((g) => g.kind === "rect")).toMatchObject({ fill: "color", fillColor: "#1f3fbf33" });
    const sys = system({ "products/main/hardware": main, "products/cable/hardware": cable, "products/motor/hardware": items["products/motor/hardware"]! }, [], { cablesAsW: true });
    expect(systemBlocks(sys).map((b) => b.ref).sort()).toEqual(["A1", "A2", "W1"]);
  });

  it("the pin-count check compares a board's connector with the cable end it mates, not the far board (batch 32 g5)", () => {
    // A Y harness: board A's 8-pin J1 → W J1 (8); W J2 (2) → board B; W J3 (6) → board C. Conductors named as the boards' nets.
    const names = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];
    const board = (name: string, ns: string[]) => fromNetlist(name, part("J1", `Conn_01x0${ns.length}`) + part("U1", "X") + ns.map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join(""));
    const y = fromNetlist("Y harness", part("J1", "C8") + part("J2", "C2") + part("J3", "C6") + names.map((n, i) => net(n, `J1-${i + 1}`, i < 2 ? `J2-${i + 1}` : `J3-${i - 1}`)).join(""));
    const ys: Record<string, Project> = { a: board("Board A", names), y, b: board("Board B", names.slice(0, 2)), c: board("Board C", names.slice(2)) };
    const pins = (n: number, from: string, to: string, off = 0) => Array.from({ length: n }, (_, i) => [`${from}.${i + 1 + off}`, `${to}.${i + 1}`] as [string, string]);
    const good = system(ys, [...pins(8, "a:J1", "y:J1"), ...pins(2, "y:J2", "b:J1"), ...pins(6, "y:J3", "c:J1")], { cablesAsW: true });
    const sn = systemNetlist(good, (i) => ys[i]);
    const t = interconnectTable(good, sn, (i) => ys[i]);
    expect(t.connections.map((c) => [c.near.pinCount, c.far.pinCount, c.via])).toEqual([[8, 2, ["W1"]], [8, 6, ["W1"]]]);
    expect(interconnectProblems(t)).toEqual([]); // was: "J1 has 8 pins, J1 has 2" and "… has 6"
    // Board A's 8-pin header straight onto the 2-pin branch: a real mismatch, named by the cable end.
    const bad = system({ a: ys.a!, y }, pins(2, "a:J1", "y:J2"), { cablesAsW: true });
    const tb = interconnectTable(bad, systemNetlist(bad, (i) => ys[i]), (i) => ys[i]);
    expect(interconnectProblems(tb).map((p) => p.message)).toEqual(["A1 (Board A) J1 ↔ W1 (Y harness) J2: J1 has 8 pins, W1's J2 has 2"]);
    // Mated connectors (no cable) are still compared with each other.
    const mated = system({ a: ys.a!, b: ys.b! }, pins(2, "a:J1", "b:J1"));
    const tm = interconnectTable(mated, systemNetlist(mated, (i) => ys[i]), (i) => ys[i]);
    expect(interconnectProblems(tm).filter((p) => p.code === "pin-count-mismatch")).toHaveLength(1);
    // A cable plugged into another cable (batch 32 review, Y finding 7): W1's 2-pin J2 into a 3-pin cable's P1 warns,
    // once; into a 2-pin extension it doesn't.
    const three = fromNetlist("Motor cable", CABLE);
    const ext = fromNetlist("Extension", part("P1", "C2") + part("P2", "C2") + net("e1", "P1-1", "P2-1") + net("e2", "P1-2", "P2-2"));
    const cc: Record<string, Project> = { y, three, ext };
    const chained = system({ y, three }, pins(2, "y:J2", "three:P1"), { cablesAsW: true });
    const tc = interconnectTable(chained, systemNetlist(chained, (i) => cc[i]), (i) => cc[i]);
    const counts = interconnectProblems(tc).filter((p) => p.code === "pin-count-mismatch").map((p) => p.message);
    expect(counts).toEqual(["W1 (Y harness) J2 ↔ W2 (Motor cable) P1: W1's J2 has 2 pins, W2's P1 has 3"]);
    const fits = system({ y, ext }, pins(2, "y:J2", "ext:P1"), { cablesAsW: true });
    const tf = interconnectTable(fits, systemNetlist(fits, (i) => cc[i]), (i) => cc[i]);
    expect(interconnectProblems(tf).filter((p) => p.code === "pin-count-mismatch")).toEqual([]);
  });

  it("the system sheet exports to KiCad like any other", () => {
    const sys = system({ "products/main/hardware": items["products/main/hardware"]! }, []);
    const text = exportSheet(sys.sheets["r.kicad_sch"]!, sys);
    expect(text).toContain("Zhinu_Blocks:products_main");
    expect(text).toContain('"Zhinu_Item" "products/main/hardware"');
  });
});
