/**
 * `strength.*` over a knowledge base (Niulang 0251): the setup of a body's strength simulation, running it as a job with
 * progress and Stop, and its answer. The setup is written through `write` (provenance, undo); the answer beside it in
 * the 3D view's `derived/`, its coloured surface in a cache of this computer.
 *
 * **One at a time** on this computer, whoever asks: a second is refused in words, not queued behind a long one.
 *
 * **The cache** (`~/.cache/niulang/strength`, or `NIULANG_STRENGTH_DIR`): `fields/` holds the last coloured surfaces,
 * at most `FIELD_FILES` files and `FIELD_BYTES` together, the longest unused out first; `run-…/` is a run's work folder,
 * gone when it ends (or at the next run, if the server was killed). All of it is safe to delete: the numbers stay with
 * the part, the colours come back with the next run.
 */
import { tslotBody } from "./tslot.ts";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync, writeSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  cellFilePath, exactOnly, type FaceFit, fitFaces, type ItemView, gb, loadWords, matchFaces, mechanicalOf, type MechanicalValues, type Methods, type NamedRef, parseStrength, resultLines, sig, STRENGTH_FILE, STRENGTH_SCHEMA_VERSION, type StrengthField,
  type StrengthJob, type StrengthLoad, type StrengthResult, strengthId, StrengthSetup, type StrengthView, STUDY_WORDS, type Study, dirWords, cross, len, norm,
} from "@niulang/core";
import type { NiulangData } from "./kb.ts";
import { readStep } from "./step.ts";
import { findPrograms, missingWords, type Programs, ShortOfMemory, Stopped, TookTooLong } from "./strength-programs.ts";
import { CantSimulate, firstSize, roomFor, RUN_MS, simulate } from "./strength-solve.ts";
import type { StrengthPart } from "./strength-worker.ts";

type StrengthMethod = "strength.get" | "strength.field" | "strength.set" | "strength.run" | "strength.stop";
type H = { [M in StrengthMethod]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export interface StrengthContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  item(id: string): Promise<ItemView>;
  write(path: string, node: Record<string, unknown>, by: string): Promise<unknown>;
  ensureCollection(path: string): void;
  nameFaces(body: string, faces: number[], label: string, by: string): Promise<string>;
  faceWords(bodyTitle: string, faces: readonly FaceFit[]): string;
}

// ── The cache ──────────────────────────────────────────────────────────────────────────────────────────────

/** Under the home folder: FreeCAD's Flatpak sees that, not /tmp. */
export const strengthDir = () => process.env["NIULANG_STRENGTH_DIR"] || join(homedir(), ".cache", "niulang", "strength");
/** Measured: 89 bytes per point on the surface, 1.1 MB for a bracket. So all 40 of an ordinary part fit, and at least ten of the largest mesh taken (250 000 points, were all on the surface: 22 MB). */
export const FIELD_FILES = 40;
export const FIELD_BYTES = 256 * 1024 * 1024;
const fieldPath = (name: string) => join(strengthDir(), "fields", `${name}.json`);

