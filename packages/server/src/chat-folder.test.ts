/**
 * A folder of chats (D0315) and where each window's chat is kept (D0316), batch 14 items 6 and 7: storage and the
 * migration of the old `chat/transcript.jsonl` (unit), then through the command API with a scripted stand-in for a
 * local model server (no real model, no network): several chats per design, the ☰ list, reopen, rename, delete to the
 * trash, search, the last chat coming back in a new window, and (Qixi Q0019, chat index v4) one list for every window
 * of both apps (a stand-in for Niulang's, with its own `chatHome`), switching cells leaving the chat alone.
 */
import { createServer, type Server } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, type ChatEvent, type ChatExchange, connectSession, type ModuleManifest, type SessionClient } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendExchange, CHAT_INDEX_VERSION, findMixed, LEGACY_CHAT_ID, listChats, moveMixed, readChat, readIndex, renameChat, summaryOf, trashChat } from "./chat-folder.ts";
import type { HostAddon, HostAddonContext } from "./host-addon.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const ada: Actor = { kind: "human", id: "Ada" };
const REPO = join(import.meta.dirname, "../../..");
const ex = (at: string, question: string, answer = "ok", by = "Ben"): ChatExchange => ({ at, by, model: "m", question, answer, tools: [] });

describe("chat folder storage (D0315)", () => {
  it("lists the old transcript as the first chat without writing anything, and keeps it in place when continued", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "zhinu-chatdir-")), "chat");
    mkdirSync(dir);
    const old = [ex("2026-11-20T10:00:00.000Z", "What's C1?"), ex("2026-11-20T10:05:00.000Z", "And R1?")];
    writeFileSync(join(dir, "transcript.jsonl"), old.map((x) => JSON.stringify(x)).join("\n") + "\n");

    const idx = readIndex(dir);
    expect(idx.schemaVersion).toBe(CHAT_INDEX_VERSION);
    expect(idx.chats).toEqual([{ id: LEGACY_CHAT_ID, title: "What's C1?", titleBy: "question", created: old[0]!.at, last: old[1]!.at, model: "m", by: "Ben", exchanges: 2, file: "transcript.jsonl" }]);
    expect(existsSync(join(dir, "index.json"))).toBe(false); // reading migrates in memory only

    appendExchange(dir, LEGACY_CHAT_ID, ex("2026-11-27T09:00:00.000Z", "Third?"));
    expect(readFileSync(join(dir, "transcript.jsonl"), "utf8").trim().split("\n")).toHaveLength(3); // same file
    expect(JSON.parse(readFileSync(join(dir, "index.json"), "utf8"))).toMatchObject({ schemaVersion: CHAT_INDEX_VERSION, chats: [{ id: LEGACY_CHAT_ID, exchanges: 3, last: "2026-11-27T09:00:00.000Z" }] });
  });

  it("an older index: a non-object entry is skipped (not the whole index lost); the upgrade is kept; the old file is backed up once (batch 32 review fix)", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "zhinu-chatdir-")), "chat");
    mkdirSync(join(dir, "chats"), { recursive: true });
    writeFileSync(join(dir, "chats", "a.jsonl"), `${JSON.stringify({ ...ex("2026-11-20T10:00:00.000Z", "Divider?"), design: "my/divider", place: "Divider (v2)" })}\n`);
    const entry = { id: "a", title: "Divider?", titleBy: "question", created: "2026-11-20T10:00:00.000Z", last: "2026-11-20T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: "chats/a.jsonl", item: "divider" };
    const v3 = `${JSON.stringify({ schemaVersion: 3, chats: [null, entry, 7, "x", []] })}\n`;
    writeFileSync(join(dir, "index.json"), v3);
    const idx = readIndex(dir);
    expect(idx.chats.map((c) => c.id)).toEqual(["a"]);
    // Label unlike the folder: still one cell, known by its folder (review fix 2).
    expect(idx.chats[0]!.cells).toEqual([{ id: "my/divider", name: "Divider (v2)", folder: "divider" }]);
    expect(summaryOf(idx.chats[0]!).cells).toEqual([{ id: "my/divider", name: "Divider (v2)", folder: "divider" }]);
    // Each read gets its own copy of the kept upgrade (a caller changing it changes nothing else).
    idx.chats[0]!.title = "changed";
    expect(readIndex(dir).chats[0]!.title).toBe("Divider?");
    expect(readFileSync(join(dir, "index.json"), "utf8")).toBe(v3); // reading writes nothing

    appendExchange(dir, "b", ex("2026-11-21T10:00:00.000Z", "New one"));
    expect(readIndex(dir).chats.map((c) => c.id).sort()).toEqual(["a", "b"]);
    expect(readFileSync(join(dir, "index.json.before-v4"), "utf8")).toBe(v3);
    expect(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).schemaVersion).toBe(CHAT_INDEX_VERSION);
    appendExchange(dir, "b", ex("2026-11-22T10:00:00.000Z", "Again"));
    expect(readFileSync(join(dir, "index.json.before-v4"), "utf8")).toBe(v3); // once only

    // In a knowledge base's chat/ the old index goes with the backups.
    const kb = mkdtempSync(join(tmpdir(), "zhinu-chatkb-"));
    mkdirSync(join(kb, "_kb"), { recursive: true });
    writeFileSync(join(kb, "_kb/kb.json"), JSON.stringify({ kbSchemaVersion: 8 }));
    mkdirSync(join(kb, "chat"));
    writeFileSync(join(kb, "chat/index.json"), v3);
    renameChat(join(kb, "chat"), "a", "Renamed", "person");
    expect(readFileSync(join(kb, "_kb/local/backups/chat-index-v4/index.json"), "utf8")).toBe(v3);
    expect(existsSync(join(kb, "chat/index.json.before-v4"))).toBe(false);
  });

  it("keeps several chats, newest first; renames (a person's title beats the agent's); deletes to trash/", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "zhinu-chatdir-")), "chat");
    appendExchange(dir, "a1", ex("2026-11-27T08:00:00.000Z", "First chat question"));
    appendExchange(dir, "b2", ex("2026-11-27T09:00:00.000Z", "Second chat question"));
    appendExchange(dir, "c3", ex("2026-11-27T09:30:00.000Z", "Ada's", "ok", "Ada"));
    expect(listChats(dir, "Ben").map((c) => c.id)).toEqual(["b2", "a1"]);
    appendExchange(dir, "a1", ex("2026-11-27T10:00:00.000Z", "Back to the first"));
    expect(listChats(dir, "Ben").map((c) => c.id)).toEqual(["a1", "b2"]);
    expect(readChat(dir, "a1").map((x) => x.question)).toEqual(["First chat question", "Back to the first"]);

    expect(renameChat(dir, "a1", "  LED current  ", "agent")).toMatchObject({ title: "LED current", titleBy: "agent" });
    expect(renameChat(dir, "a1", "My name", "person")).toMatchObject({ title: "My name", titleBy: "person" });
    expect(renameChat(dir, "a1", "Agent again", "agent")).toMatchObject({ title: "My name" });

    trashChat(dir, "b2", "Ben", "2026-11-27T11:00:00.000Z");
    expect(listChats(dir, "Ben").map((c) => c.id)).toEqual(["a1"]);
    expect(existsSync(join(dir, "trash", "b2.jsonl"))).toBe(true);
    expect(existsSync(join(dir, "chats", "b2.jsonl"))).toBe(false);
    expect(readIndex(dir).chats.find((c) => c.id === "b2")).toMatchObject({ trashed: { by: "Ben" }, file: "trash/b2.jsonl" });
    expect(() => appendExchange(dir, "b2", ex("2026-11-27T12:00:00.000Z", "x"))).toThrow(/trash/);
  });

  it("finds Niulang exchanges in a design's old transcript and moves them only when asked, keeping backups (D0316)", () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-untangle-"));
    const from = join(root, "projects", "test LED", "test LED", "hardware", "chat"), to = join(root, "projects", "demo-cube", "demo-cube", "mechanical", "chat");
    mkdirSync(join(from, "attachments"), { recursive: true });
    writeFileSync(join(from, "attachments", "a.png"), "png");
    const rows = [
      ex("2026-11-27T08:00:00.000Z", "LED current?"),
      { ...ex("2026-11-27T08:10:00.000Z", "Make a demo cube with a hole"), tools: ["niulang_cells", "niulang_feature_add"], attachments: [{ title: "ink", image: "attachments/a.png" }] },
      { ...ex("2026-11-27T08:20:00.000Z", "Which items?"), tools: ["niulang_cells", "get_layout"] }, // mixed: stays
      { ...ex("2026-11-27T08:30:00.000Z", "Constrain the rectangle"), tools: ["mcp__zhinu__niulang_sketch_edit", "niulang_sketch_get"] }, // Claude Code's names
    ];
    writeFileSync(join(from, "transcript.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
    expect(findMixed(from).map((f) => f.exchange.question)).toEqual(["Make a demo cube with a hole", "Constrain the rectangle"]);
    expect(existsSync(join(to))).toBe(false); // finding moves nothing

    const r = moveMixed(from, to, "2026-11-27T12:00:00.000Z", "Moved from test LED");
    expect(r.moved).toBe(2);
    expect(listChats(to).map((c) => [c.title, c.exchanges])).toEqual([["Moved from test LED", 2]]);
    expect(readChat(to, r.id).map((x) => x.question)).toEqual(["Make a demo cube with a hole", "Constrain the rectangle"]);
    expect(readFileSync(join(to, "attachments", "a.png"), "utf8")).toBe("png");
    expect(readChat(from, LEGACY_CHAT_ID).map((x) => x.question)).toEqual(["LED current?", "Which items?"]);
    expect(readdirSync(from).filter((f) => f.includes("before-untangle"))).toEqual(["transcript.jsonl.before-untangle-2026-11-27T12-00-00-000Z"]);
    expect(findMixed(from)).toEqual([]);
  });

  it("untangling in a knowledge base's chat/ keeps the old file with the backups, not beside it (Qixi Q0005)", () => {
    const root = mkdtempSync(join(tmpdir(), "zhinu-untangle-kb-"));
    mkdirSync(join(root, "_kb"), { recursive: true });
    writeFileSync(join(root, "_kb/kb.json"), JSON.stringify({ format: "zhinu-kb", kbSchemaVersion: 6 }));
    const dir = join(root, "chat");
    appendExchange(dir, "c1", ex("2026-11-27T08:00:00.000Z", "LED current?"), "test LED");
    appendExchange(dir, "c1", { ...ex("2026-11-27T08:10:00.000Z", "A cube"), tools: ["niulang_cells", "niulang_feature_add"] }, "test LED");
    const r = moveMixed(dir, dir, "2026-11-27T12:00:00.000Z", "Moved", undefined, { from: "test LED", to: "demo-cube" });
    expect(r.moved).toBe(1);
    expect(readdirSync(join(dir, "chats")).filter((f) => f.includes("before-untangle"))).toEqual([]);
    expect(readdirSync(join(root, "_kb/local/backups/untangle-2026-11-27T12-00-00-000Z/chat/chats"))).toEqual(["c1.jsonl"]);
  });

  it("one folder for every cell (D0468, index v4): a cell's list is a filter; untangling re-files under the item in the same folder", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-chatdir-"));
    mkdirSync(join(dir, "attachments"), { recursive: true });
    writeFileSync(join(dir, "attachments", "a.png"), "png");
    appendExchange(dir, "kb1", ex("2026-11-27T08:00:00.000Z", "Which projects?"), null);
    appendExchange(dir, "led1", ex("2026-11-27T08:05:00.000Z", "LED current?"), "test LED");
    appendExchange(dir, "led1", { ...ex("2026-11-27T08:10:00.000Z", "Make a demo cube"), tools: ["niulang_feature_add"], attachments: [{ title: "ink", image: "attachments/a.png" }] });
    appendExchange(dir, "cube1", ex("2026-11-27T08:20:00.000Z", "Fillet?"), "demo-cube");
    expect(readIndex(dir)).toMatchObject({ schemaVersion: CHAT_INDEX_VERSION });
    // v4 (Q0019): no chat is filed under a cell; each lists the cells it touched, and a cell's list is that filter.
    expect(readIndex(dir).chats.every((c) => !("item" in c))).toBe(true);
    expect(readIndex(dir).chats.find((c) => c.id === "led1")?.cells).toEqual([{ name: "test LED", folder: "test LED" }]);
    expect(listChats(dir, undefined, null).map((c) => c.id)).toEqual(["kb1"]);
    expect(listChats(dir, undefined, "test LED").map((c) => c.id)).toEqual(["led1"]);
    expect(listChats(dir).map((c) => c.id).sort()).toEqual(["cube1", "kb1", "led1"]);
    expect(findMixed(dir, undefined, "demo-cube")).toEqual([]);

    const r = moveMixed(dir, dir, "2026-11-27T12:00:00.000Z", "Moved from test LED", undefined, { from: "test LED", to: "demo-cube" });
    expect(r.moved).toBe(1);
    expect(listChats(dir, undefined, "demo-cube").map((c) => c.title).sort()).toEqual(["Fillet?", "Moved from test LED"]);
    expect(readChat(dir, r.id).map((x) => x.question)).toEqual(["Make a demo cube"]);
    expect(readChat(dir, "led1").map((x) => x.question)).toEqual(["LED current?"]);
    expect(readChat(dir, "cube1").map((x) => x.question)).toEqual(["Fillet?"]); // another cell's chat isn't touched
    expect(readFileSync(join(dir, "attachments", "a.png"), "utf8")).toBe("png");
  });

  it("refuses an index from a newer Zhinü", () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-chatdir-"));
    writeFileSync(join(dir, "index.json"), JSON.stringify({ schemaVersion: 99, chats: [] }));
    expect(() => readIndex(dir)).toThrow(/newer than this Zhinü/);
  });
});

