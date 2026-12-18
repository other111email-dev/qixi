/**
 * Batch 34 d2's migration (kbSchemaVersion 14 → 15; Niulang 0231) on made-up knowledge bases: each cell's drawings
 * move from `views/3d/` and `views/assembly/` into its own Drawing view (format v3, `of` said, export paths followed),
 * the old files kept as the backup, a cell with anything in the way left whole (never half-moved), a second run and a
 * crash at any point safe; the ownership file gains the drawing rule with `mode` untouched, and in block mode a
 * drawing is written in its view and refused in the 3D view.
 */
import { relKey } from "./os-path.ts";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { drawingsLeftBehindFindings, migrateKbV15, V15_BACKUP } from "./kb-v15.ts";
import { writeNode } from "./write.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));

const OWNERSHIP = (mode: "warn" | "block") => `---
id: kb-ownership
kind: ownership
# warn: writes go through and problems are reported. block: writes with problems are refused.
mode: ${mode}
rules:
  - kinds: [cell, item]
    home: ["projects/*/*/README.md", "libraries/*/*/README.md"]
    owner: whoever owns the item
  - kinds: [mechanical-body, named-ref, assembly]
    home: ["projects/**/views/3d/**", "libraries/**/views/3d/**", "projects/**/views/assembly/**", "libraries/**/views/assembly/**"]
    owner: mechanical engineering
---
# Ownership

Ben's own notes: kept as they are.
`;

const PART = "projects/cube-pyramid/cube-pyramid";
const ASM = "projects/kit/kit-asm";
const LIB = "libraries/parts/ZT-01";
/** A drawing as Niulang wrote it at format v2 (exported once). */
const v2 = (id: string, cell: string, view = "3d") => ({
  id, kind: "drawing", schemaVersion: 2, title: id, item: id, sheet: "A4", projection: "third", views: [{ id: "front", kind: "front" }], dimensions: [], notes: [],
  titleBlock: { title: id }, exported: { hash: "h", date: "2026-12-12", files: [`${cell}/views/${view}/derived/drawings/${id}.pdf`, "elsewhere/x.svg"] }, about: [], provenance: { by: "Ben" },
});
const map = (...ns: Record<string, unknown>[]) => `${JSON.stringify(Object.fromEntries(ns.map((n) => [n.id, n])), null, 2)}\n`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function kbAt(version: number, mode: "warn" | "block" = "warn"): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v15-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version, name: "T", kbV14Steps: ["library-homes"] }));
  put(kb, "_kb/ownership.md", OWNERSHIP(mode));
  for (const [d, id] of [[PART, "cube-pyramid"], [ASM, "kit-asm"], [LIB, "parts-zt-01"]] as const) put(kb, `${d}/README.md`, `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${id}\n---\n# ${id}\n`);
  // A part with a drawing exported (Ben's Cube pyramid), its 3D view's other files untouched.
  put(kb, `${PART}/views/3d/3d.jsonl`, '{"id":"x","kind":"feature"}\n');
  put(kb, `${PART}/views/3d/drawings.json`, map(v2("drawing-cube-pyramid", PART)));
  put(kb, `${PART}/views/3d/derived/drawings/drawing-cube-pyramid.pdf`, "%PDF-1.4 pyramid");
  put(kb, `${PART}/views/3d/derived/body.step`, "STEP");
  // An assembly's drawing (none are made yet, but the file may be there): `of` says assembly.
  put(kb, `${ASM}/views/assembly/drawings.json`, map(v2("drawing-kit", ASM, "assembly")));
  // A library cell's drawing, v1 (no version, no notes).
  const { schemaVersion: _s, notes: _n, exported: _e, ...v1 } = v2("drawing-zt", LIB);
  put(kb, `${LIB}/views/3d/drawings.json`, map(v1));
  return kb;
}

/** Every file under the knowledge base (relative), with its text, `_kb/local/migrations/` left out. */
function tree(kb: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[relKey(kb, p)] = "(a link)"; // not followed
      else if (st.isDirectory()) walk(p);
      else out[relKey(kb, p)] = readFileSync(p, "utf8");
    }
  };
  walk(kb);
  for (const k of Object.keys(out)) if (k.startsWith("_kb/local/migrations/")) delete out[k];
  return out;
}

