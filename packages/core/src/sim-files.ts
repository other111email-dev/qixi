/**
 * Simulation files (D0124): the circuit and each simulation's test setup as
 * plain ngspice text, beside the design.
 *
 * Inside a design's file map (`Project.sims`) they are keyed as D0124 named
 * them, `sims/<name>.cir` and `sims/<name>/runs/<time>/`; on disk they live in
 * the cell's simulation view, `views/simulation/` (Qixi Q0016, kbSchemaVersion
 * 8; `designFilePlace` in @zhinu/kb maps the keys). sim-setup.ts has the view's
 * folder shape (setup.json, test files, runs with their points); the generated
 * circuit is `views/schematic/derived/circuit.cir` (`SIM_CIRCUIT_INCLUDE`),
 * regenerated on change and read-only.
 *
 *   sims/<name>.cir     one simulation: includes the circuit, plus sources,
 *                       analyses, .options, .param, .step, .meas, .temp,
 *                       .lib, .control …
 *   a run's folder      deck.cir (exactly what ran), out.raw (ngspice ASCII
 *                       raw file), log.txt (ngspice's log incl. .meas),
 *                       run.json (RunRecord below)
 *
 * Sim files are part of the design (Project.sims, changed only by commands,
 * D0004); circuit.cir and run folders are files the server writes.
 *
 * The Simulate form is a thin view of a sim file: `simForm` finds the lines it
 * understands (the first analysis, .temp, .step) and `setFormLines` rewrites
 * only those; every other line stays as written.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import { fnv1a64 } from "./debug-sim.ts";
import { SimAnalysis, type SimAnalysisInput, SimStep } from "./sim.ts";
import { SIM_CIRCUIT_INCLUDE, SPICE_NAME_RE, spiceValueOk, testNameOk } from "./sim-setup.ts";
import { commandComment, DIGITAL_FILE, endsControl, eprvcdCommand, spiceLogicalLines, startsControl, vcdSafeNode, xspiceRisk } from "./xspice.ts";
export type { SimFile } from "./sim.ts";

export const CIRCUIT_FILE = "circuit.cir";
export const SIMS_DIR = "sims";
/** Who wrote each sim file and what the person approved (D0124), beside the files. */
export const SIM_META_FILE = "sims/sims.json";
/** Runs of decks that aren't saved as a sim file (agent's quick checks). */
export const SCRATCH_SIM = "scratch";

/** A sim file name: letters, digits, "-", "_", "."; not "sims" (the meta file) or "scratch". */
export const simNameOk = (n: string) => testNameOk(n); // Q0016: nor the simulation view's own names (runs, setup, history…)
export const simFilePath = (name: string) => `${SIMS_DIR}/${name}.cir`;
export const runsDir = (sim: string) => `${SIMS_DIR}/${sim}/runs`;

/** A run folder name from a time: "2026-11-20_03-45-33" (UTC; no ":" so it works on every file system). */
export const runFolderName = (iso: string) => iso.slice(0, 19).replace("T", "_").replace(/[^\w-]/g, "-");



export const simTextHash = (text: string) => fnv1a64(text.replace(/\r/g, ""));

// ---------- The form's lines ----------

const ANALYSIS = /^\.(op|tran|ac|dc|noise|tf|sens|pz|disto)\b/i;
const FORM_ANALYSIS = /^\.(op|tran|ac|dc)\b/i;

export interface SimForm {
  /** The first line (SPICE: always the title). */
  title: string;
  analysis?: SimAnalysis;
  analysisLine?: number;
  temp?: string;
  tempLine?: number;
  step?: SimStep & { param?: boolean };
  stepLine?: number;
  includesCircuit: boolean;
  hasControl: boolean;
  /** Every line the form doesn't show (0-based line numbers), for "other lines in this sim". */
  other: { line: number; text: string }[];
}

/** `.tran 1u 10m` → the analysis (designator names stay as written). */
export function analysisFromLine(line: string): SimAnalysis | undefined {
  const t = line.trim().split(/\s+/);
  const k = t[0]!.toLowerCase();
  const r = (a: SimAnalysisInput) => {
    const p = SimAnalysis.safeParse(a);
    return p.success ? p.data : undefined;
  };
  if (k === ".op") return r({ kind: "op" });
  if (k === ".tran" && t[2]) return r({ kind: "tran", step: t[1]!, stop: t[2], ...(t[3] && !/^uic$/i.test(t[3]) ? { start: t[3] } : {}) });
  if (k === ".ac" && t[4] && /^(dec|oct|lin)$/i.test(t[1]!)) return r({ kind: "ac", sweep: t[1]!.toLowerCase() as "dec", points: Number(t[2]) || 20, start: t[3]!, stop: t[4] });
  if (k === ".dc" && t[4]) return r({ kind: "dc", source: t[1]!, start: t[2]!, stop: t[3]!, step: t[4] });
  return undefined;
}

