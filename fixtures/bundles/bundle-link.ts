/**
 * Test design for connector pins (batch 32 g6, D0508): the Y harness system, collapsed. Board A1 (J1, 8 contacts),
 * cable W1 (J1 8 · trunk, J2 2 · to B, J3 6 · to C), boards A2 (J1, 2) and A3 (J1, 6), each a block with one connector
 * pin per connector, and one line per link: A1.J1–W1.J1 carries its own bus label (TRUNK{…}), the two branches are
 * named from their first end by reference (A2_J1{P1 P2}, A3_J1{…}). A spare line joins A1.J2 (3 contacts) to A3.J2 (4): different
 * widths, so it joins nothing.
 *
 * The rule it proves against kicad-cli (tests/kicad-oracle/system.test.ts): a line between two connector pins of one
 * width joins member i to member i, and the KiCad export (one pin per contact, a bus, entries, member labels) has the
 * same nets as Zhinü's collapsed design.
 */
import { collapseBlockSymbol } from "../../packages/core/src/bundle-blocks.ts";
import type { LibPin, LibSymbol, Project, SheetDoc, SymbolInstance, Wire } from "../../packages/core/src/model.ts";

export const BUNDLE_FILE = "ysys.kicad_sch";
export const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];

const pin = (number: string, name: string, x: number, y: number, angle: number): LibPin => ({
  number, name, type: "passive", at: { x, y }, angle, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1,
});

/** A block as D0114 drew it (one pin per contact), collapsed to connector pins. */
function block(id: string, conns: { ref: string; nets: string[]; right?: boolean }[], cable = false): LibSymbol {
  const pins: LibPin[] = [];
  const rows = { l: 0, r: 0 };
  for (const c of conns) {
    const side = c.right ? "r" : "l";
    for (const [k, n] of c.nets.entries()) pins.push(pin(`${c.ref}.${k + 1}`, n, c.right ? 10.16 : -10.16, 10.16 - 2.54 * (rows[side] + k), c.right ? 180 : 0));
    rows[side] += c.nets.length + 1;
  }
  return collapseBlockSymbol({
    libId: `Zhinu_Blocks:${id}`, fields: { Reference: cable ? "W" : "A", Value: id, Footprint: "", Datasheet: "", Description: `${cable ? "Cable" : "Board/assembly"} block drawn by Zhinü from cells/${id}` },
    power: "none", unitCount: 1, pins, graphics: [{ kind: "rect", a: { x: -7.62, y: 12.7 }, b: { x: 7.62, y: -25.4 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }],
    pinNames: { offset: 1.016, hidden: false }, pinNumbersHidden: false,
  });
}

const uuid = (n: number) => `0000b00d-0000-4000-8000-${String(n).padStart(12, "0")}`;

export function bundleProject(): Project {
  const libs = [
    block("board_a", [{ ref: "J1", nets: TRUNK, right: true }, { ref: "J2", nets: ["a", "b", "c"], right: true }]),
    block("harness", [{ ref: "J1", nets: TRUNK }, { ref: "J2", nets: TRUNK.slice(0, 2), right: true }, { ref: "J3", nets: TRUNK.slice(2), right: true }], true),
    block("board_b", [{ ref: "J1", nets: TRUNK.slice(0, 2) }]),
    block("board_c", [{ ref: "J1", nets: TRUNK.slice(2) }, { ref: "J2", nets: ["a", "b", "c", "d"] }]),
  ];
  const at = [[50.8, 101.6], [127, 101.6], [203.2, 63.5], [203.2, 139.7]] as const;
  const refs = ["A1", "W1", "A2", "A3"];
  const symbols: SymbolInstance[] = libs.map((l, i) => ({
    uuid: uuid(i + 1), libId: l.libId, at: { x: at[i]![0], y: at[i]![1] }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: refs[i]!, Value: l.fields.Value!, Zhinu_Item: `cells/${l.fields.Value}` }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
    annotations: [{ path: `/${uuid(100)}`, reference: refs[i]!, unit: 1 }],
  }));
  const sq = (i: number, conn: string) => {
    const p = libs[i]!.pins.find((q) => q.number === conn)!;
    return { x: at[i]![0] + p.at.x, y: at[i]![1] - p.at.y, out: p.angle === 0 ? -1 : 1 };
  };
  let w = 200;
  const wires: Wire[] = [];
  const line = (a: { x: number; y: number; out: number }, b: { x: number; y: number; out: number }, xm: number) => {
    const pts = [a, { x: a.x + a.out * 12.7, y: a.y }, { x: xm, y: a.y }, { x: xm, y: b.y }, { x: b.x + b.out * 12.7, y: b.y }, b];
    for (let i = 1; i < pts.length; i++) if (pts[i - 1]!.x !== pts[i]!.x || pts[i - 1]!.y !== pts[i]!.y) wires.push({ uuid: uuid(w++), a: { x: pts[i - 1]!.x, y: pts[i - 1]!.y }, b: { x: pts[i]!.x, y: pts[i]!.y } });
  };
  const a1j1 = sq(0, "J1"), w1j1 = sq(1, "J1");
  line(a1j1, w1j1, 88.9);
  line(sq(1, "J2"), sq(2, "J1"), 165.1);
  line(sq(1, "J3"), sq(3, "J1"), 172.72);
  line(sq(0, "J2"), sq(3, "J2"), 78.74); // 3 vs 4 contacts: joins nothing
  const doc: SheetDoc = {
    file: BUNDLE_FILE, uuid: uuid(100), libSymbols: Object.fromEntries(libs.map((l) => [l.libId, l])), symbols, wires, junctions: [], noConnects: [],
    labels: [{ uuid: uuid(300), kind: "local", text: `TRUNK{${TRUNK.join(" ")}}`, at: { x: a1j1.x + 6.35, y: a1j1.y }, angle: 0, size: 1.27 }],
    sheets: [], buses: [], busEntries: [], notes: [], paper: { x: 297, y: 210 }, busAliases: {},
  };
  return { schemaVersion: 30, name: "ysys", rootFile: BUNDLE_FILE, sheets: { [BUNDLE_FILE]: doc }, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {} };
}

/** The nets the design is meant to have (named, more than one pin), as "name: pins". */
export const BUNDLE_EXPECTED = [
  ...TRUNK.map((n, i) => `/TRUNK.${n}: A1.J1.${i + 1} W1.J1.${i + 1}`),
  "/A2_J1.P1: A2.J1.1 W1.J2.1", "/A2_J1.P2: A2.J1.2 W1.J2.2",
  ...TRUNK.slice(2).map((_, i) => `/A3_J1.P${i + 1}: A3.J1.${i + 1} W1.J3.${i + 1}`),
].sort();
