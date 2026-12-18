/**
 * Test datasheets for D0135/D0136/D0242–D0245 (and D0386: a passive family, ZRC_L): five made-up parts (one in two revisions) laid out like real
 * datasheets (pin tables with package columns and wrapped descriptions,
 * electrical characteristics continued over a page, a figure), as PDFs.
 * The parts don't exist; their numbers are plausible for their kind, chosen
 * for the tests (FITTED, not any maker's).
 *
 *   node fixtures/datasheets/build.ts
 *
 * Written by claude-opus-5-5 for Ben, 2026-11-20.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Doc, table, writePdf } from "./pdf.ts";

const here = import.meta.dirname;

function title(p: ReturnType<Doc["page"]>, mpn: string, line: string, maker = "Zhinu Test Semiconductor") {
  p.texts.push({ x: 50, y: 40, size: 20, text: mpn, bold: true });
  p.texts.push({ x: 50, y: 66, size: 12, text: line, bold: true });
  p.texts.push({ x: 50, y: 84, size: 8, text: `${maker} - test datasheet for Zhinu (not a real part)` });
  p.lines.push({ x1: 50, y1: 96, x2: 562, y2: 96, width: 1 });
}

/** A package drawing's dimension table (mm), as makers print them: a MILLIMETERS group over SYMBOL / MIN / NOM / MAX. */
function dimensions(p: ReturnType<Doc["page"]>, y: number, heading: string, rows: string[][]) {
  p.texts.push({ x: 50, y, size: 11, text: heading, bold: true });
  p.texts.push({ x: 50, y: y + 16, size: 8, text: "(package drawing: top, side and end views; not to scale)" });
  // The outline itself (a box with leads), so the page looks like a drawing.
  p.lines.push({ x1: 320, y1: y + 40, x2: 420, y2: y + 40 }, { x1: 420, y1: y + 40, x2: 420, y2: y + 120 }, { x1: 420, y1: y + 120, x2: 320, y2: y + 120 }, { x1: 320, y1: y + 120, x2: 320, y2: y + 40 });
  return table(p, { x: 50, y: y + 40 }, [0, 60, 110, 160], [[undefined, "MILLIMETERS", undefined, undefined], ["SYMBOL", "MIN", "NOM", "MAX"]], rows, { rule: 220 });
}

