/** A walkthrough that builds an assembly up (batch 49 item 9): where parts lie, the way they take, what order fits. */
import { describe, expect, it } from "vitest";
import type { Transform, Vec3 } from "./format.ts";
import { add, dist, len } from "./geom.ts";
import { alongWay, walkAt, walkPlan, walkPoses, layBeside, orderIssues, standsFirst, wayKey } from "./walkthrough-build.ts";
import { type Box3, WalkStep } from "./walkthrough.ts";

const at = (x: number, y: number, z: number): Transform => ({ translate: [x, y, z], rotate: [0, 0, 0, 1] });
const inst = (id: string, alias: string, t = at(0, 0, 0)) => ({ id, alias, transform: t });
/** A box, its lid, two pins through the lid. */
const parts = [inst("p1", "Pin"), inst("box", "Box"), inst("lid", "Lid"), inst("p2", "Pin 2")];
const boxes: Record<string, Box3> = { box: { min: [0, 0, 0], max: [80, 40, 30] }, lid: { min: [0, 0, 30], max: [80, 40, 34] }, p1: { min: [3, 16, 20], max: [11, 24, 37] }, p2: { min: [69, 16, 20], max: [77, 24, 37] } };
const step = (s: Partial<WalkStep> & { id: string }): WalkStep => WalkStep.parse({ text: "", ...s });
const steps = [step({ id: "all" }), step({ id: "a", parts: ["box"] }), step({ id: "b", parts: ["lid"], direction: [0, 0, 1] }), step({ id: "c", parts: ["p1", "p2"], direction: [0, 0, 1] }), step({ id: "end" })];
const plan = walkPlan(parts, boxes, steps);
const shown = (u: Record<string, number>) => { const pose = walkPoses(parts, plan, u); return Object.fromEntries(parts.map((p) => { const by = pose[p.id]?.translate ?? [0, 0, 0] as Vec3, b = boxes[p.id]!; return [p.id, { min: add(b.min, by), max: add(b.max, by) }]; })) as Record<string, Box3>; };
const meet = (a: Box3, b: Box3) => [0, 1, 2].every((k) => a.min[k]! < b.max[k]! - 1e-6 && b.min[k]! < a.max[k]! - 1e-6);

describe("where parts lie before their turn", () => {
  it("the largest part of the first step stands in its place; the others lie beside it on its floor, apart from each other", () => {
    expect(standsFirst(steps)).toEqual(["box"]);
    const now = Object.entries(shown(walkAt(plan, steps, 0)));
    for (const [id, b] of now) expect(b.min[2], id).toBeCloseTo(0, 9);
    for (const [i, [a, x]] of now.entries()) for (const [b, y] of now.slice(i + 1)) expect(meet(x, y), `${a} and ${b}`).toBe(false);
    expect(walkPoses(parts, plan, walkAt(plan, steps, 0)).box).toBeUndefined();
  });
  it("at the last step nothing is anywhere else than the assembly has it, and each step adds its own parts only", () => {
    expect(walkPoses(parts, plan, walkAt(plan, steps, 4))).toEqual({});
    expect([0, 1, 2, 3, 4].map((k) => Object.keys(walkPoses(parts, plan, walkAt(plan, steps, k))).sort())).toEqual([["lid", "p1", "p2"], ["lid", "p1", "p2"], ["p1", "p2"], [], []]);
  });
  it("a first step that says what is in place already: those stand, its own part comes", () => {
    const s = [step({ id: "a", parts: ["lid"], placed: ["box"] }), step({ id: "b", parts: ["p1", "p2"] })];
    expect(standsFirst(s)).toEqual(["box"]);
    expect(Object.keys(walkPoses(parts, walkPlan(parts, boxes, s), walkAt(walkPlan(parts, boxes, s), s, 0))).sort()).toEqual(["p1", "p2"]);
  });
  it("many parts lie in rows, not in one long line", () => {
    const list = Array.from({ length: 60 }, (_, k) => ({ id: `n${k}`, box: { min: [0, 0, 5] as Vec3, max: [10, 10, 12] as Vec3 } }));
    const by = { min: [0, 0, 0] as Vec3, max: [30, 30, 10] as Vec3 }, s = layBeside(list, by, 3);
    const far = Math.max(...list.map((x) => len(add(x.box.max, s[x.id]!))));
    expect(far).toBeLessThan(200);
  });
});

