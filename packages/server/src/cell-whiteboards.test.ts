/** A design cell's whiteboards in the knowledge base's chat/whiteboards/ (D0468), through the design folder's read and write. */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stableJson } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { boardsHome, dropTrashedBoardProv, tracked, trashedBoardIds } from "./cell-whiteboards.ts";
import { readProjectDir, writeProjectDir } from "./workspace.ts";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

function kb(version: number): string {
  const root = mkdtempSync(join(tmpdir(), "zhinu-cellwb-"));
  dirs.push(root);
  mkdirSync(join(root, "_kb"), { recursive: true });
  writeFileSync(join(root, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: version }));
  return root;
}
const board = (id: string, name: string, extra: Record<string, unknown> = {}) => stableJson({ id, name, shapes: [], strokes: [], ...extra });
const project = JSON.stringify({ format: "zhinu", schemaVersion: 23, name: "amp", rootFile: "amp.kicad_sch", sheets: {}, warnings: [] });
const readJ = (p: string) => JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;

describe("a design cell's whiteboards in chat/whiteboards/ (D0468)", () => {
  it("are written there naming the cell, read back as the design's, and leave the cell's folder", () => {
    const root = kb(5);
    const dir = join(root, "projects", "amp", "amp", "hardware");
    expect(boardsHome(dir)).toEqual({ kb: root, cell: "amp", name: "amp", key: "amp/amp", unique: true });
    const files = { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1"), "whiteboards/Layout.json": board("wb2", "Layout", { board: true }) };
    writeProjectDir(dir, files);
    expect(existsSync(join(dir, "whiteboards"))).toBe(false);
    expect(readJ(join(root, "chat/whiteboards/Idea 1.json"))).toEqual({ id: "wb1", item: "amp/amp", name: "Idea 1", shapes: [], strokes: [] });
    expect(readJ(join(root, "chat/whiteboards/Layout.json"))).toMatchObject({ id: "wb2", item: "amp/amp", board: true });
    expect(readProjectDir(dir)).toEqual(files);
  });

  it("a name another cell has gets \" (2)\"; a renamed board moves its file; a removed one goes; another cell's are untouched", () => {
    const root = kb(5);
    const amp = join(root, "projects", "amp", "amp", "hardware"), led = join(root, "projects", "led", "led", "hardware");
    // The knowledge base's own board (Niulang's format) and another cell's with the same name, and the same id (a copied cell).
    mkdirSync(join(root, "chat/whiteboards"), { recursive: true });
    writeFileSync(join(root, "chat/whiteboards/Idea 1.json"), JSON.stringify({ schemaVersion: 1, id: "wb-top", kind: "whiteboard", name: "Idea 1", strokes: [], shapes: [] }));
    writeProjectDir(led, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    writeProjectDir(amp, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { note: "amp's" }) });
    expect(readJ(join(root, "chat/whiteboards/Idea 1 (2).json"))).toMatchObject({ id: "wb1", item: "led/led" });
    expect(readJ(join(root, "chat/whiteboards/Idea 1 (3).json"))).toMatchObject({ id: "wb1", item: "amp/amp", note: "amp's" });
    // Saving again keeps the files where they are.
    writeProjectDir(amp, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { note: "amp's, again" }) });
    expect(readJ(join(root, "chat/whiteboards/Idea 1 (3).json"))).toMatchObject({ note: "amp's, again" });
    // Renamed: its own file now.
    writeProjectDir(amp, { "project.json": project, "whiteboards/Filter.json": board("wb1", "Filter") });
    expect(existsSync(join(root, "chat/whiteboards/Idea 1 (3).json"))).toBe(false);
    expect(readJ(join(root, "chat/whiteboards/Filter.json"))).toMatchObject({ id: "wb1", item: "amp/amp" });
    // Removed from the design: its file goes; the other cell's and the knowledge base's stay.
    writeProjectDir(amp, { "project.json": project });
    expect(readdirSync(join(root, "chat/whiteboards")).sort()).toEqual(["Idea 1 (2).json", "Idea 1.json"]);
    expect(Object.keys(readProjectDir(led)!).sort()).toEqual(["project.json", "whiteboards/Idea 1.json"]);
  });

  it("a board left in the cell's old whiteboards/ is read, and moves into chat/ on the next save", () => {
    const root = kb(5);
    const dir = join(root, "projects", "amp", "amp", "hardware");
    mkdirSync(join(dir, "whiteboards"), { recursive: true });
    writeFileSync(join(dir, "project.json"), project);
    writeFileSync(join(dir, "whiteboards/Late.json"), board("wb9", "Late"));
    writeFileSync(join(dir, "whiteboards/notes.txt"), "mine\n");
    const files = readProjectDir(dir)!;
    expect(files["whiteboards/Late.json"]).toBe(board("wb9", "Late"));
    writeProjectDir(dir, files);
    expect(existsSync(join(dir, "whiteboards/Late.json"))).toBe(false);
    expect(readFileSync(join(dir, "whiteboards/notes.txt"), "utf8")).toBe("mine\n");
    expect(readJ(join(root, "chat/whiteboards/Late.json"))).toMatchObject({ id: "wb9", item: "amp/amp" });
  });

  it("stay in the design folder before kbSchemaVersion 5, outside a project, and outside a knowledge base", () => {
    const old = kb(4);
    const a = join(old, "projects", "amp", "amp", "hardware");
    expect(boardsHome(a)).toBeUndefined();
    writeProjectDir(a, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    expect(existsSync(join(a, "whiteboards/Idea 1.json"))).toBe(true);
    const lib = join(kb(5), "libraries", "lib", "R", "hardware");
    expect(boardsHome(lib)).toBeUndefined();
    const plain = mkdtempSync(join(tmpdir(), "zhinu-cellwb-plain-"));
    dirs.push(plain);
    expect(boardsHome(join(plain, "amp"))).toBeUndefined();
  });

  it("two projects' cells of one folder name keep their own boards; a board naming the folder only is read while unique (M review fix 1)", () => {
    const root = kb(5);
    const a = join(root, "projects", "A", "amp", "views", "schematic"), b = join(root, "projects", "B", "amp", "views", "schematic");
    mkdirSync(join(root, "chat/whiteboards"), { recursive: true });
    // Written before the fix (v5's migration): the folder name only.
    writeFileSync(join(root, "chat/whiteboards/Old.json"), stableJson({ id: "wb0", item: "amp", name: "Old", shapes: [], strokes: [] }));
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    expect(boardsHome(a)).toMatchObject({ key: "A/amp", unique: false });
    writeProjectDir(a, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { note: "A" }) });
    writeProjectDir(b, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { note: "B" }) });
    expect(readJ(join(root, "chat/whiteboards/Idea 1.json"))).toMatchObject({ item: "A/amp", note: "A" });
    expect(readJ(join(root, "chat/whiteboards/Idea 1 (2).json"))).toMatchObject({ item: "B/amp", note: "B" });
    expect(Object.keys(readProjectDir(a)!).sort()).toEqual(["project.json", "whiteboards/Idea 1.json"]);
    expect(JSON.parse(readProjectDir(b)!["whiteboards/Idea 1.json"]!)).toMatchObject({ note: "B" });
    // A board removed from A goes; B's and the ambiguous old one stay.
    writeProjectDir(a, { "project.json": project });
    expect(readdirSync(join(root, "chat/whiteboards")).sort()).toEqual(["Idea 1 (2).json", "Old.json"]);
    // B alone: the old board is B's (and a save rewrites it with B's path).
    rmSync(join(root, "projects", "A"), { recursive: true });
    expect(Object.keys(readProjectDir(b)!).sort()).toEqual(["project.json", "whiteboards/Idea 1.json", "whiteboards/Old.json"]);
  });
});

