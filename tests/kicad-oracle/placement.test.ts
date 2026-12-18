/**
 * Placement oracle (D0094, D0014): a placement planned from a board sketch
 * and knowledge groups, accepted by a person, becomes a starter .kicad_pcb
 * with KiCad's real footprints that kicad-cli loads; KiCad's DRC finds no
 * overlapping courtyards among the parts we placed and none outside the
 * board; each placed footprint matches its schematic symbol the way Update
 * PCB from Schematic does (path); and the decoupling caps' pads end up next
 * to their IC's power pad on the board KiCad reads.
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, computeNetlist, Engine, placementProposal, type Project, rectPoints, sketchParts } from "@zhinu/core";
import { footprintInfo, importKicadPcb, importKicadSchematic, starterBoardFromSketch, writeStarterPcb } from "@zhinu/kicad-io";
import { afterAll, describe, expect, it } from "vitest";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const FOOTPRINTS = process.env.KICAD9_FOOTPRINT_DIR ?? "/usr/share/kicad/footprints";
const hasKicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const demo = join(DEMOS, "pic_programmer");
const library = (id: string): string | undefined => {
  const i = id.indexOf(":");
  const file = join(FOOTPRINTS, `${id.slice(0, i)}.pretty`, `${id.slice(i + 1)}.kicad_mod`);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
};
const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const ben: Actor = { kind: "human", id: "Ben" };
let n = 0;
const host = { now: () => "2026-11-18T12:00:00Z", newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` };

describe.skipIf(!hasKicadCli || !existsSync(demo) || !existsSync(FOOTPRINTS))("placement in kicad-cli", () => {
  it("an accepted placement is a starter board KiCad loads, with no overlaps and caps by their IC's power pins", async () => {
    const project: Project = await importKicadSchematic("pic_programmer.kicad_sch", async (p) => readFileSync(join(demo, p), "utf8"));
    const e = new Engine(project, host);
    const id = (ref: string) => sketchParts(e.state).find((p) => p.ref === ref)!.symbol.uuid;
    const sk = e.dispatch(ben, { type: "sketch.create", args: { name: "programmer", kind: "board", mmPerUnit: 1 } }).created[0]!;
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: sk, shapes: [
      { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 130, h: 90 }), strokes: [], source: "typed" },
      { id: "r5", kind: "region", box: { x: 8, y: 8, w: 55, h: 45 }, ref: "U5", strokes: [], source: "typed" },
      { id: "r2", kind: "region", box: { x: 70, y: 8, w: 50, h: 35 }, ref: "U2", strokes: [], source: "typed" },
      { id: "r3", kind: "region", box: { x: 70, y: 48, w: 55, h: 38 }, ref: "U3", strokes: [], source: "typed" },
    ] } });
    e.dispatch(ben, [
      { type: "knowledge.group.create", args: { name: "PIC socket decoupling", kind: "decoupling", members: [{ type: "symbol", id: id("U5") }, { type: "symbol", id: id("C6") }, { type: "symbol", id: id("C7") }] } },
      { type: "knowledge.group.create", args: { name: "7805 output", kind: "decoupling", members: [{ type: "symbol", id: id("U3") }, { type: "symbol", id: id("C1") }] } },
    ]);
    const lookup = (lib: string) => {
      const t = library(lib);
      return t ? footprintInfo(t) : undefined;
    };
    const { plan, command } = placementProposal(e.state, undefined, lookup);
    expect(plan.parts.map((p) => p.ref).sort()).toEqual(["C1", "C6", "C7", "U2", "U3", "U5"]);
    expect(plan.parts.every((p) => !/estimated/.test(p.why))).toBe(true); // real library sizes
    e.dispatch(ben, command);
    // Nothing goes on the board until a person keeps it.
    expect(starterBoardFromSketch(e.state, e.state.sketches[sk]!)!.board.parts).toBeUndefined();
    e.dispatch(ben, { type: "layout.placement.decide", args: { sketch: sk, refs: "all", decision: "accepted" } });
    const joined = starterBoardFromSketch(e.state, e.state.sketches[sk]!)!;
    expect(joined.board.parts!.map((p) => p.ref).sort()).toEqual(["C1", "C6", "C7", "U2", "U3", "U5"]);
    const { text, warnings } = writeStarterPcb(joined.board, { footprint: library });
    expect(warnings).toEqual([]);

    const dir = mkdtempSync(join(tmpdir(), "zhinu-place-"));
    tmp.push(dir);
    cpSync(demo, dir, { recursive: true });
    const pcb = join(dir, "pic_programmer.kicad_pcb");
    writeFileSync(pcb, text);
    execFileSync("kicad-cli", ["pcb", "drc", "--format", "json", "--schematic-parity", "-o", join(dir, "drc.json"), pcb], { stdio: "pipe", timeout: 120_000 });
    const drc = JSON.parse(readFileSync(join(dir, "drc.json"), "utf8")) as { violations: { type: string; description: string; items: { description: string }[] }[]; schematic_parity: { type: string; items: { description: string }[] }[] };
    const placed = /\b(C1|C6|C7|U2|U3|U5)\b/;
    const ours = drc.violations.filter((v) => v.items.some((i) => placed.test(i.description)));
    expect(ours.filter((v) => v.type === "courtyards_overlap" || v.type === "copper_edge_clearance" || v.type === "silk_edge_clearance").map((v) => `${v.type}: ${v.items.map((i) => i.description).join(" / ")}`)).toEqual([]);
    // Placed footprints are the schematic's: never "extra" for KiCad's parity check.
    expect(drc.schematic_parity.filter((v) => v.type === "extra_footprint" && v.items.some((i) => placed.test(i.description)))).toEqual([]);

    // On the board as KiCad wrote it: each decoupling cap's power pad is close to the IC's pad on the same net.
    const board = importKicadPcb(text, "starter.kicad_pcb");
    const nets = computeNetlist(e.state).nets;
    const padOf = (ref: string, net: string) => {
      const pins = nets.find((x) => x.name === net)!.nodes.filter((x) => x.ref === ref).map((x) => x.pin);
      return board.footprints.find((f) => f.refdes === ref)!.pads.filter((p) => pins.includes(p.number)).map((p) => p.at);
    };
    const dist = (cap: string, ic: string, net: string) => Math.min(...padOf(cap, net).flatMap((a) => padOf(ic, net).map((b) => Math.hypot(a.x - b.x, a.y - b.y))));
    expect(dist("C6", "U5", "/pic_sockets/VCC_PIC")).toBeLessThan(8);
    expect(dist("C7", "U5", "/pic_sockets/VCC_PIC")).toBeLessThan(8);
    // Footprints sit inside the outline (50..180, 50..140 on the page).
    for (const f of board.footprints.filter((x) => placed.test(x.refdes))) for (const p of f.pads) expect(p.at.x > 50 && p.at.x < 180 && p.at.y > 50 && p.at.y < 140, `${f.refdes}.${p.number}`).toBe(true);
  }, 180_000);
});
