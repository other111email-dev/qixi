/**
 * What is drawn on a board itself, by an agent's tools (D0597): found with its id, edited, turned, put on the bottom side
 * mirrored, deleted, undone; a via covered with solder mask. The Gerbers and the KiCad board show each.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { importKicadPcb } from "@zhinu/kicad-io";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-drawn-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout,fab";
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "roles.json"), JSON.stringify({ people: {} }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
for (const name of ["texts", "names", "vias", "asked"]) {
  mkdirSync(join(fixtures, name));
  copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, name, `${name}.kicad_sch`));
  copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, name, `${name}.kicad_pcb`));
}

let close: () => void, human: SessionClient, bot: SessionClient;
beforeAll(async () => {
  const http = await serve(0, { fixtures });
  close = () => http.close();
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  human = await connectSession(url, ben, WebSocket as never);
  bot = await connectSession(url, agent, WebSocket as never);
}, 60_000);
afterAll(() => close?.());
beforeEach(() => void delete process.env.ZHINU_AGENT_EDITS);

const say = async (tool: string, args: object) => {
  const r = await runTool(tool, { ...args, ...(tool.startsWith("get_") || tool === "layout_undo" ? {} : { why: "test" }) }, { call: ((m: string, p: unknown) => bot.call(m as never, p as never)) as ToolContext["call"], project: async () => null as never });
  if (r.isError) throw new Error(r.text);
  return r.text;
};
const top = async () => topCell((await bot.call("layout.get", {})).layout!);
const open = async (name: string) => {
  const id = (await human.call("cells.list", {})).find((c) => c.id.endsWith(name))!.id;
  for (const c of [human, bot]) await c.call("cell.open", { id });
  await human.call("layout.start", { from: "board" });
};
/** The texts of the KiCad board as written, and its vias. */
const kicad = async () => {
  const r = await human.call("layout.exportKicad", {});
  const b = importKicadPcb(readFileSync(r.file, "utf8"), "out.kicad_pcb");
  return { texts: b.graphics.flatMap((g) => (g.shape.type === "text" ? [{ layer: g.layer, ...g.shape }] : [])), vias: b.vias, names: b.footprints };
};
/** Where a Gerber of one layer draws or flashes: points in mm, y down as on the board. */
const gerber = async (layer: string) => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-drawn-fab-"));
  const r = await human.call("layout.fab.write", { dir, layers: [layer] });
  const f = r.files.find((x) => x.kind === "gerber")!;
  return [...readFileSync(join(r.dir, f.name), "utf8").matchAll(/^X(-?\d+)Y(-?\d+)/gm)].map((m) => ({ x: Number(m[1]) / 1e6, y: -Number(m[2]) / 1e6 }));
};
const near = (l: { x: number; y: number }[], x: number, y: number, w: number, h: number) => l.filter((p) => Math.abs(p.x - x) <= w && Math.abs(p.y - y) <= h);
const idOf = async (words: string) => /^(\S+): text/m.exec(await say("get_layout_parts", { drawn: words }))![1]!;

