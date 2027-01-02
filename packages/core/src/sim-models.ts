/**
 * Agent-written simulation models (D0122): a model for one part number, kept
 * as knowledge in the knowledge base (`common/sim-models/<slug>/`), with the
 * datasheet checks that say whether it behaves like the real part.
 *
 * - The model ladder: SPICE subcircuit from primitives → behavioural
 *   (B-sources, XSPICE) → Verilog-A compiled to OSDI with OpenVAF, only when
 *   the simpler forms can't do it. Every form is used through a subcircuit
 *   named `name` with `ports`, so a design and a check bench instantiate it
 *   the same way (`X… <ports> <name>`); a Verilog-A model gets a wrapper
 *   subcircuit around its N instance (`osdiWrapper`).
 * - Checks: datasheet points as data (dropout vs load, GBW, Iq, Vf vs If,
 *   crystal frequency and ESR…). Each check is a small bench, one analysis and
 *   a measurement; the host runs ngspice and `evaluateChecks` compares.
 * - A model becomes a part's default only after its checks passed for this
 *   exact model text and checks (`modelHash`); it stays unverified until a
 *   human verifies it (D0016).
 *
 * Portable (D0019): no files here; the host reads and writes them.
 */
import { z } from "zod";
import { fnv1a64 } from "./debug-sim.ts";
import type { RawPlot } from "./sim-raw.ts";
import { siNumber } from "./sim-standins.ts";
import { commandComment, endsControl, spiceLogicalLines, startsControl, xspiceRisk } from "./xspice.ts";

/**
 * 2 (batch 32 g8, Qixi Q0020): a model is an **entry of a cell's model view**, `<cell>/views/models/<entry>/entry.json`
 * with its file beside it, several per cell. New optional metadata: `entry`, `cell`, `level`, `language`, `source`,
 * `corners`, `sims`, `formerIds`, the KiCad `kicad` form (`fields`) and `link` (another cell's entry, never a copy).
 * Version 1 sidecars (`common/sim-models/<slug>/`) still read for one version.
 */
export const SIM_MODEL_SCHEMA_VERSION = 2;
/** D0122's model library before kbSchemaVersion 9 (Qixi Q0020 moved it into the cells); still read for one version. */
export const SIM_MODELS_DIR = "common/sim-models";
/** Node kind of a model's sidecar. */
export const SIM_MODEL_KIND = "sim-model";

export const SimModelForm = z.enum(["subckt", "behavioural", "verilog-a"]);
export type SimModelForm = z.infer<typeof SimModelForm>;

/**
 * Model entry metadata (Qixi Q0020; the handoff's list, later.md S). `level`: how much it models (a schematic is
 * `structural`). `language`: what it is written in. `source.kind`: where it came from.
 */
export const ModelLevel = z.enum(["functional", "electrical", "signal-integrity", "structural"]);
export type ModelLevel = z.infer<typeof ModelLevel>;
export const ModelLanguage = z.enum(["spice", "verilog-a", "xspice", "kicad"]);
export type ModelLanguage = z.infer<typeof ModelLanguage>;
export const ModelOriginKind = z.enum(["vendor", "community", "datasheet", "fitted", "agent", "measured", "library"]);
export type ModelOriginKind = z.infer<typeof ModelOriginKind>;
export const ModelOrigin = z.looseObject({
  kind: ModelOriginKind,
  /** The datasheet (or vendor file) and its revision, a URL. */
  datasheet: z.string().optional(),
  revision: z.string().optional(),
  url: z.string().optional(),
  note: z.string().optional(),
});
export type ModelOrigin = z.infer<typeof ModelOrigin>;
/** Another cell's entry this one uses (Q0007: a link, never a copy): the cell's id and the entry's id. */
export const ModelLink = z.object({ cell: z.string().min(1), entry: z.string().min(1) });
export type ModelLink = z.infer<typeof ModelLink>;
/** An entry's id inside its cell: a folder name. */
export const MODEL_ENTRY_ID = /^[a-z0-9][a-z0-9._-]{0,47}$/;
/** The structural entry every cell with a schematic has (listed, never written). */
export const SCHEMATIC_ENTRY = "schematic";

const Num = z.union([z.number(), z.string()]);

