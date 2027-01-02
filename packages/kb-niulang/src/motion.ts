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
  activeMates, applyDir, DRIVE_STEP, cellExportPath, applyPoint, type AssemblyView, cellFilePath, densityOf, type Engine, colourOf, drivenBy, driveWords, type Driven, inWorld, isWorlds, len, type MassResult, type Mate, type MateDraftWithId, type Methods, MOTION_FILE, MOTION_RESULT_VERSION, type MotionDrive, type MotionScene, motionVersion, standIn, touchingParts, touchesAll, upOf, WORLD,
  type MotionFrames, motionId, type MotionInput, type MotionJob, motionLines, type MotionResult, MotionSetup, type MotionTranslation, type MotionView, oneMesh, parseMotion, type PartMass, type Transform, inverse, trackWords, translateMotion, unitOf, effortUnit, withServos,
} from "@niulang/core";
import { type ArmsOrder, Drive, type DriveNow, MotionStopped, writeWorld, runMotion, SERVO_ARMS_MODULE } from "@niulang/engine";
import type { ArmsAddon } from "@zhinu/server";
import { readDriveLimits } from "./drive-limits.ts";
import type { NiulangData } from "./kb.ts";
import { madeExact } from "./mesh-exact.ts";
import { tslotBody } from "./tslot.ts";
import { type Nested, standing } from "./nested.ts";
import { weigher } from "./outputs.ts";
import { readStep } from "./step.ts";

type MotionMethod = "motion.get" | "motion.frames" | "motion.set" | "motion.run" | "motion.stop" | "motion.scene" | "motion.drive" | "motion.steer" | "motion.driving" | "motion.park" | "motion.export";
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
  touch(rel: string, created?: boolean): void;
}

interface Running { job: MotionJob & { started: number }; key: string; title: string; stop: AbortController; done: Promise<void> }
let running: Running | undefined;
/** How the last run of each assembly ended when it gave no answer; the newest 32. */
const ended = new Map<string, MotionJob>();
const jobOf = ({ job: { started, ...j } }: Running): MotionJob => ({ ...j, seconds: Math.round((Date.now() - started) / 1000) });
/** The drive by hand (Niulang 0270): one in this process. `asked`: when somebody last looked or steered; `steered`: when its driver did. */
interface Driving { drive: Drive; key: string; assembly: string; title: string; world: string; by: Driver; names: Record<string, string>; asked: number; steered: number; watch: ReturnType<typeof setInterval> }
let driving: Driving | undefined;
/** A drive that is being made ready, so a second one is refused; `stop` ends it, wherever it has got to. */
let starting: { title: string; by: Driver; stop: AbortController } | undefined;
/** Who may steer. The host says who (`who`); a host without one goes by the name (`by`). */
interface Driver { id: string; name: string }
const driverOf = (p: { by: string; who?: Driver }): Driver => p.who ?? { id: `name:${p.by}`, name: p.by };
const UNREADY: MotionDrive = { on: false, text: "Stopped before it was driven." };
const DRIVE_WORDS = `Driving is reckoned in steps of ${DRIVE_STEP * 1000} ms with softer contact, so it is coarser than a run: for figures, run it.`;
/** Why the last one ended by itself. */
let endedDrive: { key: string; why: string } | undefined;
/** Choices: a drive nobody looks at ends after this long, and one nobody steers after this long, whoever still looks (ms); how long one order holds at most and when not said (s). */
const UNWATCHED = 30_000, UNSTEERED = 300_000, HOLDS = 10, HOLD = 0.5;
/** Why a drive last looked at and last steered then is over now. */
export const driveOver = (now: number, d: { asked: number; steered: number }): string | undefined => (now - d.asked > UNWATCHED ? "nobody looked at it for half a minute" : now - d.steered > UNSTEERED ? "nobody steered it for five minutes" : undefined);
async function endDrive(why?: string): Promise<boolean> {
  const d = driving;
  if (!d) return false;
  driving = undefined;
  clearInterval(d.watch);
  endedDrive = why ? { key: d.key, why } : undefined;
  await d.drive.close();
  return true;
}
/** For a host that closes. */
export async function stopMotion(): Promise<void> { running?.stop.abort(); starting?.stop.abort(); await running?.done; await endDrive(); }