export function keepField(name: string, text: string, files = FIELD_FILES, bytes = FIELD_BYTES): void {
  const dir = join(strengthDir(), "fields");
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${fieldPath(name)}.tmp`, text);
  renameSync(`${fieldPath(name)}.tmp`, fieldPath(name));
  const all = readdirSync(dir).map((f) => ({ p: join(dir, f), s: statSync(join(dir, f)) }))
    // This one first: files written in the same clock tick have the same time.
    .sort((a, b) => Number(b.p === fieldPath(name)) - Number(a.p === fieldPath(name)) || b.s.mtimeMs - a.s.mtimeMs);
  let total = 0, n = 0;
  for (const f of all) {
    total += f.s.size;
    n++;
    if (f.p !== fieldPath(name) && (n > files || total > bytes)) rmSync(f.p, { force: true });
  }
}
export function readField<T = StrengthField>(name: string): T | undefined {
  // The name is ours, but it is read from a file of the knowledge base, which may come from someone else.
  if (!/^[a-f0-9]{16,64}$/.test(name)) return undefined;
  try {
    const f = JSON.parse(readFileSync(fieldPath(name), "utf8")) as T;
    const now = new Date();
    utimesSync(fieldPath(name), now, now);
    return f;
  } catch {
    return undefined;
  }
}

// ── One at a time ──────────────────────────────────────────────────────────────────────────────────────────

interface Running { job: StrengthJob & { started: number }; root: string; stop: AbortController; done: Promise<void> }
let running: Running | undefined;
/** How the last run of each body ended when it gave no answer; the newest 32. */
const ended = new Map<string, StrengthJob>();
const keyOf = (root: string, study: Study, body: string) => `${root}\n${study}\n${body}`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};
/** One for the whole computer: a server's knowledge bases keep their results apart and share this (Qixi Q0112). */
const lockDir = () => process.env["NIULANG_LOCK_DIR"] || strengthDir();
/**
 * On a server where each knowledge base is a Linux user of its own (Q0144) they share no folder: there the lock is a name in Linux's own list
 * of sockets, which nobody else can have at the same time and which is gone with its process.
 */
let named: Server | undefined;
function lockName(name: string): boolean {
  const s = createServer().on("error", () => undefined);
  s.listen(`\0${name}`).unref();
  if (s.listening) named = s;
  return s.listening;
}
/** The lock another Qixi process (the CLI beside the server) sees; false when one is running there. */
function lock(): boolean {
  const name = process.env["NIULANG_LOCK_NAME"];
  if (name) return mkdirSync(strengthDir(), { recursive: true }), lockName(name);
  for (const d of [strengthDir(), lockDir()]) mkdirSync(d, { recursive: true });
  const p = join(lockDir(), "running.lock");
  for (let i = 0; i < 2; i++) {
    try {
      const fd = openSync(p, "wx");
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const pid = Number(readFileSync(p, "utf8"));
      if (pid && pid !== process.pid && alive(pid)) return false;
      rmSync(p, { force: true }); // its process is gone
    }
  }
  return false;
}
const unlock = () => (process.env["NIULANG_LOCK_NAME"] ? (named?.close(), (named = undefined)) : rmSync(join(lockDir(), "running.lock"), { force: true }));

const jobOf = (r: Running): StrengthJob => {
  const { started, ...j } = r.job;
  return { ...j, seconds: Math.round((Date.now() - started) / 1000) };
};
/** The run of this body going on now, or how its last one ended when that gave no answer. */
export function jobFor(root: string, study: Study, body: string): StrengthJob | undefined {
  return running && running.root === root && running.job.study === study && running.job.body === body ? jobOf(running) : ended.get(keyOf(root, study, body));
}
/** The programs are here, there is memory, and nothing else runs; else why not, thrown. */
export async function readyToRun(): Promise<Programs> {
  const programs = await findPrograms();
  const missing = missingWords(programs);
  if (missing) throw new Error(missing);
  const { short } = roomFor();
  if (short) throw new Error(`Can't run now: ${short}`);
  return programs;
}
/**
 * Starts a run and returns at once: `work` gets its own empty folder, which goes when it ends. Its answer is what it
 * keeps; what it throws is how the run ended.
 */
