/** Net highlighting across exploded sub-sheets (D0081): through sheet pins, never by name alone. */
import { computeNetlist, type Project, type SheetDoc } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { innerNetAt, tintKeys } from "./overlays.ts";

const sheet = (file: string, uuid: string, rest: Partial<SheetDoc> = {}): SheetDoc => ({
  file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, ...rest,
});
const label = (uuid: string, kind: "local" | "hierarchical", text: string, at: { x: number; y: number }) => ({ uuid, kind, text, at, angle: 0, size: 1.27 });

/**
 * Root: wire rw (labelled SIG) to box A's sheet pin SIG, and box B with no pins.
 * A: hierarchical label SIG on wire aw (the same net as rw), and a separate wire ax.
 * B: a local label SIG on wire bw: same name, a different net.
 */
function design(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": sheet("r.kicad_sch", "root", {
        wires: [{ a: { x: 20, y: 60 }, b: { x: 50, y: 60 }, uuid: "rw" }],
        labels: [label("rl", "local", "SIG", { x: 20, y: 60 })],
        sheets: [
          { uuid: "sa", name: "A", file: "a.kicad_sch", at: { x: 50, y: 50 }, size: { x: 40, y: 30 }, pins: [{ name: "SIG", at: { x: 50, y: 60 }, angle: 180 }] },
          { uuid: "sb", name: "B", file: "b.kicad_sch", at: { x: 120, y: 50 }, size: { x: 40, y: 30 }, pins: [] },
        ] as unknown as SheetDoc["sheets"],
      }),
      "a.kicad_sch": sheet("a.kicad_sch", "a", {
        wires: [{ a: { x: 10, y: 10 }, b: { x: 60, y: 10 }, uuid: "aw" }, { a: { x: 10, y: 40 }, b: { x: 60, y: 40 }, uuid: "ax" }],
        labels: [label("al", "hierarchical", "SIG", { x: 10, y: 10 })],
      }),
      "b.kicad_sch": sheet("b.kicad_sch", "b", {
        wires: [{ a: { x: 10, y: 10 }, b: { x: 60, y: 10 }, uuid: "bw" }],
        labels: [label("bl", "local", "SIG", { x: 10, y: 10 })],
      }),
    },
  };
}

describe("net highlight across exploded sub-sheets (D0081)", () => {
  const project = design();
  const { itemNets } = computeNetlist(project);
  const scene = buildScene(project, undefined, { all: 1 });
  const sig = itemNets.get("/root|rw")!;

  it("the netlist sees one net through the sheet pin and another under the same name in B", () => {
    expect(itemNets.get("/root/sa|aw")).toBe(sig);
    expect(itemNets.get("/root/sb|bw")).toBeDefined();
    expect(itemNets.get("/root/sb|bw")).not.toBe(sig);
  });

  it("lights the net on the parent and inside box A, not B's same-named local net", () => {
    const keys = tintKeys({ type: "net", name: sig }, scene, itemNets, project);
    expect(keys).toEqual(expect.arrayContaining(["rw", "rl", "/root/sa|aw", "/root/sa|al", "/root/sa|pt:10,10"]));
    expect(keys.some((k) => k.startsWith("/root/sb|"))).toBe(false);
    expect(keys).not.toContain("/root/sa|ax");
  });

  it("collapsed boxes get no inner keys", () => {
    const keys = tintKeys({ type: "net", name: sig }, buildScene(project), itemNets, project);
    expect(keys.some((k) => k.startsWith("/"))).toBe(false);
  });

  it("picking a wire drawn inside a box finds its own net", () => {
    const aw = scene.prims.find((p) => p.inner?.ref?.id === "aw" && p.t === "line")!;
    const bw = scene.prims.find((p) => p.inner?.ref?.id === "bw" && p.t === "line")!;
    if (aw.t !== "line" || bw.t !== "line") throw new Error("not lines");
    const mid = (p: typeof aw) => ({ x: (p.pts[0]!.x + p.pts[1]!.x) / 2, y: (p.pts[0]!.y + p.pts[1]!.y) / 2 });
    expect(innerNetAt(scene, mid(aw), 0.5, itemNets)).toBe(sig);
    expect(innerNetAt(scene, mid(bw), 0.5, itemNets)).toBe(itemNets.get("/root/sb|bw"));
    expect(innerNetAt(scene, { x: 0, y: 0 }, 0.5, itemNets)).toBeUndefined();
  });
});
