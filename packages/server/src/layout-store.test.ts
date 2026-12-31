/**
 * The layout view on disk (batch 27 e17, D0483): `layout.jsonl` + `technology.json` + `derived/`, through the store
 * every reader and writer uses. Round trips of PCB and IC layouts, ids on every object, open → save without a change
 * → no diff, fills derived and deterministic, a unit the reader doesn't know refused, the schematic's settings in the
 * header, proposals in the person's chat/, history by month.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillZones, orderKeyBetween, orderKeysBetween, LAYOUT_JSONL_SPEC, type Layout, layoutToLines, resolveRules, topCell } from "@zhinu/board";
import { clockAmpBoard, gf180DemoLayout, opampBoard, opampPlane, testLedBoard } from "@zhinu/board/testing";
import { JSONL_FORMATS, jsonlSpecFor, mergeJsonl, readJsonl } from "@zhinu/kb";
import { afterAll, describe, expect, it } from "vitest";
import {
  appendLayoutHistory, hasLayout, layoutProposalsPath, projectLayoutFromHeader, projectLayoutToHeader, readLayoutHistory, readLayoutPath, readLayoutPathPours, readLayoutProposals, readLayoutView, writeLayoutProposals, writeLayoutView,
} from "./layout-store.ts";
import { poursForFab } from "./pour-state.ts";

const tmps: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "zhinu-layout-store-"));
  tmps.push(d);
  return d;
};
afterAll(() => {
  for (const d of tmps) rmSync(d, { recursive: true, force: true });
});
const read = (p: string) => readFileSync(p, "utf8");
/** The layout as data, ids and defaults aside (what a round trip must keep). */
const strip = (db: Layout) => JSON.parse(JSON.stringify({ ...db, cells: [...db.cells].sort((a, b) => (a.name < b.name ? -1 : 1)) }, (k, v) => (k === "id" || k === "ord" ? undefined : v)));

/** An IC layout three levels deep: top places two blocks; a block places transistors in an array; a transistor has shapes. */
function threeLevels(): Layout {
  const db = gf180DemoLayout();
  const layer = db.technology.layers.find((l) => l.role === "conductor")!.id;
  const box = (x: number) => ({ layer, purpose: "drawing" as const, geom: { type: "polygon" as const, points: [{ x, y: 0 }, { x: x + 100, y: 0 }, { x: x + 100, y: 100 }], width: 0, filled: true } });
  const cells = [
    { name: "nmos", shapes: [box(0), box(200)], instances: [] },
    { name: "inv", shapes: [box(500)], instances: [{ name: "M1", cell: "nmos", at: { x: 0, y: 0 }, rotation: 0, mirror: false, mag: 1, array: { cols: 4, rows: 2, col: { x: 400, y: 0 }, row: { x: 0, y: 400 } } }] },
    { name: "top", shapes: [box(-100)], instances: [{ name: "I1", cell: "inv", at: { x: 0, y: 0 }, rotation: 0, mirror: false, mag: 1 }, { name: "I2", cell: "inv", at: { x: 5000, y: 0 }, rotation: 90, mirror: true, mag: 1 }] },
  ];
  return { ...db, top: "top", cells: cells as Layout["cells"] };
}

/** opamp with a filled plane: zones and their fills, vias, tracks. */
function filledBoard(): Layout {
  const db = opampBoard();
  topCell(db).zones = [opampPlane("GND", "B.Cu")];
  return fillZones(db, resolveRules(db)).db;
}

