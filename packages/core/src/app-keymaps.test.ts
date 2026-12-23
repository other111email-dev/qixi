// Every app's keys from one set of functions (batch 11 item 9, D0256).
import { describe, expect, it } from "vitest";
import { ACTIONS_OF, checkAppKeymaps, defaultsPatch, KEYMAP_APPS, keymapOf, NIULANG_ACTIONS, overridesOf, rebindApp } from "./app-keymaps.ts";
import { actionIn, comboOf, EDIT_ACTIONS, resolveKeymap } from "./keymap.ts";
import { LAYOUT_FIRST_ACTIONS } from "./layout-keymap.ts";

describe("app keymaps", () => {
  it("Niulang has Shift+? for the index, Draw on D and Esc/undo/talk like Zhinü, no key used twice", () => {
    const km = keymapOf({}, "niulang");
    expect(actionIn(km, comboOf({ key: "?", shiftKey: true, ctrlKey: false, metaKey: false, altKey: false }))).toBe("help");
    for (const a of ["ink", "cancel", "undo", "redo", "talk"] as const) expect(km[a]).toEqual(resolveKeymap()[a]);
    const all = Object.values(km).flat();
    expect(new Set(all).size).toBe(all.length);
  });

  it("Zhinü's keys are unchanged and in keymap; Niulang's in keymaps.niulang", () => {
    expect(ACTIONS_OF.zhinu).toBe(EDIT_ACTIONS);
    expect(keymapOf({}, "zhinu")).toEqual(resolveKeymap());
    expect(keymapOf({ keymap: { wire: ["ctrl+w"] } }, "zhinu").wire).toEqual(["ctrl+w"]);
    expect(keymapOf({ keymap: { wire: ["ctrl+w"] } }, "niulang").fit).toEqual(["f", "home"]);
  });

  it("rebinding in Niulang takes the key from another of its actions, never from Zhinü's", () => {
    const r = rebindApp({ keymap: { wire: ["t"] } }, "niulang", "fit", ["t"]);
    expect(r.moved).toEqual([{ action: "seeThrough", key: "t" }]);
    expect(r.patch).toEqual({ keymaps: { niulang: { fit: ["t"], seeThrough: [] } } });
    expect(rebindApp({}, "zhinu", "wire", ["ctrl+w"]).patch).toEqual({ keymap: { wire: ["ctrl+w"] } });
    expect(() => rebindApp({}, "niulang", "wire", ["w"])).toThrow(/no action "wire"/);
  });

  it("has no Look or Pick faces (Niulang D0127); a person's old keys for them are dropped, not an error", () => {
    expect("look" in NIULANG_ACTIONS || "pick" in NIULANG_ACTIONS).toBe(false);
    const km = keymapOf({}, "niulang");
    // L and P went to Loft and Pattern (batch 20 item A, Niulang D0154), not back to Look and Pick.
    expect(actionIn(km, "l")).toBe("loft");
    expect(actionIn(km, "p")).toBe("pattern");
    const old = { keymaps: { niulang: { look: ["q"], pick: ["w"], fit: ["f"] } } };
    expect(overridesOf(old, "niulang")).toEqual({ fit: ["f"] });
    expect(rebindApp(old, "niulang", "seeThrough", ["z"]).patch).toEqual({ keymaps: { niulang: { fit: ["f"], seeThrough: ["z"] } } });
    expect(checkAppKeymaps({ niulang: { look: ["q"], fit: ["f"] } })).toEqual({ niulang: { fit: ["f"] } });
    expect(checkAppKeymaps({ niulang: { findCommand: ["ctrl+k"], command: ["/"], fit: ["f"] } })).toEqual({ niulang: { fit: ["f"] } }); // Find a command and / went with ? (Niulang D0120)
    expect(() => checkAppKeymaps({ niulang: { lookAround: ["q"] } })).toThrow(/no action "lookAround"/);
  });

  it("resets to the app's defaults and checks patches", () => {
    expect(defaultsPatch("niulang").keymaps?.niulang).toEqual({});
    expect(keymapOf({ ...defaultsPatch("niulang") }, "niulang").fit).toEqual([...NIULANG_ACTIONS.fit.keys]);
    expect(checkAppKeymaps({ niulang: { fit: ["Shift+F"] } }, { niulang: { look: [] } })).toEqual({ niulang: { fit: ["shift+f"] } });
    expect(() => checkAppKeymaps({ niulang: { fit: "f" } })).toThrow(/list of keys/);
    expect(() => checkAppKeymaps([])).toThrow();
  });
});

