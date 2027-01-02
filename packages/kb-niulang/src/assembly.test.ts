/**
 * Making an assembly and driving its joint through the session (Niulang D0086–D0089; batch 16 items 1 and 2):
 * two plates padded with a pin hole, put in an assembly (each beside the other), mated into a hinge (concentric
 * on the hole, B's start face on A's end face, an angle between their right sides), then swept, kept at an
 * angle, and taken apart again. The same from the CLI and the agent tools.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles, readCellReadme } from "@zhinu/kb";
import { loadNiulang } from "./kb.ts";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "./cli.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
type S = Methods & NiulangSessionMethods;
const join_ = (url: string, a: Actor) => connectSession<S>(url, a, WebSocket as never);
// A 40 × 20 plate, 2 mm thick, with a Ø4 pin hole near one end.
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 40, height: 20, holes: [{ center: [5, 10], diameter: 4 }] });

describe("assemblies and driving a joint, through the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-asm-"));
    for (const [p, t] of Object.entries(newKbFiles("Assembly test"))) {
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

  it("makes two plates and puts them in an assembly, the second beside the first; it shows in items.list", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.pad", { item: "plate-a", itemTitle: "Plate A", sketch: plate, length: 2 });
    await b.call("niulang.pad", { item: "plate-b", itemTitle: "Plate B", sketch: plate, length: 2 });
    const r = await b.call("niulang.assembly.create", { title: "Hinge", parts: [{ item: "plate-a" }, { item: "plate-b" }] });
    expect(r.item).toMatchObject({ id: "hinge", cellKind: "assembly", children: [{ cell: "plate-a", qty: 1 }, { cell: "plate-b", qty: 1 }] });
    expect(r.placed.map((p) => [p.instance, p.alias])).toEqual([["plate-a", "Plate A"], ["plate-b", "Plate B"]]);
    expect(r.placed[0]!.at).toEqual([0, 0, 0]);
    // Plate A spans x 0–40, so B starts 10 mm past it, bottoms level.
    expect(r.placed[1]!.at[0]).toBeCloseTo(50, 6);
    expect(r.placed[1]!.at[2]).toBeCloseTo(0, 6);
    expect(r.text).toMatch(/Made Hinge \(`hinge`\): 2 parts \(Plate A, Plate B\)\. Placed Plate A at \(0, 0, 0\) mm; Plate B at \(50, 0, 0\) mm/);
    const rows = await b.call("niulang.items.list", {});
    expect(rows.find((x) => x.id === "hinge")).toMatchObject({ cellKind: "assembly", children: ["plate-a", "plate-b"] });
    const item = readCellReadme(readFileSync(join(dir, "projects/hinge/hinge.cell/README.md"), "utf8"))!.meta;
    expect(item).not.toHaveProperty("children"); // the assembly view is the parts list (e11)
    expect(item.provenance).toMatchObject({ by: "Ben" });
    const asm = await b.call("niulang.assembly.get", { item: "hinge" });
    expect(asm.instances.map((i) => i.alias)).toEqual(["Plate A", "Plate B"]);
    b.close();
  }, 120_000);

  it("an agent makes one from the chat (its tool), with its own provenance; adds a part; can't make one twice", async () => {
    const a = await join_(url, agent);
    const call = ((m: string, p: unknown) => a.call(`niulang.${m}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
    const tool = (n: string) => NIULANG_TOOLS.find((t) => t.name === n)!;
    expect(await tool("niulang_assembly_create").run({ title: "Two plates", parts: [{ item: "plate-a" }, { item: "Plate B" }] }, call)).toMatch(/^Made Two plates \(`two-plates`\): 2 parts/);
    expect(readCellReadme(readFileSync(join(dir, "projects/two-plates/two-plates.cell/README.md"), "utf8"))!.meta.provenance).toMatchObject({ by: "qwen3-coder-30b" });
    expect(await tool("niulang_assembly_add").run({ assembly: "two-plates", item: "plate-b", qty: 2 }, call)).toMatch(/4 parts \(Plate A, Plate B, Plate B 2, Plate B 3\)/);
    const asm = await a.call("niulang.assembly.get", { item: "two-plates" });
    const xs = asm.instances.map((i) => i.transform.translate[0]);
    expect(xs).toEqual([...xs].sort((p, q) => p - q)); // each to the right of the last: none on top of another
    expect(new Set(xs).size).toBe(4);
    expect(loadNiulang(dir).items.get("two-plates")!.value.children).toEqual([{ cell: "plate-a", qty: 1 }, { cell: "plate-b", qty: 3 }]);
    await expect(a.call("niulang.assembly.create", { title: "Two plates", parts: [] })).rejects.toThrow(/already a cell "Two plates" in project "Two plates": two-plates/);
    a.close();
  }, 60_000);

  it("mates the hinge, sweeps it 0–60° with no jump, keeps 45°, and an agent can't keep", async () => {
    const b = await join_(url, ben);
    const end = (instance: string, ref: string) => ({ instance, ref });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "concentric", title: "Pin", a: end("plate-b", "Pad 1 side hole1"), b: end("plate-a", "Pad 1 side hole1") } });
    await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "coincident", title: "B on A", a: end("plate-b", "Pad 1 start face"), b: end("plate-a", "Pad 1 end face") } });
    // On the pin, Plate B can still turn: drive that free movement to 30° and keep the position.
    const free = await b.call("niulang.mates.get", { assembly: "hinge" });
    expect(free.solve.text).toMatch(/Plate B can still turn about Pad 1 side hole1's axis/);
    const turned = await b.call("niulang.drive", { assembly: "hinge", instance: "Plate B", value: 30, keep: true });
    expect(turned.drive).toMatchObject({ kind: "turn", label: "Plate B: turn about Pad 1 side hole1's axis", value: 0 });
    expect(turned.text).toMatch(/Kept Plate B: turn about .* at 30°: the positions are stored/);
    // Then the angle mate there (the cos rule has no slope at 0°, so a hinge is mated open, D0088).
    const m = await b.call("niulang.mate.add", { assembly: "hinge", mate: { mate: "angle", title: "Opening", a: end("plate-b", "Pad 1 side right"), b: end("plate-a", "Pad 1 side right"), angle: 30 } });
    expect(m.solve.status).toBe("placed");

    const s = await b.call("niulang.drive", { assembly: "hinge", mate: "Opening", from: 0, to: 60, steps: 6 });
    expect(s.drive).toMatchObject({ kind: "angle", unit: "°", alias: "Plate B" });
    expect(s.steps.every((x) => x.holds)).toBe(true);
    for (const st of s.steps.slice(1)) expect(st.moved.find((x) => x.alias === "Plate B")!.deg).toBeCloseTo(10, 2);
    expect(s.text).toMatch(/Drove Opening angle from 0° to 60° in 6 steps .*Every mate held at every step/);

    const a = await join_(url, agent);
    await expect(a.call("niulang.drive", { assembly: "hinge", mate: "Opening", value: 45, keep: true })).rejects.toThrow(/only a person keeps it/);
    // The agent's sweep is fine (nothing written), and its tool says it per step.
    const call = ((x: string, p: unknown) => a.call(`niulang.${x}` as never, p as never)) as Parameters<(typeof NIULANG_TOOLS)[number]["run"]>[1];
    expect(await NIULANG_TOOLS.find((t) => t.name === "niulang_drive")!.run({ assembly: "hinge", mate: "Opening", from: 0, to: 30, steps: 3 }, call)).toMatch(/Steps:\n {2}0°: holds\n  10°: holds; Plate B 1\.949 mm, 10°\n  20°: holds; Plate B 1\.949 mm, 10°/);
    a.close();

    const k = await b.call("niulang.drive", { assembly: "hinge", mate: "Opening", value: 45, keep: true });
    expect(k.kept).toEqual({ mate: expect.stringMatching(/opening/), value: 45 });
    const after = await b.call("niulang.mates.get", { assembly: "hinge" });
    expect(after.mates.find((x) => x.title === "Opening")!.angle).toBeCloseTo(45, 6);
    expect(after.solve.status).toBe("placed");
    // Plate B stays where the drive put it (45° about the pin), and the drive reads 45° from there.
    const again = await b.call("niulang.drive", { assembly: "hinge", mate: "Opening", value: 45 });
    expect(again.drive.value).toBeCloseTo(45, 3);
    expect(again.text).toMatch(/Opening angle at 45°: every mate holds; nothing moves/);
    b.close();
  }, 60_000);

  it("a clash sweep over the drive's angle mate sees the drive's own frames: face to face is touching, never a clash", async () => {
    const b = await join_(url, ben);
    // The clash sweep solves each step with the drive's continuous solve (Niulang D0088, D0092; batch-16 merge).
    const sw = await b.call("niulang.clash.sweep", { assembly: "hinge", mate: "Opening", from: 45, to: 90, count: 4 });
    expect(sw.steps.map((s) => s.value)).toEqual([45, 60, 75, 90]);
    expect(sw.steps.every((s) => s.clashes.length === 0)).toBe(true);
    expect(sw.pairs).toHaveLength(0);
    // Plate B at 90° in the sweep is where the drive puts it.
    const d = await b.call("niulang.drive", { assembly: "hinge", mate: "Opening", from: 45, to: 90, steps: 3 });
    const check = await b.call("niulang.clash.check", { assembly: "hinge", transforms: d.frames[d.frames.length - 1]!.transforms });
    expect(check.clashes).toHaveLength(0);
    expect(check.touching.length).toBeGreaterThan(0);
    b.close();
  }, 60_000);

  it("the CLI makes one and drives it; taking a part out takes its mates with it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await main(["assembly", "create", dir, "Pair", "plate-a", "plate-b:2", "--by", "Ben"])).toBe(0);
      expect(String(log.mock.calls.at(-1)![0])).toMatch(/Made Pair \(`pair`\): 3 parts \(Plate A, Plate B, Plate B 2\)/);
      expect(await main(["drive", dir, "hinge", "--mate", "Opening", "--from", "45", "--to", "90", "--steps", "3"])).toBe(0);
      expect(String(log.mock.calls.at(-1)![0])).toMatch(/Drove Opening angle from 45° to 90° in 3 steps/);
    } finally {
      log.mockRestore();
    }
    const b = await join_(url, ben);
    const r = await b.call("niulang.assembly.remove", { assembly: "hinge", instance: "Plate B" });
    expect(r.removed).toEqual({ instances: ["Plate B"], mates: expect.arrayContaining(["Pin", "B on A", "Opening"]) });
    expect(r.item.children).toEqual([{ cell: "plate-a", item: "plate-a", qty: 1 }]); // the old name beside it in session API 34 (D0467)
    expect((await b.call("niulang.mates.get", { assembly: "hinge" })).mates).toHaveLength(0);
    b.close();
  }, 60_000);
});
