/**
 * One open design per connection (D0189): two windows on two designs keep their own design, selection,
 * presence and changes; agents follow the window that started them, their person's latest window, or a
 * design they name.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Events, type JoinOptions, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "win-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const OLD = "fixture/rc_filter", A = "rc_filter", B = "fixture/reused_sheet"; // A is a cell (its own id, Q0084), B a KiCad file only looked at

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor, join?: JoinOptions) => connectSession(url, a, WebSocket as never, 5000, undefined, join);
const next = <E extends keyof Events>(c: SessionClient, e: E) => new Promise<Events[E]>((r) => { const off = c.on(e, (d) => { off(); r(d); }); });
/** Everything `c` receives of event `e` from now on. */
const record = <E extends keyof Events>(c: SessionClient, e: E) => {
  const got: Events[E][] = [];
  c.on(e, (d) => got.push(d));
  return got;
};
const settle = () => new Promise((r) => setTimeout(r, 150));

beforeAll(async () => {
  // A's first change makes the cell; from then on the file's old name opens it.
  const c = await connect(ben), made = next(c, "cellId");
  await c.call("cell.open", { id: OLD });
  const { anchors } = await c.call("query.resolve", { target: "R1" });
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: (anchors[0] as { id: string }).id, name: "Value", value: "2k2" } } as never });
  expect(await made).toEqual({ from: OLD, to: A });
  expect((await c.call("cell.open", { id: OLD })).designId).toBe(A);
  c.close();
}, 30_000);

describe("one open design per connection (D0189)", () => {
  it("two windows on two designs keep their own design, changes, selection and presence", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    expect(w1.hello.designId).toBeUndefined(); // a window has none until it opens one
    await w1.call("cell.open", { id: A });
    const opened2 = record(w2, "opened");
    await w2.call("cell.open", { id: B });
    const w1opened = record(w1, "opened");
    await settle();
    expect((await w1.call("state.get", {}))?.designId).toBe(A); // not switched by the other window
    expect((await w2.call("state.get", {}))?.designId).toBe(B);
    expect(opened2.map((o) => o.designId)).toEqual([B]);
    expect(w1opened).toEqual([]);

    // A change in one window's design reaches only that window.
    const txn1 = record(w1, "txn"), txn2 = record(w2, "txn");
    const { anchors } = await w1.call("query.resolve", { target: "R1" });
    await w1.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: anchors[0]!, text: "here" } } });
    await settle();
    expect(txn1.length).toBe(1);
    expect(txn2).toEqual([]);
    expect(Object.keys((await w2.call("state.get", {}))!.project.overlays ?? {})).toHaveLength(0);

    // Selection is per design.
    const sel2 = record(w2, "selection");
    await w1.call("selection.set", { origin: "schematic", anchors, board: [] });
    await settle();
    expect(sel2).toEqual([]);
    expect(await w2.call("selection.get", {})).toBeNull();
    expect((await w1.call("selection.get", {}))?.anchors).toEqual(anchors);

    // Presence: only those on the same design.
    const pres2 = record(w2, "presence");
    await w1.call("presence.set", { status: "looking at R1" });
    await settle();
    expect(pres2).toEqual([]);
    expect(await w2.call("presence.list", {})).toEqual([]);
    expect((await w1.call("presence.list", {})).map((p) => p.status)).toEqual(["looking at R1"]);

    // A third window opening A joins the design w1 has, changes and all.
    const w3 = await connect(ben);
    expect(w3.hello.designId).toBeUndefined();
    expect(w3.hello.recentDesignId).toBe(A); // what a page with no ?design= opens: Ben's window used last (w1 edited last)
    await w3.call("cell.open", { id: A });
    expect(Object.keys((await w3.call("state.get", {}))!.project.overlays)).toHaveLength(1);
    // Its edits reach the first window (same design), not the second.
    const txn1b = record(w1, "txn"), txn2b = record(w2, "txn");
    await w3.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: anchors[0]!, text: "from the third" } } });
    await settle();
    expect(Object.keys((await w1.call("state.get", {}))!.project.overlays)).toHaveLength(2);
    expect(txn1b).toHaveLength(1);
    expect(txn2b).toEqual([]);

    w1.close(); w2.close(); w3.close();
    await settle();
  });

  it("an agent follows the window that started it, and its open_cell switches only that window", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await w2.call("cell.open", { id: B });
    const bot = await connect(agent, { follow: w1.hello.connection });
    expect(bot.hello).toMatchObject({ designId: A, follows: w1.hello.connection });
    expect((await bot.call("state.get", {}))?.designId).toBe(A);

    // Its edits reach the window it follows, not the other.
    const txn2 = record(w2, "txn");
    const seen1 = next(w1, "txn");
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    await bot.call("dispatch", { commands: { type: "overlay.add", args: { kind: "highlight", anchor: anchors[0]!, text: "the agent's" } } });
    expect((await seen1).actor.id).toBe("win-agent");
    // view.show goes to the window it works with, not the person's other one.
    const views1 = record(w1, "view"), views2 = record(w2, "view");
    expect((await bot.call("view.show", { anchor: anchors[0]!, sections: [] })).delivered).toBe(1);
    await settle();
    expect(views1).toHaveLength(1);
    expect(views2).toEqual([]);
    expect(txn2).toEqual([]);

    // The window switches design: the agent goes with it.
    const botOpened = next(bot, "opened");
    await w1.call("cell.open", { id: B });
    expect((await botOpened).designId).toBe(B);
    expect((await bot.call("state.get", {}))?.designId).toBe(B);

    // The agent opens a design: its window switches, the other window stays.
    const w1Opened = next(w1, "opened");
    const w2opened = record(w2, "opened");
    await bot.call("cell.open", { id: A });
    expect((await w1Opened).designId).toBe(A);
    await settle();
    expect(w2opened).toEqual([]);
    expect((await w2.call("state.get", {}))?.designId).toBe(B);

    bot.close(); w1.close(); w2.close();
    await settle();
  });

  it("an agent with no window to follow works with its person's latest window", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await settle();
    await w2.call("cell.open", { id: B }); // used last
    const bot = await connect(agent);
    expect(bot.hello.designId).toBe(B);
    expect(bot.hello.follows).toBe(w2.hello.connection);
    // Ben goes back to the first window: the agent goes with him.
    await settle();
    await w1.call("selection.set", { origin: "schematic", anchors: [], board: [] });
    expect((await bot.call("state.get", {}))?.designId).toBe(A);
    bot.close(); w1.close(); w2.close();
    await settle();
  });

  it("a window re-sending the same presence isn't its person's window used last; a real change is", async () => {
    const w1 = await connect(ben), w2 = await connect(ben);
    await w1.call("cell.open", { id: A });
    await w2.call("cell.open", { id: A }); // used last
    // w1 re-renders and re-sends what it had (nothing selected), as pages do: not use.
    await w1.call("presence.set", { focus: [] });
    await w1.call("presence.set", { focus: [] });
    const bot = await connect(agent);
    expect(bot.hello.follows).toBe(w2.hello.connection);
    bot.close();
    // Selecting something there is.
    const { anchors } = await w1.call("query.resolve", { target: "R1" });
    await w1.call("presence.set", { focus: anchors.slice(0, 1) });
    const bot2 = await connect(agent);
    expect(bot2.hello.follows).toBe(w1.hello.connection);
    bot2.close(); w1.close(); w2.close();
    await settle();
  });

  it("an agent that names a design works on it alone, without moving any window", async () => {
    const w1 = await connect(ben);
    await w1.call("cell.open", { id: A });
    const w1opened = record(w1, "opened");
    const bot = await connect(agent, { design: B });
    expect(bot.hello.designId).toBe(B);
    expect(bot.hello.follows).toBeUndefined();
    await bot.call("cell.open", { id: A });
    await bot.call("cell.open", { id: B });
    await settle();
    expect(w1opened).toEqual([]);
    expect((await w1.call("state.get", {}))?.designId).toBe(A);
    bot.close(); w1.close();
    await settle();
  });

  it("still accepts zhinu/v1 clients (D0013)", async () => {
    const ws = new WebSocket(url);
    await new Promise((r) => ws.addEventListener("open", r));
    const reply = new Promise<{ result?: { connection: string }; error?: unknown }>((r) => ws.addEventListener("message", (e) => r(JSON.parse(String(e.data)))));
    ws.send(JSON.stringify({ id: 1, method: "hello", params: { protocol: "zhinu/v1", actor: ben } }));
    const r = await reply;
    expect(r.error).toBeUndefined();
    expect(r.result?.connection).toBeTruthy();
    ws.close();
  });
});

