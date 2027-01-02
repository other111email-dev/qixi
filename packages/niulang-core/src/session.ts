/**
 * Niulang's commands as methods of Zhinü's session (batch 9 contract, Zhinü D0224 §2): each `Methods` entry
 * of api.ts as `niulang.<name>`, with `by` optional because the session knows who is calling (from
 * `hello`). Niulang's own HTTP server, CLI and MCP server keep api.ts as it is.
 */
import type { Method, Methods } from "./api.ts";

/** Bumped when a session method's params or result change shape (Zhinü D0013). */
export const NIULANG_SESSION_API_VERSION = 74; // 74 (batch 58, Niulang 0270): an assembly moves in a world: motion.set takes world, floor, surface and camera; motion.export, motion.import, motion.scene, motion.drive, motion.steer, motion.driving, motion.park; assembly.place and assembly.shape (additive); 73 (batch 51 item 5, Qixi Q0101): feature.add and pad take newPart, step.import another and named and answers there, feature.add and pad answer onto (additive); a new part under a taken name is refused; 72 (batch 51 item 6, Qixi Q0105): `shape` in ref.name and direct, and in body.faces' answer (additive); 71 (batch 51 items 8 and 10): slicer.save; a slicer's printer says its bed, a slice's layers their times and the bed instead of a turn, `gcode` in a slice's answer (Q0103); 70 (batch 50 item 11): slicer.*, the person's own slicer (additive, Q0094); 69 (batch 50 item 3): pad takes a saved sketch's id (additive); an inline copy of a saved sketch that differs from it is refused; 68 (batch 50 item 3): `cells` in undo and redo, `beside` in view.set (additive, Qixi Q0089); 67 (batch 49): an assembly says `motion` when it comes with a motion setup (additive); 66 (batch 49 item 5): niulang.heat.time; `time` and `capacity` in heat.set, `time` in a heat result (additive); 65 (batch 49 item 9): walkthrough.set takes `order`, walkthroughs answer `order` and are of version 2; 64 (batch 46 item 11, Niulang 0261): niulang.heat.*, a part's steady heat (additive); 63 (batch 46 item 11, Niulang 0261): niulang.vibration.*, a part's natural frequencies (additive); 62 (batch 46 item 12, Niulang 0260): walkthrough.get, .set and .play (additive); 61 (batch 46 item 9, Niulang 0258): niulang.motion.*, an assembly that moves (additive); 60 (batch 45 E, Niulang 0256): `kept` in body.exact's answer (additive); 59 (batch 44 n4, Niulang 0254): frame in feature.add, `frame` on a feature's view, `cuts` on a parts-list line, niulang.export.parts (additive); 58 (batch 44 n3, Niulang 0252): snap-clip and snap-catch in feature.add, `snap` on a feature's view (additive); 57 (batch 44 E, Niulang 0239): niulang.engine.get, whether the native engine can't be used and what to do (additive); 56 (batch 44 n1, Niulang 0250): niulang.make.get, niulang.make.check; `making` in params.set (additive); 55 (batch 44 n2, Niulang 0251): niulang.strength.get|field|set|run|stop, the strength simulation (additive); 54 (batch 43 m2, Niulang 0248): niulang.body.exact; an imported feature's `madeFrom` (additive); 53 (batch 43 m1b, Niulang 0249): niulang.mesh.look; niulang.direct takes mend-body (hole, join) and thin-body (within), and its other whole-body ops, a boolean's intersect and a split work on a mesh body; a step result's `note` (additive); 52 (batch 43 m1, Niulang 0247): feature.add, feature.edit and pad work on a mesh body (pad, pocket, hole, add / cut with a body); a tree of bodyKind "mesh" and an imported feature's `mesh` (additive); 51 (batch 43 n8, Niulang 0242): step.import takes STL, OBJ and 3MF with `unit` and answers `mesh`; niulang.body.faces; a clash pair with a mesh says `byTriangles` and a report `open`; a named ref's faces carry `fit` (additive); 50 (batch 43 n10, Niulang 0241): pad and pocket take `onto`; loft guides, square ends and point sections; sweep paths, points, twist, endScale, guide; thicken a loose surface, both ways or as an offset surface; trim's extend; sketch.get's usedBy names every feature made from the sketch (additive); 49 (batch 43 n4, Niulang 0246): `niulang.tolerance.get` / `.set`, `generalTolerance` in params.set, a drawing dimension's `limits` / `waiting` (additive); 48 (batch 43 n9, Niulang 0240): niulang.assembly.mirror; niulang.direct takes whole-body ops, `copy`, a picked axis or plane; pad, pocket, pattern and revolve take ends, tapers and picked references (additive); 47 (batch 43 n1, Niulang 0243): mates tangent, width, slot, gear, belt, rack and screw; mate.propose takes from2, to2, ratio and lead, mate.edit ratio, lead and phase; mates.get answers `nested`, a solve `inside` and `coupled`; an instance may have `in` and `poses` (all additive); the old cell field names stay this version too (dropped in 48); 46 (batch 41 m1, Niulang 0238): open's `meshes` answer `hash`, the STEP hash each mesh was made from, the meshes made on the server first (additive); the old cell field names stay this version too; 45 (batch 41 v1): niulang.open, a cell and what its first frame needs in one call, sub-assemblies followed (additive); the old cell field names stay this version too (dropped in 46); 44 (batch 36 Y, Niulang 0235): drawing.create takes `route` and `angles` (a harness drawing), drawing.edit set.angles, drawing.list rows say `route`, DrawingAnswer.harness, drawings format v4 (additive); the old cell field names stay this version too (dropped in 45); 43 (batch 34 e2, k5): niulang.route.cables, the cable cells a route can name, README or not (additive); the old cell field names stay this version too (dropped in 44); 42 (batch 34 w1, Qixi Q0029): items.list rows say `views`, the cell's view folders (additive); the old cell field names stay this version too (dropped in 43); 41 (batch 33 n4, Niulang 0229): niulang.assembly.supplied; assembly.create / assembly.add take `body` (the cell's own bodies) and `supplied`; assembly.get answers instances' `body` / `supplied` and `bom`; a library cell id is a Niulang cell (assembly format v4; additive); the old cell field names stay this version too (dropped in 42); 40 (batch 33 n2, Qixi Q0025): niulang.route.decide|length|lengthDecide|drive, route lines v2 (state, lengthProposal; additive); the old cell field names stay this version too (dropped in 41); 39 (batch 33 n1, Qixi Q0025): niulang.route.get|set|remove, cable routes in the assembly view (assembly format v3), the engine's routeSweep (additive); the old cell field names stay this version too (dropped in 40); 38 (batch 30 group W, Niulang 0228): items.list rows say `noBody` for a board cell Niulang can't show (additive); the old cell field names stay this version too (dropped in 39); 37 (batch 28 e13, Niulang D0227; "36" on its branch, renumbered at the merge: K took 36): niulang.colour.set, item.get / assembly.get bodies answer `colours` (additive); the old cell field names stay this version too (dropped in 38); 36 (batch 28 group K, Qixi Q0013): niulang.intent.add takes `parts` and `amends` (one statement, one node); intent facts answer `title` and `at` filled in, `part` / `amends` / `amendedBy` (additive); 35 (batch 27 group P, Qixi Q0007): assembly.get takes `row` and answers `row` / `rowError` (a cell table row; additive); the old cell field names stay one more version (dropped in 36); 34 (batch 26 group A, D0467): cells answer `cellKind`, `kind: "cell"`, `children[].cell` (items.list rows, item.get / assembly.get / assembly.* answers' `item`); version 34 also sends the old `itemKind` and `children[].item` beside them (legacyCellFields), dropped in 35; 33 (batch 24 item 7; renumbered at the merge if others bumped too): niulang.library.add|uses|find, library.place of a knowledge base's own cells (feature trees, Niulang D0216), step.import takes `path`; 32 (batch 22 item M, bumped at the merge): export.mesh format "step" (coloured AP214), params.set / params.get colour, 3MF basematerials (Niulang D0212–D0214); 31 (batch 22 item J, "29" on its branch, renumbered at the merge): drawings format v2 (general notes), drawing.create takes notes, drawing.edit takes addNote and set.notes; text in drawings and sketches in Chinese / Japanese / Korean (Niulang D0199–D0201); 30 (batch 22 item B, "29" on its branch, renumbered at the merge): niulang.review.last|before, the review lens; clash.check / clash.sweep remember an agent's answer (Niulang D0192–D0194); 29 (batch 22 item I): sketch format v6, a dimension's value as an expression of the part's parameters (sketch.edit set / constrain take a string), params.set answers changedSketches (Niulang D0196); 28 (batch 21 item G): niulang.sheet.flat, feature format v9 (renumbered at the merge from its v8, item F took v8; base and edge flanges, Niulang D0184–D0188); 27 (batch 20 item B, renumbered at the merge from its 24): sketch format v5 (ellipses, text), sketch.edit ops trim / extend / fillet / chamfer / offset / mirror / pattern / text, sketch answers `did` (Niulang D0159–D0162; batch 20, "24" on b20-sketch, the coordinator renumbers); 23: niulang.library.place, standard hardware into assemblies (Niulang D0131; batch 17, "20" on its branch, renumbered at the batch-17 merge); 22: niulang.step.import, a STEP file from the person's computer as a new part (Niulang D0120; additive; "20" on its branch, renumbered at the batch-17 merge); 21: kept measurements follow the design (re-measured by ref on every read, state ok/lost/unavailable, measured from another measurement, hidden, named), niulang.measurements.set, niulang.measure takes c (a three-point angle), measurements.json v2 (Niulang D0122, D0123; batch 17, "20" on its branch, renumbered at the batch-17 merge); 20: more commands undoable (Niulang D0117), mates.get answers `limits`, drive stores min / max on the joint (mechanical/drives.json), clash.sweep takes `instance` / `motion` (Niulang D0119; batch 17); 19: items live in projects: items.list rows carry `project`, niulang.projects.list, a new item's `project` (assembly.create, feature.add, pad, sketch.edit; Niulang D0115, D0116, Zhinü D0364); 18: niulang.undo|redo, your own changes with a note on what it undid (Niulang D0107; "11" on its branch, renumbered at the batch-16 merge); 17: items.list rows carry `folders` (where each item lives, for Zhinü's This project; Niulang D0106; "11" on its branch, renumbered at the batch-16 merge); 16: niulang.draw.read answers `directions` (an arrow along a face, or a double arrow, is a direction in model axes) and `arrow.double`; arrows from the shared ink finder (Niulang D0097, Zhinü D0353; additive; "11" on its branch, renumbered at the batch-16 merge); 15: niulang.intent.add|about, feature format v3 (reasons as history, type names; Niulang D0098, D0099; "11" on its branch, renumbered at the batch-16 merge); 14: niulang.measure, niulang.measurements.get|clear (Niulang D0101, D0102; "11" on its branch, renumbered at the batch-16 merge); 13: sketch format v3, external geometry (sketch.edit op "external", sketches answer `external`), pads and pockets of several regions (Niulang D0093–D0095; "11" on its branch, renumbered at the batch-16 merge); 12: niulang.clash.check|sweep|settings, the clash check (Niulang D0090–D0092; "11" on its branch, renumbered at the batch-16 merge); 11: niulang.assembly.create|add|remove and niulang.drive (Niulang D0086–D0089); 10: niulang.feature.decide keeps what a proposal sits on, drops what sits on it (withDependents), answers `decided`; uses / used by include "sits on" (Niulang D0082, D0083); 9: 9: windows follow the session's kbChanged event (Zhinü protocol, additive in zhinu/v3; Niulang D0052); 8: niulang.body.import and niulang.direct, direct edits (Niulang D0049–D0051; "5" on its branch, renumbered at the batch-12 merge); 7: niulang.draw.read|keep|check (Niulang D0043–D0046); 6: niulang.sketch.list|get|edit|solve, sketch format v2 (Niulang D0037; "4" on its branch, renumbered at the batch-12 merge); 5: niulang.mates.get, niulang.mate.* (Niulang D0039–D0042); 4: bodies with history, niulang.body.* and niulang.feature.* (Niulang D0031); pads fuse into the item's body; 2: niulang.pad (Niulang D0029); 3: niulang.view.set (D0027), board.drills in item.get (D0026) (both were "2" on their branches; renumbered at the batch-11 merge) 26: niulang.explode (exploded views, Niulang D0172; batch 20 item D, added at the merge); 25: niulang.drawing.create|get|list|edit|dimension|export (Niulang D0174–D0178; batch 20 item E, renumbered at the merge); 24: niulang.params.get|set (parameters, configurations, material), niulang.mass.get, niulang.export.mesh|dxf, feature values as expressions (feature format v5; Niulang D0164–D0167; batch 20 C, renumbered at the merge if others bumped too); 23: niulang.library.place, standard hardware into assemblies (Niulang D0131; batch 17, "20" on its branch, renumbered at the batch-17 merge); 22: niulang.step.import, a STEP file from the person's computer as a new part (Niulang D0120; additive; "20" on its branch, renumbered at the batch-17 merge); 21: kept measurements follow the design (re-measured by ref on every read, state ok/lost/unavailable, measured from another measurement, hidden, named), niulang.measurements.set, niulang.measure takes c (a three-point angle), measurements.json v2 (Niulang D0122, D0123; batch 17, "20" on its branch, renumbered at the batch-17 merge); 20: more commands undoable (Niulang D0117), mates.get answers `limits`, drive stores min / max on the joint (mechanical/drives.json), clash.sweep takes `instance` / `motion` (Niulang D0119; batch 17); 19: items live in projects: items.list rows carry `project`, niulang.projects.list, a new item's `project` (assembly.create, feature.add, pad, sketch.edit; Niulang D0115, D0116, Zhinü D0364); 18: niulang.undo|redo, your own changes with a note on what it undid (Niulang D0107; "11" on its branch, renumbered at the batch-16 merge); 17: items.list rows carry `folders` (where each item lives, for Zhinü's This project; Niulang D0106; "11" on its branch, renumbered at the batch-16 merge); 16: niulang.draw.read answers `directions` (an arrow along a face, or a double arrow, is a direction in model axes) and `arrow.double`; arrows from the shared ink finder (Niulang D0097, Zhinü D0353; additive; "11" on its branch, renumbered at the batch-16 merge); 15: niulang.intent.add|about, feature format v3 (reasons as history, type names; Niulang D0098, D0099; "11" on its branch, renumbered at the batch-16 merge); 14: niulang.measure, niulang.measurements.get|clear (Niulang D0101, D0102; "11" on its branch, renumbered at the batch-16 merge); 13: sketch format v3, external geometry (sketch.edit op "external", sketches answer `external`), pads and pockets of several regions (Niulang D0093–D0095; "11" on its branch, renumbered at the batch-16 merge); 12: niulang.clash.check|sweep|settings, the clash check (Niulang D0090–D0092; "11" on its branch, renumbered at the batch-16 merge); 11: niulang.assembly.create|add|remove and niulang.drive (Niulang D0086–D0089); 10: niulang.feature.decide keeps what a proposal sits on, drops what sits on it (withDependents), answers `decided`; uses / used by include "sits on" (Niulang D0082, D0083); 9: 9: windows follow the session's kbChanged event (Zhinü protocol, additive in zhinu/v3; Niulang D0052); 8: niulang.body.import and niulang.direct, direct edits (Niulang D0049–D0051; "5" on its branch, renumbered at the batch-12 merge); 7: niulang.draw.read|keep|check (Niulang D0043–D0046); 6: niulang.sketch.list|get|edit|solve, sketch format v2 (Niulang D0037; "4" on its branch, renumbered at the batch-12 merge); 5: niulang.mates.get, niulang.mate.* (Niulang D0039–D0042); 4: bodies with history, niulang.body.* and niulang.feature.* (Niulang D0031); pads fuse into the item's body; 2: niulang.pad (Niulang D0029); 3: niulang.view.set (D0027), board.drills in item.get (D0026) (both were "2" on their branches; renumbered at the batch-11 merge)

