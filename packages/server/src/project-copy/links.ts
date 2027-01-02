/** What a cell's files name outside themselves (Qixi Q0063): the library parts, cells and technologies they use. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { LIBRARY_LINKS_FILE, PUBLIC_LIBRARIES, publicLibrary } from "@zhinu/core";
import { LIBRARIES_DIR, libraryCellFolder, TECHNOLOGIES_DIR } from "@zhinu/kb";
import { libraryCellRel } from "@zhinu/kb-host";
import { isPastInKb } from "./files.ts";

/** The fields that hold another cell's id: a part's own cell, an assembly's instance, a config's swap, a bench's parts. */
const ID_FIELDS = new Set(["Zhinu_Item", "Qixi_Item", "cell", "item", "replace", "with", "of", "children", "slot"]);
const MAX_LOOKED = 32 * 1024 * 1024;

export interface Links {
  ids: Set<string>;
  /** `libraries/<l>/<cell>…`, `projects/<p>/<cell>…` as written. */
  paths: Set<string>;
  /** A part's library cell: `<library>` and the cell's name in it. */
  bound: Map<string, { library: string; cell: string }>;
  /** `<library>/<cell>` → the versions of it parts were made with (Q0573). */
  versions: Map<string, Set<number>>;
  technologies: Set<string>;
  /** Names of files under a library's own models/ or functions/. */
  stored: Set<string>;
}

export const noLinks = (): Links => ({ ids: new Set(), paths: new Set(), bound: new Map(), versions: new Map(), technologies: new Set(), stored: new Set() });

function look(v: unknown, field: string, out: Links, depth: number): void {
  if (depth > 60) return;
  if (typeof v === "string") {
    if (ID_FIELDS.has(field)) out.ids.add(v);
    // A part's library cell, as a schematic's line has it: "cell": "<library>/<cell>" (core schematic-jsonl.ts bindingLine).
    const slash = field === "cell" ? v.indexOf("/") : -1;
    if (slash > 0 && slash < v.length - 1) out.bound.set(v, { library: v.slice(0, slash), cell: v.slice(slash + 1) });
    if (field === "technology" || field === "technologies") out.technologies.add(v);
    if (/^(libraries|projects)\/[^/]+(\/[^/]|\.cell$)/.test(v)) out.paths.add(v);
    else if (v.startsWith(`${TECHNOLOGIES_DIR}/`)) out.technologies.add(v.split("/")[1]!);
    else if (/^(models|functions)\/[^/]/.test(v)) out.stored.add(v);
    return;
  }
  if (Array.isArray(v)) return v.forEach((x) => look(x, field, out, depth + 1));
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  if (typeof o["library"] === "string" && typeof o["cell"] === "string") out.bound.set(`${o["library"]}/${o["cell"]}`, { library: o["library"], cell: o["cell"] });
  // A schematic's line: "cell": "<library>/<cell>", "bind": { "revision": n }.
  const bind = o["bind"] as Record<string, unknown> | undefined;
  if (typeof o["cell"] === "string" && o["cell"].includes("/") && typeof bind === "object" && typeof bind?.["revision"] === "number") out.versions.set(o["cell"], (out.versions.get(o["cell"]) ?? new Set()).add(bind["revision"]));
  if (field === "technology" && typeof o["id"] === "string") out.technologies.add(o["id"]);
  // `bind.from` is what a part was bound to before: not used any more.
  for (const [k, x] of Object.entries(o)) if (!(field === "bind" && k === "from")) look(x, k, out, depth + 1);
}

/** Read the .json and .jsonl among `files` (relative to `root`; not records of the past, nor results) and add what they name to `out`. A line that can't be read is left. `cells`: as in `isPastInKb`. */
export async function collectLinks(root: string, files: readonly { path: string; size: number }[], out: Links, cells?: ReadonlySet<string>): Promise<void> {
  for (const f of files) {
    if (!/\.jsonl?$/i.test(f.path) || isPastInKb(f.path, cells) || f.size > MAX_LOOKED) continue;
    const text = await readFile(join(root, f.path), "utf8");
    for (const part of f.path.toLowerCase().endsWith("l") ? text.split("\n") : [text]) {
      if (!part.trim()) continue;
      try {
        look(JSON.parse(part), "", out, 0);
      } catch {
        /* not JSON: a cut line, a conflict */
      }
    }
  }
}

/** What each library lists from another by link (`links.json`, Qixi Q0009 point 3): `<library>/<cell>` → the library it is in. */
export function listedCells(root: string): Map<string, string> {
  const out = new Map<string, string>(), libraries = join(root, LIBRARIES_DIR);
  for (const l of existsSync(libraries) ? readdirSync(libraries) : []) {
    try {
      const d = JSON.parse(readFileSync(join(libraries, l, LIBRARY_LINKS_FILE), "utf8")) as { cells?: { name?: unknown; library?: unknown }[] } | null;
      for (const c of Array.isArray(d?.cells) ? d.cells : []) if (typeof c?.name === "string" && typeof c.library === "string") out.set(`${l}/${c.name}`, c.library);
    } catch {
      // none, or one that can't be read: it lists nothing
    }
  }
  return out;
}
/** The libraries a cell may be in, first the one named: then the one that lists it, and for a public library any of them, as `cellHome` (core) finds it. */
export const homesOf = (b: { library: string; cell: string }, lists: ReadonlyMap<string, string>): string[] =>
  [...new Set([b.library, lists.get(`${b.library}/${b.cell}`) ?? [], publicLibrary(b.library) ? PUBLIC_LIBRARIES.map((l) => l.name) : []].flat())];

/** The folder of the library part a placed part names, from the knowledge base's top: where `homesOf` finds it, else where it would be. */
export function partFolder(root: string, lists: ReadonlyMap<string, string>, library: string, cell: string): string {
  const at = homesOf({ library, cell }, lists).filter((l) => !/[/\\]|^\.\.?$/.test(l)).map((l) => libraryCellRel(root, l, libraryCellFolder(cell)));
  return at.find((d) => existsSync(join(root, d))) ?? at[0]!;
}
