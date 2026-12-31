/**
 * One question to a person's AI, in words only and with no tool in the request (Q0220): what an AI in a shared room is
 * asked. The `fetch` is Q0080's, so the key, who may, the limits and the counting are the same as for that person's chat.
 */
import type { ModelAccess } from "@zhinu/agent";
import { AiRefusal, type Asked } from "./calls.ts";

export interface Question {
  system: string;
  text: string;
  tokens: number;
  signal: AbortSignal;
}

/** A room gives an answer up after 120 seconds (MEMBER_LIMITS): time for one wait until Google's next minute, and to answer after it. */
const PATIENCE_MS = 65_000;

export async function askOnce(claude: boolean, model: string, access: Pick<ModelAccess, "fetch" | "effort">, q: Question): Promise<{ text: string; model: string; cut?: boolean }> {
  const post = async (path: string, body: object) => {
    const init: RequestInit & Asked = { method: "POST", body: JSON.stringify(body), signal: q.signal, patience: PATIENCE_MS };
    const res = await access.fetch(`http://server-ai.invalid${path}`, init);
    return { ok: res.ok, body: (await res.json()) as Record<string, unknown> };
  };
  if (claude) {
    // The beta address, as the chat uses it: `output_config` is taken there.
    const { body } = await post("/v1/messages?beta=true", { model, max_tokens: q.tokens, system: q.system, messages: [{ role: "user", content: q.text }], ...(access.effort ? { output_config: { effort: "medium" } } : {}) });
    const b = body as { model?: unknown; stop_reason?: unknown; content?: { type?: unknown; text?: unknown }[] };
    if (b.stop_reason === "refusal") throw new AiRefusal("The model declined to answer this");
    const text = (Array.isArray(b.content) ? b.content : []).map((c) => (c?.type === "text" && typeof c.text === "string" ? c.text : "")).join("");
    return { text, model: typeof b.model === "string" ? b.model.slice(0, 200) : model, ...(b.stop_reason === "max_tokens" ? { cut: true } : {}) };
  }
  const ask = (most: object) => post("/v1/chat/completions", { model, messages: [{ role: "system", content: q.system }, { role: "user", content: q.text }], stream: false, ...most });
  // OpenAI's newer models take only the first name, other services know only the older one and say so (calls.ts).
  let r = await ask({ max_completion_tokens: q.tokens });
  if (!r.ok) r = await ask({ max_tokens: q.tokens });
  if (!r.ok) throw new AiRefusal("This AI couldn't take the question");
  const c = (r.body as { choices?: { message?: { content?: unknown }; finish_reason?: unknown }[] }).choices?.[0];
  return { text: typeof c?.message?.content === "string" ? c.message.content : "", model, ...(c?.finish_reason === "length" ? { cut: true } : {}) };
}

/**
 * Why an AI didn't answer, for a room that many read. A service's own words stay out: they may name an account, an
 * organisation or an address. What they mean is told, by the words of calls.ts and host.ts (and Q0210's for Google).
 * `who`: whose account it is.
 */
export function roomWords(e: unknown, who: string): string {
  const m = e instanceof Error ? e.message : "";
  const says: [RegExp, string][] = [
    [/^You have used up (.*) for /, `${who} has used up $1 for this AI`], [/used up for this month, by everyone/, "It is used up for this month, by everyone together"],
    [/hasn't said OK to that/, `${who} hasn't said OK yet to what they write going there. They do in a chat of their own with it, or in Your account`],
    [/refused its key|(doesn't know|blocked) this key|knows this key, but/, "The service refused its key"],
    [/credit|billing|quota|spend|can't pay/i, "Its account at the service has no credit left, or reached a limit there"],
    [/rate.?limit|\(429\)|limit (is|for)|too many requests|in one minute/i, "Its service lets it answer only so often. Try again later"],
    [/overloaded|too busy|\(5\d\d\)/i, "Its service is too busy just now. Try again in a minute"],
    [/didn't answer(?! this)|nothing answers at its address|its address isn't found|can't be reached/, "Its service can't be reached: no internet here, or the service is away"],
    [/Qixi uses .* from now on/, "Its service doesn't have that model any more. It has another one now: call it again"],
    [/doesn't have this model|isn't free with your key/, "Its service doesn't have this model, or not for this key"], [/too long/, "The messages here are too long for it"],
    [/where this Qixi runs/, "Its service doesn't answer from where this Qixi runs"], [/wants to check first/, "Its service wants to check first whose key it is"],
    [/declined to answer/, "The model declined to answer this"], [/isn't open to|isn't there any more|isn't here any more/, `${who} doesn't have this AI any more`],
    [/still answering you/, `It has too many questions of ${who} waiting. Try again in a minute`],
  ];
  const [r, words] = says.find(([p]) => p.test(m)) ?? [];
  return r ? words!.replace("$1", r.exec(m)![1] ?? "") : `It couldn't answer. ${who} can ask the same AI in a chat of their own, which says why`;
}
