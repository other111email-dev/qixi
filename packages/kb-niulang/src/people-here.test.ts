/** Who is on a Niulang item (Zhinü D0524): Niulang's windows count by the item they show, and get the list only. */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, connectSession, type Methods, type PersonHere, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const human = (id: string): Actor => ({ kind: "human", id });
const settle = () => new Promise((r) => setTimeout(r, 200));

describe.skipIf(!existsSync(ECC83_PCB))("people on a Niulang item", () => {
  let dir: string, http: Server, url = "";
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-people-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-people-"));
    const kb = join(dir, "ecc83-kb");
    await buildFixture(kb, { kicadCli: false });
    http = await serve(0, {}, { workspace: kb, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("each hears who else is on the same item, and that they left it", async () => {
    const join_ = async (id: string) => {
      const c: SessionClient<Methods & NiulangSessionMethods> = await connectSession<Methods & NiulangSessionMethods>(url, human(id), WebSocket as never, 30_000, { app: "niulang" });
      const lists: PersonHere[][] = [];
      c.on("people", (p) => void lists.push(p));
      return { c, lists };
    };
    const ben = await join_("Ben"), mei = await join_("Mei");
    await ben.c.call("niulang.view.set", { item: "ecc83-enclosure" });
    await mei.c.call("niulang.view.set", { item: "ecc83-in-enclosure" });
    await settle();
    expect([...ben.lists, ...mei.lists]).toEqual([]);
    await mei.c.call("niulang.view.set", { item: "ecc83-enclosure" });
    await settle();
    expect(ben.lists.at(-1)).toEqual([{ person: "Ben", colour: 1, you: true }, { person: "Mei", colour: 2 }]);
    expect(await mei.c.call("people.list", {})).toEqual([{ person: "Ben", colour: 1 }, { person: "Mei", colour: 2, you: true }]);
    await mei.c.call("niulang.view.set", { item: "ecc83-in-enclosure" });
    await settle();
    expect(ben.lists.at(-1)).toHaveLength(1);
    expect(mei.lists.at(-1)).toHaveLength(1);
    ben.c.close();
    mei.c.close();
  });
});