describe("layout.jsonl (D0483)", () => {
  it("the spec @zhinu/kb uses for layout.jsonl is the board's", () => {
    expect(JSONL_FORMATS["layout.jsonl"]).toEqual(JSON.parse(JSON.stringify(LAYOUT_JSONL_SPEC)));
  });

  for (const [name, make] of [["clock amp (PCB, footprints)", clockAmpBoard], ["test LED", () => testLedBoard()], ["opamp with a filled plane", filledBoard], ["GF180 demo (IC, arrays)", () => gf180DemoLayout()]] as const) {
    it(`${name}: written and read back the same; a second save changes nothing`, () => {
      const view = join(tmp(), "views", "layout");
      const db = make();
      const saved = writeLayoutView(view, db);
      // Every top-cell object has an id; sub-cells aren't in the file.
      const top = topCell(saved);
      for (const o of [...top.shapes, ...top.instances, ...(top.vias ?? []), ...(top.zones ?? []), ...(top.pins ?? []), ...(top.pads ?? [])]) expect(o.id).toBeTruthy();
      const text = read(join(view, "layout.jsonl"));
      const doc = readJsonl(text);
      expect(doc.header).toMatchObject({ kind: "layout", schemaVersion: 11, unit: "nm", technology: { id: db.technology.id } });
      expect(doc.objects.every((o) => !("fills" in o))).toBe(true);
      expect(doc.objects.map((o) => o.kind).filter((k) => ["track", "footprint"].includes(String(k)))).toEqual([]);
      const back = readLayoutView(view, { refill: false }).db!;
      expect(strip(back)).toEqual(strip(saved));
      expect(strip(back)).toEqual(strip(db));
      // Open → save without a change → no diff.
      writeLayoutView(view, back);
      expect(read(join(view, "layout.jsonl"))).toBe(text);
      expect(hasLayout(view)).toBe(true);
    });
  }

  it("an instance's pcb record is on its line; defaults are left out", () => {
    const parts = layoutToLines(clockAmpBoard());
    const inst = parts.objects.find((o) => o.kind === "instance")!;
    expect(inst.pcb).toBeTruthy();
    const view = join(tmp(), "views", "layout");
    writeLayoutView(view, clockAmpBoard());
    const line = read(join(view, "layout.jsonl")).split("\n").find((l) => l.includes('"kind":"instance"'))!;
    expect(line).not.toMatch(/"mirror":false|"mag":1|"dnp":false|"testPoint":false/);
  });

  it("ids are the same every time (a read of the old file)", () => {
    const a = layoutToLines(clockAmpBoard()).objects.map((o) => o.id);
    const b = layoutToLines(clockAmpBoard()).objects.map((o) => o.id);
    expect(a).toEqual(b);
  });

  it("keeps each list's order through a save and a reload, whatever the ids (review: KiCad uuids, s<n> after s00000n)", () => {
    const view = join(tmp(), "views", "layout");
    const db = opampBoard();
    const top = topCell(db);
    // Ids that sort differently from the order: as a command's `s2` after migrated `s000001`, KiCad zone uuids.
    const ids = ["s000000", "s000001", "s2", "a-first-by-id"];
    top.shapes = ids.map((id, i) => ({ ...top.shapes[0]!, id, layer: i % 2 ? "B.SilkS" : "F.SilkS" }));
    top.zones = [{ ...opampPlane("GND", "B.Cu"), id: "ffff-kicad-uuid" }, { ...opampPlane("VCC", "F.Cu"), id: "0000-kicad-uuid" }];
    const order = (d: Layout) => ({ shapes: topCell(d).shapes.map((x) => x.id), zones: topCell(d).zones!.map((z) => z.id) });
    const want = order(db);
    const saved = writeLayoutView(view, db);
    expect(order(readLayoutView(view, { refill: false }).db!)).toEqual(want);
    // An insert in the middle: only its own line changes, and it reads back in its place.
    const before = read(join(view, "layout.jsonl")).split("\n");
    const t = topCell(saved);
    t.shapes.splice(1, 0, { ...t.shapes[0]!, id: undefined, ord: undefined, layer: t.shapes[0]!.layer });
    const again = writeLayoutView(view, saved);
    const after = read(join(view, "layout.jsonl")).split("\n");
    expect(after.filter((l) => !before.includes(l))).toHaveLength(1);
    const ids2 = order(again).shapes;
    expect(ids2).toEqual([ids[0], expect.any(String), ...ids.slice(1)]);
    expect(order(readLayoutView(view, { refill: false }).db!).shapes).toEqual(ids2);
  });

  it("order keys: between any two, short when made in bulk", () => {
    expect(orderKeyBetween("", undefined) < "z").toBe(true);
    for (const [a, b] of [["", "1"], ["a", "b"], ["a", "a1"], ["az", "b"], ["0001", "0002"]] as const) {
      const k = orderKeyBetween(a, b);
      expect(a < k && k < b).toBe(true);
      expect(k.endsWith("0")).toBe(false);
    }
    const keys = orderKeysBetween("", undefined, 10_000);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
    expect(Math.max(...keys.map((k) => k.length))).toBeLessThanOrEqual(8);
  });

  it("an object copied with its id (an edit that duplicated it) gets a new id on save", () => {
    const view = join(tmp(), "views", "layout");
    const saved = writeLayoutView(view, testLedBoard());
    const top = topCell(saved);
    top.instances.push({ ...top.instances[0]!, name: "J9" });
    const again = writeLayoutView(view, saved);
    const ids = topCell(again).instances.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe(top.instances[0]!.id);
  });

  it("fills are derived: gone, they are rebuilt, and refilling twice gives the same fills", () => {
    const view = join(tmp(), "views", "layout");
    const db = filledBoard();
    writeLayoutView(view, db);
    const want = topCell(db).zones!.map((z) => z.fills);
    rmSync(join(view, "derived", "fills.json"));
    const r1 = readLayoutView(view);
    expect(r1.notes.join(" ")).toMatch(/refilled 1 zone/);
    expect(topCell(r1.db!).zones!.map((z) => z.fills)).toEqual(want);
    const c1 = read(join(view, "derived", "fills.json"));
    rmSync(join(view, "derived", "fills.json"));
    readLayoutView(view);
    expect(read(join(view, "derived", "fills.json"))).toBe(c1);
  });

  it("a stale fill (the zone changed in the file) is rebuilt, not used", () => {
    const view = join(tmp(), "views", "layout");
    writeLayoutView(view, filledBoard());
    const f = join(view, "layout.jsonl");
    writeFileSync(f, read(f).split("\n").map((l) => (l.includes('"kind":"zone"') ? JSON.stringify({ ...JSON.parse(l), clearance: 612345 }) : l)).join("\n"));
    expect(readLayoutView(view).notes.join(" ")).toMatch(/refilled 1 zone/);
  });

  it("a pour that can't be filled is said, tried again at each reading, and not made without its copper", () => {
    const view = join(tmp(), "views", "layout"), fills = join(view, "derived", "fills.json");
    // Two outlines with edges of over 200 mm, 3 nm apart: too long for the arithmetic, so they don't join.
    const near = [
      [{ x: 19763125, y: -113744856 }, { x: 239797507, y: 41437680 }, { x: 201175494, y: 96200099 }, { x: -18858889, y: -58982438 }],
      [{ x: 19763123, y: -113744859 }, { x: 203631916, y: 15931357 }, { x: 88465871, y: -24290633 }],
    ];
    const db = filledBoard();
    topCell(db).zones!.push(...near.map((outline) => ({ net: "N", layers: ["F.Cu"], fills: [], outline })));
    writeLayoutView(view, db);
    rmSync(fills);
    for (let k = 0; k < 2; k++) {
      const r = readLayoutView(view);
      expect(r.unfilled).toHaveLength(2);
      expect(r.notes.join(" ")).toMatch(/couldn't be filled/);
      expect(topCell(r.db!).zones!.map((z) => z.fills.length > 0)).toEqual([true, false, false]);
      expect(Object.keys(JSON.parse(read(fills)).fills)).toHaveLength(1);
      // Saved after some other edit: still not taken as a pour without copper.
      writeLayoutView(view, r.db!);
    }
    expect(() => readLayoutPath(view)).toThrow(/copper would be missing.*Zone 2/s);
  });

  it("a pour filled while reading makes old the one that kept clear of what was there before (batch 47 item 4)", () => {
    const view = join(tmp(), "views", "layout"), fills = join(view, "derived", "fills.json");
    const db = filledBoard(), zones = topCell(db).zones!, gnd = zones[0]!;
    const xs = gnd.outline!.map((p) => p.x), ys = gnd.outline!.map((p) => p.y);
    const at = (v: number[], f: number) => Math.round(Math.min(...v) + f * (Math.max(...v) - Math.min(...v)));
    const [x0, x1, y0, y1] = [at(xs, 0.3), at(xs, 0.7), at(ys, 0.3), at(ys, 0.7)];
    // VCC, above GND and inside it, couldn't be filled when GND was: GND runs all over it, and only GND was kept.
    zones.push({ id: "zvcc", net: "VCC", layers: [...gnd.layers], fills: [], priority: (gnd.priority ?? 0) + 1, outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
    writeLayoutView(view, db, { pours: (d) => Object.fromEntries(topCell(d).zones!.map((z) => [z.id!, z.id === "zvcc" ? "failed" as const : "current" as const])) });
    const f = JSON.parse(read(fills));
    writeFileSync(fills, JSON.stringify({ ...f, fills: Object.fromEntries(Object.entries(f.fills).filter(([k]) => !k.startsWith("zvcc:"))) }));
    // Now it fills.
    for (let k = 0; k < 2; k++) {
      const r = readLayoutPathPours(view), z = topCell(r.db).zones!;
      expect(z.at(-1)!.fills.length).toBeGreaterThan(0);
      expect(r.pours).toMatchObject({ zvcc: "read", [z[0]!.id!]: "old" });
      expect(() => poursForFab(r.db, r.pours)).toThrow(/Zone 1 .*older than the layout/);
    }
  });

  it("library footprints nobody changed live in the cache; anything else is a cell line in the file (review: lost on clone)", () => {
    const view = join(tmp(), "views", "layout");
    const db = clockAmpBoard();
    const lib = new Map(db.cells.map((c) => [c.name, c]));
    const source = (n: string) => lib.get(n);
    // With the library: no cell lines, all in the cache; gone, they come back from the library.
    writeLayoutView(view, db, { source });
    expect(read(join(view, "layout.jsonl"))).not.toMatch(/"kind":"cell"/);
    rmSync(join(view, "derived", "footprints.json"));
    const r = readLayoutView(view, { source, refill: false });
    expect(r.notes).toEqual([]);
    expect(strip(r.db!)).toEqual(strip(db));
    // A footprint changed on this board: its whole cell goes into the file; a clone without derived/ still has it.
    const changed = r.db!.cells.find((c) => c.name !== r.db!.top)!;
    changed.pads = changed.pads!.map((p, i) => (i ? p : { ...p, at: { x: p.at.x + 50_000, y: p.at.y } }));
    writeLayoutView(view, r.db!, { source });
    expect(read(join(view, "layout.jsonl")).split("\n").filter((l) => l.includes('"kind":"cell"'))).toHaveLength(1);
    rmSync(join(view, "derived"), { recursive: true });
    const back = readLayoutView(view, { source, refill: false }).db!;
    expect(back.cells.find((c) => c.name === changed.name)!.pads![0]!.at.x).toBe(changed.pads[0]!.at.x);
    // No source to compare with: everything is kept in the file.
    const view2 = join(tmp(), "views", "layout");
    writeLayoutView(view2, db);
    rmSync(join(view2, "derived"), { recursive: true });
    expect(strip(readLayoutView(view2, { refill: false }).db!)).toEqual(strip(db));
  });

  it("a sub-cell found nowhere is drawn empty and said, and never written into the file as if real", () => {
    const view = join(tmp(), "views", "layout");
    const db = clockAmpBoard();
    const lib = new Map(db.cells.map((c) => [c.name, c]));
    writeLayoutView(view, db, { source: (n) => lib.get(n) });
    rmSync(join(view, "derived", "footprints.json"));
    const r = readLayoutView(view, { refill: false });
    expect(r.notes.join(" ")).toMatch(/isn't in this layout's cache/);
    writeLayoutView(view, r.db!);
    expect(read(join(view, "layout.jsonl"))).not.toMatch(/"kind":"cell"/);
    expect(strip(readLayoutView(view, { source: (n) => lib.get(n), refill: false }).db!)).toEqual(strip(db));
  });

  it("an IC layout's hierarchy (three levels, arrays) stays whole in the file", () => {
    const view = join(tmp(), "views", "layout");
    const db = threeLevels();
    writeLayoutView(view, db);
    rmSync(join(view, "derived"), { recursive: true });
    expect(strip(readLayoutView(view, { refill: false }).db!)).toEqual(strip(db));
  });

  it("refuses a unit it doesn't know, a newer schema, and an object kind it doesn't know; skips conflict records", () => {
    const view = join(tmp(), "views", "layout");
    writeLayoutView(view, testLedBoard());
    const f = join(view, "layout.jsonl");
    const text = read(f);
    writeFileSync(f, text.replace('"unit":"nm"', '"unit":"pm"'));
    expect(() => readLayoutView(view)).toThrow(/unit "pm".*refused rather than misread/);
    writeFileSync(f, text.replace('"schemaVersion":11', '"schemaVersion":12'));
    expect(() => readLayoutView(view)).toThrow(/schema version 12/);
    // Version 8 (before blocks, D0541) reads as it is.
    writeFileSync(f, text.replace('"schemaVersion":11', '"schemaVersion":8'));
    expect(() => readLayoutView(view)).not.toThrow();
    writeFileSync(f, `${text}{"id":"zz-1","kind":"bondwire","at":{"x":0,"y":0}}\n`);
    expect(() => readLayoutView(view)).toThrow(/kind "bondwire"/);
    writeFileSync(f, `${text}{"id":"zz-conflict","kind":"conflict","about":"s-00001","fields":[],"at":"2026-12-06T00:00:00Z"}\n`);
    expect(readLayoutView(view, { refill: false }).db).toBeTruthy();
  });

  it("still reads the old layout.json; the first save writes layout.jsonl and moves the old file to derived/", () => {
    const view = join(tmp(), "views", "layout");
    mkdirSync(view, { recursive: true });
    writeFileSync(join(view, "layout.json"), JSON.stringify({ ...testLedBoard(), layoutSchemaVersion: 7 }));
    const r = readLayoutView(view);
    expect(r.from).toBe("json");
    writeLayoutView(view, r.db!);
    expect(existsSync(join(view, "layout.json"))).toBe(false);
    expect(existsSync(join(view, "derived", "layout.v7.json"))).toBe(true);
    expect(readLayoutView(view).from).toBe("jsonl");
  });

  it("a layout.jsonl holding only the schematic's settings doesn't hide an old layout.json (review)", () => {
    const view = join(tmp(), "views", "layout");
    mkdirSync(view, { recursive: true });
    writeFileSync(join(view, "layout.json"), JSON.stringify({ ...testLedBoard(), layoutSchemaVersion: 7 }));
    projectLayoutToHeader(view, JSON.stringify({ placements: {}, settings: { copperOz: 2 } }));
    const r = readLayoutView(view, { refill: false });
    expect(r.from).toBe("json");
    expect(topCell(r.db!).instances.length).toBe(3);
    expect(hasLayout(view)).toBe(true);
    // The first save writes the board into the file and keeps the settings.
    writeLayoutView(view, r.db!);
    expect(readLayoutView(view, { refill: false }).from).toBe("jsonl");
    expect(JSON.parse(projectLayoutFromHeader(view)!).settings).toEqual({ copperOz: 2 });
  });

  it("readLayoutPath reads layout.jsonl, its folder, or an old layout.json (zhinu fab write)", () => {
    const view = join(tmp(), "views", "layout");
    writeLayoutView(view, testLedBoard());
    expect(strip(readLayoutPath(join(view, "layout.jsonl")))).toEqual(strip(readLayoutPath(view)));
    const old = join(tmp(), "layout.json");
    writeFileSync(old, JSON.stringify(testLedBoard()));
    expect(topCell(readLayoutPath(old)).instances.length).toBe(topCell(testLedBoard()).instances.length);
  });

  it("the schematic's layout settings and placements live in the header, beside the board's objects", () => {
    const view = join(tmp(), "views", "layout");
    const settings = `${JSON.stringify({ placements: {}, settings: { copperOz: 2, layers: 4 } }, null, 2)}\n`;
    projectLayoutToHeader(view, settings);
    expect(readLayoutView(view).db).toBeNull();
    expect(hasLayout(view)).toBe(false);
    expect(JSON.parse(projectLayoutFromHeader(view)!)).toEqual(JSON.parse(settings));
    // A board written later keeps them; settings written later keep the board.
    writeLayoutView(view, testLedBoard());
    expect(JSON.parse(projectLayoutFromHeader(view)!).settings.copperOz).toBe(2);
    projectLayoutToHeader(view, JSON.stringify({ placements: {}, settings: { copperOz: 1 } }));
    expect(readLayoutView(view, { refill: false }).db).toBeTruthy();
    expect(JSON.parse(projectLayoutFromHeader(view)!).settings).toEqual({ copperOz: 1 });
  });

  it("the qixi merge driver merges two branches moving different parts; both moving one part is one conflict record", () => {
    const view = join(tmp(), "views", "layout");
    writeLayoutView(view, clockAmpBoard());
    const base = read(join(view, "layout.jsonl"));
    const move = (text: string, name: string, x: number) => text.split("\n").map((l) => (l.includes(`"name":"${name}"`) && l.includes('"kind":"instance"') ? JSON.stringify({ ...JSON.parse(l), at: { x, y: 1000000 } }) : l)).join("\n");
    const [a, b] = topCell(clockAmpBoard()).instances.map((i) => i.name);
    const spec = jsonlSpecFor("views/layout/layout.jsonl");
    const m = mergeJsonl(base, move(base, a!, 5123000), move(base, b!, 7456000), spec)!;
    expect(m.conflicts).toEqual([]);
    writeFileSync(join(view, "layout.jsonl"), m.text);
    const merged = topCell(readLayoutView(view, { refill: false }).db!);
    expect(merged.instances.find((i) => i.name === a)!.at.x).toBe(5123000);
    expect(merged.instances.find((i) => i.name === b)!.at.x).toBe(7456000);
    const c = mergeJsonl(base, move(base, a!, 5123000), move(base, a!, 9789000), spec)!;
    expect(c.conflicts).toHaveLength(1);
    writeFileSync(join(view, "layout.jsonl"), c.text);
    expect(topCell(readLayoutView(view, { refill: false }).db!).instances.find((i) => i.name === a)!.at.x).toBe(5123000); // ours, until decided
  });

  it("pending proposals are the person's drafts in chat/; history goes by month", () => {
    const kb = tmp();
    mkdirSync(join(kb, "_kb"), { recursive: true });
    writeFileSync(join(kb, "_kb", "kb.json"), "{}");
    const cell = join(kb, "projects", "p", "led");
    mkdirSync(join(cell, "views", "layout"), { recursive: true });
    writeFileSync(join(cell, "README.md"), "---\nid: led-board\nkind: cell\ntitle: LED\n---\n");
    const view = join(cell, "views", "layout");
    expect(layoutProposalsPath(view)).toBe(join(kb, "chat", "proposals", "layout", "led-board.json"));
    writeLayoutProposals(view, [{ id: "p1" }]);
    expect(readLayoutProposals(view)).toEqual([{ id: "p1" }]);
    // An old proposals.json beside the layout is read until the person's file is written, then retired (review).
    rmSync(layoutProposalsPath(view));
    writeFileSync(join(view, "proposals.json"), JSON.stringify([{ id: "old" }]));
    expect(readLayoutProposals(view)).toEqual([{ id: "old" }]);
    writeLayoutProposals(view, []);
    expect(readLayoutProposals(view)).toEqual([]);
    expect(existsSync(join(view, "proposals.json"))).toBe(false);
    expect(existsSync(join(view, "derived", "proposals.v7.json"))).toBe(true);
    appendLayoutHistory(view, { at: "2026-11-30T10:00:00Z", actor: { kind: "human", id: "Ben" }, kind: "edit", text: "R1 moved" });
    appendLayoutHistory(view, { at: "2026-12-01T10:00:00Z", actor: { kind: "human", id: "Ben" }, kind: "edit", text: "R2 moved" });
    expect(existsSync(join(view, "history", "2026-11.jsonl"))).toBe(true);
    expect(existsSync(join(view, "history", "2026-12.jsonl"))).toBe(true);
    expect(readLayoutHistory(view).map((e) => [e.n, e.text, (e.actor as { id: string }).id])).toEqual([[1, "R1 moved", "Ben"], [2, "R2 moved", "Ben"]]);
  });

  it("two copies of the led fixture's old layout read the same through either format", () => {
    const repo = join(import.meta.dirname, "../../..");
    const ws = tmp();
    cpSync(join(repo, "fixtures/led/workspace/projects/usb-led/usb-led/hardware/layout"), ws, { recursive: true });
    const old = readLayoutView(ws).db!;
    writeLayoutView(ws, old);
    expect(strip(readLayoutView(ws).db!)).toEqual(strip(old));
  });
});
