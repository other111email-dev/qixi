/**
 * A walkthrough that builds an assembly up (batch 49 item 9): where each part lies before its turn, the way it takes to
 * its place, and whether the order can be built at all. Only shown: nothing here is written to the assembly.
 *
 *  - A part whose turn hasn't come lies **beside** the assembly, on the same floor, like parts on a table. The first step's
 *    largest part (or what that step says is in place already) stands where it belongs from the start: the rest is built onto it.
 *  - At its step it goes over the others to **just off** its place, waits there a moment, and goes **in**. How far each part
 *    is on its way is one number, 0 beside, 1 just off, 2 in place, so Back is the same way the other way round, from
 *    wherever the parts are when it is pressed.
 *
 * Portable (Zhinü D0019).
 */
import type { AssemblyView } from "./api.ts";
import type { Transform, Vec3 } from "./format.ts";
import { add, dot, len, norm, scale, sub } from "./geom.ts";
import { activeMates, dirOfGeom, endWorld, type MateDraftWithId, movedWith } from "./mates.ts";
import { type Box3, comesOff, type ShapeMark, outward, placedAt, topOf, unionBox, type WalkStep } from "./walkthrough.ts";

type Inst = { id: string; transform: Transform; in?: string | undefined };

/** A part's way, as shifts from where it belongs: `over` goes from beside to just off its place, then straight in. */
export interface WayIn { over: Vec3[]; /** The step it goes in at; none: no step puts it in, it stays beside. */ step?: number }
export interface WalkPlan { ways: Record<string, WayIn>; /** Everything it shows at any time: what the view must hold. */ box: Box3 | undefined }

/** The side a step's parts come from: given, or found when it was checked. */
export const cameFrom = (s: Pick<WalkStep, "direction" | "way">): Vec3 | undefined => (s.direction && len(s.direction) > 1e-9 ? s.direction : s.way?.found);

/** The step each part goes in at: the first that is about it. */
export function goesInAt(steps: readonly WalkStep[]): Map<string, number> {
  const out = new Map<string, number>();
  steps.forEach((s, k) => { for (const id of s.parts) if (!out.has(id)) out.set(id, k); });
  return out;
}

const size = (b: Box3) => len(sub(b.max, b.min));
const moved = (b: Box3, by: Vec3): Box3 => ({ min: add(b.min, by), max: add(b.max, by) });
const all = (list: Iterable<Box3>): Box3 | undefined => { let out: Box3 | undefined; for (const b of list) out = unionBox(out, b); return out; };
const meet = (a: Box3, b: Box3, skin = 0) => [0, 1, 2].every((k) => a.min[k]! < b.max[k]! - skin && b.min[k]! < a.max[k]! - skin);
/** How far a box reaches along `d`. */
const reach = (b: Box3, d: Vec3) => d.reduce((s, x, k) => s + (x > 0 ? b.max[k]! : b.min[k]!) * x, 0);

/** The parts that stand in place from the start: what the first step about a part says is, else its largest part (by its shape as the step keeps it). */
export function standsFirst(steps: readonly WalkStep[]): string[] {
  const first = steps.find((s) => s.parts.length);
  if (!first) return [];
  if (first.placed?.length) return first.placed;
  const area = (id: string) => first.was[id]?.shape?.area ?? 0;
  return [first.parts.reduce((a, b) => (area(b) > area(a) ? b : a))];
}

/**
 * Put boxes beside `by`, on its floor: in rows no deeper than it needs to be, to the right (+x) or in front (−y),
 * whichever keeps the whole smaller. Answers each one's shift. The order given is kept, nearest first.
 */
export function layBeside(list: readonly { id: string; box: Box3 }[], by: Box3, gap: number): Record<string, Vec3> {
  if (!list.length) return {};
  const lay = (out: 0 | 1): { shifts: Record<string, Vec3>; box: Box3 } => {
    const along = out === 0 ? 1 : 0, wide = (b: Box3, k: number) => b.max[k]! - b.min[k]!;
    const area = list.reduce((s, x) => s + (wide(x.box, 0) + gap) * (wide(x.box, 1) + gap), 0);
    const room = Math.max(wide(by, along), Math.sqrt(area), ...list.map((x) => wide(x.box, along)));
    const shifts: Record<string, Vec3> = {};
    let box = by, row = gap, at = 0, deep = 0;
    for (const { id, box: b } of list) {
      if (at > 0 && at + wide(b, along) > room + 1e-6) { row += deep + gap; at = 0; deep = 0; }
      const s: Vec3 = [0, 0, by.min[2] - b.min[2]];
      // In front: from the right end on, clear of the view cube's corner.
      s[along] = out === 0 ? by.min[along]! + at - b.min[along]! : by.max[along]! - at - b.max[along]!;
      s[out] = out === 0 ? by.max[0] + row - b.min[0] : by.min[1] - row - b.max[1];
      shifts[id] = s;
      box = unionBox(box, moved(b, s));
      at += wide(b, along) + gap;
      deep = Math.max(deep, wide(b, out));
    }
    return { shifts, box };
  };
  const right = lay(0), front = lay(1);
  return (size(front.box) < size(right.box) * 0.9 ? front : right).shifts;
}

