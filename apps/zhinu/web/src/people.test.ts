import { describe, expect, it } from "vitest";
import { movedText, selectionPaths } from "./people.tsx";

describe("people on one cell (D0524)", () => {
  it("says who moved what, and that theirs stays", () => {
    expect(movedText({ by: "Mei", parts: ["R5"], view: "schematic" })).toBe("Mei moved R5 after you did. It is where Mei put it.");
    expect(movedText({ by: "Mei", agent: true, parts: ["R5", "C1"], view: "layout" })).toBe("Mei's agent moved R5 and C1 on the layout after you did. They are where Mei's agent put them.");
    expect(movedText({ by: "Mei", parts: ["R1", "R2", "R3", "R4", "R5"], view: "schematic" })).toContain("R1, R2, R3 and 2 more");
  });
  it("draws a part as a box a little outside it, a net as its wires, the name at the first", () => {
    const box = { min: { x: 10, y: 10 }, max: { x: 12, y: 14 } };
    const s = selectionPaths([{ box, segments: [], points: [] }, { segments: [[{ x: 0, y: 0 }, { x: 5, y: 0 }]], points: [] }]);
    expect(s).toEqual({ box: "M9.365 9.365H12.635V14.635H9.365Z", net: "M0 0L5 0", at: { x: 9.365, y: 9.365 } });
    expect(selectionPaths([]).at).toBeUndefined();
  });
});
