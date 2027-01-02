/**
 * Claude through the official Anthropic SDK (Apache-2.0), an optional cloud
 * provider (D0009, D0025). Credentials are the SDK's own: ANTHROPIC_API_KEY,
 * ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile. Zhinü never stores or
 * asks for keys, and they never reach the browser.
 *
 * Request shape for Claude 5 models: adaptive thinking is always on (no
 * `thinking` param), effort is set explicitly, tool_choice stays "auto",
 * and the reply's content goes back into the history unchanged so preserved
 * thinking stays valid. Server-side fallbacks are on by default: if the
 * model declines a request, the API retries it on a fallback model, and we
 * tell the user when that happens.
 *
 * Tools (Qixi Q0091): a small set goes with every request; what `find_tools` loads is added at the end of `tools`
 * with `defer_loading` and named by a `tool_reference` in its result. The API shows the model its definition there,
 * so neither the prompt cache nor the thinking before it is lost.
 *
 * The SDK loads with the first message, not with the server: it holds about 4.5 MB, and most people use
 * another provider.
 */
import type Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { ModelAccess } from "../agent.ts";
import { ChatTools, FIND_TOOLS, FREE_STEPS, type WireTool } from "../tool-search.ts";
import { Standing } from "./standing.ts";
import { type ChatImage, type ChatModel, cutShort, sentOn, takenBack, type TurnContext, WrittenTokens } from "./types.ts";

export interface AnthropicOptions {
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Server-side fallbacks (default on, for models that support them). */
  fallbacks?: boolean;
  /** Reached through the server's own code, which adds the key and counts (agent.ts). */
  access?: ModelAccess;
}

/** Models that accept the server-side fallback beta. */
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-fable-5-1", "claude-sonnet-5-5"]);

/** Whether credentials are in the environment. A profile from `ant auth login` is only found on the first request. */
export function anthropicCredentials(): "env" | "profile-or-none" {
  return process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN ? "env" : "profile-or-none";
}

const defined = (t: WireTool): Anthropic.Beta.BetaTool => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema });

export class AnthropicModel implements ChatModel {
  private history: BetaMessageParam[] = [];
  private readonly tools = new ChatTools({ byCall: false });
  private readonly standing = new Standing();
  private client: Anthropic | undefined;
  private opts: AnthropicOptions;

  constructor(opts: AnthropicOptions) {
    this.opts = opts;
  }

  reset() {
    this.history = [];
    this.tools.reset();
    this.standing.reset();
  }

