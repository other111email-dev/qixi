/**
 * cell.outline (batch 30 e4, D0500): a closed cell's Workspace tree from the knowledge base, without opening it. The
 * connection asking keeps its cell, no window is told a cell opened, and twenty reads open nothing.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, type Events, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { designLoads } from "./session.ts";
import { ITEMS_DESIGNS, makeItemsDesigns } from "./items-fixture.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real knowledge base from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const A = "fixture/rc_filter", B = "fixture/reused_sheet";

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const connect = (a: Actor) => connectSession(url, a, WebSocket as never, 5000);
const record = <E extends keyof Events>(c: SessionClient, e: E) => {
  const got: Events[E][] = [];
  c.on(e, (d) => got.push(d));
  return got;
};
const settle = () => new Promise((r) => setTimeout(r, 150));

describe("cell.outline (batch 30 e4, D0500)", () => {
  it("answers a closed cell's rows (Schematic with its pages, Checks) and opens nothing", async () => {
    const w = await connect(ben), other = await connect(ben);
    const loadsBefore = designLoads.count;
    await w.call("cell.open", { id: A });
    expect(designLoads.count).toBeGreaterThan(loadsBefore); // the hook counts real loads
    const loads = designLoads.count;
    const opened = [...[w, other].map((c) => record(c, "opened"))];
    const r = await w.call("cell.outline", { id: B });
    expect(r.design.id).toBe(B);
    const sch = r.entries.find((e) => e.key === "schematic")!;
    expect(sch.badge).toMatch(/pages/); // the reused sheet: the top page and two instances
    expect(sch.open).toMatchObject({ kind: "sheet" });
    expect(r.entries.some((e) => e.key === "checks")).toBe(true);
    // Twenty reads (Ben: "Expanding twenty cells loads no design"): the asking window stays, nobody is told of a cell opening.
    for (let i = 0; i < 20; i++) await w.call("cell.outline", { id: i % 2 ? B : "fixture/buses" });
    await settle();
    expect((await w.call("state.get", {}))?.designId).toBe(A);
    expect(opened.flat()).toEqual([]);
    // On the server too: no cell was loaded into an engine by the twenty-one reads (review fix 7).
    expect(designLoads.count).toBe(loads);
    await expect(w.call("cell.outline", { id: "no/such" })).rejects.toThrow(/No cell/);
    w.close(); other.close();
  });

  it("a saved cell in the knowledge base, and an open one answers from its engine", async () => {
    const maker = await connect(ben), w = await connect(ben);
    const { designId } = await maker.call("cell.create", { name: "Outline test" });
    await w.call("cell.open", { id: A });
    const r = await w.call("cell.outline", { id: designId });
    expect(r.design.label).toBe("Outline test");
    expect(r.entries.find((e) => e.key === "schematic")).toBeTruthy();
    expect((await w.call("state.get", {}))?.designId).toBe(A);
    maker.close(); w.close();
  });

  it("cell.create with open: false makes and lists the cell, and the connection keeps its cell (batch 30 e6)", async () => {
    const w = await connect(ben);
    await w.call("cell.open", { id: A });
    const opened = record(w, "opened");
    const { designId } = await w.call("cell.create", { name: "Only added", open: false });
    await settle();
    expect((await w.call("state.get", {}))?.designId).toBe(A);
    expect(opened).toEqual([]);
    expect((await w.call("cells.list", {})).some((d) => d.id === designId)).toBe(true);
    expect((await w.call("cell.outline", { id: designId })).design.label).toBe("Only added");
    w.close();
  });

  it("a closed cell's layout is read from its board folder: an IC's GDS says Layout · GF180MCU (batch 35 z1)", async () => {
    const w = await connect(ben);
    await makeItemsDesigns(w);
    await w.call("cell.open", { id: A });
    const layout = (await w.call("cell.outline", { id: ITEMS_DESIGNS.die })).entries.find((e) => e.key === "layout");
    expect(layout?.label).toBe("Layout");
    expect(layout?.note).toMatch(/GF180MCU/);
    expect(layout?.open?.kind).toBe("board");
    expect((await w.call("cell.outline", { id: ITEMS_DESIGNS.pkg })).entries.find((e) => e.key === "layout")?.label).toBe("Package layout");
    w.close();
  }, 60_000);
});