export const SimCheckPoint = z.object({
  /** Where on the sweep (load current, frequency, time…); none for a single value (op, max, min). */
  x: Num.optional(),
  /** The datasheet value. */
  expect: z.number(),
  /** Allowed error: relative (0.05 = 5 %) and/or absolute; the larger wins. Default 5 %. */
  rel: z.number().nonnegative().optional(),
  abs: z.number().nonnegative().optional(),
  /**
   * A datasheet limit instead of a typical value: "max" passes when the model
   * is at or below `expect` (plus `abs`), "min" at or above (minus `abs`).
   * Without it, `expect` is a typical value and `rel`/`abs` the tolerance.
   */
  bound: z.enum(["max", "min"]).optional(),
  /** "datasheet" when read from it, else FITTED (a guess, a typical value from elsewhere). */
  from: z.enum(["datasheet", "FITTED"]).default("datasheet"),
  /** Where in the datasheet: "Table 6.5, VDO at 100 mA", "Fig. 12". */
  where: z.string().optional(),
});
export type SimCheckPoint = z.infer<typeof SimCheckPoint>;

export const SimMeasure = z.object({
  /**
   * at: the vector at each point's x (or its only/last value).
   * max / min: the vector's largest / smallest value. x_at_max / x_at_min:
   * where it is largest / smallest (e.g. a crystal's series resonance).
   * x_at_level: where it first crosses `level` (e.g. GBW: db(v(out)) = 0).
   */
  kind: z.enum(["at", "max", "min", "x_at_max", "x_at_min", "x_at_level"]),
  /** An ngspice vector expression: "v(out)", "db(v(out))", "1/mag(i(vt))", "-i(vin)". */
  vector: z.string().min(1),
  level: z.number().optional(),
});
export type SimMeasure = z.infer<typeof SimMeasure>;

export const SimCheck = z.object({
  id: z.string().regex(/^[\w.-]{1,40}$/),
  /** What is checked, in words: "dropout voltage", "series resonance", "Vf". */
  quantity: z.string().min(1),
  unit: z.string().optional(),
  /**
   * The test bench: SPICE lines around the model, which is used as
   * `XDUT <nodes> {model}` ({model} becomes the model's name). Sources,
   * loads, ground (node 0). No .control, .include or shell.
   */
  bench: z.string().min(1),
  /** One ngspice analysis: "op", "dc I1 1m 100m 1m", "ac lin 2001 15.99Meg 16.01Meg", "tran 1n 10u". */
  analysis: z.string().min(1),
  measure: SimMeasure,
  points: z.array(SimCheckPoint).min(1),
});
export type SimCheck = z.infer<typeof SimCheck>;

export const SimModelNumber = z.object({
  name: z.string(),
  value: z.string(),
  unit: z.string().optional(),
  from: z.enum(["datasheet", "FITTED"]),
  where: z.string().optional(),
});

export const SimPointResult = z.object({
  x: z.number().optional(),
  expect: z.number(),
  got: z.number().nullable(),
  error: z.number().nullable(),
  relError: z.number().nullable(),
  allowed: z.number(),
  bound: z.enum(["max", "min"]).optional(),
  pass: z.boolean(),
  from: z.enum(["datasheet", "FITTED"]),
  where: z.string().optional(),
});
export type SimPointResult = z.infer<typeof SimPointResult>;

export const SimCheckResult = z.object({
  id: z.string(),
  quantity: z.string(),
  unit: z.string().optional(),
  pass: z.boolean(),
  points: z.array(SimPointResult),
  /** Why it couldn't be measured (ngspice error, vector missing…). */
  error: z.string().optional(),
});
export type SimCheckResult = z.infer<typeof SimCheckResult>;

export const SimValidation = z.object({
  at: z.string(),
  by: z.string(),
  simulator: z.string(),
  /** modelHashOf(text, checks) the checks ran on: a changed model or check needs a new run. */
  modelHash: z.string(),
  pass: z.boolean(),
  checks: z.array(SimCheckResult),
  log: z.string().optional(),
});
export type SimValidation = z.infer<typeof SimValidation>;

/** A human's verification of the model (D0016), for this model text and checks only. */
export const SimModelReview = z.object({
  level: z.enum(["acknowledged", "verified", "disputed"]),
  by: z.string(),
  date: z.string(),
  modelHash: z.string(),
  note: z.string().optional(),
});

