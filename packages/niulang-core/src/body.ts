/**
 * A body's feature tree as logic, no engine (Niulang D0031, D0034): which features are built and which are
 * skipped (suppressed, after the rollback mark, proposed for removal), what each feature uses and is used by,
 * and whether an order change or a delete would break something, in words. Portable (Zhinü D0019).
 *
 * FreeCAD 1.1.4 behaviour followed (src/Mod/PartDesign/App/Body.cpp, Feature.cpp; read, not copied):
 *  - the body's shape is its Tip's (`Body::execute`); features after the Tip stay in the body, unbuilt;
 *  - a new feature goes in right after the Tip and becomes the Tip (`Body::addObject` → `insertObject` after
 *    the Tip, `setTip` for solid features); here: after the rollback mark, which moves to it if it was set;
 *  - a suppressed feature passes the shape before it through (`Feature::recompute` → `getBaseTopoShape`);
 *  - removing the Tip moves it to the feature before (`Body::removeObject`).
 */
import type { BodyTree, CurveSource, Feature, RevolveAxis, StepResult } from "./features.ts";
import { FEATURE_WORDS, refsMade, refsUsed, surfacesUsed } from "./features.ts";
import { describeDirect, isBodyOp } from "./direct.ts";
import { frameProfileWords } from "./frame.ts";
import { planeFrame, type Sketch, toPlane } from "./sketch.ts";

/** Why a feature isn't built, or undefined when it is (before failures, which only the engine knows). */
export type Skip = Extract<StepResult["status"], "suppressed" | "rolled-back" | "pending-delete">;

export interface PlanStep {
  feature: Feature;
  skip?: Skip;
}

/** The features in order with what the build skips (D0034). Unknown ids in the order are dropped. */
export function buildPlan(tree: BodyTree, features: ReadonlyMap<string, Feature>): PlanStep[] {
  const order = tree.features.map((id) => features.get(id)).filter((f): f is Feature => !!f && !f.deleted);
  const tipAt = tree.tip ? order.findIndex((f) => f.id === tree.tip) : -1;
  return order.map((feature, i) => {
    const skip: Skip | undefined = tipAt >= 0 && i > tipAt ? "rolled-back" : feature.proposal?.action === "delete" ? "pending-delete" : feature.suppressed ? "suppressed" : undefined;
    return skip ? { feature, skip } : { feature };
  });
}

/** Which feature made each ref (by the refs the features list). */
export function refOwners(features: Iterable<Feature>): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of features) for (const r of refsMade(f)) out.set(r, f.id);
  return out;
}

/**
 * What each feature uses: the features that made the refs it picks edges or faces by, and the sketch it
 * extrudes (by sketch id, so a feature using another's sketch depends on nothing here: sketches aren't features).
 */
export function dependsOn(f: Feature, owners: ReadonlyMap<string, string>, sits?: SitsOn): { feature: string; refs: string[] }[] {
  const by = new Map<string, string[]>();
  for (const r of refsUsed(f)) {
    const o = owners.get(r);
    if (!o || o === f.id) continue;
    by.set(o, [...(by.get(o) ?? []), r]);
  }
  // Surfaces (v8, Niulang D0179): a trim, knit, fill, ruled or boundary surface uses the surfaces it names (a trim by a body's solid: only the surface, D0205).
  for (const s of surfacesUsed(f)) if (s !== f.id && !by.has(s)) by.set(s, []);
  for (const s of sits?.get(f.id) ?? []) {
    if (s.feature === f.id) continue;
    by.set(s.feature, [...new Set([...(by.get(s.feature) ?? []), ...s.refs])]);
  }
  return [...by].map(([feature, refs]) => ({ feature, refs }));
}

/** Pads and pockets whose sketch lies on another feature's face (Niulang D0082): feature id → [{ feature, refs }]. */
export type SitsOn = ReadonlyMap<string, { feature: string; refs: string[] }[]>;

type Box = { lo: [number, number, number]; hi: [number, number, number] };

