/**
 * "Can it be made?" (batch 44 n1, Niulang 0250; PLAN §5.7): `make.get` (how a part is made and whose limits there are to
 * choose from) and `make.check`. How it is made is kept with the part's parameters (`params.set` `making`), so
 * provenance and the agent's way in are theirs. The check only reads; its geometry is @niulang/core make-check.ts, in a
 * thread of its own. A fix is offered where one number of one feature gives the size asked for; it is `feature.edit`.
 */
import { tslotBody } from "./tslot.ts";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import {
  type BodyMakeReport, type Feature, featureOfRef, featureRefId, type MakeFinding, type MakeFix, type MakeReport, type Making, makingWords, type MakingTechnology, matchFaces, materialClass, type Methods, isMakingKind,
  type NamedRef, PROCESSES, readMakingTechnology,
} from "@niulang/core";
import { SHIPPED_OTHER_TECHNOLOGY_FILES } from "@zhinu/board";
import type { NiulangData } from "./kb.ts";
import { leftOutWords, madeExact } from "./mesh-exact.ts";
import type { MakeJob, MakeReply } from "./make-worker.ts";
import { type ReadStep, readStep } from "./step.ts";

type H<M extends keyof Methods> = (p: Methods[M]["params"]) => Promise<Methods[M]["result"]>;

/** FITTED: as many triangles as making a mesh exact takes (Niulang 0248). */
export const MAKE_TRIANGLES = 200_000;
/** One body's time, then it is stopped, in words. */
export const MAKE_MS = 90_000;
/** Checks waiting (each may take a core and some hundred MB, so one runs at a time); more are refused, to try again. */
export const MAKE_WAITING = 8;

/** The limits shipped with Qixi (here, not in core: the page doesn't need them). */
export const SHIPPED_MAKING: readonly MakingTechnology[] = SHIPPED_OTHER_TECHNOLOGY_FILES.filter((r) => isMakingKind(r.kind)).map((r) => readMakingTechnology(r, `technologies/${String(r.id)}/technology.json`));

/** The technologies a knowledge base has for printing and milling: its own copies first, then the shipped ones. Those that can't be read, in words. */
export function makingTechnologies(root: string): { all: MakingTechnology[]; broken: string[] } {
  const all = new Map<string, MakingTechnology>(), broken: string[] = [], dir = join(root, "technologies");
  const gone = new Set<string>();
  if (existsSync(dir)) for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(dir, e.name, "technology.json");
    if (!e.isDirectory() || !existsSync(file)) continue;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as { kind?: unknown; id?: unknown };
      if (!isMakingKind(raw?.kind)) continue;
      if (typeof raw.id === "string") gone.add(raw.id);
      const t = readMakingTechnology(raw, `technologies/${e.name}/technology.json`);
      if (!all.has(t.id)) all.set(t.id, t);
    } catch (err) {
      gone.add(e.name);
      broken.push((err as Error).message);
    }
  }
  // A copy that can't be read isn't quietly replaced by the shipped one: the person may have changed its numbers.
  for (const t of SHIPPED_MAKING) if (!all.has(t.id) && !gone.has(t.id)) all.set(t.id, t);
  return { all: [...all.values()], broken };
}

