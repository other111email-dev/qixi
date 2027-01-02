/**
 * Deleting files, folders and boards safely for the knowledge base (batch 14 item 10, D0327).
 *
 * The workspace isn't a git repository, so nothing is removed for good from Zhinü at once (in a private knowledge base on a
 * server after 30 days: trash-days.ts, Qixi Q0590): a delete moves the files
 * into `_kb/local/trash/<id>/files/<where they were>` with `_kb/local/trash/<id>/entry.json` saying where they came from,
 * who deleted them, when, why, whether an AI did it (D0016), and what linked to them at the time. A restore
 * moves them back. An agent's delete of record files (designs, knowledge, units, libraries) is a proposal
 * (`_kb/local/trash/proposed/<id>.json`, D0041) that a person keeps (then the files go to the trash) or drops;
 * derived files (exports, the index, caches, run folders) go straight to the trash, whoever deletes them.
 *
 * Format `zhinu-trash/1` (new in batch 14; versioned, D0013). The knowledge base engine never indexes the
 * trash (`isIgnored`), so what's in it neither counts as a node nor satisfies a link.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, lstatSync, writeFileSync, cpSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import type { Actor, DeleteProposal, DeleteReport, TrashEntry, TrashWho } from "@zhinu/core";
import { countsText, isKbStructure } from "@zhinu/core";

/** This machine's (Qixi Q0005): `_kb/local/trash` (`_kb/trash` before kbSchemaVersion 6; the migration moves it). */
export const TRASH_DIR = "_kb/local/trash";
export const TRASH_FORMAT = "zhinu-trash/1" as const;
const PROPOSED = "proposed";

export const whoOf = (a: Actor): TrashWho =>
  a.kind === "human" ? { by: a.id, origin: "human" } : { by: a.model, origin: "ai", agent: a.id, ...(a.provider ? { provider: a.provider } : {}), ...(a.onBehalfOf ? { onBehalfOf: a.onBehalfOf } : {}) };

/**
 * Files that can be made again (D0327): exports, the knowledge base's index and metrics, caches, simulation
 * runs. Everything else is the record: designs, knowledge, history, units, libraries.
 */
export function isDerived(rel: string): boolean {
  // A view's or cell's derived/ (Qixi Q0008) is rebuilt by a tool, like exports.
  // Simulation runs are records, not derived (batch 31, Qixi Q0016: every run is kept, with its frozen setup and
  // results.jsonl; Ben, "Keep all"). A scratch run's deck.cir is its only copy (f7). So `runs/` and `scratch/` are
  // deleted like other records: the dialog, counted, Undo. Old layouts' runs (views/spice/, knowledge/sim/) too.
  return /(^|\/)(exports|derived)(\/|$)/.test(rel) || /^_kb\/(local\/)?(index|metrics)(\/|$)/.test(rel) || /(^|\/)\.?cache(\/|$)/.test(rel);
}

/** Why a path can't be deleted at all, or undefined. */
export function refusal(rel0: string): string | undefined {
  if (!rel0 || rel0 === ".") return "The whole workspace can't be deleted from Zhinü";
  if (rel0.split("/").includes("..")) return `Not allowed: ${rel0}`;
  // Compared without case (batch 31 review of Q0017): on a case-insensitive disk "Projects" is projects.
  const rel = rel0.toLowerCase();
  if (rel === TRASH_DIR.toLowerCase() || rel.startsWith(`${TRASH_DIR.toLowerCase()}/`) || rel === "_kb/trash" || rel.startsWith("_kb/trash/")) return "That is the trash itself: restore what's in it, or empty it in your file manager";
  if (rel === "_kb" || rel === "_kb/kb.json" || rel === "_kb/ownership.md") return `${rel0} is the knowledge base's own setup; it isn't deleted from Zhinü`;
  // The knowledge base's structure (batch 31 f10, Q0017): its top folders and AGENTS.md / README.md, for people and agents alike.
  if (isKbStructure(rel)) return `${rel0} is part of the knowledge base's structure; it isn't deleted from Zhinü or Niulang (delete what's inside it instead)`;
  // A design's history is the record of how it got here: it goes with its design or not at all (D0327).
  if (/(^|\/)history(\/|$)/.test(rel)) return "A design's history is never deleted on its own: delete the whole design (its folder) instead";
  return undefined;
}

