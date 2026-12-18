/**
 * The layout window's connectivity, off the main thread (batch 29 f1, D0496): which copper pieces each pad is on, for
 * the ratsnest and "N nets unrouted". The same code the agent's tools run on the server (`padPieces` → `copperPieces`,
 * with the edge index for big fills); the worker keeps its memo between layouts, so after an edit only what the edit
 * touches is tested again.
 */
import { padPiecesOrThrow, type Layout } from "@zhinu/board";

export interface ConnRequest {
  id: number;
  layout: Layout;
}
export interface ConnReply {
  id: number;
  pieces?: [string, string][];
  ms: number;
  error?: string;
}

const post = (r: ConnReply) => (self as unknown as { postMessage(m: unknown): void }).postMessage(r);

self.addEventListener("message", (e: Event) => {
  const { id, layout } = (e as MessageEvent<ConnRequest>).data;
  const t0 = performance.now();
  try {
    post({ id, pieces: [...padPiecesOrThrow(layout)], ms: Math.round(performance.now() - t0) });
  } catch (err) {
    post({ id, ms: Math.round(performance.now() - t0), error: (err as Error).message });
  }
});
