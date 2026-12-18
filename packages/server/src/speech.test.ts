/** Cloud speech-to-text word times (D0165): asked for only from Whisper models, read back when given. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { transcribeCloud } from "./speech.ts";

let base = "", form = "";
const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    form = Buffer.concat(chunks).toString("latin1");
    const timed = form.includes("verbose_json");
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ text: " this one ", language: "en", ...(timed ? { words: [{ word: " this", start: 0.1, end: 0.4 }, { word: "one", start: 0.5, end: 0.8 }, { word: 3 }] } : {}) }));
  });
});
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => void server.close());

describe("transcribeCloud word times", () => {
  it("asks a Whisper model for word times and returns the well-formed ones", async () => {
    const r = await transcribeCloud({ provider: "openai-compatible", baseUrl: base, model: "whisper-1", words: true }, Buffer.from("x".repeat(2000)), "audio/webm");
    expect(form).toContain("verbose_json");
    expect(form).toContain("timestamp_granularities[]");
    expect(r).toMatchObject({ text: "this one", words: [{ word: "this", start: 0.1, end: 0.4 }, { word: "one", start: 0.5, end: 0.8 }] });
  });
  it("doesn't ask other models (they refuse verbose_json), nor when times weren't wanted", async () => {
    const r = await transcribeCloud({ provider: "openai-compatible", baseUrl: base, model: "gpt-4o-mini-transcribe", words: true }, Buffer.from("x"), "audio/webm");
    expect(form).not.toContain("verbose_json");
    expect(r.words).toBeUndefined();
    await transcribeCloud({ provider: "openai-compatible", baseUrl: base, model: "whisper-1" }, Buffer.from("x"), "audio/webm");
    expect(form).not.toContain("verbose_json");
  });
});
