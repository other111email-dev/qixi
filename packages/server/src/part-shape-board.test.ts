/**
 * A library part's own 3D shape wherever it is placed (Q0593), through the live session: on the board (top, turned, and
 * the bottom), before KiCad's model and after a person's choice, moved by hand, in the KiCad export with its file beside
 * the project, and in the board's STEP. The part is made up: a metal loop on one pad.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, genericLibrary, writeColouredStep } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { readStep } from "@qixi/step";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("part shape test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "vitest (not an AI)" };
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const mm = (v: number) => v * 1e6;
const STEEL = [0.7, 0.7, 0.72] as const;
type V = [number, number, number];
const box = (name: string, colour: typeof STEEL, a: V, b: V) => ({ type: "prism" as const, name, colour, points: [a, [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]]] as V[], extrude: [0, 0, b[2] - a[2]] as V });
/** Two feet 3 mm apart and a bar over them: 3.4 x 1 mm, `high` + 0.4 mm. */
const loop = (high = 2) => writeColouredStep("LOOP", [
  box("foot a", STEEL, [-1.7, -0.5, 0], [-1.3, 0.5, high]), box("foot b", STEEL, [1.3, -0.5, 0], [1.7, 0.5, high]), box("bar", STEEL, [-1.7, -0.5, high], [1.7, 0.5, high + 0.4]),
]);
const D = genericLibrary().cells["D"]!;
const part = {
  ...D, name: "LOOP", role: "family", description: "Made-up part (test data)", symbol: { ...D.symbol, libId: "fam:LOOP" }, source: { kind: "datasheet", ref: "made-up datasheet" },
  parameters: { package: { type: "choice", choices: ["L"], default: "L" } },
  views: { footprint: { byPackage: { L: { footprint: "Diode_SMD:D_SMF" } }, generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: { L: { maker: { page: 1, land: { G: 2, Y: 1.2, X: 1.2 }, body: { L: 3.4, W: 1 } } } } } } } },
  revision: 1, revisions: [],
};

