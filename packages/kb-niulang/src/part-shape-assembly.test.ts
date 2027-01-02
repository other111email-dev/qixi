/**
 * A part drawn in Niulang, on a board laid out in Qixi, in an assembly (Qixi Q0593), through the session with the real
 * engine: the part's 3D is saved on its library cell, the board shows it, and the board's body in Niulang has it, so a
 * lid too low clashes with the part and not with the bare board. Drawn again, the assembly has the new one. Made-up parts.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, genericLibrary, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { withNiulangRules } from "./fixture.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type S = Methods & NiulangSessionMethods;
const sketch = (w: number, h: number) => (({ id: _i, ...s }) => s)(rectangleSketch({ id: "x", width: w, height: h, at: [-w / 2, -h / 2] }));
const D = genericLibrary().cells["D"]!;
let dir: string, url: string, http: Server;
beforeAll(async () => {
  process.env.ZHINU_FEATURES = `${NIULANG_ADDON_ID},layout`;
  process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
  process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "niulang-cache-"));
  dir = mkdtempSync(join(tmpdir(), "niulang-shape-"));
  for (const [p, t] of Object.entries(newKbFiles("Part shape test"))) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), p === "_kb/ownership.md" ? withNiulangRules(t) : t);
  }
  http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
}, 60_000);
afterAll(() => {
  serverEngine().close();
  http?.close();
  delete process.env.ZHINU_FEATURES;
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

it("drawn in Niulang, on the board by itself, and in the board's assembly", { timeout: 180_000 }, async () => {
  const b = await connectSession<S>(url, ben, WebSocket as never);
  try {
    await b.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
    const cell = (await b.call("libraries.putCell", { library: "fam", cell: {
      ...D, name: "TOWER", role: "family", description: "Made-up part (test data)", symbol: { ...D.symbol, libId: "fam:TOWER" }, source: { kind: "datasheet", ref: "made-up datasheet" },
      parameters: { package: { type: "choice", choices: ["T"], default: "T" } },
      views: { footprint: { byPackage: { T: { footprint: "Diode_SMD:D_SMF" } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { T: { maker: { page: 1, land: { G: 1, Y: 2, X: 1.5 }, body: { L: 4, W: 2 } } } } } } } },
      revision: 1, revisions: [],
    } as never })).cell;
    const draw = (await b.call("niulang.feature.add", { item: cell.id!, feature: { feature: "pad", title: "Body", sketch: sketch(4, 2), length: 9 } as never }));
    await b.call("niulang.library.add", { item: cell.id! });

    const board = (await b.call("cell.create", { name: "tower board" })).designId;
    const ref = (await b.call("libraries.place", { library: "fam", cell: "TOWER", at: { x: 50.8, y: 50.8 } })).reference!;
    await b.call("layout.start", { from: "schematic", size: { w: 30, h: 20 } });
    await b.call("layout.edit", { ops: [{ op: "move_to", name: ref, at: { x: 10e6, y: 10e6 } }] });
    const fp = (await b.call("layout.file", {}))!.board.footprints[0]!;
    const ask = () => b.call("models3d.chosenFor", { parts: [{ footprint: fp.libId!, mpns: [], ref }] });
    let r = await ask();
    for (let i = 0; r.reading && i < 60; i++) await new Promise((next) => setTimeout(next, 250)), r = await ask();
    expect(r.chosen[0]).toMatchObject({ own: true, placement: { offset: { x: 0, y: 0, z: 0 }, rotate: { x: 0, y: 0, z: 0 } } });

    // In an assembly with a lid over it: 1.6 of board and 9 of part, so a lid at 5 clashes and one at 12 doesn't.
    const id = (await b.call("niulang.items.list", {})).find((i) => i.title === "tower board" || i.dir.endsWith("tower board"))!.id;
    expect((await b.call("niulang.item.get", { item: id })).bodies).toHaveLength(1);
    const lid = await b.call("niulang.feature.add", { item: "lid", itemTitle: "Lid", newPart: true, feature: { feature: "pad", title: "Lid", sketch: sketch(60, 60), length: 1 } as never });
    const asm = await b.call("niulang.assembly.create", { title: "Boxed board", parts: [{ item: id }, { item: "lid" }] });
    expect(lid.tree.body).toBeTruthy();
    const assembly = asm.item.id, [boardAt, lidAt] = [id, "lid"].map((item) => asm.placed.find((i) => i.item === item)!.instance) as [string, string];
    await b.call("niulang.assembly.place", { assembly, instance: boardAt, at: [0, 0, 0] });
    const clash = async (z: number) => {
      await b.call("niulang.assembly.place", { assembly, instance: lidAt, at: [10, -10, z] });
      const r = await b.call("niulang.clash.check", { assembly, mesh: false });
      expect(r.skipped).toEqual([]);
      return r.clashes.length;
    };
    expect([await clash(5), await clash(12)]).toEqual([1, 0]);

    // Drawn 3 mm taller and saved: the board's 3D view and the assembly have it, the lid at 12 is in the way.
    await b.call("niulang.feature.edit", { feature: draw.features[0]!.feature.id, set: { length: 12 } });
    await b.call("niulang.library.add", { item: cell.id! });
    expect(await clash(12)).toBe(1);
  } finally {
    b.close();
  }
});
