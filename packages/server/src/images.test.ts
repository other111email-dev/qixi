/**
 * The person's own images in the chat (D0144) and cloud voice (D0145), through
 * the session API, against stand-ins: an OpenAI-compatible server playing a
 * text-only chat model and a local vision model, a fake Claude Code CLI as
 * "Claude in the cloud", and a fake speech-to-text API. No real model, no
 * network, no keys.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatAttachment, type ChatEvent, connectSession, runErc, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available; // needs KiCad's symbol libraries on purpose: skipped without them (batch 38 b1, Q0041)
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const configDir = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CONFIG_DIR = configDir;
process.env.ZHINU_FEATURES = "units,session-map";
const FAKE_CLAUDE = join(import.meta.dirname, "../test/fake-claude.mjs");
chmodSync(FAKE_CLAUDE, 0o755);
process.env.ZHINU_CLAUDE_BIN = FAKE_CLAUDE;
process.env.FAKE_CLAUDE_LOG = join(configDir, "claude-args.log");

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
/** 1×1 PNG */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

type Msg = { role: string; content: string | null | { type: string; text?: string; image_url?: { url: string } }[] };
const requests: { model: string; messages: Msg[] }[] = [];
/** Scripted replies per model name. */
const script: Record<string, object[]> = {};
const speech: { auth?: string; model?: string; bytes: number }[] = [];
let llm: Server, stt: Server, zhinu: Server;
let llmUrl = "", sttUrl = "", url = "";