describe("a library part's own 3D shape on the board (Q0593)", () => {
  let url = "", close: () => void = () => {};
  beforeAll(async () => {
    const http = await serve(0, {});
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
  });
  afterAll(() => close());

  it("placed, shown, moved, chosen otherwise, and carried in both exports", { timeout: 120_000 }, async () => {
    const s = await connectSession(url, ben, WebSocket as never), a = await connectSession(url, bot, WebSocket as never);
    const ctx: ToolContext = { call: (m, p) => a.call(m, p), project: async () => (await a.call("state.get", {}))?.project };
    try {
      await s.call("cell.create", { name: "shape" });
      await s.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
      const cell = (await s.call("libraries.putCell", { library: "fam", cell: part as never })).cell;
      const put = (x: number) => s.call("libraries.place", { library: "fam", cell: "LOOP", at: { x, y: 50.8 } });
      const one = (await put(50.8)).reference!, two = (await put(76.2)).reference!;
      const bare = (await put(101.6)).reference!;
      await s.call("layout.start", { from: "schematic", size: { w: 40, h: 30 } });
      const board = async () => (await s.call("layout.file", {}))!.board;
      const ask = async () => {
        const fps = (await board()).footprints;
        const now = () => s.call("models3d.chosenFor", { parts: fps.map((f) => ({ footprint: f.libId, mpns: [], ref: f.refdes })) });
        let r = await now();
        for (let i = 0; r.reading && i < 60; i++) await new Promise((next) => setTimeout(next, 250)), r = await now(); // as the 3D view does when told
        expect(r.unplaced).toBeUndefined();
        return Object.fromEntries(fps.map((f, i) => [f.refdes, r.chosen[i]]));
      };
      // No shape yet: nothing said, KiCad's model as before.
      expect((await ask())[one]).toBeNull();

      // A STEP that is turned and off centre: the pads say where it goes.
      const file = join(mkdtempSync(join(tmpdir(), "zhinu-step-")), "loop.step");
      writeFileSync(file, writeColouredStep("LOOP", [box("foot a", STEEL, [9.5, 3.3, 0], [10.5, 3.7, 2]), box("foot b", STEEL, [9.5, 6.3, 0], [10.5, 6.7, 2]), box("bar", STEEL, [9.5, 3.3, 2], [10.5, 6.7, 2.4])]));
      const maker = { kind: "manufacturer" as const, url: "https://example.com/loop.step", note: "made up" };
      await s.call("models3d.add", { cell: cell.id!, name: "loop.step", path: file, source: maker });
      const fitted = (await ask())[one]!;
      expect(fitted).toMatchObject({ own: true, path: "libraries/fam/LOOP.cell/views/3d/imported/LOOP.step", line: expect.stringMatching(/worked out/) });
      expect([90, 270]).toContain(fitted.placement!.rotate.z);

      // Set by hand, kept in the record beside the shape, and back to the worked-out one;
      const turned = { ...fitted.placement!, offset: { ...fitted.placement!.offset, z: 0.25 } };
      await s.call("models3d.place", { library: "fam", cell: "LOOP", placement: turned });
      expect((await ask())[one]!.placement).toEqual(turned);
      expect(await s.call("models3d.cell", { library: "fam", cell: "LOOP" })).toMatchObject({ how: "set", placement: turned });
      await s.call("models3d.place", { library: "fam", cell: "LOOP", placement: null });
      expect((await ask())[one]!.placement).toEqual(fitted.placement);

      // The same file again with a placement: the placement is taken; without one, nothing changes.
      await s.call("models3d.add", { cell: cell.id!, name: "loop.step", path: file, source: maker, placement: turned });
      expect((await ask())[one]!.placement).toEqual(turned);
      await s.call("models3d.add", { cell: cell.id!, name: "loop.step", path: file, source: maker });
      expect((await ask())[one]!.placement).toEqual(turned);
      await s.call("models3d.place", { library: "fam", cell: "LOOP", placement: null });

      // Turned and on the bottom; the third as it came.
      await s.call("layout.edit", { ops: [
        { op: "move_to", name: one, at: { x: mm(10), y: mm(10) }, rotation: 90 }, { op: "move_to", name: two, at: { x: mm(25), y: mm(20) }, rotation: 0 }, { op: "flip", names: [two] }, { op: "move_to", name: bare, at: { x: mm(35), y: mm(5) }, rotation: 0 },
      ] });
      const step = await runTool("export_layout_kicad", { format: "step" }, ctx);
      expect(step.text).toMatch(/with 3 parts/);
      const out = /Wrote (\S+\.step)/.exec(step.text)![1]!;
      const made = await readStep(new Uint8Array(readFileSync(out)));
      const boxes = made.meshes.map((m) => {
        const p = m.attributes.position.array, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
        for (let k = 0; k < p.length; k++) lo[k % 3] = Math.min(lo[k % 3]!, p[k]!), hi[k % 3] = Math.max(hi[k % 3]!, p[k]!);
        return { lo, hi, mid: lo.map((v, i) => (v + hi[i]!) / 2) };
      });
      const around = (x: number, y: number) => {
        const near = boxes.filter((b) => Math.hypot(b.mid[0]! - x, b.mid[1]! + y) < 3 && b.hi[0]! - b.lo[0]! < 10);
        return [0, 1, 2].map((i) => [Math.min(...near.map((b) => b.lo[i]!)), Math.max(...near.map((b) => b.hi[i]!))].map((v) => Math.round(v * 100) / 100));
      };
      const t = (await board()).thickness, origin = (await board()).footprints;
      const at = (ref: string) => origin.find((f) => f.refdes === ref)!.at;
      const p1 = at(one), p2 = at(two);
      // Board 0 … t; the turned part stands on its top along y, the other hangs under it along x.
      const size = (r: number[][]) => r.map(([lo, hi]) => Math.round((hi! - lo!) * 100) / 100);
      expect(size(around(p1.x, p1.y))).toEqual([1, 3.4, 2.4]);
      expect(around(p1.x, p1.y)[2]![0]).toBeCloseTo(t, 2);
      expect(size(around(p2.x, p2.y))).toEqual([3.4, 1, 2.4]);
      expect(around(p2.x, p2.y)[2]![1]).toBeCloseTo(0, 2);

      // KiCad's board file and its footprint library: the model beside the project.
      const pcb = await s.call("layout.exportKicad", { drc: false }), text = readFileSync(pcb.file, "utf8");
      expect(text.match(/\(model\s+"\$\{KIPRJMOD\}\/Qixi_Parts\.3dshapes\/LOOP\.step"/g)).toHaveLength(3);
      expect(readFileSync(join(dirname(pcb.file), "Qixi_Parts.3dshapes", "LOOP.step"))).toEqual(readFileSync(file));
      const sch = await s.call("cell.export", {}), lib = origin.find((f) => f.refdes === one)!.libId!.split(":")[1]!;
      expect(readFileSync(join(sch.dir, "Qixi_Parts.pretty", `${lib}.kicad_mod`), "utf8")).toContain("${KIPRJMOD}/Qixi_Parts.3dshapes/LOOP.step");
      expect(existsSync(join(sch.dir, "Qixi_Parts.3dshapes", "LOOP.step"))).toBe(true);
      if (kicadCli) {
        // KiCad itself puts them where Qixi does: its own STEP export, same frame.
        const theirs = join(dirname(pcb.file), "theirs.step");
        execFileSync("kicad-cli", ["pcb", "export", "step", "--force", "--no-dnp", "--subst-models", "--drill-origin", "-o", theirs, pcb.file], { stdio: "pipe", timeout: 90_000 });
        const k = (await readStep(new Uint8Array(readFileSync(theirs)))).meshes.flatMap((m) => { const z = Array.from(m.attributes.position.array).filter((_, i) => i % 3 === 2); return [[Math.min(...z), Math.max(...z)]]; });
        const high = Math.max(...k.map((z) => z[1]!)) - Math.min(...k.map((z) => z[0]!));
        // KiCad 9 stands parts 0.04 mm off the bare board on each side (measured); Qixi puts them on it, as its 3D view does.
        expect(high - (t + 4.8)).toBeGreaterThan(-0.01);
        expect(high - (t + 4.8)).toBeLessThan(0.1);
      }

      // A person's own choice for the footprint goes before the part's shape; an agent's doesn't.
      const footprint = origin.find((f) => f.refdes === one)!.libId!, other = join(dirname(file), "other.step");
      writeFileSync(other, loop(1));
      const rec = (await s.call("models3d.add", { footprint, name: "other.step", path: other, source: maker })).record;
      await a.call("models3d.check", { footprint, model: rec.id });
      await a.call("models3d.choose", { footprint, model: rec.id, reason: "test", differsBecause: "test" });
      expect((await ask())[one]!.own).toBe(true);
      await s.call("models3d.choose", { footprint, model: rec.id, reason: "I like it", differsBecause: "test" });
      expect((await ask())[one]).toMatchObject({ model: rec.id });
    } finally {
      s.close();
      a.close();
    }
  });
});
