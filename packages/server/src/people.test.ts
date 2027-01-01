/**
 * Several people on one cell (D0524): each one's own selection, who is here, pointers, and the later of two moves
 * winning with the first told. One person alone hears nothing of it.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";
import { LastMoves, movedInstances, PersonColours, pointerAt, Selections } from "./people.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
process.env.ZHINU_AGENT_EDITS = "auto";

const REPO = join(import.meta.dirname, "../../..");
const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const D = "fixture/reused_sheet";
const human = (id: string): Actor => ({ kind: "human", id });
const agent = (id: string, onBehalfOf?: string): Actor => ({ kind: "agent", id, model: "m", provider: "p", ...(onBehalfOf ? { onBehalfOf } : {}) });

let url = "";
let close: () => void;
const open: SessionClient[] = [];
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad"), demos: DEMOS });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
afterEach(async () => {
  for (const c of open.splice(0)) c.close();
  await settle();
});
afterAll(() => close());

type Heard = { event: string; data: never }[];
/** A window (or an agent) with everything about people it hears. */
async function join_(actor: Actor, cell: string | undefined = D, follow?: SessionClient): Promise<SessionClient & { heard: Heard }> {
  const c = await connectSession(url, actor, WebSocket as never, 5000, undefined, follow ? { follow: follow.hello.connection } : undefined);
  open.push(c);
  const heard: Heard = [];
  for (const event of ["people", "pointer", "movedAfterYou", "selection"] as const) c.on(event, (data) => void heard.push({ event, data: data as never }));
  if (cell) await c.call("cell.open", { id: cell });
  return Object.assign(c, { heard });
}
const said = (c: { heard: Heard }, event: string) => c.heard.filter((h) => h.event === event).map((h) => h.data as unknown);
const pick = async (c: SessionClient, target: string) => {
  const anchors = (await c.call("query.resolve", { target })).anchors;
  await c.call("selection.set", { origin: "schematic", anchors, board: [] });
  return anchors;
};
const root = async (c: SessionClient) => {
  const { project } = (await c.call("state.get", {}))!;
  return project.sheets[project.rootFile]!;
};
const r1 = async (c: SessionClient) => (await root(c)).symbols.find((s) => s.annotations[0]?.reference === "R1")!;

describe("the pieces", () => {
  it("colours: the lowest free one, kept while connected, a seventh person shares the first", () => {
    const c = new PersonColours();
    expect(["Ben", "Mei", "ben"].map((p) => c.colour(p))).toEqual([1, 2, 1]);
    c.keep(["Mei"]);
    expect([c.colour("Ann"), c.colour("Mei")]).toEqual([1, 2]);
    expect(["a", "b", "c", "d", "e"].map((p) => c.colour(p))).toEqual([3, 4, 5, 6, 1]);
  });
  it("moves: the one before is told once, and nobody after they left", () => {
    const m = new LastMoves();
    expect(m.moved("Ben", ["R1", "R2"]).size).toBe(0);
    expect([...m.moved("Mei", ["R1"])]).toEqual([["Ben", ["R1"]]]);
    expect(m.moved("mei", ["R1"]).size).toBe(0);
    m.forget("Ben");
    expect(m.moved("Mei", ["R2"]).size).toBe(0);
  });
  it("selections: a person's own; nobody known gets the newest", () => {
    const s = new Selections();
    const sel = (n: string) => ({ connection: n, by: human(n), origin: "schematic" as const, anchors: [], board: [], at: "" });
    s.set("Ben", sel("Ben"));
    s.set("Mei", sel("Mei"));
    expect([s.get("ben")?.connection, s.get("Mei")?.connection, s.get(undefined)?.connection, s.get("Ann")]).toEqual(["Ben", "Mei", "Mei", null]);
  });
  it("pointers are checked before they go to other people's pages", () => {
    expect(pointerAt({ view: "layout", x: 1, y: 2, extra: "x" })).toEqual({ view: "layout", x: 1, y: 2 });
    expect(pointerAt({ view: "layout", x: 1, y: 2, z: 3 })).toEqual({ view: "layout", x: 1, y: 2, z: 3 });
    expect(pointerAt({ view: "window", on: "3d:a/b", part: "lid/body", x: 1, y: 2, z: -3, extra: "x" })).toEqual({ view: "window", on: "3d:a/b", part: "lid/body", x: 1, y: 2, z: -3 });
    expect(pointerAt({ view: "window", on: "drawing:a", x: 1, y: 2 })).toEqual({ view: "window", on: "drawing:a", x: 1, y: 2 });
    for (const bad of [{ view: "window", x: 1, y: 2 }, { view: "window", on: "3d:a", part: 7, x: 1, y: 2 }, { view: "window", on: "x".repeat(1e6), x: 1, y: 2 }, { view: "layout", x: NaN, y: 0 }, { view: "schematic", x: 0, y: 0 }, { view: "3d", x: 0, y: 0 }, undefined, "x"]) expect(() => pointerAt(bad)).toThrow(/pointer.set/);
  });
  it("moved instances: those whose place changed, not new ones", () => {
    const at = (x: number) => ({ x, y: 0 });
    expect(movedInstances([{ name: "R1", at: at(0) }, { name: "R2", at: at(0) }], [{ name: "R1", at: at(1) }, { name: "R2", at: at(0) }, { name: "R3", at: at(5) }])).toEqual(["R1"]);
  });
});