describe("keys that went (batch 17 item 11, D0373)", () => {
  it("no / or Ctrl+K in either app; a kept change for a gone action is dropped, so the next save passes", async () => {
    const { overridesOf } = await import("./app-keymaps.ts");
    expect(Object.values(keymapOf({}, "zhinu")).flat()).not.toContain("/");
    expect(Object.values(keymapOf({}, "zhinu")).flat()).not.toContain("ctrl+k");
    expect(Object.values(keymapOf({}, "niulang")).flat()).not.toContain("/");
    expect(Object.values(keymapOf({}, "niulang")).flat()).not.toContain("ctrl+k");
    expect("findCommand" in ACTIONS_OF.zhinu || "findCommand" in ACTIONS_OF.niulang || "command" in ACTIONS_OF.niulang).toBe(false);
    const old = { keymap: { findCommand: ["/"], wire: ["ctrl+w"] }, keymaps: { niulang: { findCommand: ["ctrl+k"], command: ["/"], fit: ["f"] } } } as never;
    expect(overridesOf(old, "zhinu")).toEqual({ wire: ["ctrl+w"] });
    expect(overridesOf(old, "niulang")).toEqual({ fit: ["f"] });
    expect(() => checkAppKeymaps({ niulang: overridesOf(old, "niulang") })).not.toThrow();
  });

  it("F fits, Home too; Shift+F flips a mate proposal (batch 18 item 7, Niulang D0139)", () => {
    const km = keymapOf({}, "niulang");
    const key = (k: string, shiftKey = false) => actionIn(km, comboOf({ key: k, shiftKey, ctrlKey: false, metaKey: false, altKey: false }));
    expect(key("f")).toBe("fit");
    expect(key("Home")).toBe("fit");
    expect(key("F", true)).toBe("flipMate");
  });

  it("Delete and Backspace are Delete selected; a person's old Delete faces key is dropped (batch 18 item 6, Niulang D0138)", () => {
    const km = keymapOf({}, "niulang");
    expect(actionIn(km, "delete")).toBe("deleteSelected");
    expect(actionIn(km, "backspace")).toBe("deleteSelected");
    expect("deleteFaces" in NIULANG_ACTIONS).toBe(false);
    expect(overridesOf({ keymaps: { niulang: { deleteFaces: ["x"] } } }, "niulang")).toEqual({});
    expect(checkAppKeymaps({ niulang: { deleteFaces: ["delete"] } })).toEqual({ niulang: {} });
  });

  it("the draw tool's keys (batch 18 item 11, Zhinü D0384; R redo batch 23, D0442): U undo, R / Shift+U redo, C clear, no key twice, none of the keys that leave drawing", () => {
    const km = keymapOf({}, "draw");
    expect(actionIn(km, "u")).toBe("drawUndo");
    expect(actionIn(km, comboOf({ key: "U", shiftKey: true, ctrlKey: false, metaKey: false, altKey: false }))).toBe("drawRedo");
    expect(actionIn(km, "r")).toBe("drawRedo");
    expect(km.drawRedo).toEqual(["r", "shift+u"]);
    expect(actionIn(km, "c")).toBe("drawClear");
    expect(actionIn(km, "p")).toBe("drawPen");
    expect(actionIn(km, "e")).toBe("drawEraser");
    const all = Object.values(km).flat();
    expect(new Set(all).size).toBe(all.length);
    // D (Draw on/off), Esc, Ctrl+Z / Ctrl+Y and Shift+? stay the apps' own, in both apps.
    for (const app of ["zhinu", "niulang"] as const) {
      const own = keymapOf({}, app);
      for (const k of [...own.ink!, ...own.cancel!, ...own.undo!, ...own.redo!, ...own.help!]) expect(actionIn(km, k)).toBeUndefined();
    }
    expect(rebindApp({}, "draw", "drawClear", ["x"]).patch).toEqual({ keymaps: { draw: { drawClear: ["x"] } } });
    expect(checkAppKeymaps({ draw: { drawUndo: ["z"] } })).toEqual({ draw: { drawUndo: ["z"] } });
  });

  it("R is redo only in the drawing context (batch 23 item 5, D0442): Rotate keeps R in every app's own table, and clashes are per table", () => {
    const draw = keymapOf({}, "draw");
    expect(actionIn(draw, "r")).toBe("drawRedo");
    expect(actionIn(keymapOf({}, "zhinu"), "r")).toBe("rotate");
    expect(actionIn(keymapOf({}, "niulang"), "r")).toBe("rotateFaces");
    // Each table's keys are its own: one key twice is a clash only inside one table (context), never across them.
    for (const app of Object.keys(ACTIONS_OF) as (keyof typeof ACTIONS_OF)[]) {
      const all = Object.values(keymapOf({}, app)).flat();
      expect(new Set(all).size, app).toBe(all.length);
    }
    // Rebinding in the draw table takes the key from draw actions only: Zhinü's Rotate keeps R, and the other way round.
    const r = rebindApp({}, "draw", "drawClear", ["r"]);
    expect(r.moved).toEqual([{ action: "drawRedo", key: "r" }]);
    expect(keymapOf(r.patch, "zhinu").rotate).toEqual(["r"]);
    expect(keymapOf(r.patch, "draw").drawRedo).toEqual(["shift+u"]);
    const z = rebindApp({}, "zhinu", "wire", ["r"]);
    expect(keymapOf(z.patch, "draw").drawRedo).toEqual(["r", "shift+u"]);
    // A person's own key for redo still wins over the default.
    expect(keymapOf({ keymaps: { draw: { drawRedo: ["y"] } } }, "draw").drawRedo).toEqual(["y"]);
    expect(actionIn(keymapOf({ keymaps: { draw: { drawRedo: ["y"] } } }, "draw"), "r")).toBeUndefined();
  });
});

