/**
 * The flattened harness drawing through the command API (batch 36 Y, Niulang 0235), on a Y harness: the Y demo's
 * cable (`y-demo-harness`: J1 with the 8-wire trunk, J2 with its first two, J3 with the other six, as batch 32 g5
 * drew it) routed as a Y in the ecc83 board-in-enclosure assembly (J1 at the board's hole P5, J2 and J3 at two
 * standoffs, a breakout above). The drawing's branch lengths are route.get's; the wire list is the cable's Netlist
 * window grouped by connector; PDF and DXF export it; with zhinu-link off it says it has no wire list; the agent tool
 * makes and reads it.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { featuresOn, polyLength, readDxf } from "@niulang/core";
import { computeNetlist, connectorsTable, designFilePlace, type LibSymbol, loadProject, type Project, saveProject, type SymbolInstance } from "@zhinu/core";
import { readCellDesignFiles } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAWING_TOOLS } from "./drawing-tools.ts";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { type Handlers, makeHandlers } from "./handlers.ts";

const ASM = "ecc83-in-enclosure";
const CABLE = "projects/y-harness-demo/y-demo-harness";
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];
const by = "Ben";

/** The Y demo's cable cell: J1 (8), J2 (2), J3 (6), each pin labelled with its net (as y-harness-demo.test.ts draws it). */
export function yCableProject(): Project {
  const lib = (n: number): LibSymbol => ({
    libId: `Connector_Generic:Conn_01x0${n}`, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
    pins: Array.from({ length: n }, (_, k) => ({ number: String(k + 1), name: `Pin_${k + 1}`, type: "passive", at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
  }) as unknown as LibSymbol;
  const conns: [string, string[]][] = [["J1", TRUNK], ["J2", TRUNK.slice(0, 2)], ["J3", TRUNK.slice(2)]];
  const libSymbols = Object.fromEntries(conns.map(([, nets]) => { const l = lib(nets.length); return [l.libId, l]; }));
  const symbols: SymbolInstance[] = [];
  const labels: unknown[] = [];
  conns.forEach(([ref, nets], i) => {
    symbols.push({ uuid: `u-${ref}`, libId: `Connector_Generic:Conn_01x0${nets.length}`, at: { x: i * 50, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: "Conn" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }] } as SymbolInstance);
    nets.forEach((net, k) => labels.push({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 50, y: -k * 10 }, angle: 0, size: 1.27 }));
  });
  return {
    schemaVersion: 30, name: "y-demo-harness", rootFile: "y.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "y.kicad_sch": { file: "y.kicad_sch", uuid: "root", libSymbols, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as unknown as Project;
}

/** The Y routed in the ecc83 assembly: a trunk from the board up to a breakout, two branches down to standoffs. */
export const Y_ROUTE = {
  title: "Y demo harness", ref: "W1", cable: "y-demo-harness",
  ends: [{ id: "J1", at: { instance: "board", ref: "hole:P5" } }, { id: "J2", at: { instance: "enclosure", ref: "Standoff 1" } }, { id: "J3", at: { instance: "enclosure", ref: "Standoff 4" } }],
  points: [{ id: "split", at: [0, 0, 70] as [number, number, number] }, { id: "over", at: [-20, 10, 60] as [number, number, number] }],
  branches: [{ id: "trunk", path: ["J1", "split"] }, { id: "to-j2", path: ["split", "over", "J2"] }, { id: "to-j3", path: ["split", "J3"] }],
  bendRadius: 6,
  slack: { mm: 40 },
  profile: { gauge: "24 AWG" },
};

describe.skipIf(!existsSync(ECC83_PCB))("the flattened harness drawing (Niulang 0235)", () => {
  let dir: string, kb: string, h: Handlers;
  const features = process.env.NIULANG_FEATURES;
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link,drawings";
    process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-harness-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-harness-"));
    kb = join(dir, "kb");
    await buildFixture(kb, { kicadCli: false });
    for (const [key, text] of Object.entries(saveProject(yCableProject()))) {
      const abs = join(kb, CABLE, designFilePlace(key));
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text);
    }
    h = makeHandlers(kb);
    await h["route.set"]({ assembly: ASM, by, route: Y_ROUTE });
  }, 60_000);
  afterAll(() => {
    if (features === undefined) delete process.env.NIULANG_FEATURES;
    else process.env.NIULANG_FEATURES = features;
    rmSync(dir, { recursive: true, force: true });
  });

  it("lays W1 flat: each branch at route.get's length, the breakout a joint, kept with the assembly as drawing format v4", async () => {
    const g = (await h["route.get"]({ assembly: ASM, route: "W1" })).routes[0]!.geometry;
    const made = await h["drawing.create"]({ item: ASM, route: "W1", by });
    expect(made.drawing).toMatchObject({ id: "harness-ecc83-in-enclosure-w1", of: "harness", schemaVersion: 4, sheet: "A3", harness: { assembly: ASM, route: "asm-ecc83-in-enclosure.route-w1", angles: "straight" } });
    const H = made.harness!;
    expect(H.branches.map((b) => b.id).sort()).toEqual(["to-j2", "to-j3", "trunk"]);
    for (const b of H.branches) {
      const want = g.branches.find((x) => x.id === b.id)!.length;
      expect(b.length).toBe(want);
      expect(b.drawn).toBeCloseTo(want, 6);
    }
    // On the sheet: each branch line is its length × the scale, and carries its length as a dimension.
    const lines = [...made.svg.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"[^>]*data-view="harness" data-line="(\d+)"/g)];
    expect(lines).toHaveLength(3);
    for (const m of lines) {
      const len = Math.hypot(Number(m[3]) - Number(m[1]), Number(m[4]) - Number(m[2]));
      expect(len).toBeCloseTo(H.branches[Number(m[5])]!.length * made.scale, 1);
    }
    expect(made.dims.map((d) => d.value)).toEqual(H.branches.map((b) => b.length));
    expect(H.cut.length).toBeCloseTo(g.length.length, 6);
    const stored = JSON.parse(readFileSync(join(kb, "projects/ecc83-pp/ecc83-in-enclosure/views/drawing/drawings.json"), "utf8"));
    expect(stored["harness-ecc83-in-enclosure-w1"]).toMatchObject({ kind: "drawing", schemaVersion: 4, of: "harness" });
    expect(made.text).toMatch(/flattened harness of W1, A3, scale [\d:.]+, branches straightened; trunk J1→split/);
    expect((await h["drawing.list"]({ item: ASM })).find((d) => d.id === made.drawing.id)?.route).toBe("asm-ecc83-in-enclosure.route-w1");
  });

  it("the wire list and connector faces are the cable's Netlist window, grouped by connector (This cell)", async () => {
    const a = await h["drawing.get"]({ drawing: "harness-ecc83-in-enclosure-w1" });
    const { project } = loadProject(readCellDesignFiles(kb, CABLE));
    const rows = connectorsTable(project, computeNetlist(project)).rows;
    expect(a.harness!.connectors.map((c) => c.id)).toEqual(rows.map((r) => r.cells.Connector));
    for (const [i, r] of rows.entries()) {
      const want = String(r.cells.Nets).split(", ").map((x) => { const t = x.split(" "); return `${t[0]} ${t[t.length - 1]!.replace(/^\//, "")}`; });
      expect(a.harness!.connectors[i]!.contacts.map((c) => `${c.pin} ${c.net}`)).toEqual(want);
    }
    expect(a.harness!.connectors.map((c) => c.contacts.length)).toEqual([8, 2, 6]);
    expect(a.harness!.wires!.map((w) => `${w.net}: ${w.ends.join(" ")}`)).toEqual([
      "v12: J1.1 J2.1", "gnd_pwr: J1.2 J2.2", "v3v3: J1.3 J3.1", "gnd: J1.4 J3.2", "sda: J1.5 J3.3", "scl: J1.6 J3.4", "int_n: J1.7 J3.5", "rst_n: J1.8 J3.6",
    ]);
    for (const w of a.harness!.wires!) expect(w.length).toBeGreaterThan(0);
    expect(a.svg).toContain("J1 face, 8 contacts");
    expect(a.svg).toContain("WIRE LIST");
  });

  it("exports with the drawing's PDF and DXF export", async () => {
    const pdf = await h["drawing.export"]({ drawing: "harness-ecc83-in-enclosure-w1", format: "pdf", by });
    expect(pdf.path).toBe("projects/ecc83-pp/ecc83-in-enclosure/views/drawing/derived/harness-ecc83-in-enclosure-w1.pdf");
    const bytes = readFileSync(join(kb, pdf.path));
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.toString("latin1")).toMatch(/WIRE LIST/);
    expect(pdf.text).toMatch(/the W1 harness laid flat, 3 branches, 8 wires/);
    const dxf = await h["drawing.export"]({ drawing: "harness-ecc83-in-enclosure-w1", format: "dxf", by });
    const d = readDxf(readFileSync(join(kb, dxf.path), "utf8"));
    expect(d.entities.filter((e) => e.layer === "VISIBLE")).toHaveLength(3);
    // Nothing changed since: no "export again".
    expect((await h["drawing.get"]({ drawing: "harness-ecc83-in-enclosure-w1" })).partChanged).toBeUndefined();
  });

  it("angles kept: each branch turned as routed, still at its true length; a manual dimension is refused", async () => {
    const a = await h["drawing.edit"]({ drawing: "harness-ecc83-in-enclosure-w1", set: { angles: "kept" }, by });
    if (!("harness" in a) || !a.harness) throw new Error("no harness");
    expect(a.harness.angles).toBe("kept");
    for (const b of a.harness.branches) expect(b.drawn).toBeCloseTo(b.length, 6);
    expect(a.text).toMatch(/turned as routed/);
    await expect(h["drawing.dimension"]({ drawing: "harness-ecc83-in-enclosure-w1", view: "harness", a: { line: 0 }, b: { line: 1 }, by })).rejects.toThrow(/dimensioned for you/);
    // The route moved: the drawing follows, and says it changed since the export.
    await h["route.set"]({ assembly: ASM, by, route: { ...Y_ROUTE, id: "asm-ecc83-in-enclosure.route-w1", points: [{ id: "split", at: [0, 0, 90] }, Y_ROUTE.points[1]!] } });
    const after = await h["drawing.get"]({ drawing: "harness-ecc83-in-enclosure-w1" });
    expect(after.harness!.branches.find((b) => b.id === "trunk")!.length).toBeGreaterThan(a.harness.branches.find((b) => b.id === "trunk")!.length);
    expect(after.partChanged).toBe(true);
    expect(after.text).toMatch(/changed since it was last exported/);
  });

  it("with zhinu-link off, the drawing says it has no wire list", async () => {
    // The add-ons are read when the handlers are made (as a server does at start): a second set with zhinu-link off.
    const off = makeHandlers(kb, { features: featuresOn("drawings") });
    const a = await off["drawing.get"]({ drawing: "harness-ecc83-in-enclosure-w1" });
    expect(a.harness!.wires).toBeNull();
    expect(a.harness!.wiresMissing).toMatch(/zhinu-link add-on is off/);
    expect(a.svg).toContain("Not read: the zhinu-link add-on is off");
    expect(a.text).toMatch(/no wire list \(the zhinu-link add-on is off/);
    // Still every connector's face (no contacts), and the branches.
    expect(a.harness!.connectors.map((c) => c.id)).toEqual(["J1", "J2", "J3"]);
    expect(a.harness!.branches).toHaveLength(3);
  });

  it("the agent tool makes and lists one; a harness of a part is refused in words", async () => {
    const tool = DRAWING_TOOLS.find((t) => t.name === "niulang_drawing")!;
    const call = ((m: string, p: Record<string, unknown>) => (h as unknown as Record<string, (p: unknown) => Promise<unknown>>)[m]!({ by: "claude-opus-5-5", ...p })) as never;
    const made = await tool.run({ create: true, item: ASM, route: "W1", angles: "straight", title: "W1 nail board" }, call);
    expect(made).toMatch(/^Made\. W1 nail board \(harness-ecc83-in-enclosure-w1-2\): flattened harness of W1/);
    expect(made).toMatch(/already had harness-ecc83-in-enclosure-w1 for this route/);
    expect(await tool.run({ list: true, item: ASM }, call)).toMatch(/harness-ecc83-in-enclosure-w1-2 "W1 nail board" of ecc83-in-enclosure: harness of route asm-ecc83-in-enclosure.route-w1/);
    await expect(h["drawing.create"]({ item: "ecc83-enclosure", route: "W1", by })).rejects.toThrow(/a harness drawing is of a cable routed in an assembly/);
    expect(await tool.run({ drawing: "harness-ecc83-in-enclosure-w1-2", remove: true }, call)).toBe("Deleted drawing harness-ecc83-in-enclosure-w1-2.");
    expect(polyLength([[0, 0], [3, 4]])).toBe(5);
  });

  it("settings with no effect on the drawing's kind are refused; an edit refused for a removed route leaves drawings.json as it was (batch 36 Y review)", async () => {
    const d = "harness-ecc83-in-enclosure-w1";
    await expect(h["drawing.edit"]({ drawing: d, set: { views: ["front"] }, by })).rejects.toThrow(/harness drawing has no views/);
    await expect(h["drawing.edit"]({ drawing: d, set: { projection: "first" }, by })).rejects.toThrow(/harness drawing has no projection/);
    const file = join(kb, "projects/ecc83-pp/ecc83-in-enclosure/views/drawing/drawings.json");
    const before = readFileSync(file);
    await h["route.remove"]({ assembly: ASM, route: "asm-ecc83-in-enclosure.route-w1", by });
    await expect(h["drawing.edit"]({ drawing: d, set: { title: "renamed" }, by })).rejects.toThrow();
    expect(readFileSync(file).equals(before)).toBe(true);
  });
});
