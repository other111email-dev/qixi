/**
 * The STEP reader off the main thread (batch 34 e1, Niulang D0232): the worker reads the same meshes and faces as the
 * main thread did, a file it can't read says so, the same file asked twice at once is read once, and the main thread
 * keeps turning while it reads.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStep, readStep, stepReads } from "./step.ts";

const REPO = join(import.meta.dirname, "../../..");
const CUBES = join(REPO, "fixtures/niulang/cube-pyramid-line/cube-pyramid-body.step");

describe("readStep in its worker (Niulang D0232)", () => {
  it("reads what the main thread reads, keeps the main thread free, and shares one read between two askers", async () => {
    const bytes = new Uint8Array(readFileSync(CUBES));
    const was = stepReads();
    let ticks = 0;
    const tick = setInterval(() => ticks++, 5);
    const [a, b] = await Promise.all([readStep(bytes), readStep(CUBES)]);
    clearInterval(tick);
    expect(a).toBe(b);
    // The worker did the read, this thread didn't (batch 35 r1, E #3: ticks alone don't prove it, a fallback read here
    // also lets a few ticks through while occt loads).
    expect(stepReads().worker).toBe(was.worker + 1);
    expect(stepReads().here).toBe(was.here);
    // The main thread turned while the worker read (in-thread it is one blocking call: no ticks).
    expect(ticks).toBeGreaterThan(0);
    const here = await parseStep(bytes);
    expect(a.faces).toEqual(here.faces);
    expect(a.meshes.length).toBe(here.meshes.length);
    expect(Array.from(a.meshes[0]!.index.array)).toEqual(Array.from(here.meshes[0]!.index.array));
    // The caller's bytes are untouched (the worker gets a copy).
    expect(bytes.byteLength).toBeGreaterThan(0);
  }, 120_000);

  it("a file the reader can't read says so", async () => {
    await expect(readStep(new TextEncoder().encode("ISO-10303-21;\nnot a step\n"))).rejects.toThrow(/could not read this STEP file/);
  }, 120_000);

  it("its thread loads the reader and the face fit only, not Niulang's or the server's index (batch 45 K: 4.3 s of the first Keep)", () => {
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      // What stays after the types are stripped: imports and re-exports that aren't `type`.
      for (const m of readFileSync(file, "utf8").matchAll(/^(?:import|export) (?!type\b)[^;]*?from "([^"]+)"/gm)) {
        const from = m[1]!;
        if (from.startsWith(".")) visit(join(dirname(file), from));
        else if (from === "@niulang/core/faces") visit(join(REPO, "packages/niulang-core/src/faces.ts"));
        else if (!from.startsWith("node:")) seen.add(from);
      }
    };
    visit(join(import.meta.dirname, "step-worker.ts"));
    expect([...seen].map((f) => f.replace(`${REPO}/packages/`, "")).sort()).toEqual([
      "kb-niulang/src/step-parse.ts", "kb-niulang/src/step-worker.ts", "niulang-core/src/faces.ts", "niulang-core/src/geom.ts",
    ]);
  });
});
