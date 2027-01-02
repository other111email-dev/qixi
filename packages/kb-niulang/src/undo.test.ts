/**
 * Undo undoes your own changes in Niulang, and says what it undid (Niulang D0107, Zhinü D0362; batch 16 item 17),
 * through the session on a copy of the ECC83 knowledge base: Ben push/pulls the lid's top, an agent pads a
 * part elsewhere, Ben's Ctrl+Z takes back his push/pull only. Then an agent pads onto the lid Ben edited:
 * Ben's undo is refused, naming it; undo anyway takes both in one step; redo brings both back.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { cellIndex } from "@zhinu/kb-host";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { readStep } from "./step.ts";
import { readNodeMap as readNodes } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const FIXTURE = fileURLToPath(new URL("../../../fixtures/niulang/ecc83-kb", import.meta.url));
const MECH = "projects/ecc83-pp/ecc83-enclosure/views/3d";
const LID = "body-ecc83-enclosure-lid";
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 20, height: 10 });

describe("undo your own changes in Niulang (D0107)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-undo-"));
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

  // The lid as it is now: built from its tree into derived/ once it has one (e18), else the STEP brought in.
  const lidPath = () => (existsSync(join(dir, MECH, "derived/lid.step")) ? `${MECH}/derived/lid.step` : `${MECH}/imported/lid.step`);
  const lidTop = async () => {
    const step = await readStep(join(dir, lidPath()));
    return Math.max(...step.faces.filter((f) => f.surface === "plane" && f.normal![2] > 0.99).map((f) => f.centroid[2]));
  };
  const read = (p: string) => readFileSync(join(dir, p), "utf8");

  it("Ben push/pulls the lid, the agent pads another part: Ben's undo takes back his push/pull only", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const lidBefore = read(`${MECH}/imported/lid.step`);
    const step = await readStep(join(dir, MECH, "imported/lid.step"));
    const top = step.faces.findIndex((f) => f.surface === "plane" && f.normal![2] > 0.99 && Math.abs(f.centroid[2] - 72) < 1e-3);
    await b.call("niulang.direct", { op: "push-pull", body: LID, pick: [top], distance: 2 });
    expect(await lidTop()).toBeCloseTo(74, 5);
    await g.call("niulang.pad", { item: "bracket", itemTitle: "Bracket", sketch: plate as never, length: 5, reason: "a bracket" });
    const bracket = read("projects/bracket/bracket/views/3d/3d.jsonl");
    const r = await b.call("niulang.undo", {});
    expect(r).toMatchObject({ text: "Undid: push/pull Lid top face 2 mm (you)" });
    expect(read(`${MECH}/imported/lid.step`)).toBe(lidBefore); // the STEP brought in never changed (source, e18)
    // The push/pull made the lid's feature tree and its built body (derived/): undone, they go (D0117), the sidecar is back.
    expect(existsSync(join(dir, `${MECH}/derived/lid.step`))).toBe(false);
    expect(existsSync(join(dir, `${MECH}/imported/lid.step.json`))).toBe(true);
    expect(Object.values(readNodeMap(dir, `${MECH}/3d.jsonl`)).some((n) => n.kind === "feature" || n.kind === "body-tree")).toBe(false);
    expect(read("projects/bracket/bracket/views/3d/3d.jsonl")).toBe(bracket);
    // Nothing more of Ben's; the agent's pad is the agent's.
    expect(await b.call("niulang.undo", {})).toBeNull();
    // Redo per person: Ben's comes back.
    expect(await b.call("niulang.redo", {})).toMatchObject({ text: "Redid: push/pull Lid top face 2 mm (you)" });
    expect(await lidTop()).toBeCloseTo(74, 5);
  }, 240_000);

  it("the agent pads onto the lid Ben edited: Ben's undo is refused with the reason; undo anyway takes both, redo both back", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const before = { lid: read(lidPath()), features: readNodeMap(dir, `${MECH}/3d.jsonl`) };
    await b.call("niulang.direct", { op: "push-pull", faces: ["Lid top face"], distance: 1 });
    expect(await lidTop()).toBeCloseTo(75, 5);
    // A boss on the lid's top, fused into it (a sketch on the top face's plane, centred on it).
    const top = (await readStep(join(dir, lidPath()))).faces.find((f) => f.surface === "plane" && f.normal![2] > 0.99 && Math.abs(f.centroid[2] - 75) < 1e-3)!;
    const boss = { ...plate, plane: { origin: [top.centroid[0] - 10, top.centroid[1] - 5, 75], normal: [0, 0, 1], xDir: [1, 0, 0] } };
    await g.call("niulang.pad", { item: "ecc83-enclosure", body: LID, title: "Boss", sketch: boss as never, length: 3, reason: "a boss on the lid" });
    const r = await b.call("niulang.undo", {});
    expect(r?.refused).toMatch(/^Can't undo push\/pull Lid top face 1 mm: Claude has since padded Boss\. Drop that first, or undo anyway \(takes both in one step\)\.$/);
    expect(r?.refused && r.blocking).toEqual([{ by: "claude-opus-5-5", label: "padded Boss" }]);
    expect(await lidTop()).toBeCloseTo(78, 5); // nothing changed: the boss is still on top
    const a = await b.call("niulang.undo", { anyway: true });
    expect(a).toMatchObject({ text: "Undid: push/pull Lid top face 1 mm (you), and with it padded Boss (Claude)" });
    expect(read(lidPath())).toBe(before.lid);
    expect(readNodeMap(dir, `${MECH}/3d.jsonl`)).toEqual(before.features); // with the build results (derived/builds.json, undone with it)
    // The agent's pad went with it: not the agent's to undo any more.
    expect(await g.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: padded Pad 1 \(you\)/) }); // its earlier bracket pad
    expect(await b.call("niulang.redo", {})).toMatchObject({ text: "Redid: push/pull Lid top face 1 mm (you), and with it padded Boss (Claude)" });
    expect(await lidTop()).toBeCloseTo(78, 5);
    expect(Object.values(readNodeMap(dir, `${MECH}/3d.jsonl`)).some((f) => (f as { title?: string }).title === "Boss")).toBe(true);
  }, 240_000);

  it("a window's undo stays in the cells it shows: another cell's newer change is left alone (Qixi Q0089)", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.pad", { item: "spacer", itemTitle: "Spacer", sketch: plate as never, length: 3 });
    await b.call("niulang.pad", { item: "washer", itemTitle: "Washer", sketch: plate as never, length: 1 });
    const washer = read("projects/washer/washer/views/3d/3d.jsonl");
    // The newest is the washer's; the window shows the spacer.
    expect(await b.call("niulang.undo", { cells: ["spacer"] })).toMatchObject({ text: expect.stringMatching(/^Undid: padded /), undone: [{ by: "Ben" }] });
    expect(existsSync(join(dir, "projects/spacer/spacer/views/3d/3d.jsonl"))).toBe(false);
    expect(read("projects/washer/washer/views/3d/3d.jsonl")).toBe(washer);
    // Nothing more of Ben's there, nor in a cell nobody knows; the redo is the spacer's too.
    expect(await b.call("niulang.undo", { cells: ["no-such-cell"] })).toBeNull();
    expect(await b.call("niulang.redo", { cells: ["washer"] })).toBeNull();
    // The spacer is gone with its making, and comes back where the window still names it.
    expect(await b.call("niulang.redo", { cells: ["spacer"] })).toMatchObject({ text: expect.stringMatching(/^Redid: padded /) });
    expect(existsSync(join(dir, "projects/spacer/spacer/views/3d/3d.jsonl"))).toBe(true);
    expect((await b.call("niulang.items.list", {})).map((i) => i.id)).toContain("spacer");
    expect(await b.call("niulang.undo", { cells: ["spacer"] })).toMatchObject({ text: expect.stringMatching(/^Undid: padded /) });
    // Without cells, as before: the newest.
    expect(await b.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: padded /) });
    expect(existsSync(join(dir, "projects/washer/washer/views/3d/3d.jsonl"))).toBe(false);
  }, 240_000);

  it("two people's agents of one model are two: neither undoes nor redoes the other's work (Qixi Q0572)", async () => {
    const as = (id: string, onBehalfOf: string) => join_(url, { ...agent, id, onBehalfOf } as Actor);
    const [hers, his] = [await as("mei-agent", "Mei"), await as("george-agent", "George")];
    await his.call("niulang.pad", { item: "plate-g", itemTitle: "Plate G", sketch: plate as never, length: 3, reason: "a plate" });
    const there = () => existsSync(join(dir, "projects/plate-g/plate-g/views/3d/3d.jsonl"));
    expect(await hers.call("niulang.undo", {})).toBeNull();
    expect(await hers.call("niulang.undo", { anyway: true })).toBeNull();
    expect(there()).toBe(true);
    expect(await his.call("niulang.undo", {})).toMatchObject({ text: expect.stringMatching(/^Undid: padded .* \(you\)/) });
    expect(there()).toBe(false);
    expect(await hers.call("niulang.redo", {})).toBeNull();
    expect(there()).toBe(false);
    await his.call("niulang.redo", {});
    // Hers on top of his: his is refused, naming another agent and not himself.
    await hers.call("niulang.pad", { item: "plate-g", body: (await his.call("niulang.item.get", { item: "plate-g" })).bodies[0]!.body.id, title: "Hers", sketch: plate as never, length: 9, reason: "a boss" });
    const r = await his.call("niulang.undo", {});
    expect(r?.refused ?? r?.text).toMatch(/Claude \(another agent\) has since/);
  }, 240_000);

  it("redo brings back no part whose id another has by now", async () => {
    const [b, g] = [await join_(url, { kind: "human", id: "Redo B" }), await join_(url, { kind: "human", id: "Redo G" })];
    const cells = () => cellIndex(dir).filter((c) => c.id === "p3").map((c) => c.dir);
    await b.call("niulang.pad", { item: "p3", itemTitle: "P3", sketch: plate as never, length: 3 });
    const [was] = cells();
    await b.call("niulang.undo", {});
    expect(cells()).toEqual([]);
    // Somebody else makes one of that name.
    await g.call("niulang.pad", { item: "p3", itemTitle: "P3", sketch: plate as never, length: 5 });
    expect(cells()).toEqual(["projects/p3-2/p3"]);
    for (const anyway of [false, true]) {
      const r = await b.call("niulang.redo", { anyway }).catch((e: Error) => ({ text: e.message, refused: undefined }));
      expect(r?.refused ?? r?.text).toMatch(/p3.*projects\/p3-2\/p3/);
      expect(cells()).toEqual(["projects/p3-2/p3"]);
      expect(existsSync(join(dir, was!))).toBe(false);
    }
    // It is kept: once the other is gone, redo brings it back.
    await g.call("niulang.undo", {});
    expect(await b.call("niulang.redo", {})).toMatchObject({ text: expect.stringMatching(/^Redid/) });
    expect(cells()).toEqual([was]);
  }, 240_000);

  it("a feature takes no sketch of another part", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.pad", { item: "shim-a", itemTitle: "Shim A", sketch: plate as never, length: 3 });
    await b.call("niulang.pad", { item: "shim-b", itemTitle: "Shim B", sketch: plate as never, length: 3 });
    const [own] = await b.call("niulang.sketch.list", { item: "shim-b" }), [other] = await b.call("niulang.sketch.list", { item: "shim-a" });
    const was = read("projects/shim-b/shim-b/views/3d/3d.jsonl"), cut = (sketch: string) => b.call("niulang.feature.add", { item: "shim-b", feature: { feature: "revolve", sketch, axis: { sketchAxis: "v" }, angle: 90 } as never });
    await expect(cut(other!.id)).rejects.toThrow(/is a sketch of Shim A, not of Shim B/);
    expect(read("projects/shim-b/shim-b/views/3d/3d.jsonl")).toBe(was);
    await cut(own!.id).catch((e: Error) => expect(e.message).not.toMatch(/a sketch of/));
  }, 240_000);
});
