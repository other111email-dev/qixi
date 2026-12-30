/**
 * Built-in chat end to end, against a scripted stand-in for a local model
 * server (OpenAI-compatible API, like Ollama). No real model, no network.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatAttachment, type ChatEvent, connectSession, findSymbols, type SessionClient, symbolBox } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never save into the real workspace from tests

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const configDir = mkdtempSync(join(tmpdir(), "zhinu-chat-"));
process.env.ZHINU_CONFIG_DIR = configDir;

/** Requests the fake model received, and its scripted replies (one per request). */
const requests: { messages: { role: string; content: string | null | { type: string; text?: string; image_url?: { url: string } }[] }[]; tools: { function: { name: string } }[] }[] = [];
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
      const next = (script.shift() ?? { content: "(script ran out)" }) as { status?: number; error?: string };
      // A scripted refusal, like Ollama's for a model without vision.
      if (next.status) {
        res.statusCode = next.status;
        return res.end(JSON.stringify({ error: next.error }));
      }
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: next }] }));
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

/** Everything said in a chat folder's chats (D0315: chats/<id>.jsonl, listed in index.json). */
const chatFiles = (dir: string) => readdirSync(join(dir, "chats")).map((f) => readFileSync(join(dir, "chats", f), "utf8")).join("");

/** Send a message and collect the answer's events up to "done". */
function ask(c: SessionClient, text: string, attachments?: ChatAttachment[]): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = c.on("chat", (e) => {
      events.push(e);
      if (e.type === "done") {
        off();
        resolve(events);
      }
    });
    c.call("chat.send", { text, ...(attachments ? { attachments } : {}) }).catch(reject);
  });
}