describe("a page's per-window connections (Zhinü D0456)", () => {
  it("are never the window used last: an agent with no window to follow stays on the page's cell", async () => {
    // The page's own connection opens A (the focused window); a dock window's own connection opens B afterwards
    // (its load arriving after the person clicked the A window). The agent follows the page, on A.
    const page = await connect(ben), win = await connect(ben, { scoped: true });
    await page.call("cell.open", { id: A });
    await win.call("cell.open", { id: B });
    await win.call("selection.set", { origin: "schematic", anchors: [], board: [] });
    await settle();
    const bot = await connect(agent);
    expect((await bot.call("state.get", {}))?.designId).toBe(A);
    // Its open_cell moves the page's connection, never the window's own.
    const winOpened = record(win, "opened");
    await bot.call("cell.open", { id: "fixture/buses" });
    await settle();
    expect((await page.call("state.get", {}))?.designId).toBe("fixture/buses");
    expect((await win.call("state.get", {}))?.designId).toBe(B);
    expect(winOpened).toEqual([]);
    bot.close(); win.close(); page.close();
  });
});

describe("design.pages (Zhinü D0456: the title search finds pages of other Workspace cells)", () => {
  it("lists a cell's pages in hierarchy order with their trail, without moving the connection", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: A });
    const r = await w.call("cell.pages", { id: B });
    expect(r.designId).toBe(B);
    expect(r.pages.length).toBeGreaterThan(2); // the top page and the reused sheet's two instances
    expect(r.pages[0]!.trail).toEqual([r.pages[0]!.name]);
    for (const pg of r.pages.slice(1)) expect(pg.trail.length).toBeGreaterThan(1);
    expect((await w.call("state.get", {}))?.designId).toBe(A);
    await expect(w.call("cell.pages", { id: "no/such" })).rejects.toThrow(/No cell/);
    w.close();
  });
});

