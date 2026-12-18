/**
 * Agent evals (e12, D0494): a developer test, not part of using Qixi. A few questions (fixtures/agent-evals/) with
 * what each answer must have: a step card with N steps, probes on real pins, no probe places in the text. Run on
 * demand against a model (`pnpm zhinu eval <model>`), never in `pnpm check` (it needs a model and costs); the tests
 * run the same scoring on a recorded reply (ReplayModel), so the runner is checked without a model.
 */
import { unnamedNetLabel, unnamedSignalNets } from "@zhinu/core";
import { checkAnswer, STEP_CARD_TOOLS } from "./answer-check.ts";
import type { ChatEvent, ChatModel, TurnContext } from "./providers/types.ts";

/** One question and what its answer must have. */
export interface EvalCase {
  id: string;
  question: string;
  /** The cell to open first (the knowledge base's cell id, e.g. "my/usb-led"). */
  cell: string;
  expect: {
    /** A step card must come from the turn (make_steps, show_probe, create_walkthrough). */
    card: boolean;
    minSteps?: number;
    maxSteps?: number;
    /** "probe": each step's marks are probe pairs (at most one pair a step unless it says `together`); "explain": no probes needed. */
    marks?: "probe" | "explain";
    /** The text must not list probe places (the answer check must not fire on it). Default true. */
    noPlacesInText?: boolean;
    /**
     * Tools the turn must call, each at least once without an error (the settings eval: set_preference, D0498): a name, or
     * a name with `args` the call must contain (a subset: objects matched key by key, other values equal), so a call that
     * only lists the settings doesn't pass for one that changes them.
     */
    calls?: (string | { name: string; args?: Record<string, unknown> })[];
    /** The text must not say it can't (the settings eval: an agent that didn't find set_preference said it couldn't, D0498). */
    noRefusal?: boolean;
    /**
     * After the turn, the open cell has a circuit (a net joining two parts) and no net that joins parts is left with
     * KiCad's automatic name (the naming eval, D0502: "draw an RC low-pass" names vin and vout).
     */
    namedNets?: boolean;
  };
}

/** The open cell after the turn, for the cases that check the drawing (namedNets): its nets, pins as "R1.2". */
export interface EvalAfter {
  nets?: { name: string; nodes: string[]; power?: boolean }[];
}

/** What happened in one turn, as the chat saw it. */
export interface EvalTrace {
  text: string;
  tools: { name: string; args: unknown; result?: { text: string; isError: boolean } }[];
  error?: string;
}

export interface EvalResult {
  id: string;
  pass: boolean;
  /** What was missing, in words; empty when it passed. */
  misses: string[];
  steps: number;
  tools: string[];
}

