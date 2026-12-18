/**
 * Test design for the batch 32 review fixes 2 and 3 of connector pins (D0508): blocks that mix connector pins and
 * plain pins on one side, as Make a symbol… makes them. TEST DATA, made up.
 *
 * - A1 (right side, top down): J1 (2 contacts: vin, sda), VIN, GND, K1 (2 contacts numbered U1.1, U2.1), EN.
 * - A2 (left side): J1, VIN, GND, K1, the mirror of A1 without EN.
 * - A3: a plain part with one pin EN on its left.
 *
 * Wires: J1–J1 and K1–K1 (bundle lines), VIN–VIN and GND–GND straight across, and A1.EN out to the right, down and
 * into A3.EN. Expanded for KiCad, J1's and K1's contacts push VIN, GND and EN down: the VIN and GND wires move with
 * both ends (A1 and A2 move them alike), the EN wire gets a dog-leg (A3 doesn't move). K1's members both end in ".1",
 * which the default bus label named P1 twice before fix 3 (one net, contacts shorted); now U1_1 and U2_1.
 *
 * The rule it proves against kicad-cli (tests/kicad-oracle/system.test.ts): the collapsed sheet and its KiCad
 * export have the same nets.
 */
import type { LibPin, LibSymbol, Project, SheetDoc, SymbolInstance, Wire } from "../../packages/core/src/model.ts";

export const MIXED_FILE = "mixed.kicad_sch";

const pin = (number: string, x: number, y: number, angle: number, extra: Partial<LibPin> = {}): LibPin => ({
  number, name: number, type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1, ...extra,
});
const conn = (number: string, x: number, y: number, angle: number, members: string[]) =>
  pin(number, x, y, angle, { length: 0, members: members.map((m, i) => ({ number: m, name: ["vin", "sda", "x", "y"][i] ?? m })) });

function blockLib(id: string, right: boolean, en: boolean): LibSymbol {
  const x = right ? 10.16 : -10.16, a = right ? 180 : 0;
  const pins = [
    conn("J1", x, 7.62, a, ["J1.1", "J1.2"]), pin("VIN", x, 5.08, a), pin("GND", x, 2.54, a),
    conn("K1", x, 0, a, ["U1.1", "U2.1"]), ...(en ? [pin("EN", x, -2.54, a)] : []),
  ];
  return {
    libId: `Mixed:${id}`, fields: { Reference: "A", Value: id, Footprint: "", Datasheet: "", Description: "made-up block (test data)" }, power: "none", unitCount: 1, pins,
    graphics: [{ kind: "rect", a: { x: -7.62, y: 10.16 }, b: { x: 7.62, y: -5.08 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }],
    pinNames: { offset: 1.016, hidden: false }, pinNumbersHidden: false,
  };
}

const uuid = (n: number) => `0000a1ed-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function mixedProject(): Project {
  const en: LibSymbol = {
    libId: "Mixed:en_sink", fields: { Reference: "A", Value: "en_sink", Footprint: "", Datasheet: "", Description: "made-up part (test data)" }, power: "none", unitCount: 1,
    pins: [pin("EN", -5.08, 0, 0)], graphics: [{ kind: "rect", a: { x: -2.54, y: 2.54 }, b: { x: 2.54, y: -2.54 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }],
    pinNames: { offset: 1.016, hidden: false }, pinNumbersHidden: false,
  };
  const libs = [blockLib("left_board", true, true), blockLib("right_board", false, false), en];
  const at = [[50.8, 76.2], [127, 76.2], [101.6, 127]] as const;
  const refs = ["A1", "A2", "A3"];
  const symbols: SymbolInstance[] = libs.map((l, i) => ({
    uuid: uuid(i + 1), libId: l.libId, at: { x: at[i]![0], y: at[i]![1] }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: refs[i]!, Value: l.fields.Value! }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
    annotations: [{ path: `/${uuid(100)}`, reference: refs[i]!, unit: 1 }],
  }));
  const end = (i: number, n: string) => {
    const p = libs[i]!.pins.find((q) => q.number === n)!;
    return { x: at[i]![0] + p.at.x, y: at[i]![1] - p.at.y };
  };
  let w = 200;
  const wires: Wire[] = [];
  const path = (...pts: { x: number; y: number }[]) => {
    for (let i = 1; i < pts.length; i++) wires.push({ uuid: uuid(w++), a: pts[i - 1]!, b: pts[i]! });
  };
  for (const n of ["J1", "VIN", "GND", "K1"]) path(end(0, n), end(1, n));
  const e1 = end(0, "EN"), e3 = end(2, "EN");
  path(e1, { x: 88.9, y: e1.y }, { x: 88.9, y: e3.y }, e3);
  const doc: SheetDoc = {
    file: MIXED_FILE, uuid: uuid(100), libSymbols: Object.fromEntries(libs.map((l) => [l.libId, l])), symbols, wires, junctions: [], noConnects: [],
    labels: [], sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {},
  };
  return { schemaVersion: 30, name: "mixed", rootFile: MIXED_FILE, sheets: { [MIXED_FILE]: doc }, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
}

/** Its nets with more than one pin, as "pins" (sorted): names differ by tool for the unlabelled ones. */
export const MIXED_EXPECTED = [
  "A1.J1.1 A2.J1.1", "A1.J1.2 A2.J1.2", "A1.VIN A2.VIN", "A1.GND A2.GND", "A1.U1.1 A2.U1.1", "A1.U2.1 A2.U2.1", "A1.EN A3.EN",
].sort();
