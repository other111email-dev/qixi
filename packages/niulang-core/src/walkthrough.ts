/**
 * A walkthrough of an assembly in 3D (batch 46 item 12, Niulang 0260): steps played like slides in its 3D view, as
 * Zhinü plays a schematic's (Zhinü D0193). A step has words, the parts it is about, the parts already in place, how it is
 * shown (put together, its parts apart, or an exploded view) and an angle.
 *
 *  - **Stored** as a knowledge node of the assembly's cell, kind `assembly-walkthrough`, its own `schemaVersion`, in
 *    `knowledge/answers.jsonl` beside Zhinü's walkthroughs. Its own kind, because a schematic's steps point at anchors on
 *    a sheet: an older Zhinü reading these as `walkthrough` would drop what it doesn't know.
 *  - **Only shown.** Where parts go while it plays is worked out here (`stepPose`) and never written to the assembly.
 *  - **Nothing made up.** A draft (`draftSteps`) says what the mates say and leaves the rest blank; the order it goes in
 *    follows the mates and is said to. Whatever a person didn't write is `proposed` until a person keeps it.
 *  - **It builds up, or it explains** (`order`, batch 49 item 9). `build`: every part lies beside the assembly until its
 *    step, then goes in; the finished thing comes last (walkthrough-build.ts). `explain`: the finished assembly, a step's
 *    parts lit, the rest faint; what every walkthrough was before v2.
 *  - **Parts change.** Each step keeps what its parts were when it was written (`was`); `stepIssues` says in words what is
 *    different now, so a step never shows something wrong without saying so.
 *
 * Portable (Zhinü D0019).
 */
import { StepWords } from "@zhinu/core";
import { z } from "zod";
import type { AssemblyView } from "./api.ts";
import { explodedTransforms, type ExplodedView } from "./explode.ts";
import { Provenance, type Transform, type Vec3 } from "./format.ts";
import { add, axisAngle, cross, dot, len, norm, scale, sub } from "./geom.ts";
import { sideWords, joined, cameFrom, type OrderIssue } from "./walkthrough-build.ts";
import { activeMates, dirOfGeom, endWorld, type MateDraftWithId, movedWith } from "./mates.ts";

/** 2 (batch 49 item 9): `order`, and each step's `way`. */
export const WALKTHROUGH_SCHEMA_VERSION = 2;
export const WALKTHROUGH_KIND = "assembly-walkthrough";

const V3 = z.tuple([z.number(), z.number(), z.number()]);
const TransformZ = z.object({ translate: V3, rotate: z.tuple([z.number(), z.number(), z.number(), z.number()]) });

/**
 * A shape in a few numbers, to say later whether it changed: how many faces, their area, and `print`: eight sums that
 * every face adds its place and size to alike (`facePrint`), so a small hole counts as much on a large plate as on a
 * small one, and the faces' order doesn't matter.
 */
export const ShapeMark = z.object({ faces: z.number(), area: z.number(), print: z.array(z.number()) });
export type ShapeMark = z.infer<typeof ShapeMark>;

/** What a part was when a step about it was written. */
export const PartMark = z.looseObject({ alias: z.string(), item: z.string(), title: z.string().optional(), shape: ShapeMark.optional(), place: TransformZ.optional(), /** A sub-assembly: the cells in it, sorted; its `shape` is then all of theirs, each where it is in there. */ inside: z.array(z.string()).optional() });
export type PartMark = z.infer<typeof PartMark>;

