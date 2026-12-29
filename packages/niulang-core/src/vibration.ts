/**
 * Natural frequencies of one part (Niulang 0261, batch 46 item 11): what is stored, what a run answers, in words. The
 * arithmetic is vibration-fem.ts. The held faces, the material's values and the mesh size are the strength
 * simulation's own (strength.ts, 0251), so a part held for one is held for the other.
 *
 * **Stored** per body in `<cell>/views/3d/vibration.json`, a map of nodes of kind "vibration": only what is this
 * study's own. The last answer is beside it in `views/3d/derived/vibration-<body>.json`; the shapes in this computer's cache.
 *
 * Bump VIBRATION_SCHEMA_VERSION with a migration for any change (Zhinü D0013).
 */
import { z } from "zod";
import { Provenance, type Vec3 } from "./format.ts";
import { type MechanicalValues, percent, sig, type StrengthHold, type StrengthJob, type StrengthMaterial } from "./strength.ts";

export const VIBRATION_SCHEMA_VERSION = 1;
export const VIBRATION_FILE = "vibration.json";
/** How many frequencies a run gives (a choice: the lowest ones are what a motor or a fan meets first). */
export const MODES = 6;

export const VibrationSetup = z.object({
  id: z.string(),
  kind: z.literal("vibration"),
  schemaVersion: z.literal(VIBRATION_SCHEMA_VERSION),
  body: z.string(),
  /** As if floating, held by nothing, though the strength simulation holds faces. */
  free: z.literal(true).optional(),
  /** A speed a person gave to compare with: turns per minute, and of what. */
  speed: z.object({ rpm: z.number().positive().finite(), what: z.string().optional() }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: Provenance.optional(),
});
export type VibrationSetup = z.infer<typeof VibrationSetup>;
export const vibrationId = (body: string) => `vibration-${body}`;
export function parseVibration(raw: unknown): VibrationSetup {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (v !== VIBRATION_SCHEMA_VERSION) throw new Error(`vibration schemaVersion ${String(v)} isn't known here (this build reads ${VIBRATION_SCHEMA_VERSION})`);
  return VibrationSetup.parse(raw);
}

/** One mesh's frequencies, Hz, lowest first. */
export interface VibrationPass { size: number; points: number; elements: number; hz: number[] }
export interface VibrationShape {
  hz: number;
  /** How far the last, finer mesh moved it, as a share; absent: one mesh only. */
  changed?: number;
  /** Where it moves most. */
  at: Vec3;
  /** Nearly all of the movement is along this. */
  along?: "X" | "Y" | "Z";
}
export interface VibrationResult {
  schemaVersion: number;
  body: string;
  /** ISO. */
  at: string;
  by: string;
  madeFrom: { step: string; setup: string };
  /** Coarse to fine. */
  passes: VibrationPass[];
  shapes: VibrationShape[];
  /** The ways the whole body can still move, left out: "sliding along X", … */
  wholeBody: string[];
  material: MechanicalValues;
  /** Its shapes are kept under this name, for as long as the cache keeps them. */
  field: string;
  programs: string;
  notes: string[];
}
/** The part's surface, and each shape on it: the movement of each point, the largest being 1 (how large isn't known). */
export interface VibrationField { position: number[]; index: number[]; shapes: number[][] }

export interface VibrationView {
  item: string;
  body: string;
  bodyTitle: string;
  setup: VibrationSetup;
  /** The strength simulation's held faces, in words; `lost`: a face that isn't on the part any more. */
  holds: (Pick<StrengthHold, "id" | "refs" | "how"> & { text: string; lost?: string })[];
  /** Nothing holds it in this study. */
  free: boolean;
  material: MechanicalValues;
  /** The values given for this part, in place of the material's. */
  own?: StrengthMaterial;
  size?: number;
  autoSize?: number;
  blocked: string[];
  missing?: string;
  most?: { memory?: number; minutes: number; short?: string };
  result?: VibrationResult;
  stale?: string;
  job?: StrengthJob;
  text: string;
}

/** A finer mesh moving a frequency by less than this counts as settled (a choice, FITTED). */
export const FREQUENCY_SETTLED = 0.02;
/** Nearer than this, two frequencies are called nearly the same (a choice). */
const SAME = 0.01;

export const hzWords = (hz: number) => (hz >= 10_000 ? `${sig(hz / 1000, 4)} kHz` : `${sig(hz, 4)} Hz`);
const place = (p: Vec3) => `(${p.map((x) => Number(x.toFixed(1)) + 0).join(", ")})`;

/** One line of the list: "1: 811.1 Hz, moves along Z, most at (100, 5, 10)". */
export const swingWords = (s: VibrationShape) => `${hzWords(s.hz)}, moves ${s.along ? `along ${s.along}` : "in several directions"}, most at ${place(s.at)}`;

/**
 * How many times as far a push at `f` moves something that rings at `fn`, compared with the same push held still:
 * 1 / |1 − (f/fn)²|, one mass on one spring without damping (Rao, Mechanical Vibrations, "Response of an Undamped
 * System under Harmonic Force"; Den Hartog, Mechanical Vibrations, 2.8).
 */
export const magnified = (f: number, fn: number) => 1 / Math.abs(1 - (f / fn) ** 2);

/**
 * The frequencies beside a speed somebody gave, in words: the one that push builds up most, which isn't always the nearest
 * (one above it matters more than one as far below). `hz` is the lowest few, in order. `free`: the whole body can move.
 */
export function speedWords(hz: readonly number[], speed: NonNullable<VibrationSetup["speed"]>, free = false): string[] {
  const f = speed.rpm / 60, fn = hz.reduce((a, b) => (magnified(f, b) > magnified(f, a) ? b : a));
  const i = hz.indexOf(fn) + 1, off = Math.abs(fn - f) / f, times = magnified(f, fn), below = hz.filter((x) => x < f).length, over = below === hz.length;
  const out = [`${speed.what ? `${speed.what}, ` : ""}${sig(speed.rpm, 6)} turns a minute: something out of balance on it pushes ${hzWords(f)}, once a turn. Of those worked out it builds up most at frequency ${i}, ${hzWords(fn)}${off < 0.001 ? ", the same" : `, ${percent(off)} ${fn > f ? "above" : "below"} it`}.`];
  if (over) out.push("That is above the highest frequency worked out here. There are more above it, and one of them may be near: this doesn't say the speed is safe.");
  // A steady push on a part that floats free just moves it away, so there is nothing to compare with.
  if (times >= 1.05 && !free) out.push(`Without damping, that push would move the part ${times >= 100 ? "over 100" : `about ${sig(times, 2)}`} times as far as the same push held still (one mass on one spring). Damping makes it less; how much the part has isn't known here.`);
  if (below) out.push(`Speeding up to there it passes ${over ? "at least " : ""}${below === 1 ? "one frequency" : `${below} frequencies`} on the way.`);
  out.push("Only once a turn is compared: blades, gear teeth and motor poles push faster than that.");
  return out;
}

/** What the numbers mean, for someone who isn't a mechanical engineer. */
export const FREQUENCY_MEANS = "Struck and let go, the part rings at these frequencies, each with its own shape. A push that repeats near one of them (a motor, a fan, a speaker) builds up into a much larger movement than the same push held still.";
export const FREQUENCY_ESTIMATE = "An estimate. A real hold gives a little and the weight of anything fastened to the part adds to its own: both make the frequencies lower than these. Something stiff fastened to it can make them higher.";
export const FREQUENCY_PRINTED = "If it is 3D printed it is less stiff where it isn't solid inside or between its layers, and lighter. This takes it as solid and the same every way; how far off that is isn't known here.";
export const SHAPE_EXAGGERATED = "How far it moves isn't known, only the shape: it is drawn much larger and slower than it is.";

/** The answer in lines: what a person reads and an agent is told. */
export function vibrationLines(r: VibrationResult, stale?: string, speed?: VibrationSetup["speed"]): string[] {
  const out: string[] = [];
  if (stale) out.push(`OUT OF DATE: ${stale}. Run it again.`);
  const one = r.passes.length === 1 ? r.notes.slice(0, 1) : [];
  out.push(...one);
  // Next: it was asked for, and the rows show only a few lines without scrolling.
  if (speed) out.push(...speedWords(r.shapes.map((s) => s.hz), speed, r.wholeBody.length > 0));
  r.shapes.forEach((s, i) => out.push(`${i + 1}: ${swingWords(s)}`));
  const same = r.shapes.slice(1).flatMap((s, i) => (s.hz - r.shapes[i]!.hz < SAME * s.hz ? [`${i + 1} and ${i + 2}`] : []));
  if (same.length) out.push(`${same.join(", ")} are nearly the same frequency: usually one motion in two directions.`);
  if (r.wholeBody.length) out.push(`Left out, because nothing springs back: the ${r.wholeBody.length === 1 ? "motion" : `${r.wholeBody.length} motions`} of the whole body, ${r.wholeBody.join(", ")}.`);
  const moved = r.shapes.map((s) => s.changed).filter((x) => x !== undefined);
  if (moved.length) {
    const worst = Math.max(...moved);
    out.push(`A finer mesh moved them by at most ${percent(worst)}${worst > FREQUENCY_SETTLED ? ": not settled, take a smaller mesh size" : ""}.`);
  }
  out.push(...r.notes.slice(one.length), FREQUENCY_MEANS, FREQUENCY_ESTIMATE);
  return out;
}
