/**
 * Connectivity for the layout window, worked out in the background (batch 29 f1, D0496; Ben: "built once, updated
 * incrementally"). The window draws the board at once; the pads' copper pieces arrive from a web worker
 * (connectivity-worker.ts), and until then the status line says "ratsnest: computing…".
 *
 * One worker for the page, one job at a time. Every layout some window still waits for stays in the queue (several
 * layout windows, batch 29 review); one nobody waits for any more (an edit burst's older revisions) is dropped, and the
 * newest waiting one goes next. Results are kept per layout object and handed to `@zhinu/board` (`setPadPieces`), so
 * `ratsnest(db)` uses them without computing on the main thread. A layout the worker can't read is not cached as
 * "no copper": it is warned about and the status line says "ratsnest: unavailable".
 * Without workers (an old browser, a test) the same code runs on the main thread after the first paint.
 */
import { type Layout, padPiecesIfKnown, padPiecesOrThrow, setPadPieces, topCell } from "@zhinu/board";
import { useEffect, useRef, useState } from "react";
import type { ConnReply, ConnRequest } from "./connectivity-worker.ts";

let worker: Worker | null | undefined;
let nextId = 1;
let running: { id: number; db: Layout } | undefined;
/** Layouts waiting for the worker, oldest first. */
const pending: Layout[] = [];
const waiting = new WeakMap<Layout, Set<() => void>>();
const failed = new WeakMap<Layout, string>();
/** How long the last one took (ms) and how many pads it placed. */
export const lastConnectivity = { ms: 0, items: 0 };

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === "undefined" ? null : new Worker(new URL("./connectivity-worker.ts", import.meta.url), { type: "module", name: "zhinu-connectivity" });
    worker?.addEventListener("message", (e: MessageEvent<ConnReply>) => done(e.data));
    worker?.addEventListener("error", () => {
      // A worker that can't start (a blocked script): the main thread from now on; the job in hand goes again.
      worker?.terminate();
      worker = null;
      const r = running;
      running = undefined;
      if (r) pending.push(r.db);
      pump();
    });
  } catch {
    worker = null;
  }
  return worker;
}

function done(r: ConnReply) {
  const job = running;
  if (!job || job.id !== r.id) return;
  running = undefined;
  if (r.error !== undefined || !r.pieces) {
    console.warn(`Layout connectivity failed (the ratsnest is unavailable for this revision): ${r.error ?? "no answer"}`);
    failed.set(job.db, r.error ?? "no answer");
  } else {
    setPadPieces(job.db, new Map(r.pieces));
    lastConnectivity.ms = r.ms;
    lastConnectivity.items = r.pieces.length;
  }
  for (const f of waiting.get(job.db) ?? []) f();
  waiting.delete(job.db);
  pump();
}

const settled = (db: Layout) => !!padPiecesIfKnown(db) || failed.has(db);

/** Start the next job: the newest layout someone still waits for. */
function pump() {
  if (running) return;
  for (let i = pending.length - 1; i >= 0; i--) if (settled(pending[i]!) || !waiting.get(pending[i]!)?.size) pending.splice(i, 1);
  const db = pending.pop();
  if (!db) return;
  const id = nextId++;
  running = { id, db };
  const w = getWorker();
  if (w) {
    const msg: ConnRequest = { id, layout: db };
    try {
      w.postMessage(msg);
      return;
    } catch {
      // Not cloneable (should not happen: a layout is plain data): this one on the main thread, below.
    }
  }
  // No worker: after this frame paints, on the main thread.
  setTimeout(() => {
    const t0 = performance.now();
    try {
      done({ id, pieces: [...padPiecesOrThrow(db)], ms: Math.round(performance.now() - t0) });
    } catch (e) {
      done({ id, ms: Math.round(performance.now() - t0), error: (e as Error).message });
    }
  }, 0);
}

/** Wait for a layout's connectivity (`f` is called once it is known or has failed); returns the unsubscribe. */
export function watchConnectivity(db: Layout, f: () => void): () => void {
  if (settled(db)) {
    f();
    return () => undefined;
  }
  (waiting.get(db) ?? waiting.set(db, new Set()).get(db)!).add(f);
  if (running?.db !== db && !pending.includes(db)) pending.push(db);
  pump();
  return () => void waiting.get(db)?.delete(f);
}

/** Why a layout's connectivity failed, if it did. */
export const connectivityError = (db: Layout): string | undefined => failed.get(db);

/**
 * Pieces to draw with until the new ones come (batch 29 review): the last known layout's, for the parts that didn't
 * move (a moved part's pads are left out, so its lines don't claim its old copper). Only for drawing; the status line
 * still says "computing…".
 */
export function provisionalPieces(prev: { db: Layout; pieces: ReadonlyMap<string, string> } | undefined, db: Layout): ReadonlyMap<string, string> | undefined {
  if (!prev || prev.db === db) return prev?.pieces;
  const was = new Map(topCell(prev.db).instances.map((i) => [i.name, i]));
  const changed = new Set<string>();
  for (const i of topCell(db).instances) {
    const w = was.get(i.name);
    if (!w || w.at.x !== i.at.x || w.at.y !== i.at.y || (w.rotation ?? 0) !== (i.rotation ?? 0) || !!w.mirror !== !!i.mirror || w.cell !== i.cell || w.pcb?.side !== i.pcb?.side) changed.add(i.name);
  }
  const out = new Map<string, string>();
  // A pad inside a cell's layout ("A1/R1.1", D0541) moves with its block.
  for (const [k, v] of prev.pieces) if (!changed.has(k.slice(0, k.lastIndexOf("."))) && !(k.includes("/") && changed.has(k.slice(0, k.indexOf("/"))))) out.set(k, v);
  return out;
}

export interface Connectivity {
  /** The pads' copper pieces of this layout, once known. */
  pieces?: ReadonlyMap<string, string>;
  /** Until then, the previous layout's for the parts that didn't move (drawing only). */
  provisional?: ReadonlyMap<string, string>;
  /** The worker couldn't read this layout. */
  error?: string;
}

/** The connectivity of the window's layout; asks the worker the first time. */
export function useConnectivity(db: Layout | null | undefined): Connectivity {
  const [, bump] = useState(0);
  const last = useRef<{ db: Layout; pieces: ReadonlyMap<string, string> }>(undefined);
  const prov = useRef<{ db: Layout; from: typeof last.current; pieces: ReadonlyMap<string, string> | undefined }>(undefined);
  useEffect(() => (db ? watchConnectivity(db, () => bump((n) => n + 1)) : undefined), [db]);
  if (!db) return {};
  const pieces = padPiecesIfKnown(db);
  if (pieces) {
    last.current = { db, pieces };
    return { pieces };
  }
  const error = failed.get(db);
  // Made once per (previous, this) pair, so the drag's line cache keeps it.
  if (prov.current?.db !== db || prov.current.from !== last.current) prov.current = { db, from: last.current, pieces: provisionalPieces(last.current, db) };
  const provisional = prov.current.pieces;
  return { ...(provisional ? { provisional } : {}), ...(error !== undefined ? { error } : {}) };
}
