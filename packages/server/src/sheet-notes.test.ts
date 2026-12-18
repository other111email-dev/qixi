/**
 * kbSchemaVersion 13 (Qixi Q0026, batch 33 m3): a cell's sheet text becomes `note` knowledge nodes shown on its page,
 * with backups, crash-safe, once; the schematic PDF carries only the notes picked for it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Engine, loadProject, notePickOf, type Project, readKnowledgeFile, saveProject, shownNotes } from "@zhinu/core";
import { migrateKbV13, openKb, V13_BACKUP } from "@zhinu/kb-host";
import { PWR_FLAG } from "@zhinu/kicad-io";
import { afterEach, describe, expect, it } from "vitest";
import { schematicPdfs } from "./schematic-pdf.ts";
import { placeOf, readProjectDir } from "./workspace.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");

const TEXT = `(text "DNP on the 5 V build" (exclude_from_sim no) (at 50.8 30.48 0) (effects (font (size 1.27 1.27)) (justify left bottom)) (uuid "11111111-2222-4333-8444-555555555555"))`;

/** A KiCad-imported page as v29 saved it: its text in schematic.jsonl and the KiCad copy's pass-through. */
function page(): Project {
  return {
    schemaVersion: 30, name: "amp", rootFile: "amp.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "amp.kicad_sch": {
      file: "amp.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, paper: { x: 297, y: 210 },
      notes: [
        { kind: "text", at: { x: 50.8, y: 30.48 }, text: "DNP on the 5 V build", style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } },
        { kind: "text", at: { x: 20, y: 100 }, text: "电源 5 V", style: { size: 1.27, angle: 0, h: "left", v: "bottom", hidden: false, bold: false, italic: false } },
      ],
      kicad: { head: [], libSymbols: {}, items: {}, passthrough: [TEXT] },
    } },
  };
}

