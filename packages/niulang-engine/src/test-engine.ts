/**
 * The engine the engine tests use (batch 41 o2): `NIULANG_TEST_ENGINE` picks the worker, so every engine test runs
 * against both (the plan's rule: identical results, message by message).
 *
 * - `wasm` (the default): the WebAssembly worker, as before.
 * - `auto`: the routed engine with the native worker on (`NIULANG_ENGINE=auto`'s engine): each message to the native
 *   worker when it answers it, else to the WebAssembly one. The tests' own expectations then check the native answers.
 * - `twin`: every call goes to both: the WebAssembly worker (whose answer the test gets) and the routed engine with the
 *   native worker on; the two answers are compared (numbers within 1e-9 relative, shape ids matched up, STEP texts read
 *   back and compared by their props) and each call is logged as one JSON line to `NIULANG_TWIN_LOG` when set:
 *   `{ method, ops, by, same, diffs }`. With `NIULANG_TWIN_STRICT=1` a difference on a message the native worker
 *   answered fails the call.
 */
import { appendFileSync } from "node:fs";
import type { Engine, EngineMethod } from "@niulang/core";
import { expect } from "vitest";
import { type EngineOptions, routedEngine, wasmEngine } from "./index.ts";

export function testEngine(o: EngineOptions = {}): Engine {
  const mode = process.env.NIULANG_TEST_ENGINE || "wasm";
  const name = o.name ?? "engine:wasm";
  if (mode === "wasm") return wasmEngine(o);
  if (mode === "auto" || mode === "native") return routedEngine({ ...o, mode: "auto", nativeName: `${name}:native` });
  if (mode === "twin") return twinEngine(o);
  throw new Error(`NIULANG_TEST_ENGINE=${mode}: one of wasm, auto, twin`);
}

/** OCCT's Precision::Confusion (Precision.hxx): the distance under which two points are the same point, mm. */
const CONFUSION = 1e-7;
/** Keys whose values are the worker's own (times, builds, versions): not compared. */
const IGNORED = new Set(["timings", "ms", "build", "engine", "occt", "methods", "buildOps", "title"]);
const isShapeId = (x: unknown) => typeof x === "string" && /^[sn]\d+$/.test(x);

/** Where two answers differ (at most `max`), with the largest relative difference of numbers that were within tolerance. */
export function compareAnswers(a: unknown, b: unknown, tol = 1e-9, max = 8): { diffs: string[]; worst: number; worstAt?: string } {
  const diffs: string[] = [];
  let worst = 0;
  let worstAt = "";
  const walk = (x: unknown, y: unknown, path: string) => {
    if (diffs.length >= max) return;
    if (typeof x === "number" && typeof y === "number") {
      // The same within 1e-9 relative, or within OCCT's Precision::Confusion (1e-7 mm: two points closer than that are
      // one point to OCCT, Precision.hxx) for lengths and coordinates near zero or small.
      const d = Math.abs(x - y), s = Math.max(1, Math.abs(x), Math.abs(y));
      if (d / s > tol && d > CONFUSION) diffs.push(`${path}: ${x} vs ${y}`);
      else if (d / s > worst) { worst = d / s; worstAt = path; }
      return;
    }
    if (isShapeId(x) && isShapeId(y)) return;
    if (typeof x === "string" && typeof y === "string") {
      // An OCCT exception: the WebAssembly worker can only give its pointer ("OCCT error (5308416)"), the native one its text.
      if (x !== y && !(x.includes("OCCT error") && y.includes("OCCT error") && x.replace(/OCCT error.*/, "") === y.replace(/OCCT error.*/, ""))) diffs.push(`${path}: ${JSON.stringify(x).slice(0, 200)} vs ${JSON.stringify(y).slice(0, 200)}`);
      return;
    }
    if (Array.isArray(x) && Array.isArray(y)) {
      if (x.length !== y.length) diffs.push(`${path}: ${x.length} items vs ${y.length}`);
      for (let i = 0; i < Math.min(x.length, y.length); i++) walk(x[i], y[i], `${path}[${i}]`);
      return;
    }
    if (x && y && typeof x === "object" && typeof y === "object") {
      const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of keys) {
        if (IGNORED.has(k)) continue;
        const xv = (x as Record<string, unknown>)[k], yv = (y as Record<string, unknown>)[k];
        if (xv === undefined || yv === undefined) {
          if (xv !== yv) diffs.push(`${path}.${k}: ${xv === undefined ? "missing" : "present"} vs ${yv === undefined ? "missing" : "present"}`);
          continue;
        }
        walk(xv, yv, `${path}.${k}`);
      }
      return;
    }
    if (x !== y) diffs.push(`${path}: ${JSON.stringify(x)?.slice(0, 200)} vs ${JSON.stringify(y)?.slice(0, 200)}`);
  };
  walk(a, b, "");
  return { diffs, worst, worstAt };
}

