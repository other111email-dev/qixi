/**
 * Niulang's adapters for the shared workbench (batch 9, Niulang D0018, D0019), through a real Zhinü session
 * with the Niulang add-on over a copy of the demo knowledge base: ink and whiteboards kept with `kb.ink.*` and
 * `kb.whiteboard.*`, the chat's no-model commands over `niulang.*`; and the 3D view's ink mapping.
 */
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { niulangAddon } from "@niulang/kb/session-addon";
import { type Actor, connectSession, inkSpaceKey, type Methods, type SessionClient } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chatReady, niulangCommands } from "../src/chat.ts";
import { niulangCall } from "../src/session.ts";
import { itemOfPath } from "../src/state.tsx";
import { type KbCall, kbInkStore, kbWhiteboardStore } from "../src/stores.ts";
import { clientToView, itemViewSpaces, otherViews, sameCamera, viewSpace, viewTarget, viewToClient } from "../src/view-ink.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const FIXTURE = join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb");
const cam = (x: number) => ({ position: [x, -90, 75] as [number, number, number], target: [0, 0, 0] as [number, number, number], up: [0, 0, 1] as [number, number, number], fov: 40 });

describe("Niulang's workbench adapters on Zhinü's session", () => {
  let dir: string;
  let http: Server;
  let client: SessionClient<Methods & NiulangSessionMethods>;
  let call: KbCall;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = "all";
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-wb-"));
    const kb = join(dir, "ecc83-kb");
    cpSync(FIXTURE, kb, { recursive: true });
    http = await serve(0, {}, { workspace: kb, addons: [niulangAddon()] });
    client = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
    call = ((m, p) => client.call(m, p as never)) as KbCall;
    // The server's first read of each kind loads its code and opens the knowledge base: ~4 s each on a busy laptop. That
    // is starting up, so it's waited for here; inside the first test and /fit it took most of their 5 s (batch 45 K).
    await client.call("kb.ink.list", {});
    await client.call("niulang.items.list", {});
  }, 60_000);
  afterAll(() => {
    client?.close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps 3D-view ink in the knowledge base with its camera, as the person, and erases it", async () => {
    const store = kbInkStore(call);
    await store.load();
    expect(store.marks()).toEqual([]);
    const space = viewSpace("ecc83-in-bad-enclosure", "ECC83 board in the bad enclosure", cam(50), [800, 600]);
    const seen: number[] = [];
    store.subscribe(() => seen.push(store.marks().length));
    const id = await store.add({ space, strokes: [{ id: "s1", color: "red", width: 3, points: [{ x: 10, y: 10 }, { x: 60, y: 40 }] }] as never }, { keep: true });
    expect(store.marks()).toMatchObject([{ id, by: "Ben", origin: "human", kept: true, space: { type: "view", item: "ecc83-in-bad-enclosure" } }]);
    expect(seen.at(-1)).toBe(1);
    const same = store.marks();
    expect(store.marks()).toBe(same); // the same array until marks change (useSyncExternalStore)
    // Another window (a new store) reads it back from the knowledge base.
    const other = kbInkStore(call);
    await other.load();
    expect(other.marks().map((m) => m.id)).toEqual([id]);
    expect((await client.call("kb.ink.list", { item: "ecc83-in-bad-enclosure" })).spaces).toEqual([expect.objectContaining({ space: inkSpaceKey(space), count: 1 })]);
    // Ink that isn't kept stays in this page.
    const local = await store.add({ space: { type: "panel", panel: "items", view: "items" }, strokes: [{ id: "s2", color: "red", width: 3, points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }] as never }, { keep: false });
    expect(store.marks().find((m) => m.id === local)?.kept).toBe(false);
    await store.erase([id, local]);
    expect(store.marks()).toEqual([]);
    await other.load();
    expect(other.marks()).toEqual([]);
  });

  it("keeps a cell's whiteboards in its whiteboard view: made, renamed, read back, removed (Qixi Q0031)", async () => {
    // No cell: nothing to list, and nowhere to add one (no knowledge base whiteboards).
    const none = kbWhiteboardStore(call);
    expect(await none.list()).toEqual([]);
    await expect(none.put({ id: "wb-test", name: "Lid ideas", strokes: [], shapes: [] })).rejects.toThrow(/view of a cell/);
    const boards = kbWhiteboardStore(call, "ecc83-enclosure");
    expect(await boards.list()).toEqual([]);
    await boards.put({ id: "wb-test", name: "Lid ideas", strokes: [], shapes: [] });
    expect(await boards.list()).toEqual([{ id: "wb-test", name: "Lid ideas" }]);
    await boards.rename("wb-test", "Lid and vents");
    expect((await boards.get("wb-test")).name).toBe("Lid and vents");
    let changed = 0;
    boards.subscribe?.(() => changed++);
    await boards.remove("wb-test");
    expect(await boards.list()).toEqual([]);
    expect(changed).toBe(1);
  });

  it("lists the open cell's whiteboards only; the session tells every window (Qixi Q0031)", async () => {
    const boards = kbWhiteboardStore(call, undefined, (fn) => client.on("kbInk", fn));
    let changed = 0;
    boards.subscribe?.(() => changed++);
    expect(boards.home).toBeUndefined();
    boards.setItem("ecc83-enclosure");
    expect(boards.home).toBe("ecc83-enclosure");
    expect(changed).toBe(1);
    expect(await boards.list()).toEqual([]);
    await boards.put({ id: "wb-item", name: "Lid vents", strokes: [], shapes: [] });
    expect(await boards.list()).toEqual([{ id: "wb-item", name: "Lid vents" }]);
    expect((await client.call("kb.whiteboard.list", { item: "ecc83-enclosure" })).whiteboards.map((w) => w.id)).toEqual(["wb-item"]);
    expect((await client.call("kb.whiteboard.list", {})).whiteboards).toEqual([]);
    await new Promise((r) => setTimeout(r, 50));
    expect(changed).toBeGreaterThan(1);
    await boards.remove("wb-item");
    boards.close();
  });

  // The demo's board is KiCad's ecc83, read in place (GPL): without KiCad the fit has no board (batch 38 b1, Q0041).
  it.skipIf(!existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb"))("answers /fit, /across, /items and /check with no model, through niulang.* (hard rule 1)", async () => {
    let open: string | undefined;
    const cmds = niulangCommands({ call: niulangCall(client), kbCheck: async () => (await client.call("kb.check", {})).text, openAssembly: () => open });
    const run = (name: string, args = "") => cmds.find((c) => c.name === name)!.run(args, { typed: `/${name} ${args}`, spoken: false, say: () => undefined });
    // Two assemblies and none open: which one?
    expect(await run("fit")).toMatchObject({ error: expect.stringContaining("Which assembly?") });
    expect(await run("fit", "ecc83-in-bad-enclosure")).toMatchObject({ text: expect.stringContaining("does NOT fit: 2 failures") });
    open = "ecc83-in-bad-enclosure";
    expect(await run("fit")).toMatchObject({ text: expect.stringContaining("P6 on Standoff 3 of ECC83 enclosure (bad): 0.60 mm off") });
    expect(await run("across", "P5")).toEqual({ text: expect.stringContaining("P5 sits on Standoff 2 of ECC83 enclosure (bad) (0.05 mm off, tolerance 0.20 mm).") });
    expect(await run("across", "ecc83-in-enclosure P5")).toEqual({ text: expect.stringMatching(/^P5 sits on Standoff 2 of ECC83 enclosure /) });
    expect(await run("across")).toMatchObject({ error: expect.stringContaining("Across what?") });
    expect(await run("items")).toMatchObject({ text: expect.stringMatching(/ecc83-in-bad-enclosure: .*has assembly/) });
    expect(await run("check")).toMatchObject({ text: expect.any(String) });
  });
});