function oldKb() {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-v13-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 12, name: "T", kbV12Steps: ["cell-ink", "comments-knowledge"] }));
  const view = join(kb, "projects/amp/amp/views/schematic");
  const files = saveProject(page());
  files["schematic.jsonl"] = files["schematic.jsonl"]!.replace('"schemaVersion":30', '"schemaVersion":29');
  for (const [k, v] of Object.entries(files)) {
    mkdirSync(dirname(placeOf(view, k)), { recursive: true });
    writeFileSync(placeOf(view, k), v);
  }
  // A cell with no text: untouched.
  // (Its library symbol has a text graphic: a `text` inside a `symbol` line, not sheet text.)
  const sym = { ...PWR_FLAG, libId: "X:Lbl", graphics: [...PWR_FLAG.graphics, { kind: "text" as const, at: { x: 0, y: 3 }, text: "in", style: { size: 1.27, angle: 0, h: "center" as const, v: "center" as const, hidden: false, bold: false, italic: false }, unit: 0, bodyStyle: 0 }] };
  const plain = saveProject({ ...page(), sheets: { "amp.kicad_sch": { ...page().sheets["amp.kicad_sch"]!, notes: [], kicad: undefined, libSymbols: { "X:Lbl": sym as never } } } });
  expect(plain["schematic.jsonl"]).toContain('"kind":"text"');
  for (const [k, v] of Object.entries(plain)) {
    const to = placeOf(join(kb, "projects/amp/plain/views/schematic"), k);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, v);
  }
  return { kb, view };
}
function tree(kb: string, rel = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of readdirSync(join(kb, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    if (r.startsWith("_kb/local/migrations") || r === "_kb/kb.json") continue;
    const st = statSync(join(kb, r));
    if (st.isDirectory()) Object.assign(out, tree(kb, r));
    else out[r] = read(kb, r);
  }
  return out;
}

describe("kbSchemaVersion 13: sheet text as notes (Q0026)", () => {
  it("lifts a cell's text into note nodes ticked for KiCad, with backups; once", () => {
    const { kb, view } = oldKb();
    const before = tree(kb);
    const r = migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z" });
    expect(r).toMatchObject({ already: false, from: 12, to: 13 });
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 13, kbV13Steps: ["sheet-notes"] });
    const S = "projects/amp/amp/views/schematic";
    expect(read(kb, `${S}/schematic.jsonl`)).not.toContain('"kind":"text"');
    const k = readKnowledgeFile(read(kb, `${S}/knowledge/knowledge.jsonl`));
    expect(k.header.schemaVersion).toBe(2);
    expect(k.nodes.filter((n) => n.kind === "note").map((n) => n.text).sort()).toEqual(["DNP on the 5 V build", "电源 5 V"]);
    // Backups of every file rewritten, as it was.
    expect(read(kb, `${V13_BACKUP}/${S}/schematic.jsonl`)).toBe(before[`${S}/schematic.jsonl`]);
    // The plain cell: untouched.
    for (const [p, t] of Object.entries(before)) if (p.startsWith("projects/amp/plain/")) expect(read(kb, p)).toBe(t);
    // It opens with its notes, ticked for KiCad.
    const back = loadProject(readProjectDir(view)!).project;
    expect(shownNotes(back).map((n) => n.text).sort()).toEqual(["DNP on the 5 V build", "电源 5 V"]);
    expect(notePickOf(back, "kicad")!.notes).toHaveLength(2);
    expect(back.sheets["amp.kicad_sch"]!.kicad?.passthrough ?? []).toEqual([]);
    expect(migrateKbV13(kb).already).toBe(true);
    // Not a v12 knowledge base yet: nothing.
    const young = mkdtempSync(join(tmpdir(), "zhinu-v13y-"));
    dirs.push(young);
    put(young, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 11 }));
    expect(migrateKbV13(young).already).toBe(true);
  });

  it("is crash-safe: cut short, the next run ends where an uncut run does; a dry run changes nothing", () => {
    const ref = oldKb();
    migrateKbV13(ref.kb, { now: "2026-12-12T02:00:00.000Z" });
    const want = tree(ref.kb);
    const norm = (t: Record<string, string>, kb: string) => Object.fromEntries(Object.entries(t).map(([p, v]) => [p, v.split(kb).join("<kb>")]));
    for (const cut of [0, 1, 2]) {
      const { kb } = oldKb();
      expect(() => migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z", _crashAfter: cut })).toThrow(/cut short/);
      migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z" });
      expect(norm(tree(kb), kb)).toEqual(norm(want, ref.kb));
    }
    const dry = oldKb();
    const t0 = tree(dry.kb);
    migrateKbV13(dry.kb, { dryRun: true });
    expect(tree(dry.kb)).toEqual(t0);
    expect(existsSync(join(dry.kb, V13_BACKUP))).toBe(false);
  });
});

describe("kbSchemaVersion 13: export picks in two cells aren't duplicate ids (batch 33 trial fix, finding 1)", () => {
  it("two cells with sheet text migrate, each with its KiCad pick, and kb check finds no duplicate id", async () => {
    const { kb } = oldKb();
    // A second cell with sheet text (its own page and text uuids): its own export-notes-kicad pick after the migration.
    const p2 = page();
    const s2 = p2.sheets["amp.kicad_sch"]!;
    s2.uuid = "root-2";
    s2.kicad!.passthrough = [TEXT.replace("11111111-2222-4333-8444-555555555555", "21111111-2222-4333-8444-555555555555")];
    const files = saveProject(p2);
    files["schematic.jsonl"] = files["schematic.jsonl"]!.replace('"schemaVersion":30', '"schemaVersion":29');
    for (const [k, v] of Object.entries(files)) put(kb, placeOf("projects/amp/amp-2/views/schematic", k), v);
    migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z" });
    for (const c of ["amp", "amp-2"]) {
      const k = readKnowledgeFile(read(kb, `projects/amp/${c}/views/schematic/knowledge/knowledge.jsonl`));
      expect(k.nodes.filter((n) => n.kind === "export-notes").map((n) => n.id)).toEqual(["export-notes-kicad"]);
    }
    const { index } = await openKb(kb, { save: false });
    expect(index.findings.filter((f) => f.code === "duplicate-id")).toEqual([]);
    // Each pick is its file's node (`<id>@<path>`), like release rules.
    expect(index.nodes["export-notes-kicad@projects/amp/amp-2/views/schematic/knowledge/knowledge.jsonl"]).toMatchObject({ kind: "export-notes" });
  });
});