/** The sidecar node next to the model file (`<slug>.lib.json` / `<slug>.va.json`). Other fields (KB links, aliases) are kept. */
export const SimModelDoc = z.looseObject({
  id: z.string(),
  kind: z.literal(SIM_MODEL_KIND),
  title: z.string(),
  simModelSchemaVersion: z.union([z.literal(1), z.literal(SIM_MODEL_SCHEMA_VERSION)]),
  /** v2 (Q0020): the entry's id in its cell (its folder under views/models/), and the cell's id. */
  entry: z.string().optional(),
  cell: z.string().optional(),
  level: ModelLevel.optional(),
  language: ModelLanguage.optional(),
  source: ModelOrigin.optional(),
  /** Corners it supports ("typ", "min", "max"); none said: typical only. */
  corners: z.array(z.string()).optional(),
  /** Simulators it runs in ("ngspice", "ngspice-ps", "ltspice", "pspice"). */
  sims: z.array(z.string()).optional(),
  /** KiCad's Sim.* fields (form `kicad`), written on a placed part; its .subckt, if any, is the file beside. */
  fields: z.record(z.string(), z.string()).optional(),
  /** Another cell's entry this one uses (a link, never a copy). */
  link: ModelLink.optional(),
  /** Ids it had before (`sim-model:<slug>` before kbSchemaVersion 9): found by those too. */
  formerIds: z.array(z.string()).optional(),
  /** The part number it models, and other names it goes by (values, library symbol names). */
  part: z.object({ mpn: z.string().min(1), manufacturer: z.string().optional(), aliases: z.array(z.string()).default([]) }),
  form: z.union([SimModelForm, z.literal("kicad")]),
  /** The model file, beside this sidecar. */
  file: z.string(),
  /** Subcircuit name (subckt, behavioural) or Verilog-A module name. */
  name: z.string(),
  /** Port order of the subcircuit / module (a `kicad` entry without Sim.Pins may have none). */
  ports: z.array(z.string()),
  /** Symbol pin (number or name) → port, when names don't match. */
  pins: z.record(z.string(), z.string()).default({}),
  /** Verilog-A: the module's parameters to set on its .model line ("vf=0.6"). */
  vaParams: z.string().optional(),
  /** Optional since v2 (a KiCad or vendor entry may have none). */
  datasheet: z.object({ source: z.string().min(1), revision: z.string().optional(), pages: z.string().optional() }).optional(),
  /** How it was made, in words. */
  method: z.string(),
  /** Verilog-A only: why a subcircuit or behavioural model wasn't enough. */
  whyThisForm: z.string().optional(),
  numbers: z.array(SimModelNumber).default([]),
  checks: z.array(SimCheck).default([]),
  validation: SimValidation.optional(),
  /** The part's default model: only after its checks passed (see isUsable). */
  default: z.boolean().default(false),
  review: SimModelReview.optional(),
  /** What the model leaves out. */
  limits: z.string().optional(),
  /** Stamped by the writer (KB engine, D0111): who wrote it; verification is in `review`. */
  provenance: z.record(z.string(), z.unknown()).optional(),
});
export type SimModelDoc = z.infer<typeof SimModelDoc>;

/** What a writer (agent or person) submits: `sim.model.write`. */
export const SimModelWrite = z.object({
  /** Q0020: the cell it goes into (id or folder); default: the cell its part number belongs to (a new one in the own library when none). */
  cell: z.string().optional(),
  /** The entry's id in that cell; default: the cell's entry from the same source (agent, fitted…), else a new one. */
  entry: z.string().optional(),
  level: ModelLevel.optional(),
  source: ModelOrigin.optional(),
  corners: z.array(z.string()).optional(),
  sims: z.array(z.string()).optional(),
  part: z.object({ mpn: z.string().min(1), manufacturer: z.string().optional(), aliases: z.array(z.string()).default([]) }),
  form: SimModelForm,
  /** The model: a .subckt (subckt, behavioural) or a Verilog-A module (verilog-a). */
  text: z.string().min(1),
  name: z.string().regex(/^[A-Za-z_][\w.$-]{0,60}$/),
  ports: z.array(z.string().regex(/^[\w.+-]{1,30}$/)).min(1),
  pins: z.record(z.string(), z.string()).default({}),
  vaParams: z.string().optional(),
  datasheet: z.object({ source: z.string().min(1), revision: z.string().optional(), pages: z.string().optional() }),
  method: z.string().min(1),
  whyThisForm: z.string().optional(),
  numbers: z.array(SimModelNumber).default([]),
  checks: z.array(SimCheck).default([]),
  limits: z.string().optional(),
  title: z.string().optional(),
});
export type SimModelWrite = z.input<typeof SimModelWrite>;

/** A model as the host found it: sidecar, model text, where. */
export interface SimModelEntry {
  doc: SimModelDoc;
  text: string;
  /** Sidecar path relative to the workspace. */
  path: string;
  /** Model file path relative to the workspace ("" for a `kicad` entry without a .subckt). */
  file: string;
  /** The cell's folder (relative) for an entry of a cell's model view (Q0020); none for the old common/sim-models/. */
  cellDir?: string;
  /** A link entry: the linked entry's sidecar path (its model is this entry's). */
  linked?: string;
}

/** Folder-safe slug for a part number. */
export const modelSlug = (mpn: string) => mpn.trim().replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(0, 80) || "part";

