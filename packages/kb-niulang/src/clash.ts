/**
 * The clash check's commands (Niulang D0090–D0092, batch 16 item 3): `clash.check` (a still assembly, or one
 * frame of a drive), `clash.sweep` (a motion: positions per step, or an angle / distance mate driven over a
 * range) and `clash.settings` (the assembly's tolerance, `views/assembly/clash.json`). Reads never write.
 *
 * Bodies go to the engine once per STEP (by its hash) and stay there as shapes; their meshes stay here as
 * BVHs for the fast check (@niulang/core clash.ts). After the engine restarts, shape ids are unknown: the cache
 * is dropped and the call runs again once.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AssemblyView,
  CLASH_DEFAULTS,
  CLASH_SCHEMA_VERSION,
  type ClashPair,
  type ClashReport,
  classifyOverlap,
  type Engine,
  FastChecker,
  fastOverlap,
  formatClash,
  formatSweep,
  lerpTransform,
  type DriveTarget,
  infoKey,
  makeDriver,
  type Mate,
  MeshBvh,
  type Methods,
  type OverlapAnswer,
  type SweepReport,
  type SweepStep,
  type SweepStepResult,
  type Transform,
} from "@niulang/core";
import type { NiulangData } from "./kb.ts";
import { hashBytes } from "./step.ts";
import { readDriveLimits } from "./drive-limits.ts";
import { rememberClash } from "./review.ts";
import { cellFileAt } from "./cell-files.ts";

export type ClashMethod = "clash.check" | "clash.sweep" | "clash.settings";
type ClashHandlers = { [M in ClashMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface ClashContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  engine(): Promise<Engine>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  /** Before writing a file (relative to the root) outside `write`: undo keeps its bytes (Niulang D0107, D0117). */
  touch(rel: string): void;
  /** Whether `by` is an agent: its check of the parts where they stand, or its sweep, is kept for the review lens (Niulang D0193). */
  isAgent?(by: string): boolean;
}

/** The mesh the fast check uses (mm): fine enough that a pin in its hole stays within the band. */
const MESH_DEFLECTION = 0.02;

interface Loaded {
  shape: string;
  bvh: MeshBvh;
}

/** One body to check: which instance, which body, its shape in the engine. */
interface Part {
  instance: string;
  alias: string;
  body: string;
  loaded: Loaded;
}

const strip = ({ _dir, ...v }: AssemblyView & { _dir: string }): AssemblyView => v;

