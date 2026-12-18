/**
 * Starter board oracle (D0085, D0014): a board sketch written as a
 * .kicad_pcb must load in kicad-cli 9 (DRC and SVG export run without parse
 * errors), read back through our own importer with the same outline, holes
 * and connector positions, and match the schematic the way Update PCB from
 * Schematic does: each placed footprint's path equals the component path in
 * kicad-cli's own netlist (the default matching), and KiCad's schematic
 * parity check (which matches by reference) never calls one "extra" or
 * "missing".
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rectPoints, type Sketch, sketchConnectorParts, sketchParts, type Project } from "@zhinu/core";
import { atom, child, children, importKicadPcb, importKicadSchematic, parseSExpr, starterBoardFromSketch, writeStarterPcb } from "@zhinu/kicad-io";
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

const library = (id: string): string | undefined => {
  const i = id.indexOf(":");
  const file = join(FOOTPRINTS, `${id.slice(0, i)}.pretty`, `${id.slice(i + 1)}.kicad_mod`);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
};

const load = (dir: string, root: string): Promise<Project> => importKicadSchematic(root, async (p) => readFileSync(join(dir, p), "utf8"));

/** A 100 × 70 mm board (1 unit = 0.5 mm) with four holes and these parts on its edges. */
function sketchFor(refs: string[]): Sketch {
  const edges = [
    { edge: "left" as const, rotation: 90, at: (i: number) => ({ x: 0, y: 30 + i * 40 }) },
    { edge: "top" as const, rotation: 0, at: (i: number) => ({ x: 40 + i * 50, y: 0 }) },
    { edge: "right" as const, rotation: 270, at: (i: number) => ({ x: 200, y: 30 + i * 40 }) },
    { edge: "bottom" as const, rotation: 180, at: (i: number) => ({ x: 40 + i * 50, y: 140 }) },
  ];
  return {
    id: "k", name: "starter", strokes: [], mmPerUnit: 0.5,
    shapes: [
      { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 200, h: 140 }), strokes: [], source: "recognized" },
      ...[[8, 8], [192, 8], [192, 132], [8, 132]].map(([x, y], i) => ({ id: `h${i}`, kind: "hole" as const, at: { x: x!, y: y! }, diameter: 3.2, strokes: [], source: "recognized" as const })),
      ...refs.map((ref, i) => {
        const e = edges[i % 4]!;
        return { id: `c${i}`, kind: "connector" as const, at: e.at(Math.floor(i / 4)), rotation: e.rotation, edge: e.edge, label: ref, ref, strokes: [], source: "typed" as const };
      }),
      { id: "k", kind: "keepout", points: rectPoints({ x: 120, y: 40, w: 40, h: 40 }), label: "antenna", strokes: [], source: "typed" },
    ],
  };
}

const tmp: string[] = [];
afterAll(() => tmp.forEach((d) => rmSync(d, { recursive: true, force: true })));

interface Drc { violations: { type: string; severity: string; description: string }[]; schematic_parity?: { type: string; description: string; items: { description: string }[] }[] }

function drc(pcb: string, parity: boolean): Drc {
  const out = join(pcb, "..", "drc.json");
  execFileSync("kicad-cli", ["pcb", "drc", "--format", "json", ...(parity ? ["--schematic-parity"] : []), "-o", out, pcb], { stdio: "pipe", timeout: 120_000 });
  return JSON.parse(readFileSync(out, "utf8")) as Drc;
}

const CASES = [
  { name: "pic_programmer (hierarchical, real connector footprints)", dir: join(DEMOS, "pic_programmer"), root: "pic_programmer.kicad_sch" },
  { name: "reused_sheet fixture (one sheet used twice: same symbol, two paths)", dir: join(import.meta.dirname, "../../fixtures/kicad/reused_sheet"), root: "reused_sheet.kicad_sch" },
];

