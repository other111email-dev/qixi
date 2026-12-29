/**
 * F2's step of night B's migration (batch 27 e17, D0483): a cell's layout view from `layout.json` (+ proposals,
 * numbered history, the schematic's layout settings) to `layout.jsonl`. Ids on every object, fills and unchanged
 * footprint copies to `derived/`, a footprint changed on the board made a project cell the board names by id, proposals
 * to `chat/`, history by month, old files backed up; crash-safe, and a second run does nothing.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Cell, type Layout, layoutFromLines, LAYOUT_SCHEMA_VERSION, topCell } from "@zhinu/board";
import { clockAmpBoard, gf180DemoLayout } from "@zhinu/board/testing";
import { readJsonl } from "@zhinu/kb";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { migrateKbV7 } from "./kb-v7.ts";
import { setLayoutFootprintSource } from "./layout-v7.ts";

const tmps: string[] = [];
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});
afterEach(() => setLayoutFootprintSource(undefined));
const put = (kb: string, rel: string, text: string) => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const read = (kb: string, rel: string) => readFileSync(join(kb, rel), "utf8");
const CELL = "projects/amp/clock-amp";
const VIEW = `${CELL}/views/layout`;

function kbWithBoard(): string {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-layout-v7-"));
  tmps.push(kb);
  put(kb, "_kb/kb.json", `${JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 6, name: "T", kbV6Steps: ["kb-local"] }, null, 2)}\n`);
  put(kb, `${CELL}/README.md`, "---\nid: clock amp\nkind: cell\nschemaVersion: 3\ntitle: clock amp\n---\n\n# clock amp\n");
  put(kb, `${CELL}/views/schematic/project.json`, "{}\n");
  put(kb, `${CELL}/views/schematic/layout.json`, `${JSON.stringify({ placements: {}, settings: { copperOz: 1, layers: 4 } }, null, 2)}\n`);
  put(kb, `${VIEW}/layout.json`, JSON.stringify({ ...clockAmpBoard(), layoutSchemaVersion: 7 }));
  put(kb, `${VIEW}/proposals.json`, JSON.stringify([{ id: "2567e6f5", parts: [], ops: [] }], null, 1));
  const actor = { kind: "agent", id: "c1", model: "claude-opus-5-5", onBehalfOf: "Ben" };
  put(kb, `${VIEW}/history.jsonl`, [
    { n: 1, at: "2026-11-28T01:48:19.977Z", actor, kind: "start", text: "Started the board" },
    { n: 2, at: "2026-11-28T01:48:20.038Z", actor, kind: "edit", text: "J1 at (50, 3) mm", why: "place by schematic" },
    { n: 3, at: "2026-12-01T09:00:00.000Z", actor: { kind: "human", id: "Ben" }, kind: "kept", text: "Kept 1 edit", proposal: "2567e6f5" },
  ].map((e) => JSON.stringify(e)).join("\n") + "\n");
  return kb;
}

/** The migrated board, put back together from its files (as the server's store does). */
function readBack(kb: string) {
  const doc = readJsonl(read(kb, `${VIEW}/layout.jsonl`), {}, {});
  const technology = JSON.parse(read(kb, `${VIEW}/technology.json`));
  const cached = (JSON.parse(read(kb, `${VIEW}/derived/footprints.json`)) as { cells: Cell[] }).cells;
  const own: Cell[] = [];
  for (const o of doc.objects) {
    const name = o.kind === "instance" ? String(o.cell) : "";
    if (!name || cached.some((c) => c.name === name) || own.some((c) => c.name === name) || doc.objects.some((x) => x.kind === "cell" && x.name === name)) continue;
    const pdir = `projects/amp/${name}/views/layout`;
    const pd = readJsonl(read(kb, `${pdir}/layout.jsonl`));
    const t = layoutFromLines(pd.header, pd.objects, { technology: JSON.parse(read(kb, `${pdir}/technology.json`)), cells: [] });
    own.push(topCell(t));
  }
  const fills = (JSON.parse(read(kb, `${VIEW}/derived/fills.json`)) as { fills: Record<string, never> }).fills;
  return { doc, db: layoutFromLines(doc.header, doc.objects, { technology, cells: [...cached, ...own], fills }) };
}
const strip = (v: unknown) => JSON.parse(JSON.stringify(v, (k, x) => (k === "id" || k === "ord" ? undefined : x)));

