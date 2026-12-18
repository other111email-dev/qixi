import { describe, expect, it } from "vitest";
import type { AssemblyView, ItemView } from "./api.ts";
import { across, fitCheck, proposeInterfaces } from "./fit.ts";
import type { Interface, NamedRef, Vec3 } from "./format.ts";
import { MODULES, featuresOn, methodOn } from "./modules.ts";

// A 40 × 30 board (KiCad mm, y down: x 0…40, y 0…30) with holes in its corners,
// in a box whose cavity is 44 × 34, standoffs 5 mm tall, lid's inside at z 30.
const prov = { by: "Ben", at: "2026-11-24T00:00:00Z", origin: "human" as const, verified: false };
const HOLES: [string, [number, number]][] = [["H1", [3, 3]], ["H2", [37, 3]], ["H3", [37, 27]], ["H4", [3, 27]]];
const BOARD_AT: Vec3 = [2, 32, 5]; // board (x, −y) → enclosure: x + 2, −y + 32, on the standoffs

const ref = (id: string, name: string, role: NamedRef["role"], geometry: NamedRef["geometry"], extra: Partial<NamedRef> = {}): NamedRef => ({ id, kind: "named-ref", is: { ref: id }, name, aliases: [], body: "base", role, geometry, faces: [], provenance: prov, ...extra });

function world(opts: { shift?: Record<string, [number, number]>; lidZ?: number; boardAt?: Vec3; interfaces?: string[]; lost?: string; tall?: number } = {}): AssemblyView {
  const standoffs = HOLES.map(([h, [x, y]], i) => {
    const [dx, dy] = opts.shift?.[h] ?? [0, 0];
    return ref(`s${i + 1}`, `Standoff ${i + 1}`, "mount", { type: "axis", origin: [x + 2 + dx, -y + 32 + dy, 5], dir: [0, 0, 1], radius: 2.5 }, opts.lost === `s${i + 1}` ? { lost: true } : {});
  });
  const walls = [
    ref("wl", "Inner wall left", "clearance-face", { type: "plane", origin: [0, 10, 10], normal: [1, 0, 0] }),
    ref("wr", "Inner wall right", "clearance-face", { type: "plane", origin: [44, 10, 10], normal: [-1, 0, 0] }),
    ref("wf", "Inner wall front", "clearance-face", { type: "plane", origin: [10, 0, 10], normal: [0, 1, 0] }),
    ref("wb", "Inner wall back", "clearance-face", { type: "plane", origin: [10, 34, 10], normal: [0, -1, 0] }),
    ref("lid", "Lid inner face", "clearance-face", { type: "plane", origin: [22, 17, opts.lidZ ?? 30], normal: [0, 0, -1] }),
  ];
  const board: ItemView = {
    item: { id: "pcb", kind: "cell", schemaVersion: 2, is: { cell: "pcb" }, title: "Test board", cellKind: "board", children: [] },
    dir: "products/pcb",
    bodies: [],
    board: {
      holes: HOLES.map(([r, at]) => ({ ref: r, at, diameter: 3.2 })),
      outline: [[[0, 0], [40, 0], [40, 30], [0, 30]]],
      thickness: 1.6,
      heights: [{ ref: "U1", at: [20, 15], height: opts.tall ?? 20, source: "claim" }, { ref: "R1", at: [10, 10], height: 5, source: "fitted" }],
    },
  };
  const box: ItemView = {
    item: { id: "box", kind: "cell", schemaVersion: 2, is: { cell: "box" }, title: "Test box", cellKind: "mechanical", children: [] },
    dir: "products/box",
    bodies: [{ body: { id: "base", kind: "mechanical-body", schemaVersion: 1, is: { body: "base" }, title: "Base", units: "mm", about: [] }, step: "products/box/mechanical/base.step", refs: [...standoffs, ...walls] }],
  };
  const keep = opts.interfaces ?? HOLES.map(([h]) => h);
  const interfaces: Interface[] = HOLES.flatMap(([h], i) => (keep.includes(h) ? [{ id: `if-${h}`, kind: "interface" as const, interface: "mounting" as const, title: `${h} on Standoff ${i + 1}`, sides: [{ side: "board" as const, item: "pcb", ref: h }, { side: "mechanical" as const, item: "box", namedRef: `s${i + 1}` }], tolerance: 0.2, about: [], provenance: prov }] : []));
  return {
    assembly: { id: "asm", kind: "assembly", schemaVersion: 1, instances: [] },
    item: { id: "asm-item", kind: "cell", schemaVersion: 2, is: { cell: "asm-item" }, title: "Board in box", cellKind: "assembly", children: [] },
    instances: [
      { id: "b", alias: "board", transform: { translate: opts.boardAt ?? BOARD_AT, rotate: [0, 0, 0, 1] }, view: board },
      { id: "e", alias: "box", transform: { translate: [0, 0, 0], rotate: [0, 0, 0, 1] }, view: box },
    ],
    interfaces,
  };
}