describe("the way in", () => {
  const way = plan.ways["lid"]!;
  it("over the box, waits just off its place, then straight along its side; clear of every box all the way over", () => {
    for (let u = 0; u <= 1.0001; u += 0.01) {
      const now = shown({ lid: Math.min(u, 1) });
      for (const o of ["box", "p1", "p2"]) expect(meet(now["lid"]!, now[o]!), `${o} at ${u.toFixed(2)}`).toBe(false);
    }
    for (const u of [1, 1.3, 1.9]) expect(alongWay(way, u).slice(0, 2).map((x) => Math.abs(x))).toEqual([0, 0]);
    expect(alongWay(way, 1)[2]).toBeGreaterThan(3);
    expect(alongWay(way, 2)).toEqual([0, 0, 0]);
  });
  it("the pins start off above the lid's top, not in it", () => {
    expect(shown({ lid: 2, p1: 1, p2: 1 })["p1"]!.min[2]).toBeGreaterThan(34);
  });
  it("without a jump, corners included", () => {
    for (const w of Object.values(plan.ways)) for (let u = 0; u < 2; u += 0.005) expect(dist(alongWay(w, u), alongWay(w, u + 0.005))).toBeLessThan(3);
  });
  it("a distance given is kept, and the view holds every place on the way", () => {
    const s = [steps[1]!, step({ id: "b", parts: ["lid"], direction: [0, 0, 1], distance: 300 }), steps[3]!], p = walkPlan(parts, boxes, s);
    expect(alongWay(p.ways["lid"]!, 1)[2]).toBeCloseTo(300, 9);
    expect(p.box!.max[2]).toBeGreaterThanOrEqual(334);
  });
  it("a sub-assembly takes its parts along", () => {
    const nested = [inst("box", "Box"), inst("sub", "Sub"), { ...inst("sub/a", "A", at(1, 2, 3)), in: "sub" }], b = { box: boxes["box"]!, sub: boxes["lid"]!, "sub/a": boxes["lid"]! };
    const s = [step({ id: "a", parts: ["box"] }), step({ id: "b", parts: ["sub"] })], p = walkPlan(nested, b, s), pose = walkPoses(nested, p, walkAt(p, s, 0));
    expect(Object.keys(p.ways)).toEqual(["sub"]);
    expect(pose["sub/a"]!.translate.map((x, k) => x - [1, 2, 3][k]!)).toEqual(pose["sub"]!.translate);
  });
});

