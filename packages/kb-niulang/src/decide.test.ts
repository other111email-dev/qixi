/**
 * Keeping and dropping proposals with what they hang on (Niulang D0082, D0083; batch 15 item 15), through the
 * session: an agent proposes the cube pyramid (Cube 40, 30, 20, 10, each sketched on the one below's top
 * face by plane, as Ben's was); keeping Cube 20 keeps Cube 30 too and says so; dropping Cube 30 is refused
 * naming Cube 20 and Cube 10, then drops all three when asked; three holes on a plate are independent.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const at = (z: number) => ({ origin: [0, 0, z] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] });
const square = (size: number, z: number) => { const { id: _i, kind: _k, schemaVersion: _v, ...s } = rectangleSketch({ id: "s", width: size, height: size, at: [-size / 2, -size / 2], plane: at(z) }); return s; };
const hole = (x: number, y: number, z: number) => ({ plane: at(z), elements: [{ id: "c", type: "circle" as const, center: [x, y] as [number, number], radius: 2 }] });

describe("keeping and dropping proposals with what they sit on", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-decide-"));
    for (const [p, t] of Object.entries(newKbFiles("Decide test"))) {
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

  /** The pyramid as Ben had it: four proposed pads, each sketch on a plane at the top of the one below. */
  async function pyramid(item: string) {
    const g = await join_(url, agent);
    let z = 0;
    let a;
    for (const size of [40, 30, 20, 10]) {
      a = await g.call("niulang.feature.add", { item, itemTitle: `Pyramid ${item}`, feature: { feature: "pad", title: `Cube ${size}`, sketch: square(size, z), length: size }, reason: "pyramid" });
      z += size;
    }
    const id = (t: string) => a!.features.find((f) => f.feature.title === t)!.feature.id;
    return { a: a!, id };
  }

  it("each cube uses the one it sits on (uses / used by)", async () => {
    const { a, id } = await pyramid("pyr-a");
    expect(a.pending).toHaveLength(4);
    const row = (t: string) => a.features.find((f) => f.feature.title === t)!;
    expect(row("Cube 20").uses.map((u) => u.feature)).toEqual([id("Cube 30")]);
    expect(row("Cube 30").usedBy.map((u) => u.feature)).toEqual([id("Cube 20")]);
    expect(row("Cube 40").uses).toEqual([]);
    expect(row("Cube 10").usedBy).toEqual([]);
  }, 180_000);

  it("keeping Cube 40 then Cube 20 keeps Cube 30 too, and says so first", async () => {
    const b = await join_(url, ben);
    const { id } = await pyramid("pyr-b");
    let a = await b.call("niulang.feature.decide", { feature: id("Cube 40"), keep: true });
    expect(a.decided).toEqual({ keep: true, features: [id("Cube 40")], also: [], text: "" });
    a = await b.call("niulang.feature.decide", { feature: id("Cube 20"), keep: true });
    expect(a.decided).toEqual({ keep: true, features: [id("Cube 30"), id("Cube 20")], also: [id("Cube 30")], text: "Keeping Cube 20 also keeps Cube 30, which it sits on." });
    expect(a.pending).toEqual([id("Cube 10")]);
    expect(a.features.map((f) => `${f.feature.title}:${f.feature.proposal ? "proposed" : "kept"}`)).toEqual(["Cube 40:kept", "Cube 30:kept", "Cube 20:kept", "Cube 10:proposed"]);
  }, 180_000);

  it("dropping Cube 30 asks about Cube 20 and Cube 10, then drops all three when told to", async () => {
    const b = await join_(url, ben);
    const { id } = await pyramid("pyr-c");
    await expect(b.call("niulang.feature.decide", { feature: id("Cube 30"), keep: false })).rejects.toThrow("Dropping Cube 30 also drops Cube 20 and Cube 10, which sit on it. Drop them too (withDependents), or keep Cube 30.");
    const a = await b.call("niulang.feature.decide", { feature: id("Cube 30"), keep: false, withDependents: true });
    expect(a.decided).toMatchObject({ keep: false, features: [id("Cube 30"), id("Cube 20"), id("Cube 10")], also: [id("Cube 20"), id("Cube 10")], text: "Dropping Cube 30 also drops Cube 20 and Cube 10, which sit on it." });
    expect(a.features.map((f) => f.feature.title)).toEqual(["Cube 40"]);
    // Dropping the top one needs nothing else.
    const top = await b.call("niulang.feature.decide", { feature: id("Cube 40"), keep: false });
    expect(top.decided.also).toEqual([]);
  }, 180_000);

  it("a kept feature on a proposal: dropping the proposal is refused (that would be a delete)", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    await g.call("niulang.feature.add", { item: "pyr-d", itemTitle: "Pyramid d", feature: { feature: "pad", title: "Base", sketch: square(40, 0), length: 10 }, reason: "base" });
    const a = await b.call("niulang.feature.add", { item: "pyr-d", feature: { feature: "pad", title: "Top", sketch: square(10, 10), length: 5 } });
    const base = a.features.find((f) => f.feature.title === "Base")!.feature.id;
    await expect(b.call("niulang.feature.decide", { feature: base, keep: false, withDependents: true })).rejects.toThrow("Can't drop Base: Top is kept and sits on it. Delete or move it first.");
  }, 180_000);

  it("three holes on a plate are independent: kept in any order, one at a time", async () => {
    const b = await join_(url, ben);
    const g = await join_(url, agent);
    await b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", title: "Plate", sketch: square(40, 0), length: 5 } });
    let a;
    for (const [i, x] of [-10, 0, 10].entries()) a = await g.call("niulang.feature.add", { item: "plate", feature: { feature: "pocket", title: `Hole ${i + 1}`, sketch: hole(x, 0, 5), length: 2 }, reason: "holes" });
    const id = (t: string) => a!.features.find((f) => f.feature.title === t)!.feature.id;
    for (const t of ["Hole 3", "Hole 1", "Hole 2"]) {
      const d = await b.call("niulang.feature.decide", { feature: id(t), keep: true });
      expect(d.decided).toEqual({ keep: true, features: [id(t)], also: [], text: "" });
      expect(d.features.find((f) => f.feature.id === id(t))!.feature.proposal).toBeUndefined();
    }
    expect(a!.features.find((f) => f.feature.title === "Hole 2")!.uses.map((u) => u.feature)).toEqual([id("Plate")]);
  }, 180_000);
});
