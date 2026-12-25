/**
 * An assembly with everything inside its sub-assemblies, at any depth (Niulang 0243, batch 43 n1): one list of parts for
 * opening (open.ts), mating (mates.ts), driving (assembly.ts) and the clash check (clash.ts), so they all see the same.
 *
 *  - A sub-assembly's instance stays (its cell's own bodies); its parts follow it as `<instance>/<their id there>`, with
 *    `in` naming the instance they sit in and their places composed (as `niulang.open` has done since batch 41 v1).
 *  - A sub-assembly that places its cell's **own bodies** (Niulang 0229): those are its parts, so its own instance no
 *    longer holds them (they were drawn twice), and a mate on one of them is found on the part (`resolveEnd`).
 *  - The **mates each sub-assembly's cell keeps** come along, ends and ids named from the top, so gears inside a gearbox
 *    turn together in the machine that uses it. They are changed in their own assembly only.
 *  - `poses` (assembly format v5): where a part that moves inside a sub-assembly was left in *this* assembly. Only parts
 *    their own mates leave free take theirs, and those mates are solved from there, so a sub-assembly changed since then
 *    still holds together (its own places are used when it can't).
 */
import { applyDir, type Assembly, type AssemblyView, compose, couplingNow, dot, type Driver, flexibleParts, IDENTITY, type InnerLimit, innerLimitOn, inverse, type Mate, type MateDraftWithId, type NestedMate, resolveMate, solveMates, sub, type Transform } from "@niulang/core";

type Inst = AssemblyView["instances"][number];

export interface Nested {
  /** The assembly with every part inside it; `instances` of the top level come as they were. */
  view: AssemblyView;
  /** The mates its sub-assemblies' cells keep. */
  mates: NestedMate[];
  /** Where each part inside stands in its sub-assembly by its own cell (for `poses`: only what differs is kept). */
  own: Record<string, Transform>;
  /**
   * The drive limits its sub-assemblies' cells keep (0119; a potentiometer's end stops): on a mate by the joint's key from
   * here, on a free movement by its direction, from where its part stands *here*. Of two assemblies that both keep some for
   * one joint, the bigger one's count; what is stored in this one goes before both.
   */
  limits: { mates: Limits; free: InnerLimit[] };
  depth: number;
  problems: string[];
}
type Limits = Record<string, { min: number; max: number }>;
/** The drive limits a cell keeps, as its own assembly means them: a free movement's from `at`, where the part stands on what holds it. */
export interface KeptLimits { mates: Limits; free: (InnerLimit & { at: Transform })[]; /** Why those on free movements can't be used. */ problem?: string }

export interface NestedContext {
  /** A cell's assembly view, as its own (its instances only). */
  sub(item: string): Promise<AssemblyView>;
  /** The mates a cell's assembly keeps (its own file's). */
  mates(item: string): Promise<Mate[]>;
  /** The drive limits a cell's assembly keeps; left out: not asked for (opening doesn't need them). */
  limits?(item: string): Promise<KeptLimits>;
}

const same = (a: Transform, b: Transform) => a.translate.every((x, k) => Math.abs(x - b.translate[k]!) < 1e-9) && a.rotate.every((x, k) => Math.abs(x - b.rotate[k]!) < 1e-12);
const poseMap = (asm: Pick<Assembly, "instances"> | undefined, id: string): Record<string, Transform> => asm?.instances.find((x) => x.id === id)?.poses ?? {};