/**
 * Version 34 (D0467) renamed a cell's fields (itemKind → cellKind, children[].item → children[].cell). For one
 * version the session's answers carry the old names beside the new ones, so a client from before (a page left
 * open over a server restart, a script) keeps working: items.list rows, and the `item` of item.get,
 * assembly.get (and its instances' views) and the assembly answers. Dropped in 41 (40 was batch 33's route length and drive sweep; 39 batch 33's routes; 38 batch 30's `noBody`; 35 was assembly.get's `row`, batch 27; 36 batch 28's one-node intent, 37 its colours, which kept them).
 */
export function legacyCellFields(method: string, result: unknown): unknown {
  const cell = (c: unknown): unknown => {
    if (!c || typeof c !== "object") return c;
    const o = c as { cellKind?: unknown; children?: unknown };
    if (o.cellKind === undefined) return c;
    const children = Array.isArray(o.children) ? o.children.map((ch) => (ch && typeof ch === "object" && "cell" in ch ? { ...ch, item: (ch as { cell: unknown }).cell } : ch)) : o.children;
    return { ...o, itemKind: o.cellKind, ...(children !== undefined ? { children } : {}) };
  };
  const view = (v: unknown): unknown => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return v;
    const o = { ...(v as Record<string, unknown>) };
    if ("item" in o) o["item"] = cell(o["item"]);
    if (Array.isArray(o["instances"])) o["instances"] = o["instances"].map((i) => (i && typeof i === "object" && "view" in i ? { ...i, view: view((i as { view: unknown }).view) } : i));
    if (o["assembly"] && typeof o["assembly"] === "object" && "item" in (o["assembly"] as object)) o["assembly"] = view(o["assembly"]);
    return o;
  };
  // open (batch 41 v1): its part view and its assembly as item.get and assembly.get answer them.
  if (method === "open" && result && typeof result === "object") {
    const o = result as { item?: unknown; assembly?: unknown };
    return { ...o, ...(o.item ? { item: view(o.item) } : {}), ...(o.assembly ? { assembly: view(o.assembly) } : {}) };
  }
  if (method === "items.list" && Array.isArray(result)) return result.map((r) => (r && typeof r === "object" && "cellKind" in r ? { ...r, itemKind: (r as { cellKind: unknown }).cellKind } : r));
  return view(result);
}

