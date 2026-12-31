/**
 * Bodies with history over a knowledge base (Niulang D0031–D0034): the feature-tree commands of api.ts
 * (`body.*`, `feature.*`) and the pad on top of them. Every command changes the nodes through `writeNode`
 * with the caller's provenance (Zhinü D0016), then rebuilds the body on the engine (D0023) and stores what
 * the build made: the STEP at the rollback mark, the refs of every named face (D0032), and the tree's result
 * (D0034). An agent's change is a proposal in the body at once (Zhinü D0041, Niulang D0033).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { threadId } from "node:worker_threads";
import { FRAME_PROFILES, frameProfile } from "@zhinu/core";
import { tslotBody } from "./tslot.ts";
import { ensureStepMesh } from "@zhinu/server/step-mesh";
import { exactOnly, BODY_MESH_VERSION,
  builtStepOfTree,
  cell3dDir,
  cellReadmePath,
  importedStepPath,
  newCellNode,
  viewDirOf,
  type BodyAnswer,
  type BodyTimings,
  type BodyTree,
  bodyTreeId,
  type BodyTreeView,
  type BomCut,
  buildPlan,
  cutWords,
  type FrameFeature,
  type FrameLayout,
  framePieces,
  frameProfileWords,
  layoutFrame,
  type BuildStep,
  type CurveSource,
  type EngineCurve,
  SURFACE_KINDS,
  checkDirect,
  DIRECT_TITLES,
  type DirectOp,
  dependents,
  dependsOn,
  describeFeature,
  type Engine,
  encodeMesh,
  type FaceFingerprint,
  Feature,
  FEATURE_SCHEMA_VERSION,
  baseFlangeRadius,
  sheetMaterial,
  SHIPPED_SHEET_METAL,
  FEATURE_WORDS,
  type FeatureDraft,
  featureRefName,
  type FeatureView,
  insertAt,
  type Mesh,
  MESH_FILE_SUFFIX,
  type Methods,
  moveFeature,
  NamedRef,
  needs,
  nextTypeName,
  PadFeature,
  padExtent,
  parseSketch,
  profileElements,
  profileOf,
  reasonWords,
  type RefChange,
  refreshExternal,
  type Sketch,
  solveSketch,
  type StepResult,
  sitsOn,
  timingText,
  usedBy,
  planeFrame,
  holeSpec,
  applyExprs,
  emptyTable,
  isBindable,
  type Vec3,
  type RefGeometry,
  type SnapCatchFeature,
  type SnapClipFeature,
  type SnapFrame,
  MATERIALS,
  alongOf,
  snapFrame,
  snapEstimate,
  clipOutline,
  catchOutline,
  badSnap,
  resolveParams,
  splitEdit,
  exprWords,
  baseFlange,
  edgeFlange,
  hem,
  jog,
  type SheetModel,
  isBodyOp,
  MESH_OPS,
  type PickedAxis,
  givesSurface,
  refsUsed,
  sketchPoint,
} from "@niulang/core";
import type { Writer } from "@zhinu/kb";
import { DERIVED_DIR } from "@zhinu/core";
import { cellOfFiles, cellsOfName, CellTaken, comingIn, IMPORTED_HASH, listFiles, readConfig, recordWrite } from "@zhinu/kb-host";
import { dropTolerances, keepTolerances, toleranceRow } from "./tolerances.ts";
import { featureNamed, ownBody, ownFaces as ownPicks, refNamed } from "./by-name.ts";
import type { NiulangData } from "./kb.ts";
import { fingerprintOf, geometryOf } from "@niulang/core";
import { hashBytes, readStep } from "./step.ts";
import { meshFormatOf } from "@zhinu/server/mesh-source";
import { MESH_EDIT_TRIANGLES } from "@niulang/engine";
import { MESH_FEATURES, type MeshBuildInput, type MeshBuildOutput, meshRefusal } from "./mesh-build.ts";
import { buildMeshInThread } from "./mesh-build-thread.ts";
import { CantMakeExact, exactFaces, type ExactResult, exactWords, keptFaces, keptWords, makeExact } from "./mesh-exact.ts";
import { meshToImport, openWords } from "./mesh-import.ts";
import { mendFirst } from "./mesh-look.ts";
import { viewFileIn } from "./cell-files.ts";
import { removeNodes, storeBuildResult } from "./view-store.ts";
import { idForName, newItemDir, newNamedDir } from "./project.ts";
import { baseFlangeTechText, loadSheetTechnology, sheetTechnologyOrWhy } from "./sheet-tech.ts";

/**
 * Where an "Imported STEP" feature's original is (relative to the root): its `step` path, or where the v6 migration
 * put it when that path is from before (`…/mechanical/x.imported.step` → `…/views/3d/imported/x.imported.step`), or
 * where night A's first build put it (`…/views/3d/derived/…`); undefined when none is there. `hash`: what the file was when
 * it came in; a file somewhere else must be that one (a mesh's result in derived/ can have its original's very name, and
 * taken for it every feature would be done twice, Niulang 0247).
 */
export function importedStepAt(root: string, step: string, hash?: string): string | undefined {
  const name = step.split("/").pop()!;
  const cands = [
    step,
    step.replace(/\/mechanical\/(?:.*\/)?([^/]+)$/, "/views/3d/imported/$1"),
    step.replace(/\/views\/3d\/derived\/(?:.*\/)?([^/]+)$/, "/views/3d/imported/$1"),
    step.replace(/\/views\/3d\/imported\/[^/]+$/, `/views/3d/derived/${name}`),
    step.replace(/\/views\/3d\/imported\/[^/]+$/, `/mechanical/${name}`),
  ];
  return cands.find((c) => existsSync(join(root, c)) && (c === step || hash === undefined || hashBytes(readFileSync(join(root, c))) === hash));
}

/** A file's text, or undefined when it can't be read. */
function readTextOrUndefined(abs: string): string | undefined {
  try {
    return readFileSync(abs, "utf8");
  } catch {
    return undefined;
  }
}

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

export interface BodyContext {
  root: string;
  /**
   * Whether `by`'s change waits as a proposal (Zhinü D0380): an agent in Manual mode. In Auto (the
   * default) an agent's change is kept when made, still its own and unverified.
   */
  proposes(by: string): boolean;
  open(): Promise<{ data: NiulangData }>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  /** Several writes as one (kb-host writeNodes, Niulang D0113); default: one `write` after another. */
  writeMany?(list: { path: string; node: Record<string, unknown> }[], by: string): Promise<unknown>;
  ensureCollection(path: string): void;
  engine(): Promise<Engine>;
  writer(by: string): Writer;
  /** Before writing a file (relative to the root) outside `write`: undo keeps its bytes (Niulang D0107). */
  touch?(rel: string): void;
  /**
   * How many times the kept knowledge base was dropped so far (every write through `write` / `writeMany` and every
   * writer command drops it, batch 41 n3): unchanged means nothing in this process wrote meanwhile.
   */
  generation?(): number;
  /** Niulang's files only, without the index (handlers `openData`): enough for `stepsOf`. Default: `open`. */
  openData?(): Promise<NiulangData>;
}

/**
 * Solved sketches by their text (Niulang D0113): every rebuild solves every sketch of the body again, and the
 * floss pick's 36-segment outline takes ~0.5 s; the same sketch solves the same, so the answer is kept (the
 * newest 200; a solver change restarts the server anyway).
 */
const solved = new Map<string, ReturnType<typeof solveSketch>>();
function solveCached(sk: Sketch): ReturnType<typeof solveSketch> {
  const k = JSON.stringify(sk);
  let r = solved.get(k);
  if (r) {
    solved.delete(k);
  } else {
    r = solveSketch(sk);
    if (solved.size >= 200) solved.delete(solved.keys().next().value!);
  }
  solved.set(k, r);
  return r;
}

class NotFound extends Error {}
export { NotFound as BodyNotFound };

const slug = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const node = (x: unknown) => x as Record<string, unknown>;
const r1 = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2));

/** The feature that made a ref, from the ref's `about` (D0032), or its id's prefix as a fallback. */
function ownersOf(d: NiulangData, body: string, ids: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const byLength = [...ids].sort((a, b) => b.length - a.length);
  for (const r of d.refs.values()) {
    if (r.value.body !== body) continue;
    const about = (node(r.value).about as { subject?: string }[] | undefined)?.find((a) => a.subject?.startsWith("feature:"))?.subject?.slice(8);
    const f = about && ids.includes(about) ? about : byLength.find((id) => r.value.id.startsWith(`ref-${id}-`));
    if (f) out.set(r.value.id, f);
  }
  return out;
}

/** Who made each ref, and what each pad or pocket sits on (Niulang D0082): the links "uses / used by" are made of. */
function linksOf(d: NiulangData, body: string, order: readonly Feature[]) {
  const owners = ownersOf(d, body, order.map((f) => f.id));
  const sits = sitsOn(order, (id) => d.sketches.get(id)?.value as Sketch | undefined, owners);
  return { owners, sits };
}

/** "Cube 30", "Cube 30 and Cube 20", "A, B and C". */
const listed = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** The suffix of a feature's ref id: "start", "end", "side-<element>", "e<k>" (D0030, D0032). */
function refRole(feature: string, ref: string): { role: "start" | "end" | "side" | "edge" | "face"; element?: string } | undefined {
  const rest = ref.slice(`ref-${feature}-`.length);
  if (!ref.startsWith(`ref-${feature}-`)) return undefined;
  if (rest === "start" || rest === "end" || rest === "face") return { role: rest };
  if (rest.startsWith("side-")) return { role: "side", element: rest.slice(5) };
  if (/^e\d+$/.test(rest)) return { role: "edge", element: rest };
  return undefined;
}

/**
 * A ref's name before anyone names it, from its id (Niulang 0240 adds the last ones, which read "side undefined" before):
 * a feature's own faces ("Pad 1 end face"), a split's cut, a pattern's copy ("Boss end face (Mirror 1 copy 2)"), the inside
 * a shell made ("Lid end face inside"), a copied body's ("Pad 1 end face (Copy of Bracket)").
 */
function defaultRefName(d: NiulangData, title: string, feature: string, ref: string, titles: ReadonlyMap<string, string>): string {
  const role = refRole(feature, ref);
  if (role) return featureRefName(title, role.role, role.element);
  const rest = ref.startsWith(`ref-${feature}-`) ? ref.slice(`ref-${feature}-`.length) : ref;
  if (rest === "cut") return `${title} cut face`;
  const of = (r: string): string => {
    const known = d.refs.get(r)?.value.name;
    if (known) return known;
    const own = [...titles.keys()].filter((id) => r.startsWith(`ref-${id}-`)).sort((a, b) => b.length - a.length)[0];
    return own ? defaultRefName(d, titles.get(own)!, own, r, titles) : r.replace(/^ref-/, "").replace(/-/g, " ");
  };
  const copy = /^(\d+)-(.+)$/.exec(rest);
  if (copy) return `${of(`ref-${copy[2]!}`)} (${title} copy ${copy[1]!})`;
  if (rest.startsWith("in-")) return `${of(`ref-${rest.slice(3)}`)} inside`;
  return `${of(`ref-${rest}`)} (${title})`;
}

/** Ref ids in the engine's words said by name (Niulang 0240): "the edge between Pad 1 end face and Pad 1 side bottom". */
function refWords(text: string, name: (ref: string) => string | undefined): string {
  return text.replace(/\bref-[A-Za-z0-9_-]*[A-Za-z0-9_]/g, (r) => name(r) ?? r);
}

/** A sketch with constraints, solved first (Niulang D0036), its geometry from other sketches brought up to date (D0094); one that doesn't solve isn't built. */
export function solvedSketch(d: NiulangData, sk0: Sketch, who: string): Sketch {
  const sk = refreshExternal(sk0, (id) => d.sketches.get(id)?.value).sketch;
  if (!sk.constraints.length) return sk;
  const r = solveCached(sk);
  if (r.report.status === "over" || r.report.status === "failed") throw new Error(`${who}: the sketch doesn't solve: ${r.report.text}`);
  return r.sketch;
}

/** The values of an item's parameters as they are now (Niulang D0164; its active configuration's, D0165). */
export function paramValues(d: NiulangData, item: string | undefined) {
  const t = item ? d.params.get(item)?.value : undefined;
  return resolveParams(t ?? emptyTable(item ?? "")).values;
}

/**
 * A feature with its expressions worked out against its part's parameters (Niulang D0164). The stored number is
 * normally the same already (a parameter change writes the features it moves); this keeps a build right when it isn't.
 */
export function withExprs(d: NiulangData, f: Feature, item?: string): Feature {
  if (!f.exprs || !Object.keys(f.exprs).length) return f;
  return applyExprs(f as unknown as Record<string, unknown>, paramValues(d, item ?? d.trees.get(f.body)?.item)).feature as unknown as Feature;
}

/** The engine steps of a body's tree (D0034), in build order. */
export function stepsOf(root: string, d: NiulangData, body: string, tree: BodyTree, pieces: ReadonlyMap<string, string> = new Map(), own: ReadonlyMap<string, RefGeometry | undefined> = new Map()) {
  const item = d.trees.get(body)?.item;
  const feats = new Map([...d.features.values()].filter((f) => f.value.body === body).map((f) => [f.value.id, withExprs(d, f.value, item)] as const));
  const plan = buildPlan(tree, feats);
  /** A datum axis (Niulang D0152): a named ref's axis (a cylinder's), or the line through two points. */
  const datumAxis = (a: { ref: string } | { points: [[number, number, number], [number, number, number]] }, title: string): { origin: [number, number, number]; dir: [number, number, number] } => {
    if ("points" in a) {
      const [p, q] = a.points;
      const v = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(v[0]!, v[1]!, v[2]!);
      if (!(l > 1e-9)) throw new Error(`${title}: the axis's two points are the same`);
      return { origin: p, dir: v.map((x) => x / l) as [number, number, number] };
    }
    const r = refNamed(d, a.ref, [body]) ?? [...d.refs.values()].find((x) => x.value.name === a.ref)?.value;
    if (!r) throw new NotFound(`${title}: no named ref "${a.ref}" for its axis`);
    if (r.geometry.type !== "axis") throw new Error(`${title}: ${r.name} isn't an axis (it's ${r.geometry.type}); pick a round face (a hole, a boss) or give two points`);
    return { origin: r.geometry.origin as [number, number, number], dir: r.geometry.dir as [number, number, number] };
  };
  /** The id a surface's sheet is kept under (Niulang D0181): a trim's result stays under the surface it trimmed. */
  const sheetOf = (id: string): string => {
    const seen = new Set<string>();
    for (let x = feats.get(id); x?.feature === "trim" && !seen.has(x.id); x = feats.get(x.surface)) {
      seen.add(x.id);
      id = x.surface;
    }
    return id;
  };
  // Sheet metal (Niulang D0185): the sheet's panels and bends, worked out feature by feature in body order (sheet-metal.ts).
  let sheet: SheetModel | undefined;
  const sheetStep = (f: Feature, s: { skip?: BuildStep["skip"] }): BuildStep | undefined => {
    if (f.feature !== "base-flange" && f.feature !== "edge-flange" && f.feature !== "hem" && f.feature !== "jog") {
      if (sheet && !s.skip) {
        if (f.feature === "direct" && isBodyOp(f.op)) sheet.moved ??= f.title;
        else sheet.outside.push(f.title);
      }
      return undefined;
    }
    const fail = (e: unknown): BuildStep => ({ id: f.id, op: "sheet", pieces: [], error: `${f.title}: ${(e as Error).message}`, ...s });
    if (s.skip) return { id: f.id, op: "sheet", pieces: [], ...s };
    if (f.feature === "base-flange") {
      const full = d.sketches.get(f.sketch)?.value;
      if (!full) return fail(new Error(`its sketch "${f.sketch}" isn't in the knowledge base`));
      try {
        const solved = solvedSketch(d, full, `${f.title} (${f.id})`);
        // Niulang D0225: the bend radius from the part's sheet metal technology for its thickness, unless the feature gives its own.
        const tech = sheetTechnologyOrWhy(root, f.technology);
        const b = baseFlange({ ...f, radius: baseFlangeRadius(f, tech.technology).radius }, solved);
        sheet = b.model;
        if ("pad" in b.step) return { id: f.id, op: "pad", sketch: { ...solved, elements: profileElements(solved), constraints: [], external: [] }, length: f.thickness, sideType: "one-side", reversed: f.flip, ...s };
        return { id: f.id, op: "sheet", pieces: b.step.pieces, ...s };
      } catch (e) {
        sheet = undefined;
        return fail(e);
      }
    }
    if (!sheet) return fail(new Error(`${f.feature === "edge-flange" ? "an edge flange" : `a ${f.feature}`} goes on sheet metal: start the body with a base flange`));
    if (sheet.moved) return fail(new Error(`it comes after ${sheet.moved}, which moves the whole part away from where its sheet is worked out: move it above ${sheet.moved}`));
    try {
      const r = f.feature === "hem" ? hem(sheet, f) : f.feature === "jog" ? jog(sheet, f) : edgeFlange(sheet, f);
      sheet = r.model;
      return { id: f.id, op: "sheet", pieces: r.pieces, ...s };
    } catch (e) {
      return fail(e);
    }
  };
  // Planes and axes picked on the body (Niulang 0240): the engine takes them from the body as it is just before the step, when
  // the feature that made the face is built by then; else (a STEP's own ref, a face gone since) where the ref was last found.
  const made = ownersOf(d, body, plan.map((p) => p.feature.id));
  const live = (ref: string, i: number): boolean => {
    const at = plan.findIndex((p) => p.feature.id === made.get(ref));
    return at >= 0 && at < i && !plan[at]!.skip && !d.refs.get(ref)?.value.lost;
  };
  const steps: BuildStep[] = plan.map(({ feature: f, skip }, i): BuildStep => {
    const s = skip ? { skip } : {};
    const sh = sheetStep(f, s);
    if (sh) return sh;
    if (f.feature === "base-flange" || f.feature === "edge-flange" || f.feature === "hem" || f.feature === "jog") throw new Error("unreachable");
    const curve = (c: CurveSource): EngineCurve => ("sketch" in c ? { sketch: sketch(c.sketch) } : { surface: sheetOf(c.surface), ...(c.near ? { near: c.near } : {}), ...(c.continuity && c.continuity !== "C0" ? { continuity: c.continuity } : {}) });
    // A loft's section: a sketch that is one point goes whole (Niulang 0241).
    const section = (id: string): Sketch => {
      const full = d.sketches.get(id)?.value;
      return full && sketchPoint(full) ? { ...solvedSketch(d, full, `${f.title} (${f.id})`), constraints: [], external: [] } : sketch(id);
    };
    const sketch = (id: string): Sketch => {
      const sk = d.sketches.get(id)?.value;
      if (!sk) throw new NotFound(`${f.title} (${f.id}) extrudes sketch "${id}", which isn't in the knowledge base`);
      const solved = solvedSketch(d, sk, `${f.title} (${f.id})`);
      // A sketch on body edges (D0095) goes whole: the engine projects them on the body so far and solves it again.
      if (solved.external.some((x) => x.source.kind === "edge")) return solved;
      // Otherwise the engine gets the solved profile only (no points, construction or constraints: Niulang D0036, D0037).
      return { ...solved, elements: profileElements(solved), constraints: [], external: [] };
    };
    switch (f.feature) {
      case "snap-clip":
      case "snap-catch": return skip ? { id: f.id, op: "sheet", pieces: [], ...s } : snapStep(d, f, own);
      // (`type` only when it isn't the plain length: a plain pad's step is as it was, so kept builds still answer.)
      case "pad": return { id: f.id, op: "pad", sketch: sketch(f.sketch), length: f.length, ...(f.length2 !== undefined ? { length2: f.length2 } : {}), sideType: f.sideType, reversed: f.reversed, ...(f.type !== "length" ? { type: f.type } : {}), ...ending(f), ...s };
      case "pocket": return { id: f.id, op: "pocket", sketch: sketch(f.sketch), length: f.length, ...(f.length2 !== undefined ? { length2: f.length2 } : {}), sideType: f.sideType, reversed: f.reversed, type: f.type, ...ending(f), ...s };
      case "revolve":
      case "groove": {
        // The axis in model space (Niulang D0143): the sketch's own H / V axis (FreeCAD's H_Axis / V_Axis) or one of
        // its lines (FeatureRevolution.cpp `ProfileBased::getAxis` takes a sketch edge the same way), solved first.
        const full = d.sketches.get(f.sketch)?.value;
        if (!full) throw new NotFound(`${f.title} (${f.id}) turns sketch "${f.sketch}", which isn't in the knowledge base`);
        const solved = solvedSketch(d, full, `${f.title} (${f.id})`);
        const fr = planeFrame(solved.plane);
        const at = (u: number, v: number): [number, number, number] => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]!) as [number, number, number];
        let axis: { origin: [number, number, number]; dir: [number, number, number] } | undefined;
        let picked: PickedAxis = {};
        if ("edge" in f.axis) picked = { axisEdge: f.axis.edge };
        else if ("ref" in f.axis && live(f.axis.ref, i)) picked = { axisRef: f.axis.ref };
        else if ("sketchAxis" in f.axis) axis = { origin: fr.origin as [number, number, number], dir: (f.axis.sketchAxis === "h" ? fr.x : fr.y) as [number, number, number] };
        else if ("ref" in f.axis || "points" in f.axis) axis = datumAxis(f.axis, f.title);
        else {
          const id = f.axis.element;
          const e = solved.elements.find((x) => x.id === id) ?? solved.external.find((x) => x.id === id);
          if (!e || e.type !== "line") throw new Error(`${f.title}: its axis "${id}" isn't a line of sketch ${f.sketch}`);
          const a = at(e.from[0], e.from[1]), b = at(e.to[0], e.to[1]);
          const n = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
          if (!(n > 1e-9)) throw new Error(`${f.title}: its axis line "${id}" has no length`);
          axis = { origin: a, dir: [(b[0] - a[0]) / n, (b[1] - a[1]) / n, (b[2] - a[2]) / n] };
        }
        return { id: f.id, op: f.feature, sketch: sketch(f.sketch), ...(axis ? { axis } : {}), ...picked, angle: f.angle, ...(f.angle2 !== undefined ? { angle2: f.angle2 } : {}), sideType: f.sideType, reversed: f.reversed, ...s };
      }
      case "hole": {
        // Each point of the sketch (point elements and circles' centres) in model space, the hole going in against
        // the sketch normal (a pocket's way); sizes from the standards (holes.ts) unless given.
        const full = d.sketches.get(f.sketch)?.value;
        if (!full) throw new NotFound(`${f.title} (${f.id}) puts holes at sketch "${f.sketch}", which isn't in the knowledge base`);
        const solved = solvedSketch(d, full, `${f.title} (${f.id})`);
        const fr = planeFrame(solved.plane);
        const at3 = (u: number, v: number): [number, number, number] => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]!) as [number, number, number];
        const at = solved.elements.flatMap((e) => (e.type === "point" ? [at3(e.at[0], e.at[1])] : e.type === "circle" ? [at3(e.center[0], e.center[1])] : []));
        if (!at.length) throw new Error(`${f.title}: sketch ${f.sketch} has no points or circles to put holes at`);
        const spec = holeSpec(f.size, f.hole, f.fit);
        const depth = f.depth ?? spec.depth;
        const cb = f.counterbore ?? spec.counterbore;
        const cs = f.countersink ?? spec.countersink;
        return { id: f.id, op: "hole", at, dir: fr.n.map((x) => -x) as [number, number, number], diameter: f.diameter ?? spec.diameter, ...(depth !== undefined ? { depth } : {}), ...(cb ? { counterbore: cb } : {}), ...(cs ? { countersink: cs } : {}), ...s };
      }
      case "frame": {
        if (skip) return { id: f.id, op: "frame", pieces: [], ...s };
        try {
          return { id: f.id, op: "frame", pieces: framePieces(f.profile.section, frameLayout(d, f)) };
        } catch (e) {
          return { id: f.id, op: "frame", pieces: [], error: `${f.title}: ${(e as Error).message}` };
        }
      }
      case "boolean": {
        // The other bodies as last built (their STEPs): FreeCAD's Boolean takes each body's Tip shape the same way.
        if (tree.bodyKind === "mesh") return { id: f.id, op: "boolean", operation: f.operation, tools: [], ...s }; // mesh-build.ts reads the bodies itself (0247)
        const tools = f.bodies.map((id) => {
          if (id === f.body) throw new Error(`${f.title}: a body can't ${f.operation} itself`);
          const ob = d.bodies.get(id);
          if (!ob) throw new NotFound(`${f.title} (${f.id}) uses body "${id}", which isn't in the knowledge base`);
          exactOnly(ob.value, `${f.title}'s ${f.operation}`);
          const abs = join(root, ob.step);
          if (!existsSync(abs)) throw new NotFound(`${f.title} (${f.id}) uses body "${id}", whose STEP (${ob.step}) isn't built yet`);
          return readFileSync(abs, "utf8");
        });
        // A join that starts the body is a copy of the other one (Niulang 0240): its named faces are found on it.
        const starts = f.operation === "join" && !plan.slice(0, i).some((p) => !p.skip);
        const names = starts ? Object.fromEntries([...d.refs.values()].filter((r) => r.value.body === f.bodies[0] && !r.value.lost && r.value.faces.length).map((r) => [r.value.id, r.value.faces] as const).sort(([a], [b]) => (a < b ? -1 : 1))) : undefined;
        return { id: f.id, op: "boolean", operation: f.operation, tools, ...(names ? { names } : {}), ...s };
      }
      case "draft": return { id: f.id, op: "draft", faces: f.faces, angle: f.angle, pull: f.pull, neutral: f.neutral, ...s };
      case "split": {
        // Niulang D0155. The other side of another body's split: that body's shape just before it (`pieces`, made by
        // buildNow), with the plane and the other side of that split.
        if (f.of) {
          const src = d.features.get(f.of.feature)?.value;
          if (!src || src.feature !== "split" || src.deleted) throw new NotFound(`${f.title}: no split "${f.of.feature}" in body ${f.of.body} to take the other side of`);
          const base = pieces.get(f.id);
          if (!skip && !base && tree.bodyKind !== "mesh") throw new Error(`${f.title}: ${src.title} in body ${f.of.body} has nothing before it to split`);
          return { id: f.id, op: "split", plane: splitPlane(d, src), keep: src.keep === "front" ? "back" : "front", ...(base ? { base } : {}), ...s };
        }
        return { id: f.id, op: "split", plane: splitPlane(d, f), keep: f.keep, ...s };
      }
      case "sweep": {
        if (!f.path && !f.paths && !f.points && !f.helix) throw new Error(`${f.title}: a sweep needs a path sketch or a helix`);
        return {
          id: f.id, op: "sweep", profile: sketch(f.profile), ...(f.path ? { path: sketch(f.path) } : {}), ...(f.helix ? { helix: f.helix } : {}), subtractive: f.subtractive,
          ...(f.paths ? { paths: f.paths.map(sketch) } : {}), ...(f.points ? { points: f.points } : {}), ...(f.twist ? { twist: f.twist } : {}), ...(f.endScale !== undefined && f.endScale !== 1 ? { endScale: f.endScale } : {}), ...(f.guide ? { guide: sketch(f.guide) } : {}), ...s,
        };
      }
      case "pattern": return { id: f.id, op: "pattern", pattern: f.pattern, features: f.features, occurrences: f.occurrences, ...(f.path ? { path: sketch(f.path) } : {}), align: f.align, ...(f.positions ? { positions: f.positions } : {}), ...(f.direction ? { direction: f.direction } : {}), ...(f.length !== undefined ? { length: f.length } : {}), ...(f.axisEdge ? { axisEdge: f.axisEdge } : f.axisRef ? (live(f.axisRef, i) ? { axisRef: f.axisRef } : { axis: datumAxis({ ref: f.axisRef }, f.title) }) : f.axis ? { axis: f.axis } : {}), angle: f.angle, ...(f.planeRef ? (live(f.planeRef, i) ? { planeRef: f.planeRef } : { plane: refPlane(d, f.planeRef, f.title) }) : f.plane ? { plane: f.plane } : {}), ...(f.whole ? { whole: true } : {}), ...s };
      case "loft": return { id: f.id, op: "loft", sections: f.sections.map(section), ruled: f.ruled, closed: f.closed, subtractive: f.subtractive, ...(f.guides ? { guides: f.guides.map(sketch) } : {}), ...(f.squareStart !== undefined ? { squareStart: f.squareStart } : {}), ...(f.squareEnd !== undefined ? { squareEnd: f.squareEnd } : {}), ...s };
      case "shell": return { id: f.id, op: "shell", faces: f.faces, thickness: f.thickness, outward: f.outward, ...s };
      case "fillet": return { id: f.id, op: "fillet", edges: f.edges, radius: f.radius, ...(f.radius2 !== undefined ? { radius2: f.radius2 } : {}), ...(f.from ? { from: f.from } : {}), ...s };
      case "face-fillet": return { id: f.id, op: "face-fillet", faces: f.faces, radius: f.radius, ...s };
      case "rib": return { id: f.id, op: "rib", sketch: sketch(f.sketch), thickness: f.thickness, side: f.side, flip: f.flip, ...s };
      case "thicken": return { id: f.id, op: "thicken", faces: f.faces, thickness: f.thickness, side: f.side, ...(f.surface ? { surface: sheetOf(f.surface) } : {}), ...(f.result === "surface" ? { result: f.result } : {}), ...s };
      case "chamfer": return { id: f.id, op: "chamfer", edges: f.edges, chamferType: f.chamferType, size: f.size, size2: f.size2, angle: f.angle, flip: f.flip, ...s };
      case "imported": {
        // The engine has no files: the original STEP's text (D0049), and the refs it had when it was imported.
        const at = importedStepAt(root, f.step, f.mesh ? f.stepHash : undefined);
        if (!at) throw new NotFound(`${f.title} (${f.id}) imports ${f.step}, which isn't there any more`);
        const abs = join(root, at);
        if (f.mesh) return { id: f.id, op: "imported", step: "", ...s }; // a mesh (0247): mesh-build.ts reads it
        return { id: f.id, op: "imported", step: readFileSync(abs, "utf8"), ...(f.names ? { names: f.names } : {}), ...s };
      }
      case "direct": return { id: f.id, op: "direct", kind: f.op, faces: f.faces, params: f.params, ...s };
      // Surfaces (batch 21 item F, Niulang D0179–D0181): the sketches whole (open lines too), surfaces by the id their
      // sheet is kept under in the engine (a trim's result under the trimmed surface's).
      case "surface-extrude": return { id: f.id, op: "surface-extrude", sketch: sketch(f.sketch), length: f.length, ...(f.length2 !== undefined ? { length2: f.length2 } : {}), sideType: f.sideType, reversed: f.reversed, ...s };
      case "surface-revolve": {
        const picked: PickedAxis = "edge" in f.axis ? { axisEdge: f.axis.edge } : "ref" in f.axis && live(f.axis.ref, i) ? { axisRef: f.axis.ref } : {};
        const r = picked.axisEdge || picked.axisRef ? {} : { axis: revolveAxis(d, f, datumAxis) };
        return { id: f.id, op: "surface-revolve", sketch: sketch(f.sketch), ...r, ...picked, angle: f.angle, ...(f.angle2 !== undefined ? { angle2: f.angle2 } : {}), sideType: f.sideType, reversed: f.reversed, ...s };
      }
      case "fill": return { id: f.id, op: "fill", edges: f.edges.map(curve), ...s };
      case "ruled": return { id: f.id, op: "ruled", curves: [curve(f.curves[0]), curve(f.curves[1])], orientation: f.orientation, ...s };
      case "boundary": return { id: f.id, op: "boundary", curves: f.curves.map(curve), style: f.style, ...s };
      case "trim": {
        const pick = { ...(f.at ? { at: f.at } : {}), remove: f.remove, ...(f.keep ? { keep: f.keep } : {}) };
        if (f.extend !== undefined) return { id: f.id, op: "trim", surface: sheetOf(f.surface), extend: f.extend, ...(f.at ? { at: f.at } : {}), ...s };
        if (f.by) return { id: f.id, op: "trim", surface: sheetOf(f.surface), by: sheetOf(f.by), ...pick, ...s };
        if (!f.byBody) throw new Error(`${f.title}: a trim needs a surface or a body to trim by`);
        // By a body's solid (Niulang D0205): this body's as built so far; another body's as last built (its STEP, as a boolean's).
        if (f.byBody === f.body) return { id: f.id, op: "trim", surface: sheetOf(f.surface), solid: "self", ...pick, ...s };
        const ob = d.bodies.get(f.byBody);
        if (ob) exactOnly(ob.value, "trimming by a body");
        if (!ob) throw new NotFound(`${f.title} (${f.id}) trims by body "${f.byBody}", which isn't in the knowledge base`);
        const abs = join(root, ob.step);
        if (!existsSync(abs)) throw new NotFound(`${f.title} (${f.id}) trims by body "${f.byBody}", whose STEP (${ob.step}) isn't built yet`);
        return { id: f.id, op: "trim", surface: sheetOf(f.surface), solid: readFileSync(abs, "utf8"), ...pick, ...s };
      }
      case "knit": return { id: f.id, op: "knit", surfaces: [...new Set(f.surfaces.map(sheetOf))], tolerance: f.tolerance, solid: f.solid, operation: f.operation, ...s };
    }
  });
  return { plan, steps, sheet };
}

