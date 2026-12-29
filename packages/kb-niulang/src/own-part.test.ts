/**
 * A feature works on its own part (batch 51 item 6, Qixi Q0105): another part's body, edge or face given beside `item` is
 * refused in words, for people and agents, and nothing is written. What reaches across parts on purpose still does: a
 * boolean with another part's body, a plane taken from another part's face.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
type V = [number, number, number];
const plane = (z = 0) => ({ origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V });
const rect = (w: number) => ({ title: "Outline", plane: plane(), elements: ([[0, 0], [w, 0], [w, 20], [0, 20]] as P[]).map((from, i, all) => ({ id: "abcd"[i]!, type: "line" as const, from, to: all[(i + 1) % 4]! })) });

describe("a feature works on its own part", () => {
  let dir: string, url: string, http: Server, b: Awaited<ReturnType<typeof join_>>, x: Awaited<ReturnType<typeof join_>>;
  let top: string, side: string, own: string[]; // the lid's top and a side of it; the box's own two
  /** Every file of the knowledge base but its index, to see that nothing was written. */
  const files = () => (readdirSync(dir, { recursive: true }) as string[]).filter((f) => !/index|\.cache/.test(f) && statSync(join(dir, f)).isFile()).sort().map((f) => `${f} ${readFileSync(join(dir, f)).toString("base64")}`);
  const refused = async (what: Promise<unknown>, words = /is on Lid, not on Box/) => { await expect(what).rejects.toThrow(words); };
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-own-"));
    for (const [p, t] of Object.entries(newKbFiles("Own part"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await join_(url, ben);
    x = await join_(url, agent);
    await b.call("niulang.feature.add", { item: "box", itemTitle: "Box", feature: { feature: "pad", title: "Box", sketch: rect(30), length: 10 } });
    await b.call("niulang.feature.add", { item: "lid", itemTitle: "Lid", feature: { feature: "pad", title: "Lid", sketch: rect(40), length: 4 } });
    const two = async (item: string) => { const r = (await b.call("niulang.item.get", { item })).bodies[0]!.refs.filter((f) => f.geometry.type === "plane"); const t = r.find((f) => (f.geometry as { normal: number[] }).normal[2]! > 0.9)!; return [t.id, r.find((f) => Math.abs((f.geometry as { normal: number[] }).normal[0]!) > 0.9)!.id]; };
    [top, side] = (await two("lid")) as [string, string];
    own = await two("box");
  }, 180_000);
  afterAll(() => {
    b?.close();
    x?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("another part's edge, face or body is refused, and nothing is written", async () => {
    const was = files();
    const add = (feature: object, more: object = {}) => b.call("niulang.feature.add", { item: "box", ...more, feature } as never);
    const edge = { between: [top, side] };
    await refused(add({ feature: "fillet", radius: 1, edges: [edge] }), /the edge at .+ is on Lid, not on Box: a feature takes the edges and faces of its own part\. Nothing was changed: pick on Box/);
    await refused(add({ feature: "chamfer", size: 1, edges: [{ of: top }] }));
    await refused(add({ feature: "shell", thickness: 1, faces: [top] }));
    await refused(add({ feature: "draft", angle: 3, faces: [side], pull: [0, 0, 1] }));
    await refused(add({ feature: "thicken", thickness: 1, faces: [top] }));
    // Its body, for a part that is there and for a new one.
    await refused(add({ feature: "fillet", radius: 1, edges: [edge] }, { body: "lid-body" }), /^(Error: )?The body belongs to Lid, not to Box: a feature works on a body of its own part\. Nothing was changed: pick a body of Box, or make the feature in Lid$/);
    await refused(add({ feature: "pad", sketch: rect(5), length: 2 }, { body: "lid-body" }), /belongs to Lid, not to Box/);
    await refused(add({ feature: "pad", sketch: rect(5), length: 2 }, { item: "new-one", body: "lid-body" }), /belongs to Lid, not to new-one/);
    // A direct edit, by ref and by number: no name is left behind either.
    await refused(b.call("niulang.direct", { op: "push-pull", item: "box", faces: [top], distance: 1 }));
    await refused(b.call("niulang.direct", { op: "push-pull", item: "box", body: "lid-body", pick: [0], distance: 1 }), /belongs to Lid, not to Box/);
    await refused(b.call("niulang.direct", { op: "move-body", item: "box", body: "lid-body", move: [1, 0, 0] }), /belongs to Lid, not to Box/);
    expect(files()).toEqual(was);
  }, 180_000);

  it("a change of a feature takes no edge of another part, and a sketch projects none", async () => {
    await b.call("niulang.feature.add", { item: "box", feature: { feature: "fillet", radius: 1, edges: [{ between: own as [string, string] }] } });
    await b.call("niulang.sketch.edit", { sketch: "box-holes", item: "box", title: "Holes", ops: [{ op: "add", infer: false, element: { id: "h", type: "circle", center: [5, 5], radius: 1 } }] });
    const was = files();
    await refused(b.call("niulang.feature.edit", { feature: "box-fillet-1", set: { edges: [{ between: [top, side] }] } }));
    await refused(b.call("niulang.sketch.edit", { sketch: "box-holes", item: "box", ops: [{ op: "external", source: { kind: "edge", edge: { between: [top, side] } } }] } as never));
    expect(files()).toEqual(was);
    // Its own still goes.
    const e = await b.call("niulang.feature.edit", { feature: "box-fillet-1", set: { radius: 2 } });
    expect(e.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
  }, 180_000);

  it("the same for an agent, through its tools", async () => {
    const was = files(), call = ((m: string, p: object) => x.call(`niulang.${m}` as never, p as never)) as never;
    const tool = (name: string) => NIULANG_TOOLS.find((t) => t.name === name)!;
    await refused(tool("niulang_feature_add").run({ item: "box", feature: { feature: "fillet", radius: 1, edges: [{ between: [top, side] }] } }, call));
    await refused(tool("niulang_direct_edit").run({ op: "delete-faces", item: "box", faces: [top] }, call));
    expect(files()).toEqual(was);
  }, 180_000);

  it("what reaches across parts on purpose still does", async () => {
    const cut = await b.call("niulang.feature.add", { item: "box", feature: { feature: "boolean", title: "Lid's seat", operation: "subtract", bodies: ["lid-body"] } });
    expect(cut.features.at(-1)!.status.status).toBe("ok");
    const before = cut.tree.result!.volume!;
    expect(before).toBeLessThan(30 * 20 * 6 + 1);
    // Mirrored across the lid's side, as that plane is now (Niulang 0240).
    const m = await b.call("niulang.direct", { op: "mirror-body", item: "box", body: "box-body", planeRef: side, copy: true });
    expect(m.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
  }, 180_000);
});
