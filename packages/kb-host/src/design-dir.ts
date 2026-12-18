/**
 * Whether a folder holds a Zhinü design (D0482): `schematic.jsonl` since design format v25 (batch 27 e16), or
 * `project.json` before. Readers that used to look for `project.json` look here, so both kinds open.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The files that mark a folder as a Zhinü design, newest first. */
export const DESIGN_MARKERS = ["schematic.jsonl", "project.json"] as const;

/** The folder has a design's top file (by name only; cheap). */
export const hasDesignFile = (dir: string): boolean => DESIGN_MARKERS.some((f) => existsSync(join(dir, f)));

/** The folder's design top file is a Zhinü one (schematic.jsonl's header, or project.json's `format: "zhinu"`). */
export function isZhinuDesignDir(dir: string): boolean {
  try {
    const t = readFileSync(join(dir, "schematic.jsonl"), "utf8");
    const nl = t.indexOf("\n");
    return (JSON.parse(nl < 0 ? t : t.slice(0, nl)) as { kind?: string }).kind === "schematic";
  } catch {
    /* not v25: try the old file */
  }
  try {
    return (JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as { format?: string }).format === "zhinu";
  } catch {
    return false;
  }
}

/** A design's name and root sheet from its top file (v25 header or v24 project.json), without loading it. */
export function designMeta(dir: string): { name: string; rootFile: string } | undefined {
  try {
    const t = readFileSync(join(dir, "schematic.jsonl"), "utf8");
    const nl = t.indexOf("\n");
    const h = JSON.parse(nl < 0 ? t : t.slice(0, nl)) as { kind?: string; name?: string; root?: string };
    if (h.kind === "schematic") return { name: String(h.name), rootFile: String(h.root) };
  } catch {
    /* not v25 */
  }
  try {
    const m = JSON.parse(readFileSync(join(dir, "project.json"), "utf8")) as { name: string; rootFile: string };
    return { name: m.name, rootFile: m.rootFile };
  } catch {
    return undefined;
  }
}
