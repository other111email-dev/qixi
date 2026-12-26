/**
 * `heat.*` over a knowledge base (Niulang 0261): the steady temperatures of a body, and how it gets there (batch 49 item 5). The mesh size is the strength
 * simulation's (`strength.set`); the rest is set here. Runs, Stop (`strength.stop`), the cache and "one at a time" are
 * strength.ts's.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tslotBody } from "./tslot.ts";
import { AIR_RANGES, celsiusWords, gb, type HeatCurves, NETWORK_OFF, networkAt, networkOf, REST, HEAT_PRINTED, HEAT_PRINTED_TIME, HEAT_SCHEMA_VERSION, type HeatField, heatId, heatLines, type HeatMaterial, heatMaterialOf, type HeatResult, HeatSetup, type HeatView, type Methods, parseHeat, sig } from "@niulang/core";
import { jobFor, keepField, readField, readyToRun, startRun, stepKey, type StrengthContext, type StudyAt, studyBase } from "./strength.ts";
import { findPrograms, missingWords, Stopped } from "./strength-programs.ts";
import { firstSize, roomFor, RUN_MS } from "./strength-solve.ts";
import type { HeatPart } from "./strength-worker.ts";
import { curveNear, hottestOf } from "./heat-at.ts";
import { temperatures } from "./heat-solve.ts";

type HeatMethod = "heat.get" | "heat.time" | "heat.field" | "heat.set" | "heat.run";
type H = { [M in HeatMethod]: (p: Methods[M]["params"]) => Promise<Methods[M]["result"]> };

export function heatHandlers(ctx: StrengthContext): H {
  const { bodyOf, setupOf: strengthOf, facesNow, refsFor, keepAnswer } = studyBase(ctx, "heat");

  function setupOf(a: StudyAt): HeatSetup {
    const id = heatId(a.b.body.id), abs = join(ctx.root, a.file);
    const raw = existsSync(abs) ? (JSON.parse(readFileSync(abs, "utf8")) as Record<string, unknown>)[id] : undefined;
    return raw ? parseHeat(raw) : HeatSetup.parse({ id, kind: "heat", schemaVersion: HEAT_SCHEMA_VERSION, body: a.b.body.id, about: [{ subject: `body:${a.b.body.id}` }] });
  }
  /** Everything a run is made from: each entry with its faces as they are now. */
  async function read(a: StudyAt) {
    const s = setupOf(a), now = await facesNow(a), size = strengthOf(a).size;
    const on = <T extends { refs?: string[] | undefined }>(e: T) => ({ e, ...(e.refs ? now.find(e.refs) : { faces: undefined, names: "", lost: undefined }) });
    return { s, size, step: now.step, bytes: now.bytes, sources: s.sources.map(on), fixed: s.fixed.map(on), air: s.air.map(on), m: heatMaterialOf(a.d.params.get(a.it.value.id)?.value ?? {}, s.conductivity, s.capacity) };
  }
  type All = Awaited<ReturnType<typeof read>>;
  const madeOf = (x: All) => JSON.stringify({ sources: x.sources.map(({ e, faces }) => [e.watts, faces ?? null]), fixed: x.fixed.map(({ e, faces }) => [e.celsius, faces]), air: x.air.map(({ e, faces }) => [e.h, e.celsius, faces ?? null]), size: x.size ?? null, conductivity: x.m.conductivity ?? null,
    // Only when it is asked for, so an answer without it is still the answer.
    ...(x.s.time ? { time: [startOf(x) ?? null, x.m.capacity ?? null, x.m.density ?? null] } : {}) });
  /** °C it all starts at: the one given, or what everything that cools it has. */
  const startOf = (x: Pick<All, "s">): number | undefined => {
    const sinks = [...x.s.fixed, ...x.s.air].map((y) => y.celsius);
    return x.s.time?.start ?? (new Set(sinks).size === 1 ? sinks[0] : undefined);
  };

  const wordsOf = (x: All): HeatView["words"] => {
    const out: HeatView["words"] = {};
    const lost = (l: { lost?: string | undefined }) => (l.lost ? { lost: l.lost } : {});
    for (const y of x.sources) out[y.e.id] = { text: `${y.e.refs ? y.names : "all through the body"}: ${sig(y.e.watts)} W of heat`, ...lost(y) };
    for (const y of x.fixed) out[y.e.id] = { text: `${y.names}: kept at ${sig(y.e.celsius, 4)} °C`, ...lost(y) };
    for (const y of x.air) out[y.e.id] = { text: `${y.e.refs ? y.names : "every other face"}: air at ${sig(y.e.celsius, 4)} °C, ${sig(y.e.h)} W/(m²·K)${y.e.from ? ` (${y.e.from})` : ""}`, ...lost(y) };
    return out;
  };

  function blockedBy(a: StudyAt, x: All): string[] {
    const out: string[] = [];
    if (tslotBody(a.d, a.b.body.id)) out.push("it is made of T-slot bars, whose webs and corners are drawn simplified, so the answer would be for a bar that isn't the real one");
    if (!x.step) out.push("the part has no shape built yet");
    for (const y of [...x.sources, ...x.fixed, ...x.air]) if (y.lost) out.push(y.lost);
    const sinks = [...x.fixed, ...x.air];
    if (!sinks.length) out.push(x.sources.length ? "nothing takes the heat away, so it would get hotter for ever: keep a face at a temperature, or cool one by air" : "nothing is set: give heat in watts to a face or the body, and a face that is kept at a temperature or cooled by air");
    else if (!x.sources.length && new Set(sinks.map((y) => y.e.celsius)).size < 2) out.push("nothing heats it: give heat in watts to a face or the body, or a second temperature");
    if (x.air.filter((y) => !y.e.refs).length > 1) out.push("every other face is cooled twice: remove one of them");
    const kept = new Set(x.fixed.flatMap((y) => y.faces ?? [])), seen = new Set<number>();
    for (const y of sinks) for (const f of y.faces ?? []) { if (seen.has(f)) { out.push(`${y.names} is given a temperature or air twice: remove one of them`); break; } seen.add(f); }
    for (const y of x.sources) if (y.faces?.some((f) => kept.has(f))) out.push(`${y.names} is kept at a temperature, so heat put there goes straight out again: heat another face`);
    if (x.m.conductivity === undefined) out.push(x.m.words ? `how well ${x.m.words} conducts heat isn't known here: give its thermal conductivity from its data sheet` : "no material is set: set the part's material, or give its thermal conductivity");
    if (x.s.time) {
      if (x.m.capacity === undefined) out.push(`what it takes to warm ${x.m.words ?? "the part"} isn't known here, so how fast it warms up can't be worked out: give its specific heat from its data sheet, or leave the time out`);
      if (x.m.density === undefined) out.push("how fast it warms up needs the part's density: set its material");
      if (sinks.length && startOf(x) === undefined) out.push("it is cooled by things of different temperatures, so say the temperature the part starts at");
    }
    return out;
  }
  function resultOf(a: StudyAt): HeatResult | undefined {
    try {
      const r = JSON.parse(readFileSync(join(ctx.root, a.derived), "utf8")) as HeatResult;
      // A version 1 answer is a version 2 one without the time.
      return (r.schemaVersion === 1 || r.schemaVersion === HEAT_SCHEMA_VERSION) && r.body === a.b.body.id ? r : undefined;
    } catch {
      return undefined;
    }
  }
  const materialWords = (m: HeatMaterial) => `${m.words ?? (m.conductivity !== undefined ? "given value" : "none set")}${m.conductivity !== undefined ? `, conducts ${sig(m.conductivity)} W/(m·K) (${m.source})` : ""}`;
  const warmsWords = (m: HeatMaterial) => `specific heat ${m.capacity !== undefined ? `${sig(m.capacity, 4)} J/(kg·K) (${m.capacitySource})` : "not known"}, density ${m.density !== undefined ? `${sig(m.density, 4)} g/cm³ (${m.densitySource})` : "not known"}`;

  async function view(a: StudyAt): Promise<HeatView> {
    const x = await read(a), { s, m } = x, words = wordsOf(x), blocked = blockedBy(a, x), missing = missingWords(await findPrograms()), result = resultOf(a);
    let stale: string | undefined;
    if (result) {
      const why = [...(x.bytes && stepKey(x.bytes) === result.madeFrom.step ? [] : ["the part has changed"]), ...(madeOf(x) === result.madeFrom.setup ? [] : ["what heats or cools it, its material or the mesh size has changed"])];
      if (why.length) stale = why.join(", and ");
    }
    const job = jobFor(ctx.root, "heat", a.b.body.id);
    let autoSize: number | undefined;
    if (x.step) try {
      autoSize = result && !stale && x.size === undefined ? result.passes[0]!.size : firstSize(x.step.meshes);
    } catch { /* a body without a volume: said when it runs */ }
    const room = roomFor();
    const most = { ...(process.platform === "linux" && !room.short ? { memory: room.memory } : {}), minutes: RUN_MS / 60_000, ...(room.short ? { short: room.short } : {}) };
    const text = [
      `Heat in ${a.it.value.title} (${a.b.body.title}), once it has settled:`,
      ...Object.entries(words).map(([id, w]) => `  ${id}: ${w.text}${w.lost ? ` ✗ ${w.lost}` : ""}`),
      `  material: ${materialWords(m)}`,
      ...(s.time ? [`  how it warms up: from ${startOf(x) !== undefined ? celsiusWords(startOf(x)!) : "a temperature that isn't given"}, everything on from the start; ${warmsWords(m)}`] : []),
      `  mesh size: ${x.size !== undefined ? `${sig(x.size)} mm` : `automatic${autoSize !== undefined ? ` (${sig(autoSize)} mm)` : ""}`}`,
      ...(s.air.length ? [] : [`  Cooling by air: ${AIR_RANGES}`]),
      ...(missing ? [missing] : []),
      ...(most.short && !missing ? [`Can't run now: ${most.short}.`] : !result && !missing ? [`A run takes at most ${most.memory ? `${gb(most.memory)} of memory and ` : ""}${most.minutes} min.`] : []),
      ...(blocked.length ? [`Can't run yet: ${blocked.join("; ")}.`] : []),
      ...(job ? [job.state === "running" || job.state === "stopping" ? `Running (${job.seconds} s): ${job.text}.` : job.state === "stopped" ? "The last run was stopped." : `The last run gave no answer: ${job.error}.`] : []),
      ...(result ? heatLines(result, stale) : job ? [] : ["Not run yet."]),
    ].join("\n");
    return { item: a.it.value.id, body: a.b.body.id, bodyTitle: a.b.body.title, setup: s, words, material: m, blocked, most, text, ...(x.size !== undefined ? { size: x.size } : {}), ...(autoSize !== undefined ? { autoSize } : {}), ...(missing ? { missing } : {}), ...(result ? { result } : {}), ...(stale ? { stale } : {}), ...(job ? { job } : {}) };
  }

  return {
    async "heat.get"({ item, body }) {
      return view(await bodyOf(item, body));
    },

    async "heat.field"({ item, body }) {
      const r = resultOf(await bodyOf(item, body));
      const field = r && readField<HeatField>(r.field);
      return field ? { field } : { why: r ? "the colours of the last run aren't kept any more: run it again" : "it hasn't been run yet" };
    },

    async "heat.time"({ item, body, at }) {
      const a = await bodyOf(item, body), v = await view(a), r = v.result;
      if (!r) throw new Error(`the heat simulation of ${v.bodyTitle} hasn't been run yet`);
      if (v.stale) throw new Error(`the heat simulation of ${v.bodyTitle} is out of date (${v.stale}): run it again`);
      if (!r.time && v.setup.time) throw new Error(`how ${v.bodyTitle} warms up couldn't be worked out; its result says why`);
      if (!r.time) throw new Error(`the heat simulation of ${v.bodyTitle} is only of the settled end: ask for how it warms up too, and run it again`);
      const c = readField<HeatCurves>(r.time.curves);
      if (!c) throw new Error(`how ${v.bodyTitle} warms up isn't on this computer any more: run its heat simulation again`);
      const p = curveNear(c, (at as [number, number, number] | undefined) ?? hottestOf(c).at);
      const drives = p.drives.map((d) => {
        const n = networkOf(c.times, d.curve);
        if (n.off > NETWORK_OFF) throw new Error(`the curve there can't be followed closely enough (an estimated ${(100 * n.off).toFixed(1)} % off, and the mesh's own error on top): try another place on the part`);
        return { id: d.id, words: d.id === REST ? "without any heat, towards what cools it" : r.flows.find((f) => f.id === d.id)?.words ?? d.id, watts: d.watts, ...n, curve: d.curve };
      });
      return { on: p.on, off: p.off, start: c.start, settled: c.start + drives.reduce((s, d) => s + d.watts * d.curve.at(-1)!, 0), drives, times: c.times };
    },

    async "heat.set"(p) {
      const a = await bodyOf(p.item, p.body), s = structuredClone(setupOf(a)), refs = refsFor(a, p.by);
      const all = () => [...s.sources, ...s.fixed, ...s.air];
      const free = (w: string) => { for (let i = 1; ; i++) if (!all().some((x) => x.id === `${w}-${i}`)) return `${w}-${i}`; };
      const none = (id: string) => new Error(`no entry "${id}" (${all().map((x) => x.id).join(", ") || "none"})`);
      const given = (x: { faces?: number[]; refs?: string[] }) => !!(x.faces?.length || x.refs?.length);
      for (const id of p.remove ?? []) {
        if (!all().some((x) => x.id === id)) throw none(id);
        s.sources = s.sources.filter((x) => x.id !== id);
        s.fixed = s.fixed.filter((x) => x.id !== id);
        s.air = s.air.filter((x) => x.id !== id);
      }
      if (p.source) s.sources.push({ id: free("heat"), ...(given(p.source) ? { refs: await refs(p.source) } : {}), watts: p.source.watts });
      if (p.temperature) s.fixed.push({ id: free("temperature"), refs: await refs(p.temperature), celsius: p.temperature.celsius });
      if (p.air) s.air.push({ id: free("air"), ...(given(p.air) ? { refs: await refs(p.air) } : {}), h: p.air.h, celsius: p.air.celsius, ...(p.air.from?.trim() ? { from: p.air.from.trim() } : {}) });
      if (p.change) {
        const { id, watts, celsius, h, from } = p.change, x = all().find((y) => y.id === id);
        if (!x) throw none(id);
        const no = Object.entries({ watts, celsius, h, from }).filter(([k, y]) => y !== undefined && !(k in x) && !(k === "from" && "h" in x)).map(([k]) => k);
        if (no.length) throw new Error(`${id} has no ${no.join(" or ")}: nothing was changed`);
        if ("watts" in x && watts !== undefined) x.watts = watts;
        if ("celsius" in x && celsius !== undefined) x.celsius = celsius;
        if ("h" in x && h !== undefined) { x.h = h; delete x.from; } // where the old number was from says nothing about the new one
        if ("h" in x && from?.trim()) x.from = from.trim();
      }
      if (p.conductivity !== undefined) { if (p.conductivity === null) delete s.conductivity; else s.conductivity = { value: p.conductivity.value, ...(p.conductivity.from?.trim() ? { from: p.conductivity.from.trim() } : {}) }; }
      if (p.capacity !== undefined) { if (p.capacity === null) delete s.capacity; else s.capacity = { value: p.capacity.value, ...(p.capacity.from?.trim() ? { from: p.capacity.from.trim() } : {}) }; }
      if (p.time !== undefined) { if (p.time === null) delete s.time; else s.time = { ...(p.time.start !== undefined ? { start: p.time.start } : {}) }; }
      const node = HeatSetup.parse({ ...s, provenance: undefined });
      ctx.ensureCollection(a.file);
      await ctx.write(a.file, JSON.parse(JSON.stringify(node)) as Record<string, unknown>, p.by);
      return view(await bodyOf(a.it.value.id, a.b.body.id));
    },

    async "heat.run"({ item, body, by }) {
      const a = await bodyOf(item, body), x = await read(a);
      const blocked = blockedBy(a, x);
      if (blocked.length) throw new Error(`Can't run yet: ${blocked.join("; ")}`);
      const programs = await readyToRun();
      startRun(ctx.root, { study: "heat", item: a.it.value.id, body: a.b.body.id, by }, async ({ dir, stop, say }) => {
        const sinks = [...x.fixed, ...x.air].map((y) => y.e.celsius);
        const heat: HeatPart = {
          conductivity: x.m.conductivity!, zero: Math.min(...sinks), sources: x.sources.map((y) => ({ watts: y.e.watts, ...(y.faces ? { faces: y.faces } : {}) })),
          ...(x.s.time ? { time: { capacity: x.m.capacity!, density: x.m.density!, start: startOf(x)! } } : {}),
          fixed: x.fixed.map((y) => ({ faces: y.faces!, celsius: y.e.celsius })), air: x.air.map((y) => ({ h: y.e.h, celsius: y.e.celsius, ...(y.faces ? { faces: y.faces } : {}) })),
        };
        const r = await temperatures({ step: x.bytes!, part: { meshes: x.step!.meshes, holds: [], loads: [], youngs: 0, poisson: 0, heat }, ...(x.size ? { size: x.size } : {}), dir, programs, stop, onText: say });
        const madeFrom = { step: stepKey(x.bytes!), setup: madeOf(x) }, kept = r.stopped ? resultOf(a) : undefined;
        if (kept && kept.madeFrom.step === madeFrom.step && kept.madeFrom.setup === madeFrom.setup && kept.passes.length >= r.passes.length) throw new Stopped();
        const at = new Date().toISOString(), field = createHash("sha256").update(`${ctx.root}\nheat\n${a.b.body.id}\n${at}`).digest("hex").slice(0, 32);
        keepField(field, JSON.stringify(r.field));
        let time: HeatResult["time"];
        if (r.curves) {
          const curves: HeatCurves = { ...r.curves, drives: r.curves.drives.map((d) => (d.id === REST ? d : { ...d, id: x.sources[Number(d.id)]!.e.id })) };
          const name = createHash("sha256").update(`${field}\ntime`).digest("hex").slice(0, 32), hot = hottestOf(curves), net = networkOf(curves.times, hot.y.map((y) => y - curves.start));
          // From the network, not from CalculiX's own steps, which come some percent late (heat-network.ts).
          const at = (share: number) => {
            let lo = 0, hi = curves.times.at(-1)!;
            for (let n = 0; n < 50; n++) { const t = (lo + hi) / 2; if (networkAt(net, t) < share * (hot.y.at(-1)! - curves.start)) lo = t; else hi = t; }
            return hi;
          };
          const settled = hot.y.at(-1)! - curves.start, sure = net.off <= NETWORK_OFF && settled > 0;
          keepField(name, JSON.stringify(curves));
          time = { start: curves.start, until: curves.times.at(-1)!, steps: curves.times.length, ...(sure ? { half: at(0.5), ninety: at(0.9) } : {}), curves: name };
        }
        const names = [...x.sources.map((y) => ({ id: y.e.id, words: y.e.refs ? `at ${y.names}` : "all through the body" })), ...x.fixed.map((y) => ({ id: y.e.id, words: `through ${y.names}` })), ...x.air.map((y) => ({ id: y.e.id, words: `to the air at ${y.e.refs ? y.names : "every other face"}` }))];
        keepAnswer(a, {
          schemaVersion: HEAT_SCHEMA_VERSION, body: a.b.body.id, at, by, madeFrom, passes: r.passes, flows: names.map((n, i) => ({ ...n, watts: r.flows[i]! })), watts: x.sources.reduce((s, y) => s + y.e.watts, 0),
          ...(new Set(sinks).size === 1 ? { sink: sinks[0]! } : {}), material: x.m, field, ...(time ? { time } : {}), programs: "Gmsh and CalculiX", notes: [...r.notes, ...(x.m.printed ? [HEAT_PRINTED, ...(time ? [HEAT_PRINTED_TIME] : [])] : [])],
        } satisfies HeatResult);
      });
      return view(a);
    },
  };
}
