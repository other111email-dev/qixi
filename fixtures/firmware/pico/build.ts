/** Writes the Pico's test programs (programs.ts) as .uf2 files beside this one. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { blink, knob, uf2 } from "./programs.ts";

for (const [name, make] of Object.entries({ blink, knob })) writeFileSync(join(import.meta.dirname, `${name}.uf2`), uf2(make()));
