/**
 * Batch 33 m2 (Qixi Q0024): a cell's ink in the knowledge base's chat/ink/ by place, review comments as knowledge
 * nodes; kbSchemaVersion 12's migration of the old files, then the design folder's read and write.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { chatInkFileName, cellInkFileName, Engine, loadProject, type Overlay, parseCellInk, type Project, readKnowledgeFile, reviewQueue, saveProject, stableJson } from "@zhinu/core";
import { migrateKbV12, V12_BACKUP } from "@zhinu/kb-host";
import { afterEach, describe, expect, it } from "vitest";
import { placeOf, readProjectDir, writeProjectDir } from "./workspace.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");

const blank = (): Project => ({
  schemaVersion: 30, name: "amp", rootFile: "amp.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
  sheets: { "amp.kicad_sch": { file: "amp.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
});
const ben = { kind: "human", id: "Ben" } as const;
const agent = { kind: "agent", id: "a1", model: "test-model", provider: "test", onBehalfOf: "Ben" } as const;
const ink = (uuid: string, space: { type: "sheet"; path: string } | { type: "board"; side: "top" | "bottom" }): Overlay => ({
  uuid, kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/" }, color: "auto", lifetime: "persisted",
  ink: { space, strokes: [{ id: `${uuid}-s`, points: [{ x: 1, y: 2 }, { x: 3, y: 4 }], width: 0.3, color: "ink", tool: "pen", by: { kind: "human", id: "Ben" } }] },
});

/** A design with two threads (one resolved), ink on its sheet and board, and a highlight saved with it. */
function design(): Project {
  let n = 0;
  const e = new Engine(blank(), { now: () => "2026-12-11T10:00:00Z", newId: () => `c${++n}` });
  const q = e.dispatch(agent, { type: "comment.add", args: { text: "Is R1 too small?", anchor: { type: "point", at: { x: 1, y: 2 }, path: "/" } } }).created[0]!;
  e.dispatch(ben, { type: "comment.add", args: { text: "No, it's fine", replyTo: q } });
  e.dispatch(ben, { type: "comment.resolve", args: { uuid: q } });
  e.dispatch(ben, { type: "comment.add", args: { text: "Name this net?", anchor: { type: "net", name: "VOUT" } } });
  const p = { ...blank(), ...e.state };
  p.overlays = { a: ink("a", { type: "sheet", path: "/" }), b: ink("b", { type: "sheet", path: "/" }), c: ink("c", { type: "board", side: "top" }), v: { uuid: "v", kind: "highlight", anchor: { type: "net", name: "VOUT" }, color: "auto", lifetime: "persisted" } };
  return p;
}

/** The cell as a design format v27 save left it (kbSchemaVersion 11): ink in overlays.json, comments.json. */
function writeOld(view: string, p: Project) {
  const files = saveProject({ ...p, comments: {}, overlays: {} });
  files["overlays.json"] = stableJson(p.overlays);
  files["comments.json"] = stableJson(p.comments);
  files["schematic.jsonl"] = files["schematic.jsonl"]!.replace('"schemaVersion":30', '"schemaVersion":27');
  for (const [k, v] of Object.entries(files)) {
    mkdirSync(dirname(placeOf(view, k)), { recursive: true });
    writeFileSync(placeOf(view, k), v);
  }
}

