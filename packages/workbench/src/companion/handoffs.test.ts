import { describe, expect, test } from "vitest";
import { COVERS_BOTH, followArmRuns, followHandoffs, meet, MEET_EVERY, MEET_FOR, sideOfTool, ZHINU_TOOLS } from "./handoffs.ts";

describe("which event is a handoff (Qixi Q0090)", () => {
  test("the whole table", () => {
    expect(Object.keys(COVERS_BOTH)).toEqual(["niulang_fit", "servo_arm", "sensor_source", "live-run-with-arm"]);
    const one = (what: string, args?: unknown) => followHandoffs().worked(what, args);
    expect(one("niulang_fit", { assembly: "box" })).toBe("niulang");
    expect(one("live-run-with-arm")).toBe("zhinu");
    // Only listing, or a value of the circuit's own, is no handoff.
    expect(one("servo_arm", { ref: "M1", assembly: "arm", joint: "elbow" })).toBe("zhinu");
    expect(one("servo_arm", {})).toBeUndefined();
    expect(one("servo_arm", { ref: "M1", assembly: "arm", remove: true })).toBeUndefined();
    expect(one("mcp__zhinu__sensor_source", { ref: "U1", heat: { part: "case" } })).toBe("zhinu");
    expect(one("sensor_source", { ref: "U1", fixed: 25 })).toBeUndefined();
  });

  test("an agent going from one side to the other: the side it leaves walks over; staying on a side is nothing", () => {
    const f = followHandoffs();
    expect(["simulate", "check_cell", "niulang_mass", "niulang_clash", "set_field"].map((t) => f.worked(t))).toEqual([undefined, undefined, "zhinu", undefined, "niulang"]);
    expect(f.side()).toBe("zhinu");
  });

  test("tools of no side move nobody, and don't hide a crossing", () => {
    const f = followHandoffs();
    expect(["mcp__zhinu__simulate", "Read", "add_knowledge", "name_chat"].map((t) => f.worked(t))).toEqual([undefined, undefined, undefined, undefined]);
    expect(f.worked("mcp__zhinu__niulang_mass")).toBe("zhinu");
    // Niulang's lists, library and notes are no side's work, as Zhinü's aren't.
    for (const t of ["list_cells", "niulang_cells", "niulang_items", "niulang_library_find", "niulang_note"]) expect(sideOfTool(t), t).toBeUndefined();
    expect(sideOfTool("niulang_library_place")).toBe("niulang");
    expect([...ZHINU_TOOLS].filter((t) => t.startsWith("niulang_"))).toEqual([]);
  });

  test("a new question starts afresh", () => {
    const f = followHandoffs();
    f.worked("simulate");
    f.asked();
    expect(f.worked("niulang_mass")).toBeUndefined();
  });
});

describe("a live run whose servos turn an assembly", () => {
  const run = (o: object) => ({ id: "r1", reached: 0, status: "playing", may: "own", assemblies: [{}], ...o });
  test("this person's own, as it starts, once", () => {
    const starts = followArmRuns();
    expect([run({ status: "paused" }), run({}), run({ reached: 0.2 }), run({ reached: 9, status: "paused" }), run({ reached: 9 })].map(starts)).toEqual([false, true, false, false, false]);
    expect(starts(run({ id: "r2" }))).toBe(true);
  });
  test("not another person's, not one that ran before anyone listened, not one without an assembly", () => {
    for (const may of ["watch", "steer", undefined]) expect(followArmRuns()(run({ may })), String(may)).toBe(false);
    const late = followArmRuns();
    expect([null, run({ reached: 600 }), run({ reached: 601 })].map(late)).toEqual([false, false, false]);
    expect(followArmRuns()(run({ assemblies: [] }))).toBe(false);
  });
});

test("a meeting ends by itself, and another doesn't start at once", () => {
  const m = meet(undefined, { walks: "zhinu" }, 1000);
  expect(m).toEqual({ walks: "zhinu", from: 1000, until: 1000 + MEET_FOR });
  expect(meet(m, { walks: "niulang" }, 1000 + MEET_EVERY - 1)).toBe(m);
  expect(meet(m, { walks: "niulang" }, 1000 + MEET_EVERY).walks).toBe("niulang");
});
