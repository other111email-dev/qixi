/**
 * Bringing a Niulang knowledge base into the shared workspace (Zhinü D0251, D0253): with one Qixi server
 * per workspace, Niulang's items live in Zhinü's workspace (it is a knowledge base too, Zhinü D0108).
 *
 * Copies only. Nothing is deleted, and nothing in the workspace is overwritten except `_kb/ownership.md`
 * when Niulang's only adds rules to it (its earlier version is kept beside it):
 *  - a file the workspace doesn't have is copied;
 *  - one it has with the same bytes is left (`same`);
 *  - `_kb/index/**` is derived and rebuilt by the engine (`derived`, not copied);
 *  - `_kb/kb.json` stays the workspace's (its name) (`kept`);
 *  - `_kb/ownership.md`: when the workspace's is Niulang's minus some lines (Niulang's adds the mechanical
 *    rules), Niulang's is written and the workspace's is kept beside it as ownership.md.before-niulang
 *    (`extended`); otherwise as any other clash;
 *  - any other clash is copied beside it as `<name>.from-niulang` (`conflict`) and listed.
 * A record of what was done goes to `<workspace>/_kb/migrations/niulang-merge-<time>.json`.
 *
 * A knowledge base from before D0467 is brought in as the workspace has it now: each cell's `item.json` is
 * written as `cell.json` with its fields named cell (`at`), and `_kb/ownership.md` is compared and written with
 * its cell rules (rewriteOwnershipForCells), so neither clashes with the workspace's migrated copies.
 *
 * The old folder goes to the trash (never deleted) only with `trashMerged`, which first checks that every
 * file the record says was copied is still in the workspace with the same bytes.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { refuseNewerKb, rewriteOwnershipForCells, upgradeCellFile } from "@zhinu/kb-host";

/** 2 (D0467): a step may say `at`, where a cell's item.json went in as cell.json. */
export const MERGE_RECORD_VERSION = 2;

export type MergeAction = "copy" | "same" | "derived" | "kept" | "extended" | "conflict";

export interface MergeStep {
  /** Path in the Niulang knowledge base, with "/". */
  path: string;
  action: MergeAction;
  /** Where it went in the workspace when not the same path (a conflict copy, or the kept original for `extended`). */
  to?: string;
  /** Its path in the workspace when that isn't `path`: a cell's `item.json` goes in as `cell.json` (D0467). */
  at?: string;
}

export interface MergeRecord {
  /** 1 before D0467 (no `at`): read as it is. */
  schemaVersion: 1 | typeof MERGE_RECORD_VERSION;
  kind: "niulang-merge";
  from: string;
  to: string;
  at: string;
  by: string;
  steps: MergeStep[];
}

const slash = (p: string) => p.split(sep).join("/");

function files(root: string, dir = root): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) out.push(...files(root, abs));
    else if (st.isFile()) out.push(slash(relative(root, abs)));
  }
  return out;
}

const sameBytes = (a: string, b: string) => statSync(a).size === statSync(b).size && readFileSync(a).equals(readFileSync(b));

