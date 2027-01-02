/**
 * The shared parts library against the knowledge base (Qixi Q0057, batch 43 l2): what taking it would change, and
 * writing it. The record `_kb/shared-library.json` keeps the source, the commit and the hash of every file as it came,
 * so a part edited here is told from one that wasn't: any file that is neither what came nor what comes now means
 * edited, and an edited part is never written to.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { publicLibrary, SHARED_PARTS, type SharedPartChange } from "@zhinu/core";
import { cellNameOf, parseFrontMatter } from "@zhinu/kb";
import { isInside, libraryCellDir, libraryFilePath } from "@zhinu/kb-host";
import { z } from "zod";
import { fileHash, type Incoming } from "./digest.ts";
import { keepVersion, keptFolder, versionIn } from "./versions.ts";

export const SHARED_LIBRARY = SHARED_PARTS;
export const folderOf = (library: string) => `libraries/${library}`;
export const SHARED_FOLDER = folderOf(SHARED_LIBRARY);
/** In `_kb/`, not `_kb/local/`: it is about the library's folder, so it goes with it to the other computers. One for each (Q0577). */
export const recordFile = (library: string) => `_kb/${library}-library.json`;
export const SHARED_RECORD = recordFile(SHARED_LIBRARY);

const Hash = z.string().regex(/^[0-9a-f]{64}$/);
const Record1 = z.object({
  schemaVersion: z.literal(1),
  kind: z.literal("shared-library"),
  decision: z.string(),
  source: z.string(),
  /** The commit of the last take; each part has the one its files are from. */
  commit: z.string(),
  at: z.string(),
  by: z.string(),
  /** Agents' requests this answered. */
  askedBy: z.array(z.string()).optional(),
  readme: Hash.optional(),
  parts: z.record(z.string(), z.object({
    commit: z.string(),
    files: z.record(z.string(), Hash),
    /** Being written: there until every file is. Found by a later look, it stopped partway, and what it wrote isn't an edit. */
    taking: z.record(z.string(), Hash).optional(),
  })),
});
export type SharedRecord = z.infer<typeof Record1>;