describe("layout keys: F fits, Shift+F flips (batch 27 e21, D0486)", () => {
  it("has the new defaults", () => {
    const km = keymapOf({}, "layout");
    expect(km.fit).toEqual(["f", "home"]);
    expect(km.flip).toEqual(["shift+f"]);
  });
  it("keeps a key the person set for Flip", () => {
    const km = keymapOf({ keymaps: { layout: { flip: ["ctrl+alt+f"] } } }, "layout");
    expect(km.flip).toEqual(["ctrl+alt+f"]);
    expect(km.fit).toEqual(["f", "home"]);
  });
  it("never gives F to Fit when the person uses F for something else", () => {
    const km = keymapOf({ keymaps: { layout: { measure: ["f"] } } }, "layout");
    expect(km.measure).toEqual(["f"]);
    expect(km.fit).toEqual(["home"]);
  });
  it("reads an old Reset (every default written down) as the new defaults", () => {
    const old = { ...Object.fromEntries(Object.entries(ACTIONS_OF.layout).map(([id, a]) => [id, [...a.keys]])), flip: ["f"], fit: ["home"] };
    const km = keymapOf({ keymaps: { layout: old } }, "layout");
    expect(km.fit).toEqual(["f", "home"]);
    expect(km.flip).toEqual(["shift+f"]);
  });
  it("reads a Reset from before the table grew (25 actions, 2026-11-26) as the new defaults", () => {
    const old = Object.fromEntries(LAYOUT_FIRST_ACTIONS.map((id) => [id, [...(ACTIONS_OF.layout[id]!.keys as readonly string[])]]));
    old.flip = ["f"];
    old.fit = ["home"];
    expect(Object.keys(old)).toHaveLength(25);
    const km = keymapOf({ keymaps: { layout: old } }, "layout");
    expect(km.fit).toEqual(["f", "home"]);
    expect(km.flip).toEqual(["shift+f"]);
  });
  it("leaves a full list alone when the person chose any key in it", () => {
    const old = { ...Object.fromEntries(Object.entries(ACTIONS_OF.layout).map(([id, a]) => [id, [...a.keys]])), flip: ["f"], fit: ["home"], measure: ["q"] };
    const km = keymapOf({ keymaps: { layout: old } }, "layout");
    expect(km.flip).toEqual(["f"]);
    expect(km.fit).toEqual(["home"]);
    expect(km.measure).toEqual(["q"]);
  });
  it("a partial list is never read as a Reset", () => {
    const km = keymapOf({ keymaps: { layout: { flip: ["f"], fit: ["home"] } } }, "layout");
    expect(km.flip).toEqual(["f"]);
    expect(km.fit).toEqual(["home"]);
  });
  it("rebinding Flip back to F takes it from Fit", () => {
    const r = rebindApp({}, "layout", "flip", ["f"]);
    const km = keymapOf(r.patch, "layout");
    expect(km.flip).toEqual(["f"]);
    expect(km.fit).toEqual(["home"]);
  });
});

