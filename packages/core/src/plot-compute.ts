/**
 * Computed traces (Zhinü D0503, batch 30 e9): a short Python script on a plot's
 * signals, kept in the plot view as the script (never the samples) and run
 * again when the view loads or a source changes. Ben, 2026-12-08: "i was
 * hoping the agent can replace the clunky old cadence calculator ... can't it
 * just run python script?"; "i think python and it's common libraries are
 * common enough among engineers and hobbyists".
 *
 * In the plot view (version 4):
 *
 *   "computed": [{
 *     "id": "c1", "name": "IN + (OUT shifted 90°)", "unit": "V",
 *     "code": "from scipy.signal import hilbert\nshifted = np.imag(hilbert(V(\"OUT\")))\nresult = V(\"IN\") + shifted",
 *     "by": "claude-opus-5-5 (agent)", "ai": true, "why": "phase shift one by 90deg and add to another",
 *     "at": "2026-12-08T…Z", "kept": { "by": "ben", "at": "…" }   // an agent's is a proposal until kept
 *   }]
 *
 * A computed trace is shown in a strip like any signal, under the key
 * `computed:<id>` (computedKey), so renaming it keeps its place and style.
 * The ops: `compute` (add, or change one by id; `keep` is the person keeping an
 * agent's) and `uncompute` (drop it). The script's language and its helpers
 * are in packages/server/src/python/ (qixi_compute.py, qixi_calc.py).
 *
 * Portable (D0019).
 */
import { badComputedName, nameFromCode } from "./py-latex.ts";

export interface ComputedTrace {
  id: string;
  /** Short, from its signals' names (D0503 point 5): "RMS(OUT)", "IN + (OUT shifted 90°)". */
  name: string;
  /** The result's unit ("V", "A", "V²/Hz"…), when known. */
  unit?: string;
  /** The Python; its last line (or `result`) is the trace. */
  code: string;
  /** Who made it last: the person's handle or an agent's label. */
  by: string;
  /** Made by an agent: a proposal until a person keeps it (D0041). */
  ai?: boolean;
  kept?: { by: string; at: string };
  why?: string;
  at: string;
}

export type ComputeOp =
  /** Add a computed trace (no id, or a new one), or change one by id; `keep`: a person keeps an agent's. */
  | { op: "compute"; id?: string; name?: string; unit?: string; code?: string; strip?: string; why?: string; keep?: boolean }
  | { op: "uncompute"; id: string };

export const COMPUTED_PREFIX = "computed:";
/** The key a computed trace has in a view's strips and styles. */
export const computedKey = (id: string) => `${COMPUTED_PREFIX}${id}`;
export const isComputedKey = (s: string) => s.startsWith(COMPUTED_PREFIX);
export const computedIdOf = (s: string) => (isComputedKey(s) ? s.slice(COMPUTED_PREFIX.length) : undefined);

export const MAX_COMPUTED = 50;
export const MAX_CODE = 20_000;

const ID = /^[\w.-]{1,40}$/;
const str = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined);

/** Check a stored computed trace (from a file); throws a plain message. */
export function checkComputed(raw: unknown): ComputedTrace {
  const c = raw as Partial<ComputedTrace> | null;
  if (!c || typeof c !== "object") throw new Error("A computed trace must be an object");
  if (typeof c.id !== "string" || !ID.test(c.id)) throw new Error("A computed trace needs an id (letters, digits, . _ -)");
  if (typeof c.code !== "string" || !c.code.trim()) throw new Error(`Computed trace ${c.id} has no code`);
  if (c.code.length > MAX_CODE) throw new Error(`Computed trace ${c.id}'s code is over ${MAX_CODE} characters`);
  const name = str(c.name, 80) ?? nameFromCode(c.code) ?? `computed ${c.id}`;
  const unit = str(c.unit, 20), why = str(c.why, 500);
  const kept = c.kept && typeof c.kept === "object" && str(c.kept.by, 120) ? { by: str(c.kept.by, 120)!, at: str(c.kept.at, 40) ?? new Date(0).toISOString() } : undefined;
  return {
    id: c.id, name, ...(unit ? { unit } : {}), code: c.code, by: str(c.by, 120) ?? "unknown",
    ...(c.ai ? { ai: true } : {}), ...(kept ? { kept } : {}), ...(why ? { why } : {}),
    at: str(c.at, 40) ?? new Date(0).toISOString(),
  };
}