/** The analysis as a dot line. */
export function analysisLine(a: SimAnalysis): string {
  switch (a.kind) {
    case "op":
      return ".op";
    case "tran":
      return `.tran ${a.step ?? defaultTranStep(a.stop)} ${a.stop}${a.start ? ` ${a.start}` : ""}`;
    case "ac":
      return `.ac ${a.sweep} ${a.points} ${a.start} ${a.stop}`;
    case "dc":
      return `.dc ${a.source} ${a.start} ${a.stop} ${a.step}`;
  }
}

const SI: Record<string, number> = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, meg: 1e6, g: 1e9, t: 1e12 };
const num = (s: string) => {
  const m = s.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[fpnumkgt])?/i);
  return m ? Number(m[1]) * (m[2] ? SI[m[2].toLowerCase()]! : 1) : NaN;
};
const defaultTranStep = (stop: string) => {
  const t = num(stop);
  return Number.isFinite(t) && t > 0 ? (t / 1000).toExponential(2) : "1u";
};

/**
 * `.step R5 list 1k 2k 5k`, `.step R5 1k 10k 1k` (start stop increment) and
 * `.step param rload list 1k 2k` (a .param). LTspice's syntax; ngspice has no
 * .step, so the runner does it with `alter` / `alterparam` (D0124).
 */
export function stepFromLine(line: string): (SimStep & { param?: boolean }) | undefined {
  const t = line.trim().split(/\s+/).slice(1);
  let param = false;
  if (t[0]?.toLowerCase() === "param") {
    param = true;
    t.shift();
  }
  const ref = t.shift();
  if (!ref) return undefined;
  let values: string[];
  if (t[0]?.toLowerCase() === "list") values = t.slice(1);
  else if (t.length === 3) {
    const [a, b, c] = t.map(num) as [number, number, number];
    if (![a, b, c].every(Number.isFinite) || c === 0 || (b - a) / c < 0 || (b - a) / c > 49) return undefined;
    values = [];
    for (let i = 0; a + i * c <= b * (1 + 1e-9) || (c < 0 && a + i * c >= b); i++) values.push(String(Number((a + i * c).toPrecision(6))));
  } else return undefined;
  const r = SimStep.safeParse({ ref, values });
  return r.success ? { ...r.data, ...(param ? { param } : {}) } : undefined;
}

export const stepLine = (s: SimStep & { param?: boolean }) => `.step ${s.param ? "param " : ""}${s.ref} list ${s.values.join(" ")}`;

const isCircuitInclude = (l: string) => /^\.include\s+"?[^"]*circuit\.cir"?\s*$/i.test(l.trim());

export function simForm(text: string): SimForm {
  const lines = text.replace(/\r/g, "").split("\n");
  const f: SimForm = { title: lines[0] ?? "", includesCircuit: false, hasControl: false, other: [] };
  let inControl = false;
  lines.forEach((raw, i) => {
    if (i === 0) return;
    const l = raw.trim();
    if (startsControl(raw)) {
      inControl = true;
      f.hasControl = true;
    }
    if (inControl) {
      if (endsControl(raw)) inControl = false;
      f.other.push({ line: i, text: raw });
      return;
    }
    if (!l || /^\.end\s*$/i.test(l)) return;
    if (isCircuitInclude(l)) {
      f.includesCircuit = true;
      return;
    }
    if (f.analysis === undefined && FORM_ANALYSIS.test(l)) {
      const a = analysisFromLine(l);
      if (a) {
        f.analysis = a;
        f.analysisLine = i;
        return;
      }
    }
    if (f.temp === undefined && /^\.temp\s+\S+\s*$/i.test(l)) {
      f.temp = l.split(/\s+/)[1]!;
      f.tempLine = i;
      return;
    }
    if (f.step === undefined && /^\.step\b/i.test(l)) {
      const s = stepFromLine(l);
      if (s) {
        f.step = s;
        f.stepLine = i;
        return;
      }
    }
    if (/^\*\s*Zhinü:/i.test(l)) return; // the form's own comment lines
    f.other.push({ line: i, text: raw });
  });
  return f;
}

