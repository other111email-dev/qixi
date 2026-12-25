/**
 * Strength simulation of one part (Niulang 0251, PLAN §5.10; asked for by Ben, batch 44): what is stored, what a run
 * answers, and how sure it is, in words. The arithmetic is strength-fem.ts; the programs are run by kb-niulang.
 *
 * **Stored** per body in `<cell>/views/3d/strength.json`, a map of nodes of kind "strength": which faces are held and
 * loaded (named faces, D0003, so they are found again after an edit), gravity, and material values a person gave.
 * The last run's numbers are beside it in `views/3d/derived/strength-<body>.json` (made again by running), with what
 * they were made from, so a changed part, load or material shows them as out of date.
 *
 * Bump STRENGTH_SCHEMA_VERSION with a migration for any change (Zhinü D0013).
 */
import { z } from "zod";
import { Provenance, type Vec3 } from "./format.ts";
import { len } from "./geom.ts";
import { MATERIALS, type ParamTable } from "./params.ts";

export const STRENGTH_SCHEMA_VERSION = 1;
export const STRENGTH_FILE = "strength.json";

const V3 = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
export const StrengthHold = z.object({
  id: z.string(),
  /** Named faces (NamedRef ids). */
  refs: z.array(z.string()).min(1),
  /** "fixed": can't move at all; "slide": a flat face that can't move off its plane but may slide in it. */
  how: z.enum(["fixed", "slide"]).default("fixed"),
});
export type StrengthHold = z.infer<typeof StrengthHold>;
export const StrengthLoad = z.discriminatedUnion("kind", [
  /** N, in the part's own directions, over all its faces together. */
  z.object({ id: z.string(), kind: z.literal("force"), refs: z.array(z.string()).min(1), force: V3 }),
  /** MPa, square to the faces and into the material; negative pulls. */
  z.object({ id: z.string(), kind: z.literal("pressure"), refs: z.array(z.string()).min(1), pressure: z.number().finite() }),
]);
export type StrengthLoad = z.infer<typeof StrengthLoad>;
/** Values given for this part, in place of the material's; `from` says where they come from. */
export const StrengthMaterial = z.object({
  youngs: z.number().positive().finite().optional(),
  poisson: z.number().gt(-1).lt(0.5).optional(),
  yield: z.number().positive().finite().optional(),
  from: z.string().optional(),
});
export type StrengthMaterial = z.infer<typeof StrengthMaterial>;