describe("kb v7 layout step (D0483)", () => {
  it("writes layout.jsonl, technology.json, derived/, chat/ proposals and history months; backs up the old files", () => {
    const kb = kbWithBoard();
    const before = clockAmpBoard();
    const m = migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    expect(m.steps.map((s) => s.id)).toContain("layout");
    const { doc, db } = readBack(kb);
    expect(doc.header).toMatchObject({ kind: "layout", schemaVersion: LAYOUT_SCHEMA_VERSION, unit: "nm", technology: { id: before.technology.id }, top: before.top, settings: { copperOz: 1, layers: 4 } });
    // Every object has an id, in its old order; no fills in the file.
    expect(doc.objects.every((o) => typeof o.id === "string")).toBe(true);
    expect(read(kb, `${VIEW}/layout.jsonl`)).not.toMatch(/"fills"/);
    expect(strip(topCell(db))).toEqual(strip(topCell(before)));
    // Old files backed up, nothing deleted.
    for (const f of [`${VIEW}/layout.json`, `${VIEW}/proposals.json`, `${VIEW}/history.jsonl`, `${CELL}/views/schematic/layout.json`]) {
      expect(existsSync(join(kb, f))).toBe(false);
      expect(existsSync(join(kb, "_kb/local/backups/kb-v7", f))).toBe(true);
    }
    // Proposals: the person's drafts in chat/.
    expect(JSON.parse(read(kb, "chat/proposals/layout/clock amp.json"))).toEqual([{ id: "2567e6f5", parts: [], ops: [] }]);
    // History by month: ids time + 4 letters, `by` the actor, no `n`.
    expect(readdirSync(join(kb, VIEW, "history")).sort()).toEqual(["2026-11.jsonl", "2026-12.jsonl"]);
    const nov = read(kb, `${VIEW}/history/2026-11.jsonl`).trim().split("\n").map((l) => JSON.parse(l));
    expect(nov.map((e) => e.id)).toEqual([expect.stringMatching(/^2026-11-28T01:48:19Z-[0-9a-z]{4}$/), expect.stringMatching(/^2026-11-28T01:48:20Z-[0-9a-z]{4}$/)]);
    expect(nov[0]).not.toHaveProperty("n");
    expect(nov[1]).toMatchObject({ by: { model: "claude-opus-5-5" }, why: "place by schematic" });
    // Without a footprint library here, the copies are kept in layout.jsonl (tracked), said; nothing only in derived/.
    expect(m.notes.join(" ")).toMatch(/kept in layout.jsonl \(no footprint library here/);
    expect(doc.objects.filter((o) => o.kind === "cell")).toHaveLength(before.cells.length - 1);
    expect(JSON.parse(read(kb, `${VIEW}/derived/footprints.json`)).cells).toEqual([]);
    // A second run does nothing.
    expect(migrateKbV7(kb).already).toBe(true);
  });

  it("an unchanged footprint stays a cache; one changed on the board becomes a project cell the board names by id", () => {
    const kb = kbWithBoard();
    const before = clockAmpBoard();
    const lib = new Map(before.cells.filter((c) => c.name !== before.top).map((c) => [c.libId ?? c.name, c]));
    const changed = [...lib.keys()][0]!;
    // The library's version of `changed` differs (a pad moved on the board, as KiCad's "edit footprint on board").
    setLayoutFootprintSource((libId) => {
      const c = lib.get(libId);
      if (!c || libId !== changed) return c;
      return { ...c, pads: c.pads!.map((p, i) => (i === 0 ? { ...p, at: { x: p.at.x + 100_000, y: p.at.y } } : p)) };
    });
    const m = migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    const note = m.notes.find((n) => n.includes(`sub-cell ${changed} → its own cell projects/amp/`))!;
    expect(note).toMatch(/differs from the library's .* \(changed on this board\)/);
    const id = /its own cell projects\/amp\/([^ ]+) /.exec(note)![1]!;
    expect(id).toMatch(/^clock-amp-/);
    expect(read(kb, `projects/amp/${id}/README.md`)).toMatch(new RegExp(`id: ${id}`));
    const { doc, db } = readBack(kb);
    const users = doc.objects.filter((o) => o.kind === "instance" && o.cell === id);
    expect(users.length).toBe(topCell(before).instances.filter((i) => i.cell === changed).length);
    const cached = (JSON.parse(read(kb, `${VIEW}/derived/footprints.json`)) as { cells: Cell[] }).cells.map((c) => c.name);
    expect(cached).not.toContain(changed);
    expect(cached.length).toBe(lib.size - 1);
    // The board's footprint as it was (not the library's), now from the project cell.
    const own = db.cells.find((c) => c.name === id)!;
    expect(strip({ ...own, name: "" })).toEqual(strip({ ...before.cells.find((c) => c.name === changed)!, name: "" }));
  });

  it("is crash-safe: cut short, the next run finishes the same plan", () => {
    const kb = kbWithBoard();
    expect(() => migrateKbV7(kb, { now: "2026-12-06T22:00:00Z", _crashAfter: 3 })).toThrow(/cut short/);
    migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    const done = kbWithBoard();
    migrateKbV7(done, { now: "2026-12-06T22:00:00Z" });
    for (const f of ["layout.jsonl", "technology.json", "derived/fills.json", "derived/footprints.json", "history/2026-11.jsonl"]) expect(read(kb, `${VIEW}/${f}`)).toBe(read(done, `${VIEW}/${f}`));
  });

  it("a cell with only the schematic's layout settings gets a header-only layout.jsonl", () => {
    const kb = kbWithBoard();
    rmSync(join(kb, VIEW), { recursive: true });
    migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    const doc = readJsonl(read(kb, `${VIEW}/layout.jsonl`));
    expect(doc.header).toEqual({ kind: "layout", schemaVersion: LAYOUT_SCHEMA_VERSION, unit: "nm", settings: { copperOz: 1, layers: 4 } });
    expect(doc.objects).toEqual([]);
  });

  it("a layout.jsonl holding only the schematic's settings is merged with the old layout.json, not left hiding it", () => {
    const kb = kbWithBoard();
    put(kb, `${VIEW}/layout.jsonl`, '{"kind":"layout","schemaVersion":8,"unit":"nm","settings":{"copperOz":2}}\n');
    const m = migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    expect(m.notes.join(" ")).toMatch(/merged with the old layout.json/);
    const { doc, db } = readBack(kb);
    expect(doc.header).toMatchObject({ top: "board", settings: { copperOz: 2 } });
    expect(topCell(db).instances.length).toBe(topCell(clockAmpBoard()).instances.length);
    expect(existsSync(join(kb, "_kb/local/backups/kb-v7", VIEW, "layout.json"))).toBe(true);
  });

  it("an IC layout three levels deep keeps its hierarchy, whole, in layout.jsonl (no project cell per block)", () => {
    const kb = kbWithBoard();
    const db = gf180DemoLayout();
    const layer = db.technology.layers.find((l) => l.role === "conductor")!.id;
    const box = (x: number) => ({ layer, purpose: "drawing", geom: { type: "polygon", points: [{ x, y: 0 }, { x: x + 100, y: 0 }, { x: x + 100, y: 100 }], width: 0, filled: true } });
    const inst = (name: string, cell: string, x: number, extra = {}) => ({ name, cell, at: { x, y: 0 }, rotation: 0, mirror: false, mag: 1, ...extra });
    const three = { ...db, top: "top", cells: [
      { name: "nmos", shapes: [box(0)], instances: [] },
      { name: "inv", shapes: [box(500)], instances: [inst("M1", "nmos", 0, { array: { cols: 4, rows: 2, col: { x: 400, y: 0 }, row: { x: 0, y: 400 } } })] },
      { name: "top", shapes: [box(-100)], instances: [inst("I1", "inv", 0), inst("I2", "inv", 5000)] },
    ] } as unknown as Layout;
    put(kb, `${VIEW}/layout.json`, JSON.stringify({ ...three, layoutSchemaVersion: 7 }));
    setLayoutFootprintSource(() => undefined);
    const m = migrateKbV7(kb, { now: "2026-12-06T22:00:00Z" });
    expect(m.notes.join(" ")).toMatch(/2 sub-cells with no library behind them kept in layout.jsonl/);
    expect(readdirSync(join(kb, "projects/amp"))).toEqual(["clock-amp"]);
    const { db: back } = readBack(kb);
    expect(strip(back.cells.find((c) => c.name === "inv"))).toEqual(strip(three.cells.find((c) => c.name === "inv")));
    expect(strip(back.cells.find((c) => c.name === "nmos"))).toEqual(strip(three.cells.find((c) => c.name === "nmos")));
    expect(topCell(back).instances.map((i) => i.cell)).toEqual(["inv", "inv"]);
  });
});
