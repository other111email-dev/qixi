/**
 * Host add-ons (D0224 §1, D0225) and the knowledge base's own ink, whiteboards, files and chat with no design
 * open (D0225), through the session as a client sees it.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { type Actor, connectSession, inkSpaceKey, type InkSpace, type ModuleManifest, type Stroke } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { initKb, openKb } from "@zhinu/kb-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ToolContext } from "@zhinu/agent";
import type { HostAddon } from "./host-addon.ts";
import { memorySocket } from "./memory.ts";
import { Session } from "./session.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const viewer: Actor = { kind: "human", id: "Visitor", role: "technician" };

const manifest: ModuleManifest = {
  id: "testhost", name: "Test host add-on", description: "A host's add-on for tests.", depends: [], decisions: ["0225"], why: "tests",
  methods: ["testhost.whoami", "testhost.write"], events: ["testhost.changed"], cli: [], panels: [], knowledge: { kinds: [], paths: [] },
};

/** Records what its handlers saw, so the tests can check `by` came from the actor. */
const seen: { method: string; workspace: string; actor: Actor; params: unknown }[] = [];
const addon = (): HostAddon => ({
  manifest,
  handlers: (workspace) => ({
    "testhost.whoami": async (params: unknown, ctx) => {
      seen.push({ method: "whoami", workspace, actor: ctx.actor, params });
      return { by: ctx.actor.kind === "human" ? ctx.actor.id : ctx.actor.model, workspace: ctx.workspace };
    },
    "testhost.write": async (params: unknown, ctx) => {
      seen.push({ method: "write", workspace, actor: ctx.actor, params });
      ctx.emit("testhost.changed", { by: ctx.actor.id });
      return null;
    },
  }),
  tools: [{
    name: "testhost_whoami",
    description: "Who is asking.",
    input: z.object({ loud: z.boolean().optional() }) as never,
    run: (async (a: { loud?: boolean }, ctx: ToolContext) => {
      const r = (await ctx.call("testhost.whoami" as never, {} as never)) as { by: string };
      return a.loud ? r.by.toUpperCase() : r.by;
    }) as never,
  }],
  prompt: "You can also say who is asking (testhost_whoami).",
  capabilities: { "testhost.write": "edit_design" },
});

let ws = "";
let cfg = "";
const open: Session[] = [];
function session(features = "testhost") {
  process.env.ZHINU_FEATURES = features;
  const s = new Session({}, { workspace: ws, configDir: cfg, addons: [addon()] });
  open.push(s);
  return s;
}
const join_ = (s: Session, a: Actor) => connectSession("mem://", a, memorySocket((sock) => s.connect(sock)));

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-host-addon-"));
  ws = join(dir, "kb");
  cfg = join(dir, "cfg");
  mkdirSync(cfg);
  initKb(ws, newKbFiles("Host add-on test"));
  seen.length = 0;
});
afterEach(() => {
  for (const s of open.splice(0)) s.close();
  delete process.env.ZHINU_FEATURES;
});

const stroke = (id: string, by?: unknown): Stroke => ({ id, points: [{ x: 0, y: 0 }, { x: 10, y: 5 }], width: 2, color: "red", tool: "pen", ...(by ? { by } : {}) }) as Stroke;