/** Check compute ops from an untrusted client (agent, script): shapes only. */
export function checkComputeOp(r: Record<string, unknown>, i = 0): ComputeOp {
  if (r["op"] === "uncompute") {
    const id = str(r["id"], 80);
    if (!id) throw new Error(`ops[${i}] (uncompute) needs id (or the trace's name)`);
    return { op: "uncompute", id };
  }
  if (r["op"] !== "compute") throw new Error(`ops[${i}]: not a compute op`);
  const out: ComputeOp = { op: "compute" };
  const id = str(r["id"], 40);
  if (id) {
    if (!ID.test(id)) throw new Error(`ops[${i}] (compute): id is letters, digits, . _ -`);
    out.id = id;
  }
  if (r["code"] !== undefined) {
    if (typeof r["code"] !== "string" || !r["code"].trim()) throw new Error(`ops[${i}] (compute): code is the Python, as text`);
    if (r["code"].length > MAX_CODE) throw new Error(`ops[${i}] (compute): code is over ${MAX_CODE} characters`);
    out.code = r["code"];
  }
  for (const k of ["name", "unit", "strip", "why"] as const) {
    const v = str(r[k], k === "why" ? 500 : 80);
    if (v) out[k] = v;
  }
  if (r["keep"] === true) out.keep = true;
  if (!out.id && !out.code) throw new Error(`ops[${i}] (compute) needs code (a new trace) or id (one to change)`);
  return out;
}

/**
 * Apply one compute op to a view's computed traces (a new list; the input
 * isn't changed). `by` is the agent's label when an agent sends it (its traces
 * are proposals until kept), undefined for the person, whose handle is
 * `person`. Returns the list and the trace the op made or changed.
 */
export function applyComputeOp(list: ComputedTrace[], o: ComputeOp, by: string | undefined, person = "you", now = new Date().toISOString()): { computed: ComputedTrace[]; trace?: ComputedTrace; removed?: string } {
  const find = (key: string) => list.find((c) => c.id === key) ?? list.find((c) => c.name === key);
  if (o.op === "uncompute") {
    const c = find(o.id);
    if (!c) throw new Error(`No computed trace "${o.id}"${list.length ? ` (there are ${list.map((x) => `${x.id} "${x.name}"`).join(", ")})` : ""}`);
    return { computed: list.filter((x) => x !== c), removed: c.id };
  }
  const old = o.id ? find(o.id) : undefined;
  if (o.keep && by) throw new Error("Only a person keeps a computed trace (an agent's stays a proposal until then)");
  if (old) {
    const code = o.code ?? old.code;
    const codeChanged = o.code !== undefined && o.code !== old.code;
    const name = o.name ?? (codeChanged && old.name === nameFromCode(old.code) ? nameFromCode(code) ?? old.name : old.name);
    const bad = o.name !== undefined ? badComputedName(o.name) : undefined;
    if (bad) throw new Error(bad);
    const next: ComputedTrace = {
      ...old, name, code,
      ...(o.unit !== undefined ? { unit: o.unit } : {}),
      ...(o.why !== undefined ? { why: o.why } : {}),
    };
    if (codeChanged || o.name !== undefined || o.unit !== undefined) {
      next.by = by ?? person;
      next.at = now;
      if (by) {
        next.ai = true;
        delete next.kept; // an agent's change is a proposal again
      } else next.kept = { by: person, at: now }; // a person's edit is theirs, kept
    }
    if (o.keep) next.kept = { by: person, at: now };
    return { computed: list.map((x) => (x === old ? next : x)), trace: next };
  }
  if (!o.code) throw new Error(`No computed trace "${o.id}" to change; give code to make a new one`);
  if (list.length >= MAX_COMPUTED) throw new Error(`At most ${MAX_COMPUTED} computed traces in one plot`);
  if (by && !o.name) throw new Error('Give the computed trace a name from its signals, like "RMS(OUT)", "OUT shifted 90°" or "IN + (OUT shifted 90°)"');
  const name = o.name ?? nameFromCode(o.code);
  if (!name) throw new Error("Give the computed trace a name (it couldn't be named from its formula)");
  const bad = badComputedName(name);
  if (bad) throw new Error(bad);
  if (list.some((c) => c.name === name)) throw new Error(`There's already a computed trace "${name}"; give it another name, or its id to change it`);
  let id = o.id && !list.some((c) => c.id === o.id) ? o.id : "";
  for (let n = list.length + 1; !id; n++) if (!list.some((c) => c.id === `c${n}`)) id = `c${n}`;
  const trace: ComputedTrace = {
    id, name, ...(o.unit ? { unit: o.unit } : {}), code: o.code, by: by ?? person,
    ...(by ? { ai: true } : { kept: { by: person, at: now } }), ...(o.why ? { why: o.why } : {}), at: now,
  };
  return { computed: [...list, trace], trace };
}