describe.skipIf(!hasKicadCli)("starter .kicad_pcb in kicad-cli (D0085)", () => {
  for (const c of CASES) {
    it.skipIf(!existsSync(join(c.dir, c.root)))(c.name, async () => {
      const project = await load(c.dir, c.root);
      const connectors = sketchConnectorParts(project);
      // Connectors where there are any, else any parts: the path matching is the same.
      const parts = (connectors.length ? connectors : sketchParts(project)).slice(0, 6);
      expect(parts.length).toBeGreaterThan(0);
      const sketch = sketchFor(parts.map((p) => p.ref));
      const joined = starterBoardFromSketch(project, sketch)!;
      const { text } = writeStarterPcb(joined.board, { footprint: library });

      const work = mkdtempSync(join(tmpdir(), "zhinu-starter-"));
      tmp.push(work);
      cpSync(c.dir, work, { recursive: true });
      const pcb = join(work, c.root.replace(/\.kicad_sch$/, ".kicad_pcb"));
      writeFileSync(pcb, text);

      // kicad-cli loads it: DRC runs and SVG export plots.
      const plain = drc(pcb, false);
      const types = new Set(plain.violations.map((v) => v.type));
      // Placement findings only (a big connector reaching the keep-out is the sketch's doing), never a file problem.
      for (const t of types) expect(["items_not_allowed", "lib_footprint_mismatch", "lib_footprint_issues", "silk_overlap", "silk_over_copper", "text_height", "courtyards_overlap", "solder_mask_bridge"]).toContain(t);
      execFileSync("kicad-cli", ["pcb", "export", "svg", "--mode-single", "-l", "Edge.Cuts,F.Cu,Dwgs.User", "-o", join(work, "board.svg"), pcb], { stdio: "pipe", timeout: 120_000 });
      expect(readFileSync(join(work, "board.svg"), "utf8")).toContain("<svg");

      // Update PCB's default matching: footprint path = the component's sheet path + symbol uuid in KiCad's own netlist
      // (board_netlist_updater.cpp UpdateNetlist; COMPONENT::GetPath from the netlist's sheetpath tstamps).
      execFileSync("kicad-cli", ["sch", "export", "netlist", "--format", "kicadsexpr", "-o", join(work, "ref.net"), join(work, c.root)], { stdio: "pipe", timeout: 120_000 });
      const kicadPaths = new Map<string, string>();
      for (const comp of children(child(parseSExpr(readFileSync(join(work, "ref.net"), "utf8")), "components")!, "comp")) {
        const sheet = atom(child(child(comp, "sheetpath")!, "tstamps"))!;
        kicadPaths.set(atom(child(comp, "ref"))!, `${sheet}${atom(child(comp, "tstamps"))}`);
      }
      const ours = new Map(children(parseSExpr(text), "footprint").flatMap((f) => {
        const ref = children(f, "property").find((p) => atom(p, 1) === "Reference");
        const path = atom(child(f, "path"));
        return ref && path ? [[atom(ref, 2)!, path] as const] : [];
      }));
      for (const p of parts) expect(ours.get(p.ref), p.ref).toBe(kicadPaths.get(p.ref));

      // The reference matching ("re-link by reference"), as KiCad's parity check sees it: every placed part is found in the schematic.
      const parity = drc(pcb, true);
      const issues = (parity.schematic_parity ?? []).map((v) => `${v.type}: ${v.description} ${v.items.map((x) => x.description).join(", ")}`);
      for (const p of parts) {
        const mine = issues.filter((x) => new RegExp(`\\b${p.ref}\\b`).test(x));
        // A placeholder (footprint not in the installed library) shows as a footprint mismatch, which F8 fixes; never extra/missing.
        expect(mine.filter((x) => !x.startsWith("footprint_symbol_mismatch") && !x.startsWith("net_conflict")), `${p.ref}: ${mine.join(" | ")}`).toEqual([]);
      }
      expect(issues.some((x) => x.startsWith("extra_footprint"))).toBe(false);

      // Our importer reads back what the sketch said.
      const board = importKicadPcb(readFileSync(pcb, "utf8"), "starter.kicad_pcb");
      const o = board.outline[0]!;
      expect(o.type === "polygon" && o.points).toEqual([{ x: 50, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 120 }, { x: 50, y: 120 }]);
      expect(board.footprints.filter((f) => f.refdes.startsWith("H")).map((f) => f.at)).toEqual([{ x: 54, y: 54 }, { x: 146, y: 54 }, { x: 146, y: 116 }, { x: 54, y: 116 }]);
      for (const conn of joined.board.connectors) {
        const fp = board.footprints.find((f) => f.refdes === conn.ref)!;
        expect(fp, conn.ref).toBeDefined();
        expect(fp.rotation).toBe(conn.rotation === 270 ? -90 : conn.rotation);
        // The connector sits inside the board, at the drawn point along its edge (within its own size).
        const at = { x: conn.at.x + 50, y: conn.at.y + 50 };
        const pts = fp.pads.length ? fp.pads.map((p) => p.at) : [fp.at];
        const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
        if (conn.edge === "left" || conn.edge === "right") expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - at.y)).toBeLessThan(15);
        else expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - at.x)).toBeLessThan(15);
        for (const p of pts) expect(p.x >= 49.9 && p.x <= 150.1 && p.y >= 49.9 && p.y <= 120.1, `${conn.ref} pad at ${p.x},${p.y}`).toBe(true);
      }
    }, 240_000);
  }
});
