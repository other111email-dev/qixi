/**
 * The agent evals' runner (e12, D0494): each case asked on a throwaway server over a copy of the fixture's knowledge
 * base, with the given model (or a recorded reply), and scored by plain code (`scoreEval`). A developer test: run on
 * demand (`pnpm zhinu eval <model>`), never in `pnpm check`; the tests run it on recorded replies only.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatAgent, type ChatEvent, type ChatModel, createModel, resultsTable, type EvalCase, type EvalResult, type RecordedReply, ReplayModel, scoreEval, SessionLink, traceOf } from "@zhinu/agent";
import { type Actor, connectSession } from "@zhinu/core";

export const EVALS_DIR = join(import.meta.dirname, "../../../fixtures/agent-evals");
/** The knowledge base the cases are asked on (the USB LED of dry run 2). */
export const EVALS_KB = join(import.meta.dirname, "../../../fixtures/led/workspace");

export const readCases = (dir = EVALS_DIR): EvalCase[] => JSON.parse(readFileSync(join(dir, "cases.json"), "utf8")) as EvalCase[];
export const readRecorded = (id: string, dir = EVALS_DIR): RecordedReply[] => JSON.parse(readFileSync(join(dir, "recorded", `${id}.json`), "utf8")) as RecordedReply[];

export interface EvalRun {
  /** A model per case (a fresh conversation each); for recorded replies, a ReplayModel. */
  model: (c: EvalCase) => ChatModel;
  /** Who the agent is in provenance. */
  actor: Actor;
  cases: EvalCase[];
  /** Called with each case's events, for a transcript. */
  onEvents?: (c: EvalCase, events: ChatEvent[]) => void;
}

/** Ask every case and score it. The server and its copy of the knowledge base go when it's done. */
export async function runEvals(run: EvalRun): Promise<EvalResult[]> {
  const kb = mkdtempSync(join(tmpdir(), "zhinu-eval-kb-"));
  const cfg = mkdtempSync(join(tmpdir(), "zhinu-eval-cfg-"));
  const cache = mkdtempSync(join(tmpdir(), "zhinu-eval-cache-"));
  cpSync(EVALS_KB, kb, { recursive: true });
  const before = { kb: process.env.ZHINU_KB, cfg: process.env.ZHINU_CONFIG_DIR, cache: process.env.ZHINU_CACHE_DIR };
  process.env.ZHINU_KB = kb;
  process.env.ZHINU_CONFIG_DIR = cfg;
  process.env.ZHINU_CACHE_DIR = cache;
  const { serve } = await import("./index.ts");
  const http = await serve(0, {});
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  const out: EvalResult[] = [];
  try {
    for (const c of run.cases) {
      const link = new SessionLink(() => connectSession(url, run.actor, WebSocket as never));
      await link.call("cell.open", { id: c.cell });
      const agent = new ChatAgent(run.model(c), link);
      agent.log = () => {};
      const events: ChatEvent[] = [];
      await agent.send(c.question, (e) => events.push(e));
      run.onEvents?.(c, events);
      // The drawing after the turn, for the naming case (D0502).
      const after = c.expect.namedNets ? { nets: (await link.call("query.netlist", {})).nets } : {};
      out.push(scoreEval(c, traceOf(events), after));
      (await link.get()).close();
    }
  } finally {
    http.close();
    for (const d of [kb, cfg, cache]) rmSync(d, { recursive: true, force: true });
    for (const [k, v] of [["ZHINU_KB", before.kb], ["ZHINU_CONFIG_DIR", before.cfg], ["ZHINU_CACHE_DIR", before.cache]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  return out;
}

/** Recorded replies for the cases (by case id; `replies` overrides one, e.g. the bad text-only reply). */
export const recordedModel = (replies: Record<string, RecordedReply[]> = {}) => (c: EvalCase): ChatModel => new ReplayModel(replies[c.id] ?? readRecorded(c.id));

/** A real model for `zhinu eval` (Anthropic or an OpenAI-compatible server; Claude Code needs the app's MCP bridge). */
export const evalModel = (c: { provider: "anthropic" | "openai-compatible"; model: string; baseUrl?: string }): ChatModel => createModel({ provider: c.provider, model: c.model, ...(c.provider === "openai-compatible" ? { baseUrl: c.baseUrl ?? "http://localhost:11434/v1" } : {}) });

export { resultsTable };
