/** What a room, which many read, is told when an AI couldn't answer (Q0220): what it means, never a service's own words. */
import { expect, it } from "vitest";
import { callingFetch } from "./calls.ts";
import { askOnce, roomWords } from "./say.ts";

const said = (m: string) => roomWords(new Error(m), "Ben");

it("tells what a refusal means, by the sentences of calls.ts, host.ts and Q0210's for Google", () => {
  for (const [m, words] of [
    ["The AI can't be reached just now: the service refused its key: org-Secret", /^The service refused its key$/],
    ["Google doesn't know this key. Copy it again with Google's copy button", /^The service refused its key$/],
    ["Google knows this key, but its project may not use Gemini. Google says: project-secret", /^The service refused its key$/],
    ["The credit paid for this key is used up. Add some at Google", /no credit left/],
    ["That was more than Google gives in one minute. Wait a minute, then send it again", /only so often/],
    ["Google's limit for today is reached for this model. It goes on at 09:00", /only so often/],
    ["Google didn't answer. Try again in a minute", /can't be reached/],
    ["Google doesn't offer Gemini where this Qixi runs. What counts is where", /doesn't answer from where this Qixi runs$/],
    ["Google wants to check first that you are a person.", /wants to check first/],
    ["Google doesn't have this model any more. Qixi uses x from now on: send your message again", /another one now: call it again$/],
    ["This model isn't free with your key. Pick another model", /doesn't have this model, or not for this key/],
    ["Gemini is too busy just now. Try again in a minute", /too busy/],
    ["You have used up today's AI credits for House Sonnet. Above the chat it says when", /^Ben has used up today's AI credits for this AI$/],
    ["it can't be reached (ECONNRESET)", /no internet here/],
  ] as const) expect(said(m), m).toMatch(words);
});

it("what it doesn't know stays out of the room", () => {
  for (const m of ["org-Ben-Private may not do this", "Google couldn't take that: project 1234567", ""]) expect(said(m)).toBe("It couldn't answer. Ben can ask the same AI in a chat of their own, which says why");
  expect(roomWords("no error at all", "Ben")).toMatch(/^It couldn't answer/);
});

it("a room's question waits once for Google's next minute, not until the room has given it up", async () => {
  const waited: number[] = [];
  let asked = 0;
  const minute = JSON.stringify([{ error: { code: 429, message: "Please retry in 40s.", details: [{ violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] }, { retryDelay: "40s" }] } }]);
  const google = (async () => (asked++, new Response(minute, { status: 429 }))) as unknown as typeof fetch;
  const f = callingFetch({ turn: "t", reasons: true, room: () => undefined, used: undefined, state: () => undefined, target: () => ({ where: "compat", baseUrl: "https://x.invalid", key: "k", gemini: true, fetch: google }), wait: async (ms) => void waited.push(ms) });
  const e = await askOnce(false, "gemini-x", { fetch: f }, { system: "s", text: "t", tokens: 10, signal: new AbortController().signal }).then(() => undefined, (x: Error & { status?: number }) => x);
  expect([asked, waited]).toEqual([2, [40_500]]);
  expect(e!.status).toBe(429);
  expect(roomWords(e, "Ben")).toMatch(/only so often/);
  // A chat has more patience.
  await f("http://x.invalid/v1/chat/completions", { method: "POST", body: "{}" }).catch(() => undefined);
  expect(waited).toHaveLength(4);
});
