/** What A finds without KiCad's libraries (batch 49, the first tester's visit). */
import { type CellSummary, genericLibrary, GENERIC_LIBRARY } from "@zhinu/core";
import { expect, it } from "vitest";
import { findCells, noKicadText, rankCells, withoutKicad } from "./chooser-cells.ts";

const generics = Object.values(genericLibrary().cells).map((c) => ({ library: GENERIC_LIBRARY, name: c.name, kind: c.kind, description: c.description, pins: c.symbol.pins.length, packages: {}, verification: "unverified", symbol: c.symbol }) as CellSummary);
const names = (q: string, cells = generics) => rankCells(cells, q).map((h) => h.cell.cell);

it("the usual words find the generic part first", () => {
  expect(names("resistor")[0]).toBe("R");
  expect(names("R")).toEqual(["R", "R_Pot"]);
  expect(names("C").slice(0, 2)).toEqual(["C", "C_Polarized"]);
  expect(names("cap")[0]).toBe("C");
  expect(names("ground")).toContain("GND");
  expect(names("GND")[0]).toBe("GND");
  expect(names("op amp")[0]).toBe("OpAmp");
  expect(names("led")[0]).toBe("LED");
  expect(rankCells(generics, "R")[0]).toMatchObject({ libId: "Zhinu_Generic:R", generic: true, cell: { library: GENERIC_LIBRARY, cell: "R" } });
});

it("the knowledge base's own cells come after the generic ones; a proposal or a cell with no symbol isn't offered", () => {
  const r = generics.find((c) => c.name === "R")!;
  const own = { ...r, library: "mine", name: "LM358", kind: "opamp", description: "Dual op-amp" } as CellSummary;
  expect(names("lm358", [own, ...generics].filter((c) => /lm358/i.test(c.name)))).toEqual(["LM358"]);
  expect(rankCells([own, ...generics], "op amp").map((h) => h.generic).indexOf(false)).toBeGreaterThan(0);
  expect(names("lm358", [{ ...own, proposed: true }])).toEqual([]);
  expect(names("lm358", [{ ...own, symbol: { ...r.symbol!, pins: [], graphics: [] } }])).toEqual([]);
});

it("every library is asked but KiCad's, the mechanical built-in one and one that can't be read", async () => {
  const asked: string[] = [];
  const lib = (name: string, more = {}) => ({ name, title: name, description: "", builtin: false, cells: 1, location: "", ...more });
  const client = { call: async (_m: string, p: { library: string }) => (asked.push(p.library), { cells: p.library === GENERIC_LIBRARY ? generics : [] }) };
  const libs = [lib(GENERIC_LIBRARY, { builtin: true }), lib("mine"), lib("broken", { error: "no" }), lib("hardware", { builtin: true, mechanical: true })];
  expect((await findCells(client as never, libs, "R"))[0]!.cell.cell).toBe("R");
  expect(asked).toEqual([GENERIC_LIBRARY, "mine"]);
  expect(withoutKicad(libs)).toBe(true);
});

it("on somebody's server the line is short and names nothing the person can't do", () => {
  expect(noKicadText(true, "R", true)).toBe("This Qixi doesn't have KiCad's parts.");
  expect(noKicadText(true, "lm358", false)).toMatch(/^Nothing here is called “lm358”\. Try what it is/);
  expect(noKicadText(true, "lm358", false)).not.toMatch(/Setup|script|KICAD9/);
  expect(noKicadText(false, "R", true)).toMatch(/Qixi Setup/);
});
