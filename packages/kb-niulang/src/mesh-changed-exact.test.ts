/**
 * A mesh worked on with the tools of Niulang 0249 (mend, mirror, scale, a plane cut, the overlap, fewer triangles) and then made exact
 * (Niulang 0248): each checked against hand-worked numbers.
 */
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BuildStep, type NiulangSessionMethods, parseSketch, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { stlBinary, type Tri } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type Session = Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>;
/** 60 × 40 × 10 with a 7.98 mm hole at 12, 12. */
const PLATE: BuildStep[] = [
  { id: "p", op: "pad", sketch: rectangleSketch({ id: "s", width: 60, height: 40 }), length: 10 },
  { id: "h", op: "pocket", sketch: parseSketch({ id: "h", title: "h", plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "circle", center: [12, 12], radius: 3.99 }] }), length: 0, type: "through-all" },
];
const PLATE_VOLUME = 60 * 40 * 10 - Math.PI * 3.99 ** 2 * 10;

describe("a changed mesh made exact", () => {
  let dir: string, http: Server, s: Session, plate: Tri[];
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-exact-"));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    s = await connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
    const e = serverEngine(), r = await e.call("build", { steps: PLATE });
    const m = await e.call("tessellate", { shape: r.shape!, linearDeflection: 0.02, angularDeflection: 0.2 });
    const p = (i: number): Vec3 => [m.position[3 * i]!, m.position[3 * i + 1]!, m.position[3 * i + 2]!];
    plate = Array.from({ length: m.index.length / 3 }, (_, i): Tri => [p(m.index[3 * i]!), p(m.index[3 * i + 1]!), p(m.index[3 * i + 2]!)]);
  }, 90_000);
  afterAll(() => {
    s?.close();
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });
  const bring = (name: string, tris: Tri[]) => s.call("niulang.step.import", { file: `${name}.stl`, another: true, data: Buffer.from(stlBinary(tris)).toString("base64"), unit: "mm" });
  const vol = (a: { tree: { result?: { volume?: number | undefined; status?: string; steps?: unknown } | undefined } }) => { expect(a.tree.result?.status, JSON.stringify(a.tree.result?.steps)).toBe("ok"); return a.tree.result!.volume!; };

  const direct = (p: { item: string; body: string }, op: string, params: Record<string, unknown>) => s.call("niulang.feature.add", { item: p.item, body: p.body, feature: { feature: "direct", op, faces: [], params } as never });
  /** Made exact, and what it says: the volume within the facets' own error, the round faces' sizes. */
  const exact = async (body: string, volume: number, flat: number, round: number, radius?: number) => {
    const r = await s.call("niulang.body.exact", { body });
    expect(r, r.text).toMatchObject({ ok: true, faces: { flat, round } });
    expect(Math.abs(vol(r.made!) - volume) / volume).toBeLessThan(2e-5);
    const { faces } = await s.call("niulang.body.faces", { body: r.made!.body.id });
    const radii = faces.filter((f) => f.surface === "cylinder").map((f) => (f as { radius?: number }).radius);
    if (radius && radii.every((x) => x !== undefined)) for (const x of radii) expect(x).toBeCloseTo(radius, 3);
    return r;
  };

  it("mirrored, then made twice as large", async () => {
    const m = await bring("Mirrored", plate);
    vol(await direct(m, "mirror-body", { plane: { origin: [0, 0, 0], normal: [1, 0, 0] } }));
    const r = await exact(m.body, PLATE_VOLUME, 6, 1, 3.99);
    expect(r.made!.body.id).not.toBe(m.body);
    const n = await bring("Doubled", plate);
    vol(await direct(n, "scale-body", { factor: 2 }));
    await exact(n.body, 8 * PLATE_VOLUME, 6, 1, 7.98);
  }, 180_000);

  it("a missing triangle mended: refused while it is open, exact after", async () => {
    const m = await bring("Open", plate.slice(1));
    const no = await s.call("niulang.body.exact", { body: m.body }).then((r) => ({ ok: r.ok, text: r.text }), (e: Error) => ({ ok: false, text: e.message }));
    expect(no.ok).toBe(false);
    expect(no.text).toMatch(/closed|open/);
    const look = await s.call("niulang.mesh.look", { body: m.body });
    expect(look.holes).toHaveLength(1);
    vol(await direct(m, "mend-body", { hole: Math.ceil(look.holes[0]!.size) + 1 }));
    await exact(m.body, PLATE_VOLUME, 6, 1, 3.99);
  }, 180_000);

  it("a pocket cut into it and fewer triangles", async () => {
    const m = await bring("Fewer", plate);
    vol(await s.call("niulang.feature.add", { item: m.item, body: m.body, feature: { feature: "pocket", sketch: rectangleSketch({ id: "q", width: 10, height: 10, plane: { origin: [30, 20, 10], normal: [0, 0, 1], xDir: [1, 0, 0] } } as never), length: 4 } as never }));
    await exact(m.body, PLATE_VOLUME - 400, 11, 1, 3.99);
    // Thinned, the hole's strips are coarser: made within what the mesh allows, or refused, never a wrong one.
    const n = await bring("Thinned", plate);
    vol(await direct(n, "thin-body", { within: 0.05 }));
    const r = await s.call("niulang.body.exact", { body: n.body });
    if (r.ok) { expect(r.faces).toMatchObject({ flat: 6, round: 1 }); expect(Math.abs(vol(r.made!) - PLATE_VOLUME)).toBeLessThan(2 * Math.PI * 3.99 * 10 * 0.05); }
    else expect(r.text.length).toBeGreaterThan(20);
  }, 180_000);
});
