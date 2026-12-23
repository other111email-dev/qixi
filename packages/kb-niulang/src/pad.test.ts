/**
 * The pad command through the session (Niulang D0029, D0030; one command API, Zhinü D0004): a person and an
 * agent pad sketches over `niulang.pad`; the knowledge base gets the sketch, the feature, the STEP body and
 * named refs, each with the caller's provenance; the viewer's STEP reader sees the faces; refs survive a
 * re-pad; and the engine worker can be killed mid-job without the session going down (D0023, Zhinü D0252).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { jobs } from "@zhinu/server/jobs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { readStep } from "./step.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 30, holes: [{ center: [20, 15], diameter: 10 }] });
const { id: _id2, ...bare } = rectangleSketch({ id: "x", width: 40, height: 30 });

describe("niulang.pad in the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  const engineWas = process.env.NIULANG_ENGINE;
  beforeAll(async () => {
    // These tests list and kill the WebAssembly worker (test.busy is its test-only message): pinned to it since the
    // default became `auto` (batch 41 o5); the native worker's own crash fallback is in niulang-engine's native.test.ts.
    process.env.NIULANG_ENGINE = "wasm";
    process.env.NIULANG_ENGINE_TEST = "1"; // the worker inherits it: allows test.busy for the kill below
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-pad-"));
    for (const [p, t] of Object.entries(newKbFiles("Pad test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    if (engineWas === undefined) delete process.env.NIULANG_ENGINE;
    else process.env.NIULANG_ENGINE = engineWas;
    rmSync(dir, { recursive: true, force: true });
  });

  it("Ben pads a plate: a new part with its sketch, feature, STEP body and named refs, all his", async () => {
    const b = await join_(url, ben);
    const r = await b.call("niulang.pad", { item: "bracket", itemTitle: "Bracket", sketch: plate, length: 20 });
    expect(r.props.volume).toBeCloseTo((1200 - 25 * Math.PI) * 20, 6);
    expect(r.feature).toMatchObject({ id: "bracket-pad-1", title: "Pad 1", feature: "pad", body: "bracket-body", length: 20, sideType: "one-side", reversed: false });
    expect(r.tree?.tree.result?.engine).toMatch(/^occt-wasm: replicad-opencascadejs 1\.2\.1/);
    expect(r.feature.provenance).toMatchObject({ by: "Ben" });
    expect(r.step).toBe("projects/bracket/bracket/views/3d/derived/bracket-body.step");
    expect(r.refs.map((x) => x.name).sort()).toEqual(["Pad 1 end face", "Pad 1 side bottom", "Pad 1 side hole1", "Pad 1 side left", "Pad 1 side right", "Pad 1 side top", "Pad 1 start face"]);
    expect(r.refs.find((x) => x.id === "ref-bracket-pad-1-side-hole1")).toMatchObject({ body: "bracket-body", geometry: { type: "axis", radius: 5 } });

    for (const f of ["README.md", "views/3d/3d.jsonl", "views/3d/derived/builds.json", "views/3d/derived/bracket-body.step", "views/3d/derived/bracket-body.step.json"]) {
      expect(existsSync(join(dir, "projects/bracket/bracket", f)), f).toBe(true);
    }
    const sketches = readNodeMap(dir, "projects/bracket/bracket/views/3d/3d.jsonl");
    expect(sketches[r.feature.sketch]).toMatchObject({ kind: "sketch", schemaVersion: 6, provenance: { by: "Ben" } });

    // What the 3D view reads: the body with its refs, and the STEP occt-import-js reads into 7 faces.
    const view = await b.call("niulang.item.get", { item: "bracket" });
    expect(view.bodies.map((x) => x.body.id)).toEqual(["bracket-body"]);
    expect(view.bodies[0]!.refs).toHaveLength(7);
    expect(view.bodies[0]!.refs.some((x) => x.lost)).toBe(false);
    const read = await readStep(join(dir, r.step));
    expect(read.faces).toHaveLength(7);
    expect(read.faces.filter((f) => f.surface === "cylinder")).toHaveLength(1);

    // The pad ran as a job of Ben's in the session's job list; the engine is a worker box.
    const listed = await b.call("jobs.list", {} as never) as { jobs: { label: string; by?: string; state: string }[]; workers: { name: string; state: string }[] };
    expect(listed.jobs.find((j) => j.label === "build bracket-body")).toMatchObject({ by: "Ben", state: "done" });
    expect(listed.workers.find((w) => w.name === "engine:wasm")).toMatchObject({ state: "ready" });
  }, 120_000);

  it("refs keep their ids and a person's names when the pad is redone; faces that went away are marked lost", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.ref.rename", { ref: "ref-bracket-pad-1-end", name: "Lid seat" });
    const r = await b.call("niulang.pad", { item: "bracket", feature: "bracket-pad-1", sketch: bare, length: 25 });
    expect(r.feature.id).toBe("bracket-pad-1");
    expect(r.props.volume).toBeCloseTo(1200 * 25, 6);
    const seat = r.refs.find((x) => x.id === "ref-bracket-pad-1-end")!;
    expect(seat.name).toBe("Lid seat");
    expect(seat.aliases).toContain("Pad 1 end face");
    expect(seat.geometry).toMatchObject({ type: "plane", normal: [0, 0, 1] });
    expect((seat.geometry as { origin: number[] }).origin[2]).toBeCloseTo(25, 9);
    expect(r.lost).toEqual(["ref-bracket-pad-1-side-hole1"]);
    const view = await b.call("niulang.item.get", { item: "bracket" });
    expect(view.bodies[0]!.refs.find((x) => x.id === "ref-bracket-pad-1-side-hole1")).toMatchObject({ lost: true });
  }, 120_000);

  it("an agent's pad is the agent's, for Ben, whatever `by` it sends: fused into the part's body as a proposal (D0031, D0033)", async () => {
    const g = await join_(url, agent);
    const r = await g.call("niulang.pad", { item: "bracket", sketch: plate, length: 5, sideType: "symmetric", title: "Boss", reason: "a boss below", by: "Mallory" } as never);
    expect(r.feature).toMatchObject({ id: "bracket-pad-2", title: "Boss", body: "bracket-body", sideType: "symmetric", proposal: { action: "add", by: "qwen3-coder-30b", reason: "a boss below" } });
    expect(r.feature.provenance).toMatchObject({ by: "qwen3-coder-30b", on_behalf_of: "Ben" });
    expect(r.tree?.pending).toEqual(["bracket-pad-2"]);
    expect(r.props.bbox[0][2]).toBeCloseTo(-2.5, 5);
  }, 120_000);

  it("says what's wrong with a bad sketch before any engine work", async () => {
    const b = await join_(url, ben);
    const open = { elements: [{ id: "a", type: "line", from: [0, 0], to: [10, 0] }] };
    await expect(b.call("niulang.pad", { item: "bracket", sketch: open as never, length: 5 })).rejects.toThrow(/isn't closed/);
    await expect(b.call("niulang.pad", { item: "bracket", sketch: plate, length: 0 })).rejects.toThrow("Cannot create a pad with a total length of zero.");
  }, 60_000);

  it("the engine worker killed mid-job: the session stays up, the caller hears why, the next pad works", async () => {
    const b = await join_(url, ben);
    const eng = serverEngine();
    await eng.call("info", {});
    const pid = jobs.workerInfo().find((w) => w.name === "engine:wasm")!.pid!;
    const busy = (eng.call as (m: string, p: unknown) => Promise<unknown>)("test.busy", { ms: 30_000 });
    for (let i = 0; i < 50 && !jobs.running().some((j) => j.worker === "engine:wasm"); i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 200));
    process.kill(pid, "SIGKILL");
    // Windows ends a killed process with an exit code, not a signal (batch 40 q6).
    await expect(busy).rejects.toThrow(process.platform === "win32" ? /exited/ : /was killed \(SIGKILL\)/);
    // The session answers as before …
    expect((await b.call("niulang.items.list", {})).map((i) => i.id)).toContain("bracket");
    const listed = await b.call("jobs.list", {} as never) as { workers: { name: string; state: string; lastError?: string }[] };
    expect(listed.workers.find((w) => w.name === "engine:wasm")).toMatchObject({ state: "crashed", lastError: expect.stringMatching(process.platform === "win32" ? /exited/ : /SIGKILL/) });
    // … and the next pad starts a new worker.
    const r = await b.call("niulang.pad", { item: "bracket", feature: "bracket-pad-1", sketch: plate, length: 20 });
    // The body is the plate (0 … 20) fused with the agent's proposed boss (−2.5 … 2.5): one 22.5 mm prism.
    expect(r.props.volume).toBeCloseTo((1200 - 25 * Math.PI) * 22.5, 6);
    expect(jobs.workerInfo().find((w) => w.name === "engine:wasm")!.pid).not.toBe(pid);
  }, 120_000);
});
