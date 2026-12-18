/**
 * Writes Niulang's Phase 0 demo knowledge base into fixtures/niulang/ecc83-kb
 * (Niulang D0010; the builder is packages/kb-niulang/src/fixture.ts).
 * Run: node fixtures/niulang/build.ts
 */
import { join } from "node:path";
import { buildFixture, ECC83_PCB } from "../../packages/kb-niulang/src/fixture.ts";
import { existsSync } from "node:fs";

const out = join(import.meta.dirname, "ecc83-kb");
if (!existsSync(ECC83_PCB)) console.warn(`${ECC83_PCB} isn't here (KiCad's demos aren't installed): the board item points at it anyway, and checks that need the board will say it's missing.`);
const r = await buildFixture(out);
console.log(`Wrote ${r.files.length} files to ${out}${r.boardStep ? " (board STEP from kicad-cli, not committed)" : " (no kicad-cli: no board STEP)"}.`);
