/** Session API 34 (D0467): answers carry the old cell field names beside the new ones for one version. */
import { expect, it } from "vitest";
import { legacyCellFields, NIULANG_SESSION_API_VERSION } from "./session.ts";

const cell = { id: "a", kind: "cell", schemaVersion: 2, is: { cell: "a" }, title: "A", cellKind: "assembly", children: [{ cell: "b", qty: 2 }] };
const old = { ...cell, itemKind: "assembly", children: [{ cell: "b", item: "b", qty: 2 }] };

<<<<<<< HEAD
it("is version 71 (batch 51 item 6 `shape` of picked face numbers, Q0105; 70 batch 50 item 11 slicer, Q0094; 69 batch 50 item 3 pad by a sketch's id; 68 batch 50 item 3 undo `cells`, view.set `beside`, Q0089; 67 batch 49 `motion` of an assembly; 66 batch 49 item 5 heat over time; 65 batch 49 item 9 walkthroughs that build up; 64 batch 46 item 11 steady heat, Niulang 0261; 63 batch 46 item 11 natural frequencies, Niulang 0261; 62 batch 46 item 12 walkthroughs, Niulang 0260; 61 batch 46 item 9 motion, Niulang 0258; 60 batch 45 E kept triangles, Niulang 0256; 59 batch 44 n4 frames and export.parts, Niulang 0254; 58 batch 44 n3 snap fits, Niulang 0252; 57 batch 44 E engine.get, Niulang 0239; 56 batch 44 n1 make.get, make.check, Niulang 0250; 55 batch 44 n2 strength simulation, Niulang 0251; 54 batch 43 m2 body.exact, Niulang 0248; 53 batch 43 m1b more mesh edits, Niulang 0249; 52 batch 43 m1 mesh edits, Niulang 0247; 51 batch 43 n8 mesh files as bodies, Niulang 0242; 50 batch 43 n10 freer shapes, Niulang 0241; 49 batch 43 n4 tolerances, Niulang 0246; 48 batch 43 n9 assembly.mirror and whole-body edits, Niulang 0240; 47 batch 43 n1 couplings and nested mates, Niulang 0243; 46 batch 41 m1 open meshes hash, Niulang 0238; 45 batch 41 v1 niulang.open; 44 batch 36 Y harness drawings, Niulang 0235; 43 batch 34 e2 route.cables, k5; 42 batch 34 w1 items.list views, Q0029; 41 batch 33 n4 library cells, Niulang 0229; 40 batch 33 n2 route length and drive sweep, Q0025; 39 batch 33 routes, Q0025; 38 batch 30 noBody, Niulang 0228; 37 batch 28 colours, D0227; 36 one-node intent, Q0013; 35 assembly.get row, Q0007), the old names kept one more version", () => expect(NIULANG_SESSION_API_VERSION).toBe(71));
=======
it("is version 71 (batch 51 items 8 and 10 slicer.save, Q0103; 70 batch 50 item 11 slicer, Q0094; 69 batch 50 item 3 pad by a sketch's id; 68 batch 50 item 3 undo `cells`, view.set `beside`, Q0089; 67 batch 49 `motion` of an assembly; 66 batch 49 item 5 heat over time; 65 batch 49 item 9 walkthroughs that build up; 64 batch 46 item 11 steady heat, Niulang 0261; 63 batch 46 item 11 natural frequencies, Niulang 0261; 62 batch 46 item 12 walkthroughs, Niulang 0260; 61 batch 46 item 9 motion, Niulang 0258; 60 batch 45 E kept triangles, Niulang 0256; 59 batch 44 n4 frames and export.parts, Niulang 0254; 58 batch 44 n3 snap fits, Niulang 0252; 57 batch 44 E engine.get, Niulang 0239; 56 batch 44 n1 make.get, make.check, Niulang 0250; 55 batch 44 n2 strength simulation, Niulang 0251; 54 batch 43 m2 body.exact, Niulang 0248; 53 batch 43 m1b more mesh edits, Niulang 0249; 52 batch 43 m1 mesh edits, Niulang 0247; 51 batch 43 n8 mesh files as bodies, Niulang 0242; 50 batch 43 n10 freer shapes, Niulang 0241; 49 batch 43 n4 tolerances, Niulang 0246; 48 batch 43 n9 assembly.mirror and whole-body edits, Niulang 0240; 47 batch 43 n1 couplings and nested mates, Niulang 0243; 46 batch 41 m1 open meshes hash, Niulang 0238; 45 batch 41 v1 niulang.open; 44 batch 36 Y harness drawings, Niulang 0235; 43 batch 34 e2 route.cables, k5; 42 batch 34 w1 items.list views, Q0029; 41 batch 33 n4 library cells, Niulang 0229; 40 batch 33 n2 route length and drive sweep, Q0025; 39 batch 33 routes, Q0025; 38 batch 30 noBody, Niulang 0228; 37 batch 28 colours, D0227; 36 one-node intent, Q0013; 35 assembly.get row, Q0007), the old names kept one more version", () => expect(NIULANG_SESSION_API_VERSION).toBe(71));
>>>>>>> refs/heads/b50-trial6

it("items.list rows get itemKind", () => {
  expect(legacyCellFields("items.list", [{ id: "a", title: "A", cellKind: "board", dir: "x" }])).toEqual([{ id: "a", title: "A", cellKind: "board", itemKind: "board", dir: "x" }]);
});

it("item.get, assembly.get (and its instances) and assembly answers get itemKind and children[].item", () => {
  expect(legacyCellFields("item.get", { item: cell, dir: "x", bodies: [] })).toEqual({ item: old, dir: "x", bodies: [] });
  expect(legacyCellFields("assembly.get", { item: cell, instances: [{ id: "i", view: { item: cell, bodies: [] } }] })).toEqual({ item: old, instances: [{ id: "i", view: { item: old, bodies: [] } }] });
  expect(legacyCellFields("mate.add", { ok: true, assembly: { item: cell, assembly: { id: "a" } } })).toEqual({ ok: true, assembly: { item: old, assembly: { id: "a" } } });
});

it("leaves other answers as they are", () => {
  expect(legacyCellFields("clash.check", { item: "a", pairs: [] })).toEqual({ item: "a", pairs: [] });
  expect(legacyCellFields("export.mesh", "path.stl")).toBe("path.stl");
});
