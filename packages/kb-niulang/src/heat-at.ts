/**
 * A heat result at a place on a body, as the source of a temperature sensor (Qixi Q0071): the temperature on the body's
 * surface nearest to the place, from the last run of `heat.*` (Niulang 0261). That simulation is of the steady end, so it
 * is one value; a run over time would give more points and nothing else would change.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { celsiusWords, cellFilePath, HEAT_FILE, type HeatField, type HeatView } from "@niulang/core";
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

/** The temperature on the surface nearest to `at` (mm), and how far off that is. */
export function celsiusAt(f: HeatField, at: P): { celsius: number; off: number } {
  const v = (i: number): P => [f.position[3 * i]!, f.position[3 * i + 1]!, f.position[3 * i + 2]!];
  let off = Infinity, celsius = NaN;
  for (let t = 0; t + 2 < f.index.length; t += 3) {
    const n = [f.index[t]!, f.index[t + 1]!, f.index[t + 2]!] as const, [a, b, c] = [v(n[0]), v(n[1]), v(n[2])], w = weights(at, a, b, c);
    const d = Math.hypot(...([0, 1, 2] as const).map((k) => a[k] * w[0] + b[k] * w[1] + c[k] * w[2] - at[k]));
    if (d < off) {
      off = d;
      celsius = f.celsius[n[0]]! * w[0] + f.celsius[n[1]]! * w[1] + f.celsius[n[2]]! * w[2];
    }
  }
  return { celsius, off };
}

export const heatAt = (call: (method: "heat.get" | "heat.field", p: { item: string; body?: string }) => Promise<unknown>): ResultAt => async ({ cell, body, at }) => {
  const of = { item: cell, ...(body ? { body } : {}) };
  const v = (await call("heat.get", of)) as HeatView;
  if (!v.result) throw new Error(`the heat simulation of ${v.bodyTitle} hasn't been run yet`);
  // An old answer for a new part would be taken for the part's temperature.
  if (v.stale) throw new Error(`the heat simulation of ${v.bodyTitle} is out of date (${v.stale}): run it again`);
  const { field, why } = (await call("heat.field", of)) as { field?: HeatField; why?: string };
  if (!field) throw new Error(`the heat simulation of ${v.bodyTitle}: ${why}`);
  const { celsius, off } = celsiusAt(field, at);
  if (!Number.isFinite(celsius)) throw new Error(`the heat simulation of ${v.bodyTitle} has no surface`);
  const near = off > 0.05 ? `, ${off.toFixed(1)} mm from the place given` : "";
  return { t: [0], y: [celsius], words: `the heat simulation of ${v.bodyTitle}, ${celsiusWords(celsius)} on its surface at (${at.map((x) => Number(x.toFixed(1))).join(", ")}) mm${near}; steady, so it doesn't change while this runs` };
};

/** The bodies a cell's folder has a heat setup for. */
export const heatSetups = (root: string) => (dir: string): string[] => {
  try {
    return Object.values(JSON.parse(readFileSync(join(root, cellFilePath(dir, HEAT_FILE)), "utf8")) as Record<string, { body?: string }>).flatMap((x) => (typeof x?.body === "string" ? [x.body] : []));
  } catch {
    return []; // none, or not readable
  }
};

type Call = (method: "items.list" | "heat.get", p: object) => Promise<unknown>;
/** Every body of the knowledge base whose heat has been run, with its hottest place. `setups`: the bodies a cell has a heat setup for, read from its folder, so that only those are looked at. */
export const heatPlaces = (call: Call, setups: (dir: string) => string[]): ResultPlaces => async () => {
  const out: ResultPlace[] = [];
  for (const it of (await call("items.list", {})) as { id: string; title: string; dir: string }[]) {
    const bodies = setups(it.dir);
    for (const body of bodies) {
      // A body that is gone, or whose cell can't be read: not a place to offer.
      const v = (await call("heat.get", { item: it.id, body }).catch(() => undefined)) as HeatView | undefined;
      const hot = v?.result?.passes.at(-1)?.hottest;
      if (v && hot) out.push({ of: "heat", cell: it.id, body: v.body, title: bodies.length > 1 ? `${it.title}: ${v.bodyTitle}` : it.title, at: [...hot.at], value: hot.celsius, ...(v.stale ? { stale: v.stale } : {}) });
    }
  }
  return out;
};