/** Is this computed trace an agent's that nobody has kept yet (counted in the tree, D0503 point 6)? */
export const unkept = (c: ComputedTrace) => !!c.ai && !c.kept;

// ---------- Which signals a script reads ----------

const CALL = /\b([VIS])\(\s*(["'])((?:(?!\2).)*)\2\s*\)/g;

/**
 * The signals a script names (`V("IN")`, `I("R1")`, `S("CH1")`), and whether
 * it calls V/I/S with something that isn't written out (then every signal is
 * sent, up to the host's limit).
 */
export function signalRefs(code: string): { refs: { kind: "V" | "I" | "S"; name: string }[]; dynamic: boolean } {
  const refs: { kind: "V" | "I" | "S"; name: string }[] = [];
  for (const m of code.matchAll(CALL)) refs.push({ kind: m[1] as "V" | "I" | "S", name: m[3]! });
  const calls = [...code.matchAll(/\b[VIS]\(/g)].length;
  return { refs, dynamic: calls > refs.length };
}

const norm = (s: string) => s.trim().replace(/^\//, "").toLowerCase();
const VI = /^\s*([VvIi])\s*\((.*)\)\s*$/;

/** Does a trace answer to V("…") / I("…") / S("…")? The same rule as qixi_compute.py's _Signals. */
export function traceAnswers(trace: { name: string; unit?: string; aliases?: string[] }, kind: "V" | "I" | "S", name: string): boolean {
  let k: string = kind === "S" ? "" : kind;
  let want = name;
  const m = VI.exec(name);
  if (m) {
    k = m[1]!.toUpperCase();
    want = m[2]!;
  }
  const tm = VI.exec(trace.name);
  const tk = tm ? tm[1]!.toUpperCase() : trace.unit === "V" ? "V" : trace.unit === "A" ? "I" : "";
  const keys = [tm ? tm[2]! : trace.name, trace.name, ...(trace.aliases ?? [])].map(norm);
  if ((k === "" || k === tk) && keys.includes(norm(want))) return true;
  return !!k && trace.name.trim().toLowerCase() === name.trim().toLowerCase();
}

/** The traces a script needs (all of them when it names signals dynamically). */
export function pickSignals<T extends { name: string; unit?: string; aliases?: string[] }>(code: string, traces: T[]): T[] {
  const { refs, dynamic } = signalRefs(code);
  if (dynamic) return traces;
  return traces.filter((t) => refs.some((r) => traceAnswers(t, r.kind, r.name)));
}

// ---------- Results ----------

/** What running a script gives (qixi_compute.py's answer, with where it ran). */
export interface ComputeAnswer {
  ok: boolean;
  kind?: "wave" | "xy" | "scalar";
  /** wave: on the plot's x; xy: on its own x. */
  y?: (number | null)[];
  x?: (number | null)[];
  value?: number | null;
  error?: string;
  line?: number;
  stdout?: string;
  notes?: string[];
  reads?: string[];
  /** Libraries the script needed that this Python lacks ("scipy"): the agent asks before installing. */
  missing?: string[];
  /** Which ran it: "native" (the person's Python) or "pyodide" (the backup), its version and how it was contained. */
  engine?: "native" | "pyodide";
  python?: string;
  contained?: string;
  ms?: number;
}
