/**
 * Batch 34 k2's migration (kbSchemaVersion 13 → 14; Qixi Q0027) on made-up knowledge bases: the library homes are added
 * to `_kb/ownership.md` (front matter only, comments and `mode` kept, no home removed), a backup first, a second run
 * changes nothing, a crash at any point is finished by the next run; then, in `mode: block`, the writes n4 (Niulang in
 * library cells) and m1 (the datasheet view, knowledge in library cells) make go through, and those outside stay refused.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV14, V14_BACKUP } from "./kb-v14.ts";
import { writeNode } from "./write.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");

/** Ben's rules (2026-12-12) in small, with a comment on a home line; `mode` as given. */
const OWNERSHIP = (mode: "warn" | "block") => `---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
mode: ${mode}
rules:
  - kinds: [project]
    home: ["projects/*/README.md"]
    owner: whoever owns the project
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the item
  - kinds: [mechanical-body, named-ref, assembly, mate]
    home: ["projects/**/views/3d/**", "projects/**/views/assembly/**", "projects/**/views/layout/derived/**"] # Niulang's
    owner: mechanical engineering
  - kinds: [interface]
    home: ["projects/**/knowledge/knowledge.jsonl"]
    owner: mechanical and electronics together
  - kinds: [fact, expected, role]
    home: ["projects/**/knowledge/**"]
    owner: design engineering
  - kinds: [unit]
    home: ["projects/*/*/production/units/*/record.md"]
    owner: production
  - kinds: [datasheet, manual]
    home: ["projects/**/released/**"]
    owner: product management
---
# Ownership

Ben's own notes: kept as they are.
`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function kbAt(version: number, mode: "warn" | "block" = "warn"): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v14-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version, name: "T", kbV13Steps: ["sheet-notes"] }));
  put(kb, "_kb/ownership.md", OWNERSHIP(mode));
  put(kb, "libraries/parts/README.md", "---\nid: library-parts\nkind: library\nname: parts\n---\n# Parts\n");
  put(kb, "libraries/parts/ZT-01/README.md", "---\nid: parts-zt-01\nkind: cell\nschemaVersion: 3\ntitle: ZT-01\nlibrary: parts\nname: ZT-01\n---\n# ZT-01\n");
  put(kb, "projects/p/README.md", "---\nid: p\nkind: project\ntitle: P\n---\n# P\n");
  put(kb, "projects/p/c/README.md", "---\nid: c\nkind: cell\nschemaVersion: 3\ntitle: C\n---\n# C\n");
  return kb;
}

