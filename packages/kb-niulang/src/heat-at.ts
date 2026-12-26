/**
 * A heat result at a place on a body, as the source of a temperature sensor (Qixi Q0071): the temperature on the body's
 * surface nearest to the place, from the last run of `heat.*` (Niulang 0261): where it settles, one value; or, with the
 * source's `time`, how each source of heat warms that place (batch 49 item 5), so that a live run's own parts can be what
 * heats it.
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { celsiusWords, cellFilePath, HEAT_FILE, type HeatCurves, type HeatField, type HeatPlaceTime, type HeatView } from "@niulang/core";
import { curvesAt, rowsOf } from "./heat-solve.ts";
import type { ResultPlace } from "@zhinu/core";
import type { ResultAt, ResultPlaces } from "@zhinu/server";

type P = [number, number, number];
/** The nearest point of a triangle to `p` (Ericson, Real-Time Collision Detection, 5.1.5), as its three weights. */
function weights(p: P, a: P, b: P, c: P): P {
  const sub = (u: P, v: P): P => [u[0] - v[0], u[1] - v[1], u[2] - v[2]], dot = (u: P, v: P) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return [1 - d1 / (d1 - d3), d1 / (d1 - d3), 0];
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return [1 - d2 / (d2 - d6), 0, d2 / (d2 - d6)];
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [0, 1 - w, w];
  }
  const k = 1 / (va + vb + vc);
  return [1 - (vb + vc) * k, vb * k, vc * k];
}

/** The place on a surface nearest to `at` (mm), how far off, and which points it lies between, with what part of each. */
export function nearestOn(f: Pick<HeatField, "position" | "index">, at: P): { on: P; off: number; points: P; weights: P } {
  const v = (i: number): P => [f.position[3 * i]!, f.position[3 * i + 1]!, f.position[3 * i + 2]!];
  let off = Infinity, points: P = [0, 0, 0], of: P = [NaN, NaN, NaN], on = at;
  for (let t = 0; t + 2 < f.index.length; t += 3) {
    const n = [f.index[t]!, f.index[t + 1]!, f.index[t + 2]!] as const, [a, b, c] = [v(n[0]), v(n[1]), v(n[2])], w = weights(at, a, b, c);
    const q = ([0, 1, 2] as const).map((k) => a[k] * w[0] + b[k] * w[1] + c[k] * w[2]) as P, d = Math.hypot(q[0] - at[0], q[1] - at[1], q[2] - at[2]);
    if (d < off) {
      off = d;
      on = q;
      points = [...n];
      of = w;
    }
  }
  return { on, off, points, weights: of };
}
/** The temperature on the surface nearest to `at` (mm), where that is, and how far off. */
export function celsiusAt(f: HeatField, at: P): { celsius: number; on: P; off: number } {
  const { on, off, points, weights: w } = nearestOn(f, at);
  return { celsius: points.reduce((s, p, k) => s + f.celsius[p]! * w[k]!, 0), on, off };
}
/** The curves at the place of the surface nearest to `at`: K per watt of each source, at each step and then settled. */
export function curveNear(c: HeatCurves, at: P): { on: P; off: number; drives: { id: string; watts: number; curve: number[] }[] } {
  const { on, off, points, weights: w } = nearestOn(c, at), n = c.position.length / 3;
  return { on, off, drives: c.drives.map((d) => { const r = rowsOf(d.rows); return { id: d.id, watts: d.watts, curve: [...c.times, 0].map((_, i) => points.reduce((s, p, k) => s + r[i * n + p]! * w[k]!, 0)) }; }) };
}
/** The hottest place of the surface once settled with the watts given, and its °C at each step and then settled. */
export function hottestOf(c: HeatCurves): { at: P; y: number[] } {
  const end = curvesAt(c, c.times.length);
  let i = 0;
  end.forEach((x, p) => { if (x > end[i]!) i = p; });
  const n = end.length, y = [...c.times, 0].map((_, row) => c.drives.reduce((s, d) => s + d.watts * rowsOf(d.rows)[row * n + i]!, c.start));
  return { at: [c.position[3 * i]!, c.position[3 * i + 1]!, c.position[3 * i + 2]!], y };
}
/** The hottest place of the surface: a body heated all through is hotter inside, where no sensor can be. */
export function hottestOn(f: HeatField): { celsius: number; at: P } | undefined {
  let i = -1;
  for (const n of f.index) if (i < 0 || f.celsius[n]! > f.celsius[i]!) i = n;
  return i < 0 ? undefined : { celsius: f.celsius[i]!, at: [f.position[3 * i]!, f.position[3 * i + 1]!, f.position[3 * i + 2]!] };
}
const place = (at: readonly number[]) => `(${at.map((x) => Number(x.toFixed(1)) + 0).join(", ")})`;
/** Said when the answer is kept but not its temperatures: they are this computer's own (`readField`). */
const GONE = "that simulation's temperatures aren't on this computer any more: run it again";