export const StrengthSetup = z.object({
  id: z.string(),
  kind: z.literal("strength"),
  schemaVersion: z.literal(STRENGTH_SCHEMA_VERSION),
  body: z.string(),
  holds: z.array(StrengthHold).default([]),
  loads: z.array(StrengthLoad).default([]),
  /** Which way is down, in the part's directions; absent: its own weight isn't counted. */
  gravity: V3.optional(),
  material: StrengthMaterial.optional(),
  /** mm: the first mesh's size; absent: chosen from the part. */
  size: z.number().positive().finite().optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type StrengthSetup = z.infer<typeof StrengthSetup>;
export const strengthId = (body: string) => `strength-${body}`;
export function parseStrength(raw: unknown): StrengthSetup {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v !== STRENGTH_SCHEMA_VERSION) throw new Error(`strength schemaVersion ${String(v)} isn't known here (this build reads ${STRENGTH_SCHEMA_VERSION})`);
  return StrengthSetup.parse(raw);
}

/** Printed in every answer (PLAN §8). */
export const ESTIMATE = "An estimate, not a proof the part is safe.";

export interface MechanicalValues {
  words?: string;
  /** MPa. */
  youngs?: number;
  poisson?: number;
  yield?: number;
  /** g/cm³. */
  density?: number;
  /** Where the values come from, in words. */
  source: string;
  /** What isn't known, and why, in words. */
  gaps: string[];
  /** Said with every result of a plastic that is usually printed. */
  printed?: string;
}
export const PRINTED = "If it is 3D printed it is weaker between its layers than along them, and weaker still where it isn't solid inside. This result takes the material as solid and equally strong every way; how much weaker isn't known here.";

/** The part's material for the simulation: its own values first, then the known material's; nothing is filled in. */
export function mechanicalOf(t: Pick<ParamTable, "material" | "density">, own: StrengthMaterial = {}): MechanicalValues {
  const m = t.material ? MATERIALS[t.material] : undefined;
  const e = m?.elastic;
  const has = own.youngs !== undefined || own.poisson !== undefined || own.yield !== undefined;
  const youngs = own.youngs ?? e?.youngs, poisson = own.poisson ?? e?.poisson;
  // Someone else's stiffness means another material than the one in the table: its yield strength doesn't carry over.
  const other = own.youngs !== undefined && e?.youngs !== undefined && own.youngs !== e.youngs;
  const yields = own.yield ?? (other ? undefined : e?.yield);
  const density = t.density ?? m?.density;
  const name = e?.words ?? m?.words ?? t.material;
  const gaps: string[] = [];
  if (!name && !has) gaps.push("no material is set");
  else {
    if (youngs === undefined) gaps.push(`no stiffness (Young's modulus) with a source for ${name ?? "it"}`);
    if (poisson === undefined) gaps.push(`no Poisson's ratio with a source for ${name ?? "it"}`);
    if (yields === undefined) gaps.push(`no yield strength for ${name ?? "it"}${e?.noYield && !other ? ` (${e.noYield})` : ""}, so no safety factor`);
  }
  return {
    ...(name ? { words: name } : {}), ...(youngs !== undefined ? { youngs } : {}), ...(poisson !== undefined ? { poisson } : {}), ...(yields !== undefined ? { yield: yields } : {}), ...(density !== undefined ? { density } : {}),
    source: [has ? `given for this part${own.from ? ` (${own.from})` : ""}` : "", e && !(own.youngs !== undefined && own.poisson !== undefined && yields === own.yield) ? e.source : ""].filter(Boolean).join("; "),
    gaps, ...(m?.printed ? { printed: PRINTED } : {}),
  };
}

// ── A run's answer ─────────────────────────────────────────────────────────────────────────────────────────

/** One mesh's numbers. */
export interface StrengthPass {
  /** mm. */
  size: number;
  points: number;
  elements: number;
  /** MPa, von Mises, averaged at the point, over the whole part; and before averaging, at that point. */
  peak: { stress: number; at: Vec3; raw: number; near?: "corner" | "rim"; /** The corner or edge itself: the largest value may sit one point beside it. */ of?: Vec3 };
  /** The same away from the places where the theory gives no finite stress; absent when nothing is left. */
  away?: { stress: number; at: Vec3; raw: number };
  /** The largest beside a sharp inside corner, wherever the largest of all is; absent: the part has none. */
  corner?: { stress: number; at: Vec3; raw: number; of: Vec3 };
  /** mm: how near a corner or a held edge counts as beside it. */
  zone?: number;
  /** mm. */
  move: { most: number; at: Vec3 };
}
export interface StrengthVerdict {
  /** The stress to go by (MPa) and where; absent when there is none to go by. */
  stress?: number;
  at?: Vec3;
  /** How far that moved between the last two meshes, as a share of it. */
  changed?: number;
  /** It moved little enough to go by. */
  settled: boolean;
  /** Where the largest number is endless: named, not reported as a strength. */
  endless?: { kind: "corner" | "rim"; at: Vec3; stresses: number[]; growing: boolean };
  safety?: number;
  /** Why there is no safety factor, in words. */
  noSafety?: string;
}

/** FITTED (choices, not measurements): the largest stress moving less than this between two meshes counts as settled. */
export const SETTLED = 0.1;
/** Growing by this between two meshes, at such a place, counts as growing. A sharp square inside corner grows 24 % per mesh 1.6 times finer (Williams 1952: σ ~ h^−0.4555). */
export const GROWS = 0.05;
/** The same 24 %: a sharp corner within this of the stress to go by would be above it one mesh later, so it can't be passed over. */
export const CORNER_GROWTH = 1.24;

/** What the meshes, coarse to fine, say together. */
export function verdictOf(passes: readonly StrengthPass[], yieldMPa: number | undefined): StrengthVerdict {
  const last = passes[passes.length - 1]!, before = passes[passes.length - 2];
  const share = (a: number, b: number) => (a > 0 ? Math.abs(a - b) / a : 0);
  const near = last.peak.near;
  const grew = (of: (p: StrengthPass) => number) => !!before && of(last) > of(before) * (1 + GROWS);
  const rim = near === "rim" && grew((p) => p.peak.stress);
  // A sharp corner counts though something else is larger on this mesh: a held edge, or a stress it would soon pass.
  const counted = rim ? last.away?.stress : last.peak.stress;
  const hidden = near !== "corner" && last.corner && last.corner.stress > 0 && last.corner.stress * CORNER_GROWTH > (counted ?? 0) ? last.corner : undefined;
  const cornerStress = (p: StrengthPass) => p.corner?.stress ?? p.peak.stress;
  // At a sharp inside corner the theory has no finite stress however little it grew between these meshes.
  const endless = near === "corner" ? { kind: "corner" as const, at: last.peak.of ?? last.peak.at, stresses: passes.map((p) => p.peak.stress), growing: grew((p) => p.peak.stress) }
    : hidden ? { kind: "corner" as const, at: hidden.of, stresses: passes.map(cornerStress), growing: grew(cornerStress) }
    : rim ? { kind: "rim" as const, at: last.peak.of ?? last.peak.at, stresses: passes.map((p) => p.peak.stress), growing: true } : undefined;
  const pick = (p: StrengthPass) => (endless ? p.away : p.peak);
  const now = pick(last), was = before && pick(before);
  const changed = now && was ? share(now.stress, was.stress) : undefined;
  const settled = changed !== undefined && changed <= SETTLED;
  const noSafety = endless?.kind === "corner" ? "at a sharp inside corner the stress has no end"
    : !now ? "there is no place away from the held edges to go by"
    : changed === undefined ? "the stress wasn't checked on a finer mesh"
    : !settled ? "the largest stress hasn't settled between the meshes"
    : yieldMPa === undefined ? "the material has no yield strength with a source"
    : !(now.stress > 0) ? "there is no stress" : undefined;
  return {
    ...(now ? { stress: now.stress, at: now.at } : {}), ...(changed !== undefined ? { changed } : {}), settled, ...(endless ? { endless } : {}),
    ...(noSafety ? { noSafety } : { safety: yieldMPa! / now!.stress }),
  };
}

/** The last run, as kept beside the setup. */
export interface StrengthResult {
  schemaVersion: number;
  body: string;
  /** ISO. */
  at: string;
  by: string;
  /** What it was made from: the part's file, and the setup and material as text. */
  madeFrom: { step: string; setup: string };
  passes: StrengthPass[];
  verdict: StrengthVerdict;
  material: MechanicalValues;
  /** N: all loads together (weight included), and what the holds gave back (CalculiX's own sum). */
  load: Vec3;
  reaction?: Vec3;
  /** Its coloured surface is kept under this name, for as long as the cache keeps it. */
  field: string;
  programs: string;
  notes: string[];
}

/** The part's surface with a value at each point, for the view. */
export interface StrengthField {
  /** mm, three per point. */
  position: number[];
  index: number[];
  /** mm, three per point. */
  move: number[];
  /** MPa. */
  stress: number[];
}

/** What is worked out of a part: its strength (0251), its natural frequencies, or its steady heat (0261). One at a time on a computer. */
export type Study = "strength" | "vibration" | "heat";
export const STUDY_WORDS: Record<Study, string> = { strength: "strength simulation", vibration: "search for natural frequencies", heat: "heat simulation" };

export interface StrengthJob {
  study: Study;
  item: string;
  body: string;
  by: string;
  /** What it is doing, in words. */
  text: string;
  /** Seconds since it started. */
  seconds: number;
  state: "running" | "stopping" | "done" | "failed" | "stopped";
  error?: string;
}

export interface StrengthView {
  item: string;
  body: string;
  bodyTitle: string;
  setup: StrengthSetup;
  /** Each hold and load in words, by its id; `lost`: a face that isn't on the part any more. */
  words: Record<string, { text: string; lost?: string }>;
  material: MechanicalValues;
  /** What stands in the way of running, in words. */
  blocked: string[];
  /** The programs aren't here: how to get them. */
  missing?: string;
  result?: StrengthResult;
  /** Why the result is out of date, in words. */
  stale?: string;
  job?: StrengthJob;
  /** mm: the first mesh's size when none is set; larger when the finer mesh wouldn't fit. Absent: no shape yet. */
  autoSize?: number;
  /** The most a run may take now: bytes for each program (Linux; elsewhere nothing holds them to it), and minutes. `short`: why it can't start, in words. */
  most?: { memory?: number; minutes: number; short?: string };
  text: string;
}
/** 4.2 GB, as the system's own tools count (1024³). */
export const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

export const sig = (x: number, n = 3): string => (x === 0 ? "0" : Math.abs(x) >= 10 ** n || Math.abs(x) < 1e-4 ? (Math.abs(x) >= 1e6 || Math.abs(x) < 1e-4 ? x.toExponential(n - 1) : String(Math.round(x))) : String(Number(x.toPrecision(n))));
const place = (p: Vec3) => `(${p.map((x) => Number(x.toFixed(1)) + 0).join(", ")})`;
export const percent = (x: number) => (x < 0.001 ? "under 0.1 %" : `${sig(100 * x, 2)} %`);

/** Down, never up: a factor of 1.99 isn't 2. */
export const safetyWords = (f: number) => (f >= 100 ? "over 100" : String(Math.floor(f * 10 + 1e-9) / 10));

export function loadWords(l: StrengthLoad): string {
  return l.kind === "force" ? `${sig(len(l.force))} N, (${l.force.map((x) => sig(x)).join(", ")})` : `${sig(Math.abs(l.pressure))} MPa ${l.pressure < 0 ? "pulling out" : "pressing in"}`;
}

/** The result in lines: what a person reads on the card and an agent is told. */
export function resultLines(r: StrengthResult, stale?: string): string[] {
  const v = r.verdict, last = r.passes[r.passes.length - 1]!;
  const out: string[] = [];
  if (stale) out.push(`OUT OF DATE: ${stale}. Run it again.`);
  if (v.endless) {
    const s = v.endless.stresses.map((x) => sig(x)).join(", then ");
    out.push(v.endless.kind === "corner"
      ? `Sharp inside corner at ${place(v.endless.at)}: the stress there was ${s} MPa on finer and finer meshes. In this theory it has no end, so it isn't a strength. The part may well break there first: give the corner a fillet and run again.`
      : `At the edge of a held face, ${place(v.endless.at)}, the stress keeps growing (${s} MPa on finer and finer meshes). That comes from holding the face perfectly still, so it isn't counted.${last.zone ? ` The stress below is the largest over ${sig(last.zone, 2)} mm from there; where the part bends at its hold, the stress nearer to it is higher, and the safety factor lower.` : ""}`);
  }
  if (v.stress !== undefined) out.push(`Largest stress${v.endless ? " away from there" : ""}: ${sig(v.stress)} MPa (von Mises) at ${place(v.at!)}.${v.changed !== undefined ? ` A finer mesh moved it ${percent(v.changed)}${v.settled ? "" : ": not settled, take a smaller mesh size"}.` : ""}`);
  // One mesh can't show whether a stress at a hold's edge keeps growing, so that it may isn't left unsaid.
  if (r.passes.length === 1 && last.peak.near === "rim" && !v.endless) out.push("That is at the edge of a held face, where a stress can come only from holding the face perfectly still.");
  out.push(`Largest movement: ${sig(last.move.most)} mm at ${place(last.move.at)}.`);
  out.push(v.safety !== undefined ? `Safety factor: ${safetyWords(v.safety)} (yield strength ${sig(r.material.yield!)} MPa / largest stress).` : `No safety factor: ${v.noSafety}.`);
  if (v.safety !== undefined && v.safety < 1) out.push("It is past its yield strength: it stays bent, and the numbers above no longer hold.");
  out.push(...r.notes, ESTIMATE);
  return out;
}