describe("the 3D view's ink", () => {
  const a = viewSpace("asm", "Asm", cam(50), [800, 600]);
  it("maps the view as drawn onto the view now, scaled by its height about the centre", () => {
    const now = { left: 100, top: 50, width: 1000, height: 300 };
    expect(viewToClient(a, now, { x: 400, y: 300 })).toEqual({ x: 600, y: 200 }); // the centre stays the centre
    expect(viewToClient(a, now, { x: 0, y: 0 })).toEqual({ x: 400, y: 50 });
    const p = clientToView(a, now, 321, 123);
    const back = viewToClient(a, now, p);
    expect(back.x).toBeCloseTo(321);
    expect(back.y).toBeCloseTo(123);
  });
  it("is the same place for the same camera (to 0.01 mm), another for a turned one", () => {
    expect(sameCamera(a, viewSpace("asm", "Asm", { ...cam(50.001) }, [400, 300]))).toBe(true);
    const turned = viewSpace("asm", "Asm", cam(80), [800, 600]);
    expect(sameCamera(a, turned)).toBe(false);
    const mark = (space: typeof a, id: string) => ({ id, space, strokes: [], by: "Ben", origin: "human" as const, kept: true });
    const marks = [mark(a, "1"), mark(a, "2"), mark(turned, "3"), mark(viewSpace("other", "O", cam(50), [800, 600]), "4")];
    expect(otherViews(marks, turned).map((g) => g.marks.map((m) => m.id))).toEqual([["1", "2"]]);
    expect(otherViews(marks, a).map((g) => g.marks.map((m) => m.id))).toEqual([["3"]]);
    // Clear on the 3D view: this item's ink at every camera, the one shown too, not another item's (Niulang D0081).
    expect(itemViewSpaces(marks, "asm").map((sp) => inkSpaceKey(sp))).toEqual([inkSpaceKey(a), inkSpaceKey(turned)]);
    const t = viewTarget("view:asm", () => undefined, () => turned, "Asm", () => marks);
    expect(t.clearsAlso?.().map((sp) => inkSpaceKey(sp))).toEqual([inkSpaceKey(a), inkSpaceKey(turned)]);
    expect(viewTarget("view:asm", () => undefined, () => turned, "Asm").clearsAlso).toBeUndefined();
  });
});

describe("the chat's model status and the explorer's items", () => {
  it("is ready with a model, or with a provider that needs none named", () => {
    expect(chatReady(undefined)).toEqual({ ready: false });
    expect(chatReady({ config: { provider: "openai-compatible", model: "" } } as never)).toEqual({ ready: false });
    expect(chatReady({ config: { provider: "openai-compatible", model: "qwen3" } } as never)).toEqual({ model: "qwen3", ready: true });
    expect(chatReady({ config: { provider: "claude-code", model: "" } } as never)).toEqual({ ready: true });
  });
  it("finds the item a file belongs to by its folder (the deepest)", () => {
    const items = [
      { id: "ecc83-enclosure", title: "", cellKind: "mechanical" as const, dir: "products/ecc83-enclosure" },
      { id: "ecc83-enclosure-bad", title: "", cellKind: "mechanical" as const, dir: "/kb/products/ecc83-enclosure-bad" },
    ];
    expect(itemOfPath(items, "products/ecc83-enclosure-bad/views/3d/base.step")?.id).toBe("ecc83-enclosure-bad");
    expect(itemOfPath(items, "products/ecc83-enclosure/views/3d/lid.step")?.id).toBe("ecc83-enclosure");
    expect(itemOfPath(items, "README.md")).toBeUndefined();
  });
});