describe("a cell's whiteboard view, views/whiteboard/ (Qixi Q0031, kbSchemaVersion 17)", () => {
  it("boards are written there in the one format, read back as the design's; a removed one goes; the last takes the folder", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const view = join(root, "projects", "amp", "amp", "views", "whiteboard");
    expect(boardsHome(dir)).toMatchObject({ cell: "amp", view });
    const files = { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1"), "whiteboards/Layout.json": board("wb2", "Layout", { board: true }) };
    writeProjectDir(dir, files);
    expect(existsSync(join(root, "chat/whiteboards"))).toBe(false);
    expect(readJ(join(view, "Idea 1.json"))).toEqual({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb1", name: "Idea 1", shapes: [], strokes: [] });
    expect(readJ(join(view, "Layout.json"))).toMatchObject({ id: "wb2", board: true });
    expect(readProjectDir(dir)).toEqual(files);
    writeProjectDir(dir, { "project.json": project, "whiteboards/Layout.json": board("wb2", "Layout", { board: true }) });
    expect(readdirSync(view)).toEqual(["Layout.json"]);
    writeProjectDir(dir, { "project.json": project });
    expect(existsSync(view)).toBe(false);
  });

  it("a board Niulang added or changed meanwhile is never removed or overwritten by the design's older copy", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const view = join(root, "projects", "amp", "amp", "views", "whiteboard");
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    tracked(() => readProjectDir(dir)); // the design opens
    // Niulang (kb.whiteboard.put) adds a board and edits Idea 1, with its provenance.
    writeFileSync(join(view, "Sketch.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-n", name: "Sketch", strokes: [], shapes: [] }));
    writeFileSync(join(view, "Idea 1.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb1", name: "Idea 1", strokes: [], shapes: [{ id: "n1" }], provenance: { origin: "human", by: "Ben" } }));
    // Zhinü saves its (older) design: neither is touched.
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    expect(readJ(join(view, "Sketch.json")).id).toBe("wb-n");
    expect(readJ(join(view, "Idea 1.json")).shapes).toEqual([{ id: "n1" }]);
    // A listing read (not an open) changes nothing; a change made in Zhinü after reopening is written, keeping the file's provenance.
    readProjectDir(dir);
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    expect(readJ(join(view, "Sketch.json")).id).toBe("wb-n");
    tracked(() => readProjectDir(dir));
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { mmPerUnit: 2 }) });
    expect(readJ(join(view, "Idea 1.json"))).toMatchObject({ mmPerUnit: 2, provenance: { by: "Ben" } });
  });

  it("both changed a board: Niulang's stays, the design's is written beside it as \"<name> (2)\", later saves go to that copy (batch 35 fix W 2)", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const view = join(root, "projects", "amp", "amp", "views", "whiteboard");
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    tracked(() => readProjectDir(dir));
    writeFileSync(join(view, "Idea 1.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb1", name: "Idea 1", strokes: [], shapes: [{ id: "n1" }] }));
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { mmPerUnit: 2 }) });
    expect(readJ(join(view, "Idea 1.json")).shapes).toEqual([{ id: "n1" }]);
    const copy = readJ(join(view, "Idea 1 (2).json"));
    expect(copy).toMatchObject({ name: "Idea 1 (2)", mmPerUnit: 2 });
    expect(copy.id).not.toBe("wb1");
    // Zhinü edits the board again: the copy is updated, Niulang's still untouched, no third file.
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1", { mmPerUnit: 3 }) });
    expect(readdirSync(view).sort()).toEqual(["Idea 1 (2).json", "Idea 1.json"]);
    expect(readJ(join(view, "Idea 1 (2).json"))).toMatchObject({ id: copy.id, mmPerUnit: 3 });
    expect(readJ(join(view, "Idea 1.json")).shapes).toEqual([{ id: "n1" }]);
    // The design drops the board: its copy goes, Niulang's (changed since read) stays.
    writeProjectDir(dir, { "project.json": project });
    expect(readdirSync(view)).toEqual(["Idea 1.json"]);
  });

  it("a board Niulang removed isn't written back while the design's copy is unchanged; one Niulang changed isn't removed (fix W 2)", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const view = join(root, "projects", "amp", "amp", "views", "whiteboard");
    const files = { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1"), "whiteboards/Idea 2.json": board("wb2", "Idea 2") };
    writeProjectDir(dir, files);
    tracked(() => readProjectDir(dir));
    rmSync(join(view, "Idea 1.json")); // Niulang removes Idea 1
    writeProjectDir(dir, files);
    expect(existsSync(join(view, "Idea 1.json"))).toBe(false);
    // Niulang changes Idea 2; the design drops it: Niulang's version stays.
    writeFileSync(join(view, "Idea 2.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb2", name: "Idea 2", strokes: [], shapes: [{ id: "n2" }] }));
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    expect(readJ(join(view, "Idea 2.json")).shapes).toEqual([{ id: "n2" }]);
    expect(existsSync(join(view, "Idea 1.json"))).toBe(false);
  });

  it("a views/ or views/whiteboard/ that is a symbolic link is left whole; the last board's removal leaves a dot file (fix W 3, 4)", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    const view = join(root, "projects", "amp", "amp", "views", "whiteboard");
    const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
    dirs.push(outside);
    mkdirSync(dir, { recursive: true });
    symlinkSync(outside, view);
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    expect(readdirSync(outside)).toEqual([]);
    rmSync(view);
    writeProjectDir(dir, { "project.json": project, "whiteboards/Idea 1.json": board("wb1", "Idea 1") });
    writeFileSync(join(view, ".Sketch.json.42.tmp"), "{}");
    writeProjectDir(dir, { "project.json": project });
    expect(readdirSync(view)).toEqual([".Sketch.json.42.tmp"]);
  });
});