const OWNERSHIP = "_kb/ownership.md";
const readCell = (abs: string): Record<string, unknown> | undefined => {
  try {
    const v = JSON.parse(readFileSync(abs, "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) && ((v as { kind?: unknown }).kind === "item" || (v as { kind?: unknown }).kind === "cell") ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};
const isCellName = (rel: string) => /(^|\/)(item|cell)\.json$/.test(rel);
/** A cell's item.json (D0467) goes in as cell.json beside it. */
const cellTarget = (src: string, rel: string) => (/(^|\/)item\.json$/.test(rel) && readCell(src) ? rel.replace(/item\.json$/, "cell.json") : rel);
/** What is written for a source file: a cell file with its fields named cell, the ownership with its cell rules, else the bytes. */
function body(src: string, rel: string): Buffer {
  const c = isCellName(rel) ? readCell(src) : undefined;
  if (c) {
    const now = upgradeCellFile(c);
    if (JSON.stringify(now) !== JSON.stringify(c)) return Buffer.from(`${JSON.stringify(now, null, 2)}\n`);
  }
  if (rel === OWNERSHIP) return Buffer.from(rewriteOwnershipForCells(readFileSync(src, "utf8")));
  return readFileSync(src);
}
/** Whether the workspace's file holds what `src` brings: cell files and the ownership compared as each is now (D0467), anything else byte for byte. */
function holds(src: string, rel: string, dst: string): boolean {
  if (!existsSync(dst)) return false;
  const a = isCellName(rel) ? readCell(src) : undefined;
  if (a) {
    const b = readCell(dst);
    return !!b && JSON.stringify(upgradeCellFile(a)) === JSON.stringify(upgradeCellFile(b));
  }
  if (rel === OWNERSHIP) return rewriteOwnershipForCells(readFileSync(src, "utf8")) === rewriteOwnershipForCells(readFileSync(dst, "utf8"));
  return sameBytes(src, dst);
}

/**
 * `name.ext.from-niulang`, or `-2`, `-3`… if that is taken by something else. The tag goes last so the
 * knowledge base engine doesn't read the copy as a second node with the same id (it reads .md and .json).
 */
function besideName(to: string, rel: string, tag: string, content: Buffer): { rel: string; same: boolean } {
  for (let n = 1; ; n++) {
    const cand = `${rel}.${tag}${n > 1 ? `-${n}` : ""}`;
    const abs = join(to, cand);
    if (!existsSync(abs)) return { rel: cand, same: false };
    if (readFileSync(abs).equals(content)) return { rel: cand, same: true };
  }
}

/** Every line of `small` appears in `big`, in order (so `big` only adds lines). */
function onlyAdds(small: string, big: string): boolean {
  const b = big.split("\n");
  let i = 0;
  for (const line of small.split("\n")) {
    while (i < b.length && b[i] !== line) i++;
    if (i === b.length) return false;
    i++;
  }
  return true;
}

/** What merging `from` into `to` would do, without doing it. */
export function planMerge(from: string, to: string): MergeStep[] {
  if (!existsSync(join(from, "_kb", "kb.json")) && !existsSync(join(from, "products")) && !existsSync(join(from, "projects"))) throw new Error(`${from} doesn't look like a Qixi knowledge base with mechanical cells (no _kb/kb.json, no projects/ or products/)`);
  if (resolve(from) === resolve(to)) throw new Error("The knowledge base to merge is the one it would go into");
  const steps: MergeStep[] = [];
  for (const rel of files(from)) {
    const src = join(from, rel);
    // A workspace not migrated yet keeps its item.json (its own migration renames it): compare with that one.
    const t0 = cellTarget(src, rel);
    const target = t0 !== rel && !existsSync(join(to, t0)) && existsSync(join(to, rel)) ? rel : t0;
    const dst = join(to, target);
    const at = target !== rel ? { at: target } : {};
    if (rel.startsWith("_kb/index/") || rel.startsWith("_kb/metrics/")) steps.push({ path: rel, action: "derived" });
    else if (!existsSync(dst)) steps.push({ path: rel, action: "copy", ...at });
    else if (holds(src, rel, dst)) steps.push({ path: rel, action: "same", ...at });
    else if (rel === "_kb/kb.json") steps.push({ path: rel, action: "kept" });
    else if (rel === OWNERSHIP && onlyAdds(readFileSync(dst, "utf8"), body(src, rel).toString("utf8"))) {
      steps.push({ path: rel, action: "extended", to: besideName(to, rel, "before-niulang", readFileSync(dst)).rel });
    } else {
      const b = besideName(to, target, "from-niulang", body(src, rel));
      steps.push({ path: rel, action: b.same ? "same" : "conflict", to: b.rel, ...at });
    }
  }
  return steps;
}

/** Merge `from` into the workspace `to` (or only plan it, `dryRun`). Returns the steps and the record's path. */
export function mergeIntoWorkspace(from: string, to: string, opts: { by: string; dryRun?: boolean; now?: () => string }): { steps: MergeStep[]; record?: string } {
  if (!existsSync(join(to, "_kb", "kb.json"))) throw new Error(`${to} isn't a knowledge base (no _kb/kb.json): start the Qixi server on it once first`);
  refuseNewerKb(to);
  refuseNewerKb(from);
  const steps = planMerge(from, to);
  if (opts.dryRun) return { steps };
  const copy = (src: string, rel: string, dstRel: string) => {
    const dst = join(to, dstRel);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, body(src, rel), { flag: "wx" }); // never over an existing file
  };
  for (const s of steps) {
    const src = join(from, s.path);
    if (s.action === "copy") copy(src, s.path, s.at ?? s.path);
    else if (s.action === "conflict") copy(src, s.path, s.to!);
    else if (s.action === "extended") {
      // Keep the workspace's beside it, then write Niulang's (which has every line of it, plus the mechanical rules).
      mkdirSync(dirname(join(to, s.to!)), { recursive: true });
      copyFileSync(join(to, s.path), join(to, s.to!), constants.COPYFILE_EXCL);
      writeFileSync(join(to, s.path), body(src, s.path));
    }
  }
  const at = (opts.now ?? (() => new Date().toISOString()))();
  const record: MergeRecord = { schemaVersion: MERGE_RECORD_VERSION, kind: "niulang-merge", from: resolve(from), to: resolve(to), at, by: opts.by, steps };
  const rel = `_kb/migrations/niulang-merge-${at.replace(/[:.]/g, "-")}.json`;
  mkdirSync(join(to, "_kb", "migrations"), { recursive: true });
  writeFileSync(join(to, rel), `${JSON.stringify(record, null, 2)}\n`, { flag: "wx" });
  return { steps, record: rel };
}

/** Earlier merges of `from` into `to`, newest first. */
export function mergesOf(from: string, to: string): MergeRecord[] {
  const dir = join(to, "_kb", "migrations");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.startsWith("niulang-merge-") && n.endsWith(".json"))
    .map((n) => JSON.parse(readFileSync(join(dir, n), "utf8")) as MergeRecord)
    .filter((r) => r.kind === "niulang-merge" && r.from === resolve(from))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** The desktop's trash (freedesktop: `gio trash`); refuses where there is none rather than deleting. */
export function osTrash(path: string): void {
  try {
    execFileSync("gio", ["trash", path], { stdio: "pipe" });
  } catch (e) {
    throw new Error(`Couldn't move ${path} to the trash (${(e as Error).message.split("\n")[0]}); nothing was deleted. Move it yourself if you want it gone.`);
  }
}

/**
 * Put the old knowledge base in the trash after a merge, only if everything the last merge record says
 * was copied is still in the workspace with the same bytes, and the old folder hasn't gained files since.
 */
export function trashMerged(from: string, to: string, trash: (path: string) => void = osTrash): { trashed: string } {
  const last = mergesOf(from, to)[0];
  if (!last) throw new Error(`No merge of ${from} into ${to} is recorded: merge it first (nothing was moved to the trash)`);
  const known = new Set(last.steps.map((s) => s.path));
  const added = files(from).filter((f) => !known.has(f) && !f.startsWith("_kb/index/") && !f.startsWith("_kb/metrics/"));
  if (added.length) throw new Error(`${from} has files the merge didn't copy (${added.slice(0, 5).join(", ")}${added.length > 5 ? ", …" : ""}): merge again first`);
  for (const s of last.steps) {
    if (s.action === "derived" || s.action === "kept") continue;
    const src = join(from, s.path);
    if (!existsSync(src)) continue;
    let there = s.to && s.action !== "extended" ? s.to : (s.at ?? s.path);
    // A merge recorded before D0467 copied a cell's item.json; the workspace's migration has since made it cell.json.
    if (!s.to && !s.at && /(^|\/)item\.json$/.test(there) && !existsSync(join(to, there))) there = there.replace(/item\.json$/, "cell.json");
    if (!holds(src, s.path, join(to, there))) throw new Error(`${there} in the knowledge base isn't the same as ${s.path} in ${basename(from)} any more: merge again (or look) first; nothing was moved to the trash`);
  }
  trash(from);
  return { trashed: from };
}

/** For people: counts and the clashes. */
export function formatMerge(steps: MergeStep[], opts: { dryRun?: boolean; record?: string } = {}): string {
  const count = (a: MergeAction) => steps.filter((s) => s.action === a).length;
  const lines = [
    `${opts.dryRun ? "Would copy" : "Copied"} ${count("copy")} file(s); ${count("same")} already there; ${count("derived")} index file(s) left for the engine to rebuild; the workspace's own kb.json kept.`,
    ...steps.filter((s) => s.action === "extended").map((s) => `${s.path}: the mechanical rules ${opts.dryRun ? "would be" : "were"} added (the workspace's earlier one ${opts.dryRun ? "kept" : "is kept"} as ${s.to}).`),
    ...steps.filter((s) => s.action === "conflict").map((s) => `${s.path} differs from the workspace's: ${opts.dryRun ? "would be copied" : "copied"} beside it as ${s.to}; look and keep one.`),
    ...(opts.record ? [`Record: ${opts.record}. The old folder is untouched; \`--trash-old\` puts it in the trash when you're happy.`] : []),
  ];
  return lines.join("\n");
}
