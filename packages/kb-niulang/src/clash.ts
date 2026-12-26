/**
 * The clash check's commands (Niulang D0090–D0092, batch 16 item 3): `clash.check` (a still assembly, or one
 * frame of a drive), `clash.sweep` (a motion: positions per step, or an angle / distance mate driven over a
 * range) and `clash.settings` (the assembly's tolerance, `views/assembly/clash.json`). Reads never write.
 *
 * Bodies go to the engine once per STEP (by its hash) and stay there as shapes; their meshes stay here as
 * BVHs for the fast check (@niulang/core clash.ts). After the engine restarts, shape ids are unknown: the cache
 * is dropped and the call runs again once.
 *
 * Every part is checked, at any depth of sub-assemblies (0243): a part inside one goes with it when only the
 * sub-assembly's place is given, and stands where its own mates turn it in a drive.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  add,
  applyPoint,
  type AssemblyView,
  type Box3,
  compose,
  inverse,
  type MateDraftWithId,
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
  len,
  lerpTransform,
  type DriveTarget,
  infoKey,
  makeDriver,
  MeshBvh,
  meshOverlap,
  oneMesh,
  type Methods,
  type OverlapAnswer,
  scale,
  type SweepReport,
  type SweepStep,
  type SweepStepResult,
  topOf,
  type Transform,
  type Vec3,
} from "@niulang/core";
import type { NiulangData } from "./kb.ts";
import { leftOutWords, madeExact } from "./mesh-exact.ts";
import { hashBytes, readStep } from "./step.ts";
import { readDriveLimits } from "./drive-limits.ts";
import { rememberClash } from "./review.ts";
import { cellFileAt } from "./cell-files.ts";
import { limitDriven, type Nested, standing } from "./nested.ts";

export type ClashMethod = "clash.check" | "clash.sweep" | "clash.settings";
type ClashHandlers = { [M in ClashMethod]: (params: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface ClashContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  /** The same with every part inside its sub-assemblies, and their mates (0243, nested.ts). */
  nested(view: AssemblyView): Promise<Nested>;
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
  /** Its shape in the engine; for a mesh (Niulang 0242) a name of its own, never sent to the engine. */
  shape: string;
  bvh: MeshBvh;
  isMesh?: true;
}
/**
 * Mesh bodies kept ready for the check: only as many as have this many triangles together (the newest always).
 * Measured 2026-12-23: 498 436 triangles hold 227 MB, so about 0.5 GB at the most. Safe to drop: made again from the file (2.2 s for that one).
 */
export const MESH_BVH_TRIANGLES = 1_000_000;
/** The oldest out until they fit; the last one always stays. */
export function bvhToKeep(c: Map<string, { bvh: { triangles: number } }>, most = MESH_BVH_TRIANGLES): void {
  let total = [...c.values()].reduce((s, x) => s + x.bvh.triangles, 0);
  for (const [k, x] of c) {
    if (total <= most || c.size === 1) break;
    total -= x.bvh.triangles;
    c.delete(k);
  }
}

/**
 * The most triangles kept between checks (0243; the memory had no bound before). A part's triangles and their boxes take 421
 * bytes a triangle (measured 2026-12-22, Node 24, a 180 000-triangle surface), so this is about 210 MB. Past it the parts longest unused go first, never those of
 * the check just done; their shapes are released in the engine too. All of it is safe to drop: a part is loaded again
 * from its STEP when it is next checked.
 */
export const CLASH_CACHE_TRIANGLES = 500_000;

/** What to forget: the entries longest unused (first in `order`) until the rest is within `most`, never one in `keep`. */
export function clashCacheOver(order: readonly { key: string; triangles: number }[], keep: ReadonlySet<string>, most = CLASH_CACHE_TRIANGLES): string[] {
  let total = order.reduce((s, x) => s + x.triangles, 0);
  const out: string[] = [];
  for (const x of order) {
    if (total <= most) break;
    if (keep.has(x.key)) continue;
    out.push(x.key);
    total -= x.triangles;
  }
  return out;
}

