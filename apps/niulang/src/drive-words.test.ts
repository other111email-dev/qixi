import type { SweepReport } from "@niulang/core";
import { describe, expect, it } from "vitest";
import { sweepFound } from "./drive-words.ts";

const step = (value: number, clash: boolean) => ({ value, clashes: clash ? [{ a: "a", b: "b", aAlias: "Blade A", bAlias: "Blade B", volume: 1 }] : [], touching: [], exact: clash });
const report = (values: [number, boolean][], pair?: Partial<SweepReport["pairs"][number]>): SweepReport => ({
  assembly: "hinge", label: "Blade B angle", unit: "°", tolerance: 0.01, steps: values.map(([v, c]) => step(v, c)),
  pairs: pair ? [{ a: "a", b: "b", aAlias: "Blade A", bAlias: "Blade B", ranges: [], most: { value: 0, volume: 1 }, ...pair }] : [],
  timing: { fastMs: 0, exactMs: 0, exactSteps: 0, totalMs: 0 }, text: "",
});

describe("the Drive row's sweep in words (D0119)", () => {
  it("first contact going From → To", () => {
    const f = sweepFound("k", report([[0, false], [30, false], [60, true]], { ranges: [[60, 60]], firstContact: 41.08 }), 0, 60);
    expect(f).toMatchObject({ contact: 41.08, text: "Clash at 41.08° (Blade A and Blade B)" });
  });
  it("clashing from the start: where it comes clear", () => {
    const f = sweepFound("k", report([[-60, true], [-30, false], [0, false]], { ranges: [[-60, -60]], clearsAt: -41.08 }), -60, 0);
    expect(f).toMatchObject({ contact: -41.08, text: "Clash until -41.08° (Blade A and Blade B)" });
  });
  it("clear all the way", () => {
    expect(sweepFound("k", report([[0, false], [60, false]]), 0, 60)).toMatchObject({ text: "No clash from 0° to 60°" });
    expect(sweepFound("k", report([[0, false], [60, false]]), 0, 60).contact).toBeUndefined();
  });
});