describe("migrateKbV14 (Q0027)", () => {
  it("adds the library homes, keeps comments, prose and mode, backs the old file up, and records it", () => {
    for (const mode of ["warn", "block"] as const) {
      const kb = kbAt(13, mode);
      const before = read(kb, "_kb/ownership.md");
      const r = migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z", by: "test" });
      expect(r.already).toBe(false);
      expect(r).toMatchObject({ from: 13, to: 14, left: [] });
      expect(r.rewritten.sort()).toEqual([`${V14_BACKUP}/_kb/ownership.md`, "_kb/ownership.md"].sort());
      const after = read(kb, "_kb/ownership.md");
      expect(after).toContain(`\nmode: ${mode}\n`);
      expect(after).toContain("# warn: writes go through and problems are reported. block: writes with problems are refused.\n");
      expect(after).toContain("Ben's own notes: kept as they are.\n");
      expect(after).toContain('    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**", "projects/**/views/layout/derived/**", "libraries/**/views/layout/derived/**"] # Niulang\'s\n');
      expect(after).toContain('    home: ["projects/**/knowledge/knowledge.jsonl", "libraries/**/knowledge/knowledge.jsonl"]\n');
      expect(after).toContain('    home: ["projects/**/knowledge/**", "libraries/**/knowledge/**"]\n');
      expect(after).toContain('    home: ["projects/**/released/**", "projects/**/views/datasheet/**", "libraries/**/views/datasheet/**"]\n');
      // Every line that isn't a home line is the same.
      const a = before.split("\n"), b = after.split("\n");
      expect(b.length).toBe(a.length);
      a.forEach((l, i) => !/^\s*home:/.test(l) && expect(b[i]).toBe(l));
      expect(read(kb, `${V14_BACKUP}/_kb/ownership.md`)).toBe(before);
      expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 14, kbV14Steps: ["library-homes"], kbV13Steps: ["sheet-notes"] });
      const log = JSON.parse(read(kb, r.record!));
      expect(log).toMatchObject({ migration: "kb-v14", from: 13, to: 14, decisions: ["Q0027", "Q0023", "D0108"] });
      expect(log.notes).toContain("library-homes: home added: [datasheet, manual]: libraries/**/views/datasheet/**");
      // No pending plan left.
      expect(readdirSync(join(kb, "_kb/local/migrations")).filter((n) => n.startsWith("."))).toEqual([]);
    }
  });

  it("a second run changes nothing; nor does a run on an ownership file that already has the homes", () => {
    const kb = kbAt(13);
    migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z" });
    const once = read(kb, "_kb/ownership.md");
    expect(migrateKbV14(kb).already).toBe(true);
    expect(read(kb, "_kb/ownership.md")).toBe(once);
    // Version 14 recorded but steps forgotten (a hand-edited kb.json): the step runs again and finds nothing to add.
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 14, name: "T" }));
    const r = migrateKbV14(kb, { now: "2026-12-12T23:30:00.000Z" });
    expect(r.rewritten).toEqual([]);
    expect(read(kb, "_kb/ownership.md")).toBe(once);
  });

  it("a person's own changes after the migration are kept by later runs (a home taken out stays out)", () => {
    const kb = kbAt(13);
    migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z" });
    const mine = read(kb, "_kb/ownership.md").replace(', "libraries/**/views/datasheet/**"', "");
    put(kb, "_kb/ownership.md", mine);
    expect(migrateKbV14(kb).already).toBe(true);
    expect(read(kb, "_kb/ownership.md")).toBe(mine);
  });

  it("a dry run plans without writing", () => {
    const kb = kbAt(13);
    const before = read(kb, "_kb/ownership.md");
    const r = migrateKbV14(kb, { dryRun: true });
    expect(r.rewritten).toContain("_kb/ownership.md");
    expect(read(kb, "_kb/ownership.md")).toBe(before);
    expect(existsSync(join(kb, V14_BACKUP))).toBe(false);
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(13);
  });

  it("a crash after any write is finished by the next run, with the backup holding the old file", () => {
    const ref = kbAt(13);
    const orig = read(ref, "_kb/ownership.md");
    migrateKbV14(ref, { now: "2026-12-12T23:00:00.000Z" });
    const want = read(ref, "_kb/ownership.md");
    for (const cut of [0, 1]) {
      const kb = kbAt(13);
      expect(() => migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z", _crashAfter: cut })).toThrow(/cut short/);
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(13);
      const r = migrateKbV14(kb, { now: "2026-12-12T23:10:00.000Z" });
      expect(r.steps[0]?.resumed).toBe(true);
      expect(read(kb, "_kb/ownership.md")).toBe(want);
      expect(read(kb, `${V14_BACKUP}/_kb/ownership.md`)).toBe(orig);
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(14);
      expect(migrateKbV14(kb).already).toBe(true);
    }
  });

  it("leaves a linked ownership file, a knowledge base with none, and one not yet at 13", () => {
    const kb = kbAt(13);
    const elsewhere = mkdtempSync(join(tmpdir(), "kb-v14-own-"));
    dirs.push(elsewhere);
    writeFileSync(join(elsewhere, "ownership.md"), OWNERSHIP("block"));
    rmSync(join(kb, "_kb/ownership.md"));
    symlinkSync(join(elsewhere, "ownership.md"), join(kb, "_kb/ownership.md"));
    const r = migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z" });
    expect(r.rewritten).toEqual([]);
    expect(r.notes.join()).toMatch(/symbolic link/);
    expect(read(elsewhere, "ownership.md")).toBe(OWNERSHIP("block"));
    expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(14);

    const none = kbAt(13);
    rmSync(join(none, "_kb/ownership.md"));
    expect(migrateKbV14(none).rewritten).toEqual([]);
    expect(existsSync(join(none, "_kb/ownership.md"))).toBe(false);
    expect(JSON.parse(read(none, "_kb/kb.json")).kbSchemaVersion).toBe(14);

    const young = kbAt(12);
    expect(migrateKbV14(young).already).toBe(true);
    expect(read(young, "_kb/ownership.md")).toBe(OWNERSHIP("warn"));
  });
});