/** Masses by file: a shape is weighed once while its file stays as it is. */
const weighed = new Map<string, Awaited<ReturnType<ReturnType<typeof weigher>>>>();
const stamp = (abs: string) => { try { const s = statSync(abs); return `${s.mtimeMs}:${s.size}`; } catch { return "gone"; } };

const sig = (x: number) => `${Number(x.toPrecision(4))}`;
const list = (x: readonly string[], n = 6) => (x.length > n ? `${x.slice(0, n).join(", ")} and ${x.length - n} more` : x.join(", "));

const doesWords = (d: Driven) => (d.does === "steer" ? `${d.label} steers, ${sig(d.full)}° at a full turn` : `${d.label} drives on the ${d.side}, ${sig(d.full)} ${d.drive === "torque" ? "N·mm" : "°/s"} at full`);
/** The points that can be lowest, whichever way it stands: of every so many points the ends in 26 directions are enough to stand it on, and the engine puts the rest right (MotionSim.stand). */
const WAYS = [-1, 0, 1].flatMap((x) => [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((z) => [x, y, z]))).filter((d) => d.some((x) => x));
function hullSkim(p: ArrayLike<number>): number[] {
  return WAYS.flatMap(([x, y, z]) => { let best = -Infinity, at = 0; for (let i = 0; i < p.length; i += 3) { const h = p[i]! * x! + p[i + 1]! * y! + p[i + 2]! * z!; if (h > best) { best = h; at = i; } } return p.length ? [p[at]!, p[at + 1]!, p[at + 2]!] : []; });
}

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

  /** The assembly it moves in, or why it can't. */
  async function worldOf(s: MotionSetup): Promise<{ w: At; setup: MotionSetup } | undefined> {
    if (!s.world) return undefined;
    if (!(await ctx.open()).data.assemblies.has(s.world.assembly)) throw new Error(`the assembly it moves in, "${s.world.assembly}", isn't in this knowledge base any more: choose another, or none`);
    const w = await at(s.world.assembly);
    return { w, setup: setupOf(w) };
  }
  /** What is simulated: the assembly, or it and its world as one (motion-world.ts `inWorld`). `high`: also where its lowest point is, which reads its shapes. */
  async function joined(a: At, s: MotionSetup, high = false): Promise<{ a: At; s: MotionSetup; stand?: Transform; world?: string; missing?: string }> {
    let x: Awaited<ReturnType<typeof worldOf>>;
    try { x = await worldOf(s); } catch (e) { const { world: _w, ...rest } = s; return { a, s: rest as MotionSetup, missing: (e as Error).message }; }
    if (!x) return { a, s };
    const points = high ? (await shapesOf(a, a.view.instances.map((i) => i.id))).flatMap((p) => p.bodies.flatMap((b) => hullSkim(b.position))) : [];
    const stand = standIn(s, x.setup, points), one = inWorld({ view: a.view, mates: a.mates, setup: s }, { view: x.w.view, mates: x.w.mates, setup: x.setup }, stand), back = inverse(stand);
    return {
      s: one.setup, stand, world: x.w.item.title,
      a: { ...a, view: one.view, mates: one.mates as MateDraftWithId[], limits: { ...a.limits, ...Object.fromEntries(Object.entries(x.w.limits).map(([k, v]) => [`${WORLD}${k}`, v])) }, inner: [...a.inner, ...x.w.inner.map((l) => ({ ...l, part: `${WORLD}${l.part}`, dir: applyDir(back, l.dir) }))] },
    };
  }

  function setupOf(a: At): MotionSetup {
    const abs = join(ctx.root, a.file);
    const raw = existsSync(abs) ? (JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>)[a.id] : undefined;
    return raw ? parseMotion(raw) : MotionSetup.parse({ id: a.id, kind: "motion", schemaVersion: 1, assembly: a.item.id, about: [{ subject: `cell:${a.item.id}` }] });
  }

  /** The bodies of each part (a mesh that was made exact counts once). */
  async function bodiesOf(a: At) {
    const { data: d } = await ctx.open(), twice = madeExact(d);
    return { d, of: Object.fromEntries(a.view.instances.map((i) => [i.id, i.view.bodies.filter((b) => !twice.has(b.body.id)).map((b) => ({ name: b.body.title, body: b.body.id, step: b.step, item: i.view.item.id }))])) };
  }

  async function translate(a: At, s: MotionSetup, stand?: Transform): Promise<MotionTranslation & { massNotes: string[] }> {
    const { d, of } = await bodiesOf(a);
    const input = (masses: MotionInput["masses"]): MotionInput => ({ view: a.view, mates: a.mates, setup: s, driveLimits: a.limits, innerLimits: a.inner, masses, ...(stand ? { stand } : {}) });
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
  async function designOf(a: At, all: MotionSetup): Promise<string> {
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
    // A world's own setup is part of what it moved in.
    if (all.world) h.update(setupKey(all));
    h.update(JSON.stringify([RULES, a.limits, a.inner.map((l) => [l.part, l.kind, l.dir.map(r), r(l.min), r(l.max)])]));
    return h.digest("hex").slice(0, 24);
  }
  const setupKey = (s: MotionSetup) => { const { provenance: _p, about: _a, surfaces, camera: _c, ...rest } = s, x = { ...rest, ...(surfaces.length ? { surfaces } : {}) }; return createHash("sha256").update(JSON.stringify(x, (k, v) => (k === "from" ? undefined : v))).digest("hex").slice(0, 24); };

  const read = new Map<string, { stamp: string; result: MotionResult }>();
  function resultOf(a: At): MotionResult | undefined {
    const abs = join(ctx.root, a.derived), now = stamp(abs);
    if (now === "gone") return undefined;
    const was = read.get(abs);
    if (was?.stamp === now) return was.result;
    try {
      const r = JSON.parse(readFileSync(abs, "utf8")) as MotionResult;
      if (r.schemaVersion !== MOTION_RESULT_VERSION) return undefined;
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
    const slippery = [...(s.floor && s.floor.friction === undefined ? ["the floor"] : []), ...s.surfaces.filter((x) => x.friction === undefined).map((x) => t.model.names[x.part] ?? x.part), ...(s.world ? a.view.instances.filter((i) => i.view.bodies.length && !s.surfaces.some((x) => i.id === x.part || i.id.startsWith(`${x.part}/`))).map((i) => i.alias) : [])];
    if (slippery.length) out.push(`No friction of its own is given for ${list(slippery, 8)}: only what the other one has counts, and two without any slide freely on each other`);
    if (s.world) {
      const shapeless = a.view.instances.filter((i) => !i.view.bodies.length && !a.view.instances.some((x) => x.in === i.id));
      if (shapeless.length) out.push(`${list(shapeless.map((i) => i.alias))} ${shapeless.length > 1 ? "have" : "has"} no shape here to touch with: everything passes through`);
      out.push("The parts of one assembly don't hit each other unless a pair is named");
    }
    for (const m of s.motors) if (m.limit === undefined && m.drive !== "torque") out.push(`The motor on ${t.model.joints.find((j) => j.id === m.joint)?.label ?? m.joint} has no limit: it is as strong as it needs to be`);
    if (!s.world) out.push(s.touch.length || s.surfaces.length || s.floor ? "Only the pairs named here touch: all other parts pass through each other" : "No parts are set to touch: they pass through each other");
    if (s.touch.length || s.surfaces.length || s.world || s.floor) out.push("Parts that hit each other don't bounce");
    if (t.groups.some((g) => g.loose)) out.push(`No mate holds ${list(t.groups.filter((g) => g.loose).map((g) => g.title))}: ${s.gravity ? "it falls" : "it floats"} unless held still`);
    for (const m of s.masses) out.push(`The mass given for ${t.model.names[m.part] ?? m.part} (${sig(m.grams)} g) is taken as spread evenly through its shape`);
    for (const m of s.motors) if (m.drive === "angle" && m.limit !== undefined && m.top === undefined && !servos.includes(m.joint)) out.push(`How fast the motor on ${t.model.joints.find((j) => j.id === m.joint)?.label ?? m.joint} turns at most isn't given: it turns as fast as its limit allows, and a real one may be slower`);
    if (!s.gravity) out.push("Gravity is off");
    return [...out, ...t.unused, ...t.massNotes];
  }

  async function view(a: At, done?: { one: Awaited<ReturnType<typeof joined>>; t: MotionTranslation & { massNotes: string[] } }): Promise<MotionView> {
    const s = setupOf(a), one = done?.one ?? (await joined(a, s)), all = one.s, t = done?.t ?? (await translate(one.a, all, one.stand)), names = t.model.names;
    if (one.missing) t.blocked.push(one.missing);
    const drives = s.world && !one.missing ? drivenBy(t.model) : undefined;
    const result = resultOf(a);
    let stale: string | undefined;
    if (result) {
      const why = [...((await designOf(one.a, all)) === result.madeFrom.design ? [] : ["the assembly has changed"]), ...(setupKey(s) === result.madeFrom.setup ? [] : ["the motion's setup has changed"])];
      if (why.length) stale = why.join(", and ");
    }
    const here = running?.key === a.key ? jobOf(running) : ended.get(a.key);
    const left = leftOut(one.a, all, t);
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
      ...(s.world && !one.missing ? [`  moves in ${one.world} [${s.world.assembly}], standing at (${s.world.at.map(sig).join(", ")}) mm there, its front (${s.world.front.map(sig).join(", ")}) turned to ${sig(s.world.turn)}°`, drives!.blocked.length ? `  can't be driven by hand yet: ${drives!.blocked.join("; ")}` : `  driven by hand: ${drives!.driven.map(doesWords).join("; ")}`] : []),
      ...(s.floor ? [`  an endless floor at ${sig(s.floor.height)} mm along up${s.floor.friction !== undefined ? `, friction ${sig(s.floor.friction)}` : ""}${from(s.floor)}`] : []),
      ...s.surfaces.map((m) => `  ${names[m.part] ?? m.part} touches everything${m.friction !== undefined ? `, friction ${sig(m.friction)}` : ""}${from(m)}`),
      ...(s.camera ? [`  a camera on ${names[s.camera.part] ?? s.camera.part} at (${s.camera.at.map(sig).join(", ")}) mm of the design, looking along (${s.camera.look.map(sig).join(", ")})${s.camera.angle !== undefined ? `, seeing ${sig(s.camera.angle)}° up and down` : ""}${from(s.camera)}`] : []),
      ...t.noMass.map((m) => `  no mass: ${m.name} [${m.part}]: ${m.why}`),
      ...(t.blocked.length ? [`Can't run yet: ${t.blocked.join("; ")}.`] : []),
      ...left.map((x) => `  ${x}.`),
      ...(here ? [here.state === "running" || here.state === "stopping" ? `Running (${here.seconds} s): ${here.text}.` : here.state === "stopped" ? "The last run was stopped." : `The last run gave no answer: ${here.error}.`] : []),
      ...(result ? [...result.tracks.map((x) => `  ${trackWords(x)}`), ...motionLines(result, stale)] : here ? [] : ["Not run yet."]),
    ];
    const { frames: _f, ...summary } = result ?? ({} as MotionResult);
    return { assembly: a.item.id, title: a.item.title, setup: s, joints: t.model.joints, groups: t.groups, holding: t.holding, noMass: t.noMass, blocked: t.blocked, leftOut: left, ...(s.world ? { world: { assembly: s.world.assembly, title: one.world ?? s.world.assembly, does: drives?.driven.map(doesWords) ?? [], blocked: drives?.blocked ?? [one.missing!] } } : {}), ...(result ? { result: summary } : {}), ...(stale ? { stale } : {}), ...(here ? { job: here } : {}), text: lines.join("\n") };
  }

  /** The bodies' triangles where they stand in the design, for the parts that may touch. */
  async function shapesOf(a: At, parts: Iterable<string>, lenient = true) {
    const { of } = await bodiesOf(a), out: { part: string; name: string; bodies: { position: Float64Array; index: Uint32Array }[] }[] = [];
    for (const part of parts) {
      const i = a.view.instances.find((x) => x.id === part)!;
      const bodies = [];
      for (const b of of[part]!) {
        const m = oneMesh((await readStep(join(ctx.root, b.step))).meshes), position = new Float64Array(m.position.length);
        for (let k = 0; k < position.length; k += 3) position.set(applyPoint(i.transform, [m.position[k]!, m.position[k + 1]!, m.position[k + 2]!]), k);
        bodies.push({ position, index: Uint32Array.from(m.index) });
      }
      if (!bodies.length && lenient) continue;
      if (!bodies.length) throw new Error(`${i.alias} has no shape of its own to touch with: name one of its parts`);
      out.push({ part, name: i.alias, bodies });
    }
    return out;
  }

  /** What may touch: named pairs must have a shape, and whatever touches everything has it or doesn't. */
  const touching = async (a: At, s: MotionSetup) => {
    const named = new Set(s.touch.flatMap((t) => [t.a, t.b]));
    return [...(await shapesOf(a, named, false)), ...(await shapesOf(a, touchingParts(s, a.view.instances.map((i) => i.id)).filter((p) => !named.has(p) && touchesAll(s, p))))];
  };
  const driveView = (key?: string): MotionDrive => {
    const d = driving && (!key || driving.key === key) ? driving : undefined, now = d?.drive.now;
    if (!d || !now) return { on: false, ...(endedDrive && (!key || endedDrive.key === key) ? { ended: endedDrive.why, text: `Not driving: ${endedDrive.why}.` } : { text: "Nothing is driven now." }) };
    const met = now.met.filter((x) => !now.state.touches.includes(x));
    return { on: true, assembly: d.assembly, title: d.title, world: d.world, by: d.by.name, state: now.state, pace: now.pace, text: `${d.title} in ${d.world}, driven by ${d.by.name}. ${driveWords(now.state, (p) => d.names[p] ?? p)}${met.length ? ` On the way it ran into ${list(met.map((p) => d.names[p] ?? p))}.` : ""}${now.pace < 0.9 ? ` This computer can't keep up: ${now.pace.toFixed(2)} s in a second.` : ""} ${DRIVE_WORDS}` };
  };

  /**
   * The drive, if it is this assembly's. Asked many times a second by each window that shows it, so the id it is known
   * by is enough; only another name for it is looked up, which draws up the whole assembly.
   */
  const drivenNow = async (item: string): Promise<Driving | undefined> => (driving && (driving.key === `${ctx.root}\n${item}` || driving.key === (await at(item)).key) ? driving : undefined);

  const arms: ArmsAddon = {
    async joints(assembly) {
      const { data } = await ctx.open();
      if (!data.items.has(assembly)) return undefined;
      const a = await at(assembly), { a: all, s, stand } = await joined(a, setupOf(a)), t = translateMotion({ view: all.view, mates: all.mates, setup: s, masses: {}, ...(stand ? { stand } : {}) });
      return { title: a.item.title, joints: t.model.joints.filter((j) => turns(j) && !isWorlds(j.id)).map((j) => ({ id: j.id, label: j.label })) };
    },
    async plan(list) {
      const plan: ArmsOrder = { arms: [], assemblies: [], notes: [] };
      for (const id of new Set(list.map((x) => x.arm.assembly))) {
        const own = list.filter((x) => x.arm.assembly === id), { data } = await ctx.open();
        if (!data.items.has(id)) throw new Error(`${own.map((x) => x.ref).join(", ")} turns the assembly "${id}", which isn't in this knowledge base any more: choose another`);
        // In its world, if it has one: what stands there is part of the run.
        const mine = await at(id), title = mine.item.title, { a, s: set, stand, missing, world } = await joined(mine, setupOf(mine), true);
        if (missing) throw new Error(`${title} can't move yet: ${missing}`);
        const s = withServos(set, own.map((x) => ({ ref: x.ref, joint: x.arm.joint, motor: !!x.arm.motor }))), t = await translate(a, s, stand);
        for (const x of own) if (!t.model.joints.some((j) => j.id === x.arm.joint && turns(j))) throw new Error(`${x.ref} turns ${title}, whose joint "${x.arm.joint}" isn't there any more: choose another`);
        if (t.blocked.length) throw new Error(`${title} can't move yet: ${t.blocked.join("; ")}`);
        for (const x of own) {
          const at = { ref: x.ref, joint: x.arm.joint, way: x.arm.way, in: plan.assemblies.length };
          if (x.data) plan.arms.push({ ...at, data: x.data, zero: x.arm.zero }); else (plan.wheels ??= []).push(at);
        }
        plan.assemblies.push({ id, title, model: t.model, touching: await touching(a, s) });
        if (world) plan.notes.push(`${title} moves in ${world}, as its Motion says, and what is loose there moves too.`);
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

    async "motion.export"({ item }) {
      const a = await at(item), one = await joined(a, setupOf(a), true), t = await translate(one.a, one.s, one.stand);
      const why = [...(one.missing ? [one.missing] : []), ...t.blocked];
      if (why.length) throw new Error(`It can't be written yet: ${why.join("; ")}`);
      const { data: d } = await ctx.open(), looks = [];
      for (const i of one.a.view.instances) {
        const colour = colourOf(d.params.get(i.view.item.id)?.value ?? {});
        for (const p of await shapesOf(one.a, [i.id])) for (const b of p.bodies) looks.push({ part: i.id, position: b.position, index: b.index, ...(colour ? { colour } : {}) });
      }
      const text = await writeWorld({ title: one.world ? `${a.item.title} in ${one.world}` : a.item.title, model: t.model, touching: await touching(one.a, one.s), places: Object.fromEntries(one.a.view.instances.map((i) => [i.id, i.transform])), looks });
      const file = cellExportPath(a.dir, "assembly", `${a.item.id}.xml`), abs = join(ctx.root, file);
      ctx.touch(file);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, text);
      const said = /<!--\n([\s\S]*?)\n-->/.exec(text)?.[1]?.split("\n").map((x) => x.trim()).slice(1) ?? [];
      return { file, bytes: text.length, text: [`Wrote ${file} (MJCF, ${Math.ceil(text.length / 1000)} kB): one file, for MuJoCo and what reads its files.`, ...said, ...leftOut(one.a, one.s, t).map((x) => `${x}.`)].join("\n") };
    },

    async "motion.scene"({ item }) {
      const a = await at(item), s = setupOf(a);
      if (!s.world) return { why: "it isn't in a world" };
      const one = await joined(a, s, true);
      if (one.missing) return { why: one.missing };
      const { data: d } = await ctx.open(), up = upOf(one.s), parts: MotionScene["parts"] = [], missing: string[] = [];
      const r = (x: number) => Math.round(x * 1000) / 1000;
      for (const i of one.a.view.instances.filter((x) => isWorlds(x.id))) {
        try {
          for (const p of await shapesOf(one.a, [i.id])) for (const b of p.bodies) {
            const colour = colourOf(d.params.get(i.view.item.id)?.value ?? {});
            parts.push({ part: i.id, title: i.alias, ...(colour ? { colour } : {}), position: Array.from(b.position, r), index: Array.from(b.index) });
          }
        } catch (e) { missing.push(`${i.alias}: ${(e as Error).message}`); }
      }
      const zero = inverse(one.stand!).translate;
      return { scene: { assembly: s.world.assembly, title: one.world!, stand: one.stand!, parts, ...(one.s.floor ? { floor: { at: zero.map((x, k) => x + up[k]! * one.s.floor!.height) as [number, number, number], up } } : {}), up, front: s.world.front, missing } };
    },

    async "motion.drive"(p) {
      const by = driverOf(p), a = await at(p.item), s = setupOf(a);
      if (driving?.key === a.key && driving.by.id === by.id) await endDrive();
      if (driving || starting) throw new Error(driving ? `${driving.title} is being driven already, by ${driving.by.name}: one at a time. Wait, or stop it` : `${starting!.title} is just being made ready to drive, by ${starting!.by.name}: one at a time`);
      const me = (starting = { title: a.item.title, by, stop: new AbortController() }), { signal } = me.stop;
      endedDrive = undefined;
      try {
        const one = await joined(a, s, true), t = await translate(one.a, one.s, one.stand);
        const why = [...(one.missing ? [one.missing] : []), ...t.blocked, ...(t.blocked.length || one.missing ? [] : drivenBy(t.model).blocked)];
        if (why.length) throw new Error(`It can't be driven yet: ${why.join("; ")}`);
        const shapes = await touching(one.a, one.s);
        if (signal.aborted) return UNREADY;
        const drive: Drive = new Drive({ model: t.model, touching: shapes }, () => { if (driving?.drive === drive) void endDrive(drive.error); }), stop = () => void drive.close();
        signal.addEventListener("abort", stop, { once: true });
        try { await drive.ready(); } catch (e) { await drive.close(); if (signal.aborted) return UNREADY; throw e; } finally { signal.removeEventListener("abort", stop); }
        const watch = setInterval(() => { const why = driving?.drive === drive && driveOver(Date.now(), driving); if (why) void endDrive(why); }, 5000);
        watch.unref();
        driving = { drive, key: a.key, assembly: a.item.id, title: a.item.title, world: one.world!, by, names: t.model.names, asked: Date.now(), steered: Date.now(), watch };
      } finally { starting = undefined; }
      return driveView(a.key);
    },

    async "motion.steer"({ item, forward, turn, seconds, wait, ...who }) {
      const d = await drivenNow(item);
      if (!d) throw new Error(`${(await at(item)).item.title} isn't being driven: start the drive first`);
      if (d.by.id !== driverOf(who).id) throw new Error(`${d.by.name} drives it: only who started a drive steers it`);
      const hold = Math.min(HOLDS, Math.max(0, seconds ?? HOLD));
      d.asked = d.steered = Date.now();
      if (!wait) { d.drive.steer({ forward, turn }, hold); return driveView(d.key); }
      const awake = setInterval(() => { d.asked = Date.now(); }, 5000);
      try { const now: DriveNow = await d.drive.go({ forward, turn }, hold); d.drive.now = now; } finally { clearInterval(awake); }
      return driveView(d.key);
    },

    async "motion.driving"({ item }) {
      const d = item ? await drivenNow(item) : driving, v = driveView(item ? (d?.key ?? `${ctx.root}\n${item}`) : undefined);
      if (d && v.on) d.asked = Date.now();
      return v;
    },

    async "motion.park"() {
      if (starting) { starting.stop.abort(); return UNREADY; }
      const d = driving, was = d && driveView();
      return (await endDrive()) ? { on: false, text: `Stopped driving ${d!.title}. ${d!.drive.now ? driveWords(d!.drive.now.state, (p) => d!.names[p] ?? p) : ""}`.trim() } : (was ?? { on: false, text: "Nothing is driven now." });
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
      const { data } = await ctx.open();
      if (p.world !== undefined) {
        if (p.world === null) delete s.world;
        else {
          const { assembly, ...rest } = p.world;
          if (!assembly && !s.world) throw new Error("name the assembly it moves in");
          const w = assembly ? await at(assembly) : undefined;
          if (w && !data.assemblies.has(w.item.id)) throw new Error(`${w.item.title} has no assembly to move in`);
          if (w?.item.id === a.item.id) throw new Error("an assembly can't move in itself: name another one");
          if (rest.front && !(len(rest.front) > 0)) throw new Error("front is a direction, such as [1, 0, 0]");
          s.world = { ...(s.world ?? { at: [0, 0, 0], turn: 0, front: [1, 0, 0] }), ...rest, assembly: w?.item.id ?? s.world!.assembly };
        }
      }
      if (p.floor !== undefined) {
        if (p.floor === null) delete s.floor;
        else {
          const { friction, from, height } = p.floor, was = s.floor ?? { height: 0 };
          s.floor = { ...was, ...(height !== undefined ? { height } : {}), ...(friction !== undefined ? { friction: friction ?? undefined } : {}), ...(from !== undefined ? { from } : {}) };
          if (friction === null) { delete s.floor.friction; delete s.floor.from; }
        }
      }
      if (p.surface) {
        const part = s.surfaces.some((x) => x.part === p.surface!.part) ? p.surface.part : partOf(p.surface.part), was = s.surfaces.find((x) => x.part === part);
        s.surfaces = s.surfaces.filter((x) => x.part !== part);
        const { friction, from, off } = p.surface;
        if (!off) s.surfaces.push({ part, ...(friction === null ? {} : friction !== undefined ? { friction, ...given(from) } : { ...(was?.friction !== undefined ? { friction: was.friction } : {}), ...given(from ?? was?.from) }) });
      }
      if (p.camera !== undefined) {
        if (p.camera === null) delete s.camera;
        else {
          if (!(len(p.camera.look) > 0)) throw new Error("look is a direction, such as [1, 0, 0]");
          s.camera = { ...p.camera, part: partOf(p.camera.part) };
        }
      }
      if (p.gravity !== undefined) { if (p.gravity && !(len(p.gravity) > 0)) throw new Error("gravity is the direction of down, such as [0, 0, -1]"); s.gravity = p.gravity; }
      if (p.seconds !== undefined) s.seconds = p.seconds;
      if (p.step !== undefined) { if (p.step === null) delete s.step; else s.step = p.step; }
      const { provenance: _p, ...node } = MotionSetup.parse({ ...s, schemaVersion: motionVersion(s), provenance: undefined });
      // An older Qixi reads what it knows: nothing new is written into a setup that doesn't use it.
      if (!node.surfaces.length) delete (node as { surfaces?: unknown }).surfaces;
      if (s.world) { try { standIn(s, (await worldOf(s))!.setup); } catch (e) { throw new Error((e as Error).message, { cause: e }); } }
      ctx.ensureCollection(a.file);
      await ctx.write(a.file, JSON.parse(JSON.stringify(node)) as Record<string, unknown>, p.by);
      return view(await at(a.item.id));
    },

    async "motion.run"({ item, by }) {
      const a = await at(item), own = setupOf(a), one = await joined(a, own, true), s = one.s, t = await translate(one.a, s, one.stand);
      if (one.missing) t.blocked.push(one.missing);
      if (t.blocked.length) throw new Error(`Can't run yet: ${t.blocked.join("; ")}`);
      const shapes = await touching(one.a, s), madeFrom = { design: await designOf(one.a, s), setup: setupKey(own) };
      if (running) throw new Error(`A motion is already running (${running.title}, by ${running.job.by}, ${jobOf(running).seconds} s): one at a time. Wait for it or stop it`);
      const stop = new AbortController();
      const job: Running["job"] = { by, text: "Starting", seconds: 0, state: "running", started: Date.now() };
      const go = async () => {
        try {
          const r = await runMotion({ model: t.model, seconds: s.seconds, ...(s.step !== undefined ? { step: s.step } : {}), touching: shapes }, { stop: stop.signal, onProgress: (text, part) => { if (job.state === "running") job.text = `${text}, ${Math.round(100 * part)} %`; } });
          const result: MotionResult = { schemaVersion: MOTION_RESULT_VERSION, at: new Date().toISOString(), by, madeFrom, ...r };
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
      return view(a, { one, t });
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
