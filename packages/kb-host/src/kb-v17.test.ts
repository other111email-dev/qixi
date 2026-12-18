/**
 * Batch 35 t8's migration (kbSchemaVersion 16 → 17; Qixi Q0031) on made-up knowledge bases shaped like Ben's: boards in
 * `chat/whiteboards/` with content move into their cell's `views/whiteboard/` (matched by `<project>/<cell>`, id, folder
 * name, title, or a name from an earlier migration's moves), in the one board format (v2); empty ones go to the Qixi
 * trash; ones whose cell isn't found (or the knowledge base's own) stay and are listed; a board with only pen ink in
 * `chat/ink/` counts as having content; a second run, a dry run and a crash at any point are safe; an earlier backup is
 * never overwritten.
 */
import { relKey } from "./os-path.ts";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { cellWhiteboardOf, INK_ACROSS_FORMAT, INK_ACROSS_SCHEMA_VERSION, WHITEBOARD_FILE_FORMAT, WHITEBOARD_FILE_SCHEMA_VERSION } from "@zhinu/core";
import { afterEach, describe, expect, it } from "vitest";
import { leftoverWhiteboards, migrateKbV17, V17_BACKUP } from "./kb-v17.ts";

const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const has = (kb: string, rel: string) => existsSync(join(kb, rel));
const j = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const stroke = { id: "s1", points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], color: "red", width: 0.3, tool: "pen", by: { kind: "human" } };
const sticky = { id: "n1", kind: "sticky", at: { x: 1, y: 2 }, w: 40, h: 30, color: "yellow", text: "idea", strokes: [], source: "typed" };
const cell = (kb: string, p: string, c: string, id = c, title = c) => put(kb, `projects/${p}/${c}/README.md`, `---\nid: ${id}\nkind: cell\ntitle: ${title}\n---\n`);
const WB = "chat/whiteboards";

