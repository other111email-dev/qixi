import { describe, expect, it } from "vitest";
import { actionFor, comboOf, normalizeCombo, rebind, resolveKeymap, showCombo } from "./keymap.ts";

const ev = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}) =>
  ({ key, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, shiftKey: !!mods.shift, altKey: !!mods.alt });

describe("hotkeys (D0035)", () => {
  it("defaults are KiCad's", () => {
    const km = resolveKeymap();
    expect(actionFor(km, "w")).toBe("wire");
    expect(actionFor(km, "r")).toBe("rotate");
    expect(actionFor(km, "ctrl+shift+z")).toBe("redo");
    // Buses (D0089): B, Z, C as in KiCad; C stays apart from Ctrl+C (copy).
    expect(actionFor(km, "b")).toBe("bus");
    expect(actionFor(km, "z")).toBe("busEntry");
    expect(actionFor(km, "c")).toBe("unfoldBus");
    expect(actionFor(km, "ctrl+c")).toBe("copy");
    expect(actionFor(km, "ctrl+z")).toBe("undo");
  });

  it("no key does two things by default", () => {
    const km = resolveKeymap();
    const all = Object.values(km).flat();
    expect(all.length).toBe(new Set(all).size);
  });

  it("explodeSheet (D0091) has no default key and can be bound", () => {
    expect(resolveKeymap().explodeSheet).toEqual([]);
    const km = resolveKeymap(rebind({}, "explodeSheet", ["e"]).overrides);
    expect(actionFor(km, "e")).toBe("explodeSheet");
  });

  it("reads key presses the way people write them", () => {
    expect(comboOf(ev("Z", { ctrl: true, shift: true }))).toBe("ctrl+shift+z");
    expect(comboOf(ev("z", { meta: true }))).toBe("ctrl+z"); // Cmd on a Mac
    expect(comboOf(ev("?", { shift: true }))).toBe("?");
    expect(comboOf(ev(" "))).toBe("space");
    expect(normalizeCombo("Shift+Ctrl+W")).toBe("ctrl+shift+w");
    expect(normalizeCombo("Del")).toBe("delete");
    expect(() => normalizeCombo("foo+w")).toThrow(/modifier/);
  });

  it("rebinding takes the key away from whatever had it", () => {
    const r = rebind({}, "wire", ["r"]);
    expect(r.moved).toEqual([{ action: "rotate", key: "r" }]);
    const km = resolveKeymap(r.overrides);
    expect(actionFor(km, "r")).toBe("wire");
    expect(km.rotate).toEqual([]);
    expect(actionFor(km, "w")).toBeUndefined();
  });
});

describe("showCombo (D0262)", () => {
  it("shows the + key itself", () => {
    expect(showCombo("+")).toBe("+");
    expect(showCombo("ctrl++")).toBe("Ctrl++");
    expect(showCombo("ctrl+shift+z")).toBe("Ctrl+Shift+Z");
  });
});