/** How a way's `unchecked` ends when a part has no solid: looking again never helps. */
export const NO_SOLID = "has no solid to check";

/** How far `b` has to go along `d` until it is past every one of `still` that is in its way there. */
function clearOf(b: Box3, still: readonly Box3[], d: Vec3): number {
  const k = d.findIndex((x) => Math.abs(Math.abs(x) - 1) < 1e-6);
  const inWay = k < 0 ? still : still.filter((s) => [0, 1, 2].every((i) => i === k || (b.min[i]! < s.max[i]! && s.min[i]! < b.max[i]!)));
  return Math.max(0, ...inWay.map((s) => reach(s, d) + reach(b, scale(d, -1))));
}

/** Where each part lies and the way it takes, for all steps at once: the same whichever step is shown. `boxes`: where the assembly has them. */
export function walkPlan(instances: readonly Inst[], boxes: Readonly<Record<string, Box3>>, steps: readonly WalkStep[]): WalkPlan {
  const tops = instances.filter((i) => !i.in && boxes[i.id]).map((i) => i.id);
  const whole = all(tops.map((id) => boxes[id]!));
  if (!whole) return { ways: {}, box: undefined };
  const enters = goesInAt(steps), stands = new Set(standsFirst(steps));
  const waiting = tops.filter((id) => !stands.has(id)).sort((a, b) => (enters.get(a) ?? Infinity) - (enters.get(b) ?? Infinity) || tops.indexOf(a) - tops.indexOf(b));
  const gap = Math.max(1, size(whole) * 0.1);
  const beside = layBeside(waiting.map((id) => ({ id, box: boxes[id]! })), whole, gap);
  const ways: Record<string, WayIn> = {};
  let box = whole;
  for (const id of waiting) {
    const from = beside[id]!, k = enters.get(id);
    box = unionBox(box, moved(boxes[id]!, from));
    if (k === undefined) { ways[id] = { over: [from] }; continue; }
    const step = steps[k]!, group = step.parts.filter((x) => boxes[x] && !stands.has(x) && enters.get(x) === k), here = all(group.map((x) => boxes[x]!))!;
    const inPlace = new Set([...stands, ...placedAt(steps, k)]);
    const still = tops.filter((x) => inPlace.has(x) && !group.includes(x)).map((x) => boxes[x]!);
    const d = norm(cameFrom(step) ?? outward(here, whole));
    const off = scale(d, step.distance ?? clearOf(here, still, d) + gap);
    const lying = waiting.filter((x) => !inPlace.has(x) && !group.includes(x)).map((x) => moved(boxes[x]!, beside[x]!));
    ways[id] = { step: k, over: overTo(boxes[id]!, from, off, [...still, ...lying], gap) };
    for (const p of ways[id]!.over) box = unionBox(box, moved(boxes[id]!, p));
  }
  return { ways, box };
}

/** From beside to just off its place: straight when nothing is in between, else up, over and down. */
function overTo(b: Box3, from: Vec3, to: Vec3, others: readonly Box3[], gap: number): Vec3[] {
  const N = 24;
  const hit = Array.from({ length: N + 1 }, (_, n) => moved(b, add(from, scale(sub(to, from), n / N)))).some((x) => others.some((o) => meet(x, o, 1e-6)));
  if (!hit) return [from, to];
  const lane = unionBox(moved(b, from), moved(b, to));
  const tops = others.filter((o) => [0, 1].every((k) => lane.min[k]! < o.max[k]! && o.min[k]! < lane.max[k]!)).map((o) => o.max[2]);
  const up = Math.max(from[2], to[2], ...tops.map((z) => z - b.min[2] + gap / 3));
  const pts: Vec3[] = [from, [from[0], from[1], up], [to[0], to[1], up], to];
  return pts.filter((p, k) => k === 0 || len(sub(p, pts[k - 1]!)) > 1e-6);
}

