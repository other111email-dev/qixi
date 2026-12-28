/**
 * Zhinü's and Niulang's chats know about each other (Zhinü D0290, D0291; batch 12 item 8): one Qixi server with
 * Niulang's add-on, Ben with a Zhinü design open in one window and the ECC83 assembly open in Niulang in the other.
 * Each window's agent is told what the other has open; the Niulang view goes only to the Niulang window's chat (the
 * Zhinü chat is no longer told "no Zhinü design is open"); recent_chats reads the other window. A scripted stand-in
 * for a local model server (OpenAI-compatible); no real model, no network.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, type ChatEvent, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
type Client = SessionClient<Methods & NiulangSessionMethods>;

/** What a request tells the model: the instructions, and Qixi's note with the last message (Q0091). */
const told = (r: { messages: { content: unknown }[] }) => `${r.messages[0]!.content}\n${r.messages.at(-1)!.content}`;
const requests: { messages: { role: string; content: unknown }[] }[] = [];
let script: object[] = [];

function ask(c: Client, text: string): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = c.on("chat", (e) => {
      events.push(e);
      if (e.type === "done") {
        off();
        resolve(events);
      }
    });
    c.call("chat.send", { text }).catch(reject);
  });
}

describe.skipIf(!existsSync(ECC83_PCB))("Zhinü's and Niulang's chats know about each other", () => {
  let dir: string;
  let model: Server;
  let http: Server;
  let modelUrl = "";
  let url = "";
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-chatwin-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-chatwin-"));
    const kb = join(dir, "ecc83-kb");
    await buildFixture(kb, { kicadCli: false });
    model = createServer((req, res) => {
      if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-7b" }] }));
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        requests.push(JSON.parse(body));
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: script.shift() ?? { content: "(script ran out)" } }] }));
      });
    });
    await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
    modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    // One Qixi server: the knowledge base as workspace, Niulang's add-on, and Zhinü's test designs.
    http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: kb, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    model?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("each window's agent names the other's app and what is open, and reads its last exchanges", async () => {
    const zw: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "zhinu" });
    const nw: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "niulang" });
    const zh = zw.hello.connection.slice(0, 8), nh = nw.hello.connection.slice(0, 8);
    await zw.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await zw.call("cell.open", { id: "fixture/rc_filter" });
    await nw.call("niulang.view.set", { item: "ecc83-in-enclosure", selection: ["P5"] });

    // The Niulang window asks first.
    script = [{ content: "The board fits with 0.4 mm to spare at P5." }];
    let before = requests.length;
    await ask(nw, "does the board fit at P5?");
    const nsys = told(requests[before]!);
    expect(nsys).toContain("Open in Niulang, the person's 3D view: ECC83 board in its enclosure");
    expect(nsys).toContain(`Zhinü window \`${zh}\`; open: design "Test design: rc_filter" (\`fixture/rc_filter\`)`);

    // One list in both apps (Qixi Q0019): the chat belongs to no cell; it names the item it touched, never the Zhinü
    // design open in the other window.
    const nlist = await nw.call("chat.list", { chatIndex: 4 });
    expect(nlist.chats.map((c) => [c.title, c.app, c.cells?.map((x) => x.id)])).toEqual([["does the board fit at P5?", "niulang", ["ecc83-in-enclosure"]]]);
    const saved = JSON.parse(readFileSync(join(dir, "ecc83-kb", "chat", "index.json"), "utf8")).chats.find((c: { title: string }) => c.title === "does the board fit at P5?");
    expect(saved).not.toHaveProperty("item");
    expect(saved.cells).toEqual([expect.objectContaining({ id: "ecc83-in-enclosure", folder: "ecc83-in-enclosure" })]);
    expect((await zw.call("chat.list", { chatIndex: 4 })).chats).toEqual(nlist.chats);
    expect((await nw.call("chat.history", {})).map((x) => x.question)).toEqual(["does the board fit at P5?"]);

    // The Zhinü window: told what the Niulang window shows and asked, not given Niulang's view as its own.
    script = [
      { content: null, tool_calls: [{ id: "r0", type: "function", function: { name: "find_tools", arguments: '{"names":["recent_chats"]}' } }] },
      { content: null, tool_calls: [{ id: "r1", type: "function", function: { name: "recent_chats", arguments: JSON.stringify({ window: nh, limit: 3 }) } }] },
      { content: "Your Niulang chat said it fits with 0.4 mm at P5." },
    ];
    before = requests.length;
    const events = await ask(zw, "what did Niulang say about the fit?");
    const zsys = told(requests[before]!);
    expect(zsys).toContain(`Niulang window \`${nh}\`; open: assembly ECC83 board in its enclosure (\`ecc83-in-enclosure\`), P5 selected; 1 exchange in its chat (fake-7b); last asked "does the board fit at P5?"`);
    expect(zsys).not.toContain("Open in Niulang, the person's 3D view");
    const read = events.findLast((e) => e.type === "tool_result") as Extract<ChatEvent, { type: "tool_result" }>;
    expect(read.isError).toBe(false);
    expect(read.text).toContain(`From Niulang window ${nh} (open: assembly ECC83 board in its enclosure`);
    expect(read.text).toContain("answered by fake-7b: The board fits with 0.4 mm to spare at P5.");

    // Another person on the same server: neither window is listed or readable.
    const ada: Client = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "human", id: "Ada" }, WebSocket as never, 30_000, { app: "niulang" });
    expect(await ada.call("chat.windows", {})).toEqual([]);
    await expect(ada.call("chat.recent", { window: nh })).rejects.toThrow("of yours is open");

    // The Niulang window closes: its view leaves the list and nothing is left behind for the Zhinü chat.
    nw.close();
    await nw.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(await zw.call("chat.windows", {})).toEqual([]);
    zw.close();
    ada.close();
  });
});
