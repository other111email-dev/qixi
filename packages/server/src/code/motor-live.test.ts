/** The example Knob motor in a live run (Q0150): the sketch in the emulated Uno, a DRV8833, and the motor of Pololu's page. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardsOf, buildSpice, FIRMWARE_CLOCK_HZ as HZ, type Project, type QuickNetlist, quickNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { beforeAll, describe, expect, it } from "vitest";
import { stretchCircuit } from "../sim/stretch.ts";
import { LiveRun } from "./live-run.ts";

const REPO = join(import.meta.dirname, "../../../..");
const hex = readFileSync(join(REPO, "fixtures/firmware/knob-motor.hex"), "utf8");
let project: Project, net: QuickNetlist;
beforeAll(async () => {
  const dir = join(REPO, "fixtures/kicad/knob_motor");
  project = await importKicadSchematic("knob_motor.kicad_sch", async (f) => readFileSync(join(dir, f), "utf8"));
  net = quickNetlist(project, boardsOf(project)[0]!.symbol);
});
const start = (n = net) => new LiveRun({ id: "t", program: "t", hex, net: n, lines: [], vars: [], notes: [] });
const to = (r: LiveRun, t: number) => { r.run(t * HZ, false, false); return r.state("paused", 1); };
/** By hand: at duty d the mean voltage is 6·d; less friction's 0.04 A in the winding, over the back voltage. */
const R = 6 / 0.36, W = (270 * Math.PI) / 30, K = (6 - R * 0.04) / W;
const rpm = (d: number) => ((6 * d - 0.04 * R) / K) * (30 / Math.PI);

