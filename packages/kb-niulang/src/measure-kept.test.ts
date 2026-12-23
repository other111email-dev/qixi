/**
 * Kept measurements follow the design (batch 17 item 9.3, Niulang D0123): on a 20 mm cube with a Ø6 hole, made
 * through the commands. A kept gap is re-measured after the cube is made taller; a kept hole Ø is lost (old value
 * kept) when its pocket is deleted; an angle between two measurement lines and between a line and a face; a
 * measurement made from another is lost when its source is removed; faces picked by number are named quietly;
 * hide / show; an old (v1) measurements.json migrates.
 */
import { knowledgeTextAt } from "@zhinu/kb-host";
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
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const xy = { origin: [0, 0, 0] as [number, number, number], normal: [0, 0, 1] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
const item = "kept-cube";

describe("kept measurements follow the design", () => {
  let dir: string;
  let url: string;
  let http: Server;
  let refs: { id: string; name: string }[] = [];
  const ref = (re: RegExp) => {
    const r = refs.find((x) => re.test(x.name));
    if (!r) throw new Error(`no ref like ${re} in ${refs.map((x) => x.name).join(", ")}`);
    return r;
  };
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-kept-"));
    for (const [p, t] of Object.entries(newKbFiles("Kept test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    const b = await join_(url, ben);
    const { id: _i, kind: _k, schemaVersion: _v, ...square } = rectangleSketch({ id: "s", width: 20, height: 20, plane: xy });
    await b.call("niulang.feature.add", { item, itemTitle: "Kept cube", feature: { feature: "pad", title: "Cube", sketch: square, length: 20 } });
    await b.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Hole", type: "through-all", sketch: { plane: { ...xy, origin: [0, 0, 20] }, elements: [{ id: "c", type: "circle", center: [10, 10], radius: 3 }] } } as never });
    refs = (await b.call("niulang.item.get", { item })).bodies.flatMap((x) => x.refs.map((r) => ({ id: r.id, name: r.name })));
    b.close();
  }, 120_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("an old (v1) measurements.json migrates: refs by name become associative, other words stay a fixed snapshot", async () => {
    const b = await join_(url, ben);
    const [start, end] = [ref(/cube start face/i), ref(/cube end face/i)] /* the pad's two end faces, by name: refs come in id order (3d.jsonl, e18) */;
    const rows = (await b.call("niulang.items.list", {})) as { id: string; dir: string }[];
    const idir = rows.find((r) => r.id === item)!.dir;
    const path = join(dir, idir, "views", "3d", "measurements.json");
    mkdirSync(join(path, ".."), { recursive: true });
    const prov = { origin: "human", by: "Ben", date: "2026-11-27T10:00:00Z" };
    writeFileSync(path, JSON.stringify({
      "old-gap": { id: "old-gap", kind: "measurement", type: "gap", value: 20, unit: "mm", text: `20.00 mm between ${start.name} and ${end.name} (parallel faces)`, from: [0, 0, 0], to: [0, 0, 20], between: [start.name, end.name], about: [{ subject: `item:${item}` }], provenance: prov },
      "old-odd": { id: "old-odd", kind: "measurement", type: "distance", value: 5, unit: "mm", text: "5.00 mm between something and else", from: [0, 0, 0], to: [5, 0, 0], between: ["something", "else"], about: [{ subject: `item:${item}` }], provenance: { ...prov, date: "2026-11-27T10:01:00Z" } },
    }, null, 2));
    const l = await b.call("niulang.measurements.get", { item });
    const gap = l.find((k) => k.id === "old-gap")!, odd = l.find((k) => k.id === "old-odd")!;
    expect(gap.state).toBe("ok");
    expect(gap.uses).toEqual({ a: { ref: start.id }, b: { ref: end.id } });
    expect(gap.fixed).toBeUndefined();
    expect(odd.fixed).toBe(true);
    expect(odd.value).toBe(5);
    // Written as v2 on the next write, into the cell's knowledge.jsonl (Qixi Q0037; the 3D view's before v19); the old file folded in and gone.
    await b.call("niulang.measurements.set", { item, id: "old-odd", hidden: true });
    expect(existsSync(path)).toBe(false);
    const lines = knowledgeTextAt(join(dir, idir, "knowledge", "knowledge.jsonl")).trim().split("\n").map((l) => JSON.parse(l) as { id?: string; schemaVersion?: number; hidden?: boolean; uses?: unknown });
    const file = Object.fromEntries(lines.filter((l) => l.id).map((l) => [l.id!, l]));
    expect(file["old-gap"]!.schemaVersion).toBe(2);
    expect(file["old-gap"]!.uses).toEqual({ a: { ref: start.id }, b: { ref: end.id } });
    expect(file["old-odd"]!.hidden).toBe(true);
    await b.call("niulang.measurements.clear", { item });
    b.close();
  });

  it("a kept gap follows the cube when it's made taller; faces picked by number are named quietly", async () => {
    const b = await join_(url, ben);
    const [start, end] = [ref(/cube start face/i), ref(/cube end face/i)] /* the pad's two end faces, by name: refs come in id order (3d.jsonl, e18) */;
    const kept = (await b.call("niulang.measure", { item, a: { ref: start.id }, b: { ref: end.id }, show: true })).kept!;
    expect(kept.value).toBeCloseTo(20, 3);
    expect(kept.name).toBe("Measurement 1");
    await b.call("niulang.feature.edit", { feature: "Cube", set: { length: 30 } });
    const again = (await b.call("niulang.measurements.get", { item })).find((k) => k.id === kept.id)!;
    expect(again.state).toBe("ok");
    expect(again.value).toBeCloseTo(30, 3);
    expect(again.text).toContain("30.00 mm");
    // A face by number (the viewer's pick of an unnamed face) is kept against a ref, named for it.
    const body = (await b.call("niulang.item.get", { item })).bodies[0]!.body.id;
    const byNumber = (await b.call("niulang.measure", { item, a: { body, face: 0 }, show: true })).kept!;
    expect("ref" in byNumber.uses.a).toBe(true);
    await b.call("niulang.feature.edit", { feature: "Cube", set: { length: 20 } });
    await b.call("niulang.measurements.clear", { item });
    b.close();
  }, 120_000);

  it("lost when its face is deleted (the last value stays); hide and show", async () => {
    const b = await join_(url, ben);
    const hole = ref(/hole/i);
    const kept = (await b.call("niulang.measure", { item, a: { ref: hole.id }, show: true, label: "Bore" })).kept!;
    expect(kept.name).toBe("Bore");
    let l = await b.call("niulang.measurements.set", { item, id: kept.id, hidden: true });
    expect(l.find((k) => k.id === kept.id)!.hidden).toBe(true);
    l = await b.call("niulang.measurements.set", { item, id: kept.id, hidden: false });
    expect(l.find((k) => k.id === kept.id)!.hidden).toBeUndefined();
    // Rolled back to before the hole: not available (not lost); back to the end: measured again.
    const tree = await b.call("niulang.body.get", { item });
    const cube = tree.features.find((f) => f.feature.title === "Cube")!.feature.id;
    await b.call("niulang.body.rollback", { body: tree.body.id, to: cube });
    expect((await b.call("niulang.measurements.get", { item })).find((k) => k.id === kept.id)!.state).toBe("unavailable");
    await b.call("niulang.body.rollback", { body: tree.body.id });
    expect((await b.call("niulang.measurements.get", { item })).find((k) => k.id === kept.id)!.state).toBe("ok");
    await b.call("niulang.feature.delete", { feature: "Hole" });
    const lost = (await b.call("niulang.measurements.get", { item })).find((k) => k.id === kept.id)!;
    expect(lost.state).toBe("lost");
    expect(lost.value).toBeCloseTo(6, 3);
    expect(lost.why).toMatch(/gone|lost|no ref/);
    await b.call("niulang.measurements.clear", { item });
    b.close();
  }, 120_000);

  it("measures from measurement lines: two lines, a line and a face; a dependant is lost when its source goes", async () => {
    const b = await join_(url, ben);
    const top = ref(/cube.*(end|top)/i);
    const x = (await b.call("niulang.measure", { item, a: { point: [0, 0, 0] }, b: { point: [20, 0, 0] }, show: true })).kept!;
    const diag = (await b.call("niulang.measure", { item, a: { point: [0, 0, 0] }, b: { point: [20, 20, 0] }, show: true })).kept!;
    const up = (await b.call("niulang.measure", { item, a: { point: [0, 0, 0] }, b: { point: [0, 20, 20] }, show: true })).kept!;
    expect(x.fixed).toBe(true);
    const lines = await b.call("niulang.measure", { item, a: { measure: x.id }, b: { measure: diag.id }, show: true });
    expect(lines.kind).toBe("angle");
    expect(lines.value).toBeCloseTo(45, 3);
    const face = await b.call("niulang.measure", { item, a: { measure: up.id }, b: { ref: top.id } });
    expect(face.kind).toBe("angle");
    expect(face.value).toBeCloseTo(45, 3);
    expect(lines.kept!.measures).toEqual([x.id, diag.id]);
    await b.call("niulang.measurements.clear", { item, id: diag.id });
    const dep = (await b.call("niulang.measurements.get", { item })).find((k) => k.id === lines.kept!.id)!;
    expect(dep.state).toBe("lost");
    expect(dep.why).toContain("removed");
    expect(dep.value).toBeCloseTo(45, 3);
    b.close();
  }, 120_000);

  it("a measurement from a kept one, while another item's measurements are asked for at once, finds its source (batch 41 rn)", async () => {
    // `measure` read the kept measurements it uses from the folder last measured by any call; a measurements.get of
    // another item between its two targets sent it to that item's folder ("the measurement … was removed").
    const b = await join_(url, ben);
    const other = "kept-other";
    const { id: _i, kind: _k, schemaVersion: _v, ...square } = rectangleSketch({ id: "s", width: 10, height: 10, plane: xy });
    await b.call("niulang.feature.add", { item: other, itemTitle: "Other cube", feature: { feature: "pad", title: "Cube", sketch: square, length: 10 } });
    const x = (await b.call("niulang.measure", { item, a: { point: [0, 0, 0] }, b: { point: [0, 0, 20] }, show: true })).kept!;
    for (let i = 0; i < 6; i++) {
      const [m] = await Promise.all([
        // A face first (it waits for the STEP's faces), then the kept line: the other item's call runs in between.
        b.call("niulang.measure", { item, a: { ref: ref(/cube.*(end|top)/i).id }, b: { measure: x.id } }),
        b.call("niulang.measurements.get", { item: other }),
        b.call("niulang.measurements.get", { item: other }),
      ]);
      expect(m.kind).toBeDefined();
    }
    await b.call("niulang.measurements.clear", { item });
    b.close();
  }, 120_000);
});