/** How a part is to be made, checked before it is kept or used. */
export function checkMaking(root: string, m: Making): MakingTechnology | undefined {
  if (m.process === "fdm" && m.sides) throw new Error("sides are for milling; printing has `up`");
  if (m.process === "milling" && m.up) throw new Error("`up` is for printing; milling has `sides`");
  if (!m.technology) return undefined;
  const { all, broken } = makingTechnologies(root), t = all.find((x) => x.id === m.technology);
  const fit = all.filter((x) => x.making.process === m.process).map((x) => x.id).join(", ");
  if (!t) throw new Error(`no technology "${m.technology}" for ${PROCESSES[m.process].words} (there are: ${fit || "none"})${broken.length ? `. Can't be read: ${broken.join("; ")}` : ""}`);
  if (t.making.process !== m.process) throw new Error(`${t.name} is for ${PROCESSES[t.making.process].words}, not ${PROCESSES[m.process].words} (for that: ${fit || "none"})`);
  return t;
}

let last: Promise<unknown> = Promise.resolve();
let waiting = 0;

function inThread(job: MakeJob, ms: number): Promise<MakeReply> {
  return new Promise((resolve) => {
    const w = new Worker(new URL("./make-worker.ts", import.meta.url), { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const done = (r: MakeReply) => { clearTimeout(timer); void w.terminate(); resolve(r); };
    const no = (error: string) => done({ ok: false, error, refused: true });
    const timer = setTimeout(() => no(`it took over ${Math.round(ms / 1000)} s and was stopped`), ms);
    w.on("message", done);
    w.on("error", (e: Error & { code?: string }) => no(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? "it takes more memory than Niulang gives it" : `the check stopped: ${e.message}`));
    w.on("exit", (code) => no(`the check stopped (exit ${code})`));
  });
}
function run(job: MakeJob, ms: number): Promise<MakeReply> {
  if (waiting >= MAKE_WAITING) return Promise.reject(new Error("other parts are being checked now: try again in a moment"));
  waiting++;
  const r = last.then(() => inThread(job, ms)).finally(() => { waiting--; });
  last = r.catch(() => undefined);
  return r;
}

const near = (a: number, b: number) => Math.abs(a - b) < 2e-3;
const r3 = (x: number) => +x.toFixed(3) + 0;

/** The one number of one feature that would give this finding the size asked for, or none. */
export function fixFor(f: MakeFinding, refs: readonly NamedRef[], features: ReadonlyMap<string, Feature>): MakeFix | undefined {
  if (f.limit === undefined || f.value === undefined) return undefined;
  const owners = [...new Set(refs.flatMap((r) => featureOfRef(r as { about?: Record<string, unknown>[] }) ?? []))].flatMap((id) => features.get(id) ?? []);
  const has = (id: string) => refs.some((r) => r.id === id);
  const fix = (x: Feature, field: string, now: number, to: number, what: string): MakeFix | undefined =>
    x.exprs?.[field] !== undefined || !(to > 0) || near(now, to) ? undefined : { feature: x.id, title: x.title, field, from: r3(now), to: r3(to), words: `Set ${x.title}'s ${what} to ${r3(to)} mm (now ${r3(now)} mm)` };
  const out: (MakeFix | undefined)[] = owners.map((x): MakeFix | undefined => {
    if (f.check === "corner" && x.feature === "fillet" && x.radius2 === undefined && near(x.radius, f.value!)) return fix(x, "radius", x.radius, f.limit!, "radius");
    if (f.check === "hole-diameter" && x.feature === "hole" && x.diameter !== undefined && near(x.diameter, f.value!)) return fix(x, "diameter", x.diameter, f.limit!, "diameter");
    if (f.check === "hole-diameter" && x.feature === "hole" && x.diameter === undefined && x.hole === "simple") return fix(x, "diameter", f.value!, f.limit!, "diameter");
    if (f.check === "pocket-depth" && x.feature === "pocket" && x.type === "length" && !x.sideType?.includes("two") && f.width && f.depth && near(x.length, f.depth)) return fix(x, "length", x.length, Math.floor(f.limit! * f.width * 100) / 100, "depth");
    if (f.check !== "wall" && f.check !== "feature") return undefined;
    if (x.feature === "shell" && near(x.thickness, f.value!)) return fix(x, "thickness", x.thickness, f.limit!, "wall thickness");
    if (x.feature === "pad" && x.type === "length" && x.sideType !== "two-sides" && near(x.length, f.value!) && has(featureRefId(x.id, "start")) && has(featureRefId(x.id, "end"))) return fix(x, "length", x.length, f.limit!, "length");
    // A pocket's floor too close to the other side: not so deep.
    if (x.feature === "pocket" && x.type === "length" && x.sideType !== "two-sides" && x.sideType !== "symmetric" && has(featureRefId(x.id, "end"))) return fix(x, "length", x.length, x.length - (f.limit! - f.value!), "depth");
    return undefined;
  });
  const sure = out.filter((x) => x !== undefined);
  return sure.length === 1 ? sure[0] : undefined; // two that would each do it: the person's choice, not ours
}

export interface MakeContext {
  root: string;
  open(): Promise<{ data: NiulangData }>;
  refs(body: string): Promise<NamedRef[]>;
  ms?: number;
}

export function makeCommands(ctx: MakeContext) {
  const itemOf = (d: NiulangData, x: string) => {
    const it = d.items.get(x) ?? [...d.items.values()].find((i) => i.value.title.toLowerCase() === x.trim().toLowerCase());
    if (!it) throw new Error(`no part "${x}"`);
    return it.value;
  };

  /** Everything an answer hangs on: the part's features and shapes, its material, how it is made and the limits. */
  const stampOf = (d: NiulangData, item: string, making: Making | undefined, technology: MakingTechnology | undefined): string => {
    const own = [...d.bodies.values()].filter((b) => b.item === item), ids = new Set(own.map((b) => b.value.id));
    const shapes = own.map((b) => { const f = statSync(join(ctx.root, b.step), { throwIfNoEntry: false }); return [b.value.id, b.step, f?.mtimeMs, f?.size]; });
    const features = [...d.features.values()].map((f) => f.value).filter((f) => ids.has(f.body));
    return createHash("sha256").update(JSON.stringify([making, technology, d.params.get(item)?.value.material, shapes, features])).digest("hex").slice(0, 16);
  };

  const get: H<"make.get"> = async ({ item }) => {
    const { data: d } = await ctx.open();
    const id = itemOf(d, item).id, making = d.params.get(id)?.value.making;
    const { all, broken } = makingTechnologies(ctx.root);
    const technologies = all.map((t) => ({ id: t.id, name: t.name, process: t.making.process, source: t.source }));
    const now = making ? `${makingWords(making)}${making.technology ? `, by the limits of ${all.find((t) => t.id === making.technology)?.name ?? `${making.technology} (not found)`}` : ", no maker chosen, so no limits"}` : "how it is made isn't set";
    return { item: id, ...(making ? { making } : {}), technologies, broken, stamp: stampOf(d, id, making, all.find((t) => t.id === making?.technology)), text: [`${itemOf(d, id).title}: ${now}.`, "Whose limits there are:", ...technologies.map((t) => `  ${t.id}: ${t.name} (${PROCESSES[t.process].words})`), ...broken.map((b) => `  ✗ ${b}`)].join("\n") };
  };

  const check: H<"make.check"> = async ({ item, making: asked }) => {
    const { data: d } = await ctx.open();
    const part = itemOf(d, item), table = d.params.get(part.id)?.value, making = asked ?? table?.making;
    if (!making) throw new Error(`say first how ${part.title} is made: printed or milled, and by whose limits (make.get lists them)`);
    const technology = checkMaking(ctx.root, making), material = materialClass(table?.material);
    const twice = madeExact(d), own = [...d.bodies.values()].filter((b) => b.item === part.id);
    if (!own.length) throw new Error(`${part.title} has no body to check${d.assemblies?.has?.(part.id) ? ": it is an assembly, so check its parts" : ""}`);
    const stamp = stampOf(d, part.id, making, technology); // as it is now: a change while the check runs makes it another
    const features = new Map([...d.features].filter(([, f]) => !f.value.deleted).map(([k, f]) => [k, f.value] as const));
    const bodies: BodyMakeReport[] = [];
    for (const b of own) {
      const body = b.value.id, title = b.value.title, file = join(ctx.root, b.step);
      if (twice.has(body)) continue;
      const none = (error: string) => bodies.push({ body, title, checks: [], findings: [], notes: [], error });
      if (!existsSync(file)) { none("it isn't built yet"); continue; }
      let read: ReadStep;
      try { read = await readStep(file); } catch (e) { none((e as Error).message); continue; }
      if (read.about && !read.about.closed) { none("the mesh isn't closed, so there is no inside to measure: mend it first (niulang_mesh_look says what a mend would do)"); continue; }
      const job: MakeJob = { most: MAKE_TRIANGLES, making, ...(technology ? { technology } : {}), ...(material ? { material } : {}), ...(b.value.mesh ? { meshes: read.meshes } : { step: new Uint8Array(readFileSync(file)) }) };
      const r = await run(job, ctx.ms ?? MAKE_MS);
      if (!r.ok) { none(r.error); continue; }
      const refs = (await ctx.refs(body)).filter((x) => !x.lost), on = new Map<number, NamedRef[]>();
      for (const x of refs) for (const f of matchFaces(x.faces, read.faces) ?? []) (on.get(f.index) ?? on.set(f.index, []).get(f.index)!).push(x);
      const { triangles: _t, ...rest } = r.result;
      bodies.push({
        body, title, ...rest, notes: tslotBody(d, body) ? ["T-slot bars: their webs and corners are drawn simplified, so what is found there says nothing about the real bar.", ...rest.notes] : b.value.mesh ? ["A mesh: judged by its own flat triangles, and by the flat and round areas found in it.", ...rest.notes] : rest.notes,
        findings: rest.findings.map((f) => {
          const named = [...new Set(f.faces.flatMap((i) => on.get(i) ?? []))], fix = b.value.mesh ? undefined : fixFor(f, named, features);
          return { ...f, names: named.map((x) => x.name), ...(fix ? { fix } : {}) };
        }),
      });
    }
    const left = leftOutWords(twice, own.map((b) => b.value.id));
    const out: Omit<MakeReport, "text"> = { item: part.id, title: part.title, making, words: makingWords(making), ...(technology ? { technology: { id: technology.id, name: technology.name } } : {}), bodies, left, stamp };
    return { ...out, text: reportWords(out, technology) };
  };
  return { "make.get": get, "make.check": check } satisfies { [M in keyof Methods]?: H<M> };
}

function reportWords(r: Omit<MakeReport, "text">, t: MakingTechnology | undefined): string {
  const n = r.bodies.reduce((s, b) => s + b.findings.length, 0), failed = r.bodies.filter((b) => b.error), open = r.bodies.some((b) => b.checks.some((c) => c.state === "no-limit" || c.state === "no-material"));
  const lines = [`${r.title}, ${r.words}${t ? `, by the limits of ${t.name} (as its pages were read, not checked by a person)` : ", no maker chosen"}: ${n ? `${n} thing${n === 1 ? "" : "s"} to look at` : failed.length === r.bodies.length ? "not checked" : `nothing found${open || failed.length ? " in what could be checked" : ""}`}.`];
  for (const b of r.bodies) {
    if (r.bodies.length > 1) lines.push(`${b.title}:`);
    if (b.error) { lines.push(`  Not checked: ${b.error}.`); continue; }
    for (const c of b.checks) {
      lines.push(`  ${c.title}: ${c.state === "ok" ? `none (${c.limit})` : c.state === "found" ? c.limit : `not checked, ${c.limit}`}${c.source && c.state !== "ok" ? ` [${c.source.title}${c.source.url ? `, ${c.source.url}` : ""}${c.source.checked ? `, read ${c.source.checked}` : ""}]` : ""}`);
      for (const f of b.findings) if (f.check === c.check) lines.push(`    ✗ ${f.names.length ? f.names.slice(0, 4).join(", ") : `face${f.faces.length === 1 ? "" : "s"} ${f.faces.slice(0, 6).join(", ")}`}, near (${f.at.map(r3).join(", ")}): ${f.words}${f.count > 1 && f.check === "corner" ? ` (${f.count} like it, joined)` : ""}. ${f.why}.${f.fix ? ` ${f.fix.words} (niulang_feature_edit ${f.fix.feature}, {"${f.fix.field}": ${f.fix.to}}).` : ""}`);
    }
    for (const x of b.notes) lines.push(`  ${x}`);
  }
  return [...lines, ...r.left.map((x) => `${x}.`)].join("\n");
}