export const modelHashOf = (text: string, checks: SimCheck[], extra = "") => fnv1a64(`${text}\n--checks--\n${JSON.stringify(checks)}\n${extra}`);
export const docHash = (e: Pick<SimModelEntry, "doc" | "text">) => modelHashOf(e.text, e.doc.checks, `${e.doc.form}|${e.doc.name}|${e.doc.ports.join(",")}|${e.doc.vaParams ?? ""}`);

/** The checks passed for exactly this model and checks. */
export const checksPass = (e: Pick<SimModelEntry, "doc" | "text">) => !!e.doc.validation?.pass && e.doc.validation.modelHash === docHash(e);
/** Used for parts in designs: the default, and its checks pass. */
export const isUsable = (e: Pick<SimModelEntry, "doc" | "text">) => e.doc.default && checksPass(e);
/** Verification level now: the human review counts only for this model text and checks. */
export function reviewLevel(e: Pick<SimModelEntry, "doc" | "text">): "unverified" | "acknowledged" | "verified" | "disputed" {
  const r = e.doc.review;
  return r && r.modelHash === docHash(e) ? r.level : "unverified";
}

/** Status in words, for lists. */
export function modelStatus(e: Pick<SimModelEntry, "doc" | "text">): string {
  const v = e.doc.validation;
  const checks = !e.doc.checks.length ? "no checks" : !v ? "not validated" : v.modelHash !== docHash(e) ? "changed since validated" : v.pass ? "checks pass" : "checks FAIL";
  return `${checks}${isUsable(e) ? ", default" : ""}, ${reviewLevel(e)}`;
}

// ---------- Safety: models and benches are text from an agent ----------

