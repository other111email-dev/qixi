/**
 * Heat in one part (Niulang 0261, batch 46 item 11): what is stored, what a run answers, in words: the temperatures once
 * it has settled and, when asked, how it gets there (batch 49 item 5). The arithmetic is heat-fem.ts and heat-network.ts. The mesh size is the strength simulation's (strength.ts, 0251).
 *
 * **Stored** per body in `<cell>/views/3d/heat.json`, a map of nodes of kind "heat": where heat goes in (W), faces kept
 * at a temperature, faces cooled by air with a coefficient a person gives, all by named faces (D0003). The last answer
 * is beside it in `views/3d/derived/heat-<body>.json`; the temperatures' colours, and the curves over time, in this computer's cache.
 *
 * Version 2: `time` and `capacity`. A version 1 setup is a version 2 one without them.
 *
 * Bump HEAT_SCHEMA_VERSION with a migration for any change (Zhinü D0013).
 */
import { z } from "zod";
import { Provenance, type Vec3 } from "./format.ts";
import { densityOf, type ParamTable, MATERIALS } from "./params.ts";
import { percent, sig, type StrengthJob } from "./strength.ts";

export const HEAT_SCHEMA_VERSION = 2;
export const HEAT_FILE = "heat.json";

const Refs = z.array(z.string()).min(1);
const Celsius = z.number().finite().gt(-273.15);
/** W going in, spread evenly over its faces; without faces, through the whole body. */
export const HeatSource = z.object({ id: z.string(), refs: Refs.optional(), watts: z.number().positive().finite() });
export type HeatSource = z.infer<typeof HeatSource>;
/** Faces kept at a temperature, whatever heat that takes. */
export const HeatFixed = z.object({ id: z.string(), refs: Refs, celsius: Celsius });
export type HeatFixed = z.infer<typeof HeatFixed>;
/** Faces cooled (or warmed) by air: W/(m²·K), and the air's temperature away from the part; without faces, every face without heat, a temperature or air of its own. */
export const HeatAir = z.object({ id: z.string(), refs: Refs.optional(), h: z.number().positive().finite(), celsius: Celsius, from: z.string().optional() });
export type HeatAir = z.infer<typeof HeatAir>;