/** The params with each shape id replaced through `to`. */
function mapIds(v: unknown, to: Map<string, string>): unknown {
  if (Array.isArray(v)) return v.map((x) => mapIds(x, to));
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => {
      if ((k === "shape" || k === "body") && typeof x === "string") return [k, to.get(x) ?? x];
      if (k === "shapes" && Array.isArray(x)) return [k, x.map((s) => (typeof s === "string" ? (to.get(s) ?? s) : mapIds(s, to)))];
      return [k, mapIds(x, to)];
    }));
  }
  return v;
}

export function twinEngine(o: EngineOptions = {}): Engine {
  const name = o.name ?? "engine:wasm";
  const a = wasmEngine(o);
  const b = routedEngine({ ...o, mode: "auto", name: `${name}:twin-wasm`, nativeName: `${name}:twin-native` });
  let readback: Engine | undefined;
  const ids = new Map<string, string>();
  const log = process.env.NIULANG_TWIN_LOG;
  const strict = process.env.NIULANG_TWIN_STRICT === "1";
  /** Both STEP texts read back by a third WebAssembly worker: their props. */
  const readBack = async (x: string, y: string) => {
    readback ??= wasmEngine({ ...o, name: `${name}:twin-readback` });
    const out: unknown[] = [];
    for (const t of [x, y]) {
      try {
        const r = await readback.call("load", { step: t });
        out.push(r.props);
        await readback.call("release", { shapes: [r.shape] });
      } catch (e) {
        out.push({ error: (e as Error).message });
      }
    }
    return out;
  };
  return {
    async call(method: EngineMethod, params: never, opts?: Parameters<Engine["call"]>[2]) {
      const before = JSON.stringify(b.answeredBy[method] ?? { native: 0, wasm: 0 });
      const pb = mapIds(params, ids) as never;
      // Progress goes to the caller from the WebAssembly worker only (two workers' fractions would interleave).
      const { onProgress: _p, ...quiet } = opts ?? {};
      const [ra, rb] = await Promise.allSettled([a.call(method, params, opts), b.call(method, pb, quiet)]);
      const after = b.answeredBy[method] ?? { native: 0, wasm: 0 };
      const was = JSON.parse(before) as { native: number; wasm: number };
      const by = after.native > was.native ? "native" : "wasm";
      let cmp: { diffs: string[]; worst: number; worstAt?: string };
      if (ra.status === "fulfilled" && rb.status === "fulfilled") {
        if (method === "info") cmp = { diffs: [], worst: 0 };
        else if (method === "exportStep") {
          const [x, y] = await readBack((ra.value as { step: string }).step, (rb.value as { step: string }).step);
          cmp = compareAnswers(x, y);
        } else cmp = compareAnswers(ra.value, rb.value);
        const sa = (ra.value as { shape?: unknown }).shape, sb = (rb.value as { shape?: unknown }).shape;
        if (typeof sa === "string" && typeof sb === "string") ids.set(sa, sb);
      } else if (ra.status === "rejected" && rb.status === "rejected") cmp = compareAnswers((ra.reason as Error).message, (rb.reason as Error).message);
      else cmp = { diffs: [ra.status === "rejected" ? `wasm failed: ${(ra.reason as Error).message}` : `routed failed: ${((rb as PromiseRejectedResult).reason as Error).message}`], worst: 0 };
      if (method === "release") for (const s of (params as { shapes?: string[] }).shapes ?? []) ids.delete(s);
      if (log) {
        const ops = method === "build" ? [...new Set(((params as { steps?: { op: string; skip?: string }[] }).steps ?? []).filter((s) => !s.skip).map((s) => s.op))] : undefined;
        appendFileSync(log, `${JSON.stringify({ test: (() => { try { const st = expect.getState(); return `${(st.testPath ?? "").split("/").pop()} > ${st.currentTestName ?? ""}`; } catch { return name; } })(), method, ...(ops ? { ops } : {}), by, same: cmp.diffs.length === 0, worst: cmp.worst, ...(cmp.worstAt ? { worstAt: cmp.worstAt } : {}), ...(cmp.diffs.length ? { diffs: cmp.diffs } : {}), ...(method === "build" && by === "wasm" && b.keptWasm.length ? { why: b.keptWasm.at(-1) } : {}) })}\n`);
      }
      if (strict && by === "native" && cmp.diffs.length) throw new Error(`native and WebAssembly differ on ${method}: ${cmp.diffs.join("; ")}`);
      if (ra.status === "rejected") throw ra.reason;
      return ra.value;
    },
    close() {
      a.close();
      b.close();
      readback?.close();
    },
    closeIfIdle() {
      const x = a.closeIfIdle?.() ?? false, y = b.closeIfIdle?.() ?? false;
      return x && y;
    },
  } as Engine;
}
