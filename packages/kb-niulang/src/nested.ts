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
import { type Assembly, type AssemblyView, compose, couplingNow, flexibleParts, inverse, type Mate, type MateDraftWithId, type NestedMate, resolveMate, solveMates, type Transform } from "@niulang/core";

type Inst = AssemblyView["instances"][number];

export interface Nested {
  /** The assembly with every part inside it; `instances` of the top level come as they were. */
  view: AssemblyView;
  /** The mates its sub-assemblies' cells keep. */
  mates: NestedMate[];
  /** Where each part inside stands in its sub-assembly by its own cell (for `poses`: only what differs is kept). */
  own: Record<string, Transform>;
  depth: number;
  problems: string[];
}

export interface NestedContext {
  /** A cell's assembly view, as its own (its instances only). */
  sub(item: string): Promise<AssemblyView>;
  /** The mates a cell's assembly keeps (its own file's). */
  mates(item: string): Promise<Mate[]>;
}

const same = (a: Transform, b: Transform) => a.translate.every((x, k) => Math.abs(x - b.translate[k]!) < 1e-9) && a.rotate.every((x, k) => Math.abs(x - b.rotate[k]!) < 1e-12);
const poseMap = (asm: Pick<Assembly, "instances"> | undefined, id: string): Record<string, Transform> => asm?.instances.find((x) => x.id === id)?.poses ?? {};

/** Follow every sub-assembly of `top`. `longNames`: a part inside is called "Gearbox › Gear A" (for words), else its own name. */
export async function nestedAssembly(ctx: NestedContext, top: AssemblyView, opts: { longNames?: boolean } = {}): Promise<Nested> {
  const instances: Inst[] = [], mates: NestedMate[] = [], problems: string[] = [];
  const own: Record<string, Transform> = {}, poses: Record<string, Transform> = {};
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
  const out: Nested = { view: plain, mates: usable, own, depth, problems };
  if (!Object.keys(poses).length) return out;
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
  if (s.checks.some((c) => !c.holds)) return out;
  return { ...out, view: { ...posed, instances: posed.instances.map((i) => (s.moved.some((m) => m.instance === i.id) || i.in ? { ...i, transform: s.transforms[i.id]! } : i)) } };
}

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
