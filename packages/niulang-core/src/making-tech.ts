/**
 * How a part is made, and a maker's limits as data (batch 44 n1, Niulang 0250; Qixi Q0010, Zhinü D0449): technology files
 * of kind "additive" (filament printing) and "cnc-milling" with a `making` section. A limit is a number from the maker's
 * own page with its cite, or null: then its check says "no limit set". Nothing here has a default. Portable (D0019).
 */
import { z } from "zod";
import { SmCite, SmSource } from "./tech-cite.ts";
import type { Vec3 } from "./format.ts";

export const MAKING_TECH_SCHEMA_VERSION = 3;

export const PROCESSES = {
  fdm: { kind: "additive", words: "3D printing (filament)" },
  milling: { kind: "cnc-milling", words: "CNC milling" },
} as const;
export type Process = keyof typeof PROCESSES;

/** What is checked, in the order it is shown. */
export const MAKE_CHECKS = {
  fdm: ["feature", "wall", "pin", "hole-diameter", "gap", "overhang"],
  milling: ["corner", "pocket-depth", "reach", "wall", "hole-diameter", "hole-depth"],
} as const;
export type MakeCheckId = (typeof MAKE_CHECKS)[Process][number];
export const CHECK_WORDS: Record<MakeCheckId, string> = {
  feature: "Thinner than one printed line", wall: "Thin walls", pin: "Thin pins", "hole-diameter": "Small holes", gap: "Narrow gaps", overhang: "Overhangs",
  corner: "Sharp inside corners", "pocket-depth": "Deep pockets", reach: "Faces no cutter reaches", "hole-depth": "Deep holes",
};

export const MakeLimit = z.object({
  check: z.enum(["feature", "wall", "pin", "hole-diameter", "gap", "overhang", "corner", "pocket-depth", "hole-depth"]),
  /** mm, degrees from vertical (overhang) or times the width (depths); null: the maker's pages don't say. */
  value: z.number().positive().nullable(),
  unit: z.enum(["mm", "deg", "x"]).default("mm"),
  /** Instead of `value`, by what the part is made of. */
  byMaterial: z.object({ metal: z.number().positive(), plastic: z.number().positive() }).optional(),
  /** Corner radius: `value` + `perDepth` × the depth; `value` alone up to `flatTo` mm deep. */
  perDepth: z.number().nonnegative().optional(),
  flatTo: z.number().nonnegative().optional(),
  /** mm: a wall of just this is taken too, though under `value` (one printed line; between one and two is neither). */
  orExactly: z.number().positive().optional(),
  /** must: past it the maker says it can't be made; should: the maker advises against it. */
  level: z.enum(["must", "should"]).default("should"),
  why: z.string(),
  note: z.string().optional(),
  cite: SmCite.optional(),
}).refine((l) => (l.value === null && !l.byMaterial) || l.cite, { message: "a limit needs its cite" });
export type MakeLimit = z.infer<typeof MakeLimit>;

export const MakingTechnology = z.object({
  format: z.literal("zhinu-technology"),
  schemaVersion: z.literal(MAKING_TECH_SCHEMA_VERSION),
  id: z.string().min(1),
  name: z.string(),
  kind: z.enum(["additive", "cnc-milling"]),
  version: z.number().int().min(1).optional(),
  source: z.string(),
  provenance: z.object({ by: z.string(), origin: z.enum(["human", "ai", "joint"]), at: z.string(), why: z.string().optional() }).optional(),
  sources: z.array(SmSource).default([]),
  making: z.object({
    unit: z.literal("mm"),
    process: z.enum(["fdm", "milling"]),
    limits: z.array(MakeLimit),
    gaps: z.array(z.object({ id: z.string(), what: z.string(), note: z.string().optional() })).default([]),
  }),
});
export type MakingTechnology = z.infer<typeof MakingTechnology>;

export const isMakingKind = (kind: unknown): boolean => kind === "additive" || kind === "cnc-milling";

