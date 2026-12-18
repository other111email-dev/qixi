/**
 * Niulang's knowledge in a level's `knowledge/` folder (Qixi Q0012, batch 27 e19; by kind since Q0042): interfaces, intent and
 * decisions, kept measurements. Before kbSchemaVersion 7 each kind had its own map file (`interfaces.json`,
 * `intent.json`, `measurements.json`: id → node), still read. Niulang's schemas read D0016's `provenance`; the line
 * holds it as `prov` (Q0011), mapped both ways here.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isKnowledgeFileName, KNOWLEDGE_FILE, nodeFromKnowledgeLine, nodeToKnowledgeLine, readKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { readKnowledgeDir, updateKnowledgeDir } from "@zhinu/kb-host";

/** The old map files whose kinds now live in knowledge.jsonl. */
export const KNOWLEDGE_MAP_FILES = new Set(["interfaces.json", "intent.json", "measurements.json"]);

/** A knowledge file: one of a folder's files by kind (Qixi Q0042) or the old `knowledge.jsonl`. */
export const isKnowledgeFile = (p: string) => isKnowledgeFileName(basename(p));

/** A knowledge folder's file: `<dir>/knowledge.jsonl` for any path in that folder (an old map file's too). */
export const knowledgeFileOf = (path: string) => (isKnowledgeFile(path) ? path : join(dirname(path), KNOWLEDGE_FILE).split("\\").join("/"));

/**
 * The file's nodes by id, as Niulang's schemas read them (`provenance`). Conflict records left out. A knowledge path
 * that isn't there (the folder's `knowledge.jsonl`, as writers address it, after kbSchemaVersion 20 split it by kind,
 * Qixi Q0042): the whole folder.
 */
export function readKnowledgeMap(root: string, rel: string): Record<string, Record<string, unknown>> {
  const abs = join(root, rel);
  const nodes = existsSync(abs) ? readKnowledgeFile(readFileSync(abs, "utf8"), { fill: false }).nodes : readKnowledgeDir(dirname(abs), { conflicts: false }).nodes;
  return Object.fromEntries(nodes.map((n) => [n.id, nodeFromKnowledgeLine(n)]));
}

/**
 * The nodes of `kinds` stored in a knowledge file `jsonl`, and in an old map file (`old`, read until the first write).
 */
export function readKnowledgeKinds(root: string, jsonl: string, kinds: readonly string[], old?: string, own: (n: Record<string, unknown>) => boolean = () => true): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  if (old && existsSync(join(root, old))) {
    const map = JSON.parse(readFileSync(join(root, old), "utf8")) as Record<string, Record<string, unknown>>;
    for (const [k, v] of Object.entries(map)) if (v && kinds.includes(String(v.kind))) out[k] = v;
  }
  // The whole knowledge folder (its files by kind, Qixi Q0042), whichever of its files `jsonl` names.
  const all = readKnowledgeDir(dirname(join(root, jsonl)), { conflicts: false }).nodes;
  for (const n of all) {
    const v = nodeFromKnowledgeLine(n);
    if (kinds.includes(String(v.kind)) && own(v)) out[n.id] = v;
  }
  return out;
}

/**
 * Replace the nodes of `kinds` in the knowledge file `jsonl` with `nodes` (every other line kept), written canonically
 * (no write when unchanged); the old map file `old`, now folded in, is removed.
 */
export function writeKnowledgeKinds(root: string, jsonl: string, kinds: readonly string[], nodes: Record<string, Record<string, unknown>>, old?: string, own: (n: Record<string, unknown>) => boolean = () => true): void {
  const abs = join(root, jsonl);
  // `own`: which nodes of `kinds` are this writer's; others of the same kind in the folder stay (Qixi Q0037: the cell's
  // knowledge holds the layout's measurements beside Niulang's). Written through the engine (Qixi Q0042): each kind
  // in its file, each changed record in the folder's history.
  const lines = Object.entries(nodes).map(([k, v]) => ({ ...nodeToKnowledgeLine(v), id: String(v.id ?? k), kind: String(v.kind) }) as KnowledgeNode);
  updateKnowledgeDir(dirname(abs), (all) => [...all.filter((n) => !kinds.includes(n.kind) || !own(n as unknown as Record<string, unknown>)), ...lines]);
  // The old map file: the folded kinds leave it; anything else in it stays (the file goes only when nothing is left).
  if (old && old !== jsonl && existsSync(join(root, old))) {
    const map = JSON.parse(readFileSync(join(root, old), "utf8")) as Record<string, Record<string, unknown>>;
    const rest = Object.fromEntries(Object.entries(map).filter(([, v]) => !(v && kinds.includes(String(v.kind)))));
    if (Object.keys(rest).length) writeFileSync(join(root, old), `${JSON.stringify(rest, null, 2)}\n`);
    else rmSync(join(root, old));
  }
}
