/**
 * The knowledge base's index in a worker thread (Qixi Q0054, batch 41 s2): the worker side. Ink and whiteboards with
 * no cell open (kb-ink.ts) look nodes up by id and list the ink files; opening the knowledge base for that (`openKb`:
 * the file walk and the incremental index) took ~90 ms per call warm and ~3 s cold on Ben's knowledge base, on the
 * server's one thread. Here it runs in its own thread and answers each node's id, kind, path and parent only.
 *
 * It only reads: every write stays on the main thread (kb-ink.ts writeNode). Each request opens the knowledge base
 * again (kb-host keeps its own incremental cache), so an answer always reflects the files as they are.
 */
import { parentPort } from "node:worker_threads";
import { openKb } from "@zhinu/kb-host";

export type SlimNode = { kind: string; path: string; parent?: string };
export type IndexRequest = { id: number; root: string };
export type IndexReply = { id: number; nodes?: Record<string, SlimNode>; error?: string };

if (!parentPort) throw new Error("kb-index-worker.ts runs as a worker thread (kb-index-off-thread.ts starts it)");
const port = parentPort;
port.on("message", (m: IndexRequest) => {
  void (async () => {
    try {
      const kb = await openKb(m.root);
      const nodes: Record<string, SlimNode> = {};
      for (const [id, n] of Object.entries(kb.index.nodes)) nodes[id] = { kind: n.kind, path: n.path, ...(n.parent ? { parent: n.parent } : {}) };
      port.postMessage({ id: m.id, nodes } satisfies IndexReply);
    } catch (e) {
      port.postMessage({ id: m.id, error: (e as Error)?.message ?? String(e) } satisfies IndexReply);
    }
  })();
});
