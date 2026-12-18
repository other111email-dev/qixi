import { toKey } from "./os-path.ts";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newKbFilesV5 as newKbFiles } from "./test-old-kb.ts";
import { openKb } from "./index.ts";
import { migrateRootLayout } from "./root-layout.ts";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/**
 * A kbSchemaVersion 2 workspace shaped like Ben's on 2026-12-03 (Desktop/Zhinu Designs): units/ at the top, the
 * projects migration's backup at the top, kept ink and whiteboards at the top and in a Niulang item's folder, a
 * Zhinü design with its own whiteboards and chat, the knowledge base's chat/ folder.
 */
function v2(): string {
  const kb = mkdtempSync(join(tmpdir(), "qixi-root-layout-"));
  dirs.push(kb);
  const w = (rel: string, text: string) => { mkdirSync(dirname(join(kb, rel)), { recursive: true }); writeFileSync(join(kb, rel), text); };
  const starter = newKbFiles("Zhinu Designs");
  w("_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: 2, name: "Zhinu Designs" }));
  // The ownership rules as they were (units/ homes).
  w("_kb/ownership.md", starter["_kb/ownership.md"]!.replace(/production\/units\//g, "units/"));
  w("_kb/README.md", starter["_kb/README.md"]!);
  w("AGENTS.md", starter["AGENTS.md"]!);
  w("README.md", "# Zhinu Designs\n\nUnits are in units/, one folder per serial. The scope was at 10 units/div; the DAC's step is 1 units/LSB.\n");
  w("projects/README.md", starter["projects/README.md"]!);
  w(".qixi-before-projects/products/ecc83-pp/item.json", j({ id: "ecc83-pp" }));
  w("units/README.md", "---\nid: units-readme\nkind: readme\nserial_prefix: TEST-\n---\n# Units\n");
  w("units/TEST-001/record.md", "---\nid: unit-test-001\nkind: unit\nserial: TEST-001\nabout:\n  - design: projects/rc_filter/rc_filter\n---\n# TEST-001\n\nSee [the bring-up run](bringup/run-001.json) and [the notes](../../projects/rc_filter/rc_filter/knowledge/notes.md).\n");
  w("units/TEST-001/log.jsonl", `${JSON.stringify({ kind: "link", rel: "photo", to: "units/TEST-001/photo.jpg", at: "2026-11-30T00:00:00Z", by: "Ben" })}\n`);
  w("units/TEST-001/bringup/run-001.json", j({ id: "run-001", kind: "bringup-run", unit: "TEST-001" }));
  w("units/TEST-001/photo.jpg", "jpeg");
  // A knowledge node that names a unit's file; a path with units/ inside another path stays.
  w("projects/rc_filter/rc_filter/knowledge/notes.md", "---\nid: rc-notes\nkind: note\nlinks:\n  - {rel: about, to: unit-test-001, hint: ../../../../units/TEST-001/record.md}\n---\nBuilt as units/TEST-001/record.md; lab/units/x and projects/a/units/b stay. [The record](../../../../units/TEST-001/record.md), [a sibling](units/x.md).\n");
  w("projects/rc_filter/rc_filter/knowledge/units/x.md", "# A folder of the person's own called units, inside knowledge: not the unit records\n");
  w("projects/rc_filter/rc_filter/hardware/project.json", j({ format: "zhinu", name: "rc_filter", rootFile: "rc_filter.kicad_sch", sheets: {} }));
  // A design's own whiteboard (part of the saved design, D0142) and its chat: not moved by this migration.
  w("projects/rc_filter/rc_filter/hardware/whiteboards/Idea 1.json", j({ id: "wb-idea", name: "Idea 1", strokes: [], shapes: [] }));
  w("projects/rc_filter/rc_filter/hardware/chat/transcript.jsonl", '{"question":"see units/TEST-001"}\n');
  // A Niulang item with kept ink and a kept whiteboard in its folder (D0226).
  w("projects/demo-cube/demo-cube/item.json", j({ id: "demo-cube", kind: "cell", schemaVersion: 2, is: { cell: "demo-cube" }, title: "Demo cube", cellKind: "mechanical", children: [] }));
  w("projects/demo-cube/demo-cube/ink/view-demo-cube-1.json", j({ schemaVersion: 1, id: "ink-aaa", kind: "ink", space: "view:demo-cube@1", item: "demo-cube", marks: [] }));
  w("projects/demo-cube/demo-cube/whiteboards/Whiteboard 1.json", j({ schemaVersion: 1, id: "wb-cube", kind: "whiteboard", name: "Whiteboard 1", item: "demo-cube", strokes: [], shapes: [] }));
  // Something of the person's in an item's whiteboards/ folder that isn't a kept board: left alone.
  w("projects/demo-cube/demo-cube/whiteboards/sketch.json", j({ mine: true }));
  // The knowledge base's own: ink and whiteboards at the top, and the chat folder.
  w("ink/scratch-b89c-35c3a7.json", j({ schemaVersion: 1, id: "ink-35c3a7", kind: "ink", space: "scratch:b89c", marks: [] }));
  w("whiteboards/Whiteboard 1.json", j({ schemaVersion: 1, id: "wb-top", kind: "whiteboard", name: "Whiteboard 1", strokes: [], shapes: [] }));
  w("chat/index.json", j({ schemaVersion: 2, chats: [] }));
  w("chat/chats/2026-12-03T03-15-37-878-quf9.jsonl", '{"question":"units/TEST-001?"}\n');
  w("technologies/README.md", "# Technologies\n");
  return kb;
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(dir, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (r === "_kb/index") continue;
      const st = lstatSync(join(dir, r));
      if (st.isSymbolicLink()) out[r] = "<link>";
      else if (st.isDirectory()) walk(r);
      else out[r] = readFileSync(join(dir, r), "utf8");
    }
  };
  walk("");
  return out;
}

describe("migrateRootLayout (D0459, D0460)", () => {
  it("moves units/ to production/units/, backups under _kb/backups/, kept ink and whiteboards into chat/; sets kbSchemaVersion 3", () => {
    const kb = v2();
    const before = snapshot(kb);
    const r = migrateRootLayout(kb, { now: "2026-12-04T06:00:00.000Z", by: "test" });
    expect(r).toMatchObject({ already: false, from: 2, to: 3 });
    expect(r.moved).toEqual([
      { from: ".qixi-before-projects", to: "_kb/backups/qixi-before-projects" },
      { from: "units/README.md", to: "production/units/README.md" },
      { from: "units/TEST-001", to: "production/units/TEST-001" },
      { from: "ink/scratch-b89c-35c3a7.json", to: "chat/ink/scratch-b89c-35c3a7.json" },
      { from: "whiteboards/Whiteboard 1.json", to: "chat/whiteboards/Whiteboard 1.json" },
      { from: "projects/demo-cube/demo-cube/ink/view-demo-cube-1.json", to: "chat/ink/view-demo-cube-1.json" },
      { from: "projects/demo-cube/demo-cube/whiteboards/Whiteboard 1.json", to: "chat/whiteboards/Whiteboard 1 (2).json", renamed: "taken" },
    ]);
    const after = snapshot(kb);
    // Every file is still there, at its new place, with the same bytes unless it named units/.
    for (const m of r.moved) {
      for (const [p, text] of Object.entries(before)) {
        if (p !== m.from && !p.startsWith(`${m.from}/`)) continue;
        const to = `${m.to}${p.slice(m.from.length)}`;
        expect(after[to], to).toBeDefined();
        if (!r.rewritten.includes(to)) expect(after[to]).toBe(text);
      }
    }
    for (const gone of ["units", "ink", "whiteboards", ".qixi-before-projects", "projects/demo-cube/demo-cube/ink"]) expect(existsSync(join(kb, gone)), gone).toBe(false);
    // Not moved: a design's own whiteboard and chat, a person's file, the chats.
    expect(after["projects/rc_filter/rc_filter/hardware/whiteboards/Idea 1.json"]).toBe(before["projects/rc_filter/rc_filter/hardware/whiteboards/Idea 1.json"]);
    expect(after["projects/demo-cube/demo-cube/whiteboards/sketch.json"]).toBe(before["projects/demo-cube/demo-cube/whiteboards/sketch.json"]);
    // Text that named units/… follows; chats and history are left as written; units/ inside another path stays.
    // Prose that says "units/" without naming a unit that moved is left alone (C3).
    expect(after["README.md"]).toBe(before["README.md"]);
    expect(r.rewritten).toEqual(["_kb/ownership.md", "production/units/TEST-001/log.jsonl", "production/units/TEST-001/record.md", "projects/rc_filter/rc_filter/knowledge/notes.md"]);
    // Relative links: inside the moved folder they stay; out of it they get one more ../; into it, the new path.
    expect(after["production/units/TEST-001/record.md"]).toContain("[the bring-up run](bringup/run-001.json) and [the notes](../../../projects/rc_filter/rc_filter/knowledge/notes.md)");
    expect(after["projects/rc_filter/rc_filter/knowledge/notes.md"]).toContain("hint: ../../../../production/units/TEST-001/record.md}");
    expect(after["projects/rc_filter/rc_filter/knowledge/notes.md"]).toContain("[The record](../../../../production/units/TEST-001/record.md), [a sibling](units/x.md).");
    expect(after["production/units/TEST-001/log.jsonl"]).toContain('"to":"production/units/TEST-001/photo.jpg"');
    expect(after["projects/rc_filter/rc_filter/knowledge/notes.md"]).toContain("Built as production/units/TEST-001/record.md; lab/units/x and projects/a/units/b stay.");
    expect(after["_kb/ownership.md"]).toContain('home: ["production/units/*/record.md"]');
    expect(after["_kb/ownership.md"]).not.toMatch(/"units\//);
    expect(after["chat/chats/2026-12-03T03-15-37-878-quf9.jsonl"]).toBe(before["chat/chats/2026-12-03T03-15-37-878-quf9.jsonl"]);
    expect(after["projects/rc_filter/rc_filter/hardware/chat/transcript.jsonl"]).toBe(before["projects/rc_filter/rc_filter/hardware/chat/transcript.jsonl"]);
    // The kept item board still names its item (what its lists filter on).
    expect(JSON.parse(after["chat/whiteboards/Whiteboard 1 (2).json"]!)).toMatchObject({ id: "wb-cube", item: "demo-cube" });
    // READMEs for the new folders; the version; the record.
    expect(r.made).toEqual(["libraries/README.md", "production/README.md", "chat/README.md"]);
    expect(JSON.parse(after["_kb/kb.json"]!)).toEqual({ format: "zhinu-kb", kbSchemaVersion: 3, name: "Zhinu Designs" });
    expect(JSON.parse(after[r.record!]!)).toMatchObject({ migration: "root-layout", decisions: ["D0459", "D0460"], from: 2, to: 3, by: "test" });
  });

  it("is idempotent: a second run changes nothing; files older code writes to an old place later are moved the same way", () => {
    const kb = v2();
    migrateRootLayout(kb, { now: "2026-12-04T06:00:00.000Z" });
    const once = snapshot(kb);
    expect(migrateRootLayout(kb, { now: "2026-12-04T07:00:00.000Z" })).toMatchObject({ already: true, moved: [] });
    expect(snapshot(kb)).toEqual(once);
    mkdirSync(join(kb, "units/LATE-1"), { recursive: true });
    writeFileSync(join(kb, "units/LATE-1/record.md"), "---\nid: unit-late-1\nkind: unit\n---\n");
    const r = migrateRootLayout(kb, { now: "2026-12-04T08:00:00.000Z" });
    expect(r.moved).toEqual([{ from: "units/LATE-1", to: "production/units/LATE-1" }]);
    expect(existsSync(join(kb, "production/units/LATE-1/record.md"))).toBe(true);
    expect(existsSync(join(kb, "production/units/TEST-001/record.md"))).toBe(true);
  });

  it("a dry run writes nothing; a folder that isn't a knowledge base, or is still at v1, is left alone", () => {
    const kb = v2();
    const before = snapshot(kb);
    const r = migrateRootLayout(kb, { dryRun: true });
    expect(r.already).toBe(false);
    expect(r.moved.length).toBe(7);
    expect(snapshot(kb)).toEqual(before);
    const plain = mkdtempSync(join(tmpdir(), "qixi-not-kb-"));
    dirs.push(plain);
    mkdirSync(join(plain, "units/X"), { recursive: true });
    expect(migrateRootLayout(plain).already).toBe(true);
    expect(existsSync(join(plain, "units/X"))).toBe(true);
    writeFileSync(join(kb, "_kb/kb.json"), j({ format: "zhinu-kb", kbSchemaVersion: 1 }));
    expect(migrateRootLayout(kb).already).toBe(true);
  });

  it("a backup or board whose name is taken gets (2); a unit keeps its serial: merged file by file, a taken file stays (C1)", () => {
    const kb = v2();
    mkdirSync(join(kb, "_kb/backups/qixi-before-projects"), { recursive: true });
    writeFileSync(join(kb, "_kb/backups/qixi-before-projects/keep.txt"), "older");
    // Older code (an old desktop build) already wrote TEST-001's record and a README at the new place.
    mkdirSync(join(kb, "production/units/TEST-001"), { recursive: true });
    writeFileSync(join(kb, "production/units/TEST-001/record.md"), "newer code wrote this");
    writeFileSync(join(kb, "production/units/README.md"), "# Units (new)\n");
    const r = migrateRootLayout(kb);
    expect(r.moved.filter((m) => m.renamed).map((m) => m.to)).toEqual(["_kb/backups/qixi-before-projects (2)", "chat/whiteboards/Whiteboard 1 (2).json"]);
    expect(r.moved.filter((m) => m.from.startsWith("units/"))).toEqual([
      { from: "units/TEST-001/bringup", to: "production/units/TEST-001/bringup" },
      { from: "units/TEST-001/log.jsonl", to: "production/units/TEST-001/log.jsonl" },
      { from: "units/TEST-001/photo.jpg", to: "production/units/TEST-001/photo.jpg" },
    ]);
    expect(r.clashes).toEqual(["units/README.md", "units/TEST-001/record.md"]);
    expect(readdirSync(join(kb, "production/units"))).toEqual(["README.md", "TEST-001"]);
    expect(readFileSync(join(kb, "_kb/backups/qixi-before-projects/keep.txt"), "utf8")).toBe("older");
    expect(readFileSync(join(kb, "production/units/TEST-001/record.md"), "utf8")).toBe("newer code wrote this");
    expect(readFileSync(join(kb, "production/units/TEST-001/bringup/run-001.json"), "utf8")).toContain("run-001");
    // The clashing files stay where they were, untouched (nothing deleted); everything else left units/.
    expect(readdirSync(join(kb, "units"), { recursive: true }).map((x) => toKey(String(x))).sort()).toEqual(["README.md", "TEST-001", "TEST-001/record.md"]);
    expect(readFileSync(join(kb, "units/README.md"), "utf8")).toContain("serial_prefix: TEST-");
    expect(JSON.parse(readFileSync(join(kb, r.record!), "utf8")).clashes).toEqual(r.clashes);
    // Again: nothing more moves; the clashes are still reported.
    expect(migrateRootLayout(kb)).toMatchObject({ already: true, moved: [], clashes: ["units/README.md", "units/TEST-001/record.md"] });
  });

  it("a run cut short is finished by the next: the plan is written down before anything moves (C2)", () => {
    const whole = v2();
    migrateRootLayout(whole, { now: "2026-12-04T06:00:00.000Z", by: "test" });
    const finished = snapshot(whole);
    // Cut short after each step in turn (moves, then text writes): the next run finishes it, the same as one that wasn't.
    for (const at of [0, 1, 3, 7, 8, 10, 11]) {
      const kb = v2();
      expect(() => migrateRootLayout(kb, { now: "2026-12-04T06:00:00.000Z", by: "test", _crashAfter: at })).toThrow(/cut short/);
      expect(existsSync(join(kb, "_kb/migrations/.root-layout-pending.json")), `after ${at}`).toBe(true);
      expect(JSON.parse(readFileSync(join(kb, "_kb/kb.json"), "utf8")).kbSchemaVersion).toBe(2);
      const r = migrateRootLayout(kb, { now: "2026-12-04T09:00:00.000Z" });
      expect(r, `after ${at}`).toMatchObject({ resumed: true, from: 2, to: 3, clashes: [] });
      expect(existsSync(join(kb, "_kb/migrations/.root-layout-pending.json"))).toBe(false);
      expect(snapshot(kb), `after ${at}`).toEqual(finished);
      expect(migrateRootLayout(kb)).toMatchObject({ already: true });
    }
    // A file changed between the cut and the next run isn't overwritten: it is reported.
    const kb = v2();
    expect(() => migrateRootLayout(kb, { now: "2026-12-04T06:00:00.000Z", _crashAfter: 7 })).toThrow(/cut short/);
    writeFileSync(join(kb, "projects/rc_filter/rc_filter/knowledge/notes.md"), "Ben edited this\n");
    const r = migrateRootLayout(kb);
    expect(r.clashes).toEqual(["projects/rc_filter/rc_filter/knowledge/notes.md (changed since the plan; not rewritten)"]);
    expect(readFileSync(join(kb, "projects/rc_filter/rc_filter/knowledge/notes.md"), "utf8")).toBe("Ben edited this\n");
  });

  it("never follows a symbolic link out of the knowledge base (C4)", () => {
    const kb = v2();
    const outside = mkdtempSync(join(tmpdir(), "qixi-outside-"));
    dirs.push(outside);
    writeFileSync(join(outside, "notes.md"), "Built as units/TEST-001/record.md\n");
    mkdirSync(join(outside, "item/whiteboards"), { recursive: true });
    writeFileSync(join(outside, "item/whiteboards/Board.json"), j({ schemaVersion: 1, id: "wb-out", kind: "whiteboard", name: "Board", strokes: [], shapes: [] }));
    // A linked folder of notes, a linked project (its item's board is outside), a linked board file.
    symlinkSync(outside, join(kb, "projects/rc_filter/rc_filter/knowledge/linked"));
    symlinkSync(outside, join(kb, "projects/linked"));
    symlinkSync(join(outside, "item/whiteboards/Board.json"), join(kb, "whiteboards/Linked.json"));
    // A link loop: walking it would never end.
    symlinkSync(kb, join(kb, "projects/rc_filter/rc_filter/knowledge/loop"));
    const r = migrateRootLayout(kb);
    expect(r.rewritten.some((p) => p.includes("linked") || p.includes("loop"))).toBe(false);
    expect(readFileSync(join(outside, "notes.md"), "utf8")).toBe("Built as units/TEST-001/record.md\n");
    expect(r.moved.map((m) => m.from).filter((f) => /Linked|linked/.test(f))).toEqual([]);
    expect(existsSync(join(outside, "item/whiteboards/Board.json"))).toBe(true);
    expect(lstatSync(join(kb, "whiteboards/Linked.json")).isSymbolicLink()).toBe(true);
    unlinkSync(join(kb, "projects/rc_filter/rc_filter/knowledge/loop"));
  });

  it("the migrated knowledge base checks clean: no errors, no ownership findings, backups not indexed", async () => {
    const kb = v2();
    migrateRootLayout(kb);
    const o = await openKb(kb);
    expect(o.kb?.kbSchemaVersion).toBe(3);
    expect(o.index.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(o.index.findings.filter((f) => /ownership|home/.test(f.code))).toEqual([]);
    expect(Object.values(o.index.nodes).some((n) => n.path.startsWith("_kb/backups/"))).toBe(false);
  });
});
