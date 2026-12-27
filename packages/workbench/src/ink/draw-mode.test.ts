import { afterEach, describe, expect, it } from "vitest";
import { DRAW_ACTIONS, NIULANG_ACTIONS } from "@zhinu/core";
import { drawFirst, drawMode, setDrawLooksOnly } from "./draw-mode.ts";

// Qixi Q0088 (batch 50 item 6): a stroke started on the 3D window is in 3D whichever Draw is on; Shift+D while drawing
// makes the next ones flat, and back (Q0035's key).
describe("in 3D or flat (Q0088)", () => {
  afterEach(() => drawMode.set(false));

  it("D (toggle) starts in 3D and turns Draw off, also after flat was asked for", () => {
    drawMode.toggle();
    expect([drawMode.on, drawMode.scope]).toEqual([true, "in3d"]);
    drawMode.toggle();
    expect(drawMode.on).toBe(false);
    drawMode.set(true, "flat");
    drawMode.toggle();
    expect(drawMode.on).toBe(false);
    drawMode.toggle();
    expect(drawMode.scope).toBe("in3d");
  });

  it("switchFlat goes in 3D ↔ flat over a 3D window, and does nothing without one", () => {
    drawMode.set(true);
    expect(drawMode.switchFlat(true)).toBe("flat");
    expect([drawMode.on, drawMode.scope]).toEqual([true, "flat"]);
    expect(drawMode.switchFlat(true)).toBe("in3d");
    expect(drawMode.switchFlat(true, "in3d")).toBe("in3d");
    expect(drawMode.switchFlat(true, "flat")).toBe("flat");
    drawMode.set(false);
    expect(drawMode.switchFlat(false)).toMatchObject({ why: expect.stringContaining("3D window") });
    expect(drawMode.on).toBe(false);
    // From off (find a command runs it with Draw off): on, flat.
    expect(drawMode.switchFlat(true)).toBe("flat");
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

describe("Draw first on a narrow phone (batch 50 item 14)", () => {
  it("only on a narrow window, and not for someone who may only look", () => {
    const g = globalThis as { window?: unknown }, had = g.window;
    let width = 360;
    g.window = { matchMedia: (q: string) => ({ matches: width <= Number(/max-width: (\d+)px/.exec(q)![1]) }) };
    try {
      expect(drawFirst()).toBe(true);
      setDrawLooksOnly(true);
      expect(drawFirst()).toBe(false);
      setDrawLooksOnly(false);
      width = 700;
      expect(drawFirst()).toBe(true);
      width = 701;
      expect(drawFirst()).toBe(false);
    } finally {
      setDrawLooksOnly(false);
      g.window = had;
    }
  });
});
