/**
 * Whether a copy of an example is older than the one this Qixi carries (batch 49 item 4). An example has a number
 * (fixtures/examples/versions.json), noted in the copy's README as `exampleVersion` when it is added; a test holds each
 * number to its content. A copy without a number was added before that: of it only this is certain, that it differs from
 * today's example or doesn't, not which of the two changed.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Project } from "@zhinu/core";
import { readCellReadme } from "@zhinu/kb";

const FILE = join(import.meta.dirname, "../../../fixtures/examples/versions.json");
type Versions = Record<string, { version: number; content: string }>;
let versions: Versions | undefined;
const all = (): Versions => {
  if (!versions) {
    try {
      versions = JSON.parse(readFileSync(FILE, "utf8")) as Versions;
    } catch {
      versions = {};
    }
  }
  return versions;
};
export const exampleVersion = (id: string): number | undefined => all()[id]?.version;

/** When something was made says nothing about what it is. */
const undated = (text: string) => text.replace(/\r\n/g, "\n").replace(/"(at|date)":\s*"\d{4}-\d\d-\d\d[^"]*"/g, '"$1":""').replace(/^(\s*)date: .*$/gm, "$1date:");

/** When it was written. An `at` is also a place (where the breadboard stands, where a pin is), and that is content. */
const isWhen = (k: string, v: unknown) => (k === "at" || k === "date") && typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v);
/** Keys in the same order everywhere, without what a migration of the format writes (`schemaVersion`) and without dates. */
const plain = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== "schemaVersion" && !isWhen(k, x)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)])) : v;
/**
 * What a file says, not how it is written: a migration of the knowledge base writes a copy's files again, and that is no
 * change by anybody. A `.jsonl`'s lines are its objects, in any order. Asking twice gives the same.
 */
export function says(path: string, text: string): string {
  try {
    if (path.endsWith(".json")) return JSON.stringify(plain(JSON.parse(text)));
    if (path.endsWith(".jsonl")) return text.split("\n").filter((l) => l.trim()).map((l) => JSON.stringify(plain(JSON.parse(l)))).sort().join("\n");
  } catch {
    /* not readable as that: as text */
  }
  return undated(text);
}

/** The files a person has of an example's folder, by path: no build scripts, nothing made from other files, no history. */
export function exampleFiles(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const path = relative(dir, join(e.parentPath, e.name)).split(sep).join("/");
    if (/(^|\/)(derived|built|build|history|local)\//.test(path) || !/\.(json|jsonl|md|ino|kicad_sch)$/.test(path)) continue;
    out.set(path, says(path, readFileSync(join(e.parentPath, e.name), "utf8")));
  }
  return out;
}

/** What an example is made of, as one hash: `extra` is what lies outside its own folder (schematic, source). */
export function contentHash(dir: string, extra: Record<string, string>): string {
  const h = createHash("sha256");
  for (const [k, v] of [...exampleFiles(dir), ...Object.entries(extra).map(([k, v]) => [`+${k}`, undated(v)] as const)].sort(([a], [b]) => (a < b ? -1 : 1))) h.update(`${k}\0${v}\0`);
  return h.digest("hex").slice(0, 16);
}

/** What a schematic draws, without ids: its parts, wires and labels where they stand. */
export function drawn(p: Project): string {
  const at = (q: { x: number; y: number }) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`;
  return Object.values(p.sheets).map((d) => [
    ...d.symbols.map((s) => `part ${s.annotations[0]?.reference} ${s.libId} ${at(s.at)} ${s.rotation} ${s.mirror ?? ""} ${s.fields["Value"] ?? ""}`),
    ...d.wires.map((w) => `wire ${[at(w.a), at(w.b)].sort().join(" ")}`),
    ...d.labels.map((l) => `label ${l.text} ${at(l.at)}`),
  ].sort().join("\n")).sort().join("\n\n");
}

/** Is every file of the example in the copy as it ships? `as`: where the copy keeps it. */
export function sameFiles(shipped: ReadonlyMap<string, string>, copy: (path: string) => string | undefined): boolean {
  for (const [path, text] of shipped) {
    let mine: string | undefined;
    try {
      mine = copy(path);
    } catch {
      return false;
    }
    if (mine === undefined) return false;
    if (path.endsWith("README.md")) {
      const body = (t: string) => (readCellReadme(t)?.body ?? t).trim();
      if (body(undated(mine)) !== body(text)) return false;
    } else if (says(path, mine).trim() !== says(path, text).trim()) return false;
  }
  return true;
}