/** The profile's box in 3D (arcs and circles by their whole circle: a box that's a little big is fine here). */
function sketchBox(s: Sketch, shift: [number, number, number] = [0, 0, 0]): Box | undefined {
  const pts: [number, number][] = [];
  for (const e of s.elements) {
    if (e.construction) continue;
    if (e.type === "line") pts.push(e.from, e.to);
    else if (e.type === "arc") {
      const r = Math.hypot(e.from[0] - e.center[0], e.from[1] - e.center[1]);
      pts.push(e.from, e.to, [e.center[0] - r, e.center[1] - r], [e.center[0] + r, e.center[1] + r]);
    } else if (e.type === "circle") pts.push([e.center[0] - e.radius, e.center[1] - e.radius], [e.center[0] + e.radius, e.center[1] + e.radius]);
    else if (e.type === "ellipse") pts.push([e.center[0] - e.major, e.center[1] - e.major], [e.center[0] + e.major, e.center[1] + e.major]); // D0160
    else if (e.type === "spline") pts.push(e.from, e.to, ...e.poles); // inside its control polygon (D0153, text D0162)
  }
  if (!pts.length) return undefined;
  // Corners of the 2D box, so a tilted plane's 3D box still holds the whole profile.
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = ([[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as [number, number][]).map((c) => toPlane(s.plane, c));
  const lo: [number, number, number] = [0, 1, 2].map((k) => Math.min(...w.map((p) => p[k]!)) + shift[k]!) as [number, number, number];
  const hi: [number, number, number] = [0, 1, 2].map((k) => Math.max(...w.map((p) => p[k]!)) + shift[k]!) as [number, number, number];
  return { lo, hi };
}

/**
 * What each pad or pocket sits on (Niulang D0082), so "uses / used by" (D0031) knows that Cube 20, sketched on
 * Cube 30's top face, needs Cube 30. A sketch attached to a face ref (`support.kind: "face"`) sits on the
 * feature that made the ref. A sketch on a plain plane sits on an earlier pad whose end face lies in that plane
 * (normals parallel, within 1 µm) with the two profiles' boxes overlapping. FITTED: FreeCAD links a sketch to its
 * face only by its Support; the plane test is ours, for sketches agents place by plane (the pyramid's are).
 */
export function sitsOn(order: readonly Feature[], sketchOf: (id: string) => Sketch | undefined, owners: ReadonlyMap<string, string>): Map<string, { feature: string; refs: string[] }[]> {
  const out = new Map<string, { feature: string; refs: string[] }[]>();
  const add = (id: string, feature: string, ref: string) => {
    const l = out.get(id) ?? [];
    const had = l.find((x) => x.feature === feature);
    if (had) { if (!had.refs.includes(ref)) had.refs.push(ref); } else l.push({ feature, refs: [ref] });
    out.set(id, l);
  };
  const tol = 1e-3;
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  order.forEach((f, i) => {
    // The whole body moved, or repeated (v14, Niulang 0240): it needs the body, so the feature that starts it.
    if (i > 0 && ((f.feature === "direct" && isBodyOp(f.op)) || (f.feature === "pattern" && f.whole))) out.set(f.id, [{ feature: order[0]!.id, refs: [] }]);
    if (f.feature !== "pad" && f.feature !== "pocket") return;
    const s = sketchOf(f.sketch);
    if (!s) return;
    if (s.support?.kind === "face") {
      const o = owners.get(s.support.ref);
      if (o && o !== f.id) add(f.id, o, s.support.ref);
      return;
    }
    let fr: ReturnType<typeof planeFrame>;
    try { fr = planeFrame(s.plane); } catch { return; }
    const box = sketchBox(s);
    if (!box) return;
    for (const g of order.slice(0, i)) {
      if (g.feature !== "pad") continue;
      const gs = sketchOf(g.sketch);
      if (!gs) continue;
      let gf: ReturnType<typeof planeFrame>;
      try { gf = planeFrame(gs.plane); } catch { continue; }
      if (Math.abs(Math.abs(dot(fr.n, gf.n)) - 1) > 1e-6) continue;
      // The pad's faces away from its sketch (FreeCAD FeatureExtrude: one side along the normal, reversed
      // against it, symmetric half each way, two sides `length` and `length2`), with the ref each one has.
      const ends: { off: number; ref?: string }[] =
        g.type !== "length" ? [] // its end is where it met the body, not at `length` (v14)
        : g.sideType === "symmetric" ? [{ off: g.length / 2, ref: g.refs.end }, { off: -g.length / 2, ref: g.refs.start }]
        : g.sideType === "two-sides" ? [{ off: g.reversed ? -g.length : g.length, ref: g.refs.end }, { off: g.reversed ? g.length2 ?? 0 : -(g.length2 ?? 0), ref: g.refs.start }]
        : [{ off: g.reversed ? -g.length : g.length, ref: g.refs.end }];
      for (const e of ends) {
        if (!e.off) continue;
        const at = [0, 1, 2].map((k) => gf.origin[k]! + gf.n[k]! * e.off) as [number, number, number];
        if (Math.abs(dot([fr.origin[0] - at[0], fr.origin[1] - at[1], fr.origin[2] - at[2]], gf.n)) > tol) continue;
        const gb = sketchBox(gs, [gf.n[0] * e.off, gf.n[1] * e.off, gf.n[2] * e.off]);
        if (!gb) continue;
        const over = [0, 1, 2].map((k) => Math.min(box.hi[k]!, gb.hi[k]!) - Math.max(box.lo[k]!, gb.lo[k]!));
        if (over.some((x) => x < -tol) || over.filter((x) => x > tol).length < 2) continue;
        add(f.id, g.id, e.ref ?? `ref-${g.id}-end`);
      }
    }
  });
  return out;
}

/** Who uses each feature, in order: feature id → [{ feature, refs }]. */
export function usedBy(order: readonly Feature[], owners: ReadonlyMap<string, string>, sits?: SitsOn): Map<string, { feature: string; refs: string[] }[]> {
  const out = new Map<string, { feature: string; refs: string[] }[]>();
  for (const f of order) for (const d of dependsOn(f, owners, sits)) out.set(d.feature, [...(out.get(d.feature) ?? []), { feature: f.id, refs: d.refs }]);
  return out;
}

const title = (all: readonly Feature[], id: string) => all.find((f) => f.id === id)?.title ?? id;

/**
 * Move `id` to just after `after` (undefined: to the start). Refused, with the reason, when it would put a
 * feature before one whose faces it uses, or after one that uses its faces (the mockup's "Fillet uses edges
 * made by Boss").
 */
export function moveFeature(order: readonly Feature[], id: string, after: string | undefined, owners: ReadonlyMap<string, string>, sits?: SitsOn): { order: string[] } | { error: string } {
  const ids = order.map((f) => f.id);
  if (!ids.includes(id)) return { error: `${id} isn't in this body` };
  if (after !== undefined && !ids.includes(after)) return { error: `${after} isn't in this body` };
  if (after === id) return { order: ids };
  const rest = ids.filter((x) => x !== id);
  const at = after === undefined ? 0 : rest.indexOf(after) + 1;
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  const pos = new Map(next.map((x, i) => [x, i] as const));
  for (const f of order) {
    for (const d of dependsOn(f, owners, sits)) {
      if ((pos.get(d.feature) ?? -1) > (pos.get(f.id) ?? -1)) {
        return { error: `Can't move ${title(order, id)} there: ${title(order, f.id)} (${FEATURE_WORDS[f.feature]}) uses ${d.refs.length === 1 ? "a face" : "faces"} made by ${title(order, d.feature)} (${d.refs.join(", ")}), so it must come after it.` };
      }
    }
  }
  return { order: next };
}

/** What deleting a feature would break: every feature that uses its faces, directly or through another. */
export function dependents(order: readonly Feature[], id: string, owners: ReadonlyMap<string, string>, sits?: SitsOn): string[] {
  const users = usedBy(order, owners, sits);
  const out: string[] = [];
  const walk = (x: string) => {
    for (const u of users.get(x) ?? []) if (!out.includes(u.feature)) { out.push(u.feature); walk(u.feature); }
  };
  walk(id);
  return order.map((f) => f.id).filter((x) => out.includes(x));
}

/** What a feature needs, directly or through another (the other way from `dependents`), in body order. */
export function needs(order: readonly Feature[], id: string, owners: ReadonlyMap<string, string>, sits?: SitsOn): string[] {
  const byId = new Map(order.map((f) => [f.id, f] as const));
  const out: string[] = [];
  const walk = (x: string) => {
    const f = byId.get(x);
    if (!f) return;
    for (const d of dependsOn(f, owners, sits)) if (!out.includes(d.feature)) { out.push(d.feature); walk(d.feature); }
  };
  walk(id);
  return order.map((f) => f.id).filter((x) => out.includes(x));
}

/** Where a new feature goes (FreeCAD `Body::insertObject` after the Tip) and where the rollback mark goes after. */
export function insertAt(tree: BodyTree, id: string, after?: string): { features: string[]; tip?: string } {
  const at = after ?? tree.tip;
  const i = at ? tree.features.indexOf(at) : -1;
  const features = i >= 0 ? [...tree.features.slice(0, i + 1), id, ...tree.features.slice(i + 1)] : [...tree.features, id];
  // With a rollback mark the new feature becomes the mark (FreeCAD's setTip); at the end there is no mark.
  return tree.tip ? { features, tip: id } : { features };
}

/** One line per feature, for agents and the CLI: "1. Pad (pad) 6 mm: ok, 14400 mm³". */
export function describeFeature(f: Feature): string {
  switch (f.feature) {
    case "pad":
    case "pocket": {
      const len = f.feature === "pocket" && f.type === "through-all" ? "through all" : f.type === "to-next" ? "to the next face" : f.type === "up-to-face" ? `up to ${f.upTo ?? "a face"}` : `${f.length} mm${f.sideType === "two-sides" ? ` + ${f.length2 ?? 0} mm` : f.sideType === "symmetric" ? " symmetric" : ""}`;
      return `${len}${f.taper || f.taper2 ? `, tapered ${f.taper ?? 0}°${f.sideType === "two-sides" && f.taper2 !== undefined ? ` / ${f.taper2}°` : ""}` : ""}${f.reversed ? ", reversed" : ""}, sketch ${f.sketch}${f.onto ? ` wrapped onto ${f.onto}` : ""}`;
    }
    case "fillet":
      if (f.radius2 !== undefined) return `${f.radius} → ${f.radius2} mm (variable) on ${f.edges.length} edge pick${f.edges.length === 1 ? "" : "s"}`;
      return `${f.radius} mm on ${f.edges.length} edge pick${f.edges.length === 1 ? "" : "s"}`;
    case "chamfer":
      return `${f.chamferType === "equal" ? `${f.size} mm` : f.chamferType === "two-distances" ? `${f.size} × ${f.size2} mm` : `${f.size} mm at ${f.angle}°`} on ${f.edges.length} edge pick${f.edges.length === 1 ? "" : "s"}`;
    case "imported":
      if (f.madeFrom) return `made exact from ${f.madeFrom.title} (${f.madeFrom.file}): at most ${+f.madeFrom.max.toPrecision(2)} mm from it, ${+f.madeFrom.usual.toPrecision(2)} mm typically${f.madeFrom.kept ? `; ${f.madeFrom.kept.share < 0.01 ? "under 1" : Math.round(100 * f.madeFrom.kept.share)} % of the surface stays as ${f.madeFrom.kept.triangles} flat triangle${f.madeFrom.kept.triangles === 1 ? "" : "s"}` : ""}`;
      return `from ${f.step}`;
    case "direct":
      return describeDirect(f.op, f.params, f.faces.length);
    case "hole":
      return `${f.size} ${f.hole === "simple" ? `clearance (${f.fit})` : f.hole}${f.depth !== undefined ? `, ${f.depth} mm deep` : f.hole === "insert" ? "" : ", through all"}, at the points of sketch ${f.sketch}`;
    case "boolean":
      return `${f.operation} ${f.bodies.join(", ")}`;
    case "split":
      return f.of ? `the other side of ${f.of.feature} (body ${f.of.body})` : `by ${f.face ? `the plane of ${f.face}` : `the plane through (${f.plane?.origin.join(", ")}) normal (${f.plane?.normal.join(", ")})`}${f.offset ? ` moved ${f.offset} mm` : ""}, ${f.keep} side kept`;
    case "draft":
      return `${f.angle}° on ${f.faces.length} face${f.faces.length === 1 ? "" : "s"}, pull [${f.pull.join(", ")}]`;
    case "sweep":
      return `${f.subtractive ? "subtractive, " : ""}sketch ${f.profile} along ${f.helix ? `a ${f.helix.leftHanded ? "left" : "right"}-hand helix, pitch ${f.helix.pitch} mm, ${f.helix.height} mm tall (${Math.round((f.helix.height / f.helix.pitch) * 100) / 100} turns), radius ${f.helix.radius} mm` : f.points ? `a curve through ${f.points.length} points` : [f.path, ...(f.paths ?? [])].filter(Boolean).join(" + ")}${f.twist ? `, twisted ${f.twist}°` : ""}${f.endScale !== undefined && f.endScale !== 1 ? `, × ${f.endScale} at the end` : ""}${f.guide ? `, along guide ${f.guide}` : ""}`;
    case "face-fillet":
      return `${f.radius} mm between ${f.faces[0]} and ${f.faces[1]}`;
    case "rib":
      return `${f.thickness} mm ${f.side === "both" ? "both sides" : f.side === "first" ? "one side" : "other side"}${f.flip ? ", flipped" : ""}, sketch ${f.sketch}`;
    case "thicken":
      if (f.result === "surface") return `a surface ${f.thickness} mm ${f.side === "in" ? "in" : "out"} from ${f.surface ?? `${f.faces.length} face${f.faces.length === 1 ? "" : "s"}`}`;
      if (f.surface) return `${f.thickness} mm ${f.side === "both" ? "in all, half each way," : f.side} from surface ${f.surface}`;
      return `${f.thickness} mm ${f.side === "out" ? "out (joined)" : "in (cut)"} on ${f.faces.length} face${f.faces.length === 1 ? "" : "s"}`;
    case "base-flange":
      return `${f.thickness} mm${f.material ? ` ${f.material}` : ""} sheet${f.technology ? ` (${f.technology})` : ""}, bends ${f.radius !== undefined ? `R${f.radius}${f.technology ? " (own, overrides the technology)" : ""}` : f.technology ? "R from the technology" : "R1"}, K ${f.kFactorTable ? `from ${f.kFactorTable.name ? `table ${f.kFactorTable.name}` : "a table"} (${f.kFactorTable.rows.length} rows, ${f.kFactorTable.standard.toUpperCase()})` : f.kFactor}, sketch ${f.sketch} (open: ${f.length} mm walls${f.midplane ? " both ways" : ""})${f.flip ? ", flipped" : ""}`;
    case "hem":
      return `${f.hemType} hem ${f.width} mm${f.includeBend ? " (with its bend)" : ""}${f.hemType === "open" ? `, ${f.opening} mm open` : ""} ${f.up ? "up" : "down"} on ${f.edge}${f.gap1 || f.gap2 ? `, gaps ${f.gap1} / ${f.gap2} mm` : ""}${f.bendType !== "outside" ? `, bend ${f.bendType}${f.bendType === "offset" ? ` ${f.offset ?? 0} mm` : ""}` : ""}`;
    case "jog":
      return `${f.offset} mm ${f.up ? "up" : "down"} at ${f.angle}°${f.radius !== undefined ? ` R${f.radius}` : ""}, then ${f.length} mm, on ${f.edge}${f.gap1 || f.gap2 ? `, gaps ${f.gap1} / ${f.gap2} mm` : ""}`;
    case "edge-flange":
      return `${f.bendType && f.bendType !== "outside" ? `bend ${f.bendType}${f.bendType === "offset" ? ` ${f.offset ?? 0} mm` : ""}, ` : ""}${f.length} mm (${f.lengthSpec === "leg" ? "straight part" : `${f.lengthSpec} corner`}) ${f.up ? "up" : "down"} ${f.angle}°${f.radius !== undefined ? ` R${f.radius}` : ""} on ${f.edge}${f.gap1 || f.gap2 ? `, gaps ${f.gap1} / ${f.gap2} mm, ${f.relief === "none" ? "no relief" : `${f.relief === "rect" ? "square" : "round"} reliefs`}` : ""}${f.kFactor !== undefined ? `, K ${f.kFactor}` : ""}`;
    case "pattern": {
      const of = f.whole ? "the whole body" : f.features.join(", ");
      if (f.pattern === "curve") return `along sketch ${f.path ?? "?"} × ${f.occurrences}${f.length !== undefined ? ` over ${f.length} mm` : ""}${f.align ? ", turned with it" : ""} of ${of}`;
      if (f.pattern === "table") return `at ${f.positions?.length ?? 0} listed place${(f.positions?.length ?? 0) === 1 ? "" : "s"} of ${of}`;
      return f.pattern === "mirror" ? `mirror of ${of}${f.planeRef ? ` across ${f.planeRef}` : ""}` : `${f.pattern} × ${f.occurrences}${f.pattern === "linear" ? `${f.length !== undefined ? ` over ${f.length} mm` : ""}` : `, ${f.angle}°`} of ${of}`;
    }
    case "loft":
      return `${f.subtractive ? "subtractive, " : ""}through ${f.sections.length} sections${f.ruled ? ", ruled" : ""}${f.closed ? ", closed" : ""}: ${f.sections.join(" → ")}${f.guides?.length ? `, along guide${f.guides.length === 1 ? "" : "s"} ${f.guides.join(", ")}` : ""}${[f.squareStart, f.squareEnd].some((x) => x !== undefined) ? `, square at ${f.squareStart !== undefined && f.squareEnd !== undefined ? "both ends" : f.squareStart !== undefined ? "the start" : "the end"}${[f.squareStart, f.squareEnd].some((x) => x !== undefined && x !== 1) ? ` (strength ${[f.squareStart, f.squareEnd].filter((x) => x !== undefined).join(", ")})` : ""}` : ""}`;
    case "shell":
      return `${f.thickness} mm wall ${f.outward ? "outward" : "inward"}, ${f.faces.length} face${f.faces.length === 1 ? "" : "s"} open`;
    case "revolve":
    case "groove": {
      const ang = f.sideType === "two-sides" ? `${f.angle}° + ${f.angle2 ?? 0}°` : `${f.angle}°${f.sideType === "symmetric" ? " symmetric" : ""}`;
      const axis = axisWords(f.axis);
      return `${ang} about ${axis}${f.reversed ? ", reversed" : ""}, sketch ${f.sketch}`;
    }
    case "surface-extrude":
      return `surface, ${f.length} mm${f.sideType === "two-sides" ? ` + ${f.length2 ?? 0} mm` : f.sideType === "symmetric" ? " symmetric" : ""}${f.reversed ? ", reversed" : ""}, sketch ${f.sketch}`;
    case "surface-revolve": {
      const axis = axisWords(f.axis);
      return `surface, ${f.angle}°${f.sideType === "symmetric" ? " symmetric" : ""} about ${axis}, sketch ${f.sketch}`;
    }
    case "fill":
      return `bounded by ${f.edges.map(curveWords).join(" + ")}`;
    case "ruled":
      return `between ${curveWords(f.curves[0])} and ${curveWords(f.curves[1])}${f.orientation !== "auto" ? `, ${f.orientation}` : ""}`;
    case "trim":
      if (f.extend !== undefined) return `${f.surface} extended ${f.extend} mm ${f.at ? `at its open edge near (${f.at.map((x) => +x.toFixed(3)).join(", ")})` : "at all its open edges"}`;
      if (f.byBody && f.keep) return `${f.surface} by the solid of body ${f.byBody}, the part ${f.keep} it ${f.remove ? "removed" : "kept"}`;
      return `${f.surface} by ${f.by ?? `the solid of body ${f.byBody}`}, ${f.remove ? "the piece at" : "kept at"} (${(f.at ?? [0, 0, 0]).map((x) => +x.toFixed(3)).join(", ")})${f.remove ? " removed" : ""}`;
    case "boundary":
      return `${f.style}, between ${f.curves.map(curveWords).join(" + ")}`;
    case "frame":
      return `${frameProfileWords(f.profile)} (${f.profile.standard}) along ${f.sketches.join(", ")}, corners ${f.corner === "mitre" ? "mitred" : f.corner === "butt" ? `butted${f.swap ? ", the other bars running through" : ""}` : "left open"}${f.turn ? `, turned ${f.turn}°` : ""}`;
    case "snap-clip":
      return `${f.length} × ${f.width} × ${f.thickness} mm, hook ${f.hook} mm, gap ${f.gap} mm, lead-in ${f.leadIn}°, at ${+f.along.toFixed(3)} mm along ${f.wall}`;
    case "snap-catch":
      return `for ${f.clip.feature} on body ${f.clip.body}${f.through ? ", right through the wall" : ""}`;
    case "knit":
      return `${f.surfaces.join(", ")} ${f.solid ? `into a solid, ${f.operation === "cut" ? "cut from" : "joined to"} the body` : "into one surface"}${f.tolerance !== 1e-7 ? `, tolerance ${f.tolerance} mm` : ""}`;
  }
}

/** A revolve's axis in words. */
const axisWords = (a: RevolveAxis): string =>
  "sketchAxis" in a ? `the sketch's ${a.sketchAxis === "h" ? "horizontal" : "vertical"} axis`
  : "element" in a ? `line ${a.element}`
  : "ref" in a ? `the axis of ${a.ref}`
  : "edge" in a ? ("between" in a.edge ? `the edge between ${a.edge.between.join(" and ")}` : `the edge of ${a.edge.of}`)
  : `the axis through (${a.points[0].join(", ")}) and (${a.points[1].join(", ")})`;

/** A curve source in words (v8): "sketch s1", "the open edges of surf-1 near (0, 0, 30)". */
function curveWords(c: CurveSource): string {
  if ("sketch" in c) return `sketch ${c.sketch}`;
  return `the open edges of ${c.surface}${c.near ? ` near (${c.near.join(", ")})` : ""}${c.continuity && c.continuity !== "C0" ? ` (${c.continuity === "G1" ? "tangent, G1" : "curvature matched, G2"})` : ""}`;
}

/**
 * A build's time in words (Niulang D0113): "Built in 2.4 s (Fillet 1 1.7 s)". Features that took over a
 * third of a slow build (over 1 s) are named, by title; a fast build is just "Built in 0.3 s".
 */
export function timingText(totalMs: number, features: readonly { feature: string; ms: number; cached?: boolean }[], title: (id: string) => string = (x) => x): string {
  const s = (x: number) => `${(x / 1000).toFixed(1)} s`;
  const cached = features.filter((f) => f.cached).length;
  const reuse = cached ? `; ${cached} of ${features.length} feature${features.length === 1 ? "" : "s"} reused` : "";
  if (totalMs < 1000) return `Built in ${s(totalMs)}${reuse}`;
  const big = features.filter((f) => !f.cached && f.ms > totalMs / 3).sort((a, b) => b.ms - a.ms);
  return `Built in ${s(totalMs)}${big.length ? ` (${big.map((f) => `${title(f.feature)} ${s(f.ms)}`).join(", ")})` : ""}${reuse}`;
}
