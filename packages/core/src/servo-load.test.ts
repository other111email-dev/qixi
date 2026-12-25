/** A servo's figures under load (Q0066), against its data sheet's ends and by hand between them. */
import { describe, expect, it } from "vitest";
import { servoData } from "./quick-servo.ts";
import { freeSpeed, jointAt, loadedAmps, missingFigures, servoAt, stallTorque, withFigures } from "./servo-load.ts";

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
  it("puts figures into a part's field, changes and takes them away, and refuses what can't be read", () => {
    expect(withFigures("a=1 torque=6:0.1", { torque: "6: 0.2", dead: "10u" })).toBe("a=1 torque=6:0.2 dead=10u");
    expect(withFigures("a=1 torque=6:0.1", { torque: "" })).toBe("a=1");
    expect(() => withFigures("", { torque: "strong" })).toThrow(/stall torque.*write it like/);
    expect(() => withFigures("", { colour: "1" })).toThrow(/isn't one of a servo's figures/);
  });
});
