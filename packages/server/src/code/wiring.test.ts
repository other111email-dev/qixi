import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeNetlist, potStart } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { expect, test } from "vitest";
import { breadboardConnect, checkWiring, wrongEnds, layOut, ledColour, pointFor, unoConnect, wiringParts } from "./wiring.ts";
import { libraryShapes, withShape } from "./wiring-shapes.ts";

const read = (name: string) => {
  const dir = join(import.meta.dirname, "../../../../fixtures/kicad", name);
  return importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(dir, f), "utf8"));
};
const load = async (name: string) => {
  const p = await read(name);
  return wiringParts(p, computeNetlist(p));
};

test.each(["knob_dimmer", "knob_servo", "sim_uno"])("%s on a breadboard is the same circuit as its schematic", async (name) => {
  const { parts, notes } = await load(name);
  const l = layOut(parts), all = [...parts, l.breadboard];
  expect(checkWiring(l.wiring, all)).toEqual([]);
  expect([...notes, ...l.notes]).toEqual([]);
  expect(l.wiring.parts.map((p) => p.ref).sort()).toEqual(all.map((p) => p.ref).sort());
  // No hole or socket takes two wires.
  const ends = l.wiring.wires.flatMap((w) => [w.from, w.to]).map((e) => `${e.ref} ${e.point}`);
  expect(new Set(ends).size).toBe(ends.length);
});

test.each(["sim_opamp", "sim_verilog", "buses", "reused_sheet"])("%s, with chips or several sheets, is the same circuit too", async (name) => {
  const { parts } = await load(name), l = layOut(parts), all = [...parts, l.breadboard];
  expect(checkWiring(l.wiring, all)).toEqual([]);
});

test("the check sees a wire taken away and a wire in the wrong column", async () => {
  const { parts } = await load("knob_dimmer");
  const l = layOut(parts), all = [...parts, l.breadboard];
  const signal = l.wiring.wires.findIndex((w) => w.from.point === "A0");
  expect(signal).toBeGreaterThanOrEqual(0);
  expect(checkWiring({ ...l.wiring, wires: l.wiring.wires.filter((_, i) => i !== signal) }, all).length).toBeGreaterThan(0);
  const other = l.wiring.wires.find((w) => w.from.point === "D9")!.to;
  expect(checkWiring({ ...l.wiring, wires: l.wiring.wires.map((w, i) => (i === signal ? { ...w, to: other } : w)) }, all).join()).toContain("Joined here");
});

test("library shapes give the connection points, and one that can't be read is said and left out", async () => {
  const kb = mkdtempSync(join(tmpdir(), "wiring-shapes-"));
  try {
    const put = (name: string, connect: unknown) => {
      const dir = join(kb, "libraries/shared", name);
      mkdirSync(join(dir, "views/3d/derived"), { recursive: true });
      writeFileSync(join(dir, "README.md"), `---\nid: shared-${name.toLowerCase()}\nkind: cell\n---\n`);
      writeFileSync(join(dir, "views/3d/connect.json"), JSON.stringify(connect));
      writeFileSync(join(dir, "views/3d/derived/body.step"), "");
    };
    const up = [0, 0, 1];
    // An LED whose origin is its anode, a board with its first GND at the far side, a breadboard with gaps in its rails.
    put("LED-5mm", { schemaVersion: 1, points: { A: { at: [0, 0, 0], out: up }, K: { at: [2.54, 0, 0], out: up } }, light: { body: "body", colour: "#ff3a22" } });
    const uno = unoConnect().points;
    put("Uno-R3-board", { schemaVersion: 1, points: { ...uno, "+5V": uno["5V"], GND: uno["GND3"], GND2: uno["GND"], GND3: uno["GND2"] } });
    const bb = Object.fromEntries(Object.entries(breadboardConnect(30).points).filter(([n]) => !/^j?[+-](5|11|17|23|2[6-9]|30)$/.test(n)));
    put("Breadboard", { schemaVersion: 1, points: bb });
    put("Pot-9mm", { schemaVersion: 1, points: "none" });
    const notes: string[] = [], shapes = libraryShapes(kb, notes);
    expect([...shapes.keys()].sort()).toEqual(["board", "breadboard", "led"]);
    expect(notes.join()).toContain("Pot-9mm");
    const { parts } = await load("knob_dimmer"), mine = parts.map((p) => withShape(p, shapes));
    expect(mine.find((p) => p.kind === "led")!.shape).toEqual({ title: "LED-5mm", files: ["libraries/shared/LED-5mm/views/3d/derived/body.step"], cell: "shared-led-5mm" });
    expect(mine.find((p) => p.kind === "pot")!.shape).toBeUndefined();
    // A library as committed has no built files: still the library's shape.
    rmSync(join(kb, "libraries/shared/LED-5mm/views/3d/derived"), { recursive: true });
    expect(libraryShapes(kb, []).get("led")!.shape).toEqual({ title: "LED-5mm", files: [], cell: "shared-led-5mm" });
    const l = layOut(mine, () => shapes.get("breadboard")!.connect);
    expect(checkWiring(l.wiring, [...mine, l.breadboard])).toEqual([]);
    // Ground comes from the socket nearest the front rail.
    const ground = l.wiring.wires.filter((w) => w.from.point.startsWith("GND")).map((w) => mine.find((p) => p.kind === "board")!.connect.points[w.from.point]!.at[1]);
    expect(ground).toEqual([2.54]);
  } finally {
    rmSync(kb, { recursive: true, force: true });
  }
});

