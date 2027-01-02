/** Workbench tab requests (D0088): Settings (D0295) and its old name, Features. */
import { describe, expect, it } from "vitest";
import { checkPointAnswer, checkTabRequest } from "./workbench.ts";

describe("settings tab", () => {
  it("opens Settings at a section; the old Features id opens it at Add-ons; unknown sections are refused", () => {
    expect(checkTabRequest({ tab: "settings", section: "chat" })).toEqual({ tab: "settings", section: "chat" });
    expect(checkTabRequest({ tab: "settings" })).toEqual({ tab: "settings" });
    expect(checkTabRequest({ tab: "features" })).toEqual({ tab: "settings", section: "addons" });
    expect(checkTabRequest({ tab: "features", section: "hotkeys" })).toEqual({ tab: "settings", section: "hotkeys" });
    expect(() => checkTabRequest({ tab: "settings", section: "colours" })).toThrow(/section must be one of/);
  });
});

describe("a page's answer to an agent", () => {
  it("says which windows are tabs of one window (D0595), and only lists of several names pass", () => {
    expect(checkPointAnswer({ there: [], windows: ["3D", "Schematic"], tabs: [["3D", "Schematic"]] })).toEqual({ app: "zhinu", there: [], windows: ["3D", "Schematic"], tabs: [["3D", "Schematic"]] });
    expect(checkPointAnswer({ windows: [], tabs: [["alone"], [1, "x"], "no", ["a", "b"]] }).tabs).toEqual([["a", "b"]]);
    expect(checkPointAnswer({ windows: [], tabs: "no" })).not.toHaveProperty("tabs");
  });
});
