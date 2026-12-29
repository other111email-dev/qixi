/**
 * A stroke drawn across windows, kept once (Qixi Q0030, batch 35 t9): `kb.ink.across.*` through the session as a
 * client sees it. One file in chat/ink/ per stroke, who drew it from the connection, an agent removes only its own,
 * nothing written outside chat/ink/, and the other readers of chat/ink/ don't take it for theirs.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, acrossWords, connectSession, type InkAcross, parseCellInk, type Stroke } from "@zhinu/core";
import { CHAT_INK_DIR, newKbFiles } from "@zhinu/kb";
import { initKb, openKb } from "@zhinu/kb-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "@zhinu/agent";
import { memorySocket } from "./memory.ts";
import { Session } from "./session.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };

let ws = "", cfg = "";
const open: Session[] = [];
const join_ = (s: Session, a: Actor) => connectSession("mem://", a, memorySocket((sock) => s.connect(sock)));
beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-ink-across-"));
  ws = join(dir, "kb");
  cfg = join(dir, "cfg");
  mkdirSync(cfg);
  initKb(ws, newKbFiles("Ink across test"));
});
afterEach(() => {
  for (const s of open.splice(0)) s.close();
});
const session = () => {
  const s = new Session({}, { workspace: ws, configDir: cfg });
  open.push(s);
  return s;
};

const st = (id: string, pts: [number, number][], extra: Partial<Stroke> = {}): Stroke => ({ id, points: pts.map(([x, y]) => ({ x, y })), width: 2, color: "red", tool: "pen", ...extra }) as Stroke;
const across = (id: string): Omit<InkAcross, "by" | "at" | "origin"> => ({
  id,
  items: ["demo/rc"],
  stroke: st(id, [[50, 50], [150, 60], [250, 70]], { by: { kind: "agent", model: "fake" } }),
  window: { w: 1280, h: 800 },
  anchors: [
    { space: { type: "sheet", path: "/root" }, name: "sheet /root", piece: st(`${id}.1`, [[25, 25], [50, 30]]), drawnAt: { x: 50, y: 50 }, scale: 2, touches: ["near R1"], marks: [{ type: "symbol", id: "r1" }] },
    { space: { type: "board", side: "top" }, name: "the board (top side)", piece: st(`${id}.2`, [[10, 5], [35, 7]]), drawnAt: { x: 150, y: 60 }, scale: 4, touches: [], marks: [] },
  ],
});

describe("strokes across windows (Q0030)", () => {
  it("keeps each once in chat/ink/, stamped with who drew it, and lists them by place or cell", async () => {
    const s = session();
    const b = await join_(s, ben);
    expect(await b.call("kb.ink.across.put", { across: across("stroke-0001") })).toEqual({ id: "stroke-0001" });
    const files = readdirSync(join(ws, CHAT_INK_DIR));
    expect(files).toEqual(["across--stroke-0001.json"]);
    const text = readFileSync(join(ws, CHAT_INK_DIR, files[0]!), "utf8");
    // Not a cell's ink file, not kb.ink's.
    expect(parseCellInk(text)).toBeUndefined();
    expect(JSON.parse(text)).not.toHaveProperty("kind");
    // Indexed as plain data (as a cell's ink file, Q0024), never as kb.ink's own kind.
    expect(Object.values((await openKb(ws)).index.nodes).filter((n) => n.path.includes("across--")).map((n) => n.kind)).toEqual(["data"]);
    expect((await b.call("kb.ink.list", {})).spaces).toEqual([]);

    const [a] = (await b.call("kb.ink.across.list", {})).across;
    expect([a!.by, a!.origin]).toEqual(["Ben", "human"]);
    // The client said an agent drew it; the session says Ben did (D0016), on the whole stroke and each piece.
    expect([a!.stroke!.by, ...a!.anchors.map((x) => x.piece.by)]).toEqual([{ kind: "human", id: "Ben" }, { kind: "human", id: "Ben" }, { kind: "human", id: "Ben" }]);
    expect((await b.call("kb.ink.across.list", { spaces: ["board:top"] })).across).toHaveLength(1);
    expect((await b.call("kb.ink.across.list", { spaces: ["board:bottom"] })).across).toHaveLength(0);
    expect((await b.call("kb.ink.across.list", { item: "demo/rc" })).across).toHaveLength(1);
    expect(acrossWords(a!)).toMatch(/^One stroke by Ben \(.*\) drawn across 2 places, in order: 1\. sheet \/root: near R1; 2\. the board \(top side\)\. \[ink stroke-0001\]$/);

    // Kept again by its id (redo, a new colour): one file, still Ben's, still when he drew it.
    await b.call("kb.ink.across.put", { across: { ...across("stroke-0001"), stroke: st("stroke-0001", [[1, 1], [2, 2]], { color: "blue" }) } });
    const again = (await b.call("kb.ink.across.list", {})).across;
    expect(again.map((x) => [x.id, x.at, x.stroke!.color])).toEqual([["stroke-0001", a!.at, "blue"]]);
    expect(readdirSync(join(ws, CHAT_INK_DIR))).toEqual(["across--stroke-0001.json"]);
  });

  it("an agent keeps and removes only its own; people remove anyone's", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    await b.call("kb.ink.across.put", { across: across("bens-stroke") });
    await g.call("kb.ink.across.put", { across: across("agent-stroke") });
    const list = (await b.call("kb.ink.across.list", {})).across;
    expect(list.map((x) => [x.id, x.by, x.origin])).toEqual(expect.arrayContaining([["bens-stroke", "Ben", "human"], ["agent-stroke", "qwen3-coder-30b", "ai"]]));
    await expect(g.call("kb.ink.across.put", { across: across("bens-stroke") })).rejects.toThrow(/only rewrite its own/);
    await expect(g.call("kb.ink.across.remove", { ids: ["bens-stroke"] })).rejects.toThrow(/only remove its own/);
    expect(await g.call("kb.ink.across.remove", { ids: ["agent-stroke"] })).toEqual({ removed: 1 });
    expect(await b.call("kb.ink.across.remove", { ids: ["bens-stroke", "nope-nope"] })).toEqual({ removed: 1 });
    expect(readdirSync(join(ws, CHAT_INK_DIR))).toEqual([]);
  });

  it("writes nothing outside chat/ink/: ids are checked, links never written through, shapes checked", async () => {
    const s = session();
    const b = await join_(s, ben);
    for (const id of ["../../evil", "a/b-cdef", "..", "x", "abc def ghi"]) await expect(b.call("kb.ink.across.put", { across: { ...across("okay-okay"), id } })).rejects.toThrow(/id of letters/);
    // One place is not "across".
    await expect(b.call("kb.ink.across.put", { across: { ...across("one-place"), anchors: across("one-place").anchors.slice(0, 1) } })).rejects.toThrow();
    // A place that isn't one Zhinü knows.
    await expect(b.call("kb.ink.across.put", { across: { ...across("bad-space"), anchors: across("bad-space").anchors.map((x) => ({ ...x, space: { type: "disk", path: "/etc/passwd" } as never })) } })).rejects.toThrow();
    // A link in the file's place: refused, the target untouched.
    const outside = join(ws, "..", "outside.json");
    writeFileSync(outside, "keep");
    mkdirSync(join(ws, CHAT_INK_DIR), { recursive: true });
    symlinkSync(outside, join(ws, CHAT_INK_DIR, "across--linked-one.json"));
    await expect(b.call("kb.ink.across.put", { across: across("linked-one") })).rejects.toThrow(/plain file/);
    expect(readFileSync(outside, "utf8")).toBe("keep");
    expect((await b.call("kb.ink.across.list", {})).across).toEqual([]);
    expect(existsSync(join(ws, CHAT_INK_DIR, ".across--linked-one.json.tmp"))).toBe(false);
  });

  it("tells every window when one changes (kbInk)", async () => {
    const s = session();
    const b = await join_(s, ben);
    const other = await join_(s, ben);
    const heard: unknown[] = [];
    other.on("kbInk", (e) => heard.push(e));
    await b.call("kb.ink.across.put", { across: across("heard-one") });
    await b.call("kb.ink.across.remove", { ids: ["heard-one"] });
    await expect.poll(() => heard.length).toBe(2);
    expect(heard).toEqual([{ across: "heard-one", by: "Ben" }, { across: "heard-one", by: "Ben" }]);
  });

  it("the agent reads a stroke across windows as one mark, places in order, and draws one the same way", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    const ctx: ToolContext = { call: (m, p) => g.call(m as never, p as never) as never, project: async () => (await g.call("state.get", {}))?.project };
    await b.call("kb.ink.across.put", { across: across("bens-stroke") });
    const read = (await runTool("get_ink", {}, ctx)).text;
    expect(read).toContain("Drawn across windows");
    expect(read).toMatch(/One stroke by Ben .* drawn across 2 places, in order: 1\. sheet \/root: near R1; 2\. the board \(top side\)\. \[ink bens-stroke\]/);

    const drew = await runTool("draw_across", { places: [{ space: { type: "sheet", path: "/root" }, points: [{ x: 10, y: 10 }, { x: 20, y: 12 }] }, { space: { type: "board", side: "top" }, points: [{ x: 3, y: 4 }, { x: 8, y: 9 }] }], arrow: true }, ctx);
    expect(drew.isError).toBeFalsy();
    expect(drew.text).toMatch(/^Drew one stroke across 2 places, in order: 1\. sheet \/root; 2\. the board \(top side\)\. \[ink ai-/);
    const mine = (await b.call("kb.ink.across.list", {})).across.find((x) => x.origin === "ai")!;
    expect([mine.by, mine.stroke, mine.anchors.map((x) => [x.piece.id, x.piece.shape ?? "free", x.piece.by?.kind])]).toEqual(["qwen3-coder-30b", undefined, [[`${mine.id}.1`, "free", "agent"], [`${mine.id}.2`, "arrow", "agent"]]]);
    // A place Zhinü doesn't know: refused, nothing kept.
    expect((await runTool("draw_across", { places: [{ space: { type: "disk", path: "/etc" }, points: [{ x: 0, y: 0 }] }, { space: { type: "screen" }, points: [{ x: 0, y: 0 }] }] }, ctx)).text).toMatch(/isn't a place Zhinü knows/);
    expect((await b.call("kb.ink.across.list", {})).across).toHaveLength(2);
    expect((await runTool("get_ink", { all: true }, ctx)).text.match(/^- One /gm)).toHaveLength(2);
  });
});

// Batch 35 fix A: the review of t9 (sizes, the temp file, who changed it, undo after erase, ids, agents and broken files, get_ink by cell).
describe("strokes across windows: review fixes (batch 35 fix A)", () => {
  const files = () => readdirSync(join(ws, CHAT_INK_DIR)).sort();

  it("refuses long strings and a file over 1 MB; a person (not an agent) erases a file that doesn't parse", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    const long = "x".repeat(5000);
    await expect(b.call("kb.ink.across.put", { across: { ...across("long-color"), stroke: st("long-color", [[1, 1]], { color: long }) } })).rejects.toThrow(/longer than allowed/);
    await expect(b.call("kb.ink.across.put", { across: { ...across("long-path"), anchors: across("long-path").anchors.map((x, i) => (i ? x : { ...x, space: { type: "sheet", path: long } })) } })).rejects.toThrow(/longer than allowed/);
    await expect(b.call("kb.ink.across.put", { across: { ...across("long-mark"), anchors: across("long-mark").anchors.map((x, i) => (i ? x : { ...x, marks: [{ type: "symbol", id: long }] })) } })).rejects.toThrow(/longer than allowed/);
    // Under the point limit, but over 1 MB as a file.
    const n = 15_000, f = (i: number) => 123456.12345678901 + i;
    const big = { ...across("big-stroke"), stroke: { ...st("big-stroke", [[0, 0]]), points: Array.from({ length: n }, (_, i) => ({ x: f(i), y: f(i), p: 0.123456789012345 })) } };
    await expect(b.call("kb.ink.across.put", { across: big })).rejects.toThrow(/at most 1 MB/);
    expect(existsSync(join(ws, CHAT_INK_DIR)) ? files() : []).toEqual([]);
    // A broken or oversized file is erased by a person, never by an agent; it isn't listed either way.
    mkdirSync(join(ws, CHAT_INK_DIR), { recursive: true });
    writeFileSync(join(ws, CHAT_INK_DIR, "across--broken-file.json"), "{ not json");
    writeFileSync(join(ws, CHAT_INK_DIR, "across--huge-file1.json"), "x".repeat(1024 * 1024 + 1));
    expect((await b.call("kb.ink.across.list", {})).across).toEqual([]);
    await expect(g.call("kb.ink.across.remove", { ids: ["broken-file"] })).rejects.toThrow(/only the person/);
    expect(await b.call("kb.ink.across.remove", { ids: ["broken-file", "huge-file1"] })).toEqual({ removed: 2 });
    expect(files()).toEqual([]);
  });

  it("never writes through chat/ or chat/ink/ when either is a symbolic link; leaves no temp file", async () => {
    const s = session();
    const b = await join_(s, ben);
    const elsewhere = mkdtempSync(join(tmpdir(), "zhinu-ink-elsewhere-"));
    mkdirSync(join(ws, "chat"), { recursive: true });
    symlinkSync(elsewhere, join(ws, CHAT_INK_DIR));
    await expect(b.call("kb.ink.across.put", { across: across("linked-dir") })).rejects.toThrow(/isn't a folder/);
    expect(readdirSync(elsewhere)).toEqual([]);
    expect((await b.call("kb.ink.across.list", {})).across).toEqual([]);

    // chat/ itself a link.
    const ws2 = join(mkdtempSync(join(tmpdir(), "zhinu-ink-across2-")), "kb");
    initKb(ws2, newKbFiles("Ink across link test"));
    const real = join(ws2, "chat");
    renameSync(real, join(ws2, "..", "real-chat"));
    symlinkSync(join(ws2, "..", "real-chat"), real);
    const s2 = new Session({}, { workspace: ws2, configDir: cfg });
    open.push(s2);
    const b2 = await join_(s2, ben);
    await expect(b2.call("kb.ink.across.put", { across: across("linked-chat") })).rejects.toThrow(/isn't a folder/);
    expect(existsSync(join(ws2, "..", "real-chat", "ink", "across--linked-chat.json"))).toBe(false);

    // A plain put leaves only its file (the temp, randomly named and made new, is renamed away).
    const ws3 = join(mkdtempSync(join(tmpdir(), "zhinu-ink-across3-")), "kb");
    initKb(ws3, newKbFiles("Ink across temp test"));
    const s3 = new Session({}, { workspace: ws3, configDir: cfg });
    open.push(s3);
    await (await join_(s3, ben)).call("kb.ink.across.put", { across: across("plain-put") });
    expect(readdirSync(join(ws3, CHAT_INK_DIR))).toEqual(["across--plain-put.json"]);
  });

  it("a person changing someone else's stroke: colour and width keep who drew it; a new shape says who changed it", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    await g.call("kb.ink.across.put", { across: across("agent-drew") });
    const get = async () => (await b.call("kb.ink.across.list", {})).across.find((x) => x.id === "agent-drew")!;
    const first = await get();
    // A new colour and width by Ben: still the agent's, nothing recorded as changed.
    const recolour = { ...across("agent-drew"), stroke: { ...across("agent-drew").stroke!, color: "blue", width: 5 }, anchors: across("agent-drew").anchors.map((x) => ({ ...x, piece: { ...x.piece, color: "blue", width: 5 } })) };
    await b.call("kb.ink.across.put", { across: recolour });
    const r = await get();
    expect([r.by, r.origin, r.at, r.editedBy, r.stroke!.color, r.anchors[0]!.piece.by?.kind]).toEqual(["qwen3-coder-30b", "ai", first.at, undefined, "blue", "agent"]);
    // The client can't claim it either.
    await b.call("kb.ink.across.put", { across: { ...recolour, editedBy: "nobody", editedAt: "2000-01-01" } as never });
    expect((await get()).editedBy).toBeUndefined();
    // A new shape by Ben: still drawn by the agent, changed by Ben.
    await b.call("kb.ink.across.put", { across: { ...recolour, anchors: recolour.anchors.map((x) => ({ ...x, piece: { ...x.piece, points: [{ x: 0, y: 0 }, { x: 99, y: 99 }] } })) } });
    const e = await get();
    expect([e.by, e.origin, e.at, e.editedBy, typeof e.editedAt]).toEqual(["qwen3-coder-30b", "ai", first.at, "Ben", "string"]);
    expect(acrossWords(e)).toMatch(/One stroke by qwen3-coder-30b \(an agent\) \(.*, changed by Ben \(.*\)\)/);
    // The agent's own change to its stroke records nothing new (and keeps Ben's note).
    await g.call("kb.ink.across.put", { across: { ...recolour, anchors: recolour.anchors.map((x) => ({ ...x, piece: { ...x.piece, points: [{ x: 1, y: 1 }] } })) } });
    expect((await get()).editedBy).toBe("Ben");
    // Ben's own stroke, changed by Ben: no note.
    await b.call("kb.ink.across.put", { across: across("bens-own1") });
    await b.call("kb.ink.across.put", { across: { ...across("bens-own1"), stroke: st("bens-own1", [[9, 9]]) } });
    expect((await b.call("kb.ink.across.list", {})).across.find((x) => x.id === "bens-own1")!.editedBy).toBeUndefined();
  });

  it("undo after erasing puts the stroke back as who drew it, then; a different stroke under the same id is the putter's", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    await g.call("kb.ink.across.put", { across: across("agent-undo") });
    const [before] = (await b.call("kb.ink.across.list", {})).across;
    await b.call("kb.ink.across.remove", { ids: ["agent-undo"] });
    // Undo: the client puts back the stroke as it had it (stamps and all).
    await b.call("kb.ink.across.put", { across: before! });
    const [after] = (await b.call("kb.ink.across.list", {})).across;
    expect(after).toEqual(before);
    expect([after!.by, after!.origin, after!.stroke?.by?.kind, after!.anchors[0]!.piece.by?.kind]).toEqual(["qwen3-coder-30b", "ai", "agent", "agent"]);
    // Erased again, and something else put under its id: that's Ben's.
    await b.call("kb.ink.across.remove", { ids: ["agent-undo"] });
    await b.call("kb.ink.across.put", { across: { ...before!, anchors: before!.anchors.map((x) => ({ ...x, piece: { ...x.piece, points: [{ x: 5, y: 5 }] } })) } });
    const [other] = (await b.call("kb.ink.across.list", {})).across;
    expect([other!.by, other!.origin, other!.anchors[0]!.piece.by?.kind]).toEqual(["Ben", "human", "human"]);
    // Another agent putting back a person's erased stroke doesn't make it the person's.
    await b.call("kb.ink.across.put", { across: across("bens-undo1") });
    const [bens] = (await b.call("kb.ink.across.list", {})).across.filter((x) => x.id === "bens-undo1");
    await b.call("kb.ink.across.remove", { ids: ["bens-undo1"] });
    await g.call("kb.ink.across.put", { across: bens! });
    expect((await b.call("kb.ink.across.list", {})).across.find((x) => x.id === "bens-undo1")!.origin).toBe("ai");
  });

  it("lists a file only under its own id; an agent can't write over a file it can't read, a person can", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    await b.call("kb.ink.across.put", { across: across("real-one1") });
    const text = readFileSync(join(ws, CHAT_INK_DIR, "across--real-one1.json"), "utf8");
    writeFileSync(join(ws, CHAT_INK_DIR, "across--fake-one1.json"), text);
    expect((await b.call("kb.ink.across.list", {})).across.map((x) => x.id)).toEqual(["real-one1"]);
    // A newer version, broken, or another id under this name: not the agent's to write over.
    writeFileSync(join(ws, CHAT_INK_DIR, "across--newer-one.json"), text.replace('"schemaVersion": 1', '"schemaVersion": 2'));
    for (const id of ["newer-one", "fake-one1"]) await expect(g.call("kb.ink.across.put", { across: across(id) })).rejects.toThrow(/can't read/);
    expect(readFileSync(join(ws, CHAT_INK_DIR, "across--newer-one.json"), "utf8")).toContain('"schemaVersion": 2');
    await b.call("kb.ink.across.put", { across: across("newer-one") });
    expect((await b.call("kb.ink.across.list", {})).across.map((x) => x.id).sort()).toEqual(["newer-one", "real-one1"]);
  });

  it("get_ink lists the strokes across windows on the chat's open cell only (touching)", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    await b.call("kb.ink.across.put", { across: across("on-this-cell") });
    await b.call("kb.ink.across.put", { across: { ...across("on-another1"), items: ["demo/other"] } });
    expect((await b.call("kb.ink.across.list", { touching: { items: ["demo/rc"] } })).across.map((x) => x.id)).toEqual(["on-this-cell"]);
    expect((await b.call("kb.ink.across.list", { touching: { spaces: ["board:top"] } })).across).toHaveLength(2);
    expect((await b.call("kb.ink.across.list", { touching: { spaces: ["board:bottom"] } })).across).toHaveLength(0);
    const ctx: ToolContext = {
      call: (m, p) => (m === "window.target" ? Promise.resolve({ app: "zhinu", designId: "demo/rc" }) : g.call(m as never, p as never)) as never,
      project: async () => undefined,
    };
    const read = (await runTool("get_ink", { all: true }, ctx)).text;
    expect(read).toContain("[ink on-this-cell]");
    expect(read).not.toContain("on-another1");
    // The agent's draw_across is on the open cell too.
    await runTool("draw_across", { places: [{ space: { type: "sheet", path: "/root" }, points: [{ x: 1, y: 1 }] }, { space: { type: "screen" }, points: [{ x: 2, y: 2 }] }] }, ctx);
    expect((await b.call("kb.ink.across.list", {})).across.find((x) => x.origin === "ai")!.items).toEqual(["demo/rc"]);
  });
});