export interface FormLines {
  analysis?: SimAnalysis;
  /** "" removes the line. */
  temp?: string;
  /** null removes the line. */
  step?: (SimStep & { param?: boolean }) | null;
}

/** Rewrite only the form's lines (analysis, .temp, .step); everything else is kept exactly. New lines go after the circuit include. */
export function setFormLines(text: string, change: FormLines): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const f = simForm(text);
  const after = Math.max(lines.findIndex((l) => isCircuitInclude(l)), 0);
  const inserts: string[] = [];
  const put = (at: number | undefined, line: string | undefined) => {
    if (at !== undefined) {
      if (line === undefined) lines[at] = "\u0000";
      else lines[at] = line;
    } else if (line !== undefined) inserts.push(line);
  };
  if (change.analysis) put(f.analysisLine, analysisLine(change.analysis));
  if (change.temp !== undefined) put(f.tempLine, change.temp.trim() ? `.temp ${change.temp.trim()}` : undefined);
  if (change.step !== undefined) put(f.stepLine, change.step ? stepLine(change.step) : undefined);
  lines.splice(after + 1, 0, ...inserts);
  return lines.filter((l) => l !== "\u0000").join("\n");
}

/** A new sim file: a title, the circuit, the form's lines. */
export function newSimText(title: string, change: FormLines = { analysis: { kind: "op" } }): string {
  // Q0016: the path from views/simulation/ to the cell's circuit (was ../circuit.cir, which ngspice run by hand couldn't find).
  const base = [title.replace(/\n/g, " ") || "Simulation", `.include ${SIM_CIRCUIT_INCLUDE}`, ".end", ""].join("\n");
  return setFormLines(base, change);
}

// ---------- Safety (D0124) ----------

/**
 * A path an agent may include without approval: relative, inside the folder
 * it is read from (no "..", not absolute, no "~" or variables). The host
 * checks more (symlinks resolved, inside the workspace) with `pathOk`.
 */