/** Follow every sub-assembly of `top`. `longNames`: a part inside is called "Gearbox › Gear A" (for words), else its own name. */
export async function nestedAssembly(ctx: NestedContext, top: AssemblyView, opts: { longNames?: boolean } = {}): Promise<Nested> {
  const instances: Inst[] = [], mates: NestedMate[] = [], problems: string[] = [];
  const own: Record<string, Transform> = {}, poses: Record<string, Transform> = {};
  const kept: KeptLimits = { mates: {}, free: [] }, asked = new Map<string, Promise<KeptLimits>>();
  const limitsOf = (cell: string) => { const was = asked.get(cell) ?? ctx.limits!(cell).then((l) => { if (l.problem) problems.push(`${cell}: its drive limits aren't used: ${l.problem}`); return l; }); asked.set(cell, was); return was; }; // forty knobs of one cell ask once
  let depth = 1;
  const follow = async (list: readonly Inst[], asm: Pick<Assembly, "instances"> | undefined, into: Inst | undefined, chain: readonly string[], level: number, given: Record<string, Transform>) => {
    depth = Math.max(depth, level);
    for (const i0 of list) {
      const i: Inst = into
        ? { ...i0, id: `${into.id}/${i0.id}`, ...(opts.longNames ? { alias: `${into.alias} › ${i0.alias}` } : {}), transform: compose(into.transform, i0.transform), in: into.id }
        : i0;
      if (into) {
        own[i.id] = i0.transform;
        if (given[i0.id]) poses[i.id] = given[i0.id]!;
      }
      const at = instances.push(i) - 1;
      const cell = i0.view.item;
      // One of the cell's own bodies (Niulang 0229) is a part, not the assembly again.
      if (cell.cellKind !== "assembly" || i0.body) continue;
      if (chain.includes(cell.id)) {
        problems.push(`${[...chain, cell.id].join(" › ")}: ${cell.id} contains itself; followed once`);
        continue;
      }
      let sub: AssemblyView;
      try {
        sub = await ctx.sub(cell.id);
      } catch (e) {
        problems.push(`${i.id} (${cell.id}): ${(e as Error).message}`);
        continue;
      }
      const placed = new Set(sub.instances.flatMap((x) => (x.body ? [x.body] : [])));
      if (placed.size) instances[at] = { ...i, view: { ...i.view, bodies: i.view.bodies.filter((b) => !placed.has(b.body.id)) } };
      // The outer assembly's poses say more than the inner one's.
      const inner = { ...poseMap(asm, i0.id), ...Object.fromEntries(Object.entries(given).flatMap(([k, t]) => (k.startsWith(`${i0.id}/`) ? [[k.slice(i0.id.length + 1), t]] : []))) };
      if (ctx.limits) {
        // Before what is inside it, so the first of two for one joint is the bigger assembly's.
        const l = await limitsOf(cell.id);
        for (const [mate, x] of Object.entries(l.mates)) kept.mates[`mate:${i.id}/${mate}`] ??= x;
        for (const x of l.free) kept.free.push({ ...x, part: `${i.id}/${x.part}` });
      }
      await follow(sub.instances, sub.assembly, i, [...chain, cell.id], level + 1, inner);
      for (const m of await ctx.mates(cell.id)) {
        if (m.state !== "kept" || m.suppressed) continue;
        const end = (e: Mate["a"]) => ({ ...e, instance: `${i.id}/${e.instance}` });
        mates.push({ ...m, in: i.id, id: `${i.id}/${m.id}`, title: `${i.alias}: ${m.title}`, a: end(m.a), ...(m.b ? { b: end(m.b) } : {}), ...(m.a2 ? { a2: end(m.a2) } : {}), ...(m.b2 ? { b2: end(m.b2) } : {}) });
      }
    }
  };
  await follow(top.instances, top.assembly, undefined, [top.item.id], 1, {});
  const plain: AssemblyView = { ...top, instances };
  // A mate whose end isn't there any more is left out here, and said (its own assembly says it too).
  const usable = mates.filter((m) => {
    try {
      if (m.b) resolveMate(plain, m);
      else if (!instances.some((i) => i.id === m.a.instance)) throw new Error(`${m.a.instance} isn't there`);
      const cant = couplingNow(plain, m).problem; // two shafts that ended up on one line, a face where an axis was
      if (cant) throw new Error(cant);
      return true;
    } catch (e) {
      problems.push(`${m.title}: ${(e as Error).message}`);
      return false;
    }
  });
  const done = (view: AssemblyView): Nested => ({ view, mates: usable, own, limits: { mates: kept.mates, free: limitsHere(view, kept.free) }, depth, problems });
  if (!Object.keys(poses).length) return done(plain);
  const flex = flexibleParts(plain, usable);
  const places = new Map<string, Transform>();
  const posed: AssemblyView = {
    ...plain,
    instances: instances.map((i) => {
      const t = i.in ? compose(places.get(i.in)!, (flex.has(i.id) && poses[i.id]) || own[i.id]!) : i.transform;
      places.set(i.id, t);
      return { ...i, transform: t };
    }),
  };
  const s = solveMates(posed, usable, { flex });
  if (s.checks.some((c) => !c.holds)) return done(plain);
  return done({ ...posed, instances: posed.instances.map((i) => (s.moved.some((m) => m.instance === i.id) || i.in ? { ...i, transform: s.transforms[i.id]! } : i)) });
}

/** The limits the cells inside keep, counted from where the parts stand here (a knob left half turned has less way to go). */
function limitsHere(view: AssemblyView, kept: KeptLimits["free"]): InnerLimit[] {
  const out: InnerLimit[] = [], by = new Map(view.instances.map((i) => [i.id, i]));
  for (const { at, ...l } of kept) {
    const i = by.get(l.part), up = i?.in ? by.get(i.in) : undefined;
    if (!i || !up) continue; // the part is gone from its assembly
    if (out.some((x) => x.part === l.part && x.kind === l.kind && Math.abs(dot(x.dir, l.dir)) > 0.999)) continue;
    const now = moved(at, compose(inverse(up.transform), i.transform), l);
    out.push({ ...l, min: l.min - now, max: l.max - now });
  }
  return out;
}