// ---------- ZL3301: 300 mA LDO, fixed 3.3 V, SOT-23-5 and DFN-6 (revisions A and B, D0245) ----------
for (const rev of ["A", "B"] as const) {
  const d = new Doc();
  const p1 = d.page();
  title(p1, "ZL3301", "300-mA Low-Dropout Linear Regulator, 3.3 V Fixed Output");
  p1.texts.push({ x: 400, y: 40, size: 8, text: rev === "A" ? "Revision A, 2026-01-15" : "Revision B, 2026-06-02" });
  p1.texts.push({ x: 50, y: 110, size: 9, text: "The ZL3301 is a low-dropout linear regulator with a 50-uA quiescent current and 230-mV dropout at 300 mA." });
  p1.texts.push({ x: 50, y: 160, size: 11, text: "6 Pin Configuration and Functions", bold: true });
  p1.texts.push({ x: 50, y: 180, size: 9, text: "Table 1. Pin Functions", bold: true });
  table(p1, { x: 50, y: 200 }, [0, 60, 120, 180, 230], [["PIN", undefined, undefined, undefined, undefined], ["NAME", "SOT-23-5", "DFN-6", "TYPE", "DESCRIPTION"]], [
    ["VIN", "1", "6", "I", "Input supply. Bypass with a 1-uF capacitor to GND."],
    ["GND", "2", "3", "G", "Ground."],
    ["EN", "3", "4", "I", "Enable. Drive high to turn the regulator on; drive low to\nturn it off. Do not leave floating."],
    ["NC", "4", "2, 5", "-", "No internal connection."],
    ["VOUT", "5", "1", "O", "Regulated output. Bypass with a 1-uF capacitor to GND."],
    ["Thermal pad", "-", "EP", "-", "Connect to GND for best thermal performance."],
  ]);
  p1.texts.push({ x: 50, y: 330, size: 7, text: "I = input, O = output, G = ground." });
  const p2 = d.page();
  p2.texts.push({ x: 50, y: 40, size: 11, text: "7.5 Electrical Characteristics", bold: true });
  p2.texts.push({ x: 50, y: 56, size: 8, text: "At TA = 25 C, VIN = VOUT(nom) + 1 V, IOUT = 1 mA, VEN = VIN, CIN = COUT = 1 uF (unless otherwise noted)" });
  const cols = [0, 130, 175, 330, 370, 410, 450];
  const head = [["PARAMETER", "SYMBOL", "TEST CONDITIONS", "MIN", "TYP", "MAX", "UNIT"]];
  table(p2, { x: 50, y: 80 }, cols, head, [
    ["Input voltage range", "VIN", "", "1.8", "", "6.0", "V"],
    ["Output voltage", "VOUT", "VIN = 4.3 V, IOUT = 1 mA", "3.234", "3.3", "3.366", "V"],
    ["Line regulation", "", "4.3 V < VIN < 6 V", "", "0.02", "0.1", "%/V"],
    ["Load regulation", "", "1 mA < IOUT < 300 mA", "", "0.5", "1", "%"],
    ["Dropout voltage", "VDO", "IOUT = 100 mA", "", "75", "120", "mV"],
    ["", "", "IOUT = 300 mA", "", rev === "A" ? "230" : "250", "350", "mV"],
    ["Quiescent current", "IQ", "VIN = 4.3 V, IOUT = 0 mA", "", "50", "90", "uA"],
    ["Ground pin current", "IGND", "VIN = 4.3 V, IOUT = 300 mA", "", "", "400", "uA"],
  ]);
  p2.texts.push({ x: 50, y: 740, size: 7, text: "ZL3301 test datasheet  -  page 2" });
  const p3 = d.page();
  p3.texts.push({ x: 50, y: 40, size: 9, text: "Electrical Characteristics (continued)", bold: true });
  table(p3, { x: 50, y: 60 }, cols, head, [
    ["Output current limit", "ILIM", "VIN = 4.8 V, VOUT = 0.9 x VOUT(nom)", "330", "500", "700", "mA"],
    ["Power-supply rejection\nratio", "PSRR", "f = 1 kHz, IOUT = 30 mA", "", "65", "", "dB"],
    ["EN high threshold", "VEN(HI)", "", "1.2", "", "", "V"],
    ["EN low threshold", "VEN(LO)", "", "", "", "0.4", "V"],
  ]);
  // Figure 1: dropout vs output current (axes, ticks, a curve).
  p3.texts.push({ x: 120, y: 300, size: 9, text: "Figure 1. Dropout Voltage vs Output Current", bold: true });
  const X0 = 100, X1 = 400, Y0 = 560, Y1 = 330; // plot box, top-left coordinates
  p3.lines.push({ x1: X0, y1: Y0, x2: X1, y2: Y0 }, { x1: X0, y1: Y0, x2: X0, y2: Y1 });
  for (let i = 0; i <= 3; i++) {
    const x = X0 + ((X1 - X0) * i) / 3;
    p3.lines.push({ x1: x, y1: Y0, x2: x, y2: Y0 + 4 });
    p3.texts.push({ x: x - 8, y: Y0 + 8, size: 7, text: String(i * 100) });
  }
  for (let i = 0; i <= 4; i++) {
    const y = Y0 - ((Y0 - Y1) * i) / 4;
    p3.lines.push({ x1: X0 - 4, y1: y, x2: X0, y2: y });
    p3.texts.push({ x: X0 - 26, y: y - 3, size: 7, text: String(i * 100) });
  }
  p3.texts.push({ x: 200, y: Y0 + 20, size: 8, text: "Output Current (mA)" });
  p3.texts.push({ x: 40, y: Y1 - 14, size: 8, text: "Dropout (mV)" });
  const vdo = (ma: number) => 2 + 0.76 * ma; // mV
  let prev: [number, number] | undefined;
  for (let ma = 0; ma <= 300; ma += 10) {
    const pt: [number, number] = [X0 + ((X1 - X0) * ma) / 300, Y0 - ((Y0 - Y1) * vdo(ma)) / 400];
    if (prev) p3.lines.push({ x1: prev[0], y1: prev[1], x2: pt[0], y2: pt[1], width: 1.2 });
    prev = pt;
  }
  // Page 4: the SOT-23-5 package drawing (JEDEC MO-178 AA numbers; revision B corrects E1's max, D0245's test).
  const p4 = d.page();
  dimensions(p4, 40, "9 Mechanical: SOT-23-5 (DBV) Package Outline", [
    ["A", "0.90", "", "1.45"],
    ["A1", "0.00", "", "0.15"],
    ["b", "0.30", "", "0.50"],
    ["c", "0.08", "", "0.22"],
    ["D", "2.80", "2.90", "3.00"],
    ["E", "2.60", "2.80", "3.00"],
    ["E1", "1.50", "1.60", rev === "A" ? "1.75" : "1.70"],
    ["e", "", "0.95 BSC", ""],
    ["L", "0.30", "0.45", "0.60"],
  ]);
  p4.texts.push({ x: 50, y: 300, size: 8, text: "NOTES: 1. All dimensions in millimeters. 2. Body dimensions D and E1 exclude mold flash." });
  writeFileSync(join(here, rev === "A" ? "ZL3301.pdf" : "ZL3301_revB.pdf"), writePdf(d));
}

