/**
 * Local and open-weight models through the OpenAI-compatible chat API, which
 * Ollama, llama.cpp (llama-server), vLLM and LM Studio all serve (D0009, D0025).
 * Plain fetch: no SDK, works fully offline against a local server.
 *
 * Tools (Qixi Q0091): a small set goes with every request; what `find_tools` loads comes as words in its result and
 * runs through `call_tool`, so what a server has already read of the conversation stays as it was.
 */
import { ChatTools, definitionsText, FIND_TOOLS, FREE_STEPS, type ToolAnswer } from "../tool-search.ts";
import { googleTool } from "./plain-schema.ts";
import { Standing } from "./standing.ts";
import { type ChatImage, type ChatModel, cutShort, sentOn, takenBack, type TurnContext, WrittenTokens } from "./types.ts";

export interface OpenAICompatOptions {
  /** e.g. http://localhost:11434/v1 (Ollama), http://localhost:8080/v1 (llama.cpp) */
  baseUrl: string;
  model: string;
  /** Only for hosted endpoints; local servers don't need one. Never sent to the browser. */
  apiKey?: string;
  /** What messages call the server instead of its address (a server AI's people never see that). */
  name?: string;
  /** Google's service (Qixi Q0210): it gets the tools' arguments in plainer words. */
  google?: boolean;
  /** Instead of the global fetch (agent.ts, ModelAccess). */
  fetch?: typeof fetch;
}

/** OpenAI's multimodal user content: text and image_url parts (images as data: URLs, D0074). */
type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type Msg =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[]; extra_content?: unknown }
  | { role: "tool"; tool_call_id: string; content: string };
/**
 * Goes back as it came, with whatever else a service put in it: Google's `extra_content.google.thought_signature` is on the first
 * call of each step, and without it the next request is refused (Qixi Q0210; https://aistudio.google.com/docs/thought-signatures).
 */
interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export class OpenAICompatModel implements ChatModel {
  private history: Msg[] = [];
  private readonly tools = new ChatTools({ byCall: true });
  private readonly standing = new Standing();
  private opts: OpenAICompatOptions;
  /** The server refused images once (the model has no vision): send text only from then on. */
  private noVision = false;
  /** The server refused tools once (e.g. Ollama's "does not support tools"): words only from then on (D0494). */
  private noTools = false;

  /** Another model of the same service goes on with this conversation (Qixi Q0210). */
  goOnWith(model: string, fetcher: typeof fetch | undefined) {
    this.opts = { ...this.opts, model, ...(fetcher ? { fetch: fetcher } : {}) };
  }

  callsTools(): boolean {
    return !this.noTools;
  }

  constructor(opts: OpenAICompatOptions) {
    this.opts = opts;
  }

  reset() {
    this.history = [];
    this.tools.reset();
    this.standing.reset();
  }

  async send(text: string, ctx: TurnContext, images: ChatImage[] = []): Promise<void> {
    if (images.length && this.noVision) ctx.emit({ type: "info", text: "This model can't see images; it got the description in words only." });
    ctx.signal.throwIfAborted(); // stopped before it began: not kept
    const before = this.history.length, putBack = this.standing.mark();
    const toolsBack = this.tools.mark();
    const note = this.standing.before(ctx, this.tools.begin(ctx.tools));
    if (note) text = `${note}\n\n${text}`;
    const withImages = images.length > 0 && !this.noVision;
    // A model that can't see is told so, so it doesn't answer as if it had looked (D0144).
    const blind = `${text}\n\n(${images.length > 1 ? `${images.length} images were` : "An image was"} attached that you can't see: you have only the words above.)`;
    this.history.push({ role: "user", content: withImages ? [{ type: "text", text }, ...images.map((i): Part => ({ type: "image_url", image_url: { url: `data:${i.mediaType};base64,${i.data}` } }))] : images.length ? blind : text });
    let tools = this.noTools ? [] : this.tools.small.map((t) => (this.opts.google ? googleTool(t) : { type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
    const written = new WrittenTokens(ctx.tokens);
    let free = ctx.tokens === undefined ? FREE_STEPS : 0, most = 0, did = false;
    // OpenAI's newer models take only the first name, other services know only the older one and say so (as in the server's say.ts).
    let cap = "max_completion_tokens";
    // Whoever carries the call may have to wait before it can be made: said in the chat.
    const waiting = (words: string) => ctx.emit({ type: "info", text: words });
    for (let step = 0; step < ctx.maxSteps + most; step++) {
      if (written.left < 1) return ctx.emit(cutShort("tokens", ctx.tokens));
      const res = await (this.opts.fetch ?? fetch)(`${this.opts.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(this.opts.apiKey ? { authorization: `Bearer ${this.opts.apiKey}` } : {}) },
        body: JSON.stringify({ model: this.opts.model, messages: [{ role: "system", content: this.noTools ? this.standing.system : [this.standing.system, this.tools.inWords].filter(Boolean).join("\n\n") }, ...this.history], ...(tools.length ? { tools } : {}), ...(ctx.tokens === undefined ? {} : { [cap]: written.left }), stream: false }),
        signal: ctx.signal,
        redirect: "manual",
        waiting,
      } as RequestInit).catch((e: unknown) => {
        if (step === 0 && takenBack(e)) {
          this.history.length = before;
          putBack();
          toolsBack();
        }
        throw e;
      });
      const on = sentOn(res.status, res.headers.get("location"), res.url || undefined);
      if (on) throw on;
      if (!res.ok) {
        const err = (await res.text()).slice(0, 300);
        // A model without vision: Ollama, llama.cpp and vLLM refuse image parts with a 4xx naming images/vision/multimodal. Retry with words only.
        const last = this.history.at(-1);
        if (step === 0 && withImages && res.status >= 400 && res.status < 500 && /image|vision|multimodal|mmproj/i.test(err) && last?.role === "user" && Array.isArray(last.content)) {
          this.noVision = true;
          last.content = blind;
          ctx.emit({ type: "info", text: "This model can't see images; it got the description in words only." });
          step--;
          continue;
        }
        if (ctx.tokens !== undefined && cap !== "max_tokens" && res.status >= 400 && res.status < 500 && /max_completion_tokens/i.test(err)) {
          cap = "max_tokens";
          step--;
          continue;
        }
        // A model without tool calling (Ollama: "… does not support tools"): retry in words only, and say so once.
        if (tools.length && res.status >= 400 && res.status < 500 && /(does not|doesn't|not) support (tools|tool[ _-]?(use|calling|calls))|tools? (are|is) not supported/i.test(err)) {
          this.noTools = true;
          tools = [];
          ctx.emit({ type: "info", text: "This model can't call tools: it answers in words only (no cards, no edits)." });
          step--;
          continue;
        }
        throw new Error(`${this.opts.name ?? this.opts.baseUrl} answered ${res.status}: ${err}`);
      }
      const body = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[]; extra_content?: unknown }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      if (body.usage) ctx.usage?.({ input: body.usage.prompt_tokens ?? 0, output: body.usage.completion_tokens ?? 0 });
      const choice = body.choices?.[0];
      written.wrote(body.usage?.completion_tokens, choice?.message);
      const { content, tool_calls, extra_content } = choice?.message ?? {};
      const short = tool_calls?.length ? undefined : choice?.finish_reason === "length" ? cutShort("long") : choice?.finish_reason === "content_filter" ? cutShort("declined") : undefined;
      // Nothing to show and nothing to do: said, and not kept, or the next question would carry an empty answer.
      if (!content?.trim() && !tool_calls?.length) {
        if (short && !did && choice?.finish_reason === "length") return ctx.emit(short);
        const name = this.opts.name ?? "the model";
        // What its tools did stands: asked again at once, it would be done twice.
        throw new Error(did ? `Done, but ${name} said nothing about it. Look at the design before you ask again.` : `${name.replace(/^./, (c) => c.toUpperCase())} gave no answer. Ask again.`);
      }
      this.history.push({ role: "assistant", content: content ?? null, ...(tool_calls?.length ? { tool_calls } : {}), ...(extra_content ? { extra_content } : {}) });
      if (content) ctx.emit({ type: "text", text: content });
      if (!tool_calls?.length) return void (short && ctx.emit(short));
      let onlyFound = true;
      for (const call of tool_calls) {
        let args: unknown;
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          args = undefined;
        }
        // The chat, the answer check and the history of changes see the tool that is meant, not `call_tool`.
        const meant = this.tools.meant(call.function.name, args);
        if (meant.name !== FIND_TOOLS) onlyFound = false;
        ctx.emit({ type: "tool_call", id: call.id, name: meant.name, args: meant.args });
        const r: ToolAnswer = args === undefined ? { text: "Error: arguments were not valid JSON", isError: true } : await this.tools.run(meant.name, meant.args, ctx);
        if (!r.isError && meant.name !== FIND_TOOLS) did = true;
        ctx.emit({ type: "tool_result", id: call.id, text: r.text, isError: r.isError });
        // Tool messages carry text only here (local and open-weight servers differ on images in them): a tool's
        // pictures (D0308) are left out, and its text already says what the picture shows (hard rule 1).
        this.history.push({ role: "tool", tool_call_id: call.id, content: r.loaded ? `${r.text}\n\n${definitionsText(r.loaded)}` : r.images?.length ? `${r.text}\n(A picture came with this result; this model gets the words only.)` : r.text });
      }
      this.tools.settle();
      if (onlyFound && free > 0) free--, most++;
    }
    ctx.emit(cutShort("steps", ctx.maxSteps));
  }
}

/** Is a local model server answering? Lists its models if so. */
export async function probeOpenAICompat(baseUrl: string, apiKey?: string): Promise<{ ok: boolean; models: string[]; error?: string }> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { headers: apiKey ? { authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(1500), redirect: "manual" });
    const on = sentOn(res.status, res.headers.get("location"), res.url || undefined);
    if (on) return { ok: false, models: [], error: on.message };
    if (!res.ok) return { ok: false, models: [], error: `answered ${res.status}` };
    const body = (await res.json()) as { data?: { id: string }[] };
    return { ok: true, models: (body.data ?? []).map((m) => m.id) };
  } catch (e) {
    return { ok: false, models: [], error: (e as Error).message };
  }
}
