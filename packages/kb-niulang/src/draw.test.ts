/**
 * Draw to model through the session (Niulang D0043–D0046; one command API, Zhinü D0004): Ben draws on a
 * plate made in Niulang (strokes rendered through a camera by the test set's stroke maker, as he'd draw
 * them): a rectangle + an arrow out → a boss; a circle + an arrow into the plate → a hole through. The
 * engine builds both (volumes checked by hand). An agent's keep is a proposal; draw.check refuses a
 * candidate that goes the wrong way. On the ECC83 enclosure (an imported STEP): the lid's top face is read;
 * keeping waits for its feature tree (item 15) unless that has merged.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOX_CASES, caseCamera, type DrawCase, type DrawParams, facePlane, NOISE, type NiulangSessionMethods, rectangleSketch, renderCase, scoreAnswer, VIEW_SIZE } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildFixture } from "./fixture.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { readStep } from "./step.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const { id: _id, ...plate } = rectangleSketch({ id: "x", width: 80, height: 50, at: [-40, -25] });

/** The top face (normal +z, highest) of a body's STEP, and a drawing of `c` on it. */
async function drawOn(dir: string, step: string, item: string, c: DrawCase, seed = 1, noise = NOISE.clean): Promise<DrawParams> {
  const st = await readStep(join(dir, step));
  const top = st.faces.filter((f) => f.surface === "plane" && (f.normal?.[2] ?? 0) > 0.99).sort((a, b) => b.area - a.area)[0]!;
  const plane = facePlane(top.centroid, top.normal!);
  const camera = caseCamera(c, top.centroid);
  return { item, strokes: renderCase(c, plane, camera, noise, seed), camera, size: VIEW_SIZE };
}

