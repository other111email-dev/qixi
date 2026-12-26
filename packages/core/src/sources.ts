/**
 * What a sensor senses, and where that comes from (Q0071): a quantity of the world around a circuit (the temperature at a
 * place, a distance) with a source of its own. The sensor never knows the source: it is given a `Signal`, a value over
 * time, and every kind of source is turned into one before the run starts. So a new kind of source (a heat simulation's
 * result, a measured log, a co-simulation) is a new `Source` and what turns it into a `Signal`; no sensor changes, nor the
 * circuit, nor the emulator.
 *
 * The same signal is meant for a SPICE run: `Signal` is a piecewise linear curve, which is what SPICE's PWL sources are.
 * Portable: no Node or browser API.
 */
import type { Actor } from "./provenance.ts";

/** Each quantity in the one unit it is kept and handed over in: Niulang's own (mm, °C), so its results need no turning round. */
export const SENSED = {
  temperature: { unit: "°C", title: "Temperature" },
  humidity: { unit: "%RH", title: "Relative humidity" },
  distance: { unit: "mm", title: "Distance" },
} as const;
export type QuantityKind = keyof typeof SENSED;
export const isQuantity = (k: string): k is QuantityKind => Object.hasOwn(SENSED, k);

/** A value in words: distances in cm, as people measure with these sensors. */
export function quantityText(kind: QuantityKind, value: number): string {
  if (kind === "distance") return `${Number((value / 10).toFixed(1))} cm`;
  return `${Number(value.toFixed(1))} ${kind === "humidity" ? "%" : "°C"}`;
}

export type SenseSource =
  | { kind: "fixed"; value: number }
  /** Moved by a person while it runs, from `from` to `to`; each run begins at `start`. */
  | { kind: "slider"; start: number; from: number; to: number }
  /** A CSV file beside `sources.json`: seconds, value. Straight lines between its points, the first value before it. */
  | { kind: "curve"; file: string; /** After its last point: it stays there, or the curve begins again. */ then: "hold" | "repeat" }
  /**
   * What a simulation of a body found at a point on it (mm, in the body's own frame): Niulang's heat. Where it settles, one
   * value; with `time`, how it warms up from the run's start on, where `from` says which part of the circuit makes a
   * source's heat (its id there) while it runs. Sources that aren't in `from` give the watts the simulation was given.
   */
  | { kind: "result"; of: "heat"; cell: string; body?: string; at: [number, number, number]; time?: { from: HeatFrom[] } };
/** A part of the circuit by its symbol's uuid and its sheet's path (`ref` is for people to read), as the maker of a source's heat. */
export interface HeatFrom { heat: string; part: string; path: string; ref: string }

/** One quantity somewhere in the world of a cell. Two sensors in one room name the same one. */
export interface Quantity {
  id: string;
  title: string;
  kind: QuantityKind;
  source: SenseSource;
  by: Actor;
  at: string;
}
/** `<cell>/views/simulation/sources/sources.json`, with its curves beside it: for the live run and SPICE alike. */
export const SOURCES_DIR = "sources";
export const SOURCES_FILE = "sources.json";
/** 2 (batch 49 item 5): a result's `time`. A file of version 1 is one of version 2; it becomes that when it is next written. */
export const SOURCES_SCHEMA_VERSION = 2;
export interface SourcesFile {
  schemaVersion: 2;
  quantities: Quantity[];
  /**
   * Which quantity each sensor senses, by its symbol's uuid and the path of its sheet: a sheet used twice has two sensors
   * (`ref` is for people to read).
   */
  uses: { part: string; path: string; ref: string; kind: QuantityKind; quantity: string }[];
}

