import { describe, expect, it } from "vitest";
import { boardParts } from "./index.ts";
import { importPadsLogic, padsStatedNets, parsePadsLogic } from "./pads-logic.ts";

/**
 * A made-up PADS Logic file laid out as EasyEDA Pro writes it (the MYNOVA-SmartPower export, batch 33 x1):
 * part types follow each other with no blank line, and one named signal has two wire pieces that don't touch.
 * TWOPIN's decal lists the right pin first; BBB's gate says that decal pin is pin 2 (as MT1470's says SW = 2).
 */
const decal = (name: string, pins: string[]) => [
  `${name} 0 0 100 10 100 10 2 1 0 ${pins.length / 2} 0 0`,
  "TIMESTAMP 2024.08.03.20.45.55",
  '"Default Font"',
  '"Default Font"',
  '0 0 0 0 9 1 0 "Regular default"',
  "PART-TYPE",
  '0 0 0 0 9 1 0 "Regular default"',
  "REF-DES",
  "CLOSED 5 10 255",
  "-100 100",
  "-100 -100",
  "100 -100",
  "100 100",
  "-100 100",
  ...pins,
];
const part = (ref: string, type: string, x: number, y: number) => [
  `${ref} ${type} ${x} ${y} 0 0 100 10 100 10 0 0 2 0 0 0`,
];
const FILE = [
  "*PADS-LOGIC-V9.0-CP936* from EasyEDA Pro",
  "*SCH*",
  "*SHT* 1 S1 -1 $$$NONE",
  "*CAEDECAL*",
  "PIN 0 0 100 10 100 10 2 1 0 0 0 1",
  "TIMESTAMP 2024.08.03.20.45.55",
  '"Default Font"',
  '"Default Font"',
  '0 0 0 0 94 6 0 "Regular default"',
  "PART-TYPE",
  '0 0 0 0 94 6 0 "Regular default"',
  "REF-DES",
  "OPEN 2 10 255",
  "0 0",
  "100 0",
  ...decal("TWOPIN", [
    "T200 0 0 1 50 10 0 4 110 -30 0 0 PIN",
    "P-100 0 0 1 0 0 0 0 128",
    "T-200 0 0 0 50 10 0 4 110 -30 0 0 PIN",
    "P-100 0 0 1 0 0 0 0 128",
  ]),
  "*PARTTYPE*",
  "AAA UND 1 0 0 0",
  "TIMESTAMP 2024.08.03.20.45.55",
  "GATE 1 2 0",
  "TWOPIN",
  "1 0 U A",
  "2 0 U B",
  "BBB UND 1 0 0 0",
  "TIMESTAMP 2024.08.03.20.45.55",
  "GATE 1 2 0",
  "TWOPIN",
  "2 0 U OUT",
  "1 0 U IN",
  "*PART*",
  ...part("U1", "AAA", 1000, 1000),
  ...part("U2", "BBB", 2000, 1000),
  ...part("U3", "BBB", 1000, 2000),
  ...part("U4", "BBB", 2000, 2000),
  "*CONNECTION*",
  // U1's right pin (AAA: 1) to U2's left pin (BBB: 1, IN).
  "*SIGNAL* LINK 0 0",
  "U1.1 U2.1 2 0",
  "1200 1000",
  "1800 1000",
  // EN: two pieces, U3.2 (right, OUT) – U4.1 (left, IN) and, apart, U1.2 (left) on its own stub.
  "*SIGNAL* EN 0 0",
  "U3.2 U4.1 2 0",
  "1200 2000",
  "1800 2000",
  "U1.2 @@@D9 2 0",
  "800 1000",
  "600 1000",
  "*TIEDOTS*",
  "@@@D9 600 1000",
  "*END*",
].join("\r\n");

const nets = (text: string) => {
  const { project, warnings } = importPadsLogic(text, "synthetic");
  const pinNet = new Map<string, string>();
  for (const p of boardParts(project)) for (const pin of p.pins) if (pin.net) pinNet.set(`${p.ref}.${pin.num}`, pin.net);
  return { pinNet, warnings };
};

describe("PADS Logic import: EasyEDA's layout (batch 33 x1)", () => {
  it("reads every part type when they follow each other with no blank line", () => {
    const d = parsePadsLogic(FILE);
    expect([...d.partTypes.keys()]).toEqual(["AAA", "BBB"]);
    expect(d.partTypes.get("BBB")!.gates[0]!.pins.map((p) => p.id)).toEqual(["2", "1"]);
  });

  it("numbers pins by the gate list, not the decal order, so pins sit where their wires end", () => {
    const { pinNet, warnings } = nets(FILE);
    expect(warnings.filter((w) => /aren't where their wires end/.test(w))).toEqual([]);
    expect(pinNet.get("U1.1")).toBe(pinNet.get("U2.1"));
    expect(pinNet.get("U1.1")).toMatch(/LINK$/);
    expect(pinNet.get("U3.2")).toMatch(/EN$/);
  });

  it("a named signal's pieces that don't touch are still one net", () => {
    const { pinNet } = nets(FILE);
    const stated = padsStatedNets(parsePadsLogic(FILE));
    for (const [name, pins] of stated) expect(new Set([...pins].map((x) => pinNet.get(x))), name).toEqual(new Set([pinNet.get([...pins][0]!)]));
    expect(pinNet.get("U1.2")).toBe(pinNet.get("U4.1"));
  });
});