/** How far a part has gone along or about a direction, between two places on what holds it (mm, or ° and then within the limits if a whole turn more or less is). */
function moved(from: Transform, to: Transform, l: InnerLimit): number {
  if (l.kind === "slide") return dot(sub(to.translate, from.translate), l.dir);
  const q = compose({ translate: [0, 0, 0], rotate: to.rotate }, inverse({ translate: [0, 0, 0], rotate: from.rotate })).rotate;
  const a = (2 * Math.atan2(dot([q[0], q[1], q[2]], l.dir), q[3]) * 180) / Math.PI, t = ((((a + 180) % 360) + 360) % 360) - 180;
  return [t, t + 360, t - 360].find((x) => x >= l.min - 1e-6 && x <= l.max + 1e-6) ?? t;
}

/** The limits a cell stores by the drive's own numbers, as movements: `view` and `mates` as that cell's Drive has them (one solve). */
export function keptLimits(stored: Limits, view: AssemblyView, mates: readonly MateDraftWithId[]): KeptLimits {
  const out: KeptLimits = { mates: {}, free: [] };
  let free: ReturnType<typeof solveMates>["free"] | undefined;
  for (const [key, l] of Object.entries(stored)) {
    const mate = /^mate:(.*)$/.exec(key)?.[1], [, part, k] = /^free:(.*):(\d+)$/.exec(key) ?? [];
    if (mate !== undefined) { out.mates[mate] = l; continue; }
    if (part === undefined) continue;
    if (!free) {
      // A mate of it whose face is gone: which movement a limit is on can't be told, but the assembly round it still opens.
      try { const s = solveMates(view, mates); free = [...s.free, ...(s.inside ?? [])]; } catch (e) { free = []; out.problem = (e as Error).message; }
    }
    const i = view.instances.find((x) => x.id === part), mo = free.find((f) => f.instance === part)?.motions?.[Number(k)];
    if (!i || !mo) continue; // held by now, or gone
    const up = inverse(view.instances.find((x) => x.id === i.in)?.transform ?? IDENTITY);
    out.free.push({ part, kind: mo.kind, dir: applyDir(up, mo.dir), at: compose(up, i.transform), ...l });
  }
  return out;
}

/** The limits inside for the movements a solve found, by the drive's keys (the Drive row's). */
export function limitKeys(nested: Nested, solve: ReturnType<typeof solveMates>): Limits {
  const out: Limits = { ...nested.limits.mates };
  for (const f of nested.limits.free.length ? (solve.inside ?? []) : []) (f.motions ?? []).forEach((mo, k) => { const l = innerLimitOn(nested.limits.free, nested.view, f.instance, mo); if (l) out[`free:${f.instance}:${k}`] = l; });
  return out;
}
/** The limit inside for what a drive drives. */
export const limitDriven = (nested: Nested, d: Driver): { min: number; max: number } | undefined => (d.free ? innerLimitOn(nested.limits.free, nested.view, d.info.instance, d.free) : nested.limits.mates[`mate:${d.info.mate}`]);

/** The assembly's own instances with solved places written in: `transform` at the top, `poses` for what moved inside. */
export function placesKept(instances: Assembly["instances"], n: Nested, ts: Record<string, Transform>): Assembly["instances"] {
  const flex = Object.keys(n.own).length ? flexibleParts(n.view, n.mates) : new Set<string>();
  return instances.map(({ poses: _old, ...i }) => {
    const poses = Object.fromEntries(n.view.instances.flatMap((x) => {
      if (!x.in || !x.id.startsWith(`${i.id}/`) || !flex.has(x.id)) return [];
      const t = compose(inverse(ts[x.in]!), ts[x.id]!);
      return same(t, n.own[x.id]!) ? [] : [[x.id.slice(i.id.length + 1), t]];
    }));
    return { ...i, transform: ts[i.id] ?? i.transform, ...(Object.keys(poses).length ? { poses } : {}) };
  });
}

/** An assembly's own mates that still have their parts, and the ones a change inside a sub-assembly left without (said, not solved). */
export function standing<M extends MateDraftWithId>(view: AssemblyView, mates: readonly M[]): { mates: M[]; lost: M[] } {
  const there = (m: M) => [m.a, m.b, m.a2, m.b2].every((e) => !e?.instance.includes("/") || view.instances.some((i) => i.id === e.instance));
  return { mates: mates.filter(there), lost: mates.filter((m) => !there(m)) };
}
