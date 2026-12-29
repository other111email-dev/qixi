/** The live run in the Plot (D0530), what needs no screen: which signals, which stretch, what a trace is drawn as. */
import type { CodeProgram, LiveDetail, LiveState, LiveTrace, PlotData } from "@zhinu/core";

export type Range = { min: number; max: number };
/** A stretch run again in full SPICE, at most (s): the longest a simulation with firmware runs (D0526). */
export const DETAIL_MAX = 0.2;
export const DETAIL_S = 0.01;

/** One thing the live run keeps: a board pin or a net, by the name `live.traces` knows it. */
export interface LiveSignal {
  name: string;
  /** Its net, where it is on one. */
  net?: string;
  pin: boolean;
  /** Drawn until the person picks: what the program uses, then the other nets with a name. */
  first: boolean;
  /** Left out: V. A servo's arm is in degrees, and what turns an assembly has a torque and a current too (Q0066). */
  unit?: Exclude<LiveTrace["unit"], "V">;
}

const plain = (net: string) => net.replace(/^\//, "");
const unnamed = (net: string) => /^(Net-|unconnected-|N\$)/.test(plain(net));
const supply = (net: string) => /^(gnd|[+-]?\d+v\d*|v(cc|dd|ss|in)|agnd|dgnd)$/i.test(plain(net));

/** A0, D9, then FILT: a pin stands for its net, so a net isn't there twice. */
export function signalsOf(s: LiveState, program: Pick<CodeProgram, "pins"> | undefined): LiveSignal[] {
  const used = new Map((program?.pins ?? []).map((p) => [p.pin, p]));
  const names = [...new Set([...used.keys(), ...Object.keys(s.pins)])].filter((n) => s.pins[n] && (used.has(n) || s.pins[n]!.mode === "output")); // the rest are wired to nothing here, or shown by their net
  const wired = (n: string) => used.get(n)?.net;
  const order = (n: string) => (used.get(n)?.use === "analog-in" ? 0 : 1);
  const pins = names
    .map((name): LiveSignal => ({ name, pin: true, ...(wired(name) ? { net: wired(name)! } : {}), first: !!wired(name) && used.get(name)!.use !== "serial" }))
    .sort((a, b) => Number(b.first) - Number(a.first) || order(a.name) - order(b.name) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const taken = new Set(pins.flatMap((p) => (p.net ? [plain(p.net)] : [])));
  const nets = Object.keys(s.nets).filter((n) => !taken.has(plain(n))).map((name): LiveSignal => ({ name, net: name, pin: false, first: !unnamed(name) && !supply(name) }));
  nets.sort((a, b) => Number(b.first) - Number(a.first) || plain(a.name).localeCompare(plain(b.name), undefined, { numeric: true }));
  const arms = Object.entries(s.parts).filter(([, p]) => p.servo?.angle !== undefined).map(([ref]): LiveSignal => ({ name: `angle(${ref})`, pin: false, first: true, unit: "deg" }));
  // A circuit that warms its own sensor: what it feels and what each part gives off come first (batch 49 item 5).
  const felt = Object.entries(s.parts).flatMap(([ref, p]) => (p.device?.senses ?? []).filter((x) => x.kind === "temperature").map((x) => ({ ref, by: (x.warmed ?? []).map((h) => h.ref) })));
  const warm = [...felt.map(({ ref, by }): LiveSignal => ({ name: `temperature(${ref})`, pin: false, first: by.length > 0, unit: "°C" })), ...[...new Set(felt.flatMap((x) => x.by))].map((ref): LiveSignal => ({ name: `power(${ref})`, pin: false, first: true, unit: "W" }))];
  const heated = warm.some((x) => x.first) ? warm : [], other = heated.length ? [] : warm;
  const motors = Object.entries(s.parts).filter(([, p]) => p.motor?.rpm !== undefined).flatMap(([ref]): LiveSignal[] => [{ name: `speed(${ref})`, pin: false, first: true, unit: "rpm" }, { name: `I(${ref})`, pin: false, first: true, unit: "A" }]);
  const loaded = Object.entries(s.parts).filter(([, p]) => p.servo?.arm).map(([ref]) => ref);
  if (!loaded.length) return [...motors, ...heated, ...pins, ...nets, ...arms, ...other];
  // An arm with a load is what one looks at: where it is, what it asks for, what that draws.
  const load = loaded.flatMap((ref): LiveSignal[] => [{ name: `torque(${ref})`, pin: false, first: true, unit: "N·mm" }, { name: `I(${ref})`, pin: false, first: true, unit: "A" }, { name: `command(${ref})`, pin: false, first: false, unit: "deg" }, { name: `supply(${ref})`, pin: false, first: false }]);
  return [...[...pins, ...nets].map((x) => ({ ...x, first: false })), ...arms, ...load, ...motors, ...warm];
}
export const firstShown = (all: LiveSignal[]): string[] => all.filter((x) => x.first).sort((a, b) => Number(/^LED|_A$/i.test(plain(a.name))) - Number(/^LED|_A$/i.test(plain(b.name)))).slice(0, 3).map((x) => x.name);
export const signalLabel = (x: LiveSignal): string => {
  const of = /^(angle|torque|I|command|supply|temperature|power|speed)\((.*)\)$/.exec(x.name);
  return of ? `${of[2]} ${OF_WORDS[of[1]!]}` : x.pin ? (x.net ? `${x.name} · ${plain(x.net)}` : x.name) : plain(x.name);
};
const OF_WORDS: Record<string, string> = { speed: "speed", temperature: "senses", power: "gives off", angle: "arm", torque: "torque", I: "current", command: "asked for", supply: "supply" };

/** The stretch "Simulate … here" takes: from the run's moment, moved back so that it ends within what has been run. */
export function stretchAt(s: Pick<LiveState, "t" | "reached">, length = DETAIL_S): { from: number; to: number } | undefined {
  if (s.reached <= 0) return undefined;
  const len = Math.min(length, DETAIL_MAX, s.reached);
  const from = Math.max(0, Math.min(s.t, s.reached - len));
  return { from, to: from + len };
}

/** The done stretch a view is inside of or mostly shows (its SPICE curves are drawn then). */
export function stretchIn(details: LiveDetail[], x: Range): LiveDetail[] {
  return details.filter((d) => d.state === "done" && d.dir && d.to > x.min && d.from < x.max);
}

/** How a kept trace is drawn: its average with the band it moves in, or its real course. */
export function shapeOf(t: Pick<LiveTrace, "t" | "y" | "mean">): "average" | "course" {
  if (!t.mean?.length) return "course";
  // A slow signal's buckets are as good as flat: its course and its average are the same line.
  let moved = 0;
  for (let i = 1; i < t.y.length; i++) if (Math.abs(t.y[i]! - t.y[i - 1]!) > 0.5) moved++;
  return moved > t.y.length / 8 ? "average" : "course";
}

/** A signal's curve in a SPICE run's data (`V(/FILT)`, `V(FILT)`), by its net. */
export function spiceTrace(data: PlotData, net: string | undefined): { x: number[]; y: number[] } | undefined {
  if (!net) return undefined;
  const want = plain(net).toLowerCase();
  const t = data.traces.find((q) => {
    const m = /^V\((.*)\)$/i.exec(q.name);
    return !!m && plain(m[1]!).toLowerCase() === want;
  });
  return t ? { x: t.x ?? data.x.values, y: t.y } : undefined;
}

/** How far a value moves, for a person: nothing for whole swings, "steady" below 0.1 mV. */
export function swingWords(v: number): string {
  if (v >= 1) return "";
  return v < 1e-4 ? "steady" : `moves ${Number((v * 1000).toPrecision(2))} mV`;
}

/** Where y goes for what is drawn: 0 to the top for whole swings, close round a ripple; never so close that nothing looks like something. */
export function yRange(values: Iterable<number>, zero = true): Range {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  if (lo > hi) return { min: 0, max: 5 };
  if (zero && (hi - lo > 1 || hi < 0.2)) return { min: Math.min(0, lo), max: Math.max(hi * 1.06, 0.2) };
  const mid = (lo + hi) / 2, half = Math.max(0.05, (hi - lo) * 0.7);
  return { min: mid - half, max: mid + half };
}

/** The x range on screen: the whole run, the last seconds as it plays, or the person's own. */
export type View = { kind: "whole" } | { kind: "follow"; span: number } | { kind: "own"; x: Range };
export const FOLLOW_S = 3;
export const FOLLOW: View = { kind: "follow", span: FOLLOW_S };
/** The wheel while following: more or less of the last moments, as on a scope. */
export const followZoom = (span: number, f: number): number => Math.min(60, Math.max(1e-3, span * f));
/** The view when the run moves out of it: a playing run is followed again, a moment gone to is brought in. */
export function keepInView(v: View, s: Pick<LiveState, "t" | "reached" | "status">): View {
  if (v.kind !== "own" || (s.t >= v.x.min && s.t <= v.x.max)) return v;
  const span = v.x.max - v.x.min;
  return s.status === "playing" ? { kind: "follow", span: Math.max(span, 1e-3) } : { kind: "own", x: within({ min: s.t - span / 2, max: s.t + span / 2 }, s.reached) };
}
export function rangeOf(v: View, s: Pick<LiveState, "t" | "reached">): Range {
  if (v.kind === "own") return v.x;
  if (v.kind === "whole") return { min: 0, max: Math.max(s.reached, 0.01) };
  const end = Math.max(s.t, v.span);
  return { min: end - v.span, max: end };
}
/** Zoom about a point, never outside the run and never finer than 1 µs. */
export function zoomed(x: Range, at: number, f: number, reached: number): Range {
  const span = Math.min(Math.max((x.max - x.min) * f, 1e-6), Math.max(reached, 0.01));
  const k = (at - x.min) / (x.max - x.min);
  return within({ min: at - k * span, max: at + (1 - k) * span }, reached);
}
export function within(x: Range, reached: number): Range {
  const end = Math.max(reached, 0.01), span = Math.min(x.max - x.min, end);
  const min = Math.min(Math.max(0, x.min), end - span);
  return { min, max: min + span };
}
/** "1.2000 s", and finer as the view is. */
export const clock = (t: number, span = 1): string => `${t.toFixed(span < 0.001 ? 7 : span < 0.1 ? 5 : 3)} s`;