type WithoutBy<P> = P extends { by: string } ? Omit<P, "by"> & { by?: string } : P;

/**
 * What the person has open in Niulang's app (Niulang D0027), for their chat agent's context: the item or assembly
 * (its id) and what is selected, in words the app already shows ("P5", "Standoff 2", "body base, 2 faces").
 * Nothing about the knowledge base changes; no item: nothing open.
 */
export interface NiulangView {
  item?: string;
  selection?: string[];
  /**
   * A 3D window among Zhinü's windows (Qixi Q0089): the page's own cell is open too, which its chat belongs to. The
   * context says what the 3D window shows and what is picked in it, and the chat stays with the page's cell.
   */
  beside?: boolean;
}

export type NiulangSessionMethods = {
  [K in Method as `niulang.${K}`]: { params: WithoutBy<Methods[K]["params"]>; result: Methods[K]["result"] };
} & {
  /** Session only (not in api.ts: the HTTP server, CLI and MCP server have no app view). Returns the context line the chat now gets. */
  "niulang.view.set": { params: NiulangView; result: { context?: string } };
};
export type NiulangSessionMethod = keyof NiulangSessionMethods;

/** Every session method name, for the add-on manifest's `methods`. */
export const NIULANG_SESSION_METHODS = [
  "niulang.items.list",
  "niulang.projects.list",
  "niulang.item.get",
  "niulang.assembly.get",
  "niulang.open",
  "niulang.ref.name",
  "niulang.ref.rename",
  "niulang.interface.add",
  "niulang.interface.propose",
  "niulang.fit.check",
  "niulang.across",
  "niulang.pad",
  "niulang.body.get",
  "niulang.feature.add",
  "niulang.feature.edit",
  "niulang.feature.rename",
  "niulang.feature.suppress",
  "niulang.feature.delete",
  "niulang.feature.move",
  "niulang.body.rollback",
  "niulang.feature.decide",
  "niulang.body.recompute",
  "niulang.mates.get",
  "niulang.mate.hit",
  "niulang.mate.propose",
  "niulang.mate.add",
  "niulang.mate.edit",
  "niulang.mate.decide",
  "niulang.mate.remove",
  "niulang.mate.suggest",
  "niulang.route.get",
  "niulang.route.set",
  "niulang.route.remove",
  "niulang.route.decide",
  "niulang.route.length",
  "niulang.route.lengthDecide",
  "niulang.route.drive",
  "niulang.route.cables",
  "niulang.sketch.list",
  "niulang.sketch.get",
  "niulang.sketch.edit",
  "niulang.sketch.solve",
  "niulang.draw.read",
  "niulang.draw.keep",
  "niulang.draw.check",
  "niulang.body.import",
  "niulang.step.import",
  "niulang.direct",
  "niulang.assembly.create",
  "niulang.assembly.add",
  "niulang.assembly.remove",
  "niulang.assembly.supplied",
  "niulang.assembly.mirror", "niulang.assembly.place", "niulang.assembly.shape",
  "niulang.library.place",
  "niulang.library.add",
  "niulang.library.uses",
  "niulang.library.find",
  "niulang.drive",
  "niulang.clash.check",
  "niulang.clash.sweep",
  "niulang.review.last",
  "niulang.review.before",
  "niulang.clash.settings",
  "niulang.drawing.create",
  "niulang.drawing.get",
  "niulang.drawing.list",
  "niulang.drawing.edit",
  "niulang.drawing.dimension",
  "niulang.drawing.view",
  "niulang.drawing.export",
  "niulang.explode",
  "niulang.walkthrough.get",
  "niulang.walkthrough.set",
  "niulang.walkthrough.play",
  "niulang.measure",
  "niulang.measurements.get",
  "niulang.measurements.clear",
  "niulang.measurements.set",
  "niulang.intent.add",
  "niulang.intent.about",
  "niulang.params.get",
  "niulang.params.set",
  "niulang.colour.set",
  "niulang.tolerance.get",
  "niulang.tolerance.set",
  "niulang.mass.get",
  "niulang.make.get",
  "niulang.make.check",
  "niulang.body.faces",
  "niulang.mesh.look",
  "niulang.body.exact",
  "niulang.export.mesh",
  "niulang.export.dxf", "niulang.export.parts",
  "niulang.sheet.flat",
  "niulang.engine.get",
  "niulang.slicer.get", "niulang.slicer.set", "niulang.slicer.slice", "niulang.slicer.open", "niulang.slicer.stop", "niulang.slicer.now", "niulang.slicer.save",
  "niulang.strength.get",
  "niulang.strength.field",
  "niulang.strength.set",
  "niulang.strength.run",
  "niulang.strength.stop",
  "niulang.motion.get", "niulang.motion.frames", "niulang.motion.set", "niulang.motion.run", "niulang.motion.stop", "niulang.motion.export", "niulang.motion.import", "niulang.motion.scene", "niulang.motion.drive", "niulang.motion.steer", "niulang.motion.driving", "niulang.motion.park",
  "niulang.vibration.get", "niulang.vibration.field", "niulang.vibration.set", "niulang.vibration.run",
  "niulang.heat.get", "niulang.heat.field", "niulang.heat.time", "niulang.heat.set", "niulang.heat.run",
  "niulang.undo",
  "niulang.redo",
  "niulang.view.set",
] as const satisfies readonly NiulangSessionMethod[];
