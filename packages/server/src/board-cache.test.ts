/**
 * The board cache (D0205): opening a design imports its board in the background into a cache keyed by the
 * board files' bytes; a later board.get (even from a new server) reads it from there; changed files import again.
 */
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const fixtures = mkdtempSync(join(tmpdir(), "zhinu-fx-"));
mkdirSync(join(fixtures, "tiny"));
copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, "tiny/tiny.kicad_sch"));
copyFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), join(fixtures, "tiny/tiny.kicad_pcb"));
const CACHE = join(process.env.ZHINU_CONFIG_DIR, "cache", "boards");
const cached = () => (existsSync(CACHE) ? readdirSync(CACHE).filter((n) => n.endsWith(".json")) : []);

async function session() {
  const http = await serve(0, { fixtures });
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  return { c, close: () => (c.close(), http.close()) };
}

describe("board cache by file hash (D0205)", () => {
  it("imports in the background on open, reads the cache later, imports again when the files change", async () => {
    const a = await session();
    await a.c.call("cell.open", { id: "fixture/tiny" });
    // Opening started the import of the board without its fills: the cache fills without anyone asking for the board.
    await expect.poll(cached, { timeout: 20_000 }).toEqual([expect.stringMatching(/\.lite\.json$/)]);
    const first = await a.c.call("layout.file", {});
    expect(first).toMatchObject({ designId: "fixture/tiny", from: "kicad", files: ["tiny.kicad_pcb"] });
    expect(first!.board.footprints.map((f) => f.refdes)).toContain("TP1");
    // The whole board (no `fills: false`): the fills were imported for it, and cached too.
    // Zones keep their settings since layout format v2 (D0273): match the fill, not every field.
    expect(first!.board.zones).toMatchObject([{ layer: "In1.Cu", net: "GND", polygons: [[{ x: 101, y: 101 }, { x: 129, y: 101 }, { x: 129, y: 129 }, { x: 101, y: 129 }]] }]);
    expect(first!.fillsLater).toBeUndefined();
    expect(cached().sort()).toEqual([expect.stringMatching(/\.fills\.json$/), expect.stringMatching(/\.lite\.json$/)]);
    // While the board was loading, the session kept answering.
    expect((await a.c.call("state.get", {}))?.designId).toBe("fixture/tiny");
    a.close();

    // A new server reads the cached import (marked here so it shows), not the .kicad_pcb.
    const file = join(CACHE, cached().find((n) => n.endsWith(".lite.json"))!);
    writeFileSync(file, readFileSync(file, "utf8").replace(/"refdes":"TP1"/g, '"refdes":"CACHED1"'));
    const b = await session();
    await b.c.call("cell.open", { id: "fixture/tiny" });
    expect((await b.c.call("layout.file", {}))!.board.footprints.map((f) => f.refdes)).toContain("CACHED1");
    b.close();

    // Changed board file: a new key, imported again.
    appendFileSync(join(fixtures, "tiny/tiny.kicad_pcb"), "\n");
    const c = await session();
    await c.c.call("cell.open", { id: "fixture/tiny" });
    const again = await c.c.call("layout.file", {});
    expect(again!.board.footprints.map((f) => f.refdes)).toContain("TP1");
    expect(cached()).toHaveLength(4);
    c.close();
  });

  it("board.get { fills: false } sends the board without its fills, board.fills sends them (batch-6 B)", async () => {
    const a = await session();
    await a.c.call("cell.open", { id: "fixture/tiny" });
    const whole = (await a.c.call("layout.file", {}))!;
    const lite = (await a.c.call("layout.file", { fills: false }))!;
    expect(lite.fillsLater).toBe(true);
    expect(lite.board.zones).toEqual([]);
    expect({ ...lite, fillsLater: undefined, board: { ...lite.board, zones: whole.board.zones } }).toEqual({ ...whole, fillsLater: undefined });
    expect(await a.c.call("layout.fills", {})).toEqual({ designId: "fixture/tiny", zones: whole.board.zones });
    a.close();
  });
});

describe("withFills (batch-6 B)", () => {
  it("puts the fills into the board's text as if it had been written whole", async () => {
    const { liteBoardJson, withFills } = await import("./board.ts");
    const board = { boardSchemaVersion: 1, footprints: [{ refdes: "U1", value: '"fillsLater":true,' }], zones: [] } as never;
    const zones = [{ layer: "F.Cu", net: "GND", polygons: [[{ x: 1, y: 2 }]] }];
    const lite = liteBoardJson({ board, from: "kicad", files: ["a.kicad_pcb"], fillsLater: true });
    expect(JSON.parse(withFills(lite, JSON.stringify(zones)))).toEqual({ from: "kicad", files: ["a.kicad_pcb"], board: { ...(board as object), zones } });
    // A board with no fills to add is left as it is.
    const none = liteBoardJson({ board, from: "kicad", files: ["a.kicad_pcb"] });
    expect(withFills(none, "[]")).toBe(none);
  });

  it("a KiCad file that becomes a cell at its first save keeps its board, by its new id and by its old one (Qixi Q0084)", async () => {
    // The board asked for before the save, only after it, and still being imported at the save.
    for (const [name, when] of [["kept", "before"], ["later", "after"], ["under-way", "during"]] as const) {
      mkdirSync(join(fixtures, name));
      copyFileSync(join(REPO, "fixtures/kicad/rc_filter/rc_filter.kicad_sch"), join(fixtures, `${name}/${name}.kicad_sch`));
      // Bytes of its own: not in the cache yet.
      writeFileSync(join(fixtures, `${name}/${name}.kicad_pcb`), `${readFileSync(join(REPO, "fixtures/board/tiny/tiny.kicad_pcb"), "utf8")}${"\n".repeat(name.length)}`);
      const { c, close } = await session();
      try {
        await c.call("cell.open", { id: `fixture/${name}` });
        if (when === "before") expect(await c.call("layout.file", { fills: false })).toMatchObject({ designId: `fixture/${name}` });
        const { project } = (await c.call("state.get", {}))!, symbol = project.sheets[project.rootFile]!.symbols[0]!;
        await c.call("dispatch", { commands: { type: "symbol.move", args: { uuid: symbol.uuid, at: { x: symbol.at.x + 2.54, y: symbol.at.y } } } as never });
        const asked = when === "during" ? c.call("layout.file", { fills: false }) : undefined;
        await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 10_000 }).toBe(name);
        expect((await asked)?.board.footprints.length ?? 1).toBeGreaterThan(0);
        for (const id of [name, `fixture/${name}`]) {
          await c.call("cell.open", { id });
          const lite = (await c.call("layout.file", { fills: false }))!;
          expect({ when, id, designId: lite.designId, from: lite.from }).toEqual({ when, id, designId: name, from: "kicad" });
          expect(lite.board.footprints.map((f) => f.refdes)).toContain("TP1");
          expect((await c.call("layout.file", {}))!.designId).toBe(name);
          expect((await c.call("layout.fills", {}))!.designId).toBe(name);
        }
      } finally {
        close();
      }
      // Opened first under its new id, or by its old name, on a server that never saw the change.
      for (const id of [name, `fixture/${name}`]) {
        const later = await session();
        try {
          await later.c.call("cell.open", { id });
          const b = await later.c.call("layout.file", { fills: false });
          expect({ when, id, designId: b?.designId, from: b?.from }).toEqual({ when, id, designId: name, from: "kicad" });
        } finally {
          later.close();
        }
      }
    }
  });
});