/** "I can't", "cannot", "isn't possible", "no tool for": an answer that gives up. */
const REFUSAL = /\b(can(?:'|’)?t|cannot|can not|unable to|not able to|(?:isn(?:'|’)t|is not|not) (?:possible|supported)|(?:don(?:'|’)t|do not) have (?:a way|the ability|access)|no (?:tool|setting|way) (?:for|to))\b/i;

/** `want` is in `got`: objects key by key (recursively), everything else equal. */
function contains(got: unknown, want: unknown): boolean {
  if (want && typeof want === "object" && !Array.isArray(want)) return !!got && typeof got === "object" && Object.entries(want).every(([k, v]) => contains((got as Record<string, unknown>)[k], v));
  return JSON.stringify(got) === JSON.stringify(want);
}

type StepArg = { marks?: { type?: string; red?: string; together?: boolean }[] };

/** Collect a turn's events into a trace. */
export function traceOf(events: ChatEvent[]): EvalTrace {
  const t: EvalTrace = { text: "", tools: [] };
  const byId = new Map<string, EvalTrace["tools"][number]>();
  for (const e of events) {
    if (e.type === "text") t.text += e.text;
    else if (e.type === "tool_call") {
      const x = { name: e.name.replace(/^mcp__zhinu__/, ""), args: e.args };
      byId.set(e.id, x);
      t.tools.push(x);
    } else if (e.type === "tool_result") {
      const x = byId.get(e.id);
      if (x) x.result = { text: e.text, isError: e.isError };
    } else if (e.type === "error") t.error = e.text;
  }
  return t;
}

/** Score one trace against its case. Plain code, no model judging. */
export function scoreEval(c: EvalCase, t: EvalTrace, after: EvalAfter = {}): EvalResult {
  const misses: string[] = [];
  if (c.expect.namedNets) {
    const nets = after.nets ?? [];
    const joined = nets.filter((n) => new Set(n.nodes.map((x) => x.slice(0, x.lastIndexOf("."))).filter((r) => !r.startsWith("#"))).size >= 2);
    if (!joined.length) misses.push("no circuit drawn (no net joins two parts)");
    const unnamed = unnamedSignalNets(nets);
    if (unnamed.length) misses.push(`${unnamed.length} net${unnamed.length === 1 ? "" : "s"} left unnamed: ${unnamed.map((n) => unnamedNetLabel(n.name)).join("; ")}`);
  }
  const cards = t.tools.filter((x) => STEP_CARD_TOOLS.has(x.name) && x.result && !x.result.isError);
  const refused = t.tools.filter((x) => STEP_CARD_TOOLS.has(x.name) && x.result?.isError);
  let steps = 0;
  const stepArgs: StepArg[] = [];
  for (const x of cards) {
    const a = x.args as { steps?: StepArg[] };
    if (x.name === "show_probe") (steps += 1), stepArgs.push({ marks: [{ type: "probe", red: "x" }] });
    else if (Array.isArray(a?.steps)) (steps += a.steps.length), stepArgs.push(...a.steps);
  }
  if (t.error) misses.push(`error: ${t.error}`);
  if (c.expect.card && !cards.length) misses.push(refused.length ? `the card was refused: ${refused.map((r) => r.result!.text.slice(0, 120)).join("; ")}` : "no step card");
  if (c.expect.minSteps !== undefined && steps < c.expect.minSteps) misses.push(`${steps} steps, wanted at least ${c.expect.minSteps}`);
  if (c.expect.maxSteps !== undefined && steps > c.expect.maxSteps) misses.push(`${steps} steps, wanted at most ${c.expect.maxSteps}`);
  if (c.expect.marks === "probe") {
    for (const [i, s] of stepArgs.entries()) {
      const probes = (s.marks ?? []).filter((m) => m.type === "probe");
      if (!probes.length) misses.push(`step ${i + 1} has no probe pair`);
      if (probes.length > 1 && !probes.every((m) => m.together)) misses.push(`step ${i + 1} shows ${probes.length} probe pairs at once`);
    }
  }
  for (const want of c.expect.calls ?? []) {
    const w = typeof want === "string" ? { name: want } : want;
    if (!t.tools.some((x) => x.name === w.name && x.result && !x.result.isError && (!w.args || contains(x.args, w.args)))) misses.push(`${w.name} not called${w.args ? ` with ${JSON.stringify(w.args)}` : ""}`);
  }
  if (c.expect.noRefusal && REFUSAL.test(t.text)) misses.push("the text says it can't");
  if (c.expect.noPlacesInText !== false) {
    // Places in the text are fine only when they don't repeat the card: the check with no card must not fire.
    const f = checkAnswer(t.text, []);
    if (f.fire) misses.push(`the text lists probe places (${f.places.slice(0, 3).join("; ")})`);
  }
  return { id: c.id, pass: misses.length === 0, misses, steps, tools: t.tools.map((x) => x.name) };
}

/** A recorded reply: what a model said and called, in order. */
export type RecordedReply = ({ text: string } | { tool: string; args: unknown })[];

/** A model that plays back a recorded reply, running its tool calls for real (the evals' test, no model in CI). */
export class ReplayModel implements ChatModel {
  private replies: RecordedReply[];
  constructor(replies: RecordedReply[]) {
    this.replies = [...replies];
  }
  async send(_text: string, ctx: TurnContext): Promise<void> {
    const reply = this.replies.shift() ?? [];
    let n = 0;
    for (const r of reply) {
      if ("text" in r) ctx.emit({ type: "text", text: r.text });
      else {
        const id = `replay-${++n}`;
        ctx.emit({ type: "tool_call", id, name: r.tool, args: r.args });
        const out = await ctx.runTool(r.tool, r.args);
        ctx.emit({ type: "tool_result", id, text: out.text, isError: out.isError });
      }
    }
  }
  reset() {}
}

/** The results as a dated Markdown table, for the docs (apps/zhinu/docs/agent-evals.md). */
export function resultsTable(model: string, date: string, results: EvalResult[]): string {
  const rows = results.map((r) => `| ${date} | ${model} | ${r.id} | ${r.pass ? "pass" : "fail"} | ${r.steps} | ${r.misses.join("; ").replace(/\|/g, "\\|") || "–"} |`);
  return rows.join("\n");
}