const NOW = "2026-12-12T23:00:00.000Z";

describe("migrateKbV15 (Niulang 0231)", () => {
  it("moves each cell's drawings into views/drawing/ (v3, of said, exports followed), keeps the old files as the backup", () => {
    const kb = kbAt(14);
    const old = { part: read(kb, `${PART}/views/3d/drawings.json`), asm: read(kb, `${ASM}/views/assembly/drawings.json`), lib: read(kb, `${LIB}/views/3d/drawings.json`) };
    const r = migrateKbV15(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(r.left).toEqual([]);
    const part = JSON.parse(read(kb, `${PART}/views/drawing/drawings.json`));
    expect(part["drawing-cube-pyramid"]).toMatchObject({ schemaVersion: 3, of: "3d", exported: { files: [`${PART}/views/drawing/derived/drawing-cube-pyramid.pdf`, "elsewhere/x.svg"] }, provenance: { by: "Ben" } });
    expect(read(kb, `${PART}/views/drawing/derived/drawing-cube-pyramid.pdf`)).toBe("%PDF-1.4 pyramid");
    expect(has(kb, `${PART}/views/3d/drawings.json`)).toBe(false);
    expect(has(kb, `${PART}/views/3d/derived/drawings`)).toBe(false);
    // The rest of the 3D view is as it was.
    expect(read(kb, `${PART}/views/3d/3d.jsonl`)).toBe('{"id":"x","kind":"feature"}\n');
    expect(read(kb, `${PART}/views/3d/derived/body.step`)).toBe("STEP");
    expect(JSON.parse(read(kb, `${ASM}/views/drawing/drawings.json`))["drawing-kit"]).toMatchObject({ schemaVersion: 3, of: "assembly" });
    expect(JSON.parse(read(kb, `${LIB}/views/drawing/drawings.json`))["drawing-zt"]).toMatchObject({ schemaVersion: 3, of: "3d", notes: [] });
    // The old files, byte for byte, are the backup.
    expect(read(kb, `${V15_BACKUP}/${PART}/views/3d/drawings.json`)).toBe(old.part);
    expect(read(kb, `${V15_BACKUP}/${ASM}/views/assembly/drawings.json`)).toBe(old.asm);
    expect(read(kb, `${V15_BACKUP}/${LIB}/views/3d/drawings.json`)).toBe(old.lib);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 15, kbV15Steps: ["drawing-view", "drawing-home"], kbV14Steps: ["library-homes"] });
    expect(r.record && JSON.parse(read(kb, r.record))).toMatchObject({ migration: "kb-v15", from: 14, to: 15 });
    // The ownership file: one rule more, mode and prose as they were, backed up.
    const own = read(kb, "_kb/ownership.md");
    expect(own).toContain("\nmode: warn\n");
    expect(own).toContain('  - kinds: [drawing]\n    home: ["projects/**/views/drawing/**", "libraries/**/views/drawing/**"]\n');
    expect(own.endsWith("Ben's own notes: kept as they are.\n")).toBe(true);
    expect(read(kb, `${V15_BACKUP}/_kb/ownership.md`)).toBe(OWNERSHIP("warn"));
  });

  it("a second run, and a forgotten kbV15Steps, change nothing", () => {
    const kb = kbAt(14);
    migrateKbV15(kb, { now: NOW });
    const after = tree(kb);
    expect(migrateKbV15(kb, { now: "2026-12-13T00:00:00.000Z" }).already).toBe(true);
    expect(tree(kb)).toEqual(after);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    delete cfg.kbV15Steps;
    put(kb, "_kb/kb.json", JSON.stringify(cfg));
    const again = migrateKbV15(kb, { now: "2026-12-13T00:00:00.000Z" });
    expect(again.moved).toEqual([]);
    expect(again.rewritten).toEqual([]);
    const t = tree(kb);
    delete t["_kb/kb.json"];
    const a = { ...after };
    delete a["_kb/kb.json"];
    expect(t).toEqual(a);
  });

  it("dry run writes nothing", () => {
    const kb = kbAt(14);
    const before = tree(kb);
    const r = migrateKbV15(kb, { now: NOW, dryRun: true });
    expect(r.moved.length).toBeGreaterThan(0);
    expect(tree(kb)).toEqual(before);
  });

  it("a cell with anything in the way is left whole (never half-moved); the others move", () => {
    const kb = kbAt(14);
    // The part: an id already in views/drawing with different contents.
    put(kb, `${PART}/views/drawing/drawings.json`, map({ ...v2("drawing-cube-pyramid", PART), title: "Made after the upgrade" }));
    // The library cell: an export already at its new place.
    put(kb, `${LIB}/views/3d/derived/drawings/drawing-zt.svg`, "<svg old/>");
    put(kb, `${LIB}/views/drawing/derived/drawing-zt.svg`, "<svg new/>");
    const before = tree(kb);
    const r = migrateKbV15(kb, { now: NOW });
    expect(r.notes.join("\n")).toMatch(new RegExp(`${PART}: its drawings are left where they are \\(drawing drawing-cube-pyramid is in`));
    expect(r.notes.join("\n")).toMatch(new RegExp(`${LIB}: its drawings are left where they are \\(.*drawing-zt.svg is already there`));
    const after = tree(kb);
    for (const k of Object.keys(before).filter((k) => k.startsWith(PART) || k.startsWith(LIB))) expect(after[k], k).toBe(before[k]);
    expect(Object.keys(after).filter((k) => k.startsWith(`${V15_BACKUP}/${PART}`) || k.startsWith(`${V15_BACKUP}/${LIB}`))).toEqual([]);
    // The assembly moved.
    expect(has(kb, `${ASM}/views/drawing/drawings.json`)).toBe(true);
    expect(has(kb, `${ASM}/views/assembly/drawings.json`)).toBe(false);
  });

  it("batch 35 r1 (d2 review): two exports of one name, a symlinked folder on the way: the cell is left whole; kb check says what was left", () => {
    const kb = kbAt(14);
    // The part: the 3D and the assembly view each have an export named the same.
    put(kb, `${PART}/views/assembly/derived/drawings/drawing-cube-pyramid.pdf`, "%PDF-1.4 other");
    // The library cell: its 3D view's derived folder is a link to somewhere else.
    const elsewhere = mkdtempSync(join(tmpdir(), "kb-v15-elsewhere-"));
    dirs.push(elsewhere);
    put(elsewhere, "drawings/drawing-zt.svg", "<svg elsewhere/>");
    symlinkSync(elsewhere, join(kb, `${LIB}/views/3d/derived`));
    const before = tree(kb);
    const r = migrateKbV15(kb, { now: NOW });
    expect(r.notes.join("\n")).toMatch(new RegExp(`${PART}: its drawings are left where they are \\(two exports would both be`));
    expect(r.notes.join("\n")).toMatch(new RegExp(`${LIB}: its drawings are left where they are \\(.*is a symbolic link`));
    const after = tree(kb);
    for (const k of Object.keys(before).filter((k) => k.startsWith(PART) || k.startsWith(LIB))) expect(after[k], k).toBe(before[k]);
    expect(read(elsewhere, "drawings/drawing-zt.svg")).toBe("<svg elsewhere/>");
    // Every kb check says so (only once the base is at 15); the moved assembly isn't named.
    const f = drawingsLeftBehindFindings(kb);
    expect(f.map((x) => x.path).sort()).toEqual([LIB, PART].sort());
    expect(f[0]!.code).toBe("drawings-left-behind");
    expect(drawingsLeftBehindFindings(kbAt(14))).toEqual([]);
  });

  it("the same drawing already in views/drawing (same contents) merges; drawings of 3d and assembly in one cell share the file", () => {
    const kb = kbAt(14);
    const moved = { ...v2("drawing-cube-pyramid", PART), schemaVersion: 3, of: "3d", exported: { hash: "h", date: "2026-12-12", files: [`${PART}/views/drawing/derived/drawing-cube-pyramid.pdf`, "elsewhere/x.svg"] } };
    put(kb, `${PART}/views/drawing/drawings.json`, map(moved, { ...v2("drawing-new", PART), schemaVersion: 3, of: "3d" }));
    put(kb, `${PART}/views/assembly/drawings.json`, map(v2("drawing-pyramid-asm", PART, "assembly")));
    const r = migrateKbV15(kb, { now: NOW });
    expect(r.left).toEqual([]);
    const all = JSON.parse(read(kb, `${PART}/views/drawing/drawings.json`));
    expect(Object.keys(all).sort()).toEqual(["drawing-cube-pyramid", "drawing-new", "drawing-pyramid-asm"]);
    expect(all["drawing-pyramid-asm"].of).toBe("assembly");
  });

  it("a crash after any move or write is finished by the next run, to the same result", () => {
    const clean = kbAt(14);
    migrateKbV15(clean, { now: NOW });
    const want = tree(clean);
    for (let cut = 0; cut < 12; cut++) {
      const kb = kbAt(14);
      let threw = false;
      try {
        migrateKbV15(kb, { now: NOW, _crashAfter: cut });
      } catch (e) {
        threw = true;
        expect((e as Error).message).toMatch(/cut short/);
      }
      if (!threw) break; // fewer steps than `cut`: the whole migration ran
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(14);
      // Never a drawing nowhere: each one is in its old file, its backup or its new file.
      const r = migrateKbV15(kb, { now: NOW });
      expect(r.left, `cut ${cut}`).toEqual([]);
      expect(tree(kb), `cut ${cut}`).toEqual(want);
      expect(migrateKbV15(kb).already).toBe(true);
    }
  });

  it("leaves a linked drawings file, a knowledge base not yet at 14; a person's own drawing rule stays", () => {
    const kb = kbAt(14);
    const elsewhere = mkdtempSync(join(tmpdir(), "kb-v15-link-"));
    dirs.push(elsewhere);
    writeFileSync(join(elsewhere, "drawings.json"), map(v2("drawing-zt", LIB)));
    rmSync(join(kb, `${LIB}/views/3d/drawings.json`));
    symlinkSync(join(elsewhere, "drawings.json"), join(kb, `${LIB}/views/3d/drawings.json`));
    const mine = OWNERSHIP("block").replace("rules:\n", 'rules:\n  - kinds: [drawing]\n    home: ["projects/**"]\n    owner: Ben\n');
    put(kb, "_kb/ownership.md", mine);
    const r = migrateKbV15(kb, { now: NOW });
    expect(r.notes.join()).toMatch(/symbolic link/);
    expect(lstatSync(join(kb, `${LIB}/views/3d/drawings.json`)).isSymbolicLink()).toBe(true);
    expect(has(kb, `${LIB}/views/drawing`)).toBe(false);
    expect(read(kb, "_kb/ownership.md")).toBe(mine);

    const young = kbAt(13);
    const before = tree(young);
    expect(migrateKbV15(young).already).toBe(true);
    expect(tree(young)).toEqual(before);
  });
});

describe("in block mode after the migration: a drawing lives in its view", () => {
  const ben = { kind: "human" as const, id: "Ben" };
  it("written in views/drawing (project and library cells), refused in the 3D view; mode stays block", async () => {
    const kb = kbAt(14, "block");
    migrateKbV15(kb, { now: NOW });
    expect(read(kb, "_kb/ownership.md")).toContain("\nmode: block\n");
    for (const d of [PART, LIB]) {
      const ok = await writeNode(kb, { path: `${d}/views/drawing/sheet-2.md`, node: { id: `${d.split("/").pop()}-sheet-2`, kind: "drawing", title: "Sheet 2" } }, ben);
      expect(ok.written, `${d}: ${ok.message}`).toBe(true);
    }
    const no = await writeNode(kb, { path: `${PART}/views/3d/sheet-3.md`, node: { id: "sheet-3", kind: "drawing", title: "Sheet 3" } }, ben);
    expect(no.written).toBe(false);
    expect(no.message).toMatch(/lives in/);
  });
});
