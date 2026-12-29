/**
 * What the sensors of a cell sense and where that comes from (`sources.*`, Q0071): `views/simulation/sources/sources.json`
 * with its curves beside it, who may change it, and what a run needs of it: every source turned into a `Signal`, plain data,
 * before the run starts, also what parts of the circuit warm it (quick-heat.ts). A simulation's result is read by an add-on (host-addon.ts `resultAt`): Zhinü never names it.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  type Actor, type CodeMethods, defaultSignal, heatersOf, heatSignal, partsOf, isQuantity, type Project, SENSED, type Quantity, type QuantityKind, quantityText, type QuickNetlist, readCurve, type SensorPart, sensorsOf, type SensorView, type Signal, type SenseSource, SOURCES_DIR, SOURCES_FILE, SOURCES_SCHEMA_VERSION, type SourcesFile, type SourcesView,
} from "@zhinu/core";
import { inTurn } from "@zhinu/kb-host";
import { z } from "zod";
import type { ResultAt, ResultPlaces } from "../host-addon.ts";
import { simViewDir } from "../sim/view.ts";
import { notLinked, readPlain, writeFileWhole } from "./programs.ts";

const num = z.number().finite(), id = z.string().min(1).max(200);
const Curve = z.string().regex(/^[A-Za-z0-9_][\w.-]{0,80}\.(csv|txt)$/);
const SourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), value: num }),
  z.object({ kind: z.literal("slider"), start: num, from: num, to: num }),
  z.object({ kind: z.literal("curve"), file: Curve, then: z.enum(["hold", "repeat"]) }),
  z.object({ kind: z.literal("result"), of: z.literal("heat"), cell: id, body: id.optional(), at: z.tuple([num, num, num]), time: z.object({ from: z.array(z.object({ heat: id, part: id, path: z.string().max(4000), ref: z.string().max(80) })).max(50) }).optional() }),
]);
const Kind = z.enum(Object.keys(SENSED) as [QuantityKind, ...QuantityKind[]]);
const File = z.object({
  schemaVersion: z.literal(SOURCES_SCHEMA_VERSION),
  quantities: z.array(z.object({ id, title: z.string().max(200), kind: Kind, source: SourceSchema, by: z.custom<Actor>((x) => typeof x === "object" && x !== null), at: z.string().max(40) })).max(200),
  uses: z.array(z.object({ part: id, path: z.string().max(4000).optional(), ref: z.string().max(80), kind: Kind, quantity: id })).max(500),
});
/** A heat that is no source: the part going from its start to what cools it (Niulang's REST). */
const REST = "rest";
/** Said when no add-on here has results. */
const NO_RESULTS = "Niulang's Heat is off in this knowledge base: turn it on in Features";
const MAX = 256 * 1024, CURVE_MAX = 4 * 1024 * 1024;

export interface SourcesHostEnv {
  project(): Project;
  /** The open cell's schematic folder; `make` creates it. */
  dir(): string | undefined;
  make(): string;
  /** Reads a simulation's result at a point; none: no add-on here has one. */
  resultAt(): ResultAt | undefined;
  /** Which results there are. */
  resultPlaces(): ResultPlaces | undefined;
  /** The quick circuit of the open schematic, whatever program runs on it; none without a board. */
  circuit(): QuickNetlist | undefined;
  changed(): void;
}
type M = "sources.get" | "sources.results" | "sources.set";
type Handlers = { [K in M]: (p: CodeMethods[K]["params"], client: { actor: Actor }) => Promise<CodeMethods[K]["result"]> };

const NONE: SourcesFile = { schemaVersion: SOURCES_SCHEMA_VERSION, quantities: [], uses: [] };