// ---------- ZQ2404: 4-port USB 2.0 hub, QFN-24 4 x 4 mm with exposed pad ----------
{
  const d = new Doc();
  const p1 = d.page();
  title(p1, "ZQ2404", "4-Port USB 2.0 Hub Controller");
  p1.texts.push({ x: 400, y: 40, size: 8, text: "Revision A, 2026-03-10" });
  p1.texts.push({ x: 50, y: 160, size: 11, text: "Pin Functions", bold: true });
  const names: [string, string, string][] = [
    ["VBUS_DET", "I", "Upstream VBUS detect"], ["DM0", "I/O", "Upstream USB D-"], ["DP0", "I/O", "Upstream USB D+"], ["VDD33", "P", "3.3-V supply"], ["DM1", "I/O", "Port 1 D-"], ["DP1", "I/O", "Port 1 D+"],
    ["DM2", "I/O", "Port 2 D-"], ["DP2", "I/O", "Port 2 D+"], ["VDD33", "P", "3.3-V supply"], ["DM3", "I/O", "Port 3 D-"], ["DP3", "I/O", "Port 3 D+"], ["DM4", "I/O", "Port 4 D-"],
    ["DP4", "I/O", "Port 4 D+"], ["PWREN", "O", "Port power enable"], ["OVCUR", "I", "Overcurrent input, active low"], ["VDD18", "P", "1.8-V regulator output"], ["XTALO", "O", "Crystal output"], ["XTALI", "I", "Crystal input, 12 MHz"],
    ["RESET", "I", "Reset, active low"], ["LED", "O", "Status LED"], ["TEST", "I", "Tie to GND"], ["VDD33", "P", "3.3-V supply"], ["RREF", "I", "Reference resistor 12 kohm to GND"], ["NC", "-", "No internal connection"],
  ];
  table(p1, { x: 50, y: 180 }, [0, 70, 120, 160], [["NAME", "QFN-24", "TYPE", "DESCRIPTION"]], [
    ...names.map(([n, t, desc], i) => [n, String(i + 1), t, desc]),
    ["GND", "EP", "G", "Exposed pad: ground. Solder to the board."],
  ], { size: 7 });
  const p2 = d.page();
  const y = dimensions(p2, 40, "10 Mechanical: QFN-24 (RGE) 4 x 4 mm, 0.5 mm Pitch", [
    ["A", "0.70", "0.75", "0.80"],
    ["A1", "0.00", "0.02", "0.05"],
    ["b", "0.18", "0.25", "0.30"],
    ["D", "3.90", "4.00", "4.10"],
    ["D2", "2.50", "2.60", "2.70"],
    ["E", "3.90", "4.00", "4.10"],
    ["E2", "2.50", "2.60", "2.70"],
    ["e", "", "0.50 BSC", ""],
    ["L", "0.30", "0.40", "0.50"],
  ]);
  // The maker's recommended land pattern, as a small table (many print it only as a drawing: then a person or agent enters it).
  p2.texts.push({ x: 50, y: y + 30, size: 11, text: "Recommended Land Pattern", bold: true });
  table(p2, { x: 50, y: y + 50 }, [0, 60, 120], [["SYMBOL", "VALUE", "DESCRIPTION"]], [
    ["C", "3.90", "Pad centre to pad centre"],
    ["X", "0.25", "Pad width"],
    ["Y", "0.80", "Pad length"],
    ["X2", "2.60", "Thermal pad width"],
    ["Y2", "2.60", "Thermal pad length"],
  ], { rule: 260 });
  writeFileSync(join(here, "ZQ2404.pdf"), writePdf(d));
}