export function startRun(root: string, of: { study: Study; item: string; body: string; by: string }, work: (r: { dir: string; stop: AbortSignal; say(text: string): void }) => Promise<void>): void {
  if (running) throw new Error(`A ${STUDY_WORDS[running.job.study]} is already running (${running.job.item}, by ${running.job.by}, ${jobOf(running).seconds} s): one at a time. Wait for it or stop it`);
  if (!lock()) throw new Error("Another simulation is running on this computer: one at a time. Try again in a while");
  const stop = new AbortController();
  const job: Running["job"] = { ...of, text: "Starting", seconds: 0, state: "running", started: Date.now() };
  const key = keyOf(root, of.study, of.body);
  const go = async () => {
    let dir: string | undefined;
    try {
      for (const f of readdirSync(strengthDir())) if (f.startsWith("run-")) rmSync(join(strengthDir(), f), { recursive: true, force: true }); // left by a killed run: we hold the lock
      dir = mkdtempSync(join(strengthDir(), "run-"));
      await work({ dir, stop: stop.signal, say: (t) => { if (job.state === "running") job.text = t; } });
      job.state = "done";
    } catch (e) {
      job.state = e instanceof Stopped ? "stopped" : "failed";
      if (job.state === "failed") job.error = e instanceof CantSimulate || e instanceof TookTooLong || e instanceof ShortOfMemory ? e.message : `something went wrong (${(e as Error).message})`;
      ended.set(key, jobOf(running!));
      for (const k of ended.keys()) { if (ended.size <= 32) break; ended.delete(k); }
    } finally {
      if (dir) rmSync(dir, { recursive: true, force: true });
      unlock();
      running = undefined;
    }
  };
  ended.delete(key);
  running = { job, root, stop, done: Promise.resolve() };
  running.done = go();
}
/** Whether one runs in this process: strength, vibration or heat. */
export const calculating = (): boolean => !!running;
/** For a host that closes: ends the run and waits for its programs to be gone. */
export async function stopStrength(): Promise<void> {
  running?.stop.abort();
  await running?.done;
}

// ── The commands ───────────────────────────────────────────────────────────────────────────────────────────

/** A STEP's own hash without its header, which carries the time it was written. */
export const stepKey = (bytes: Uint8Array) => {
  const t = Buffer.from(bytes).toString("latin1"), i = t.indexOf("DATA;");
  return createHash("sha256").update(i < 0 ? t : t.slice(i)).digest("hex").slice(0, 16);
};

