/**
 * Names made and lost inside an unkept proposal are dropped, not shown as lost (Niulang D0108, batch 16 item 14).
 * The TNP demo of 2026-11-27 in small: Ben pads a 30 mm cube; an agent proposes a slot pocket on its top, first
 * as a closed notch (four walls, each named), then moved so its left end runs off the cube (no left wall). Unkept
 * and unused, the left wall's name is dropped, with a "dropped" change; kept first, or with a mate on that wall,
 * it is lost as before (D0032). Plus: a face sketch's answer says where its origin is.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverEngine } from "@niulang/engine";
import { newKbFiles } from "@zhinu/kb";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { type Handlers, makeHandlers } from "./handlers.ts";
import { formatSketch } from "./tools.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const AGENT = "claude-opus-5-5";
const TOP = { origin: [0, 0, 30], normal: [0, 0, 1], xDir: [1, 0, 0] } as const;
const rect = (x0: number, x1: number, y0: number, y1: number) => [
  { id: "bottom", type: "line", from: [x0, y0], to: [x1, y0] },
  { id: "right", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "top", type: "line", from: [x1, y1], to: [x0, y1] },
  { id: "left", type: "line", from: [x0, y1], to: [x0, y0] },
];
const LEFT = "ref-tnp-pocket-1-side-left";
const refsOf = (kb: string) => Object.fromEntries(Object.entries(readNodeMap(kb, "projects/tnp.cell/views/3d/3d.jsonl")).filter(([, n]) => n.kind === "named-ref")) as unknown as Record<string, { lost?: boolean; name: string }>;

describe("a name made and lost inside an unkept proposal", () => {
  let dirs: string[] = [];
  let kb: string, h: Handlers;
  beforeEach(async () => {
    process.env.ZHINU_CONFIG_DIR ??= mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    kb = mkdtempSync(join(tmpdir(), "niulang-tnp-"));
    dirs.push(kb);
    for (const [p, t] of Object.entries(newKbFiles("TNP test"))) {
      mkdirSync(join(kb, p, ".."), { recursive: true });
      writeFileSync(join(kb, p), t);
    }
    h = makeHandlers(kb, { engine: serverEngine() });
    await h["feature.add"]({ item: "tnp", itemTitle: "TNP cube", feature: { feature: "pad", title: "Cube", sketch: { elements: rect(0, 30, 0, 30) } as never, length: 30 }, by: "Ben" });
    // The agent's first try: a closed notch in the top, 5..20 × 10..20, 5 deep; its left wall gets a name.
    const a = await h["feature.add"]({ item: "tnp", feature: { feature: "pocket", title: "Slot", sketch: { plane: TOP, elements: rect(5, 20, 10, 20) } as never, length: 5 }, reason: "a slot in the top", by: AGENT });
    expect(a.features.find((f) => f.feature.title === "Slot")?.status.status).toBe("ok");
    expect(refsOf(kb)[LEFT]).toMatchObject({ name: "Slot side left" });
    expect(refsOf(kb)[LEFT]!.lost).toBeFalsy();
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
    dirs = [];
  });

  /** The agent's fix-up: the slot runs off the cube's left side, so its left edge makes no wall. */
  const moveOff = (by = AGENT) => h["feature.edit"]({ feature: "Slot", set: { sketch: { plane: TOP, elements: rect(-5, 20, 10, 20) } }, reason: "run the slot out of the side", by });

  it("unkept and unused: the name is dropped, with a dropped change, not marked lost", async () => {
    const a = await moveOff();
    expect(a.features.find((f) => f.feature.title === "Slot")?.feature.proposal?.action).toBe("add");
    expect(a.refChanges.find((c) => c.ref === LEFT)).toMatchObject({ change: "dropped", text: "Slot side left: made and lost within the unkept Slot proposal, unused; dropped" });
    expect(a.refChanges.filter((c) => c.change === "lost")).toEqual([]);
    expect(refsOf(kb)[LEFT]).toBeUndefined();
    // The other walls are still there, and the stored result keeps the record.
    expect(refsOf(kb)["ref-tnp-pocket-1-side-bottom"]!.lost).toBeFalsy();
    expect(a.tree.result?.refChanges.find((c) => c.ref === LEFT)?.change).toBe("dropped");
    // A rebuild after that has nothing more to say about it.
    const again = await h["body.recompute"]({ body: a.body.id, by: "Ben" });
    expect(again.refChanges.find((c) => c.ref === LEFT)).toBeUndefined();
  }, 60_000);

  it("kept first: the name is lost, as before", async () => {
    await h["feature.decide"]({ feature: "Slot", keep: true, by: "Ben" });
    const a = await moveOff();
    expect(a.refChanges.find((c) => c.ref === LEFT)).toMatchObject({ change: "lost" });
    expect(refsOf(kb)[LEFT]).toMatchObject({ lost: true });
  }, 60_000);

  it("renamed by a person: lost, as before", async () => {
    await h["ref.rename"]({ ref: LEFT, name: "Slot end wall", by: "Ben" });
    const a = await moveOff();
    expect(a.refChanges.find((c) => c.ref === LEFT)).toMatchObject({ change: "lost" });
    expect(refsOf(kb)[LEFT]).toMatchObject({ lost: true, name: "Slot end wall" });
  }, 60_000);

  it("with a mate on that wall: lost, as before", async () => {
    // Two cubes in an assembly; the second's start face mated to the slot's left wall.
    const adir = join(kb, "projects", "tnp", "tnp-asm");
    mkdirSync(join(adir, "views", "assembly"), { recursive: true });
    writeFileSync(join(adir, "README.md"), "---\nid: tnp-asm\nkind: cell\nschemaVersion: 3\ntitle: Two cubes\n---\n");
    const at = (x: number) => ({ translate: [x, 0, 0], rotate: [0, 0, 0, 1] });
    writeFileSync(join(adir, "views", "assembly", "assembly.json"), JSON.stringify({ id: "asm-tnp-asm", kind: "assembly", schemaVersion: 1, instances: [{ id: "a", item: "tnp", alias: "Cube A", transform: at(0) }, { id: "b", item: "tnp", alias: "Cube B", transform: at(40) }] }));
    const m = await h["mate.add"]({ assembly: "tnp-asm", mate: { mate: "coincident", a: { instance: "b", ref: "ref:ref-tnp-pad-1-start" }, b: { instance: "a", ref: `ref:${LEFT}` } } as never, by: "Ben" });
    expect(m.mates.length).toBe(1);
    const a = await moveOff();
    expect(a.refChanges.find((c) => c.ref === LEFT)).toMatchObject({ change: "lost" });
    expect(refsOf(kb)[LEFT]).toMatchObject({ lost: true });
  }, 60_000);

  it("a face sketch's answer names its origin: the face's centre, and the world axes x and y run along", async () => {
    const top = Object.entries(refsOf(kb)).find(([, r]) => r.name === "Cube end face")![0];
    // The top has the notch in it, so its centroid is 0.5 mm off the middle (750 mm² of face).
    const s = await h["sketch.edit"]({ sketch: "on-top", item: "tnp", support: { kind: "face", ref: top }, ops: [{ op: "add", element: { id: "c", type: "circle", center: [0, 0], radius: 2 } }], by: "Ben" } as never);
    expect(formatSketch(s)).toContain("Sketch axes: origin at the face's centre (centroid), (15.5, 15, 30) mm; x along world +X, y along world +Y.");
    const g = await h["sketch.get"]({ sketch: "on-top" });
    expect(formatSketch(g).split("\n")[1]).toMatch(/^Sketch axes: origin at the face's centre \(centroid\)/);
  }, 60_000);
});
