/** The triangle files' thread (Niulang 0242): off the main thread, one file at a time, each with a time limit, and a stopped one doesn't stop the next. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeStepMesh } from "@qixi/step";
import { ball, box, noisy, stlBinary } from "@qixi/step/testing/meshes";
import { afterEach, describe, expect, it } from "vitest";
import { MESH_THREAD, meshSizeInThread, readMeshInThread } from "./mesh-thread.ts";
import { asPerson } from "./turns.ts";
import { currentStepMesh, ensureStepMesh, stepFileHash } from "./step-mesh.ts";

const MS = MESH_THREAD.ms, IDLE = MESH_THREAD.idleMs;
afterEach(() => { MESH_THREAD.ms = MS; MESH_THREAD.idleMs = IDLE; });
const cube = stlBinary(box([0, 0, 0], [10, 20, 30]));

describe("reading a triangle file", () => {
  it("one that takes too long is stopped and refused in words; the file waiting behind it is read; the server goes on meanwhile", async () => {
    const slow = stlBinary(noisy(ball(50, 300, 150), 0.02));
    await meshSizeInThread(cube, { format: "stl", unit: "mm" }); // the thread is up
    let beats = 0;
    const beat = setInterval(() => beats++, 10);
    MESH_THREAD.ms = 200;
    const stopped = readMeshInThread(slow, "slow", { format: "stl", unit: "mm" }).then(() => "read", (e: Error) => e.message);
    MESH_THREAD.ms = 200;
    const behind = readMeshInThread(cube, "cube", { format: "stl", unit: "inch" });
    const size = meshSizeInThread(cube, { format: "stl", unit: "inch" });
    void stopped.then(() => { MESH_THREAD.ms = MS; });
    // The next one's turn starts with the limit there is then; a new thread's start counts, so it gets the usual one.
    setTimeout(() => { MESH_THREAD.ms = MS; }, 50);
    expect(await stopped).toMatch(/longer than 0 s, so it was stopped/);
    expect((await behind).about.bbox[1].map((x) => +x.toFixed(3))).toEqual([254, 508, 762]);
    expect((await size).max).toEqual([254, 508, 762]);
    clearInterval(beat);
    expect(beats).toBeGreaterThan(10);
  }, 60_000);

  it("a body's file gets its mesh for the views beside it, in the unit its record says, made again when that changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mesh-thread-"));
    try {
      const stl = join(dir, "part.stl"), record = (unit: string) => writeFileSync(`${stl}.json`, JSON.stringify({ mesh: { format: "stl", unit } }));
      writeFileSync(stl, cube);
      record("mm");
      const r = await ensureStepMesh(stl, { kbRoot: dir });
      expect(r).toMatchObject({ made: true, file: `${stl}.mesh`, hash: stepFileHash(stl) });
      const top = () => Math.max(...decodeStepMesh(new Uint8Array(readFileSync(r.file))).result.meshes[0]!.attributes.position.array as unknown as number[]);
      expect(top()).toBeCloseTo(30, 5);
      expect((await ensureStepMesh(stl, { kbRoot: dir })).made).toBe(false);
      record("inch");
      expect(currentStepMesh(stl, { kbRoot: dir })).toBeUndefined();
      expect((await ensureStepMesh(stl, { kbRoot: dir })).made).toBe(true);
      expect(top()).toBeCloseTo(762, 3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("many files at once", () => {
  it("only so many wait with their bytes held: the next is refused in words, and those waiting are read", async () => {
    const most = MESH_THREAD.waiting;
    MESH_THREAD.waiting = 2;
    try {
      const all = await Promise.allSettled(Array.from({ length: 5 }, () => meshSizeInThread(cube, { format: "stl", unit: "mm" })));
      // One is being read, two wait.
      expect(all.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
      expect(String((all[4] as PromiseRejectedResult).reason)).toMatch(/Too many mesh files are waiting to be read. Try again in a minute/);
    } finally {
      MESH_THREAD.waiting = most;
    }
  }, 60_000);

  it("another person's file is read before the rest of someone's many, and gets in though theirs fill the queue", async () => {
    const most = MESH_THREAD.waiting, did: string[] = [];
    MESH_THREAD.waiting = 4;
    try {
      const read = (who: string, n: number) => asPerson(who, () => meshSizeInThread(cube, { format: "stl", unit: "mm" })).then(() => { did.push(`${who}${n}`); });
      const ann = Promise.allSettled([1, 2, 3, 4, 5, 6].map((n) => read("Ann", n)));
      const bo = read("Bo", 1);
      await expect(read("Bo", 2)).rejects.toThrow(/Too many mesh files/); // one gets in, not many
      await bo;
      expect((await ann).map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "fulfilled", "fulfilled", "rejected"]);
      expect(did).toEqual(["Ann1", "Bo1", "Ann2", "Ann3", "Ann4", "Ann5"]);
    } finally {
      MESH_THREAD.waiting = most;
    }
  }, 60_000);
});