/** A source worked out: the value over the run's time, in the quantity's unit. Plain data, so it goes to a worker. */
export interface Signal {
  /** The quantity's id: sensors with the same one sense the same thing, also when it is moved. */
  id: string;
  title: string;
  /** Rising times (s) and the values there; one point is a constant. */
  t: number[];
  y: number[];
  /** It begins again after its last point. */
  repeat?: true;
  /** A person may move it while it runs. */
  slider?: { from: number; to: number };
  /** Where it is from, in words. */
  from: string;
  /** Warmer than that by what parts of the circuit give off: by their ref, a network for each (quick-heat.ts). */
  heat?: { ref: string; tau: number[]; k: number[] }[];
  /** By how much now (K): the running circuit's own, in its own copy. */
  warmer?: number;
}

const span = (s: Signal) => s.t[s.t.length - 1]! - s.t[0]!;
/** The time in the curve that the run's time is, and how long ago the curve began. */
function within(s: Signal, t: number): { x: number; begun: number } {
  const w = span(s), t0 = s.t[0]!;
  if (!s.repeat || !(w > 0) || t < t0) return { x: t, begun: 0 };
  const begun = Math.floor((t - t0) / w) * w;
  return { x: t - begun, begun };
}
/** The first of the rising times that is after `x`, or -1: by halves, since a curve can have 100,000. */
function after(t: readonly number[], x: number): number {
  let lo = 0, hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid]! > x) hi = mid;
    else lo = mid + 1;
  }
  return lo < t.length ? lo : -1;
}
export function signalAt(s: Signal, t: number): number {
  return curveAt(s, t) + (s.warmer ?? 0);
}
function curveAt(s: Signal, t: number): number {
  const { x } = within(s, t), i = after(s.t, x);
  if (i === 0 || s.t.length === 1) return s.y[0]!;
  if (i < 0) return s.y[s.y.length - 1]!;
  const a = s.t[i - 1]!;
  return s.y[i - 1]! + ((x - a) / (s.t[i]! - a)) * (s.y[i]! - s.y[i - 1]!);
}
/** The next moment after `t` at which it may have moved by `by`, for what follows it all the time; no sooner than 1 ms on. */
export function signalMoves(s: Signal, t: number, by: number): number {
  if (s.t.length === 1) return Infinity;
  const { x, begun } = within(s, t), i = after(s.t, x + 1e-9);
  if (i < 0) return s.repeat ? t + 1e-3 : Infinity;
  if (i === 0) return s.t[0]!;
  const slope = Math.abs(s.y[i]! - s.y[i - 1]!) / (s.t[i]! - s.t[i - 1]!);
  return Math.max(t + 1e-3, Math.min(s.t[i]! + begun, slope > 0 ? t + by / slope : Infinity));
}

/** Most points a curve has. */
export const CURVE_POINTS = 100_000;
/**
 * A curve's file: two columns, seconds and the value, by comma, semicolon or tab; `#` lines are remarks. A line of titles
 * may come first; a unit it names has to be the quantity's (a distance may also be in cm or m), or it isn't read.
 */
