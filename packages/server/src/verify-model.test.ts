/** Qixi Q0040: "verify with another model" through the session, with a stub provider (no network, no model). */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ChatHost } from "./chat.ts";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
// The configured provider: a local model id the stub answers as.
writeFileSync(join(process.env.ZHINU_CONFIG_DIR, "chat.json"), JSON.stringify({ provider: "openai-compatible", model: "stub-verifier", baseUrl: "http://localhost:11434/v1" }));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const author: Actor = { kind: "agent", id: "author-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => {
  vi.restoreAllMocks();
  close();
});

const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe("verify with another model (Q0040)", () => {
  it("records the stub model's verdicts as a model's, skips its own work, and a person still settles", async () => {
    const asked: string[] = [];
    const ask = vi.spyOn(ChatHost.prototype, "askOnce").mockImplementation(async (cfg, prompt) => {
      asked.push(`${cfg.model}: ${prompt}`);
      return /R1/.test(prompt) ? '{"verdict": "verified", "note": "R1 is the input resistor of the RC filter"}' : '{"verdict": "disputed", "note": "can\'t tell: no part named"}';
    });
    const human = await connect(ben);
    const bot = await connect(author);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    const { anchors } = await bot.call("query.resolve", { target: "R1" });
    const a0 = anchors[0]!;
    const r1 = a0.type === "symbol" ? a0.id : "";
    const fact = (await bot.call("dispatch", { commands: { type: "knowledge.add", args: { target: { type: "symbol", id: r1 }, kind: "role", text: "Input resistor of the filter", because: [], sources: [] } } })).created[0]!;
    const out = await human.call("knowledge.verifyWithModel", { targets: [fact] });
    expect(out).toMatchObject({ model: "stub-verifier", verdicts: [{ id: fact, verdict: "verified" }], failed: [], skipped: [] });
    expect(asked[0]).toMatch(/^stub-verifier: [\s\S]*Input resistor of the filter[\s\S]*R1/);
    const p = (await human.call("state.get", {}))!.project.provenance[fact]!;
    expect(p.verification.level).toBe("verified");
    expect(p.verification.history).toEqual([expect.objectContaining({ level: "verified", by: "stub-verifier", kind: "model", how: "re-derived", note: "R1 is the input resistor of the RC filter", session: expect.stringMatching(/^verify-/) })]);

    // The author's own model can't be the second look.
    await expect(bot.call("knowledge.verifyWithModel", { targets: [fact], model: "qwen3-coder-30b" })).rejects.toThrow(/asking agent's own model/);
    const own = await human.call("knowledge.verifyWithModel", { targets: [fact], model: "qwen3-coder-30b" });
    expect(own.verdicts).toEqual([]);
    expect(own.skipped[0]!.why).toMatch(/made or last changed it/);

    // A person's dispute settles it over the model's verified; the model isn't asked again about what a person settled.
    await human.call("dispatch", { commands: { type: "provenance.dispute", args: { target: fact, note: "it's the output side" } } });
    const again = await human.call("knowledge.verifyWithModel", { targets: [fact], model: "another-model" });
    expect(again.skipped[0]!.why).toMatch(/a person settled it/);
    expect((await human.call("state.get", {}))!.project.provenance[fact]!.verification.level).toBe("disputed");
    expect(ask).toHaveBeenCalledTimes(1);
    human.close();
    bot.close();
  });
});