export function readRecord(kb: string, library: string = SHARED_LIBRARY): SharedRecord | undefined {
  const file = join(kb, recordFile(library));
  if (!existsSync(file)) return undefined;
  try {
    return Record1.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (e) {
    // Never guessed around: without it nobody can tell which parts were edited here.
    throw new Error(`${recordFile(library)} can't be read (a newer Qixi may have written it): ${(e as Error).message.slice(0, 200)}. Remove it to start again; parts that differ from the shared ones then count as yours.`);
  }
}

function writeWhole(file: string, data: Uint8Array | string): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.qixi-tmp-${process.pid}`);
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

const lstat = (p: string) => lstatSync(p, { throwIfNoEntry: false });
/** Rebuilt by tools (a STEP's mesh, made when somebody looks at it, Q0593) or left by the system: neither the library's nor an edit. */
const PASSING = /^(derived|\.DS_Store|Thumbs\.db|desktop\.ini|\..*\.qixi-tmp-\d+|.+\.(step|stp)\.mesh)$/i;

/** A part's files here with their hashes; `odd`: something in it that isn't a plain file or folder. */
function partOnDisk(dir: string): { files: Map<string, string>; odd?: string } {
  const files = new Map<string, string>();
  let odd: string | undefined;
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      if (PASSING.test(name)) continue;
      const path = rel ? `${rel}/${name}` : name, s = lstat(join(dir, path));
      if (s?.isDirectory()) walk(path);
      else if (s?.isFile()) files.set(path, fileHash(readFileSync(join(dir, path))));
      else odd ??= path;
    }
  };
  const top = lstat(dir);
  if (top?.isDirectory()) walk("");
  else odd = basename(dir);
  return { files, ...(odd !== undefined ? { odd } : {}) };
}

const WORDS: [RegExp, string][] = [
  [/^README\.md$/, "its page"], [/^views\/symbol\//, "symbol"], [/^views\/layout\//, "footprint"], [/^views\/(3d|assembly)\//, "3D shape"],
  [/^views\/datasheet\//, "datasheet numbers"], [/^views\/models\//, "simulation model"], [/^knowledge\//, "knowledge"],
];
export const inWords = (paths: Iterable<string>) => [...new Set([...paths].map((p) => WORDS.find(([re]) => re.test(p))?.[1] ?? p))];

/** From which version to which, each one's line, and what is wrong with the one here. */
function versionsSaid(part: Incoming["parts"][string], from: number | undefined): Partial<SharedPartChange> {
  const mistake = part.versions.find((v) => v.version === from && v.mistake)?.mistake;
  return {
    version: part.version, ...(from !== undefined ? { from } : {}), ...(mistake ? { mistake } : {}),
    changes: part.versions.filter((v) => from === undefined ? v.version === part.version : v.version > from).map(({ version, note }) => ({ version, ...(note ? { note } : {}) })),
  };
}

interface Step { change: SharedPartChange; write: string[]; remove: string[] }
/** `readmeSame`: the library's own README is here as it comes now. */
export interface Plan { steps: Step[]; writeReadme: boolean; readmeSame: boolean }

/** What taking `inc` would do. Reads the knowledge base only. */
export function planShared(kb: string, inc: Incoming, record: SharedRecord | undefined, library: string = SHARED_LIBRARY): Plan {
  const SHARED_FOLDER = folderOf(library), dir = join(kb, SHARED_FOLDER);
  const st = lstat(dir);
  // Never written through a link: it could lead anywhere on this computer.
  for (const up of [dirname(SHARED_FOLDER), dirname(SHARED_RECORD)]) if (lstat(join(kb, up)) && !(existsSync(join(kb, up)) && isInside(realpathSync(join(kb, up)), realpathSync(kb)))) throw new Error(`${up} isn't a folder inside the knowledge base (a link?), so the shared parts can't go there`);
  if (st && (!st.isDirectory() || !isInside(realpathSync(dir), realpathSync(kb)))) throw new Error(`${SHARED_FOLDER} isn't a folder inside the knowledge base (a link?), so the shared parts can't go there`);
  // By the cells' names: a folder here ends in .cell, or not yet (Qixi Q0578); a download's names come without it.
  const here = st ? [...new Set(readdirSync(dir).map(cellNameOf))] : [];
  let writeReadme = true, readmeSame = false;
  if (here.includes("README.md")) {
    const s = lstat(join(dir, "README.md"));
    const bytes = s?.isFile() ? readFileSync(join(dir, "README.md")) : undefined;
    const h = bytes && fileHash(bytes);
    readmeSame = h === inc.readme;
    writeReadme = h === record?.readme && h !== inc.readme && h !== undefined;
    if (!record && h !== inc.readme) {
      let name: unknown;
      try {
        name = bytes && parseFrontMatter(bytes.toString("utf8")).fm.name;
      } catch {
        // not a library's README
      }
      if (name !== library) throw new Error(`${SHARED_FOLDER} already holds something else, so the shared parts can't go there: rename that folder first`);
    }
  }
  const steps: Step[] = [];
  const add = (change: SharedPartChange, write: string[] = [], remove: string[] = []) => void steps.push({ change, write, remove });
  const known = (name: string) => (record && Object.hasOwn(record.parts, name) ? record.parts[name]! : undefined);
  for (const [name, part] of Object.entries(inc.parts)) {
    const said = { name, ...(part.description ? { description: part.description } : {}), ...(part.notes.length ? { notes: part.notes } : {}) };
    const rec = known(name), base = rec?.files, half = rec?.taking, all = Object.keys(part.files);
    if (!here.includes(name)) {
      const twin = here.find((h) => h.toLowerCase() === name.toLowerCase());
      if (twin) add({ ...said, change: "yours", why: `a folder ${twin} is already here, and differs only in capital letters` });
      else add({ ...said, change: base && Object.keys(base).length ? "deleted" : "new" }, all);
      continue;
    }
    const disk = partOnDisk(libraryCellDir(dir, name));
    if (disk.odd !== undefined) {
      add({ ...said, change: "yours", why: `it holds a link or something that isn't a file (${disk.odd})` });
      continue;
    }
    const edited = [...disk.files].filter(([p, h]) => h !== part.files[p] && h !== base?.[p] && h !== half?.[p] && !p.startsWith("knowledge/")).map(([p]) => p);
    const missing = all.filter((p) => !disk.files.has(p) && (!base || (base[p] !== undefined && (!half || half[p] !== undefined))));
    const differs = all.filter((p) => disk.files.get(p) !== part.files[p]);
    const dropped = [...disk.files].filter(([p, h]) => part.files[p] === undefined && (base?.[p] === h || half?.[p] === h)).map(([p]) => p);
    if (edited.length || missing.length) add({ ...said, change: "yours", why: base ? `edited here: ${inWords([...edited, ...missing]).join(", ")}` : "it was here before, and isn't the same" });
    else if (differs.length || dropped.length) {
      // A released version never changes (Q0573): designs would change with it, without anyone saying so. A take that stopped partway isn't one.
      const from = versionIn(libraryCellDir(dir, name));
      if (!half && from !== undefined && part.version <= from) add({ name, change: "refused", why: `it changed in the library without a new version (still ${part.version}), so yours stays. To have the library's, delete yours and get it again` });
      else add({ ...said, change: "changed", what: inWords([...differs, ...dropped]), ...versionsSaid(part, half ? undefined : from) }, differs, dropped);
    }
    else add({ ...said, change: "same", ...(!base || half || all.some((p) => base[p] !== part.files[p]) ? { adopt: true } : {}) });
  }
  for (const r of inc.refused) add({ name: r.name, change: "refused", why: r.why });
  for (const name of Object.keys(record?.parts ?? {})) if (!Object.hasOwn(inc.parts, name) && here.includes(name) && !inc.refused.some((r) => r.name === name)) {
    // One edited here is named as such, as any other: when its new library brings it, this one stays beside it (retireMoved).
    const disk = partOnDisk(libraryCellDir(dir, name)), base = known(name)!, moved = inc.homes?.[name];
    const edited = [...[...disk.files].filter(([p, h]) => h !== base.files[p] && h !== base.taking?.[p] && !p.startsWith("knowledge/")).map(([p]) => p), ...Object.keys(base.files).filter((p) => !disk.files.has(p) && (!base.taking || Object.hasOwn(base.taking, p)))]; // a take that stopped may have removed what its version dropped
    if (disk.odd !== undefined || edited.length) add({ name, change: "yours", why: `${disk.odd !== undefined ? `it holds a link or something that isn't a file (${disk.odd})` : `edited here: ${inWords(edited).join(", ")}`}; ${moved ? `the library's own is in ${publicLibrary(moved)?.title ?? moved} now` : "no longer in the library"}`, ...(moved ? { movedTo: moved } : {}) });
    else add({ name, change: "gone", ...(moved ? { movedTo: moved } : {}) });
  }
  return { steps, writeReadme, readmeSame };
}

