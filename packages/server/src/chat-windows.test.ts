/**
 * A person's chat windows know about each other (D0290) and can read each other (D0291), batch 12 item 8: two
 * connections as Ben (a Zhinü window with a design open, a second window that says it is Niulang's) and one as
 * another person. A scripted stand-in for a local model server (OpenAI-compatible); no real model, no network.
 * Niulang's own view in the list is tested with its add-on in packages/kb-niulang/src/chat-windows.test.ts.
 */
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatEvent, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { windowsContext } from "./chat-windows.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-chatwin-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const ada: Actor = { kind: "human", id: "Ada" };

const requests: { messages: { role: string; content: unknown }[] }[] = [];
let script: object[] = [];
let model: Server, zhinu: Server;
let modelUrl = "", url = "";

beforeAll(async () => {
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
  zhinu = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(zhinu.address() as AddressInfo).port}/rpc`;
});
afterAll(() => {
  model.close();
  zhinu.close();
});

function ask(c: SessionClient, text: string): Promise<ChatEvent[]> {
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

/** What a request tells the model: the instructions, and Qixi's note with the last message (Q0091). */
const system = (i: number) => `${requests[i]!.messages[0]!.content}\n${requests[i]!.messages.at(-1)!.content}`;

describe("a person's chat windows (D0290, D0291)", () => {
  it("each agent is told about the person's other windows, reads them with recent_chats, and never sees another person's", async () => {
    const zw = await connectSession(url, ben, WebSocket as never, 5000, { app: "zhinu" });
    const nw = await connectSession(url, ben, WebSocket as never, 5000, { app: "niulang" });
    const other = await connectSession(url, ada, WebSocket as never);
    await zw.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await zw.call("cell.open", { id: "fixture/rc_filter" });
    await other.call("cell.open", { id: "fixture/rc_filter" });
    const zh = zw.hello.connection.slice(0, 8), nh = nw.hello.connection.slice(0, 8), ah = other.hello.connection.slice(0, 8);

    // Ada asks something in her own window first: it must not reach Ben's chats.
    script = [{ content: "Ada's answer." }];
    await ask(other, "Ada's secret question about R1?");

    // Ben asks in the Zhinü window: its agent is told about his Niulang window (nothing asked there yet), not Ada's.
    script = [{ content: "C1 is 100 nF, so the corner is about 1.6 kHz." }];
    let before = requests.length;
    await ask(zw, "What is the filter's corner frequency?");
    expect(system(before)).toContain(`Niulang window \`${nh}\``);
    expect(system(before)).toContain("no chat there yet");
    expect(system(before)).not.toContain(ah);
    expect(system(before)).not.toContain(`window \`${zh}\``); // not its own window

    // Ben asks in the Niulang window: told what the Zhinü window has open and its last question; reads it with the tool.
    script = [
      { content: null, tool_calls: [{ id: "r0", type: "function", function: { name: "find_tools", arguments: '{"names":["recent_chats"]}' } }] },
      { content: null, tool_calls: [{ id: "r1", type: "function", function: { name: "recent_chats", arguments: JSON.stringify({ window: zh }) } }] },
      { content: "Your Zhinü chat (fake-7b) said the corner is about 1.6 kHz." },
    ];
    before = requests.length;
    const events = await ask(nw, "What did my schematic chat say about the filter?");
    const ctx = system(before);
    expect(ctx).toContain(`Zhinü window \`${zh}\``);
    expect(ctx).toContain('open: design "Test design: rc_filter" (`fixture/rc_filter`)');
    expect(ctx).toContain('last asked "What is the filter\'s corner frequency?"');
    expect(ctx).not.toContain("Ada");
    const read = events.findLast((e) => e.type === "tool_result") as Extract<ChatEvent, { type: "tool_result" }>;
    expect(read.isError).toBe(false);
    expect(read.text).toContain(`From Zhinü window ${zh}`);
    expect(read.text).toContain("Read-only, by fake-7b");
    expect(read.text).toContain("Ben asked: What is the filter's corner frequency?");
    expect(read.text).toContain("answered by fake-7b: C1 is 100 nF, so the corner is about 1.6 kHz.");

    // The list as a method: the caller's own window left out; Ada sees only her own (none other).
    const list = await nw.call("chat.windows", {});
    expect(list.map((w) => w.window)).toEqual([zh]);
    expect(list[0]).toMatchObject({ app: "zhinu", designId: "fixture/rc_filter", working: false, exchanges: 1, model: "fake-7b" });
    expect(await other.call("chat.windows", {})).toEqual([]);

    // Another person's window is not readable, and the refusal is the same as for one that doesn't exist.
    await expect(other.call("chat.recent", { window: zh })).rejects.toThrow(`No window ${zh} of yours is open`);
    await expect(zw.call("chat.recent", { window: ah })).rejects.toThrow(`No window ${ah} of yours is open`);
    await expect(zw.call("chat.recent", { window: "ffffffff" })).rejects.toThrow("No window ffffffff of yours is open");

    // The saved chat of the design: only Ben's own exchanges, though Ada asked there too.
    const saved = await nw.call("chat.recent", { design: "fixture/rc_filter", limit: 20 });
    // (A window with no design of its own still saves into the design opened last, as before: both of Ben's are there.)
    expect(saved.exchanges.length).toBeGreaterThan(0);
    expect(saved.exchanges.every((x) => x.by === "Ben")).toBe(true);
    expect(saved.exchanges.map((x) => x.question)).toContain("What is the filter's corner frequency?");
    expect(saved.source.transcript).toBe("chat"); // the knowledge base's chat/, this cell's chats (D0315, D0468)
    expect(saved.readBy).toMatchObject({ actor: "Ben" });
    const adas = await other.call("chat.recent", { design: "fixture/rc_filter" });
    expect(adas.exchanges.map((x) => x.question)).toEqual(["Ada's secret question about R1?"]);
    await expect(zw.call("chat.recent", {})).rejects.toThrow("Give one of");

    // A window that closes leaves the list.
    nw.close();
    await nw.closed;
    await new Promise((r) => setTimeout(r, 50));
    expect(await zw.call("chat.windows", {})).toEqual([]);
    zw.close();
    other.close();
  });

  it("words: a few lines, working windows say so", () => {
    const text = windowsContext([{ window: "3f2a1c9e", app: "niulang", open: "assembly ECC83 in enclosure (`ecc83-in-enclosure`)", working: true, exchanges: 2, lastQuestion: "does the board fit?", lastAt: "2026-11-26T21:58:00Z", model: "fake-7b" }])!;
    expect(text).toContain("Niulang window `3f2a1c9e`; open: assembly ECC83 in enclosure (`ecc83-in-enclosure`); its chat agent (fake-7b) is answering now; asked \"does the board fit?\"\n");
    expect(text).not.toMatch(/ ago|just now/); // told again whenever this changes (Q0091)
    expect(text.split("\n").length).toBe(3);
    expect(windowsContext([])).toBeUndefined();
  });
});
