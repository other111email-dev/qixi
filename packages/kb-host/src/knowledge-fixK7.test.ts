/**
 * Batch 38 fixK7 (review of b7, Qixi Q0042) on made-up knowledge bases: the history is appended to, never rewritten;
 * talk is never dropped by a write; a file this version can't read is never written over or removed; a second
 * leftover knowledge.jsonl keeps its own backup; crafted kinds, ids and times stay inside their folder and never stop
 * the migration; a crash at every point of the migration resumes with each record once; a conflict decided in a
 * knowledge file is in its history; an agent's write through the engine keeps the session's rules.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { newKbFiles, readHistory, readKnowledgeFile, writeKnowledgeFile, type KnowledgeNode, type Writer } from "@zhinu/kb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initKb, writeNode } from "./index.ts";
import { migrateKbV20 } from "./kb-v20.ts";
import { resolveConflictInFile } from "./jsonl-files.ts";
import { appendKnowledgeHistory, readKnowledgeDir, readKnowledgeDirHistory, updateKnowledgeDir, upsertKnowledgeDir, writeKnowledgeDir } from "./knowledge-dir.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const node = (id: string, kind: string, extra: Record<string, unknown> = {}) => ({ id, kind, text: `${kind} ${id}`, prov: { by: "Ben", at: "2026-12-14T10:00:00.000Z" }, ...extra }) as KnowledgeNode;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
  dirs.push(process.env.ZHINU_CACHE_DIR);
});

const C = "projects/amp/cell";
function kbAt(version: number, nodes: KnowledgeNode[] = [node("r1", "role"), node("n1", "note"), node("t1", "talk", { title: "Why R3?" })]): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-fixK7-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: version, name: "T" }));
  put(kb, `${C}/README.md`, "---\nid: cell\nkind: cell\n---\n");
  if (version < 20) put(kb, `${C}/knowledge/knowledge.jsonl`, writeKnowledgeFile(nodes));
  else writeKnowledgeDir(join(kb, C, "knowledge"), nodes, {}, { noHistory: true });
  return kb;
}

/** Every file under a folder (relative path → md5). */
function files(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(join(root, r)).isDirectory()) walk(r);
      else out[r] = createHash("md5").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  walk("");
  return out;
}

describe("knowledge history is append-only (fixK7)", () => {
  it("appends to the month file in place: earlier lines and the file itself stay", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    upsertKnowledgeDir(dir, [node("r1", "role", { text: "first edit" })], { by: "Ben", at: "2026-12-16T01:00:00.000Z" });
    const month = join(dir, "history", "2026-12.jsonl");
    const before = readFileSync(month, "utf8");
    const ino = statSync(month).ino;
    upsertKnowledgeDir(dir, [node("r1", "role", { text: "second edit" })], { by: "Ben", at: "2026-12-16T02:00:00.000Z" });
    const after = readFileSync(month, "utf8");
    expect(after.startsWith(before)).toBe(true);
    expect(statSync(month).ino).toBe(ino); // appended, not a new file renamed over it
    expect(readKnowledgeDirHistory(dir).filter((c) => c.record === "r1").map((c) => (c.after as { text?: string }).text)).toEqual(["first edit", "second edit"]);
  });

  it("another writer's lines appended meanwhile are kept, and ids stay unique", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    upsertKnowledgeDir(dir, [node("r1", "role", { text: "a" })], { by: "Ben", at: "2026-12-16T01:00:00.000Z" });
    const month = join(dir, "history", "2026-12.jsonl");
    // Another process (the CLI) appends a line, without a final newline.
    writeFileSync(month, `${readFileSync(month, "utf8")}{"id":"2026-12-16T01:30:00Z-zzzz","at":"2026-12-16T01:30:00.000Z","by":"cli","record":"n1","recordKind":"note","change":"edited","after":{"id":"n1","kind":"note","text":"cli"}}`);
    appendKnowledgeHistory(dir, [{ record: "r1", recordKind: "role", change: "edited", by: "Ben", at: "2026-12-16T02:00:00.000Z", after: node("r1", "role", { text: "b" }) }]);
    const h = readHistory([readFileSync(month, "utf8")]);
    expect(h.bad).toEqual([]);
    expect(h.clashes).toEqual([]);
    expect(h.entries.map((e) => e.by)).toEqual(["Ben", "cli", "Ben"]);
  });

  it("history lines only for files that changed: a stale `before` in another file logs nothing", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    const disk = readKnowledgeDir(dir).nodes;
    const staleBefore = disk.map((n) => (n.id === "n1" ? { ...n, text: "an older text another writer already changed" } : n));
    const r = writeKnowledgeDir(dir, disk.map((n) => (n.id === "r1" ? { ...n, text: "edited" } : n)), {}, { before: staleBefore, by: "Ben" });
    expect(r.written).toEqual(["roles.jsonl"]);
    expect(r.changes.map((c) => c.record)).toEqual(["r1"]);
  });
});

