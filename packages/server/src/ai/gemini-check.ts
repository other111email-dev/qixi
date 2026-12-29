/** A person's Gemini key, tried once before it is kept (Q0210). */
import type { AiOffered } from "@zhinu/core";
import { toolsForGoogle } from "@zhinu/agent";
import { type AiTarget, NO_ANSWER, said } from "./calls.ts";
import { geminiModels, geminiProblem, type GeminiProblem, mayPick } from "./gemini.ts";

export interface GeminiKey {
  model: string;
  models: AiOffered[];
  /** The key is right, but no model answered just now (a limit, or too busy). */
  unchecked: boolean;
}

/** What the check of a key ends with when the person went another way meanwhile. */
export const NOT_KEPT = "The key wasn't kept: another one was entered, or something else chosen, meanwhile";

/** A new key can take up to a minute to work (https://aistudio.google.com/docs/api-key): asked again until then. */
const NEW_KEY_MS = 75_000, STEP_MS = 5_000, ONE_MS = 40_000;
/** All the questions together, when Google is slow: then the key is kept, and said to be untried. A choice. */
const SLOW_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The list says whether Google knows the key, and costs nothing. One short question then shows what the list doesn't:
 * whether the key's project may use a model, and whether Google takes the tools that go with every message: without
 * them "ready" could be followed by a chat where nothing works. A model that is gone, busy, used up or refuses the tools gives way to the next.
 * `stop`: a newer key was entered meanwhile. Throws in plain words.
 */
export async function checkGemini(t: AiTarget, o: { stop?: () => boolean; wait?: (ms: number) => Promise<void>; now?: () => number; slowMs?: number } = {}): Promise<GeminiKey> {
  const now = o.now ?? Date.now, wait = o.wait ?? sleep;
  let left = o.slowMs ?? SLOW_MS;
  const ask = async (path: string, body?: unknown): Promise<{ text: string } | GeminiProblem> => {
    let res: Response, text: string;
    const began = performance.now();
    try {
      res = await t.fetch(`${t.baseUrl}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${t.key}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: "manual", signal: AbortSignal.timeout(Math.max(1, Math.min(ONE_MS, Math.ceil(left)))) });
      text = await res.text();
    } catch {
      return { kind: "busy", words: NO_ANSWER };
    } finally {
      left -= performance.now() - began;
    }
    return res.ok ? { text } : geminiProblem(res.status, text, said(text, t.key), now());
  };
  /** A key made a moment ago is unknown for up to a minute. */
  const patient = async (path: string, body?: unknown) => {
    for (let waited = 0; ; waited += STEP_MS) {
      const r = await ask(path, body);
      if (!("kind" in r) || r.kind !== "new" || waited >= NEW_KEY_MS) return r;
      await wait(STEP_MS);
      if (o.stop?.()) throw new Error(NOT_KEPT);
    }
  };

  const list = await patient("/models");
  if ("kind" in list) throw new Error(list.words);
  let models: AiOffered[];
  try {
    models = geminiModels(((JSON.parse(list.text) as { data?: { id?: unknown }[] }).data ?? []).flatMap((m) => (typeof m?.id === "string" && m.id.length <= 200 ? [{ id: m.id }] : [])));
  } catch {
    throw new Error(NO_ANSWER);
  }
  const pick = models.filter((m) => mayPick(m.id));
  if (!pick.length) throw new Error("Google knows this key, but gives it no Gemini model that Qixi can use. Make a new key on Google's page, in a new project");
  let first: string | undefined, refused: string | undefined;
  for (const m of pick.slice(0, 5)) {
    if (left <= 0) break;
    const r = await patient("/chat/completions", { model: m.id, messages: [{ role: "user", content: "Say OK, and use no tool." }], tools: toolsForGoogle() });
    if (!("kind" in r)) return { model: m.id, models, unchecked: false };
    if (r.kind === "gone") models = models.filter((x) => x !== m);
    // Not free with this key: the next. Used up or busy: the next too, and this one is what the chat begins with if none answers.
    else if (["minute", "day", "busy"].includes(r.kind)) first ??= m.id;
    else if (r.kind === "other") refused ??= r.words;
    else if (r.kind !== "none") throw new Error(r.words);
  }
  if (first === undefined && refused !== undefined) throw new Error(`Google knows this key, but doesn't take what Qixi sends with each message, so the chat wouldn't work. That is Qixi's to mend, not yours: tell whoever runs it. ${refused}`);
  if (first === undefined) throw new Error("Google knows this key, but none of the free Gemini models answers with it. Make a new key on Google's page, in a new project");
  return { model: first, models, unchecked: true };
}