/** A path normalized to the workspace's forward-slash form; undefined if outside. */
export function relPath(rel: string): string | undefined {
  const n = normalize(rel).split(sep).join("/").replace(/\/+$/, "");
  if (n.startsWith("../") || n === ".." || n.startsWith("/")) return undefined;
  return n === "." ? "" : n.replace(/^\.\//, "");
}

export const inside = (path: string, dir: string) => path === dir || path.startsWith(`${dir}/`);

export const newTrashId = (at: string) => `${at.replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 8)}`;

/** Move paths (relative to the workspace) into a new trash entry. They must all exist. */
export function moveToTrash(ws: string, paths: string[], meta: { who: TrashWho; at: string; why?: string; report?: DeleteReport; board?: string; proposal?: string; decidedBy?: TrashEntry["decidedBy"]; copy?: boolean; /** Made before (newTrashId), when the caller writes it down first. */ id?: string }): TrashEntry {
  const id = meta.id ?? newTrashId(meta.at);
  const base = join(ws, TRASH_DIR, id);
  const sizes: Record<string, number> = {};
  for (const p of paths) {
    if (!lstatSync(join(ws, p), { throwIfNoEntry: false })) throw new Error(`No file or folder ${p}`);
    sizes[p] = sizeOf(join(ws, p));
  }
  const entry: TrashEntry = {
    format: TRASH_FORMAT, id, paths, at: meta.at, ...meta.who, ...(meta.why ? { why: meta.why } : {}),
    derived: paths.every(isDerived), bytes: Object.values(sizes).reduce((a, b) => a + b, 0),
    ...(meta.report ? { links: meta.report.links, units: meta.report.units } : {}),
    ...(meta.board ? { board: meta.board } : {}), ...(meta.proposal ? { proposal: meta.proposal } : {}), ...(meta.decidedBy ? { decidedBy: meta.decidedBy } : {}),
  };
  // The entry first: whatever stops it halfway, what was moved is listed in the trash and can be put back.
  mkdirSync(join(base, "files"), { recursive: true });
  writeFileSync(join(base, "entry.json"), `${JSON.stringify(entry, null, 2)}\n`);
  const moved: string[] = [];
  try {
    for (const p of paths) {
      const to = join(base, "files", p);
      mkdirSync(dirname(to), { recursive: true });
      if (meta.copy) cpSync(join(ws, p), to, { recursive: true, verbatimSymlinks: true });
      else renameSync(join(ws, p), to);
      moved.push(p);
    }
  } catch (e) {
    if (!meta.copy) for (const p of moved.reverse()) renameSync(join(base, "files", p), join(ws, p));
    rmSync(base, { recursive: true, force: true });
    throw e;
  }
  return entry;
}

function sizeOf(full: string): number {
  const st = lstatSync(full); // a link is its own size: where it leads isn't deleted, and may be gone
  if (!st.isDirectory()) return st.size;
  return readdirSync(full).reduce((n, c) => n + sizeOf(join(full, c)), 0);
}

function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return undefined;
  }
}

