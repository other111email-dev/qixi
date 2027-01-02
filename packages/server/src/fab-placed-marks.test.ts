/**
 * "Do not populate" in the schematic of a cell whose layout is placed on the board being ordered (batch 49 item 10), one and
 * two levels down: JLC's files go by those schematics as they are now, marked or cleared since the layout was placed, with
 * no Update in between. And a board that is only a KiCad file. Through the session's commands.
 */
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";

const REPO = join(import.meta.dirname, "../../..");
const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-")), fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
cpSync(join(REPO, "fixtures/led/workspace"), ws, { recursive: true });
const hw = join(ws, "projects/usb-led/usb-led/hardware");
writeFileSync(join(hw, "layout/proposals.json"), "[]");
// A KiCad project: R2 marked in its board, R1 (and all else) in its schematic.
mkdirSync(join(fixtures, "tiny"));
copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, "tiny/tiny.kicad_pcb"));
writeFileSync(join(fixtures, "tiny/tiny.kicad_sch"), readFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), "utf8").replaceAll("(dnp no)", "(dnp yes)"));
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout,system,fab";

const ben: Actor = { kind: "human", id: "Ben" };
let url = "", close: () => void, s: SessionClient;
const ids: Record<string, string> = {};
/** The LED cell's R1 marked in its schematic, or not, as someone else's edit of that cell leaves the file. */
const schematic = join(ws, "projects/usb-led/usb-led.cell/views/schematic/schematic.jsonl");
const mark = (dnp: boolean) => {
  let n = 0;
  const lines = readFileSync(schematic, "utf8").split("\n").map((l) => {
    const o = l ? (JSON.parse(l) as { kind?: string; ref?: string }) : {};
    if (o.kind !== "part" || o.ref !== "R1") return l;
    n++;
    return JSON.stringify({ ...o, dnp });
  });
  expect(n).toBe(1);
  writeFileSync(schematic, lines.join("\n"));
};
const above = async (name: string, item: string, header = false) => {
  // With a header where a cell above is to connect to it.
  if (header) await s.call("cell.importNetlist", { another: true, name, text: "[\nJ1\nFP\nX\n\n\n\n]\n(\nVIN\nJ1-1\n)\n(\nGND\nJ1-2\n)\n" });
  else await s.call("cell.create", { name });
  ids[name] = (await s.call("cells.list", {})).find((c) => c.label === name)!.id;
  await s.call("system.placeBlock", { item: (await s.call("system.items", {})).find((i) => i.name === item)!.item, contacts: true });
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 90, h: 90 } });
  await s.call("layout.placeCells", { at: { x: 45, y: 45 } });
};
const order = async (cell: string) => {
  await s.call("cell.open", { id: ids[cell]! });
  const r = await s.call("fab.jlc", {});
  const lists = ["BOM", "CPL"].map((k) => readFileSync(join(r.dir, r.files.find((f) => f.includes(k))!), "utf8"));
  return { ...r, has: (ref: string) => lists.map((t) => new RegExp(`(^|[",])${ref}($|[",])`, "m").test(t)) };
};
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  s = await connectSession(url, ben, WebSocket as never);
  await above("mid", "usb-led", true);
}, 60_000);
afterAll(() => (s?.close(), close?.()));

it("one level: marked after it was placed, then cleared again, with no Update", { timeout: 60_000 }, async () => {
  const was = await order("mid");
  expect([was.unfitted, was.has("A1/R1"), was.cellsOld]).toEqual([[], [true, true], undefined]);
  mark(true);
  const now = await order("mid");
  expect([now.unfitted, now.has("A1/R1"), now.has("A1/D1")]).toEqual([["A1/R1"], [false, false], [true, true]]);
  expect(now.text).toContain('Marked "do not populate", so neither ordered nor placed: A1/R1');
  mark(false);
  const back = await order("mid");
  expect([back.unfitted, back.has("A1/R1")]).toEqual([[], [true, true]]);
});

it("two levels; a mark that was there when it was placed and is cleared since is ordered, and said", { timeout: 60_000 }, async () => {
  mark(true);
  await s.call("cell.open", { id: ids["mid"]! });
  await s.call("layout.updateCells", {});
  await above("top", "mid");
  const marked = await order("top");
  expect([marked.unfitted, marked.has("A1/A1/R1"), marked.has("A1/A1/D1")]).toEqual([["A1/A1/R1"], [false, false], [true, true]]);
  mark(false);
  const cleared = await order("top");
  expect([cleared.unfitted, cleared.has("A1/A1/R1"), cleared.markedOnBoardOnly]).toEqual([[], [true, true], ["A1/A1/R1"]]);
  expect(cleared.cellsOld).toMatch(/^Out of date: A1/);
  expect(cleared.text).toContain("Out of date: A1");
});

it("R1 renumbered to R5 and a new R1 drawn, with no Update: the placed R1 goes by its own part", { timeout: 60_000 }, async () => {
  const before = readFileSync(schematic, "utf8");
  const redraw = (old: boolean, added: boolean) => writeFileSync(schematic, before.split("\n").flatMap((l) => {
    const o = l ? (JSON.parse(l) as { kind?: string; ref?: string; id?: string }) : {};
    return o.kind === "part" && o.ref === "R1" ? [JSON.stringify({ ...o, ref: "R5", dnp: old }), JSON.stringify({ ...o, id: "00000000-0000-4000-8000-000000000001", dnp: added })] : [l];
  }).join("\n"));
  redraw(true, false);
  const marked = await order("mid");
  expect([marked.unfitted, marked.has("A1/R1"), marked.marksUnsure]).toEqual([["A1/R1"], [false, false], undefined]);
  redraw(false, true);
  const fitted = await order("mid");
  expect([fitted.unfitted, fitted.has("A1/R1"), fitted.marksUnsure]).toEqual([[], [true, true], undefined]);
  writeFileSync(schematic, before);
});

it("a board that is only a KiCad file: a mark in its schematic or on the board counts", { timeout: 60_000 }, async () => {
  ids["tiny"] = "fixture/tiny";
  const r = await order("tiny");
  expect([r.unfitted, r.has("R1"), r.has("R2"), r.has("J1")]).toEqual([["R1", "R2"], [false, false], [false, false], [true, true]]);
  expect(r.markedOnBoardOnly).toEqual([]);
});