export function readCurve(text: string, kind: QuantityKind): { t: number[]; y: number[] } {
  const t: number[] = [], y: number[] = [];
  let scale = 1, titled = false;
  text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, n) => {
    if (!line.trim() || line.trim().startsWith("#")) return;
    const cells = line.split(/[,;\t]/).map((x) => x.trim()), where = `line ${n + 1}`;
    const [a, b] = [cells[0] === "" ? NaN : Number(cells[0]), cells[1] === undefined || cells[1] === "" ? NaN : Number(cells[1])];
    if (!t.length && !titled && Number.isNaN(a) && Number.isNaN(b)) {
      titled = true;
      const time = unitOf(cells[0]), value = unitOf(cells[1]);
      if (time !== undefined && !/^(s|sec|seconds?)$/i.test(time)) throw new Error(`${where}: the first column is the time in seconds, and this one says ${time.slice(0, 20)}`);
      if (value !== undefined) {
        const known: Record<string, number> = kind === "distance" ? { mm: 1, cm: 10, m: 1000 } : kind === "temperature" ? { "°c": 1, c: 1, degc: 1 } : { "%rh": 1, "%": 1 };
        const name = value.toLowerCase(), k = Object.hasOwn(known, name) ? known[name] : undefined;
        if (k === undefined) throw new Error(`${where}: the second column says ${value.slice(0, 20)}, and a ${kind} is read in ${kind === "distance" ? "mm, cm or m" : SENSED[kind].unit}`);
        scale = k;
      }
      return;
    }
    if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`${where} isn't two numbers, seconds and the value`);
    if (t.length && a <= t[t.length - 1]!) throw new Error(`${where}: its time isn't after the line before`);
    if (a < 0) throw new Error(`${where}: a time before the start`);
    if (t.length >= CURVE_POINTS) throw new Error(`it has more than ${CURVE_POINTS} points`);
    t.push(a);
    y.push(b * scale);
  });
  if (!t.length) throw new Error("it has no points");
  return { t, y };
}
/** "temperature (°C)" → "°C". Without one regular expression for it all, and in the title's first 200 characters: a file can hold anything. */
function unitOf(title = ""): string | undefined {
  const s = title.slice(0, 200), open = s.search(/[([]/);
  if (open < 0) return undefined;
  const rest = s.slice(open + 1), close = rest.search(/[)\]]/);
  return close < 0 ? undefined : rest.slice(0, close).trim() || undefined;
}
/** A curve's name as it is kept, from the name of a person's file: "Été.CSV" → "Ete.csv". */
export function curveName(file: string): string {
  const [, stem = "", end = ".csv"] = /^(.*?)(\.(?:csv|txt))?$/is.exec(file.slice(-200)) ?? [];
  return `${stem.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\w.-]+/g, "-").replace(/^[^A-Za-z0-9_]+|-+$/g, "").slice(0, 60) || "curve"}${end.toLowerCase()}`;
}

/** What one sensor takes, and what it can take by its data sheet. */
export interface SenseSpec {
  kind: QuantityKind;
  from: number;
  to: number;
  /** Where a slider begins when nobody gave a source: a choice, said as one. */
  start: number;
}
/** With no source given: a slider over what the sensor can sense. */
export const defaultSignal = (ref: string, spec: SenseSpec): Signal => ({
  id: `${ref} ${spec.kind}`, title: `${SENSED[spec.kind].title} at ${ref}`, t: [0], y: [spec.start], slider: { from: spec.from, to: spec.to },
  from: `a slider: nobody gave it a source, and it begins at ${quantityText(spec.kind, spec.start)}, which is only a choice`,
});

/** A sensor in a schematic (quick-circuit.ts `sensorsOf`). */
export interface SensorPart { ref: string; /** Its symbol's uuid. */ part: string; /** Its sheet's path, as in the symbol's annotations. */ path: string; model: string; senses: SenseSpec[] }
/** A body whose simulation has a result that can be a sensor's source, and the place on it to offer first: its hottest (mm, in the body's own frame). */
export interface ResultPlace {
  of: "heat";
  cell: string;
  body: string;
  /** "Heatsink", with its body where the cell has several. */
  title: string;
  at: [number, number, number];
  /** What it found there. */
  value: number;
  /** Why it can't be used as it is: the part has changed since. */
  stale?: string;
  /** What heats it there, when how it warms up was worked out too: for a source with `time`. */
  heats?: { id: string; words: string; watts: number }[];
}
/** A part whose heat the live run knows (quick-heat.ts `heatersOf`). */
export interface HeaterPart { ref: string; part: string; path: string }

/** A sensor of the open schematic for `sources.get`. */
export interface SensorView {
  ref: string;
  /** Its symbol's uuid. */
  part: string;
  /** "TMP36". */
  model: string;
  senses: (SenseSpec & {
    unit: string;
    /** Which quantity, when someone chose; none: a slider of its own. */
    quantity?: string;
    /** In words. */
    text: string;
    /** Why its source can't be used now; a run is refused with it. */
    wrong?: string;
  })[];
}
export interface SourcesView {
  sensors: SensorView[];
  quantities: Quantity[];
  /** Curve files there are. */
  files: string[];
}