/** Why this SPICE text can't be used in a model or bench (undefined: fine). */
export function unsafeSpice(text: string): string | undefined {
  // Both ways: ngspice drops every carriage return (inpcom.c, readline), so "*\r#shell" is "*#shell" to it.
  for (const raw of [...text.split(/\r\n|\r|\n/), ...text.replace(/\r/g, "").split("\n")]) {
    const why = commandComment(raw); // before comments are dropped: these run
    if (why) return why;
  }
  // Logical lines (D0510 review): ngspice joins `+` continuations and strips comments before it reads a line.
  for (const { text: l } of spiceLogicalLines(text)) {
    if (startsControl(l) || endsControl(l)) return "no .control blocks (the harness runs the analysis)";
    if (/^\.inc/i.test(l)) return "no .include: a model must be self-contained";
    if (/^\.lib\S*\s+\S+\s+\S+/i.test(l) || /^\.lib\S*\s+["'/~.]/i.test(l)) return "no .lib file references: a model must be self-contained";
    if (/^(shell|pre_\w+|osdi|codemodel|source|\.exec)\b/i.test(l)) return `"${l.split(/\s+/)[0]}" isn't allowed`;
  }
  // XSPICE (D0510): only ngspice's built-in code models, never d_cosim or d_process, files by plain name only.
  return xspiceRisk(text);
}

const ANALYSIS = /^(op|dc\s+\w+(\s+[-+\w.]+){3}(\s+\w+(\s+[-+\w.]+){3})?|ac\s+(dec|oct|lin)(\s+[-+\w.]+){3}|tran(\s+[-+\w.]+){2,4})$/i;
export function unsafeAnalysis(a: string): string | undefined {
  if (/[\r\n]/.test(a)) return "an analysis is one line (a second line would be a command of its own)";
  return ANALYSIS.test(a.trim()) ? undefined : `analysis "${a}" isn't one of: op, dc <src> <start> <stop> <step>, ac dec|oct|lin <n> <f1> <f2>, tran <step> <stop>`;
}
export function unsafeVector(v: string): string | undefined {
  if (/[\r\n]/.test(v)) return "a vector is one line (a second line would be a command of its own)";
  return /^[\w\s().,+\-*/#:^]+$/.test(v) && !/;/.test(v) ? undefined : `vector "${v}" may only use names, numbers, ( ) , + - * / ^ # :`;
}

/**
 * Why this Verilog-A text can't be compiled (undefined: fine). OpenVAF reads
 * the files a module includes and the data files of $table_model, and would
 * show their lines in its errors, so agent text may include only the standard
 * headers OpenVAF brings, and no file or system task (D0122, D0132).
 */
export function unsafeVerilogA(text: string): string | undefined {
  if (/\$(f\w+|system|table_model|readmem\w*|dumpfile)\b/.test(text)) return "no file or system calls in Verilog-A ($fopen, $fwrite, $fdisplay, $table_model, $system …)";
  for (const m of text.matchAll(/`include\s+("[^"]*"|<[^>]*>|\S+)/g)) {
    if (!/^"(disciplines|constants)\.(vams|h)"$/.test(m[1]!)) return `\`include ${m[1]} isn't allowed: only "disciplines.vams" and "constants.vams" (a model must be self-contained)`;
  }
  return undefined;
}

/** What makes a model unsafe to run (text from an agent): these block writing it. */
export function unsafeModel(doc: Pick<SimModelDoc, "form" | "checks">, text: string): string[] {
  const out: string[] = [];
  const bad = doc.form === "verilog-a" ? unsafeVerilogA(text) : unsafeSpice(text);
  if (bad) out.push(`model: ${bad}`);
  for (const c of doc.checks) {
    const b = unsafeSpice(c.bench) ?? unsafeAnalysis(c.analysis) ?? unsafeVector(c.measure.vector);
    if (b) out.push(`check ${c.id}: ${b}`);
  }
  return out;
}

/** Problems with a model and its checks before anything runs (unsafe ones first). */
export function lintModel(doc: Pick<SimModelDoc, "form" | "name" | "ports" | "checks" | "whyThisForm" | "numbers">, text: string): string[] {
  const out = unsafeModel(doc, text);
  if (doc.form === "verilog-a") {
    if (!new RegExp(`\\bmodule\\s+${escapeRe(doc.name)}\\b`).test(text)) out.push(`model: no Verilog-A module "${doc.name}" in the text`);
    if (!doc.whyThisForm?.trim()) out.push("Verilog-A is the last rung of the ladder: say in whyThisForm why a subcircuit or behavioural model isn't enough");
  } else {
    const m = text.match(new RegExp(`^\\s*\\.subckt\\s+${escapeRe(doc.name)}\\s+([^\\n]*)`, "im"));
    if (!m) out.push(`model: no .subckt ${doc.name} in the text`);
    else {
      const ports = m[1]!.split(/\s+/).filter((t) => t && !t.includes("=") && !/^params:$/i.test(t));
      if (ports.join(" ").toLowerCase() !== doc.ports.join(" ").toLowerCase()) out.push(`model: .subckt ${doc.name} has ports "${ports.join(" ")}", but ports says "${doc.ports.join(" ")}"`);
    }
  }
  const ids = new Set<string>();
  for (const c of doc.checks) {
    if (ids.has(c.id)) out.push(`check ${c.id}: id used twice`);
    ids.add(c.id);
    if (!/\{model\}/.test(c.bench) && !new RegExp(`\\b${escapeRe(doc.name)}\\b`).test(c.bench)) out.push(`check ${c.id}: the bench doesn't use the model (write XDUT <nodes> {model})`);
    if (c.measure.kind === "x_at_level" && c.measure.level === undefined) out.push(`check ${c.id}: x_at_level needs a level`);
    // An operating point has one value: several points (a typical value and its limits) all read it. A sweep's points need their x (D0136).
    if (c.measure.kind === "at" && !/^op$/i.test(c.analysis.trim()) && c.points.length > 1 && c.points.some((p) => p.x === undefined)) out.push(`check ${c.id}: several points need an x each`);
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The subcircuit text a design or bench uses: the model itself, or a wrapper around a Verilog-A module's N instance. */
export function modelDeckText(e: Pick<SimModelEntry, "doc" | "text">): string {
  if (e.doc.form !== "verilog-a") return e.text.trim();
  return osdiWrapper(e.doc.name, e.doc.ports, e.doc.vaParams);
}

/** `.model` + `.subckt` around a compiled Verilog-A module (ngspice: N instances, `.model <name> <module>`). */
export function osdiWrapper(module: string, ports: string[], params?: string): string {
  return [
    `.subckt ${module} ${ports.join(" ")}`,
    `* Zhinü: Verilog-A module ${module} (compiled to OSDI with OpenVAF, loaded with pre_osdi)`,
    `.model ${module}_va ${module}${params ? ` ${params}` : ""}`,
    `N1 ${ports.join(" ")} ${module}_va`,
    ".ends",
  ].join("\n");
}

/**
 * OpenVAF's error output in a few lines a person can act on (D0132):
 * "line 4: 'q' was not found in the current scope (V(p, q) / r)". OpenVAF
 * prints codespan-style reports (`error: …`, ` --> file:line:col`, the source
 * line, a caret line); the temporary path it compiled is replaced by `file`.
 * FITTED to OpenVAF 23.5.0's output. Falls back to the first lines as they are.
 */
export function openvafMessages(output: string, file = "model.va", max = 8): string[] {
  // eslint-disable-next-line no-control-regex
  const lines = output.replace(/\u001b\[[0-9;]*m/g, "").split("\n").map((l) => l.slice(0, 1000));
  const out: string[] = [];
  for (let i = 0; i < lines.length && out.length < max; i++) {
    const m = lines[i]!.match(/^(error|warning)(?:\[\w+\])?:\s*(.+)$/);
    if (!m) continue;
    if (/^could not compile\b/.test(m[2]!)) continue;
    const at = lines[i + 1]?.match(/-->\s*.*?:(\d+):(\d+)\s*$/);
    let src: string | undefined;
    for (let j = i + 2; j < Math.min(lines.length, i + 6); j++) {
      const s = lines[j]!.match(/^\s*(\d+)\s*\|\s?(.*)$/);
      if (s) {
        src = s[2]!.trim();
        break;
      }
    }
    const kind = m[1] === "warning" ? "warning: " : "";
    out.push(`${at ? `${file} line ${at[1]}: ` : ""}${kind}${m[2]!.trim()}${src ? ` (${src.length > 60 ? `${src.slice(0, 57)}…` : src})` : ""}`);
  }
  if (out.length) return out;
  return output.trim().split("\n").map((l) => l.trim()).filter(Boolean).slice(0, max);
}

/** A check's deck: the model, the bench (with {model} filled in), .end. */
export function checkDeck(e: Pick<SimModelEntry, "doc" | "text">, c: SimCheck): string {
  return [`.title Zhinü model check: ${e.doc.part.mpn} ${c.id}`, modelDeckText(e), c.bench.replace(/\{model\}/g, e.doc.name).trim(), ".end", ""].join("\n");
}

/** ngspice control commands for one check: the analysis, then the measured vector as zm. */
export const checkCommands = (c: SimCheck) => [c.analysis.trim(), `let zm = ${c.measure.vector}`];

/** Compare a check's results (the raw plot ngspice wrote after checkCommands) with its points. */
export function evaluateCheck(c: SimCheck, plot: RawPlot | undefined, problem?: string): SimCheckResult {
  const fail = (error: string): SimCheckResult => ({
    id: c.id, quantity: c.quantity, ...(c.unit ? { unit: c.unit } : {}), pass: false, error,
    points: c.points.map((p) => ({ ...(p.x !== undefined ? { x: num(p.x) } : {}), expect: p.expect, got: null, error: null, relError: null, allowed: allowed(p), ...(p.bound ? { bound: p.bound } : {}), pass: false, from: p.from, ...(p.where ? { where: p.where } : {}) })),
  });
  if (!plot) return fail(problem || "ngspice gave no result");
  // ngspice writes a current-typed `let` vector as i(zm), a voltage-typed one as v(zm) in some versions.
  const vec = plot.vectors.find((v) => v.name === "zm" || v.name === "i(zm)" || v.name === "v(zm)");
  if (!vec) return fail(`ngspice didn't compute ${c.measure.vector}${problem ? `: ${problem}` : ""}`);
  const y = vec.real.map((re, i) => {
    const im = vec.imag?.[i] ?? 0;
    return im === 0 ? re : Math.hypot(re, im);
  });
  const xs = plot.vectors[0] && plot.vectors[0] !== vec ? plot.vectors[0].real : y.map((_, i) => i);
  const points = c.points.map((p): SimPointResult => {
    const x = p.x !== undefined ? num(p.x) : undefined;
    return judge(p, x, measureAt(c.measure, xs, y, x));
  });
  return { id: c.id, quantity: c.quantity, ...(c.unit ? { unit: c.unit } : {}), pass: points.every((p) => p.pass), points };
}

/** A point's result from what was measured (undefined: nothing, which never passes). */
function judge(p: SimCheckPoint, x: number | undefined, got: number | undefined): SimPointResult {
  const tol = allowed(p), err = got === undefined ? null : got - p.expect;
  const pass = err !== null && (p.bound === "max" ? err <= tol : p.bound === "min" ? err >= -tol : Math.abs(err) <= tol);
  return {
    ...(x !== undefined ? { x } : {}), expect: p.expect, got: got ?? null, error: err, relError: err === null || p.expect === 0 ? null : err / Math.abs(p.expect),
    allowed: tol, ...(p.bound ? { bound: p.bound } : {}), pass, from: p.from, ...(p.where ? { where: p.where } : {}),
  };
}

/** The fields of a point's result that an older file may lack. */
const RESULT_FIELDS = ["got", "error", "relError", "allowed", "from", "pass"] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A model's sidecar as read from a file, its recorded results judged again: a point passes only if the file says so and
 * the value that was measured is within the check's own tolerance, so never without a measured value. In an older form
 * (shared parts published before 2027-01-02) points lack some fields: those are worked out here. Older results that
 * aren't for these checks are left out, so the model counts as not validated. The file isn't changed.
 */
export function readModelDoc(raw: unknown): SimModelDoc {
  const v = isRecord(raw) ? raw["validation"] : undefined, was = isRecord(v) && Array.isArray(v["checks"]) ? (v["checks"] as unknown[]) : undefined;
  const pointsOf = (c: unknown) => (isRecord(c) && Array.isArray(c["points"]) ? (c["points"] as unknown[]) : []);
  const older = (q: unknown) => isRecord(q) && RESULT_FIELDS.some((k) => q[k] === undefined);
  if (!was) return SimModelDoc.parse(raw);
  const { validation: _, ...rest } = raw as Record<string, unknown>, doc = SimModelDoc.parse(rest);
  // Whole results of other checks stay as they are: their hash says they are for an older version.
  const other = () => (was.some((c) => pointsOf(c).some(older)) ? doc : SimModelDoc.parse(raw));
  const checks: unknown[] = [];
  for (const [i, c] of was.entries()) {
    const check = doc.checks[i], points = pointsOf(c);
    if (!isRecord(c) || !check || was.length !== doc.checks.length || c["id"] !== check.id || points.length !== check.points.length) return other();
    const now: unknown[] = [];
    for (const [j, q] of points.entries()) {
      const p = check.points[j]!;
      if (!isRecord(q) || q["expect"] !== p.expect) return other();
      const r = judge(p, p.x !== undefined ? num(p.x) : undefined, typeof q["got"] === "number" ? q["got"] : undefined);
      now.push({ ...(older(q) ? r : q), pass: r.pass && q["pass"] !== false });
    }
    checks.push({ ...c, points: now, pass: c["pass"] === true && now.every((q) => (q as SimPointResult).pass === true) });
  }
  const validation = SimValidation.safeParse({ ...(v as object), checks, pass: (v as Record<string, unknown>)["pass"] === true && checks.every((c) => (c as SimCheckResult).pass) });
  return validation.success ? { ...doc, validation: validation.data } : other();
}

const num = (v: number | string) => (typeof v === "number" ? v : siNumber(v) ?? NaN);
const allowed = (p: SimCheckPoint) => {
  // A limit has no default tolerance: at or inside the datasheet's number passes.
  const rel = p.rel ?? (p.abs === undefined && !p.bound ? 0.05 : 0);
  return Math.max(rel * Math.abs(p.expect), p.abs ?? 0);
};

function measureAt(m: SimMeasure, xs: number[], y: number[], x: number | undefined): number | undefined {
  if (!y.length) return undefined;
  const argOf = (better: (a: number, b: number) => boolean) => y.reduce((bi, v, i) => (better(v, y[bi]!) ? i : bi), 0);
  switch (m.kind) {
    case "at":
      return x === undefined ? y[y.length - 1] : interp(xs, y, x);
    case "max":
      return Math.max(...y);
    case "min":
      return Math.min(...y);
    case "x_at_max":
      return peakX(xs, y, argOf((a, b) => a > b));
    case "x_at_min":
      return peakX(xs, y, argOf((a, b) => a < b));
    case "x_at_level": {
      const L = m.level!;
      for (let i = 1; i < y.length; i++) {
        const a = y[i - 1]! - L, b = y[i]! - L;
        if (a === 0) return xs[i - 1];
        if (a * b < 0) return xs[i - 1]! + ((xs[i]! - xs[i - 1]!) * a) / (a - b);
      }
      return undefined;
    }
  }
}

/** Linear interpolation of y at x over an x that rises or falls. */
function interp(xs: number[], y: number[], x: number): number | undefined {
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1]!, b = xs[i]!;
    if ((x >= a && x <= b) || (x <= a && x >= b)) return a === b ? y[i] : y[i - 1]! + ((y[i]! - y[i - 1]!) * (x - a)) / (b - a);
  }
  if (xs.length === 1) return y[0];
  return undefined;
}

/** A peak's x, refined with a parabola through its neighbours (a sweep's grid is coarser than a crystal's peak). */
function peakX(xs: number[], y: number[], i: number): number {
  if (i <= 0 || i >= y.length - 1) return xs[i]!;
  const [x0, x1, x2] = [xs[i - 1]!, xs[i]!, xs[i + 1]!];
  const [y0, y1, y2] = [y[i - 1]!, y[i]!, y[i + 1]!];
  const d = (x0 - x1) * (x0 - x2) * (x1 - x2);
  if (!d) return x1;
  const A = (x2 * (y1 - y0) + x1 * (y0 - y2) + x0 * (y2 - y1)) / d;
  const B = (x2 * x2 * (y0 - y1) + x1 * x1 * (y2 - y0) + x0 * x0 * (y1 - y2)) / d;
  if (!A) return x1;
  const xv = -B / (2 * A);
  return xv >= x0 && xv <= x2 ? xv : x1;
}

/** One-line summary of a validation. */
export function validationSummary(v: SimValidation): string {
  const pts = v.checks.flatMap((c) => c.points);
  return `${v.pass ? "PASS" : "FAIL"}: ${v.checks.filter((c) => c.pass).length}/${v.checks.length} checks, ${pts.filter((p) => p.pass).length}/${pts.length} points`;
}

// ---------- Which model a part uses ----------

/** The names a placed part goes by, for matching a model's part number: MPN-like fields, the value, the library symbol. */
export function partNames(libId: string, value: string, fields: Record<string, string>): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(fields)) if (/^(mpn|mfr.?part|manufacturer.?part.?(number|no)?|part.?(number|no)|pn)$/i.test(k.replace(/[ _#.]/g, "")) && v.trim()) out.push(v.trim());
  if (value.trim()) out.push(value.trim(), ...value.trim().split(/\s+/));
  const sym = libId.split(":").pop();
  if (sym) out.push(sym);
  return [...new Set(out)];
}

const norm = (s: string) => s.toUpperCase().replace(/[\s_-]+/g, "");

/** Every model entry for a part (by part number or alias), usable or not: a config's rule picks among them (Qixi Q0021, g9). */
export function entriesForPart<E extends Pick<SimModelEntry, "doc" | "text">>(models: E[], libId: string, value: string, fields: Record<string, string>): E[] {
  const names = partNames(libId, value, fields).map(norm);
  return models.filter((m) => [m.doc.part.mpn, ...m.doc.part.aliases].some((a) => names.includes(norm(a))));
}

/** The usable model for a part (the default whose checks pass), by part number or alias. */
export function modelForPart<E extends Pick<SimModelEntry, "doc" | "text">>(models: E[], libId: string, value: string, fields: Record<string, string>): E | undefined {
  const names = partNames(libId, value, fields).map(norm);
  return models.find((m) => isUsable(m) && [m.doc.part.mpn, ...m.doc.part.aliases].some((a) => names.includes(norm(a))));
}

/**
 * How a model port found its symbol pin (g2): through the model's map (a
 * sidecar's `pins` or KiCad's Sim.Pins), by name, by name within a unit, or
 * only by position. A port with no pin floats (KiCad ItemPins: NC-<ref>-n).
 */
export type PinMatchHow = "map" | "name" | "unit" | "position";
export interface PinMatch {
  pin?: string;
  how?: PinMatchHow;
  /** The map named a symbol pin the symbol doesn't have. */
  mapNamed?: string;
}

/**
 * Symbol pin → port for a model: its `pins` map, else by pin name, else by
 * position. Multi-unit symbols (two triodes and a heater, a dual op-amp)
 * repeat pin names per unit, so a port "a2" or "a_2" or "2a" also matches
 * the pin named "A" of unit 2, and no pin is used twice (D0124). With a map,
 * a port the map leaves out gets no pin (it floats, and g2's check says so).
 */
export function modelPinMatch(doc: Pick<SimModelDoc, "ports" | "pins">, symPins: { number: string; name: string; unit?: number }[]): PinMatch[] {
  const explicit = Object.entries(doc.pins);
  const used = new Set<string>();
  const take = (n: string | undefined, how: PinMatchHow): PinMatch => {
    if (n === undefined) return {};
    used.add(n);
    return { pin: n, how };
  };
  return doc.ports.map((port, i) => {
    const e = explicit.find(([, p]) => p.toLowerCase() === port.toLowerCase())?.[0];
    if (e !== undefined) {
      const m = take(symPins.find((s) => s.number === e || s.name.toLowerCase() === e.toLowerCase())?.number, "map");
      return m.pin === undefined ? { mapNamed: e } : m;
    }
    if (explicit.length) return {};
    const lc = port.toLowerCase();
    const byName = symPins.find((s) => !used.has(s.number) && s.name.toLowerCase() === lc);
    if (byName) return take(byName.number, "name");
    const ma = lc.match(/^([a-z+-]+?)_?(\d+)$/);
    const mb = lc.match(/^(\d+)_?([a-z+-]+)$/);
    const [name, unit] = ma ? [ma[1]!, Number(ma[2])] : mb ? [mb[2]!, Number(mb[1])] : [undefined, NaN];
    if (name) {
      const byUnit = symPins.find((s) => !used.has(s.number) && s.unit === unit && s.name.toLowerCase() === name);
      if (byUnit) return take(byUnit.number, "unit");
    }
    const pos = symPins[i];
    return pos && !used.has(pos.number) ? take(pos.number, "position") : {};
  });
}

/** Symbol pin → port for a model (modelPinMatch's pins). */
export function modelPinMap(doc: Pick<SimModelDoc, "ports" | "pins">, symPins: { number: string; name: string; unit?: number }[]): (string | undefined)[] {
  return modelPinMatch(doc, symPins).map((m) => m.pin);
}