test("a push button with four legs stands over the gap, turned a quarter, and joins nothing wrongly", async () => {
  const { parts } = await load("knob_dimmer"), up: [number, number, number] = [0, 0, 1];
  // In place of R1, with legs 6.5 by 4.5 mm apart, two on each contact.
  const mine = parts.map((p) => (p.ref === "R1" ? { ...p, kind: "button" as const, connect: { schemaVersion: 1 as const, points: { "1": { at: [0, 0, 0] as [number, number, number], out: up }, "2": { at: [0, 4.5, 0] as [number, number, number], out: up }, "1b": { at: [6.5, 0, 0] as [number, number, number], out: up }, "2b": { at: [6.5, 4.5, 0] as [number, number, number], out: up } } } } : p));
  const l = layOut(mine);
  expect(l.wiring.parts.find((p) => p.ref === "R1")!.turn).toBe(90);
  expect(l.notes).toEqual([]);
  expect(checkWiring(l.wiring, [...mine, l.breadboard])).toEqual([]);
});

test("a knob starts where the run starts it, half way when the schematic doesn't say, and stands right of the LED", async () => {
  const { parts } = await load("knob_dimmer");
  expect(parts.map((p) => p.start).filter((x) => x !== undefined)).toEqual([0.2]);
  expect([potStart({}), potStart({ "Zhinu.Sim.Params": "r=10k" }), potStart({ "Zhinu.Sim.Params": "position=0" }), potStart({ "Zhinu.Sim.Params": "position=x" })]).toEqual([0.5, 0.5, 0, 0.5]);
  const x = (ref: string) => l.wiring.parts.find((p) => p.ref === ref)!.at[0], l = layOut(parts);
  expect(x("RV1") - x("D1")).toBeGreaterThan(12);
});