  async send(text: string, ctx: TurnContext, images: ChatImage[] = []): Promise<void> {
    const via = this.opts.access;
    // With `via` nothing comes from the environment: the server's code puts the key in, and tries again by itself.
    const client = (this.client ??= new (await import("@anthropic-ai/sdk")).default(via ? { apiKey: "added-by-qixi", authToken: null, baseURL: "http://server-ai.invalid", fetch: via.fetch, maxRetries: 0 } : { fetchOptions: { redirect: "manual" } }));
    ctx.signal.throwIfAborted(); // stopped before it began: not kept
    const before = this.history.length, putBack = this.standing.mark();
    const toolsBack = this.tools.mark();
    const note = this.standing.before(ctx, this.tools.begin(ctx.tools));
    // Images before the text, as Anthropic recommends (D0074).
    const said = [...(note ? [{ type: "text" as const, text: note }] : []), { type: "text" as const, text }];
    this.history.push({ role: "user", content: images.length || note ? [...images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.data } })), ...said] : text });
    const fallbacks = (this.opts.fallbacks ?? true) && FALLBACK_MODELS.has(this.opts.model);
    const written = new WrittenTokens(ctx.tokens);
    let free = ctx.tokens === undefined ? FREE_STEPS : 0, most = 0;
    for (let step = 0; step < ctx.maxSteps + most; step++) {
      if (written.left < 1) return ctx.emit(cutShort("tokens", ctx.tokens));
      const res = await client.beta.messages.create(
        {
          model: this.opts.model,
          max_tokens: Math.min(16000, written.left),
          // Kept in the API's cache for the next call (prompt caching): a chat sends its long instructions and tools, and
          // all that was said, with every step. The first mark ends what every chat has in common.
          system: [{ type: "text" as const, text: this.standing.system, cache_control: { type: "ephemeral" as const } }],
          cache_control: { type: "ephemeral" as const },
          messages: this.history,
          tools: [...this.tools.small.map(defined), ...this.tools.loaded.map((t) => ({ ...defined(t), defer_loading: true }))],
          tool_choice: { type: "auto" },
          ...(!via || via.effort ? { output_config: { effort: this.opts.effort ?? "medium" } } : {}),
          ...(fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { signal: ctx.signal },
      ).catch((e: unknown) => {
        // The server's own words (a limit reached, no answer), which the SDK wraps as a connection error.
        const why = via && (e as { cause?: unknown }).cause;
        const err = why instanceof Error ? why : (sentOn((e as { status?: number }).status, (e as { headers?: Headers }).headers?.get?.("location"), process.env.ANTHROPIC_BASE_URL) ?? e);
        if (step === 0 && takenBack(err)) {
          this.history.length = before;
          putBack();
          toolsBack();
        }
        throw err;
      });
      written.wrote(res.usage?.output_tokens, res.content);
      if (res.usage) ctx.usage?.({ input: (res.usage.input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0), output: res.usage.output_tokens ?? 0 });
      // Unchanged, so thinking blocks stay valid for the next request.
      // An answer without anything in it isn't kept: the API refuses a conversation that has one.
      if (res.content.length) this.history.push({ role: "assistant", content: res.content as Extract<BetaMessageParam["content"], unknown[]> });
      if (res.model !== this.opts.model) ctx.emit({ type: "info", text: `Answered by fallback model ${res.model}.` });
      for (const b of res.content) if (b.type === "text" && b.text) ctx.emit({ type: "text", text: b.text });

      if (res.stop_reason === "refusal") {
        ctx.emit(cutShort("declined"));
        return;
      }
      if (res.stop_reason === "pause_turn") continue; // the API paused a long turn; send again to resume
      if (res.stop_reason !== "tool_use") {
        if (res.stop_reason === "max_tokens" || res.stop_reason === "model_context_window_exceeded") ctx.emit(written.left < 1 ? cutShort("tokens", ctx.tokens) : cutShort("long"));
        return;
      }
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [], beside: string[] = [];
      let onlyFound = true;
      for (const b of res.content) {
        if (b.type !== "tool_use") continue;
        if (b.name !== FIND_TOOLS) onlyFound = false;
        ctx.emit({ type: "tool_call", id: b.id, name: b.name, args: b.input });
        const r = await this.tools.run(b.name, b.input, ctx);
        ctx.emit({ type: "tool_result", id: b.id, text: r.text, isError: r.isError });
        if (r.loaded) {
          // References stand alone in their result (the documented form); a name that wasn't found is said after the results.
          results.push({ type: "tool_result", tool_use_id: b.id, content: r.loaded.map((t) => ({ type: "tool_reference" as const, tool_name: t.name })) });
          const rest = r.text.replace(/^Loaded: [^.]*\. ?/, "");
          if (rest) beside.push(rest);
          continue;
        }
        // A tool's pictures (D0308) go in its result, before the words, so the model sees what the text describes.
        const content = r.images?.length ? [...r.images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.mediaType, data: i.data } })), { type: "text" as const, text: r.text }] : r.text;
        results.push({ type: "tool_result", tool_use_id: b.id, content, ...(r.isError ? { is_error: true } : {}) });
      }
      this.tools.settle();
      this.history.push({ role: "user", content: [...results, ...(beside.length ? [{ type: "text" as const, text: `[${FIND_TOOLS}] ${beside.join(" ")}` }] : [])] });
      if (onlyFound && free > 0) free--, most++;
    }
    ctx.emit(cutShort("steps", ctx.maxSteps));
  }
}
