import type { LayoutRuleSet } from "@zhinu/core";
import { DEFAULT_LAYOUT_SETTINGS } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { DRU_BEGIN, DRU_END, druRules, exactNetPattern, kicadDruWithRules, kicadProWithRules } from "./layout-rules-writer.ts";
import { parseSExpr } from "./sexpr.ts";

const base = { facts: [], warnings: [], active: true, level: "unverified" as const, why: "" };
const set: LayoutRuleSet = {
  settings: DEFAULT_LAYOUT_SETTINGS,
  skipped: [],
  rules: [
    { ...base, id: "current:2 A", kind: "current", nets: ["VIN"], netclass: "Zhinu-2A", summary: "VIN: tracks ≥ 0.80 mm (2 A)", values: { trackWidth: 0.8 } },
    { ...base, id: "voltage:0.6", kind: "voltage", nets: ["HV+"], netclass: "Zhinu-48V", summary: "HV+: clearance", values: { clearance: 0.6 } },
    { ...base, id: "pair:g", kind: "pair", nets: ["/USB_D+", "/USB_D-"], netclass: "Zhinu-pair-USB_D", summary: "USB pair", values: { pairWidth: 0.5, pairGap: 0.2 } },
    { ...base, id: "length:CLK", kind: "length", nets: ["CLK"], summary: "CLK ≤ 8 mm", values: { maxLength: 8 } },
    { ...base, id: "spacing:L|N", kind: "spacing", nets: ["L", "N's"], summary: "L ↔ N", values: { clearance: 2.5 } },
    { ...base, id: "voltage:0.2", kind: "voltage", nets: ["LOGIC"], summary: "nothing", values: {}, active: false },
  ],
};

describe("layout rules into a KiCad project (D0093)", () => {
  it("writes exact-match net class patterns (KiCad matches them as anchored regex or wildcard)", () => {
    expect(exactNetPattern("/USB_D+")).toBe("^/USB_D\\+$");
    expect(exactNetPattern("Net-(R1-Pad2)")).toBe("^Net-\\(R1-Pad2\\)$");
    expect(new RegExp(exactNetPattern("/USB_D+")).test("/USB_D+")).toBe(true);
    expect(new RegExp(exactNetPattern("/USB_D+")).test("/USB_DD")).toBe(false);
  });

  it("adds Zhinü's classes to the person's project, keeps theirs, and replaces its own on the next export", () => {
    const theirs = JSON.stringify({ meta: { filename: "p.kicad_pro", version: 3 }, board: { x: 1 }, net_settings: { meta: { version: 4 }, classes: [{ name: "Default", priority: 2147483647, clearance: 0.25, track_width: 0.5 }, { name: "POWER", priority: 0, track_width: 0.8 }, { name: "Zhinu-old", priority: 3, track_width: 9 }], netclass_patterns: [{ pattern: "GND", netclass: "POWER" }, { pattern: "^X$", netclass: "Zhinu-old" }] } });
    const once = kicadProWithRules(theirs, set, "p.kicad_pro");
    const pro = JSON.parse(once);
    expect(pro.board).toEqual({ x: 1 });
    expect(pro.net_settings.classes.map((c: { name: string }) => c.name)).toEqual(["Default", "POWER", "Zhinu-2A", "Zhinu-48V", "Zhinu-pair-USB_D"]);
    expect(pro.net_settings.classes[0]).toMatchObject({ clearance: 0.25, track_width: 0.5 }); // their Default stays
    expect(pro.net_settings.classes[2]).toEqual({ name: "Zhinu-2A", priority: 0, track_width: 0.8 });
    expect(pro.net_settings.classes[4]).toEqual({ name: "Zhinu-pair-USB_D", priority: 2, diff_pair_width: 0.5, track_width: 0.5, diff_pair_gap: 0.2 });
    expect(pro.net_settings.netclass_patterns).toEqual([
      { pattern: "GND", netclass: "POWER" },
      { pattern: "^VIN$", netclass: "Zhinu-2A" },
      { pattern: "^HV\\+$", netclass: "Zhinu-48V" },
      { pattern: "^/USB_D\\+$", netclass: "Zhinu-pair-USB_D" },
      { pattern: "^/USB_D-$", netclass: "Zhinu-pair-USB_D" },
    ]);
    expect(kicadProWithRules(once, set, "p.kicad_pro")).toBe(once); // idempotent
    // A new project gets KiCad's Default class.
    const fresh = JSON.parse(kicadProWithRules(undefined, { ...set, rules: [] }, "n.kicad_pro"));
    expect(fresh.meta.filename).toBe("n.kicad_pro");
    expect(fresh.net_settings.classes).toEqual([expect.objectContaining({ name: "Default", priority: 2147483647, clearance: 0.2, track_width: 0.2 })]);
  });

  it("writes custom rules KiCad's parser reads: version first, quoted names and conditions, values with units", () => {
    const rules = druRules(set);
    expect(rules.filter((r) => r.startsWith("(rule"))).toHaveLength(3);
    const text = kicadDruWithRules(undefined, set)!;
    expect(text.startsWith("(version 1)")).toBe(true);
    // Our s-expression reader parses each rule (comments are lines starting with #).
    const body = text.split("\n").filter((l) => !l.startsWith("#")).join("\n");
    const lists = body.match(/^\((version|rule)[\s\S]*?(?=^\(|$(?![\s\S]))/gm)!;
    expect(lists.map((l) => parseSExpr(l.trim()).items[0]).map((a) => (a as { value: string }).value)).toEqual(["version", "rule", "rule", "rule"]);
    expect(text).toContain('(condition "A.hasNetclass(\'Zhinu-2A\')")\n  (constraint track_width (min 0.8mm) (opt 0.8mm))');
    expect(text).toContain("(constraint length (max 8mm))");
    expect(text).toContain("# skipped spacing:L|N"); // a quote in a net name
    expect(text).toContain("(constraint diff_pair_gap (min 0.18mm) (opt 0.2mm) (max 0.22mm))");
  });

  it("keeps the person's own rules and replaces only its marked block", () => {
    const theirs = "(version 1)\n# my rule\n(rule mine (constraint clearance (min 0.3mm)))\n";
    const once = kicadDruWithRules(theirs, set)!;
    expect(once).toContain("(rule mine");
    expect(once.split(DRU_BEGIN)).toHaveLength(2);
    expect(kicadDruWithRules(once, set)).toBe(once);
    // No rules any more: the block goes, theirs stays.
    const none = kicadDruWithRules(once, { ...set, rules: [] })!;
    expect(none).not.toContain(DRU_END);
    expect(none).toContain("(rule mine");
    expect(kicadDruWithRules(undefined, { ...set, rules: [] })).toBeUndefined();
  });

  it("splits current rules by outer and inner layer on multilayer boards", () => {
    const four = { ...set, settings: { ...set.settings, layers: 4 }, rules: [{ ...set.rules[0]!, values: { trackWidth: 0.8, innerTrackWidth: 2.1 } }] };
    const text = druRules(four).join("\n");
    expect(text).toContain("(layer outer)");
    expect(text).toContain("(layer inner)");
    expect(text).toContain("(min 2.1mm)");
  });
});
