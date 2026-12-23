/**
 * The server's meshes (batch 41 m1, Niulang 0238): made once in the mesh thread, beside a STEP in a knowledge base or in
 * the cache by hash, made again when the STEP changes, and the same reading the page made from the STEP; the cache stays
 * under its bound.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decodeStepMesh, readStep, stepFaces, stepParts } from "@qixi/step";
import { writeStep } from "@qixi/step/testing";
import { ensureStepMesh, meshCacheDir, meshCounts, meshIsCurrent, pruneMeshCache, stepFileHash, stepHashOf } from "./step-mesh.ts";

const FIXTURE = join(import.meta.dirname, "../../../fixtures/niulang/ecc83-kb/projects/ecc83-pp/ecc83-enclosure/views/3d/imported/base.step");
const KICAD_MODEL = "/usr/share/kicad/3dmodels/Resistor_THT.3dshapes/R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal.step";

let dir: string, kb: string, cache0: string | undefined;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "step-mesh-"));
  kb = join(dir, "kb");
  mkdirSync(join(kb, "part/views/3d/imported"), { recursive: true });
  cache0 = process.env.ZHINU_CACHE_DIR;
  process.env.ZHINU_CACHE_DIR = join(dir, "cache");
});
afterAll(() => {
  if (cache0 === undefined) delete process.env.ZHINU_CACHE_DIR;
  else process.env.ZHINU_CACHE_DIR = cache0;
  rmSync(dir, { recursive: true, force: true });
});

/** The mesh reads back as the reading occt-import-js gives the STEP (what the page drew before). */
async function sameAsStep(stepFile: string, meshFile: string) {
  const want = await readStep(new Uint8Array(readFileSync(stepFile)));
  const got = decodeStepMesh(new Uint8Array(readFileSync(meshFile))).result;
  expect(stepFaces(got)).toEqual(stepFaces(want));
  expect(got.meshes.map((m) => m.index.array.length)).toEqual(want.meshes.map((m) => m.index.array.length));
  expect(got.meshes.map((m) => m.color ?? null)).toEqual(want.meshes.map((m) => m.color ?? null));
  expect(got.meshes.map((m) => (m.brep_faces ?? []).map((f) => f.color ?? null))).toEqual(want.meshes.map((m) => (m.brep_faces ?? []).map((f) => f.color ?? null)));
  expect(stepParts(got).map((p) => p.name)).toEqual(stepParts(want).map((p) => p.name));
}

describe("ensureStepMesh", () => {
  it("an imported STEP in a knowledge base: its mesh beside it, made once, in the mesh thread", async () => {
    const step = join(kb, "part/views/3d/imported/base.step");
    copyFileSync(FIXTURE, step);
    const before = meshCounts();
    const r = await ensureStepMesh(step, { kbRoot: kb });
    expect(r).toMatchObject({ made: true, file: `${step}.mesh`, hash: stepFileHash(step) });
    expect(meshCounts().threadRunning).toBe(true);
    await sameAsStep(step, r.file);
    // Asked again (and twice at once): already there.
    const [a, b] = await Promise.all([ensureStepMesh(step, { kbRoot: kb }), ensureStepMesh(step, { kbRoot: kb })]);
    expect(a.made || b.made).toBe(false);
    expect(meshCounts().made - before.made).toBe(1);
  }, 120_000);

  it("a changed STEP gets a new mesh (never an old shape), an old one is not current", async () => {
    const step = join(kb, "part/views/3d/imported/box.step");
    writeFileSync(step, writeStep("box", [{ kind: "box", min: [0, 0, 0], max: [10, 10, 10] }]));
    const first = await ensureStepMesh(step, { kbRoot: kb });
    writeFileSync(step, writeStep("box", [{ kind: "box", min: [0, 0, 0], max: [10, 10, 10] }, { kind: "cylinder", center: [5, 5], radius: 2, z: [10, 14] }]));
    const later = new Date(Date.now() + 5000);
    utimesSync(step, later, later);
    expect(meshIsCurrent(first.file, stepFileHash(step))).toBe(false);
    const second = await ensureStepMesh(step, { kbRoot: kb });
    expect(second.made).toBe(true);
    expect(second.hash).not.toBe(first.hash);
    expect(decodeStepMesh(new Uint8Array(readFileSync(second.file))).stepHash).toBe(second.hash);
    await sameAsStep(step, second.file);
  }, 120_000);

  it("a STEP rewritten at once with the same size and its time put back: the new hash, the new mesh (batch 41 rn)", async () => {
    const step = join(kb, "part/views/3d/imported/same.step");
    const a = writeStep("box", [{ kind: "box", min: [0, 0, 0], max: [10, 10, 10] }]);
    const b = writeStep("box", [{ kind: "box", min: [0, 0, 0], max: [10, 10, 20] }]);
    expect(b.length).toBe(a.length);
    writeFileSync(step, a);
    const t = new Date(Math.floor(Date.now() / 1000) * 1000);
    utimesSync(step, t, t);
    const first = await ensureStepMesh(step, { kbRoot: kb });
    writeFileSync(step, b);
    utimesSync(step, t, t); // the same size and time: only the content (and the change time) differ
    expect(stepFileHash(step)).toBe(stepHashOf(new TextEncoder().encode(b)));
    const second = await ensureStepMesh(step, { kbRoot: kb });
    expect(second.made).toBe(true);
    expect(second.hash).not.toBe(first.hash);
    // The mesh names the bytes it was read from.
    expect(decodeStepMesh(new Uint8Array(readFileSync(second.file))).stepHash).toBe(stepHashOf(new Uint8Array(readFileSync(step))));
    await sameAsStep(step, second.file);
  }, 120_000);

  it("a STEP outside the knowledge base (KiCad's 3D models): in the cache by its hash, with its colours", async () => {
    // A board's footprint models; a box stands in where KiCad's models aren't installed.
    const step = existsSync(KICAD_MODEL) ? KICAD_MODEL : join(dir, "model.step");
    if (!existsSync(KICAD_MODEL)) writeFileSync(step, writeStep("r", [{ kind: "cylinder", center: [0, 0], radius: 1.25, z: [0, 6.3] }]));
    const r = await ensureStepMesh(step, { kbRoot: kb });
    expect(r.file).toBe(join(meshCacheDir(), `${r.hash}.mesh`));
    expect(existsSync(`${step}.mesh`)).toBe(false);
    await sameAsStep(step, r.file);
  }, 120_000);

  it("a file that isn't a STEP: an error, no mesh", async () => {
    const step = join(kb, "part/views/3d/imported/not.step");
    writeFileSync(step, "not a step");
    await expect(ensureStepMesh(step, { kbRoot: kb })).rejects.toThrow();
    expect(existsSync(`${step}.mesh`)).toBe(false);
  }, 120_000);
});

describe("the mesh cache (the cache rule)", () => {
  it("stays under its bound, the oldest used first out", () => {
    const c = join(dir, "prune");
    mkdirSync(c, { recursive: true });
    for (let i = 0; i < 10; i++) {
      writeFileSync(join(c, `m${i}.mesh`), new Uint8Array(1000));
      const t = new Date(Date.now() - (10 - i) * 1000);
      utimesSync(join(c, `m${i}.mesh`), t, t);
    }
    const gone = pruneMeshCache(c, 4500);
    expect(gone.sort()).toEqual(["m0.mesh", "m1.mesh", "m2.mesh", "m3.mesh", "m4.mesh", "m5.mesh"]);
    expect(existsSync(join(c, "m9.mesh"))).toBe(true);
    expect(pruneMeshCache(c, 4500)).toEqual([]);
  });
});