describe("host add-ons (D0225)", () => {
  it("are called with the caller's actor, never a by parameter", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    expect(await b.call("testhost.whoami" as never, { by: "Mallory" } as never)).toEqual({ by: "Ben", workspace: ws });
    expect(await g.call("testhost.whoami" as never, {} as never)).toEqual({ by: "qwen3-coder-30b", workspace: ws });
    expect(seen.map((x) => x.actor.id)).toEqual(["Ben", "chat-1"]);
    // Events the manifest lists reach every connection.
    const got = new Promise((r) => b.on("testhost.changed" as never, r as never));
    await g.call("testhost.write" as never, {} as never);
    expect(await got).toEqual({ by: "chat-1" });
  });

  it("hold their methods to the role (D0069)", async () => {
    const s = session();
    const v = await join_(s, viewer);
    await expect(v.call("testhost.write" as never, {} as never)).rejects.toThrow(/technician/i);
    expect(await v.call("testhost.whoami" as never, {} as never)).toMatchObject({ by: "Visitor" });
  });

  it("list their tools and prompt only while on, and run tools as the caller", async () => {
    const s = session();
    const g = await join_(s, agent);
    const listed = await g.call("addons.tools", {});
    expect(listed.tools.map((t) => [t.name, t.module])).toEqual([["testhost_whoami", "testhost"]]);
    expect(listed.tools[0]!.inputSchema).toMatchObject({ type: "object", properties: { loud: { type: "boolean" } } });
    expect(listed.prompts).toEqual([{ module: "testhost", text: "You can also say who is asking (testhost_whoami)." }]);
    expect(await g.call("addons.tool.run", { name: "testhost_whoami", args: { loud: true } })).toEqual({ text: "QWEN3-CODER-30B", isError: false });
    expect((await g.call("addons.tool.run", { name: "testhost_whoami", args: { loud: "very" } })).isError).toBe(true);
    // The features list knows it like a built-in add-on.
    expect((await g.call("features.list", {})).modules.find((m) => m.id === "testhost")).toMatchObject({ on: true, core: false });

    const off = session("core");
    const g2 = await join_(off, agent);
    expect(await g2.call("addons.tools", {})).toEqual({ tools: [], prompts: [] });
    await expect(g2.call("testhost.whoami" as never, {} as never)).rejects.toThrow(/Test host add-on add-on, which is off/);
    expect((await g2.call("addons.tool.run", { name: "testhost_whoami", args: {} })).text).toMatch(/add-on is off/);
  });

  it("can't take the session's own methods or another add-on's", () => {
    process.env.ZHINU_FEATURES = "core";
    const bad = (m: Partial<ModuleManifest>, handlers: Record<string, unknown>) => () =>
      new Session({}, { workspace: ws, configDir: cfg, addons: [{ manifest: { ...manifest, id: "bad", name: "Bad", methods: [], ...m }, handlers: () => handlers as never }] });
    expect(bad({ methods: ["system."] }, {})).toThrow(/overlaps the system add-on/);
    expect(bad({ id: "bad2", methods: ["bad2.x"] }, { "files.list": async () => ({}) })).toThrow(/session's own methods|doesn't list/);
    expect(bad({ id: "bad3", methods: ["bad3.x"] }, {})).toThrow(/no handler for bad3.x/);
  });
});

