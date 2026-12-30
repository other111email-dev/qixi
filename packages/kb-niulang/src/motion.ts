/**
 * `motion.*` over a knowledge base (Niulang 0258): how an assembly moves by itself, set up, run as a job with progress
 * and Stop, and its answer. The setup is written through `write` (provenance, undo) in the assembly view; the answer
 * beside it in `derived/`, frames and all, so it plays on another computer too.
 *
 * One run at a time in this process, whoever asks: a second is refused in words. It runs in a thread of its own
 * (@niulang/engine motion.ts), so reading and drawing go on.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  activeMates, applyPoint, type AssemblyView, cellFilePath, densityOf, type Engine, len, type MassResult, type Mate, type MateDraftWithId, type Methods, MOTION_FILE, MOTION_SCHEMA_VERSION,
  type MotionFrames, motionId, type MotionInput, type MotionJob, motionLines, type MotionResult, MotionSetup, type MotionTranslation, type MotionView, oneMesh, parseMotion, type PartMass, trackWords, translateMotion, unitOf, effortUnit, withServos,
} from "@niulang/core";
import { type ArmsOrder, MotionStopped, runMotion, SERVO_ARMS_MODULE } from "@niulang/engine";
import type { ArmsAddon } from "@zhinu/server";
import { readDriveLimits } from "./drive-limits.ts";
import type { NiulangData } from "./kb.ts";
import { madeExact } from "./mesh-exact.ts";
import { tslotBody } from "./tslot.ts";
import { type Nested, standing } from "./nested.ts";
import { weigher } from "./outputs.ts";
import { readStep } from "./step.ts";

type MotionMethod = "motion.get" | "motion.frames" | "motion.set" | "motion.run" | "motion.stop";
/** The assemblies' side of a live run whose servos turn them (Q0066): beside the methods, not one of them. */
export const ARMS = Symbol("arms");
type H = { [M in MotionMethod]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface MotionContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  assemblyView(s: string): Promise<AssemblyView & { _dir: string }>;
  nested(view: AssemblyView): Promise<Nested>;
  matesOf(item: string): Promise<Mate[]>;
  engine(): Promise<Engine>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  ensureCollection(path: string): void;
}

interface Running { job: MotionJob & { started: number }; key: string; title: string; stop: AbortController; done: Promise<void> }
let running: Running | undefined;
/** How the last run of each assembly ended when it gave no answer; the newest 32. */
const ended = new Map<string, MotionJob>();
const jobOf = ({ job: { started, ...j } }: Running): MotionJob => ({ ...j, seconds: Math.round((Date.now() - started) / 1000) });
/** For a host that closes. */
export async function stopMotion(): Promise<void> { running?.stop.abort(); await running?.done; }

/** Masses by file: a shape is weighed once while its file stays as it is. */
const weighed = new Map<string, Awaited<ReturnType<ReturnType<typeof weigher>>>>();
const stamp = (abs: string) => { try { const s = statSync(abs); return `${s.mtimeMs}:${s.size}`; } catch { return "gone"; } };

const sig = (x: number) => `${Number(x.toPrecision(4))}`;
const list = (x: readonly string[], n = 6) => (x.length > n ? `${x.slice(0, n).join(", ")} and ${x.length - n} more` : x.join(", "));

/** A joint a servo can turn: it turns about one line, and it isn't held by a loop. */
const turns = (j: MotionTranslation["model"]["joints"][number]) => !j.closes && j.kind === "turn";

