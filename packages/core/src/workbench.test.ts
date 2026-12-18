/** Workbench tab requests (D0088): Settings (D0295) and its old name, Features. */
import { describe, expect, it } from "vitest";
import { checkTabRequest } from "./workbench.ts";

describe("settings tab", () => {
  it("opens Settings at a section; the old Features id opens it at Add-ons; unknown sections are refused", () => {
    expect(checkTabRequest({ tab: "settings", section: "chat" })).toEqual({ tab: "settings", section: "chat" });
    expect(checkTabRequest({ tab: "settings" })).toEqual({ tab: "settings" });
    expect(checkTabRequest({ tab: "features" })).toEqual({ tab: "settings", section: "addons" });
    expect(checkTabRequest({ tab: "features", section: "hotkeys" })).toEqual({ tab: "settings", section: "hotkeys" });
    expect(() => checkTabRequest({ tab: "settings", section: "colours" })).toThrow(/section must be one of/);
  });
});
