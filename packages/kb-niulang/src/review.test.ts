/**
 * The review lens through the session (batch 22 item B, Niulang D0192–D0194): an agent's run of changes on a part
 * (what it added and changed, the faces to tint, the shape before), ended by a person's change; `count`; an
 * assembly's added parts; and an agent's clash check kept for the assembly while it holds, a person's not.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch, type SketchDraft } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
delete process.env.ZHINU_AGENT_EDITS; // Auto, the default (Zhinü D0380)

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const draft = (o: Parameters<typeof rectangleSketch>[0]): SketchDraft => { const { id: _i, kind: _k, schemaVersion: _v, ...s } = rectangleSketch(o); return s as SketchDraft; };
const top = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }) as never;

describe("the review lens through the session", () => {
  let dir: string, url: string, http: Server;
  let b: Awaited<ReturnType<typeof join_>>, g: Awaited<ReturnType<typeof join_>>;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-review-"));
    for (const [p, t] of Object.entries(newKbFiles("Review test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    b = await join_(url, ben);
    g = await join_(url, agent);
  }, 60_000);
  afterAll(() => {
    b?.close();
    g?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("an agent's run on a part: what it added, the faces to tint, the shape before; a person's change ends it", { timeout: 180_000 }, async () => {
    // Ben makes the plate; nothing of an agent's to review yet.
    const plate = await b.call("niulang.feature.add", { item: "rv-plate", itemTitle: "Review plate", feature: { feature: "pad", title: "Plate", sketch: draft({ id: "x", width: 40, height: 20 }), length: 4 } });
    const stepAfterBen = readFileSync(join(dir, plate.step));
    expect((await b.call("niulang.review.last", { item: "rv-plate" })).changes).toEqual([]);

    // The agent adds two bosses (kept at once, Auto).
    await g.call("niulang.feature.add", { item: "rv-plate", feature: { feature: "pad", title: "Boss 1", sketch: draft({ id: "x", width: 6, height: 6, at: [5, 5], plane: top(4) }), length: 3 }, reason: "a boss for the screw" });
    await g.call("niulang.feature.add", { item: "rv-plate", feature: { feature: "pad", title: "Boss 2", sketch: draft({ id: "x", width: 6, height: 6, at: [29, 9], plane: top(4) }), length: 3 } });

    const r = await b.call("niulang.review.last", { item: "rv-plate" });
    expect(r.changes.map((c) => c.label)).toEqual(["added Boss 1", "added Boss 2"]);
    expect(r.changes.every((c) => c.by === "claude-opus-5-5")).toBe(true);
    expect(r.features.map((f) => [f.title, f.action]).sort()).toEqual([["Boss 1", "added"], ["Boss 2", "added"]]);
    expect(r.refs.length).toBeGreaterThan(0);
    // The faces to tint are the bosses' own refs, not the plate's.
    const tree = await b.call("niulang.body.get", { item: "rv-plate" });
    const plateRefs = tree.features.find((f) => f.feature.title === "Plate")!.refs;
    expect(r.refs.some((x) => plateRefs.includes(x))).toBe(false);
    expect(r.bodies).toEqual([expect.objectContaining({ before: "kept" })]);
    expect(r.text).toMatch(/^Claude made 2 changes to Review plate: added Boss 1; added Boss 2\. Features: added Boss 1, Boss 2\./);

    // Before is the STEP as Ben left it.
    const before = await b.call("niulang.review.before", { item: "rv-plate", body: r.bodies[0]!.body });
    expect(Buffer.from(before.step!, "base64").equals(stepAfterBen)).toBe(true);

    // Review b22: the lens asks on every open; reading it keeps the knowledge base (no re-read of the folder).
    await b.call("niulang.item.get", { item: "rv-plate" });
    await b.call("niulang.review.last", { item: "rv-plate" });
    await b.call("niulang.review.before", { item: "rv-plate", body: r.bodies[0]!.body });
    expect((await b.call("niulang.item.get", { item: "rv-plate" })).timings).toMatchObject({ kb: "kept" });

    // count: only the newest.
    expect((await b.call("niulang.review.last", { item: "rv-plate", count: 1 })).changes.map((c) => c.label)).toEqual(["added Boss 2"]);
    // The agent's tool says the same words.
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_review")!;
    expect(await tool.run({ item: "Review plate" }, (m, p) => g.call(`niulang.${m}` as never, p as never) as never)).toBe(r.text);

    // Ben changes the part: the agent's run is over, nothing left to review.
    await b.call("niulang.feature.edit", { feature: plate.changed[0]!, set: { length: 5 } });
    const after = await b.call("niulang.review.last", { item: "rv-plate" });
    expect(after.changes).toEqual([]);
    expect(after.text).toMatch(/^Nothing an agent did/);
  });

  it("an agent's edit is 'changed'; a new body has no before", { timeout: 180_000 }, async () => {
    const made = await g.call("niulang.feature.add", { item: "rv-new", itemTitle: "Review new", feature: { feature: "pad", title: "Block", sketch: draft({ id: "x", width: 10, height: 10 }), length: 5 } });
    await g.call("niulang.feature.edit", { feature: made.changed[0]!, set: { length: 8 } });
    const r = await b.call("niulang.review.last", { item: "rv-new" });
    expect(r.changes.map((c) => c.label)).toEqual(["added Block", "changed Block"]);
    // Added in the run, then edited in it: still "added" (as the run as a whole did).
    expect(r.features.map((f) => [f.title, f.action])).toEqual([["Block", "added"]]);
    expect(r.bodies).toEqual([expect.objectContaining({ before: "new" })]);
    expect((await b.call("niulang.review.before", { item: "rv-new", body: r.bodies[0]!.body })).none).toMatch(/New/);
    // An edit alone (a run of one) is "changed".
    expect((await b.call("niulang.review.last", { item: "rv-new", count: 1 })).features.map((f) => f.action)).toEqual(["changed"]);
  });

  it("an assembly: parts the agent added; its clash check is kept while the parts stay put, a person's isn't", { timeout: 240_000 }, async () => {
    await b.call("niulang.feature.add", { item: "rv-a", itemTitle: "Box A", feature: { feature: "pad", title: "A", sketch: draft({ id: "x", width: 20, height: 20 }), length: 10 } });
    await b.call("niulang.feature.add", { item: "rv-b", itemTitle: "Box B", feature: { feature: "pad", title: "B", sketch: draft({ id: "x", width: 20, height: 20, at: [10, 10] }), length: 10 } });
    await b.call("niulang.feature.add", { item: "rv-c", itemTitle: "Box C", feature: { feature: "pad", title: "C", sketch: draft({ id: "x", width: 5, height: 5, at: [100, 0] }), length: 5 } });
    // Both at the origin, so they overlap (assembly.create would put B beside A, D0087).
    const asm = join(dir, "projects", "rv-pair", "rv-pair");
    mkdirSync(join(asm, "views", "assembly"), { recursive: true });
    writeFileSync(join(asm, "README.md"), "---\nid: rv-pair\nkind: cell\nschemaVersion: 3\ntitle: Review pair\n---\n");
    const at0 = { translate: [0, 0, 0], rotate: [0, 0, 0, 1] };
    writeFileSync(join(asm, "views", "assembly", "assembly.json"), JSON.stringify({ id: "asm-rv-pair", kind: "assembly", schemaVersion: 1, instances: [{ id: "a", item: "rv-a", alias: "Box A", transform: at0 }, { id: "b", item: "rv-b", alias: "Box B", transform: at0 }] }, null, 2));

    // Ben's own check is his to see (the Clashes section): not kept.
    expect((await b.call("niulang.clash.check", { assembly: "rv-pair" })).clashes).toHaveLength(1);
    expect((await b.call("niulang.review.last", { item: "rv-pair" })).clash).toBeUndefined();

    // The agent's check is kept: the lens lights both parts.
    await g.call("niulang.clash.check", { assembly: "rv-pair", mesh: false });
    const r = await b.call("niulang.review.last", { item: "rv-pair" });
    expect(r.clash).toMatchObject({ kind: "check", by: "claude-opus-5-5", clashes: [{ a: "a", b: "b", aAlias: "Box A", bAlias: "Box B" }] });
    expect(r.text).toMatch(/Claude's last clash check: Box A and Box B clash\./);
    // A drive's frame (transforms given) isn't where the parts stand: it doesn't replace it.
    await g.call("niulang.clash.check", { assembly: "rv-pair", transforms: { b: { translate: [500, 0, 0], rotate: [0, 0, 0, 1] } } });
    expect((await b.call("niulang.review.last", { item: "rv-pair" })).clash?.clashes).toHaveLength(1);

    // The agent adds a part: it's in the review, and the kept clash answer no longer holds (the assembly changed).
    await g.call("niulang.assembly.add", { assembly: "rv-pair", item: "rv-c" });
    const r2 = await b.call("niulang.review.last", { item: "rv-pair" });
    expect(r2.instances).toEqual([expect.objectContaining({ action: "added" })]);
    expect(r2.clash).toBeUndefined();
  });
});
