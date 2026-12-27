/**
 * fixtures/firmware/servo-tone, lcd, lcd-i2c, oled, i2c-edges, i2c-reset and thermostat, .hex and .elf, for the browser tests of the servo and the buzzer
 * (b46-servo-sound.spec.ts) of the display (b48-e-lcd.spec.ts) and of a circuit that warms its own sensor (b49-b-heat.spec.ts):
 * built as Qixi builds a program, so that it runs live where there are no Arduino tools. The core only, no library.
 *   node fixtures/firmware/build-elf.ts [servo-tone | lcd | lcd-i2c | oled | i2c-edges | i2c-reset | thermostat]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildProgram, findToolchain } from "../../packages/server/src/code/build.ts";

const t = await findToolchain();
if (typeof t === "string") throw new Error(t);
for (const name of process.argv[2] ? [process.argv[2]] : ["servo-tone", "lcd", "lcd-i2c", "oled", "i2c-edges", "i2c-reset", "thermostat"]) {
  const at = (e: string) => join(import.meta.dirname, `${name}.${e}`);
  const b = await buildProgram(t, name, `${name}.ino`, { [`${name}.ino`]: readFileSync(at("ino"), "utf8") }, "fixture");
  if (!b.hex || !b.elf) throw new Error(JSON.stringify(b.build.problems));
  if (b.elf.includes(homedir())) throw new Error("The .elf names this computer's home folder: don't commit it");
  writeFileSync(at("hex"), b.hex);
  writeFileSync(at("elf"), b.elf);
  console.log(`${name}, ${b.build.tool}: .elf ${b.elf.length} bytes`);
}
