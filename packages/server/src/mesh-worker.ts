/** The triangle files' thread (Niulang 0242, mesh-thread.ts): reads one, finds its faces, or writes its mesh file for the views. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parentPort, threadId } from "node:worker_threads";
import { encodeStepMesh } from "@qixi/step";
import { type MeshBody, meshReader, type MeshSource, rawBox, readMeshFile } from "@qixi/step/mesh";
import { inflate, readMeshSource } from "./mesh-source.ts";
import type { MeshJob, MeshReply } from "./mesh-thread.ts";

/** The last reading, one only. */
let last: { key: string; body: MeshBody } | undefined;
function bodyOf(bytes: Uint8Array, hash: string, source: MeshSource): MeshBody {
  const key = `${hash} ${meshReader(source)}`;
  if (last?.key !== key) {
    last = undefined; // before the next one takes its memory
    last = { key, body: shared(readMeshSource(bytes, source)) };
  }
  return last.body;
}

/** Its numbers in memory the threads share, so handing them on costs the server's thread nothing, however many (Niulang 0253). */
function shared(b: MeshBody): MeshBody {
  const f32 = (a: ArrayLike<number>) => { const x = new Float32Array(new SharedArrayBuffer(4 * a.length)); x.set(a); return x; };
  const u32 = (a: ArrayLike<number>) => { const x = new Uint32Array(new SharedArrayBuffer(4 * a.length)); x.set(a); return x; };
  return { ...b, meshes: b.meshes.map((m) => ({ ...m, attributes: { position: { array: f32(m.attributes.position.array) }, normal: { array: f32(m.attributes.normal!.array) } }, index: { array: u32(m.index.array) } })) };
}

function run(m: { id: number } & MeshJob): unknown {
  if (m.kind === "size") return rawBox(readMeshFile(m.bytes, m.source.format, { ...(m.source.unit ? { unit: m.source.unit } : {}), inflate }));
  if (m.kind === "read") return bodyOf(m.bytes, m.hash, m.source);
  const t0 = performance.now(), tmp = `${m.out}.${process.pid}.${threadId}.${m.id}.tmp`;
  try {
    const file = new Uint8Array(readFileSync(m.step));
    // The hash of the bytes read here (as step-mesh-worker.ts): the file may have changed since it was asked for.
    const hash = createHash("sha256").update(file).digest("hex").slice(0, 16);
    const bytes = encodeStepMesh(bodyOf(file, hash, m.source), hash, meshReader(m.source));
    mkdirSync(dirname(m.out), { recursive: true });
    writeFileSync(tmp, bytes);
    renameSync(tmp, m.out);
    return { hash, bytes: bytes.length, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

parentPort!.on("message", (m: { id: number } & MeshJob) => {
  let r: MeshReply;
  try {
    r = { id: m.id, ok: true, result: run(m) };
  } catch (e) {
    r = { id: m.id, ok: false, error: (e as Error).message };
  }
  parentPort!.postMessage(r);
});
