/**
 * Pictures on whiteboards (D0161), through the session API: `sketch.image` from a chat image or a design
 * file, and a scripted stand-in for a local chat model (OpenAI-compatible, no real AI) that, asked to
 * "put it on a whiteboard and circle the fuse box", places the person's photo and circles on it.
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { type Actor, type ChatAttachment, type ChatEvent, connectSession, type SessionClient, type SketchShape } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
/** Asks for a lower role (D0069): a technician may annotate but not edit the design. */
const tech = { kind: "human", id: "Vic", role: "technician" } as Actor;

/** A real PNG of w × h (grey), so the server's size reading has something to read. */
function png(w: number, h: number): string {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    t.copy(out, 4);
    out.writeUInt32BE(crc(t), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale
  const rows = Buffer.alloc((w + 1) * h, 0x80);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const PHOTO = png(800, 600);

type Msg = { role: string; content: string | null | unknown[] };
const script: Record<string, object[]> = {};
let llm: Server, zhinu: Server;
let llmUrl = "", url = "";

beforeAll(async () => {
  llm = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "text-7b" }, { id: "vl-7b" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { model: string; messages: Msg[] };
      const next = script[b.model]?.shift() ?? { content: `(${b.model} has nothing scripted)` };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: next }] }));
    });
  });
  await new Promise<void>((r) => llm.listen(0, "127.0.0.1", r));
  llmUrl = `http://127.0.0.1:${(llm.address() as AddressInfo).port}/v1`;
  zhinu = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(zhinu.address() as AddressInfo).port}/rpc`;
});
afterAll(() => {
  llm.close();
  zhinu.close();
});

function ask(c: SessionClient, text: string, attachments?: ChatAttachment[]): Promise<ChatEvent[]> {
  return new Promise((resolve, reject) => {
    const events: ChatEvent[] = [];
    const off = c.on("chat", (e) => {
      events.push(e);
      if (e.type === "done") (off(), resolve(events));
    });
    c.call("chat.send", { text, ...(attachments ? { attachments } : {}) }).catch((e) => (off(), reject(e)));
  });
}
const photo = (id: string): ChatAttachment => ({ kind: "image", id, source: "paste", title: "fuse-panel.png", image: { mediaType: "image/png", data: PHOTO } });
const call = (id: string, name: string, args: object) => ({ content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
/** The tool isn't in the small set every message carries: the model loads it first (Q0091). */
const load = (name: string) => call(`load-${name}`, "find_tools", { names: [name] });
const pictures = (wb: { shapes: SketchShape[] } | undefined) => (wb?.shapes ?? []).filter((s): s is Extract<SketchShape, { kind: "image" }> => s.kind === "image");

describe("pictures on whiteboards (D0161)", () => {
  it('"put it on a whiteboard and circle the fuse box": the agent places the chat photo and circles on it', async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "openai-compatible", model: "vl-7b", baseUrl: llmUrl } } });
    const tabs: { tab: string; whiteboard?: string }[] = [];
    c.on("tab", (t) => tabs.push(t));
    script["vl-7b"] = [{ content: "A photo of a car's fuse panel; the fuse box is upper right." }];
    script["text-7b"] = [
      load("sketch"),
      call("s1", "sketch", { place: "whiteboard", whiteboard: "F24 reading", shapes: [{ kind: "image", image: "img-w1", w: 160 }, { kind: "ellipse", picture: true, at: { x: 0.6, y: 0.1 }, w: 0.3, h: 0.3, label: "fuse box" }], title: "the fuse box" }),
      { content: "I put your photo on the whiteboard F24 reading and circled the fuse box." },
    ];
    const events = await ask(c, "put it on a whiteboard and circle the fuse box", [photo("img-w1")]);
    const result = events.findLast((e) => e.type === "tool_result") as Extract<ChatEvent, { type: "tool_result" }>;
    expect(result.isError).toBe(false);
    expect(result.text).toContain('Put img-w1 on whiteboard "F24 reading"');
    expect(result.text).toContain("160.0 × 120.0 mm (800 × 600 px)");

    const st = (await c.call("state.get", {}))!.project;
    const wb = Object.values(st.sketches).find((k) => k.name === "F24 reading")!;
    const [pic] = pictures(wb);
    // Stored like a pasted picture (D0142): a data URL in the whiteboard, with the agent as its author.
    expect(pic!.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(pic!.box).toEqual({ x: 0, y: 0, w: 160, h: 120 });
    expect(pic!.by).toMatchObject({ kind: "agent", model: "text-7b" });
    expect(pic!.alt).toBe("fuse-panel.png");
    // The circle: agent ink on that whiteboard, inside the photo's upper right.
    const ink = Object.values(st.overlays).filter((o) => o.ink?.space.type === "scratch" && o.ink.space.page === wb.id);
    expect(ink.length).toBe(1);
    expect(st.provenance[ink[0]!.uuid]?.createdBy).toMatchObject({ kind: "agent", model: "text-7b" });
    const pts = ink[0]!.ink!.strokes.flatMap((s) => s.points);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    expect(Math.min(...xs)).toBeGreaterThan(90);
    expect(Math.max(...xs)).toBeLessThan(150);
    expect(Math.min(...ys)).toBeGreaterThan(8);
    expect(Math.max(...ys)).toBeLessThan(52);
    // Shown to the person: their Whiteboards window switches to it.
    expect(tabs).toContainEqual(expect.objectContaining({ tab: "whiteboard", whiteboard: wb.id }));
    c.close();
  });

  it("open_tab whiteboard: makes it, puts the chat photo on it, brings it forward", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: llmUrl, model: "text-7b", images: { via: "openai-compatible", model: "vl-7b", baseUrl: llmUrl } } });
    script["vl-7b"] = [{ content: "The same fuse panel." }];
    script["text-7b"] = [load("open_tab"), call("o1", "open_tab", { tab: "whiteboard", whiteboard: "Photos", image: "img-w2" }), { content: "It's on the whiteboard Photos." }];
    const events = await ask(c, "show it big", [photo("img-w2")]);
    const result = events.findLast((e) => e.type === "tool_result") as Extract<ChatEvent, { type: "tool_result" }>;
    expect(result.isError).toBe(false);
    expect(result.text).toMatch(/a new whiteboard "Photos"/);
    const st = (await c.call("state.get", {}))!.project;
    expect(pictures(Object.values(st.sketches).find((k) => k.name === "Photos")).length).toBe(1);
    c.close();
  });

  it("from a picture file of the design, placed right of what's there; refusals say why", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("cell.export", {});
    const dir = join(process.env.ZHINU_KB!, "projects", "rc_filter", "rc_filter", "views", "schematic"); // the design folder (Qixi Q0008)
    mkdirSync(join(dir, "photos"), { recursive: true });
    writeFileSync(join(dir, "photos", "board.png"), Buffer.from(png(400, 200), "base64"));
    writeFileSync(join(dir, "photos", "notes.txt"), "not a picture");
    const r = await c.call("sketch.image", { sketch: "F24 reading", file: "photos/board.png" });
    // Right of the photo already there (160 mm wide), 100 mm wide (400 px / 4), its shape kept.
    expect(r.box).toEqual({ x: 170, y: 0, w: 100, h: 50 });
    const st = (await c.call("state.get", {}))!.project;
    const wb = Object.values(st.sketches).find((k) => k.name === "F24 reading")!;
    expect(pictures(wb).map((p) => p.alt)).toEqual(["fuse-panel.png", "board.png"]);
    expect(pictures(wb)[1]!.by).toMatchObject({ kind: "human", id: "Ben" });
    // Undo takes the picture away again (one edit).
    await c.call("undo", {});
    expect(pictures(Object.values((await c.call("state.get", {}))!.project.sketches).find((k) => k.name === "F24 reading")).length).toBe(1);
    await expect(c.call("sketch.image", { sketch: "F24 reading", file: "photos/notes.txt" })).rejects.toThrow(/not a PNG, JPEG, GIF or WebP/);
    await expect(c.call("sketch.image", { sketch: "F24 reading", file: "../../x.png" })).rejects.toThrow(/Not allowed/);
    await expect(c.call("sketch.image", { sketch: "F24 reading", image: "img-nope" })).rejects.toThrow(/No recent image img-nope/);
    await expect(c.call("sketch.image", { sketch: "Nope", image: "img-w1" })).rejects.toThrow(/No whiteboard "Nope"/);
    c.close();
  });

  it("someone who can't edit the design can't put pictures on whiteboards", async () => {
    const t = await connectSession(url, tech, WebSocket as never);
    expect(t.hello.role).toBe("technician");
    await t.call("cell.open", { id: "fixture/rc_filter" });
    await expect(t.call("sketch.image", { sketch: "F24 reading", file: "photos/board.png" })).rejects.toThrow();
    t.close();
  });
});
