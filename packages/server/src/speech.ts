/**
 * Cloud speech-to-text (D0145): one adapter, plain HTTPS (`fetch`, no SDK),
 * the person's own key. Every provider here speaks OpenAI's
 * `/audio/transcriptions` form (multipart: file + model), so one request
 * shape covers them; a provider with another API gets its own branch here.
 *
 * Terms read 2026-11-20 (see D0145): OpenAI's API data isn't used for
 * training by default and transcriptions aren't kept for abuse monitoring;
 * Groq's services agreement forbids training on inputs and allows
 * customer apps for end users. Deepgram was left out: its terms couldn't
 * be read that night.
 *
 * `$ZHINU_SPEECH_ENDPOINTS` (JSON, id → base URL) points providers at stand-ins in tests.
 */
import type { SpeechProviderId, SpokenWord, VoiceStatus } from "@zhinu/core";
import { safeHost } from "@zhinu/core";

export const SPEECH_PROVIDERS: VoiceStatus["providers"] = [
  { id: "openai", label: "OpenAI speech-to-text", host: "api.openai.com", defaultModel: "gpt-4o-mini-transcribe", note: "Your OpenAI API key. OpenAI says API audio isn't used for training unless you opt in; costs a little per minute." },
  { id: "groq", label: "Groq (Whisper large v3 turbo)", host: "api.groq.com", defaultModel: "whisper-large-v3-turbo", note: "Your Groq API key. Groq's agreement says inputs aren't used for training; free tier available." },
  { id: "openai-compatible", label: "Other OpenAI-compatible server", host: "", defaultModel: "whisper-1", note: "Any server with /v1/audio/transcriptions (e.g. a Whisper server on another computer). Key optional." },
];

const BASE: Record<SpeechProviderId, string> = { openai: "https://api.openai.com/v1", groq: "https://api.groq.com/openai/v1", "openai-compatible": "" };

function endpoints(): Partial<Record<SpeechProviderId, string>> {
  try {
    return JSON.parse(process.env.ZHINU_SPEECH_ENDPOINTS ?? "{}") as Partial<Record<SpeechProviderId, string>>;
  } catch {
    return {};
  }
}

export function speechBase(provider: SpeechProviderId, baseUrl?: string): string {
  return (endpoints()[provider] ?? (provider === "openai-compatible" ? baseUrl ?? "" : BASE[provider])).replace(/\/+$/, "");
}

/** The host audio goes to (what the person is asked about and the session map shows). */
export function speechHost(provider: SpeechProviderId, baseUrl?: string): string {
  return provider === "openai-compatible" ? (safeHost(baseUrl) ?? "") : SPEECH_PROVIDERS.find((p) => p.id === provider)!.host;
}

const EXT = (mime: string) => (mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : mime.includes("mp4") ? "m4a" : "webm");

/** Send one clip; returns its text. Errors never contain the key. */
export async function transcribeCloud(o: { provider: SpeechProviderId; model: string; baseUrl?: string; language?: string; key?: string; words?: boolean }, audio: Buffer, mime: string, timeoutMs = 60_000): Promise<{ text: string; language: string; seconds: number; words?: SpokenWord[] }> {
  const base = speechBase(o.provider, o.baseUrl);
  if (!base) throw new Error("No server set for the OpenAI-compatible speech provider");
  if (!o.key && o.provider !== "openai-compatible") throw new Error(`No API key set for ${o.provider}`);
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: mime.split(";")[0] || "audio/webm" }), `clip.${EXT(mime)}`);
  form.append("model", o.model);
  // Word times (D0165): OpenAI's form gives them with verbose_json for Whisper models only (gpt-4o-*-transcribe refuse it).
  const timed = !!o.words && /whisper/i.test(o.model);
  form.append("response_format", timed ? "verbose_json" : "json");
  if (timed) form.append("timestamp_granularities[]", "word");
  if (o.language) form.append("language", o.language);
  const started = Date.now();
  const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", body: form, headers: o.key ? { authorization: `Bearer ${o.key}` } : {}, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) }).catch((e: Error) => {
    throw new Error(`Couldn't reach ${safeHost(base) ?? "the speech server"}: ${e.message}`);
  });
  // Whoever speaks said yes to this address, not to one behind it (Q0420).
  if (res.status >= 300 && res.status < 400) throw new Error(`${safeHost(base)} sends the recording on to another address, and Qixi doesn't follow it there: enter the address that it sends to`);
  const body = await res.text();
  if (!res.ok) {
    let msg = body.slice(0, 200);
    try {
      const e = (JSON.parse(body) as { error?: { message?: string } | string }).error;
      if (typeof e === "string") msg = e;
      else if (e?.message) msg = e.message;
    } catch {
      /* not JSON */
    }
    if (o.key) msg = msg.split(o.key).join("•••");
    throw new Error(`${safeHost(base)} said ${res.status}${res.status === 401 ? " (check the API key)" : ""}: ${msg}`);
  }
  const j = JSON.parse(body) as { text?: string; language?: string; duration?: number; words?: { word?: unknown; start?: unknown; end?: unknown }[] };
  const words = Array.isArray(j.words) ? j.words.flatMap((w) => (typeof w.word === "string" && typeof w.start === "number" && typeof w.end === "number" && w.word.trim() ? [{ word: w.word.trim(), start: w.start, end: w.end }] : [])) : [];
  return { text: (j.text ?? "").trim(), language: j.language ?? o.language ?? "", seconds: j.duration ?? (Date.now() - started) / 1000, ...(words.length ? { words } : {}) };
}
