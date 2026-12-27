/** A Qixi without sign-in (this computer): what its person chose stays, though no list of people names them. */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { Gate } from "../access/gate.ts";
import { AccessStore } from "../access/store.ts";
import { serve } from "../index.ts";
import { STUB_KEY, stubAi } from "./stub.ts";

it("the clean-up of people who left takes nothing from this computer's person", async () => {
  process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ai-local-kb-"));
  process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-ai-local-cfg-"));
  const stub = await stubAi();
  process.env.ANTHROPIC_BASE_URL = stub.anthropic;
  const gate = new Gate({ signIn: false, store: new AccessStore() });
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") }, { gate });
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: "Ben" }, WS as never, 5000);
  try {
    await c.call("ai.own.set", { kind: "anthropic", key: STUB_KEY, keep: true });
    gate.onChange();
    expect(await c.call("ai.mine", {})).toMatchObject({ choice: "own:anthropic", ready: true, own: { anthropic: { kept: true } } });
  } finally {
    c.close();
    http.close();
    stub.close();
  }
});