beforeAll(async () => {
  llm = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "text-7b" }, { id: "vl-7b" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { model: string; messages: Msg[] };
      requests.push(b);
      const next = (script[b.model]?.shift() ?? { content: `(${b.model} has nothing scripted)` }) as { status?: number; error?: string };
      res.setHeader("content-type", "application/json");
      if (next.status) {
        res.statusCode = next.status;
        return res.end(JSON.stringify({ error: next.error }));
      }
      res.end(JSON.stringify({ choices: [{ message: next }] }));
    });
  });
  stt = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("latin1");
      speech.push({ ...(req.headers.authorization ? { auth: req.headers.authorization } : {}), model: /name="model"\r\n\r\n([^\r]+)/.exec(raw)?.[1], bytes: raw.length });
      res.setHeader("content-type", "application/json");
      if (req.headers.authorization !== "Bearer sk-test-123") {
        res.statusCode = 401;
        return res.end(JSON.stringify({ error: { message: "Incorrect API key provided: sk-wrong" } }));
      }
      res.end(JSON.stringify({ text: " rotate R1 ", language: "en", duration: 1.5 }));
    });
  });
  await new Promise<void>((r) => llm.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => stt.listen(0, "127.0.0.1", r));
  llmUrl = `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`;
  sttUrl = `http://127.0.0.1:${(stt.address() as AddressInfo).port}/v1`;
  process.env.ZHINU_SPEECH_ENDPOINTS = JSON.stringify({ openai: sttUrl });
  zhinu = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(zhinu.address() as AddressInfo).port}/rpc`;
});
afterAll(() => {
  llm.close();
  stt.close();
  zhinu.close();
});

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
    c.call("chat.send", { text, ...(attachments ? { attachments } : {}) }).catch((e) => {
      off();
      reject(e);
    });
  });
}
const photo = (id: string, extra: Partial<ChatAttachment> = {}): ChatAttachment => ({ kind: "image", id, source: "paste", title: "Pasted image", image: { mediaType: "image/png", data: PNG }, text: 'Read by plain code: qr "MB-7"', codes: [{ text: "MB-7", symbology: "qr" }], ...extra });
const lastUser = (model: string) => requests.filter((r) => r.model === model).at(-1)!.messages.filter((m) => m.role === "user").at(-1)!.content;

describe("the person's own images (D0144)", () => {
  // The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program (batch 40 q6).
  it.skipIf(process.platform === "win32")("text-only local chat model + a local vision model: the image goes to the vision model, its description to the chat model", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const st = await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "openai-compatible", model: "vl-7b", baseUrl: llmUrl } } });
    expect(st.images).toMatchObject({ via: "openai-compatible", where: "local", allowed: true });
    script["vl-7b"] = [{ content: "A screenshot of a schematic: R1 10k in series, C1 100n to GND." }];
    script["text-7b"] = [{ content: "It's an RC low-pass." }];
    const events = await ask(c, "What is this?", [photo("img-a1")]);
    // The vision model saw the picture.
    const seen = lastUser("vl-7b") as { type: string }[];
    expect(seen.some((p) => p.type === "image_url")).toBe(true);
    // The chat model got words only: the code-read QR text and the labelled description.
    const said = lastUser("text-7b");
    expect(typeof said).toBe("string");
    expect(said).toContain('qr "MB-7"');
    expect(said).toContain("Image img-a1 from the person (pasted)");
    expect(said).toContain("Described by vl-7b (local, the image model), not by you: A screenshot of a schematic");
    // The person sees the description as a step.
    expect(events.find((e) => e.type === "tool_call")).toMatchObject({ name: "describe_image" });
    expect(events.find((e) => e.type === "text")).toMatchObject({ text: "It's an RC low-pass." });
    // Saved with the chat: the file, its id, its codes, the description in its words.
    const saved = (await c.call("chat.history", {})).at(-1)!.attachments![0]!;
    expect(saved).toMatchObject({ kind: "image", id: "img-a1", source: "paste", codes: [{ text: "MB-7", symbology: "qr" }] });
    expect(saved.text).toContain("Described by vl-7b");
    c.close();
  });

  // The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program (batch 40 q6).
  it.skipIf(process.platform === "win32")("Images: none: only what plain code read goes, and the chat model is told no model looked", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "none" } } });
    script["text-7b"] = [{ content: "The QR says MB-7." }];
    const before = requests.length;
    await ask(c, "Read this", [photo("img-b1")]);
    expect(requests.slice(before).map((r) => r.model)).toEqual(["text-7b"]);
    const said = lastUser("text-7b") as string;
    expect(said).toContain('qr "MB-7"');
    expect(said).toContain("No model looked at this image");
    c.close();
  });

  // The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program (batch 40 q6).
  it.skipIf(process.platform === "win32")("Images: the chat model, which can't see: told an image it can't see was attached", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b" } });
    script["text-7b"] = [{ status: 400, error: "this model does not support images" }, { content: "I can only read the QR text." }];
    const events = await ask(c, "What is this?", [photo("img-d1")]);
    expect(events.find((e) => e.type === "info")).toMatchObject({ text: expect.stringMatching(/can't see images/) });
    const said = lastUser("text-7b") as string;
    expect(said).toContain('qr "MB-7"');
    expect(said).toContain("An image was attached that you can't see");
    c.close();
  });

  // The stand-in Claude Code is a #! .mjs script, which Windows can't start as a program (batch 40 q6).
  it.skipIf(process.platform === "win32")("Images: Claude in the cloud through Claude Code: asked once, then described by Claude (no tools) for a local chat model", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const st = await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "claude-code", model: "claude-opus-5-5" } } });
    expect(st.images).toMatchObject({ via: "claude-code", where: "cloud", host: "api.anthropic.com", allowed: false });
    // Not yet agreed: refused, nothing sent anywhere.
    const before = requests.length;
    await expect(ask(c, "What board is this?", [photo("img-c1", { source: "camera" })])).rejects.toThrow(/CONSENT_NEEDED images api\.anthropic\.com/);
    expect(requests.length).toBe(before);
    await c.call("cloud.consent", { what: "images", host: "api.anthropic.com" });
    expect((await c.call("chat.status", {})).images?.allowed).toBe(true);
    expect(JSON.parse(readFileSync(join(configDir, "cloud-consent.json"), "utf8")).people.Ben.images["api.anthropic.com"]).toBeTruthy();
    script["text-7b"] = [{ content: "That's MB-7." }];
    await ask(c, "What board is this?", [photo("img-c1", { source: "camera" })]);
    const said = lastUser("text-7b") as string;
    expect(said).toContain("a photo just taken with the camera");
    expect(said).toContain('Described by claude-opus-5-5 (cloud, the image model), not by you: A green circuit board; the label reads "MB-7"; 1 picture(s) seen.');
    // Claude Code ran with no tools at all and no Zhinü MCP server.
    const args = readFileSync(process.env.FAKE_CLAUDE_LOG!, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]).at(-1)!;
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(JSON.parse(args[args.indexOf("--mcp-config") + 1]!)).toEqual({ mcpServers: {} });
    // The session map shows the image model in the cloud and what leaves.
    const map = await c.call("session.map", {});
    expect(map.nodes.find((n) => n.id === "model:images")).toMatchObject({ where: "cloud", host: "api.anthropic.com" });
    expect(map.leaves.find((l) => l.person === "Ben")!.flows).toContainEqual(expect.objectContaining({ type: "image", host: "api.anthropic.com", what: "your images" }));
    c.close();
  });

  it.skipIf(!KICAD_SYMBOLS)("an old paper schematic: read by the image model, built and checked by plain code, as a proposal", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.create", { name: "paper" });
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "openai-compatible", model: "vl-7b", baseUrl: llmUrl } } });
    // The reading: an RC low-pass with a supply, one unsure value, and a pin that isn't there.
    script["vl-7b"] = [{ content: "```json\n" + JSON.stringify({
      title: "RC low-pass",
      parts: [{ ref: "R1", kind: "resistor", value: "10k" }, { ref: "C1", kind: "capacitor", value: "100n", unsure: true }, { ref: "J1", kind: "connector", pins: 3 }, { ref: "X9", kind: "flux-capacitor" }],
      nets: [{ name: "VIN", pins: ["J1.1", "R1.1"] }, { pins: ["R1.2", "C1.1", "J1.2"] }, { name: "GND", pins: ["C1.2", "J1.3"] }, { name: "OUT", pins: ["R1.7"] }],
      notes: ["The paper is torn near C1."],
    }) + "\n```" }];
    const r = await c.call("image.schematic", { image: { mediaType: "image/png", data: PNG } });
    expect(r).toMatchObject({ parts: 3, nets: 3 });
    expect(r.problems.join("\n")).toMatch(/X9 \(flux-capacitor\): no symbol/);
    expect(r.problems.join("\n")).toMatch(/R1\.7: R1 has no pin "7"/);
    expect(r.unsure.join("\n")).toMatch(/C1 \(100n\): the model wasn't sure/);
    expect(r.text).toMatch(/as a proposal \(nothing is kept until you keep it\)/);
    // On the sheet, as the image model's proposal, with the paper's references.
    const p = (await c.call("state.get", {}))!.project;
    const refs = Object.values(p.sheets).flatMap((d) => d.symbols.flatMap((x) => x.annotations.map((a) => a.reference)));
    expect(refs).toEqual(expect.arrayContaining(["R1", "C1", "J1"]));
    const prop = Object.values(p.proposals).at(-1)!;
    expect(prop.agent).toMatch(/^vision-/);
    const txn = (await c.call("query.history", {})).at(-1)!;
    expect(JSON.stringify(txn)).toContain("vl-7b");
    expect(prop.changes.every((x) => x.decision.status === "pending")).toBe(true);
    // VIN and the unnamed net connect R1 and J1 as read.
    const nets = (await c.call("query.netlist", {})).nets;
    expect(nets.find((n) => n.name.endsWith("VIN"))?.nodes.sort()).toEqual(["J1.1", "R1.1"]);
    expect(nets.find((n) => n.nodes.includes("R1.2"))?.nodes.sort()).toEqual(["C1.1", "J1.2", "R1.2"]);
    expect(nets.find((n) => n.nodes.includes("C1.2"))?.nodes.sort()).toEqual(["C1.2", "J1.3"]);
    c.close();
  });

  it.skipIf(!KICAD_SYMBOLS)("a wiring drawing with lettered terminals and a module box (item 23): pins as printed, a sub-sheet, no pin on a pin; dropping removes it all", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.create", { name: "lamp panel" });
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "openai-compatible", model: "vl-7b", baseUrl: llmUrl } } });
    script["vl-7b"] = [{ content: readFileSync(join(REPO, "fixtures/paper-schematic/lamp-panel.reading.json"), "utf8") }];
    const png = readFileSync(join(REPO, "fixtures/paper-schematic/lamp-panel.png")).toString("base64");
    const r = await c.call("image.schematic", { image: { mediaType: "image/png", data: png } });
    // Only ERC's own findings (S1's ACC and the relay's NC contact are open, as drawn).
    expect(r.problems.filter((x) => !/electrical-rule/.test(x))).toEqual([]);
    expect(r.parts).toBe(16);
    expect(r.text).toMatch(/S1 \(switch\) is drawn as a box with its terminals as printed \(B, IG, ST, ACC\)/);
    expect(r.text).toMatch(/S1: pin ACC connects to nothing/);
    // The model is asked for positions and modules.
    const asked = JSON.stringify(lastUser("vl-7b"));
    expect(asked).toMatch(/fraction of the image/);
    expect(asked).toMatch(/module/);
    const p = (await c.call("state.get", {}))!.project;
    const root = p.sheets[p.rootFile]!;
    expect(root.sheets.map((x) => [x.name, x.pins.map((q) => `${q.name}@${q.angle}`)])).toEqual([["Warning Lamp Circuit", ["IGN@90", "OIL@90", "TEMP@90", "TEST@90"]]]);
    const erc = runErc(p);
    expect(erc.filter((v) => v.rule === "pin_touch" || v.rule === "same_position")).toEqual([]);
    expect(erc.filter((v) => v.rule === "pin_not_connected").map((v) => v.items[0]!.text).sort()).toEqual(["K1.12", "S1.ACC"]);
    const nets = (await c.call("query.netlist", {})).nets;
    expect(nets.find((n) => n.nodes.includes("L1.1"))?.nodes.sort()).toEqual(["D1.2", "L1.1", "SW1.1"]);
    // One proposal; dropping it takes the sub-sheet box and its file away too.
    const prop = Object.values(p.proposals).at(-1)!;
    expect(prop.changes.some((ch) => ch.objects.some((o) => o.kind === "sheet"))).toBe(true);
    await c.call("dispatch", { commands: [{ type: "proposal.decide", args: { proposal: prop.uuid, changes: "all", decision: "rejected" } }] as never });
    const after = (await c.call("state.get", {}))!.project;
    expect(after.sheets[after.rootFile]!.sheets).toEqual([]);
    expect(Object.keys(after.sheets)).toEqual([after.rootFile]);
    expect(after.sheets[after.rootFile]!.symbols).toEqual([]);
    c.close();
  });

  // Files the image the stand-in Claude Code tests above attach; those are skipped on Windows (batch 40 q6).
  it.skipIf(process.platform === "win32")("files a photo from the chat in a unit's record, with who and when (units add-on)", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.importNetlist", { name: "mainboard", text: "[\nJ1\nFP\nConn\n\n\n\n]\n[\nU1\nFP\nMCU\n\n\n\n]\n(\nVBAT\nJ1-1\nU1-1\n)\n" });
    await c.call("units.create", { type: "board", serial: "MB-7", item: "projects/mainboard/mainboard/views/schematic" });
    const r = await c.call("units.photo", { serial: "MB-7", id: "img-c1", caption: "R12 rework" });
    // A unit lives with its cell (v6): <cell>/production/units/<serial>/.
    expect(r.path).toMatch(/^projects\/mainboard\/mainboard\/production\/units\/MB-7\/photos\/.+\.png$/);
    expect(existsSync(join(process.env.ZHINU_KB!, r.path))).toBe(true);
    const u = await c.call("units.get", { serial: "MB-7" });
    expect(JSON.stringify(u)).toContain("R12 rework");
    await expect(c.call("units.photo", { serial: "MB-7", id: "img-nope" })).rejects.toThrow(/No recent image/);
    await expect(c.call("units.photo", { serial: "../x", image: { mediaType: "image/png", data: PNG } })).rejects.toThrow(/Not a unit serial/);
    c.close();
  });
});

