/**
 * Whether a folder holds a Zhinü design (D0482): `schematic.jsonl` since design format v25 (batch 27 e16), or
 * `project.json` before. Readers that used to look for `project.json` look here, so both kinds open.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";

/** The files that mark a folder as a Zhinü design, newest first. */
export const DESIGN_MARKERS = ["schematic.jsonl", "project.json"] as const;

/** The folder has a design's top file (by name only; cheap). */
export const hasDesignFile = (dir: string): boolean => DESIGN_MARKERS.some((f) => existsSync(join(dir, f)));

/**
 * The first line of a file, read in chunks until its newline (batch 41 z1): a design's header is its first line
 * (1.5–2.3 KB in the knowledge base measured), but the file can be megabytes (video's schematic.jsonl is 2.1 MB),
 * and listing the cells read every one of them whole, twice per scan, several scans per open. Throws as readFileSync does.
 */
export function readFirstLine(file: string): string {
  const fd = openSync(file, "r");
  try {
    const chunks: Buffer[] = [];
    const buf = Buffer.alloc(16 * 1024);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      const nl = buf.subarray(0, n).indexOf(10);
      if (nl >= 0) {
        chunks.push(Buffer.from(buf.subarray(0, nl)));
        break;
      }
      chunks.push(Buffer.from(buf.subarray(0, n)));
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** The folder's design top file is a Zhinü one (schematic.jsonl's header, or project.json's `format: "zhinu"`). */
export function isZhinuDesignDir(dir: string): boolean {
  try {
    return (JSON.parse(readFirstLine(join(dir, "schematic.jsonl"))) as { kind?: string }).kind === "schematic";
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
    const h = JSON.parse(readFirstLine(join(dir, "schematic.jsonl"))) as { kind?: string; name?: string; root?: string };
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
