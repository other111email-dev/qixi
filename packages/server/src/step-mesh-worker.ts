/**
 * The mesh maker's thread (batch 41 m1, step-mesh.ts): reads a STEP with occt-import-js (`@qixi/step` `readStep`, the
 * reading the pages did), writes its `NLMESH2` file through a temporary name and a rename (a page or a check never sees
 * half a file). One STEP at a time, in order.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import { parentPort, threadId } from "node:worker_threads";
import { encodeStepMesh, readStep } from "@qixi/step";

parentPort!.on("message", async (m: { id: number; step: string; out: string; hash: string }) => {
  const t0 = performance.now();
  // The thread's id too (batch 41 rn): s2's read worker has its own mesh thread with its own job numbers, so two threads
  // of one process making the same STEP's mesh at once would otherwise write the same temporary file.
  const tmp = `${m.out}.${process.pid}.${threadId}.${m.id}.tmp`;
  try {
    const step = new Uint8Array(readFileSync(m.step));
    // The hash of the bytes read here, not the one asked with (batch 41 rn): a STEP changed between the server's hash
    // and this read gets a mesh that names what it was made from, so it is never served as the other hash's.
    const hash = createHash("sha256").update(step).digest("hex").slice(0, 16);
    const r = await readStep(step);
    const bytes = encodeStepMesh(r, hash);
    mkdirSync(dirname(m.out), { recursive: true });
    writeFileSync(tmp, bytes);
    renameSync(tmp, m.out);
    parentPort!.postMessage({ id: m.id, ok: true, hash, bytes: bytes.length, ms: Math.round(performance.now() - t0) });
  } catch (e) {
    rmSync(tmp, { force: true });
    parentPort!.postMessage({ id: m.id, ok: false, error: (e as Error).message });
  }
});