// ---------- ZA6202: dual op-amp, SOIC-8 ----------
{
  const d = new Doc();
  const p1 = d.page();
  title(p1, "ZA6202", "Dual 1-MHz Rail-to-Rail Operational Amplifier");
  p1.texts.push({ x: 50, y: 160, size: 11, text: "Pin Functions", bold: true });
  table(p1, { x: 50, y: 180 }, [0, 50, 110, 150], [["PIN NO.", "NAME", "I/O", "DESCRIPTION"]], [
    ["1", "OUTA", "O", "Output, channel A"],
    ["2", "-INA", "I", "Inverting input, channel A"],
    ["3", "+INA", "I", "Noninverting input, channel A"],
    ["4", "V-", "-", "Negative supply or ground"],
    ["5", "+INB", "I", "Noninverting input, channel B"],
    ["6", "-INB", "I", "Inverting input, channel B"],
    ["7", "OUTB", "O", "Output, channel B"],
    ["8", "V+", "-", "Positive supply"],
  ]);
  p1.texts.push({ x: 50, y: 330, size: 9, text: "Package: SOIC-8 (D)" });
  p1.texts.push({ x: 50, y: 370, size: 11, text: "Electrical Characteristics", bold: true });
  p1.texts.push({ x: 50, y: 386, size: 8, text: "VS = 5 V, TA = 25 C, RL = 10 kohm connected to VS/2 (unless otherwise noted)" });
  table(p1, { x: 50, y: 410 }, [0, 130, 175, 330, 370, 410, 450], [["PARAMETER", "SYMBOL", "CONDITIONS", "MIN", "TYP", "MAX", "UNIT"]], [
    ["Input offset voltage", "VOS", "VCM = VS/2", "", "0.5", "3", "mV"],
    ["Open-loop voltage gain", "AOL", "0.1 V < VO < 4.9 V", "90", "100", "", "dB"],
    ["Gain-bandwidth product", "GBW", "CL = 10 pF", "", "1", "", "MHz"],
    ["Slew rate", "SR", "G = +1, 2-V step", "", "0.6", "", "V/us"],
    ["Quiescent current per\namplifier", "IQ", "VDD = 5 V, IO = 0 mA", "", "0.5", "0.75", "mA"],
  ]);
  writeFileSync(join(here, "ZA6202.pdf"), writePdf(d));
}

// ---------- ZD4150: small-signal diode, SOD-123 ----------
{
  const d = new Doc();
  const p1 = d.page();
  title(p1, "ZD4150", "Small-Signal Fast Switching Diode");
  p1.texts.push({ x: 50, y: 160, size: 11, text: "Pin Description", bold: true });
  table(p1, { x: 50, y: 180 }, [0, 60, 120], [["SOD-123", "NAME", "FUNCTION"]], [
    ["1", "K", "Cathode"],
    ["2", "A", "Anode"],
  ]);
  p1.texts.push({ x: 50, y: 260, size: 11, text: "Electrical Characteristics (TA = 25 C)", bold: true });
  table(p1, { x: 50, y: 280 }, [0, 130, 175, 330, 370, 410, 450], [["PARAMETER", "SYMBOL", "CONDITIONS", "MIN", "TYP", "MAX", "UNIT"]], [
    ["Forward voltage", "VF", "IF = 1 mA", "", "0.61", "0.715", "V"],
    ["", "", "IF = 10 mA", "", "0.72", "0.855", "V"],
    ["", "", "IF = 100 mA", "", "0.91", "1.0", "V"],
    ["Reverse current", "IR", "VR = 75 V", "", "", "1", "uA"],
    ["Diode capacitance", "CD", "VR = 0 V, f = 1 MHz", "", "1.5", "4", "pF"],
    ["Reverse recovery time", "trr", "IF = IR = 10 mA", "", "", "4", "ns"],
  ]);
  writeFileSync(join(here, "ZD4150.pdf"), writePdf(d));
}