/** A frame's bars and cut list from its sketches as they are now (Niulang 0254); throws in words. */
export function frameLayout(d: NiulangData, frame: FrameFeature): FrameLayout {
  const f = withExprs(d, frame) as FrameFeature;
  const sketches = f.sketches.map((id) => {
    const s = d.sketches.get(id)?.value;
    if (!s) throw new NotFound(`its sketch "${id}" isn't in the knowledge base`);
    return solvedSketch(d, s, `${f.title} (${f.id})`);
  });
  return layoutFrame({ section: f.profile.section, corner: f.corner, turn: f.turn, swap: f.swap }, sketches);
}

/** The pieces to saw for one of a cell: its frames' cut lists (built ones), and in words what isn't in them. */
export function cutsOf(d: NiulangData, item: string): { cuts: BomCut[]; notes: string[] } {
  const cuts: BomCut[] = [], notes: string[] = [];
  for (const t of d.trees.values()) if (t.item === item) for (const { feature: f, skip } of buildPlan(t.value, new Map([...d.features.values()].filter((x) => x.value.body === t.value.body).map((x) => [x.value.id, x.value] as const)))) {
    if (f.feature !== "frame" || skip) continue;
    const step = t.value.result?.steps.find((s) => s.feature === f.id);
    if (step?.status !== "ok") { notes.push(`${f.title}'s pieces aren't in it: it isn't built${step?.error ? ` (${step.error})` : ""}.`); continue; }
    try {
      const l = frameLayout(d, f);
      cuts.push(...l.cuts.map((c) => ({ frame: f.title, profile: frameProfileWords(f.profile), length: c.length, angles: c.angles, count: c.count, ...(c.note ? { note: c.note } : {}) })));
      notes.push(...[...l.notes, ...changedAfter(d, f)].map((n) => `${f.title}: ${n}.`));
    } catch (e) { notes.push(`${f.title}'s pieces aren't in it: ${(e as Error).message}.`); }
  }
  return { cuts, notes };
}

/** Later features of its body that make, cut or resize whole bars, so the cut list, worked out from the lines, isn't all there is to saw. */
function changedAfter(d: NiulangData, f: FrameFeature): string[] {
  const t = d.trees.get(f.body)?.value;
  if (!t) return [];
  const plan = buildPlan(t, new Map([...d.features.values()].filter((x) => x.value.body === f.body).map((x) => [x.value.id, x.value] as const)));
  const after = plan.slice(plan.findIndex((p) => p.feature.id === f.id) + 1).filter((p) => !p.skip).map((p) => p.feature);
  const does = after.filter((x) => (x.feature === "pattern" && (x.whole || x.features.includes(f.id))) || x.feature === "split" || x.feature === "boolean" || (x.feature === "direct" && x.op === "scale-body"));
  return does.length ? [`what ${listed(does.map((x) => x.title))} ${does.length === 1 ? "does" : "do"} to its bars isn't in the cut list`] : [];
}

/** What a frame's card and tree row say (Niulang 0254); undefined when its lines can't be followed (the row has the error). */
function frameView(d: NiulangData, f: FrameFeature): FeatureView["frame"] {
  try {
    const l = frameLayout(d, f);
    return { bars: l.members.length, cuts: l.cuts, total: l.members.reduce((a, m) => a + m.length, 0), notes: [...l.notes, ...changedAfter(d, f)] };
  } catch { return undefined; }
}
const frameText = (v: NonNullable<FeatureView["frame"]>) => `. Cut list: ${v.cuts.map(cutWords).join("; ")}; ${+(v.total / 1000).toFixed(3)} m in all${v.notes.length ? `. Look at: ${v.notes.join("; ")}` : ""}`;

/** A frame's profile from the table, its numbers with it (Niulang 0254); `had`: the one it had, for a change of size alone. */
function profileFor(p: unknown, had?: FrameFeature["profile"]): FrameFeature["profile"] {
  const { cell = had?.cell, size } = (p ?? {}) as { cell?: string; size?: string };
  if (!cell) throw new Error(`a frame needs a profile: {cell, size}, cell one of ${FRAME_PROFILES.map((x) => x.cell).join(", ")}`);
  const k = frameProfile(String(cell), size === undefined ? undefined : String(size));
  return { cell: k.cell, size: k.row.size, title: k.title, standard: k.standard, ...(k.row.area ? { area: k.row.area } : {}), section: k.row.section };
}

/** The clip of a snap fit and the frame of both halves from the two faces, or why there is none (Niulang 0252). `mine`: this half's own face as it is just before it. */
export function snapPlace(d: NiulangData, f: SnapClipFeature | SnapCatchFeature, mine?: RefGeometry): { clip: SnapClipFeature; frame: SnapFrame } {
  const c = f.feature === "snap-clip" ? f : d.features.get(f.clip.feature)?.value;
  if (!c || c.feature !== "snap-clip" || c.deleted) throw new Error("its clip isn't there any more: delete the catch too");
  const clip = withExprs(d, c) as SnapClipFeature;
  const why = badSnap(clip);
  if (why) throw new Error(why);
  const geometry = (ref: string, what: string): RefGeometry => {
    const r = d.refs.get(ref)?.value;
    if (!r) throw new Error(`the face ${what} (${ref}) isn't in the knowledge base`);
    if (r.lost) throw new Error(`${r.name}, the face ${what}, has no face now`);
    return r.geometry;
  };
  const face = f === c && mine ? mine : geometry(clip.face, "the clip stands on"), wall = f !== c && mine ? mine : geometry(clip.wall, "it hooks into");
  return { clip, frame: snapFrame(face, wall, clip.along) };
}

/** A clip is a pad of its outline, a catch a pocket of its: both engines know those (Niulang 0252). What doesn't fit fails in words. */
function snapStep(d: NiulangData, f: SnapClipFeature | SnapCatchFeature, own: ReadonlyMap<string, RefGeometry | undefined>): BuildStep {
  try {
    const mine = own.get(f.id);
    if (own.has(f.id) && !mine) throw new Error(`${d.refs.get(f.feature === "snap-clip" ? f.face : f.wall)?.value.name ?? "its face"} isn't there just before it: move it below what makes that face`);
    const { clip, frame } = snapPlace(d, f, mine);
    if (f.feature === "snap-clip") return { id: f.id, op: "pad", sketch: clipOutline(`outline-${f.id}`, frame, clip), length: clip.width, sideType: "symmetric", reversed: false };
    return { id: f.id, op: "pocket", sketch: catchOutline(`outline-${f.id}`, frame, clip), length: f.through ? 0 : clip.hook, sideType: "one-side", reversed: false, type: f.through ? "through-all" : "length" };
  } catch (e) {
    return { id: f.id, op: "sheet", pieces: [], error: `${f.title}: ${(e as Error).message}` };
  }
}

/** The other half of a snap fit, while it is there. */
export function snapPartner(d: NiulangData, id: string): Feature | undefined {
  const f = d.features.get(id)?.value;
  const p = f?.feature === "snap-catch" ? d.features.get(f.clip.feature)?.value : f?.feature === "snap-clip" ? [...d.features.values()].find((x) => x.value.feature === "snap-catch" && x.value.clip.feature === f.id && !x.value.deleted)?.value : undefined;
  return p && !p.deleted ? p : undefined;
}

/** A snap fit on its card: the estimate, and what is wrong with how the halves sit as last built (Niulang 0252). */
function snapView(d: NiulangData, f: SnapClipFeature | SnapCatchFeature, item: string | undefined): FeatureView["snap"] {
  const p = snapPartner(d, f.id), clip = f.feature === "snap-clip" ? f : p, other = f.feature === "snap-catch" ? f : p;
  if (clip?.feature !== "snap-clip") return undefined;
  const now = withExprs(d, clip, item) as SnapClipFeature;
  const material = item ? d.params.get(item)?.value.material : undefined;
  const problem = snapProblem(d, now, other?.feature === "snap-catch" ? other : undefined);
  return { clip: now, ...(other?.feature === "snap-catch" ? { catch: other } : {}), estimate: snapEstimate(now, material ? MATERIALS[material] : undefined), ...(problem ? { problem } : {}) };
}

function snapProblem(d: NiulangData, clip: SnapClipFeature, other: SnapCatchFeature | undefined): string | undefined {
  if (!other) return "This clip has no catch: nothing holds its hook.";
  const built = (f: Feature) => d.trees.get(f.body)?.value.result?.steps.find((s) => s.feature === f.id)?.status === "ok";
  if (clip.suppressed || other.suppressed || !built(clip) || !built(other)) return undefined; // the rows say so
  const face = (id: string, side: string) => { const r = d.refs.get(`ref-${id}-side-${side}`)?.value; return r && !r.lost ? r.faces : []; };
  let frame: SnapFrame;
  try { frame = snapPlace(d, clip).frame; } catch { return undefined; }
  const foot = face(clip.id, "foot").reduce((a, x) => a + x.area, 0);
  if (foot > 1e-3) return `The clip's foot hangs off its face (${+foot.toFixed(2)} mm² of it stands on nothing): move it along the wall, or make it thinner or narrower.`;
  const ledge = face(clip.id, "ledge")[0];
  if (!ledge) return "The hook has no ledge now: a later feature took it away.";
  const off = ledge.centroid.map((x, i) => x - (frame.origin[i]! + frame.out[i]! * clip.length + frame.into[i]! * (clip.hook / 2 - clip.gap)));
  const by = (v: readonly number[]) => Math.abs(v[0]! * off[0]! + v[1]! * off[1]! + v[2]! * off[2]!);
  if (by(frame.out) > 0.01 || by(frame.into) > clip.gap || by(frame.across) > clip.gap) return `The hook is ${+Math.hypot(...off).toFixed(2)} mm from where its catch expects it: a later feature moved it. Put that feature above the clip.`;
  const held = face(other.id, "ledge").reduce((a, x) => a + x.area, 0), whole = (clip.width + 2 * clip.gap) * clip.hook;
  if (!held) return "The wall has no edge where the hook ends, so nothing holds it: make the clip longer or shorter, or move it along the wall.";
  if (held < 0.95 * whole) return `Only ${Math.round((100 * held) / whole)} % of the catch's ledge is there: the wall ends beside it, or is thinner than the hook is deep.`;
  return undefined;
}

/**
 * A revolve's axis in model space (Niulang D0143): the sketch's own H / V axis, one of its lines, a datum axis. Shared by
 * the surface revolve (Niulang D0179); the solid revolve's case in `stepsOf` does the same inline.
 */
function revolveAxis(d: NiulangData, f: Extract<Feature, { feature: "surface-revolve" }>, datumAxis: (a: { ref: string } | { points: [[number, number, number], [number, number, number]] }, title: string) => { origin: [number, number, number]; dir: [number, number, number] }) {
  const full = d.sketches.get(f.sketch)?.value;
  if (!full) throw new NotFound(`${f.title} (${f.id}) turns sketch "${f.sketch}", which isn't in the knowledge base`);
  const solved = solvedSketch(d, full, `${f.title} (${f.id})`);
  const fr = planeFrame(solved.plane);
  const at = (u: number, v: number): [number, number, number] => [0, 1, 2].map((i) => fr.origin[i]! + u * fr.x[i]! + v * fr.y[i]!) as [number, number, number];
  if ("sketchAxis" in f.axis) return { origin: fr.origin as [number, number, number], dir: (f.axis.sketchAxis === "h" ? fr.x : fr.y) as [number, number, number] };
  if ("ref" in f.axis || "points" in f.axis) return datumAxis(f.axis, f.title);
  if ("edge" in f.axis) throw new Error(`${f.title}: a picked edge's axis is worked out on the body`); // stepsOf passes it on
  const id = f.axis.element;
  const e = solved.elements.find((x) => x.id === id) ?? solved.external.find((x) => x.id === id);
  if (!e || e.type !== "line") throw new Error(`${f.title}: its axis "${id}" isn't a line of sketch ${f.sketch}`);
  const a = at(e.from[0], e.from[1]), b = at(e.to[0], e.to[1]);
  const n = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (!(n > 1e-9)) throw new Error(`${f.title}: its axis line "${id}" has no length`);
  return { origin: a, dir: [(b[0] - a[0]) / n, (b[1] - a[1]) / n, (b[2] - a[2]) / n] as [number, number, number] };
}

/** A flat face's plane as last found, by its ref. */
function refPlane(d: NiulangData, ref: string, title: string): { origin: [number, number, number]; normal: [number, number, number] } {
  const r = d.refs.get(ref)?.value;
  if (!r) throw new NotFound(`${title}: no named face "${ref}" for its plane`);
  if (r.geometry.type !== "plane") throw new Error(`${title}: ${r.name} isn't flat (it's ${r.geometry.type}); pick a flat face`);
  return { origin: r.geometry.origin as [number, number, number], normal: r.geometry.normal as [number, number, number] };
}

/** How a pad or pocket ends and leans (Niulang 0240), only what is set. */
function ending(f: { type: string; upTo?: string | undefined; taper?: number | undefined; taper2?: number | undefined; onto?: string | undefined }) {
  return { ...(f.onto ? { onto: f.onto } : {}), ...(f.type === "up-to-face" && f.upTo ? { upTo: f.upTo } : {}), ...(f.taper ? { taper: f.taper } : {}), ...(f.taper2 !== undefined ? { taper2: f.taper2 } : {}) };
}

