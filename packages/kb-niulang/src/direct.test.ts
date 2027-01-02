/**
 * Direct edits through the session (Niulang D0049, D0050; one command API, Zhinü D0004), batch 12 item 15's
 * "Done" on a copy of the ECC83 knowledge base: the enclosure's STEPs have no history. Ben deletes Standoff 1
 * and the floor heals; pushes the lid's top 2 mm (picked by face number, named for him); an agent proposes
 * moving a hole Ben made, and Ben keeps it. Each edit is a row of the body's tree: edited, rolled back, deleted.
 * FreeCAD 1.1.4 checks the STEPs the session wrote (skipped without FreeCAD; the engine suite checks the rest).
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BodyAnswer, NiulangSessionMethods } from "@niulang/core";
import { freecadAvailable, freecadRead, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./cli.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { readStep } from "./step.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { readNodeMap as readNodes } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const MECH = "projects/ecc83-pp/ecc83-enclosure.cell/views/3d";
const BASE = "body-ecc83-enclosure-base";
const LID = "body-ecc83-enclosure-lid";
const STANDOFF = Math.PI * 9 * 6;
const rows = (a: BodyAnswer) => a.features.map((f) => `${f.feature.title}:${f.status.status}`);

describe("direct edits on the ECC83 enclosure (STEPs with no history)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  let imported: number;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-direct-"));
    cpSync(FIXTURE, dir, { recursive: true });
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("Ben deletes Standoff 1: the base gets a tree (Imported STEP first), the floor heals, the ref is kept as removed", async () => {
    const b = await join_(url, ben);
    await expect(b.call("niulang.body.get", { body: BASE })).rejects.toThrow(/no body .* with features/);
    const a = await b.call("niulang.feature.add", { item: "", body: BASE, feature: { feature: "direct", op: "delete-faces", faces: ["Standoff 1"] } });
    expect(rows(a)).toEqual(["Imported STEP:ok", "Delete face: Standoff 1:ok"]);
    imported = a.features[0]!.status.volume!;
    expect(a.tree.result).toMatchObject({ status: "ok", faces: 17 });
    expect(a.tree.result!.volume).toBeCloseTo(imported - STANDOFF, 6);
    expect(a.features[1]!.status.delta).toBeCloseTo(-STANDOFF, 6);
    expect(a.features[1]!.text).toMatch(/Delete face: Standoff 1 · Direct edit 1 \(ecc83-enclosure-direct-1, direct edit\) 1 face removed, healed: ok, −170 mm³/);
    expect(a.refChanges.find((c) => c.ref === "ref-ecc83-enclosure-standoff-1")?.text).toMatch(/^Standoff 1 was removed by Delete face: Standoff 1; kept, marked lost/);
    // The original is kept as source in the 3D view's imported/ (Qixi Q0008); the other refs follow onto the healed solid, Ben's names intact.
    // The STEP brought in is source (e18): it stays in imported/ as it came; the body built from the tree is derived.
    expect(readFileSync(join(dir, MECH, "imported/base.step"), "utf8")).toBe(readFileSync(join(FIXTURE, MECH.replace(".cell", ""), "imported/base.step"), "utf8"));
    expect(existsSync(join(dir, MECH, "derived/base.step"))).toBe(true);
    expect(existsSync(join(dir, MECH, "imported/base.step.json"))).toBe(false);
    const refs = readNodeMap(dir, `${MECH}/3d.jsonl`);
    expect(refs["ref-ecc83-enclosure-standoff-2"]).toMatchObject({ name: "Standoff 2", role: "mount" });
    expect(refs["ref-ecc83-enclosure-standoff-2"].lost).toBeUndefined();
    expect(refs["ref-ecc83-enclosure-standoff-1"].lost).toBe(true);
    expect(refs["ref-ecc83-enclosure-standoff-1"].about).toContainEqual({ subject: "feature:ecc83-enclosure-imported-1" });
    expect(a.features[1]!.uses).toEqual([{ feature: "ecc83-enclosure-imported-1", refs: ["ref-ecc83-enclosure-standoff-1"] }]);
    const tree = readNodeMap(dir, `${MECH}/3d.jsonl`);
    expect(tree["ecc83-enclosure-imported-1"]).toMatchObject({ feature: "imported", step: `${MECH}/imported/base.step`, provenance: { by: "Ben" } });
    expect(Object.keys(tree["ecc83-enclosure-imported-1"].names)).toHaveLength(8);
    // The body's title, links and built name are kept on its tree (tracked: the sidecar is derived, e18 review).
    const title = (await b.call("niulang.item.get", { item: "ecc83-enclosure" })).bodies.find((x) => x.body.id === BASE)!.body.title;
    expect(tree[`tree-${BASE}`]).toMatchObject({ bodyTitle: title, built: "base.step" });
    // A clone has no derived/: opening the part builds the body again, with the same title, links and place.
    rmSync(join(dir, MECH, "derived"), { recursive: true, force: true });
    const again = (await b.call("niulang.item.get", { item: "ecc83-enclosure" })).bodies.find((x) => x.body.id === BASE)!;
    expect(again.body.title).toBe(title);
    expect(again.body.about.length).toBeGreaterThan(0);
    expect(again.step).toBe(`${MECH}/derived/base.step`);
  }, 180_000);

  it("face numbers picked before the part changed are refused, nothing written; with its shape as it is now they do (Qixi Q0105)", async () => {
    const b = await join_(url, ben);
    const box = { title: "Block", plane: { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, elements: (["b", "r", "t", "l"] as const).map((id, i, a) => { const c: [number, number][] = [[0, 0], [30, 0], [30, 20], [0, 20]]; return { id, type: "line" as const, from: c[i]!, to: c[(i + 1) % a.length]! }; }) };
    const hole = (id: string, x: number) => ({ title: id, plane: { ...box.plane, origin: [0, 0, 10] as [number, number, number] }, elements: [{ id: "c", type: "circle" as const, center: [x, 10] as [number, number], radius: 2 }] });
    const made = await b.call("niulang.feature.add", { item: "q105", itemTitle: "Q105", feature: { feature: "pad", title: "Block", sketch: box, length: 10 } });
    const body = made.body.id;
    await b.call("niulang.feature.add", { item: "q105", feature: { feature: "pocket", title: "Left", sketch: hole("Left", 6), type: "through-all" } });
    const was = await b.call("niulang.feature.add", { item: "q105", feature: { feature: "pocket", title: "Right", sketch: hole("Right", 24), type: "through-all" } });
    const seen = await b.call("niulang.body.faces", { body });
    const right = seen.faces.find((f) => f.surface === "cylinder" && Math.abs(f.at[0] - 24) < 1e-3)!.face;
    // Elsewhere the part gets another form: the left hole goes.
    await b.call("niulang.feature.suppress", { feature: "Left", suppressed: true } as never);
    const refs = async () => (await b.call("niulang.item.get", { item: "q105" })).bodies[0]!.refs.map((r) => r.name).sort();
    const names = await refs(), rowsNow = async () => (await b.call("niulang.body.get", { body })).features.length, n = await rowsNow();
    await expect(b.call("niulang.direct", { op: "delete-faces", body, pick: [right], shape: seen.shape })).rejects.toThrow(/changed since those faces were picked.*pick them again/);
    await expect(b.call("niulang.ref.name", { body, name: "Mine", faces: [right], shape: seen.shape })).rejects.toThrow(/changed since/);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_ref_name")!;
    await expect(tool.run({ body, name: "Mine", faces: [right], shape: seen.shape }, ((m: string, p: object) => b.call(`niulang.${m}` as never, p as never)) as never)).rejects.toThrow(/changed since/);
    expect(await refs()).toEqual(names);
    expect(await rowsNow()).toBe(n);
    // Counted on the shape it has now, the right hole is the one that goes.
    const now = await b.call("niulang.body.faces", { body });
    const pick = now.faces.find((f) => f.surface === "cylinder" && Math.abs(f.at[0] - 24) < 1e-3)!.face;
    const a = await b.call("niulang.direct", { op: "delete-faces", body, pick: [pick], shape: now.shape });
    expect(a.tree.result!.volume).toBeCloseTo(30 * 20 * 10, 3);
    expect(was.tree.result!.volume).toBeLessThan(30 * 20 * 10 - 1);
  }, 180_000);

  it("Ben pushes the lid's top 2 mm out: picked by number, named for him, the ref outlives the edit", async () => {
    const b = await join_(url, ben);
    const step = await readStep(join(dir, MECH, "imported/lid.step"));
    const top = step.faces.findIndex((f) => f.surface === "plane" && f.normal![2] > 0.99 && Math.abs(f.centroid[2] - 72) < 1e-3);
    const before = (await b.call("niulang.item.get", { item: "ecc83-enclosure" })).bodies.find((x) => x.body.id === LID)!;
    const a = await b.call("niulang.direct", { op: "push-pull", body: LID, pick: [top], distance: 2 });
    expect(rows(a)).toEqual(["Imported STEP:ok", "Push/pull: Lid top face:ok"]);
    expect(a.tree.result).toMatchObject({ status: "ok", faces: 6 });
    expect(a.tree.result!.bbox![1][2]).toBeCloseTo(74, 5);
    const top2 = (await b.call("niulang.item.get", { item: "ecc83-enclosure" })).bodies.find((x) => x.body.id === LID)!.refs.find((r) => r.name === "Lid top face")!;
    expect((top2.geometry as { origin: number[] }).origin[2]).toBeCloseTo(74, 5);
    expect(before.refs.map((r) => r.name)).toEqual(["Lid inner face"]);
    // Edit the row: 3 mm; then roll back to the import (the face goes back to z 72), then forward again.
    let e = await b.call("niulang.feature.edit", { feature: "Push/pull: Lid top face", set: { distance: 3 } });
    expect(e.tree.result!.bbox![1][2]).toBeCloseTo(75, 5);
    expect(e.features[1]!.text).toContain("+3 mm on 1 face");
    e = await b.call("niulang.body.rollback", { body: LID, to: "ecc83-enclosure-imported-2" });
    expect(rows(e)).toEqual(["Imported STEP:ok", "Push/pull: Lid top face:rolled-back"]);
    expect(e.tree.result!.bbox![1][2]).toBeCloseTo(72, 5);
    e = await b.call("niulang.body.rollback", { body: LID });
    expect(e.tree.result!.bbox![1][2]).toBeCloseTo(75, 5);
    // Deleting the edit: the lid is back as imported, and "Lid top face" still names its top (it belongs to the import).
    e = await b.call("niulang.feature.delete", { feature: "Push/pull: Lid top face" });
    expect(rows(e)).toEqual(["Imported STEP:ok"]);
    const refs = readNodeMap(dir, `${MECH}/3d.jsonl`);
    const t = Object.values(refs).find((r) => (r as { name: string }).name === "Lid top face") as { lost?: boolean; geometry: { origin: number[] } };
    expect(t.lost).toBeUndefined();
    expect(t.geometry.origin[2]).toBeCloseTo(72, 5);
    e = await b.call("niulang.direct", { op: "push-pull", faces: ["Lid top face"], distance: 2 });
    expect(e.tree.result!.bbox![1][2]).toBeCloseTo(74, 5);
  }, 240_000);

  it("an agent proposes moving a hole Ben pocketed into the base's floor; it shows at once, Ben keeps it", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const hole = { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [30, 30], radius: 2 }] };
    let a = await b.call("niulang.feature.add", { item: "ecc83-enclosure", body: BASE, feature: { feature: "pocket", title: "Cable hole", sketch: hole as never, type: "through-all" } });
    expect(rows(a)).toEqual(["Imported STEP:ok", "Delete face: Standoff 1:ok", "Cable hole:ok"]);
    const v = a.tree.result!.volume!;
    expect(v).toBeCloseTo(imported - STANDOFF - Math.PI * 4 * 2, 6);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_direct_edit")!;
    const text = await tool.run({ op: "move", faces: ["ref-ecc83-enclosure-pocket-1-side-c"], move: [0, 5, 0], reason: "clear the board's edge", inferred: ["distance"] }, (m, p) => g.call(`niulang.${m}` as never, p as never) as never);
    expect(text).toContain("[proposed add by qwen3-coder-30b: clear the board's edge]");
    a = { ...(await b.call("niulang.body.get", { body: BASE })), refChanges: [], changed: [] };
    const prop = a.features.find((f) => f.feature.feature === "direct" && f.feature.proposal)!;
    expect(prop.status.status).toBe("ok");
    expect(prop.feature.title).toBe("Move faces: Cable hole side c");
    expect(a.tree.result!.volume).toBeCloseTo(v, 6);
    a = await b.call("niulang.feature.decide", { feature: prop.feature.id, keep: true });
    expect(a.pending).toEqual([]);
    const ref = (await b.call("niulang.item.get", { item: "ecc83-enclosure" })).bodies.find((x) => x.body.id === BASE)!.refs.find((r) => r.id === "ref-ecc83-enclosure-pocket-1-side-c")!;
    expect((ref.geometry as { origin: number[] }).origin.slice(0, 2).map((x) => +x.toFixed(6))).toEqual([30, 35]);
  }, 240_000);

  it("the CLI does the same (move Standoff 2 3 mm along y), and FreeCAD reads both STEPs as one valid solid each", async () => {
    const log: string[] = [];
    const orig = console.log;
    console.log = (x: unknown) => log.push(String(x));
    try {
      expect(await main(["direct", dir, "move", "Standoff 2", "--body", BASE, "--move", "0,3,0", "--by", "Ben"])).toBe(0);
    } finally {
      console.log = orig;
    }
    expect(log.at(-1)).toMatch(/Move faces: Standoff 2 .* 1 face \+3 mm along y: ok/);
    if (!freecadAvailable()) return;
    const seen = freecadRead({ base: readFileSync(join(dir, MECH, "derived/base.step"), "utf8"), lid: readFileSync(join(dir, MECH, "imported/lid.step"), "utf8") });
    expect(seen.base).toMatchObject({ valid: true, solids: 1 });
    // The moved standoff now runs into a wall a little, so the session's own result is the number to match.
    const tree = readNodeMap(dir, `${MECH}/3d.jsonl`)[`tree-${BASE}`];
    expect(seen.base!.volume).toBeCloseTo(tree.result.volume, 3);
    expect(seen.base!.faces).toBe(tree.result.faces);
    expect(seen.lid).toMatchObject({ valid: true, solids: 1, faces: 6 });
  }, 360_000);
});
