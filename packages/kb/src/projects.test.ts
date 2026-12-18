import { describe, expect, it } from "vitest";
import { planProjects, projectOfPath, rewriteItemPaths, rewriteOwnershipHomes } from "./projects.ts";

// Ben's workspace before projects (2026-11-28), the parts that matter: the ECC83 board (a Zhinü design and a Niulang
// board item), its two enclosures and the board in each, Niulang's own parts, and standalone Zhinü designs.
const BEN = [
  { folder: "ecc83-pp", id: "ecc83-pp", title: "ECC83 push-pull preamp board", cellKind: "board", design: true },
  { folder: "ecc83-enclosure", id: "ecc83-enclosure", title: "ECC83 enclosure", cellKind: "mechanical" },
  { folder: "ecc83-enclosure-bad", id: "ecc83-enclosure-bad", title: "ECC83 enclosure (bad)", cellKind: "mechanical" },
  { folder: "ecc83-in-enclosure", id: "ecc83-in-enclosure", title: "ECC83 board in its enclosure", cellKind: "assembly", children: ["ecc83-pp", "ecc83-enclosure"] },
  { folder: "ecc83-in-bad-enclosure", id: "ecc83-in-bad-enclosure", title: "ECC83 board in the bad enclosure", cellKind: "assembly", children: ["ecc83-pp", "ecc83-enclosure-bad"] },
  { folder: "demo-cube", id: "demo-cube", title: "Demo cube", cellKind: "mechanical" },
  { folder: "test", cellKind: "design", design: true },
  { folder: "test LED", cellKind: "design", design: true },
  { folder: "sonde xilinx", cellKind: "design", design: true },
];

describe("planProjects (D0364)", () => {
  it("an assembly and its parts, through shared parts, are one project named after its board; the rest are one each", () => {
    const plan = planProjects(BEN);
    expect(plan.map((p) => p.folder)).toEqual(["demo-cube", "ecc83-pp", "sonde xilinx", "test", "test LED"]);
    const ecc = plan.find((p) => p.folder === "ecc83-pp")!;
    expect(ecc).toEqual({ folder: "ecc83-pp", title: "ECC83 push-pull preamp", main: "ecc83-pp", items: ["ecc83-enclosure", "ecc83-enclosure-bad", "ecc83-in-bad-enclosure", "ecc83-in-enclosure", "ecc83-pp"] });
    expect(plan.find((p) => p.folder === "test LED")).toEqual({ folder: "test LED", title: "test LED", main: "test LED", items: ["test LED"] });
    expect(plan.find((p) => p.folder === "demo-cube")!.title).toBe("Demo cube");
  });

  it("is the same whatever order the items come in, and never reuses a taken folder", () => {
    expect(planProjects([...BEN].reverse())).toEqual(planProjects(BEN));
    expect(planProjects(BEN, ["test"]).find((p) => p.main === "test")!.folder).toBe("test (2)");
  });

  it("without one board, the top assembly names it", () => {
    const plan = planProjects([
      { folder: "hinge", id: "hinge", title: "Hinge", cellKind: "assembly", children: ["plate-a", "plate-b"] },
      { folder: "plate-a", id: "plate-a", cellKind: "mechanical" },
      { folder: "plate-b", id: "plate-b", cellKind: "mechanical" },
    ]);
    expect(plan).toEqual([{ folder: "hinge", title: "Hinge", main: "hinge", items: ["hinge", "plate-a", "plate-b"] }]);
  });
});

describe("rewriteItemPaths", () => {
  const moves = new Map([["test", "test"], ["test LED", "test LED"], ["ecc83-pp", "ecc83-pp"], ["ecc83-enclosure", "ecc83-pp"]]);
  it("moves whole segments only, longest names first", () => {
    expect(rewriteItemPaths('{"design":"products/test LED","x":"products/test/hardware"}', moves)).toBe('{"design":"projects/test LED/test LED","x":"projects/test/test/hardware"}');
    expect(rewriteItemPaths("(property \"Zhinu_Item\" \"products/ecc83-pp/hardware\")", moves)).toBe("(property \"Zhinu_Item\" \"projects/ecc83-pp/ecc83-pp/hardware\")");
    expect(rewriteItemPaths("products/ecc83-enclosure-bad and byproducts/test and products/testing", moves)).toBe("products/ecc83-enclosure-bad and byproducts/test and products/testing");
    expect(rewriteItemPaths("subject products/ecc83-pp//VDD", moves)).toBe("subject projects/ecc83-pp/ecc83-pp//VDD");
    expect(rewriteItemPaths("nothing here", moves)).toBe("nothing here");
  });

  it("moves ownership homes one level down", () => {
    expect(rewriteOwnershipHomes('    home: ["products/**/item.json"]\n    home: ["products/*/knowledge/faults/"]\n    home: ["products/**"]')).toBe('    home: ["projects/**/item.json"]\n    home: ["projects/*/*/knowledge/faults/"]\n    home: ["projects/**"]');
  });

  it("projectOfPath", () => {
    expect(projectOfPath("projects/ecc83-pp/ecc83-enclosure/item.json")).toEqual({ project: "ecc83-pp", item: "ecc83-enclosure" });
    expect(projectOfPath("projects/ecc83-pp/_project.json")).toEqual({ project: "ecc83-pp" });
    expect(projectOfPath("products/x/item.json")).toBeUndefined();
  });
});