// ── Through the command API ─────────────────────────────────────────────────────────────────────────────────────

/** A host add-on whose app is "niulang", keeping a window's chat with the item it says is open (like Niulang's, D0316). */
const items = new Map<string, string>();
const fakeNiulang = (): HostAddon => ({
  manifest: { id: "fakeniulang", name: "Fake Niulang", description: "tests", depends: [], decisions: ["0316"], why: "tests", methods: ["fakeniulang.open"], events: [], cli: [], panels: [], knowledge: { kinds: [], paths: [] }, app: "niulang" } as ModuleManifest,
  handlers: () => ({
    "fakeniulang.open": (async (p: { item?: string }, ctx: HostAddonContext) => {
      if (p.item) items.set(ctx.connection, p.item);
      else items.delete(ctx.connection);
      return null;
    }) as never,
  }),
  window: (c) => (items.get(c) ? `item ${items.get(c)}` : undefined),
  chatHome: (c) => (items.get(c) ? { dir: `projects/${items.get(c)}/${items.get(c)}/mechanical/chat`, id: items.get(c)!, label: items.get(c)! } : undefined),
  closed: (c) => void items.delete(c),
});

describe("chats per window, through the session (D0315, D0316)", () => {
  let kb = "";
  let model: Server, http: Server;
  let modelUrl = "", url = "";
  let script: object[] = [];
  const requests: { messages: { role: string; content: unknown }[] }[] = [];

  beforeAll(async () => {
    process.env.ZHINU_FEATURES = "fakeniulang";
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-chatfolder-cfg-"));
    kb = join(mkdtempSync(join(tmpdir(), "zhinu-chatfolder-")), "kb");
    initKb(kb, newKbFiles("Chat folder test"));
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
    http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") }, { workspace: kb, addons: [fakeNiulang()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    model?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
  });

  const connect = (a: Actor, app?: string) => connectSession(url, a, WebSocket as never, 30_000, app ? { app } : undefined);
  function ask(c: SessionClient, text: string, answer = "ok"): Promise<ChatEvent[]> {
    script.push({ content: answer });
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
  const lastUser = () => String(requests.at(-1)!.messages.find((m) => m.role === "user")!.content);

  /** The one list (Q0019), as a client that reads chat index v4 asks for it. */
  const list = (c: SessionClient, query?: string) => c.call("chat.list", { chatIndex: 4, ...(query ? { query } : {}) });
  const titles = async (c: SessionClient, query?: string) => (await list(c, query)).chats.map((x) => x.title);

  it("one list in every window and both apps (Q0019): no chat is filed under a cell; each row names the cells it touched", async () => {
    const z = await connect(ben, "zhinu");
    const n = await connect(ben, "niulang");
    await z.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await z.call("cell.open", { id: "fixture/rc_filter" });
    await n.call("fakeniulang.open" as never, { item: "demo-cube" } as never);

    await ask(z, "What's C1?", "100 nF.");
    // A new window starts in a new chat on a cell no chat touched (the list is still every chat).
    expect(await n.call("chat.history", {})).toEqual([]);
    await ask(n, "Make a cube with a hole", "Made demo-cube.");

    // Each window stays in its own chat.
    expect((await z.call("chat.history", {})).map((x) => x.question)).toEqual(["What's C1?"]);
    expect((await n.call("chat.history", {})).map((x) => x.question)).toEqual(["Make a cube with a hole"]);
    // One folder, one index, no `item`: the cells each chat touched (D0447's per-line place).
    const all = join(kb, "chat");
    const idx = JSON.parse(readFileSync(join(all, "index.json"), "utf8")) as { schemaVersion: number; chats: Record<string, unknown>[] };
    expect(idx.schemaVersion).toBe(4);
    expect(idx.chats.some((c) => "item" in c)).toBe(false);
    expect(listChats(all, undefined, "demo-cube").map((c) => [c.title, c.app])).toEqual([["Make a cube with a hole", "niulang"]]);
    expect(existsSync(join(kb, "projects", "demo-cube", "demo-cube", "mechanical", "chat"))).toBe(false);
    // The same list, newest first, in the Zhinü window and the Niulang one.
    const zl = await list(z), nl = await list(n);
    expect(zl.chats.map((c) => c.title)).toEqual(["Make a cube with a hole", "What's C1?"]);
    expect(nl.chats).toEqual(zl.chats);
    expect(zl.chats[0]!.cells).toEqual([{ id: "demo-cube", name: "demo-cube", folder: "demo-cube" }]);
    expect(zl.chats[1]!.cells).toEqual([expect.objectContaining({ id: "fixture/rc_filter" })]);
    expect(zl.here).toMatchObject({ id: "fixture/rc_filter" });
    expect(nl.here).toEqual({ id: "demo-cube", name: "demo-cube", folder: "demo-cube" });
    // Search finds a chat by a cell's name.
    expect(await titles(z, "demo-cube")).toEqual(["Make a cube with a hole"]);

    // chat-share still reads both (D0291): the item's saved chats (those that touched it), the window live.
    const r = await z.call("chat.recent", { item: "demo-cube" });
    expect(r.source).toMatchObject({ item: "demo-cube", transcript: "chat" });
    expect(r.exchanges.map((x) => x.answer)).toEqual(["Made demo-cube."]);
    expect((await z.call("chat.recent", { window: n.hello.connection.slice(0, 8) })).exchanges.map((x) => x.question)).toEqual(["Make a cube with a hole"]);

    // A Niulang window with nothing open: a chat that touched no cell, in the same list.
    await n.call("fakeniulang.open" as never, {} as never);
    await n.call("chat.reset", {});
    await ask(n, "What items are there?", "Two.");
    expect(listChats(all, undefined, null).map((c) => c.title)).toEqual(["What items are there?"]);
    expect(await titles(z)).toEqual(["What items are there?", "Make a cube with a hole", "What's C1?"]);
    expect((await list(n)).here).toBeUndefined();

    // A window from before Q0019 (no chatIndex, a `home`) is refused with a reason, not shown a wrong list.
    await expect(z.call("chat.list", {})).rejects.toThrow(/older Qixi.*Reload/);
    await expect(z.call("chat.open", { home: "chat", id: zl.chats[0]!.id } as never)).rejects.toThrow(/older Qixi/);
    await expect(z.call("chat.delete", { home: "chat", id: zl.chats[0]!.id } as never)).rejects.toThrow(/older Qixi/);
    z.close();
    n.close();
  });

  it("New chat keeps the old one in the list; reopening one shows its history and continues it with its recap", async () => {
    const c = await connect(ben, "zhinu");
    await c.call("cell.open", { id: "fixture/sim_divider" });
    await c.call("chat.reset", {});
    await ask(c, "Divider ratio?", "Half.");
    await ask(c, "And the current?", "1 mA.");
    await c.call("chat.reset", {});
    expect(await c.call("chat.history", {})).toEqual([]);
    await ask(c, "Unrelated: R2 power?", "0.25 W.");
    expect(lastUser()).toMatch(/^\[From Qixi, not written by the person: (?:(?!\[Where|Earlier conversation)[^])*\n\[End of Qixi's note\]\n\n\[Where the person is now: Zhinü; design [^\n]*\]\n\nUnrelated: R2 power\?$/); // a new chat: no recap of the other, only how things stand (Q0091) and where the person is (D0447)

    let l = await list(c);
    expect(l.chats.slice(0, 2).map((x) => [x.title, x.exchanges, x.model])).toEqual([["Unrelated: R2 power?", 1, "fake-7b"], ["Divider ratio?", 2, "fake-7b"]]);
    expect(l.current).toEqual({ id: l.chats[0]!.id, title: "Unrelated: R2 power?", titleBy: "question" });

    const first = l.chats[1]!;
    expect((await c.call("chat.open", { id: first.id })).map((x) => x.question)).toEqual(["Divider ratio?", "And the current?"]);
    await ask(c, "So the power?", "1 mW.");
    expect(lastUser()).toContain("[Earlier conversation about this cell");
    expect(lastUser()).toContain("1 mA.");
    expect(lastUser()).not.toContain("0.25 W.");
    l = await list(c);
    expect(l.chats.slice(0, 2).map((x) => [x.title, x.exchanges])).toEqual([["Divider ratio?", 3], ["Unrelated: R2 power?", 1]]);

    // Search: by title and by what was said.
    expect(await titles(c, "1 mw")).toEqual(["Divider ratio?"]);
    expect(await titles(c, "unrelated")).toEqual(["Unrelated: R2 power?"]);
    expect(await titles(c, "nothing like this")).toEqual([]);

    // Rename, by id alone; the agent can't take a person's title.
    expect(await c.call("chat.rename", { id: first.id, title: "Divider" })).toMatchObject({ title: "Divider", titleBy: "person" });
    expect(listChats(join(kb, "chat")).find((x) => x.id === first.id)).toMatchObject({ title: "Divider" });
    // An id that isn't one, or names no chat, opens nothing.
    await expect(c.call("chat.open", { id: "../index" })).rejects.toThrow(/Not a chat id/);
    await expect(c.call("chat.open", { id: "no-such-chat" })).rejects.toThrow(/No chat/);
    c.close();

    // Closing and reopening the chat (a new window): the last chat comes back, not a new one.
    const again = await connect(ben, "zhinu");
    await again.call("cell.open", { id: "fixture/sim_divider" });
    expect((await again.call("chat.history", {})).map((x) => x.question)).toEqual(["Divider ratio?", "And the current?", "So the power?"]);
    expect((await list(again)).current).toMatchObject({ id: first.id, title: "Divider" });

    // Another person sees none of Ben's chats, and can't open them.
    const other = await connect(ada, "zhinu");
    await other.call("cell.open", { id: "fixture/sim_divider" });
    expect((await list(other)).chats).toEqual([]);
    expect(await other.call("chat.history", {})).toEqual([]);
    await expect(other.call("chat.open", { id: first.id })).rejects.toThrow(/No chat/);
    other.close();

    // Delete the current chat: it goes to the trash, and the window is in a new chat.
    await again.call("chat.delete", { id: first.id });
    expect(await again.call("chat.history", {})).toEqual([]);
    const after = await list(again);
    expect(after.chats.map((x) => x.title)).not.toContain("Divider");
    expect(after.current).toBeUndefined();
    const dir = join(kb, "chat");
    expect(readdirSync(join(dir, "trash"))).toContain(`${first.id}.jsonl`);
    await expect(again.call("chat.open", { id: first.id })).rejects.toThrow(/No chat/);
    again.close();
  });

  it("switching cells leaves the chat alone (Q0019): the list and the open chat stay, and the next message is about the new cell", async () => {
    // The newest message the model got (lastUser is a conversation's first).
    const newest = () => String(requests.at(-1)!.messages.filter((m) => m.role === "user").at(-1)!.content);
    const c = await connect(ben, "zhinu");
    await c.call("cell.open", { id: "fixture/sim_divider" });
    await c.call("chat.reset", {});
    await ask(c, "What's the ratio here?", "Half.");
    expect(newest()).toContain("[Where the person is now: Zhinü; design");
    expect(newest()).toContain("fixture/sim_divider");
    // Same place, same window: not said again.
    await ask(c, "And R2?", "10k.");
    expect(newest()).not.toContain("[Where the person is now");
    // A page's focus (the window in front, the selection) is a change: said again.
    script.push({ content: "R1 is 10k." });
    await new Promise<void>((resolve, reject) => {
      const off = c.on("chat", (e) => e.type === "done" && (off(), resolve()));
      c.call("chat.send", { text: "This one?", focus: { app: "zhinu", window: "schematic", selection: ["R1"] } }).catch(reject);
    });
    expect(newest()).toContain("window in front: schematic; selected: R1.");
    const before = await list(c);

    await c.call("cell.open", { id: "fixture/rc_filter" });
    // The same list, the same chat (nothing re-filed, nothing "carried").
    const moved = await list(c);
    expect(moved.chats).toEqual(before.chats);
    expect(moved.current).toEqual(before.current);
    expect(moved.here).toMatchObject({ id: "fixture/rc_filter" });
    const kept = await c.call("chat.history", {});
    expect(kept.map((x) => x.question)).toEqual(["What's the ratio here?", "And R2?", "This one?"]);
    expect(kept.map((x) => x.design)).toEqual(["fixture/sim_divider", "fixture/sim_divider", "fixture/sim_divider"]);
    expect(kept[2]).toMatchObject({ window: "schematic" });
    await ask(c, "What's C1?", "100 nF.");
    expect(newest()).toMatch(/Now on "[^"]+": they switched from "[^"]+"/);
    expect(newest()).toContain("fixture/rc_filter");
    // The next message on the same design: not told again (review fix 2: what was told is kept without "switched").
    await ask(c, "And C2?", "1 nF.");
    expect(newest()).not.toContain("[Where the person is now");
    const after = await c.call("chat.history", {});
    expect(after.map((x) => x.design)).toEqual(["fixture/sim_divider", "fixture/sim_divider", "fixture/sim_divider", "fixture/rc_filter", "fixture/rc_filter"]);
    const l = await list(c);
    const id = l.current!.id;
    // The row now names both cells, in the order they were touched; the chat is found from either.
    expect(l.chats.find((x) => x.id === id)!.cells!.map((x) => x.id)).toEqual(["fixture/sim_divider", "fixture/rc_filter"]);
    c.close();

    // A new window (a reload) on either cell: the same chat comes back.
    const again = await connect(ben, "zhinu");
    await again.call("cell.open", { id: "fixture/rc_filter" });
    expect((await again.call("chat.history", {})).map((x) => x.question)).toEqual(["What's the ratio here?", "And R2?", "This one?", "What's C1?", "And C2?"]);
    expect((await list(again)).current?.id).toBe(id);
    again.close();
  });

  it("a model change tells the model again; the chat is renamed by id after a switch (review fixes, D0447)", async () => {
    const newest = () => String(requests.at(-1)!.messages.filter((m) => m.role === "user").at(-1)!.content);
    const c = await connect(ben, "zhinu");
    await c.call("cell.open", { id: "fixture/sim_divider" });
    await c.call("chat.reset", {});
    await ask(c, "Carried: the ratio?", "Half.");
    await ask(c, "Carried: R1?", "10k.");
    expect(newest()).not.toContain("[Where the person is now");
    // Fix 1: a model change starts every conversation again, and the new one is told where the person is.
    await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-7b" } });
    await ask(c, "Carried: R2?", "10k.");
    expect(newest()).toContain("[Where the person is now: Zhinü; design");

    await c.call("cell.open", { id: "fixture/rc_filter" });
    const l = await list(c);
    expect(l.current).toMatchObject({ titleBy: "question", title: "Carried: the ratio?" });
    expect(l.chats[0]!.id).toBe(l.current!.id);
    await c.call("chat.rename", { id: l.current!.id, title: "Divider talk" });
    expect((await list(c)).current).toMatchObject({ title: "Divider talk", titleBy: "person" });
    c.close();

    // A reload on the new cell finds it though nothing was asked on it.
    const again = await connect(ben, "zhinu");
    await again.call("cell.open", { id: "fixture/rc_filter" });
    expect((await again.call("chat.history", {})).map((x) => x.question)).toEqual(["Carried: the ratio?", "Carried: R1?", "Carried: R2?"]);
    again.close();
  });

  it("the agent names the chat it is in, unless the person already did", async () => {
    const c = await connect(ben, "zhinu");
    await c.call("cell.open", { id: "fixture/rc_filter" });
    await c.call("chat.reset", {});
    script.push({ content: null, tool_calls: [{ id: "t0", type: "function", function: { name: "find_tools", arguments: '{"names":["name_chat"]}' } }] }, { content: null, tool_calls: [{ id: "t1", type: "function", function: { name: "name_chat", arguments: JSON.stringify({ title: "Filter corner" }) } }] });
    const events = await ask(c, "Where's the corner?", "1.6 kHz.");
    expect((events.findLast((e) => e.type === "tool_result") as { isError: boolean; text: string }).isError).toBe(false);
    // The first exchange isn't saved until it is answered, so the name is kept for it.
    expect((await list(c)).current).toMatchObject({ title: "Filter corner" });
    c.close();
  });

  it("an old cell chat (v3 `item`, from before D0315 too) is listed with its cell shown, and continues in place", async () => {
    const c = await connect(ben, "zhinu");
    await c.call("cell.open", { id: "fixture/sim_rc" });
    await c.call("chat.reset", {});
    await ask(c, "Make the folder", "ok");
    const dir = join(kb, "chat");
    // Chatting on a cell not saved in the knowledge base saves nothing of it (Q0019: no folder to file the chat in).
    expect(readIndex(dir).chats.find((x) => x.title === "Make the folder")!.cells).toEqual([expect.objectContaining({ id: "fixture/sim_rc" })]);
    const cell = "sim-rc-old";
    c.close();
    // What D0468's migration made of an older Zhinü's transcript.jsonl: a chat of its own id, marked legacy, with v3's `item`.
    const raw = JSON.parse(readFileSync(join(dir, "index.json"), "utf8")) as { schemaVersion: number; chats: object[] };
    const id = "transcript-sim-rc";
    raw.chats.push({ id, title: "Old question from November", titleBy: "question", created: "2026-11-01T10:00:00.000Z", last: "2026-11-01T10:00:00.000Z", model: "m", by: "Ben", exchanges: 1, file: `chats/${id}.jsonl`, item: cell, legacy: true });
    writeFileSync(join(dir, "index.json"), JSON.stringify(raw));
    writeFileSync(join(dir, "chats", `${id}.jsonl`), [ex("2026-11-01T10:00:00.000Z", "Old question from November", "Old answer.")].map((x) => JSON.stringify(x)).join("\n") + "\n");

    const again = await connect(ben, "zhinu");
    await again.call("cell.open", { id: "fixture/sim_rc" });
    const row = (await list(again)).chats.find((x) => x.id === id);
    expect(row).toMatchObject({ title: "Old question from November", cells: [{ name: cell }] });
    expect((await again.call("chat.open", { id })).map((x) => x.question)).toEqual(["Old question from November"]);
    await ask(again, "Following up", "Sure.");
    expect(lastUser()).toContain("Old answer.");
    expect(readFileSync(join(dir, "chats", `${id}.jsonl`), "utf8")).toContain("Following up");
    expect(readIndex(dir).chats.find((x) => x.id === id)).toMatchObject({ exchanges: 2, cells: [{ name: cell, folder: cell }, expect.objectContaining({ id: "fixture/sim_rc" })], legacy: true });
    expect(readIndex(dir).chats.find((x) => x.id === id)).not.toHaveProperty("item");
    expect(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")).schemaVersion).toBe(CHAT_INDEX_VERSION);
    // A legacy chat is listed for everyone, as before (it may hold others' exchanges).
    const other = await connect(ada, "zhinu");
    await other.call("cell.open", { id: "fixture/sim_rc" });
    expect((await list(other)).chats.map((x) => x.id)).toEqual([id]);
    other.close();
    again.close();
  });

  it("people.list: Niulang's page with no item yet is with nobody, not with the people of the cell opened last (batch 43 rs)", async () => {
    const b = await connect(ben, "zhinu"), a = await connect(ada, "zhinu"), n = await connect(ben, "niulang");
    for (const c of [b, a]) await c.call("cell.open", { id: "fixture/sim_rc" });
    expect((await b.call("people.list", {})).map((x) => x.person).sort()).toEqual(["Ada", "Ben"]);
    expect(await n.call("people.list", {})).toEqual([]);
    await n.call("fakeniulang.open" as never, { item: "box" } as never);
    await expect.poll(async () => (await n.call("people.list", {})).map((x) => x.person)).toEqual(["Ben"]);
    for (const c of [b, a, n]) c.close();
  });
});
