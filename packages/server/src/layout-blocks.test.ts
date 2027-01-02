/**
 * A cell's layout placed in the layout of the cell above (D0541), through the session's commands: a system block of the
 * USB LED cell on a board called holder. Placed, moved, turned, undone; the fab files hold it; out of date is said when
 * the original changes, and Update takes its new state; what can't be placed is refused in words.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandBlocks, type Layout, topCell } from "@zhinu/board";
import { type Actor, connectSession, type Project, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
delete process.env.ZHINU_AGENT_EDITS; // the real default: Auto

const REPO = join(import.meta.dirname, "../../..");
const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
cpSync(join(REPO, "fixtures/led/workspace"), ws, { recursive: true });
writeFileSync(join(ws, "projects/usb-led/usb-led/hardware/layout/proposals.json"), "[]");
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout,system";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "block-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);

let url = "", close: () => void, s: SessionClient, bot: SessionClient, holder = "", led = "";
const state = async () => s.call("layout.get", {});
const lay = async (): Promise<Layout> => (await state()).layout!;
const flat = async () => topCell(expandBlocks(await lay()));
const a1 = async () => topCell(await lay()).instances.find((i) => i.name === "A1");
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  s = await connectSession(url, ben, WebSocket as never);
  bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.create", { name: "holder" });
  const items = await s.call("system.items", {});
  const item = items.find((i) => i.name === "usb-led")!;
  const block = await s.call("system.placeBlock", { item: item.item, contacts: true });
  expect(block.ref).toBe("A1");
  // Its VBUS on +5V and its GND on GND, at every contact.
  const p = (await s.call("state.get", {}))!.project as Project;
  const sheet = p.sheets[p.rootFile]!, sym = sheet.symbols.find((x) => x.uuid === block.uuid)!, lib = sheet.libSymbols[sym.libId]!;
  const at = (n: string) => {
    const l = lib.pins.find((x) => x.number === n)!;
    return { x: sym.at.x + l.at.x, y: sym.at.y - l.at.y };
  };
  const nets: Record<string, string> = { "J1.A9": "+5V", "J1.B9": "+5V", "J1.A12": "GND", "J1.B12": "GND" };
  await s.call("dispatch", { commands: Object.entries(nets).filter(([n]) => lib.pins.some((x) => x.number === n)).map(([n, text]) => ({ type: "label.add", args: { sheet: p.rootFile, kind: "global", text, at: at(n), angle: 0, shape: "passive" } })) as never });
  const all = await s.call("cells.list", {});
  holder = all.find((c) => c.label === "holder")!.id;
  led = all.find((c) => c.id.includes("usb-led"))!.id;
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 60, h: 60 } });
}, 60_000);
afterAll(() => close?.());

it("places, moves, turns and undoes a cell's layout as one block, its pins' nets the board's", { timeout: 60_000 }, async () => {
  expect((await state()).cells).toEqual([{ part: "A1", cell: "usb-led", state: "not placed" }]);
  const r = await s.call("layout.placeCells", {});
  expect(r.text).toMatch(/A1: usb-led's layout, one block of 3 parts at .* beside the outline/);
  expect(r.text).toMatch(/board edge isn't copied/);
  const top = await flat();
  expect(top.instances.map((i) => i.name).sort()).toEqual(["A1/D1", "A1/J1", "A1/R1"]);
  const nets = new Set(top.instances.flatMap((i) => i.pcb!.nets));
  expect([...nets].sort()).toEqual(["+5V", "A1/Net-(D1-A)", "A1/unconnected-(J1-CC1-PadA5)", "A1/unconnected-(J1-CC2-PadB5)", "GND"].sort());
  expect(top.shapes.filter((x) => x.purpose === "track").every((x) => ["+5V", "GND", "A1/Net-(D1-A)"].includes(x.net!))).toBe(true);
  expect((await state()).cells).toEqual([{ part: "A1", cell: "usb-led", state: "current" }]);
  expect((await state()).cellsOld).toBeUndefined();
  await expect(s.call("layout.placeCells", { parts: ["A1"] })).rejects.toThrow(/on the board already/);
  await expect(s.call("layout.placeCells", { parts: ["A9"] })).rejects.toThrow(/A9 isn't a part that is a cell: A1 is/);

  // One undo step, and back.
  await s.call("layout.undo", {});
  expect(topCell(await lay()).instances).toEqual([]);
  expect((await lay()).cells).toHaveLength(1);
  await s.call("layout.redo", {});

  // To the middle of the board, turned: the parts keep their places to each other.
  const d = (t: typeof top) => {
    const [x, y] = ["A1/J1", "A1/R1"].map((n) => t.instances.find((i) => i.name === n)!.at);
    return Math.hypot(x!.x - y!.x, x!.y - y!.y);
  };
  await s.call("layout.edit", { ops: [{ op: "move_to", name: "A1", at: { x: mm(30), y: mm(30) }, rotation: 90 }] });
  expect(Math.abs(d(await flat()) - d(top))).toBeLessThan(3);
  // To the other side and back, each one step.
  const before = await flat();
  await s.call("layout.edit", { ops: [{ op: "flip", names: ["A1"] }] });
  expect((await flat()).instances.map((i) => i.pcb!.side)).toEqual(["bottom", "bottom", "bottom"]);
  expect((await state()).cells).toEqual([{ part: "A1", cell: "usb-led", state: "current" }]);
  await s.call("layout.edit", { ops: [{ op: "flip", names: ["A1"] }] });
  expect(await flat()).toEqual(before);
  await expect(s.call("layout.setTechnology", { layers: 4 })).rejects.toThrow(/A1/);
});

it("the checks, the schematic comparison and the fab files have what is inside", { timeout: 60_000 }, async () => {
  const drc = await s.call("layout.drc.run", { lvs: true });
  const bad = drc.report.findings.filter((f) => f.severity === "error" && !/unconnected|open/i.test(f.check));
  expect(bad.map((f) => `${f.check}: ${f.message}`)).toEqual([]);
  const dir = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
  const fab = await s.call("layout.fab.write", { dir } as never) as { text: string };
  expect(fab.text).not.toMatch(/Out of date/);
  const cu = readdirSync(dir).find((f) => /F_Cu/.test(f))!;
  const gerber = readFileSync(join(dir, cu), "utf8");
  expect(gerber).toContain("A1/J1");
  expect(gerber).toContain("+5V");
});

it("a cell whose schematic can't be read stops nothing but itself", { timeout: 60_000 }, async () => {
  const dir = join(ws, "projects/usb-led/usb-led.cell"), f = join(dir, readdirSync(dir, { recursive: true, encoding: "utf8" }).find((x) => x.endsWith("schematic.jsonl"))!);
  const text = readFileSync(f, "utf8");
  writeFileSync(f, text.slice(0, Math.floor(text.length * 0.6)));
  expect((await state()).cells![0]).toMatchObject({ part: "A1", state: "unknown", why: expect.stringMatching(/usb-led's schematic can't be read \(.*schematic\.jsonl/) });
  expect((await s.call("layout.syncNets", {})).text).toMatch(/A1 .*kept as it is: usb-led's schematic can't be read/);
  await expect(s.call("layout.updateCells", {})).rejects.toThrow(/No layout updated. A1: .*can't be read/);
  writeFileSync(f, text);
  expect((await state()).cells![0]!.state).toBe("current");
});

it("says when the original has changed, and Update takes its new state in place", { timeout: 60_000 }, async () => {
  const was = (await a1())!;
  await s.call("cell.open", { id: led });
  const r1 = topCell(await lay()).instances.find((i) => i.name === "R1")!;
  await s.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: { x: mm(0.5), y: 0 } }] });
  await s.call("cell.open", { id: holder });
  expect((await a1())!.block!.hash).toBe(was.block!.hash);
  const now = await state();
  expect(now.cells![0]).toMatchObject({ part: "A1", state: "old", why: "usb-led's layout has changed since it was placed" });
  expect(now.cellsOld).toMatch(/Out of date: A1/);
  const dir = mkdtempSync(join(tmpdir(), "zhinu-fab-"));
  expect((await s.call("layout.fab.write", { dir } as never) as { text: string }).text).toMatch(/Out of date: A1/);

  // By the chat's tool.
  await bot.call("cell.open", { id: holder });
  const { runTool } = await import("@zhinu/agent");
  const ctx = { call: ((m: never, p: never) => bot.call(m, p)) as never, project: async () => (await bot.call("state.get", {}))?.project };
  expect((await runTool("get_layout_parts", {}, ctx)).text).toMatch(/A1 is usb-led, its layout placed, OUT OF DATE/);
  const u = await runTool("place_cell_layout", { update: true, why: "the resistor moved" }, ctx);
  expect(u.text).toMatch(/Updated A1: usb-led's layout as it is now, same place and turn/);
  const next = (await a1())!;
  expect([next.at, next.rotation, next.cell === was.cell]).toEqual([was.at, was.rotation, false]);
  // The old copy is gone.
  expect((await lay()).cells.some((c) => c.name === was.cell)).toBe(false);
  expect((await state()).cells![0]!.state).toBe("current");
  const inside = (await lay()).cells.find((c) => c.name === next.cell)!.instances;
  const [j, r] = ["J1", "R1"].map((n) => inside.find((i) => i.name === n)!.at);
  expect(r1.name).toBe("R1");
  expect(j && r).toBeTruthy();
  expect((await s.call("layout.updateCells", {})).text).toMatch(/as their originals/);
  // Placed before its parts' symbols were kept, and otherwise as it is: Update keeps them.
  const top = (await lay()).top, { block, ...i } = (await a1())!, { parts, ...bare } = block!;
  expect(Object.keys(parts!).sort()).toEqual(["D1", "J1", "R1"]);
  await s.call("layout.edit", { ops: [{ op: "command", command: { op: "set_instance", cell: top, name: "A1", instance: { ...i, block: bare } } }] as never });
  expect((await s.call("layout.updateCells", {})).text).toMatch(/Updated A1: .*it now says which part of the schematic each one is/);
  expect((await a1())!.block!.parts).toEqual(parts);
  expect((await s.call("layout.updateCells", {})).text).toMatch(/as their originals/);
});

it("a changed net on its pins is out of date until the board is updated from the schematic", { timeout: 60_000 }, async () => {
  const p = (await s.call("state.get", {}))!.project as Project;
  const label = p.sheets[p.rootFile]!.labels.filter((l) => l.text === "+5V");
  await s.call("dispatch", { commands: label.flatMap((l) => [{ type: "object.delete", args: { uuid: l.uuid } }, { type: "label.add", args: { sheet: p.rootFile, kind: "global", text: "VUSB", at: l.at, angle: 0, shape: "passive" } }]) as never });
  expect((await state()).cells![0]).toMatchObject({ state: "old", why: "the schematic connects its pins differently now" });
  const r = await s.call("layout.syncNets", {});
  expect(r.text).toMatch(/A1 \(usb-led\) \/VBUS: \+5V → VUSB/);
  expect((await flat()).instances.some((i) => i.pcb!.nets.includes("VUSB"))).toBe(true);
  expect((await state()).cells![0]!.state).toBe("current");
});

it("pins on two nets that are one inside: said, and the rest of the update goes on", { timeout: 60_000 }, async () => {
  const p = (await s.call("state.get", {}))!.project as Project, l = p.sheets[p.rootFile]!.labels.find((x) => x.text === "VUSB")!;
  const swap = async (from: string, to: string) => {
    const q = (await s.call("state.get", {}))!.project as Project;
    const at = q.sheets[q.rootFile]!.labels.find((x) => x.text === from && x.at.x === l.at.x && x.at.y === l.at.y)!;
    await s.call("dispatch", { commands: [{ type: "object.delete", args: { uuid: at.uuid } }, { type: "label.add", args: { sheet: q.rootFile, kind: "global", text: to, at: l.at, angle: 0, shape: "passive" } }] as never });
  };
  await swap("VUSB", "+3V3");
  const r = await s.call("layout.syncNets", {});
  expect(r.text).toMatch(/A1 .*kept as it is: A1's pins on \/VBUS are on two nets here/);
  // A pin's own dot ("J1.A9") isn't the part's.
  expect(r.text).not.toMatch(/A1\.J1/);
  await swap("+3V3", "VUSB");
  expect((await state()).cells![0]!.state).toBe("current");
});

it("is kept on disk whole, for a clone too", async () => {
  const dir = readdirSync(join(ws, "projects"), { recursive: true, encoding: "utf8" }).find((f) => f.includes("holder") && f.endsWith("layout.jsonl"))!;
  const text = readFileSync(join(ws, "projects", dir), "utf8");
  expect(JSON.parse(text.split("\n")[0]!).layoutSchemaVersion ?? JSON.parse(text.split("\n")[0]!).schemaVersion).toBe(10);
  const cell = (await a1())!.cell;
  expect(text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { kind?: string; name?: string }).some((o) => o.kind === "cell" && o.name === cell)).toBe(true);
});

it("a block's cell that can't be found is said as it is, and a deleted block leaves no copy behind", { timeout: 60_000 }, async () => {
  const cell = (await a1())!.cell;
  const field = async (name: string, value: string) => {
    const p = (await s.call("state.get", {}))!.project as Project, sym = p.sheets[p.rootFile]!.symbols.find((x) => x.annotations.some((a) => a.reference === "A1"))!;
    await s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: sym.uuid, name, value } }] as never });
    return sym.fields[name] ?? "";
  };
  const item = await field("Zhinu_Item", "");
  await field("Design", "renamed-cell");
  expect((await state()).cells!.find((c) => c.part === "A1")).toMatchObject({ state: "old", why: "its Design field names renamed-cell, and no cell here is called that (renamed or deleted)" });
  await expect(s.call("layout.updateCells", {})).rejects.toThrow(/No layout updated. A1: its Design field names renamed-cell/);
  // Updating the board from the schematic keeps it: the part is still there.
  expect((await s.call("layout.syncNets", {})).text).toMatch(/A1 .*kept as it is: its Design field names renamed-cell/);
  expect((await a1())!.cell).toBe(cell);
  await field("Zhinu_Item", item);
  await field("Design", "");
  expect((await state()).cells![0]!.state).toBe("current");

  await s.call("layout.edit", { ops: [{ op: "command", command: { op: "remove_instance", cell: (await lay()).top, name: "A1" } }] as never });
  expect((await lay()).cells.some((c) => c.name === cell)).toBe(false);
  await s.call("layout.undo", {});
  expect((await a1())!.cell).toBe(cell);
  expect((await lay()).cells.some((c) => c.name === cell)).toBe(true);
});
