/** Every call parameter that sounds like a cell is said to be a cell's id, or said not to be one (Qixi Q0084). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CELL_PARAMS } from "@zhinu/kb-host";
import { expect, it } from "vitest";

/** `cell`, `item`, `design` or `assembly` that isn't a cell's id: never translated. */
const NOT_IDS = new Set([
  // A library cell's name (with `library`), or a library part.
  "libraries.cell", "libraries.output", "libraries.place", "libraries.putCell", "libraries.decide", "libraries.link", "libraries.saveSymbol", "libraries.updateParts", "libraries.versions", "libraries.view",
  "masks.evaluate", "masks.unmasked", "masks.refresh", "models3d.add", "models3d.cell", "models3d.place", "part.bind", "datasheet.family.propose", "niulang.library.uses", "niulang.library.place", "niulang.library.add",
  "sim.model.fit", "sim.model.list", "sim.model.entries", "sim.model.link",
  // A yes or no: "Change designs, this once" (Q0572).
  "rooms.answer",
  // The path of a cell's schematic folder.
  "bringup.plan", "diagnosis.list", "units.create", "system.placeBlock", "system.updateBlocks",
]);

const REPO = join(import.meta.dirname, "../../..");
/** The calls in a protocol file whose own parameters (not nested ones) have one of the words. */
function callsWith(file: string, prefix = ""): string[] {
  const src = readFileSync(join(REPO, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
  const out: string[] = [];
  for (const m of src.matchAll(/"?([A-Za-z][\w.]*)"?\s*:\s*\{\s*params:\s*\{/g)) {
    let depth = 1, own = "";
    for (let i = m.index + m[0].length; depth > 0 && i < src.length; i++) {
      const c = src[i]!;
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (depth === 1) own += c;
    }
    if (/(^|[;\s])(cell|item|design|assembly)\??:/.test(own)) out.push(prefix + m[1]!);
  }
  return out;
}

it("each such call is in one of the two lists", () => {
  const core = readdirSync(join(REPO, "packages/core/src")).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const calls = [...core.flatMap((f) => callsWith(`packages/core/src/${f}`)), ...callsWith("packages/niulang-core/src/api.ts", "niulang.")];
  expect(calls.length).toBeGreaterThan(80); // the files are read as they are written today
  expect(calls.filter((m) => !CELL_PARAMS.has(m) && !NOT_IDS.has(m))).toEqual([]);
});
it("a library cell's name is never taken for an id", () => {
  for (const m of NOT_IDS) expect(CELL_PARAMS.get(m) ?? [], m).not.toContain("cell");
});