function kbAt(version: number): string {
  const kb = mkdtempSync(join(tmpdir(), "kb-v17-"));
  dirs.push(kb);
  put(kb, "_kb/kb.json", j({ format: "zhinu-kb", kbSchemaVersion: version, name: "T", kbV16Steps: ["library-step"] }));
  cell(kb, "test", "test");
  cell(kb, "f24-fx24-wiring", "F24 FX24 wiring");
  cell(kb, "f24-fx24-as-drawn", "F24 FX24 as drawn");
  cell(kb, "floss-pick", "floss-pick", "floss-pick", "Floss pick");
  cell(kb, "rc_filter", "rc_filter");
  cell(kb, "test-led", "test LED");
  cell(kb, "piston", "piston-assembly", "piston-assembly", "Piston");
  // A design's boards (no kind) and Niulang's kept ones (kind whiteboard, v1), like Ben's.
  put(kb, `${WB}/Board.json`, j({ board: true, id: "b-board", item: "test", mmPerUnit: 1, name: "Board", shapes: [], strokes: [stroke] }));
  put(kb, `${WB}/F24 reading.json`, j({ id: "b-f24r", item: "F24 FX24 wiring", name: "F24 reading", shapes: [sticky], strokes: [] }));
  put(kb, `${WB}/Floss pick dimensions.json`, j({ schemaVersion: 1, id: "b-floss", kind: "whiteboard", name: "Floss pick dimensions", item: "floss-pick", strokes: [], shapes: [], provenance: { origin: "ai", by: "claude-opus-5-5" } }));
  put(kb, `${WB}/Idea 1 (2).json`, j({ id: "b-idea2", item: "rc_filter", name: "Idea 1", shapes: [sticky], strokes: [] }));
  put(kb, `${WB}/Idea 1.json`, j({ id: "b-idea1", item: "F24 FX24 wiring", name: "Idea 1", shapes: [], strokes: [] }));
  // An old name: the cell was "F24 FX24 old" before an earlier migration moved it.
  put(kb, `${WB}/USB Hub.json`, j({ id: "b-usb", item: "F24 FX24 old", name: "USB Hub", shapes: [sticky], strokes: [] }));
  put(kb, "_kb/local/migrations/projects-2026.json", j({ moved: [{ from: "items/F24 FX24 old", to: "projects/f24-fx24-as-drawn/F24 FX24 as drawn" }] }));
  put(kb, `${WB}/Whiteboard 1 (4).json`, j({ schemaVersion: 1, id: "b-empty-piston", kind: "whiteboard", name: "Whiteboard 1", item: "piston-assembly", strokes: [], shapes: [] }));
  put(kb, `${WB}/Whiteboard 1 (8).json`, j({ id: "b-empty-led", item: "test-led/test LED", name: "Whiteboard 1", shapes: [], strokes: [] }));
  // The knowledge base's own (no item), with pen ink only: stays, listed.
  put(kb, `${WB}/Whiteboard 1.json`, j({ schemaVersion: 1, id: "b-kb", kind: "whiteboard", name: "Whiteboard 1", strokes: [], shapes: [] }));
  // An item no cell answers to, with content: stays.
  put(kb, `${WB}/Lost.json`, j({ id: "b-lost", item: "gone cell", name: "Lost", shapes: [sticky], strokes: [] }));
  // Pen ink of the floss board and the knowledge base's board (chat/ink/, by place), and an empty ink file of the empty LED board.
  put(kb, "chat/ink/scratch-b-floss.json", j({ schemaVersion: 1, id: "ink-1", kind: "ink", space: "scratch:b-floss", item: "floss-pick", marks: [{ id: "m1" }, { id: "m2" }] }));
  put(kb, "chat/ink/scratch-b-kb.json", j({ schemaVersion: 1, id: "ink-2", kind: "ink", space: "scratch:b-kb", marks: [{ id: "m1" }] }));
  put(kb, "chat/ink/test-led--scratch-b-empty-led.json", j({ format: "zhinu-cell-ink", schemaVersion: 1, item: "test-led/test LED", space: "scratch:b-empty-led", overlays: [] }));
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
  for (const k of Object.keys(out)) if (k.startsWith("_kb/local/migrations/kb-v17")) delete out[k];
  return out;
}
const trashIds = (kb: string) => (has(kb, "_kb/local/trash") ? readdirSync(join(kb, "_kb/local/trash")).sort() : []);
const NOW = "2026-12-13T05:00:00.000Z";