function oldKb(): { kb: string; view: string; p: Project } {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-v12-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 11, name: "T", kbV11Steps: ["datasheet-view"] }));
  const view = join(kb, "projects/amp/amp/views/schematic");
  const p = design();
  writeOld(view, p);
  // A library cell's ink: stays in the cell (its own views/schematic/ink/).
  put(kb, "libraries/parts/X/views/schematic/overlays.json", stableJson({ L: ink("L", { type: "sheet", path: "/" }) }));
  put(kb, "libraries/parts/X/views/symbol/symbol.json", "{}");
  // Another project cell whose overlays.json is a symbolic link: never read or moved.
  put(kb, "elsewhere/overlays.json", stableJson({ z: ink("z", { type: "sheet", path: "/" }) }));
  mkdirSync(join(kb, "projects/amp/led/views/schematic"), { recursive: true });
  symlinkSync(join(kb, "elsewhere/overlays.json"), join(kb, "projects/amp/led/views/schematic/overlays.json"));
  // Ink kept by the knowledge base itself (kb.ink, a node): untouched.
  put(kb, "chat/ink/sheet-x.json", JSON.stringify({ schemaVersion: 3, id: "ink-abc", kind: "ink", space: "sheet:/", item: "amp", marks: [] }));
  return { kb, view, p };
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

