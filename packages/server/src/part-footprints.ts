/**
 * Footprints a design carries itself (Zhinü D0556) on the host: found by id for everything that reads a footprint
 * (preview, pad check, layout, 3D, design rules), and written to KiCad as the project's own library:
 * `Qixi_Parts.pretty/<name>.kicad_mod` and its line in the project's `fp-lib-table`.
 *
 * The design's own come first. One it doesn't have (a part pasted from another cell) is looked for in the knowledge
 * base's libraries: the name ends in a hash of its numbers, so what is found is the same footprint or none.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type FootprintModel, isPartFootprint, type Library, makerFootprint, makerPackages, PART_FOOTPRINT_LIB, standAlike, type PartFootprint, type Project } from "@zhinu/core";
import { parseFootprint, writeFootprint } from "@zhinu/kicad-io";
import { footprintText } from "./export.ts";
import { fpLibTableWith } from "./datasheet-footprint.ts";

export type PartFootprintFinder = (libId: string) => PartFootprint | undefined;

const ofLibrary = new WeakMap<Library, Map<string, PartFootprint>>();
/** Every maker's footprint of a library, by id; worked out once per reading of it. */
function footprintsIn(lib: Library): Map<string, PartFootprint> {
  let m = ofLibrary.get(lib);
  if (!m) {
    m = new Map();
    for (const c of Object.values(lib.cells)) for (const pkg of makerPackages(c)) {
      const r = makerFootprint(lib.name, c, pkg);
      if (r.asked && r.why === undefined) m.set(r.libId, r.footprint);
    }
    ofLibrary.set(lib, m);
  }
  return m;
}

/** A design's footprint by id, else the knowledge base's libraries' (`libraries` is asked only then). */
export function findPartFootprint(libId: string, project: Pick<Project, "libraries"> | undefined, libraries?: () => Iterable<Library>): PartFootprint | undefined {
  if (!isPartFootprint(libId)) return undefined;
  const own = project?.libraries?.footprints;
  if (own && Object.hasOwn(own, libId)) return own[libId];
  for (const lib of libraries?.() ?? []) {
    const hit = footprintsIn(lib).get(libId);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Do a part's own pads stand as KiCad's footprint for its package does? Then what is known of KiCad's (JLC's turn for a
 * package family) holds for them too; else `why` it isn't known.
 */
export function standsAsKicad(fp: PartFootprint | undefined): { kicad: string } | { why: string; kicad?: string } {
  const kicad = fp?.from.kicad, text = kicad && footprintText(kicad), theirs = text ? parseFootprint(text) : undefined;
  if (!fp || !kicad) return { why: "KiCad's footprint for the package isn't known here" };
  if (!theirs) return { why: `KiCad's ${kicad.split(":")[1]} isn't here to compare the maker's pads with`, kicad };
  return standAlike(fp.pads, theirs.pads.filter((p) => p.copper)) ? { kicad } : { why: `the maker's pads don't stand as KiCad's ${kicad.split(":")[1]} (another way round, or other numbers)`, kicad };
}

/** The same, for who looks at the part: undefined where nothing is to be said. */
export function standNote(fp: PartFootprint): string | undefined {
  const r = standsAsKicad(fp);
  return "why" in r ? `${r.why[0]!.toUpperCase()}${r.why.slice(1)}: for JLCPCB, check how the part stands in its placement preview` : undefined;
}

/** As far as a pad's middle may be from the same pad of KiCad's footprint for KiCad's 3D model to stand right on it. */
const SAME_PLACE = 1;

/**
 * The `.kicad_mod` text. KiCad's 3D model of the same package comes with it where KiCad's footprint is here and every
 * pad lies where its own does: a footprint drawn the other way round would have the model turned. `own`: the part's own
 * shape instead (Q0593).
 */
export function partFootprintText(fp: PartFootprint | undefined, own?: readonly FootprintModel[]): string | undefined {
  if (!fp) return undefined;
  const text = writeFootprint(fp);
  if (own?.length) return withModels(text, own);
  const kicad = fp.from.kicad && footprintText(fp.from.kicad), theirs = kicad ? parseFootprint(kicad) : undefined;
  if (!theirs?.models?.length || !standAlike(fp.pads, theirs.pads.filter((p) => p.copper)) || !fp.pads.every((p) => theirs.pads.some((k) => k.number === p.number && Math.hypot(k.x - p.x, k.y - p.y) <= SAME_PLACE))) return text;
  return withModels(text, theirs.models);
}
function withModels(text: string, own: readonly FootprintModel[]): string {
  const nums = (v: { x: number; y: number; z: number }) => `(xyz ${v.x} ${v.y} ${v.z})`;
  const models = own.map((m) => `\t(model "${m.path}"\n\t\t(offset ${nums(m.offset)})\n\t\t(scale ${nums(m.scale)})\n\t\t(rotate ${nums(m.rotate)})\n\t)\n`).join("");
  return text.replace(/\)\s*$/, () => `${models})\n`);
}

/** The footprints of this kind a project's parts use. */
export const partFootprintsUsed = (project: Pick<Project, "sheets">): string[] =>
  [...new Set(Object.values(project.sheets).flatMap((d) => d.symbols.map((s) => (s.fields["Footprint"] ?? "").trim())).filter(isPartFootprint))].sort();

/** Write them into a KiCad project folder, each with its part's own 3D shape where it has one (`models`, Q0593); returns the ids nobody has. */
export function writePartFootprints(outDir: string, ids: readonly string[], find: PartFootprintFinder, models?: (libId: string) => FootprintModel[] | undefined): string[] {
  const missing: string[] = [];
  let wrote = false;
  for (const id of ids) {
    const fp = find(id);
    if (!fp) {
      missing.push(id);
      continue;
    }
    const dir = join(outDir, `${PART_FOOTPRINT_LIB}.pretty`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${fp.name}.kicad_mod`), partFootprintText(fp, models?.(id))!);
    wrote = true;
  }
  if (wrote) {
    const table = join(outDir, "fp-lib-table");
    writeFileSync(table, fpLibTableWith(existsSync(table) ? readFileSync(table, "utf8") : undefined, PART_FOOTPRINT_LIB, "Footprints of this project's parts, from their makers' datasheets, written by Qixi"));
  }
  return missing;
}
