/**
 * Test part library for binding (D0214, batch 6 item 2f): `zhinu-test/`, one
 * "real" 0603 resistor to bind a generic R to. TEST DATA: the part, its
 * maker, MPN and LCSC number are made up (C0000330 is no LCSC part). Its symbol
 * is drawn with longer leads than the generic R (pins at ±5.08 mm, not
 * ±3.81), so binding has to move the wire ends with the pins.
 *
 *   node fixtures/libraries/build.ts
 *
 * Written by claude-opus-5-5 for Ben, 2026-11-24. The cell is unverified: no
 * person has checked it (tests that need a verified part verify it themselves).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { genericLibrary, type LibraryCell, saveLibrary } from "../../packages/core/src/index.ts";

const here = join(import.meta.dirname, "zhinu-test");
const g = genericLibrary().cells["R"]!;
const pin = (n: "1" | "2") => ({ ...g.symbol.pins.find((p) => p.number === n)!, at: { x: 0, y: n === "1" ? 5.08 : -5.08 }, length: 2.54 });

const resistor: LibraryCell = {
  name: "ZT0603-330R",
  kind: "resistor",
  description: "TEST DATA (made-up part): thick-film resistor 330 Ω ±1 % 0.1 W, 0603",
  keywords: ["resistor", "330", "0603", "test"],
  symbol: {
    ...g.symbol,
    libId: "Zhinu_Test:ZT0603-330R",
    fields: { ...g.symbol.fields, Value: "330", Footprint: "Resistor_SMD:R_0603_1608Metric", Description: "TEST DATA: made-up 330 Ω 0603 resistor" },
    pins: [pin("1"), pin("2")],
  },
  parameters: {
    value: { default: "330", fixed: true, unit: "Ω", field: "Value", description: "Resistance" },
    tolerance: { default: "1%", fixed: true, description: "Tolerance" },
    power: { default: "0.1W", fixed: true, unit: "W", description: "Power rating" },
  },
  model: { fields: { "Sim.Device": "R", "Sim.Pins": "1=+ 2=-", "Sim.Params": "r=330" } },
  packages: { "0603": { footprint: "Resistor_SMD:R_0603_1608Metric" } },
  defaultPackage: "0603",
  datasheet: "https://example.com/zhinu-test/ZT0603-330R.pdf",
  sourcing: { manufacturer: "Zhinu Test Parts (made up)", mpn: "ZT0603-330R", alternates: [], distributors: { lcsc: "C0000330" }, lcsc: "C0000330", jlc: "basic" },
  provenance: {
    origin: "ai",
    createdBy: { kind: "agent", id: "batch-6-s5", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" },
    createdAt: "2026-11-24T00:00:00.000Z",
    why: "Test data for binding a generic part to a real one (D0214). Not a real part.",
    verification: { level: "unverified", stale: false, history: [] },
  },
};

rmSync(here, { recursive: true, force: true });
const files = saveLibrary({ name: "zhinu-test", title: "Zhinü test parts (made up)", description: "TEST DATA: made-up parts for Zhinü's tests. None of them exist.", cells: { [resistor.name]: resistor } });
for (const [p, text] of Object.entries(files)) {
  mkdirSync(dirname(join(here, p)), { recursive: true });
  writeFileSync(join(here, p), text);
}
console.log(`wrote ${Object.keys(files).length} files to ${here}`);
