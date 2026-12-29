/**
 * Makes esp32-blink.bin: an ESP32's flash with esp32-blink.ino, built by Qixi's own build with Espressif's Arduino core
 * 3.3.8. It is in the repository so that the emulator is run where that core isn't installed (GitHub), by
 * packages/server/src/code/esp32-live.test.ts. What is linked into it, and under which licences: NOTICE.md.
 *   node fixtures/firmware/build-esp32.ts        (ARDUINO_PACKAGES=<…>/packages/arduino for a core elsewhere)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildProgram } from "../../packages/server/src/code/build.ts";
import { findEsp32Toolchain } from "../../packages/server/src/code/build-esp32.ts";
import { sourceHashOf } from "../../packages/server/src/code/programs.ts";

const tools = await findEsp32Toolchain(), file = "esp32-blink.ino";
if (typeof tools === "string") throw new Error(tools);
const sources = { [file]: readFileSync(join(import.meta.dirname, file), "utf8") };
const made = await buildProgram(tools, "esp32-blink", file, sources, sourceHashOf(sources), { target: "esp32" });
if (!made.image) throw new Error(made.build.problems.map((p) => p.text).join("\n"));
writeFileSync(join(import.meta.dirname, "esp32-blink.bin"), made.image);
console.log(`esp32-blink.bin: ${made.image.length} bytes, ${made.build.tool}`);
