/** A servo's figures under load (Q0066), against its data sheet's ends and by hand between them. */
import { describe, expect, it } from "vitest";
import { servoData } from "./quick-servo.ts";
import { freeSpeed, jointAt, loadedAmps, missingFigures, servoAt, stallTorque, understood, withFigures } from "./servo-load.ts";

const PARAMS = "pulse=900u:2100u angle=0:120 speed=4.8:0.12,6:0.10 rest=6m moving=120m torque=4.8:0.1275,6:0.1471 stall=4.8:0.7,6:0.8 dead=10u";
const { data, wrong } = servoData({ "Zhinu.Sim.Params": PARAMS });

describe("a servo's figures under load", () => {
  it("reads them, and takes a straight line between the two voltages", () => {
    expect(wrong).toEqual([]);
    expect(missingFigures(data)).toEqual([]);
    expect(stallTorque(data, 6)).toBeCloseTo(147.1, 6);
    expect(stallTorque(data, 5.4)).toBeCloseTo((127.5 + 147.1) / 2, 6);
    expect(freeSpeed(data, 4.8)).toBeCloseTo(500, 6);
  });
  it("its current: without load the sheet's, at the stall torque the stall current, half way in the middle, either way round", () => {
    expect(loadedAmps(data, 6, 0, false)).toBeCloseTo(0.006, 9);
    expect(loadedAmps(data, 6, 0, true)).toBeCloseTo(0.12, 9);
    expect(loadedAmps(data, 6, 147.1, false)).toBeCloseTo(0.8, 9);
    expect(loadedAmps(data, 6, -73.55, false)).toBeCloseTo((0.006 + 0.8) / 2, 9);
    expect(loadedAmps(data, 6, 1000, false)).toBeCloseTo(0.8, 9); // never more than stalled
  });
  it("a missing figure is named, and no current is made up", () => {
    const { data: d } = servoData({ "Zhinu.Sim.Params": "pulse=900u:2100u angle=0:120 speed=6:0.1" });
    expect(missingFigures(d).map((f) => [f.key, f.needed])).toEqual([["torque", true], ["stall", false], ["rest", false]]);
    expect(loadedAmps(d, 6, 50, false)).toBeUndefined();
    expect(stallTorque(d, 6)).toBeUndefined();
  });
  it("the joint's place follows zero and way, and back", () => {
    const a = { zero: 30, way: -1 as const };
    expect(jointAt(a, 30) + 0).toBe(0);
    expect(jointAt(a, 90)).toBe(-60);
    expect(servoAt(a, jointAt(a, 77))).toBe(77);
  });
  it("reads a torque in the units data sheets have, and refuses every other", () => {
    const of = (x: string) => servoData({ "Zhinu.Sim.Params": withFigures("", { torque: `6:${x}` }) }).data.torque![0]![1];
    for (const x of ["0.147", "0.147Nm", "0.147 N·m", "0.147N.m", "0.147 N*m", "0.147N-m", "147mN·m", "147 mNm", "147N·mm", "147 Nmm", "14.7 N·cm", "14.7Ncm"]) expect(of(x), x).toBeCloseTo(0.147, 9);
    // 1 kgf is 9.80665 N; 1 ozf is 1/16 of 0.45359237 kgf; 1 in is 25.4 mm.
    for (const x of ["1.5kgcm", "1.5 kg·cm", "1.5kg-cm", "1.5 kgf·cm", "1.5kgf.cm", "1.5 Kg.cm"]) expect(of(x), x).toBeCloseTo(0.14709975, 6);
    for (const x of ["20.83oz·in", "20.83 oz-in", "20.83ozf·in"]) expect(of(x), x).toBeCloseTo((20.83 * 0.45359237 * 9.80665 * 0.0254) / 16, 6);
    for (const x of ["1.5kg/cm", "1.5kg", "1.5 lb·in", "0.147nm", "147m", "1.5k", "0.147J", "1.5 MN·m", "1,5"]) expect(() => withFigures("", { torque: `6:${x}` }), x).toThrow(/can't be read as its stall torque/);
    // A field typed in the schematic is read the same way.
    expect(servoData({ "Zhinu.Sim.Params": "torque=6:1.5kg·cm" }).data.torque![0]![1]).toBeCloseTo(0.14709975, 6);
    expect(servoData({ "Zhinu.Sim.Params": "torque=6:1.5kg" }).wrong).toEqual(["torque=6:1.5kg"]);
  });
  it("a unit after a space, or on some figures of a list only, refuses the figure: never a number without its unit", () => {
    const read = (s: string) => servoData({ "Zhinu.Sim.Params": s });
    expect(read("rest=6m torque=6:1.5 kg·cm dead=10u")).toEqual({ data: { rest: 0.006, dead: 0.00001 }, wrong: ["torque=6:1.5 kg·cm"] });
    expect(read("stall=6:800 mA rest=6m")).toEqual({ data: { rest: 0.006 }, wrong: ["stall=6:800 mA"] });
    expect(read("torque=4.8:1.3, 6:1.5 kg·cm").data).toEqual({});
    expect(read("kg·cm rest=6m")).toEqual({ data: { rest: 0.006 }, wrong: ["kg·cm"] });
    for (const x of ["4.8:1.3,6:1.5kg·cm", "4.8:1.3kg·cm, 6:1.5"]) {
      expect(read(`torque=${x.replace(" ", "")}`).wrong).toHaveLength(1);
      expect(() => withFigures("", { torque: x })).toThrow(/can't be read as its stall torque.*each/);
    }
    // The form takes spaces out, and a figure put right takes its stray words along.
    expect(withFigures("rest=6m torque=6:1.5 kg·cm dead=10u", { torque: "6:1.5 kg·cm" })).toBe("rest=6m torque=6:0.1471 dead=10u");
  });
  it("reads the other figures with their own units, and no others", () => {
    const f = (o: Record<string, string>) => servoData({ "Zhinu.Sim.Params": withFigures("", o) }).data;
    expect(f({ stall: "4.8V:700mA, 6V:0.8A", rest: "6mA", moving: "0.12 A" })).toEqual({ stall: [[4.8, 0.7], [6, 0.8]], rest: 0.006, moving: 0.12 });
    expect(f({ pulse: "900µs:2.1ms", angle: "0°:120°", speed: "4.8:0.12s,6:0.10 sec/60°", dead: "10us" })).toEqual({ pulse: [0.0009, 0.0021], angle: [0, 120], speed: [[4.8, 0.12], [6, 0.1]], dead: 0.00001 });
    for (const o of [{ stall: "6:0.8N" }, { rest: "6V" }, { speed: "6:100rpm" }, { pulse: "900:2100Hz" }, { stall: "6A:0.8" }] as Record<string, string>[]) expect(() => withFigures("", o), JSON.stringify(o)).toThrow(/can't be read/);
  });
  it("says a typed torque back, so that one in the wrong unit is seen", () => {
    expect(understood("torque", "4.8:1.3kg·cm,6:1.5kg·cm")).toEqual({ text: "4.8 V: 0.127 N·m = 1.3 kg·cm; 6 V: 0.147 N·m = 1.5 kg·cm" });
    expect(understood("torque", "6:1.5")).toEqual({ text: "6 V: 1.5 N·m = 15.3 kg·cm" });
    expect(understood("torque", "6:1.5kg").wrong).toMatch(/can't be read/);
    expect(understood("torque", " ")).toEqual({});
  });
  it("puts figures into a part's field, changes and takes them away, and refuses what can't be read", () => {
    expect(withFigures("a=1 torque=6:0.1", { torque: "6: 0.2", dead: "10u" })).toBe("a=1 torque=6:0.2 dead=10u");
    expect(withFigures("a=1 torque=6:0.1", { torque: "" })).toBe("a=1");
    expect(() => withFigures("", { torque: "strong" })).toThrow(/stall torque.*write it like/);
    expect(() => withFigures("", { colour: "1" })).toThrow(/isn't one of a servo's figures/);
  });
});