/** Where along its way a part is: 0 beside, 1 just off its place, 2 in place. Corners are rounded. */
export function alongWay(way: WayIn, u: number): Vec3 {
  const p = way.over, last = p[p.length - 1]!;
  if (u >= 1) return scale(last, Math.max(0, 2 - u));
  const lens = p.slice(1).map((x, k) => len(sub(x, p[k]!))), total = lens.reduce((a, b) => a + b, 0);
  let s = Math.max(0, u) * total, k = 0;
  while (k < lens.length - 1 && s > lens[k]!) s -= lens[k++]!;
  if (!lens.length || !(lens[k]! > 0)) return p[0]!;
  const at = (i: number, t: number): Vec3 => add(p[i]!, scale(sub(p[i + 1]!, p[i]!), t / lens[i]!));
  /** Round the corner between legs i and i + 1, `x` past it (before: negative). */
  const corner = (i: number, x: number, r: number): Vec3 => {
    const t = (x + r) / (2 * r), a = at(i, lens[i]! - r), c = p[i + 1]!, e = at(i + 1, r);
    return add(add(scale(a, (1 - t) ** 2), scale(c, 2 * t * (1 - t))), scale(e, t * t));
  };
  const r = (i: number) => 0.45 * Math.min(lens[i]!, lens[i + 1]!);
  if (k < lens.length - 1 && lens[k]! - s < r(k)) return corner(k, s - lens[k]!, r(k));
  if (k > 0 && s < r(k - 1)) return corner(k - 1, s, r(k - 1));
  return at(k, s);
}

/** How far each part is once step `k` has been shown: in place, or beside. */
export function walkAt(plan: WalkPlan, steps: readonly WalkStep[], k: number): Record<string, number> {
  const inPlace = new Set([...placedAt(steps, k), ...(steps[k]?.parts ?? [])]);
  return Object.fromEntries(Object.keys(plan.ways).map((id) => [id, inPlace.has(id) ? 2 : 0]));
}

/** Where the parts are shown when each is `u` along its way. A sub-assembly takes its parts along. */
export function walkPoses(instances: readonly Inst[], plan: WalkPlan, u: Readonly<Record<string, number>>): Record<string, Transform> {
  const out: Record<string, Transform> = {};
  for (const [id, way] of Object.entries(plan.ways)) {
    const by = alongWay(way, u[id] ?? 0);
    if (len(by) < 1e-9) continue;
    for (const x of movedWith(instances, [id])) {
      const own = instances.find((i) => i.id === x);
      if (own) out[x] = { translate: add(own.transform.translate, by), rotate: own.transform.rotate };
    }
  }
  return out;
}

/** The part each side of a group comes off to, the likeliest first: what its mates' faces say, up, along its mates' axes, then the rest. */
export function sidesToTry(view: AssemblyView, group: readonly string[], joins: readonly { m: MateDraftWithId; a: string; b: string }[], still: readonly string[]): Vec3[] {
  const held = joins.filter((j) => (group.includes(j.a) && still.includes(j.b)) || (group.includes(j.b) && still.includes(j.a)));
  const said = group.map((id) => comesOff(view, id, held.filter((j) => j.a === id || j.b === id))).filter((d) => !!d);
  const axes = held.filter((j) => j.m.mate === "concentric" || j.m.mate === "insert").flatMap((j) => {
    try { const g = endWorld(view, j.m.a); return g.kind === "axis" ? [dirOfGeom(g), scale(dirOfGeom(g), -1)] : []; } catch { return []; }
  });
  const out: Vec3[] = [];
  for (const d of [...said, [0, 0, 1] as Vec3, ...axes, [0, -1, 0] as Vec3, [1, 0, 0] as Vec3, [-1, 0, 0] as Vec3, [0, 1, 0] as Vec3, [0, 0, -1] as Vec3]) {
    const u = norm(d).map((x) => Number(x.toFixed(6)) + 0) as Vec3;
    if (!out.some((x) => dot(x, u) > 0.9999)) out.push(u);
  }
  return out;
}

// ── Can it be built in this order? ────────────────────────────────────────────────────────────────────────

/** What doesn't fit in a building order, in words. `stops`: an agent's new steps aren't taken with it. */
export interface OrderIssue { kind: "floats" | "blocked" | "again" | "early" | "placed"; part?: string; stops: boolean; text: string }

