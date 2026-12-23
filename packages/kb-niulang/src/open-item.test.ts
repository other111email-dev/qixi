/**
 * Opening an item asks only for that item (batch 41 n2, F4–F6), on a copy of the ECC83 knowledge base:
 * - `items.list` reads Niulang's files only: no index, no Zhinü design loaded, and the same answer as from a full open;
 * - boards are read when first asked for (`LazyBoards`), and every one is read by a full open;
 * - `refUsers` in one pass answers what the one-ref-at-a-time version did;
 * - `measurements.get` of an item with none places no bodies (no item.get / assembly.get, no full open);
 * - item.get / assembly.get answers unchanged in the fields the page uses.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { clearDesignCache, designCacheStats } from "@zhinu/kb-zhinu";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeHandlers } from "./handlers.ts";
import { LazyBoards, loadNiulang, openNiulangKb, refUsers, refUsersOneByOne } from "./kb.ts";

const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const PART = "ecc83-enclosure";
const ASM = "ecc83-in-enclosure";
const BOARD = "ecc83-pp";
type H = ReturnType<typeof makeHandlers>;
const statsOf = (h: H) => (h as unknown as { keptStats(): { reads: number; kept: number; dataReads: number } }).keptStats();

let root = "";
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "niulang-open-item-"));
  cpSync(FIXTURE, root, { recursive: true });
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("items.list without the knowledge base's index (F4)", () => {
  it("reads Niulang's files only: no full open, no Zhinü design loaded", async () => {
    clearDesignCache();
    const h = makeHandlers(root, { writerKind: "human" });
    const rows = await h["items.list"]({});
    expect(rows.map((r) => r.id)).toContain(PART);
    expect(statsOf(h)).toMatchObject({ reads: 0, dataReads: 1 });
    const z = designCacheStats();
    expect(z.hits + z.misses).toBe(0);
    // Again: kept.
    await h["items.list"]({});
    expect(statsOf(h)).toMatchObject({ reads: 0, dataReads: 1 });
  });

  it("answers what it answered from a full open, and the full open reuses what it read", async () => {
    const fresh = makeHandlers(root, { writerKind: "human" });
    const listed = await fresh["items.list"]({});
    await fresh["item.get"]({ item: PART }); // the full open, handed items.list's data
    expect(statsOf(fresh)).toMatchObject({ reads: 1, dataReads: 1 });
    const again = await fresh["items.list"]({}); // now from the full open's data
    expect(again).toEqual(listed);
    // A board item whose board reads has no noBody; the ECC83 board is KiCad's demo, read in place.
    const board = listed.find((r) => r.id === BOARD);
    if (board) expect("noBody" in board).toBe(!(await fresh["item.get"]({ item: BOARD })).board);
  });

  it("an outside change is seen by the next items.list", async () => {
    const h = makeHandlers(root, { writerKind: "human" });
    await h["items.list"]({});
    const readme = join(root, "projects/ecc83-pp/ecc83-enclosure/README.md");
    const before = readFileSync(readme, "utf8");
    try {
      writeFileSync(readme, before.replace(/^title: .*$/m, "title: Enclosure renamed outside"));
      const rows = await h["items.list"]({});
      expect(rows.find((r) => r.id === PART)?.title).toBe("Enclosure renamed outside");
      expect(statsOf(h).dataReads).toBe(2);
    } finally {
      writeFileSync(readme, before);
    }
  });
});

describe("boards read when first asked for", () => {
  it("loadNiulang reads no board; get reads that one; a full open reads them all", async () => {
    const d = loadNiulang(root);
    const boards = d.boards as LazyBoards;
    expect(boards).toBeInstanceOf(LazyBoards);
    const pending = boards.pending;
    if (!pending) return; // no board item with a board file on this machine (KiCad's demos not installed)
    boards.get(BOARD);
    expect(boards.pending).toBe(pending - 1);
    const { data } = await openNiulangKb(root, { data: d });
    expect((data.boards as LazyBoards).pending).toBe(0);
    expect(data).toBe(d);
  });

  it("iterating, size and has read the boards as a plain map would hold them", () => {
    const b = new LazyBoards();
    let reads = 0;
    const board = { footprints: [] } as unknown as Parameters<LazyBoards["set"]>[1];
    b.later("a", () => (reads++, board));
    b.later("bad", () => (reads++, undefined));
    expect(reads).toBe(0);
    expect(b.has("a")).toBe(true);
    expect(reads).toBe(1);
    expect(b.has("bad")).toBe(false);
    expect(b.size).toBe(1);
    expect([...b.keys()]).toEqual(["a"]);
    expect(reads).toBe(2);
    b.later("c", () => (reads++, board));
    expect([...b].map(([k]) => k)).toEqual(["a", "c"]);
    expect(b.pending).toBe(0);
  });
});

describe("refUsers in one pass (F5)", () => {
  it("answers what one ref at a time answered, for every ref", async () => {
    const { kb, data } = await openNiulangKb(root);
    const ids = [...data.refs.keys()];
    expect(ids.length).toBeGreaterThan(5);
    const one = refUsersOneByOne(kb.index, ids);
    expect(Object.keys(one).length).toBeGreaterThan(0); // the fixture has refs something uses
    expect(refUsers(kb.index, ids)).toEqual(one);
    expect(refUsers(kb.index, [...ids, ids[0]!])).toEqual(one); // a ref asked twice
  });
});

describe("item.get and assembly.get answer what the page draws, unchanged", () => {
  it("the page's fields of item.get and assembly.get", async () => {
    const h = makeHandlers(root, { writerKind: "human" });
    const v = await h["item.get"]({ item: PART });
    // What the viewer and panels read: the item, each body's id, STEP, refs (id, name, faces, geometry, lost, about,
    // aliases, role, provenance.by) and users.
    const page = (x: typeof v) => ({
      item: { id: x.item.id, title: x.item.title, cellKind: x.item.cellKind },
      dir: x.dir,
      bodies: x.bodies.map((b) => ({ body: b.body.id, step: b.step, refs: b.refs.map((r) => ({ id: r.id, name: r.name, aliases: r.aliases, role: r.role, geometry: r.geometry, faces: r.faces, lost: !!r.lost, about: r.about, by: r.provenance?.by })), refUsers: b.refUsers ?? {} })),
      board: !!x.board,
    });
    expect(page(v)).toMatchSnapshot();
    const a = await h["assembly.get"]({ item: ASM });
    // The board instance's board is KiCad's ecc83 demo, read in place (fixture.ts, `_kb/local/cells.json`): with KiCad's
    // demos hidden or not installed (scripts/standalone-check.sh) it reads as no board, as it did before n2 (a "board
    // file … isn't there" problem). The snapshot is the answer with the demo there; without it, that one field is false.
    const demo = existsSync((JSON.parse(readFileSync(join(root, "_kb/local/cells.json"), "utf8")) as Record<string, { board: { kicadPcb: string } }>)[BOARD]!.board.kicadPcb);
    const instances = a.instances.map((i) => ({ id: i.id, item: i.view.item.id, bodies: i.view.bodies.map((b) => b.body.id), refs: i.view.bodies.reduce((n, b) => n + b.refs.length, 0), users: i.view.bodies.reduce((n, b) => n + Object.keys(b.refUsers ?? {}).length, 0), board: !!i.view.board }));
    if (!demo) {
      expect(instances.filter((i) => i.board)).toEqual([]);
      for (const i of instances) if (i.item === BOARD) i.board = true; // as with the demo there, for the snapshot
    }
    expect(instances).toMatchSnapshot();
  });
});

describe("measurements.get with none kept (F6)", () => {
  it("places no bodies: no item.get or assembly.get, no full open", async () => {
    const h = makeHandlers(root, { writerKind: "human" });
    expect(await h["measurements.get"]({ item: PART })).toEqual([]);
    expect(await h["measurements.get"]({ item: ASM })).toEqual([]);
    expect(statsOf(h)).toMatchObject({ reads: 0, dataReads: 1 });
    await expect(h["measurements.get"]({ item: "no-such-item" })).rejects.toThrow(/no item "no-such-item" to measure/);
  });

  it("one kept: measured as before, and measuring without show leaves the file alone", async () => {
    const h = makeHandlers(root, { writerKind: "human" });
    const v = await h["item.get"]({ item: PART });
    const ref = v.bodies.flatMap((b) => b.refs).find((r) => !r.lost && r.geometry.type === "plane");
    expect(ref).toBeDefined();
    const plain = await h.measure({ item: PART, a: { ref: ref!.id }, by: "Ben" });
    expect(await h["measurements.get"]({ item: PART })).toEqual([]);
    const kept = await h.measure({ item: PART, a: { ref: ref!.id }, show: true, by: "Ben" });
    expect(kept.text).toBe(plain.text);
    const list = await h["measurements.get"]({ item: PART });
    expect(list.map((k) => [k.id, k.state, k.text])).toEqual([[kept.kept!.id, "ok", plain.text]]);
    await h["measurements.clear"]({ item: PART, by: "Ben" });
    expect(await h["measurements.get"]({ item: PART })).toEqual([]);
  });
});