/** The steps a take does: the new, changed and adopted parts, and the deleted ones asked for by name. */
export const stepsTaken = (plan: Plan, bringBack: readonly string[] = []) =>
  plan.steps.filter(({ change: c }) => c.change === "new" || c.change === "changed" || c.adopt || (c.change === "deleted" && bringBack.includes(c.name)));

/**
 * Write a plan and its record. The record first says which files are coming, so a take that stops partway (power, a full
 * disk) is finished by the next one, whatever the library holds by then. The library's README comes last: without it a new
 * folder isn't a library yet. `files`: the bytes of every file it writes, by path in the library folder. */
export function takeShared(kb: string, inc: Incoming, plan: Plan, steps: readonly Step[], record: SharedRecord | undefined, files: Record<string, Uint8Array>, who: { source: string; by: string; at: string; askedBy: string[] }, library: string = SHARED_LIBRARY): void {
  const dir = join(kb, folderOf(library));
  const put = (rel: string, hash: string) => {
    const bytes = files[rel];
    if (!bytes || fileHash(bytes) !== hash) throw new Error(`${rel} isn't what was checked`);
    writeWhole(libraryFilePath(dir, rel), bytes);
  };
  const parts = { ...record?.parts };
  const readme = plan.writeReadme || plan.readmeSame ? inc.readme : record?.readme;
  const save = (r: string | undefined) => {
    const next: SharedRecord = {
      schemaVersion: 1, kind: "shared-library", decision: "Q0057", source: who.source, commit: inc.commit, at: who.at, by: who.by,
      ...(who.askedBy.length ? { askedBy: who.askedBy } : {}), ...(r ? { readme: r } : {}), parts,
    };
    writeWhole(join(kb, recordFile(library)), `${JSON.stringify(next, null, 2)}\n`);
  };
  // What an earlier take that stopped wrote still counts as the library's until this one is done.
  for (const { change: { name, change } } of steps) {
    const was = Object.hasOwn(parts, name) ? parts[name] : undefined;
    parts[name] = { commit: was?.commit ?? inc.commit, files: change === "deleted" ? {} : (was?.files ?? {}), taking: { ...inc.parts[name]!.files } };
  }
  // Designs made with the version that is here go on with it.
  for (const { change: { name, change } } of steps) if (change === "changed" && record && Object.hasOwn(record.parts, name)) keepVersion(kb, name, record.parts[name]!.files, library);
  save(record?.readme);
  for (const { change: { name }, write, remove } of steps) {
    const part = inc.parts[name]!;
    for (const p of write) put(`${name}/${p}`, part.files[p]!);
    for (const p of remove) {
      const at = libraryCellDir(dir, name);
      unlinkSync(join(at, p));
      for (let d = dirname(p); d !== "." && !readdirSync(join(at, d)).length; d = dirname(d)) rmdirSync(join(at, d));
    }
    parts[name] = { commit: inc.commit, files: part.files };
  }
  if (plan.writeReadme) put("README.md", inc.readme);
  save(readme);
}