export function motionHandlers(ctx: MotionContext): H & { [ARMS]: ArmsAddon } {
  async function at(item: string) {
    const v = await ctx.assemblyView(item), { _dir, ...top } = v;
    const nested = await ctx.nested(top);
    const mates: MateDraftWithId[] = [...standing(nested.view, (await ctx.matesOf(v.item.id)).filter((m) => m.state === "kept")).mates, ...nested.mates];
    const file = cellFilePath(_dir, MOTION_FILE), id = motionId(v.item.id);
    return { id, dir: _dir, view: nested.view, limits: { ...nested.limits.mates, ...readDriveLimits(ctx.root, _dir) }, inner: nested.limits.free, item: v.item, mates, file, derived: `${dirname(file)}/derived/${id.replace(/[^\w.-]/g, "_")}.json`, key: `${ctx.root}\n${v.item.id}` };
  }
  type At = Awaited<ReturnType<typeof at>>;

  function setupOf(a: At): MotionSetup {
    const abs = join(ctx.root, a.file);
    const raw = existsSync(abs) ? (JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>)[a.id] : undefined;
    return raw ? parseMotion(raw) : MotionSetup.parse({ id: a.id, kind: "motion", schemaVersion: MOTION_SCHEMA_VERSION, assembly: a.item.id, about: [{ subject: `cell:${a.item.id}` }] });
  }

  /** The bodies of each part (a mesh that was made exact counts once). */
  async function bodiesOf(a: At) {
    const { data: d } = await ctx.open(), twice = madeExact(d);
    return { d, of: Object.fromEntries(a.view.instances.map((i) => [i.id, i.view.bodies.filter((b) => !twice.has(b.body.id)).map((b) => ({ name: b.body.title, body: b.body.id, step: b.step, item: i.view.item.id }))])) };
  }

  async function translate(a: At, s: MotionSetup): Promise<MotionTranslation & { massNotes: string[] }> {
    const { d, of } = await bodiesOf(a);
    const input = (masses: MotionInput["masses"]): MotionInput => ({ view: a.view, mates: a.mates, setup: s, driveLimits: a.limits, innerLimits: a.inner, masses });
    // Only what moves is weighed: a frame of a hundred parts that stands still needs no mass.
    const first = translateMotion(input({})), still = new Set(first.groups.filter((g) => g.still).flatMap((g) => g.parts));
    const weigh = weigher(ctx, d), masses: Record<string, PartMass> = {}, massNotes: string[] = [];
    for (const i of a.view.instances) {
      // Also the rest of a placed part whose mass is given as a whole: it is spread over all its solids.
      if (still.has(i.id) && !s.masses.some((m) => i.id === m.part || i.id.startsWith(`${m.part}/`))) continue;
      const bodies: Extract<PartMass, { bodies: unknown }>["bodies"] = [];
      let why: string | undefined;
      for (const b of of[i.id]!) {
        const key = `${ctx.root}\n${b.body}\n${b.step}\n${stamp(join(ctx.root, b.step))}\n${tslotBody(d, b.body)?.scale ?? ""}`;
        try {
          // The material can change without the shape: only the shape is kept.
          const kept = weighed.get(key) ?? (await weigh(b, "motion"));
          weighed.set(key, kept);
          if (weighed.size > 500) weighed.delete(weighed.keys().next().value!);
          if (kept.note) massNotes.push(kept.note + (kept.scale ? "; how it is spread comes from the simplified shape" : ""));
          if (!kept.props) { why = "it is drawn simplified, and what it weighs isn't known"; continue; }
          const k = kept.scale ?? 1, density = densityOf(d.params.get(b.item)?.value ?? {})?.density;
          bodies.push({ name: b.name, props: { ...kept.props, inertia: kept.props.inertia.map((r) => r.map((x) => x * k)) as MassResult["inertia"] }, ...(density !== undefined ? { density } : {}) });
        } catch (e) { why = (e as Error).message; }
      }
      // A sub-assembly's own row has nothing of its own: its parts are listed.
      masses[i.id] = why !== undefined ? { why } : bodies.length || a.view.instances.some((x) => x.in === i.id) ? { bodies } : { why: "it has no shape yet" };
    }
    return { ...translateMotion(input(masses)), massNotes: [...new Set(massNotes)] };
  }

  /** Counts up when the same assembly gives another answer than before (2: batch 47, what stands still inside a placed part), so an older run says it is out of date. */
  const RULES = 2;
  /** What a run depends on besides its own setup. */
  async function designOf(a: At): Promise<string> {
    const { d, of } = await bodiesOf(a);
    const h = createHash("sha256");
    const r = (x: number) => Number(x.toPrecision(10));
    for (const i of a.view.instances) {
      h.update(JSON.stringify([i.id, i.transform.translate.map(r), i.transform.rotate.map(r)]));
      for (const b of of[i.id]!) {
        const abs = join(ctx.root, b.step);
        h.update(existsSync(abs) ? stepKey(abs) : "gone").update(String(densityOf(d.params.get(b.item)?.value ?? {})?.density ?? "?"));
        const bar = tslotBody(d, b.body); // a T-slot bar's real mass is its maker's, not its drawing's
        if (bar) h.update(`bar ${bar.scale ?? "?"}`);
      }
    }
    for (const m of activeMates(a.mates)) h.update(JSON.stringify([m.id, m.mate, m.a, m.b, m.a2, m.b2, m.angle, m.offset, m.flip, m.ratio, m.lead, m.phase]));
    h.update(JSON.stringify([RULES, a.limits, a.inner.map((l) => [l.part, l.kind, l.dir.map(r), r(l.min), r(l.max)])]));
    return h.digest("hex").slice(0, 24);
  }
  const setupKey = (s: MotionSetup) => { const { provenance: _p, about: _a, ...x } = s; return createHash("sha256").update(JSON.stringify(x, (k, v) => (k === "from" ? undefined : v))).digest("hex").slice(0, 24); };

  const read = new Map<string, { stamp: string; result: MotionResult }>();
  function resultOf(a: At): MotionResult | undefined {
    const abs = join(ctx.root, a.derived), now = stamp(abs);
    if (now === "gone") return undefined;
    const was = read.get(abs);
    if (was?.stamp === now) return was.result;
    try {
      const r = JSON.parse(readFileSync(abs, "utf8")) as MotionResult;
      if (r.schemaVersion !== MOTION_SCHEMA_VERSION) return undefined;
      read.clear(); // the one last looked at: a run may be many MB
      read.set(abs, { stamp: now, result: r });
      return r;
    } catch { return undefined; }
  }

  /** `servos`: joints a servo of a live run turns, whose speed is its data sheet's. */
  function leftOut(a: At, s: MotionSetup, t: MotionTranslation & { massNotes: string[] }, servos: string[] = []): string[] {
    const out: string[] = [], free = t.model.joints.filter((j) => !j.closes);
    const none = (k: "friction" | "damping") => free.filter((j) => !s.dampers.some((d) => d.joint === j.id && d[k] !== undefined));
    const f = none("friction"), d = none("damping");
    if (f.length === free.length && d.length === free.length && free.length) out.push("Friction and damping in the joints aren't given, so they are left out: a real one slows down sooner and its motors need more");
    else {
      if (f.length) out.push(`Friction isn't given for ${list(f.map((j) => j.label))}: left out`);
      if (d.length) out.push(`Damping isn't given for ${list(d.map((j) => j.label))}: left out`);
    }
    const slick = s.touch.filter((x) => x.friction === undefined).map((x) => `${t.model.names[x.a] ?? x.a} on ${t.model.names[x.b] ?? x.b}`);
    if (slick.length) out.push(`Friction between ${list(slick)} isn't given: they slide freely on each other`);
    for (const m of s.motors) if (m.limit === undefined && m.drive !== "torque") out.push(`The motor on ${t.model.joints.find((j) => j.id === m.joint)?.label ?? m.joint} has no limit: it is as strong as it needs to be`);
    out.push(s.touch.length ? "Only the pairs named here touch: all other parts pass through each other" : "No parts are set to touch: they pass through each other");
    if (s.touch.length) out.push("Parts that hit each other don't bounce");
    if (t.groups.some((g) => g.loose)) out.push(`No mate holds ${list(t.groups.filter((g) => g.loose).map((g) => g.title))}: ${s.gravity ? "it falls" : "it floats"} unless held still`);
    for (const m of s.masses) out.push(`The mass given for ${t.model.names[m.part] ?? m.part} (${sig(m.grams)} g) is taken as spread evenly through its shape`);
    for (const m of s.motors) if (m.drive === "angle" && m.limit !== undefined && m.top === undefined && !servos.includes(m.joint)) out.push(`How fast the motor on ${t.model.joints.find((j) => j.id === m.joint)?.label ?? m.joint} turns at most isn't given: it turns as fast as its limit allows, and a real one may be slower`);
    if (!s.gravity) out.push("Gravity is off");
    return [...out, ...t.unused, ...t.massNotes];
  }

  async function view(a: At, done?: { s: MotionSetup; t: MotionTranslation & { massNotes: string[] } }): Promise<MotionView> {
    const s = done?.s ?? setupOf(a), t = done?.t ?? (await translate(a, s)), names = t.model.names;
    const result = resultOf(a);
    let stale: string | undefined;
    if (result) {
      const why = [...((await designOf(a)) === result.madeFrom.design ? [] : ["the assembly has changed"]), ...(setupKey(s) === result.madeFrom.setup ? [] : ["the motion's setup has changed"])];
      if (why.length) stale = why.join(", and ");
    }
    const here = running?.key === a.key ? jobOf(running) : ended.get(a.key);
    const jointWords = (id: string) => t.model.joints.find((j) => j.id === id);
    const course = (v: MotionSetup["motors"][number]["value"], u: string) => (typeof v === "number" ? `${sig(v)} ${u}` : v.map(([x, y]) => `${sig(y)} ${u} at ${sig(x)} s`).join(", "));
    const words = (id: string) => jointWords(id)?.label ?? `${id} (not there any more)`;
    const u = (id: string) => (jointWords(id) ? unitOf(jointWords(id)!) : "°"), n = (id: string) => (jointWords(id) ? effortUnit(jointWords(id)!) : "N·mm");
    const from = (x: { from?: string | undefined }) => (x.from ? ` (${x.from})` : "");
    const lines = [
      `Motion of ${a.item.title}:`,
      `  gravity: ${s.gravity ? `down along (${s.gravity.map(sig).join(", ")})` : "off"}; ${sig(s.seconds)} s`,
      `  still: ${list(t.groups.filter((g) => g.still).map((g) => g.title)) || "nothing"}`,
      ...t.model.joints.map((j) => `  joint ${j.id}: ${j.label}${j.closes ? " (closes a loop: nothing can be set on it)" : ""}${j.limits ? `, ${sig(j.limits.min)} to ${sig(j.limits.max)} ${unitOf(j)} (${j.limits.from})` : ""}`),
      ...t.groups.filter((g) => g.loose).map((g) => `  loose: ${g.title}`),
      ...t.holding.map((h) => `  holds: ${h.words} [${h.mate}]: release it to let it move`),
      ...s.release.map((r) => `  let go: ${r}`),
      ...s.motors.map((m) => `  ${m.id}: motor on ${words(m.joint)}, ${m.drive} ${course(m.value, m.drive === "torque" ? n(m.joint) : m.drive === "speed" ? `${u(m.joint)}/s` : u(m.joint))}${m.limit !== undefined ? `, at most ${sig(m.limit)} ${n(m.joint)}` : ""}${m.top !== undefined ? `, no faster than ${sig(m.top)} ${u(m.joint)}/s` : ""}${from(m)}`),
      ...s.springs.map((m) => `  ${m.id}: spring on ${words(m.joint)}, ${sig(m.stiffness)} ${n(m.joint)} per ${u(m.joint)}, at rest at ${sig(m.rest)} ${u(m.joint)}${from(m)}`),
      ...s.dampers.map((m) => `  ${m.id}: damper on ${words(m.joint)}${m.damping !== undefined ? `, ${sig(m.damping)} ${n(m.joint)} per ${u(m.joint)}/s` : ""}${m.friction !== undefined ? `, dry friction ${sig(m.friction)} ${n(m.joint)}` : ""}${from(m)}`),
      ...s.touch.map((m) => `  ${m.id}: ${names[m.a] ?? m.a} and ${names[m.b] ?? m.b} touch${m.friction !== undefined ? `, friction ${m.friction}` : ""}${from(m)}`),
      ...t.noMass.map((m) => `  no mass: ${m.name} [${m.part}]: ${m.why}`),
      ...(t.blocked.length ? [`Can't run yet: ${t.blocked.join("; ")}.`] : []),
      ...leftOut(a, s, t).map((x) => `  ${x}.`),
      ...(here ? [here.state === "running" || here.state === "stopping" ? `Running (${here.seconds} s): ${here.text}.` : here.state === "stopped" ? "The last run was stopped." : `The last run gave no answer: ${here.error}.`] : []),
      ...(result ? [...result.tracks.map((x) => `  ${trackWords(x)}`), ...motionLines(result, stale)] : here ? [] : ["Not run yet."]),
    ];
    const { frames: _f, ...summary } = result ?? ({} as MotionResult);
    return { assembly: a.item.id, title: a.item.title, setup: s, joints: t.model.joints, groups: t.groups, holding: t.holding, noMass: t.noMass, blocked: t.blocked, leftOut: leftOut(a, s, t), ...(result ? { result: summary } : {}), ...(stale ? { stale } : {}), ...(here ? { job: here } : {}), text: lines.join("\n") };
  }

  /** The bodies' triangles where they stand in the design, for the parts that may touch. */
  async function shapesOf(a: At, s: MotionSetup) {
    const { of } = await bodiesOf(a), out: { part: string; name: string; bodies: { position: Float64Array; index: Uint32Array }[] }[] = [];
    for (const part of new Set(s.touch.flatMap((t) => [t.a, t.b]))) {
      const i = a.view.instances.find((x) => x.id === part)!;
      const bodies = [];
      for (const b of of[part]!) {
        const m = oneMesh((await readStep(join(ctx.root, b.step))).meshes), position = new Float64Array(m.position.length);
        for (let k = 0; k < position.length; k += 3) position.set(applyPoint(i.transform, [m.position[k]!, m.position[k + 1]!, m.position[k + 2]!]), k);
        bodies.push({ position, index: Uint32Array.from(m.index) });
      }
      if (!bodies.length) throw new Error(`${i.alias} has no shape of its own to touch with: name one of its parts`);
      out.push({ part, name: i.alias, bodies });
    }
    return out;
  }

  const arms: ArmsAddon = {
    async joints(assembly) {
      const { data } = await ctx.open();
      if (!data.items.has(assembly)) return undefined;
      const a = await at(assembly), t = translateMotion({ view: a.view, mates: a.mates, setup: setupOf(a), masses: {} });
      return { title: a.item.title, joints: t.model.joints.filter(turns).map((j) => ({ id: j.id, label: j.label })) };
    },
    async plan(list) {
      const plan: ArmsOrder = { arms: [], assemblies: [], notes: [] };
      for (const id of new Set(list.map((x) => x.arm.assembly))) {
        const own = list.filter((x) => x.arm.assembly === id), { data } = await ctx.open();
        if (!data.items.has(id)) throw new Error(`${own.map((x) => x.ref).join(", ")} turns the assembly "${id}", which isn't in this knowledge base any more: choose another`);
        const a = await at(id), title = a.item.title, s = withServos(setupOf(a), own.map((x) => ({ ref: x.ref, joint: x.arm.joint, motor: !!x.arm.motor }))), t = await translate(a, s);
        for (const x of own) if (!t.model.joints.some((j) => j.id === x.arm.joint && turns(j))) throw new Error(`${x.ref} turns ${title}, whose joint "${x.arm.joint}" isn't there any more: choose another`);
        if (t.blocked.length) throw new Error(`${title} can't move yet: ${t.blocked.join("; ")}`);
        for (const x of own) {
          const at = { ref: x.ref, joint: x.arm.joint, way: x.arm.way, in: plan.assemblies.length };
          if (x.data) plan.arms.push({ ...at, data: x.data, zero: x.arm.zero }); else (plan.wheels ??= []).push(at);
        }
        plan.assemblies.push({ id, title, model: t.model, touching: await shapesOf(a, s) });
        plan.notes.push(...leftOut(a, s, t, own.map((x) => x.arm.joint)).map((n) => `${title}: ${n}.`));
      }
      return { module: SERVO_ARMS_MODULE, plan };
    },
  };

  return {
    [ARMS]: arms,
    async "motion.get"({ item }) { return view(await at(item)); },

    async "motion.frames"({ item }) {
      const r = resultOf(await at(item));
      return r ? { frames: { at: r.at, fps: r.fps, ...r.frames } satisfies MotionFrames } : { why: "it hasn't been run yet" };
    },

    async "motion.set"(p) {
      const a = await at(p.item), s = structuredClone(setupOf(a));
      const partOf = (x: string) => {
        const hit = a.view.instances.find((i) => i.id === x) ?? a.view.instances.find((i) => i.alias.toLowerCase() === x.trim().toLowerCase());
        if (!hit) throw new Error(`no part "${x}" (parts: ${list(a.view.instances.map((i) => `${i.id} (${i.alias})`), 30)})`);
        return hit.id;
      };
      const mateOf = (x: string) => {
        const hit = a.mates.find((m) => m.id === x) ?? a.mates.find((m) => m.title.toLowerCase() === x.trim().toLowerCase());
        if (!hit) throw new Error(`no mate "${x}" (mates: ${list(a.mates.map((m) => `${m.id} (${m.title})`), 30)})`);
        return hit.id;
      };
      // Mates let go and parts held first: they decide which joints there are.
      if (p.release) s.release = [...new Set([...s.release, ...p.release.map(mateOf)])];
      if (p.keep) { const gone = p.keep.map((x) => (s.release.includes(x) ? x : mateOf(x))); s.release = s.release.filter((x) => !gone.includes(x)); }
      if (p.hold) s.held = [...new Set([...s.held, ...p.hold.map(partOf)])];
      if (p.free) { const gone = p.free.map((x) => (s.held.includes(x) ? x : partOf(x))); s.held = s.held.filter((x) => !gone.includes(x)); }
      let joints: MotionTranslation["model"]["joints"] | undefined;
      const jointOf = (x: string) => {
        joints ??= translateMotion({ view: a.view, mates: a.mates, setup: s, masses: {} }).model.joints;
        const hit = joints.find((j) => j.id === x) ?? joints.find((j) => j.label.toLowerCase() === x.trim().toLowerCase());
        if (!hit) throw new Error(`no joint "${x}" (joints: ${list(joints.map((j) => `${j.id} (${j.label})`), 30) || "none: a mate may hold it, see holds"})`);
        if (hit.closes) throw new Error(`${hit.label} closes a loop, so nothing can be set on it: use another joint of the loop`);
        return hit.id;
      };
      const all = () => [...s.motors, ...s.springs, ...s.dampers, ...s.touch];
      const free = (w: string) => { for (let i = 1; ; i++) if (!all().some((x) => x.id === `${w}-${i}`)) return `${w}-${i}`; };
      const find = (id: string) => { const x = all().find((y) => y.id === id); if (!x) throw new Error(`nothing called "${id}" here (${all().map((y) => y.id).join(", ") || "none"})`); return x; };
      for (const id of p.remove ?? []) {
        find(id);
        s.motors = s.motors.filter((x) => x.id !== id); s.springs = s.springs.filter((x) => x.id !== id); s.dampers = s.dampers.filter((x) => x.id !== id); s.touch = s.touch.filter((x) => x.id !== id);
      }
      const given = (from: string | undefined) => (from ? { from } : {});
      if (p.motor) {
        const joint = jointOf(p.motor.joint);
        if (s.motors.some((m) => m.joint === joint)) throw new Error("this joint has a motor already: change it, or take it away first");
        if (p.motor.top !== undefined && p.motor.drive !== "angle") throw new Error("the most it turns at (top) goes with an angle only");
        s.motors.push({ id: free("motor"), joint, drive: p.motor.drive, value: p.motor.value, ...(p.motor.limit !== undefined ? { limit: p.motor.limit } : {}), ...(p.motor.top !== undefined ? { top: p.motor.top } : {}), ...given(p.motor.from) });
      }
      if (p.spring) s.springs.push({ id: free("spring"), joint: jointOf(p.spring.joint), stiffness: p.spring.stiffness, rest: p.spring.rest ?? 0, ...given(p.spring.from) });
      if (p.damper) {
        if (p.damper.damping === undefined && p.damper.friction === undefined) throw new Error("a damper needs its damping, its dry friction, or both");
        s.dampers.push({ id: free("damper"), joint: jointOf(p.damper.joint), ...(p.damper.damping !== undefined ? { damping: p.damper.damping } : {}), ...(p.damper.friction !== undefined ? { friction: p.damper.friction } : {}), ...given(p.damper.from) });
      }
      if (p.touch) {
        const [x, y] = [partOf(p.touch.a), partOf(p.touch.b)];
        if (x === y) throw new Error("a part can't hit itself: name two parts");
        if (s.touch.some((t) => (t.a === x && t.b === y) || (t.a === y && t.b === x))) throw new Error("these two already may touch");
        s.touch.push({ id: free("touch"), a: x, b: y, ...(p.touch.friction !== undefined ? { friction: p.touch.friction } : {}), ...given(p.touch.from) });
      }
      if (p.limit) {
        const joint = s.limits.some((l) => l.joint === p.limit!.joint) ? p.limit.joint : jointOf(p.limit.joint), { min, max } = p.limit;
        s.limits = s.limits.filter((l) => l.joint !== joint);
        if ((min === null) !== (max === null)) throw new Error("limits need both ends, or neither");
        if (min !== null && max !== null) {
          if (min >= max || min > 0 || max < 0) throw new Error(`limits must hold 0, where the joint stands in the design (given: ${min} to ${max})`);
          s.limits.push({ joint, min, max });
        }
      }
      if (p.mass) {
        const part = s.masses.some((m) => m.part === p.mass!.part) ? p.mass.part : partOf(p.mass.part);
        s.masses = s.masses.filter((m) => m.part !== part);
        if (p.mass.grams !== null) s.masses.push({ part, grams: p.mass.grams, ...given(p.mass.from) });
      }
      if (p.change) {
        const { id, ...c } = p.change, x = find(id) as unknown as Record<string, unknown>;
        for (const [k, v] of Object.entries(c)) if (v === null) delete x[k]; else if (v !== undefined) x[k] = v;
        const m = s.motors.find((x) => x.id === id);
        if (m && m.drive !== "angle" && m.top !== undefined) { if (c.top) throw new Error("the most it turns at (top) goes with an angle only"); delete m.top; }
        if (s.dampers.some((d) => d.id === id && d.damping === undefined && d.friction === undefined)) throw new Error("a damper needs its damping, its dry friction, or both: remove it instead");
      }
      if (p.gravity !== undefined) { if (p.gravity && !(len(p.gravity) > 0)) throw new Error("gravity is the direction of down, such as [0, 0, -1]"); s.gravity = p.gravity; }
      if (p.seconds !== undefined) s.seconds = p.seconds;
      if (p.step !== undefined) { if (p.step === null) delete s.step; else s.step = p.step; }
      const { provenance: _p, ...node } = MotionSetup.parse({ ...s, provenance: undefined });
      ctx.ensureCollection(a.file);
      await ctx.write(a.file, JSON.parse(JSON.stringify(node)) as Record<string, unknown>, p.by);
      return view(await at(a.item.id));
    },

    async "motion.run"({ item, by }) {
      const a = await at(item), s = setupOf(a), t = await translate(a, s);
      if (t.blocked.length) throw new Error(`Can't run yet: ${t.blocked.join("; ")}`);
      const shapes = await shapesOf(a, s), madeFrom = { design: await designOf(a), setup: setupKey(s) };
      if (running) throw new Error(`A motion is already running (${running.title}, by ${running.job.by}, ${jobOf(running).seconds} s): one at a time. Wait for it or stop it`);
      const stop = new AbortController();
      const job: Running["job"] = { by, text: "Starting", seconds: 0, state: "running", started: Date.now() };
      const go = async () => {
        try {
          const r = await runMotion({ model: t.model, seconds: s.seconds, ...(s.step !== undefined ? { step: s.step } : {}), touching: shapes }, { stop: stop.signal, onProgress: (text, part) => { if (job.state === "running") job.text = `${text}, ${Math.round(100 * part)} %`; } });
          const result: MotionResult = { schemaVersion: MOTION_SCHEMA_VERSION, at: new Date().toISOString(), by, madeFrom, ...r };
          const abs = join(ctx.root, a.derived);
          mkdirSync(dirname(abs), { recursive: true });
          writeFileSync(`${abs}.tmp`, `${JSON.stringify(result)}\n`);
          renameSync(`${abs}.tmp`, abs);
        } catch (e) {
          job.state = e instanceof MotionStopped ? "stopped" : "failed";
          if (job.state === "failed") job.error = (e as Error).message;
          ended.set(a.key, jobOf(running!));
          for (const k of ended.keys()) { if (ended.size <= 32) break; ended.delete(k); }
        } finally { running = undefined; }
      };
      ended.delete(a.key);
      running = { job, key: a.key, title: a.item.title, stop, done: Promise.resolve() };
      running.done = go();
      return view(a, { s, t });
    },

    async "motion.stop"() {
      const r = running;
      if (!r) return { stopped: false, text: "No motion is running." };
      r.job.state = "stopping"; r.job.text = "Stopping";
      r.stop.abort();
      await r.done;
      return { stopped: true, text: `Stopped the motion of ${r.title}.` };
    },
  };
}

/** A STEP's own hash without its header, which carries the time it was written; kept while the file stays as it is. */
const keys = new Map<string, { stamp: string; key: string }>();
function stepKey(abs: string): string {
  const now = stamp(abs), was = keys.get(abs);
  if (was?.stamp === now) return was.key;
  const t = readFileSync(abs, "latin1"), i = t.indexOf("DATA;"), key = createHash("sha256").update(i < 0 ? t : t.slice(i)).digest("hex").slice(0, 16);
  if (keys.size > 2000) keys.clear();
  keys.set(abs, { stamp: now, key });
  return key;
}
