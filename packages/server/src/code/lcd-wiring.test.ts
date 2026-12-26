/** A display on the breadboard (D0542): it hangs over the front edge, its wires go in behind it, and none ends under it. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeNetlist } from "@zhinu/core";
import { importKicadSchematic } from "@zhinu/kicad-io";
import { expect, test } from "vitest";
import { checkWiring, layOut, wiringParts } from "./wiring.ts";

test("a 16x2 display with its header in the front row is the schematic's circuit", async () => {
  const p = await importKicadSchematic("uno_lcd.kicad_sch", async (f) => readFileSync(join(import.meta.dirname, "../../../../fixtures/kicad/uno_lcd", f), "utf8"));
  const { parts, left } = wiringParts(p, computeNetlist(p)), l = layOut(parts), all = [...parts, l.breadboard];
  expect(left).toEqual([]);
  expect(parts.find((x) => x.ref === "DS1")).toMatchObject({ kind: "display", model: "LCD1602" });
  expect(checkWiring(l.wiring, all)).toEqual([]);
  const ends = l.wiring.wires.flatMap((w) => [w.from, w.to]), at = l.wiring.parts.find((x) => x.ref === "DS1")!;
  // Every wired pin but none under the display: a wire in row b or on the front rail there is refused.
  expect(ends.some((e) => e.ref === "BB1" && /^[ab]\d/.test(e.point) && Math.abs(82 + 5 + (Number(e.point.slice(1)) - 1) * 2.54 - at.at[0]) < 19)).toBe(false);
  const x = Math.round((at.at[0] - 82 - 5) / 2.54) + 1, w = l.wiring.wires.find((y) => y.from.ref === "BB1" || y.to.ref === "BB1")!;
  const under = { ...l.wiring, wires: l.wiring.wires.map((y) => (y === w ? { ...y, to: { ref: "BB1", point: `+${x}` } } : y)) };
  expect(checkWiring(under, all).join("\n")).toContain("which DS1 covers");
});

test("one with an I2C board lies beside the breadboard, a jumper on each of its four pins", async () => {
  const p = await importKicadSchematic("uno_lcd_i2c.kicad_sch", async (f) => readFileSync(join(import.meta.dirname, "../../../../fixtures/kicad/uno_lcd_i2c", f), "utf8"));
  const { parts, left } = wiringParts(p, computeNetlist(p)), l = layOut(parts), all = [...parts, l.breadboard];
  expect(left).toEqual([]);
  expect(parts.find((x) => x.ref === "DS1")).toMatchObject({ kind: "display", model: "LCD1602-I2C" });
  expect(checkWiring(l.wiring, all)).toEqual([]);
  const on = l.wiring.wires.flatMap((w) => [w.from, w.to]).filter((e) => e.ref === "DS1").map((e) => e.point).sort();
  expect(on).toEqual(["1", "2", "3", "4"]);
});

test("an OLED stands on its four pins in the front row", async () => {
  const p = await importKicadSchematic("uno_oled.kicad_sch", async (f) => readFileSync(join(import.meta.dirname, "../../../../fixtures/kicad/uno_oled", f), "utf8"));
  const { parts } = wiringParts(p, computeNetlist(p)), l = layOut(parts);
  expect(parts.find((x) => x.ref === "DS1")).toMatchObject({ kind: "display", model: "SSD1306" });
  expect(checkWiring(l.wiring, [...parts, l.breadboard])).toEqual([]);
});