describe("kbSchemaVersion 12: a cell's ink in chat/ink/, comments as knowledge (Q0024)", () => {
  it("moves ink by place and comments into knowledge.jsonl, with backups; the cell opens as it was", () => {
    const { kb, view, p } = oldKb();
    const r = migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z" });
    expect(r).toMatchObject({ already: false, from: 11, to: 12 });
    expect(JSON.parse(read(kb, "_kb/kb.json"))).toMatchObject({ kbSchemaVersion: 12, kbV12Steps: ["cell-ink", "comments-knowledge"] });
    const S = "projects/amp/amp/views/schematic";
    // Ink: one file per place in chat/ink/, naming the cell; the highlight stays in overlays.json.
    const sheet = parseCellInk(read(kb, `chat/ink/${chatInkFileName("amp/amp", "sheet:/")}`))!;
    expect(sheet).toMatchObject({ item: "amp/amp", space: "sheet:/" });
    expect(sheet.overlays.map((o) => o.uuid)).toEqual(["a", "b"]);
    expect(parseCellInk(read(kb, `chat/ink/${chatInkFileName("amp/amp", "board:top")}`))!.overlays.map((o) => o.uuid)).toEqual(["c"]);
    expect(Object.keys(JSON.parse(read(kb, `${S}/overlays.json`)))).toEqual(["v"]);
    // Comments: question / reply nodes with their provenance; comments.json gone (to the backups).
    expect(existsSync(join(kb, `${S}/comments.json`))).toBe(false);
    const nodes = readKnowledgeFile(read(kb, `${S}/knowledge/knowledge.jsonl`)).nodes as Record<string, unknown>[];
    expect(nodes.map((n) => n.kind).sort()).toEqual(["question", "question", "reply"]);
    expect(nodes.find((n) => n.id === "c1")).toMatchObject({ state: "resolved", resolved: { by: "Ben" }, prov: { by: "test-model" } });
    expect(nodes.find((n) => n.kind === "question" && n.id !== "c1")).toMatchObject({ state: "open", about: [{ subject: "net-name:VOUT" }] });
    // Backups: the old files as they were.
    expect(read(kb, `${V12_BACKUP}/${S}/comments.json`)).toBe(stableJson(p.comments));
    expect(read(kb, `${V12_BACKUP}/${S}/overlays.json`)).toBe(stableJson(p.overlays));
    // The library cell's ink: in its own view's ink/; its overlays.json (all ink) to the backups.
    expect(parseCellInk(read(kb, `libraries/parts/X/views/schematic/ink/${cellInkFileName("sheet:/")}`))!.overlays.map((o) => o.uuid)).toEqual(["L"]);
    expect(existsSync(join(kb, "libraries/parts/X/views/schematic/overlays.json"))).toBe(false);
    // The link and the kb.ink node: untouched.
    expect(existsSync(join(kb, "projects/amp/led/views/schematic/overlays.json"))).toBe(true);
    expect(read(kb, "chat/ink/sheet-x.json")).toContain('"kind":"ink"');
    // Opened: the same design (ink, comments, provenance, the review queue).
    const back = loadProject(readProjectDir(view)!).project;
    expect(back.overlays).toEqual(p.overlays);
    expect(back.comments).toEqual(p.comments);
    for (const id of Object.keys(p.comments)) expect(back.provenance[id]).toEqual(p.provenance[id]);
    expect(reviewQueue(back)).toEqual(reviewQueue(p));
    // A second run has nothing to do.
    expect(migrateKbV12(kb).already).toBe(true);
  });

  it("is crash-safe: cut short anywhere, the next run ends where an uncut run does; a dry run changes nothing", () => {
    const ref = oldKb();
    migrateKbV12(ref.kb, { now: "2026-12-12T01:00:00.000Z" });
    const want = tree(ref.kb);
    for (const at of [0, 1, 2, 4]) {
      const { kb } = oldKb();
      expect(() => migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z", _crashAfter: at })).toThrow(/cut short/);
      migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z" });
      const got = tree(kb);
      expect(Object.keys(got).sort()).toEqual(Object.keys(want).sort());
      for (const k of Object.keys(want)) if (!k.startsWith("projects/amp/led") && !k.startsWith("elsewhere")) expect(got[k], k).toBe(want[k]);
    }
    const { kb } = oldKb();
    const before = tree(kb);
    const dry = migrateKbV12(kb, { dryRun: true });
    expect(dry.moved.length + dry.rewritten.length).toBeGreaterThan(0);
    expect(tree(kb)).toEqual(before);
  });

  it("saves keep ink in chat/ink/ and comments in knowledge; a place with no ink left loses its file; others are untouched", () => {
    const { kb, view, p } = oldKb();
    migrateKbV12(kb);
    const sheetFile = join(kb, `chat/ink/${chatInkFileName("amp/amp", "sheet:/")}`);
    const was = readFileSync(sheetFile, "utf8");
    writeProjectDir(view, saveProject(p));
    // Same text (a save of the same ink writes nothing new); no ink/ or comments.json in the cell.
    expect(readFileSync(sheetFile, "utf8")).toBe(was);
    expect(existsSync(join(view, "ink"))).toBe(false);
    expect(existsSync(join(view, "comments.json"))).toBe(false);
    expect(loadProject(readProjectDir(view)!).project.comments).toEqual(p.comments);
    // The board's ink rubbed out: its file goes; the sheet's stays; the knowledge base's own node stays.
    const { c: _c, ...rest } = p.overlays;
    writeProjectDir(view, saveProject({ ...p, overlays: rest }));
    expect(existsSync(join(kb, `chat/ink/${chatInkFileName("amp/amp", "board:top")}`))).toBe(false);
    expect(existsSync(sheetFile)).toBe(true);
    expect(existsSync(join(kb, "chat/ink/sheet-x.json"))).toBe(true);
    // New ink on the sheet: in the same file.
    writeProjectDir(view, saveProject({ ...p, overlays: { ...rest, d: ink("d", { type: "sheet", path: "/" }) } }));
    expect(parseCellInk(readFileSync(sheetFile, "utf8"))!.overlays.map((o) => o.uuid)).toEqual(["a", "b", "d"]);
  });

  it("a design folder outside a knowledge base keeps its ink in its own ink/", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-ink-"));
    dirs.push(dir);
    const p = design();
    writeProjectDir(dir, saveProject(p));
    expect(readdirSync(join(dir, "ink")).sort()).toEqual([cellInkFileName("board:top"), cellInkFileName("sheet:/")].sort());
    expect(existsSync(join(dir, "comments.json"))).toBe(false);
    const back = loadProject(readProjectDir(dir)!).project;
    expect(back.overlays).toEqual(p.overlays);
    expect(back.comments).toEqual(p.comments);
  });
});