/** Trash entries, newest first; restored ones only with `all`. */
export function listTrash(ws: string, all = false): TrashEntry[] {
  const dir = join(ws, TRASH_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n !== PROPOSED && !n.startsWith(".")) // one that is just being erased (trash-days.ts)
    .map((n) => readJson<TrashEntry>(join(dir, n, "entry.json")))
    .filter((e): e is TrashEntry => !!e && e.format === TRASH_FORMAT && (all || !e.restored))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function getTrash(ws: string, id: string): TrashEntry {
  if (!/^[\w-]+$/.test(id)) throw new Error(`No trash entry ${id}`);
  const e = readJson<TrashEntry>(join(ws, TRASH_DIR, id, "entry.json"));
  if (!e) throw new Error(`No trash entry ${id}`);
  return e;
}

/**
 * Put an entry's files back where they were. Refuses (and moves nothing) when something is there now.
 * The entry stays, marked restored, as the record of the delete and the restore.
 */
export function restoreTrash(ws: string, id: string, meta: { who: TrashWho; at: string; how?: "restore" | "undo" }): TrashEntry {
  const e = getTrash(ws, id);
  if (e.restored) throw new Error(`Already restored (${e.restored.at} by ${e.restored.by})`);
  const base = join(ws, TRASH_DIR, id);
  if (meta.how !== "undo") {
    const taken = e.paths.filter((p) => existsSync(join(ws, p)));
    if (taken.length) throw new Error(`Something is at ${taken.join(", ")} now; move it away first, then restore`);
    for (const p of e.paths) {
      const to = join(ws, p);
      mkdirSync(dirname(to), { recursive: true });
      renameSync(join(base, "files", p), to);
    }
  }
  // An undone board removal wrote its files back itself: the trash's copy goes.
  rmSync(join(base, "files"), { recursive: true, force: true });
  const done: TrashEntry = { ...e, restored: { by: meta.who.by, origin: meta.who.origin, at: meta.at, ...(meta.how === "undo" ? { how: "undo" as const } : {}) } };
  writeFileSync(join(base, "entry.json"), `${JSON.stringify(done, null, 2)}\n`);
  return done;
}

// ---- Agents' deletes as proposals (D0041) ----

export function writeProposal(ws: string, p: Omit<DeleteProposal, "format" | "id" | "status">): DeleteProposal {
  const full: DeleteProposal = { format: TRASH_FORMAT, id: newTrashId(p.at), status: "pending", ...p };
  mkdirSync(join(ws, TRASH_DIR, PROPOSED), { recursive: true });
  writeFileSync(join(ws, TRASH_DIR, PROPOSED, `${full.id}.json`), `${JSON.stringify(full, null, 2)}\n`);
  return full;
}

export function listProposals(ws: string, all = false): DeleteProposal[] {
  const dir = join(ws, TRASH_DIR, PROPOSED);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".json"))
    .map((n) => readJson<DeleteProposal>(join(dir, n)))
    .filter((p): p is DeleteProposal => !!p && p.format === TRASH_FORMAT && (all || p.status === "pending"))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function getProposal(ws: string, id: string): DeleteProposal {
  if (!/^[\w-]+$/.test(id)) throw new Error(`No proposed delete ${id}`);
  const p = readJson<DeleteProposal>(join(ws, TRASH_DIR, PROPOSED, `${id}.json`));
  if (!p) throw new Error(`No proposed delete ${id}`);
  return p;
}

export function saveProposal(ws: string, p: DeleteProposal): void {
  writeFileSync(join(ws, TRASH_DIR, PROPOSED, `${p.id}.json`), `${JSON.stringify(p, null, 2)}\n`);
}

/** The report as a few lines a person (or an agent) reads before a delete. */
export function reportText(r: DeleteReport): string {
  const lines: string[] = [];
  const links = r.links.filter((l) => l.via === "link");
  const mentions = r.links.filter((l) => l.via === "mention");
  if (links.length) {
    const from = new Set(links.map((l) => l.from));
    lines.push(`${links.length} link${links.length === 1 ? "" : "s"} from ${from.size} other file${from.size === 1 ? "" : "s"} will break (kb check lists them afterwards): ${[...from].slice(0, 6).join(", ")}${from.size > 6 ? " …" : ""}`);
  }
  if (mentions.length) lines.push(`${mentions.length} mention${mentions.length === 1 ? "" : "s"} elsewhere (names, not links: they stay as text).`);
  // Since Qixi Q0008 a cell's units live in its own folder (production/units/): deleting the cell trashes them with it.
  if (r.units.length) lines.push(`Units built from it: ${r.units.join(", ")}. Units kept in its folder (production/units/) go to the trash with it; records kept elsewhere stay readable, but will point at a design that is in the trash.`);
  for (const o of r.owned) lines.push(`${o.path}: ${o.kind}${o.owner ? `, owned by ${o.owner}` : ""} (ownership ${r.mode}).`);
  if (r.open.length) lines.push(`Open now: ${r.open.join(", ")}; it closes.`);
  if (!lines.length) lines.push("Nothing else links to it.");
  // What goes, counted (batch 31 f10, Q0017): "1 cell, 14 files, 2.7 MB".
  if (r.files !== undefined) lines.unshift(`${countsText(r)}.`);
  return lines.join("\n");
}