describe("what order fits", () => {
  const joins = [{ a: "lid", b: "box" }, { a: "p1", b: "lid" }, { a: "p2", b: "lid" }];
  const issues = (s: WalkStep[]) => orderIssues(s, parts, joins, standsFirst(s)).map((x) => x.map((i) => i.text));
  it("the box, the lid, the pins: nothing to say", () => expect(issues(steps).flat()).toEqual([]));
  it("a part put on something that isn't there yet", () => {
    expect(issues([steps[1]!, steps[3]!, steps[2]!])).toEqual([[], ["Nothing there holds Pin yet: it is mated to Lid, and Lid comes only in step 3.", "Nothing there holds Pin 2 yet: it is mated to Lid, and Lid comes only in step 3."], []]);
    // In one step with what it is mated to: held through it.
    expect(issues([steps[1]!, step({ id: "x", parts: ["p1", "p2", "lid"] })]).flat()).toEqual([]);
    expect(issues([steps[1]!, steps[3]!])[1]![0]).toMatch(/Lid is in no step/);
  });
  describe("held by something else than a mate to what stands (review)", () => {
    const issuesOf = (ids: string[], order: string[][], joins: { a: string; b: string }[], grounded: string[] = []) => {
      const s = order.map((p, k) => step({ id: `s${k}`, parts: p }));
      return orderIssues(s, ids.map((id) => inst(id, id)), joins, standsFirst(s), { grounded });
    };
    it("two posts held still, then the beam on them: nothing to say, in one step or two", () => {
      const joins = [{ a: "Beam", b: "PostA" }, { a: "Beam", b: "PostB" }], ids = ["PostA", "PostB", "Beam"];
      expect(issuesOf(ids, [["PostA"], ["PostB"], ["Beam"]], joins, ["PostA", "PostB"]).flat()).toEqual([]);
      expect(issuesOf(ids, [["PostA", "PostB"], ["Beam"]], joins, ["PostA", "PostB"]).flat()).toEqual([]);
      // A beam mated only to the post that comes later is still said.
      expect(issuesOf(ids, [["PostA"], ["Beam"], ["PostB"]], [joins[1]!], ["PostA", "PostB"]).map((x) => x.length)).toEqual([0, 1, 0]);
    });
    it("two groups no mate joins: the first part of the second stands by itself, the next goes onto it", () => {
      const joins = [{ a: "B", b: "A" }, { a: "D", b: "C" }, { a: "E", b: "D" }], ids = ["A", "B", "C", "D", "E"];
      expect(issuesOf(ids, [["A"], ["B"], ["C"], ["D"], ["E"]], joins).flat()).toEqual([]);
      expect(issuesOf(ids, [["A"], ["B"], ["C", "D"], ["E"]], joins).flat()).toEqual([]);
      expect(issuesOf(ids, [["A"], ["B"], ["C"], ["E"], ["D"]], joins).map((x) => x.length)).toEqual([0, 0, 0, 1, 0]);
    });
    it("a nut before the bolt it is mated to: said at its step, never refused", () => {
      const got = issuesOf(["Plate", "Nut", "Bolt"], [["Plate"], ["Nut"], ["Bolt"]], [{ a: "Bolt", b: "Plate" }, { a: "Nut", b: "Bolt" }]);
      expect(got).toEqual([[], [{ kind: "floats", part: "Nut", stops: false, text: "Nothing there holds Nut yet: it is mated to Bolt, and Bolt comes only in step 3." }], []]);
    });
  });
  it("a later step whose own list leaves out what was in place says so", () => {
    expect(issues([steps[1]!, steps[2]!, step({ id: "p", parts: ["p1"], placed: ["box"] })])[2]!.find((x) => /in place before/.test(x))).toMatch(/^Lid was in place before, and this step's own list .* so it goes back beside\./);
    expect(issues([steps[1]!, steps[2]!, step({ id: "p", parts: ["p1"], placed: ["box", "lid"] })]).flat()).toEqual([]);
  });
  it("an exploded view before all is in place; parts said to be in place that no step put there; one shown twice", () => {
    expect(issues([step({ id: "e", state: "exploded", exploded: "x" }), ...steps.slice(1)])[0]).toEqual([expect.stringMatching(/put it after the last part/)]);
    expect(issues([steps[1]!, step({ id: "p", parts: ["p1"], placed: ["box", "lid"] })])[1]).toEqual(["Lid counts as in place here, but no step before puts it there."]);
    expect(issues([...steps.slice(0, 4), step({ id: "again", parts: ["lid"], state: "apart" })])[4]).toEqual(["Lid is in place already, so here it is only lit."]);
  });
  it("what the clash check found, only while the step is still the one checked", () => {
    const s = JSON.parse(JSON.stringify(steps)) as WalkStep[], key = wayKey(s[2]!, ["box"], parts);
    s[2]!.way = { key, blocked: ["box"], free: [1, 0, 0] };
    expect(issues(s)[2]).toEqual(["Lid can't get in from +z: Box is in the way. From +x the way is free."]);
    // Another shape is another question, for what goes in and for what is there.
    const mark = (area: number) => ({ faces: 6, area, print: [1, 2] }), keyed = (id: string, area: number) => wayKey(s[2]!, ["box"], parts, (x) => (x === id ? mark(area) : mark(1)));
    expect(keyed("lid", 1)).toBe(keyed("box", 1));
    expect(new Set([keyed("lid", 1), keyed("lid", 2), keyed("box", 2)]).size).toBe(3);
    s[2]!.direction = [1, 0, 0];
    expect(issues(s)[2]).toEqual([]);
  });
});
