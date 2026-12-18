/**
 * Exploded views of an assembly (batch 20 item D, Niulang D0172): named views, each a list of steps; a step moves
 * some of the assembly's instances `distance` mm along `direction`, after the steps before it. Stored next to the
 * assembly in `views/assembly/explode.json` (kind "exploded-view", its own schemaVersion 1), apart from assembly.json so
 * an assembly read by an older build is unchanged. The mates and stored positions are never touched: an exploded
 * view is only how the assembly is shown (and drawn, item E), on top of where the parts are.
 *
 * Portable (Zhinü D0019).
 */
import { z } from "zod";
import { Provenance, type Transform, type Vec3 } from "./format.ts";

export const EXPLODE_SCHEMA_VERSION = 1;

const V3 = z.tuple([z.number(), z.number(), z.number()]);

/** One step: these instances (ids), moved `distance` mm along `direction` (any length; made unit). */
export const ExplodeStep = z.object({
  id: z.string(),
  title: z.string().optional(),
  instances: z.array(z.string()).min(1),
  direction: V3,
  distance: z.number(),
});
export type ExplodeStep = z.infer<typeof ExplodeStep>;

export const ExplodedView = z.object({
  id: z.string(),
  kind: z.literal("exploded-view"),
  schemaVersion: z.literal(EXPLODE_SCHEMA_VERSION),
  /** The assembly's item id. */
  assembly: z.string(),
  title: z.string().default("Exploded"),
  steps: z.array(ExplodeStep).default([]),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type ExplodedView = z.infer<typeof ExplodedView>;

/** A step as given (by the agent or a form): instances by id or alias, no id yet. */
export type ExplodeStepDraft = { title?: string; instances: string[]; direction: Vec3; distance: number };

const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  if (!(l > 1e-12)) throw new Error("a step's direction has no length");
  return [v[0] / l, v[1] / l, v[2] / l];
};

/**
 * Each moved instance's placement with the view's first `upTo` steps applied (all by default), the step at `upTo`
 * by `fraction` of its distance (for showing it part way, 0..1). Instances no step moves are left out.
 */
export function explodedTransforms(instances: readonly { id: string; transform: Transform }[], view: Pick<ExplodedView, "steps">, upTo = view.steps.length, fraction = 0): Record<string, Transform> {
  const shift = new Map<string, Vec3>();
  view.steps.forEach((s, k) => {
    const f = k < upTo ? 1 : k === upTo ? fraction : 0;
    if (!f) return;
    const d = unit(s.direction);
    for (const id of s.instances) {
      const t = shift.get(id) ?? [0, 0, 0];
      shift.set(id, [t[0] + d[0] * s.distance * f, t[1] + d[1] * s.distance * f, t[2] + d[2] * s.distance * f]);
    }
  });
  const out: Record<string, Transform> = {};
  for (const i of instances) {
    const t = shift.get(i.id);
    if (!t) continue;
    out[i.id] = { translate: [i.transform.translate[0] + t[0], i.transform.translate[1] + t[1], i.transform.translate[2] + t[2]], rotate: i.transform.rotate };
  }
  return out;
}

/**
 * An exploded view made for you (the agent's or a key's first try): every instance but the one nearest the middle moves
 * straight out from the middle of the assembly (its instances' places, or their boxes' centres when given), the farther
 * ones further, `distance` mm for the nearest and in proportion beyond it; instances on top of the middle go up (+z)
 * one after another. One step per instance, nearest first, so stepping through takes the outer ones off last.
 */
export function autoExplodeSteps(instances: readonly { id: string; transform: Transform; centre?: Vec3 }[], distance: number): ExplodeStep[] {
  if (instances.length < 2) return [];
  const at = (i: (typeof instances)[number]): Vec3 => i.centre ?? i.transform.translate;
  const mid = [0, 1, 2].map((k) => instances.reduce((s, i) => s + at(i)[k]!, 0) / instances.length) as Vec3;
  const far = instances.map((i) => {
    const p = at(i);
    const v: Vec3 = [p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]];
    return { i, v, r: Math.hypot(v[0], v[1], v[2]) };
  }).sort((a, b) => a.r - b.r || a.i.id.localeCompare(b.i.id));
  // far[0], nearest the middle, stays put.
  const rest = far.slice(1);
  const r0 = rest.find((x) => x.r > 1e-6)?.r ?? 1;
  let up = 0;
  return rest.map((x, k) => {
    const flat = x.r <= 1e-6;
    if (flat) up++;
    return { id: `s${k + 1}`, instances: [x.i.id], direction: flat ? [0, 0, 1] : x.v, distance: flat ? distance * up : distance * Math.max(1, x.r / r0) } satisfies ExplodeStep;
  });
}

/** An exploded view in words, with the instances' aliases. */
export function explodeWords(view: Pick<ExplodedView, "title" | "steps">, alias: (id: string) => string = (x) => x): string {
  if (!view.steps.length) return `${view.title}: no steps yet.`;
  const dir = (d: Vec3) => {
    const u = unit(d);
    const names = ["x", "y", "z"];
    const k = u.findIndex((x) => Math.abs(Math.abs(x) - 1) < 1e-9);
    return k >= 0 ? `${u[k]! > 0 ? "+" : "−"}${names[k]}` : `(${u.map((x) => +x.toFixed(3)).join(", ")})`;
  };
  return `${view.title}, ${view.steps.length} step${view.steps.length === 1 ? "" : "s"}: ${view.steps.map((s, k) => `${k + 1}. ${s.title ? `${s.title}: ` : ""}${s.instances.map(alias).join(", ")} ${+s.distance.toFixed(3)} mm ${dir(s.direction)}`).join("; ")}.`;
}
