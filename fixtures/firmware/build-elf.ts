/**
 * fixtures/firmware/servo-tone.hex and .elf for the browser test of the servo and the buzzer (b46-servo-sound.spec.ts):
 * built as Qixi builds a program, so that it runs live where there are no Arduino tools. The core only, no library.
 *   node fixtures/firmware/build-elf.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildProgram, findToolchain } from "../../packages/server/src/code/build.ts";

const at = (e: string) => join(import.meta.dirname, `servo-tone.${e}`);
const t = await findToolchain();
if (typeof t === "string") throw new Error(t);
const b = await buildProgram(t, "servo-tone", "servo-tone.ino", { "servo-tone.ino": readFileSync(at("ino"), "utf8") }, "fixture");
if (!b.hex || !b.elf) throw new Error(JSON.stringify(b.build.problems));
if (b.elf.includes(homedir())) throw new Error("The .elf names this computer's home folder: don't commit it");
writeFileSync(at("hex"), b.hex);
writeFileSync(at("elf"), b.elf);
console.log(`${b.build.tool}: .elf ${b.elf.length} bytes`);