describe("a trashed whiteboard's prov line (batch 36 f2)", () => {
  /** A trash entry as the kbSchemaVersion 17 migration (or Niulang's remove) leaves it: the board file under files/. */
  function trash(root: string, id: string, rel: string, text: string, restored = false) {
    const at = join(root, "_kb/local/trash", id);
    mkdirSync(join(at, "files", rel, ".."), { recursive: true });
    writeFileSync(join(at, "files", rel), text);
    writeFileSync(join(at, "entry.json"), JSON.stringify({ format: "zhinu-trash/1", id, paths: [rel], at: "2026-12-13T13:28:53.384Z", by: "zhinu kb migrate", origin: "human", ...(restored ? { restored: { by: "Ben", origin: "human", at: "2026-12-13T14:00:00Z" } } : {}) }));
  }
  const prov = (id: string, why: string) => JSON.stringify({ id, kind: "prov", prov: { by: "Ben", at: "2026-11-21T23:01:20.453Z", why } });

  it("opening the cell drops the line of a board in the trash, and only that; a second open changes nothing", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(root, "projects/amp/amp/views/whiteboard"), { recursive: true });
    // A live board the cell still has, whose id is also in the trash (a copy restored by hand): kept.
    writeFileSync(join(root, "projects/amp/amp/views/whiteboard/Kept.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-live", name: "Kept", shapes: [], strokes: [] }));
    trash(root, "t1", "chat/whiteboards/Idea 1.json", JSON.stringify({ schemaVersion: 1, id: "wb-gone", item: "amp/amp", name: "Idea 1", strokes: [], shapes: [] }));
    trash(root, "t2", "chat/whiteboards/Kept.json", JSON.stringify({ id: "wb-live", name: "Kept", strokes: [], shapes: [] }));
    // One Niulang removed (the view format), and one restored since (its entry says so): the restored one's line stays.
    trash(root, "t3", "projects/amp/amp/views/whiteboard/Sketch.json", JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-niulang", name: "Sketch", strokes: [], shapes: [] }));
    trash(root, "t4", "chat/whiteboards/Back.json", JSON.stringify({ id: "wb-back", name: "Back", strokes: [], shapes: [] }), true);
    const header = JSON.stringify({ kind: "zhinu-schematic", schemaVersion: 30, name: "amp" });
    const lines = [header, prov("fact-1", "a fact"), prov("wb-gone", 'whiteboard "Idea 1"'), prov("wb-live", 'whiteboard "Kept"'), prov("wb-niulang@prov", 'whiteboard "Sketch"'), prov("wb-back", "back")];
    const path = join(dir, "schematic.jsonl");
    writeFileSync(path, `${lines.join("\n")}\n`);
    expect([...trashedBoardIds(root)].sort()).toEqual(["wb-gone", "wb-live", "wb-niulang"]);

    const files = readProjectDir(dir)!;
    const want = `${[header, prov("fact-1", "a fact"), prov("wb-live", 'whiteboard "Kept"'), prov("wb-back", "back")].join("\n")}\n`;
    expect(readFileSync(path, "utf8")).toBe(want);
    expect(files["schematic.jsonl"]).toBe(want);
    expect(readdirSync(dir).sort()).toEqual(["schematic.jsonl"]); // no temporary file left

    const before = statSync(path).mtimeMs;
    expect(readProjectDir(dir)!["schematic.jsonl"]).toBe(want);
    expect(statSync(path).mtimeMs).toBe(before);
    expect(readFileSync(path, "utf8")).toBe(want);
  });

  it("review A: a restore is seen at once; a file saved meanwhile or a folder that can't be written is left as it is, and the cell still opens", () => {
    const root = kb(17);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    mkdirSync(dir, { recursive: true });
    trash(root, "t1", "chat/whiteboards/Idea 1.json", JSON.stringify({ id: "wb-gone", name: "Idea 1", strokes: [], shapes: [] }));
    expect([...trashedBoardIds(root)]).toEqual(["wb-gone"]);
    // Restored in place (the entry rewritten, the entry names unchanged): no longer a trashed board.
    const entry = join(root, "_kb/local/trash/t1/entry.json");
    const e = readJ(entry);
    writeFileSync(entry, JSON.stringify({ ...e, restored: { by: "Ben", origin: "human", at: "2026-12-13T14:00:00Z" } }));
    utimesSync(entry, new Date(), new Date(Date.now() + 5000));
    expect([...trashedBoardIds(root)]).toEqual([]);
    trash(root, "t2", "chat/whiteboards/Idea 2.json", JSON.stringify({ id: "wb-two", name: "Idea 2", strokes: [], shapes: [] }));
    const text = `${[JSON.stringify({ kind: "zhinu-schematic", schemaVersion: 30, name: "amp" }), prov("wb-two", "x")].join("\n")}\n`;
    const path = join(dir, "schematic.jsonl");
    // Saved by another process between the read and the clean-up: that save stays.
    const saved = `${text}${prov("fact-9", "saved meanwhile")}\n`;
    const home = boardsHome(dir)!;
    writeFileSync(path, saved);
    const files: Record<string, string> = { "schematic.jsonl": text };
    expect(dropTrashedBoardProv(dir, home, files)).toEqual([]);
    expect(readFileSync(path, "utf8")).toBe(saved);
    expect(files["schematic.jsonl"]).toBe(text);
    // A folder that can't be written: the cell opens, the file unchanged, no temporary file. (A folder's mode doesn't
    // stop writes on Windows: POSIX only, batch 40 q6.)
    if (process.platform === "win32") return;
    writeFileSync(path, text);
    chmodSync(dir, 0o555);
    try {
      expect(readProjectDir(dir)!["schematic.jsonl"]).toBe(text);
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(readFileSync(path, "utf8")).toBe(text);
    expect(readdirSync(dir)).toEqual(["schematic.jsonl"]);
  });

  it("before kbSchemaVersion 17 nothing is touched", () => {
    const root = kb(16);
    const dir = join(root, "projects", "amp", "amp", "views", "schematic");
    mkdirSync(dir, { recursive: true });
    trash(root, "t1", "chat/whiteboards/Idea 1.json", JSON.stringify({ id: "wb-gone", name: "Idea 1", strokes: [], shapes: [] }));
    const text = `${[JSON.stringify({ kind: "zhinu-schematic", schemaVersion: 30, name: "amp" }), prov("wb-gone", "x")].join("\n")}\n`;
    writeFileSync(join(dir, "schematic.jsonl"), text);
    readProjectDir(dir);
    expect(readFileSync(join(dir, "schematic.jsonl"), "utf8")).toBe(text);
  });
});
