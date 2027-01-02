/**
 * Mirroring a part in an assembly (batch 43 n9, Niulang 0240), through the session's commands: the opposite hand is a cell
 * of its own that follows the part and is made once; where it lands is the mirror image, checked point by point; the same
 * part turned to its mirrored place; one undo takes all of it back.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch, type Transform, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const rect = (w: number, h: number, z = 0, at: [number, number] = [0, 0]) => {
  const { id: _i, kind: _k, schemaVersion: _v, ...sk } = rectangleSketch({ id: "x", width: w, height: h, at, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] } });
  return sk;
};
const place = (t: Transform, [px, py, pz]: Vec3): Vec3 => {
  const [x, y, z, w] = t.rotate;
  const tx = 2 * (y * pz - z * py), ty = 2 * (z * px - x * pz), tz = 2 * (x * py - y * px);
  return [px + w * tx + (y * tz - z * ty) + t.translate[0], py + w * ty + (z * tx - x * tz) + t.translate[1], pz + w * tz + (x * ty - y * tx) + t.translate[2]];
};
const near = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe("assembly.mirror (Niulang 0240)", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-mirror-"));
    for (const [p, t] of Object.entries(newKbFiles("Mirror test"))) {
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

  it("opposite hand, same part, made once, undone in one step", async () => {
    const b = await connectSession<Methods & NiulangSessionMethods>(url, { kind: "human", id: "Ben" } as Actor, WebSocket as never);
    await b.call("niulang.feature.add", { item: "arm", itemTitle: "Arm", feature: { feature: "pad", title: "Plate", sketch: rect(40, 20), length: 10 } });
    const boss = await b.call("niulang.feature.add", { item: "arm", feature: { feature: "pad", title: "Boss", sketch: rect(10, 6, 10, [5, 4]), length: 5 } });
    const asm = await b.call("niulang.assembly.create", { title: "Pair", parts: [{ item: "arm", qty: 2 }] } as never);
    const [one, two] = asm.assembly.instances;
    // Across a slanted plane, so nothing lines up by luck.
    const n: Vec3 = [0.6, 0.8, 0], o: Vec3 = [-30, 0, 0];
    const flip = (p: Vec3): Vec3 => { const d = 2 * (p[0] * n[0] + p[1] * n[1] + p[2] * n[2] - (o[0] * n[0] + o[1] * n[1])); return [p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2]]; };
    const m = await b.call("niulang.assembly.mirror", { assembly: "pair", instances: [one!.alias, two!.id], plane: { normal: [3, 4, 0], origin: o } } as never);
    expect(m.placed.map((x) => x.item)).toEqual(["arm-opposite", "arm-opposite"]);
    expect(m.assembly.instances).toHaveLength(4);
    const hand = await b.call("niulang.item.get", { item: "arm-opposite" });
    expect(hand.item.title).toBe("Arm, opposite hand");
    expect(hand.bodies).toHaveLength(1);
    // The boss stands in from the plate's edges: mirroring merges flush faces, pads don't, and a merged face has another middle.
    // Every named flat face of the arm lands where the mirror shows it.
    const arm = await b.call("niulang.item.get", { item: "arm" });
    const refs = new Map(hand.bodies[0]!.refs.map((r) => [r.id, r]));
    let seen = 0;
    for (const [i, src] of [one!, two!].entries()) {
      const at = m.assembly.instances.find((x) => x.id === m.placed[i]!.instance)!.transform;
      for (const r of arm.bodies[0]!.refs) {
        const other = [...refs.values()].find((x) => x.id.endsWith(`-${r.id.replace(/^ref-/, "")}`));
        if (r.geometry.type !== "plane" || other?.geometry.type !== "plane") continue;
        near(place(at, other.geometry.origin), flip(place(src.transform, r.geometry.origin)));
        seen++;
      }
    }
    expect(seen).toBeGreaterThanOrEqual(12);
    // It follows the arm.
    await b.call("niulang.feature.edit", { feature: "Boss", set: { length: 8 } });
    expect((await b.call("niulang.body.get", { body: hand.bodies[0]!.body.id })).tree.result!.volume).toBeCloseTo(8000 + 60 * 8, 5);

    // The same part, across a face of the first by name.
    const face = arm.bodies[0]!.refs.find((r) => r.geometry.type === "plane" && r.geometry.normal[0] === 1)!;
    const same = await b.call("niulang.assembly.mirror", { assembly: "pair", instances: [one!.id], plane: { instance: one!.id, ref: face.name }, copy: "same" } as never);
    expect(same.placed[0]).toMatchObject({ item: "arm", alias: "Arm mirrored" });
    const st = same.assembly.instances.at(-1)!.transform;
    near(place(st, [20, 10, 6.5]), [60, 10, 6.5]);
    expect(same.text).toMatch(/same part/);
    await b.call("niulang.undo", {} as never);
    expect((await b.call("niulang.assembly.get", { item: "pair" })).instances).toHaveLength(4);

    // A sub-assembly is placed again as it stands here, what was moved inside it too (Niulang 0243's poses).
    const outer = await b.call("niulang.assembly.create", { title: "Outer", parts: [{ item: "pair" }] } as never);
    const file = readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f)).find((f) => /\/outer\.cell\/.*assembly\.jsonl$/.test(f))!;
    type Row = { kind: string; poses?: unknown };
    const rows = () => readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row);
    const poses = { [one!.id]: { translate: [0, 0, 7], rotate: [0, 0, 0, 1] } };
    writeFileSync(file, `${rows().map((r) => JSON.stringify(r.kind === "instance" ? { ...r, poses } : r)).join("\n")}\n`);
    const sub = await b.call("niulang.assembly.mirror", { assembly: "outer", instances: [outer.assembly.instances[0]!.id], plane: { normal: [1, 0, 0], origin: [-100, 0, 0] } } as never);
    expect(sub.placed[0]!.item).toBe("pair");
    expect(rows().filter((r) => r.kind === "instance").map((r) => r.poses)).toEqual([poses, poses]);

    await expect(b.call("niulang.assembly.mirror", { assembly: "pair", instances: ["nobody"], plane: { normal: [1, 0, 0] } } as never)).rejects.toThrow(/no instance "nobody"/);
    expect(boss.body.id).toBe("arm-body");
    b.close();
  }, 240_000);
});