describe("what is drawn on the board itself (D0597)", () => {
  it("a text is found, edited, moved, turned, put on the other side, deleted; each step undone; files show it", { timeout: 60_000 }, async () => {
    await open("texts");
    expect(await say("get_layout_parts", { drawn: "all" })).toMatch(/text "TINY v1" at \(115, 127\), 1\.5 mm high on F\.SilkS/);
    expect(await say("get_layout_parts", { drawn: "no such words" })).toMatch(/Nothing drawn on the board itself for "no such words"/);
    await say("draw_layout_shape", { kind: "text", layer: "F.SilkS", points: [{ x: 105, y: 120 }], text: "TP62", size: 1, rotation: 90 });
    const id = await idOf("TP62");
    expect((await kicad()).texts.find((t) => t.text === "TP62")).toMatchObject({ layer: "F.SilkS", rotation: 90, mirrored: false });
    // Turned by 90°: taller than wide in the Gerber.
    const ink = near(await gerber("F.SilkS"), 105, 120, 3, 3);
    const span = (k: "x" | "y") => Math.max(...ink.map((p) => p[k])) - Math.min(...ink.map((p) => p[k]));
    expect(ink.length).toBeGreaterThan(10);
    expect(span("y")).toBeGreaterThan(2 * span("x"));

    const before = (await top()).shapes;
    const said = await say("place_parts", { actions: [{ action: "edit_drawn", id, text: "TP26", size: 2 }, { action: "edit_drawn", id, layer: "B.SilkS", x: 106, y: 121, rotation: 0 }] });
    expect(said).toMatch(/Changed the text "TP26" on F\.SilkS/);
    expect(said).toMatch(/"TP62" at \(105, 120\).* → text "TP26"/);
    const t = (await kicad()).texts;
    expect(t.find((x) => x.text === "TP26")).toMatchObject({ layer: "B.SilkS", at: { x: 106, y: 121 }, rotation: 0, mirrored: true, size: 2 });
    expect(t.some((x) => x.text === "TP62")).toBe(false);
    expect(near(await gerber("F.SilkS"), 105, 120, 2, 2)).toEqual([]);
    expect(near(await gerber("B.SilkS"), 106, 121, 4, 2).length).toBeGreaterThan(10);
    // The whole list is one step.
    await say("layout_undo", {});
    expect((await top()).shapes).toEqual(before);

    expect(await say("place_parts", { actions: [{ action: "delete_drawn", ids: [id] }] })).toMatch(/Removed shape \S+: the text "TP62" on F\.SilkS/);
    expect((await kicad()).texts.map((x) => x.text)).toEqual(["TINY v1"]);
    expect(near(await gerber("F.SilkS"), 105, 120, 2, 2)).toEqual([]);
    await say("layout_undo", {});
    expect((await top()).shapes).toEqual(before);
  });

  it("a text drawn on the bottom side is mirrored by itself; a box moves, and a wrong field is refused in words", { timeout: 60_000 }, async () => {
    await say("draw_layout_shape", { kind: "text", layer: "B.SilkS", points: [{ x: 110, y: 120 }], text: "BACK", rotation: 90 });
    expect((await kicad()).texts.find((t) => t.text === "BACK")).toMatchObject({ layer: "B.SilkS", mirrored: true, rotation: 90 });
    await say("draw_layout_shape", { kind: "box", layer: "F.SilkS", points: [{ x: 104, y: 104 }, { x: 106, y: 105 }] });
    const box = (await top()).shapes.at(-1)!;
    await say("place_parts", { actions: [{ action: "edit_drawn", id: box.id, x: 108, y: 106 }] });
    expect((await top()).shapes.at(-1)!.geom).toMatchObject({ points: [{ x: 107e6, y: 105.5e6 }, { x: 109e6, y: 105.5e6 }, { x: 109e6, y: 106.5e6 }, { x: 107e6, y: 106.5e6 }] });
    const edit = (x: object) => say("place_parts", { actions: [{ action: "edit_drawn", id: box.id, ...x }] });
    await expect(edit({ text: "no" })).rejects.toThrow(/is a box: text is for texts/);
    await expect(edit({})).rejects.toThrow(/Nothing to change/);
    await expect(edit({ id: "nope", dx: 1 })).rejects.toThrow(/get_layout_parts with drawn lists them/);
    await expect(say("place_parts", { actions: [{ action: "delete_drawn", ids: [box.id] }, { action: "edit_drawn", id: box.id, dx: 1 }] })).rejects.toThrow(/has the id/);
    expect((await top()).shapes.some((s) => s.id === box.id)).toBe(true);
  });

  it("a part's printed name is placed and turned", { timeout: 60_000 }, async () => {
    await open("names");
    const part = (await top()).instances.find((i) => i.pcb?.labels.some((l) => l.geom.type === "text" && l.geom.text === i.name))!;
    const name = async () => (await top()).instances.find((i) => i.name === part.name)!.pcb!.labels.find((l) => l.geom.type === "text" && l.geom.text === part.name)!.geom;
    const was = await name();
    await say("place_parts", { actions: [{ action: "move_text", part: part.name, x: 112, y: 118, rotation: 90 }] });
    expect(await name()).toMatchObject({ at: { x: 112e6, y: 118e6 }, rotation: 90 });
    const label = (await kicad()).names.find((f) => f.refdes === part.name)!.graphics.find((g) => g.shape.type === "text" && g.shape.text === part.name)!;
    expect(label.shape).toMatchObject({ at: { x: 112, y: 118 }, rotation: 90 });
    await say("layout_undo", {});
    expect(await name()).toEqual(was);
  });

  it("a via is covered as the board's own are, or as the agent says; the mask Gerber and KiCad agree", { timeout: 60_000 }, async () => {
    await open("vias");
    // One of the board's two vias is covered, one bare: no majority, so KiCad's default, covered.
    expect(await say("draw_layout_shape", { kind: "via", points: [{ x: 105, y: 123 }], net: "GND" })).toMatch(/The via is covered with solder mask on both sides/);
    expect(await say("add_route_via", { at: { x: 107, y: 123 }, net: "GND", tented: "none" })).toMatch(/It is not covered/);
    expect(await say("add_route_via", { at: { x: 109, y: 123 }, net: "GND", tented: "bottom" })).toMatch(/covered with solder mask on the bottom only/);
    const at = (l: { at: { x: number }; tented: string[] }[], x: number) => [...l.find((v) => Math.abs(v.at.x - x) < 0.01)!.tented].sort();
    const v = (await kicad()).vias;
    expect([105, 107, 109].map((x) => at(v, x))).toEqual([["bottom", "top"], [], ["bottom"]]);
    const front = await gerber("F.Mask"), back = await gerber("B.Mask");
    expect([105, 107, 109].map((x) => near(front, x, 123, 0.01, 0.01).length)).toEqual([0, 1, 1]);
    expect([105, 107, 109].map((x) => near(back, x, 123, 0.01, 0.01).length)).toEqual([0, 1, 0]);
  });

  it("vias that are there are covered, by net or all, and uncovered; one step back; no pour goes out of date", { timeout: 60_000 }, async () => {
    const tents = async () => (await top()).vias!.map((v) => [...v.tented].sort().join("+"));
    const was = (await top()).vias!;
    const pours = (await bot.call("layout.get", {})).pours;
    expect(await say("place_parts", { actions: [{ action: "cover_vias", nets: ["GND"] }] })).toMatch(/3 vias of GND now covered with solder mask on both sides/);
    expect(await tents()).toEqual(was.map(() => "bottom+top"));
    // Nothing else of them changed, nor their order.
    expect((await top()).vias!.map(({ tented: _t, ...v }) => v)).toEqual(was.map(({ tented: _t, ...v }) => v));
    expect((await bot.call("layout.get", {})).pours).toEqual(pours);
    const front = await gerber("F.Mask");
    expect([105, 107, 109].map((x) => near(front, x, 123, 0.01, 0.01).length)).toEqual([0, 0, 0]);
    expect((await kicad()).vias.every((v) => v.tented.length === 2)).toBe(true);
    expect(await say("place_parts", { actions: [{ action: "cover_vias", all: true }] })).toMatch(/Every via is covered with solder mask on both sides already/);
    await say("place_parts", { actions: [{ action: "cover_vias", all: true, tented: "none" }] });
    expect(new Set(await tents())).toEqual(new Set([""]));
    await say("layout_undo", {});
    expect(await tents()).toEqual(was.map(() => "bottom+top"));
    await expect(say("place_parts", { actions: [{ action: "cover_vias" }] })).rejects.toThrow(/give nets, or all: true/);
    await expect(say("place_parts", { actions: [{ action: "cover_vias", nets: ["NOPE"] }] })).rejects.toThrow(/No via on NOPE/);
  });

  it("with the person asked first (Manual), a deletion is a proposal: the text stays till it is kept", { timeout: 60_000 }, async () => {
    await open("asked");
    process.env.ZHINU_AGENT_EDITS = "propose";
    const id = await idOf("TINY");
    await say("place_parts", { actions: [{ action: "delete_drawn", ids: [id] }] });
    expect((await top()).shapes.some((s) => s.id === id)).toBe(true);
    await human.call("layout.decide", { names: "all", decision: "accepted" });
    expect((await top()).shapes.some((s) => s.id === id)).toBe(false);
  });
});
