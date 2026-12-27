/**
 * Niulang's view files on disk (e18, Niulang 0226): `views/3d/3d.jsonl` and `views/assembly/assembly.jsonl` on the
 * shared writer (Qixi Q0011), and the old map files (`features.json`, `refs.json`, `mates.json`, …) of a knowledge
 * base not migrated yet (read and written as they are, D0013's "old format read").
 *
 * Niulang works with nodes by id, as it did with its map files: `readNodeMap` gives a file's nodes by id whichever
 * format it is, `writeNodeMap` writes them back, `removeNodes` takes some out, and `writeViewNodes` is `writeNode`
 * for a view file (provenance stamped, the knowledge base checked as it would be after, metrics recorded, block mode
 * refused; Zhinü D0111), since the engine's `.jsonl` writes are append-only (logs). A 3D view's last build results
 * (each body tree's `result`) go to `derived/builds.json` beside it and come back on read.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { ASSEMBLY_VIEW_FILE, ASSEMBLY_VIEW_SCHEMA_VERSION, BUILDS_FILE, decodeView3d, DERIVED_DIR, encodeView3d, isView3dFile, upgradeAssemblyText, type ViewNode } from "@zhinu/core";
import { adviceFor, jsonEqual, newFindings, prepareNode, type Writer } from "@zhinu/kb";
import { foldersStay, inTurn, openKb, recordWrite, sameAsSeen, see, type Seen, untilFresh, writeChecked, writesOf, type OpenFn, type WriteResult } from "@zhinu/kb-host";

export { isView3dFile };

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Which old map file a kind of node was kept in (the view files hold several; `cells.ts` compares them per file). */
const OLD_FILE_OF_KIND: Record<string, string> = { feature: "features.json", "body-tree": "features.json", sketch: "sketches.json", "named-ref": "refs.json", parameters: "parameters.json", assembly: "assembly.json", mate: "mates.json", "drive-limits": "drives.json" };
export const oldFileOfKind = (kind: unknown): string | undefined => (typeof kind === "string" ? OLD_FILE_OF_KIND[kind] : undefined);

/**
 * The nodes an old map file held (`features.json`: features and body trees), from wherever they are now: the cell's
 * view file (kbSchemaVersion 7) filtered by kind, or the old file itself.
 */
export function readOldFile(root: string, rel: string, oldName: string): Record<string, Record<string, unknown>> {
  const all = readNodeMap(root, rel);
  if (!isView3dFile(rel)) return all;
  return Object.fromEntries(Object.entries(all).filter(([, n]) => oldFileOfKind(n.kind) === oldName));
}

/** `derived/builds.json` of the 3D view a `3d.jsonl` is in (relative to the root, like the file). */
export const buildsPathOf = (rel: string) => join(dirname(rel), DERIVED_DIR, BUILDS_FILE);

function readBuilds(root: string, rel: string): Record<string, unknown> {
  try {
    const v = JSON.parse(readFileSync(join(root, buildsPathOf(rel)), "utf8")) as unknown;
    return isPlain(v) ? v : {};
  } catch {
    return {};
  }
}

