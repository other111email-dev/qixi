/** Finding 1 of review 15 against a real server (D0534): an agent changes the file right after a person's save, before the page hears of it. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, expect, it, vi } from "vitest";
vi.hoisted(() => vi.stubGlobal("location", { search: "", href: "http://localhost/" }));
import { draftOf, save, type } from "./drafts.ts";
import { programPlace } from "./program-place.ts";

vi.setConfig({ testTimeout: 60_000 });
const tmp = [mkdtempSync(join(tmpdir(), "zhinu-ws-")), mkdtempSync(join(tmpdir(), "zhinu-cfg-"))];
process.env.ZHINU_KB = tmp[0];
process.env.ZHINU_CONFIG_DIR = tmp[1];
process.env.ZHINU_FEATURES = "all";
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });

it("the save stands, the agent's change is a conflict, and the next save doesn't write over it", async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../../fixtures/kicad") });
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, cell = "my/knob-dimmer", program = "knob-dimmer", file = "knob-dimmer.ino";
  const me = await connectSession(url, { kind: "human", id: "Ben" } as Actor, WebSocket as never);
  const bot = await connectSession(url, { kind: "agent", id: "bot", model: "test-model", provider: "none", onBehalfOf: "Ben" } as Actor, WebSocket as never);
  try {
    await me.call("examples.add", { id: "knob-dimmer" });
    for (const x of [me, bot]) await x.call("cell.open", { id: cell });
    const was = await me.call("code.read", { program, file }), mine = `// mine\n${was.text}`;
    const agentWrites = async () => {
      const now = await bot.call("code.read", { program, file });
      await bot.call("code.write", { program, files: { [file]: `// agent\n${now.text}` }, fileHashes: { [file]: now.hash } });
    };
    const client = {
      call: async (m: string, p: never) => {
        const r = await me.call(m as "code.write", p);
        if (m === "code.write") await agentWrites();
        return r;
      },
    } as never;
    const place = programPlace(client, { cell, cellName: "Knob dimmer", program, file });
    type(place, mine, was);
    const saving = save(place.key);
    type(place, `${mine}// more\n`, was); // typed on while it was sent, so it stays unsaved
    const left = (await saving)!, now = await me.call("code.read", { program, file });
    expect(left.text).toBe(mine);
    expect(left.written).toMatchObject({ by: { id: "Ben" } });
    // The window shows a conflict when the draft's hash isn't the file's.
    expect(draftOf(place.key)!.hash).toBe(left.hash);
    expect(draftOf(place.key)!.hash).not.toBe(now.hash);
    await expect(save(place.key)).rejects.toThrow(/was changed since you read it/);
    expect(readFileSync(join(tmp[0]!, "projects/knob-dimmer/knob-dimmer/views/code", program, file), "utf8")).toBe(`// agent\n${mine}`);
  } finally {
    me.close();
    bot.close();
    http.close();
  }
});