test("a servo stands beside the breadboard, its plug wired to the pin, the 5 V and the ground of the schematic", async () => {
  const { parts } = await load("knob_servo"), l = layOut(parts);
  const m = parts.find((p) => p.ref === "M1")!;
  expect(m.kind).toBe("servo");
  expect(parts.find((p) => p.ref === "BZ1")!.kind).toBe("buzzer");
  expect(m.pins.map((p) => [p.point, p.net?.replace(/^\//, "")])).toEqual(expect.arrayContaining([["PWM", "SERVO"], ["+", "+5V"], ["-", "GND"]]));
  // Its arm turns by degrees about the shaft; without a rest angle in its fields it is drawn at 0.
  expect(m.connect.moving).toMatchObject([{ body: "arm", kind: "turn", from: 0, to: 180 }]);
  const ends = l.wiring.wires.filter((w) => w.from.ref === "M1" || w.to.ref === "M1");
  expect(ends).toHaveLength(3);
  expect(ends.find((w) => w.net.endsWith("SERVO"))).toMatchObject({ from: { ref: "A1", point: "D9" }, to: { ref: "M1", point: "PWM" } });
  // A wire taken off its plug is noticed.
  expect(checkWiring({ ...l.wiring, wires: l.wiring.wires.filter((w) => w !== ends[0]) }, [...parts, l.breadboard]).length).toBeGreaterThan(0);
});

test.each([["2", "+", "3", "-"], ["2", "-", "3", "+"], ["1", "-", "2", "+"], ["7", "~", "1", "~"], ["1", "2", "2", "1"], ["+", "+", "-", "-"]])("a buzzer whose pins are %s (%s) and %s (%s) has a leg each, with no wire to spare", async (n1, name1, n2, name2) => {
  const project = await read("knob_servo");
  const lib = Object.values(project.sheets).flatMap((d) => Object.values(d.libSymbols)).find((l) => /buzzer/i.test(l.libId))!;
  Object.assign(lib.pins[0]!, { number: n1, name: name1 });
  Object.assign(lib.pins[1]!, { number: n2, name: name2 });
  const { parts } = wiringParts(project, computeNetlist(project)), z = parts.find((p) => p.ref === "BZ1")!, l = layOut(parts);
  expect(z.pins.map((p) => pointFor(z.connect, p)).sort()).toEqual(["+", "-"]);
  if (/[+-]/.test(name1)) for (const q of z.pins) expect(q.point).toBe(q.name);
  expect(checkWiring(l.wiring, [...parts, l.breadboard])).toEqual([]);
});

test("a motor is no buzzer because its Value has the word", async () => {
  const project = await read("knob_motor"), m1 = () => wiringParts(project, computeNetlist(project)).parts.find((p) => p.ref === "M1")!;
  const was = m1().kind;
  Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations.some((a) => a.reference === "M1"))!.fields["Value"] = "Motor with buzzer";
  expect(m1().kind).toBe(was);
});

test("a servo and a buzzer that are wired to nothing leave no wires", async () => {
  const { parts } = await load("knob_servo");
  const all = parts.map((p) => (p.ref === "M1" || p.ref === "BZ1" ? { ...p, pins: p.pins.map(({ net: _, ...q }) => q) } : p)), l = layOut(all);
  expect(l.wiring.parts.map((p) => p.ref)).not.toContain("BZ1");
  expect(l.wiring.parts.map((p) => p.ref)).not.toContain("M1");
  expect(l.wiring.wires.filter((w) => /SERVO|TONE/.test(w.net))).toEqual([]);
  expect(checkWiring(l.wiring, [...all.filter((p) => p.ref !== "M1" && p.ref !== "BZ1"), l.breadboard])).toEqual([]);
});

test("an LED's colour comes from its Color field, else from a colour's name in its value", () => {
  expect(ledColour({ Value: "LED" })).toBeUndefined();
  expect(ledColour({ Value: "LED_Green" })).toBe("#2fd84a");
  expect(ledColour({ Value: "infrared" })).toBeUndefined();
  expect(ledColour({ Value: "LED_Green", Color: "Blue" })).toBe("#3a7bff");
  expect(ledColour({ Value: "LED", Colour: "#12ab34" })).toBe("#12ab34");
});

test("1b: a wire someone wrote ends only at a real point of its net, and the answer says which there are", async () => {
  const { parts } = await load("knob_servo"), l = layOut(parts), all = [...parts, l.breadboard];
  expect(wrongEnds(l.wiring, all)).toEqual([]);
  const i = l.wiring.wires.findIndex((w) => w.to.ref === "M1" && w.to.point === "PWM"), net = l.wiring.wires[i]!.net;
  const to = (ref: string, point: string, n = net) => wrongEnds({ ...l.wiring, wires: l.wiring.wires.map((w, k) => (k === i ? { ...w, net: n, to: { ref, point } } : w)) }, all).join("; ");
  expect(to("M1", "1")).toMatch(/ends at M1 1, which isn't there\. M1 has PWM, \+, -/);
  expect(to("M1", "+")).toMatch(/which is on .*5V\. For .*SERVO these are free or its own: .*M1 PWM/);
  expect(to("M9", "PWM")).toMatch(/there is no M9 here/);
  expect(to("BB1", "z99")).toMatch(/BB1's holes are a to j/);
  expect(to("RV1", "2")).toMatch(/a leg: a wire goes into a hole, a socket or a plug/);
  expect(to("M1", "PWM", "NOT_A_NET")).toMatch(/the schematic has no net NOT_A_NET/);
  // A hole nothing of the net is in.
  expect(to("BB1", "a30")).toMatch(/a row with nothing else in it/);
  expect(checkWiring({ ...l.wiring, wires: [...l.wiring.wires, { ...l.wiring.wires[i]!, to: { ref: "RV1", point: "2" } }] }, all).join()).toMatch(/RV1's leg 2, where nothing takes a wire/);
});
