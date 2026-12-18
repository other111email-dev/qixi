import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { VoiceHost } from "./voice.ts";

describe("voice input (D0036)", () => {
  it("is simply unavailable when not set up", () => {
    expect(new VoiceHost(mkdtempSync(join(tmpdir(), "zhinu-cfg-"))).status()).toMatchObject({ available: false });
  });

  // The stand-in Python is a #! .mjs script, which Windows can't start as a program (batch 40 q6).
  it.skipIf(process.platform === "win32")("sends clips to the worker and returns its text; the worker stays up between clips", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
    writeFileSync(join(dir, "voice.json"), JSON.stringify({ python: join(import.meta.dirname, "../test/fake-python.mjs"), model: "fake", language: "en" }));
    const v = new VoiceHost(dir);
    expect(v.status()).toMatchObject({ available: true, model: "fake" });
    const audio = Buffer.alloc(2048, 1).toString("base64");
    expect((await v.transcribe(audio, "audio/webm;codecs=opus")).text).toBe("heard 2048 bytes in en");
    expect((await v.transcribe(audio, "audio/webm")).text).toBe("heard 2048 bytes in en");
    await expect(v.transcribe(Buffer.alloc(5 * 1024 * 1024).toString("base64"), "audio/webm")).rejects.toThrow(/too long/);
    v.stop();
  });

  it("reports a worker that can't start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
    writeFileSync(join(dir, "voice.json"), JSON.stringify({ python: "/nonexistent/python3" }));
    const v = new VoiceHost(dir);
    await expect(v.transcribe("AAAA", "audio/webm")).rejects.toThrow();
    expect(v.status().available).toBe(false);
  });
});