describe("two projects' cells of the same folder name (M review fix 1)", () => {
  /** projects/A/amp and projects/B/amp, each with its own ink on the same sheet place, at kbSchemaVersion 11. */
  function twoAmps() {
    const kb = mkdtempSync(join(tmpdir(), "zhinu-ink2-"));
    dirs.push(kb);
    put(kb, "_kb/kb.json", JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 11, name: "T", kbV11Steps: ["datasheet-view"] }));
    const a = join(kb, "projects/A/amp/views/schematic"), b = join(kb, "projects/B/amp/views/schematic");
    const pa = { ...design(), overlays: { a1: ink("a1", { type: "sheet", path: "/" }) } };
    const pb = { ...design(), overlays: { b1: ink("b1", { type: "sheet", path: "/" }) } };
    writeOld(a, pa);
    writeOld(b, pb);
    return { kb, a, b, pa, pb };
  }
  const uuids = (dir: string) => Object.keys(loadProject(readProjectDir(dir)!).project.overlays).sort();

  it("the v12 migration gives each its own file; each opens with its own ink", () => {
    const { kb, a, b } = twoAmps();
    migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z" });
    expect(parseCellInk(read(kb, `chat/ink/${chatInkFileName("A/amp", "sheet:/")}`))).toMatchObject({ item: "A/amp", overlays: [{ uuid: "a1" }] });
    expect(parseCellInk(read(kb, `chat/ink/${chatInkFileName("B/amp", "sheet:/")}`))).toMatchObject({ item: "B/amp", overlays: [{ uuid: "b1" }] });
    expect(uuids(a)).toEqual(["a1"]);
    expect(uuids(b)).toEqual(["b1"]);
    // A second run (and one after a save wrote the files) merges nothing across.
    expect(migrateKbV12(kb).already).toBe(true);
  });

  it("a save, a load and a cleared place touch only the cell's own files", () => {
    const { kb, a, b, pa, pb } = twoAmps();
    migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z" });
    const bFile = join(kb, `chat/ink/${chatInkFileName("B/amp", "sheet:/")}`);
    const bWas = readFileSync(bFile, "utf8");
    // A draws more: in A's file only.
    writeProjectDir(a, saveProject({ ...pa, overlays: { ...pa.overlays, a2: ink("a2", { type: "sheet", path: "/" }) } }));
    expect(uuids(a)).toEqual(["a1", "a2"]);
    expect(readFileSync(bFile, "utf8")).toBe(bWas);
    // A clears its sheet: A's file goes, B's stays.
    writeProjectDir(a, saveProject({ ...pa, overlays: {} }));
    expect(existsSync(join(kb, `chat/ink/${chatInkFileName("A/amp", "sheet:/")}`))).toBe(false);
    expect(readFileSync(bFile, "utf8")).toBe(bWas);
    expect(uuids(a)).toEqual([]);
    expect(uuids(b)).toEqual(["b1"]);
    writeProjectDir(b, saveProject(pb));
    expect(readFileSync(bFile, "utf8")).toBe(bWas);
  });

  it("a file naming the folder only (written before) is read while the name is unique, and claimed by neither when it isn't", () => {
    const { kb, a, b } = twoAmps();
    migrateKbV12(kb, { now: "2026-12-12T01:00:00.000Z" });
    const legacy = (item: string) => JSON.stringify({ format: "zhinu-cell-ink", schemaVersion: 1, space: "board:top", item, overlays: [ink("old", { type: "board", side: "top" })] });
    put(kb, "chat/ink/amp--board-top-legacy.json", legacy("amp"));
    expect(uuids(a)).toEqual(["a1"]);
    expect(uuids(b)).toEqual(["b1"]);
    // Clearing every place of A leaves the ambiguous file alone.
    writeProjectDir(a, saveProject({ ...design(), overlays: {} }));
    expect(existsSync(join(kb, "chat/ink/amp--board-top-legacy.json"))).toBe(true);
    // With only one amp left, it is that cell's again.
    rmSync(join(kb, "projects/B"), { recursive: true });
    expect(uuids(a)).toEqual(["old"]);
  });
});