/** A split's plane in model mm (Niulang D0155): given, or a flat face's (its ref's geometry), moved `offset` along the normal. */
export function splitPlane(d: NiulangData, f: Extract<Feature, { feature: "split" }>): { origin: [number, number, number]; normal: [number, number, number] } {
  let p = f.plane;
  if (!p && f.face) {
    const r = refNamed(d, f.face, [f.body]) ?? [...d.refs.values()].find((x) => x.value.name === f.face)?.value;
    if (!r) throw new NotFound(`${f.title}: no named face "${f.face}" for its plane`);
    if (r.geometry.type !== "plane") throw new Error(`${f.title}: ${r.name} isn't flat (it's ${r.geometry.type}); pick a flat face or give a plane`);
    p = { origin: r.geometry.origin as [number, number, number], normal: r.geometry.normal as [number, number, number] };
  }
  if (!p) throw new Error(`${f.title}: a split needs a plane or a flat face`);
  const l = Math.hypot(...p.normal);
  if (!(l > 1e-12)) throw new Error(`${f.title}: the plane's normal has no length`);
  const o = f.offset ? p.origin.map((x, i) => x + (f.offset * p!.normal[i]!) / l) as [number, number, number] : p.origin;
  return { origin: o, normal: p.normal };
}

/** Bodies whose build reads this body's result (Niulang D0149, D0155, D0205): its booleans' other bodies, splits' sources, trims' solids. */
export function bodiesUsing(d: NiulangData, body: string): string[] {
  const out = new Set<string>();
  for (const [b, t] of d.trees) {
    if (b === body) continue;
    for (const id of t.value.features) {
      const f = d.features.get(id)?.value;
      if (!f || f.deleted) continue;
      if ((f.feature === "boolean" && f.bodies.includes(body)) || (f.feature === "split" && f.of?.body === body) || (f.feature === "trim" && f.byBody === body) || (f.feature === "snap-clip" && d.refs.get(f.wall)?.value.body === body) || (f.feature === "snap-catch" && f.clip.body === body)) out.add(b);
    }
  }
  return [...out];
}

/**
 * Whether anything links to a ref (Niulang D0108): an interface, a mate, a sketch's support, another feature's
 * pick, or any other file of the knowledge base (a hole, a knowledge fact) naming its id. Mates and interfaces
 * may name a ref by its name, so those count too. Read once per build, only when a ref could be dropped.
 */
function linksToRefs(d: NiulangData, root: string): (ref: string, name: string, owner: string) => boolean {
  const strings = (x: unknown, out: { key: string; s: string }[] = [], key = ""): { key: string; s: string }[] => {
    if (typeof x === "string") out.push({ key, s: x });
    else if (Array.isArray(x)) for (const y of x) strings(y, out, key);
    else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) if (k !== "provenance") strings(v, out, k);
    return out;
  };
  const structured: { owner?: string; byName: boolean; s: { key: string; s: string }[] }[] = [
    ...[...d.interfaces.values(), ...d.mates.values()].map((x) => ({ byName: true, s: strings(x.value) })),
    ...[...d.sketches.values()].map((x) => ({ byName: false, s: strings(x.value.support ?? {}) })),
    ...[...d.features.values()].filter((x) => !x.value.deleted).map((x) => ({ owner: x.value.id, byName: false, s: strings(x.value) })),
  ];
  // Everything else as text (facts, holes, notes); the files read above, refs.json and the STEPs aren't.
  // 3d.jsonl / assembly.jsonl hold those nodes since kbSchemaVersion 7 (e18); derived/ (builds.json) is output.
  const skip = /(^|\/)(refs|features|sketches|mates|interfaces)\.json$|(^|\/)(3d|assembly)\.jsonl$|(^|\/)derived\/|\.(step|stp|stl|obj|3mf|kicad_pcb|kicad_sch|pdf|png|jpe?g)$/i;
  const texts = listFiles(root, readConfig(root)).filter((e) => !e.path.startsWith("_kb/") && !skip.test(e.path) && e.size < 2_000_000).map((e) => {
    try { return readFileSync(join(root, e.path), "utf8"); } catch { return ""; }
  });
  return (ref, name, owner) => {
    const low = name.toLowerCase();
    const hit = ({ key, s }: { key: string; s: string }, byName: boolean) => s === ref || s.startsWith(`ref:${ref}`) || s.startsWith(`${ref}#`) || (byName && key === "ref" && (s.toLowerCase() === low || s.toLowerCase() === `ref:${low}`));
    return structured.some((n) => n.owner !== owner && n.s.some((x) => hit(x, n.byName))) || texts.some((t) => t.includes(ref));
  };
}

/** Features that can be a body's first solid. */
const STARTS_A_BODY = new Set(["frame", "pad", "revolve", "loft", "sweep", "base-flange", "surface-extrude", "surface-revolve", "boolean"]);

/** Builds of one body, by its folder and id, over every kind of writer. Only while one runs: `end` drops the last one's. */
const bodyBuilds = new Map<string, { next: number; running: number; last?: { seq: number; full: boolean; done: Promise<boolean> } }>();
/** For the test of its bound. */
export const bodyBuildsNow = (): number => bodyBuilds.size;
type BuildTurn = ReturnType<typeof buildTurn>;
/**
 * A build's place among the builds of its body: they are stored one at a time, and never an older one over one that started
 * later. One that started later read the knowledge base later, so it has everything the older one has.
 */
function buildTurn(key: string) {
  const b = bodyBuilds.get(key) ?? { next: 0, running: 0 };
  bodyBuilds.set(key, b);
  b.running++;
  const seq = b.next++;
  let settle: ((ok: boolean) => void) | undefined;
  return {
    /** Wait to store. "over": a later one is stored, leave it; "again": it is, but only what is derived (`full` false); undefined: store now. */
    async store(full: boolean): Promise<"over" | "again" | undefined> {
      for (;;) {
        const last = b.last, ok = await last?.done;
        if (b.last !== last) continue;
        if (last && ok && last.seq > seq) return last.full || !full ? "over" : "again";
        b.last = { seq, full, done: new Promise((f) => { settle = f; }) };
        return undefined;
      }
    },
    stored: () => settle?.(true),
    end() {
      settle?.(false); // nothing, once stored
      if (!--b.running) bodyBuilds.delete(key);
    },
  };
}

let wholes = 0;
/** A built shape is read by other threads (mesh-build-worker.ts, the view's): they find the old one or the new one, never half of it. */
function writeWhole(path: string, bytes: Uint8Array): void {
  const tmp = `${path}.mesh.${process.pid}.${threadId}.${++wholes}.tmp`; // a name handlers.ts knows as nothing of the knowledge base's (MESH_TMP)
  try {
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
  } catch {
    rmSync(tmp, { force: true });
    writeFileSync(path, bytes); // Windows doesn't put a file over one that is open
  }
}

