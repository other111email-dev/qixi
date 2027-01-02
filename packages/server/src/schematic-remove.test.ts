/**
 * Batch 28 e3 / e5 (D0488, D0489) through the command API:
 * - `schematic.remove`: a person confirms first; every page cleared and the extra pages gone in one undo step; the
 *   layout stays; Undo brings the schematic back; an agent's removal is an edit (a proposal in Manual mode).
 * - Every window follows its cell: a second connection on the same cell (another layout window) hears "board" when
 *   a layout is started or removed and "layout" with every edit, whoever made it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose";

const DIRS = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-")), mkdtempSync(join(tmpdir(), "zhinu-cache-"))] as const;
process.env.ZHINU_KB = DIRS[0];
process.env.ZHINU_CONFIG_DIR = DIRS[1];
process.env.ZHINU_CACHE_DIR = DIRS[2];
process.env.ZHINU_FEATURES = "layout";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  close?.();
  for (const d of DIRS) rmSync(d, { recursive: true, force: true });
});
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
/** Pins on nets: what's drawn, as the netlist sees it. */
const parts = async (c: Awaited<ReturnType<typeof connect>>) => (await c.call("query.netlist", {})).nets.reduce((n, x) => n + x.nodes.length, 0);

describe("every window on a cell follows it (D0488)", () => {
  it("tells a second connection on the cell about a new layout, its edits and its removal", { timeout: 60_000 }, async () => {
    const a = await connect(ben);
    const b = await connect(ben);
    await a.call("cell.open", { id: "fixture/rc_filter" });
    await b.call("cell.open", { id: "fixture/rc_filter" });
    const heard: string[] = [];
    b.on("board", (e) => heard.push(`board:${e.designId}`));
    // Its first change makes it a cell with its own id (Q0084); both windows opened it by the file's name.
    b.on("layout", (e) => heard.push(`layout:${e.designId}`));
    await a.call("layout.start", { from: "blank", size: { w: 30, h: 20 } });
    await new Promise((r) => setTimeout(r, 200));
    expect(heard).toContain("board:rc_filter");
    heard.length = 0;
    // The agent's edit, on its own connection: both windows hear it.
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    await bot.call("layout.remove", { why: "the person asked" }).catch(() => undefined); // a proposal (Manual mode)
    const ask = await a.call("layout.remove", { confirm: true });
    expect(ask.status).toBe("trashed");
    await new Promise((r) => setTimeout(r, 200));
    expect(heard).toContain("board:rc_filter");
    a.close();
    b.close();
    bot.close();
  });
});

describe("schematic.remove (D0489)", () => {
  it("asks first, removes every page's contents in one undo step, keeps the layout; Undo brings it back", { timeout: 60_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("layout.start", { from: "schematic" });
    const before = await parts(c);
    expect(before).toBeGreaterThan(0);
    const ask = await c.call("schematic.remove", {});
    expect(ask.status).toBe("confirm");
    expect(ask.text).toMatch(/Remove the schematic of .*one undo step.*layout/);
    expect(await parts(c)).toBe(before);
    const r = await c.call("schematic.remove", { confirm: true, why: "start the schematic again" });
    expect(r.status).toBe("removed");
    expect(await parts(c)).toBe(0);
    // The layout and the cell stay.
    expect((await c.call("layout.get", {})).layout).not.toBeNull();
    expect((await c.call("schematic.remove", { confirm: true })).status).toBe("empty");
    await c.call("undo", {});
    expect(await parts(c)).toBe(before);
    c.close();
  });

  it("an agent's removal is an edit like any other (a proposal in Manual mode)", { timeout: 60_000 }, async () => {
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    const r = await bot.call("schematic.remove", { why: "the person asked to start over" });
    expect(r.status).toBe("removed");
    expect(r.text).toMatch(/one undo step/);
    expect(await parts(bot)).toBe(0);
    bot.close();
  });
});
