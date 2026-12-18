import { afterEach, describe, expect, it } from "vitest";
import { DRAW_ACTIONS, NIULANG_ACTIONS } from "@zhinu/core";
import { drawMode } from "./draw-mode.ts";

// Qixi Q0035 (batch 36 AA): D is always the global Draw; Shift+D while drawing switches flat / on the faces.
describe("which Draw (Q0035)", () => {
  afterEach(() => drawMode.set(false));

  it("D (toggle) starts the global Draw, and turns either one off", () => {
    drawMode.toggle();
    expect([drawMode.on, drawMode.scope]).toEqual([true, "global"]);
    drawMode.toggle();
    expect(drawMode.on).toBe(false);
    drawMode.set(true, "faces");
    drawMode.toggle();
    expect(drawMode.on).toBe(false);
    drawMode.toggle();
    expect(drawMode.scope).toBe("global");
  });

  it("switchFaces goes flat ↔ faces over a 3D window, and does nothing without one", () => {
    drawMode.set(true);
    expect(drawMode.switchFaces(true)).toBe("faces");
    expect([drawMode.on, drawMode.scope]).toEqual([true, "faces"]);
    expect(drawMode.switchFaces(true)).toBe("global");
    expect(drawMode.switchFaces(true, "global")).toBe("global");
    expect(drawMode.switchFaces(true, "faces")).toBe("faces");
    drawMode.set(false);
    expect(drawMode.switchFaces(false)).toMatchObject({ why: expect.stringContaining("3D window") });
    expect(drawMode.on).toBe(false);
    // From off (find a command runs it with Draw off): on, on the faces.
    expect(drawMode.switchFaces(true)).toBe("faces");
    expect(drawMode.on).toBe(true);
  });

  it("Shift+D is the draw tool's switch; D stays the app's Draw in Niulang", () => {
    expect(DRAW_ACTIONS.drawFaces.keys).toEqual(["shift+d"]);
    expect(NIULANG_ACTIONS.ink.keys).toContain("d");
    // No other draw key takes Shift+D.
    const others = Object.entries(DRAW_ACTIONS).filter(([a]) => a !== "drawFaces").flatMap(([, v]) => v.keys as readonly string[]);
    expect(others).not.toContain("shift+d");
  });
});
