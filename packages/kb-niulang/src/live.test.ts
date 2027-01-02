/**
 * Windows follow outside changes (Niulang D0052, batch 14 item 1): whoever changes an item (an agent's tool,
 * another window, the CLI, a file copied in), every connection hears it as one `kbChanged` event and can re-read.
 * And the demo cube of batch 14 item 5, replayed through the command API: an agent's new part with a pad and a
 * pocket is listed, opens, and its feature tree has both as proposals to keep or drop (Niulang D0054).
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Events, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";

// On Windows the watcher's raw events go to the log, so a run there shows what the system reported (batch 40 q6).
if (process.platform === "win32") process.env.ZHINU_KB_WATCH_DEBUG = "1";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type Change = Events["kbChanged"];

/** Collect kbChanged events; `until` waits (up to 5 s) for one that matches. */
function changes(c: Awaited<ReturnType<typeof join_>>) {
  const got: Change[] = [];
  const waiters: [(x: Change) => boolean, (x: Change) => void][] = [];
  c.on("kbChanged", (x) => {
    got.push(x);
    for (const w of [...waiters]) if (w[0](x)) { waiters.splice(waiters.indexOf(w), 1); w[1](x); }
  });
  return {
    got,
    until: (f: (x: Change) => boolean) => {
      const hit = got.find(f);
      if (hit) return Promise.resolve(hit);
      return new Promise<Change>((res, rej) => {
        waiters.push([f, res]);
        setTimeout(() => rej(new Error(`no matching kbChanged in 5 s (got ${JSON.stringify(got)})`)), 5000);
      });
    },
  };
}

describe("kbChanged: windows hear every change", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-live-"));
    for (const [p, t] of Object.entries(newKbFiles("Live test"))) {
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
    rmSync(dir, { recursive: true, force: true });
  });

  it("an agent's new part reaches the person's window, and so do its sketch's constraints", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    const seen = changes(b);
    // The demo cube, as the chat made it: a 20 mm square with no constraints (16 free), padded; a hole, pocketed.
    const { id: _a, ...square } = rectangleSketch({ id: "x", title: "Rectangle 20 × 20", width: 20, height: 20, at: [-10, -10] });
    await g.call("niulang.feature.add", { item: "demo-cube", itemTitle: "Demo cube with hole", feature: { feature: "pad", sketch: square, length: 20 }, reason: "a demo part" });
    const made = await seen.until((x) => x.items.created.includes("projects/demo-cube/demo-cube"));
    expect(made.paths).toContain("projects/demo-cube/demo-cube/README.md");
    expect((await b.call("niulang.items.list", {})).map((i) => i.id)).toContain("demo-cube");

    const hole = { title: "Hole", elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3 }], constraints: [] };
    await g.call("niulang.feature.add", { item: "demo-cube", feature: { feature: "pocket", sketch: hole, type: "through-all" } as never, reason: "the hole" });
    await seen.until((x) => x.paths.some((p) => p.endsWith("views/3d/3d.jsonl")) && x.items.created.length === 0);

    // Item 5: the cube opens (item.get), and its tree has the pad and the pocket as the agent's proposals.
    const v = await b.call("niulang.item.get", { item: "demo-cube" });
    expect(v.item.title).toBe("Demo cube with hole");
    // The app fetches each body's tree from item.get's bodies: the proposals are built, so the body is there.
    expect(v.bodies.map((x) => x.body.id)).toEqual(["demo-cube-body"]);
    const tree = await b.call("niulang.body.get", { item: "demo-cube" });
    expect(tree.features.map((f) => [f.feature.feature, !!f.feature.proposal])).toEqual([["pad", true], ["pocket", true]]);

    // The badge: the agent constrains the square; the person's window hears 3d.jsonl change, and reads 0 free.
    const sketches = await b.call("niulang.sketch.list", { item: "demo-cube" });
    const sq = sketches.find((s) => s.title.startsWith("Rectangle"))!;
    expect(sq.dof).toBe(16);
    const n = seen.got.length;
    await g.call("niulang.sketch.edit", {
      sketch: sq.id,
      ops: ["bottom.end right.start", "right.end top.start", "top.end left.start", "left.end bottom.start"].map((p) => ({ op: "constrain" as const, constraint: { type: "coincident" as const, refs: p.split(" ") } })),
    });
    await seen.until((x) => seen.got.indexOf(x) >= n && x.paths.some((p) => p.endsWith("views/3d/3d.jsonl")));
    expect((await b.call("niulang.sketch.list", { item: "demo-cube" })).find((s) => s.id === sq.id)!.dof).toBeLessThan(16);
    b.close();
    g.close();
  }, 120_000);

  it("files written outside the session (the CLI, a copy) are heard too, and a removed folder says its items went", async () => {
    const b = await join_(url, ben);
    const seen = changes(b);
    mkdirSync(join(dir, "products", "from-cli"), { recursive: true });
    writeFileSync(join(dir, "products", "from-cli", "cell.json"), JSON.stringify({ id: "from-cli", kind: "cell", schemaVersion: 2, is: { cell: "from-cli" }, title: "From the CLI", cellKind: "mechanical", children: [] }));
    await seen.until((x) => x.items.created.includes("products/from-cli"));
    expect((await b.call("niulang.items.list", {})).map((i) => i.id)).toContain("from-cli");

    // A whole folder copied in.
    cpSync(join(dir, "products", "from-cli"), join(dir, "products", "copied"), { recursive: true });
    await seen.until((x) => x.items.created.includes("products/copied"));

    rmSync(join(dir, "products", "from-cli"), { recursive: true });
    await seen.until((x) => x.items.removed.includes("products/from-cli"));

    // A Zhinü design autosaving beside the items says nothing.
    const quiet = seen.got.length;
    writeFileSync(join(dir, "products", "copied", "notes.md"), "hello\n");
    await new Promise((r) => setTimeout(r, 600));
    expect(seen.got.slice(quiet)).toEqual([]);
    b.close();
  }, 60_000);
});