describe("built-in chat", () => {
  it("reports the local server and saves the choice (no secrets)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const st = await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    expect(st.local).toEqual({ ok: true, models: ["fake-7b"] });
    expect(JSON.parse(readFileSync(join(configDir, "chat.json"), "utf8"))).toEqual({ provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" });
    c.close();
  });

  it("answers with tools, and its changes carry the agent's identity on behalf of the person", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    script = [
      { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_part", arguments: '{"ref":"R1"}' } }] },
      { content: null, tool_calls: [{ id: "c2", type: "function", function: { name: "highlight", arguments: '{"targets":["R1"],"text":"series resistor"}' } }] },
      { content: "R1 is the filter's series resistor; I highlighted it." },
    ];
    const txn = new Promise<{ actor: Actor }>((r) => c.on("txn", r));
    const events = await ask(c, "What does R1 do?");

    expect(events.map((e) => e.type)).toEqual(["tool_call", "tool_result", "tool_call", "tool_result", "text", "by", "done"]);
    const part = events[1] as Extract<ChatEvent, { type: "tool_result" }>;
    expect(part.isError).toBe(false);
    expect(part.text).toContain("R1:");
    expect(requests[0]!.messages[0]!.role).toBe("system");
    // A small set; the others are named, to be loaded (Q0091).
    expect(requests[0]!.tools.map((t) => t.function.name)).toEqual(expect.arrayContaining(["get_part", "highlight", "find_tools", "call_tool"]));
    expect(requests[0]!.tools.length).toBeLessThan(25);
    expect(String(requests[0]!.messages[0]!.content)).toMatch(/to load with find_tools:[^]*trace_signal_path/);
    // The tool result went back to the model.
    expect(requests[1]!.messages.at(-1)).toMatchObject({ role: "tool", content: part.text });

    const { actor } = await txn;
    expect(actor).toMatchObject({ kind: "agent", model: "fake-7b", onBehalfOf: "Ben" });
    expect(actor.kind === "agent" && actor.provider).toContain("local, OpenAI-compatible");
    const st = await c.call("state.get", {});
    expect(Object.values(st!.project.overlays).map((o) => o.text)).toContain("series resistor");
    // The edit is saved within a second, and the KiCad file is a cell from then on (Qixi Q0084): waited for, so that the
    // tests after this one don't depend on how fast they run.
    await expect.poll(async () => (await c.call("window.target", {})) as object, { timeout: 5000 }).toMatchObject({ designId: "rc_filter" });
    c.close();
  });

  it("the agent is told of a scanned unit with the message, and its tool reads it (D0070)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    const pushed = new Promise((r) => c.on("unit", r));
    const ctx = await c.call("unit.scan", { raw: "SN=U-7;REV=C;STEP=ICT;board1.sn=B-7;board1.design=rc_filter;board1.rev=C", via: "wedge" });
    expect(ctx.unit.serial).toBe("U-7");
    expect(await pushed).toMatchObject({ unit: { serial: "U-7" } });
    script = [{ content: null, tool_calls: [{ id: "u0", type: "function", function: { name: "find_tools", arguments: '{"names":["get_unit_context"]}' } }] }, { content: null, tool_calls: [{ id: "u1", type: "function", function: { name: "get_unit_context", arguments: "{}" } }] }, { content: "Unit U-7 is at ICT." }];
    const before = requests.length;
    const events = await ask(c, "Which unit is this?");
    expect(requests[before]!.messages.at(-1)!.content).toContain("Unit U-7 rev C [barcode]");
    expect(requests[before]!.messages.at(-1)!.content).toContain("Production step: ICT");
    expect((events.findLast((e) => e.type === "tool_result") as { text: string }).text).toContain("Board B-7 (board 1): rc_filter rev C → design rc_filter");
    await c.call("unit.clear", {});
    expect(await c.call("unit.get", {})).toBeNull();
    c.close();
  });

  it("saves each design's chat; it comes back after a restart, and a new conversation gets a recap (D0057)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await c.call("cell.open", { id: "fixture/rc_filter" });
    script = [{ content: "C1 is 100 nF." }];
    await ask(c, "What's C1's value?");
    const history = await c.call("chat.history", {});
    expect(history.at(-1)).toMatchObject({ by: "Ben", model: "fake-7b", question: "What's C1's value?", answer: "C1 is 100 nF.", tools: [] });
    expect(chatFiles(join(process.env.ZHINU_KB!, "chat"))).toContain("C1 is 100 nF.");
    c.close();

    // Another visit (a window opens its own design, D0189): the model is told what was said before.
    const c2 = await connectSession(url, ben, WebSocket as never);
    await c2.call("cell.open", { id: "fixture/rc_filter" });
    script = [{ content: "As I said, 100 nF." }];
    const before = requests.length;
    await ask(c2, "And C1 again?");
    const first = String(requests[before]!.messages.find((m) => m.role === "user")!.content);
    for (const once of ["[From Qixi, not written", "[Where the person is now: ", "[Earlier conversation about this cell", "C1 is 100 nF.", "And C1 again?"]) expect(first.split(once), once).toHaveLength(2);
    expect(first.endsWith("And C1 again?")).toBe(true);
    // "New chat" starts fresh: no recap.
    await c2.call("chat.reset", {});
    script = [{ content: "Hello." }];
    const before2 = requests.length;
    await ask(c2, "Hi");
    // No recap; only how things stand (Q0091) and where the person is (a new conversation is told, D0447), then the question. The KiCad file is a cell since an earlier test changed it (Qixi Q0084).
    const fresh = String(requests[before2]!.messages.find((m) => m.role === "user")!.content), note = "[End of Qixi's note]\n\n";
    expect(fresh.startsWith("[From Qixi, not written by the person: ")).toBe(true);
    expect(fresh.split(note)).toHaveLength(2);
    expect(fresh.split(note)[1]).toBe('[Where the person is now: Zhinü; design "Test design: rc_filter" (`rc_filter`).]\n\nHi');
    expect(fresh).not.toContain("Earlier conversation");
    c2.close();
  });

  it("a KiCad file that becomes a cell in the middle of a chat: the model hears its new id, and of no switch (Qixi Q0084)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_rc" });
    const own = async (text: string, ...answers: object[]) => {
      script = answers;
      const n = requests.length;
      await ask(c, text);
      return String(requests[n]!.messages.filter((m) => m.role === "user").at(-1)!.content).split("[End of Qixi's note]\n\n").at(-1);
    };
    expect(await own("one", { content: null, tool_calls: [{ id: "h1", type: "function", function: { name: "highlight", arguments: '{"targets":["R1"],"text":"this one"}' } }] }, { content: "Highlighted." })).toContain("(`fixture/sim_rc`)");
    await expect.poll(async () => (await c.call("window.target", {})) as object, { timeout: 5000 }).toMatchObject({ designId: "sim_rc" });
    expect(await own("two", { content: "ok" })).toBe('[Where the person is now: Zhinü; design "Test design: sim_rc" (`sim_rc`).]\n\ntwo');
    expect(await own("three", { content: "ok" })).toBe("three");
    c.close();
  });

  it("gives tool errors back to the model and reports model errors to the person", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" }); // the chat's agent works on its window's design (D0190)
    script = [{ content: null, tool_calls: [{ id: "x", type: "function", function: { name: "get_part", arguments: '{"ref":"R99"}' } }] }, { content: "There is no R99." }];
    const events = await ask(c, "R99?");
    expect(events.find((e) => e.type === "tool_result")).toMatchObject({ isError: true, text: "Error: No part R99" });

    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: "http://127.0.0.1:9/v1", model: "nothing" } });
    const failed = await ask(c, "hello?");
    expect(failed.map((e) => e.type)).toEqual(["error", "done"]);
    c.close();
  });

  it("a video goes to the model as its pictures only, and is kept to play; a PDF gets through (Q0390, D0509)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("chat.reset", {});
    const jpg = Buffer.from("sheet").toString("base64"), film = Buffer.from("the film itself").toString("base64");
    script = [{ content: "The LED blinks." }, { content: "A schematic." }];
    let before = requests.length;
    await ask(c, "Why does it blink?", [{ kind: "image", id: "img-v1", source: "camera", title: "Camera video, 0:12", image: { mediaType: "image/jpeg", data: jpg }, video: { mediaType: "video/mp4", data: film }, text: "A video of 12.0 s." }]);
    const sent = JSON.stringify(requests[before]!.messages);
    expect(sent).toContain(jpg);
    expect(sent).toContain("A video of 12.0 s.");
    expect(sent).not.toContain(film);
    const saved = (await c.call("chat.history", {})).at(-1)!.attachments![0]!;
    expect(saved.video).toMatch(/^attachments\/.+\.mp4$/);
    expect(await c.call("chat.attachment", { path: saved.video! })).toEqual({ mediaType: "video/mp4", data: film });
    before = requests.length;
    await ask(c, "What is this?", [{ kind: "file", id: "pdf-a1", source: "file", title: "PDF: amp.pdf", file: { name: "amp.pdf", mediaType: "application/pdf", data: "JVBERi0=" } }]);
    expect(JSON.stringify(requests[before]!.messages)).toContain("PDF pdf-a1 from the person");
    c.close();
  });

  it("shows ink to the model: picture as an image part, words and anchors in the text; the image is saved as a file (D0074)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("chat.reset", {});
    const png = Buffer.from("\x89PNG fake").toString("base64");
    const ink: ChatAttachment = { title: "Ink on the top sheet", image: { mediaType: "image/png", data: png }, text: "On the top sheet: circled R1.", anchors: [{ type: "symbol", id: "r1-uuid" }] };
    script = [{ content: "That's R1, the series resistor." }];
    const before = requests.length;
    await ask(c, "What's this?", [ink]);
    const user = requests[before]!.messages.find((m) => m.role === "user")!.content as { type: string; text?: string; image_url?: { url: string } }[];
    expect(user[0]!.type).toBe("text");
    expect(user[0]!.text).toContain("What's this?");
    expect(user[0]!.text).toContain("circled R1.");
    expect(user[0]!.text).toContain('"id":"r1-uuid"');
    expect(user[1]).toEqual({ type: "image_url", image_url: { url: `data:image/png;base64,${png}` } });
    // The transcript keeps the path, not the picture.
    const saved = (await c.call("chat.history", {})).at(-1)!;
    expect(saved.attachments).toEqual([{ title: "Ink on the top sheet", image: expect.stringMatching(/^attachments\/.+\.png$/), text: "On the top sheet: circled R1.", anchors: [{ type: "symbol", id: "r1-uuid" }] }]);
    const chatDir = join(process.env.ZHINU_KB!, "chat"); // every cell's chats, naming the cell (D0468)
    expect(chatFiles(chatDir)).toContain("circled R1.");
    expect(chatFiles(chatDir)).not.toContain(png);
    expect(existsSync(join(chatDir, saved.attachments![0]!.image!))).toBe(true);
    expect(await c.call("chat.attachment", { path: saved.attachments![0]!.image! })).toEqual({ mediaType: "image/png", data: png });
    await expect(c.call("chat.attachment", { path: "../index.json" })).rejects.toThrow(/No such/);

    // A model without vision: the server refuses the image, the words go through, and the person is told.
    script = [{ status: 400, error: "model does not support images" }, { content: "From the description: R1." }];
    const before2 = requests.length;
    const events = await ask(c, "And now?", [ink]);
    expect(events.find((e) => e.type === "info")).toMatchObject({ text: expect.stringMatching(/can't see images/) });
    expect(events.find((e) => e.type === "text")).toMatchObject({ text: "From the description: R1." });
    expect(typeof requests[before2 + 1]!.messages.filter((m) => m.role === "user").at(-1)!.content).toBe("string");
    c.close();
  });

  it("get_ink reads the person's latest ink in words (D0074)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const project = (await c.call("state.get", {}))!.project;
    const hit = findSymbols(project, "R1")[0]!;
    const doc = project.sheets[hit.file]!;
    const b = symbolBox(doc, doc.symbols.find((x) => x.uuid === hit.id)!);
    const cx = (b.min.x + b.max.x) / 2, cy = (b.min.y + b.max.y) / 2, r = Math.max(b.max.x - b.min.x, b.max.y - b.min.y);
    const points = Array.from({ length: 60 }, (_, i) => ({ x: cx + r * Math.cos((i / 59) * 2.1 * Math.PI), y: cy + r * Math.sin((i / 59) * 2.1 * Math.PI) }));
    await c.call("dispatch", { commands: { type: "overlay.add", args: { kind: "ink", anchor: { type: "region", a: b.min, b: b.max, path: hit.path }, lifetime: "persisted", ink: { strokes: [{ id: "s1", points, width: 0.4, color: "red", tool: "pen" }], space: { type: "sheet", path: hit.path } } } } as never });
    script = [{ content: null, tool_calls: [{ id: "i0", type: "function", function: { name: "find_tools", arguments: '{"names":["get_ink"]}' } }] }, { content: null, tool_calls: [{ id: "i1", type: "function", function: { name: "get_ink", arguments: "{}" } }] }, { content: "You circled R1." }];
    const events = await ask(c, "What did I mark?");
    const r1 = events.findLast((e) => e.type === "tool_result") as { text: string; isError: boolean };
    expect(r1.isError).toBe(false);
    expect(r1.text).toContain("Ben drew 1 stroke group. On the top sheet: circled R1.");
    expect(r1.text).toContain(`"id":"${hit.id}"`);
    c.close();
  });

  it("is for people only", async () => {
    const bot = await connectSession(url, { kind: "agent", id: "a", model: "m", provider: "p" }, WebSocket as never);
    await expect(bot.call("chat.send", { text: "hi" })).rejects.toThrow(/for people/);
    bot.close();
  });
});
