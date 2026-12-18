/**
 * Test design and hand-written fault library for differential diagnosis and
 * bring-up (D0121). Not from the fault generator (D0117, built in parallel):
 * the rows and numbers are written by hand by claude-opus-5-5 to exercise the
 * engine (unverified, FITTED), in the generator's schema.
 *
 *   J1 (5 V in) ── VIN ── U1 AMS1117-3.3 ── +3V3 ── U2 MCU (VDD)
 *                  C1 10u        C2 10u    R1 10k ── NRST
 *                                          Y1 8MHz on XIN/XOUT
 *                                          J2: +3V3, UART_TX, UART_RX, GND
 *                                          I2C_SDA / I2C_SCL with R3/R4 4k7 to +3V3
 *   R5 100k from VIN to U1 EN (an enable pull-up)
 */
import type { Fact } from "../../packages/core/src/knowledge.ts";
import type { LibSymbol, Project, SymbolInstance } from "../../packages/core/src/model.ts";
import type { FaultLibrary, FaultRow } from "../../packages/core/src/faults.ts";

type PinSpec = [number: string, name: string, net: string];
const pin = (n: string, name: string, y: number) => ({ number: n, name, type: "passive" as const, at: { x: 0, y }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: PinSpec[]): LibSymbol => ({
  libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: pins.map(([n, name], i) => pin(n, name, i * 10)),
});
const sym = (ref: string, libId: string, value: string, x: number): SymbolInstance => ({
  uuid: ref.toLowerCase(), libId, at: { x, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value }, fieldStyles: {},
  inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
const label = (net: string, x: number, i: number) => ({ uuid: `l-${x}-${i}`, kind: "local" as const, text: net, at: { x, y: -i * 10 }, angle: 0 as const, size: 1.27 });

const PARTS: [ref: string, libId: string, value: string, pins: PinSpec[]][] = [
  ["J1", "Connector:Conn_01x02", "5V in", [["1", "", "VIN"], ["2", "", "GND"]]],
  ["C1", "Device:C", "10u", [["1", "", "VIN"], ["2", "", "GND"]]],
  ["U1", "Regulator_Linear:AMS1117-3.3", "AMS1117-3.3", [["1", "GND", "GND"], ["2", "VO", "+3V3"], ["3", "VI", "VIN"], ["4", "EN", "EN"]]],
  ["R5", "Device:R", "100k", [["1", "", "VIN"], ["2", "", "EN"]]],
  ["C2", "Device:C", "10u", [["1", "", "+3V3"], ["2", "", "GND"]]],
  ["U2", "MCU_ST:STM32G031F6P", "STM32G031", [["1", "VDD", "+3V3"], ["2", "VSS", "GND"], ["3", "NRST", "NRST"], ["4", "OSC_IN", "XIN"], ["5", "OSC_OUT", "XOUT"], ["6", "PA9", "UART_TX"], ["7", "PA10", "UART_RX"], ["8", "PB7", "I2C_SDA"], ["9", "PB6", "I2C_SCL"]]],
  ["R1", "Device:R", "10k", [["1", "", "+3V3"], ["2", "", "NRST"]]],
  ["Y1", "Device:Crystal", "8MHz", [["1", "1", "XIN"], ["2", "2", "XOUT"]]],
  ["R3", "Device:R", "4k7", [["1", "", "+3V3"], ["2", "", "I2C_SDA"]]],
  ["R4", "Device:R", "4k7", [["1", "", "+3V3"], ["2", "", "I2C_SCL"]]],
  ["J2", "Connector:Conn_01x04", "Console", [["1", "", "+3V3"], ["2", "", "UART_TX"], ["3", "", "UART_RX"], ["4", "", "GND"]]],
];

const fact = (uuid: string, net: string, expected: NonNullable<Fact["expected"]>): Fact => ({
  uuid, target: { type: "net", name: net }, kind: "expected", text: `${expected.quantity} on ${net}`, expected, sources: ["AMS1117 datasheet"], basis: "", because: [], reconfirmed: [],
} as unknown as Fact);

export function bringupBoard(): Project {
  const libSymbols: Record<string, LibSymbol> = {};
  for (const [, libId, , pins] of PARTS) libSymbols[libId] ??= lib(libId, pins);
  return {
    schemaVersion: 12, name: "regboard", rootFile: "regboard.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    knowledge: {
      f1: fact("f1", "VIN", { quantity: "DC voltage", unit: "V", nominal: 5, min: 4.75, max: 5.25, method: "datasheet" }),
      f2: fact("f2", "+3V3", { quantity: "DC voltage", unit: "V", nominal: 3.3, min: 3.235, max: 3.365, method: "datasheet" }),
      f3: fact("f3", "VIN", { quantity: "current", unit: "mA", max: 20, method: "calculated" }),
    },
    sheets: {
      "regboard.kicad_sch": {
        file: "regboard.kicad_sch", uuid: "root", libSymbols,
        symbols: PARTS.map(([ref, libId, value], i) => sym(ref, libId, value, i * 20)),
        labels: PARTS.flatMap(([, , , pins], i) => pins.map(([, , net], k) => label(net, i * 20, k))),
        wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  } as unknown as Project;
}

// ---------- A hand-written library ----------

const R3V3 = { type: "resistance" as const, at: { net: "+3V3" } };
const V3V3 = { type: "dc_voltage" as const, at: { net: "+3V3" } };
const VEN = { type: "dc_voltage" as const, at: { pin: "U1.4" } };
const IVIN = { type: "supply_current" as const, rail: "VIN" };
const CLK = { type: "waveform" as const, at: { net: "XOUT" }, feature: "present" as const };

const row = (r: Partial<FaultRow> & Pick<FaultRow, "id" | "fault" | "mode">): FaultRow => ({
  origin: "part", level: "board", predictions: [], effects: {}, secondary: [], severity: 5, occurrence: { bringup: 1 }, detection: { by: [], score: 5 }, method: "reasoned", basis: "hand", by: "claude-opus-5-5", ...r,
});

export const ROWS: FaultRow[] = [
  row({
    id: "C2.crack_short", fault: { kind: "short", refs: ["C2"] }, mode: "capacitor_ceramic.crack_short", partClass: "capacitor_ceramic", severity: 8, occurrence: { bringup: 1, field: 3 },
    predictions: [
      { observable: R3V3, state: "unpowered", expect: { max: 2, unit: "Ω", method: "simulated" } },
      { observable: V3V3, state: "powered_idle", expect: { max: 0.3, unit: "V", method: "simulated" } },
      { observable: IVIN, state: "powered_idle", expect: { min: 0.09, unit: "A", method: "simulated" } },
      { observable: CLK, state: "running", expect: { outcome: "absent", method: "estimated" } },
    ],
    secondary: [{ ref: "U1", mode: "regulator_linear.thermal_damage", reason: "U1 in current limit into the short dissipates 1.4 W (rated 0.8 W in this package)", power: 1.4, rating: 0.8 }],
    detection: { by: ["unpowered.+3V3", "rail.+3V3"], score: 2 },
  }),
  row({
    id: "U1.no_start", fault: { kind: "damaged", refs: ["U1"], detail: "no output" }, mode: "regulator_linear.no_start", partClass: "regulator_linear", severity: 6, occurrence: { bringup: 1.5, field: 1 },
    predictions: [
      { observable: V3V3, state: "powered_idle", expect: { max: 0.3, unit: "V", method: "simulated" } },
      { observable: IVIN, state: "powered_idle", expect: { max: 0.003, unit: "A", method: "simulated" } },
      { observable: CLK, state: "running", expect: { outcome: "absent", method: "estimated" } },
    ],
    detection: { by: ["rail.+3V3"], score: 3 },
  }),
  row({
    id: "U1.thermal_damage", fault: { kind: "damaged", refs: ["U1"], detail: "overheated" }, mode: "regulator_linear.thermal_damage", partClass: "regulator_linear", severity: 6, occurrence: { bringup: 0.3, field: 1 },
    predictions: [
      { observable: V3V3, state: "powered_idle", expect: { max: 0.3, unit: "V", method: "estimated" } },
      { observable: CLK, state: "running", expect: { outcome: "absent", method: "estimated" } },
    ],
    detection: { by: ["rail.+3V3"], score: 3 },
  }),
  row({
    id: "R5.open", fault: { kind: "open", refs: ["R5"] }, mode: "resistor.open", partClass: "resistor", severity: 5, occurrence: { bringup: 0.8, field: 0.3 }, origin: "assembly",
    predictions: [
      { observable: V3V3, state: "powered_idle", expect: { max: 0.3, unit: "V", method: "simulated" } },
      { observable: VEN, state: "powered_idle", expect: { max: 0.2, unit: "V", method: "simulated" } },
      { observable: IVIN, state: "powered_idle", expect: { max: 0.003, unit: "A", method: "simulated" } },
      { observable: CLK, state: "running", expect: { outcome: "absent", method: "estimated" } },
    ],
    detection: { by: ["rail.+3V3"], score: 3 },
  }),
  row({
    id: "Y1.no_osc", fault: { kind: "damaged", refs: ["Y1"], detail: "doesn't oscillate" }, mode: "crystal.no_osc", partClass: "crystal", severity: 4, occurrence: { bringup: 0.6, field: 0.5 },
    predictions: [{ observable: CLK, state: "running", expect: { outcome: "absent", method: "estimated" } }],
    detection: { by: ["clock.Y1"], score: 2 },
  }),
  row({
    id: "R3.missing", fault: { kind: "missing", refs: ["R3"] }, mode: "resistor.missing", partClass: "resistor", severity: 3, occurrence: { bringup: 0.6 }, origin: "assembly",
    predictions: [{ observable: { type: "dc_voltage", at: { net: "I2C_SDA" } }, state: "powered_idle", expect: { max: 0.5, unit: "V", method: "estimated" } }],
    detection: { by: ["iface.I2C"], score: 3 },
  }),
  row({
    id: "U2.TX-RX.solder_bridge", fault: { kind: "solder_bridge", refs: ["U2.6", "U2.7"] }, mode: "ic_digital.solder_bridge", severity: 3, occurrence: { bringup: 0.5 }, origin: "assembly",
    predictions: [{ observable: { type: "resistance", at: { net: "UART_TX" }, ref: { net: "UART_RX" } }, state: "unpowered", expect: { max: 1, unit: "Ω", method: "estimated" } }],
    detection: { by: ["iface.UART"], score: 4 },
  }),
];

/** The library, stamped with a design hash. */
export function boardLibrary(designHash = "hand", rows: FaultRow[] = ROWS): FaultLibrary {
  return {
    faultsSchemaVersion: 3, design: "regboard", designHash, neighbourhoods: {},
    observables: [
      { observable: R3V3, state: "unpowered" }, { observable: V3V3, state: "powered_idle" }, { observable: VEN, state: "powered_idle" },
      { observable: IVIN, state: "powered_idle" }, { observable: CLK, state: "running" },
      { observable: { type: "sense", kind: "hot", at: "U1" }, state: "powered_idle" },
    ],
    rows,
    ambiguityGroups: [["U1.no_start", "U1.thermal_damage"]],
    boardModes: [
      { id: "no_3v3_out", block: "regboard", level: "board", description: "no 3V3 on J2.1", predictions: [{ observable: { type: "dc_voltage", at: { pin: "J2.1" } }, state: "powered_idle", expect: { max: 0.3, unit: "V", method: "estimated" } }], causes: ["C2.crack_short", "U1.no_start", "R5.open"], occurrence: { field: 1, bringup: 1 } },
      { id: "console_dead", block: "regboard", level: "board", description: "no console output on J2.2", predictions: [], causes: ["Y1.no_osc", "U2.TX-RX.solder_bridge"], occurrence: { field: 0.5, bringup: 0.5 } },
    ],
    pinPairGroups: [],
    generatedAt: "2026-11-19T00:00:00Z", method: "hand-written for tests (D0121), not generated",
  };
}