describe("draw to model in the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-draw-"));
    for (const [p, t] of Object.entries(newKbFiles("Draw test"))) {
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

  it("Ben draws a rectangle + an arrow out → a boss, then a circle + an arrow in → a hole through", async () => {
    const b = await join_(url, ben);
    const p0 = await b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", title: "Plate", sketch: plate, length: 8 } });
    expect(p0.features[0]!.status.volume).toBeCloseTo(80 * 50 * 8, 0);

    const boss = await drawOn(dir, p0.step, "plate", BOX_CASES[0]!);
    const read = await b.call("niulang.draw.read", boss);
    expect(read.readings[0]).toMatchObject({ op: "pad", feature: { feature: "pad", length: 6 } });
    expect(read.text).toMatch(/Reading 1: Pad 20 × 10 mm rectangle 6 mm out of/);
    const kept = await b.call("niulang.draw.keep", boss);
    expect(kept.pending).toEqual([]); // Ben's own: kept, not a proposal
    const f2 = kept.features[1]!;
    expect(f2.feature).toMatchObject({ feature: "pad", title: "Boss", length: 6 });
    expect(f2.status.status).toBe("ok");
    expect(f2.status.delta).toBeCloseTo(20 * 10 * 6, 0);
    // The sketch keeps what was inferred, as constraints from snapping (sketch v2, D0037).
    expect(f2.sketch?.constraints.some((c) => c.source === "snap" && c.name === "Width" && c.value === 20)).toBe(true);

    const hole = await drawOn(dir, kept.step, "plate", BOX_CASES[1]!);
    const h = await b.call("niulang.draw.keep", hole);
    const f3 = h.features[2]!;
    expect(f3.feature).toMatchObject({ feature: "pocket", type: "through-all", title: "Hole" });
    expect(f3.status.delta).toBeCloseTo(-Math.PI * 16 * 8, 0);
  }, 120_000);

  it("Tab's other reading and a number Ben types: a blind pocket 3 mm instead of through", async () => {
    const b = await join_(url, ben);
    const body = await b.call("niulang.body.get", { item: "plate" });
    const c: DrawCase = { ...BOX_CASES[1]!, shapes: [{ kind: "circle", center: [25, -12], d: 6 }] };
    const d = await drawOn(dir, body.step, "plate", c);
    const r = await b.call("niulang.draw.read", d);
    expect(r.readings.map((x) => x.op)).toEqual(["pocket", "pocket"]);
    const k = await b.call("niulang.draw.keep", { ...d, reading: 2, set: { length: 3 } });
    expect(k.features.at(-1)!.feature).toMatchObject({ feature: "pocket", type: "length", length: 3 });
    expect(k.features.at(-1)!.status.delta).toBeCloseTo(-Math.PI * 9 * 3, 0);
  }, 120_000);

  it("an agent's keep is a proposal with its inferred numbers; draw.check refuses the wrong way", async () => {
    const a = await join_(url, agent);
    const body = await a.call("niulang.body.get", { item: "plate" });
    const c: DrawCase = { ...BOX_CASES[2]!, shapes: [{ kind: "circle", center: [-28, 15], d: 8 }] };
    const d = { ...(await drawOn(dir, body.step, "plate", c)), words: "a round boss for the knob" };
    const r = await a.call("niulang.draw.read", d);
    const good = r.readings[0]!.feature;
    const wrong = { ...(good as object), feature: "pocket", type: "through-all" } as typeof good;
    const chk = await a.call("niulang.draw.check", { ...d, candidates: [wrong, good] });
    expect(chk.results[0]).toMatchObject({ candidate: 2, ok: true });
    expect(chk.results[1]).toMatchObject({ candidate: 1, ok: false });
    const k = await a.call("niulang.draw.keep", { ...d, reason: 'Ben said "a round boss for the knob"' });
    expect(k.pending).toHaveLength(1);
    const f = k.features.find((x) => x.feature.id === k.pending[0])!.feature;
    expect(f.proposal).toMatchObject({ action: "add", by: "qwen3-coder-30b", reason: 'Ben said "a round boss for the knob"' });
    expect(f.proposal!.inferred).toContain("length");
  }, 120_000);

  it("the scored test set on a Niulang-made plate's STEP (no model): the same readings as on the box", async () => {
    const b = await join_(url, ben);
    // A fresh plate (no boss or holes), so every box case on the top face applies.
    const p = await b.call("niulang.feature.add", { item: "plate2", itemTitle: "Plate 2", feature: { feature: "pad", sketch: plate, length: 8 } });
    const cases = BOX_CASES.filter((c) => c.face === 0 && c.box!.max[2] === 8);
    let top3 = 0;
    for (const c of cases) {
      const r = await b.call("niulang.draw.read", await drawOn(dir, p.step, "plate2", c, 3, NOISE.rough));
      if (scoreAnswer(r as never, c.expect) >= 1) top3++;
    }
    expect(top3).toBeGreaterThanOrEqual(cases.length - 1);
  }, 120_000);

  it("the ECC83 enclosure (an imported STEP): the lid's top face is read; keeping needs its feature tree", async () => {
    const fx = mkdtempSync(join(tmpdir(), "niulang-draw-fx-"));
    try {
      await buildFixture(fx, { kicadCli: false });
      const http2 = await serve(0, {}, { workspace: fx, addons: [niulangAddon()] });
      try {
        const b = await join_(`ws://127.0.0.1:${(http2.address() as AddressInfo).port}/rpc`, ben);
        const v = await b.call("niulang.item.get", { item: "ecc83-enclosure" });
        const lid = v.bodies.find((x) => /lid/i.test(x.body.id))!;
        const d = await drawOn(fx, lid.step, "ecc83-enclosure", { ...BOX_CASES[0]!, view: { from: [0.5, -1, 1.1], distance: 260 } });
        const r = await b.call("niulang.draw.read", d);
        expect(r.face?.body).toBe(lid.body.id);
        expect(r.readings[0]).toMatchObject({ op: "pad", feature: { feature: "pad", length: 6 } });
        try {
          const k = await b.call("niulang.draw.keep", d);
          // With direct editing merged (item 15) the imported lid starts a tree and the boss fuses onto it.
          expect(k.features.at(-1)!.feature).toMatchObject({ feature: "pad" });
        } catch (e) {
          expect((e as Error).message).toMatch(/imported STEP with no feature tree yet|item 15/);
        }
      } finally { http2.close(); }
    } finally { rmSync(fx, { recursive: true, force: true }); }
  }, 120_000);
});