describe("a write never loses what it can't see (fixK7)", () => {
  it("talk is never dropped by a write that leaves it out", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    updateKnowledgeDir(dir, (all) => all.filter((n) => n.kind !== "talk"), { by: "Ben" });
    expect(readKnowledgeDir(dir).nodes.map((n) => n.id).sort()).toEqual(["n1", "r1", "t1"]);
    writeKnowledgeDir(dir, [], {}, { by: "Ben" });
    expect(readKnowledgeDir(dir).nodes.map((n) => n.id)).toEqual(["t1"]);
    expect(readKnowledgeDirHistory(dir).some((c) => c.record === "t1" && c.change === "deleted")).toBe(false);
  });

  it("a file this version can't read is neither written over nor removed", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    const newer = `{"kind":"knowledge","schemaVersion":99}\n{"id":"future","kind":"note","text":"from a newer Qixi"}\n`;
    writeFileSync(join(dir, "notes.jsonl"), newer);
    // A writer that only saw the other files (its read of notes failed) writes its list: notes.jsonl would go.
    expect(() => writeKnowledgeDir(dir, [node("r1", "role", { text: "edited" })], {}, { before: [node("r1", "role")], by: "Ben" })).toThrow(/can't be read/);
    expect(readFileSync(join(dir, "notes.jsonl"), "utf8")).toBe(newer);
    expect(() => writeKnowledgeDir(dir, [node("r1", "role"), node("n2", "note")], {}, { before: [node("r1", "role")], by: "Ben" })).toThrow(/can't be read/);
    expect(readFileSync(join(dir, "notes.jsonl"), "utf8")).toBe(newer);
  });

  it("a second leftover knowledge.jsonl with other records keeps its own backup", () => {
    const kb = kbAt(19);
    const dir = join(kb, C, "knowledge");
    upsertKnowledgeDir(dir, [node("r2", "role")], { by: "Ben" });
    const b1 = `_kb/local/backups/kb-v20-on-write/${C}/knowledge/knowledge.jsonl`;
    expect(existsSync(join(kb, b1))).toBe(true);
    // The old file comes back (a git pull from someone still at v19) with a record of its own.
    put(kb, `${C}/knowledge/knowledge.jsonl`, writeKnowledgeFile([node("late", "note")]));
    upsertKnowledgeDir(dir, [node("r3", "role")], { by: "Ben" });
    expect(readKnowledgeDir(dir).nodes.map((n) => n.id)).toContain("late");
    expect(read(kb, `${b1}.2`)).toContain("late");
    expect(read(kb, b1)).not.toContain("late");
  });
});