/** What every study of a part starts from: the body, its strength setup (whose held faces, material values and mesh size they share), its faces as they are now. */
export function studyBase(ctx: StrengthContext, study: Study = "strength") {
  const what = `a ${STUDY_WORDS[study]}`;
  async function bodyOf(item: string, body?: string) {
    const { data: d } = await ctx.open();
    const it = d.items.get(item) ?? [...d.items.values()].find((x) => x.value.title.toLowerCase() === item.toLowerCase());
    if (!it) throw new Error(`no cell "${item}" (cells: ${[...d.items.keys()].join(", ") || "none"})`);
    if (it.value.cellKind !== "mechanical") throw new Error(`${it.value.title} is ${it.value.cellKind === "assembly" ? "an assembly" : `a ${it.value.cellKind}`}: ${what} takes one part. Open the part it is about`);
    const v = await ctx.item(it.value.id);
    const b = body ? v.bodies.find((x) => x.body.id === body || x.body.title === body) : v.bodies[0];
    if (!b) throw new Error(body ? `${it.value.title} has no body "${body}" (bodies: ${v.bodies.map((x) => x.body.id).join(", ") || "none"})` : `${it.value.title} has no body yet`);
    if (!body && v.bodies.length > 1) throw new Error(`${it.value.title} has ${v.bodies.length} bodies: say which (${v.bodies.map((x) => `${x.body.id} (${x.body.title})`).join(", ")})`);
    exactOnly(b.body, what);
    // `file`: the study's own setup; `derived`: its last answer.
    const file = cellFilePath(it.dir, `${study}.json`);
    return { d, it, b, file, derived: join(dirname(file), "derived", `${`${study}-${b.body.id}`.replace(/[^\w.-]/g, "_")}.json`).replace(/\\/g, "/") };
  }
  type At = Awaited<ReturnType<typeof bodyOf>>;

  function setupOf(a: At): StrengthSetup {
    const id = strengthId(a.b.body.id), abs = join(ctx.root, cellFilePath(a.it.dir, STRENGTH_FILE));
    const raw = existsSync(abs) ? (JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>)[id] : undefined;
    return raw ? parseStrength(raw) : StrengthSetup.parse({ id, kind: "strength", schemaVersion: STRENGTH_SCHEMA_VERSION, body: a.b.body.id, about: [{ subject: `body:${a.b.body.id}` }] });
  }

  /** The part as it is now, and `find`: named faces' numbers on it; a name whose faces are gone says so. */
  async function facesNow(a: At) {
    const abs = join(ctx.root, a.b.step);
    const step = existsSync(abs) ? await readStep(abs) : undefined;
    const refs = new Map(a.b.refs.map((r) => [r.id, r]));
    const find = (ids: readonly string[]) => {
      const faces: number[] = [], names: string[] = [];
      let lost: string | undefined;
      for (const id of ids) {
        const r: NamedRef | undefined = refs.get(id);
        const f = r && !r.lost && step ? matchFaces(r.faces, step.faces) : undefined;
        names.push(r?.name ?? id);
        if (!f?.length) lost = `${r?.name ?? id} isn't on the part any more: pick the face again`;
        else faces.push(...f.map((x) => x.index));
      }
      return { faces: [...new Set(faces)], names: names.join(", "), ...(lost ? { lost } : {}) };
    };
    return { step, bytes: step ? new Uint8Array(readFileSync(abs)) : undefined, find };
  }
  /** Every held and loaded face on the part as it is now. */
  async function look(a: At, s: StrengthSetup) {
    const { find, ...now } = await facesNow(a);
    return { ...now, holds: s.holds.map((h) => ({ h, ...find(h.refs) })), loads: s.loads.map((l) => ({ l, ...find(l.refs) })) };
  }
  /** The named faces a command gives, by name or number; a face without a name of its own gets one. */
  function refsFor(a: At, by: string) {
    // Names given in this call: `a` was read before it, so it doesn't have them. A name used twice would move to the second face.
    const given = new Map<number, string>(), taken = new Set<string>();
    return async (x: { faces?: number[]; refs?: string[] }): Promise<string[]> => {
      const out: string[] = [];
      for (const r of x.refs ?? []) {
        const hit = a.b.refs.find((y) => y.id === r) ?? a.b.refs.find((y) => y.name.toLowerCase() === r.trim().toLowerCase());
        if (!hit) throw new Error(`no named face "${r}" on ${a.b.body.title} (names: ${a.b.refs.map((y) => y.name).join(", ") || "none"}); or give faces by number`);
        if (!hit.faces.length) throw new Error(`${hit.name} is no face`);
        out.push(hit.id);
      }
      const nums = [...new Set(x.faces ?? [])];
      if (nums.length) {
        const all = fitFaces((await readStep(join(ctx.root, a.b.step))).meshes);
        for (const f of nums) {
          const fit = all[f];
          if (!fit) throw new Error(`${a.b.body.title} has no face ${f} (faces 0 to ${all.length - 1})`);
          // One name per face, so losing one says which; a face that has a name of its own keeps it.
          const own = a.b.refs.find((r) => !r.lost && r.faces.length === 1 && matchFaces(r.faces, all)?.[0]?.index === f);
          let id = own?.id ?? given.get(f);
          if (!id) {
            const name = freeName(ctx.faceWords(a.b.body.title, [fit]), [...a.b.refs.map((r) => r.name), ...taken], out.length, f);
            id = await ctx.nameFaces(a.b.body.id, [f], name, by);
            taken.add(name);
            given.set(f, id);
          }
          out.push(id);
        }
      }
      if (!out.length) throw new Error("say which faces: their names (refs) or numbers (faces)");
      return [...new Set(out)];
    };
  }
  /** Writes an answer beside the setup. */
  function keepAnswer(a: At, answer: object): void {
    const abs = join(ctx.root, a.derived);
    try {
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(`${abs}.tmp`, `${JSON.stringify(answer, null, 1)}\n`);
      renameSync(`${abs}.tmp`, abs);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      throw new CantSimulate(`it was solved, but the answer couldn't be saved beside the part: ${code === "ENOSPC" ? "the disk is full" : code === "EACCES" || code === "EPERM" || code === "EROFS" ? "that folder can't be written to" : (e as Error).message}`);
    }
  }
  /** What stands in the way whatever is worked out: no shape, a held face that is gone, a stiffness not known. */
  function blockedPart(a: At, holds: Awaited<ReturnType<typeof look>>["holds"], step: unknown, m: MechanicalValues): { shape: string[]; holds: string[]; material: string[] } {
    const material = m.youngs === undefined && m.poisson === undefined && !m.words ? ["no material is set: set the part's material, or give its stiffness (Young's modulus) and Poisson's ratio"] : [
      ...(m.youngs === undefined ? [`the stiffness (Young's modulus) of ${m.words ?? "the material"} isn't known here: give it from its data sheet`] : []),
      ...(m.poisson === undefined ? [`Poisson's ratio of ${m.words ?? "the material"} isn't known here: give it from its data sheet`] : []),
    ];
    return {
      shape: [
        ...(tslotBody(a.d, a.b.body.id) ? ["it is made of T-slot bars, whose webs and corners are drawn simplified, so the answer would be for a bar that isn't the real one: use the maker's own load tables"] : []),
        ...(step ? [] : ["the part has no shape built yet"]),
      ],
      holds: holds.flatMap((x) => [...(x.lost ? [x.lost] : []), ...(x.h.how === "slide" && x.faces.some((f) => (step as { faces: FaceFit[] } | undefined)?.faces[f]?.surface !== "plane") && step ? [`${x.names} isn't flat: only a flat face can be held so it may slide`] : [])]),
      material,
    };
  }
  const materialOf = (a: At, s: StrengthSetup): MechanicalValues => mechanicalOf(a.d.params.get(a.it.value.id)?.value ?? {}, s.material);
  return { bodyOf, setupOf, facesNow, look, refsFor, keepAnswer, blockedPart, materialOf };
}
export type StudyBase = ReturnType<typeof studyBase>;
export type StudyAt = Awaited<ReturnType<StudyBase["bodyOf"]>>;