export function clashHandlers(ctx: ClashContext): ClashHandlers {
  /** STEP hash → its shape and mesh in this engine. */
  let cache = new Map<string, Promise<Loaded>>();
  let cachedEngine: Engine | undefined;

  async function loadStep(e: Engine, abs: string): Promise<Loaded> {
    const bytes = new Uint8Array(readFileSync(abs));
    const key = hashBytes(bytes);
    let p = cache.get(key);
    if (!p) {
      p = (async () => {
        const { shape } = await e.call("load", { step: new TextDecoder().decode(bytes) }, { label: "engine: load (clash check)" });
        const mesh = await e.call("tessellate", { shape, linearDeflection: MESH_DEFLECTION, angularDeflection: 0.3 });
        return { shape, bvh: new MeshBvh(mesh) };
      })();
      cache.set(key, p);
      p.catch(() => cache.delete(key));
    }
    return p;
  }

  /** The assembly's bodies, loaded; and what couldn't be checked. */
  async function partsOf(view: AssemblyView, e: Engine): Promise<{ parts: Part[]; skipped: ClashReport["skipped"] }> {
    if (cachedEngine !== e) { cache = new Map(); cachedEngine = e; }
    const parts: Part[] = [], skipped: ClashReport["skipped"] = [];
    for (const inst of view.instances) {
      const bodies = inst.view.bodies.filter((b) => existsSync(join(ctx.root, b.step)));
      if (!bodies.length) {
        skipped.push({ instance: inst.id, alias: inst.alias, why: inst.view.board ? "a board drawn from its outline: no solid" : "no STEP body" });
        continue;
      }
      for (const b of bodies) {
        try {
          parts.push({ instance: inst.id, alias: inst.alias, body: b.body.id, loaded: await loadStep(e, join(ctx.root, b.step)) });
        } catch (err) {
          skipped.push({ instance: inst.id, alias: inst.alias, why: `${b.body.id}: ${(err as Error).message}` });
        }
      }
    }
    return { parts, skipped };
  }

  /** Every pair of bodies of different instances. */
  const pairsOf = (parts: Part[]) => parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => b.instance !== a.instance).map((b) => [a, b] as const));

  /** Run with the engine; once more with a fresh cache when its shapes died with a restart. */
  async function withEngine<T>(f: (e: Engine) => Promise<T>): Promise<T> {
    const e = await ctx.engine();
    try {
      return await f(e);
    } catch (err) {
      if (!/unknown shape/.test(String((err as Error)?.message))) throw err;
      cache = new Map();
      return f(e);
    }
  }

  function settingsPath(dir: string) {
    return cellFileAt(ctx.root, dir, "clash.json");
  }
  function toleranceOf(v: AssemblyView & { _dir: string }): number {
    const abs = join(ctx.root, settingsPath(v._dir));
    if (!existsSync(abs)) return CLASH_DEFAULTS.tolerance;
    try {
      const raw = JSON.parse(readFileSync(abs, "utf8")) as Record<string, { kind?: string; tolerance?: unknown }>;
      const s = Object.values(raw).find((x) => x?.kind === "clash-settings");
      return typeof s?.tolerance === "number" && s.tolerance >= 0 ? s.tolerance : CLASH_DEFAULTS.tolerance;
    } catch {
      return CLASH_DEFAULTS.tolerance;
    }
  }

  const placeOf = (view: AssemblyView, over: Record<string, Transform> | undefined) => (id: string): Transform => over?.[id] ?? view.instances.find((i) => i.id === id)!.transform;

  /** The fast check on every pair; which cross. Pairs placed against each other as last time answer from memory. */
  const fastMemo = new FastChecker();
  function fastPairs(pairs: ReturnType<typeof pairsOf>, at: (id: string) => Transform, band: number) {
    return pairs.filter(([a, b]) => fastMemo.check(`${a.loaded.shape}|${b.loaded.shape}`, a.loaded.bvh, at(a.instance), b.loaded.bvh, at(b.instance), band) !== "none");
  }

  function classify(a: Part, b: Part, o: OverlapAnswer, tolerance: number): ClashPair {
    const c = classifyOverlap(o, tolerance);
    return {
      a: a.instance, b: b.instance, aAlias: a.alias, bAlias: b.alias, bodies: [a.body, b.body], status: c.status, volume: o.volume,
      ...(c.depth !== undefined ? { depth: c.depth } : {}), ...(o.distance !== undefined ? { distance: o.distance } : {}), ...(o.apart !== undefined ? { apart: o.apart } : {}),
      ...(o.bbox && c.status === "clash" ? { bbox: o.bbox } : {}), ...(o.mesh && c.status === "clash" ? { mesh: o.mesh } : {}),
    };
  }

  async function exact(e: Engine, pairs: ReturnType<typeof pairsOf>, at: (id: string) => Transform, tolerance: number, mesh: boolean) {
    if (!pairs.length) return { pairs: [] as ClashPair[], ms: 0 };
    const r = await e.call("overlap", { pairs: pairs.map(([a, b]) => ({ a: { shape: a.loaded.shape, transform: at(a.instance) }, b: { shape: b.loaded.shape, transform: at(b.instance) } })), near: Math.max(CLASH_DEFAULTS.near, tolerance * 10), mesh }, { label: "engine: overlap (clash check)" });
    return { pairs: r.pairs.map((o, i) => classify(pairs[i]![0], pairs[i]![1], o, tolerance)), ms: r.ms };
  }

  /**
   * Positions for a mate driven to `value`, walked from `from` (the positions at `fromValue`) by the drive's own
   * continuous solve (Niulang D0088, `makeDriver`), so the sweep sees exactly the frames the slider and Play show.
   */
  function jointDriver(view: AssemblyView, mates: Mate[], target: DriveTarget, limits?: { min?: number; max?: number }) {
    if ("mate" in target) {
      const mate = mates.find((m) => m.id === target.mate)!;
      if (mate.mate !== "angle" && mate.mate !== "distance" && mate.mate !== "insert") throw new Error(`${mate.title} is a ${mate.mate} mate: only an angle, distance or insert mate can be driven`);
    }
    const d = makeDriver(view, mates, target, limits);
    return {
      info: d.info,
      /** The driven value where the parts are now. */
      start: d.info.value,
      at: (value: number, from: Record<string, Transform>, fromValue: number): Record<string, Transform> =>
        d.at(value, { value: fromValue, transforms: from, holds: true, miss: 0, misses: [], ms: 0 }).transforms,
    };
  }

  const handlers: ClashHandlers = {
    async "clash.check"({ assembly, transforms, tolerance, fast, mesh, by }) {
      const v = await ctx.assemblyView(assembly);
      const view = strip(v);
      const tol = tolerance ?? toleranceOf(v);
      return withEngine(async (e) => {
        const { parts, skipped } = await partsOf(view, e);
        const at = placeOf(view, transforms);
        const all = pairsOf(parts);
        let pairs: ClashPair[];
        let ms = 0;
        if (fast) {
          const t0 = performance.now();
          const crossing = new Set(fastPairs(all, at, tol + MESH_DEFLECTION));
          ms = performance.now() - t0;
          pairs = all.map((pr) => ({ a: pr[0].instance, b: pr[1].instance, aAlias: pr[0].alias, bAlias: pr[1].alias, bodies: [pr[0].body, pr[1].body], status: crossing.has(pr) ? "clash" : "clear", volume: 0 }));
        } else {
          const r = await exact(e, all, at, tol, mesh !== false);
          pairs = r.pairs;
          ms = r.ms;
        }
        const out = { assembly: view.item.id, tolerance: tol, clashes: pairs.filter((p) => p.status === "clash"), touching: pairs.filter((p) => p.status === "touching"), clear: pairs.filter((p) => p.status === "clear").length, skipped, ms: +ms.toFixed(2) };
        const text = formatClash(out);
        // An agent's exact check of the parts where they stand (not a drive's frame): the review lens shows it (D0193).
        if (!fast && !transforms && by && ctx.isAgent?.(by)) rememberClash(ctx.root, view.item.id, view, { kind: "check", by, at: new Date().toISOString(), clashes: out.clashes.map((c) => ({ a: c.a, b: c.b, aAlias: c.aAlias, bAlias: c.bAlias })), text });
        return { ...out, text: fast ? `${text} (Fast mesh check: crossing only, no volumes; ${out.ms} ms.)` : text };
      });
    },

    async "clash.sweep"(p) {
      const v = await ctx.assemblyView(p.assembly);
      const view = strip(v);
      const tol = p.tolerance ?? toleranceOf(v);
      // The positions per step: given, or solved from a driven mate.
      let steps: SweepStep[];
      let at: (value: number, from: Record<string, Transform>, i: number) => Record<string, Transform>;
      let label = p.label, unit = p.unit ?? "";
      if (p.steps?.length) {
        steps = p.steps;
        // Between two given steps (for halving): each instance's placement part of the way (FITTED: the drive's own positions would be exact).
        at = (value, _from, i) => {
          const s0 = steps[i - 1]!, s1 = steps[i]!;
          const t = s1.value === s0.value ? 1 : (value - s0.value) / (s1.value - s0.value);
          const ids = new Set([...Object.keys(s0.transforms), ...Object.keys(s1.transforms)]);
          const base = placeOf(view, undefined);
          return Object.fromEntries([...ids].map((id) => [id, lerpTransform(s0.transforms[id] ?? base(id), s1.transforms[id] ?? base(id), t)]));
        };
        label ??= "the motion";
      } else {
        if (!p.mate && !p.instance) throw new Error("give steps (positions per step), or a mate, or an instance (its free movement, motion as in drive)");
        const { data } = await ctx.open();
        const mates = [...data.mates.values()].filter((m) => m.item === view.item.id).map((m) => m.value);
        let target: DriveTarget;
        let title: string | undefined;
        if (p.mate) {
          const mate = mates.find((m) => m.id === p.mate) ?? mates.find((m) => m.title.toLowerCase() === p.mate!.toLowerCase());
          if (!mate) throw new Error(`no mate "${p.mate}" in ${view.item.title} (mates: ${mates.map((m) => `${m.id} (${m.title})`).join(", ") || "none"})`);
          target = { mate: mate.id };
          title = mate.title;
        } else target = { instance: p.instance!, ...(p.motion !== undefined ? { motion: p.motion } : {}) };
        // From / to: given, else the joint's stored limits (Niulang D0119), else the drive's defaults.
        const probe = makeDriver(view, mates, target);
        const stored = readDriveLimits(ctx.root, v._dir)[infoKey(probe.info)];
        const drive = jointDriver(view, mates, target, stored);
        const from = p.from ?? drive.info.min, to = p.to ?? drive.info.max;
        const n = Math.max(2, Math.min(1000, Math.round(p.count ?? 31)));
        steps = [];
        let last: Record<string, Transform> = Object.fromEntries(view.instances.map((i) => [i.id, i.transform]));
        let lastValue = drive.start;
        for (let i = 0; i < n; i++) {
          const value = from + ((to - from) * i) / (n - 1);
          last = drive.at(value, last, lastValue);
          lastValue = value;
          steps.push({ value: +value.toFixed(9), transforms: last });
        }
        at = (value, from, i) => drive.at(value, from, steps[i - 1]!.value);
        label ??= title ?? drive.info.label;
        unit = p.unit ?? (drive.info.unit === "°" ? "°" : " mm");
      }
      return withEngine(async (e) => {
        const t0 = performance.now();
        const { parts } = await partsOf(view, e);
        const all = pairsOf(parts);
        const band = tol + MESH_DEFLECTION;
        const res: SweepStepResult[] = [];
        const crossingAt: Set<(typeof all)[number]>[] = [];
        let fastTotal = 0, exactTotal = 0, exactSteps = 0;
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i]!;
          const place = placeOf(view, s.transforms);
          const f0 = performance.now();
          const crossing = fastPairs(all, place, band);
          fastTotal += performance.now() - f0;
          crossingAt.push(new Set(crossing));
          // Exact where the fast check sees crossing, and on the first and last step (for what touches).
          const ends = i === 0 || i === steps.length - 1;
          const check = ends ? all : crossing;
          let ex: ClashPair[] = [];
          if (check.length) {
            const r = await exact(e, check, place, tol, false);
            ex = r.pairs;
            exactTotal += r.ms;
            exactSteps++;
          }
          res.push({
            value: s.value,
            clashes: ex.filter((x) => x.status === "clash").map((x) => ({ a: x.a, b: x.b, aAlias: x.aAlias, bAlias: x.bAlias, volume: x.volume, ...(x.depth !== undefined ? { depth: x.depth } : {}) })),
            touching: ex.filter((x) => x.status === "touching").map((x) => ({ a: x.a, b: x.b, aAlias: x.aAlias, bAlias: x.bAlias })),
            exact: check.length > 0,
          });
        }
        // Per pair: runs of clashing steps, the most overlap, and where contact begins / ends (halving with the fast check).
        const resolution = p.resolution ?? Math.abs((steps[steps.length - 1]!.value - steps[0]!.value) / Math.max(1, steps.length - 1)) / 100;
        const key = (a: string, b: string) => `${a}\u0000${b}`;
        const names = new Map<string, { a: string; b: string; aAlias: string; bAlias: string }>();
        for (const r of res) for (const c of r.clashes) names.set(key(c.a, c.b), c);
        const pairs: SweepReport["pairs"] = [];
        for (const [k, n] of names) {
          const on = res.map((r) => r.clashes.find((c) => key(c.a, c.b) === k));
          const ranges: [number, number][] = [];
          for (let i = 0; i < on.length; i++) if (on[i] && !on[i - 1]) {
            let j = i;
            while (on[j + 1]) j++;
            ranges.push([res[i]!.value, res[j]!.value]);
          }
          const mostI = on.reduce((m, c, i) => ((c?.volume ?? 0) > (on[m]?.volume ?? 0) ? i : m), on.findIndex(Boolean));
          const pp = all.filter(([a, b]) => key(a.instance, b.instance) === k);
          const crossesAt = (value: number, i: number): boolean => {
            const tr = at(value, steps[i - 1]!.transforms, i);
            const place = placeOf(view, tr);
            return pp.some(([a, b]) => fastOverlap(a.loaded.bvh, place(a.instance), b.loaded.bvh, place(b.instance), band) !== "none");
          };
          /** Halve between step i−1 and step i to where the fast check changes. */
          const edge = (i: number): number => {
            let lo = res[i - 1]!.value, hi = res[i]!.value;
            const loState = crossesAt(lo, i);
            for (let it = 0; it < 40 && Math.abs(hi - lo) > resolution; it++) {
              const mid = (lo + hi) / 2;
              if (crossesAt(mid, i) === loState) lo = mid; else hi = mid;
            }
            return +((lo + hi) / 2).toFixed(6);
          };
          const first = on.findIndex((c, i) => c && i > 0 && !on[i - 1]);
          const clears = on.findIndex((c, i) => !c && i > 0 && on[i - 1]);
          pairs.push({
            ...n, ranges, most: { value: res[mostI]!.value, volume: on[mostI]!.volume },
            ...(first > 0 ? { firstContact: edge(first) } : {}),
            ...(clears > 0 ? { clearsAt: edge(clears) } : {}),
          });
        }
        const out = {
          assembly: view.item.id, label: label ?? "the motion", unit, tolerance: tol, steps: res, pairs,
          timing: { fastMs: +(fastTotal / steps.length).toFixed(3), exactMs: +(exactSteps ? exactTotal / exactSteps : 0).toFixed(2), exactSteps, totalMs: +(performance.now() - t0).toFixed(1) },
        };
        const text = formatSweep(out);
        // An agent's sweep: the review lens lights the pairs that clash anywhere in the motion (D0193).
        if (p.by && ctx.isAgent?.(p.by)) rememberClash(ctx.root, view.item.id, view, { kind: "sweep", by: p.by, at: new Date().toISOString(), clashes: pairs.map((x) => ({ a: x.a, b: x.b, aAlias: x.aAlias, bAlias: x.bAlias })), text });
        return { ...out, text };
      });
    },

    async "clash.settings"({ assembly, tolerance, by }) {
      const v = await ctx.assemblyView(assembly);
      if (tolerance === undefined) {
        const t = toleranceOf(v);
        return { tolerance: t, text: `Clash tolerance for ${v.item.title}: ${t} mm (faces closer than this, or overlapping less, are touching).` };
      }
      if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 5) throw new Error("the clash tolerance is in mm, from 0 to 5");
      const path = settingsPath(v._dir);
      const abs = join(ctx.root, path);
      if (!existsSync(abs)) {
        ctx.touch(path);
        mkdirSync(join(abs, ".."), { recursive: true });
        writeFileSync(abs, "{}\n");
      }
      await ctx.write(path, { id: `clash-${v.item.id}`, kind: "clash-settings", schemaVersion: CLASH_SCHEMA_VERSION, tolerance, about: [{ item: v.item.id }] }, by);
      return { tolerance, text: `Clash tolerance for ${v.item.title} set to ${tolerance} mm.` };
    },
  };
  return handlers;
}
