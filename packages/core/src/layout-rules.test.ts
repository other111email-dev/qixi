import { describe, expect, it } from "vitest";
import { Engine } from "./engine.ts";
import { deriveLayoutRules, describeLayoutRules, diffPairComplement, microstripZ0, microstripZdiff, pairGeometry, spacingFor, trackWidthFor } from "./layout-rules.ts";
import { DEFAULT_LAYOUT_SETTINGS } from "./layout.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

/** Resistors R1…Rn, each between two labelled nets: [["VIN","GND"], …]. */
export function netsProject(pairs: [string, string][]): Project {
  const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: { "Device:R": { libId: "Device:R", fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: [pin("1", 0), pin("2", 10)] } },
        symbols: pairs.map((_, i) => ({ uuid: `r${i + 1}`, libId: "Device:R", at: { x: i * 20, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: `R${i + 1}`, Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: `R${i + 1}`, unit: 1 }] })),
        labels: pairs.flatMap(([a, b], i) => [
          { uuid: `la${i}`, kind: "global" as const, text: a, at: { x: i * 20, y: 0 }, angle: 0, size: 1.27, shape: "passive" as const },
          { uuid: `lb${i}`, kind: "global" as const, text: b, at: { x: i * 20, y: -10 }, angle: 0, size: 1.27, shape: "passive" as const },
        ]),
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  } as Project;
}

let n = 0;
const host = () => ({ now: () => "2026-11-18T10:00:00Z", newId: () => `id-${String(++n).padStart(4, "0")}` });
const expected = (net: string, quantity: string, unit: string, v: { nominal?: number; max?: number; min?: number }, text: string) => ({
  type: "knowledge.add", args: { target: { type: "net", name: net }, kind: "expected", text, expected: { quantity, unit, ...v, method: "calculated" } },
});