describe("migrateKbV17 (Qixi Q0031)", () => {
  it("moves boards with content into their cells, empty ones to the trash, unmatched ones stay", () => {
    const kb = kbAt(16);
    const before = tree(kb);
    const r = migrateKbV17(kb, { now: NOW });
    expect(r.already).toBe(false);
    expect(r.to).toBe(17);
    const where = Object.fromEntries(r.boards.map((b) => [b.file.slice(WB.length + 1), b.to === "cell" ? b.at : b.to]));
    expect(where).toEqual({
      "Board.json": "projects/test/test/views/whiteboard/Board.json",
      "F24 reading.json": "projects/f24-fx24-wiring/F24 FX24 wiring/views/whiteboard/F24 reading.json",
      "Floss pick dimensions.json": "projects/floss-pick/floss-pick/views/whiteboard/Floss pick dimensions.json",
      "Idea 1 (2).json": "projects/rc_filter/rc_filter/views/whiteboard/Idea 1.json",
      "USB Hub.json": "projects/f24-fx24-as-drawn/F24 FX24 as drawn/views/whiteboard/USB Hub.json",
      "Idea 1.json": "trash",
      "Whiteboard 1 (4).json": "trash",
      "Whiteboard 1 (8).json": "trash",
      "Whiteboard 1.json": "left",
      "Lost.json": "left",
    });
    // The one format (v2), no kind or item, the board itself kept (id, strokes, shapes, mmPerUnit, board, provenance).
    const board = JSON.parse(read(kb, "projects/test/test/views/whiteboard/Board.json"));
    expect(board).toMatchObject({ format: WHITEBOARD_FILE_FORMAT, schemaVersion: WHITEBOARD_FILE_SCHEMA_VERSION, id: "b-board", name: "Board", board: true, mmPerUnit: 1, strokes: [stroke] });
    expect(board.item).toBeUndefined();
    expect(board.kind).toBeUndefined();
    const floss = JSON.parse(read(kb, "projects/floss-pick/floss-pick/views/whiteboard/Floss pick dimensions.json"));
    expect(floss.provenance).toEqual({ origin: "ai", by: "claude-opus-5-5" });
    expect(cellWhiteboardOf(floss)?.board.id).toBe("b-floss");
    // The old files are in the backups, byte for byte; pen ink stays in chat/ink/ (by place).
    expect(read(kb, `${V17_BACKUP}/${WB}/Board.json`)).toBe(before[`${WB}/Board.json`]);
    expect(has(kb, "chat/ink/scratch-b-floss.json")).toBe(true);
    // The empty ones: one trash entry, restorable, the files byte for byte.
    const [id] = trashIds(kb);
    const entry = JSON.parse(read(kb, `_kb/local/trash/${id}/entry.json`));
    expect(entry).toMatchObject({ format: "zhinu-trash/1", id, paths: [`${WB}/Idea 1.json`, `${WB}/Whiteboard 1 (4).json`, `${WB}/Whiteboard 1 (8).json`] });
    for (const p of entry.paths) expect(read(kb, `_kb/local/trash/${id}/files/${p}`)).toBe(before[p]);
    // Unmatched stay as they were, and are listed.
    expect(read(kb, `${WB}/Whiteboard 1.json`)).toBe(before[`${WB}/Whiteboard 1.json`]);
    expect(leftoverWhiteboards(kb)).toEqual([`${WB}/Lost.json`, `${WB}/Whiteboard 1.json`]);
    expect(r.notes.some((n) => n.includes("unmatched") && n.includes("Lost.json"))).toBe(true);
    // Every board's bytes exist exactly once outside the backups and the trash, or as the new file.
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    expect(cfg.kbSchemaVersion).toBe(17);
    expect(cfg.kbV17Steps).toEqual(["whiteboard-view"]);
    expect(r.record && has(kb, r.record)).toBe(true);
  });

  it("a name the cell's view already has gets (2); chat/whiteboards/ goes when empty", () => {
    const kb = kbAt(16);
    rmSync(join(kb, `${WB}/Lost.json`));
    rmSync(join(kb, `${WB}/Whiteboard 1.json`));
    put(kb, "projects/test/test/views/whiteboard/Board.json", j({ format: WHITEBOARD_FILE_FORMAT, schemaVersion: 2, id: "other", name: "Board", strokes: [], shapes: [] }));
    migrateKbV17(kb, { now: NOW });
    expect(JSON.parse(read(kb, "projects/test/test/views/whiteboard/Board (2).json")).id).toBe("b-board");
    expect(JSON.parse(read(kb, "projects/test/test/views/whiteboard/Board.json")).id).toBe("other");
    expect(has(kb, WB)).toBe(false);
  });

  it("a second run changes nothing, and unmatched boards stay", () => {
    const kb = kbAt(16);
    migrateKbV17(kb, { now: NOW });
    const after = tree(kb);
    expect(migrateKbV17(kb, { now: "2026-12-13T06:00:00.000Z" }).already).toBe(true);
    // Even with kbV17Steps forgotten, at 17 nothing runs again.
    const cfg = JSON.parse(read(kb, "_kb/kb.json"));
    delete cfg.kbV17Steps;
    put(kb, "_kb/kb.json", j(cfg));
    const again = migrateKbV17(kb, { now: "2026-12-13T06:00:00.000Z" });
    expect(again.already).toBe(true);
    const t = tree(kb);
    delete t["_kb/kb.json"];
    delete after["_kb/kb.json"];
    expect(t).toEqual(after);
  });

  it("an earlier backup is never overwritten: this run's gets its own folder", () => {
    const kb = kbAt(16);
    put(kb, `${V17_BACKUP}/${WB}/Board.json`, "an earlier run's backup\n");
    migrateKbV17(kb, { now: NOW });
    expect(read(kb, `${V17_BACKUP}/${WB}/Board.json`)).toBe("an earlier run's backup\n");
    expect(has(kb, `${V17_BACKUP}-2026-12-13T05-00-00-000Z/${WB}/Board.json`)).toBe(true);
  });

  it("a dry run writes nothing; a base at 15 or made at 17 is untouched", () => {
    const kb = kbAt(16);
    const before = tree(kb);
    const r = migrateKbV17(kb, { now: NOW, dryRun: true });
    expect(r.boards.filter((b) => b.to === "cell")).toHaveLength(5);
    expect(tree(kb)).toEqual(before);
    const old = kbAt(15);
    const t15 = tree(old);
    expect(migrateKbV17(old, { now: NOW }).already).toBe(true);
    expect(tree(old)).toEqual(t15);
    const fresh = kbAt(17);
    expect(migrateKbV17(fresh, { now: NOW }).already).toBe(true);
  });

  it("a symbolic link, a folder or a file that isn't a board in chat/whiteboards/ is left as it is", () => {
    const kb = kbAt(16);
    symlinkSync(join(kb, "_kb/kb.json"), join(kb, `${WB}/link.json`));
    mkdirSync(join(kb, `${WB}/folder.json`));
    put(kb, `${WB}/folder.json/inside.txt`, "x");
    put(kb, `${WB}/broken.json`, "{ not json");
    put(kb, `${WB}/notes.txt`, "mine");
    const r = migrateKbV17(kb, { now: NOW });
    expect(lstatSync(join(kb, `${WB}/link.json`)).isSymbolicLink()).toBe(true);
    expect(has(kb, `${WB}/folder.json`)).toBe(true);
    expect(read(kb, `${WB}/broken.json`)).toBe("{ not json");
    expect(read(kb, `${WB}/notes.txt`)).toBe("mine");
    expect(r.left).toEqual([]);
  });

  it("two cells answering to one name: the board stays", () => {
    const kb = kbAt(16);
    cell(kb, "other", "test");
    migrateKbV17(kb, { now: NOW });
    // "test" is now the folder of two cells (and the id of both): which one is it? Left.
    expect(has(kb, `${WB}/Board.json`)).toBe(true);
  });

  it("a crash after any move or write is finished by the next run, to the same result", () => {
    const clean = kbAt(16);
    migrateKbV17(clean, { now: NOW });
    const want = tree(clean);
    for (let cut = 0; cut < 40; cut++) {
      const kb = kbAt(16);
      let threw = false;
      try {
        migrateKbV17(kb, { now: NOW, _crashAfter: cut });
      } catch (e) {
        threw = true;
        expect((e as Error).message).toMatch(/cut short/);
      }
      if (!threw) break;
      expect(JSON.parse(read(kb, "_kb/kb.json")).kbSchemaVersion).toBe(16);
      const r = migrateKbV17(kb, { now: NOW });
      expect(r.left, `cut ${cut}`).toEqual([]);
      expect(tree(kb), `cut ${cut}`).toEqual(want);
      expect(migrateKbV17(kb).already).toBe(true);
    }
  });

  it("a stroke across places with an anchor on a board counts as its ink: the board isn't empty (batch 35 fix W 5)", () => {
    const kb = kbAt(16);
    const piece = (id: string) => ({ id, points: [{ x: 1, y: 1 }], width: 1, color: "red", tool: "pen" });
    put(kb, "chat/ink/across--acr-123456.json", j({
      format: INK_ACROSS_FORMAT, schemaVersion: INK_ACROSS_SCHEMA_VERSION, id: "acr-123456", by: "Ben", at: NOW, origin: "human", items: [],
      anchors: [
        { space: { type: "scratch", page: "b-empty-piston" }, name: "the whiteboard", piece: piece("acr-123456.1"), touches: [], marks: [] },
        { space: { type: "sheet", path: "/root" }, name: "sheet /root", piece: piece("acr-123456.2"), touches: [], marks: [] },
      ],
    }));
    const r = migrateKbV17(kb, { now: NOW });
    expect(r.boards.find((b) => b.file === `${WB}/Whiteboard 1 (4).json`)).toMatchObject({ to: "cell", at: "projects/piston/piston-assembly/views/whiteboard/Whiteboard 1.json" });
    expect(r.boards.find((b) => b.file === `${WB}/Whiteboard 1 (8).json`)?.to).toBe("trash");
  });

  it("a name that is one cell's now and another's before is ambiguous: the board stays, recorded (fix W 6)", () => {
    const kb = kbAt(16);
    // "rc_filter" is a cell's folder now, and a name the as-drawn cell had before.
    put(kb, "_kb/local/migrations/projects-2027.json", j({ moved: [{ from: "items/rc_filter", to: "projects/f24-fx24-as-drawn/F24 FX24 as drawn" }] }));
    const r = migrateKbV17(kb, { now: NOW });
    expect(has(kb, `${WB}/Idea 1 (2).json`)).toBe(true);
    expect(r.boards.find((b) => b.file === `${WB}/Idea 1 (2).json`)).toMatchObject({ to: "left" });
    expect(r.boards.find((b) => b.file === `${WB}/Idea 1 (2).json`)?.why).toMatch(/had before/);
  });

  it("a cell's views/ that is a symbolic link: its board stays (fix W 3)", () => {
    const kb = kbAt(16);
    const outside = mkdtempSync(join(tmpdir(), "kb-v17-outside-"));
    dirs.push(outside);
    symlinkSync(outside, join(kb, "projects/test/test/views"));
    const r = migrateKbV17(kb, { now: NOW });
    expect(has(kb, `${WB}/Board.json`)).toBe(true);
    expect(readdirSync(outside)).toEqual([]);
    expect(r.boards.find((b) => b.file === `${WB}/Board.json`)?.to).toBe("left");
  });

  it("the trash entry says the migration moved the files, whoever ran it; a run cut short lists its boards when finished (fix W 7)", () => {
    const kb = kbAt(16);
    migrateKbV17(kb, { now: NOW, by: "Ben" });
    const [id] = trashIds(kb);
    const entry = JSON.parse(read(kb, `_kb/local/trash/${id}/entry.json`));
    expect(entry).toMatchObject({ by: "zhinu kb migrate", origin: "human" });
    expect(entry.why).toMatch(/zhinu kb migrate.*\(run by Ben\)/);
    // Cut short after every move and write was planned but few done: the finishing run's record has every board.
    const cut = kbAt(16);
    expect(() => migrateKbV17(cut, { now: NOW, _crashAfter: 3 })).toThrow(/cut short/);
    const r = migrateKbV17(cut, { now: NOW });
    expect(r.steps[0]?.resumed).toBe(true);
    const where = Object.fromEntries(r.boards.map((b) => [b.file.slice(WB.length + 1), b.to]));
    expect(where).toMatchObject({ "Board.json": "cell", "F24 reading.json": "cell", "Floss pick dimensions.json": "cell", "Idea 1 (2).json": "cell", "USB Hub.json": "cell", "Idea 1.json": "trash", "Whiteboard 1 (4).json": "trash", "Whiteboard 1 (8).json": "trash" });
    const rec = JSON.parse(read(cut, r.record!));
    expect(rec.boards.filter((b: { to: string }) => b.to === "cell")).toHaveLength(5);
  });
});