export function sourcesHost(env: SourcesHostEnv) {
  const folder = (dir: string) => join(simViewDir(dir), SOURCES_DIR);
  const text = (file: string, max: number): string | undefined => {
    const d = env.dir();
    if (!d) return undefined;
    const sim = simViewDir(d);
    return readPlain(dirname(dirname(sim)), [basename(dirname(sim)), basename(sim), SOURCES_DIR], file, max);
  };
  function read(): SourcesFile {
    const raw = text(SOURCES_FILE, MAX);
    if (raw === undefined) return NONE;
    let v: { schemaVersion?: unknown };
    try { v = JSON.parse(raw) as typeof v; } catch { throw new Error(`${SOURCES_FILE} can't be read: it isn't valid JSON`); }
    // Version 1 had no `time` in a result: it is one of version 2 as it is.
    if (v?.schemaVersion === 1) v = { ...v, schemaVersion: SOURCES_SCHEMA_VERSION };
    if (v?.schemaVersion !== SOURCES_SCHEMA_VERSION) throw new Error(`${SOURCES_FILE} is of a version this Qixi doesn't know (${String(v?.schemaVersion)})`);
    const f = File.safeParse(v);
    if (!f.success) throw new Error(`${SOURCES_FILE} can't be read: ${f.error.issues[0]?.path.join(".")}: ${f.error.issues[0]?.message}`);
    return { ...f.data, uses: f.data.uses.flatMap((u) => withPath(u)) } as SourcesFile;
  }
  /** A use from the format's first days says no sheet: the symbol's own where it has one, and never a guess between several. */
  function withPath<U extends { part: string; path?: string | undefined; ref: string }>(u: U): (U & { path: string })[] {
    if (u.path !== undefined) return [{ ...u, path: u.path }];
    const at = sensorsOf(env.project()).filter((s) => s.part === u.part);
    if (at.length > 1) throw new Error(`${SOURCES_FILE} doesn't say which of ${at.map((s) => s.ref).join(" and ")} the source of ${u.ref} is for, since their sheet is used several times. Move views/simulation/sources/${SOURCES_FILE} out of the cell's folder and choose the sources again`);
    return at.map((s) => ({ ...u, path: s.path }));
  }

  /** The one place where a kind of source becomes a value over time. A new kind is a new case here. */
  async function signal(q: Quantity): Promise<Signal> {
    const s = q.source, base = { id: q.id, title: q.title };
    if (s.kind === "fixed") return { ...base, t: [0], y: [s.value], from: `fixed at ${quantityText(q.kind, s.value)}` };
    if (s.kind === "slider") return { ...base, t: [0], y: [s.start], slider: { from: s.from, to: s.to }, from: "a slider" };
    if (s.kind === "curve") {
      const csv = text(s.file, CURVE_MAX);
      if (csv === undefined) throw new Error(`its curve ${s.file} isn't there any more`);
      try {
        return { ...base, ...readCurve(csv, q.kind), ...(s.then === "repeat" ? { repeat: true as const } : {}), from: `the curve ${s.file}${s.then === "repeat" ? ", over and over" : ""}` };
      } catch (e) {
        throw new Error(`its curve ${s.file} can't be read: ${(e as Error).message}`);
      }
    }
    const at = env.resultAt();
    if (!at) throw new Error(`it comes from a heat simulation, and ${NO_RESULTS}`);
    if (q.kind !== "temperature") throw new Error("a heat simulation gives a temperature");
    const r = await at(s);
    if (!s.time) return { ...base, t: r.t, y: r.y, from: r.words };
    if (!r.time) throw new Error("that simulation doesn't say how it warms up");
    const by = new Map<string, string>(), words: string[] = [], parts = partsOf(env.project());
    for (const x of s.time.from) {
      const h = r.time.heats.find((y) => y.id === x.heat && y.id !== REST), ref = parts.find((y) => y.part === x.part && y.path === x.path)?.ref;
      if (!h) throw new Error(`the heat that ${x.ref} was said to make there isn't in that simulation any more (${r.time.heats.filter((y) => y.id !== REST).map((y) => `${y.id} ${y.words}`).join(", ") || "it has none"}): choose again`);
      if (!ref) throw new Error(`${x.ref}, which was said to heat it, isn't in the schematic any more: choose again`);
      if (by.has(x.heat)) throw new Error(`the heat ${h.words} is said to come from ${by.get(x.heat)} and ${ref}: choose one`);
      knownHeat(ref);
      by.set(x.heat, ref);
      words.push(`${ref} gives off its heat ${h.words}`);
    }
    const given = r.time.heats.filter((h) => h.id !== REST && !by.has(h.id)).map((h) => `${Number(h.watts.toPrecision(3))} W ${h.words}`);
    return { ...base, ...heatSignal(r.time.start, r.time.heats, by), from: `${r.words}: ${[...words, ...(given.length ? [`${given.join(", ")} all the time, as given there`] : [])].join("; ") || "nothing heats it"}` };
  }
  /** Refused in words: a part whose heat the quick circuit doesn't know. */
  function knownHeat(ref: string): void {
    const net = env.circuit();
    if (net && !heatersOf(net).includes(ref)) throw new Error(`what ${ref} gives off as heat isn't known in the live run: only resistors, LEDs, diodes and pots are`);
  }

  /** What a sensor's quantity comes from; none: a slider of its own. */
  const given = (f: SourcesFile, s: SensorPart, kind: QuantityKind): Quantity | undefined => {
    const u = f.uses.find((x) => x.part === s.part && x.path === s.path && x.kind === kind);
    return u && f.quantities.find((q) => q.id === u.quantity);
  };
  /** The signal of `q` for a sensor of `kind`: 300 mm are never read as 300 °C. */
  const signalOf = async (q: Quantity, kind: QuantityKind): Promise<Signal> => {
    if (q.kind !== kind) throw new Error(`${q.title} is a ${q.kind}, not a ${kind}`);
    return signal(q);
  };

  async function view(): Promise<SourcesView> {
    const f = read(), d = env.dir(), sensors: SensorView[] = [];
    for (const s of sensorsOf(env.project())) {
      const senses: SensorView["senses"] = [];
      for (const x of s.senses) {
        const q = given(f, s, x.kind);
        const base = { ...x, unit: SENSED[x.kind].unit };
        if (!q) { senses.push({ ...base, text: defaultSignal(s.ref, x).from }); continue; }
        try {
          senses.push({ ...base, quantity: q.id, text: `${q.title}: ${(await signalOf(q, x.kind)).from}` });
        } catch (e) {
          senses.push({ ...base, quantity: q.id, text: q.title, wrong: (e as Error).message });
        }
      }
      sensors.push({ ref: s.ref, part: s.part, model: s.model, senses });
    }
    const here = d && existsSync(folder(d)) ? readdirSync(folder(d)).filter((n) => Curve.safeParse(n).success).sort() : [];
    return { sensors, quantities: f.quantities, files: here };
  }

  function check(kind: QuantityKind, s: SenseSource): SenseSource {
    const ok = SourceSchema.safeParse(s);
    if (!ok.success) throw new Error(`That isn't a source: ${ok.error.issues[0]?.path.join(".")}: ${ok.error.issues[0]?.message}. One is {kind: "fixed", value}, {kind: "slider", start, from, to}, {kind: "curve", file, then: "hold" or "repeat"} or {kind: "result", of: "heat", cell, at: [x, y, z]}`);
    if (s.kind === "slider" && !(s.from < s.to && s.start >= s.from && s.start <= s.to)) throw new Error("A slider goes up from `from` to `to`, and `start` is between them");
    const least = s.kind === "fixed" ? s.value : s.kind === "slider" ? s.from : undefined;
    const most = s.kind === "fixed" ? s.value : s.kind === "slider" ? s.to : undefined;
    if (least !== undefined && (least < (kind === "temperature" ? -273.15 : 0) || (kind === "humidity" && most! > 100))) throw new Error(kind === "temperature" ? "Nothing is colder than -273.15 °C" : kind === "humidity" ? "Relative humidity is from 0 to 100 %" : "A distance is 0 mm or more");
    return ok.data as SenseSource;
  }
  const sensor = (ref: string): SensorPart => {
    const all = sensorsOf(env.project()), s = all.find((x) => x.ref === ref);
    if (!s) throw new Error(`${ref.slice(0, 80)} isn't a sensor that can be simulated in the open schematic (it has: ${all.map((x) => `${x.ref} ${x.model}`).join(", ") || "none"})`);
    return s;
  };

  const handlers: Handlers = {
    "sources.get": () => view(),
    "sources.results": async () => {
      const places = env.resultPlaces();
      if (!places) return { places: [], why: NO_RESULTS };
      const net = env.circuit(), known = net ? heatersOf(net) : [];
      return { places: await places(), heaters: partsOf(env.project()).filter((x) => known.includes(x.ref)) };
    },
    // One after another: each reads the file, and writes it after what it waits for.
    "sources.set": (p, { actor }) => inTurn("sources", async () => {
      const s = sensor(p.ref);
      if (p.quantity !== undefined && !isQuantity(p.quantity)) throw new Error(`There is no quantity "${String(p.quantity).slice(0, 40)}"`);
      const kind = p.quantity ?? (s.senses.length === 1 ? s.senses[0]!.kind : undefined);
      if (!kind || !s.senses.some((x) => x.kind === kind)) throw new Error(`Say which quantity: ${p.ref} senses ${s.senses.map((x) => x.kind).join(" and ")}`);
      if (p.source === undefined && p.same === undefined) throw new Error("Give a source, or the sensor (`same`) that senses the same");
      const f = read(), where = (x: { part: string; path: string }) => `${x.path} ${x.part}`, parts = new Set(sensorsOf(env.project()).map(where));
      const quantities = [...f.quantities], mine = (u: SourcesFile["uses"][number]) => where(u) === where(s) && u.kind === kind;
      const had = given(f, s, kind), was = had?.kind === kind ? had.id : undefined, dir = env.dir() ?? env.make();
      let now: string | undefined;
      let csv: { file: string; text: string } | undefined;
      if (p.same !== undefined) {
        const other = sensor(p.same);
        const q = given(f, other, kind);
        now = q?.kind === kind ? q.id : undefined;
        if (!now) throw new Error(`${p.same} has no ${kind} source yet: give it one first`);
      } else if (p.source) {
        const source = check(kind, p.source);
        if (p.csv !== undefined) {
          if (source.kind !== "curve") throw new Error("`csv` goes with a curve");
          if (Buffer.byteLength(p.csv) > CURVE_MAX) throw new Error(`A curve is at most ${CURVE_MAX / 1024 / 1024} MB`);
          const other = f.quantities.find((q) => q.id !== was && q.source.kind === "curve" && q.source.file === source.file);
          if (other && text(source.file, CURVE_MAX) !== p.csv) throw new Error(`${source.file} is the curve of ${other.title} already: give this one another name`);
          readCurve(p.csv, kind); // its reasons, before anything is written
          csv = { file: source.file, text: p.csv };
        }
        now = was ?? newId(kind, quantities);
        const q: Quantity = { id: now, title: p.title?.trim().slice(0, 200) || quantities.find((x) => x.id === now)?.title || `${SENSED[kind].title} at ${s.ref}`, kind, source, by: actor, at: new Date().toISOString() };
        if (!csv) await signal(q); // one that can't be used isn't kept
        const i = quantities.findIndex((x) => x.id === now);
        if (i < 0) quantities.push(q);
        else quantities[i] = q;
      }
      // Those of sensors that are gone go with the next change, and quantities nobody senses.
      const uses = [...f.uses.filter((u) => !mine(u) && parts.has(where(u))), ...(now ? [{ part: s.part, path: s.path, ref: s.ref, kind, quantity: now }] : [])];
      const next: SourcesFile = { schemaVersion: SOURCES_SCHEMA_VERSION, quantities: quantities.filter((q) => uses.some((u) => u.quantity === q.id)), uses };
      const at = folder(dir), file = join(at, SOURCES_FILE);
      notLinked(dirname(dirname(at)), dirname(at), at, file);
      if (csv) {
        notLinked(join(at, csv.file));
        writeFileWhole(join(at, csv.file), csv.text);
      }
      if (uses.length) writeFileWhole(file, `${JSON.stringify(next, null, 2)}\n`);
      else rmSync(file, { force: true });
      env.changed();
      return view();
    }),
  };

  /** For a run of `net`: what its sensors sense, as signals. Refused in words when a source can't be used. */
  async function forRun(net: QuickNetlist): Promise<QuickNetlist> {
    const here = sensorsOf(env.project()).filter((s) => net.parts.some((p) => p.kind === "device" && p.ref === s.ref));
    if (!here.length) return net;
    const f = read(), signals: NonNullable<QuickNetlist["signals"]> = {}, made = new Map<string, Signal>();
    for (const s of here) for (const x of s.senses) {
      const q = given(f, s, x.kind);
      if (!q) continue;
      try {
        made.set(q.id, made.get(q.id) ?? (await signalOf(q, x.kind)));
      } catch (e) {
        throw new Error(`The ${x.kind} at ${s.ref} has no value: ${(e as Error).message}. Give it another source, then play`);
      }
      (signals[s.ref] ??= {})[x.kind] = made.get(q.id)!;
    }
    const warmed = Object.entries(signals).flatMap(([ref, s]) => (s.temperature?.heat ? [`${ref} is warmed by ${[...new Set(s.temperature.heat.map((h) => h.ref))].join(" and ")} (${s.temperature.from}). Taken: all the electrical power of a part becomes heat, and all of that goes in where the simulation puts it. What the joint between them, the sensor's own body and radiation change isn't counted, and the air, or what else cools it, stays at its temperature all the time.`] : []));
    return Object.keys(signals).length ? { ...net, signals, ...(warmed.length ? { notes: [...net.notes, ...warmed] } : {}) } : net;
  }
  return { handlers, forRun };
}

const newId = (kind: string, all: Quantity[]): string => {
  for (let i = 1; ; i++) if (!all.some((q) => q.id === `${kind}-${i}`)) return `${kind}-${i}`;
};