export const HeatSetup = z.object({
  id: z.string(),
  kind: z.literal("heat"),
  schemaVersion: z.literal(HEAT_SCHEMA_VERSION),
  body: z.string(),
  sources: z.array(HeatSource).default([]),
  fixed: z.array(HeatFixed).default([]),
  air: z.array(HeatAir).default([]),
  /** W/(m·K), given for this part in place of the material's, and where it is from. */
  conductivity: z.object({ value: z.number().positive().finite(), from: z.string().optional() }).optional(),
  /** J/(kg·K), given for this part in place of the material's, and where it is from. */
  capacity: z.object({ value: z.number().positive().finite(), from: z.string().optional() }).optional(),
  /** Work out how it warms up as well. `start`: °C all of it has when the heat goes on; without it, what cools it. */
  time: z.object({ start: Celsius.optional() }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type HeatSetup = z.infer<typeof HeatSetup>;
export const heatId = (body: string) => `heat-${body}`;
export function parseHeat(raw: unknown): HeatSetup {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v !== 1 && v !== HEAT_SCHEMA_VERSION) throw new Error(`heat schemaVersion ${String(v)} isn't known here (this build reads 1 to ${HEAT_SCHEMA_VERSION})`);
  return HeatSetup.parse({ ...(raw as object), schemaVersion: HEAT_SCHEMA_VERSION });
}

export interface HeatMaterial { words?: string; /** W/(m·K). */ conductivity?: number; source: string; printed?: true; /** What it takes to warm it: J/(kg·K) and g/cm³, each with where it is from. */ capacity?: number; capacitySource?: string; density?: number; densitySource?: string }
/** How well the part's material conducts and holds heat: the values given for the part, else the known material's; nothing is filled in. */
export function heatMaterialOf(t: Pick<ParamTable, "material" | "density">, own?: HeatSetup["conductivity"], capacity?: HeatSetup["capacity"]): HeatMaterial {
  const m = t.material ? MATERIALS[t.material] : undefined, words = m?.words ?? t.material, d = densityOf(t);
  return {
    ...(words ? { words } : {}), ...(m?.printed ? { printed: true as const } : {}),
    ...(own ? { conductivity: own.value, source: `given for this part${own.from ? ` (${own.from})` : ""}` } : m?.conducts ? { conductivity: m.conducts.value, source: m.conducts.source } : { source: "" }),
    ...(capacity ? { capacity: capacity.value, capacitySource: `given for this part${capacity.from ? ` (${capacity.from})` : ""}` } : m?.heats ? { capacity: m.heats.value, capacitySource: m.heats.source } : {}),
    ...(d ? { density: d.density, densitySource: d.source } : {}),
  };
}

/** One mesh's hottest and coldest, °C, and the heat going in, W. */
export interface HeatPass { size: number; points: number; elements: number; into: number; hottest: { celsius: number; at: Vec3 }; coldest: { celsius: number; at: Vec3 } }
/** How it warms up, worked out on the first mesh (batch 49 item 5). */
export interface HeatTime {
  /** °C all of it starts at. */
  start: number;
  /** s: how far it was worked out, and in how many steps. */
  until: number;
  steps: number;
  /** The hottest place of the surface with everything given on from the start: s until half and nine tenths of its way. */
  half?: number;
  ninety?: number;
  /** Where the curves are kept (this computer's cache). */
  curves: string;
}
export interface HeatResult {
  schemaVersion: number;
  body: string;
  /** ISO. */
  at: string;
  by: string;
  madeFrom: { step: string; setup: string };
  /** Coarse to fine. */
  passes: HeatPass[];
  /** W: what goes in where (faces kept warmer count too), and out where, by the setup's ids. */
  flows: { id: string; words: string; watts: number }[];
  /** °C: the temperature all the cooling shares, when it does: then hottest − this per watt is the thermal resistance. */
  sink?: number;
  /** W from the sources alone. */
  watts: number;
  material: HeatMaterial;
  field: string;
  time?: HeatTime;
  programs: string;
  notes: string[];
}
/**
 * The first mesh's surface over time. The physics here is linear (neither the conductivity nor the cooling changes with the
 * temperature), so each source is worked out alone, 1 W from a start with everything at 0, and any watts over time are sums of
 * those. `rest` is what happens without any source: the part going from its start to what cools it.
 */
export interface HeatCurves {
  position: number[];
  index: number[];
  /** °C. */
  start: number;
  /** s, the end of each step; then one more row for ever after. */
  times: number[];
  /** `rows`: base64 of Float32, little-endian: for each step and then the end, the K above the start at every point. */
  drives: { id: string; watts: number; rows: string }[];
}
/** What `heat.time` answers for one place. */
export interface HeatPlaceTime {
  /** The nearest place of the surface, mm, and how far that is. */
  on: Vec3;
  off: number;
  /** °C at the start, and once settled with the watts given. */
  start: number;
  settled: number;
  /**
   * One per source of the setup (and `rest`, "1 W" of which is always on, when the start isn't what cools it): the K a watt
   * gives here is Σ kᵢ (1 − e^(−t/τᵢ)). `off`: about how much that is off at the
   * worst moment, as a share of its largest: an estimate, not a bound, and the mesh's own error comes on top (`networkOf`).
   */
  drives: { id: string; words: string; watts: number; tau: number[]; k: number[]; off: number; /** CalculiX's own: K per watt at `times`, then at the end. */ curve: number[] }[];
  times: number[];
}
export const REST = "rest";
/** The part's surface with a temperature (°C) at each point. */
export interface HeatField { position: number[]; index: number[]; celsius: number[] }

export interface HeatView {
  item: string;
  body: string;
  bodyTitle: string;
  setup: HeatSetup;
  /** Each entry in words, by its id; `lost`: a face that isn't on the part any more. */
  words: Record<string, { text: string; lost?: string }>;
  material: HeatMaterial;
  size?: number;
  autoSize?: number;
  blocked: string[];
  missing?: string;
  most?: { memory?: number; minutes: number; short?: string };
  result?: HeatResult;
  stale?: string;
  job?: StrengthJob;
  text: string;
}

const place = (p: Vec3) => `(${p.map((x) => Number(x.toFixed(1)) + 0).join(", ")})`;
export const celsiusWords = (t: number) => `${Number(t.toFixed(Math.abs(t) >= 1000 ? 0 : 1)) + 0} °C`;
/** A finer mesh moving the largest rise by less than this counts as settled (a choice, FITTED). */
export const HEAT_SETTLED = 0.02;

/** What a cooling coefficient usually is, with the source: said where one is typed, never filled in. */
export const AIR_RANGES = "How many watts a square metre gives to the air for each degree it is warmer. Usual for air: 2 to 25 W/(m²·K) where it rises by itself, 25 to 250 with a fan (Incropera and DeWitt, Fundamentals of Heat and Mass Transfer, Table 1.1). It depends on the size, the way up and the wind, so it isn't filled in.";
/** 4σT³ at 25 °C is 6.0 W/(m²·K) for a black surface (Stefan–Boltzmann). */
export const HEAT_TAKEN = "Taken: everything has had time to settle (only the lines that give a time don't take that); heat leaves only where you said, every other face passes none. This is the part alone: contact between parts isn't counted, so a chip on it is hotter than the hottest place shown, by its own resistance from the chip inside to its case and by that of the joint (paste, pad), and a face kept at a temperature is taken as joined perfectly to what keeps it there. Radiation isn't counted (a dull surface near room temperature gives off up to about 6 W/(m²·K) that way: add it to the coefficient if you want it in).";
export const HEAT_ESTIMATE = "An estimate: it is as good as the watts and the cooling you gave.";
export const HEAT_PRINTED = "If it is 3D printed and not solid inside, it conducts less and gets hotter than this. By how much isn't known here.";
/** Beside it, when the time was worked out: with the solid material's density. */
export const HEAT_PRINTED_TIME = "There is also less of it to warm then, so it warms up faster than shown.";

export const TIME_TAKEN = "Taken for the time it takes: the part is all at one temperature when the heat goes on, and what it takes to warm the material doesn't change with the temperature.";
/** A time in words. */
export function timeWords(s: number): string {
  if (s < 120) return `${sig(s, 2)} s`;
  return s < 7200 ? `${sig(s / 60, 2)} min` : `${sig(s / 3600, 2)} h`;
}

/** The balance: what goes in, what goes out, how far apart, as a share. */
export function balanceOf(flows: HeatResult["flows"]): { into: number; out: number; off: number } {
  const into = flows.reduce((s, f) => s + Math.max(0, f.watts), 0), out = -flows.reduce((s, f) => s + Math.min(0, f.watts), 0);
  return { into, out, off: Math.max(into, out) > 0 ? Math.abs(into - out) / Math.max(into, out) : 0 };
}

/** The answer in lines: what a person reads and an agent is told. */
export function heatLines(r: HeatResult, stale?: string): string[] {
  const last = r.passes[r.passes.length - 1]!, before = r.passes[r.passes.length - 2], out: string[] = [];
  if (stale) out.push(`OUT OF DATE: ${stale}. Run it again.`);
  const one = r.passes.length === 1 ? r.notes.slice(0, 1) : [];
  out.push(...one);
  out.push(`Hottest: ${celsiusWords(last.hottest.celsius)} at ${place(last.hottest.at)}. Coldest: ${celsiusWords(last.coldest.celsius)} at ${place(last.coldest.at)}.`);
  if (before) {
    const rise = (p: HeatPass) => p.hottest.celsius - p.coldest.celsius, off = Math.max(Math.abs(last.hottest.celsius - before.hottest.celsius), Math.abs(last.coldest.celsius - before.coldest.celsius)), share = rise(last) > 0 ? off / rise(last) : 0;
    out.push(`A finer mesh moved them by at most ${off < 0.01 ? "0.01" : sig(off, 2)} °C${share > HEAT_SETTLED ? `, ${percent(share)} of the difference between them: not settled, take a smaller mesh size` : ""}.`);
    // Between two given temperatures it is the heat, not the temperatures, that a coarse mesh gets wrong.
    const heat = last.into > 0 ? Math.abs(last.into - before.into) / last.into : 0;
    if (heat > HEAT_SETTLED || r.sink === undefined) out.push(`It moved the heat going through by ${percent(heat)}${heat > HEAT_SETTLED ? ": not settled, take a smaller mesh size" : ""}.`);
  }
  if (r.sink !== undefined && r.watts > 0) out.push(`For each watt the hottest place gets ${sig((last.hottest.celsius - r.sink) / r.watts)} °C warmer than the ${celsiusWords(r.sink)} it is cooled by: its thermal resistance, in K/W.`);
  if (r.time) {
    const x = r.time;
    out.push(x.half !== undefined && x.ninety !== undefined
      ? `From ${celsiusWords(x.start)} with all of it on from the start, the hottest place of the surface is half way there after ${timeWords(x.half)} and nine tenths after ${timeWords(x.ninety)}.`
      : `How it warms up from ${celsiusWords(x.start)} was worked out too, up to ${timeWords(x.until)}.`, TIME_TAKEN);
  }
  const b = balanceOf(r.flows), side = (s: 1 | -1) => r.flows.filter((f) => s * f.watts > 0).map((f) => `${sig(Math.abs(f.watts))} W ${f.words}`).join(", ") || "none";
  out.push(`Heat in: ${sig(b.into)} W (${side(1)}). Heat out: ${sig(b.out)} W (${side(-1)}). As they must, they agree (${percent(b.off)} apart).`);
  out.push(...r.notes.slice(one.length), HEAT_TAKEN, HEAT_ESTIMATE);
  return out;
}