describe("kbSchemaVersion 13: all or nothing per cell (M review fixes 5, 7)", () => {
  it("a knowledge/ that is a symbolic link leaves the whole cell as it is (schematic.jsonl keeps its text)", () => {
    const { kb } = oldKb();
    const S = "projects/amp/amp/views/schematic";
    const away = mkdtempSync(join(tmpdir(), "zhinu-v13-away-"));
    dirs.push(away);
    rmSync(join(kb, S, "knowledge"), { recursive: true, force: true });
    symlinkSync(away, join(kb, S, "knowledge"));
    const was = read(kb, `${S}/schematic.jsonl`);
    const r = migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z" });
    expect(read(kb, `${S}/schematic.jsonl`)).toBe(was);
    expect(readdirSync(away)).toEqual([]);
    expect(r.notes.join("\n")).toMatch(/symbolic link/);
  });

  it("a knowledge.jsonl changed between the plan and its carrying out holds back the cell's schematic.jsonl too", () => {
    const { kb } = oldKb();
    const S = "projects/amp/amp/views/schematic";
    put(kb, `${S}/knowledge/knowledge.jsonl`, `${JSON.stringify({ kind: "knowledge", schemaVersion: 1 })}\n`);
    const was = read(kb, `${S}/schematic.jsonl`);
    // Cut short before anything is done: the plan is written down; then the file changes; the resumed plan holds back.
    expect(() => migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z", _crashAfter: 0 })).toThrow(/cut short/);
    const changed = `${JSON.stringify({ kind: "knowledge", schemaVersion: 1 })}\n${JSON.stringify({ id: "mine", kind: "observation", text: "written meanwhile", about: [] })}\n`;
    put(kb, `${S}/knowledge/knowledge.jsonl`, changed);
    const pending = join(kb, "_kb/local/migrations/.v13-sheet-notes-pending.json");
    const plan = JSON.parse(read(kb, "_kb/local/migrations/.v13-sheet-notes-pending.json")) as { edits: { rel: string }[] };
    expect(plan.edits.some((e) => e.rel === `${S}/schematic.jsonl`)).toBe(true);
    // The next run carries out the written plan first (held back: knowledge.jsonl changed), then plans afresh.
    const r = migrateKbV13(kb, { now: "2026-12-12T02:00:00.000Z" });
    expect(existsSync(pending)).toBe(false);
    expect(r.left.join("\n")).toMatch(/changed since the plan: nothing of it was moved or rewritten/);
    // Then planned afresh from the files as they are: both the note written meanwhile and the lifted notes are there.
    const k = read(kb, `${S}/knowledge/knowledge.jsonl`);
    expect(k).toContain("written meanwhile");
    expect(k).toContain("DNP on the 5 V build");
    expect(read(kb, `${S}/schematic.jsonl`)).not.toBe(was);
    // The lifted notes have provenance (M review fix 7).
    const nodes = readKnowledgeFile(k).nodes as Record<string, unknown>[];
    for (const n of nodes.filter((x) => x.kind === "note")) expect(n.prov, String(n.id)).toBeTruthy();
  });
});

describe("schematic PDF (Q0026)", () => {
  it("draws only the notes picked for the PDF", async () => {
    let n = 0;
    const e = new Engine(loadProject(saveProject(page())).project, { now: () => "2026-12-12T00:00:00Z", newId: () => `id-${++n}` });
    const none = await schematicPdfs(e.state);
    expect(none.files).toHaveLength(1);
    expect(new TextDecoder("latin1").decode(none.files[0]!.bytes.slice(0, 5))).toBe("%PDF-");
    expect(new TextDecoder("latin1").decode(none.files[0]!.bytes)).not.toContain("DNP on the 5 V build");
    e.dispatch({ kind: "human", id: "Ben" }, { type: "note.pick", args: { target: "pdf", notes: ["11111111-2222-4333-8444-555555555555"] } });
    const one = await schematicPdfs(e.state);
    expect(one.notes.map((x) => x.text)).toEqual(["DNP on the 5 V build"]);
    expect(new TextDecoder("latin1").decode(one.files[0]!.bytes)).toContain("DNP on the 5 V build");
  });
});
