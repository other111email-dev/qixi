/**
 * `vibration.*` over a knowledge base (Niulang 0261): the natural frequencies of a body. The held faces, material
 * values and mesh size are the strength simulation's (`strength.set`); only what is this study's own is set here. Runs,
 * Stop (`strength.stop`), the cache and "one at a time" are strength.ts's.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  densityOf, FREQUENCY_PRINTED, gb, type MechanicalValues, type Methods, parseVibration, sig, type StrengthSetup, VIBRATION_SCHEMA_VERSION, type VibrationField, vibrationId, vibrationLines, type VibrationResult, VibrationSetup, type VibrationView,
} from "@niulang/core";
import { jobFor, keepField, readField, readyToRun, startRun, stepKey, type StrengthContext, type StudyAt, studyBase } from "./strength.ts";
import { findPrograms, missingWords, Stopped } from "./strength-programs.ts";
import { firstSize, roomFor, RUN_MS } from "./strength-solve.ts";
import { frequencies } from "./vibration-solve.ts";

type VibrationMethod = "vibration.get" | "vibration.field" | "vibration.set" | "vibration.run";
type H = { [M in VibrationMethod]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export function vibrationHandlers(ctx: StrengthContext): H {
  const { bodyOf, setupOf: strengthOf, look, keepAnswer, blockedPart, materialOf } = studyBase(ctx, "vibration");
  type Look = Awaited<ReturnType<typeof look>>;

  function setupOf(a: StudyAt): VibrationSetup {
    const id = vibrationId(a.b.body.id), abs = join(ctx.root, a.file);
    const raw = existsSync(abs) ? (JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>)[id] : undefined;
    return raw ? parseVibration(raw) : VibrationSetup.parse({ id, kind: "vibration", schemaVersion: VIBRATION_SCHEMA_VERSION, body: a.b.body.id, about: [{ subject: `body:${a.b.body.id}` }] });
  }
  /** Everything a run is made from. */
  async function read(a: StudyAt) {
    const v = setupOf(a), s = strengthOf(a), l = await look(a, s), m = materialOf(a, s), free = !!v.free || !s.holds.length;
    return { v, s, l, m, free, holds: free ? [] : l.holds };
  }
  type All = Awaited<ReturnType<typeof read>>;
  const madeOf = (s: StrengthSetup, holds: Look["holds"], m: MechanicalValues) => JSON.stringify({ holds: holds.map((x) => [x.h.how, x.faces]), size: s.size ?? null, material: [m.youngs ?? null, m.poisson ?? null, m.density ?? null] });

  function blockedBy(a: StudyAt, x: All): string[] {
    const part = blockedPart(a, x.holds, x.l.step, x.m);
    // Nothing known at all is one thing to say, not two.
    return [...part.shape, ...part.holds, ...part.material, ...(x.m.density === undefined && (x.m.words || x.m.youngs !== undefined) ? [`the density of ${x.m.words ?? "the material"} isn't known here: set the part's material or its density`] : [])];
  }
  function resultOf(a: StudyAt): VibrationResult | undefined {
    try {
      const r = JSON.parse(readFileSync(join(ctx.root, a.derived), "utf8")) as VibrationResult;
      return r.schemaVersion === VIBRATION_SCHEMA_VERSION && r.body === a.b.body.id ? r : undefined;
    } catch {
      return undefined;
    }
  }

  async function view(a: StudyAt): Promise<VibrationView> {
    const x = await read(a), { v, s, l, m, free } = x;
    const holds = l.holds.map(({ h, names, lost }) => ({ id: h.id, refs: h.refs, how: h.how, text: `${names}: held${h.how === "slide" ? ", may slide in its plane" : " still"}`, ...(lost ? { lost } : {}) }));
    const blocked = blockedBy(a, x), missing = missingWords(await findPrograms()), result = resultOf(a);
    let stale: string | undefined;
    if (result) {
      const why = [...(l.bytes && stepKey(l.bytes) === result.madeFrom.step ? [] : ["the part has changed"]), ...(madeOf(s, x.holds, m) === result.madeFrom.setup ? [] : ["what holds it, its material or the mesh size has changed"])];
      if (why.length) stale = why.join(", and ");
    }
    const job = jobFor(ctx.root, "vibration", a.b.body.id);
    let autoSize: number | undefined;
    if (l.step) try {
      autoSize = result && !stale && s.size === undefined ? result.passes[0]!.size : firstSize(l.step.meshes);
    } catch { /* a body without a volume: said when it runs */ }
    const room = roomFor();
    const most = { ...(process.platform === "linux" && !room.short ? { memory: room.memory } : {}), minutes: RUN_MS / 60_000, ...(room.short ? { short: room.short } : {}) };
    const density = densityOf(a.d.params.get(a.it.value.id)?.value ?? {});
    const text = [
      `Natural frequencies of ${a.it.value.title} (${a.b.body.title}):`,
      ...(free ? [`  held by nothing, as if floating${v.free && s.holds.length ? " (the strength simulation's held faces aren't used)" : ""}`] : holds.map((h) => `  ${h.id}: ${h.text}${h.lost ? ` ✗ ${h.lost}` : ""}`)),
      `  material: ${m.words ?? "given values"}${m.youngs !== undefined ? `, stiffness ${sig(m.youngs)} MPa` : ""}${m.poisson !== undefined ? `, Poisson's ratio ${m.poisson}` : ""}${m.source ? ` (${m.source})` : ""}${density ? `, density ${density.density} g/cm³ (${density.source})` : ""}`,
      `  mesh size: ${s.size !== undefined ? `${sig(s.size)} mm` : `automatic${autoSize !== undefined ? ` (${sig(autoSize)} mm)` : ""}`}`,
      ...(v.speed ? [`  to compare with: ${v.speed.what ? `${v.speed.what}, ` : ""}${sig(v.speed.rpm, 6)} turns a minute`] : []),
      ...(missing ? [missing] : []),
      ...(most.short && !missing ? [`Can't run now: ${most.short}.`] : !result && !missing ? [`A run takes at most ${most.memory ? `${gb(most.memory)} of memory and ` : ""}${most.minutes} min.`] : []),
      ...(blocked.length ? [`Can't run yet: ${blocked.join("; ")}.`] : []),
      ...(job ? [job.state === "running" || job.state === "stopping" ? `Running (${job.seconds} s): ${job.text}.` : job.state === "stopped" ? "The last run was stopped." : `The last run gave no answer: ${job.error}.`] : []),
      ...(result ? vibrationLines(result, stale, v.speed) : job ? [] : ["Not run yet."]),
    ].join("\n");
    return { item: a.it.value.id, body: a.b.body.id, bodyTitle: a.b.body.title, setup: v, holds, free, material: m, blocked, most, text, ...(s.material ? { own: s.material } : {}), ...(s.size !== undefined ? { size: s.size } : {}), ...(autoSize !== undefined ? { autoSize } : {}), ...(missing ? { missing } : {}), ...(result ? { result } : {}), ...(stale ? { stale } : {}), ...(job ? { job } : {}) };
  }

  return {
    async "vibration.get"({ item, body }) {
      return view(await bodyOf(item, body));
    },

    async "vibration.field"({ item, body }) {
      const r = resultOf(await bodyOf(item, body));
      const field = r && readField<VibrationField>(r.field);
      return field ? { field } : { why: r ? "the shapes of the last run aren't kept any more: run it again" : "it hasn't been run yet" };
    },

    async "vibration.set"(p) {
      const a = await bodyOf(p.item, p.body), v = structuredClone(setupOf(a));
      if (p.free !== undefined) { if (p.free) v.free = true; else delete v.free; }
      if (p.speed !== undefined) { if (p.speed === null) delete v.speed; else v.speed = { rpm: p.speed.rpm, ...(p.speed.what?.trim() ? { what: p.speed.what.trim() } : {}) }; }
      const node = VibrationSetup.parse({ ...v, provenance: undefined });
      ctx.ensureCollection(a.file);
      await ctx.write(a.file, JSON.parse(JSON.stringify(node)) as Record<string, unknown>, p.by);
      return view(await bodyOf(a.it.value.id, a.b.body.id));
    },

    async "vibration.run"({ item, body, by }) {
      const a = await bodyOf(item, body), x = await read(a), { s, l, m } = x;
      const blocked = blockedBy(a, x);
      if (blocked.length) throw new Error(`Can't run yet: ${blocked.join("; ")}`);
      const programs = await readyToRun();
      startRun(ctx.root, { study: "vibration", item: a.it.value.id, body: a.b.body.id, by }, async ({ dir, stop, say }) => {
        const part = { meshes: l.step!.meshes, holds: x.holds.map((h) => ({ faces: h.faces, how: h.h.how })), loads: [], youngs: m.youngs!, poisson: m.poisson!, density: m.density! };
        const r = await frequencies({ step: l.bytes!, part, ...(s.size ? { size: s.size } : {}), dir, programs, stop, onText: say });
        const madeFrom = { step: stepKey(l.bytes!), setup: madeOf(s, x.holds, m) }, kept = r.stopped ? resultOf(a) : undefined;
        // Stopped after the first mesh: kept, unless the answer there is of the same part was checked further.
        if (kept && kept.madeFrom.step === madeFrom.step && kept.madeFrom.setup === madeFrom.setup && kept.passes.length >= r.passes.length) throw new Stopped();
        const at = new Date().toISOString(), field = createHash("sha256").update(`${ctx.root}\nvibration\n${a.b.body.id}\n${at}`).digest("hex").slice(0, 32);
        keepField(field, JSON.stringify(r.field));
        keepAnswer(a, { schemaVersion: VIBRATION_SCHEMA_VERSION, body: a.b.body.id, at, by, madeFrom, passes: r.passes, shapes: r.shapes, wholeBody: r.wholeBody, material: m, field, programs: "Gmsh and CalculiX", notes: [...r.notes, ...(m.printed ? [FREQUENCY_PRINTED] : [])] } satisfies VibrationResult);
      });
      return view(a);
    },
  };
}
