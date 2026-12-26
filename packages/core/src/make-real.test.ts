/** Make it real (D0540): what is done, what is next. */
import { describe, expect, it } from "vitest";
import { makeReal, type RealFacts, realText } from "./make-real.ts";

const empty: RealFacts = { parts: { count: 3, none: ["R1", "D1"], lost: [] }, inCase: [] };
const all: RealFacts = {
  breadboard: { danger: [], differs: [], left: [] }, parts: { count: 3, none: [], lost: [] }, layout: { missing: [], beside: [], unrouted: [] },
  check: { errors: 0, warnings: 0, old: false }, fab: { old: false }, inCase: [{ id: "box", name: "Box", others: 2 }],
};
const state = (f: RealFacts) => Object.fromEntries(makeReal(f).map((s) => [s.key, s.state]));

describe("make it real", () => {
  it("starts with the breadboard, and says what each step waits for", () => {
    const s = makeReal(empty);
    expect(s.map((x) => x.state)).toEqual(["next", ...Array(6).fill("later")]);
    expect(s.find((x) => x.key === "footprints")).toMatchObject({ says: "No footprint: R1, D1", ref: "R1", open: "part" });
    expect(s.find((x) => x.key === "board")).toMatchObject({ says: "No board yet", open: "startBoard" });
    expect(realText(s)).toContain("1. Breadboard: next. Not laid out yet.");
  });

  it("all done: nothing is next", () => {
    expect(new Set(Object.values(state(all)))).toEqual(new Set(["done"]));
    expect(makeReal(all).find((x) => x.key === "case")).toMatchObject({ item: "box", says: "In Box with 2 other parts" });
  });

  it("goes back to a step that isn't right any more", () => {
    expect(state({ ...all, breadboard: { danger: ["5 V on a 3.3 V pin"], differs: [], left: [] } })).toMatchObject({ breadboard: "next", footprints: "done" });
    expect(state({ ...all, layout: { missing: ["R2"], beside: [], unrouted: [] } })).toMatchObject({ board: "next", tracks: "later", check: "later" });
    expect(state({ ...all, layout: { missing: [], beside: ["R2"], unrouted: [] } })).toMatchObject({ board: "next", tracks: "later", check: "later" });
    expect(state({ ...all, layout: { missing: [], beside: [], unrouted: ["GND"] } })).toMatchObject({ tracks: "next" });
    expect(state({ ...all, check: { errors: 0, warnings: 0, old: true } })).toMatchObject({ check: "next" });
    expect(state({ ...all, check: { errors: 2, warnings: 0, old: false } })).toMatchObject({ check: "next" });
    expect(state({ ...all, layout: { missing: [], beside: [], unrouted: [], shorts: ["VIN and VOUT"] } })).toMatchObject({ tracks: "next" });
    expect(makeReal({ ...all, check: { errors: 0, warnings: 0, old: false, partial: true } }).find((x) => x.key === "check")).toMatchObject({ state: "next", says: "Only a part of it was run: run all of it" });
    expect(state({ ...all, fab: { old: true } })).toMatchObject({ files: "next" });
  });

  it("never calls done what it can't look into, or what has no board", () => {
    expect(state({ ...all, layout: { foreign: true, missing: [], beside: [], unrouted: [] } })).toMatchObject({ tracks: "next" });
    const { layout: _l, ...none } = all;
    expect(state(none)).toMatchObject({ board: "next", tracks: "later", check: "later", files: "later", case: "later" });
    expect(state({ ...all, parts: { count: 0, none: [], lost: [] } })).toMatchObject({ footprints: "next" });
  });
});