// ---------- ZRC_L: thick film chip resistor family (passive, batch 18 item 9, D0386) ----------
// Laid out like a passive's datasheet (an ordering-code page, a dimension table per size with nominal ± tolerance
// cells, characteristics per size as rows), so the agent's reading can be tested without a maker's PDF. The ordering
// code follows the common thick-film scheme (RC<size><tol><packing>-<reel><value>L) so the test's MPN looks like one.
{
  const d = new Doc();
  const p1 = d.page();
  title(p1, "ZRC_L series", "General Purpose Thick Film Chip Resistors, 0402 to 0805", "Zhinu Test Passives");
  p1.texts.push({ x: 50, y: 110, size: 11, text: "ORDERING INFORMATION - GLOBAL PART NUMBER", bold: true });
  p1.texts.push({ x: 50, y: 130, size: 10, text: "RC XXXX X X - XX XXXX L", bold: true });
  table(p1, { x: 50, y: 160 }, [0, 90, 180, 270, 380], [["(1) SIZE", "(2) TOLERANCE", "(3) PACKING", "(4) REEL", "(5) RESISTANCE"]], [
    ["0402", "F = 1 %", "R = Paper taping", "07 = 7 inch dia. reel", "5R6 = 5.6 ohm"],
    ["0603", "J = 5 % (for jumper", "", "13 = 13 inch dia. reel", "56R = 56 ohm"],
    ["0805", "ordering, use code J)", "", "", "4K7 = 4.7 kohm, 100K = 100 kohm, 1M = 1 Mohm"],
  ]);
  p1.texts.push({ x: 50, y: 250, size: 9, text: "Example: RC0402JR-07100KL = 0402, 5 %, paper taping, 7 inch reel, 100 kohm." });
  p1.texts.push({ x: 50, y: 300, size: 11, text: "Table 1 Dimensions (mm)", bold: true });
  table(p1, { x: 50, y: 320 }, [0, 70, 150, 230, 310], [["TYPE", "L (mm)", "W (mm)", "H (mm)", "I2 (mm)"]], [
    ["RC0402", "1.00 +/- 0.05", "0.50 +/- 0.05", "0.32 +/- 0.05", "0.25 +/- 0.10"],
    ["RC0603", "1.60 +/- 0.10", "0.80 +/- 0.10", "0.45 +/- 0.10", "0.25 +/- 0.15"],
    ["RC0805", "2.00 +/- 0.10", "1.25 +/- 0.10", "0.50 +/- 0.10", "0.35 +/- 0.20"],
  ]);
  const p2 = d.page();
  p2.texts.push({ x: 50, y: 40, size: 11, text: "Table 2 Characteristics", bold: true });
  table(p2, { x: 50, y: 70 }, [0, 60, 130, 200, 290, 400], [["TYPE", "POWER", "MAX. WORKING", "TOLERANCE", "RESISTANCE RANGE", "SERIES"], ["", "AT 70 C", "VOLTAGE", "", "", ""]], [
    ["RC0402", "1/16 W", "50 V", "+/- 5 %", "1 ohm to 22 Mohm", "E24"],
    ["", "", "", "+/- 1 %", "1 ohm to 10 Mohm", "E24/E96"],
    ["RC0603", "1/10 W", "75 V", "+/- 5 %", "1 ohm to 22 Mohm", "E24"],
    ["", "", "", "+/- 1 %", "1 ohm to 10 Mohm", "E24/E96"],
    ["RC0805", "1/8 W", "150 V", "+/- 5 %", "1 ohm to 100 Mohm", "E24"],
    ["", "", "", "+/- 1 %", "1 ohm to 10 Mohm", "E24/E96"],
  ]);
  p2.texts.push({ x: 50, y: 220, size: 9, text: "Operating temperature range -55 C to +155 C. TCR +/- 100 ppm/C (1 ohm to 10 Mohm), +/- 200 ppm/C above." });
  p2.texts.push({ x: 50, y: 240, size: 9, text: "Packing: 7 inch reel 10,000 pcs (0402: 10,000; 0603 and 0805: 5,000), 13 inch reel 50,000 pcs (0805: 20,000)." });
  writeFileSync(join(here, "ZRC_L.pdf"), writePdf(d));
}

console.log("Wrote ZRC_L.pdf, ZL3301.pdf, ZL3301_revB.pdf, ZQ2404.pdf, ZA6202.pdf, ZD4150.pdf");