export const plainRelativePath = (p: string) => !!p && !/^[/\\~$]|^[A-Za-z]:|\$\{|(^|[/\\])\.\.([/\\]|$)/.test(p);

/**
 * The file a `.include` / `.inc` / `.lib` line reads (`.lib file section`), if any. ngspice knows them by their first
 * letters, so `.incpslt` and `.included` read one too (ngspice 47 src/frontend/inpcom.c, inp_read: `ciprefix(".inc", …)`),
 * and it drops carriage returns (readline).
 */
export function includePathOf(line: string): string | undefined {
  const m = line.replace(/\r/g, "").trim().match(/^\.(inc|lib)\S*\s+("([^"]*)"|'([^']*)'|(\S+))/i);
  if (!m) return undefined;
  const p = m[3] ?? m[4] ?? m[5]!;
  // `.lib section` inside a library file names a section, not a file.
  if (m[1]!.toLowerCase() === "lib" && !/[./\\]/.test(p) && line.trim().split(/\s+/).length === 2) return undefined;
  return p;
}

/**
 * An analysis line as ngspice's command language gets it: its first tokens, without a trailing comment. `buildRunDeck`
 * moves analysis lines into its `.control` block, where they are commands, not deck lines.
 */
const analysisWords = (line: string): string => line.replace(/^\./, "").replace(/(;|\s\$\s|\s\/\/).*$/, "").trim();

/**
 * Why a command Zhinü built from a file's or a point's text can't run (undefined: fine). In ngspice's command language
 * `>` and `>>` write a file, `<` reads one, `&` joins error output to it, `|`, `;`, a backquote, `$` and `!` start or fetch
 * something else (ngspice manual, "Commands"). Seen with ngspice 43 and 47: `.op > name` wrote the file `name` (batch 43 rs).
 */
export function unsafeCommand(cmd: string): string | undefined {
  // eslint-disable-next-line no-control-regex
  const m = cmd.match(/[;<>&|$`!\\\u0000-\u0008\u000a-\u001f]/);
  return m ? `${JSON.stringify(m[0])} isn't part of an analysis: ngspice would read it as a command of its own (> writes a file)` : undefined;
}

/**
 * `script`: commands of ngspice (what the sandbox on a server holds, Q0095); `file`: reads a file elsewhere; `model`: a
 * code model that starts a program or reads by a path.
 */
export interface SimRisk { line: number; text: string; kind: "script" | "file" | "model"; why: string }

/**
 * What in a sim file needs the person's approval when an agent wrote it
 * (D0124). An allowlist, not a parser of ngspice's command language:
 * - every line of a `.control` script (ngspice commands can reach the shell,
 *   files and code in many spellings: `;`, aliases, variables);
 * - a title starting `*ng_script`, which makes ngspice run every line as a command;
 * - a comment starting `*#` or `##` (ngspice runs it as a command, also outside `.control`);
 * - backquotes anywhere (they run a shell command);
 * - an analysis line with more than an analysis on it (`.op > file`): Zhinü runs those lines as commands;
 * - `.include` / `.lib` of a file outside the knowledge base (`pathOk`; default: a plain relative path).
 * The person's own text runs as written.
 */
export function simFileRisks(text: string, opts: { pathOk?: (path: string) => boolean } = {}): SimRisk[] {
  const pathOk = opts.pathOk ?? plainRelativePath;
  const out: SimRisk[] = [];
  let inControl = false;
  text.replace(/\r/g, "").split("\n").forEach((raw, i) => {
    const l = raw.trim();
    if (i === 0 && /^\*\s*ng_script/i.test(l)) out.push({ line: i, text: raw, kind: "script", why: "this title makes ngspice run every line as a command" });
    const hidden = /^\*\s*ng_script/i.test(l) ? undefined : commandComment(raw);
    if (hidden) out.push({ line: i, text: raw, kind: "script", why: hidden });
    if (startsControl(raw)) inControl = true;
    if (inControl) {
      if (l && !/^[ \t]*\*/.test(raw) && !/^[ \t]*\.(control|endc)[ \t]*$/i.test(raw)) out.push({ line: i, text: raw, kind: "script", why: "a line of a .control script (ngspice commands can reach files and the shell)" });
      if (endsControl(raw)) inControl = false;
      return;
    }
    if (l.includes("`")) out.push({ line: i, text: raw, kind: "script", why: "backquotes run a shell command" });
    if (isCircuitInclude(l)) return;
    const extra = ANALYSIS.test(l) ? unsafeCommand(analysisWords(l)) : undefined;
    if (extra) out.push({ line: i, text: raw, kind: "script", why: extra });
    const p = includePathOf(l);
    if (p !== undefined && !pathOk(p)) out.push({ line: i, text: raw, kind: "file", why: `reads ${p}, outside the knowledge base` });
  });
  // XSPICE (D0510): a code model that reaches outside ngspice, or one that reads a file by a path. Read on logical lines
  // (continuations joined, comments stripped, as ngspice does), reported on the line the statement starts on.
  const lines = text.replace(/\r/g, "").split("\n"), said = new Set(out.map((o) => `${o.line} ${o.why}`));
  for (const ll of spiceLogicalLines(text)) {
    const xs = /^(codemodel\b|\.model\s)/i.test(ll.text) ? xspiceRisk(ll.text) : undefined;
    if (xs && !said.has(`${ll.line} ${xs}`)) out.push({ line: ll.line, text: lines[ll.line]!, kind: "model", why: xs });
  }
  return out.sort((a, b) => a.line - b.line);
}

// ---------- The run deck ----------

/**
 * A point's settings (Q0016): variables as `.param` lines (or `alterparam` when the deck already defines them),
 * parts' values with `alter`, the circuit temperature with `option temp`, applied before each analysis.
 */
export interface PointSettings {
  params: [string, string][];
  alters: [string, string][];
  temp?: string;
}

export interface RunDeck {
  /** Exactly what runs (deck.cir). */
  deck: string;
  /** Analyses Zhinü runs from its .control block, in order (empty with the file's own .control). */
  commands: string[][];
  /** The file's own .control script runs (Zhinü only writes the last plot unless it writes out.raw). */
  ownControl: boolean;
  /** The file's analysis lines Zhinü runs, in order (`a`: when the form understands it). */
  analyses: { line: string; a?: SimAnalysis }[];
  step?: SimStep & { param?: boolean };
  warnings: string[];
}

/** A `tran` command with firmware (D0526): refused past the longest time, its time step held to `tmax` (fourth value: start 0 when none is given). */
function firmwareTran(t: string[], fw: { tmax: number; maxStop: number }): string[] {
  const uic = /^uic$/i.test(t.at(-1)!) ? [t.pop()!] : [];
  const stop = num(t[2] ?? "");
  if (!Number.isFinite(stop)) throw new Error("A circuit with firmware needs a .tran with its times as plain numbers, e.g. .tran 10u 20m");
  if (stop > fw.maxStop) throw new Error(`With firmware a simulation runs for at most ${fw.maxStop * 1000} ms (this one asks for ${Number((stop * 1000).toPrecision(4))} ms): each millisecond takes a while. Shorten the .tran, and the delays in the sketch.`);
  const max = num(t[4] ?? "");
  return [t[0]!, t[1]!, t[2]!, t[3] ?? "0", String(Number.isFinite(max) && max > 0 ? Math.min(max, fw.tmax) : fw.tmax), ...uic];
}

/** The nodes and sources a sim file's own lines add (its test sources and loads), as `.save` names. */
function deckNodes(text: string): string[] {
  const out: string[] = [];
  for (const { text: l, line } of spiceLogicalLines(text)) {
    if (line === 0 || !/^[a-z]/i.test(l)) continue;
    const t = l.replace(/[()]/g, " ").split(/\s+/);
    const k = l[0]!.toUpperCase();
    const n = "RCLVIDBFHW".includes(k) ? 2 : "EGS".includes(k) ? 4 : k === "X" ? t.filter((x) => !x.includes("=")).length - 2 : k === "M" ? 4 : "QJZ".includes(k) ? 3 : 0;
    out.push(...t.slice(1, 1 + n).filter((x) => /^[\w/+.#-]+$/.test(x) && !/^(0|gnd)$/i.test(x)).map((x) => `v(${x.toLowerCase()})`), ...(k === "V" ? [`i(${t[0]!.toLowerCase()})`] : []));
  }
  return out;
}

/**
 * The deck that runs: the sim file with circuit.cir put in place of its
 * include (so deck.cir stands alone), `.step` done with alter/alterparam,
 * and, when the file has no .control of its own, a .control block that runs
 * its analyses and writes every result to out.raw (ASCII). Analysis lines
 * Zhinü runs are kept, commented, so the deck reads like the file.
 */
export function buildRunDeck(
  simText: string,
  circuit: string,
  opts: { elementName?: (ref: string) => string | undefined; osdi?: string[]; probeCurrents?: boolean; program?: boolean; includePath?: (path: string) => string; saveAll?: { devices: string[] }; point?: PointSettings; /** Digital nodes (D0510): written with eprvcd to digital.vcd after the first transient (digital-<n>.vcd after later ones). */ digital?: string[];
    /** Parts running firmware (D0526): the longest time step a transient may take, the longest time it may run, and the results kept (each exchange adds time points, so not every inner node). */ firmware?: { tmax: number; maxStop: number; save: string[] } } = {},
): RunDeck {
  const lines = simText.replace(/\r/g, "").split("\n");
  const warnings: string[] = [];
  const out: string[] = [];
  let title = lines[0] ?? "";
  let start = 1;
  if (title.trim().startsWith(".")) {
    title = "Zhinü simulation";
    start = 0;
  }
  out.push(title);
  const own = simForm(simText).hasControl;
  const analyses: { line: string; a?: SimAnalysis }[] = [];
  let step: (SimStep & { param?: boolean }) | undefined;
  let included = false;
  let inControl = false;
  let temps: { line: string; values: string[]; at: number } | undefined;
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i]!;
    const l = raw.trim();
    if (startsControl(raw)) inControl = true;
    if (inControl) {
      if (endsControl(raw)) inControl = false;
      out.push(raw);
      continue;
    }
    if (/^\.end\s*$/i.test(l)) continue;
    if (isCircuitInclude(l)) {
      included = true;
      out.push(`* ---- ${CIRCUIT_FILE} (generated from the design by Zhinü) ----`, circuit.replace(/\n\.end\s*$/i, "").trimEnd(), `* ---- end of ${CIRCUIT_FILE} ----`);
      continue;
    }
    // Other files are read from where the sim file is (sims/), not the run folder ngspice runs in.
    const inc = includePathOf(l);
    if (inc !== undefined && opts.includePath) {
      const to = opts.includePath(inc);
      // ngspice reads a quoted path with spaces whole; unquoted, it stops at the first space.
      const quoted = /^\S+\s+["']/.test(l);
      out.push(raw.replace(inc, /\s/.test(to) && !quoted ? `"${to}"` : to));
      continue;
    }
    // `.temp 5 20 35 50`: ngspice takes one temperature and quietly uses its default (27 °C) for a list; Zhinü sweeps it (below).
    if (/^\.temp\s+\S+\s+\S+/i.test(l)) {
      temps = { line: l, values: l.split(/\s+/).slice(1), at: out.length };
      out.push(l);
      continue;
    }
    if (/^\.step\b/i.test(l)) {
      const s = stepFromLine(l);
      if (!s) throw new Error(`Can't read "${l}": write .step <part> list <values>, .step <part> <start> <stop> <increment> or .step param <name> list <values>`);
      if (step) throw new Error("Only one .step line per simulation");
      step = s;
      out.push(`* ${l}   (Zhinü runs this sweep with ${s.param ? "alterparam" : s.ref.toLowerCase() === "temp" ? "option temp" : "alter"}, in the .control block at the end)`);
      continue;
    }
    if (!own && ANALYSIS.test(l)) {
      analyses.push({ line: l, ...(analysisFromLine(l) ? { a: analysisFromLine(l)! } : {}) });
      out.push(`* ${l}   (run from the .control block at the end)`);
      continue;
    }
    out.push(raw);
  }
  if (temps) {
    if (own) {
      out[temps.at] = `.temp ${temps.values[0]}`;
      warnings.push(`${temps.line}: ngspice takes one temperature, so this ran at ${temps.values[0]} °C only. In a .control script, set each one with option temp = <°C> before the analysis.`);
    } else if (!step) {
      step = { ref: "temp", values: temps.values };
      out[temps.at] = `* ${temps.line}   (Zhinü runs each temperature with option temp, in the .control block at the end)`;
    } else {
      out[temps.at] = `.temp ${temps.values[0]}`;
      warnings.push(`${temps.line}: ngspice takes one temperature, and this simulation already steps ${step.ref}, so it ran at ${temps.values[0]} °C only. Put each temperature in a simulation of its own, or drop the .step to sweep the temperature.`);
    }
  }
  if (!included) warnings.push(`This simulation doesn't include ${CIRCUIT_FILE}, so it runs only what the file says.`);
  // A point's variables (Q0016): a `.param` line for one the deck doesn't define; `alterparam` (in .control) for one it does.
  const pt = opts.point;
  const defined = (name: string) => new RegExp(`^\\s*\\.param\\b[^\\n]*\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=`, "im").test(`${simText}\n${circuit}`);
  const preParams: string[] = [];
  if (pt) {
    // Batch 31 review fix 1: every value and name a point puts in the deck is checked here too (a setup.json written by
    // hand or by an agent never reaches ngspice with a second line or command in it).
    const bad = [...pt.params, ...pt.alters].find(([k, v]) => !SPICE_NAME_RE.test(k) || !spiceValueOk(v));
    if (bad) throw new Error(`${bad[0]} = ${JSON.stringify(bad[1])}: a point's value must be one SPICE value (a number with an optional scale, or a {expression})`);
    if (pt.temp !== undefined && !/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(pt.temp.trim())) throw new Error(`temperature ${JSON.stringify(pt.temp)} isn't a number`);
    for (const [k, v] of pt.params) {
      if (!/^[A-Za-z_][\w]*$/.test(k)) throw new Error(`"${k}" can't be a variable name (letters, digits, _)`);
      if (defined(k)) preParams.push(`alterparam ${k} = ${v}`);
      else out.push(`.param ${k} = ${v}   $ Zhinü: this point's value`);
    }
    if (own && (preParams.length || pt.alters.length || pt.temp !== undefined)) {
      if (pt.alters.length || preParams.length) throw new Error("A test with its own .control script can't take a point's part values or redefined variables: write the loop in the script, or drop the .control");
      // own .control: only the temperature, as a .temp line
      out.push(`.temp ${pt.temp}`);
    }
  }
  if (!own && !analyses.length) throw new Error("This simulation has no analysis: add one, e.g. .op or .tran 1u 10m");
  if (step && own) throw new Error(".step works only in a simulation without its own .control script (write the loop in the script instead)");
  // Save all (D0123): every node (sub-circuits' insides too) and every device current; ngspice < 39 has no .probe alli, so the two-terminal devices' currents are named.
  if (opts.saveAll) out.push(opts.probeCurrents ? ".save all" : `.save all ${opts.saveAll.devices.filter((d) => /^[rcld]/i.test(d)).map((d) => `@${d.toLowerCase()}[i]`).join(" ")}`.trimEnd());
  if (opts.firmware && !opts.saveAll && !own && !/^[^\S\r\n\u2028\u2029]*\.(save|probe)\b/im.test(simText)) {
    const names = [...new Set([...opts.firmware.save, ...deckNodes(simText)])];
    for (let i = 0; i < names.length; i += 20) out.push(`.save ${names.slice(i, i + 20).join(" ")}`);
  }
  if (opts.probeCurrents && !/^[^\S\r\n\u2028\u2029]*\.probe\b/im.test(simText)) out.push(".probe alli");

  const cmdOf = (line: string) => {
    const t = analysisWords(line).split(/\s+/);
    if (t[0]!.toLowerCase() === "dc" && t[1] && opts.elementName) {
      const el = opts.elementName(t[1]);
      if (!el) throw new Error(`${t[1]} isn't in the simulated circuit, so it can't be swept`);
      t[1] = el;
    }
    return (opts.firmware && t[0]!.toLowerCase() === "tran" ? firmwareTran(t, opts.firmware) : t).join(" ");
  };
  const stepCmd = (v: string): string[] => {
    if (!step) return [];
    // The same check for a .step line's values and name (they go into the .control block as commands).
    if (!spiceValueOk(v) || !SPICE_NAME_RE.test(step.ref)) throw new Error(`.step ${step.ref} ${v}: a sweep value must be one SPICE value`);
    if (step.param) return [`alterparam ${step.ref} = ${v}`, "reset"];
    // `.step temp …` (LTspice) or a `.temp` list: the circuit temperature (ngspice manual: .options TEMP).
    if (step.ref.toLowerCase() === "temp") return [`option temp = ${v}`];
    const el = opts.elementName?.(step.ref) ?? step.ref;
    const letter = el[0]!.toUpperCase();
    if (!"RCLVI".includes(letter)) throw new Error(`Only resistors, capacitors, inductors and sources can be stepped (${step.ref} is ${el})`);
    return [letter === "V" || letter === "I" ? `alter ${el} dc = ${v}` : `alter ${el} = ${v}`];
  };
  // A point's settings before each analysis: alterparam (then reset, which reloads the circuit), alter, the temperature.
  const pointCmds: string[] = [];
  if (pt && !own) {
    if (preParams.length) pointCmds.push(...preParams, "reset");
    for (const [ref, v] of pt.alters) {
      const el = opts.elementName?.(ref) ?? ref;
      const letter = el[0]!.toUpperCase();
      if (!"RCLVI".includes(letter)) throw new Error(`Only resistors, capacitors, inductors and sources can be swept as parts (${ref} is ${el}); make it a variable in the circuit instead ({name})`);
      pointCmds.push(letter === "V" || letter === "I" ? `alter ${el} dc = ${v}` : `alter ${el} = ${v}`);
    }
    if (pt.temp !== undefined) pointCmds.push(`option temp = ${pt.temp}`);
    if (step?.param && pt.alters.length) warnings.push(`.step param ${step.ref} resets the circuit, so this point's part values (${pt.alters.map(([r]) => r).join(", ")}) hold only for the first step`);
  }
  // XSPICE digital nodes (D0510): ngspice keeps them out of raw files; eprvcd writes them as a VCD after a transient.
  const unsafeNodes = (opts.digital ?? []).filter((n) => !vcdSafeNode(n));
  if (unsafeNodes.length) warnings.push(`Digital node${unsafeNodes.length === 1 ? "" : "s"} ${unsafeNodes.join(", ")} ${unsafeNodes.length === 1 ? "has" : "have"} characters ngspice's commands read (; $ \` …), so ${unsafeNodes.length === 1 ? "it isn't" : "they aren't"} written to the digital trace. Rename the net.`);
  let trans = 0;
  const digitalOut = (c: string[], _k: number): string[] => {
    if (!opts.digital?.some(vcdSafeNode) || !/^tran\b/i.test(c[c.length - 1] ?? "")) return [];
    trans++;
    return [eprvcdCommand(opts.digital, trans === 1 ? DIGITAL_FILE : DIGITAL_FILE.replace(/\.vcd$/, `-${trans}.vcd`))];
  };
  const commands: string[][] = [];
  if (!own) for (const v of step ? step.values : [undefined]) for (const a of analyses) commands.push([...pointCmds, ...(v === undefined ? [] : stepCmd(v)), cmdOf(a.line)]);
  // Everything above came from a file, a design or a setup: one check of what ngspice will run, whichever way it came.
  for (const c of commands.flat()) {
    const bad = unsafeCommand(c);
    if (bad) throw new Error(`"${c}" can't run: ${bad}`);
  }
  const osdi = (opts.osdi ?? []).map((f) => `pre_osdi ${f.replace(/\\/g, "/")}`);
  if (!own) {
    out.push(
      "* ---- added by Zhinü: run the analyses and write the results to out.raw ----",
      ".control",
      "set filetype=binary",
      "set appendwrite",
      "set noaskquit",
      ...osdi,
      ...commands.flatMap((c, k) => [...c, "write out.raw all", ...digitalOut(c, k)]),
      ...(opts.program ? ["quit"] : []),
      ".endc",
    );
  } else {
    // The file's own script runs as written; before it, text output unless it says otherwise (what it writes may be for reading); after it, the last plot to out.raw unless the script writes it.
    const first = out.findIndex((l) => startsControl(l));
    out.splice(first, 0, "* ---- added by Zhinü: ASCII raw files ----", ".control", "set filetype=ascii", "set noaskquit", ...osdi, ".endc");
    if (!/\bout\.raw\b/i.test(simText)) out.push("* ---- added by Zhinü: the last result to out.raw ----", ".control", "write out.raw all", ...(opts.program ? ["quit"] : []), ".endc");
  }
  out.push(".end", "");
  return { deck: out.join("\n"), commands, ownControl: own, analyses, ...(step ? { step } : {}), warnings };
}

// ---------- run.json ----------

/** A stand-in used in a run, in words (for people and the agent). */
export const StandInUse = z.object({ ref: z.string(), standIn: z.string(), summary: z.string(), auto: z.boolean().default(false) });
export type StandInUse = z.infer<typeof StandInUse>;

/** A node Zhinü tied to ground for a run (no DC path, D0124). */
export const NodeTie = z.object({ node: z.string(), nets: z.array(z.string()), pins: z.array(z.string()), element: z.string(), ohms: z.string() });
export type NodeTie = z.infer<typeof NodeTie>;

export const RUN_SCHEMA_VERSION = 1;

/**
 * run.json in a run folder. With deck.cir, out.raw and log.txt it is the
 * whole record of a run (D0124); the Plot tab (D0123) reads out.raw.
 */
export const RunRecord = z.looseObject({
  runSchemaVersion: z.literal(RUN_SCHEMA_VERSION),
  /** The sim file it ran (or "scratch"). */
  sim: z.string(),
  at: z.string(),
  /** Actor label; full actor in `actor`. */
  by: z.string(),
  actor: z.record(z.string(), z.unknown()).optional(),
  why: z.string().optional(),
  simulator: z.string(),
  designHash: z.string(),
  /** fnv1a64 of circuit.cir as it ran. */
  circuitHash: z.string(),
  /** fnv1a64 of the sim file as it ran. */
  simHash: z.string(),
  /** Analyses, in words. */
  analyses: z.array(z.string()),
  standIns: z.array(StandInUse).default([]),
  ties: z.array(NodeTie).default([]),
  leftOut: z.array(z.object({ ref: z.string(), why: z.string() })).default([]),
  warnings: z.array(z.string()).default([]),
  /** Set when the run failed or its result can't be trusted (e.g. no DC solution). */
  error: z.string().optional(),
  /** Operating point, when there is one: net → V, element → A. */
  op: z.object({ voltages: z.record(z.string(), z.number()), currents: z.record(z.string(), z.number()) }).optional(),
  /** Net → SPICE node, to name the vectors of out.raw. */
  nodes: z.record(z.string(), z.string()).default({}),
  files: z.array(z.string()).default([]),
  /** Brought over from a run saved inside the design (format ≤ 13): no deck, out.raw rebuilt from the saved (thinned) traces. */
  migrated: z.boolean().optional(),
});
export type RunRecord = z.infer<typeof RunRecord>;

/** A run is out of date when the circuit or the sim file changed since. */
/** Raw results (out.raw) kept per sim by default: the newest 5 runs (D0158); a person's `simKeepRaw` preference changes it (0: all). */
export const SIM_KEEP_RAW_DEFAULT = 0; // Q0016 (Ben: "Keep all"): every run keeps its out.raw unless the person sets simKeepRaw (D0158 kept the newest 5)

/**
 * A new run with the same inputs as the sim's last run replaces it (D0158):
 * same circuit.cir, same sim file, the same "save all" choice (it changes what
 * out.raw holds) and the same ngspice. ngspice is deterministic, so the old
 * folder adds nothing.
 */
export const sameRunInputs = (last: Pick<RunRecord, "circuitHash" | "simHash" | "simulator"> & { saveAll?: unknown }, now: { circuitHash: string; simHash: string; simulator: string; saveAll?: boolean | undefined }) =>
  last.circuitHash === now.circuitHash && last.simHash === now.simHash && last.simulator === now.simulator && !!last.saveAll === !!now.saveAll;

export const isRunOutOfDate = (r: Pick<RunRecord, "circuitHash" | "simHash">, now: { circuitHash: string; simHash?: string | undefined }) => r.circuitHash !== now.circuitHash || (now.simHash !== undefined && r.simHash !== now.simHash);