function writeAtomic(abs: string, text: string) {
  mkdirSync(dirname(abs), { recursive: true });
  const tmp = join(dirname(abs), `.${basename(abs)}.niulang-tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, abs);
}

/** Where a file's backup goes before the upgrade to the current version (relative to the root; v3 Q0025, v4 Niulang 0229). */
export const assemblyBackupPath = (rel: string) => join("_kb", "local", "backups", `assembly-v${ASSEMBLY_VIEW_SCHEMA_VERSION}`, rel);

/**
 * Upgrade one `assembly.jsonl` to the current version (v3 Q0025, v4 Niulang 0229; D0013): its bytes backed up first (kept if a backup is already there,
 * so a second run never overwrites the original with an upgraded copy), then the new text written atomically. A file
 * already current is left alone. Returns the version it was at, and whether it changed.
 */
export function upgradeAssemblyFile(root: string, rel: string): { changed: boolean; from: number; backup?: string } {
  const abs = join(root, rel);
  if (!existsSync(abs)) return { changed: false, from: ASSEMBLY_VIEW_SCHEMA_VERSION };
  const text = readFileSync(abs, "utf8");
  const up = upgradeAssemblyText(text); // throws on a file it can't read: nothing is written then
  if (!up.changed) return { changed: false, from: up.from };
  const backup = assemblyBackupPath(rel);
  const babs = join(root, backup);
  if (!existsSync(babs)) {
    mkdirSync(dirname(babs), { recursive: true });
    copyFileSync(abs, `${babs}.tmp`);
    renameSync(`${babs}.tmp`, babs);
  }
  writeAtomic(abs, up.text);
  return { changed: true, from: up.from, backup };
}

/**
 * Any write to an older `assembly.jsonl` makes it current (the encoder writes the current header), so its bytes are kept in
 * `_kb/local/backups/assembly-v<current>/` first (Q0025, D0013), once: an existing backup is never overwritten. A file that
 * doesn't read is left to the write's own error.
 */
function backupBeforeUpgrade(root: string, rel: string): void {
  if (!(rel === ASSEMBLY_VIEW_FILE || rel.endsWith(`/${ASSEMBLY_VIEW_FILE}`))) return;
  const abs = join(root, rel);
  if (!existsSync(abs)) return;
  let up: ReturnType<typeof upgradeAssemblyText>;
  try {
    up = upgradeAssemblyText(readFileSync(abs, "utf8"));
  } catch {
    return;
  }
  if (!up.changed) return;
  const babs = join(root, assemblyBackupPath(rel));
  if (existsSync(babs)) return;
  mkdirSync(dirname(babs), { recursive: true });
  copyFileSync(abs, `${babs}.tmp`);
  renameSync(`${babs}.tmp`, babs);
}

/** A view file's text → nodes by id (conflict records left out: `readConflicts`). Throws on a bad file. */
export function decodeNodeMap(root: string, rel: string, text: string): Record<string, ViewNode> {
  return decodeView3d(rel, text, rel.endsWith("3d.jsonl") ? readBuilds(root, rel) : {}).nodes;
}

/**
 * A file's nodes by id: a view `.jsonl` decoded, or an old map file (`{ id: node }`), or an old single-node file
 * (`assembly.json`: `{ id, kind, … }` → `{ [id]: node }`). A missing file is empty.
 */
export function readNodeMap(root: string, rel: string): Record<string, Record<string, unknown>> {
  const abs = join(root, rel);
  if (!existsSync(abs)) return {};
  const text = readFileSync(abs, "utf8");
  if (isView3dFile(rel)) return decodeNodeMap(root, rel, text);
  const raw = JSON.parse(text) as unknown;
  if (!isPlain(raw)) return {};
  if (typeof raw.id === "string" && typeof raw.kind === "string") return { [raw.id]: raw };
  return raw as Record<string, Record<string, unknown>>;
}

/** The header fields a view file has that the codec doesn't know (kept across writes). */
function extraOf(root: string, rel: string): Record<string, unknown> | undefined {
  const abs = join(root, rel);
  if (!existsSync(abs)) return undefined;
  try {
    return decodeView3d(rel, readFileSync(abs, "utf8")).extra;
  } catch {
    return undefined;
  }
}

/** A view file's conflict records (the merge driver's, Q0011), kept across writes until resolved. */
function conflictsOf(root: string, rel: string): Record<string, unknown>[] {
  const abs = join(root, rel);
  if (!existsSync(abs)) return [];
  try {
    return decodeView3d(rel, readFileSync(abs, "utf8")).conflicts;
  } catch {
    return [];
  }
}

/** The text a node map would be written as (a view `.jsonl`, or an old map file as it was written). */
export function nodeMapText(root: string, rel: string, map: Record<string, Record<string, unknown>>): { text: string; builds?: Record<string, unknown> } {
  if (!isView3dFile(rel)) {
    const vals = Object.values(map);
    // An old single-node file (assembly.json) stays one node.
    if (rel.endsWith("assembly.json") && vals.length === 1 && vals[0]!.kind === "assembly") return { text: `${JSON.stringify(vals[0], null, 2)}\n` };
    return { text: `${JSON.stringify(map, null, 2)}\n` };
  }
  const abs = join(root, rel);
  // The file as it is: its unknown header fields, conflict records and order keys are kept (stableOrders).
  const prev = existsSync(abs) ? readFileSync(abs, "utf8") : undefined;
  const { text, results } = encodeView3d(rel, [...Object.values(map), ...conflictsOf(root, rel)], extraOf(root, rel), prev);
  return rel.endsWith("3d.jsonl") ? { text, builds: results } : { text };
}

/** Write a file's nodes (no write when nothing changed). A 3D view's build results go to its `derived/builds.json`. */
export function writeNodeMap(root: string, rel: string, map: Record<string, Record<string, unknown>>): void {
  const { text, builds } = nodeMapText(root, rel, map);
  const abs = join(root, rel);
  if (!existsSync(abs) || readFileSync(abs, "utf8") !== text) {
    backupBeforeUpgrade(root, rel);
    writeAtomic(abs, text);
  }
  if (builds) writeBuilds(root, rel, builds);
}

/** Store one body's last build result (a tree in a `3d.jsonl`: derived/builds.json; an old map file: not stored). */
export function storeBuildResult(root: string, treeFile: string, body: string, result: unknown): void {
  if (treeFile.endsWith("3d.jsonl")) writeBuilds(root, treeFile, { [body]: result });
}

function writeBuilds(root: string, rel: string, builds: Record<string, unknown>) {
  const abs = join(root, buildsPathOf(rel));
  const text = buildsText(root, rel, builds);
  if (!existsSync(abs) || readFileSync(abs, "utf8") !== text) writeAtomic(abs, text);
}

/** A view's `derived/builds.json` text with these build results merged in; `viewText`: the view file as it will be. */
function buildsText(root: string, rel: string, builds: Record<string, unknown>, viewText?: string): string {
  // Only bodies that still have a tree in the view file (a deleted body's last build goes with it).
  let bodies: Set<string> | undefined;
  try {
    bodies = new Set(Object.values(decodeView3d(rel, viewText ?? readFileSync(join(root, rel), "utf8")).nodes).filter((n) => n.kind === "body-tree").map((n) => n.body as string));
  } catch {
    bodies = undefined;
  }
  const next = Object.fromEntries(Object.entries({ ...readBuilds(root, rel), ...builds }).filter(([b]) => !bodies || bodies.has(b)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return `${JSON.stringify(next, null, 2)}\n`;
}

/** Take nodes out of a file by id (writeNode only adds or replaces). Returns the ids that were there. */
export function removeNodes(root: string, rel: string, ids: readonly string[]): string[] {
  const map = readNodeMap(root, rel);
  const gone: string[] = [];
  for (const id of ids) {
    const key = Object.keys(map).find((k) => k === id || map[k]?.id === id);
    if (key === undefined) continue;
    delete map[key];
    gone.push(id);
  }
  if (gone.length) writeNodeMap(root, rel, map);
  return gone;
}

/**
 * `writeNode` / `writeNodes` for view files (Zhinü D0111): each node stamped with provenance, put into its file by
 * id, the knowledge base checked as it would be after (new problems reported; refused in block mode), written, and
 * recorded in the metrics.
 */
export async function writeViewNodes(root: string, reqs: readonly { path: string; node: Record<string, unknown> }[], writer: Writer, opts: { open?: OpenFn; now?: () => Date } = {}): Promise<WriteResult[]> {
  // In turn with every other write to this knowledge base, and never over a file it hasn't seen (kb-host write-turn.ts).
  const stay = foldersStay(root, reqs.map((r) => r.path));
  return inTurn(writesOf(root), () => untilFresh(() => writeSeen(root, reqs, writer, opts, stay)));
}

async function writeSeen(root: string, reqs: readonly { path: string; node: Record<string, unknown> }[], writer: Writer, opts: { open?: OpenFn; now?: () => Date }, stay: () => void): Promise<WriteResult[]> {
  stay();
  const open = opts.open ?? openKb;
  const t0 = performance.now();
  const now = (opts.now ?? (() => new Date()))().toISOString();
  const before = await open(root);
  stay(); // moved during that open
  const mode = before.index.ownership?.mode ?? "warn";
  const out: WriteResult[] = [];
  if (!before.kb) return reqs.map(() => ({ written: false, mode, problems: [], message: `${root} isn't a Zhinü knowledge base (no _kb/kb.json), so nothing is written to it.` }));
  const maps = new Map<string, Record<string, Record<string, unknown>>>();
  const planned: { i: number; path: string; id: string; created: boolean }[] = [];
  const seen: Seen = new Map();
  reqs.forEach((req, i) => {
    const id = typeof req.node.id === "string" ? req.node.id : undefined;
    if (!id || typeof req.node.kind !== "string") {
      out[i] = { written: false, mode, problems: [], message: "Not written: the node needs an id and a kind." };
      return;
    }
    const other = before.index.nodes[id];
    if (other && other.path !== req.path && other.sidecar !== req.path) {
      out[i] = { written: false, mode, problems: [], message: `Not written: id "${id}" is already used in ${other.path}; change it there, or pick another id.` };
      return;
    }
    see(root, seen, req.path);
    if (req.path.endsWith("3d.jsonl")) see(root, seen, buildsPathOf(req.path));
    const map = maps.get(req.path) ?? readNodeMap(root, req.path);
    maps.set(req.path, map);
    const created = !(id in map);
    // A write that changes nothing but the last build's result keeps who wrote the node (a rebuild isn't an edit),
    // so opening and saving a part gives no diff in its view file (e18).
    const was = map[id];
    const bare = (n: Record<string, unknown>) => {
      const { provenance: _p, result: _r, ...rest } = n;
      return rest;
    };
    map[id] = was && was.provenance && jsonEqual(bare(was), bare(req.node)) ? { ...was, ...(req.node.result !== undefined ? { result: req.node.result } : {}) } : prepareNode(before.index, { path: req.path, node: req.node }, writer, now);
    planned.push({ i, path: req.path, id, created });
  });
  const texts = new Map([...maps].map(([p, m]) => [p, nodeMapText(root, p, m)] as const));
  if (mode === "warn") {
    // One open with every file (and each view's build results) as it will be, written, kept (batch 41 n3, kb-host
    // writeChecked): before, one open per file and another of everything after.
    const extra = new Map<string, string>();
    for (const [path, t] of texts) if (t.builds) extra.set(buildsPathOf(path), buildsText(root, path, t.builds, t.text));
    await writeChecked(before, new Map([...texts].map(([p, t]) => [p, t.text] as const)), planned, out, writer, { now: new Date(now), t0, count: reqs.length, seen, ...(opts.open ? { open: opts.open } : {}), extra, beforeWrite: (path) => backupBeforeUpgrade(root, path), metrics: [] }); // retry: false, as here before
    return out;
  }
  for (const [path, t] of texts) {
    const after = await open(root, { override: { path, text: t.text } });
    for (const x of planned.filter((p) => p.path === path)) {
      const problems = newFindings(before.index.findings, after.index.findings, x.id, x.path);
      const advice = problems.map((p) => `- ${p.severity}: ${adviceFor(p)}`).join("\n");
      if (mode === "block" && problems.length) {
        out[x.i] = { written: false, path, id: x.id, mode, problems, message: `Not written (this knowledge base is in block mode). Fix these and write again:\n${advice}` };
        continue;
      }
      const head = `${x.created ? "Created" : "Updated"} ${x.id} in ${path}.`;
      out[x.i] = { written: true, path, id: x.id, created: x.created, mode, problems, message: problems.length ? `${head} Written, but it brings ${problems.length} problem(s) (warn mode); please fix:\n${advice}` : head };
    }
  }
  sameAsSeen(root, seen); // from here to the last file nothing waits
  // Block mode refuses a whole file when any node in it was refused (one file is written at once).
  for (const [path, t] of texts) {
    if (planned.some((x) => x.path === path && !out[x.i]!.written)) {
      for (const x of planned.filter((p) => p.path === path && out[p.i]!.written)) out[x.i] = { ...out[x.i]!, written: false, message: `Not written: another node in ${path} was refused in the same write.` };
      continue;
    }
    const abs = join(root, path);
    if (!existsSync(abs) || readFileSync(abs, "utf8") !== t.text) {
      backupBeforeUpgrade(root, path);
      writeAtomic(abs, t.text);
    }
    if (t.builds) writeBuilds(root, path, t.builds);
  }
  await open(root);
  const ms = Math.round((performance.now() - t0) / Math.max(1, reqs.length));
  for (const x of planned) {
    const r = out[x.i]!;
    recordWrite(root, { at: now, by: writer.id, ...(writer.model ? { model: writer.model } : {}), id: x.id, path: x.path, mode, outcome: r.written ? "written" : "refused-by-check", codes: r.problems.map((p) => p.code), ms, retry: false });
  }
  return out;
}