describe("two people on one cell", () => {
  it("one person alone, even in two windows with an agent, hears nothing about people and shares one selection", async () => {
    const a = await join_(human("Ben")), b = await join_(human("Ben")), bot = await join_(agent("bot-1", "Ben"), undefined, a);
    const anchors = await pick(a, "R1");
    await a.call("pointer.set", { at: { view: "schematic", path: "/", x: 1, y: 1 } });
    const at = (await r1(a)).at;
    await a.call("dispatch", { commands: [{ type: "symbol.move", args: { uuid: (await r1(a)).uuid, at: { x: at.x + 2.54, y: at.y } } }] });
    await b.call("dispatch", { commands: [{ type: "symbol.move", args: { uuid: (await r1(a)).uuid, at } }] });
    await settle();
    for (const c of [a, b, bot]) for (const e of ["people", "pointer", "movedAfterYou"]) expect(said(c, e)).toEqual([]);
    expect(said(b, "selection")).toMatchObject([{ anchors }]);
    expect((await bot.call("selection.get", {}))?.anchors).toEqual(anchors);
    expect(await a.call("people.list", {})).toMatchObject([{ person: "Ben", colour: 1, you: true }]);
  });

  it("each has their own selection; the others see it, and each one's agent reads its own person's", async () => {
    const ben = await join_(human("Ben")), mei = await join_(human("Mei"));
    const botB = await join_(agent("bot-b", "Ben"), undefined, ben), botM = await join_(agent("bot-m", "Mei"), undefined, mei);
    const one = await pick(ben, "R1"), two = await pick(mei, "C201");
    await settle();
    expect((await ben.call("selection.get", {}))?.anchors).toEqual(one);
    expect((await mei.call("selection.get", {}))?.anchors).toEqual(two);
    expect((await botB.call("selection.get", {}))?.anchors).toEqual(one);
    expect((await botM.call("selection.get", {}))?.anchors).toEqual(two);
    // Nobody's page is told of another's as if it were its own.
    expect(said(ben, "selection")).toMatchObject([{ anchors: one }]);
    expect(said(mei, "selection")).toMatchObject([{ anchors: two }]);
    expect(said(ben, "people").at(-1)).toEqual([{ person: "Ben", colour: 1, you: true }, { person: "Mei", colour: 2, selection: { anchors: two, board: [] } }]);
    expect(said(mei, "people").at(-1)).toEqual([{ person: "Ben", colour: 1, selection: { anchors: one, board: [] } }, { person: "Mei", colour: 2, you: true }]);
    // Presence, for "what did they point at", can be asked for one's own person only.
    await mei.call("presence.set", { status: "reading" });
    await ben.call("presence.set", { status: "" });
    const mine = await botB.call("presence.list", { mine: true });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((p) => p.actor.id === "Ben")).toBe(true);
  });

  it("layout picks go to the others' screens only, and with the window", async () => {
    const ben = await join_(human("Ben")), mei = await join_(human("Mei")), bot = await join_(agent("bot-m", "Mei"), undefined, mei);
    await pick(mei, "R1");
    await mei.call("selection.show", { parts: ["C1", "C1"] });
    await settle();
    expect((said(ben, "people").at(-1) as { selection?: { board: unknown } }[])[1]!.selection!.board).toEqual([{ type: "footprint", refdes: "C1" }]);
    expect(said(mei, "selection")).toHaveLength(1);
    expect((await bot.call("selection.get", {}))?.board).toEqual([]);
    await mei.call("cell.open", { id: "fixture/rc_filter" });
    await mei.call("cell.open", { id: D });
    await settle();
    expect(said(ben, "people").at(-1)).toEqual([{ person: "Ben", colour: 1, you: true }, { person: "Mei", colour: 2 }]);
  });

  it("leaving: the other is told they are alone, and the selection goes", async () => {
    const ben = await join_(human("Ben")), mei = await join_(human("Mei"));
    await pick(mei, "R1");
    await mei.call("cell.open", { id: "fixture/rc_filter" });
    await settle();
    expect(said(ben, "people").at(-1)).toEqual([{ person: "Ben", colour: 1, you: true }]);
    expect(said(mei, "people").at(-1)).toEqual([{ person: "Mei", colour: 2, you: true }]);
    await mei.call("cell.open", { id: D });
    await settle();
    expect(said(ben, "people").at(-1)).toEqual([{ person: "Ben", colour: 1, you: true }, { person: "Mei", colour: 2 }]);
    mei.close();
    await settle();
    expect(said(ben, "people").at(-1)).toHaveLength(1);
  });

  it("one window can't flood the others or fill the server (batch 43 rs)", async () => {
    const ben = await join_(human("Ben")), mei = await join_(human("Mei"));
    await settle();
    for (let i = 0; i < 500; i++) void ben.call("pointer.set", { at: { view: "schematic", path: "/", x: i, y: 0 } });
    await ben.call("pointer.set", { at: { view: "schematic", path: "/", x: 999, y: 0 } });
    await settle(300);
    const got = said(mei, "pointer") as { at: { x: number } }[];
    expect(got.length).toBeLessThan(100);
    expect(got.at(-1)!.at.x).toBe(999);
    const long = "x".repeat(5000), many = Array.from({ length: 6000 }, () => "R1");
    await expect(ben.call("pointer.set", { at: { view: "schematic", path: long, x: 0, y: 0 } })).rejects.toThrow(/pointer.set/);
    await expect(ben.call("selection.show", { parts: many })).rejects.toThrow(/at most/);
    await expect(ben.call("selection.show", { parts: [long] })).rejects.toThrow(/too long/);
    await expect(ben.call("selection.set", { origin: "board", anchors: [], board: [{ type: "footprint", refdes: long }] })).rejects.toThrow(/too long/);
    await ben.call("presence.set", { status: long });
    expect(JSON.stringify(await mei.call("presence.list", {})).length).toBeLessThan(3000);
  });

  it("pointers go to the other people on the cell only", async () => {
    const ben = await join_(human("Ben")), ben2 = await join_(human("Ben")), mei = await join_(human("Mei")), away = await join_(human("Ann"), "fixture/rc_filter");
    await ben.call("pointer.set", { at: { view: "schematic", path: "/", x: 10, y: 20 } });
    await ben.call("pointer.set", { at: null });
    await settle();
    expect(said(mei, "pointer")).toEqual([{ person: "Ben", at: { view: "schematic", path: "/", x: 10, y: 20 } }, { person: "Ben", at: null }]);
    for (const c of [ben, ben2, away]) expect(said(c, "pointer")).toEqual([]);
  });

  it("the later of two moves wins, and the first is told; an agent's move is its person's", async () => {
    const ben = await join_(human("Ben")), mei = await join_(human("Mei")), bot = await join_(agent("bot-m", "Mei"), undefined, mei);
    const r = await r1(ben), from = { [r.uuid]: { x: r.at.x, y: r.at.y } };
    // Both picked it up at the same place; Ben drops first.
    await ben.call("dispatch", { commands: [{ type: "objects.drag", args: { uuids: [r.uuid], delta: { x: 5.08, y: 0 }, from } }] });
    await mei.call("dispatch", { commands: [{ type: "objects.drag", args: { uuids: [r.uuid], delta: { x: 0, y: 2.54 }, from } }] });
    await settle();
    expect((await r1(ben)).at).toMatchObject({ x: r.at.x, y: r.at.y + 2.54 });
    expect(said(ben, "movedAfterYou")).toEqual([{ by: "Mei", parts: ["R1"], view: "schematic" }]);
    expect(said(mei, "movedAfterYou")).toEqual([]);
    await ben.call("dispatch", { commands: [{ type: "symbol.move", args: { uuid: r.uuid, at: { x: r.at.x, y: r.at.y } } }] });
    await bot.call("dispatch", { commands: [{ type: "symbol.move", args: { uuid: r.uuid, at: { x: r.at.x + 2.54, y: r.at.y } } }] });
    await settle();
    expect(said(ben, "movedAfterYou").at(-1)).toEqual({ by: "Mei", agent: true, parts: ["R1"], view: "schematic" });
    expect(said(mei, "movedAfterYou")).toHaveLength(1);
  });
});

describe.skipIf(!existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_sch")) || !kicadFootprintDir())("two people on one layout", () => {
  it("the later move wins there too, and the first is told", { timeout: 120_000 }, async () => {
    const ben = await join_(human("Ben"), "demo/ecc83"), mei = await join_(human("Mei"), "demo/ecc83");
    await ben.call("layout.start", { from: "schematic", size: { w: 80, h: 60 } });
    const at = async () => topCell((await ben.call("layout.get", {})).layout!).instances.find((i) => i.name === "R1")!.at;
    const was = await at(), from = { R1: was };
    await ben.call("layout.edit", { ops: [{ op: "drag", names: ["R1"], by: { x: 1e6, y: 0 }, from }] });
    await mei.call("layout.edit", { ops: [{ op: "drag", names: ["R1"], by: { x: 0, y: 2e6 }, from }] });
    await settle();
    expect(await at()).toEqual({ x: was.x, y: was.y + 2e6 });
    expect(said(ben, "movedAfterYou")).toEqual([{ by: "Mei", parts: ["R1"], view: "layout" }]);
  });
});
