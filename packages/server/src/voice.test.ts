import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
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

  it.skipIf(process.platform === "win32")("on a server: one voice.json for all, others hear whether they can speak and no more, one clip and one that waits for each", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), all = join(dir, "all.json"), was = process.env["QIXI_SPEECH"];
    writeFileSync(all, JSON.stringify({ python: join(import.meta.dirname, "../test/fake-python.mjs"), model: "fake" }));
    process.env["QIXI_SPEECH"] = all;
    try {
      const v = new VoiceHost(join(dir, "own")), audio = Buffer.alloc(2048, 1).toString("base64");
      const seen = v.statusForOthers();
      expect(seen).toMatchObject({ available: true, engine: "local" });
      expect(JSON.stringify(seen)).not.toMatch(/fake|python/);
      const first = v.transcribe(audio, "audio/webm", false, "Mei"), second = v.transcribe(audio, "audio/webm", false, "Mei");
      await expect(v.transcribe(audio, "audio/webm", false, "Mei")).rejects.toThrow(/a moment, please/);
      expect((await v.transcribe(audio, "audio/webm", false, "Ann")).text).toBe("heard 2048 bytes");
      expect((await first).text).toBe("heard 2048 bytes");
      expect((await second).text).toBe("heard 2048 bytes");
      expect((await v.transcribe(audio, "audio/webm", false, "Mei")).text).toBe("heard 2048 bytes");
      v.stop();
      v.configure({ engine: "cloud", cloud: { provider: "openai" } }, undefined, "2026-12-31T00:00:00Z");
      expect(v.statusForOthers()).toMatchObject({ available: false, engine: "off" });
    } finally {
      if (was === undefined) delete process.env["QIXI_SPEECH"];
      else process.env["QIXI_SPEECH"] = was;
    }
  });

  it.skipIf(process.platform === "win32")("a worker that ended: others hear no details, and after a minute their words start it again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-cfg-")), py = join(dir, "py.mjs"), broken = join(dir, "broken");
    writeFileSync(broken, "");
    writeFileSync(py, `#!/usr/bin/env node
import { existsSync } from "node:fs";
if (existsSync(${JSON.stringify(broken)})) { console.error("secret place"); process.exit(3); }
await import(${JSON.stringify(join(import.meta.dirname, "../test/fake-python.mjs"))});`, { mode: 0o755 });
    writeFileSync(join(dir, "voice.json"), JSON.stringify({ python: py }));
    const v = new VoiceHost(dir), audio = Buffer.alloc(2048, 1).toString("base64"), now = vi.spyOn(Date, "now");
    const said = await v.transcribe(audio, "audio/webm", false, "Mei", false).catch((e: Error) => e.message);
    expect(said).toMatch(/Its admin can see why/);
    expect(said).not.toMatch(/secret|py\.mjs|code 3/);
    expect(v.status().error).toMatch(/secret place/);
    expect(v.statusForOthers().available).toBe(false);
    rmSync(broken);
    now.mockReturnValue(performance.timeOrigin + performance.now() + 61_000);
    expect(v.statusForOthers().available).toBe(true);
    expect((await v.transcribe(audio, "audio/webm", false, "Mei", false)).text).toBe("heard 2048 bytes");
    now.mockRestore();
    expect(v.statusForOthers().available).toBe(true);
    v.stop();
  });
});
