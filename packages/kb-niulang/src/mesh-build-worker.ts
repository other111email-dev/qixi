/**
 * The thread a mesh body is built in (Niulang 0253; the work is mesh-build.ts): what each feature's shape is, where its flat
 * sides lie on the body's, the OBJ, and which of the new faces the named ones are. mesh-build-thread.ts starts it and answers
 * what it asks for.
 */
import { parentPort } from "node:worker_threads";
import type { Engine } from "@niulang/core";
import { buildMeshBody, type MeshHost } from "./mesh-build.ts";
import type { FromBuild, ToBuild } from "./mesh-build-thread.ts";
import { hashBytes } from "./step.ts";

const port = parentPort!;
let seq = 0;
const asked = new Map<number, { ok(v: unknown): void; fail(e: Error): void }>();
const ask = <T>(m: Extract<FromBuild, { t: "ask" }>["ask"], transfer: ArrayBuffer[] = []): Promise<T> =>
  new Promise((ok, fail) => {
    const id = ++seq;
    asked.set(id, { ok: ok as (v: unknown) => void, fail });
    port.postMessage({ t: "ask", id, ask: m } satisfies FromBuild, transfer);
  });

const engine = {
  call: (method: string, params: unknown, opts: { by?: string; label?: string } = {}) => ask({ what: "engine", method, params, opts: { ...(opts.by ? { by: opts.by } : {}), ...(opts.label ? { label: opts.label } : {}) } }),
  close() { /* the server's engine: not this thread's to stop */ },
} as unknown as Engine;
const host: MeshHost = {
  engine,
  readMesh: (bytes, source) => { const own = bytes.slice(); return ask({ what: "read", bytes: own, source, hash: hashBytes(own) }, [own.buffer]); }, // a copy, then handed over: the server's thread copies nothing
  edit: (base, ops) => ask({ what: "edit", base, ops }),
};

port.on("message", (m: ToBuild) => {
  if (m.t === "answer") {
    const a = asked.get(m.id);
    asked.delete(m.id);
    if (m.error !== undefined) a?.fail(new Error(m.error));
    else a?.ok(m.result);
    return;
  }
  const { others, ...input } = m.input;
  void buildMeshBody({
    ...input,
    other: (id) => { const b = others[id]; if (!b) throw new Error(`body "${id}" isn't in the knowledge base`); return b; },
    onProgress: (p) => port.postMessage({ t: "progress", p } satisfies FromBuild),
  }, host).then(
    (result) => {
      const obj = result.obj.slice();
      port.postMessage({ t: "done", result: { ...result, obj } } satisfies FromBuild, [obj.buffer]);
    },
    (e: Error) => port.postMessage({ t: "failed", error: e.message } satisfies FromBuild),
  );
});
