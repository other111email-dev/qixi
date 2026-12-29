/**
 * Niulang's chat knows what is on screen (batch 11 item 7; Niulang D0026, D0027; Zhinü D0258, D0259): in a
 * Niulang-only workspace (the ecc83 demo knowledge base, no Zhinü design open, no Zhinü fixtures), with the board
 * in its enclosure open in the app, "how many holes on the pcb?" reaches the model with Niulang's prompt section
 * and the open-item context, and niulang_show answers it with the counts by kind; with a non-board item open the
 * context names the knowledge base's board (Niulang D0084). A scripted stand-in for a
 * local model server (OpenAI-compatible); no real model, no network.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { type Actor, type ChatEvent, connectSession, type Methods, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture, ECC83_PCB } from "./fixture.ts";
import { NIULANG_ADDON_ID, NIULANG_PROMPT, niulangAddon } from "./session-addon.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
type Client = SessionClient<Methods & NiulangSessionMethods>;

/** What a request tells the model: the instructions, and Qixi's note with the last message (Q0091). */
const told = (r: { messages: { content: unknown }[] }) => `${r.messages[0]!.content}\n${r.messages.at(-1)!.content}`;
const requests: { messages: { role: string; content: unknown }[]; tools: { function: { name: string; description: string } }[] }[] = [];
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

