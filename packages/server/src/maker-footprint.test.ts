/**
 * The maker's pads from a library cell to KiCad, through the live session (D0556): placed from the cell's numbers,
 * seen as a footprint, on the layout, in the exported project's own library (read by kicad-cli), kept after the library
 * is gone, and KiCad's footprint by choice.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, genericLibrary } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { parseFootprint } from "@zhinu/kicad-io";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("maker footprint test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const ben: Actor = { kind: "human", id: "Ben" };
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const D = genericLibrary().cells["D"]!;
const KICAD = "Diode_SMD:D_SMF";
/** A made-up diode (test data): the maker's pads for one package, a pattern without a gap for the other. */
const diode = (gap: number) => ({
  ...D, name: "TD1", role: "family", description: "Made-up diode (test data)", symbol: { ...D.symbol, libId: "fam:TD1" }, source: { kind: "datasheet", ref: "made-up datasheet" },
  parameters: { package: { type: "choice", choices: ["SOD-123FL", "SMA"], default: "SOD-123FL" } },
  views: {
    footprint: {
      byPackage: { "SOD-123FL": { footprint: KICAD }, SMA: { footprint: "Diode_SMD:D_SMA" } },
      generator: { id: "zhinu.ipc7351b", version: 1, settings: { packages: {
        "SOD-123FL": { maker: { page: 3, land: { G: gap, Y: 1.2, X: 1.2 }, body: { L: 2.8, W: 1.8, over: [3.5, 4] } } },
        SMA: { maker: { page: 4, land: { Y: 1.5, X: 1.7 }, body: { L: 4.3, W: 2.6 } } },
      } } },
    },
  },
  revision: 1, revisions: [],
});