export const WalkStep = StepWords.extend({
  id: z.string(),
  /** The parts it is about (instance ids); none: the whole assembly. */
  parts: z.array(z.string()).default([]),
  /** The parts already in place. Absent: those of the steps before it, so moving a step keeps it right. */
  placed: z.array(z.string()).optional(),
  /** together: where they belong; apart: its parts stand off from there; exploded: one of the assembly's exploded views. */
  state: z.enum(["together", "apart", "exploded"]).default("together"),
  /** apart: which way (assembly directions) and how far (mm). Blank: worked out for showing it, and said to be. */
  direction: V3.optional(),
  distance: z.number().positive().optional(),
  /** exploded: which view (its id). */
  exploded: z.string().optional(),
  /**
   * build: what the clash check said of the way in when the step was written. `found`: the side it can come from, used
   * where no `direction` is given; `blocked`: the parts in the way, then `free` (another side) or `before` (free had
   * these not been there yet, from `side` when that isn't the step's own); `unchecked`: why nothing is said, or with `blocked` why not whether parts put in too early shut it. `key`: what was checked (`wayKey`).
   */
  way: z.looseObject({ key: z.string(), found: V3.optional(), blocked: z.array(z.string()).optional(), free: V3.optional(), before: z.boolean().optional(), side: V3.optional(), unchecked: z.string().optional() }).optional(),
  /** Where it is looked at from: a direction from the assembly to the eye. Blank: the angle stays as it is. */
  look: V3.optional(),
  /** Its parts as they were when it was written, by instance id. */
  was: z.record(z.string(), PartMark).default({}),
  /** The mates a drafted step says something about. */
  mates: z.array(z.object({ id: z.string(), title: z.string() })).optional(),
}).loose();
export type WalkStep = z.infer<typeof WalkStep>;

const Who = z.looseObject({ by: z.string(), kind: z.enum(["human", "agent"]), model: z.string().optional() });
export type Who = z.infer<typeof Who>;

