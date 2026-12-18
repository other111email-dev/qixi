// b7 measurement (Qixi Q0042): a knowledge save and a re-index on a generated 3,000-record test cell, one file vs by kind.
// Every record is MADE UP for this measurement (text says so), shaped like ecc83-ladder's (~1.5 KB each).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode } from "@zhinu/kb";
import { openKb, writeKnowledgeDir, updateKnowledgeDir } from "../src/index.ts";

const pad = "Made-up record for the batch 38 b7 measurement, not knowledge about any design. ".repeat(12);
const mk = (i: number, kind: string): KnowledgeNode => ({ id: `${kind}-${i}`, kind, about: [{ subject: `part:p${i % 500}`, alias: `R${i % 500}` }], text: `${pad} #${i}`, basis: { snapshot: `R${i % 500}.1 R${i % 500}.2` }, prov: { by: "made-up", at: "2026-12-16T00:00:00.000Z", why: "b7 measurement" } } as KnowledgeNode);
const mix: [string, number][] = [["failure-mode", 1800], ["role", 600], ["note", 200], ["probe", 150], ["group", 100], ["behaviour", 100], ["chain", 50]];
const nodes: KnowledgeNode[] = [];
for (const [k, n] of mix) for (let i = 0; i < n; i++) nodes.push(mk(i, k));
const bytes = writeKnowledgeFile(nodes).length;

function kbWith(): string {
  const kb = mkdtempSync(join(tmpdir(), "b7-measure-"));
  mkdirSync(join(kb, "_kb"), { recursive: true });
  writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 20, name: "M" }));
  mkdirSync(join(kb, "projects/m/cell/knowledge"), { recursive: true });
  writeFileSync(join(kb, "projects/m/cell/README.md"), "---\nid: cell\nkind: cell\n---\n");
  return kb;
}
const t = (f: () => void, n = 5) => { const xs: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); f(); xs.push(performance.now() - a); } xs.sort((a, b) => a - b); return Math.round(xs[Math.floor(n / 2)]!); };
const ta = async (f: () => Promise<unknown>, n = 3) => { const xs: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); await f(); xs.push(performance.now() - a); } xs.sort((a, b) => a - b); return Math.round(xs[Math.floor(n / 2)]!); };
const editRole = (ns: KnowledgeNode[], k: number) => ns.map((n) => (n.id === "role-7" ? { ...n, text: `${n.text} edit ${k}` } : n));
const regenFmea = (ns: KnowledgeNode[], k: number) => ns.map((n) => (n.kind === "failure-mode" ? { ...n, text: `${n.text} regen ${k}` } : n));
const out: string[] = [`records ${nodes.length}, ${(bytes / 1e6).toFixed(1)} MB as one file`];

// BEFORE: one knowledge.jsonl, a save = read, parse, merge, stringify, write the whole file.
{
  const kb = kbWith(); const f = join(kb, "projects/m/cell/knowledge/knowledge.jsonl");
  writeFileSync(f, writeKnowledgeFile(nodes));
  let k = 0;
  const save = (change: (ns: KnowledgeNode[], k: number) => KnowledgeNode[]) => () => { const cur = readKnowledgeFile(readFileSync(f, "utf8"), { fill: false }).nodes; writeFileSync(f, writeKnowledgeFile(change(cur, ++k))); };
  await openKb(kb);
  out.push(`before (one file): save after editing a role ${t(save(editRole))} ms; after regenerating FMEA ${t(save(regenFmea))} ms`);
  const reidx = async (change: (ns: KnowledgeNode[], k: number) => KnowledgeNode[]) => ta(async () => { save(change)(); await openKb(kb); });
  out.push(`before (one file): save + re-index after editing a role ${await reidx(editRole)} ms; after regenerating FMEA ${await reidx(regenFmea)} ms`);
  rmSync(kb, { recursive: true, force: true });
}
// AFTER: the folder by kind, a save through writeKnowledgeDir (only changed files written, history logged).
{
  const kb = kbWith(); const d = join(kb, "projects/m/cell/knowledge");
  writeKnowledgeDir(d, nodes, {}, { noHistory: true });
  let k = 0;
  // A save = read the folder, change, write (updateKnowledgeDir: what b7's script did by hand, plus the read handed on
  // so unchanged files aren't serialised again, fixK7).
  const save = (change: (ns: KnowledgeNode[], k: number) => KnowledgeNode[]) => () => { const n = ++k; updateKnowledgeDir(d, (cur) => change(cur, n), { by: "made-up" }); };
  await openKb(kb);
  out.push(`after (by kind): save after editing a role ${t(save(editRole))} ms; after regenerating FMEA ${t(save(regenFmea))} ms`);
  const reidx = async (change: (ns: KnowledgeNode[], k: number) => KnowledgeNode[]) => ta(async () => { save(change)(); await openKb(kb); });
  out.push(`after (by kind): save + re-index after editing a role ${await reidx(editRole)} ms; after regenerating FMEA ${await reidx(regenFmea)} ms`);
  rmSync(kb, { recursive: true, force: true });
}
console.log(out.join("\n"));