/** Which parts placed in the assembly itself its mates join. */
export function joined(view: Pick<AssemblyView, "instances">, mates: readonly MateDraftWithId[]): { m: MateDraftWithId; a: string; b: string }[] {
  const top = (id: string) => topOf(view.instances, id), here = new Set(view.instances.filter((i) => !i.in).map((i) => i.id));
  return activeMates(mates).flatMap((m) => (m.b && m.mate !== "ground" ? [{ m, a: top(m.a.instance), b: top(m.b.instance) }] : [])).filter((j) => j.a !== j.b && here.has(j.a) && here.has(j.b));
}

const list = (x: readonly string[]) => (x.length < 2 ? x.join("") : `${x.slice(0, -1).join(", ")} and ${x[x.length - 1]}`);
/** "+z", or the numbers. */
export const sideWords = (d: Vec3): string => {
  const u = norm(d), k = u.findIndex((x) => Math.abs(Math.abs(x) - 1) < 1e-6);
  return k >= 0 ? `${u[k]! > 0 ? "+" : "−"}${"xyz"[k]}` : `(${u.map((x) => +x.toFixed(3)).join(", ")})`;
};

/** A long text in a few letters: only to tell whether it is the same one. */
function short(t: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let k = 0; k < t.length; k++) { a = Math.imul(a ^ t.charCodeAt(k), 2654435761); b = Math.imul(b ^ t.charCodeAt(k), 1597334677); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
/** What a step's way in was checked for: another order, place, side or shape is another question. `loose`: which of `still` nothing held when they went in. */
export function wayKey(step: Pick<WalkStep, "parts" | "direction">, still: readonly string[], instances: readonly Inst[], shape: (id: string) => ShapeMark | undefined = () => undefined, loose: readonly string[] = []): string {
  const at = (id: string) => { const t = instances.find((i) => i.id === id)?.transform, s = shape(id); return [id, ...(t ? [...t.translate, ...t.rotate].map((x) => Math.round(x * 100) / 100 + 0) : []), ...(s ? [short([s.faces, s.area, ...s.print].join())] : [])].join(" "); };
  return [step.direction ? sideWords(step.direction) : "any", [...step.parts].sort().map(at).join(";"), [...still].sort().map(at).join(";"), ...(loose.length ? [`loose ${[...loose].sort().join(" ")}`] : [])].join("|");
}

/** The parts step `k` puts in, and what is in place then. The first of all has nothing to go into. */
export function putIn(steps: readonly WalkStep[], k: number, stands: readonly string[]): { parts: string[]; still: string[] } {
  const enters = goesInAt(steps), parts = (steps[k]?.parts ?? []).filter((id) => enters.get(id) === k && !stands.includes(id) && !placedAt(steps, k).includes(id));
  return { parts, still: [...new Set([...stands, ...placedAt(steps, k)])].filter((id) => !parts.includes(id)) };
}

/**
 * What doesn't fit at each step. `joins`: which parts the mates join; `grounded`: those they hold still by themselves;
 * `shape`: what each is now. That a part holds on to nothing yet is only said, never refused: the mates can't tell a nut
 * put in its pocket before the bolt from a pin put in before the lid it goes through.
 */
export function orderIssues(steps: readonly WalkStep[], instances: readonly (Inst & { alias: string })[], joins: readonly { a: string; b: string }[], stands: readonly string[], { grounded = [], shape }: { grounded?: readonly string[]; shape?: (id: string) => ShapeMark | undefined } = {}): OrderIssue[][] {
  const name = (id: string) => instances.find((i) => i.id === id)?.alias ?? id, here = new Set(instances.map((i) => i.id));
  const enters = goesInAt(steps), first = steps.findIndex((s) => s.parts.length), tops = instances.filter((i) => !i.in).map((i) => i.id);
  /** All that is joined to `id` by mates, one after another; what is held still belongs together. */
  const group = (id: string) => {
    const out = new Set([id]);
    for (const x of out) {
      for (const j of joins) if (j.a === x) out.add(j.b); else if (j.b === x) out.add(j.a);
      if (grounded.includes(x)) for (const g of grounded) out.add(g);
    }
    return out;
  };
  /** The parts nothing held when they went in. */
  const loose: string[] = [];
  return steps.map((s, k) => {
    const out: OrderIssue[] = [], { parts, still } = putIn(steps, k, stands), there = new Set([...still, ...parts]);
    // Each new part has to hold on to something that is there: through the others of its step too.
    const held = new Set([...still, ...parts.filter((id) => grounded.includes(id))]);
    const spread = () => {
      for (let more = true; more;) {
        more = false;
        for (const id of parts) if (!held.has(id) && joins.some((j) => (j.a === id && held.has(j.b)) || (j.b === id && held.has(j.a)))) { held.add(id); more = true; }
      }
    };
    spread();
    for (const id of parts) {
      if (held.has(id) || !here.has(id)) continue;
      // The first of a group no mate joins to what stands: it stands by itself, and the rest of its group goes onto it.
      if (![...group(id)].some((x) => held.has(x))) { held.add(id); spread(); continue; }
      const on = [...new Set(joins.flatMap((j) => (j.a === id ? [j.b] : j.b === id ? [j.a] : [])))].filter((x) => !there.has(x));
      if (!on.length) continue;
      const when = on.map((x) => { const n = enters.get(x); return `${name(x)} ${n === undefined ? "is in no step" : `comes only in step ${n + 1}`}`; });
      out.push({ kind: "floats", part: id, stops: false, text: `Nothing there holds ${name(id)} yet: it is mated to ${list(on.map(name))}, and ${list(when)}.` });
    }
    const again = s.parts.filter((id) => (enters.get(id)! < k || (s.placed?.includes(id) ?? false)) && here.has(id));
    if (again.length && s.state === "apart") out.push({ kind: "again", part: again[0]!, stops: false, text: `${list(again.map(name))} ${again.length > 1 ? "are" : "is"} in place already, so here ${again.length > 1 ? "they are" : "it is"} only lit.` });
    if (s.state === "exploded" && tops.some((id) => !there.has(id) && !s.parts.includes(id))) out.push({ kind: "early", stops: true, text: "An exploded view shows the finished assembly taken apart, and not every part is in place yet: put it after the last part, or leave it out." });
    if (k !== first) {
      const said = (s.placed ?? []).filter((id) => here.has(id) && !stands.includes(id) && !((enters.get(id) ?? Infinity) < k) && !steps.slice(0, k).some((x) => x.placed?.includes(id)));
      if (said.length) out.push({ kind: "placed", part: said[0]!, stops: true, text: `${list(said.map(name))} ${said.length > 1 ? "count" : "counts"} as in place here, but no step before puts ${said.length > 1 ? "them" : "it"} there.` });
      const gone = s.placed ? [...enters].filter(([id, n]) => n < k && here.has(id) && !stands.includes(id) && !s.placed!.includes(id) && !s.parts.includes(id)).map(([id]) => id) : [];
      if (gone.length) out.push({ kind: "placed", part: gone[0]!, stops: true, text: `${list(gone.map(name))} ${gone.length > 1 ? "were" : "was"} in place before, and this step's own list of what is in place leaves ${gone.length > 1 ? "them" : "it"} out, so ${gone.length > 1 ? "they go" : "it goes"} back beside. Without that list, what is in place follows from the steps before.` });
    }
    const w = s.way, wereLoose = loose.filter((id) => still.includes(id));
    loose.push(...out.flatMap((i) => (i.kind === "floats" ? [i.part!] : [])));
    if (w?.blocked?.length && parts.length && w.key === wayKey(s, still, instances, shape, wereLoose)) {
      const by = `${list(parts.map(name))} can't get in from ${w.side ?? s.direction ? sideWords((w.side ?? s.direction)!) : "any side, moving straight"}: ${list(w.blocked.map(name))} ${w.blocked.length > 1 ? "are" : "is"} in the way.`;
      // With no free way in this order it may still go in: turned on the way, or snapped. That is a person's to say.
      out.push({ kind: "blocked", part: parts[0]!, stops: !!w.free || !!w.before, text: `${by}${w.free ? ` From ${sideWords(w.free)} the way is free.` : w.before ? ` It would be free before ${w.blocked.length > 1 ? "they are" : "it is"} put in.` : " It may have to be turned or bent on its way, which isn't shown."}` });
    }
    return out;
  });
}

/** For each step, the parts in place by then that nothing held when they went in: a pin put in before the lid it goes through. */
export function looseBefore(...a: Parameters<typeof orderIssues>): string[][] {
  const at = orderIssues(...a).map((x) => x.flatMap((i) => (i.kind === "floats" ? [i.part!] : [])));
  return at.map((_x, k) => putIn(a[0], k, a[3]).still.filter((id) => at.slice(0, k).flat().includes(id)));
}
