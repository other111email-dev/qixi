/**
 * Google's Gemini with a person's own key (Q0210): where it answers, which model Qixi picks, and what goes wrong, in
 * plain words. Reached through Google's OpenAI-compatible address, so the chat's provider is the usual one.
 *
 * The facts are from Google's pages, read 2026-12-29. What they don't say is marked FITTED: it only makes words or
 * waits better, and nothing depends on it.
 */
import type { AiOffered } from "@zhinu/core";

/** https://aistudio.google.com/docs/openai. QIXI_GEMINI_URL: a stand-in for tests; `ai.mine` says so when it is set. */
const GOOGLE = "https://generativelanguage.googleapis.com/v1beta/openai";
export const geminiUrl = (): string => (process.env["QIXI_GEMINI_URL"] || GOOGLE).replace(/\/+$/, "");
export const isGoogle = (baseUrl: string | undefined): boolean => !!baseUrl && [GOOGLE, geminiUrl()].includes(baseUrl.replace(/\/+$/, ""));

/**
 * The models Qixi picks from, the first one that a key has and that answers. All take tools and pictures. `free`: "Free
 * of charge" in and out on the free tier (https://aistudio.google.com/docs/pricing; tools and pictures:
 * https://aistudio.google.com/docs/models and its page for each of the first three).
 * The order is a choice, by Google's own words: Helium "speed and efficiency for high-volume workloads", Hydrogen
 * "speed and efficiency for everyday coding and agentic workflows"; nobody here has measured them.
 */
export const GEMINI_MODELS: readonly { id: string; name: string; free: boolean }[] = [
  { id: "gemini-helium", name: "Gemini Helium", free: true },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", free: true },
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", free: true },
  { id: "gemini-3.6-flash", name: "Gemini 3.6 Flash", free: true },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", free: true },
  // "Not available on the Free tier": in the list for whoever pays, never picked by Qixi.
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon (paid)", free: false },
  { id: "gemini-4-neon", name: "Gemini 4 Neon (paid)", free: false },
];

/** What of a key's list the chat can use, best first. Google may write "models/…" before a name (its page doesn't say). */
export function geminiModels(offered: readonly { id: string }[]): AiOffered[] {
  const ids = new Set(offered.map((m) => m.id.replace(/^models\//, "")));
  const known = GEMINI_MODELS.filter((m) => ids.has(m.id)).map(({ id, name }) => ({ id, name }));
  if (known.some((k) => isFree(k.id))) return known;
  // Some year none of the table's is left: Google's own order then, without those that aren't for a chat by their name (FITTED).
  const others = [...ids].filter((id) => /^gemini-/.test(id) && !known.some((k) => k.id === id) && !/live|tts|audio|image|banana|omni|embedding|transcribe|robotics|decision|computer/.test(id));
  return [...others.map((id) => ({ id, name: id })), ...known];
}
const isFree = (id: string) => GEMINI_MODELS.some((m) => m.id === id && m.free);
/** What Qixi may pick by itself: never one that costs. */
export const mayPick = (id: string): boolean => isFree(id) || !GEMINI_MODELS.some((m) => m.id === id);

export interface GeminiProblem {
  kind: "key" | "new" | "check" | "account" | "money" | "place" | "gone" | "minute" | "day" | "none" | "busy" | "other";
  /** For the person, whole sentences. */
  words: string;
  /** Google said in how many ms to ask again. */
  waitMs?: number;
}

/** How long until Google's day starts again: "Requests per day (RPD) quotas reset at midnight Pacific time" (/docs/rate-limits). */
export function untilPacificMidnight(now: number): string {
  const hours = Math.round((pacificMidnight(now) - now) / 3_600_000);
  return hours < 1 ? "in less than an hour" : hours === 1 ? "in about an hour" : `in about ${hours} hours`;
}
/** When that is (to the minute; an hour off on the two days a year the clocks change). */
export function pacificMidnight(now: number): number {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(now));
  const n = (t: string) => Number(p.find((x) => x.type === t)!.value);
  return now + (24 * 60 - n("hour") * 60 - n("minute")) * 60_000;
}

/**
 * What an answer that isn't one means. By its HTTP status and the code names of https://aistudio.google.com/docs/troubleshooting
 * and /docs/api-errors; the words looked for in messages (an unknown key's 400, the place, "PerDay", "retry in 34s",
 * "limit: 0") are FITTED to what people report of this address, since no page shows its error bodies.
 * `why`: Google's own reason, already without the key.
 */
export function geminiProblem(status: number, body: string, why: string, now: number): GeminiProblem {
  if (status === 401) return { kind: "new", words: "Google doesn't know this key. Copy it again with Google's copy button, so that all of it comes along. A key made just now can take a minute to work" };
  if (status === 400 && /API_KEY_INVALID|api key (not valid|expired|not found)|invalid api key/i.test(body)) return { kind: "key", words: "Google doesn't know this key. Copy it again with Google's copy button, so that all of it comes along" };
  if (/location is not supported|not available in your (country|region)/i.test(body)) return { kind: "place", words: "Google doesn't offer Gemini where this Qixi runs. What counts is where Qixi's computer is, not where you are. Pick another AI" };
  if (/FREE_TIER_VERIFICATION_REQUIRED/.test(body)) return { kind: "check", words: "Google wants to check first that you are a person. On Google's page for keys, open Projects, choose Verify project and follow it with your phone. Then try again here" };
  if (status === 402) return { kind: "money", words: "The credit paid for this key is used up. Add some at Google, or use a key of a project without billing, which is free" };
  if (status === 403 && /leaked/i.test(body)) return { kind: "key", words: "Google has blocked this key because it was seen in public. Make a new one on Google's page" };
  if (status === 403) return { kind: "account", words: `Google knows this key, but its project may not use Gemini. On Google's page, make a new key and let it make a new project for it${why ? `. Google says: ${why}` : ""}` };
  if (status === 404) return { kind: "gone", words: "Google doesn't have this model any more" };
  if (status === 429) {
    const said = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body) ?? /retry in (\d+(?:\.\d+)?)s/i.exec(body);
    const wait = said ? { waitMs: Math.ceil(Number(said[1]) * 1000) } : {};
    if (/\blimit: 0\b/.test(body)) return { kind: "none", words: "This model isn't free with your key. Tap the AI's name at the message box and pick another model" };
    if (/PerDay|quota_exceeded|per day|daily/i.test(body)) return { kind: "day", words: `Google's limit for today is reached for this model. It goes on ${untilPacificMidnight(now)}, at midnight in California` };
    if (/PerMinute|rate_limit_exceeded|per minute/i.test(body)) return { kind: "minute", words: "That was more than Google gives in one minute. Wait a minute, then send it again", ...wait };
    return { kind: "minute", words: `Google's limit is reached for now. Wait a minute and send it again. If it says so again, today's is used up, and it goes on ${untilPacificMidnight(now)}`, ...wait };
  }
  if (status >= 500) return { kind: "busy", words: "Gemini is too busy just now. Try again in a minute" };
  return { kind: "other", words: `Google couldn't take that${why ? `: ${why}` : ` (${status})`}` };
}