export function readMakingTechnology(input: unknown, name = "technology.json"): MakingTechnology {
  let raw = input;
  if (typeof input === "string") {
    try { raw = JSON.parse(input); } catch (e) { throw new Error(`${name}: not JSON (${(e as Error).message})`); }
  }
  const kind = (raw as { kind?: unknown } | null)?.kind;
  if (!isMakingKind(kind)) throw new Error(`${name}: a ${String(kind)} technology, not one for printing or milling`);
  const r = MakingTechnology.safeParse(raw);
  if (!r.success) throw new Error(`${name}: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const t = r.data;
  if (PROCESSES[t.making.process].kind !== t.kind) throw new Error(`${name}: kind ${t.kind} doesn't go with process ${t.making.process}`);
  const ids = new Set(t.sources.map((s) => s.id)), seen = new Set<string>();
  for (const l of t.making.limits) {
    if (l.cite && !ids.has(l.cite.source)) throw new Error(`${name}: ${l.check} cites source "${l.cite.source}", which the file's sources don't list`);
    if (seen.has(l.check)) throw new Error(`${name}: ${l.check} is there twice`);
    seen.add(l.check);
  }
  return t;
}

/** Where a limit comes from: the page's title, its link and the day it was read. */
export function limitSource(t: MakingTechnology, l: Pick<MakeLimit, "cite">): { title: string; url?: string; checked?: string } | undefined {
  const s = l.cite && t.sources.find((x) => x.id === l.cite!.source);
  return s ? { title: s.title, ...(s.url ? { url: s.url } : {}), ...(s.checked ? { checked: s.checked } : {}) } : undefined;
}

/** What a part's material counts as for a limit given for metal and plastic; undefined: neither (wood, glass), or not known. */
const METALS = new Set(["aluminium", "aluminium-7075", "steel", "stainless", "brass", "copper", "titanium"]);
const PLASTICS = new Set(["pla", "abs", "petg", "pet", "pa6", "pc", "pmma", "pom", "pp", "ptfe", "peek", "tpu", "fr4"]); // FR-4: JLCCNC lists it with its plastics
export const materialClass = (key: string | undefined): "metal" | "plastic" | undefined => (key && METALS.has(key) ? "metal" : key && PLASTICS.has(key) ? "plastic" : undefined);

/** The radius an inside corner this deep needs. */
export const cornerRadius = (l: Pick<MakeLimit, "value" | "perDepth" | "flatTo">, depth: number): number => l.value! + (depth <= (l.flatTo ?? 0) + 1e-6 ? 0 : (l.perDepth ?? 0) * depth);

const Dir = z.tuple([z.number(), z.number(), z.number()]).refine((v) => Math.hypot(...v) > 1e-6, { message: "a direction can't be 0, 0, 0" });
/** What a part keeps of how it is made (params.ts v3). */
export const Making = z.object({
  process: z.enum(["fdm", "milling"]),
  /** A technology's id; absent: none chosen, so only what needs no limit is checked. */
  technology: z.string().optional(),
  /** Printing: up from the bed, in the part's own axes. Absent: +Z, as it is drawn. */
  up: Dir.optional(),
  /** Milling: the sides a cutter may come from, each the way out of the part. Absent: all six. */
  sides: z.array(Dir).min(1).max(26).optional(),
});
export type Making = z.infer<typeof Making>;

export const SIX_SIDES: readonly Vec3[] = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
const SIDE_NAMES = ["+Z", "-Z", "+X", "-X", "+Y", "-Y"];
/** "+Z", "x", "0,1,1" → a direction. */
export function directionOf(text: string): Vec3 {
  const t = text.trim().toUpperCase().replace("−", "-");
  const i = SIDE_NAMES.indexOf(/^[XYZ]$/.test(t) ? `+${t}` : t);
  if (i >= 0) return [...SIX_SIDES[i]!];
  const v = t.split(/[\s,]+/).map(Number);
  if (v.length !== 3 || v.some((x) => !Number.isFinite(x)) || Math.hypot(...v) < 1e-6) throw new Error(`"${text}" isn't a direction: say +X, -X, +Y, -Y, +Z, -Z or three numbers`);
  return v as Vec3;
}
export function directionWords(d: readonly number[]): string {
  const l = Math.hypot(...d), i = SIX_SIDES.findIndex((s) => s.every((x, k) => Math.abs(x - d[k]! / l) < 1e-6));
  return i >= 0 ? SIDE_NAMES[i]!.replace("-", "−") : `(${d.map((x) => +(x / l).toFixed(3) + 0).join(", ")})`;
}
export function makingWords(m: Making): string {
  if (m.process === "fdm") return `${PROCESSES.fdm.words}, ${directionWords(m.up ?? [0, 0, 1])} up`;
  return `${PROCESSES.milling.words} from ${m.sides ? m.sides.map(directionWords).join(", ") : "all six sides"}`;
}