describe("in block mode after the migration (n4's and m1's writes into library cells)", () => {
  const ben = { kind: "human" as const, id: "Ben" };
  const writes = [
    // n4 (Niulang 0229): bodies, refs and features in a library cell's 3D view, its own assembly with a mate.
    { path: "libraries/parts/ZT-01/views/3d/frame.md", node: { id: "zt-frame", kind: "mechanical-body", title: "Frame" } },
    { path: "libraries/parts/ZT-01/views/3d/face.md", node: { id: "zt-face", kind: "named-ref", title: "Frame top", about: [{ subject: "body:zt-frame" }] } },
    { path: "libraries/parts/ZT-01/views/assembly/asm.md", node: { id: "asm-zt-01", kind: "assembly", title: "ZT-01" } },
    { path: "libraries/parts/ZT-01/views/assembly/mate.md", node: { id: "zt-mate", kind: "mate", title: "Plunger in frame" } },
    // m1 (Q0023): the datasheet view and knowledge in a library cell (its own, and a view's).
    { path: "libraries/parts/ZT-01/views/datasheet/sheet.md", node: { id: "zt-ds", kind: "datasheet", title: "ZT-01 datasheet" } },
    { path: "libraries/parts/ZT-01/knowledge/stroke.md", node: { id: "zt-stroke", kind: "fact", text: "Stroke 4 mm", about: [{ subject: "cell:parts-zt-01" }] } },
    { path: "libraries/parts/ZT-01/views/datasheet/knowledge/coil.md", node: { id: "zt-coil", kind: "expected", text: "Coil 25 Ω" } },
    { path: "libraries/parts/ZT-01/knowledge/knowledge.jsonl", node: { id: "if-zt-plug", kind: "interface", title: "ZT-01 lead to PHR-T2" } },
  ];

  it("refused before the migration, written after it", async () => {
    const kb = kbAt(13, "block");
    for (const w of writes) {
      const r = await writeNode(kb, w, ben);
      expect(r.written, `${w.node.kind} at ${w.path} before`).toBe(false);
      expect(r.message).toMatch(/lives in/);
    }
    migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z" });
    expect(read(kb, "_kb/ownership.md")).toContain("\nmode: block\n");
    for (const w of writes) {
      const r = await writeNode(kb, w, ben);
      expect(r.written, `${w.node.kind} at ${w.path}: ${r.message}`).toBe(true);
    }
  });

  it("still refuses what has no home: a library's top, another view, a unit in a library, a project's top", async () => {
    const kb = kbAt(13, "block");
    migrateKbV14(kb, { now: "2026-12-12T23:00:00.000Z" });
    const outside = [
      { path: "libraries/parts/notes.md", node: { id: "lib-fact", kind: "fact", text: "x" } },
      { path: "libraries/parts/ZT-01/views/symbol/body.md", node: { id: "sym-body", kind: "mechanical-body", title: "x" } },
      { path: "libraries/parts/ZT-01/production/units/1/record.md", node: { id: "lib-unit", kind: "unit", title: "x" } },
      { path: "scratch/ZT-01/views/3d/x.md", node: { id: "scratch-body", kind: "mechanical-body", title: "x" } },
    ];
    for (const w of outside) {
      const r = await writeNode(kb, w, ben);
      expect(r.written, `${w.node.kind} at ${w.path}`).toBe(false);
    }
    // A project cell's homes are as before.
    expect((await writeNode(kb, { path: "projects/p/c/views/3d/b.md", node: { id: "c-body", kind: "mechanical-body", title: "Body" } }, ben)).written).toBe(true);
  });
});
