/**
 * Colours on faces, features, bodies and parts (batch 28 e13, Niulang D0227) through the session's commands: the
 * cube pyramid (one body, four pads stacked) coloured red, green, blue, white from the top by the agent's
 * `niulang_colour`; its STEP read back through `@qixi/step`'s `colourRuns` (occt-import-js, which reads OCCT's face
 * styles) and its 3MF per triangle; a pocket's faces in the pocket's colour; a face's own colour over its feature's,
 * kept on both pieces when a later feature splits it; undo.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, parseColour, read3mf } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { colourRuns, readStep } from "@qixi/step";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "anthropic" } as Actor;
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
type V = [number, number, number];
/** A square of side s centred over (20, 20), on the plane z. */
const square = (s: number, z: number, title: string) => {
  const o = (40 - s) / 2;
  return {
    title,
    plane: { origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V },
    elements: [
      { id: "a", type: "line" as const, from: [o, o] as P, to: [o + s, o] as P },
      { id: "b", type: "line" as const, from: [o + s, o] as P, to: [o + s, o + s] as P },
      { id: "c", type: "line" as const, from: [o + s, o + s] as P, to: [o, o + s] as P },
      { id: "d", type: "line" as const, from: [o, o + s] as P, to: [o, o] as P },
    ],
  };
};
const RED = parseColour("red")!, GREEN = parseColour("green")!, BLUE = parseColour("blue")!, WHITE = parseColour("white")!;
/** The colour a triangle of the pyramid should have, by its centroid's height: red, green, blue, white from the top. */
// The top of a cube is its own pad's end face: at z = 90 the ring is the 20 cube's top (green), at 70 the 30's (blue), at 40 the 40's (white).
const expected = (z: number) => (z > 90.001 ? RED : z > 70.001 ? GREEN : z > 40.001 ? BLUE : WHITE);

