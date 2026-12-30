/**
 * Parts flipped to the other side before layout schema 10 (batch 49 item 6): a pad's offset, cut corners and the like were
 * left as on the first side. A saved layout with such a part is corrected when it is read and says so, or, when what the
 * part was made from isn't there or it was changed since, is left alone and says that. Through the session's commands.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Cell, flippedCell, type Layout, oldFlippedCell, topCell } from "@zhinu/board";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { expect, it } from "vitest";
import { serve } from "./index.ts";

process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout,system,fab";

const ben: Actor = { kind: "human", id: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
type Line = Record<string, unknown> & { kind: string; id?: string };

const jsonlIn = (dir: string): string[] => readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("layout.jsonl")).map((f) => join(dir, f));
const session = async (kb: string) => {
  process.env.ZHINU_KB = kb;
  const http = await serve(0, {});
  const s = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  return { s, close: () => (s.close(), http.close()) };
};
const cellOf = (db: Layout, name: string) => db.cells.find((c) => c.name === name);
const inst = (db: Layout, name: string) => topCell(db).instances.find((i) => i.name === name)!;
const get = async (s: SessionClient) => {
  const r = await s.call("layout.get", {});
  return { ...r, layout: r.layout! };
};

/** A saved board with Q1 on the bottom as schema 9 had it (U1, the same footprint, on top unless `alone`), and its file. */
async function board(opts: { alone?: boolean; change?: (c: Cell) => Cell; pad?: "plain"; /** Placed in the layout of a cell above it, which has no pour of its own; that one is opened. */ above?: boolean } = {}) {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
  const one = await session(kb);
  await one.s.call("cell.importNetlist", { name: "old", text: "[\nJ1\nFP\nX\n\n\n\n]\n(\nVIN\nJ1-1\n)\n(\nGND\nJ1-2\n)\n" });
  const id = (await one.s.call("cells.list", {})).find((c) => c.label === "old")!.id;
  await one.s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 30, h: 20 } });
  const details = opts.pad === "plain" ? undefined : { offset: P(0, 0.3), chamfer: { ratio: 0.3, corners: ["top_left"] } };
  const pads = [{ number: "1", kind: "tht", shape: "roundrect", at: P(0, 1), rotation: 0, size: { w: mm(1.6), h: mm(2.4) }, drill: { w: mm(0.8), h: mm(0.8) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"], ...(details ? { details } : {}) }];
  const place = (name: string, x: number) => ({ op: "command", command: { op: "place_instance", cell: "board", instance: { name, cell: "OFF", at: P(x, 10), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: name, nets: ["GND"], labels: [], models: [], dnp: false, testPoint: false } } } });
  await one.s.call("layout.edit", { ops: [
    { op: "command", command: { op: "add_cell", cell: { name: "OFF", shapes: [], instances: [], pads } } },
    ...(opts.alone ? [] : [place("U1", 8)]), place("Q1", 20),
    { op: "command", command: { op: "add_zone", cell: "board", zone: { net: "GND", layers: ["B.Cu"], fills: [], outline: [P(1, 1), P(29, 1), P(29, 19), P(1, 19)], clearance: mm(0.3), minWidth: mm(0.25) } } },
    { op: "flip", names: ["Q1"] },
  ] as never });
  await one.s.call("layout.pour.fill", {});
  const now = (await get(one.s)).layout, X = cellOf(now, "OFF")!, right = cellOf(now, "OFF~flip")!;
  expect((await get(one.s)).pours).toBeUndefined();
  let holder = "";
  if (opts.above) {
    await one.s.call("cell.create", { name: "holder" });
    holder = (await one.s.call("cells.list", {})).find((c) => c.label === "holder")!.id;
    await one.s.call("system.placeBlock", { item: (await one.s.call("system.items", {})).find((i) => i.name === "old")!.item, contacts: true });
    await one.s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 60, h: 50 } });
    await one.s.call("layout.placeCells", { at: P(30, 25) });
  }
  one.close();
  if (opts.above) {
    // The board above, as schema 9 had it: the same wrong pads in its copy.
    const file = jsonlIn(kb).find((f) => readFileSync(f, "utf8").includes('"block":'))!;
    const lines = readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as Line);
    lines[0]!.schemaVersion = 9;
    const k = lines.findIndex((l) => l.kind === "cell" && /~flip/.test(l.id!));
    lines[k] = { ...lines[k]!, pads: oldFlippedCell(now.technology, X, "x").pads };
    writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`);
  }
  // As schema 9 wrote it.
  const file = jsonlIn(kb).find((f) => { const t = readFileSync(f, "utf8"); return t.includes('"cell:OFF~flip"') && !t.includes('"block":'); })!;
  const stale = (opts.change ?? ((c) => c))(oldFlippedCell(now.technology, X, "OFF~flip"));
  const lines = readFileSync(file, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l) as Line);
  lines[0]!.schemaVersion = 9;
  const out = lines.filter((l) => !(opts.alone && l.id === "cell:OFF")).map((l) => (l.id === "cell:OFF~flip" ? { id: l.id, kind: "cell", ...stale } : l));
  writeFileSync(file, `${out.map((l) => JSON.stringify(l)).join("\n")}\n`);
  // The pours as that version left them: worked out for these objects, wrong pads and all.
  const body = readFileSync(file, "utf8"), fills = join(file, "..", "derived", "fills.json"), kept = JSON.parse(readFileSync(fills, "utf8")) as { pours: { at: string; states: Record<string, string> } };
  expect(Object.values(kept.pours.states)).toEqual(["current"]);
  kept.pours.at = createHash("sha1").update(body.slice(body.indexOf("\n") + 1)).update("\0").update(readFileSync(join(file, "..", "technology.json"), "utf8")).digest("hex");
  writeFileSync(fills, JSON.stringify(kept));
  const derived = join(file, "..", "derived", "footprints.json");
  if (existsSync(derived)) writeFileSync(derived, JSON.stringify({ kind: "layout-cells", cells: [] }));
  const two = await session(kb);
  await two.s.call("cell.open", { id: holder || id });
  return { ...two, kb, id, holder, file, X, right, stale };
}
const same = (a: Cell | undefined) => JSON.parse(JSON.stringify({ ...a, name: "" }));

it("corrects the pads of a part an older version flipped, says it once, and holds the pours to be refilled", { timeout: 60_000 }, async () => {
  const { s, close, file, X, right } = await board();
  const r = await get(s);
  expect(same(cellOf(r.layout, "OFF~flip"))).toEqual(same(right));
  expect(cellOf(r.layout, "OFF~flip")!.pads![0]!.details).toMatchObject({ offset: P(0, -0.3), chamfer: { corners: ["bottom_left"] } });
  expect(r.flips).toMatch(/^Corrected Q1: this part was flipped .*Boards already made .*Refill the pours/);
  // Only read: the file is as it was.
  expect(readFileSync(file, "utf8")).toContain('"schemaVersion":9');
  // The pour was worked out for the wrong pads.
  expect(r.pours).toMatch(/refill|older/i);
  await expect(s.call("layout.fab.write", { dir: mkdtempSync(join(tmpdir(), "zhinu-fab-")) } as never)).rejects.toThrow(/pour/i);

  // Flipped back it is the footprint it came from, not a third one; the save has it all, and it isn't said again.
  await s.call("layout.edit", { ops: [{ op: "flip", names: ["Q1"] }] });
  const back = await get(s);
  expect(inst(back.layout, "Q1").cell).toBe("OFF");
  expect(same(cellOf(back.layout, "OFF"))).toEqual(same(X));
  expect(back.layout.cells.map((c) => c.name).filter((n) => n.startsWith("OFF")).sort()).toEqual(["OFF", "OFF~flip"]);
  expect(back.flips).toBeUndefined();
  expect(back.layout.warnings.filter((w) => w.startsWith("Corrected Q1"))).toHaveLength(1);
  expect(readFileSync(file, "utf8")).toContain('"schemaVersion":10');
  // Undo and redo of the flip.
  await s.call("layout.undo", {});
  expect([inst((await get(s)).layout, "Q1").cell, inst((await get(s)).layout, "Q1").pcb!.side]).toEqual(["OFF~flip", "bottom"]);
  await s.call("layout.redo", {});
  expect(inst((await get(s)).layout, "Q1").cell).toBe("OFF");
  close();
});

it("changes nothing and warns when what it was flipped from isn't there", { timeout: 60_000 }, async () => {
  const { s, close, stale } = await board({ alone: true });
  const r = await get(s);
  expect(same(cellOf(r.layout, "OFF~flip"))).toEqual(same(stale));
  expect(r.flips).toMatch(/^Check the pads of Q1: .*nothing was corrected/);
  expect(r.pours).toBeUndefined();
  close();
});

it("changes nothing and warns when the flipped footprint was changed since", { timeout: 60_000 }, async () => {
  const { s, close, stale } = await board({ change: (c) => ({ ...c, pads: c.pads!.map((p) => ({ ...p, size: { w: mm(1.8), h: mm(2.4) } })) }) });
  const r = await get(s);
  expect(same(cellOf(r.layout, "OFF~flip"))).toEqual(same(stale));
  expect(r.flips).toMatch(/^Check the pads of Q1: /);
  close();
});

it("says nothing of a footprint an older version flipped right", { timeout: 60_000 }, async () => {
  const { s, close, right } = await board({ pad: "plain" });
  const r = await get(s);
  expect(same(cellOf(r.layout, "OFF~flip"))).toEqual(same(right));
  expect([r.flips, r.pours]).toEqual([undefined, undefined]);
  expect(flippedCell(r.layout.technology, cellOf(r.layout, "OFF")!, "x").pads).toEqual(right.pads);
  close();
});

it("a pour inside a placed cell: fab files are refused until the cell is updated, after a save and reopening too", { timeout: 90_000 }, async () => {
  const { s, close, kb, id, holder } = await board({ above: true });
  const fab = (x: SessionClient) => x.call("layout.fab.write", { dir: mkdtempSync(join(tmpdir(), "zhinu-fab-")) } as never);
  const refused = /No fab files written.*pours inside A1 \(old\) are older.*Open old, refill its pours there.*then update A1 here/s;
  const r = await get(s);
  expect(r.flips).toMatch(/^Corrected A1\/Q1/);
  expect(r.pours).toMatch(/pours inside A1 \(old\).*Fab files aren't written until then/s);
  await expect(fab(s)).rejects.toThrow(refused);
  await expect(s.call("fab.jlc", {})).rejects.toThrow(refused);
  // Refilling this board's pours doesn't help it, and a save keeps it.
  await s.call("layout.edit", { ops: [{ op: "move_to", name: "A1", at: P(31, 25) }] });
  await s.call("layout.pour.fill", {}).catch(() => {});
  await expect(fab(s)).rejects.toThrow(refused);
  close();
  const three = await session(kb);
  await three.s.call("cell.open", { id: holder });
  const again = await get(three.s);
  expect([again.flips, again.layout.layoutSchemaVersion]).toEqual([undefined, 10]);
  await expect(fab(three.s)).rejects.toThrow(refused);
  // The way out it names: the original's pours, then the update.
  await expect(three.s.call("layout.updateCells", {})).rejects.toThrow(/open it and refill them/);
  await three.s.call("cell.open", { id });
  await three.s.call("layout.pour.fill", {});
  await three.s.call("layout.edit", { ops: [{ op: "move_to", name: "U1", at: P(8, 10.5) }] });
  await three.s.call("layout.pour.fill", {});
  await three.s.call("cell.open", { id: holder });
  await three.s.call("layout.updateCells", {});
  expect((await get(three.s)).pours).toBeUndefined();
  await fab(three.s);
  // Undone, it is refused again.
  await three.s.call("layout.undo", {});
  await expect(fab(three.s)).rejects.toThrow(refused);
  three.close();
});
