import { describe, expect, test } from "vitest";
import { COVERS_BOTH, followHandoffs, meet, MEET_EVERY, MEET_FOR, sideOfTool, ZHINU_TOOLS } from "./handoffs.ts";

describe("which event is a handoff (Qixi Q0090)", () => {
  test("the whole table", () => {
    expect(Object.keys(COVERS_BOTH)).toEqual(["niulang_fit", "servo_arm", "sensor_source", "live-run-with-arm"]);
    const one = (what: string, args?: unknown) => followHandoffs().worked(what, args);
    expect(one("niulang_fit", { assembly: "box" })).toBe("niulang");
    expect(one("live-run-with-arm")).toBe("zhinu");
    // Only listing, or a value of the circuit's own, is no handoff.
    expect(one("servo_arm", { ref: "M1", assembly: "arm", joint: "elbow" })).toBe("zhinu");
    expect(one("servo_arm", {})).toBeUndefined();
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
    expect(sideOfTool("list_cells")).toBeUndefined();
    expect([...ZHINU_TOOLS].filter((t) => t.startsWith("niulang_"))).toEqual([]);
  });

  test("a new question starts afresh", () => {
    const f = followHandoffs();
    f.worked("simulate");
    f.asked();
    expect(f.worked("niulang_mass")).toBeUndefined();
  });
});

test("a meeting ends by itself, and another doesn't start at once", () => {
  const m = meet(undefined, { walks: "zhinu" }, 1000);
  expect(m).toEqual({ walks: "zhinu", from: 1000, until: 1000 + MEET_FOR });
  expect(meet(m, { walks: "niulang" }, 1000 + MEET_EVERY - 1)).toBe(m);
  expect(meet(m, { walks: "niulang" }, 1000 + MEET_EVERY).walks).toBe("niulang");
});
