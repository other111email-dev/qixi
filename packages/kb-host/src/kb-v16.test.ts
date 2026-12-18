/**
 * Batch 35 v1's migration (kbSchemaVersion 15 → 16; Niulang 0234) on made-up knowledge bases: each library cell's
 * stored STEP (one with a source record, no generator) moves from the library's `models/` into
 * `<cell>/views/3d/imported/<cell>.step` with `model3d.json` and `model3d-source.json` following and their old texts
 * backed up; an unused STEP goes to the Qixi trash; Niulang's previews and saved 3D stay; `models/` goes when empty;
 * a second run, a dry run and a crash at any point are safe; an earlier backup is never overwritten; the 3D view's
 * ownership rule (Niulang's, as kbSchemaVersion 6 rewrote it) already gives `views/3d/imported/` its home.
 */
import { relKey } from "./os-path.ts";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { matchesHome, newKbFiles, OWNERSHIP_PATH, parseOwnership, rewriteOwnershipV6, rulesFor } from "@zhinu/kb";
import { afterEach, describe, expect, it } from "vitest";
import { migrateKbV16, V16_BACKUP } from "./kb-v16.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const step = (name: string) => `ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('${name}'),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n`;

const LIB = "libraries/parts";
/** Made-up parts like Ben's three (GL55-GL56, TPS-24-360W, ZHO-0420S-05A4.5): a bought part's STEP each. */
const PARTS = ["GL55-GL56", "TPS-24-360W", "ZHO-0420S-05A4.5"] as const;
const fileOf = (p: string) => `models/${p}-${sha(step(p)).slice(0, 12)}.step`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function kbAt(version: number): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v16-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version, name: "T", kbV15Steps: ["drawing-view", "drawing-home"] }));
  put(kb, `${LIB}/README.md`, "---\nformat: zhinu-library\nschemaVersion: 9\nid: parts\nkind: library\nname: parts\ntitle: Parts\n---\n");
  for (const p of PARTS) {
    put(kb, `${LIB}/${p}/README.md`, `---\nid: parts-${p.toLowerCase()}\nkind: cell\nname: ${p}\n---\n`);
    put(kb, `${LIB}/${p}/views/3d/model3d.json`, `${JSON.stringify({ stored: { file: fileOf(p), hash: sha(step(p)).slice(0, 16) } }, null, 2)}\n`);
    put(kb, `${LIB}/${p}/views/3d/model3d-source.json`, `${JSON.stringify({ name: `${p}.step`, file: `${LIB}/${fileOf(p)}`, sha256: sha(step(p)), source: { kind: "maker" } }, null, 2)}\n`);
    put(kb, `${LIB}/${fileOf(p)}`, step(p));
  }
  // An unused STEP (no cell names it).
  put(kb, `${LIB}/models/old-GL55-0123456789ab.step`, step("old"));
  return kb;
}

/** Every file under the knowledge base (relative), with its text, `_kb/local/migrations/` left out. */
function tree(kb: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) out[relKey(kb, p)] = "<link>";
      else if (st.isDirectory()) walk(p);
      else out[relKey(kb, p)] = readFileSync(p, "utf8");
    }
  };
  walk(kb);
  for (const k of Object.keys(out)) if (k.startsWith("_kb/local/migrations/")) delete out[k];
  return out;
}
/** The trash entries' folders. */
const trashIds = (kb: string) => (has(kb, "_kb/local/trash") ? readdirSync(join(kb, "_kb/local/trash")).sort() : []);

const NOW = "2026-12-13T03:00:00.000Z";