export const heatAt = (call: (method: "heat.get" | "heat.field" | "heat.time", p: { item: string; body?: string; at?: number[] }) => Promise<unknown>): ResultAt => async ({ cell, body, at, time }) => {
  const of = { item: cell, ...(body ? { body } : {}) };
  const v = (await call("heat.get", of)) as HeatView;
  if (!v.result) throw new Error(`the heat simulation of ${v.bodyTitle} hasn't been run yet`);
  // An old answer for a new part would be taken for the part's temperature.
  if (v.stale) throw new Error(`the heat simulation of ${v.bodyTitle} is out of date (${v.stale}): run it again`);
  if (time) {
    const p = (await call("heat.time", { ...of, at })) as HeatPlaceTime, near = p.off > 0.05 ? `, the nearest to ${place(at)}` : "";
    // Σ kᵢ(1 − e^(−t/τᵢ)) with CalculiX's own time steps taken out (heat-network.ts).
    return { t: [0], y: [p.start], words: `the heat simulation of ${v.bodyTitle} over time, on its surface at ${place(p.on)} mm${near}, from ${celsiusWords(p.start)} when the run starts`, time: { start: p.start, heats: p.drives.map(({ id, words, watts, tau, k }) => ({ id, words, watts, tau, k })) } };
  }
  const { field } = (await call("heat.field", of)) as { field?: HeatField };
  if (!field) throw new Error(`it comes from the heat simulation of ${v.bodyTitle}, and ${GONE}`);
  const { celsius, on, off } = celsiusAt(field, at);
  if (!Number.isFinite(celsius)) throw new Error(`the heat simulation of ${v.bodyTitle} has no surface`);
  const near = off > 0.05 ? `, the nearest to ${place(at)}` : "", watts = v.result.watts;
  return { t: [0], y: [celsius], words: `the heat simulation of ${v.bodyTitle}, ${celsiusWords(celsius)} on its surface at ${place(on)} mm${near}; an estimate from ${watts > 0 ? `the ${Number(watts.toPrecision(3))} W given there` : "what was given there"}, not from this circuit, and steady, so it doesn't change while this runs` };
};

const SETUP_MAX = 1024 * 1024;
/** The bodies a cell's folder has a heat setup for, each once. A cell can come from someone else: no link is followed, nor a huge file read. */
export const heatSetups = (root: string) => (dir: string): string[] => {
  try {
    let p = root;
    for (const d of cellFilePath(dir, HEAT_FILE).split("/")) if (lstatSync((p = join(p, d))).isSymbolicLink()) return [];
    const st = lstatSync(p);
    if (!st.isFile() || st.size > SETUP_MAX) return [];
    return [...new Set(Object.values(JSON.parse(readFileSync(p, "utf8")) as Record<string, { body?: string }>).flatMap((x) => (typeof x?.body === "string" ? [x.body] : [])))];
  } catch {
    return []; // none, or not readable
  }
};

type Call = (method: "items.list" | "heat.get" | "heat.field", p: object) => Promise<unknown>;
/** Every body of the knowledge base whose heat has been run, with the hottest place of its surface, as a sensor there would feel it. `setups`: the bodies a cell has a heat setup for, read from its folder, so that only those are looked at. */
export const heatPlaces = (call: Call, setups: (dir: string) => string[]): ResultPlaces => async () => {
  const out: ResultPlace[] = [];
  for (const it of (await call("items.list", {})) as { id: string; title: string; dir: string }[]) {
    const bodies = setups(it.dir);
    for (const body of bodies) {
      // A body that is gone, or whose cell can't be read: not a place to offer.
      const v = (await call("heat.get", { item: it.id, body }).catch(() => undefined)) as HeatView | undefined;
      const inside = v?.result?.passes.at(-1)?.hottest;
      if (!v || !inside) continue;
      const { field } = (await call("heat.field", { item: it.id, body }).catch(() => ({}))) as { field?: HeatField };
      const felt = field && hottestOn(field), hot = felt ?? inside, stale = v.stale ?? (felt ? undefined : GONE);
      out.push({ of: "heat", cell: it.id, body: v.body, title: bodies.length > 1 ? `${it.title}: ${v.bodyTitle}` : it.title, at: [...hot.at], value: hot.celsius, ...(stale ? { stale } : {}), ...(v.result!.time ? { heats: v.result!.flows.filter((f) => v.setup.sources.some((s) => s.id === f.id)) } : {}) });
    }
  }
  return out;
};
