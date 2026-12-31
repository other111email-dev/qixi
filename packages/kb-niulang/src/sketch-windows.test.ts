/**
 * A sketch an agent makes from Niulang's chat goes to that chat's window (Zhinü D0349, Niulang D0080; batch 15
 * item 6): one Qixi server, Ben with a Zhinü window on a design and a Niulang window on the ECC83 enclosure. The
 * Niulang chat's `sketch` writes a whiteboard and its ink under the item only; nothing changes in the Zhinü design.
 * `get_ink` from the Niulang chat reads the item's 3D-view ink with its camera. Zhinü's chat still sketches on
 * its design. An agent in no window's chat, with both apps open, is told it's ambiguous. A scripted stand-in for a
 * local model server (OpenAI-compatible); no real model, no network.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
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
const call = (name: string, args: object) => ({ content: null, tool_calls: [{ id: `c-${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
/** Not in the small set every message carries: loaded first (Q0091). */
const load = (name: string) => call("find_tools", { names: [name] });
/** What the tools said, without the loading. */
const results = (events: ChatEvent[]) => events.filter((e): e is Extract<ChatEvent, { type: "tool_result" }> => e.type === "tool_result" && !/^(Already l|L)oaded: /.test(e.text));

describe.skipIf(!existsSync(ECC83_PCB))("a sketch from a chat goes to that chat's window", () => {
  let dir: string;
  let kb: string;
  let model: Server;
  let http: Server;
  let modelUrl = "";
  let url = "";
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-sketchwin-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-sketchwin-"));
    kb = join(dir, "ecc83-kb");
    await buildFixture(kb, { kicadCli: false });
    model = createServer((req, res) => {
      if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-7b" }] }));
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: script.shift() ?? { content: "(script ran out)" } }] }));
      });
    });
    await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
    modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
    http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: kb, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    model?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes only under the Niulang item, reads its 3D ink with the camera, and Zhinü's chat still draws on its design", async () => {
    const zw: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "zhinu" });
    const nw: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "niulang" });
    await zw.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await zw.call("cell.open", { id: "fixture/rc_filter" });
    await nw.call("niulang.view.set", { item: "ecc83-enclosure" });
    const heard: { whiteboard?: string; space?: string }[] = [];
    nw.on("kbInk", (e) => void heard.push(e));
    const before = (await zw.call("state.get", {}))!.project;

    // Each window says where its tools go.
    expect(await nw.call("window.target", {})).toMatchObject({ app: "niulang", item: { id: "ecc83-enclosure", title: "ECC83 enclosure" } });
    expect(await zw.call("window.target", {})).toMatchObject({ app: "zhinu", designId: "fixture/rc_filter" });

    // Niulang's chat draws a dimensioned top view.
    script = [
      load("sketch"),
      call("sketch", { place: "whiteboard", whiteboard: "Enclosure top view", title: "top view", shapes: [{ kind: "box", at: { x: 0, y: 0 }, w: 80, h: 50, label: "lid" }, { kind: "text", at: { x: 20, y: 60 }, text: "80 mm" }] }),
      { content: "Drew the top view on a whiteboard." },
    ];
    let events = await ask(nw, "draw a dimensioned top view");
    let r = results(events);
    expect(r[0]!.isError).toBe(false);
    expect(r[0]!.text).toContain('whiteboard "Enclosure top view"');
    expect(r[0]!.text).toContain("whiteboard view");

    // The whiteboard is a view of the item's cell (Qixi Q0031), not the knowledge base's (there are none), not the design's.
    const mine = (await nw.call("kb.whiteboard.list", { item: "ecc83-enclosure" })).whiteboards;
    expect(mine.map((w) => w.name)).toEqual(["Enclosure top view"]);
    expect((await nw.call("kb.whiteboard.list", {})).whiteboards).toEqual([]);
    const at = readdirSync(join(kb, "projects"), { recursive: true }).map(String).filter((p) => p.endsWith("views/whiteboard/Enclosure top view.json"));
    expect(at).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(kb, "projects", at[0]!), "utf8"))).toMatchObject({ format: "qixi-whiteboard", schemaVersion: 2, name: "Enclosure top view" });
    expect(existsSync(join(kb, "chat/whiteboards"))).toBe(false);
    const ink = (await nw.call("kb.ink.get", { space: `scratch:${mine[0]!.id}` })).ink;
    expect(ink).toHaveLength(2);
    expect(ink.every((m) => m.origin === "ai" && m.by === "fake-7b")).toBe(true);
    // Every window heard it (Niulang's Whiteboards reads again).
    expect(heard.some((e) => e.whiteboard === mine[0]!.id)).toBe(true);
    expect(heard.some((e) => e.space === `scratch:${mine[0]!.id}`)).toBe(true);

    // Nothing changed in the Zhinü design open in the other window.
    const after = (await zw.call("state.get", {}))!.project;
    expect(Object.keys(after.sketches)).toEqual(Object.keys(before.sketches));
    expect(Object.values(after.overlays).filter((o) => o.kind === "ink")).toHaveLength(0);

    // Ben draws on the 3D view; Niulang's chat reads it with its camera, for niulang_draw_read.
    const camera = { position: [120, -80, 90], target: [40, 25, 10], up: [0, 0, 1], fov: 40 };
    const space = { type: "view", item: "ecc83-enclosure", title: "ECC83 enclosure", camera, size: [800, 600] };
    const { viewInkKey } = await import("@zhinu/core");
    const key = viewInkKey(space as never);
    await nw.call("kb.ink.put", { space: key, ink: { space, strokes: [{ id: "s1", points: [{ x: 300, y: 300 }, { x: 360, y: 300 }, { x: 360, y: 340 }], width: 3, color: "red", tool: "pen" }] } });
    script = [load("get_ink"), call("get_ink", {}), { content: "You drew on the lid." }];
    events = await ask(nw, "what did I draw?");
    r = results(events);
    expect(r[0]!.isError).toBe(false);
    expect(r[0]!.text).toContain("On the 3D view of ECC83 enclosure");
    expect(r[0]!.text).toContain('"camera":{"position":[120,-80,90]');
    expect(r[0]!.text).toContain("For niulang_draw_read:");
    expect(r[0]!.text).not.toContain("No ink on this cell");

    // Zhinü's chat: sketch still goes to the open design.
    script = [load("sketch"), call("sketch", { place: "whiteboard", whiteboard: "Filter idea", shapes: [{ kind: "box", at: { x: 0, y: 0 }, w: 20, h: 10, label: "RC" }] }), { content: "Drew it." }];
    events = await ask(zw, "sketch the filter as a block");
    expect(results(events)[0]!.isError).toBe(false);
    const z = (await zw.call("state.get", {}))!.project;
    expect(Object.values(z.sketches).map((k) => k.name)).toContain("Filter idea");
    expect((await nw.call("kb.whiteboard.list", { item: "ecc83-enclosure" })).whiteboards.map((w) => w.name)).toEqual(["Enclosure top view"]);

    // An agent in no window's chat (an MCP bridge on its own) with both apps open: ambiguous, never a guess; by handle it's clear.
    const agent: Client = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "agent", id: "cc", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" }, WebSocket as never, 30_000);
    const t = await agent.call("window.target", {});
    expect(t.ambiguous).toContain("more than one app open");
    expect(t.ambiguous).toContain(nw.hello.connection.slice(0, 8));
    expect(await agent.call("window.target", { window: nw.hello.connection.slice(0, 8) })).toMatchObject({ app: "niulang", item: { id: "ecc83-enclosure" } });

    agent.close();
    zw.close();
    nw.close();
  }, 60_000);
});