/** One body to check: which instance, which body, its shape in the engine. */
interface Part {
  instance: string;
  alias: string;
  body: string;
  loaded: Loaded;
}

const strip = ({ _dir, ...v }: AssemblyView & { _dir: string }): AssemblyView => v;

/**
 * Can these parts go straight into their places, from the side `from`? Every part in the way, by id; none: free;
 * undefined: not known by `until` (ms, as Date.now()). A pair that overlaps where both belong (a thread, a press fit) is
 * in the way only where it overlaps more than there.
 */
export type WayCheck = (moving: readonly string[], still: readonly string[], from: Vec3, until: number) => Promise<string[] | undefined>;
/** How much more than in place counts as more: the last digits of a volume, and a thread's turns against each other. FITTED. */
const MORE = 1.1;
export interface ClashTools { handlers: ClashHandlers; /** `f` gets the check with the assembly's bodies loaded; `skipped`: parts without a solid, by id. */ ways<T>(assembly: string, f: (check: WayCheck, skipped: string[]) => Promise<T>): Promise<T> }

export const clashHandlers = (ctx: ClashContext): ClashHandlers => clashTools(ctx).handlers;
export function clashTools(ctx: ClashContext): ClashTools {
  /** STEP hash → its shape and mesh in this engine. */
  let cache = new Map<string, Promise<Loaded>>();
  let cachedEngine: Engine | undefined;
  /** Checks running now, and the parts the last ones used: nothing is forgotten while a check runs. */
  let running = 0;
  const used = new Set<string>();

  async function trim(e: Engine) {
    const order: { key: string; triangles: number; shape: string }[] = [];
    for (const [key, p] of cache) {
      const l = await p.catch(() => undefined);
      if (l) order.push({ key, triangles: l.bvh.triangles, shape: l.shape });
    }
    if (running || cachedEngine !== e) return; // another check began meanwhile: it trims when it ends
    const gone = new Set(clashCacheOver(order, used));
    used.clear();
    if (!gone.size) return;
    for (const k of gone) cache.delete(k);
    await e.call("release", { shapes: order.filter((x) => gone.has(x.key)).map((x) => x.shape) }).catch(() => undefined); // an engine that restarted holds none of them
  }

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
      p.catch(() => cache.delete(key));
    } else cache.delete(key); // put back last: the order is the order of use
    cache.set(key, p);
    used.add(key);
    return p;
  }

  /** A mesh body: its own triangles, no engine. */
  const meshBvhs = new Map<string, Loaded>();
  async function loadMesh(abs: string): Promise<Loaded> {
    const r = await readStep(abs);
    const size = r.about ? r.about.bbox.flat().join() : "";
    const key = `mesh:${r.hash}:${size}`; // the same file in another unit is another body
    let l = meshBvhs.get(key);
    if (!l) l = { shape: key, bvh: new MeshBvh(oneMesh(r.meshes), !r.about?.closed, true), isMesh: true };
    meshBvhs.delete(key);
    meshBvhs.set(key, l);
    bvhToKeep(meshBvhs);
    return l;
  }

  /** The assembly's bodies, loaded; and what couldn't be checked. */
  async function partsOf(view: AssemblyView, e: Engine): Promise<{ parts: Part[]; skipped: ClashReport["skipped"]; left: string[] }> {
    if (cachedEngine !== e) { cache = new Map(); cachedEngine = e; }
    const parts: Part[] = [], skipped: ClashReport["skipped"] = [];
    const twice = madeExact((await ctx.open()).data); // Niulang 0248: a mesh and the exact body made from it are one part
    for (const inst of view.instances) {
      const bodies = inst.view.bodies.filter((b) => !twice.has(b.body.id) && existsSync(join(ctx.root, b.step)));
      if (!bodies.length) {
        if (view.instances.some((x) => x.in === inst.id)) continue; // a sub-assembly: its parts are checked themselves
        skipped.push({ instance: inst.id, alias: inst.alias, why: inst.view.board ? "a board drawn from its outline: no solid" : "no STEP body" });
        continue;
      }
      for (const b of bodies) {
        try {
          parts.push({ instance: inst.id, alias: inst.alias, body: b.body.id, loaded: b.body.mesh ? await loadMesh(join(ctx.root, b.step)) : await loadStep(e, join(ctx.root, b.step)) });
        } catch (err) {
          skipped.push({ instance: inst.id, alias: inst.alias, why: `${b.body.id}: ${(err as Error).message}` });
        }
      }
    }
    return { parts, skipped, left: leftOutWords(twice, view.instances.flatMap((x) => x.view.bodies.map((b) => b.body.id))) };
  }

  const openOf = (parts: Part[]) => { const open = [...new Set(parts.filter((p) => p.loaded.bvh.open).map((p) => p.alias))]; return open.length ? { open } : {}; };

  /** Every pair of bodies of different instances. */
  const pairsOf = (parts: Part[]) => parts.flatMap((a, i) => parts.slice(i + 1).filter((b) => b.instance !== a.instance).map((b) => [a, b] as const));

  /** Run with the engine; once more with a fresh cache when its shapes died with a restart. */
  async function withEngine<T>(f: (e: Engine) => Promise<T>): Promise<T> {
    const e = await ctx.engine();
    running++;
    try {
      return await f(e);
    } catch (err) {
      if (!/unknown shape/.test(String((err as Error)?.message))) throw err;
      cache = new Map();
      return await f(e);
    } finally {
      running--;
      if (!running) await trim(e);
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

  /** Where each part is, with some places given: a part inside a sub-assembly goes with it when only that one's is. */
  function placeOf(view: AssemblyView, over: Record<string, Transform> | undefined): (id: string) => Transform {
    const at = new Map<string, Transform>(), was = new Map(view.instances.map((i) => [i.id, i.transform]));
    for (const i of view.instances) {
      const up = i.in, there = over?.[i.id];
      at.set(i.id, there ?? (up && at.get(up) !== was.get(up) ? compose(at.get(up)!, compose(inverse(was.get(up)!), i.transform)) : i.transform));
    }
    return (id) => at.get(id)!;
  }

  /** Places by instance id, given by id or name. One it doesn't know is refused: passed over, "no clashes" would read as an answer about it. */
  function byId<T extends Record<string, Transform> | undefined>(view: AssemblyView, given: T): T {
    if (!given) return given;
    const out: Record<string, Transform> = {};
    for (const [key, t] of Object.entries(given)) {
      const named = view.instances.filter((i) => i.alias.toLowerCase() === key.trim().toLowerCase()), tops = named.filter((i) => !i.in);
      const fits = view.instances.some((i) => i.id === key) ? [key] : (tops.length ? tops : named).map((i) => i.id);
      if (fits.length !== 1) throw new Error(`${fits.length ? `several parts are called "${key}" (${fits.join(", ")}): give the id` : `no part "${key}" in ${view.item.title} (its parts: ${view.instances.map((i) => `${i.alias} (${i.id})`).join(", ") || "none"})`}`);
      if (out[fits[0]!]) throw new Error(`"${key}" is given twice, by name and by id`);
      out[fits[0]!] = t;
    }
    return out as T;
  }

  /** The fast check on every pair; which cross. Pairs placed against each other as last time answer from memory. */
  const fastMemo = new FastChecker();
  function fastPairs(pairs: ReturnType<typeof pairsOf>, at: (id: string) => Transform, band: number) {
    return pairs.filter(([a, b]) => fastMemo.check(`${a.instance}:${a.loaded.shape}|${b.instance}:${b.loaded.shape}`, a.loaded.bvh, at(a.instance), b.loaded.bvh, at(b.instance), band) !== "none");
  }

  function classify(a: Part, b: Part, o: OverlapAnswer, tolerance: number): ClashPair {
    const c = classifyOverlap(o, tolerance);
    return {
      a: a.instance, b: b.instance, aAlias: a.alias, bAlias: b.alias, bodies: [a.body, b.body], status: c.status, volume: o.volume,
      ...(c.depth !== undefined ? { depth: c.depth } : {}), ...(o.distance !== undefined ? { distance: o.distance } : {}), ...(o.apart !== undefined ? { apart: o.apart } : {}),
      ...(o.bbox && c.status === "clash" ? { bbox: o.bbox } : {}), ...(o.mesh && c.status === "clash" ? { mesh: o.mesh } : {}),
    };
  }

  async function exact(e: Engine, pairs: ReturnType<typeof pairsOf>, at: (id: string) => Transform, tolerance: number, mesh: boolean): Promise<{ pairs: ClashPair[]; ms: number }> {
    if (!pairs.length) return { pairs: [] as ClashPair[], ms: 0 };
    // Pairs with a mesh (Niulang 0242): by triangles, here; the rest in the engine, in the same order.
    if (pairs.some(([a, b]) => a.loaded.isMesh || b.loaded.isMesh)) {
      const t0 = performance.now();
      const own = new Map<(typeof pairs)[number], ClashPair>();
      for (const pr of pairs) {
        const [a, b] = pr;
        if (!a.loaded.isMesh && !b.loaded.isMesh) continue;
        if (own.size) await new Promise((r) => setImmediate(r)); // on the server's main thread: others' calls between two pairs
        let o: ReturnType<typeof meshOverlap>;
        try {
          o = meshOverlap(a.loaded.bvh, at(a.instance), b.loaded.bvh, at(b.instance), { tolerance, near: Math.max(CLASH_DEFAULTS.near, tolerance * 10), mesh });
        } catch (err) {
          throw new Error(`${a.alias} and ${b.alias} can't be checked: ${(err as Error).message}`);
        }
        const status = o.meets ? "clash" as const : o.distance !== undefined && o.distance <= tolerance ? "touching" as const : "clear" as const;
        const pair: ClashPair = { a: a.instance, b: b.instance, aAlias: a.alias, bAlias: b.alias, bodies: [a.body, b.body], status, volume: 0, byTriangles: true, ...(o.distance !== undefined ? { distance: o.distance } : {}), ...(o.apart !== undefined ? { apart: o.apart } : {}), ...(o.bbox ? { bbox: o.bbox } : {}), ...(o.mesh ? { mesh: o.mesh } : {}) };
        own.set(pr, pair);
      }
      const ms = performance.now() - t0;
      const rest = pairs.filter((pr) => !own.has(pr));
      const r: { pairs: ClashPair[]; ms: number } = await exact(e, rest, at, tolerance, mesh);
      return { pairs: pairs.map((pr) => own.get(pr) ?? r.pairs[rest.indexOf(pr)]!), ms: r.ms + ms };
    }
    const r = await e.call("overlap", { pairs: pairs.map(([a, b]) => ({ a: { shape: a.loaded.shape, transform: at(a.instance) }, b: { shape: b.loaded.shape, transform: at(b.instance) } })), near: Math.max(CLASH_DEFAULTS.near, tolerance * 10), mesh }, { label: "engine: overlap (clash check)" });
    return { pairs: r.pairs.map((o, i) => classify(pairs[i]![0], pairs[i]![1], o, tolerance)), ms: r.ms };
  }

  /**
   * Positions for a mate driven to `value`, walked from `from` (the positions at `fromValue`) by the drive's own
   * continuous solve (Niulang D0088, `makeDriver`), so the sweep sees exactly the frames the slider and Play show.
   */
  function jointDriver(view: AssemblyView, mates: MateDraftWithId[], target: DriveTarget, limits?: { min?: number; max?: number }) {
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

  const ways: ClashTools["ways"] = async (assembly, f) => {
    const v = await ctx.assemblyView(assembly), { view } = await ctx.nested(strip(v));
    const tol = toleranceOf(v), band = tol + MESH_DEFLECTION;
    return withEngine(async (e) => {
      const { parts, skipped } = await partsOf(view, e);
      const top = (id: string) => topOf(view.instances, id), own = placeOf(view, undefined);
      const boxOf = new Map(parts.map((p) => [p, placedBox(p.loaded.bvh, own(p.instance))]));
      /** What each pair overlaps by where both belong (mm³); -1: it does, but by triangles, without a volume. */
      const inPlace = new Map<string, number>();
      let breath = performance.now();
      const check: WayCheck = async (moving, still, from, until) => {
        const d = scale(from, 1 / len(from)), by = new Set<string>();
        for (const a of parts.filter((p) => moving.includes(top(p.instance)))) for (const b of parts.filter((p) => still.includes(top(p.instance)))) {
          const id = top(b.instance);
          if (by.has(id)) continue;
          const A = boxOf.get(a)!, B = boxOf.get(b)!, far = passes(A, B, d);
          if (far <= 0) continue;
          const key = `${a.instance}/${a.body}|${b.instance}/${b.body}`;
          if (Date.now() > until) return undefined;
          if (!inPlace.has(key)) {
            const p = fastOverlap(a.loaded.bvh, own(a.instance), b.loaded.bvh, own(b.instance), band) === "none" ? undefined : (await exact(e, [[a, b]], own, tol, false)).pairs[0];
            inPlace.set(key, p?.status !== "clash" ? 0 : p.byTriangles ? -1 : p.volume);
          }
          const there0 = inPlace.get(key)!;
          if (there0 < 0) continue;
          // Steps no longer than half of what goes through or of what it could go through, so nothing thin is stepped over.
          const thick = Math.min(...[A, B].map((x) => [0, 1, 2].reduce((t, k) => t + Math.abs(d[k]!) * (x.max[k]! - x.min[k]!), 0)));
          const n = Math.min(200, Math.max(8, Math.ceil(far / Math.max(thick / 2, 0.1))));
          let looks = 0;
          for (let i = 1; i <= n && looks < 3; i++) {
            if (Date.now() > until) return undefined;
            if (performance.now() - breath > 30) { await new Promise((r) => setImmediate(r)); breath = performance.now(); }
            const there = moveBy(own(a.instance), scale(d, (far * i) / n));
            if (fastOverlap(a.loaded.bvh, there, b.loaded.bvh, own(b.instance), band) === "none") continue;
            looks++; // the triangles say so: the exact shapes have the last word (a pin sliding in its hole)
            const r = await exact(e, [[a, b]], (x) => (x === a.instance ? there : own(x)), tol, false);
            if (r.pairs[0]?.status === "clash" && r.pairs[0].volume >= there0 * MORE) { by.add(id); break; }
          }
        }
        return [...by];
      };
      return f(check, [...new Set(skipped.map((x) => top(x.instance)))]);
    });
  };

  const handlers: ClashHandlers = {
    async "clash.check"({ assembly, transforms, tolerance, fast, mesh, by }) {
      const v = await ctx.assemblyView(assembly);
      const top = strip(v), { view } = await ctx.nested(top);
      const tol = tolerance ?? toleranceOf(v), moved = byId(view, transforms);
      return withEngine(async (e) => {
        const { parts, skipped, left } = await partsOf(view, e);
        const at = placeOf(view, moved);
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
        const out = { assembly: view.item.id, tolerance: tol, clashes: pairs.filter((p) => p.status === "clash"), touching: pairs.filter((p) => p.status === "touching"), clear: pairs.filter((p) => p.status === "clear").length, skipped, ...(left.length ? { left } : {}), ...openOf(parts), ms: +ms.toFixed(2) };
        const text = formatClash(out);
        // An agent's exact check of the parts where they stand (not a drive's frame): the review lens shows it (D0193).
        if (!fast && !transforms && by && ctx.isAgent?.(by)) rememberClash(ctx.root, view.item.id, top, { kind: "check", by, at: new Date().toISOString(), clashes: out.clashes.map((c) => ({ a: c.a, b: c.b, aAlias: c.aAlias, bAlias: c.bAlias })), text });
        return { ...out, text: fast ? `${text} (Fast mesh check: crossing only, no volumes; ${out.ms} ms.)` : text };
      });
    },

    async "clash.sweep"(p) {
      const v = await ctx.assemblyView(p.assembly);
      const top = strip(v), nested = await ctx.nested(top), view = nested.view;
      const tol = p.tolerance ?? toleranceOf(v);
      // The positions per step: given, or solved from a driven mate.
      let steps: SweepStep[];
      let at: (value: number, from: Record<string, Transform>, i: number) => Record<string, Transform>;
      let label = p.label, unit = p.unit ?? "";
      if (p.steps?.length) {
        steps = p.steps.map((x) => ({ ...x, transforms: byId(view, x.transforms) }));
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
        const mates: MateDraftWithId[] = [...standing(view, [...data.mates.values()].filter((m) => m.item === view.item.id).map((m) => m.value)).mates, ...nested.mates];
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
        const stored = readDriveLimits(ctx.root, v._dir)[infoKey(probe.info)] ?? limitDriven(nested, probe);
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
          await new Promise<void>((r) => setImmediate(r)); // others are answered between two positions (Q0054)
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
        let breath = performance.now();
        for (let i = 0; i < steps.length; i++) {
          // Many clear steps in a row wait for nothing: others get their turn in between (Q0054's 50 ms).
          if (performance.now() - breath > 30) { await new Promise((r) => setImmediate(r)); breath = performance.now(); }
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
            clashes: ex.filter((x) => x.status === "clash").map((x) => ({ a: x.a, b: x.b, aAlias: x.aAlias, bAlias: x.bAlias, volume: x.volume, ...(x.depth !== undefined ? { depth: x.depth } : {}), ...(x.byTriangles ? { byTriangles: true as const } : {}) })),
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
            a: n.a, b: n.b, aAlias: n.aAlias, bAlias: n.bAlias, ...(on.find(Boolean)?.byTriangles ? { byTriangles: true as const } : {}), ranges, most: { value: res[mostI]!.value, volume: on[mostI]!.volume },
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
        if (p.by && ctx.isAgent?.(p.by)) rememberClash(ctx.root, view.item.id, top, { kind: "sweep", by: p.by, at: new Date().toISOString(), clashes: pairs.map((x) => ({ a: x.a, b: x.b, aAlias: x.aAlias, bAlias: x.bAlias })), text });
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
  return { handlers, ways };
}

const moveBy = (t: Transform, by: Vec3): Transform => ({ translate: add(t.translate, by), rotate: t.rotate });
function placedBox(b: MeshBvh, t: Transform): Box3 {
  const { min, max } = b.root.box, out: Box3 = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) applyPoint(t, [x, y, z]).forEach((c, k) => { out.min[k] = Math.min(out.min[k]!, c); out.max[k] = Math.max(out.max[k]!, c); });
  return out;
}
/** How far box `a` goes along `d` until it is past box `b`; 0: it never comes by. */
function passes(a: Box3, b: Box3, d: Vec3): number {
  let from = 0, to = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]!) < 1e-9) { if (a.min[k]! >= b.max[k]! || a.max[k]! <= b.min[k]!) return 0; continue; }
    const t = [(b.min[k]! - a.max[k]!) / d[k]!, (b.max[k]! - a.min[k]!) / d[k]!];
    from = Math.max(from, Math.min(...t));
    to = Math.min(to, Math.max(...t));
  }
  return to > from && Number.isFinite(to) ? to : 0;
}