export function bodyCommands(ctx: BodyContext) {
  const { write } = ctx;
  /** A STEP just written gets its mesh in the background (batch 41 m1, Niulang 0238); an error only costs the shortcut. */
  const meshNow = (rel: string) => {
    if (process.env.NIULANG_MESHES !== "0") void ensureStepMesh(join(ctx.root, rel), { kbRoot: ctx.root }).catch(() => undefined);
  };
  const isAgent = (by: string) => ctx.writer(by).kind === "agent";
  /** An agent's change waits as a proposal only in Manual mode (Zhinü D0380); in Auto it is kept when made. */
  const proposes = (by: string) => ctx.proposes(by);
  const now = () => new Date().toISOString();

  function treeOf(d: NiulangData, body: string) {
    const t = d.trees.get(body);
    if (!t) throw new NotFound(`no body "${body}" with features (bodies with features: ${[...d.trees.keys()].join(", ") || "none"})`);
    return t;
  }
  /** By id or title; a title that fits several is refused with their ids (by-name.ts). `body`: only its features, except by id. */
  function featureOf(d: NiulangData, id: string, body?: string) {
    const f = featureNamed(d, id, body);
    if (!f) throw new NotFound(`no feature "${id}" (features: ${[...d.features.values()].filter((x) => !x.value.deleted).map((x) => `${x.value.id} "${x.value.title}"`).join(", ") || "none"})`);
    return f;
  }
  /** The view folder a tree's files are in (`<cell>/views/3d`; `mechanical/` before kbSchemaVersion 6). */
  const mechOf = (file: string) => viewDirOf(dirOf(file));
  /** Each body's last build timings (Niulang D0113), kept in memory: they change every build, so aren't stored. */
  const lastTimings = new Map<string, BodyTimings>();
  /**
   * Bodies being built now, with what the engine last said it was doing (batch 33 c4): the tree says "Building now",
   * and the host doesn't re-read a body's STEP for its refs while it is being rewritten (handlers.ts bodyView).
   */
  // One entry per build running (batch 33 review H fix 2): builds of one body can overlap (two writers, a rebuild of
  // derived output on open), and each removes only its own, so the mark never outlives the last build.
  const building = new Map<string, Map<symbol, { since: number; text?: string; fraction?: number }>>();
  /** The body's building mark: since the oldest build still running, what the newest one last said. */
  const buildingNow = (body: string): { since: number; text?: string; fraction?: number } | undefined => {
    const live = [...(building.get(body)?.values() ?? [])];
    if (!live.length) return undefined;
    const newest = live[live.length - 1]!;
    return { ...newest, since: Math.min(...live.map((x) => x.since)) };
  };

  /** The tree as the panel and agents read it. */
  function view(d: NiulangData, body: string): BodyTreeView {
    const t = treeOf(d, body);
    const b = d.bodies.get(body);
    const feats = new Map([...d.features.values()].filter((f) => f.value.body === body).map((f) => [f.value.id, f.value] as const));
    const order = t.value.features.map((id) => feats.get(id)).filter((f): f is Feature => !!f && !f.deleted);
    const { owners, sits } = linksOf(d, body, order);
    const users = usedBy(order, owners, sits);
    const steps = new Map((t.value.result?.steps ?? []).map((s) => [s.feature, s] as const));
    const plan = buildPlan(t.value, feats);
    // Niulang D0225: a base flange in a technology says where its radius came from and what the DFM check found.
    let sheet: SheetModel | undefined;
    if (order.some((f) => f.feature === "base-flange" && f.technology)) {
      try {
        sheet = stepsOf(ctx.root, d, body, t.value).sheet;
      } catch {
        sheet = undefined;
      }
    }
    const rows: FeatureView[] = order.map((f, i) => {
      const planned = plan.find((p) => p.feature.id === f.id);
      const status: StepResult = steps.get(f.id) ?? { feature: f.id, status: planned?.skip ?? "waiting", ...(planned?.skip ? {} : { error: "not built yet" }) };
      const sk = "sketch" in f ? d.sketches.get(f.sketch)?.value : undefined;
      const refs = [...owners].filter(([, o]) => o === f.id).map(([r]) => r).sort();
      const how = status.status === "ok" ? `ok${status.delta !== undefined ? `, ${status.delta >= 0 ? "+" : "−"}${r1(Math.abs(status.delta))} mm³` : ""}${status.note ? `, ${status.note}` : ""}` : `${status.status}${status.error ? `: ${status.error}` : ""}`;
      const snap = f.feature === "snap-clip" || f.feature === "snap-catch" ? snapView(d, f, t.item ?? undefined) : undefined;
      const frame = f.feature === "frame" ? frameView(d, f) : undefined;
      const prop = f.proposal ? ` [proposed ${f.proposal.action} by ${f.proposal.by}${f.proposal.reason ? `: ${f.proposal.reason}` : ""}]` : "";
      return {
        ...(snap ? { snap } : {}),
        ...(frame ? { frame } : {}),
        feature: f, index: i + 1, status, sketch: sk, uses: dependsOn(f, owners, sits), usedBy: users.get(f.id) ?? [], refs,
        text: `${i + 1}. ${f.title}${f.typeName && f.typeName !== f.title ? ` · ${f.typeName}` : ""} (${f.id}, ${FEATURE_WORDS[f.feature]}) ${refWords(describeFeature(f), (x) => d.refs.get(x)?.value.name)}${f.tolerances ? `, ${toleranceRow(d, f)}` : ""}${f.exprs && Object.keys(f.exprs).length ? ` (${exprWords(f.exprs, node(f))})` : ""}${f.suppressed ? ", suppressed" : ""}${f.feature === "base-flange" ? baseFlangeTechText(ctx.root, f, sheet) : ""}: ${how}${prop}${frame ? frameText(frame) : ""}${snap ? `. ${[snap.problem, f.feature === "snap-clip" ? snap.estimate.text : ""].filter(Boolean).join(" ")}` : ""}${f.reasons.length ? ` (${reasonWords(f)})` : ""}`,
      };
    });
    const tipAt = t.value.tip ? order.findIndex((f) => f.id === t.value.tip) : -1;
    const lines = rows.flatMap((r, i) => (tipAt >= 0 && i === tipAt + 1 ? ["── rollback mark: features below aren't built ──", r.text] : [r.text]));
    const res = t.value.result;
    const head = `Body ${body} (${t.value.bodyKind}, history ${t.value.history ? "on" : "off"}), ${order.length} feature${order.length === 1 ? "" : "s"}${res?.volume !== undefined ? `: ${r1(res.volume)} mm³${tslotBody(d, body) ? " as drawn (T-slot bars are drawn simplified; niulang_mass has the real ones)" : ""}, ${res.faces} faces` : ""}${res?.status === "failed" ? " (a feature failed: the body is the shape before it)" : ""}.${res?.surfaces?.length ? ` Open surfaces (not knitted into the solid yet): ${res.surfaces.map((x) => `${feats.get(x.feature)?.title ?? x.feature} (${x.feature}, ${x.faces} face${x.faces === 1 ? "" : "s"}, ${r1(x.area)} mm²)`).join(", ")}.` : ""}`;
    return {
      tree: t.value,
      body: b?.value ?? { id: body, kind: "mechanical-body", schemaVersion: 1, is: { body }, title: body, units: "mm", about: [] },
      item: t.item ?? b?.item ?? "",
      step: builtStepOfTree(mechOf(t.file), t.value, b?.step),
      features: rows,
      pending: order.filter((f) => f.proposal).map((f) => f.id),
      text: [`${head}${lastTimings.has(body) ? ` ${lastTimings.get(body)!.text}.` : ""}${buildingText(body, feats)}`, ...lines].join("\n"),
      ...(lastTimings.has(body) ? { timings: lastTimings.get(body)! } : {}),
    };
  }

  /** " Building now: …" while the body builds (batch 33 c4), feature ids in the engine's words given as their titles. */
  function buildingText(body: string, feats: ReadonlyMap<string, Feature>): string {
    const b = buildingNow(body);
    if (!b) return "";
    let text = b.text ?? "starting";
    for (const [id, f] of feats) text = text.split(id).join(f.title);
    return ` Building now (${Math.round((performance.now() - b.since) / 1000)} s so far): ${text}${b.fraction !== undefined ? `, about ${Math.round(b.fraction * 100)} %` : ""}; the tree below is the last build's.`;
  }

  /** Take a dropped ref out of its collection (writeNode only adds or replaces), recorded like a write (Zhinü D0111). */
  function removeRef(file: string, ref: string, by: string) {
    const t0 = Date.now();
    ctx.touch?.(file);
    if (!removeNodes(ctx.root, file, [ref]).length) return;
    const w = ctx.writer(by);
    recordWrite(ctx.root, { at: new Date().toISOString(), by: w.id, ...(w.kind === "agent" ? { model: w.model } : {}), id: ref, path: file, mode: "warn", outcome: "written", codes: ["removed"], ms: Date.now() - t0, retry: false });
  }

  /**
   * Rebuild a body and store what it made (D0034): the STEP at the rollback mark and its sidecar, the refs
   * (people's names, aliases and roles kept; refs whose faces went marked lost, D0030), the tree's result.
   */
  /**
   * Only the newest build counts (Niulang D0113): while a body builds, the next request waits, and every request
   * that comes in meanwhile shares that one next build (a radius typed 1, 1.5, 2 builds 1 and then 2, not 1.5:
   * a build reads the knowledge base when it starts, so it has every change written before). Per body and writer,
   * so a build's writes carry the right person.
   */
  const builds = new Map<string, { running: Promise<BodyAnswer>; next?: Promise<BodyAnswer> }>();
  function rebuild(body: string, by: string, changed: string[]): Promise<BodyAnswer> {
    const key = `${body}\u0000${by}`;
    const mine = <T extends BodyAnswer>(a: T): T => ({ ...a, changed });
    const run = (): Promise<BodyAnswer> => {
      const p = buildNow(body, by, changed);
      const b = { running: p };
      builds.set(key, b);
      void p.catch(() => undefined).then(() => {
        const cur = builds.get(key);
        if (cur === b) builds.delete(key);
      });
      return p;
    };
    const b = builds.get(key);
    if (!b) return run();
    b.next ??= b.running.catch(() => undefined).then(() => {
      b.next = undefined;
      return run();
    });
    return b.next.then(mine);
  }

  /**
   * `derivedOnly` (e18, Niulang 0226: derived output rebuilt on open): only what is derived is written (the STEP, mesh
   * and sidecar in derived/, the tree's result in derived/builds.json); the view's own file (refs, sketches, the
   * tree) is left as it is, so opening a part never changes its source.
   */
  async function buildNow(body: string, by: string, changed: string[], derivedOnly = false, open: BodyContext["open"] = () => ctx.open()): Promise<BodyAnswer> {
    for (let left = 5; left; left--) {
      const turn = buildTurn(`${resolve(ctx.root)}\u0000${body}`);
      try {
        const a = await buildOnce(turn, body, by, changed, derivedOnly, open);
        if (a) return a;
      } finally {
        turn.end();
      }
    }
    throw new Error(`${body} kept being moved while it was built: try again`);
  }

  /** One build. Undefined: what it was built from is somewhere else now, so it has to be built again. */
  async function buildOnce(turn: BuildTurn, body: string, by: string, changed: string[], derivedOnly: boolean, open: BodyContext["open"]): Promise<BodyAnswer | undefined> {
    const t0 = performance.now();
    const stages: Record<string, number> = {};
    let mark = t0;
    const lap = (stage: string) => {
      const now = performance.now();
      stages[stage] = Math.round((stages[stage] ?? 0) + now - mark);
      mark = now;
    };
    const { data: d } = await open();
    const t = treeOf(d, body);
    // The tree's file as this build read it (batch 41 n3): if nothing in this process wrote meanwhile (`generation`) and
    // the file still holds this text, the tree is still `t` after the build, and the knowledge base isn't read again
    // (the build's own STEP changed the tree signature, so it would have been). The file is read after the open and
    // the open checked again (a stat walk), so the text is the one the open read.
    const gen0 = ctx.generation?.();
    const treeText0 = gen0 === undefined ? undefined : readTextOrUndefined(join(ctx.root, t.file));
    const sameOpen = treeText0 !== undefined && (await open()).data === d;
    const e = await ctx.engine();
    const pieces = await piecesFor(d, t.value, by, e);
    const { plan, steps } = stepsOf(ctx.root, d, body, t.value, pieces, await ownFaces(d, t.value, by, e));
    lap("plan");
    const info = await e.call("info", {}, { by });
    const isMesh = t.value.bodyKind === "mesh"; // cut and joined as triangles, its file an OBJ (Niulang 0247)
    // What the engine is doing (batch 33 c4): per feature and per pattern copy, in the job list and in body.get.
    const token = Symbol(body);
    const marks = building.get(body) ?? new Map<symbol, { since: number; text?: string; fraction?: number }>();
    building.set(body, marks);
    marks.set(token, { since: performance.now() });
    const onProgress = (p: { fraction?: number; text?: string }) => { const m = marks.get(token); if (m) marks.set(token, { ...m, ...p }); };
    let made: MeshBuildOutput | undefined;
    const exact = () => e.call("build", { steps }, { by, label: `build ${body}`, onProgress });
    const asMesh = async (): Promise<Awaited<ReturnType<typeof exact>>> => {
      made = await meshOf(d, t, plan, steps, by, e, onProgress);
      return { steps: made.steps, names: made.names, unnamed: made.unnamed };
    };
    const r = await (isMesh ? asMesh() : exact()).finally(() => {
      marks.delete(token);
      if (!marks.size && building.get(body) === marks) building.delete(body);
    });
    lap("engine");
    let stepText: string | Uint8Array | undefined;
    let mesh: Mesh | undefined;
    try {
      if (made) stepText = made.obj;
      if (r.shape) stepText = (await e.call("exportStep", { shape: r.shape }, { by, label: `STEP of ${body}` })).step;
      lap("step");
      // The 3D view's mesh from the engine (Niulang D0113), meshed as the view's STEP reader did (occt-import-js
      // 0.0.23 importer-utils.cpp `TriangulateShape`: linear deflection 0.001 × the bounding box's average side,
      // angular 0.5), so the view doesn't read the STEP again. A failure only costs the view its shortcut.
      if (r.shape && r.props) {
        const [lo, hi] = r.props.bbox;
        const avg = (hi[0] - lo[0] + hi[1] - lo[1] + hi[2] - lo[2]) / 3;
        mesh = await e.call("tessellate", { shape: r.shape, linearDeflection: avg * 0.001 > 1e-7 ? avg * 0.001 : 1, angularDeflection: 0.5, normals: true }, { by, label: `mesh of ${body}` }).catch(() => undefined);
      }
      lap("mesh");
    } finally {
      if (r.shape) await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
    }
    const mech = mechOf(t.file);
    const stepPath = builtStepOfTree(mech, t.value, d.bodies.get(body)?.step);
    // Another build of this body may have started later and be done sooner (people take turns, Niulang 0253): that one has
    // what this one was made for too, so it stays, and this one's older shape isn't put over it.
    const over = await turn.store(!derivedOnly);
    if (over) return over === "again" ? undefined : { ...view((await open()).data, body), refChanges: [], changed };
    // The knowledge base as it is now: someone may have renamed a face, or moved or deleted the cell, while this one built.
    const dNow = (await open()).data, moved = dNow.trees.get(body);
    if (!moved) throw new NotFound(`${body} was deleted while it was being built`);
    if (moved.file !== t.file || builtStepOfTree(mechOf(moved.file), moved.value, dNow.bodies.get(body)?.step) !== stepPath) return undefined;
    let hash: string | undefined;
    if (stepText) {
      mkdirSync(join(ctx.root, dirOf(stepPath)), { recursive: true });
      const bytes = typeof stepText === "string" ? new TextEncoder().encode(stepText) : stepText;
      ctx.touch?.(stepPath);
      if (isMesh) keepMeshRecord(stepPath);
      writeWhole(join(ctx.root, stepPath), bytes);
      hash = made?.hash ?? hashBytes(bytes);
      const meshPath = join(ctx.root, `${stepPath}${MESH_FILE_SUFFIX}`);
      ctx.touch?.(`${stepPath}${MESH_FILE_SUFFIX}`); // derived too: a refused write takes it back with the STEP (batch 34 k1)
      if (mesh) writeFileSync(meshPath, encodeMesh(mesh, hash));
      else {
        rmSync(meshPath, { force: true }); // an old mesh would show an old shape
        meshNow(stepPath); // the engine's didn't come: the mesh thread's, from the STEP (batch 41 m1)
      }
    }
    lap("step");

    // Sketches on body edges (D0095) that the build projected again: stored as built, so they draw where they are.
    for (const x of derivedOnly ? [] : r.sketches ?? []) {
      const f = plan.find((p) => p.feature.id === x.feature)?.feature;
      const id = f && "sketch" in f ? f.sketch : undefined;
      const stored = id ? dNow.sketches.get(id) : undefined;
      if (!stored || (dNow !== d && JSON.stringify(stored.value) !== JSON.stringify(d.sketches.get(id!)?.value))) continue; // changed meanwhile: that change's own build follows
      const next = { ...stored.value, elements: x.sketch.elements, external: x.sketch.external };
      if (JSON.stringify([next.elements, next.external]) !== JSON.stringify([stored.value.elements, stored.value.external])) await write(stored.file, { ...next, provenance: undefined } as unknown as Record<string, unknown>, by);
    }

    // Refs (D0032): one per name the build gave; each feature's earlier refs with no face now are lost.
    // Collected and written at once with the sidecar and the tree's result (Niulang D0113).
    ctx.ensureCollection(viewFileIn(ctx.root, mech, "refs.json"));
    const writes: { path: string; node: Record<string, unknown> }[] = [];
    const order = plan.map((p) => p.feature);
    const titles = new Map(order.map((f) => [f.id, f.title] as const));
    const named = new Set(r.names.map((n) => n.ref));
    const refChanges: RefChange[] = [];
    for (const n of r.names) {
      const prev = dNow.refs.get(n.ref)?.value;
      const next = {
        id: n.ref, kind: "named-ref", is: { ref: n.ref },
        name: prev?.name ?? defaultRefName(dNow, titles.get(n.feature) ?? n.feature, n.feature, n.ref, titles),
        aliases: prev?.aliases ?? [], body, role: prev?.role ?? "other", geometry: n.geometry, faces: n.faces,
        // Links people or other features made (an interface, a hole) stay; body and feature are this build's.
        about: [...(((prev ? node(prev).about : undefined) ?? []) as { subject?: string }[]).filter((a) => !a.subject?.startsWith("body:") && !a.subject?.startsWith("feature:")), { subject: `body:${body}` }, { subject: `feature:${n.feature}` }],
      };
      const was = prev ? (prev.lost ? 0 : prev.faces.length) : undefined;
      if (prev?.lost) refChanges.push({ ref: n.ref, change: "found", faces: n.faces.length, text: `${next.name} has a face again` });
      if (n.faces.length > 1 && (was === undefined || was <= 1)) refChanges.push({ ref: n.ref, change: "split", faces: n.faces.length, text: `${next.name} is now ${n.faces.length} faces (split by a later feature); it stands for all of them` });
      if (n.sharedWith?.length) refChanges.push({ ref: n.ref, change: "merged", faces: n.faces.length, with: n.sharedWith, text: `${next.name} shares a face with ${n.sharedWith.join(", ")}` });
      const same = prev && !prev.lost && JSON.stringify([prev.faces, prev.geometry, prev.name, node(prev).about]) === JSON.stringify([NamedRef.parse({ ...next, provenance: { by } }).faces, next.geometry, next.name, next.about]);
      if (!same) writes.push({ path: dNow.refs.get(n.ref)?.file ?? viewFileIn(ctx.root, mech, "refs.json"), node: next });
    }
    // Refs a direct edit took away (D0049) belong to the feature that made them (the import, for a STEP's refs).
    for (const m of r.removed ?? []) {
      const x = dNow.refs.get(m.ref);
      if (!x || named.has(m.ref)) continue;
      const about = [...((node(x.value).about ?? []) as { subject?: string }[]).filter((a) => !a.subject?.startsWith("feature:")), { subject: `feature:${m.owner}` }];
      if (!x.value.lost || JSON.stringify(node(x.value).about) !== JSON.stringify(about)) {
        refChanges.push({ ref: m.ref, change: "lost", faces: 0, text: `${x.value.name} was removed by ${titles.get(m.feature) ?? m.feature}; kept, marked lost (it comes back if that edit is rolled back, suppressed or deleted)` });
        writes.push({ path: x.file, node: { ...node(x.value), lost: true, about } });
      }
      named.add(m.ref);
    }
    const owners = ownersOf(d, body, order.map((f) => f.id));
    // A face a person named on a mesh has no feature until the next build: gone in that one, it is lost too (Niulang 0247).
    if (isMesh) for (const x of d.refs.values()) if (x.value.body === body && x.value.faces.length && !owners.has(x.value.id)) owners.set(x.value.id, order[0]!.id);
    let linked: ((ref: string, name: string, owner: string) => boolean) | undefined;
    const feats = new Map(order.map((x) => [x.id, x] as const));
    for (const [ref, f] of owners) {
      if (named.has(ref)) continue;
      const x = dNow.refs.get(ref);
      if (!x) continue;
      // Made and lost inside an agent's unkept proposal, unused and never renamed: dropped, not lost (Niulang D0108).
      const owner = feats.get(f);
      if (owner?.proposal?.action === "add" && !x.value.aliases.length && x.value.name === defaultRefName(dNow, owner.title, f, ref, titles)
        && !(linked ??= linksToRefs(dNow, ctx.root))(ref, x.value.name, f)) {
        refChanges.push({ ref, change: "dropped", faces: 0, text: `${x.value.name}: made and lost within the unkept ${owner.title} proposal, unused; dropped` });
        if (!derivedOnly) removeRef(x.file, ref, by);
        continue;
      }
      if (x.value.lost) continue;
      const why = r.steps.find((s) => s.feature === f);
      refChanges.push({ ref, change: "lost", faces: 0, text: `${x.value.name} has no face now${why && why.status !== "ok" ? ` (${titles.get(f) ?? f} is ${why.status})` : ""}; kept and marked lost` });
      writes.push({ path: x.file, node: { ...node(x.value), lost: true } });
    }

    const started = made ? dNow.features.get(order[0]!.id) : undefined;
    if (started?.value.feature === "imported" && !started.value.deleted && Object.entries(made!.pins).some(([k, v]) => JSON.stringify((started.value as { names?: Record<string, unknown> }).names?.[k]) !== JSON.stringify(v))) writes.push({ path: started.file, node: { ...node(started.value), names: { ...started.value.names, ...made!.pins } } });
    lap("refs");
    // The body sidecar and the tree's result.
    const prevBody = dNow.bodies.get(body)?.value;
    if (stepText) {
      const it = t.item ? d.items.get(t.item) : undefined;
      const first = order[0];
      writes.push({ path: `${stepPath}.json`, node: { id: body, kind: "mechanical-body", schemaVersion: isMesh ? BODY_MESH_VERSION : 1, is: { body }, ...(isMesh ? { mesh: { format: "obj", unit: "mm" } } : {}), title: prevBody?.title ?? t.value.bodyTitle ?? `${it?.value.title ?? t.item ?? body}${first ? ` (${first.title})` : ""}`, units: "mm", stepHash: hash, about: prevBody?.about?.length ? prevBody.about : t.value.bodyAbout?.length ? t.value.bodyAbout : [{ subject: `feature:${first?.id ?? body}` }] } });
    }
    const failed = r.steps.find((s) => s.status === "failed" || s.status === "not-built");
    // The engine's words with the faces by name (Niulang 0240): as the tree, the failure window and agents say them.
    const sayRef = (ref: string): string | undefined => {
      const known = d.refs.get(ref)?.value.name;
      if (known) return known;
      const f = [...titles.keys()].filter((id) => ref.startsWith(`ref-${id}-`)).sort((a, b) => b.length - a.length)[0];
      return f ? defaultRefName(d, titles.get(f)!, f, ref, titles) : undefined;
    };
    const result = {
      status: !r.shape && !made ? "empty" : failed ? "failed" : "ok",
      ...(r.props ? { volume: r.props.volume, area: r.props.area, faces: r.props.faces, edges: r.props.edges, vertices: r.props.vertices, bbox: r.props.bbox } : made ? made.props : {}),
      engine: `${isMesh ? "manifold-3d 3.5.5, on shapes from " : ""}${info.engine}: ${info.build}, OCCT ${info.occt ?? "?"}`,
      steps: r.steps.map((s) => (s.status === "waiting" && failed ? { ...s, error: `not built: waits for ${titles.get(failed.feature) ?? failed.feature}, which ${failed.status === "failed" ? "failed" : "can't be built yet"}` } : s.error ? { ...s, error: refWords(s.error, sayRef) } : s)),
      refChanges, unnamed: r.unnamed, ...(r.failedEdges ? { failedEdges: r.failedEdges } : {}), ...(r.surfaces?.length ? { surfaces: r.surfaces } : {}),
    };
    // The tree as it is now: a command may have changed it (an order, a mark) while this one built (D0113).
    const unchanged = sameOpen && ctx.generation?.() === gen0 && readTextOrUndefined(join(ctx.root, t.file)) === treeText0;
    const tNow = unchanged ? t : ((await open()).data.trees.get(body) ?? t);
    const toWrite = derivedOnly ? writes.filter((w) => /(^|\/)derived\//.test(w.path)) : [...writes, { path: tNow.file, node: { ...node(tNow.value), result } }];
    if (derivedOnly) storeBuildResult(ctx.root, tNow.file, body, result);
    if (ctx.writeMany) await ctx.writeMany(toWrite, by);
    else for (const w of toWrite) await write(w.path, w.node, by);
    turn.stored(); // before the bodies made from this one, which may wait for builds of their own
    lap("write");
    const after = (await open()).data;
    lap("view");
    const total = Math.round(performance.now() - t0);
    const titleOf = (id: string) => titles.get(id) ?? id;
    lastTimings.set(body, { total, stages, ...(r.timings ? { engine: r.timings } : {}), text: timingText(total, r.timings?.features ?? [], titleOf) });
    // Bodies built from this one (a boolean's other body, a split's other side, Niulang D0155) follow it when its shape changed.
    const followed = !derivedOnly && hash && hash !== (prevBody as { stepHash?: string } | undefined)?.stepHash ? await rebuildUsers(after, body, by) : false;
    return { ...view(followed ? (await open()).data : after, body), refChanges, changed };
  }

  /**
   * Build an item's bodies in the engine and keep nothing but the engine's own cache (batch 41 n3): the page has the
   * item open, so its first edit finds every feature before the edited one already built (the engine's prefix cache,
   * NIULANG_ENGINE_CACHE) instead of building the whole tree cold (3–4 s for the floss pick, measured). Nothing is
   * written; a body building now, or one that fails, is left out (its own build says why). Split bodies' other sides
   * aren't made here, so their tree is warmed up to the split. Returns how many bodies were built.
   */
  async function warmItem(item: string): Promise<number> {
    const d = ctx.openData ? await ctx.openData() : (await ctx.open()).data;
    const e = await ctx.engine();
    let n = 0;
    for (const t of d.trees.values()) {
      if (t.item !== item || !t.value.features.length || t.value.bodyKind === "mesh" || building.has(t.value.body)) continue;
      try {
        const { steps } = stepsOf(ctx.root, d, t.value.body, t.value);
        const r = await e.call("build", { steps }, { label: `engine: warm-up, ${t.value.body}` });
        if (r.shape) await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
        n++;
      } catch {
        /* the person's own build reports it */
      }
    }
    return n;
  }

  /** Whether a body is a mesh: one brought in, or one with a history on it (Niulang 0247). */
  const meshBody = (d: NiulangData, body: string): boolean => !!d.bodies.get(body)?.value.mesh || d.trees.get(body)?.value.bodyKind === "mesh";

  /** A mesh that can be cut or joined: closed. Said before anything is written. */
  async function closedMesh(d: NiulangData, body: string, mendedBy?: Record<string, unknown>): Promise<void> {
    const b = d.bodies.get(body);
    if (!b?.value.mesh || !existsSync(join(ctx.root, b.step))) return;
    const { about } = await readStep(join(ctx.root, b.step));
    // A mend or fewer triangles, this one or one its history has (and that failed), is what puts these two right (Niulang 0249).
    const acts = [mendedBy, ...(d.trees.get(body)?.value.features ?? []).map((id) => d.features.get(id)?.value).filter((f) => f && !f.deleted && !f.suppressed)].map((f) => (f?.feature === "direct" ? f.op : undefined));
    if (!about?.closed && !acts.includes("mend-body")) throw new Error(`${b.value.title} is a mesh that isn't closed (${openWords(about)}), so it has no inside to cut into or add to. Mend it first (right-click it, Mend mesh), or in the program it came from`);
    if (about && about.triangles > MESH_EDIT_TRIANGLES && !acts.includes("thin-body") && acts[0] !== "mend-body") throw new Error(`${b.value.title} has ${about.triangles} triangles; the most that can be worked on is ${MESH_EDIT_TRIANGLES}. Make them fewer first (right-click it, Fewer triangles), or in the program it came from`);
  }

  /** The file a mesh's history starts from: there, and the very one that came in. Else in words, before anything is written (Niulang 0247). */
  function originalOf(d: NiulangData, body: string): string | undefined {
    const t = d.trees.get(body)?.value;
    const first = t?.bodyKind === "mesh" ? t.features.map((id) => d.features.get(id)?.value).find((f) => f && !f.deleted) : undefined;
    if (first?.feature !== "imported") return undefined;
    const at = importedStepAt(ctx.root, first.step, first.stepHash);
    if (!at) throw new NotFound(`${first.title} (${first.id}) imports ${first.step}, which isn't there any more`);
    if (first.stepHash && hashBytes(readFileSync(join(ctx.root, at))) !== first.stepHash) throw new Error(`${at} isn't the file that was imported: it has changed since, so what was cut into it may no longer fit. Put the old file back, or import the new one as a part of its own`);
    return at;
  }

  /** A feature on a mesh, checked before anything is written (Niulang 0247). */
  async function meshFeature(d: NiulangData, body: string, f: Record<string, unknown>): Promise<void> {
    const sketch = typeof f.sketch === "string" ? d.sketches.get(f.sketch)?.value : undefined;
    const why = meshRefusal(f, sketch);
    if (why) throw new Error(why);
    originalOf(d, body);
    await closedMesh(d, body, f);
    if (f.feature !== "boolean") return;
    for (const x of (f.bodies as string[] | undefined) ?? []) {
      if (x === body) throw new Error(`a body can't ${String(f.operation)} itself`);
      if (!d.bodies.has(x)) throw new NotFound(`no body "${x}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
      await closedMesh(d, x);
    }
  }

  /** A mesh body's build (mesh-build.ts) with what it needs from the knowledge base. */
  async function meshOf(d: NiulangData, t: Pick<ReturnType<typeof treeOf>, "value">, plan: ReturnType<typeof stepsOf>["plan"], steps: BuildStep[], by: string, e: Engine, onProgress: (p: { fraction?: number; text?: string }) => void, only?: Pick<MeshBuildInput, "ask" | "refs">): Promise<MeshBuildOutput> {
    const body = t.value.body, first = plan[0]?.feature;
    const at = originalOf(d, body);
    let before: MeshBuildInput["before"], copied: MeshBuildInput["copied"];
    if (first?.feature === "split" && first.of) {
      // The other side of another mesh's split (Niulang 0249): that mesh built up to it, and the split's plane as it is there.
      const src = d.trees.get(first.of.body)?.value, cut = d.features.get(first.of.feature)?.value, k = src?.features.indexOf(first.of.feature) ?? -1;
      if (!src || k < 1 || cut?.feature !== "split") throw new Error(`${first.title}: ${first.of.body} has nothing before its split to take the other side of`);
      const { tip: _tip, ...rest } = src, upTo = { ...rest, tip: src.features[k - 1]! } as BodyTree, s = stepsOf(ctx.root, d, src.body, upTo);
      const r = await meshOf(d, { value: upTo }, s.plan, s.steps, by, e, () => undefined, { ...(cut.face ? { ask: refNamed(d, cut.face, [src.body])?.id ?? cut.face } : {}), refs: [] });
      const bad = r.steps.find((x) => x.status === "failed" || x.status === "waiting");
      if (bad) throw new Error(`${first.title}: ${src.body} isn't whole before its split (${bad.error ?? bad.status})`);
      const p = r.asked ?? splitPlane(d, cut), l = Math.hypot(...p.normal);
      before = { obj: r.obj, plane: r.asked && cut.offset ? { ...p, origin: p.origin.map((x, i) => x + (cut.offset * p.normal[i]!) / l) as [number, number, number] } : p };
    } else if (first?.feature === "boolean") {
      const of = first.bodies[0];
      copied = [...d.refs.values()].filter((r) => r.value.body === of && !r.value.lost && r.value.faces.length).map((r) => ({ ref: `ref-${first.id}-${r.value.id.replace(/^ref-/, "")}`, faces: r.value.faces }));
    } else if (!at) throw new Error(`${body} is a mesh, but its history doesn't start with the file it came as`);
    const owners = ownersOf(d, body, plan.map((p) => p.feature.id));
    const last = d.bodies.get(body);
    return buildMeshInThread(e, {
      by, plan, steps, ...(at ? { original: join(ctx.root, at) } : {}), before, copied, onProgress,
      others: Object.fromEntries(plan.flatMap(({ feature: f }) => (f.feature === "boolean" ? f.bodies : [])).flatMap((id) => { const b = d.bodies.get(id); return b ? [[id, { file: join(ctx.root, b.step), mesh: !!b.value.mesh, title: b.value.title }] as const] : []; })),
      refs: [...d.refs.values()].filter((r) => r.value.body === body).map((r) => ({ ref: r.value, owner: owners.get(r.value.id) })),
      ...(only?.ask ? { ask: only.ask } : {}),
      ...(last && /\/derived\/[^/]+\.obj$/.test(last.step) ? { previous: join(ctx.root, last.step) } : {}),
    });
  }

  /** The record beside a built mesh says how it is read; it must say so before anything reads the new file. */
  function keepMeshRecord(stepPath: string): void {
    const abs = join(ctx.root, `${stepPath}.json`), text = readTextOrUndefined(abs);
    if (text === undefined) return; // read as mm without one
    const rec = JSON.parse(text) as { mesh?: { format?: string; unit?: string } };
    if (rec.mesh?.format === "obj" && rec.mesh.unit === "mm") return;
    ctx.touch?.(`${stepPath}.json`);
    writeFileSync(abs, `${JSON.stringify({ ...rec, mesh: { format: "obj", unit: "mm" } }, null, 2)}\n`);
  }

  /** Bodies being rebuilt because one they use changed: a chain stops at a body already in it (two bodies using each other). */
  const cascading = new Set<string>();
  async function rebuildUsers(d: NiulangData, body: string, by: string): Promise<boolean> {
    const deps = bodiesUsing(d, body).filter((b) => !cascading.has(b));
    if (!deps.length) return false;
    const top = !cascading.size;
    cascading.add(body);
    try {
      for (const dep of deps) {
        cascading.add(dep);
        await rebuild(dep, by, []).catch(() => undefined); // its own tree says what failed
      }
    } finally {
      if (top) cascading.clear();
    }
    return true;
  }

  /**
   * The face each clip stands on and each catch is cut in, as it is just before that feature (Niulang 0252): the refs in
   * the knowledge base are the last build's, so a wall just made higher would leave the clip where it was. Earlier
   * builds are kept by the engine, so this costs little.
   */
  async function ownFaces(d: NiulangData, tree: BodyTree, by: string, e: Engine): Promise<Map<string, RefGeometry | undefined>> {
    const out = new Map<string, RefGeometry | undefined>();
    const live = tree.features.filter((id) => !d.features.get(id)?.value.deleted);
    const end = tree.tip ? live.indexOf(tree.tip) + 1 : live.length;
    for (const [k, id] of live.slice(0, end || live.length).entries()) {
      const f = d.features.get(id)!.value;
      if ((f.feature !== "snap-clip" && f.feature !== "snap-catch") || f.suppressed) continue;
      out.set(id, undefined);
      if (!k) continue;
      const upTo = { ...tree, tip: live[k - 1]! } as BodyTree;
      const { steps } = stepsOf(ctx.root, d, tree.body, upTo, await piecesFor(d, upTo, by, e), out);
      const r = await e.call("build", { steps }, { by, label: `${tree.body} before ${f.title}` });
      if (r.shape) await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
      out.set(id, r.names.find((n) => n.ref === (f.feature === "snap-clip" ? f.face : f.wall))?.geometry as RefGeometry | undefined);
    }
    return out;
  }

  /**
   * The other side of another body's split (Niulang D0155): that body's shape just before its split, built by the
   * engine (its cache of earlier builds makes this cheap) and handed over as STEP text, per split feature here.
   */
  async function piecesFor(d: NiulangData, tree: BodyTree, by: string, e: Engine): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (tree.bodyKind === "mesh") return out; // meshOf makes it (Niulang 0249)
    for (const id of tree.features) {
      const f = d.features.get(id)?.value;
      if (!f || f.deleted || f.feature !== "split" || !f.of || f.suppressed) continue;
      const src = d.trees.get(f.of.body);
      const k = src ? src.value.features.indexOf(f.of.feature) : -1;
      if (!src || k < 1) continue; // stepsOf says why
      const { tip: _tip, ...rest } = src.value;
      const upTo = { ...rest, tip: src.value.features[k - 1]! } as BodyTree;
      const { steps } = stepsOf(ctx.root, d, f.of.body, upTo, undefined, await ownFaces(d, upTo, by, e));
      const r = await e.call("build", { steps }, { by, label: `${f.of.body} before ${f.of.feature}` });
      if (!r.shape) continue;
      try {
        out.set(f.id, (await e.call("exportStep", { shape: r.shape }, { by, label: `the other side for ${f.id}` })).step);
      } finally {
        await e.call("release", { shapes: [r.shape] }).catch(() => undefined);
      }
    }
    return out;
  }

  /**
   * Write a feature node (v3) for the caller; an agent's change becomes (or stays) a proposal (D0033). A reason
   * given with the change is added to the feature's reasons, after the ones it had (Niulang D0098: history, never
   * replaced); the proposal keeps the latest too, for its dashed row.
   */
  async function putFeature(file: string, f: Record<string, unknown>, by: string, action: "add" | "edit" | "delete", old: Feature | undefined, o: { reason?: string; inferred?: string[] } = {}) {
    let out: Record<string, unknown> = { ...f, schemaVersion: FEATURE_SCHEMA_VERSION };
    const reason = o.reason?.trim();
    if (reason) out.reasons = [...((f.reasons as unknown[] | undefined) ?? old?.reasons ?? []), { text: reason, by, at: now(), action, ...(proposes(by) ? { proposed: true } : {}) }];
    if (proposes(by)) {
      const prior = old?.proposal;
      // A waiting tolerance's `before` is only good for its tolerance (a person may have changed the rest since, Niulang 0246).
      const before = old && prior?.fields ? (({ provenance: _v, ...rest }) => rest)(dropTolerances(old)) : prior?.before ?? (old && prior?.action !== "add" ? (() => { const { proposal: _p, provenance: _v, ...rest } = node(old); return rest; })() : undefined);
      out = { ...out, proposal: { action: prior?.action === "add" ? "add" : action, by, at: now(), ...(o.reason ? { reason: o.reason } : prior?.reason ? { reason: prior.reason } : {}), inferred: o.inferred ?? prior?.inferred ?? [], ...(before ? { before } : {}) } };
    }
    Feature.parse({ ...out, provenance: { by } }); // readable errors before anything is written
    await write(file, out, by);
  }


  /** A feature takes its own part's sketches: one of another part would change it whenever that part is changed. */
  function ownSketch(d: NiulangData, item: string, id: string): void {
    const of = d.sketches.get(id)?.item;
    if (item && of && of !== item) throw new Error(`"${d.sketches.get(id)!.value.title ?? id}" is a sketch of ${d.items.get(of)?.value.title ?? of}, not of ${d.items.get(item)?.value.title ?? item}: a feature takes a sketch of its own part`);
  }

  /** The same sketch, whoever wrote it: numbers to a thousandth of a micron (it may have been solved once more since). */
  function sameSketch(a: unknown, b: unknown): boolean {
    if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-6;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => k === "provenance" || sameSketch(x[k], y[k]));
  }

  /** A sketch for a feature: an existing id, or a draft written to sketches.json (keeping `keepId` when redoing). */
  async function sketchFor(d: NiulangData, item: string, mech: string, raw: unknown, by: string, keepId?: string, open: boolean | "section" = false): Promise<string> {
    if (typeof raw === "string") {
      if (!d.sketches.has(raw)) throw new NotFound(`no sketch "${raw}" (sketches: ${[...d.sketches.keys()].join(", ") || "none"})`);
      ownSketch(d, item, raw);
      return raw;
    }
    const named = (raw as { id?: unknown }).id, there = typeof named === "string" ? d.sketches.get(named)?.value : undefined;
    if (there) {
      // A copy of a saved sketch is never written back: it may be older than what is saved (batch 50 item 3).
      ownSketch(d, item, there.id);
      const copy = parseSketch(raw);
      if (![there, solvedSketch(d, there, there.id)].some((s) => sameSketch(copy, s) || sameSketch(solvedSketch(d, copy, "the sketch"), s))) throw new Error(`"${there.title}" isn't this copy of it any more: it was changed since, or the copy changes it. Nothing was made. Use the saved sketch by its id (${there.id}) and change it there`);
      return there.id;
    }
    const sk = solvedSketch(d, parseSketch({ id: keepId ?? `sketch-${slug(item)}-${d.sketches.size + 1}`, ...(raw as object) }), "the sketch");
    for (const x of sk.external ?? []) if (x.source.kind === "edge") ownPicks(d, item, undefined, { edges: [x.source.edge] });
    if (open === "section" ? !sketchPoint(sk) : !open) profileOf(sk); // readable errors before anything is written (D0028); a sweep's path is open (D0147)
    ctx.ensureCollection(viewFileIn(ctx.root, mech, "sketches.json"));
    await write(viewFileIn(ctx.root, mech, "sketches.json"), { ...sk, provenance: undefined } as unknown as Record<string, unknown>, by);
    return sk.id;
  }

  /** A frame's sketches, by id or inline (Niulang 0254), laid out before anything is written: lines it can't follow are refused in words. */
  async function frameSketches(d: NiulangData, item: string, mech: string, raw: unknown, by: string, f: FrameFeature): Promise<string[]> {
    if (!Array.isArray(raw) || !raw.length) throw new Error("a frame needs sketches: one or more, by id or inline, of straight lines");
    let n = d.sketches.size;
    const ids = raw.map((x: unknown) => { if (typeof x === "string") return x; let k: string; do k = `sketch-${slug(item)}-${++n}`; while (d.sketches.has(k)); return k; });
    if (new Set(ids).size < ids.length) throw new Error("a frame takes each sketch once");
    const solved = raw.map((x: unknown, i) => {
      if (typeof x !== "string") return solvedSketch(d, parseSketch({ id: ids[i]!, ...(x as object) }), "the sketch");
      const s = d.sketches.get(x)?.value;
      if (!s) throw new NotFound(`no sketch "${x}" (sketches: ${[...d.sketches.keys()].join(", ") || "none"})`);
      ownSketch(d, item, x);
      return solvedSketch(d, s, x);
    });
    const now = withExprs(d, f, item) as FrameFeature;
    layoutFrame({ section: now.profile.section, corner: now.corner, turn: now.turn ?? 0, swap: now.swap ?? false }, solved);
    for (const [i, x] of raw.entries()) if (typeof x !== "string") await sketchFor(d, item, mech, x, by, ids[i], true);
    return ids;
  }

  /** A ref by id, or by name (or alias) on a body; NotFound with the body's refs in words. */
  function refOf(d: NiulangData, x: string, body?: string) {
    const r = refNamed(d, x, body ? [body] : undefined);
    if (!r) throw new NotFound(`no ref "${x}"${body ? ` on ${body} (its refs: ${[...d.refs.values()].filter((y) => y.value.body === body).map((y) => y.value.name).join(", ") || "none"})` : ""}`);
    return r;
  }

  /**
   * Start a tree on a body that came as a STEP (D0049): copy the original next to it (`<name>.imported.step`),
   * snapshot its refs' fingerprints, and make "Imported STEP" its first feature. Written as a plain change, not a
   * proposal, even for an agent: it doesn't change the shape (the person keeps or drops the edit that needed it).
   */
  async function importBody(body: string, by: string, first?: Record<string, unknown>): Promise<BodyAnswer> {
    const { data: d } = await ctx.open();
    if (d.trees.has(body)) return { ...view(d, body), refChanges: [], changed: [] };
    const b = d.bodies.get(body);
    if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
    if (b.value.mesh) await closedMesh(d, body, first);
    if (!b.item) throw new Error(`${body} isn't in an item's folder, so its features would have nowhere to go`);
    const src = join(ctx.root, b.step);
    if (!existsSync(src)) throw new NotFound(`${body}'s STEP ${b.step} isn't there`);
    // The original is source, read-only: the cell's 3D view's imported/ (Qixi Q0008, M5); an earlier import's original
    // (beside the STEP, before v6) stays the original.
    const mesh = b.value.mesh;
    const ext = mesh ? mesh.format : "step", bare = b.step.replace(/\.(step|stp|stl|obj|3mf)$/i, "");
    const name = `${bare.split("/").pop()}.imported.${ext}`;
    const built = mesh ? `${bare.split("/").pop()}.obj` : b.step.split("/").pop()!; // what is made of a mesh is an OBJ in mm (Niulang 0247)
    const itemDir = d.items.get(b.item)?.dir;
    const beside = `${bare}.imported.${ext}`;
    // A STEP already in imported/ (kbSchemaVersion 7, e18) is the original itself: no copy. Its sidecar (the body node)
    // moves to derived/, so the body built from the tree is written there and the STEP brought in stays as it came.
    const inImported = /(^|\/)imported\/[^/]+$/.test(b.step);
    const copy = inImported ? b.step : itemDir !== undefined && !existsSync(join(ctx.root, beside)) ? `${cell3dDir(itemDir)}/imported/${name}` : beside;
    if (inImported) {
      const to = `${viewDirOf(dirOf(b.step))}/${DERIVED_DIR}/${built}.json`;
      if (!existsSync(join(ctx.root, to))) {
        ctx.touch?.(b.file);
        ctx.touch?.(to);
        mkdirSync(join(ctx.root, to, ".."), { recursive: true });
        renameSync(join(ctx.root, b.file), join(ctx.root, to));
      }
    }
    if (!existsSync(join(ctx.root, copy))) {
      ctx.touch?.(copy);
      mkdirSync(join(ctx.root, copy, ".."), { recursive: true });
      copyFileSync(src, join(ctx.root, copy));
      meshNow(copy);
    }
    const hash = hashBytes(new Uint8Array(readFileSync(join(ctx.root, copy))));
    const names = Object.fromEntries([...d.refs.values()].filter((r) => r.value.body === body && !r.value.lost).map((r) => [r.value.id, r.value.faces] as const));
    // The tree goes in the cell's 3D view (a board's STEP is in its layout view's derived/: not there).
    const cellDir = d.items.get(b.item)?.dir;
    const mech = cellDir !== undefined ? cell3dDir(cellDir) : mechOf(b.file);
    ctx.ensureCollection(viewFileIn(ctx.root, mech, "features.json"));
    const n = [...d.features.values()].filter((f) => f.item === b.item && f.value.feature === "imported").length + 1;
    const id = `${slug(b.item)}-imported-${n}`;
    const f = { id, kind: "feature", schemaVersion: FEATURE_SCHEMA_VERSION, feature: "imported", title: mesh ? `Imported ${mesh.format.toUpperCase()}` : "Imported STEP", ...(mesh ? { mesh } : {}), typeName: nextTypeName("imported", [...d.features.values()].filter((x) => x.value.body === body).map((x) => x.value)), body, step: copy, stepHash: hash, names, about: [{ subject: `cell:${b.item}` }, { subject: `body:${body}` }] };
    Feature.parse({ ...f, provenance: { by } });
    await write(viewFileIn(ctx.root, mech, "features.json"), f, by);
    // A body brought in keeps its title and links on its tree (tracked), and where it is built: its sidecar moves to
    // derived/ with the built body (review of e18: a clone without derived/ keeps them).
    const tree = { id: bodyTreeId(body), kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body, bodyKind: mesh ? "mesh" : "brep", history: true, features: [id], about: [{ subject: `body:${body}` }, { subject: `cell:${b.item}` }],
      ...(inImported ? { bodyTitle: b.value.title, ...(b.value.about?.length ? { bodyAbout: b.value.about } : {}), built } : {}) };
    await write(viewFileIn(ctx.root, mech, "features.json"), tree, by);
    return rebuild(body, by, [id]);
  }

  /** The last few worked out, so keeping one that was just looked at doesn't make it again (Niulang 0248). */
  const exacts = new Map<string, ExactResult>();
  const KEPT_NAME = "Kept as triangles";

  /** An exact body beside a mesh body (Niulang 0248; mesh-exact.ts does the work and the checking). */
  const exact: H<"body.exact"> = async ({ body, within, try: only, title, reason, by }) => {
    if (within !== undefined && !(typeof within === "number" && Number.isFinite(within) && within > 0)) throw new Error("within is a distance over 0, in mm");
    const { data: d } = await ctx.open();
    const b = d.bodies.get(body);
    if (!b) throw new NotFound(`no body "${body}" (bodies: ${[...d.bodies.keys()].join(", ") || "none"})`);
    if (!b.value.mesh) throw new Error(`${b.value.title} is exact already: only a mesh (an imported STL, OBJ or 3MF) is made exact`);
    if (!b.item) throw new Error(`${body} isn't in an item's folder, so the exact body would have nowhere to go`);
    const abs = join(ctx.root, b.step);
    if (!existsSync(abs)) throw new NotFound(`${b.value.title}'s file ${b.step} isn't there`);
    const hash = hashBytes(new Uint8Array(readFileSync(abs))), key = `${hash} ${b.value.mesh.unit ?? ""} ${within ?? ""}`;
    let r = exacts.get(key);
    try {
      r ??= await makeExact(await readStep(abs), await ctx.engine(), { by, ...(within !== undefined ? { within } : {}) });
    } catch (e) {
      if (!(e instanceof CantMakeExact)) throw e;
      const text = `${b.value.title} can't be made exact: ${e.message}. Nothing was made.`;
      if (only) return { ok: false, text, ...(e.areas ? { areas: e.areas } : {}) };
      throw new Error(text);
    }
    exacts.delete(key);
    exacts.set(key, r);
    if (exacts.size > 3) exacts.delete(exacts.keys().next().value!);
    const kept = r.kept && (({ faces: _f, ...k }) => k)(r.kept);
    const said = `${exactFaces(r.faces)}.${keptWords(r.kept)} ${exactWords(r)} Sizes are as measured on the mesh, not rounded.`;
    const about = { max: r.max, usual: r.usual, within: r.within, at: r.at, faces: r.faces, volume: r.volume, meshVolume: r.meshVolume, ...(r.kept ? { kept: kept!, areas: { faces: r.kept.faces, count: r.kept.areas, share: r.kept.share } } : {}), ...(r.careful ? { careful: r.careful } : {}) };
    if (only) return { ok: true, text: said, ...about, mesh: r.mesh, ...(r.keptFaces ? { keptFaces: r.keptFaces } : {}) };
    const item = b.item, dir = d.items.get(item)?.dir;
    if (dir === undefined) throw new NotFound(`no item "${item}"`);
    // Someone may have changed the mesh, or made this, while it was worked out.
    const { data: now1 } = await ctx.open();
    if (hashBytes(new Uint8Array(readFileSync(abs))) !== hash) throw new Error(`${b.value.title} was changed meanwhile: try again`);
    const mech = cell3dDir(dir);
    const taken = (x: string) => now1.bodies.has(x) || now1.trees.has(x);
    let id = `${body}-exact`;
    for (let k = 2; taken(id); k++) id = `${body}-exact-${k}`;
    const rel = `${mech}/imported/${id}.step`, fid = `${id}-imported`;
    if (existsSync(join(ctx.root, rel)) || now1.features.has(fid)) throw new Error(`${rel} is there already: move it away first`);
    ctx.ensureCollection(viewFileIn(ctx.root, mech, "features.json"));
    ctx.touch?.(rel);
    mkdirSync(join(ctx.root, dirOf(rel)), { recursive: true });
    writeFileSync(join(ctx.root, rel), r.step);
    const from = now1.trees.get(body)?.value.features.map((x) => now1.features.get(x)?.value).find((x) => x && !x.deleted);
    const file = from?.feature === "imported" ? from.step : b.step;
    const name = title?.trim() || `${b.value.title}, exact`;
    const f = {
      id: fid, kind: "feature", feature: "imported", title: `Made exact from ${b.value.title}`, typeName: "Imported", body: id, step: rel, stepHash: hashBytes(new TextEncoder().encode(r.step)),
      madeFrom: { body, title: b.value.title, file, fileHash: hash, max: r.max, usual: r.usual, within: r.within, points: r.points, coarse: r.coarse, volume: r.volume, meshVolume: r.meshVolume, faces: r.faces, ...(kept ? { kept } : {}) },
      about: [{ subject: `cell:${item}` }, { subject: `body:${id}` }, { subject: `body:${body}` }],
    };
    await putFeature(viewFileIn(ctx.root, mech, "features.json"), f, by, "add", undefined, reason ? { reason } : {});
    await write(viewFileIn(ctx.root, mech, "features.json"), { id: bodyTreeId(id), kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body: id, bodyKind: "brep", history: true, features: [fid], bodyTitle: name, about: [{ subject: `body:${id}` }, { subject: `cell:${item}` }] }, by);
    let made = await rebuild(id, by, [fid]);
    if (made.tree.result?.status !== "ok") throw new Error(`${name} didn't build: ${made.tree.result?.steps.find((x) => x.error)?.error ?? "the engine gave no shape"}`);
    // The kept triangles get a name of their own on the body, so they light with the import, in the list of names, and as a proposal.
    if (r.kept) {
      const now2 = (await ctx.open()).data, imp = now2.features.get(fid), found = keptFaces(r.step, (await readStep(join(ctx.root, made.step))).faces);
      if (imp?.value.feature === "imported" && found.length) {
        const ref = `ref-${id}-kept`, faces = found.map(fingerprintOf);
        await write(imp.file, { ...node(imp.value), names: { ...imp.value.names, [ref]: faces } }, by);
        ctx.ensureCollection(viewFileIn(ctx.root, mech, "refs.json"));
        await write(viewFileIn(ctx.root, mech, "refs.json"), { id: ref, kind: "named-ref", is: { ref }, name: KEPT_NAME, aliases: [], body: id, role: "other", geometry: geometryOf(found), faces, about: [{ subject: `body:${id}` }, { subject: `feature:${fid}` }] }, by);
        made = await rebuild(id, by, [fid]);
      }
    }
    return { ok: true, text: `Made ${name} (${id}) beside ${b.value.title}: ${said}`, ...about, made };
  };

  /** The faces of refs no feature of the body made (named on the STEP as it is), so the engine can find them (D0049). */
  function seedOf(d: NiulangData, bodyId: string, refs: readonly { id: string; faces: FaceFingerprint[] }[]): Record<string, FaceFingerprint[]> {
    const t = d.trees.get(bodyId);
    const owners = ownersOf(d, bodyId, t ? t.value.features.filter((id) => !d.features.get(id)?.value.deleted) : []);
    return Object.fromEntries(refs.filter((r) => !owners.has(r.id)).map((r) => [r.id, r.faces] as const));
  }

  /**
   * A face named after a STEP's history began (a body made exact has one from its first day, Niulang 0248) belongs to the
   * import too, when it is still as it was there: without it the build can't find what a fillet or a shell names. A face
   * changed since isn't added; the build says it has no face of that name.
   */
  async function nameOnImport(d: NiulangData, bodyId: string, first: string | undefined, f: Feature, by: string): Promise<void> {
    const imp = first !== undefined ? d.features.get(first) : undefined;
    if (imp?.value.feature !== "imported" || imp.value.mesh) return;
    const names = imp.value.names ?? {};
    const faces = f.feature === "shell" || f.feature === "draft" ? (f.faces as string[]) : [];
    const refs = [...new Set([...refsUsed(f), ...faces])].flatMap((x) => { const r = d.refs.get(x)?.value; return r && r.body === bodyId && !r.lost && r.faces.length && !names[x] ? [r] : []; });
    const seed = Object.entries(seedOf(d, bodyId, refs));
    if (!seed.length) return;
    const there = (await readStep(join(ctx.root, imp.value.step))).faces;
    const same = (a: FaceFingerprint, b: FaceFingerprint) => {
      const near = 1e-3 * Math.sqrt(a.area) + 1e-4, dir = (x: FaceFingerprint["normal"], y: FaceFingerprint["normal"]) => !x || !y || Math.abs(x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) > 0.99999;
      return a.surface === b.surface && Math.abs(a.area - b.area) <= 1e-3 * a.area && Math.hypot(...a.centroid.map((v, k) => v - b.centroid[k]!)) <= near && dir(a.normal, b.normal) && dir(a.axis, b.axis) && Math.abs((a.radius ?? 0) - (b.radius ?? 0)) <= near;
    };
    const found = seed.filter(([, want]) => want.every((w) => there.some((x) => same(w, x))));
    if (found.length) await write(imp.file, { ...node(imp.value), names: { ...names, ...Object.fromEntries(found) } }, by);
  }

  /**
   * The faces and edges a feature's plane, axis or end is picked by (Niulang 0240), by ref id or name, as ref ids of `body`.
   * A face of another body can't follow there: its plane or axis as it is now is taken instead (`plane`, `axis`).
   */
  /** The faces a fillet, chamfer, shell or draft names, by name as well as by id, as every other feature takes them (batch 43 rn2); one the body doesn't have stays as said, and the build names it. */
  function byName(d: NiulangData, body: string, f: Record<string, unknown>): void {
    const id = (x: unknown) => (typeof x === "string" ? (refNamed(d, x, [body])?.id ?? x) : x);
    const edge = (e: unknown): unknown => { const p = e as { between?: unknown[]; of?: unknown } | undefined; return Array.isArray(p?.between) ? { ...p, between: p.between.map(id) } : typeof p?.of === "string" ? { ...p, of: id(p.of) } : e; };
    if ((f.feature === "fillet" || f.feature === "chamfer") && Array.isArray(f.edges)) f.edges = f.edges.map(edge);
    if ((f.feature === "shell" || f.feature === "draft") && Array.isArray(f.faces)) f.faces = f.faces.map(id);
  }

  /** On a mesh, the name a feature gave the face a person named too: that one goes along when the body is edited (Niulang 0249). */
  const madeName = (d: NiulangData, body: string, id: string): string => {
    const t = d.trees.get(body)?.value, r = d.refs.get(id)?.value;
    if (t?.bodyKind !== "mesh" || !r) return id;
    const owned = ownersOf(d, body, t.features), at = JSON.stringify(r.faces);
    return owned.has(id) ? id : ([...owned.keys()].find((x) => { const o = d.refs.get(x)?.value; return !!o && !o.lost && JSON.stringify(o.faces) === at; }) ?? id);
  };
  function pickedRefs<T extends Record<string, unknown>>(d: NiulangData, body: string, f: T): T {
    const out: Record<string, unknown> = { ...f };
    const here = (x: string) => {
      const r = refOf(d, x, body);
      if (r.body !== body) throw new Error(`${r.name} is on ${r.body}, not ${body}: pick on the body itself`);
      if (r.lost) throw new Error(`${r.name} has no face now (lost): pick another`);
      return madeName(d, body, r.id);
    };
    const edge = (e: unknown): unknown => {
      const p = e as { between?: string[]; of?: string };
      if (Array.isArray(p?.between)) return { between: p.between.map(here) };
      if (typeof p?.of === "string") return { of: here(p.of) };
      throw new Error("an edge is {between: [face, face]} (the edge between two faces), or {of: face}");
    };
    if (typeof out.upTo === "string") out.upTo = here(out.upTo);
    if (typeof out.onto === "string") out.onto = here(out.onto);
    if (out.axisEdge) out.axisEdge = edge(out.axisEdge);
    if (out.axis && typeof out.axis === "object" && "edge" in out.axis) out.axis = { edge: edge((out.axis as { edge: unknown }).edge) };
    if (out.axis && typeof out.axis === "object" && typeof (out.axis as { ref?: unknown }).ref === "string") out.axis = { ref: refOf(d, (out.axis as { ref: string }).ref, body).id };
    if (typeof out.planeRef === "string") {
      const r = refOf(d, out.planeRef, body);
      if (r.geometry.type !== "plane") throw new Error(`${r.name} isn't flat, so it gives no plane: pick a flat face`);
      if (r.body === body) out.planeRef = here(r.id);
      else { delete out.planeRef; out.plane = { origin: r.geometry.origin, normal: r.geometry.normal }; }
    }
    if (typeof out.axisRef === "string") {
      const r = refOf(d, out.axisRef, body);
      if (r.geometry.type !== "axis") throw new Error(`${r.name} isn't round, so it has no axis: pick a round face (a hole, a boss) or an edge`);
      if (r.body === body) out.axisRef = here(r.id);
      else { delete out.axisRef; out.axis = { origin: r.geometry.origin, dir: r.geometry.dir }; }
    }
    return out as T;
  }

  /** A pad's or pocket's end (Niulang 0240), checked before anything is written. */
  function checkEnding(f: Record<string, unknown>): void {
    const word = f.feature as string, type = (f.type as string | undefined) ?? "length";
    if (typeof f.onto === "string") {
      // Laid on a curved face (Niulang 0241): a length out from it or into it, nothing else.
      if (type !== "length" || (f.sideType !== undefined && f.sideType !== "one-side") || f.taper || f.taper2) throw new Error(`a ${word} onto a curved face has a length ${word === "pad" ? "out from" : "into"} the face and nothing else: type length, sideType one-side, no taper`);
      if (typeof f.length === "number" ? !(f.length > 0) : f.length === undefined) throw new Error(`a ${word} onto a face needs a length: how ${word === "pad" ? "far it stands out" : "deep it goes"}`);
    }
    if (type === "up-to-face" && typeof f.upTo !== "string") throw new Error(`a ${word} up to a face needs the face (upTo: its name or id)`);
    if (type === "to-next" || type === "up-to-face") {
      if (f.length === undefined || f.length === null) f.length = 0; // not used: it ends where it meets the face
      if (f.sideType !== undefined && f.sideType !== "one-side") throw new Error(`a ${word} ${type === "to-next" ? "to the next face" : "up to a face"} goes one way from the sketch: sideType one-side`);
      if (f.taper || f.taper2) throw new Error(`a ${word} ${type === "to-next" ? "to the next face" : "up to a face"} can't be tapered yet: give it a length, or draft its sides after`);
    } else {
      if (type === "length" && f.length === undefined && word === "pad") throw new Error("a pad needs a length (or type to-next, or up-to-face with upTo)");
      for (const k of ["taper", "taper2"]) if (typeof f[k] === "number" && !(Math.abs(f[k] as number) < 90)) throw new Error(`the taper must be between -90° and 90° (it's ${String(f[k])}°)`);
    }
  }

  /**
   * A direct edit's faces and params, checked (direct.ts): refs by id or name, all on one body, and `params.seed`
   * for refs no feature of the body made (named on the STEP as it is), so the engine can find their faces (D0049).
   */
  function directParts(d: NiulangData, op: string, faces: readonly string[], params: Record<string, unknown> | undefined, body?: string) {
    const { seed: _old, ...given0 } = params ?? {};
    if (isBodyOp(op)) {
      // The whole body (Niulang 0240): no faces; a plane or axis picked by a face or edge, by id or name.
      if (faces.length) throw new Error(`${op} takes the whole body, not faces (to move some faces, use ${op === "rotate-body" ? "rotate" : "move"})`);
      if (!body) throw new Error("say which body");
      const { seed: _s0, op: _o0, ...nums } = checkDirect(op, pickedRefs(d, body, given0));
      const used = refsUsed({ feature: "direct", faces: [], params: nums } as unknown as Feature).map((x) => refOf(d, x, body));
      const seed = seedOf(d, body, used);
      return { bodyId: body, refs: [] as ReturnType<typeof refOf>[], op: op as DirectOp, params: { ...nums, ...(Object.keys(seed).length ? { seed } : {}) } as Record<string, unknown> & { seed?: Record<string, FaceFingerprint[]> } };
    }
    const given = given0;
    const checked = checkDirect(op, given);
    if (!faces.length) throw new Error("say which faces: refs (ids or names) on the body");
    const refs = faces.map((x) => refOf(d, x, body));
    const bodyId = body ?? refs[0]!.body;
    const other = refs.filter((r) => r.body !== bodyId);
    if (other.length) throw new Error(`one direct edit works on one body: ${other.map((r) => r.name).join(", ")} ${other.length === 1 ? "is" : "are"} on ${other[0]!.body}, not ${bodyId}`);
    const lost = refs.filter((r) => r.lost);
    if (lost.length) throw new Error(`${lost.map((r) => r.name).join(", ")} ${lost.length === 1 ? "has" : "have"} no face now (lost); name the face again first`);
    const seed = seedOf(d, bodyId, refs);
    const { op: _op, seed: _s, ...nums } = checked;
    return { bodyId, refs, op: checked.op as DirectOp, params: { ...nums, ...(Object.keys(seed).length ? { seed } : {}) } };
  }

  /**
   * A surface feature's sketches written and its surfaces found (batch 21 item F, Niulang D0179–D0181): inline sketches
   * (open lines allowed) become sketches of the part; surfaces named by id or title become the ids of surface features
   * in the same body. `f` is changed in place.
   */
  async function surfaceParts(d: NiulangData, item: string, mech: string, body: string, f: Record<string, unknown>, by: string): Promise<void> {
    let n = d.sketches.size;
    const about = f.about as unknown[];
    const sketchId = async (raw: unknown) => {
      let keep: string | undefined;
      if (typeof raw !== "string") {
        do keep = `sketch-${slug(item)}-${++n}`;
        while (d.sketches.has(keep));
      }
      const id = await sketchFor(d, item, mech, raw, by, keep, true); // a surface's sketch may be open (D0179)
      about.push({ subject: `sketch:${id}` });
      return id;
    };
    const surface = (x: string): string => {
      const g = featureOf(d, x, body).value;
      if (g.body !== body) throw new Error(`${g.title} is in another body (${g.body}); surfaces are used in their own body`);
      if (!givesSurface(g)) throw new Error(`${g.title} is a ${FEATURE_WORDS[g.feature]}, not a surface (surfaces: extruded or revolved surfaces, fills, ruled surfaces, trims, knits as a surface, offset surfaces)`);
      return g.id;
    };
    const curve = async (c: Record<string, unknown>) => {
      if ("sketch" in c) return { sketch: await sketchId(c.sketch) };
      if (typeof c.surface !== "string") throw new Error("a curve is {sketch} or {surface, near?, continuity?}");
      const cont = c.continuity;
      if (cont !== undefined && cont !== "C0" && cont !== "G1" && cont !== "G2") throw new Error(`continuity is C0, G1 (tangent) or G2 (curvature matched), not ${JSON.stringify(cont)}`);
      if (cont && cont !== "C0" && f.feature !== "fill") throw new Error(`continuity (${String(cont)}) is for a fill's edges; a ${String(f.feature)} goes through its curves as they are`);
      return { surface: surface(c.surface), ...(c.near ? { near: c.near } : {}), ...(cont && cont !== "C0" ? { continuity: cont } : {}) };
    };
    switch (f.feature) {
      case "surface-extrude":
      case "surface-revolve":
        f.sketch = await sketchId(f.sketch);
        break;
      case "fill": {
        const out = [];
        for (const c of (f.edges as Record<string, unknown>[]) ?? []) out.push(await curve(c));
        if (!out.length) throw new Error("a fill needs at least one curve (edges)");
        f.edges = out;
        break;
      }
      case "ruled": {
        const cs = (f.curves as Record<string, unknown>[]) ?? [];
        if (cs.length !== 2) throw new Error("a ruled surface takes two curves");
        f.curves = [await curve(cs[0]!), await curve(cs[1]!)];
        break;
      }
      case "boundary": {
        const cs = (f.curves as Record<string, unknown>[]) ?? [];
        if (!cs.length || cs.length > 4) throw new Error("a boundary surface takes 3 or 4 curves meeting end to end (or fewer curves with 3 or 4 edges between them)");
        const out = [];
        for (const c of cs) out.push(await curve(c));
        f.curves = out;
        if (f.style !== undefined && !["coons", "stretched", "curved"].includes(String(f.style))) throw new Error(`a boundary surface's style is coons, stretched or curved, not ${JSON.stringify(f.style)}`);
        break;
      }
      case "thicken":
        f.surface = surface(String(f.surface));
        break;
      case "trim":
        f.surface = surface(String(f.surface));
        if (f.extend !== undefined && f.extend !== null) {
          // Made larger instead of cut (Niulang 0241).
          if (f.by != null || f.byBody != null || f.keep != null) throw new Error("extending a surface takes no surface or body to trim by: give extend (mm) and, for one edge, a point near it (at)");
          if (typeof f.extend === "number" && !(f.extend > 0)) throw new Error("extend must be more than zero (mm past the surface's open edge)");
          break;
        }
        if (f.byBody !== undefined && f.byBody !== null && f.by !== undefined && f.by !== null) throw new Error("a trim is by a surface (by) or by a body's solid (byBody), not both");
        if (f.byBody !== undefined && f.byBody !== null) {
          // Niulang D0205: this body (its solid so far) or another body of the same part, by id or title.
          const x = String(f.byBody);
          const ob = d.bodies.get(x) ?? [...d.bodies.values()].find((b) => b.item === item && (b.value as { title?: string }).title === x);
          if (!ob && x !== body) throw new NotFound(`no body "${x}" to trim by (bodies of ${item}: ${[...d.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id).join(", ") || "none"})`);
          const id = ob?.value.id ?? x;
          if (ob && ob.item !== item) throw new Error(`body ${id} is in another part (${ob.item}); trim by a body of the same part`);
          f.byBody = id;
          delete f.by;
          if (f.keep !== undefined && f.keep !== "inside" && f.keep !== "outside") throw new Error(`keep is inside or outside, not ${JSON.stringify(f.keep)}`);
          if (f.keep === undefined && !f.at) throw new Error("say which part of the surface to keep: keep inside / outside the solid, or a point on the piece (at)");
        } else {
          if (f.keep !== undefined) throw new Error("keep inside / outside is for a trim by a body's solid (byBody)");
          f.by = surface(String(f.by));
          if (f.surface === f.by) throw new Error("a surface can't trim itself");
          if (!f.at) throw new Error("say which piece to keep: a point on it (at)");
        }
        break;
      case "knit":
        f.surfaces = ((f.surfaces as string[]) ?? []).map(surface);
        break;
    }
  }

  /** A snap fit (Niulang 0252): the clip on `face`'s body, then its catch in `wall`'s. Everything that can be wrong is said before anything is written. */
  const addSnap = async ({ item, body, after, feature: draft, reason, inferred, by }: Parameters<H<"feature.add">>[0] & { feature: Extract<FeatureDraft, { feature: "snap-clip" }> }): Promise<BodyAnswer> => {
    let { data: d } = await ctx.open();
    if (!draft.face || !draft.wall) throw new Error("a snap fit takes two flat faces: the one its clip stands on (face) and one of the other body, square to it, that it hooks into (wall)");
    const mine = [...d.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id);
    const pick = (x: string, on?: string) => refNamed(d, x, on ? [on] : mine) ?? refOf(d, x);
    const face = pick(draft.face, body || undefined), wall = pick(draft.wall);
    for (const r of [face, wall]) if (r.lost) throw new Error(`${r.name} has no face now (lost): pick another`);
    if (face.body === wall.body) throw new Error("both faces are on one body: a snap fit joins two bodies, so pick the wall on the other one");
    const [a, b] = [face, wall].map((r) => ({ id: r.body, body: d.bodies.get(r.body)?.value, item: d.trees.get(r.body)?.item ?? d.bodies.get(r.body)?.item }));
    for (const x of [a!, b!]) if (x.body) exactOnly(x.body, "a snap fit");
    if (!a!.item || a!.item !== b!.item) throw new Error(`the two bodies must be in the same part, drawn closed (${a!.id} is in ${a!.item ?? "no part"}, ${b!.id} in ${b!.item ?? "no part"})`);
    ownBody(d, item, body || undefined);
    ownPicks(d, item, undefined, { faces: [face.id, wall.id] });
    const { feature: _f, title, at, through, along, ...rest } = draft;
    const frame = snapFrame(face.geometry, wall.geometry, 0);
    const place = along ?? alongOf(frame, (at ?? wall.faces[0]?.centroid ?? (wall.geometry as { origin: Vec3 }).origin) as Vec3);
    const nums = { ...rest, face: face.id, wall: wall.id, along: along === undefined ? Math.round(place as number * 1e6) / 1e6 : along };
    const split = splitEdit(nums, "snap-clip");
    const why = badSnap(bound(d, a!.item, { ...split.numbers, exprs: split.exprs, feature: "snap-clip" }) as unknown as SnapClipFeature);
    if (why) throw new Error(why);
    // Both bodies need a tree, and an original that is still there, before one of them changes.
    for (const x of [a!, b!]) if (!d.trees.has(x.id)) await importBody(x.id, by);
    ({ data: d } = await ctx.open());
    const o = { ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}), by };
    const clip = await addOne({ item: a!.item, body: a!.id, ...(after ? { after } : {}), feature: { feature: "snap-clip", ...(title?.trim() ? { title } : {}), ...nums } as never, ...o });
    const id = clip.changed[0]!;
    const other = await addOne({ item: a!.item, body: b!.id, feature: { feature: "snap-catch", ...(title?.trim() ? { title: `${title.trim()} catch` } : {}), clip: { body: a!.id, feature: id }, wall: wall.id, through: !!through }, ...o });
    return { ...view((await ctx.open()).data, a!.id), refChanges: clip.refChanges, changed: [id, ...other.changed] };
  };

  const add: H<"feature.add"> = async (a) => {
    if (a.feature.feature === "snap-clip") return addSnap(a as never);
    if (a.feature.feature === "snap-catch") {
      const { data: d } = await ctx.open(), c = d.features.get(a.feature.clip?.feature ?? "")?.value;
      if (c?.feature !== "snap-clip" || c.deleted) throw new Error("a snap catch is made with its clip: add a snap-clip (face, wall)");
      if (snapPartner(d, c.id)) throw new Error(`${c.title} has its catch already`);
      const on = d.refs.get(c.wall)?.value.body;
      return addOne({ ...a, body: on!, feature: { ...a.feature, clip: { body: c.body, feature: c.id }, wall: c.wall } });
    }
    const { item, itemTitle, project, named, newPart } = a, old = newPart || !item?.trim() ? undefined : (await ctx.open()).data.items.get(item);
    const found = !item?.trim() || named || old ? {} : cellsOfName(ctx.root, itemTitle?.trim() || item, { project, as: "part" }), also = found.also ?? found.there;
    const r = await addOne(a);
    // A new part, and another cell has this name (Qixi Q0101); or what was named as a new one went into the part that is there.
    return also ? { ...r, also } : old && itemTitle?.trim() && !named ? { ...r, onto: { cell: old.value.id, title: old.value.title } } : r;
  };

  const addOne: H<"feature.add"> = async ({ item, itemTitle, newPart, named, project, body, newBody, after, feature: draft, reason, inferred, by }) => {
    if ("tolerances" in draft) throw new Error("a tolerance is set on its size once the feature is there: tolerance.set (niulang_tolerance)");
    let { data: d } = await ctx.open();
    body ||= undefined;
    ownBody(d, item, body);
    ownPicks(d, item, body, draft as unknown as Record<string, unknown>);
    if (draft.feature === "split" && draft.of) ownBody(d, item, draft.of.body);
    // Bars are solids side by side, so a frame is a body of its own unless a body is named (Niulang 0254): one left empty (its frame deleted), else a new one.
    if (!body && draft.feature === "frame") {
      body = [...d.trees.values()].find((t) => t.item === item && t.value.bodyKind !== "mesh" && t.value.features.every((x) => d.features.get(x)?.value.deleted))?.value.body;
      newBody = !body;
    }
    // A pad, pocket or hole on a mesh's face, with no body said, is for that mesh, as on an exact body (Niulang 0247).
    if (!body && !newBody && (draft.feature === "pad" || draft.feature === "pocket" || draft.feature === "hole")) {
      const sup = (typeof draft.sketch === "string" ? d.sketches.get(draft.sketch)?.value : (draft.sketch as Partial<Sketch>))?.support;
      const on = sup?.kind === "face" ? refNamed(d, sup.ref, [...d.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id))?.body : undefined;
      if (on && d.bodies.get(on)?.item === item && meshBody(d, on)) body = on;
    }
    if (body && newBody && meshBody(d, body)) body = undefined; // beside it
    // No body said means the part's first one, which may be a mesh with a history.
    if (!body && !newBody && draft.feature !== "direct") { const t1 = [...d.trees.values()].find((t) => t.item === item); if (t1?.value.bodyKind === "mesh") body = t1.value.body; }
    if (body && meshBody(d, body) && !(draft.feature === "direct" && isBodyOp(draft.op))) { // the whole body: below
      const b = d.bodies.get(body)?.value;
      if (!MESH_FEATURES.has(draft.feature)) {
        // What starts a solid starts a body of its own beside the mesh (Niulang 0242); anything else is refused.
        if (!STARTS_A_BODY.has(draft.feature) || (draft as { subtractive?: boolean }).subtractive) exactOnly(b ?? { title: body, mesh: { format: "obj" } }, `a ${draft.feature === "direct" ? "change of its shape" : FEATURE_WORDS[draft.feature]}`);
        body = undefined;
        if ([...d.trees.values()].find((t) => t.item === item)?.value.bodyKind === "mesh") newBody = true;
      } else {
        await meshFeature(d, body, draft as unknown as Record<string, unknown>);
        if (draft.feature === "split" && draft.face) { const r = refNamed(d, draft.face, [body]); if (r) draft = { ...draft, face: madeName(d, body, r.id) }; }
        if (!d.trees.has(body)) {
          await importBody(body, by);
          ({ data: d } = await ctx.open());
        }
      }
    } else if (draft.feature === "boolean") {
      const copied = newBody && draft.operation === "join" && draft.bodies?.length === 1; // a copy of a mesh is a mesh (Niulang 0249)
      for (const x of (draft.bodies as string[] | undefined) ?? []) { const o = d.bodies.get(x)?.value; if (o && copied) await closedMesh(d, x); else if (o) exactOnly(o, `a ${draft.operation}`); }
    }
    if (draft.feature === "direct") {
      if (isBodyOp(draft.op) && !body) {
        const own = [...new Set([...[...d.trees.values()].filter((t) => t.item === item).map((t) => t.value.body), ...[...d.bodies.values()].filter((b) => b.item === item).map((b) => b.value.id)])];
        if (!own.length) throw new Error("say which body (or the part)");
        if (own.length > 1) throw new Error(`${d.items.get(item)?.value.title ?? item} has ${own.length} bodies: say which one (body): ${own.map((b) => `${b} (${d.bodies.get(b)?.value.title ?? b})`).join(", ")}`);
        body = own[0]!;
      }
      const onto = body ?? (draft.faces?.length ? directParts(d, draft.op, draft.faces, draft.params).bodyId : undefined);
      const { copy, ...one } = draft;
      draft = one;
      if (onto && meshBody(d, onto)) {
        if (!isBodyOp(draft.op)) exactOnly(d.bodies.get(onto)?.value ?? { title: onto, mesh: { format: "obj" } }, "a change of some of its faces");
        if (copy && MESH_OPS.has(draft.op)) throw new Error("a copy is of a whole body as it is: mend it or make its triangles fewer after");
        directParts(d, draft.op, draft.faces ?? [], draft.params, onto); // its numbers and picks, before anything is written
        await meshFeature(d, onto, { feature: "direct", op: draft.op });
        if (draft.op === "mend-body" && !after) await mendFirst(ctx.root, d.bodies.get(onto), d.trees.get(onto)?.value, checkDirect(draft.op, draft.params));
      } else if (onto && MESH_OPS.has(draft.op)) throw new Error(`${d.bodies.get(onto)?.value.title ?? onto} is an exact body: ${DIRECT_TITLES[draft.op as DirectOp].toLowerCase()} is for a mesh (an STL, OBJ or 3MF brought in)`);
      if (copy) {
        // The result as a body of its own (Niulang 0240): a copy that follows the original (a join that starts it), then the edit.
        if (!isBodyOp(draft.op)) throw new Error("only a whole body can be copied (move-body, rotate-body, scale-body, mirror-body)");
        const p = directParts(d, draft.op, [], draft.params, body);
        const src = d.trees.get(body!)?.value, b = d.bodies.get(body!);
        const home = d.trees.get(body!)?.item ?? b?.item;
        if (!home) throw new Error(`${body} isn't in a part's folder, so its copy would have nowhere to go`);
        const name = b?.value.title ?? src?.bodyTitle ?? body!;
        const why = { ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}) };
        const made = await add({ item: home, newBody: true, feature: { feature: "boolean", title: `Copy of ${name}`, operation: "join", bodies: [body!] }, ...why, by });
        const start = made.changed[0]!;
        const onCopy = (x: string) => `ref-${start}-${x.replace(/^ref-/, "")}`;
        const { seed: _seed, ...nums } = p.params as Record<string, unknown> & { planeRef?: string; axisRef?: string; axisEdge?: { between: string[] } | { of: string } };
        const params = {
          ...nums,
          ...(nums.planeRef ? { planeRef: onCopy(nums.planeRef) } : {}), ...(nums.axisRef ? { axisRef: onCopy(nums.axisRef) } : {}),
          ...(nums.axisEdge ? { axisEdge: "between" in nums.axisEdge ? { between: nums.axisEdge.between.map(onCopy) } : { of: onCopy(nums.axisEdge.of) } } : {}),
        };
        const moved = await add({ item: home, body: made.body.id, feature: { ...draft, faces: [], params }, ...why, by });
        return { ...moved, changed: [...made.changed, ...moved.changed] };
      }
      // A direct edit on a body that came as a STEP starts its tree first (D0049).
      const first = directParts(d, draft.op, draft.faces ?? [], draft.params, body);
      if (!d.trees.has(first.bodyId)) {
        await importBody(first.bodyId, by, { feature: "direct", op: draft.op });
        ({ data: d } = await ctx.open());
      }
      const p = directParts(d, draft.op, draft.faces ?? [], draft.params, first.bodyId);
      body = p.bodyId;
      item = item?.trim() ? item : (d.trees.get(p.bodyId)?.item ?? "");
      draft = { ...draft, op: p.op, faces: p.refs.map((r) => r.id), params: p.params, ...(draft.title?.trim() ? {} : { title: p.refs.length ? `${DIRECT_TITLES[p.op]}: ${p.refs.map((r) => r.name).join(", ")}` : DIRECT_TITLES[p.op] }) };
    }
    if (!item?.trim()) throw new Error("say which item the feature belongs to (a new id makes a new part)");
    let it = d.items.get(item);
    // A form's new part (Qixi Q0101): its name may be taken in its project.
    const { there } = newPart ? cellsOfName(ctx.root, itemTitle?.trim() || item, { project, as: "part" }) : {};
    if (there) throw new CellTaken(there);
    if (newPart) it = undefined; // a cell elsewhere may have the id: the new one gets another
    if (!it) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(item)) throw new Error(`a new item's id is lowercase letters, digits and dashes ("${item}" isn't)`);
      const surfaceStart = draft.feature === "surface-extrude" || draft.feature === "surface-revolve" || ((draft.feature === "fill" || draft.feature === "ruled" || draft.feature === "boundary") && !JSON.stringify(draft).includes('"surface"'));
      if (draft.feature !== "pad" && draft.feature !== "revolve" && draft.feature !== "base-flange" && draft.feature !== "frame" && !(draft.feature === "boolean" && draft.operation === "join") && !((draft.feature === "loft" || draft.feature === "sweep") && !draft.subtractive) && !surfaceStart) throw new Error(`a new part starts with a pad, a revolve, a loft, a sweep, a frame or a surface from a sketch (a ${draft.feature}${draft.feature === "loft" ? " that cuts" : ""} needs a solid or a surface to work on). Start with niulang_pad, or make_box for a plain block`);
      // A new part goes into a project (Niulang D0115): the one asked for, else its own.
      const made = newNamedDir(ctx.root, d, item, { ...(project ? { project } : {}), title: itemTitle?.trim() || item, by, named: !!named, as: "part" });
      try {
        await write(cellReadmePath(made.dir), newCellNode({ id: made.id, title: itemTitle?.trim() || item }), by);
      } finally {
        made.end();
      }
      item = made.id;
      ({ data: d } = await ctx.open());
      it = d.items.get(item)!;
    }
    const mech = cell3dDir(it.dir);
    const ofItem = [...d.trees.values()].filter((t) => t.item === item);
    let bodyId = body ?? (newBody ? undefined : ofItem[0]?.value.body);
    if (body && !d.trees.has(body)) throw new NotFound(`no body "${body}" with features in ${item} (its bodies: ${ofItem.map((t) => t.value.body).join(", ") || "none"})`);
    const featuresOfItem = [...d.features.values()].filter((f) => f.item === item);
    const n = featuresOfItem.filter((f) => f.value.feature === draft.feature).length + 1;
    const id = `${slug(item)}-${draft.feature}-${n}`;
    if (d.features.has(id)) throw new Error(`feature id ${id} is taken`);
    ctx.ensureCollection(viewFileIn(ctx.root, mech, "features.json"));
    let tree: BodyTree;
    let treeFile = viewFileIn(ctx.root, mech, "features.json");
    if (!bodyId) {
      const k = ofItem.length + [...d.bodies.values()].filter((b) => b.item === item && !d.trees.has(b.value.id)).length;
      bodyId = `${slug(item)}-body${k ? `-${k + 1}` : ""}`;
      while (d.bodies.has(bodyId) || d.trees.has(bodyId)) bodyId = `${bodyId}-x`;
      // A copy of a mesh, or the other side of its split, is a mesh too (Niulang 0249).
      const from = draft.feature === "boolean" ? draft.bodies?.[0] : draft.feature === "split" ? draft.of?.body : undefined, asMesh = !!from && meshBody(d, from);
      tree = { id: bodyTreeId(bodyId), kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, body: bodyId, ...(asMesh ? { built: `${bodyId}.obj` } : {}), bodyKind: asMesh ? "mesh" : "brep", history: true, features: [], about: [{ subject: `body:${bodyId}` }, { subject: `cell:${item}` }] };
    } else {
      const t = d.trees.get(bodyId)!;
      tree = t.value;
      treeFile = t.file;
    }
    const typeName = nextTypeName(draft.feature, [...d.features.values()].filter((x) => x.value.body === bodyId).map((x) => x.value));
    const title = draft.title?.trim() || typeName;
    const { title: _t, otherSide: _o, ...params1 } = draft as FeatureDraft & Record<string, unknown>;
    const picks = draft.feature === "pad" || draft.feature === "pocket" || draft.feature === "pattern" || draft.feature === "revolve" || draft.feature === "groove" || draft.feature === "surface-revolve";
    const params0 = picks ? pickedRefs(d, bodyId, params1) : params1;
    if (draft.feature === "pad" || draft.feature === "pocket") checkEnding(params0);
    if (draft.feature === "pattern" && !draft.whole && !draft.features?.length) throw new Error("a pattern needs the features to repeat (features), or the whole body (whole: true)");
    if (draft.feature === "pattern" && draft.whole) params0.features = [];
    // Values written as expressions of the part's parameters (Niulang D0164) are bound, and worked out now.
    const split = splitEdit(params0, draft.feature);
    const params = Object.keys(split.exprs).length ? bound(d, item, { ...split.numbers, exprs: split.exprs }) : params0;
    const f: Record<string, unknown> = { ...params, id, kind: "feature", title, typeName, body: bodyId, about: [{ subject: `cell:${item}` }, { subject: `body:${bodyId}` }] };
    byName(d, bodyId, f);
    if (draft.feature === "rib") {
      f.sketch = await sketchFor(d, item, mech, draft.sketch, by, undefined, true); // an open line: not a profile (Niulang D0170)
      (f.about as unknown[]).push({ subject: `sketch:${f.sketch}` });
    }
    if (draft.feature === "pattern" && draft.path !== undefined) {
      f.path = await sketchFor(d, item, mech, draft.path, by, undefined, true); // a path, open or closed (Niulang D0171)
      (f.about as unknown[]).push({ subject: `sketch:${f.path}` });
    }
    if (draft.feature === "thicken") {
      if (draft.surface ? !!draft.faces?.length : !draft.faces?.length) throw new Error("thicken takes faces of the body (faces) or one loose surface (surface), not both");
      if (draft.surface) await surfaceParts(d, item, mech, bodyId, f, by);
      thickenSides(f);
    }
    if ((draft.feature === "face-fillet" || draft.feature === "thicken") && Array.isArray(draft.faces)) {
      // Faces by ref id or name on the body (as a direct edit takes them).
      const ids = (draft.faces as string[]).map((x) => refOf(d, x, bodyId).id);
      f.faces = draft.feature === "face-fillet" ? [ids[0], ids[1]] : ids;
      if (draft.feature === "face-fillet" && ids.length !== 2) throw new Error("a face-to-face fillet takes two faces");
    }
    if (draft.feature === "base-flange" && draft.technology) {
      // Niulang D0225: the technology must be there (the knowledge base's technologies/<id>/ or shipped), the material one it offers.
      const lt = loadSheetTechnology(ctx.root, draft.technology);
      if (!lt) throw new NotFound(`no sheet metal technology "${draft.technology}" (technologies/${draft.technology}/ in the knowledge base, or shipped: ${SHIPPED_SHEET_METAL.map((x) => x.id).join(", ")})`);
      if (draft.material && !sheetMaterial(lt.technology, draft.material)) throw new Error(`${lt.technology.id} offers no material "${draft.material}" (${lt.technology.sheetMetal.materials.map((m) => m.id).join(", ")})`);
    }
    if (draft.feature === "base-flange") {
      f.sketch = await sketchFor(d, item, mech, draft.sketch, by, undefined, true); // closed (a plate) or open (walls), Niulang D0185
      (f.about as unknown[]).push({ subject: `sketch:${f.sketch}` });
    }
    if (draft.feature === "edge-flange" || draft.feature === "hem" || draft.feature === "jog") f.edge = refOf(d, draft.edge, bodyId).id; // by ref id or name
    if (draft.feature === "hole") {
      f.sketch = await sketchFor(d, item, mech, draft.sketch, by, undefined, true); // points only: not a profile
      (f.about as unknown[]).push({ subject: `sketch:${f.sketch}` });
    }
    if (draft.feature === "pad" || draft.feature === "pocket" || draft.feature === "revolve" || draft.feature === "groove") {
      f.sketch = await sketchFor(d, item, mech, draft.sketch, by);
      (f.about as unknown[]).push({ subject: `sketch:${f.sketch}` });
      if (draft.feature === "pocket" && f.length === undefined) f.length = 0;
    }
    if (draft.feature === "sweep") {
      let n = d.sketches.size;
      const idFor = (x: unknown) => {
        if (typeof x === "string") return undefined;
        let k: string;
        do k = `sketch-${slug(item)}-${++n}`;
        while (d.sketches.has(k));
        return k;
      };
      const ways = [draft.path !== undefined || !!draft.paths?.length, !!draft.points, !!draft.helix].filter(Boolean).length;
      if (!ways) throw new Error("a sweep needs a path sketch or a helix");
      if (ways > 1) throw new Error("a sweep's path is sketches (path, paths), or points, or a helix: choose one");
      f.profile = await sketchFor(d, item, mech, draft.profile, by, idFor(draft.profile));
      if (draft.path !== undefined) f.path = await sketchFor(d, item, mech, draft.path, by, idFor(draft.path), true);
      if (draft.paths) {
        const ids: string[] = [];
        for (const x of draft.paths) ids.push(await sketchFor(d, item, mech, x, by, idFor(x), true));
        f.paths = ids;
      }
      if (draft.guide !== undefined) f.guide = await sketchFor(d, item, mech, draft.guide, by, idFor(draft.guide), true);
      for (const x of [f.profile, f.path, ...((f.paths as string[] | undefined) ?? []), f.guide]) if (x) (f.about as unknown[]).push({ subject: `sketch:${x as string}` });
    }
    if (draft.feature === "frame") {
      f.profile = profileFor(draft.profile);
      f.corner = draft.corner ?? "mitre";
      f.sketches = await frameSketches(d, item, mech, draft.sketches, by, f as unknown as FrameFeature);
      for (const x of f.sketches as string[]) (f.about as unknown[]).push({ subject: `sketch:${x}` });
    }
    if (draft.feature === "loft") {
      const ids: string[] = [];
      // One at a time (each writes sketches.json), each inline section with its own id: sketchFor numbers a new sketch
      // from the sketches loaded at the start of this call, which doesn't count the ones written since.
      let n = d.sketches.size;
      const guides = draft.guides ?? [];
      for (const [i, sec] of [...draft.sections, ...guides].entries()) {
        let keep: string | undefined;
        if (typeof sec !== "string") {
          do keep = `sketch-${slug(item)}-${++n}`;
          while (d.sketches.has(keep) || ids.includes(keep));
        }
        ids.push(await sketchFor(d, item, mech, sec, by, keep, i < draft.sections.length ? "section" : true)); // a section may be one point, a guide is open (Niulang 0241)
      }
      f.sections = ids.slice(0, draft.sections.length);
      if (guides.length) f.guides = ids.slice(draft.sections.length);
      else delete f.guides;
      for (const x of ids) (f.about as unknown[]).push({ subject: `sketch:${x}` });
    }
    if ((SURFACE_KINDS as readonly string[]).includes(draft.feature)) await surfaceParts(d, item, mech, bodyId, f, by);
    if (after && !tree.features.includes(after)) throw new NotFound(`${after} isn't a feature of ${bodyId}`);
    await putFeature(viewFileIn(ctx.root, mech, "features.json"), f, by, "add", undefined, { ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}) });
    const placed = insertAt(tree, id, after);
    const { tip: _tip, ...rest } = tree;
    await write(treeFile, { ...rest, features: placed.features, ...(placed.tip ? { tip: placed.tip } : {}) } as unknown as Record<string, unknown>, by);
    // Refs named on the STEP as it was imported belong to the import (D0049 §3): straight after it, the seed also
    // goes into the imported feature's names, so the ref outlives this edit (deleting it leaves the ref its face).
    const seed = draft.feature === "direct" ? (draft.params?.seed as Record<string, FaceFingerprint[]> | undefined) : undefined;
    const before = placed.features.slice(0, placed.features.indexOf(id)).map((x) => d.features.get(x)?.value).filter((x) => x && !x.deleted);
    const imp = before.length === 1 && before[0]!.feature === "imported" ? d.features.get(before[0]!.id)! : undefined;
    if (seed && imp && imp.value.feature === "imported") await write(imp.file, { ...node(imp.value), names: { ...(imp.value.names ?? {}), ...seed } }, by);
    else await nameOnImport(d, bodyId, before.find((x) => x)?.id, f as unknown as Feature, by);
    const built = await rebuild(bodyId, by, [id]);
    // Split with `otherSide` (Niulang D0155): the other side becomes a body of its own in the same item, following this one.
    if (draft.feature === "split" && draft.otherSide && !draft.of) {
      const other = await add({ item, newBody: true, feature: { feature: "split", title: `${title} (other side)`, of: { body: bodyId, feature: id } }, by, ...(reason ? { reason } : {}) });
      return { ...built, changed: [...built.changed, ...other.changed] };
    }
    return built;
  };

  /** A feature's fields with its expressions worked out (Niulang D0164); an expression that fails refuses the change, in words. */
  function bound(d: NiulangData, item: string, f: Record<string, unknown>): Record<string, unknown> {
    const exprs = (f.exprs ?? {}) as Record<string, string>;
    const wrong = Object.keys(exprs).filter((p) => !isBindable(p, String(f.feature ?? "")));
    if (wrong.length) throw new Error(`${wrong.join(", ")} can't be written as an expression (numbers that can: lengths, angles, counts, sizes)`);
    const r = applyExprs(f, paramValues(d, item));
    if (r.errors.length) throw new Error(`${r.errors.join("; ")}${d.params.get(item) ? "" : ` (${item} has no parameters yet: add them with niulang_params)`}`);
    return r.feature;
  }

  /** Which way a thicken may go (Niulang 0241): both ways only for the solid of a loose surface. */
  function thickenSides(f: Record<string, unknown>): void {
    if (f.side !== "both") return;
    if (f.result === "surface") throw new Error("an offset surface goes one way: side out or in");
    if (!f.surface) throw new Error("a face of the body goes out or in; both ways is for a loose surface");
  }

  /** `had` without the planes or axes that one of `set` replaces: a plane or a face for it, an axis, a round face or an edge. */
  function onePick(had: Record<string, unknown>, set: Record<string, unknown>): Record<string, unknown> {
    const out = { ...had };
    for (const kin of [["axis", "axisRef", "axisEdge"], ["plane", "planeRef"]]) if (kin.some((k) => k in set && set[k] !== null)) for (const k of kin) if (!(k in set)) delete out[k];
    return out;
  }

  /** Fields whose change leaves the shape as it is: no rebuild (D0113). */
  const SHAPELESS = new Set(["title"]);
  const FIXED = new Set(["id", "kind", "schemaVersion", "body", "feature", "typeName", "reasons", "refs", "proposal", "deleted", "provenance", "about", "tolerances"]);

  /**
   * A snap fit's halves are changed as one thing (Niulang 0252): its numbers are the clip's, `through` the catch's, whichever
   * of the two was named, and leaving one out leaves both out.
   */
  const edit: H<"feature.edit"> = async (a) => {
    const { data: d } = await ctx.open(), f = featureOf(d, a.feature).value;
    if (f.feature !== "snap-clip" && f.feature !== "snap-catch") return editOne(a);
    const p = snapPartner(d, f.id), clip = f.feature === "snap-clip" ? f : p, other = f.feature === "snap-catch" ? f : p;
    const { through, title, suppressed, at, ...nums0 } = a.set as Record<string, unknown>;
    const nums: Record<string, unknown> = nums0;
    for (const k of ["face", "wall", "clip"]) if (k in nums) throw new Error(`a snap fit keeps the faces it was made on: to use another ${k === "clip" ? "clip" : "face"}, delete it and make a new one`);
    if (at !== undefined) nums.along = alongOf(snapPlace(d, f).frame, at as Vec3);
    const wrong = Object.keys(nums).filter((k) => !["length", "thickness", "width", "hook", "gap", "leadIn", "along"].includes(k));
    if (wrong.length) throw new Error(`a snap fit has no ${wrong.join(", ")} (it has length, thickness, width, hook, gap, leadIn, along, through)`);
    if (Object.keys(nums).length) {
      if (clip?.feature !== "snap-clip") throw new Error("its clip isn't there any more: delete the catch too");
      const split = splitEdit(nums, "snap-clip"), exprs = Object.fromEntries(Object.entries({ ...(clip.exprs ?? {}), ...split.exprs }).filter(([k]) => !(k in split.numbers)));
      const why = badSnap(bound(d, d.trees.get(clip.body)?.item ?? "", { ...node(clip), ...split.numbers, exprs }) as unknown as SnapClipFeature);
      if (why) throw new Error(why);
    }
    if (through !== undefined && other?.feature !== "snap-catch") throw new Error("this clip has no catch to cut through");
    const all = suppressed === undefined ? {} : { suppressed };
    const sets = new Map<string, Record<string, unknown>>();
    const put = (x: Feature | undefined, v: Record<string, unknown>) => { if (x && Object.keys(v).length) sets.set(x.id, { ...(sets.get(x.id) ?? {}), ...v }); };
    put(clip, { ...nums, ...all });
    put(other, { ...(through !== undefined ? { through } : {}), ...all });
    put(f, title !== undefined ? { title } : {});
    let refChanges: RefChange[] = [];
    for (const [id, set] of sets) {
      const r = await editOne({ ...a, feature: id, set });
      if (r.body.id === f.body) refChanges = [...refChanges, ...r.refChanges];
    }
    return { ...view((await ctx.open()).data, f.body), refChanges, changed: [...sets.keys()] };
  };

  const editOne: H<"feature.edit"> = async ({ feature, set, reason, inferred, by }) => {
    const { data: d } = await ctx.open();
    const f = featureOf(d, feature);
    const bad = Object.keys(set).filter((k) => FIXED.has(k) || k === "exprs");
    if (bad.includes("tolerances")) throw new Error("a tolerance is set on its size: tolerance.set (niulang_tolerance)");
    if (bad.length) throw new Error(`can't change ${bad.join(", ")} of a feature (make a new one instead)`);
    // Expressions (Niulang D0164): a string on a numeric field binds it, a plain number unbinds it.
    const asked = Object.keys(set), asked0: Record<string, unknown> = set;
    ownPicks(d, f.item, f.value.body, set); // only what is given now: what was kept before is left as it is
    const split = splitEdit(set, f.value.feature);
    const exprs: Record<string, string> = { ...(f.value.exprs ?? {}) };
    const numbers: Record<string, unknown> = { ...split.numbers };
    for (const [k, v] of Object.entries(split.numbers)) {
      if (v && typeof v === "object" && !Array.isArray(v) && ["counterbore", "countersink", "helix", "params"].includes(k)) {
        numbers[k] = { ...((node(f.value)[k] as object | undefined) ?? {}), ...(v as object) };
        for (const kk of Object.keys(v as object)) delete exprs[`${k}.${kk}`];
      } else delete exprs[k];
    }
    Object.assign(exprs, split.exprs);
    let next: Record<string, unknown> = { ...node(f.value), ...numbers };
    // null clears an optional value (batch 20 item A): a hole's depth → through all, a revolve's second angle.
    for (const [k, v] of Object.entries(numbers)) if (v === null) delete next[k];
    if (Object.keys(exprs).length) next = bound(d, f.item ?? d.trees.get(f.value.body)?.item ?? "", { ...next, exprs });
    else delete next.exprs;
    set = numbers;
    if (f.value.feature === "direct") {
      // A direct edit's numbers can be set as they are (distance, by, axis, angle) or as params; faces re-seeded (D0049).
      const nums = Object.fromEntries(["distance", "by", "axis", "angle", "axisRef", "axisEdge", "factor", "about", "plane", "planeRef", "hole", "join", "within"].filter((k) => k in set).map((k) => [k, set[k]] as const));
      for (const k of Object.keys(nums)) delete next[k];
      const given = { ...((set.params as Record<string, unknown> | undefined) ?? {}), ...nums };
      const params: Record<string, unknown> = { ...onePick(f.value.params, given), ...given };
      const p = directParts(d, String(next.op), (next.faces as string[]) ?? f.value.faces, params, f.value.body);
      const seed = { ...((f.value.params.seed as object | undefined) ?? {}), ...(p.params.seed ?? {}) };
      Object.assign(next, { faces: p.refs.map((r) => r.id), params: { ...p.params, ...(Object.keys(seed).length ? { seed } : {}) } });
    }
    if (["pad", "pocket", "pattern", "revolve", "groove", "surface-revolve"].includes(f.value.feature)) {
      // The face it ends at, its picked plane or axis (Niulang 0240): by id or name; a new one takes the old one's place.
      for (const k of Object.keys(next)) if (["axis", "axisRef", "axisEdge", "plane", "planeRef"].includes(k) && !(k in onePick(next, set)) && !(k in set)) delete next[k];
      Object.assign(next, pickedRefs(d, f.value.body, Object.fromEntries(["upTo", "onto", "axis", "axisRef", "axisEdge", "planeRef"].filter((k) => k in set && set[k] !== null).map((k) => [k, set[k]] as const))));
      if (f.value.feature === "pattern" && set.whole === true) next.features = [];
      if (f.value.feature === "pattern" && !next.whole && !(next.features as string[] | undefined)?.length) throw new Error("a pattern needs the features to repeat (features), or the whole body (whole: true)");
      if (f.value.feature === "pad" || f.value.feature === "pocket") {
        if (next.type !== "up-to-face") delete next.upTo;
        // Its length isn't used there: said, or the edit would look done and change nothing (batch 43 rn2).
        if ((next.type === "to-next" || next.type === "up-to-face") && !("type" in set) && !("upTo" in set) && "length" in asked0 && asked0.length !== null) throw new Error(`${f.value.title} ends ${next.type === "to-next" ? "at the next face" : "at a face"}, so it has no length to set: give type "length" with it`);
        if (next.type === "length" && f.value.type !== "length" && !(Number(next.length) > 0)) throw new Error(`a ${f.value.feature} needs a length`);
        checkEnding(next);
      }
    }
    if ("sketch" in set && typeof set.sketch !== "string") {
      const old = "sketch" in f.value ? f.value.sketch : undefined;
      next.sketch = await sketchFor(d, f.item ?? "", dirOf(f.file), set.sketch, by, old, f.value.feature === "rib" || f.value.feature === "hole" || f.value.feature === "surface-extrude" || f.value.feature === "surface-revolve" || f.value.feature === "base-flange");
    }
    if ("path" in set && set.path !== undefined && typeof set.path !== "string" && f.value.feature === "pattern") {
      next.path = await sketchFor(d, f.item ?? "", dirOf(f.file), set.path, by, f.value.path, true); // Niulang D0171
    }
    if (f.value.feature === "frame") {
      if ("profile" in set) next.profile = profileFor(set.profile, f.value.profile);
      next.sketches = await frameSketches(d, f.item ?? "", dirOf(f.file), next.sketches, by, next as unknown as FrameFeature);
    }
    // A loft's and a sweep's sketches (Niulang 0241), by id or inline as when added; a new kind of path drops the old one.
    if (f.value.feature === "loft" || f.value.feature === "sweep") {
      let n = d.sketches.size;
      const one = async (raw: unknown, open: boolean | "section") => {
        let keep: string | undefined;
        if (typeof raw !== "string") do keep = `sketch-${slug(f.item ?? "")}-${++n}`; while (d.sketches.has(keep));
        return sketchFor(d, f.item ?? "", dirOf(f.file), raw, by, keep, open);
      };
      for (const [k, open] of [["profile", false], ["path", true], ["guide", true]] as const) if (k in set && set[k] !== null) next[k] = await one(set[k], open);
      for (const [k, open] of [["sections", "section"], ["guides", true], ["paths", true]] as const) {
        if (!(k in set) || set[k] === null) continue;
        const ids: string[] = [];
        for (const x of set[k] as unknown[]) ids.push(await one(x, open));
        if (ids.length || k === "sections") next[k] = ids;
        else delete next[k];
      }
      const kin = [["path", "paths"], ["points"], ["helix"]];
      const chosen = kin.filter((g) => g.some((k) => k in set && set[k] !== null));
      if (chosen.length > 1) throw new Error("a sweep's path is sketches (path, paths), or points, or a helix: choose one");
      if (chosen.length) for (const g of kin) if (g !== chosen[0]) for (const k of g) delete next[k];
    }
    if (f.value.feature === "thicken") {
      if ("surface" in set && set.surface !== null) {
        next.faces = [];
        await surfaceParts(d, f.item ?? "", dirOf(f.file), f.value.body, next, by);
      } else if ("faces" in set) delete next.surface;
      thickenSides(next);
    }
    // Surfaces (Niulang D0179–D0181, D0203–D0205): curves, surfaces to trim or knit, by id or title, as when added.
    if (f.value.feature === "trim" && ["surface", "by", "byBody", "at", "keep", "extend"].some((k) => k in set)) {
      // A trim checked whole (Niulang D0181, D0205): by a surface or by a body's solid, switching drops the other; or extended (0241).
      const part: Record<string, unknown> = { feature: "trim", about: [], surface: next.surface, at: next.at, keep: next.keep };
      if (next.extend !== undefined && !(set.by != null || set.byBody != null)) {
        part.extend = next.extend;
        if (!("keep" in set)) delete part.keep;
      } else if ("byBody" in set && set.byBody != null) part.byBody = set.byBody;
      else if ("by" in set && set.by != null) {
        part.by = set.by;
        if (!("keep" in set)) delete part.keep; // keep belongs to the solid's trim it switches from (review b22)
      } else if (next.byBody != null) part.byBody = next.byBody;
      else part.by = next.by;
      if (part.keep == null) delete part.keep;
      if (part.at == null) delete part.at;
      await surfaceParts(d, f.item ?? "", dirOf(f.file), f.value.body, part, by);
      for (const k of ["surface", "by", "byBody", "keep", "at", "extend"]) if (k in part) next[k] = part[k]; else delete next[k];
    } else if ((SURFACE_KINDS as readonly string[]).includes(f.value.feature) && ["edges", "curves", "surface", "surfaces"].some((k) => k in set)) {
      const part: Record<string, unknown> = { feature: f.value.feature, about: [], ...Object.fromEntries(["edges", "curves", "surface", "surfaces"].filter((k) => k in set).map((k) => [k, set[k]] as const)) };
      await surfaceParts(d, f.item ?? "", dirOf(f.file), f.value.body, part, by);
      for (const k of ["edges", "curves", "surface", "surfaces"]) if (k in part) next[k] = part[k];
    }
    if ("edge" in set && (f.value.feature === "edge-flange" || f.value.feature === "hem" || f.value.feature === "jog")) next.edge = refOf(d, String(set.edge), f.value.body).id;
    if ("faces" in set && (f.value.feature === "face-fillet" || f.value.feature === "thicken")) next.faces = (set.faces as string[]).map((x) => refOf(d, x, f.value.body).id);
    if ("edges" in set || "faces" in set) byName(d, f.value.body, next);
    if ("title" in set && !String(set.title ?? "").trim()) throw new Error("a feature needs a title");
    if (meshBody(d, f.value.body) && !asked.every((k) => SHAPELESS.has(k) || k === "suppressed")) await meshFeature(d, f.value.body, next);
    if (!asked.every((k) => SHAPELESS.has(k))) originalOf(d, f.value.body);
    await putFeature(f.file, next, by, "edit", f.value, { ...(reason ? { reason } : {}), ...(inferred ? { inferred } : {}) });
    // A new title can't change the shape (Niulang D0113): answer from what's stored instead of building again.
    // Its refs keep their names (people's names stay, D0032); refs it makes later are named after the new title.
    if (asked.every((k) => SHAPELESS.has(k)) && treeOf(d, f.value.body).value.result) {
      const { data: after } = await ctx.open();
      return { ...view(after, f.value.body), refChanges: [], changed: [f.value.id] };
    }
    return rebuild(f.value.body, by, [f.value.id]);
  };

  const rename: H<"feature.rename"> = async ({ feature, title, by }) => edit({ feature, set: { title }, by });

  const suppress: H<"feature.suppress"> = async ({ feature, suppressed, reason, by }) => edit({ feature, set: { suppressed }, ...(reason ? { reason } : {}), by });

  /**
   * The other halves of the snap fits among `gone`, to go too (Niulang 0252), checked before anything is written: what
   * sits on one of them is named, and goes only when asked.
   */
  function halvesToo(d: NiulangData, gone: readonly string[], withDependents: boolean | undefined, word: "delete" | "drop"): string[] {
    const halves = gone.flatMap((id) => { const p = snapPartner(d, id); return p && !gone.includes(p.id) ? [p] : []; });
    for (const p of halves) {
      const order = treeOf(d, p.body).value.features.map((id) => d.features.get(id)?.value).filter((x): x is Feature => !!x && !x.deleted);
      const { owners, sits } = linksOf(d, p.body, order);
      const deps = dependents(order, p.id, owners, sits).map((x) => d.features.get(x)!.value);
      const kept = word === "drop" ? deps.filter((x) => !x.proposal) : [];
      if (kept.length || (deps.length && !withDependents)) throw new Error(`Can't ${word} the snap fit: ${listed((kept.length ? kept : deps).map((x) => x.title))} on its other half, ${p.title}, use${(kept.length ? kept : deps).length === 1 ? "s" : ""} its faces. ${kept.length ? "Delete or change" : "Take"} ${(kept.length ? kept : deps).length === 1 ? "it" : "them"} ${kept.length ? "first" : "too (withDependents), or change it first"}.`);
    }
    return halves.map((p) => p.id);
  }

  const del: H<"feature.delete"> = async (a) => {
    const { data: d } = await ctx.open(), f = featureOf(d, a.feature).value;
    const order = treeOf(d, f.body).value.features.map((id) => d.features.get(id)?.value).filter((x): x is Feature => !!x && !x.deleted);
    const { owners, sits } = linksOf(d, f.body, order);
    const deps = dependents(order, f.id, owners, sits);
    const halves = deps.length && !a.withDependents ? [] : halvesToo(d, [f.id, ...deps], a.withDependents, "delete");
    const r = await delOne(a);
    if (!halves.length) return r;
    const also: string[] = [];
    for (const id of halves) also.push(...(await delOne({ ...a, feature: id })).changed);
    return { ...view((await ctx.open()).data, f.body), refChanges: r.refChanges, changed: [...r.changed, ...also] };
  };

  const delOne: H<"feature.delete"> = async ({ feature, withDependents, reason, by }) => {
    const { data: d } = await ctx.open();
    const f = featureOf(d, feature);
    const t = treeOf(d, f.value.body);
    const order = t.value.features.map((id) => d.features.get(id)?.value).filter((x): x is Feature => !!x && !x.deleted);
    const { owners, sits } = linksOf(d, f.value.body, order);
    const deps = dependents(order, f.value.id, owners, sits);
    const title = (id: string) => d.features.get(id)?.value.title ?? id;
    if (deps.length && !withDependents) throw new Error(`Can't delete ${f.value.title}: ${deps.map(title).join(", ")} use${deps.length === 1 ? "s" : ""} its faces. Delete ${deps.length === 1 ? "it" : "them"} too (withDependents), or change ${deps.length === 1 ? "it" : "them"} to use other references first.`);
    const gone = [f.value.id, ...deps];
    originalOf(d, f.value.body);
    for (const id of gone) {
      const x = d.features.get(id)!;
      if (proposes(by)) await putFeature(x.file, node(x.value), by, "delete", x.value, { ...(reason ? { reason } : {}) });
      else await write(x.file, { ...node(x.value), schemaVersion: FEATURE_SCHEMA_VERSION, ...(reason?.trim() ? { reasons: [...x.value.reasons, { text: reason.trim(), by, at: now(), action: "delete" }] } : {}), deleted: { by, at: now() } }, by);
    }
    if (!proposes(by)) {
      const features = t.value.features.filter((id) => !gone.includes(id));
      // Removing the mark's feature moves the mark to the one before (FreeCAD Body::removeObject).
      let tip = t.value.tip;
      if (tip && gone.includes(tip)) {
        const before = t.value.features.slice(0, t.value.features.indexOf(tip)).filter((id) => !gone.includes(id));
        tip = before[before.length - 1];
      }
      const { tip: _tip, ...rest } = t.value;
      await write(t.file, { ...rest, features, ...(tip ? { tip } : {}) } as unknown as Record<string, unknown>, by);
    }
    return rebuild(f.value.body, by, gone);
  };

  const move: H<"feature.move"> = async ({ feature, after, by }) => {
    const { data: d } = await ctx.open();
    const f = featureOf(d, feature);
    const t = treeOf(d, f.value.body);
    const order = t.value.features.map((id) => d.features.get(id)?.value).filter((x): x is Feature => !!x && !x.deleted);
    const { owners, sits } = linksOf(d, f.value.body, order);
    originalOf(d, f.value.body);
    const m = moveFeature(order, f.value.id, after ?? undefined, owners, sits);
    if ("error" in m) throw new Error(m.error);
    const kept = t.value.features.filter((id) => !m.order.includes(id)); // deleted ones stay out of the order
    await write(t.file, { ...node(t.value), features: [...m.order, ...kept.filter((id) => !d.features.get(id)?.value.deleted)] }, by);
    return rebuild(f.value.body, by, [f.value.id]);
  };

  const rollback: H<"body.rollback"> = async ({ body, to, by }) => {
    const { data: d } = await ctx.open();
    const t = treeOf(d, body);
    originalOf(d, body);
    if (to !== undefined) {
      const f = featureOf(d, to);
      if (f.value.body !== body) throw new Error(`${to} isn't a feature of ${body}`);
      to = f.value.id;
    }
    const last = t.value.features.filter((id) => !d.features.get(id)?.value.deleted).at(-1);
    const { tip: _tip, ...rest } = t.value;
    await write(t.file, { ...rest, ...(to && to !== last ? { tip: to } : {}) } as unknown as Record<string, unknown>, by);
    return rebuild(body, by, []);
  };

  /**
   * Keep or drop a proposal (D0033), with what it hangs on (Niulang D0083): keeping one also keeps the proposed
   * features it needs (Cube 20 sits on Cube 30: both kept); dropping a proposed add also drops the proposals that
   * sit on it, but only when asked (`withDependents`), and never a kept feature (that's a delete). The answer
   * says what else was kept or dropped (`decided`).
   */
  const decide: H<"feature.decide"> = async (a) => {
    // Both halves of a snap fit are kept or dropped together (Niulang 0252).
    const { data: d } = await ctx.open();
    const asked = a.feature ? [featureOf(d, a.feature).value.id] : [...d.features.values()].filter((f) => f.value.body === a.body && f.value.proposal && !f.value.deleted).map((f) => f.value.id);
    const waits = (id: string) => { const p = d.features.get(id)?.value.proposal; return !!p && !p.fields; }; // a tolerance alone is its own half's
    if (!a.keep) halvesToo(d, asked.filter((id) => d.features.get(id)?.value.proposal?.action === "add"), a.withDependents, "drop");
    const r = await decideOne(a);
    const did = r.decided.features;
    const halves = did.filter(waits).flatMap((id) => { const p = snapPartner(d, id); return p && !did.includes(p.id) && waits(p.id) ? [p.id] : []; });
    if (!halves.length) return r;
    for (const id of halves) await decideOne({ ...a, feature: id });
    return { ...view((await ctx.open()).data, r.body.id), refChanges: r.refChanges, changed: [...r.changed, ...halves], decided: { ...r.decided, features: [...r.decided.features, ...halves] } };
  };

  const decideOne: H<"feature.decide"> = async ({ feature, body, keep, words, withDependents, by }) => {
    if (isAgent(by) && !words?.trim()) throw new Error("only a person keeps or drops a proposal; an agent may record a person's decision with their words (`words`)");
    const { data: d } = await ctx.open();
    let ids = feature ? [featureOf(d, feature).value.id] : [...d.features.values()].filter((f) => f.value.body === body && f.value.proposal && !f.value.deleted).map((f) => f.value.id);
    if (!ids.length) throw new NotFound(feature ? `${feature} has no proposal` : `no proposals in ${body ?? "?"}`);
    const bodyId = d.features.get(ids[0]!)!.value.body;
    const t = treeOf(d, bodyId);
    const title = (id: string) => d.features.get(id)?.value.title ?? id;
    let also: string[] = [];
    let said = "";
    if (feature) {
      const id = ids[0]!;
      const p = d.features.get(id)!.value.proposal;
      if (!p) throw new Error(`${title(id)} has no proposal`);
      const live = t.value.features.map((x) => d.features.get(x)?.value).filter((x): x is Feature => !!x && !x.deleted);
      const { owners, sits } = linksOf(d, bodyId, live);
      const prop = (x: string) => d.features.get(x)?.value.proposal;
      if (keep) {
        // Only proposed adds are needed: a proposed edit or removal under it doesn't stop it being built.
        also = needs(live, id, owners, sits).filter((x) => prop(x)?.action === "add");
        if (also.length) said = `Keeping ${title(id)} also keeps ${listed(also.map(title))}, which it sits on.`;
      } else if (p.action === "add") {
        const deps = dependents(live, id, owners, sits);
        const kept = deps.filter((x) => !prop(x));
        if (kept.length) throw new Error(`Can't drop ${title(id)}: ${listed(kept.map(title))} ${kept.length === 1 ? "is" : "are"} kept and sit${kept.length === 1 ? "s" : ""} on it. Delete or move ${kept.length === 1 ? "it" : "them"} first.`);
        also = deps.filter((x) => prop(x));
        if (also.length && !withDependents) throw new Error(`Dropping ${title(id)} also drops ${listed(also.map(title))}, which sit${also.length === 1 ? "s" : ""} on it. Drop ${also.length === 1 ? "it" : "them"} too (withDependents), or keep ${title(id)}.`);
        if (also.length) said = `Dropping ${title(id)} also drops ${listed(also.map(title))}, which sit${also.length === 1 ? "s" : ""} on it.`;
      }
      const all = new Set([id, ...also]);
      ids = t.value.features.filter((x) => all.has(x));
    }
    let order = [...t.value.features];
    for (const id of ids) {
      const x = d.features.get(id)!;
      const p = x.value.proposal;
      if (!p) throw new Error(`${x.value.title} has no proposal`);
      const { proposal: _p, ...rest } = node(x.value);
      // Kept: its reasons are no longer proposals (D0098). Dropped edits restore `before`, which has the reasons as they were.
      const plain = { ...rest, reasons: x.value.reasons.map(({ proposed: _q, ...r }) => r), ...keepTolerances(x.value.tolerances) };
      const note = words?.trim() ? { note: `${keep ? "kept" : "dropped"} for the person: "${words.trim()}"` } : {};
      if (keep && p.action === "delete") {
        await write(x.file, { ...plain, deleted: { by, at: now() }, ...note }, by);
        order = order.filter((y) => y !== id);
      } else if (keep) {
        await write(x.file, { ...plain, ...note }, by);
      } else if (p.action === "add") {
        await write(x.file, { ...rest, deleted: { by, at: now() }, ...note }, by); // its reasons stay marked proposed: never kept
        order = order.filter((y) => y !== id);
      } else if (p.fields) {
        await write(x.file, { ...dropTolerances(x.value), ...note }, by); // only what was proposed goes back (Niulang 0246)
      } else if (p.action === "edit" && p.before) {
        await write(x.file, { ...p.before, ...note }, by);
      } else {
        // A dropped removal: the feature stays as it was, without the reasons that came with the removal, and without a
        // tolerance proposed before it (the one a person had holds again: nothing would be left to keep or drop it by).
        await write(x.file, { ...dropTolerances(x.value), ...note }, by);
      }
    }
    const { tip, ...rest } = t.value;
    const keepTip = tip && order.includes(tip) ? { tip } : {};
    await write(t.file, { ...rest, features: order, ...keepTip } as unknown as Record<string, unknown>, by);
    // Tolerances aren't shape (Niulang 0246): nothing to build when only they were proposed.
    const a = ids.every((id) => d.features.get(id)!.value.proposal?.fields) ? { ...view((await ctx.open()).data, bodyId), refChanges: [], changed: ids } : await rebuild(bodyId, by, ids);
    return { ...a, decided: { keep, features: ids, also, text: said } };
  };

  const get: H<"body.get"> = async ({ body, item }) => {
    const { data: d } = await ctx.open();
    const id = body ?? [...d.trees.values()].find((t) => t.item === item)?.value.body;
    if (!id) throw new NotFound(item ? `${item} has no 3D body yet. Any cell can have one: niulang_pad with this cell (or make_box with cell) starts it` : "say which body (or item)");
    return view(d, id);
  };

  const recompute: H<"body.recompute"> = async ({ body, by }) => {
    const { data: d } = await ctx.open();
    treeOf(d, body);
    return rebuild(body, by, []);
  };

  /** The pad (D0029) on top of the tree (D0031): a new pad fuses into the item's body; with `feature`, redoes it. */
  const pad: H<"pad"> = async ({ item, itemTitle, newPart, project, feature, title, sketch, length, length2, sideType, reversed, type, upTo, taper, taper2, onto, body, newBody, reason, by }) => {
    const plain = (type ?? "length") === "length";
    if (plain && length === undefined) throw new Error("a pad needs a length (or type to-next, or up-to-face with upTo)");
    const p = { ...(length !== undefined ? { length } : {}), ...(type ? { type } : {}), ...(upTo ? { upTo } : {}), ...(onto ? { onto } : {}), ...(taper !== undefined ? { taper } : {}), ...(taper2 !== undefined ? { taper2 } : {}), ...(length2 !== undefined ? { length2 } : {}), ...(sideType ? { sideType } : {}), ...(reversed !== undefined ? { reversed } : {}) };
    // The pad's own checks before anything is written (D0029): the sketch closes, the length isn't zero.
    const { data: d0 } = await ctx.open();
    if (typeof sketch === "string") {
      if (!d0.sketches.has(sketch)) throw new NotFound(`no sketch "${sketch}" (sketches: ${[...d0.sketches.keys()].join(", ") || "none"})`);
      ownSketch(d0, item, sketch);
    }
    profileOf(solvedSketch(d0, typeof sketch === "string" ? d0.sketches.get(sketch)!.value : parseSketch({ id: "check", ...(sketch as object) }), "the pad"));
    if (plain) padExtent({ ...p, length: length! });
    let a: BodyAnswer;
    if (feature) {
      const { data: d } = await ctx.open();
      const f = featureOf(d, feature);
      if (f.value.feature !== "pad") throw new Error(`${feature} is a ${f.value.feature}, not a pad`);
      a = await edit({ feature: f.value.id, set: { ...p, sketch, ...(title?.trim() ? { title: title.trim() } : {}) }, ...(reason ? { reason } : {}), by });
    } else {
      a = await add({ item, ...(itemTitle ? { itemTitle } : {}), ...(newPart ? { newPart } : {}), ...(project ? { project } : {}), ...(body ? { body } : {}), ...(newBody ? { newBody } : {}), feature: { feature: "pad", ...(title ? { title } : {}), sketch, ...p }, ...(reason ? { reason } : {}), by });
    }
    const id = a.changed[0]!;
    const row = a.features.find((r) => r.feature.id === id)!;
    if (row.status.status !== "ok") throw new Error(row.status.error ?? `the pad is ${row.status.status}`);
    const { data: after } = await ctx.open();
    const refs = row.refs.map((x) => NamedRef.parse(after.refs.get(x)!.value));
    return {
      feature: PadFeature.parse(row.feature), body: a.body, step: a.step,
      refs: refs.filter((x) => !x.lost), lost: refs.filter((x) => x.lost).map((x) => x.id),
      props: { volume: a.tree.result?.volume ?? 0, area: a.tree.result?.area ?? 0, solids: 1, faces: a.tree.result?.faces ?? 0, edges: a.tree.result?.edges ?? 0, vertices: a.tree.result?.vertices ?? 0, bbox: a.tree.result?.bbox ?? [[0, 0, 0], [0, 0, 0]], valid: a.tree.result?.status === "ok" },
      tree: a, ...(a.also ? { also: a.also } : {}), ...(a.onto ? { onto: a.onto } : {}),
    };
  };

  /**
   * A STEP file from the person's computer as a new part (batch 17 item 4, Niulang D0120): a new mechanical item in
   * a project (the one asked for, else its own, Niulang D0115) with the file as its body, as a STEP is (no feature
   * tree: the first direct edit starts one, D0049). `data` is the file's bytes in base64.
   */
  const stepImport: H<"step.import"> = async ({ item, title, project, file, data, path, unit, another, named, by }) => {
    // `path` (Niulang D0216, the agent's way): a .step / .stp file on this computer, absolute or in the knowledge base.
    let bytes: Uint8Array;
    if (path?.trim()) {
      const abs = resolve(ctx.root, path.trim());
      if (!/\.(step|stp|stl|obj|3mf)$/i.test(abs)) throw new Error(`${path} isn't a .step, .stp, .stl, .obj or .3mf file`);
      if (!existsSync(abs)) throw new Error(`no file ${path}${isAbsolute(path) ? "" : ` (relative paths are in the knowledge base, ${ctx.root})`}`);
      bytes = new Uint8Array(readFileSync(abs));
      file ||= abs;
    } else if (data !== undefined) bytes = new Uint8Array(Buffer.from(data, "base64"));
    else throw new Error("give the file (STEP, STL, OBJ or 3MF): path (a file on this computer) or data (its bytes, base64)");
    if (!bytes.length) throw new Error(`${file || "the file"} is empty`);
    // A mesh (Niulang 0242): read whole here, so a broken or crafted file is refused before anything is written.
    const format = meshFormatOf(file);
    const mesh = format ? await meshToImport(bytes, format, unit, file) : undefined;
    if (!mesh && !new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().startsWith("ISO-10303-21")) throw new Error(`${file || "the file"} isn't a STEP file (it doesn't start with ISO-10303-21)`);
    const base = file.replace(/^.*[\\/]/, "").replace(/\.(step|stp|stl|obj|3mf)$/i, "");
    const name = title?.trim() || base || "Imported part";
    let id = item?.trim() || slug(name);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`a new item's id is lowercase letters, digits and dashes ("${id}" isn't)`);
    // The very file somebody imported already (Qixi Q0101): their part is the one everybody works on. Not for a library's
    // part (it names its id), nor for whoever asks for one of their own.
    const hash = `${hashBytes(bytes)}${unit ? `-${unit}` : ""}`;
    let { data: d } = await ctx.open(); // nothing waits from the last look until the folder is made
    // Somebody is bringing it in this moment: then it is there.
    for (let busy; !item?.trim() && !another && (busy = comingIn(ctx.root, hash)); { data: d } = await ctx.open()) await busy;
    if (item?.trim() && d.items.has(id)) throw new Error(`item ${id} is taken`);
    const there = item?.trim() || another ? undefined : cellOfFiles(ctx.root, hash, name);
    if (there && named) throw new CellTaken(there); // a name was typed: said, and asked, not opened
    if (there) {
      const own = [...d.bodies.values()].filter((b) => b.item === there.cell), b = own.find((x) => x.value.id === `body-${there.cell}`) ?? own[0];
      return { item: there.cell, body: b?.value.id ?? "", step: b?.step ?? "", title: there.title, there };
    }
    const { also } = item?.trim() ? {} : cellsOfName(ctx.root, name, { project, as: "part" });
    if (!item?.trim()) id = idForName(ctx.root, d, name, id, project, "part");
    const made = item?.trim() ? undefined : newNamedDir(ctx.root, d, id, { ...(project ? { project } : {}), title: name, by, as: "part", hash });
    const dir = made?.dir ?? newItemDir(ctx.root, d, id, { ...(project ? { project } : {}), title: name, by });
    try {
      await write(cellReadmePath(dir), { ...newCellNode({ id, title: name }), ...(item?.trim() ? {} : { [IMPORTED_HASH]: hash }) }, by);
      const rel = `${importedStepPath(dir, slug(base || name)).replace(/\.step$/, "")}.${format ?? "step"}`;
      mkdirSync(join(ctx.root, dirOf(rel)), { recursive: true });
      ctx.touch?.(rel);
      writeFileSync(join(ctx.root, rel), bytes);
      const body = `body-${id}`;
      // The record first: it says the unit a mesh is read in.
      await write(`${rel}.json`, { id: body, kind: "mechanical-body", schemaVersion: mesh ? BODY_MESH_VERSION : 1, is: { body }, title: name, ...(mesh ? { mesh: mesh.source } : {}), units: "mm", stepHash: hashBytes(bytes), about: [{ item: id }] }, by);
      meshNow(rel); // the 3D view's mesh, made in the mesh thread while the answer goes back (batch 41 m1)
      return { item: id, body, step: rel, title: name, ...(mesh ? { mesh: mesh.about } : {}), ...(also ? { also } : {}) };
    } finally {
      made?.end(); // whole: whoever brings in the same file meanwhile gets this one
    }
  };

  const commands = {
    "body.get": get, "feature.add": add, "feature.edit": edit, "feature.rename": rename, "feature.suppress": suppress,
    "feature.delete": del, "feature.move": move, "body.rollback": rollback, "feature.decide": decide, "body.recompute": recompute, pad,
    "body.import": ({ body, by }) => importBody(body, by), "step.import": stepImport, "body.exact": exact,
  } satisfies { [M in keyof Methods]?: H<M> };
  // Not a method: the host calls it when a part opens with its derived output missing (e18). Not enumerable, so
  // spreading the commands into the handlers leaves it out.
  Object.defineProperty(commands, "isBuilding", { enumerable: false, value: (body: string) => building.has(body) || [...builds.keys()].some((k) => k.startsWith(`${body}\u0000`)) });
  Object.defineProperty(commands, "warmItem", { enumerable: false, value: warmItem });
  return Object.defineProperty(commands, "rebuildDerived", { enumerable: false, value: (body: string, open?: BodyContext["open"]) => buildNow(body, DERIVED_REBUILDER, [], true, open) }) as typeof commands & { rebuildDerived(body: string, open?: BodyContext["open"]): Promise<BodyAnswer>; isBuilding(body: string): boolean; warmItem(item: string): Promise<number> };
}

/** Who a rebuild of derived output on open is recorded as (only derived files are written by it). */
export const DERIVED_REBUILDER = "niulang (rebuilt on open)";
