/**
 * Batch 33 c4 (the g13 pilot's panel: a feature inserted before a 71-copy pattern held the tool call for 30 min). A
 * long rebuild says where it is: while a feature is inserted before a big table pattern, `niulang.body.get` answers
 * at once with "Building now (… s so far): … copy k of n" over the last build's tree, and afterwards says nothing
 * of it. (Profiled on copies of the pilot's knowledge base, the insert took 28–40 s, most of it the engine's 140
 * booleans in its own process; the 30 minutes didn't come back: docs/batch-33-reports/x3.md.)
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type P = [number, number];
const xy = (z = 0) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title, plane: xy(z),
  elements: [
    { id: "a", type: "line" as const, from: [x0, y0] as P, to: [x1, y0] as P },
    { id: "b", type: "line" as const, from: [x1, y0] as P, to: [x1, y1] as P },
    { id: "c", type: "line" as const, from: [x1, y1] as P, to: [x0, y1] as P },
    { id: "d", type: "line" as const, from: [x0, y1] as P, to: [x0, y0] as P },
  ],
});

let dir: string, url: string, http: Server;
beforeAll(async () => {
  process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
  process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
  dir = mkdtempSync(join(tmpdir(), "niulang-building-"));
  for (const [p, t] of Object.entries(newKbFiles("Building progress test"))) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
}, 60_000);
afterAll(() => {
  serverEngine().close();
  http?.close();
  delete process.env.ZHINU_FEATURES;
  rmSync(dir, { recursive: true, force: true });
});

it("inserting a feature before a big pattern: body.get says it is building, and where, until it is done", async () => {
  const b = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
  try {
    // A panel (TEST DATA): a plate, a cell pad on it, the cell copied to 12 × 12 places by a table pattern.
    await b.call("niulang.feature.add", { item: "panel", itemTitle: "Panel", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [0, 0], [400, 400]), length: 4 } });
    await b.call("niulang.feature.add", { item: "panel", feature: { feature: "pad", title: "Cell", sketch: rect("Cell", [5, 5], [30, 30], 4), length: 0.5 } });
    const positions = Array.from({ length: 144 }, (_, k) => [32 * (k % 12), 32 * Math.floor(k / 12), 0] as [number, number, number]).slice(1);
    const first = await b.call("niulang.feature.add", { item: "panel", feature: { feature: "pattern", title: "Cell grid", pattern: "table", features: ["panel-pad-2"], positions } });
    expect(first.text).not.toMatch(/Building now/);
    const body = first.tree.body;

    // A pocket inserted straight after the plate: every copy is built again.
    const adding = b.call("niulang.feature.add", { item: "panel", after: "panel-pad-1", feature: { feature: "pocket", title: "Slot", sketch: rect("Slot", [380, 380], [395, 395], 4), length: 4 } });
    let during: string | undefined;
    let done = false;
    void adding.finally(() => (done = true));
    while (!done && !during) {
      const t = (await b.call("niulang.body.get", { body })).text;
      if (/Building now/.test(t)) during = t;
      else await new Promise((r) => setTimeout(r, 100));
    }
    const after = await adding;
    expect(during, "body.get answered while the body was being built").toBeDefined();
    expect(during!).toMatch(/Building now \(\d+ s so far\): (starting|building (Plate|Slot|Cell|Cell grid) \(feature \d of 4\))/);
    expect(after.text).not.toMatch(/Building now/);
    expect((await b.call("niulang.body.get", { body })).text).not.toMatch(/Building now/);
    expect(after.tree.result?.status).toBe("ok");
  } finally {
    b.close();
  }
}, 300_000);

it("review H fix 2: two overlapping builds of one body (two writers): the building mark goes when the last one ends", async () => {
  const b = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
  const ada = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "human", id: "Ada" }, WebSocket as never);
  try {
    // A smaller panel (TEST DATA): a plate and a pad copied to 40 places, so a build takes a moment.
    await b.call("niulang.feature.add", { item: "panel2", itemTitle: "Panel 2", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [0, 0], [400, 400]), length: 4 } });
    await b.call("niulang.feature.add", { item: "panel2", feature: { feature: "pad", title: "Cell", sketch: rect("Cell", [5, 5], [30, 30], 4), length: 0.5 } });
    const positions = Array.from({ length: 41 }, (_, k) => [32 * (k % 12), 32 * Math.floor(k / 12), 0] as [number, number, number]).slice(1);
    const first = await b.call("niulang.feature.add", { item: "panel2", feature: { feature: "pattern", title: "Cell grid", pattern: "table", features: ["panel2-pad-2"], positions } });
    const body = first.tree.body;

    // Ben's and Ada's rebuilds run at once (builds are queued per body and writer, so these overlap); a third
    // starts as the first ends. Before the fix the second restored the first's stale mark and it stayed for good.
    const one = b.call("niulang.body.recompute", { body });
    const two = ada.call("niulang.body.recompute", { body });
    let seen = false;
    let done = 0;
    void one.finally(() => done++);
    void two.finally(() => done++);
    while (done < 2) {
      const t = (await b.call("niulang.body.get", { body })).text;
      if (/Building now/.test(t)) {
        seen = true;
        expect(t).toMatch(/Building now \(\d+ s so far\)/);
        expect(t).not.toMatch(/NaN/);
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    await Promise.all([one, two]);
    expect(seen, "body.get saw the build").toBe(true);
    expect((await b.call("niulang.body.get", { body })).text).not.toMatch(/Building now/);
    // And again staggered: Ada's starts while Ben's runs, and ends after it.
    const three = b.call("niulang.body.recompute", { body });
    await new Promise((r) => setTimeout(r, 20));
    const four = ada.call("niulang.body.recompute", { body });
    await Promise.all([three, four]);
    expect((await b.call("niulang.body.get", { body })).text).not.toMatch(/Building now/);
  } finally {
    b.close();
    ada.close();
  }
}, 300_000);