export const AssemblyWalkthrough = z.looseObject({
  id: z.string(),
  kind: z.literal(WALKTHROUGH_KIND),
  schemaVersion: z.literal(WALKTHROUGH_SCHEMA_VERSION),
  title: z.string(),
  /** build: put together step by step; explain: the finished assembly, explained. */
  order: z.enum(["build", "explain"]),
  /** The assembly's cell. */
  assembly: z.string(),
  /** Set until a person keeps it: who proposed it, and whether it was drafted from the mates. */
  proposed: z.object({ by: z.string(), from: z.enum(["mates", "agent"]) }).optional(),
  /** Who made it, and everyone who wrote or changed what it says since; keeping it or a new version never rewrites these. */
  madeBy: Who.optional(),
  writers: z.array(Who).default([]),
  /** Its first steps were drafted from the mates. */
  drafted: z.boolean().optional(),
  /** The person who kept it, last. */
  keptBy: z.looseObject({ by: z.string(), at: z.string() }).optional(),
  steps: z.array(WalkStep).default([]),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type AssemblyWalkthrough = z.infer<typeof AssemblyWalkthrough>;

/**
 * One as it is stored, of this version. v1 had no `order`: a draft from the mates nobody changed or kept was meant as one to
 * build in; the others, a person's or an agent's words among them, are shown as they always were. It is stored as v2 when it is next changed.
 */
export function readWalkthrough(n: Record<string, unknown>) {
  const bare = n["drafted"] === true && !n["keptBy"] && !(Array.isArray(n["writers"]) && n["writers"].length);
  return AssemblyWalkthrough.safeParse(n["schemaVersion"] === 1 ? { ...n, schemaVersion: 2, order: bare ? "build" : "explain" } : n);
}

/** A step as given (a form, an agent): parts by id or name. In a change, null takes a value away. */
export interface WalkStepDraft {
  title?: string | null;
  text?: string;
  bullets?: string[] | null;
  parts?: string[];
  /** In a change: parts to put in or take out, whatever the step has by then (two quick clicks are two changes). */
  withParts?: string[];
  withoutParts?: string[];
  placed?: string[] | null;
  state?: WalkStep["state"];
  direction?: Vec3 | null;
  distance?: number | null;
  exploded?: string | null;
  look?: Vec3 | null;
}

/** What is different about a step since it was written, in words. */
export interface WalkIssue { kind: "removed" | "renamed" | "swapped" | "shape" | "moved" | "mate" | "view"; part?: string; text: string }

/** A walkthrough as `walkthrough.get` answers it: with what changed under each step, and the parts no step is about. */
export interface WalkthroughView { walkthrough: AssemblyWalkthrough; issues: WalkIssue[][]; /** build: what doesn't fit in the order, by step. */ order: OrderIssue[][]; unused: string[] }

type Inst = { id: string; alias: string; transform: Transform; in?: string | undefined };

/** The part placed in the assembly itself that `id` is, or sits in. */
export function topOf(instances: readonly { id: string; in?: string | undefined }[], id: string): string {
  let cur = id;
  for (let k = 0; k < 32; k++) {
    const up = instances.find((i) => i.id === cur)?.in;
    if (!up) return cur;
    cur = up;
  }
  return cur;
}

// ── What a part was ───────────────────────────────────────────────────────────────────────────────────────

/** The eight waves of a print: how fast each runs along x, y, z (rad/mm) and the area's logarithm. No common factor, so a move one misses, others see. */
const WAVES: readonly [number, number, number, number][] = [[1.13, 0.47, 0.71, 3.1], [-0.59, 1.27, 0.83, 4.3], [0.89, -0.97, 1.09, 5.3], [0.37, 0.67, -1.31, 6.1], [2.03, 1.51, 0.43, 7.3], [-1.61, 0.53, 1.93, 8.9], [0.73, -2.11, -0.61, 9.7], [1.39, 1.79, -1.69, 11.3]];

/** A shape's mark from its faces (area mm², centre). */
export function shapeMark(faces: readonly { area: number; centroid: Vec3 }[]): ShapeMark | undefined {
  const area = faces.reduce((s, f) => s + f.area, 0);
  if (!faces.length || !(area > 0)) return undefined;
  const print = WAVES.map(([x, y, z, a]) => Number(faces.reduce((s, f) => s + Math.cos(f.centroid[0] * x + f.centroid[1] * y + f.centroid[2] * z + Math.log(Math.max(f.area, 1e-6)) * a), 0).toFixed(4)));
  return { faces: faces.length, area: Number(area.toFixed(3)), print };
}

/** The same shape. The margin is for the last digits of a file saved again (a few µm), a little more with thousands of faces; it doesn't grow with the part. FITTED. */
export function sameShape(a: ShapeMark, b: ShapeMark): boolean {
  const near = 0.01 * Math.max(1, Math.sqrt(a.faces / 1000));
  return a.faces === b.faces && Math.abs(a.area - b.area) <= Math.max(0.01, 1e-4 * a.area) && a.print.length === b.print.length && a.print.every((x, k) => Math.abs(x - b.print[k]!) <= near);
}

const samePlace = (a: Transform, b: Transform) => len(sub(a.translate, b.translate)) < 0.01 && Math.abs(a.rotate.reduce((s, x, k) => s + x * b.rotate[k]!, 0)) > 1 - 1e-7;

/** What changed since `step` was written: its parts, the mates it was drafted from, its exploded view. */
export function stepIssues(step: WalkStep, now: Readonly<Record<string, PartMark>>, more: { mates?: readonly { id: string; title: string; suppressed?: boolean }[]; exploded?: readonly { id: string }[] } = {}): WalkIssue[] {
  const out: WalkIssue[] = [];
  for (const id of [...new Set([...step.parts, ...(step.placed ?? [])])]) {
    const was = step.was[id], is = now[id];
    const name = was?.alias ?? id;
    if (!is) {
      out.push({ kind: "removed", part: id, text: `${name} isn't in the assembly any more.` });
      continue;
    }
    if (!was) continue;
    if (was.alias !== is.alias) out.push({ kind: "renamed", part: id, text: `${was.alias} is called ${is.alias} now.` });
    if (was.item !== is.item) out.push({ kind: "swapped", part: id, text: `${is.alias} is another part now: ${is.title ?? is.item}, not ${was.title ?? was.item}.` });
    else if (was.inside && is.inside && was.inside.join("\n") !== is.inside.join("\n")) out.push({ kind: "shape", part: id, text: `${is.alias} has other parts in it now.` });
    else if (was.shape && is.shape && !sameShape(was.shape, is.shape)) out.push({ kind: "shape", part: id, text: is.inside ? `Something in ${is.alias} has another shape or place now.` : `${is.alias} has another shape now.` });
    if (step.parts.includes(id) && was.place && is.place && !samePlace(was.place, is.place)) out.push({ kind: "moved", part: id, text: `${is.alias} is in another place now.` });
  }
  if (more.mates) for (const m of step.mates ?? []) {
    const is = more.mates.find((x) => x.id === m.id);
    if (!is) out.push({ kind: "mate", text: `The mate ${m.title} it was drafted from is gone.` });
    else if (is.suppressed) out.push({ kind: "mate", text: `The mate ${m.title} it was drafted from is off now.` });
  }
  if (step.state === "exploded" && more.exploded && !more.exploded.some((v) => v.id === step.exploded)) out.push({ kind: "view", text: "Its exploded view is gone, so it is shown put together." });
  return out;
}

/** The parts already in place at a step: the step's own list, else those of the steps before it. */
export function placedAt(steps: readonly WalkStep[], k: number): string[] {
  const s = steps[k];
  if (!s) return [];
  if (s.placed) return s.placed.filter((x) => !s.parts.includes(x));
  return [...new Set(steps.slice(0, k).flatMap((x) => [...(x.placed ?? []), ...x.parts]))].filter((x) => !s.parts.includes(x));
}

// ── Where parts are shown ─────────────────────────────────────────────────────────────────────────────────

/** A box in assembly mm. */
export interface Box3 { min: Vec3; max: Vec3 }
export const unionBox = (a: Box3 | undefined, b: Box3): Box3 => (a ? { min: a.min.map((x, k) => Math.min(x, b.min[k]!)) as Vec3, max: a.max.map((x, k) => Math.max(x, b.max[k]!)) as Vec3 } : b);
const mid = (b: Box3): Vec3 => scale(add(b.min, b.max), 0.5);

/**
 * Where a step's parts are shown (only shown: nothing is written). `boxes`: each part's box where the assembly has it.
 * Parts left out are where the assembly has them. A sub-assembly takes its parts along.
 */
export function stepPose(instances: readonly Inst[], boxes: Readonly<Record<string, Box3>>, step: Pick<WalkStep, "state" | "parts" | "direction" | "distance" | "exploded">, views: readonly ExplodedView[] = []): Record<string, Transform> {
  const shift = new Map<string, Vec3>();
  if (step.state === "exploded") {
    const view = views.find((v) => v.id === step.exploded);
    if (view) for (const [id, t] of Object.entries(explodedTransforms(instances, view))) shift.set(id, sub(t.translate, instances.find((i) => i.id === id)!.transform.translate));
  } else if (step.state === "apart") {
    const here = step.parts.filter((id) => instances.some((i) => i.id === id));
    const all = Object.values(boxes).reduce<Box3 | undefined>((a, b) => unionBox(a, b), undefined);
    const dir = step.direction && len(step.direction) > 1e-9 ? norm(step.direction) : outward(here.reduce<Box3 | undefined>((a, id) => (boxes[id] ? unionBox(a, boxes[id]!) : a), undefined), all);
    const far = step.distance ?? (all ? Math.max(5, len(sub(all.max, all.min)) / 2) : 50);
    for (const id of here) shift.set(id, scale(dir, far));
  }
  const out: Record<string, Transform> = {};
  for (const [id, by] of shift) for (const x of movedWith(instances, [id])) {
    // A part that has a move of its own and sits in one that moves: both.
    const own = instances.find((i) => i.id === x);
    if (!own) continue;
    const at = out[x] ?? own.transform;
    out[x] = { translate: add(at.translate, by), rotate: at.rotate };
  }
  return out;
}

/** Straight out from the assembly's middle towards a part, along the axis it is most to; up when it is in the middle. */
export function outward(part: Box3 | undefined, all: Box3 | undefined): Vec3 {
  if (!part || !all) return [0, 0, 1];
  const v = sub(mid(part), mid(all)), k = [0, 1, 2].reduce((a, b) => (Math.abs(v[b]!) > Math.abs(v[a]!) + 1e-6 ? b : a), 2);
  if (Math.abs(v[k]!) < 0.02 * len(sub(all.max, all.min))) return [0, 0, 1];
  return [0, 1, 2].map((i) => (i === k ? Math.sign(v[k]!) : 0)) as Vec3;
}

/** Everything a walkthrough shows, at every step: what its view must hold. */
export function walkthroughBox(instances: readonly Inst[], boxes: Readonly<Record<string, Box3>>, steps: readonly WalkStep[], views: readonly ExplodedView[] = []): Box3 | undefined {
  let box: Box3 | undefined;
  for (const b of Object.values(boxes)) box = unionBox(box, b);
  for (const s of steps) for (const [id, t] of Object.entries(stepPose(instances, boxes, s, views))) {
    const b = boxes[id], own = instances.find((i) => i.id === id);
    if (!b || !own) continue;
    const by = sub(t.translate, own.transform.translate);
    box = unionBox(box, { min: add(b.min, by), max: add(b.max, by) });
  }
  return box;
}

const corners = (b: Box3): Vec3[] => [b.min[0], b.max[0]].flatMap((x) => [b.min[1], b.max[1]].flatMap((y) => [b.min[2], b.max[2]].map((z) => [x, y, z] as Vec3)));

/** How far the camera stands from the box's middle, looking from `dir` with `up`, so every corner is inside the view (fov: degrees, top to bottom). `margin`: the part of the half view left free. */
export function fitDistance(box: Box3, dir: Vec3, up: Vec3, fov: number, aspect: number, margin = 0.08): number {
  const back = norm(dir);
  let right = cross(up, back);
  if (len(right) < 1e-6) right = cross(Math.abs(back[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], back);
  right = norm(right);
  const over = cross(back, right), c = mid(box);
  const v = Math.tan((fov * Math.PI) / 360) * (1 - margin), h = v * aspect;
  let d = 0;
  for (const p of corners(box)) {
    const r = sub(p, c);
    d = Math.max(d, dot(r, back) + Math.max(Math.abs(dot(r, right)) / h, Math.abs(dot(r, over)) / v));
  }
  return Math.max(d, 1e-3);
}

/** Is every corner of the box inside the view of a camera there? */
export function boxInView(box: Box3, cam: { position: Vec3; target: Vec3; up: Vec3 }, fov: number, aspect: number): boolean {
  const back = norm(sub(cam.position, cam.target));
  let right = cross(cam.up, back);
  if (len(right) < 1e-6) return false;
  right = norm(right);
  const over = cross(back, right), v = Math.tan((fov * Math.PI) / 360), h = v * aspect;
  return corners(box).every((p) => {
    const r = sub(p, cam.position), deep = -dot(r, back);
    return deep > 0 && Math.abs(dot(r, right)) <= h * deep && Math.abs(dot(r, over)) <= v * deep;
  });
}

// ── A first draft ─────────────────────────────────────────────────────────────────────────────────────────

export type DraftedStep = Omit<WalkStep, "id" | "was">;

/**
 * The groups of a first draft, in an order the mates allow: the grounded part (else the largest by its `shape`, else the first),
 * then what is mated to what is in place, ring by ring; equal parts held the same way together; last what no mate joins to
 * those, each by itself or with what it is mated to.
 */
export function draftGroups(view: AssemblyView, matesIn: readonly MateDraftWithId[], shape: (id: string) => ShapeMark | undefined = () => undefined): { base: string[]; groups: string[][] } {
  const tops = view.instances.filter((i) => !i.in);
  if (!tops.length) return { base: [], groups: [] };
  const joins = joined(view, matesIn), area = (id: string) => shape(id)?.area ?? 0;
  // Equal parts: the same body, or as many faces with the same area (bodies of one design, each drawn where it goes).
  const kind = (i: (typeof tops)[number]) => { const s = shape(i.id); return s ? `${s.faces} faces, ${s.area.toPrecision(5)} mm²` : `${i.view.item.id} ${i.body ?? ""}`; };
  const grounded = groundedIn(view, matesIn);
  const base = grounded.length ? grounded : [tops.reduce((a, b) => (area(b.id) > area(a.id) ? b : a)).id];
  const placed = new Set(base), groups: string[][] = [];
  for (;;) {
    const ring = tops.filter((i) => !placed.has(i.id)).map((i) => ({ i, with: joins.filter((j) => (j.a === i.id && placed.has(j.b)) || (j.b === i.id && placed.has(j.a))) })).filter((x) => x.with.length);
    if (!ring.length) break;
    const same = new Map<string, string[]>();
    for (const x of ring) {
      const dir = comesOff(view, x.i.id, x.with);
      const on = [...new Set(x.with.map((j) => (j.a === x.i.id ? j.b : j.a)))].sort();
      const key = JSON.stringify([kind(x.i), on, x.with.map((j) => j.m.mate).sort(), dir?.map((v) => Math.round(v * 100) / 100 + 0)]);
      same.set(key, [...(same.get(key) ?? []), x.i.id]);
    }
    groups.push(...same.values());
    for (const x of ring) placed.add(x.i.id);
  }
  for (const { id } of tops) {
    if (placed.has(id)) continue;
    const island = [id];
    for (const x of island) for (const j of joins) for (const y of j.a === x ? [j.b] : j.b === x ? [j.a] : []) if (!island.includes(y)) island.push(y);
    groups.push(island);
    for (const x of island) placed.add(x);
  }
  return { base, groups };
}

/** The parts its mates hold still, whatever else is there. */
export const groundedIn = (view: AssemblyView, mates: readonly MateDraftWithId[]) => [...new Set(activeMates(mates).filter((m) => m.mate === "ground").map((m) => topOf(view.instances, m.a.instance)))].filter((id) => view.instances.some((i) => i.id === id && !i.in));

/**
 * A first draft of the steps from the mates that hold and the parts there are (`draftGroups`, or those groups in another
 * order). Which side a part comes from is read from its mates (a face's direction), and left blank where they don't say.
 * The text says only which mates there are: no order of work, tool or torque is known.
 */
export function draftSteps(view: AssemblyView, matesIn: readonly MateDraftWithId[], { base, groups } = draftGroups(view, matesIn)): DraftedStep[] {
  if (!base.length) return [];
  const inst = (id: string) => view.instances.find((i) => i.id === id)!, alias = (id: string) => inst(id).alias;
  const joins = joined(view, matesIn), placed = new Set(base);
  const out: DraftedStep[] = [{ title: base.map(alias).join(", "), text: groundedIn(view, matesIn).length ? "Held still in the assembly." : "", parts: base, state: "together" }];
  for (const ids of groups) {
    const held = joins.filter((j) => (ids.includes(j.a) && placed.has(j.b)) || (ids.includes(j.b) && placed.has(j.a)));
    const title = ids.length > 1 && ids.every((id) => inst(id).view.item.id === inst(ids[0]!).view.item.id && inst(id).body === inst(ids[0]!).body) ? `${inst(ids[0]!).view.item.title} × ${ids.length}` : ids.map(alias).join(", ");
    for (const id of ids) placed.add(id);
    if (!held.length) {
      out.push({ title, text: `No mate joins ${ids.length > 1 ? "these" : "it"} to the parts before.`, parts: ids, state: "together" });
      continue;
    }
    const dirs = ids.map((id) => comesOff(view, id, held.filter((j) => j.a === id || j.b === id)));
    const dir = dirs[0] && dirs.every((d) => d && dot(d, dirs[0]!) > 0.99) ? dirs[0] : undefined;
    const to = [...new Set(held.map((j) => (ids.includes(j.a) ? j.b : j.a)))];
    out.push({
      title,
      text: `Mated to ${to.map(alias).join(", ")}: ${held.map((j) => `${j.m.title} (${j.m.mate})`).join("; ")}.`,
      parts: ids, state: "apart", ...(dir ? { direction: dir } : {}),
      mates: held.map((j) => ({ id: j.m.id, title: j.m.title })),
    });
  }
  return out;
}

/** Which way a part comes off what is in place: along the face it sits on, when its mates have one and their axes agree. An axis alone runs both ways, so it says none. */
export function comesOff(view: AssemblyView, id: string, joins: readonly { m: MateDraftWithId; a: string; b: string }[]): Vec3 | undefined {
  const faces: Vec3[] = [], axes: Vec3[] = [];
  for (const j of joins) {
    try {
      const mine = endWorld(view, j.a === id ? j.m.a : j.m.b!), other = endWorld(view, j.a === id ? j.m.b! : j.m.a);
      if (other.kind === "axis" || mine.kind === "axis") { if (["concentric", "insert"].includes(j.m.mate)) axes.push(dirOfGeom(other.kind === "axis" ? other : mine)); }
      // Face on face: off along the other's face. Faces the same way (flush) say nothing about it.
      else if (other.kind === "plane" && mine.kind === "plane" && dot(other.n, mine.n) < -0.99) faces.push(other.n);
    } catch { /* an end that isn't there now says nothing */ }
  }
  if (axes.length) {
    const face = axes.every((v) => axisAngle(v, axes[0]!) < 1) ? faces.find((f) => axisAngle(f, axes[0]!) < 1) : undefined;
    return face && tidy(face);
  }
  if (!faces.length || !faces.every((f) => dot(f, faces[0]!) > 0.99)) return undefined;
  return tidy(faces[0]!);
}

/** A direction without the last digits' noise (1e-17 for 0). */
const tidy = (v: Vec3): Vec3 => norm(v).map((x) => Number(x.toFixed(6)) + 0) as Vec3;

// ── In words ──────────────────────────────────────────────────────────────────────────────────────────────

/** The label of a walkthrough nobody kept yet, on screen and to an agent. */
export const proposedWords = (w: Pick<AssemblyWalkthrough, "proposed">): string | undefined =>
  w.proposed ? (w.proposed.from === "mates" ? "Proposed from the mates, not checked. The order follows the mates; it may not be the order to build in." : `Proposed by ${w.proposed.by}, not checked.`) : undefined;

/** Whose words they are, and who kept them: keeping doesn't make them the keeper's. */
export function creditWords(w: Pick<AssemblyWalkthrough, "writers" | "drafted" | "keptBy">): string {
  const names = [...new Set(w.writers.map((x) => x.by))];
  const t = [...(w.drafted ? ["drafted from the mates"] : []), ...(names.length ? [`${w.drafted ? "changed " : ""}by ${names.join(", ")}`] : []), ...(w.keptBy && !(names.length === 1 && names[0] === w.keptBy.by && !w.drafted) ? [`kept by ${w.keptBy.by}`] : [])].join(", ");
  return t && t[0]!.toUpperCase() + t.slice(1);
}

/** A walkthrough for an agent or a terminal: each step, how it is shown, and what changed under it. */
export function walkthroughText(v: WalkthroughView, alias: (id: string) => string = (x) => x): string {
  const w = v.walkthrough, p = proposedWords(w);
  const names = (s: WalkStep, ids: readonly string[]) => ids.map((id) => { const a = alias(id); return a === id ? (s.was[id]?.alias ?? id) : a; }).join(", ");
  const seen = new Set<string>(w.steps.find((s) => s.parts.length)?.placed);
  const lines = w.steps.map((s, k) => {
    const fresh = s.parts.filter((id) => !seen.has(id));
    for (const id of s.parts) seen.add(id);
    const from = cameFrom(s);
    const how = w.order === "build" && s.state !== "exploded" ? (!s.parts.length ? (k === 0 ? "laid out beside each other" : "as it is by then") : !fresh.length ? "in place already, lit" : `${from ? `in from ${sideWords(from)}${s.direction ? "" : " (found free)"}` : k === w.steps.findIndex((x) => x.parts.length) ? "stands there first" : "no side given or found"}${s.distance ? `, from ${s.distance} mm off` : ""}`) : s.state === "apart" ? `apart${s.direction ? ` along ${sideWords(s.direction)}` : ""}${s.distance ? ` ${s.distance} mm` : ""}` : s.state === "exploded" ? `exploded view ${s.exploded ?? "(none named)"}` : "together";
    return [`${k + 1}. [${s.id}] ${s.title ? `${s.title}: ` : ""}${s.text || "(no text)"}`, `   ${s.parts.length ? `${w.order === "build" && fresh.length ? "Goes in" : "About"}: ${names(s, s.parts)}` : "About: the whole assembly"}; ${how}${s.look ? `; looked at from ${sideWords(s.look)}` : ""}.`,
      ...(s.bullets ?? []).map((b) => `   - ${b}`), ...(v.issues[k] ?? []).map((i) => `   CHANGED SINCE: ${i.text}`), ...(v.order[k] ?? []).map((i) => `   DOESN'T FIT: ${i.text}`), ...(w.order === "build" && s.way?.unchecked ? [`   Way in not checked${s.way.blocked ? " to the end" : ""}: ${s.way.unchecked}`] : [])].join("\n");
  });
  return [`${w.title} (${w.id}), ${w.steps.length} step${w.steps.length === 1 ? "" : "s"}, ${w.order === "build" ? "building it up" : "explaining it finished"}.${p ? ` ${p}` : ""}${!p && creditWords(w) ? ` ${creditWords(w)}.` : ""}`, ...lines, ...(v.unused.length ? [`In no step: ${v.unused.map(alias).join(", ")}.${w.order === "build" ? " They stay beside it to the end." : ""}`] : [])].join("\n");
}