describe("the example Knob motor", () => {
  it("says where the numbers are from, that the stall values are theoretical, and what it doesn't know", () => {
    expect(net.parts.map((p) => p.kind).sort()).toEqual(["C", "C", "C", "driver", "motor", "pot"]);
    const said = net.notes.join("\n");
    expect(said).toMatch(/M1's numbers are from: the maker's specification page for Pololu item 1098, pololu\.com\/product\/1098\/specs, read 2026-12-28/);
    expect(said).toMatch(/M1's stall current, stall torque are given as: theoretical/);
    expect(said).toMatch(/M1's own inertia isn't given/);
    expect(said).toMatch(/BT1: no inner resistance is given/);
    expect(said).not.toMatch(/left out|contradict/);
  });

  it("turns as fast as the knob says", () => {
    // 0.3 s is six of its time constants: a quarter of a per cent is left.
    const r = start();
    const half = to(r, 0.3).parts["M1"]!.motor!;
    // map() rounds 127.5 down: 127 of 255 low.
    expect(half.rpm! / rpm(127 / 255)).toBeGreaterThan(0.98);
    expect(half.rpm! / rpm(127 / 255)).toBeLessThan(1.01);
    r.input("RV1", { kind: "position", value: 1 });
    const full = to(r, 0.7).parts["M1"]!.motor!;
    expect(full.rpm!).toBeCloseTo(270 - (0.04 * 0.36) / K * (30 / Math.PI), 0);
    expect(full.amps!).toBeCloseTo(0.04, 3);
    expect(r.state("paused", 1).parts["U1"]!.driver).toEqual({ does: { A: "forward", B: "coast" } });
    const [speed, amps] = r.traces(0, 0.7, ["speed(M1)", "I(M1)"], 400);
    expect([speed!.unit, amps!.unit]).toEqual(["rpm", "A"]);
    expect(Math.max(...speed!.y)).toBeCloseTo(full.rpm!, 0);
  });

  it("stands at the knob's end, and going back in time brings the same", () => {
    const r = start();
    to(r, 0.5);
    r.input("RV1", { kind: "position", value: 0 });
    // The circuit is worked out up to this very moment now, which the state before needn't be.
    const turned = r.state("paused", 1).parts["M1"]!.motor!;
    expect(turned.rpm!).toBeGreaterThan(100);
    expect(to(r, 1).parts["M1"]!.motor!.rpm).toBe(0);
    r.goTo(0.5 * HZ);
    expect(r.state("paused", 1).parts["M1"]!.motor!).toEqual(turned);
  });

  it("full SPICE gets the same parts and starts at the motor's speed", () => {
    const r = start();
    to(r, 0.5);
    const at = r.startAt(0.4), n = buildSpice(project, { readFirmware: () => hex });
    expect(n.missing.filter((m) => m.ref !== "A1")).toEqual([]);
    const w = at.motors["M1"]!;
    expect(w).toBeGreaterThan(5);
    const { lines } = stretchCircuit({ elements: n.elements }, { nets: at.nets, motors: at.motors, inputs: at.turned, quick: net });
    expect(lines.join()).toContain(`v(XM1.x)=${Number(w.toPrecision(9))}`);
  });

  it("a motor without its numbers stands still and says which are missing", () => {
    const r = start({ ...net, parts: net.parts.map((p) => (p.kind === "motor" ? { ...p, data: { volts: 6 } } : p)) });
    expect(to(r, 0.1).parts["M1"]!.motor).toEqual({ why: "no-load speed, no-load current, stall current, stall torque aren't given" });
  });
});

/** The example `name`, one part's fields changed. */
async function changed(name: string, ref?: string, by?: (f: Record<string, string>) => void, libId?: string) {
  const dir = join(REPO, "fixtures/kicad", name), p = await importKicadSchematic(`${name}.kicad_sch`, async (f) => readFileSync(join(dir, f), "utf8"));
  const s = ref === undefined ? undefined : Object.values(p.sheets).flatMap((d) => d.symbols).find((x) => x.fields["Reference"] === ref || x.annotations.some((a) => a.reference === ref))!;
  if (s && by) by(s.fields as Record<string, string>);
  // The same part and pins, by another symbol's name.
  if (s && libId) for (const d of Object.values(p.sheets)) if (d.libSymbols[s.libId]) { d.libSymbols[libId] = { ...d.libSymbols[s.libId]!, libId }; s.libId = libId; break; }
  return { net: quickNetlist(p, boardsOf(p)[0]!.symbol), spice: buildSpice(p) };
}
const blank = (f: Record<string, string>) => { for (const k of Object.keys(f)) if (/current|speed|torque|voltage|ratio|Figures/i.test(k)) delete f[k]; };

describe("what is a motor", () => {
  it("is never told by a part's Value: an LED and a battery called after one stay what they are", async () => {
    const was = await changed("knob_dimmer"), led = was.net.parts.find((p) => p.kind === "D")!.ref!;
    const now = await changed("knob_dimmer", led, (f) => { f["Value"] = "Motor on"; });
    expect(now.net.parts).toEqual(was.net.parts);
    expect(now.net.notes.join()).not.toMatch(/doesn't turn/);
    expect(now.spice.missing).toEqual(was.spice.missing);
    expect(now.spice.elements.find((e) => e.ref === led)!.lines).toEqual(was.spice.elements.find((e) => e.ref === led)!.lines);
    const battery = await changed("knob_motor", "BT1", (f) => { f["Value"] = "Motor battery"; });
    expect(battery.net.parts).toEqual(net.parts);
    expect(battery.net.fixed).toEqual(net.fixed);
  });

  it("without its numbers is calculated as its own model where the live run knows that, and open where not", async () => {
    const r = await changed("knob_motor", "M1", (f) => { blank(f); Object.assign(f, { "Sim.Device": "R", "Sim.Params": "r=16", "Sim.Pins": "1=+ 2=-" }); });
    expect(r.net.parts.find((p) => p.ref === "M1")).toMatchObject({ kind: "R", ohms: 16 });
    expect(r.net.notes.join("\n")).toMatch(/M1 doesn't turn here: .*aren't given\. It is calculated as its own model, a resistor/);
    const open = await changed("knob_motor", "M1", blank);
    expect(open.net.parts.find((p) => p.ref === "M1")).toMatchObject({ kind: "motor" });
    expect(open.net.notes.join("\n")).toMatch(/M1 doesn't turn here/);
  });

  it("is no part that something else models, whatever single field of a motor's it has", async () => {
    // A resistor, an LED and a capacitor of the examples; the rest put in R1's place: a fuse, a switch and a generic battery.
    const first = await changed("knob_dimmer"), refOf = (kind: string) => first.net.parts.find((p) => p.kind === kind)!.ref!;
    const cases: [string, string, (f: Record<string, string>) => void, string?][] = [
      ["knob_dimmer", refOf("R"), () => {}], ["knob_dimmer", refOf("D"), () => {}], ["knob_motor", "C1", () => {}],
      ["knob_dimmer", refOf("R"), (f) => { f["Value"] = "1A"; }, "Device:Fuse"],
      ["knob_dimmer", refOf("R"), (f) => { f["Value"] = "SPST"; }, "Switch:SW_SPST"],
      ["knob_motor", "BT1", () => {}],
    ];
    for (const [name, ref, by, lib] of cases) {
      const was = await changed(name, ref, by, lib);
      for (const [field, text] of [["Stall current", "2 A"], ["No-load current", "20 mA"], ["Stall torque", "1 N·m"], ["No-load speed", "270 rpm"]]) {
        const now = await changed(name, ref, (f) => { by(f); f[field!] = text!; }, lib);
        expect(now.net.parts, `${ref} ${field}`).toEqual(was.net.parts);
        expect(now.net.fixed, `${ref} ${field}`).toEqual(was.net.fixed);
        expect(now.net.notes, `${ref} ${field}`).toEqual(was.net.notes);
        expect(now.spice.elements.map((e) => e.lines), `${ref} ${field}`).toEqual(was.spice.elements.map((e) => e.lines));
      }
    }
  });

  it("is a part of any symbol with all five numbers, and one nothing else models says which are missing", async () => {
    const other = (by: (f: Record<string, string>) => void) => changed("knob_motor", "M1", (f) => { f["Value"] = "N20"; by(f); }, "Mine:N20");
    const all = await other(() => {});
    expect(all.net.parts.find((p) => p.ref === "M1")).toEqual(net.parts.find((p) => p.ref === "M1"));
    const some = await other((f) => { delete f["Stall current"]; });
    expect(some.net.notes.join("\n")).toMatch(/M1 doesn't turn here: stall current isn't given/);
    expect(some.spice.missing.find((m) => m.ref === "M1")!.why).toMatch(/stall current isn't given/);
  });

  it("a battery without simulation settings is left out and said so, never a diode, whatever its Value", async () => {
    for (const value of ["6V", "BAT 9V", "BAT1", "BAT 3V7", "VBAT 6V", "BAT-18650"]) {
      const r = await changed("knob_motor", "BT1", (f) => { for (const k of Object.keys(f)) if (/^(Zhinu\.)?Sim\./.test(k)) delete f[k]; f["Value"] = value; }, "Device:Battery");
      expect(r.net.parts.filter((p) => p.ref === "BT1"), value).toEqual([]);
      expect(r.net.fixed["VBAT"], value).toBeUndefined();
      expect(r.net.notes, value).toContain(`BT1 (${value}) is left out: the quick circuit has no model for it. Its pins are open here.`);
    }
    // A real diode of that name still gets one, here in the LED's place.
    const led = (await changed("knob_dimmer")).net.parts.find((p) => p.kind === "D")!.ref!;
    for (const value of ["BAT54", "BAT-54", "BAT 85"]) {
      const r = await changed("knob_dimmer", led, (f) => { for (const k of Object.keys(f)) if (/^(Zhinu\.)?Sim\./.test(k)) delete f[k]; f["Value"] = value; }, "Device:D");
      expect(r.net.parts.find((p) => p.ref === led), value).toMatchObject({ kind: "D", led: false });
    }
  });

  it("stays a motor when its Value speaks of a servo, a buzzer or a button", async () => {
    for (const value of ["DC motor for servo arm", "Motor with buzzer", "Motor, push button on top", "Motor and LED"]) {
      const r = await changed("knob_motor", "M1", (f) => { f["Value"] = value; });
      expect(r.net.parts, value).toEqual(net.parts);
      const still = await changed("knob_motor", "M1", (f) => { blank(f); f["Value"] = value; });
      expect(still.net.parts.find((p) => p.ref === "M1"), value).toMatchObject({ kind: "motor" });
    }
  });

  it("has its numbers' tolerances said", () => {
    expect(net.notes.join("\n")).toMatch(/no-load speed is given as: typical ±20 %/);
    expect(net.notes.join("\n")).toMatch(/no-load current is given as: typical ±50 %/);
  });
});

it("a supply outside the driver's range is said before the run, in it, and in full SPICE", async () => {
  const at = (v: number) => changed("knob_motor", "BT1", (f) => { f["Sim.Params"] = `dc=${v}`; });
  const high = await at(24), said = /U1: 24 V at its supply pin may damage a real one for good: its sheet recommends 2\.7 to 10\.8 V, and 11\.8 V is the absolute maximum/;
  expect(high.net.notes.join("\n")).toMatch(said);
  expect(high.spice.warnings.join("\n")).toMatch(said);
  expect(to(start(high.net), 0.01).parts["U1"]!.warning).toMatch(/24 V at its supply pin/);
  expect((await at(11.81)).net.notes.join("\n")).toMatch(/U1: 11\.81 V at its supply pin may damage/);
  expect((await at(11)).net.notes.join("\n")).toMatch(/11 V at its supply pin is too much/);
  expect(net.notes.join("\n")).not.toMatch(/at its supply pin/);
  expect(net.notes.join("\n")).toMatch(/off here under 2\.6 V at VM, the most its sheet gives/);
  const low = await at(2);
  expect(low.net.notes.join("\n")).toMatch(/2 V at its supply pin is too little/);
  expect(to(start(low.net), 0.01).parts["U1"]!.driver!.why).toMatch(/under 2\.6 V, the most its sheet gives/);
});