describe("the knowledge base with no design open (D0226)", () => {
  it("lists its files", async () => {
    const s = session();
    const b = await join_(s, ben);
    const r = await b.call("files.list", {});
    expect(r.kb?.dir).toBe(ws);
    expect(r.kb?.files.map((f) => f.path)).toContain("_kb/kb.json");
    expect(r.design).toBeUndefined();
  });

  it("keeps ink by space with who drew it, and only lets an agent remove its own", async () => {
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    const space = { type: "panel", panel: "fit", view: "list", title: "Fit list" };
    // The client claims an author; the session stamps the real one.
    const mine = await b.call("kb.ink.put", { space: "panel:fit", ink: { space, strokes: [stroke("s1", { kind: "agent", model: "fake" })] } });
    const its = await g.call("kb.ink.put", { space: "panel:fit", ink: { space, strokes: [stroke("s2")] } });
    await expect(b.call("kb.ink.put", { space: "panel:other", ink: { space, strokes: [stroke("s3")] } })).rejects.toThrow(/isn't this space's/);

    const ink = (await b.call("kb.ink.get", { space: "panel:fit" })).ink;
    expect(ink.map((m) => [m.by, m.origin, m.strokes[0]!.by])).toEqual([
      ["Ben", "human", { kind: "human", id: "Ben" }],
      ["qwen3-coder-30b", "ai", { kind: "agent", id: "chat-1", model: "qwen3-coder-30b" }],
    ]);
    expect(await b.call("kb.ink.list", {})).toEqual({ spaces: [{ space: "panel:fit", title: "Fit list", count: 2 }] });
    // `marks` (batch 41 v1): each place's ink in the same call, exactly as kb.ink.get answers it (one call, not one per place).
    expect(await b.call("kb.ink.list", { marks: true })).toEqual({ spaces: [{ space: "panel:fit", title: "Fit list", count: 2, ink }] });

    await expect(g.call("kb.ink.remove", { space: "panel:fit", ids: [mine.id] })).rejects.toThrow(/only remove its own/);
    expect(await g.call("kb.ink.remove", { space: "panel:fit", ids: [its.id] })).toEqual({ removed: 1 });
    expect((await b.call("kb.ink.get", { space: "panel:fit" })).ink.map((m) => m.id)).toEqual([mine.id]);

    // Written through writeNode: the file is a node with provenance, and the knowledge base check is clean.
    const kb = await openKb(ws);
    const node = Object.values(kb.index.nodes).find((n) => n.kind === "ink")!;
    expect(node.path).toMatch(/^chat\/ink\/panel-fit-[0-9a-f]{6}\.json$/); // raw conversation, in chat/ (D0460)
    expect(JSON.parse(readFileSync(join(ws, node.path), "utf8"))).toMatchObject({ schemaVersion: 3, kind: "ink", space: "panel:fit", provenance: { origin: "ai", by: "qwen3-coder-30b", on_behalf_of: "Ben" } });
    expect(kb.index.findings.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("ink written to one place at the same time is all kept: strokes, a mark rewritten, one removed (batch 46 item 1)", async () => {
    // On a cell, as a 3D view's ink is: the cell is looked up between reading the file and writing it.
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    const space = { type: "view", item: "box-item", camera: { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0], fov: 50 }, size: [800, 600] };
    const key = inkSpaceKey(space as unknown as InkSpace);
    const st = (id: string, x = 0) => ({ id, points: [{ x, y: 0 }, { x: x + 10, y: 0 }], width: 3, color: "red", tool: "pen" as const });
    const b = await join_(session(), ben);
    const put = (id: string) => b.call("kb.ink.put", { space: key, ink: { space, strokes: [st(id)] } });
    const first = await put("s0");
    await Promise.all(["s1", "s2", "s3", "s4"].map(put));
    const ids = async () => (await b.call("kb.ink.get", { space: key })).ink.flatMap((m) => m.strokes.map((x) => x.id)).sort();
    expect(await ids()).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    const [, , r] = await Promise.all([
      b.call("kb.ink.put", { space: key, ink: { space, strokes: [st("s0", 50)] }, replaces: first.id }),
      put("s5"),
      b.call("kb.ink.get", { space: key }).then((g) => b.call("kb.ink.remove", { space: key, ids: [g.ink.find((m) => m.strokes[0]!.id === "s1")!.id] })),
    ]);
    expect(r).toEqual({ removed: 1 });
    expect(await ids()).toEqual(["s0", "s2", "s3", "s4", "s5"]);
    expect((await b.call("kb.ink.get", { space: key })).ink.find((m) => m.id === first.id)!.strokes[0]!.points[0]!.x).toBe(50);
    // One refused write doesn't hold up the next.
    await expect(b.call("kb.ink.put", { space: key, ink: { space, strokes: [st("x")] }, replaces: "gone" })).rejects.toThrow(/No ink gone/);
    await put("s6");
    expect(await ids()).toContain("s6");
  });

  it("files a space's ink with the item it's about", async () => {
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    const s = session();
    const b = await join_(s, ben);
    const space = { type: "view", item: "box-item", camera: { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0], fov: 50 }, size: [800, 600] };
    // A 3D view's key names the item and the camera (D0227), so ink from another angle is its own space.
    const key = inkSpaceKey(space as InkSpace);
    expect(key).toBe("view:box-item@0,0,100,0,0,0");
    await expect(b.call("kb.ink.put", { space: "view:box-item", ink: { space, strokes: [stroke("v0")] } })).rejects.toThrow(/isn't this space's/);
    await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("v1")] } });
    const n = Object.values((await openKb(ws)).index.nodes).find((x) => x.kind === "ink")!;
    // In chat/ink/ with the item named in the file (D0460), not in the item's folder.
    expect(n.path).toMatch(/^chat\/ink\/view-box-item-[0-9-]+-[0-9a-f]{6}\.json$/);
    expect(JSON.parse(readFileSync(join(ws, n.path), "utf8")).item).toBe("box-item");
    expect(await b.call("kb.ink.list", { item: "box-item" })).toEqual({ spaces: [{ space: key, count: 1 }] });
    expect(await b.call("kb.ink.list", { item: "other" })).toEqual({ spaces: [] });
    expect((await b.call("kb.ink.list", { item: "box-item", marks: true })).spaces[0]!.ink).toEqual((await b.call("kb.ink.get", { space: key })).ink);
    await expect(b.call("kb.ink.put", { space: "view:nope@0,0,100,0,0,0", ink: { space: { ...space, item: "nope" }, strokes: [stroke("v2")] } })).rejects.toThrow(/No item "nope"/);
  });

  it("keeps a 3D view's strokes in the model (ink v2, Niulang D0220), and reads a v1 file as v2 with none", async () => {
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    const s = session();
    const b = await join_(s, ben);
    const space = { type: "view", item: "box-item", camera: { position: [0, 0, 100], target: [0, 0, 0], up: [0, 1, 0], fov: 50 }, size: [800, 600] };
    const key = inkSpaceKey(space as InkSpace);
    const world = [{ stroke: "w1", kind: "surface", points: [[0, 0, 10], [1, 0, 10]], words: "on the top" }, { stroke: "not-in-this-mark", kind: "flat", points: [], words: "" }];
    await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")], world: world as never } });
    const [m] = (await b.call("kb.ink.get", { space: key })).ink;
    expect(m!.world).toEqual([world[0]]);
    // Only a view has a place in the model; a bad shape is refused.
    await expect(b.call("kb.ink.put", { space: "panel:fit", ink: { space: { type: "panel", panel: "fit", view: "list" }, strokes: [stroke("p")], world: [world[0]] as never } })).rejects.toThrow(/3D view/);
    await expect(b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w2")], world: [{ stroke: "w2", kind: "nope" }] as never } })).rejects.toThrow();
    // An older file (v1, before L4): read as v2, its marks with no world (2D view ink, shown as ghosts).
    const n = Object.values((await openKb(ws)).index.nodes).find((x) => x.kind === "ink")!;
    const file = JSON.parse(readFileSync(join(ws, n.path), "utf8"));
    writeFileSync(join(ws, n.path), JSON.stringify({ ...file, schemaVersion: 1, marks: file.marks.map(({ world: _, ...rest }: { world?: unknown }) => rest) }));
    const old = (await b.call("kb.ink.get", { space: key })).ink;
    expect(old).toHaveLength(1);
    expect(old[0]!.world).toBeUndefined();
    // Writing again writes the current version (v3, Niulang 0222).
    await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w3")] } });
    expect(JSON.parse(readFileSync(join(ws, n.path), "utf8")).schemaVersion).toBe(3);
    // "Keep it flat" rewrites a mark in place (`replaces`): same id, author and time, in the same place in the file.
    const before = (await b.call("kb.ink.get", { space: key })).ink;
    const flat = [{ stroke: "w1", kind: "flat", points: [], words: "" }];
    const g = await join_(s, agent);
    await expect(g.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")], world: flat as never }, replaces: before[0]!.id })).rejects.toThrow(/only rewrite its own/);
    await expect(b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")] }, replaces: "no-such" })).rejects.toThrow(/No ink/);
    const r = await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")], world: flat as never }, replaces: before[0]!.id });
    expect(r.id).toBe(before[0]!.id);
    const after = (await b.call("kb.ink.get", { space: key })).ink;
    expect(after.map((x) => x.id)).toEqual(before.map((x) => x.id));
    expect(after[0]).toMatchObject({ by: before[0]!.by, at: before[0]!.at, origin: before[0]!.origin, world: flat });
    expect(after[0]!.strokes[0]!.by).toEqual(before[0]!.strokes[0]!.by);
    // Show through (Niulang 0222): only on strokes read into the model; a flat one (or one with no reading) is drawn
    // flat at its own camera, where it would change nothing, and no reading is made up to carry it (review, batch 26).
    await expect(b.call("kb.ink.through", { space: key, marks: [after[0]!.id], on: true })).rejects.toThrow(/no place in the model|has a place/);
    const second = (await b.call("kb.ink.get", { space: key })).ink[1]!;
    await expect(b.call("kb.ink.through", { space: key, marks: [second.id], on: true })).rejects.toThrow(/has a place in the model/);
    expect((await b.call("kb.ink.get", { space: key })).ink[1]!.world).toBeUndefined();
    const read = [{ stroke: "w1", kind: "surface", points: [[0, 0, 10]], words: "on the top" }];
    await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")], world: read as never }, replaces: after[0]!.id });
    // Anyone may set it on anyone's ink, per stroke, with who and when; off takes it away.
    expect(await g.call("kb.ink.through", { space: key, marks: [after[0]!.id], on: true })).toEqual({ changed: 1 });
    const shown = (await b.call("kb.ink.get", { space: key })).ink[0]!;
    expect(shown.world![0]).toMatchObject({ stroke: "w1", kind: "surface", through: { by: "qwen3-coder-30b", origin: "ai" } });
    expect(await b.call("kb.ink.through", { space: key, marks: [after[0]!.id], on: true })).toEqual({ changed: 0 });
    // A rewrite from a view's older copy (its ink followed its face) keeps the flag set meanwhile.
    const moved = [{ stroke: "w1", kind: "surface", points: [[0, 0, 12]], words: "on the top" }];
    await b.call("kb.ink.put", { space: key, ink: { space, strokes: [stroke("w1")], world: moved as never }, replaces: after[0]!.id });
    expect((await b.call("kb.ink.get", { space: key })).ink[0]!.world![0]).toMatchObject({ points: [[0, 0, 12]], through: { by: "qwen3-coder-30b" } });
    expect(await b.call("kb.ink.through", { space: key, marks: [after[0]!.id], strokes: ["w1"], on: false })).toEqual({ changed: 1 });
    expect((await b.call("kb.ink.get", { space: key })).ink[0]!.world![0]!.through).toBeUndefined();
    await expect(b.call("kb.ink.through", { space: key, marks: ["nope"], on: true })).rejects.toThrow(/None of/);
  });

  it("keeps a cell's whiteboards in its views/whiteboard/ (Q0031), renames and removes them, and reads them back in a new session", async () => {
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    const s = session();
    const b = await join_(s, ben);
    const g = await join_(s, agent);
    // No whiteboard outside a cell (Qixi Q0031): no item, refused, nothing written.
    await expect(b.call("kb.whiteboard.put", { whiteboard: { id: "wb-top", name: "Top", strokes: [], shapes: [] } })).rejects.toThrow(/view of a cell/);
    expect(existsSync(join(ws, "chat/whiteboards"))).toBe(false);
    const { id } = await b.call("kb.whiteboard.put", { whiteboard: { id: "wb-fit", name: "Fit ideas", strokes: [stroke("a")], shapes: [{ id: "n1", kind: "sticky", at: { x: 1, y: 2 }, text: "standoff 3?", w: 40, h: 30, color: "yellow", strokes: [], source: "typed" }] }, item: "box-item" });
    expect(id).toBe("wb-fit");
    // The agent adds a stroke and tries to take over Ben's: kept strokes keep their author.
    const cur = (await g.call("kb.whiteboard.get", { id })).whiteboard;
    await g.call("kb.whiteboard.put", { whiteboard: { ...cur, strokes: [stroke("a", { kind: "agent", model: "x" }), stroke("b")] } });
    await b.call("kb.whiteboard.rename", { id, name: "Fit, round 2" });
    await expect(b.call("kb.whiteboard.put", { whiteboard: { id: "wb-other", name: "Fit, round 2", strokes: [], shapes: [] }, item: "box-item" })).rejects.toThrow(/already a whiteboard/);
    s.close();

    const again = await join_(session(), ben);
    expect(await again.call("kb.whiteboard.list", {})).toEqual({ whiteboards: [] });
    expect(await again.call("kb.whiteboard.list", { item: "box-item" })).toEqual({ whiteboards: [{ id: "wb-fit", name: "Fit, round 2", item: "box-item" }] });
    const wb = (await again.call("kb.whiteboard.get", { id: "wb-fit" })).whiteboard;
    expect(wb.strokes.map((x) => [x.id, x.by])).toEqual([["a", { kind: "human", id: "Ben" }], ["b", { kind: "agent", id: "chat-1", model: "qwen3-coder-30b" }]]);
    expect(wb.shapes[0]).toMatchObject({ id: "n1", by: { kind: "human", id: "Ben" } });
    // The one board format (v2), in the cell's whiteboard view; no knowledge base node; the old file name gone.
    const file = JSON.parse(readFileSync(join(ws, "projects/box/box/views/whiteboard/Fit, round 2.json"), "utf8"));
    expect(file).toMatchObject({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-fit", name: "Fit, round 2", provenance: { origin: "human", by: "Ben" } });
    expect(file.kind).toBeUndefined();
    expect(existsSync(join(ws, "projects/box/box/views/whiteboard/Fit ideas.json"))).toBe(false);
    const kb = await openKb(ws);
    expect(Object.values(kb.index.nodes).filter((n) => n.kind === "whiteboard")).toEqual([]);
    expect(kb.index.findings.filter((f) => f.severity === "error")).toEqual([]);

    expect(await again.call("kb.whiteboard.remove", { id: "wb-fit" })).toEqual({ removed: true });
    expect(await again.call("kb.whiteboard.list", { item: "box-item" })).toEqual({ whiteboards: [] });
    // The last board gone: no whiteboard view (an empty folder is no view).
    expect(existsSync(join(ws, "projects/box/box/views/whiteboard"))).toBe(false);
    // In the Qixi trash, restorable, saying who removed it (batch 36 f2: was deleted).
    const entries = readdirSync(join(ws, "_kb/local/trash")).filter((n) => n !== "proposed");
    const entry = entries.map((n) => JSON.parse(readFileSync(join(ws, "_kb/local/trash", n, "entry.json"), "utf8"))).find((t) => t.paths?.[0] === "projects/box/box/views/whiteboard/Fit, round 2.json");
    expect(entry).toMatchObject({ format: "zhinu-trash/1", origin: "human", by: "Ben", why: 'whiteboard "Fit, round 2" removed' });
    expect(JSON.parse(readFileSync(join(ws, "_kb/local/trash", entry.id, "files/projects/box/box/views/whiteboard/Fit, round 2.json"), "utf8"))).toMatchObject({ id: "wb-fit" });
  });

  it("two cells' boards are each in their own view; the same name in two cells is fine; Zhinü's fields on a board are kept", async () => {
    for (const c of ["box", "lid"]) {
      mkdirSync(join(ws, "projects", c, c), { recursive: true });
      writeFileSync(join(ws, "projects", c, c, "item.json"), JSON.stringify({ id: `${c}-item`, kind: "item", title: c }));
    }
    const b = await join_(session(), ben);
    await b.call("kb.whiteboard.put", { whiteboard: { id: "wb-box", name: "Ideas", strokes: [], shapes: [] }, item: "box-item" });
    await b.call("kb.whiteboard.put", { whiteboard: { id: "wb-lid", name: "Ideas", strokes: [], shapes: [] }, item: "lid-item" });
    expect(await b.call("kb.whiteboard.list", { item: "box-item" })).toEqual({ whiteboards: [{ id: "wb-box", name: "Ideas", item: "box-item" }] });
    expect(existsSync(join(ws, "projects/lid/lid/views/whiteboard/Ideas.json"))).toBe(true);
    // A board Zhinü wrote (the layout's: board, mmPerUnit) keeps its board flag when Niulang edits it.
    writeFileSync(join(ws, "projects/box/box/views/whiteboard/Layout.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-layout", name: "Layout", board: true, mmPerUnit: 1, strokes: [], shapes: [] }));
    const lay = (await b.call("kb.whiteboard.get", { id: "wb-layout" })).whiteboard;
    await b.call("kb.whiteboard.put", { whiteboard: { ...lay, strokes: [stroke("z")] } });
    expect(JSON.parse(readFileSync(join(ws, "projects/box/box/views/whiteboard/Layout.json"), "utf8"))).toMatchObject({ board: true, mmPerUnit: 1, strokes: [{ id: "z" }] });
    // Renaming moves the board's own file in its cell.
    await b.call("kb.whiteboard.rename", { id: "wb-box", name: "Box ideas" });
    expect(existsSync(join(ws, "projects/box/box/views/whiteboard/Box ideas.json"))).toBe(true);
    expect(existsSync(join(ws, "projects/box/box/views/whiteboard/Ideas.json"))).toBe(false);
  });

  it("copied cells sharing a board id: get, put, rename and remove act on the caller's cell only; with no cell, refused (batch 35 fix W 1)", async () => {
    for (const c of ["box", "copy"]) {
      mkdirSync(join(ws, "projects", c, c, "views", "whiteboard"), { recursive: true });
      writeFileSync(join(ws, "projects", c, c, "item.json"), JSON.stringify({ id: `${c}-item`, kind: "item", title: c }));
      writeFileSync(join(ws, "projects", c, c, "views/whiteboard/Ideas.json"), JSON.stringify({ format: "qixi-whiteboard", schemaVersion: 2, id: "wb-same", name: "Ideas", strokes: [], shapes: [], note: c }));
    }
    const b = await join_(session(), ben);
    const fileOf = (c: string, n = "Ideas") => JSON.parse(readFileSync(join(ws, `projects/${c}/${c}/views/whiteboard/${n}.json`), "utf8"));
    // Each cell's board, by its cell; with no cell the id is two cells' and is refused, not guessed.
    expect(fileOf("copy").note).toBe("copy");
    await expect(b.call("kb.whiteboard.get", { id: "wb-same" })).rejects.toThrow(/more than one cell/);
    const mine = (await b.call("kb.whiteboard.get", { id: "wb-same", item: "copy-item" })).whiteboard;
    await b.call("kb.whiteboard.put", { whiteboard: { ...mine, strokes: [stroke("c1")] }, item: "copy-item" });
    expect(fileOf("copy").strokes).toHaveLength(1);
    expect(fileOf("box").strokes).toEqual([]);
    await expect(b.call("kb.whiteboard.put", { whiteboard: { ...mine, strokes: [] } })).rejects.toThrow(/more than one cell/);
    await b.call("kb.whiteboard.rename", { id: "wb-same", name: "Copy ideas", item: "copy-item" });
    expect(fileOf("copy", "Copy ideas").note).toBe("copy");
    expect(fileOf("box").name).toBe("Ideas");
    expect(await b.call("kb.whiteboard.remove", { id: "wb-same", item: "copy-item" })).toEqual({ removed: true });
    expect(existsSync(join(ws, "projects/copy/copy/views/whiteboard"))).toBe(false);
    expect(fileOf("box").note).toBe("box");
    // One cell left with the id: found with no cell, as before.
    expect((await b.call("kb.whiteboard.get", { id: "wb-same" })).whiteboard.name).toBe("Ideas");
  });

  it("a whiteboard view behind a symbolic link is never written; the last board's removal leaves another app's temp file (fix W 3, 4)", async () => {
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    mkdirSync(join(ws, "projects", "lid", "lid"), { recursive: true });
    writeFileSync(join(ws, "projects", "lid", "lid", "item.json"), JSON.stringify({ id: "lid-item", kind: "item", title: "Lid" }));
    const outside = mkdtempSync(join(tmpdir(), "zhinu-outside-"));
    symlinkSync(outside, join(ws, "projects/lid/lid/views"));
    const b = await join_(session(), ben);
    await expect(b.call("kb.whiteboard.put", { whiteboard: { id: "wb-l", name: "Lid", strokes: [], shapes: [] }, item: "lid-item" })).rejects.toThrow(/symbolic link/);
    expect(readdirSync(outside)).toEqual([]);
    await b.call("kb.whiteboard.put", { whiteboard: { id: "wb-b", name: "Box", strokes: [], shapes: [] }, item: "box-item" });
    writeFileSync(join(ws, "projects/box/box/views/whiteboard/.Other.json.123.tmp"), "{}");
    expect(await b.call("kb.whiteboard.remove", { id: "wb-b", item: "box-item" })).toEqual({ removed: true });
    expect(readdirSync(join(ws, "projects/box/box/views/whiteboard"))).toEqual([".Other.json.123.tmp"]);
    rmSync(outside, { recursive: true, force: true });
  });

  it("keep this: a whiteboard becomes a kept item with the cell, found after the board is deleted (D0460)", async () => {
    mkdirSync(join(ws, "projects", "box", "box"), { recursive: true });
    writeFileSync(join(ws, "projects", "box", "box", "item.json"), JSON.stringify({ id: "box-item", kind: "item", title: "Box" }));
    const b = await join_(session(), ben);
    const g = await join_(session(), agent);
    await b.call("kb.whiteboard.put", { whiteboard: { id: "wb-enc", name: "Enclosure", strokes: [stroke("e1")], shapes: [] }, item: "box-item" });
    const board = (await b.call("kb.whiteboard.get", { id: "wb-enc" })).whiteboard;
    await expect(g.call("kb.keep", { caption: "  ", source: { kind: "whiteboard", id: "wb-enc" } , item: "box-item" })).rejects.toThrow(/caption/);
    await expect(g.call("kb.keep", { caption: "x", source: { kind: "whiteboard", id: "wb-enc" } })).rejects.toThrow(/No design is open/);
    // Its folder's name isn't enough to write by; the refusal says which cell it could be (Qixi Q0084).
    await expect(g.call("kb.keep", { caption: "x", source: { kind: "whiteboard", id: "wb-enc" }, item: "box" })).rejects.toThrow(/"box-item" \(projects\/box\/box\)/);
    const r = await g.call("kb.keep", { caption: "Enclosure idea: two-part shell", source: { kind: "whiteboard", id: "wb-enc", title: "Enclosure" }, snapshot: board, item: "box-item" });
    expect(r.path).toBe("projects/box/box/knowledge/kept/enclosure-idea-two-part-shell.md");
    expect(await b.call("kb.whiteboard.remove", { id: "wb-enc" })).toEqual({ removed: true });
    const kb = await openKb(ws);
    const kept = Object.values(kb.index.nodes).find((n) => n.kind === "kept")!;
    expect(kept).toMatchObject({ id: r.id, title: "Enclosure idea: two-part shell", path: r.path });
    const snap = JSON.parse(readFileSync(join(ws, "projects/box/box/knowledge/kept/enclosure-idea-two-part-shell-snapshot.json"), "utf8"));
    expect(snap).toMatchObject({ kind: "kept-snapshot", of: r.id, source: { kind: "whiteboard", id: "wb-enc" }, snapshot: { id: "wb-enc", name: "Enclosure" }, provenance: { origin: "ai" } });
    expect(readFileSync(join(ws, r.path), "utf8")).toMatch(/Kept from the whiteboard "Enclosure" \(wb-enc\)/);
    expect(kb.index.findings.filter((f) => f.severity === "error" || /ownership|home/.test(f.code))).toEqual([]);
    // A quote from a chat: a second item, its own file.
    const q = await b.call("kb.keep", { caption: "Why the shell is two parts", source: { kind: "chat", id: "c1", quote: "so the USB port can be serviced" }, item: "box-item" });
    expect(readFileSync(join(ws, q.path), "utf8")).toContain("> so the USB port can be serviced");
  });

  it("keeps the chat in the knowledge base's chat/", async () => {
    mkdirSync(join(ws, "chat"), { recursive: true });
    writeFileSync(join(ws, "chat", "transcript.jsonl"), `${JSON.stringify({ at: "2026-11-25T10:00:00Z", by: "Ben", model: "m", question: "does it fit?", answer: "no", tools: [] })}\n`);
    const b = await join_(session(), ben);
    expect((await b.call("chat.history", {})).map((x) => x.question)).toEqual(["does it fit?"]);
  });
});