describe("cloud voice (D0145)", () => {
  it("off with no Whisper and no cloud provider, and says how to turn it on", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const v = await c.call("voice.status", {});
    expect(v).toMatchObject({ available: false, engine: "off", local: { configured: false } });
    expect(v.hint).toMatch(/Model settings → Voice/);
    await expect(c.call("voice.transcribe", { audio: Buffer.alloc(2000, 1).toString("base64"), mime: "audio/webm" })).rejects.toThrow(/Model settings → Voice/);
    c.close();
  });

  it("a cloud provider with the person's own key: asked once, the key never shown, transcribed over plain HTTPS", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    let v = await c.call("voice.configure", { settings: { engine: "cloud", cloud: { provider: "openai" } }, key: "sk-wrong" });
    expect(v).toMatchObject({ available: true, engine: "cloud", route: { where: "cloud", host: "api.openai.com", allowed: false }, cloud: { provider: "openai", model: "gpt-4o-mini-transcribe", keySet: true } });
    expect(JSON.stringify(v)).not.toContain("sk-wrong");
    const audio = Buffer.alloc(3000, 1).toString("base64");
    await expect(c.call("voice.transcribe", { audio, mime: "audio/webm;codecs=opus" })).rejects.toThrow(/CONSENT_NEEDED voice api\.openai\.com/);
    expect(speech.length).toBe(0);
    await c.call("cloud.consent", { what: "voice", host: "api.openai.com" });
    // A wrong key: the provider's message, with the key scrubbed.
    const err = await c.call("voice.transcribe", { audio, mime: "audio/webm" }).catch((e: Error) => e.message);
    expect(err).toMatch(/401 \(check the API key\)/);
    expect(err).not.toContain("sk-wrong");
    v = await c.call("voice.configure", { settings: { engine: "cloud", cloud: { provider: "openai" } }, key: "sk-test-123" });
    expect(v.route.allowed).toBe(true);
    expect(await c.call("voice.transcribe", { audio, mime: "audio/webm" })).toEqual({ text: "rotate R1", language: "en", seconds: 1.5 });
    expect(speech.at(-1)).toMatchObject({ auth: "Bearer sk-test-123", model: "gpt-4o-mini-transcribe" });
    // Kept 0600, never in speech.json.
    expect(readFileSync(join(configDir, "speech.json"), "utf8")).not.toContain("sk-test");
    // Windows has no Unix mode bits (Node reports 0666): only checked elsewhere (batch 40 q6).
    if (process.platform !== "win32") expect((await import("node:fs")).statSync(join(configDir, "speech-keys.json")).mode & 0o777).toBe(0o600);
    // The session map: voice → OpenAI speech-to-text (cloud), audio leaves to api.openai.com.
    const map = await c.call("session.map", {});
    expect(map.nodes.find((n) => n.id === "service:speech")).toMatchObject({ where: "cloud", host: "api.openai.com", subtitle: "voice → OpenAI speech-to-text (cloud)" });
    expect(map.leaves.find((l) => l.person === "Ben")!.flows).toContainEqual(expect.objectContaining({ type: "audio", host: "api.openai.com" }));
    // Off again: nothing goes.
    v = await c.call("voice.configure", { settings: { engine: "off" } });
    expect(v.available).toBe(false);
    c.close();
  });
});