describe("layout rules from knowledge (D0093)", () => {
  it("IPC-2221A current → width: 1 A ≈ 0.3 mm, 2 A ≈ 0.78 mm in 1 oz outer copper at 10 °C rise", () => {
    expect(trackWidthFor(1, { tempRise: 10 }, 1)).toBeCloseTo(0.30, 1);
    expect(trackWidthFor(2, { tempRise: 10 }, 1)).toBeCloseTo(0.78, 1);
    // Inner layers need about 2.6× the width (k halves: A grows by 2^(1/0.725)).
    expect(trackWidthFor(2, { tempRise: 10 }, 1, true) / trackWidthFor(2, { tempRise: 10 }, 1)).toBeCloseTo(2 ** (1 / 0.725), 3);
    // Twice the copper, half the width.
    expect(trackWidthFor(2, { tempRise: 10 }, 2)).toBeCloseTo(trackWidthFor(2, { tempRise: 10 }, 1) / 2, 6);
  });

  it("IPC-2221A Table 6-1 spacing: steps by voltage, per volt above 500 V, coated is closer", () => {
    expect(spacingFor(12, { coated: false })).toBe(0.1);
    expect(spacingFor(48, { coated: false })).toBe(0.6);
    expect(spacingFor(-48, { coated: false })).toBe(0.6);
    expect(spacingFor(230 * Math.SQRT2, { coated: false })).toBe(2.5);
    expect(spacingFor(1000, { coated: false })).toBeCloseTo(2.5 + 500 * 0.005, 6);
    expect(spacingFor(48, { coated: true })).toBe(0.13);
    expect(spacingFor(48, { coated: false }, true)).toBe(0.1);
  });

  it("IPC-2141 microstrip: the formulas solve back to the target impedance", () => {
    const s = DEFAULT_LAYOUT_SETTINGS;
    const g = pairGeometry(90, s);
    expect(g.width).toBeGreaterThan(0.5);
    expect(microstripZdiff(g.width!, g.gap, s.dielectric, 0.035, s.er)).toBeCloseTo(90, 1);
    expect(g.warnings.join(" ")).toMatch(/4-layer/); // wide on a 1.6 mm two-layer board
    const thin = pairGeometry(90, { ...s, dielectric: 0.2, layers: 4 });
    expect(thin.width).toBeLessThan(0.4);
    expect(microstripZ0(0.3, 0.2, 0.035, 4.5)).toBeGreaterThan(40);
  });

  it("KiCad's pair naming (drc_engine.cpp MatchDpSuffix): +/−, P/N, digits and _ after the polarity", () => {
    expect(diffPairComplement("/USB_D+")).toEqual({ complement: "/USB_D-", base: "/USB_D", polarity: 1 });
    expect(diffPairComplement("ETH_TX_N")).toMatchObject({ complement: "ETH_TX_P", base: "ETH_TX_" });
    expect(diffPairComplement("LVDS_P0")).toMatchObject({ complement: "LVDS_N0", base: "LVDS_" });
    expect(diffPairComplement("CLK")).toBeUndefined();
  });

  it("derives net classes and rules from facts on nets, groups and pins, linked to the facts with their provenance", () => {
    const e = new Engine(netsProject([["VIN", "GND"], ["HV+", "HV-"], ["USB_D+", "USB_D-"], ["XTAL_IN", "SW"], ["LOGIC", "GND"]]), host());
    const [amps, hvp, hvn, len] = e.dispatch(agent, [
      expected("VIN", "current", "A", { max: 2 }, "VIN carries up to 2 A"),
      expected("HV+", "DC voltage", "V", { nominal: 48 }, "+48 V rail"),
      expected("HV-", "DC voltage", "V", { nominal: -48 }, "−48 V rail"),
      expected("XTAL_IN", "trace length", "mm", { max: 8 }, "keep the crystal node short"),
      // Not layout knowledge: a small logic level and a ripple voltage.
      expected("LOGIC", "DC voltage", "V", { nominal: 3.3 }, "3.3 V logic"),
      expected("VIN", "ripple voltage", "mV", { max: 50 }, "ripple"),
    ]).created;
    const pair = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "USB data", kind: "differential pair", members: [{ type: "net", name: "USB_D+" }, { type: "net", name: "USB_D-" }] } }).created[0]!;
    const imp = e.dispatch(ben, { type: "knowledge.add", args: { target: { type: "group", id: pair }, kind: "expected", text: "USB 2.0: 90 Ω differential", expected: { quantity: "differential impedance", unit: "Ω", nominal: 90, method: "datasheet" } } }).created[0]!;
    // A pin fact counts for the pin's net.
    const pinAmps = e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "pin", id: "r4", pin: "2" }, kind: "expected", text: "switch node, 3 A peak", expected: { quantity: "peak current", unit: "A", max: 3, method: "calculated" } } }).created[0]!;

    const set = deriveLayoutRules(e.state);
    const by = (id: string) => set.rules.find((r) => r.id === id)!;
    expect(by("current:2 A")).toMatchObject({ nets: ["VIN"], netclass: "Zhinu-2A", values: { trackWidth: 0.8 }, active: true, level: "unverified" });
    expect(by("current:2 A").facts).toEqual([expect.objectContaining({ uuid: amps, on: "net VIN", origin: "ai" })]);
    expect(by("current:3 A")).toMatchObject({ nets: ["SW"], values: { trackWidth: 1.4 } });
    expect(by("current:3 A").facts[0]).toMatchObject({ uuid: pinAmps, on: "R4.2" });
    expect(by("voltage:0.6")).toMatchObject({ nets: ["HV+", "HV-"].sort(), netclass: "Zhinu-48V", values: { clearance: 0.6 } });
    expect(by("voltage:0.6").facts.map((f) => f.uuid).sort()).toEqual([hvp, hvn].sort());
    // 96 V between +48 and −48: still 0.6 mm in B2, so no extra pairwise rule.
    expect(set.rules.some((r) => r.kind === "spacing")).toBe(false);
    expect(by("length:XTAL_IN")).toMatchObject({ values: { maxLength: 8 }, facts: [expect.objectContaining({ uuid: len })] });
    // 3.3 V logic: read, nothing beyond the default clearance; shown but not exported.
    expect(by("voltage:0.2")).toMatchObject({ nets: ["LOGIC"], active: false });
    const p = by(`pair:${pair}`);
    expect(p).toMatchObject({ nets: ["USB_D+", "USB_D-"], netclass: "Zhinu-pair-USB_D", active: true });
    expect(p.values.pairGap).toBe(0.2);
    expect(p.facts[0]).toMatchObject({ uuid: imp, origin: "human" });
    expect(p.warnings.some((w) => /rename/.test(w))).toBe(false);
    expect(describeLayoutRules(set, e.state)).toMatch(/VIN: tracks ≥ 0\.80 mm \(2 A\) → net class Zhinu-2A[\s\S]*IPC-2221A/);
  });

  it("uses the voltage between two high-voltage nets, rms as peak, and the board settings", () => {
    const e = new Engine(netsProject([["L", "N"], ["HV", "GND"]]), host());
    e.dispatch(agent, [expected("L", "AC voltage rms", "V", { nominal: 230 }, "mains live"), expected("HV", "DC voltage", "V", { nominal: -400 }, "−400 V bus")]);
    const set = deriveLayoutRules(e.state);
    expect(set.rules.find((r) => r.nets.includes("L") && r.kind === "voltage")!.values.clearance).toBe(2.5); // 325 V peak
    const sp = set.rules.find((r) => r.kind === "spacing")!;
    expect(sp.nets).toEqual(["HV", "L"]);
    expect(sp.values.clearance).toBeCloseTo(2.5 + (230 * Math.SQRT2 + 400 - 500) * 0.005, 1); // 725 V between them
    // A coated board needs less.
    e.dispatch(ben, { type: "layout.settings.set", args: { coated: true } });
    expect(deriveLayoutRules(e.state).rules.find((r) => r.nets.includes("L") && r.kind === "voltage")!.values.clearance).toBe(0.8);
  });

  it("follows the knowledge: retired and overridden facts don't count, out-of-date ones are marked", () => {
    const e = new Engine(netsProject([["VIN", "GND"]]), host());
    const g = e.dispatch(agent, { type: "knowledge.group.create", args: { name: "input", kind: "power input", members: [{ type: "net", name: "VIN" }, { type: "symbol", id: "r1" }] } }).created[0]!;
    e.dispatch(agent, { type: "knowledge.add", args: { target: { type: "group", id: g }, kind: "expected", text: "5 A in", expected: { quantity: "current", unit: "A", max: 5, method: "calculated" } } });
    expect(deriveLayoutRules(e.state).rules[0]).toMatchObject({ nets: ["VIN"], facts: [expect.objectContaining({ on: 'group "input"' })] });
    // The net's own fact on the same topic wins over the group's (knowledge-resolve precedence).
    const own = e.dispatch(ben, expected("VIN", "current", "A", { max: 1 }, "only 1 A really")).created[0]!;
    const rules = deriveLayoutRules(e.state).rules;
    expect(rules).toHaveLength(1);
    expect(rules[0]!.facts.map((f) => f.uuid)).toEqual([own]);
    e.dispatch(ben, { type: "knowledge.retire", args: { target: own } });
    expect(deriveLayoutRules(e.state).rules[0]!.values.trackWidth).toBeGreaterThan(2);
  });

  it("stores the board settings off the undo stack with provenance, and saves them in layout.json (format v9)", () => {
    const e = new Engine(netsProject([["VIN", "GND"]]), host());
    const r = e.dispatch(agent, { type: "layout.settings.set", args: { copperOz: 2, layers: 4, dielectric: 0.2 } });
    expect(e.undo(ben)).toBeUndefined();
    expect(e.state.layout?.settings).toMatchObject({ copperOz: 2, layers: 4, dielectric: 0.2, tempRise: 10 });
    expect(r.txn.commands[0]!.type).toBe("layout.settings.set");
    const files = saveProjectV24(e.state);
    expect(JSON.parse(files["layout.json"]!).settings.copperOz).toBe(2);
    expect(loadProject(files).project.layout).toEqual(e.state.layout);
    // A v11 save loads as v12 with no layout.
    const v11: Record<string, string> = { ...files, "project.json": files["project.json"]!.replace(/"schemaVersion": \d+/, '"schemaVersion": 11') };
    delete v11["layout.json"];
    expect(loadProject(v11).project).toMatchObject({ schemaVersion: 30 });
    expect(loadProject(v11).project.layout).toBeUndefined();
  });
});