describe("the v20 migration with crafted and broken input (fixK7)", () => {
  it("crafted kinds, ids and times stay inside the folder; nothing throws; every month file is one a reader lists", () => {
    const kb = kbAt(19, [
      node("../../../../escape", "../../../../escape"),
      node("a/b", "role/../../x"),
      node("__proto__", "__proto__"),
      node("bad-at", "note", { prov: { by: "Ben", at: "+275760-09-13T00:00:00.000Z" } }),
      node("junk-at", "note", { prov: { by: "Ben", at: "../../junk" } }),
    ]);
    // A view history line whose id and at aren't times.
    put(kb, `${C}/views/schematic/history/2026-12.jsonl`, `${JSON.stringify({ id: "../../not-a-time", at: "nope", by: "x", changes: [{ text: "wrote power chain \"B+\" (1 stages)" }] })}\n`);
    const before = Object.keys(files(kb));
    migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z" });
    const after = Object.keys(files(kb)).filter((f) => !before.includes(f));
    for (const f of after) expect(f.startsWith(`${C}/knowledge/`) || f.startsWith("_kb/local/backups/") || f.startsWith("_kb/local/migrations/") || f === "_kb/kb.json").toBe(true);
    expect(readdirSync(join(kb, C, "knowledge")).sort()).toEqual(["history", "notes.jsonl"]);
    expect(readKnowledgeDir(join(kb, C, "knowledge")).nodes.map((n) => n.id).sort()).toEqual(["../../../../escape", "__proto__", "a/b", "bad-at", "junk-at"]);
    for (const m of readdirSync(join(kb, C, "knowledge", "history"))) expect(m).toMatch(/^\d{4}-\d{2}\.jsonl$/);
    expect(readKnowledgeDirHistory(join(kb, C, "knowledge")).length).toBe(5);
  });

  it("an id in two files with different text is said, and the dropped copy stays in the backups", () => {
    const kb = kbAt(19);
    put(kb, `${C}/knowledge/notes.jsonl`, writeKnowledgeFile([node("r1", "role", { text: "a copy that differs" })]));
    const r = migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z" });
    expect(r.notes.join("\n")).toMatch(/record r1 is in .* with different text/);
    const backups = Object.keys(files(join(kb, "_kb/local/backups")));
    const texts = backups.map((f) => readFileSync(join(kb, "_kb/local/backups", f), "utf8")).join("\n");
    expect(texts).toContain("a copy that differs");
  });

  it("a crash at every point resumes: each record once, in one file, and in the history once", () => {
    const many = [node("r1", "role"), node("g1", "group"), node("c1", "chain"), node("x1", "expected", { expected: { quantity: "V", unit: "V" } }), node("fm1", "failure-mode"), node("t1", "talk"), node("n1", "note")];
    let crashed = 0;
    for (let k = 0; k < 80; k++) {
      const kb = kbAt(19, many);
      put(kb, "knowledge/knowledge.jsonl", writeKnowledgeFile([node("kb1", "decision")]));
      let cut = false;
      try {
        migrateKbV20(kb, { now: "2026-12-16T01:00:00.000Z", _crashAfter: k });
      } catch (e) {
        expect((e as Error).message).toMatch(/cut short/);
        cut = true;
      }
      if (!cut) break; // past the last step: every point was tried
      crashed++;
      migrateKbV20(kb, { now: "2026-12-16T01:05:00.000Z" });
      migrateKbV20(kb, { now: "2026-12-16T01:10:00.000Z" }); // and once more: nothing new
      const dir = join(kb, C, "knowledge");
      const seen: string[] = [];
      for (const f of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) seen.push(...readKnowledgeFile(readFileSync(join(dir, f), "utf8"), { fill: false }).nodes.map((n) => n.id));
      expect(seen.sort()).toEqual(["c1", "fm1", "g1", "n1", "r1", "t1", "x1"]);
      const hist = readHistory(readdirSync(join(dir, "history")).map((m) => readFileSync(join(dir, "history", m), "utf8")));
      expect(hist.clashes).toEqual([]);
      expect(hist.entries.map((e) => e.record).sort()).toEqual(["c1", "fm1", "g1", "n1", "r1", "t1", "x1"]);
      expect(readKnowledgeDir(join(kb, "knowledge")).nodes.map((n) => n.id)).toEqual(["kb1"]);
    }
    expect(crashed).toBeGreaterThan(5);
  });
});

describe("other knowledge writers (fixK7)", () => {
  it("a conflict decided in a knowledge file is in the folder's history", () => {
    const kb = kbAt(20);
    const dir = join(kb, C, "knowledge");
    const roles = join(dir, "roles.jsonl");
    const t = readFileSync(roles, "utf8").trimEnd();
    // A merge left a conflict about r1 (theirs: another text).
    const conflict = { id: "conflict:r1", kind: "conflict", about: "r1", fields: [{ path: ["text"], base: "role r1", ours: "role r1", theirs: "theirs" }] };
    writeFileSync(roles, `${t}\n${JSON.stringify(conflict)}\n`);
    resolveConflictInFile(kb, `${C}/knowledge/roles.jsonl`, "conflict:r1", "theirs", { by: "Ben", at: "2026-12-16T04:00:00.000Z" });
    const h = readKnowledgeDirHistory(dir).filter((c) => c.record === "r1");
    expect(h.map((c) => [c.change, c.by])).toEqual([["edited", "Ben"]]);
    expect((h[0]!.after as { text?: string }).text).toBe("theirs");
  });

  it("an agent's probe with a person's source or an expected number isn't written through the engine", async () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-kbw-"));
    dirs.push(root);
    initKb(root, newKbFiles("T"));
    const AI: Writer = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", onBehalfOf: "Ben" };
    const BEN: Writer = { kind: "human", id: "Ben" };
    const path = "projects/p/c/knowledge/knowledge.jsonl";
    const person = await writeNode(root, { path, node: { id: "p1", kind: "probe", probe: { quantity: "V", unit: "V", source: { person: { nominal: 5 } } } } }, AI);
    expect(person.written).toBe(false);
    expect(person.message).toMatch(/only a person/);
    const expected = await writeNode(root, { path, node: { id: "e1", kind: "expected", expected: { quantity: "V", unit: "V", nominal: 5, method: "estimated" } } }, AI);
    expect(expected.written).toBe(false);
    const run = await writeNode(root, { path, node: { id: "p2", kind: "probe", probe: { quantity: "f", unit: "Hz", source: { run: "ce282257", measure: "f3db" } } } }, AI);
    expect(run.written).toBe(true);
    const ben = await writeNode(root, { path, node: { id: "p3", kind: "probe", probe: { quantity: "V", unit: "V", source: { person: { nominal: 5, by: "Ben" } } } } }, BEN);
    expect(ben.written).toBe(true);
    expect(readKnowledgeDir(join(root, "projects/p/c/knowledge")).nodes.map((n) => n.id).sort()).toEqual(["p2", "p3"]);
  });
});