describe("the maker's pads, from the library to KiCad (D0556)", () => {
  let url = "", close: () => void = () => {};
  beforeAll(async () => {
    const http = await serve(0, {});
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    close = () => http.close();
  });
  afterAll(() => close());

  it("placed, seen, chosen, updated, laid out, exported, and kept without its library", { timeout: 120_000 }, async () => {
    const s = await connectSession(url, ben, WebSocket as never);
    const ctx: ToolContext = { call: (m, p) => s.call(m, p), project: async () => (await s.call("state.get", {}))?.project };
    const project = async () => (await s.call("state.get", {}))!.project;
    const field = async (uuid: string) => Object.values((await project()).sheets).flatMap((d) => d.symbols).find((x) => x.uuid === uuid)!.fields["Footprint"]!;
    try {
      await s.call("cell.create", { name: "maker" });
      await s.call("libraries.create", { name: "fam", title: "Made-up (test data)" });
      await s.call("libraries.putCell", { library: "fam", cell: diode(2) });

      // The library view: the maker's, how KiCad's differs, and for the other package why it is KiCad's.
      const out = await s.call("libraries.output", { library: "fam", cell: "TD1" });
      expect(out.footprint).toMatchObject({ source: "generated", generator: "qixi.maker-pads", libId: KICAD });
      expect(out.pads).toMatchObject({ by: "maker", page: 3 });
      if (kicadFootprintDir()) expect(out.pads!.kicad).toMatchObject({ libId: KICAD, differ: expect.stringMatching(/Pad 1/) });
      const sma = await s.call("libraries.output", { library: "fam", cell: "TD1", inputs: { package: "SMA" } });
      expect(sma.footprint).toEqual({ source: "stored", libId: "Diode_SMD:D_SMA" });
      expect(sma.pads).toEqual({ by: "kicad", why: expect.stringMatching(/needs two of gap/) });

      // Placed: the maker's by default, KiCad's when asked for or when the maker's aren't complete.
      const put = (x: number, more: object = {}) => s.call("libraries.place", { library: "fam", cell: "TD1", at: { x, y: 50.8 }, ...more });
      const d1 = await put(50.8), d2 = await put(76.2, { footprint: "kicad" }), d3 = await put(101.6, { package: "SMA" });
      const id = await field(d1.uuid!);
      expect(id).toMatch(/^Qixi_Parts:TD1_SOD-123FL_[0-9a-f]{8}$/);
      expect(d1.pads).toMatchObject({ by: "maker", page: 3 });
      expect([await field(d2.uuid!), d2.pads]).toEqual([KICAD, { by: "kicad", page: 3, why: "KiCad's were asked for" }]);
      expect([await field(d3.uuid!), d3.pads!.why]).toEqual(["Diode_SMD:D_SMA", expect.stringMatching(/needs two of gap/)]);
      expect(Object.keys((await project()).libraries!.footprints!)).toEqual([id]);

      // Seen as any footprint: drawn, its pads checked against the pins, offered in the chooser.
      const seen = await s.call("footprint.get", { libId: id, ref: d1.reference! });
      expect(seen.footprint.pads.filter((p) => p.copper).map((p) => [p.number, p.x, p.y, p.w, p.h])).toEqual([["1", -1.6, 0, 1.2, 1.2], ["2", 1.6, 0, 1.2, 1.2]]);
      expect(seen.issues).toEqual([]);
      // KiCad's 3D model of the package stands on it where KiCad's footprints are here.
      if (kicadFootprintDir()) expect(seen.footprint.models!.map((m) => m.path)).toEqual([expect.stringMatching(/Diode_SMD\.3dshapes\/D_SMF\./)]);
      expect((await s.call("footprint.check", { refs: [d1.reference!] })).parts[0]).toMatchObject({ footprint: id, padCount: 2, issues: [] });
      expect((await s.call("footprint.search", { query: "", pinCount: 2, limit: 5 })).hits[0]!.libId).toBe(id);
      // The other one, as the chooser sets it, and back.
      const choose = (uuid: string, value: string) => s.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid, name: "Footprint", value } }] as never });
      await choose(d2.uuid!, id);
      expect(await field(d2.uuid!)).toBe(id);
      await choose(d2.uuid!, KICAD);

      // A newer version of the part with other pads: who has the maker's gets the new ones, who chose KiCad's keeps them.
      await s.call("libraries.putCell", { library: "fam", cell: diode(2.2) });
      await s.call("libraries.updateParts", { library: "fam", cell: "TD1" });
      const next = await field(d1.uuid!);
      expect(next).toMatch(/^Qixi_Parts:/);
      expect(next).not.toBe(id);
      expect([await field(d2.uuid!), await field(d3.uuid!)]).toEqual([KICAD, "Diode_SMD:D_SMA"]);

      // An agent's placing says whose pads they are.
      const said = await runTool("place_library_part", { library: "fam", cell: "TD1", at: { x: 127, y: 50.8 } }, ctx);
      expect(said.text).toMatch(/Footprint: the maker's pads \(datasheet page 3\)/);
      const d4 = said.text.match(/Placed (D\d+)/)![1]!;

      // The library is gone: the cell still has its footprint.
      renameSync(join(WS, "libraries/fam"), join(mkdtempSync(join(tmpdir(), "zhinu-gone-")), "fam"));
      expect((await s.call("footprint.get", { libId: next })).footprint.pads).toHaveLength(2);

      // Laid out with the maker's pads.
      await s.call("layout.start", { from: "schematic", size: { w: 40, h: 30 } });
      const board = (await s.call("layout.file", {}))!.board;
      const on = board.footprints.find((f) => f.refdes === d1.reference)!;
      expect(on.pads.map((p) => [p.number, p.size.w, p.size.h])).toEqual([["1", 1.2, 1.2], ["2", 1.2, 1.2]]);

      // Exported: the project's own library, one footprint for the two parts that share it, named in KiCad's netlist.
      const ex = await s.call("cell.export", {});
      const file = join(ex.dir, "Qixi_Parts.pretty", `${next.split(":")[1]}.kicad_mod`);
      expect(readdirSync(dirname(file))).toEqual([`${next.split(":")[1]}.kicad_mod`]);
      expect(readFileSync(join(ex.dir, "fp-lib-table"), "utf8")).toContain('(name "Qixi_Parts")(type "KiCad")(uri "${KIPRJMOD}/Qixi_Parts.pretty")'.replaceAll(")(", ") ("));
      expect(ex.footprintsMissing).toBeUndefined();
      if (kicadCli) {
        expect(ex.check).toMatchObject({ ok: true, footprints: 4 });
        // KiCad's own reader: it loads the library and writes it back with the same pads.
        const back = join(mkdtempSync(join(tmpdir(), "zhinu-fp-")), "back.pretty");
        execFileSync("kicad-cli", ["fp", "upgrade", "--force", "-o", back, dirname(file)], { stdio: "pipe", timeout: 60_000 });
        const pads = (f: string) => parseFootprint(readFileSync(f, "utf8"))!.pads.map((p) => [p.number, p.x, p.y, p.w, p.h, p.shape, p.layers]);
        expect(pads(join(back, `${next.split(":")[1]}.kicad_mod`))).toEqual(pads(file));
        const pcb = await s.call("layout.exportKicad", { drc: true });
        expect(pcb.drc!.ran).toBe(true);
        expect(existsSync(join(dirname(pcb.file), "Qixi_Parts.pretty", `${next.split(":")[1]}.kicad_mod`))).toBe(true);
        expect(readFileSync(pcb.file, "utf8")).toContain(`(footprint "${next}"`);
        // KiCad finds the board's footprint in the library beside it, the same as the board's.
        const report = JSON.parse(readFileSync(`${pcb.file}.drc.json`, "utf8")) as { violations: { type: string; description: string; items: { description: string }[] }[] };
        const ours = report.violations.filter((v) => /^lib_footprint/.test(v.type) && v.items.some((i) => i.description.includes(d4) || i.description.includes(d1.reference!)));
        expect(ours).toEqual([]);
      }
    } finally {
      s.close();
    }
  });
});