describe("migrateKbV16 (Niulang 0234)", () => {
  it("moves each library cell's STEP into its views/3d/imported/, the records follow, old texts backed up, the unused one to the trash, models/ gone", () => {
    const kb = kbAt(15);
    const before = tree(kb);
    const r = migrateKbV16(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(r.left).toEqual([]);
    for (const p of PARTS) {
      const to = `${LIB}/${p}/views/3d/imported/${p}.step`;
      expect(read(kb, to)).toBe(step(p));
      expect(JSON.parse(read(kb, `${LIB}/${p}/views/3d/model3d.json`))).toEqual({ stored: { file: `${p}/views/3d/imported/${p}.step`, hash: sha(step(p)).slice(0, 16) } });
      expect(JSON.parse(read(kb, `${LIB}/${p}/views/3d/model3d-source.json`))).toMatchObject({ file: to, sha256: sha(step(p)) });
      // The old texts, byte for byte, are the backup.
      expect(read(kb, `${V16_BACKUP}/${LIB}/${p}/views/3d/model3d.json`)).toBe(before[`${LIB}/${p}/views/3d/model3d.json`]);
      expect(read(kb, `${V16_BACKUP}/${LIB}/${p}/views/3d/model3d-source.json`)).toBe(before[`${LIB}/${p}/views/3d/model3d-source.json`]);
    }
    expect(has(kb, `${LIB}/models`)).toBe(false);
    // The unused one is in the Qixi trash (zhinu-trash/1), restorable.
    const ids = trashIds(kb);
    expect(ids).toHaveLength(1);
    const entry = JSON.parse(read(kb, `_kb/local/trash/${ids[0]}/entry.json`));
    expect(entry).toMatchObject({ format: "zhinu-trash/1", id: ids[0], paths: [`${LIB}/models/old-GL55-0123456789ab.step`], at: NOW, derived: false, bytes: step("old").length });
    expect(read(kb, `_kb/local/trash/${ids[0]}/files/${LIB}/models/old-GL55-0123456789ab.step`)).toBe(step("old"));
    // No file lost: every STEP's bytes are somewhere.
    const after = Object.values(tree(kb));
    for (const p of [...PARTS, "old"]) expect(after.filter((t) => t === step(p))).toHaveLength(1);
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 16, kbV16Steps: ["library-step"], kbV15Steps: ["drawing-view", "drawing-home"] });
    expect(r.record && JSON.parse(read(kb, r.record))).toMatchObject({ migration: "kb-v16", from: 15, to: 16 });
  });

  it("a second run, and a forgotten kbV16Steps, change nothing", () => {
    const kb = kbAt(15);
    migrateKbV16(kb, { now: NOW });
    const after = tree(kb);
    expect(migrateKbV16(kb, { now: "2026-12-13T04:00:00.000Z" }).already).toBe(true);
    expect(tree(kb)).toEqual(after);
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    cfg.kbSchemaVersion = 15;
    delete cfg.kbV16Steps;
    put(kb, "_kb/kb.json", JSON.stringify(cfg));
    const again = migrateKbV16(kb, { now: "2026-12-13T04:00:00.000Z" });
    expect(again.moved).toEqual([]);
    expect(again.rewritten).toEqual([]);
    const t = tree(kb);
    delete t["_kb/kb.json"];
    const a = { ...after };
    delete a["_kb/kb.json"];
    expect(t).toEqual(a);
  });

  it("a re-run never overwrites an earlier backup: this run's goes to its own folder", () => {
    const kb = kbAt(15);
    put(kb, `${V16_BACKUP}/${LIB}/GL55-GL56/views/3d/model3d.json`, "an earlier run's backup\n");
    const r = migrateKbV16(kb, { now: NOW });
    expect(r.left).toEqual([]);
    expect(read(kb, `${V16_BACKUP}/${LIB}/GL55-GL56/views/3d/model3d.json`)).toBe("an earlier run's backup\n");
    expect(has(kb, `${V16_BACKUP}-2026-12-13T03-00-00-000Z/${LIB}/GL55-GL56/views/3d/model3d.json`)).toBe(true);
    expect(has(kb, `${LIB}/GL55-GL56/views/3d/imported/GL55-GL56.step`)).toBe(true);
  });

  it("dry run writes nothing; a knowledge base before 15 or made at 16 is left alone", () => {
    const kb = kbAt(15);
    const before = tree(kb);
    const r = migrateKbV16(kb, { now: NOW, dryRun: true });
    expect(r.moved.length).toBe(4);
    expect(tree(kb)).toEqual(before);
    const old = kbAt(14);
    const b14 = tree(old);
    expect(migrateKbV16(old, { now: NOW }).already).toBe(true);
    expect(tree(old)).toEqual(b14);
    const fresh = kbAt(16);
    const b16 = tree(fresh);
    expect(migrateKbV16(fresh, { now: NOW }).already).toBe(true);
    expect(tree(fresh)).toEqual(b16);
  });

  it("leaves Niulang's previews and saved 3D, a STEP two cells name, a cell whose target is taken, and links; models/ stays then", () => {
    const kb = kbAt(15);
    // A feature-tree cell's preview (a generator): Niulang's, stays.
    put(kb, `${LIB}/Bracket/README.md`, "---\nid: parts-bracket\nkind: cell\nname: Bracket\n---\n");
    put(kb, `${LIB}/Bracket/views/3d/model3d.json`, JSON.stringify({ generator: { id: "niulang.feature-tree", version: 1 }, stored: { file: "models/Bracket-r1.step" } }));
    put(kb, `${LIB}/models/Bracket-r1.step`, step("bracket"));
    // A cell's 3D saved from Niulang (no source record): derived from its own 3D view, stays.
    put(kb, `${LIB}/ZT-01/README.md`, "---\nid: parts-zt-01\nkind: cell\nname: ZT-01\n---\n");
    put(kb, `${LIB}/ZT-01/views/3d/model3d.json`, JSON.stringify({ stored: { file: "models/ZT-01-3d-abcdef01.step" } }));
    put(kb, `${LIB}/models/ZT-01-3d-abcdef01.step`, step("zt"));
    // TPS's target is already there (made after an upgrade, before this ran): TPS left whole.
    put(kb, `${LIB}/TPS-24-360W/views/3d/imported/TPS-24-360W.step`, step("newer"));
    // A link in models/: never read or moved.
    symlinkSync("/etc/hostname", join(kb, `${LIB}/models/link.step`));
    const before = tree(kb);
    const r = migrateKbV16(kb, { now: NOW });
    const notes = r.notes.join("\n");
    expect(notes).toMatch(/Bracket-r1.step: Bracket's generator's preview/);
    expect(notes).toMatch(/ZT-01-3d-abcdef01.step: ZT-01's 3D saved from Niulang/);
    expect(notes).toMatch(/TPS-24-360W-[0-9a-f]{12}\.step: left where it is \(.*TPS-24-360W\.step is already there\)/);
    expect(notes).toMatch(/link.step is a symbolic link/);
    const after = tree(kb);
    for (const k of Object.keys(before).filter((k) => k.includes("Bracket") || k.includes("ZT-01") || k.includes("TPS-24-360W") || k.endsWith("link.step"))) expect(after[k], k).toBe(before[k]);
    expect(has(kb, `${LIB}/models`)).toBe(true);
    // The other two moved.
    expect(has(kb, `${LIB}/GL55-GL56/views/3d/imported/GL55-GL56.step`)).toBe(true);
    expect(has(kb, `${LIB}/ZHO-0420S-05A4.5/views/3d/imported/ZHO-0420S-05A4.5.step`)).toBe(true);
  });

  it("a STEP named by two cells stays where it is", () => {
    const kb = kbAt(15);
    put(kb, `${LIB}/GL55-copy/README.md`, "---\nid: parts-gl55-copy\nkind: cell\nname: GL55-copy\n---\n");
    put(kb, `${LIB}/GL55-copy/views/3d/model3d.json`, read(kb, `${LIB}/GL55-GL56/views/3d/model3d.json`));
    put(kb, `${LIB}/GL55-copy/views/3d/model3d-source.json`, read(kb, `${LIB}/GL55-GL56/views/3d/model3d-source.json`));
    const r = migrateKbV16(kb, { now: NOW });
    expect(r.notes.join("\n")).toMatch(/is the 3D model of GL55-GL56 and GL55-copy; left where it is/);
    expect(has(kb, `${LIB}/${fileOf("GL55-GL56")}`)).toBe(true);
    expect(has(kb, `${LIB}/GL55-GL56/views/3d/imported`)).toBe(false);
  });

  it("a cell's 3D saved from Niulang after an import: neither the saved 3D nor the import is moved or trashed (review E #1)", () => {
    const kb = kbAt(15);
    // libraryCellOwn3d writes model3d.json only: the source record still names the import.
    put(kb, `${LIB}/GL55-GL56/views/3d/model3d.json`, JSON.stringify({ stored: { file: "models/GL55-GL56-3d-0a1b2c3d.step", hash: "0a1b2c3d4e5f6071" } }));
    put(kb, `${LIB}/models/GL55-GL56-3d-0a1b2c3d.step`, step("saved from niulang"));
    const before = tree(kb);
    const r = migrateKbV16(kb, { now: NOW });
    const notes = r.notes.join("\n");
    expect(notes).toMatch(/GL55-GL56-3d-0a1b2c3d\.step: left where it is \(GL55-GL56's 3D saved from Niulang after an import/);
    expect(notes).toMatch(new RegExp(`${fileOf("GL55-GL56").replace(/[.]/g, "\\.")}: the imported STEP GL55-GL56's model3d-source.json names`));
    const after = tree(kb);
    for (const k of Object.keys(before).filter((k) => k.includes("GL55-GL56"))) expect(after[k], k).toBe(before[k]);
    expect(has(kb, `${LIB}/GL55-GL56/views/3d/imported`)).toBe(false);
    // Only the unused one went to the trash.
    const trashed = trashIds(kb).flatMap((id) => JSON.parse(read(kb, `_kb/local/trash/${id}/entry.json`)).paths as string[]);
    expect(trashed).toEqual([`${LIB}/models/old-GL55-0123456789ab.step`]);
    expect(has(kb, `${LIB}/models`)).toBe(true);
  });

  it("Niulang's older previews and saved 3Ds of a known cell stay; a file no cell could have made goes to the trash (review E #2)", () => {
    const kb = kbAt(15);
    put(kb, `${LIB}/Bracket/README.md`, "---\nid: parts-bracket\nkind: cell\nname: Bracket\n---\n");
    put(kb, `${LIB}/Bracket/views/3d/model3d.json`, JSON.stringify({ generator: { id: "niulang.feature-tree", version: 1 }, stored: { file: "models/Bracket-r3.step" } }));
    put(kb, `${LIB}/models/Bracket-r3.step`, step("bracket r3"));
    put(kb, `${LIB}/models/Bracket-r1.step`, step("bracket r1"));
    put(kb, `${LIB}/models/Bracket-0f1e2d3c-r2.step`, step("bracket r2, a name with characters replaced"));
    put(kb, `${LIB}/models/TPS-24-360W-3d-99887766.step`, step("an older saved 3D"));
    put(kb, `${LIB}/models/Nobody-r1.step`, step("no such cell"));
    const r = migrateKbV16(kb, { now: NOW });
    const notes = r.notes.join("\n");
    expect(notes).toMatch(/Bracket-r1\.step: an earlier preview of Bracket/);
    expect(notes).toMatch(/Bracket-0f1e2d3c-r2\.step: an earlier preview of Bracket/);
    expect(notes).toMatch(/TPS-24-360W-3d-99887766\.step: an earlier saved 3D of TPS-24-360W/);
    for (const n of ["Bracket-r1", "Bracket-0f1e2d3c-r2", "Bracket-r3", "TPS-24-360W-3d-99887766"]) expect(has(kb, `${LIB}/models/${n}.step`), n).toBe(true);
    const trashed = trashIds(kb).flatMap((id) => JSON.parse(read(kb, `_kb/local/trash/${id}/entry.json`)).paths as string[]).sort();
    expect(trashed).toEqual([`${LIB}/models/Nobody-r1.step`, `${LIB}/models/old-GL55-0123456789ab.step`]);
    // The three imports still moved.
    for (const p of PARTS) expect(has(kb, `${LIB}/${p}/views/3d/imported/${p}.step`), p).toBe(true);
  });

  it("a cell whose views/, views/3d/ or views/3d/imported/ is a symbolic link is left whole, and nothing is trashed then (review E #4)", () => {
    for (const f of ["views", "views/3d", "views/3d/imported"]) {
      const kb = kbAt(15);
      const elsewhere = mkdtempSync(join(tmpdir(), "kb-v16-elsewhere-"));
      dirs.push(elsewhere);
      const cell = `${LIB}/GL55-GL56`;
      // The cell's real files go to the other place, and the link points there.
      mkdirSync(join(elsewhere, "views/3d"), { recursive: true });
      if (f !== "views/3d/imported") {
        put(elsewhere, "views/3d/model3d.json", read(kb, `${cell}/views/3d/model3d.json`));
        put(elsewhere, "views/3d/model3d-source.json", read(kb, `${cell}/views/3d/model3d-source.json`));
        rmSync(join(kb, `${cell}/${f}`), { recursive: true });
      }
      symlinkSync(join(elsewhere, f), join(kb, `${cell}/${f}`));
      const other = tree(elsewhere);
      const r = migrateKbV16(kb, { now: NOW });
      expect(r.notes.join("\n"), f).toMatch(new RegExp(`GL55-GL56: left whole \\(${cell}/${f} is a symbolic link\\)`));
      expect(tree(elsewhere), f).toEqual(other);
      expect(has(kb, `${LIB}/${fileOf("GL55-GL56")}`), f).toBe(true);
      // The unused file stays too: the unread cell may name it.
      expect(has(kb, `${LIB}/models/old-GL55-0123456789ab.step`), f).toBe(true);
      expect(trashIds(kb), f).toEqual([]);
      expect(has(kb, `${LIB}/TPS-24-360W/views/3d/imported/TPS-24-360W.step`), f).toBe(true);
    }
  });

  it("a crash after any move or write is finished by the next run, to the same result", () => {
    const clean = kbAt(15);
    migrateKbV16(clean, { now: NOW });
    const want = tree(clean);
    for (let cut = 0; cut < 30; cut++) {
      const kb = kbAt(15);
      let threw = false;
      try {
        migrateKbV16(kb, { now: NOW, _crashAfter: cut });
      } catch (e) {
        threw = true;
        expect((e as Error).message).toMatch(/cut short/);
      }
      if (!threw) break; // fewer steps than `cut`: the whole migration ran
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(15);
      const r = migrateKbV16(kb, { now: NOW });
      expect(r.left, `cut ${cut}`).toEqual([]);
      expect(tree(kb), `cut ${cut}`).toEqual(want);
      expect(migrateKbV16(kb).already).toBe(true);
    }
  });
});

describe("the ownership home of a library cell's STEP (Niulang 0234, Q0027's rules)", () => {
  it("the 3D view's rule (Niulang's, as v6 rewrote it, Ben's base has it) covers libraries/**/views/3d/imported/**, so nothing is added", () => {
    const old = "---\nid: kb-ownership\nkind: ownership\nmode: warn\nrules:\n  - kinds: [mechanical-body, named-ref, assembly]\n    home: [\"projects/**/mechanical/**\"]\n    owner: mechanical engineering\n---\n";
    const rules = rulesFor(parseOwnership(rewriteOwnershipV6(old)).ownership, "mechanical-body");
    expect(rules.some((r) => matchesHome("libraries/parts/GL55-GL56/views/3d/imported/GL55-GL56.step", r))).toBe(true);
    expect(rules.some((r) => matchesHome("libraries/parts/models/GL55-GL56-89b24798992c.step", r))).toBe(false);
  });

  it("the shipped default names no home for Niulang's kinds (they are free there), so a new knowledge base has nothing to add either", () => {
    const own = parseOwnership(newKbFiles("T")[OWNERSHIP_PATH]!).ownership;
    expect(rulesFor(own, "mechanical-body")).toEqual([]);
  });
});
