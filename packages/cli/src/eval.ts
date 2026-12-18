/**
 * zhinu eval <model> (e12, D0494): ask the agent evals (fixtures/agent-evals/) of a model and print a dated table.
 * A developer test: it needs a model and costs, so it's never part of `pnpm check`. `zhinu eval recorded` plays the
 * recorded replies instead (no model).
 *
 *   zhinu eval <model> [--provider anthropic|openai-compatible] [--base-url URL] [--case id] [--out file.md] [--json]
 */
import { appendFileSync } from "node:fs";
import { evalModel, readCases, recordedModel, resultsTable, runEvals } from "@zhinu/server/agent-eval";

export const evalUsage = `zhinu eval <model> [--provider anthropic|openai-compatible] [--base-url URL] [--case id] [--out file.md] [--json]
zhinu eval recorded      the recorded replies in fixtures/agent-evals/recorded (no model)
  Asks each question of fixtures/agent-evals/cases.json on a copy of the USB LED (fixtures/led) and checks the answer
  had a step card with the right number of steps, probes on real pins, and no probe places in the text.
  --out appends the dated rows to a Markdown table (the file you name). Claude Code isn't offered here:
  use --provider anthropic with the same model id.`;

export async function runEval(args: string[], v: { provider?: string; "base-url"?: string; case?: string; out?: string; json?: boolean }): Promise<number> {
  const [model] = args;
  if (!model) {
    console.log(evalUsage);
    return 1;
  }
  const cases = readCases().filter((c) => !v.case || c.id === v.case);
  if (!cases.length) throw new Error(`No eval case "${v.case}"`);
  const recorded = model === "recorded";
  const provider = (v.provider ?? (/^claude/.test(model) ? "anthropic" : "openai-compatible")) as "anthropic" | "openai-compatible";
  if (!["anthropic", "openai-compatible"].includes(provider)) throw new Error("--provider is anthropic or openai-compatible");
  const results = await runEvals({
    cases,
    model: recorded ? recordedModel() : () => evalModel({ provider, model, ...(v["base-url"] ? { baseUrl: v["base-url"] } : {}) }),
    actor: { kind: "agent", id: `eval-${model}`, model: recorded ? "recorded reply" : model, provider: recorded ? "fixtures/agent-evals (not an AI)" : `${provider} via zhinu eval`, onBehalfOf: "eval" },
    onEvents: (c, events) => !v.json && console.error(`· ${c.id}: ${events.filter((e) => e.type === "tool_call").length} tool calls`),
  });
  if (v.json) console.log(JSON.stringify(results, null, 2));
  else {
    const rows = resultsTable(recorded ? "recorded" : model, new Date().toISOString().slice(0, 10), results);
    console.log(`| date | model | case | result | steps | missing |\n|---|---|---|---|---|---|\n${rows}`);
    if (v.out) appendFileSync(v.out, `${rows}\n`);
  }
  return results.every((r) => r.pass) ? 0 : 1;
}