describe.skipIf(!existsSync(ECC83_PCB))("Niulang's chat and the open item", () => {
  let dir: string;
  let model: Server;
  let http: Server;
  let modelUrl = "";
  let url = "";
  beforeAll(async () => {
    process.env.NIULANG_FEATURES = "zhinu-link";
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-chat-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-chat-"));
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
    // Niulang's server: the session over the knowledge base with the add-on, no Zhinü designs.
    http = await serve(0, {}, { workspace: kb, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    model?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("tells the agent what is open and selected, and the hole count comes from niulang_show", async () => {
    const c: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "niulang" });
    // What Niulang's app sends when the assembly is open and P5 is picked (state.tsx).
    const set = await c.call("niulang.view.set", { item: "ecc83-in-enclosure", selection: ["P5"] });
    expect(set.context).toBe(
      "Open in the person's 3D view: ECC83 board in its enclosure (`ecc83-in-enclosure`, an assembly of board `ecc83-pp` (ECC83 push-pull preamp board) and mechanical part `ecc83-enclosure` (ECC83 enclosure)). Selected: P5. "
        + "This is what \"the board\", \"the pcb\", \"the enclosure\" or \"this\" means in their questions. No schematic is open and none is needed: answer with the niulang_* tools (niulang_show `ecc83-pp` gives the board's holes counted by kind and size, its outline and tallest parts), not the schematic tools (get_layout, list_cells, open_cell), and don't ask them to open a schematic.",
    );

    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    script = [
      { content: null, tool_calls: [{ id: "h0", type: "function", function: { name: "find_tools", arguments: '{"names":["niulang_show"]}' } }] },
      { content: null, tool_calls: [{ id: "h1", type: "function", function: { name: "niulang_show", arguments: '{"cell":"ecc83-pp"}' } }] },
      { content: "33 holes: 4 mounting holes (3.2 mm) and 29 plated pad holes; no vias." },
    ];
    const events = await ask(c, "how many holes on the pcb?");
    expect(events.find((e) => e.type === "error")).toBeUndefined();

    // The model was given Niulang's section, and the open item with the question.
    const system = told(requests[0]!);
    expect(requests[0]!.messages[0]!.role).toBe("system");
    expect(system).toContain(NIULANG_PROMPT);
    expect(system).toContain(set.context!);
    expect(system).toMatch(/to load with find_tools:[^]*niulang_show/);

    // niulang_show's first line is the answer, read from the board through Zhinü's importer.
    const result = events.findLast((e): e is Extract<ChatEvent, { type: "tool_result" }> => e.type === "tool_result");
    expect(result?.isError).toBe(false);
    expect(result?.text.split("\n")[0]).toContain("33 drilled holes: 4 mounting holes (4 × 3.2 mm plated); 29 plated pad holes (10 × 0.8 mm, 2 × 1 mm, 9 × 1.02 mm, 8 × 1.5 mm); no vias.");

    // Closing the item clears it: the next message has no "Open in the person's 3D view".
    expect(await c.call("niulang.view.set", {})).toEqual({});
    script = [{ content: "Nothing is open." }];
    await ask(c, "and now?");
    expect(told(requests.at(-1)!)).not.toContain("Open in the person's 3D view");
    c.close();
  });

  it("what was said last counts, though an assembly said before it takes longer to read", async () => {
    const c: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "niulang" });
    // The window closed right after it opened: the slow answer for the assembly must not come back over it.
    await Promise.all([c.call("niulang.view.set", { item: "ecc83-in-enclosure" }), c.call("niulang.view.set", {})]);
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    script = [{ content: "Nothing is open." }];
    await ask(c, "what is open?");
    expect(told(requests.at(-1)!)).not.toContain("Open in the person's 3D view");
    // And the other way: from the assembly to a part.
    await Promise.all([c.call("niulang.view.set", { item: "ecc83-in-enclosure" }), c.call("niulang.view.set", { item: "ecc83-enclosure" })]);
    script = [{ content: "The enclosure." }];
    await ask(c, "and now?");
    expect(told(requests.at(-1)!)).toContain("ECC83 enclosure (`ecc83-enclosure`");
    expect(told(requests.at(-1)!)).not.toContain("ecc83-in-enclosure`, an assembly");
    await c.call("niulang.view.set", {});
    c.close();
  });

  it("a 3D window beside Zhinü's own (Qixi Q0089): what it shows and what is picked, without claiming no Zhinü cell is open", async () => {
    const c: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "zhinu" });
    const { context } = await c.call("niulang.view.set", { item: "ecc83-in-enclosure", selection: ["P5"], beside: true });
    expect(context).toContain("also has a 3D window open beside their other windows; it shows: ECC83 board in its enclosure (`ecc83-in-enclosure`, an assembly of board `ecc83-pp`");
    expect(context).toContain("Selected: P5.");
    expect(context).not.toMatch(/No schematic is open|don't ask them to open a schematic/);
    // The window closed: gone from the next message.
    expect(await c.call("niulang.view.set", { beside: true })).toEqual({});
    c.close();
  });

  it("with a non-board item open, \"the pcb\" is the knowledge base's board, named; list_cells says why it's empty (Niulang D0084)", async () => {
    const c: Client = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never, 30_000, { app: "niulang" });
    // A mechanical part open (Ben's Cube pyramid; the fixture's enclosure here): no board in it.
    const set = await c.call("niulang.view.set", { item: "ecc83-enclosure" });
    expect(set.context).toContain("Open in the person's 3D view: ECC83 enclosure (`ecc83-enclosure`, mechanical part).");
    expect(set.context).not.toContain('"the pcb", "the enclosure" or "this" means');
    expect(set.context).toContain('If they ask about "the board" or "the pcb", they mean a board cell in the knowledge base: ECC83 push-pull preamp board (`ecc83-pp`). Answer from niulang_show on it');
    expect(set.context).toContain("name the board in the answer and ask whether they meant another board; don't look for .kicad_pcb files yourself.");

    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    const from = requests.length;
    script = [
      // A model that still tries Zhinü first: the empty list says why instead of just being empty.
      { content: null, tool_calls: [{ id: "d1", type: "function", function: { name: "list_cells", arguments: "{}" } }] },
      { content: null, tool_calls: [{ id: "h1", type: "function", function: { name: "find_tools", arguments: '{"names":["niulang_show"]}' } }] },
      { content: null, tool_calls: [{ id: "h2", type: "function", function: { name: "niulang_show", arguments: '{"cell":"ecc83-pp"}' } }] },
      { content: "The ECC83 push-pull preamp board (ecc83-pp) has 33 drilled holes: 4 mounting holes (3.2 mm) and 29 plated pad holes; no vias. Or did you mean another board?" },
    ];
    const events = await ask(c, "how many holes on pcb?");
    expect(events.find((e) => e.type === "error")).toBeUndefined();
    const system = told(requests[from]!);
    expect(system).toContain(set.context!);
    expect(system).toContain("name the board and ask whether they meant another; never read .kicad_pcb files yourself.");

    const results = events.filter((e): e is Extract<ChatEvent, { type: "tool_result" }> => e.type === "tool_result");
    expect(results[0]?.text).toContain("No cells with a schematic in this knowledge base (it may hold mechanical cells only");
    expect(results[2]?.isError).toBe(false);
    expect(results[2]?.text.split("\n")[0]).toContain("33 drilled holes");
    const answer = events.filter((e): e is Extract<ChatEvent, { type: "text" }> => e.type === "text").map((e) => e.text).join("");
    expect(answer).toMatch(/ECC83 push-pull preamp board.*or did you mean another board\?/i);
    await c.call("niulang.view.set", {});
    c.close();
  });

  it("only a person's app sets the view, not an agent", async () => {
    const g = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "agent", id: "a", model: "fake-7b", provider: "test", onBehalfOf: "Ben" }, WebSocket as never);
    await expect(g.call("niulang.view.set", { item: "ecc83-pp" })).rejects.toThrow(/for the 3D window/);
    g.close();
  });
});