/**
 * Parts that moved from one public library to another (Q0577): each that is here in `to` leaves the others, when its
 * copy there is as it came. Its version is kept first, so designs made with it go on with it. One edited here stays.
 * Gives the names that left.
 */
export function retireMoved(kb: string, to: string, others: readonly string[]): string[] {
  const now = readRecord(kb, to), left: string[] = [];
  if (!now) return left;
  for (const library of others) {
    const record = library !== to && publicLibrary(library) ? readRecord(kb, library) : undefined;
    if (!record) continue;
    for (const name of Object.keys(record.parts)) {
      if (!Object.hasOwn(now.parts, name) || now.parts[name]!.taking || record.parts[name]!.taking) continue;
      const was = libraryCellDir(join(kb, folderOf(library)), name);
      if (!lstat(libraryCellDir(join(kb, folderOf(to)), name))) continue;
      if (lstat(was)) {
        const files = record.parts[name]!.files, disk = partOnDisk(was);
        if (disk.odd !== undefined || disk.files.size !== Object.keys(files).length || [...disk.files].some(([p, h]) => files[p] !== h)) continue;
        const version = versionIn(was);
        keepVersion(kb, name, files, library);
        if (version === undefined || !lstat(join(kb, keptFolder(name, version)))) continue;
        rmSync(was, { recursive: true });
        left.push(name);
      }
      delete record.parts[name];
      writeWhole(join(kb, recordFile(library)), `${JSON.stringify(record, null, 2)}\n`);
    }
  }
  return left;
}