const fails = (v: AssemblyView) => fitCheck(v).findings.filter((f) => f.level === "fail");

describe("fit check (Niulang D0011)", () => {
  it("passes when everything lines up, with a finding per rule and margins", () => {
    const r = fitCheck(world());
    expect(r.ok).toBe(true);
    expect(r.findings.filter((f) => f.check === "mounting")).toHaveLength(4);
    expect(r.findings.filter((f) => f.check === "outline").map((f) => f.margin)).toEqual([2, 2, 2, 2]);
    const lid = r.findings.find((f) => f.check === "clearance")!;
    expect(lid.margin).toBeCloseTo(30 - (5 + 1.6 + 20), 6);
    expect(lid.text).toContain("U1");
    expect(lid.subjects).toContain("footprint:pcb/U1");
  });

  it("fails a standoff off its hole by more than the tolerance, and says by how much", () => {
    const f = fails(world({ shift: { H2: [0.6, 0] } }));
    expect(f).toHaveLength(1);
    expect(f[0]!.check).toBe("mounting");
    expect(f[0]!.margin).toBeCloseTo(-0.4, 6);
    expect(f[0]!.text).toBe("H2 on Standoff 2 of Test box: 0.60 mm off the standoff's axis, tolerance 0.20 mm (0.40 mm too far).");
    expect(f[0]!.subjects).toEqual(["interface:if-H2", "footprint:pcb/H2", "ref:s2"]);
    expect(f[0]!.at).toEqual([39, -3 + 32, 5]);
  });

  it("fails a board that floats above its standoffs", () => {
    const f = fails(world({ boardAt: [2, 32, 6] }));
    expect(f.map((x) => x.check)).toEqual(["mounting", "mounting", "mounting", "mounting"]);
    expect(f[0]!.text).toContain("1.00 mm from the standoff's top");
  });

  it("fails a lid too low for the tallest part", () => {
    const f = fails(world({ lidZ: 25 }));
    expect(f).toHaveLength(1);
    expect(f[0]!.check).toBe("clearance");
    expect(f[0]!.margin).toBeCloseTo(-1.6, 6);
    expect(f[0]!.text).toContain("goes 1.60 mm into Lid inner face");
  });

  it("fails a board edge through a wall", () => {
    const f = fails(world({ boardAt: [-1, 32, 5], interfaces: [] }));
    expect(f.map((x) => x.check)).toEqual(["outline"]);
    expect(f[0]!.text).toBe("The board edge goes 1.00 mm through Inner wall left of Test box.");
  });

  it("warns about a hole with no interface, and proposes the nearest standoff for it", () => {
    const v = world({ interfaces: ["H1", "H2", "H3"] });
    const r = fitCheck(v);
    expect(r.ok).toBe(true);
    expect(r.findings.filter((f) => f.check === "interface-missing").map((f) => f.subjects)).toEqual([["footprint:pcb/H4"]]);
    const p = proposeInterfaces(v, "Ben", "2026-11-24T00:00:00Z");
    expect(p).toHaveLength(1);
    expect(p[0]!.title).toBe("H4 on Standoff 4");
    expect(p[0]!.sides[1]).toEqual({ side: "mechanical", item: "box", namedRef: "s4" });
    expect(p[0]!.provenance.origin).toBe("tool");
  });

  it("fails a lost ref an interface uses", () => {
    const f = fails(world({ lost: "s3" }));
    expect(f.map((x) => x.check).sort()).toEqual(["mounting", "ref-lost"]);
    expect(f.find((x) => x.check === "ref-lost")!.text).toContain("Standoff 3 of Test box is lost");
  });
});

describe("across", () => {
  it("names the other side of a hole, with how far off it is", () => {
    const v = world({ shift: { H1: [0.05, 0] } });
    expect(across(v, "H1").text).toBe("H1 sits on Standoff 1 of Test box (0.05 mm off, tolerance 0.20 mm).");
    expect(across(v, "standoff 1").text).toBe("Standoff 1 of Test box carries H1 of Test board (0.05 mm off, tolerance 0.20 mm).");
    expect(across(v, "ref:s1").matches).toHaveLength(1);
    expect(across(v, "footprint:pcb/H1").matches[0]!.otherName).toBe("Standoff 1 of Test box");
    expect(across(v, "Q9").matches).toEqual([]);
  });
});

describe("modules (Niulang D0006)", () => {
  it("every method has one module; zhinu-link is on from source and off with core", () => {
    const owners = MODULES.flatMap((m) => m.methods);
    expect(new Set(owners).size).toBe(owners.length);
    expect(featuresOn(undefined).has("zhinu-link")).toBe(true);
    expect(methodOn("fit.check", featuresOn("core"))).toBe(false);
    expect(methodOn("item.get", featuresOn("core"))).toBe(true);
    expect(methodOn("across", featuresOn("zhinu-link"))).toBe(true);
  });
});