describe("Measure is M; layout Move and Drag by gesture (batch 30 e2, D0499)", () => {
  it("Measure is M in every keymap that has one", () => {
    for (const app of KEYMAP_APPS) {
      const km = keymapOf({}, app) as Record<string, string[]>;
      if ("measure" in km) expect(km.measure, app).toEqual(["m"]);
    }
  });
  it("the layout's Move and Drag have no key; G and K are free", () => {
    const km = keymapOf({}, "layout");
    expect(km.move).toEqual([]);
    expect(km.drag).toEqual([]);
    const all = Object.values(km).flat();
    expect(all).not.toContain("g");
    expect(all).not.toContain("k");
  });
  it("no key is bound twice in one keymap", () => {
    for (const app of KEYMAP_APPS) {
      const all = Object.values(keymapOf({}, app)).flat();
      expect(all.filter((k, i) => all.indexOf(k) !== i), app).toEqual([]);
    }
  });
  it("Niulang keeps Measure M and Split K", () => {
    const km = keymapOf({}, "niulang");
    expect(km.split).toEqual(["k"]);
  });
  it("reads an old Reset (K measure, M move, G drag) as the new defaults", () => {
    const old = Object.fromEntries(LAYOUT_FIRST_ACTIONS.map((id) => [id, [...(ACTIONS_OF.layout[id]!.keys as readonly string[])]]));
    Object.assign(old, { flip: ["f"], fit: ["home"], measure: ["k"], move: ["m"], drag: ["g"] });
    const km = keymapOf({ keymaps: { layout: old } }, "layout");
    expect(km.measure).toEqual(["m"]);
    expect(km.move).toEqual([]);
    expect(km.drag).toEqual([]);
  });
  it("leaves a key the person set for Measure alone (K stays K)", () => {
    const km = keymapOf({ keymaps: { layout: { measure: ["k"] } } }, "layout");
    expect(km.measure).toEqual(["k"]);
  });
  it("Move and Drag can be given a key", () => {
    const r = rebindApp({}, "layout", "move", ["g"]);
    expect(keymapOf(r.patch, "layout").move).toEqual(["g"]);
  });
});