export function strengthHandlers(ctx: StrengthContext): H {
  const { bodyOf, setupOf, look, refsFor: refsForCall, keepAnswer, blockedPart, materialOf } = studyBase(ctx);
  type At = StudyAt;

  /** What a result depends on, besides the part's shape. */
  const madeOf = (s: StrengthSetup, l: Awaited<ReturnType<typeof look>>, m: MechanicalValues) =>
    JSON.stringify({ holds: l.holds.map((x) => [x.h.how, x.faces]), loads: l.loads.map((x) => [x.l.kind, x.l.kind === "force" ? x.l.force : x.l.pressure, x.faces]), gravity: s.gravity ?? null, size: s.size ?? null, material: [m.youngs ?? null, m.poisson ?? null, m.yield ?? null, s.gravity ? m.density ?? null : null] });

  function blockedBy(a: At, s: StrengthSetup, l: Awaited<ReturnType<typeof look>>, m: MechanicalValues): string[] {
    const out: string[] = [];
    const part = blockedPart(a, l.holds, l.step, m);
    out.push(...part.shape, ...part.holds);
    for (const x of l.loads) if (x.lost) out.push(x.lost);
    if (!s.holds.length) out.push("nothing holds it: pick a face that is held still");
    if (!s.loads.length && !s.gravity) out.push("nothing loads it: pick a face for a force or a pressure, or turn its own weight on");
    out.push(...part.material);
    if (s.gravity && m.density === undefined) out.push("its weight needs a density: set the part's material");
    const fixed = new Set(l.holds.filter((x) => x.h.how === "fixed").flatMap((x) => x.faces));
    // Any of them: the share of a load that falls on a held face goes straight into the hold, and the part would feel less than was given.
    for (const x of l.loads) if (x.faces.some((f) => fixed.has(f))) out.push(`${x.faces.every((f) => fixed.has(f)) ? x.names : `part of ${x.names}`} is held still, so a load on it does nothing: load another face`);
    const sliding = new Set(l.holds.filter((x) => x.h.how === "slide").flatMap((x) => x.faces));
    for (const { l: load, faces, names } of l.loads) for (const f of faces) {
      if (!sliding.has(f) || fixed.has(f) || !l.step) continue;
      const n = l.step.faces[f]!.normal;
      if (load.kind === "pressure" || (n && len(cross(load.force, n)) < 1e-6 * len(load.force))) { out.push(`${names} is held square to itself, so pushing it that way does nothing: load another face`); break; }
    }
    return out;
  }

  function resultOf(a: At): StrengthResult | undefined {
    try {
      const r = JSON.parse(readFileSync(join(ctx.root, a.derived), "utf8")) as StrengthResult;
      return r.schemaVersion === STRENGTH_SCHEMA_VERSION && r.body === a.b.body.id ? r : undefined;
    } catch {
      return undefined;
    }
  }

  async function view(a: At): Promise<StrengthView> {
    const s = setupOf(a), l = await look(a, s), m = materialOf(a, s);
    const words: StrengthView["words"] = {};
    for (const x of l.holds) words[x.h.id] = { text: `${x.names}: held${x.h.how === "slide" ? ", may slide in its plane" : " still"}`, ...(x.lost ? { lost: x.lost } : {}) };
    for (const x of l.loads) words[x.l.id] = { text: `${x.names}: ${loadWords(x.l)}`, ...(x.lost ? { lost: x.lost } : {}) };
    const blocked = blockedBy(a, s, l, m);
    const missing = missingWords(await findPrograms());
    const result = resultOf(a);
    let stale: string | undefined;
    if (result) {
      const why = [...(l.bytes && stepKey(l.bytes) === result.madeFrom.step ? [] : ["the part has changed"]), ...(madeOf(s, l, m) === result.madeFrom.setup ? [] : ["what holds or loads it, its material or the mesh size has changed"])];
      if (why.length) stale = why.join(", and ");
    }
    const here = jobFor(ctx.root, "strength", a.b.body.id);
    let autoSize: number | undefined;
    if (l.step) try {
      autoSize = result && !stale && s.size === undefined ? result.passes[0]!.size : firstSize(l.step.meshes);
    } catch { /* a body without a volume: said when it runs */ }
    const room = roomFor();
    // Windows and macOS don't hold a program to it, so it isn't promised there.
    const most = { ...(process.platform === "linux" && !room.short ? { memory: room.memory } : {}), minutes: RUN_MS / 60_000, ...(room.short ? { short: room.short } : {}) };
    const lines = [
      `Strength of ${a.it.value.title} (${a.b.body.title}):`,
      ...s.holds.map((h) => `  ${h.id}: ${words[h.id]!.text}${words[h.id]!.lost ? ` ✗ ${words[h.id]!.lost}` : ""}`),
      ...s.loads.map((x) => `  ${x.id}: ${words[x.id]!.text}${words[x.id]!.lost ? ` ✗ ${words[x.id]!.lost}` : ""}`),
      ...(s.gravity ? [`  its own weight, down along ${dirWords(norm(s.gravity))} ${s.gravity.some((x) => x < 0) ? `(${s.gravity.map((x) => sig(x)).join(", ")})` : ""}`.trimEnd()] : []),
      `  material: ${m.words ?? "given values"}${m.youngs !== undefined ? `, stiffness ${sig(m.youngs)} MPa` : ""}${m.poisson !== undefined ? `, Poisson's ratio ${m.poisson}` : ""}${m.yield !== undefined ? `, yield strength ${sig(m.yield)} MPa` : ""}${m.source ? ` (${m.source})` : ""}${m.gaps.length ? `; ${m.gaps.join("; ")}` : ""}`,
      `  mesh size: ${s.size !== undefined ? `${sig(s.size)} mm` : `automatic${autoSize !== undefined ? ` (${sig(autoSize)} mm${result && !stale ? "" : ", or larger where the finer mesh wouldn't fit"})` : ""}`}`,
      ...(missing ? [missing] : []),
      ...(most.short && !missing ? [`Can't run now: ${most.short}.`] : !result && !missing ? [`A run takes at most ${most.memory ? `${gb(most.memory)} of memory and ` : ""}${most.minutes} min.`] : []),
      ...(blocked.length ? [`Can't run yet: ${blocked.join("; ")}.`] : []),
      ...(here ? [here.state === "running" || here.state === "stopping" ? `Running (${here.seconds} s): ${here.text}.` : here.state === "stopped" ? "The last run was stopped." : `The last run gave no answer: ${here.error}.`] : []),
      ...(result ? resultLines(result, stale) : here ? [] : ["Not run yet."]),
    ];
    return { item: a.it.value.id, body: a.b.body.id, bodyTitle: a.b.body.title, setup: s, words, material: m, blocked, ...(missing ? { missing } : {}), ...(result ? { result } : {}), ...(stale ? { stale } : {}), ...(here ? { job: here } : {}), ...(autoSize !== undefined ? { autoSize } : {}), most, text: lines.join("\n") };
  }

  return {
    async "strength.get"({ item, body }) {
      return view(await bodyOf(item, body));
    },

    async "strength.field"({ item, body }) {
      const r = resultOf(await bodyOf(item, body));
      const field = r && readField(r.field);
      return field ? { field } : { why: r ? "the colours of the last run aren't kept any more: run it again" : "it hasn't been run yet" };
    },

    async "strength.set"(p) {
      const a = await bodyOf(p.item, p.body);
      const s = structuredClone(setupOf(a));
      const refsFor = refsForCall(a, p.by);
      const free = (w: string) => { for (let i = 1; ; i++) if (![...s.holds, ...s.loads].some((x) => x.id === `${w}-${i}`)) return `${w}-${i}`; };
      for (const id of p.remove ?? []) {
        if (![...s.holds, ...s.loads].some((x) => x.id === id)) throw new Error(`no hold or load "${id}" (${[...s.holds, ...s.loads].map((x) => x.id).join(", ") || "none"})`);
        s.holds = s.holds.filter((x) => x.id !== id);
        s.loads = s.loads.filter((x) => x.id !== id);
      }
      if (p.hold) s.holds.push({ id: free("hold"), refs: await refsFor(p.hold), how: p.hold.how ?? "fixed" });
      if (p.load) {
        const { force, pressure } = p.load;
        if ((force === undefined) === (pressure === undefined)) throw new Error("a load is either a force (N, as [x, y, z]) or a pressure (MPa)");
        if (force ? !(len(force) > 0) : !pressure) throw new Error("a load of nothing: give it a size");
        const refs = await refsFor(p.load);
        s.loads.push(force ? { id: free("load"), kind: "force", refs, force } : { id: free("load"), kind: "pressure", refs, pressure: pressure! });
      }
      if (p.change) {
        const { id, force, pressure, how } = p.change;
        const h = s.holds.find((x) => x.id === id), i = s.loads.findIndex((x) => x.id === id);
        if (!h && i < 0) throw new Error(`no hold or load "${id}" (${[...s.holds, ...s.loads].map((x) => x.id).join(", ") || "none"})`);
        if (h && how) h.how = how;
        if (i >= 0) {
          const { refs } = s.loads[i]!;
          if (force) s.loads[i] = { id, kind: "force", refs, force } satisfies StrengthLoad;
          else if (pressure !== undefined) s.loads[i] = { id, kind: "pressure", refs, pressure } satisfies StrengthLoad;
        }
      }
      if (p.gravity !== undefined) {
        if (p.gravity === null) delete s.gravity;
        else if (len(p.gravity) > 0) s.gravity = p.gravity;
        else throw new Error("gravity is the direction of down, such as [0, 0, -1]");
      }
      if (p.material !== undefined) {
        if (p.material === null) delete s.material;
        else {
          const m = { ...s.material, ...p.material } as Record<string, unknown>;
          for (const k of Object.keys(m)) if (m[k] === null || m[k] === "") delete m[k];
          if (Object.keys(m).some((k) => k !== "from")) s.material = m; else delete s.material;
        }
      }
      if (p.size !== undefined) { if (p.size === null) delete s.size; else s.size = p.size; }
      const node = StrengthSetup.parse({ ...s, provenance: undefined });
      ctx.ensureCollection(a.file);
      await ctx.write(a.file, JSON.parse(JSON.stringify(node)) as Record<string, unknown>, p.by);
      return view(await bodyOf(a.it.value.id, a.b.body.id));
    },

    async "strength.run"({ item, body, by }) {
      const a = await bodyOf(item, body);
      const s = setupOf(a), l = await look(a, s), m = materialOf(a, s);
      // The part and its setup first: nobody should install two programs to be told that this part can't be simulated.
      const blocked = blockedBy(a, s, l, m);
      if (blocked.length) throw new Error(`Can't run yet: ${blocked.join("; ")}`);
      const programs = await readyToRun();
      startRun(ctx.root, { study: "strength", item: a.it.value.id, body: a.b.body.id, by }, async ({ dir, stop, say }) => {
        const part: Omit<StrengthPart, "maxPoints"> = {
          meshes: l.step!.meshes, holds: l.holds.map((x) => ({ faces: x.faces, how: x.h.how })),
          loads: l.loads.map((x) => (x.l.kind === "force" ? { faces: x.faces, kind: "force" as const, force: x.l.force } : { faces: x.faces, kind: "pressure" as const, pressure: x.l.pressure })),
          ...(s.gravity ? { gravity: s.gravity } : {}), youngs: m.youngs!, poisson: m.poisson!, ...(m.density !== undefined ? { density: m.density } : {}),
        };
        const r = await simulate({ step: l.bytes!, part, ...(m.yield !== undefined ? { yield: m.yield } : {}), ...(s.size ? { size: s.size } : {}), dir, programs, stop, onText: say });
        // Stopped after the first mesh: that answer is worth keeping, unless the one there is of the same setup and was checked further.
        const kept = r.stopped ? resultOf(a) : undefined;
        if (kept && kept.madeFrom.step === stepKey(l.bytes!) && kept.madeFrom.setup === madeOf(s, l, m) && kept.passes.length >= r.passes.length) throw new Stopped();
        const at = new Date().toISOString();
        const field = createHash("sha256").update(`${ctx.root}\n${a.b.body.id}\n${at}`).digest("hex").slice(0, 32);
        keepField(field, JSON.stringify(r.field));
        const result: StrengthResult = {
          schemaVersion: STRENGTH_SCHEMA_VERSION, body: a.b.body.id, at, by, madeFrom: { step: stepKey(l.bytes!), setup: madeOf(s, l, m) }, passes: r.passes, verdict: r.verdict, material: m, load: r.load, reaction: r.reaction, field,
          programs: "Gmsh and CalculiX", notes: [...r.notes, ...(m.printed ? [m.printed] : []), ...bendNotes(r.passes, l.step!.faces)],
        };
        keepAnswer(a, result);
      });
      return view(a);
    },

    async "strength.stop"() {
      const r = running;
      if (!r) return { stopped: false, text: "No simulation is running." };
      r.job.state = "stopping";
      r.job.text = "Stopping";
      r.stop.abort();
      await r.done;
      return { stopped: true, text: `Stopped the ${STUDY_WORDS[r.job.study]} of ${r.job.item}.${(r.job.state as StrengthJob["state"]) === "done" ? ` What was solved before that is kept: niulang_${r.job.study} reads it.` : ""}` };
    },
  };
}

/** The theory is for small bends: past a tenth of the part's own length the numbers aren't the part's any more. */
function bendNotes(passes: StrengthResult["passes"], faces: readonly FaceFit[]): string[] {
  const lo = [0, 1, 2].map((k) => Math.min(...faces.map((f) => f.bbox[0][k]!))), hi = [0, 1, 2].map((k) => Math.max(...faces.map((f) => f.bbox[1][k]!)));
  const size = Math.hypot(...lo.map((x, k) => hi[k]! - x)), most = passes[passes.length - 1]!.move.most;
  return most > 0.1 * size ? [`It would move ${sig(most)} mm, over a tenth of its own size: this simulation is for small bends, so these numbers are off.`] : [];
}

/** Plain words for a face, told apart from names in use by its number (a name taken by other faces would be moved here). */
function freeName(words: string, names: readonly string[], n: number, face: number): string {
  return names.some((x) => x.toLowerCase() === words.toLowerCase()) || n ? `${words} (${face})` : words;
}