describe("colours on faces, features, bodies and parts", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    const base = join(homedir(), ".cache", "niulang", "tests");
    mkdirSync(base, { recursive: true });
    dir = mkdtempSync(join(base, "face-colours-"));
    for (const [p, t] of Object.entries(newKbFiles("Face colours test"))) {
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
    rmSync(process.env.ZHINU_CONFIG_DIR!, { recursive: true, force: true });
  });

  it("the cube pyramid: the agent colours it red, green, blue, white from the top; STEP and 3MF carry it per face", async () => {
    const b = await join_(url, ben);
    // One body, four pads stacked (e2's cube pyramid): 40, 30, 20 and 10 mm cubes.
    let z = 0;
    for (const s of [40, 30, 20, 10]) {
      await b.call("niulang.feature.add", { item: "pyramid", itemTitle: "Cube pyramid", feature: { feature: "pad", title: `Cube ${s}`, sketch: square(s, z, `Cube ${s}`), length: s } });
      z += s;
    }
    const body = await b.call("niulang.body.get", { body: "pyramid-body" }).catch(async () => {
      const it = await b.call("niulang.item.get", { item: "pyramid" });
      return b.call("niulang.body.get", { body: it.bodies[0]!.body.id });
    });
    expect(body.features.map((f) => f.feature.title)).toEqual(["Cube 40", "Cube 30", "Cube 20", "Cube 10"]);
    b.close();

    // The agent, as the person said it: "top cube red, then green, blue, white".
    const a = await join_(url, agent);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_colour")!;
    const call = ((m: string, p: Record<string, unknown>) => a.call(`niulang.${m}` as never, p as never)) as never;
    for (const [cube, colour] of [["Cube 10", "red"], ["Cube 20", "green"], ["Cube 30", "blue"], ["Cube 40", "white"]] as const) {
      expect(await tool.run({ feature: cube, colour }, call)).toMatch(new RegExp(`Coloured feature ${cube} #`));
    }
    a.close();

    const v = await join_(url, ben);
    const it = await v.call("niulang.item.get", { item: "pyramid" });
    const c = it.bodies[0]!.colours!;
    expect(new Set(c.refs.map(([, h]) => h))).toEqual(new Set([RED, GREEN, BLUE, WHITE]));

    // 3MF: a colour per triangle.
    const mf = await v.call("niulang.export.mesh", { item: "pyramid", format: "3mf" });
    const r = read3mf(new Uint8Array(readFileSync(join(dir, mf.file))));
    expect(r.triangleColours).toHaveLength(r.triangles.length);
    r.triangles.forEach((t, i) => expect(r.triangleColours[i]?.toLowerCase(), `triangle at z ${(t[0][2] + t[1][2] + t[2][2]) / 3}`).toBe(expected((t[0][2] + t[1][2] + t[2][2]) / 3)));

    // STEP: a style per face, read back by occt-import-js through @qixi/step's colourRuns.
    const st = await v.call("niulang.export.mesh", { item: "pyramid", format: "step" });
    expect(st.text).toMatch(/faces? in their own colours/);
    const read = await readStep(new Uint8Array(readFileSync(join(dir, st.file))));
    // occt-import-js gives OCCT's colours, which are linear RGB (OCCT reads a STEP's COLOUR_RGB as sRGB, Quantity_Color
    // keeps it linear): back to sRGB for the hex compared.
    const srgb = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    const hex = (rgb: readonly number[] | null) => (rgb ? `#${rgb.map((x) => Math.round(srgb(x) * 255).toString(16).padStart(2, "0")).join("")}` : undefined);
    let checked = 0;
    for (const m of read.meshes) {
      const pos = m.attributes.position.array, idx = m.index.array;
      for (const run of colourRuns(m)) {
        for (let k = run.start; k < run.start + run.count; k += 3) {
          const zc = (pos[idx[k]! * 3 + 2]! + pos[idx[k + 1]! * 3 + 2]! + pos[idx[k + 2]! * 3 + 2]!) / 3;
          expect(hex(run.color), `STEP triangle at z ${zc}`).toBe(expected(zc));
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
    v.close();
  }, 300_000);

  it("a pocket's faces take the pocket's colour; a face's own wins and stays on both pieces when a later feature splits it; undo", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "block", itemTitle: "Block", feature: { feature: "pad", title: "Block", sketch: square(40, 0, "Block"), length: 10 } });
    await b.call("niulang.colour.set", { body: (await b.call("niulang.item.get", { item: "block" })).bodies[0]!.body.id, colour: "grey" });
    // The top face its own colour (red), then a slot pocketed right across it (blue): the top splits in two.
    const top = (await b.call("niulang.item.get", { item: "block" })).bodies[0]!.refs.find((x) => /-end$/.test(x.id))!;
    const set = await b.call("niulang.colour.set", { ref: top.id, colour: "red" });
    expect(set.target).toMatchObject({ kind: "face", id: top.id });
    const slot = { title: "Slot", plane: { origin: [0, 0, 10] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V }, elements: [
      { id: "a", type: "line" as const, from: [-1, 18] as P, to: [41, 18] as P }, { id: "b", type: "line" as const, from: [41, 18] as P, to: [41, 22] as P },
      { id: "c", type: "line" as const, from: [41, 22] as P, to: [-1, 22] as P }, { id: "d", type: "line" as const, from: [-1, 22] as P, to: [-1, 18] as P }] };
    const pk = await b.call("niulang.feature.add", { item: "block", feature: { feature: "pocket", title: "Slot", sketch: slot, length: 3 } });
    const pocket = pk.features.at(-1)!.feature;
    expect(pk.features.at(-1)!.status.status).toBe("ok");
    await b.call("niulang.colour.set", { feature: pocket.id, colour: "blue" });
    const mf = await b.call("niulang.export.mesh", { item: "block", format: "3mf" });
    const r = read3mf(new Uint8Array(readFileSync(join(dir, mf.file))));
    const at = (i: number) => r.triangles[i]!.map((p) => p).reduce((s, p) => [s[0] + p[0] / 3, s[1] + p[1] / 3, s[2] + p[2] / 3], [0, 0, 0]);
    let top1 = 0, top2 = 0, floor = 0, walls = 0, sides = 0;
    r.triangles.forEach((_t, i) => {
      const [, y, zz] = at(i), col = r.triangleColours[i]?.toLowerCase();
      if (Math.abs(zz - 10) < 1e-3) { expect(col).toBe(RED); if (y < 18) top1++; else top2++; } // both pieces of the split top
      else if (Math.abs(zz - 7) < 1e-3 && y > 18 && y < 22) { expect(col).toBe(BLUE); floor++; } // the pocket's floor
      else if (zz > 7 && zz < 10 && y > 17.9 && y < 22.1) { expect(col).toBe(BLUE); walls++; } // its walls
      else { expect(col).toBe(parseColour("grey")); sides++; } // the rest: the body's colour
    });
    expect([top1 > 0, top2 > 0, floor > 0, walls > 0, sides > 0]).toEqual([true, true, true, true, true]);
    // Undo takes the pocket's colour back off (the body's grey shows again on its faces).
    await b.call("niulang.undo", {});
    const after = (await b.call("niulang.item.get", { item: "block" })).bodies[0]!.colours!;
    expect(after.refs.some(([, h, from]) => from === "feature" && h === BLUE)).toBe(false);
    expect(after.refs.find(([ref]) => ref === top.id)?.[1]).toBe(RED);
    b.close();
  }, 300_000);

  it("refuses words that aren't colours, and asks for exactly one target", async () => {
    const b = await join_(url, ben);
    await expect(b.call("niulang.colour.set", { item: "block", colour: "chartreuse-ish" })).rejects.toThrow(/isn't a colour/);
    await expect(b.call("niulang.colour.set", { item: "block", feature: "Slot", colour: "red" })).rejects.toThrow(/exactly one/);
    const part = await b.call("niulang.colour.set", { item: "block", colour: "#1E90FF" });
    expect(part.bodies[0]!.colours.part).toBe("#1e90ff");
    b.close();
  }, 120_000);
});
