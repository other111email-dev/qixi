/**
 * Test design for cached debug trees (D0068): a 12 V → 6 V reference divider.
 *
 *   J1.1 ── +12V ── R1 10k ── VREF ── R2 10k ── GND ── J1.2
 *                              ├── C1 100n ── GND
 *                              └── TP1
 *
 * Test T-VREF measures VREF at TP1: 6 V ± 5 %. `vrefTree` is a hand-built
 * debug tree for it (agent-written, unverified): its expectations are what
 * the built-in solver gives for each fault (debug.test.ts checks they agree).
 * `node fixtures/debug/build.ts` writes both in Zhinü's format to
 * fixtures/debug/divider/ (tree under knowledge/debug/T-VREF.json).
 */
import type { LibSymbol, Project, SymbolInstance } from "../../packages/core/src/model.ts";

const pin = (n: string, y: number) => ({ number: n, name: "", type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: number): LibSymbol => ({
  libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: Array.from({ length: pins }, (_, i) => pin(String(i + 1), i * 10)),
});
const sym = (ref: string, libId: string, value: string, x: number): SymbolInstance => ({
  uuid: ref.toLowerCase(), libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {},
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
// Library y is up: pin 1 lands at y = 0, pin 2 at y = -10. Each pin gets a label naming its net.
const label = (net: string, x: number, pinNo: number) => ({ uuid: `l-${x}-${pinNo}`, kind: "local" as const, text: net, at: { x, y: -(pinNo - 1) * 10 }, angle: 0 as const, size: 1.27 });

export function dividerProject(values: { R1?: string; R2?: string } = {}): Project {
  const parts: [string, string, string, string[]][] = [
    ["J1", "Connector:Conn_01x02", "12V in", ["+12V", "GND"]],
    ["R1", "Device:R", values.R1 ?? "10k", ["+12V", "VREF"]],
    ["R2", "Device:R", values.R2 ?? "10k", ["VREF", "GND"]],
    ["C1", "Device:C", "100n", ["VREF", "GND"]],
    ["TP1", "Connector:TestPoint", "TP", ["VREF"]],
  ];
  return {
    schemaVersion: 30, name: "divider", rootFile: "divider.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "divider.kicad_sch": {
        file: "divider.kicad_sch", uuid: "root",
        libSymbols: { "Device:R": lib("Device:R", 2), "Device:C": lib("Device:C", 2), "Connector:Conn_01x02": lib("Connector:Conn_01x02", 2), "Connector:TestPoint": lib("Connector:TestPoint", 1) },
        symbols: parts.map(([ref, libId, value], i) => sym(ref, libId, value, i * 20)),
        labels: parts.flatMap(([, , , nets], i) => nets.map((n, k) => label(n, i * 20, k + 1))),
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}

const V = (value: number) => ({ value, unit: "V", method: "simulated" as const });
const OHM = (value: number) => ({ value, unit: "Ω", method: "simulated" as const });

/** Hand-built tree for T-VREF (no ids for branches: the engine assigns them; no designHash: stamped on put). */
export const vrefTree = {
  symptom: { testId: "T-VREF", quantity: "DC voltage", unit: "V", limits: { min: 5.7, max: 6.3 }, description: "VREF at TP1 out of limits (expected 6 V ± 5 %)" },
  method: "hand-built by claude-opus-5-5; expectations from the built-in DC solver",
  root: "n1",
  hypotheses: [
    { id: "r1-open", fault: { kind: "open", refs: ["R1"] }, prior: 0.2, rationale: "Cracked or unsoldered R1 leaves VREF pulled to GND by R2" },
    { id: "r2-open", fault: { kind: "open", refs: ["R2"] }, prior: 0.2, rationale: "R2 open pulls VREF up to +12V" },
    { id: "c1-short", fault: { kind: "short", refs: ["C1"] }, prior: 0.15, rationale: "MLCC cracked short (board flex)" },
    { id: "bridge", fault: { kind: "solder_bridge", refs: ["VREF", "GND"] }, prior: 0.25, rationale: "C1 and TP1 pads sit next to GND; bridges seen at reflow" },
    { id: "r2-1k", fault: { kind: "wrong_value", refs: ["R2"], detail: "1k" }, prior: 0.1, rationale: "1k and 10k reels swapped at the pick-and-place" },
    { id: "r1-1k", fault: { kind: "wrong_value", refs: ["R1"], detail: "1k" }, prior: 0.1, rationale: "Same reel swap on R1" },
  ],
  nodes: [
    {
      id: "n1", title: "VREF at TP1", probe: { red: { pin: "TP1.1" }, black: { net: "GND" } }, instrument: "DMM, DC volts", quantity: "DC voltage", unit: "V",
      conditions: { power: "on", text: "12 V on J1" }, good: V(6),
      expectedByHypothesis: { "r1-open": V(0), "r2-open": V(12), "c1-short": V(0), bridge: V(0), "r2-1k": V(1.09091), "r1-1k": V(10.9091) },
      branches: [
        { when: { max: 0.5 }, next: ["n2", "n3"] },
        { when: { min: 0.5, max: 3 }, conclusion: "c-r2-low" },
        { when: { min: 9, max: 11.5 }, conclusion: "c-r1-low" },
        { when: { min: 11.5 }, conclusion: "c-r2-open" },
      ],
    },
    {
      id: "n2", title: "Voltage across R1", probe: { red: { pin: "R1.1" }, black: { pin: "R1.2" } }, instrument: "DMM, DC volts", quantity: "DC voltage", unit: "V",
      conditions: { power: "on" }, good: V(6),
      expectedByHypothesis: { "r1-open": V(12), "c1-short": V(12), bridge: V(12) },
      branches: [{ when: { min: 11 }, next: "n3" }],
    },
    {
      id: "n3", title: "Resistance VREF to GND", probe: { red: { pin: "TP1.1" }, black: { net: "GND" } }, instrument: "DMM, ohms", quantity: "resistance", unit: "Ω",
      conditions: { power: "off", text: "unplug J1" }, good: OHM(10000),
      expectedByHypothesis: { "r1-open": OHM(10000), "c1-short": { min: 0, max: 2, unit: "Ω", method: "simulated" }, bridge: { min: 0, max: 2, unit: "Ω", method: "simulated" }, "r2-open": OHM(3.33333e11) },
      branches: [
        { when: { max: 10 }, next: "n4" },
        { when: { min: 9000, max: 11000 }, conclusion: "c-r1-open" },
      ],
    },
    {
      id: "n4", title: "Look at C1 and TP1 under the microscope", probe: { red: { pin: "C1.1" }, black: { pin: "C1.2" } }, instrument: "microscope", quantity: "inspection", unit: "",
      conditions: { power: "off" },
      expectedByHypothesis: { bridge: { outcome: "bridge", method: "estimated" }, "c1-short": { outcome: "no bridge", method: "estimated" } },
      branches: [
        { when: { outcome: "bridge" }, conclusion: "c-bridge" },
        { when: { outcome: "no bridge" }, conclusion: "c-c1-short" },
      ],
    },
  ],
  conclusions: [
    { id: "c-r2-low", likelyFaults: ["r2-1k"], repair: "R2 is the wrong value (likely 1k): replace with 10k and check the reel", confidence: 0.85 },
    { id: "c-r1-low", likelyFaults: ["r1-1k"], repair: "R1 is the wrong value (likely 1k): replace with 10k and check the reel", confidence: 0.85 },
    { id: "c-r2-open", likelyFaults: ["r2-open"], repair: "R2 open: reflow or replace R2", confidence: 0.9 },
    { id: "c-r1-open", likelyFaults: ["r1-open"], repair: "R1 open: reflow or replace R1", confidence: 0.9 },
    { id: "c-bridge", likelyFaults: ["bridge"], repair: "Remove the solder bridge (wick), then retest", confidence: 0.95 },
    { id: "c-c1-short", likelyFaults: ["c1-short"], repair: "C1 shorted: replace C1 (100n)", confidence: 0.85 },
  ],
};
