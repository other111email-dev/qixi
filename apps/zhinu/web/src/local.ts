/**
 * Editing with no Qixi server (D0051): the phone app offline, or any browser
 * without the session. The same engine runs in the page (core is portable,
 * D0019) behind the same calls the page makes to a live session, so the
 * editor works unchanged. Designs are kept on this device (IndexedDB) and
 * exported to KiCad as a .zip download.
 */
import { type Actor, batchTransactions, boardSketches, DEFAULT_ROLE, describe, describePlacement, placementProposal, undoNote, Engine, type Events, type FileMap, type HistoryBatch, loadProject, type Methods, type Project, saveProject, type SessionClient } from "@zhinu/core";
import { exportKicadSchematic, layoutRuleFiles, starterBoardFromSketch, writeStarterPcb } from "@zhinu/kicad-io";
import { zip } from "./zip.ts";

// ---------- Designs on this device (IndexedDB) ----------

const DB = "zhinu", STORE = "designs", LIBS = "libraries";
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // v2 adds symbol libraries loaded from the device.
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      for (const s of [STORE, LIBS]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB unavailable"));
  });
}
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const r = f(d.transaction(store, mode).objectStore(store));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("IndexedDB error"));
  });
}

/** A design kept on this device: Zhinü's own files (storage.ts) plus the KiCad text it came from. */
interface Stored {
  files: FileMap;
  sources: Record<string, string>;
  saved: string;
}
export const LOCAL_PREFIX = "device:";
export async function localDesigns(): Promise<{ id: string; label: string }[]> {
  try {
    const keys = (await tx("readonly", (s) => s.getAllKeys())) as string[];
    return keys.sort().map((k) => ({ id: `${LOCAL_PREFIX}${k}`, label: `📱 ${k}` }));
  } catch {
    return [];
  }
}
export const loadLocal = (name: string) => tx<Stored | undefined>("readonly", (s) => s.get(name) as IDBRequest<Stored | undefined>);
const saveLocal = (name: string, v: Stored) => tx("readwrite", (s) => s.put(v, name));

/** KiCad symbol libraries (.kicad_sym) loaded from this device, by library name (D0055). */
export const saveDeviceLibrary = (name: string, text: string) => tx("readwrite", (s) => s.put(text, name), LIBS);
export async function deviceLibraries(): Promise<{ name: string; text: string }[]> {
  try {
    const names = (await tx("readonly", (s) => s.getAllKeys(), LIBS)) as string[];
    return Promise.all(names.map(async (name) => ({ name, text: (await tx("readonly", (s) => s.get(name) as IDBRequest<string>, LIBS)) ?? "" })));
  } catch {
    return [];
  }
}

// ---------- The session in the page ----------

type Listener = (data: never) => void;

/** Download a file the page made. */
export function download(name: string, data: Blob): void {
  const url = URL.createObjectURL(data);
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * A SessionClient that runs the engine here. It answers what the editor
 * needs (dispatch, undo, redo, state, history, sources); anything that needs
 * the server (agents, files on disk, voice) reports that it isn't available.
 */
export function localSession(name: string, project: Project, sources: Map<string, string>, actor: Actor, history: HistoryBatch[] = [], fresh = true): SessionClient {
  let n = 0;
  const host = { now: () => new Date().toISOString(), newId: () => crypto.randomUUID?.() ?? `${Date.now()}-${++n}` };
  const engine = fresh ? Engine.fromImport(project, actor, host, `device:${name}`) : new Engine(project, host);
  const designId = `${LOCAL_PREFIX}${name}`;
  const listeners = new Map<string, Set<Listener>>();
  const emit = <E extends keyof Events>(event: E, data: Events[E]) => listeners.get(event)?.forEach((fn) => (fn as (d: Events[E]) => void)(data));
  let saved = history;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!engine.unsaved.length) return;
      saved = [...saved, ...batchTransactions(engine.unsaved, engine.state, saved.length + 1)];
      void saveLocal(name, { files: saveProject(engine.state, saved), sources: Object.fromEntries(sources), saved: new Date().toISOString() }).then(() => engine.markSaved());
    }, 500);
  };
  engine.subscribe((t, state) => {
    emit("txn", { seq: t.seq, actor: t.actor, kind: t.kind, patches: t.patches, summary: describe(t, state, engine.log) });
    save();
  });
  if (fresh) save();

  const handlers: Partial<{ [M in keyof Methods]: (p: Methods[M]["params"]) => Methods[M]["result"] | Promise<Methods[M]["result"]> }> = {
    "cells.list": () => [],
    "state.get": () => ({ designId, project: engine.state, seq: engine.log.at(-1)?.seq ?? 0 }),
    "query.history": () => [...saved, ...batchTransactions(engine.unsaved, engine.state, saved.length + 1)],
    "query.undoable": () => engine.undoable(actor),
    "source.get": ({ file }) => {
      const text = sources.get(file);
      if (text === undefined) throw new Error(`No KiCad source for ${file}`);
      return { text };
    },
    dispatch: ({ commands }) => {
      const r = engine.dispatch(actor, commands);
      return { created: r.created, seq: r.txn.seq };
    },
    // One person here, so nothing of anyone else's can sit on it; the note still says what it undid (D0362).
    undo: ({ anyway }) => {
      const r = engine.undo(actor, { anyway: anyway === true });
      return r ? { seq: r.txn.seq, note: undoNote("undo", r.undone, actor), undone: r.undone.map((u) => ({ seq: u.seq, who: "you", changes: u.changes })) } : null;
    },
    redo: ({ anyway }) => {
      const r = engine.redo(actor, { anyway: anyway === true });
      return r ? { seq: r.txn.seq, note: undoNote("redo", r.undone, actor), undone: r.undone.map((u) => ({ seq: u.seq, who: "you", changes: u.changes })) } : null;
    },
    "cell.export": () => {
      const files = exportKicadSchematic(engine.state);
      const base = engine.state.rootFile.replace(/\.kicad_sch$/, "");
      // Layout rules from the design's knowledge (D0093): net classes in the .kicad_pro, custom rules in the .kicad_dru.
      const rules = layoutRuleFiles(engine.state);
      const all: Record<string, string> = { [rules.files.pro]: rules.pro, ...(rules.dru !== undefined ? { [rules.files.dru]: rules.dru } : {}), ...files };
      // A starter board from the board sketch (D0085); connectors as outlines Update PCB from Schematic replaces (no footprint library here).
      const sketch = boardSketches(engine.state)[0], starter = sketch && starterBoardFromSketch(engine.state, sketch);
      if (starter) all[`${base}.kicad_pcb`] = writeStarterPcb(starter.board).text;
      download(`${base} (KiCad).zip`, zip(all));
      return { dir: "your downloads", files: [`${base} (KiCad).zip`, ...Object.keys(all)] };
    },
    // Placement from the board sketch (D0094), here without KiCad's library: sizes from footprint names.
    "layout.placement.plan": ({ sketch, shapes }) => {
      const { sketch: k, plan, command } = placementProposal(engine.state, sketch, undefined, shapes);
      engine.dispatch(actor, command, { why: `placement from board sketch "${k.name}"` });
      return { sketch: k.id, placed: plan.parts.length, unplaced: plan.unplaced.length, text: describePlacement(plan) };
    },
    "presence.list": () => [],
    // Settings are the browser's own here (context.tsx has written them by now): saved, nothing to say (batch 47 item 7).
    "prefs.set": () => ({}),
  };

  let closedResolve!: () => void;
  const closed = new Promise<void>((r) => (closedResolve = r));
  return {
    hello: { connection: "local", designId, role: actor.role ?? DEFAULT_ROLE },
    closed,
    close: () => closedResolve(),
    on: (event, fn) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn as Listener);
      listeners.set(event, set);
      return () => set.delete(fn as Listener);
    },
    call: async (method, params) => {
      const h = handlers[method] as ((p: unknown) => unknown) | undefined;
      if (!h) throw new Error(`Not available without the Qixi server (${method}).`);
      return h(params) as never;
    },
  };
}

/** Reopen a design kept on this device. */
export async function openStored(name: string, actor: Actor): Promise<{ client: SessionClient; project: Project; sources: Map<string, string> } | undefined> {
  const st = await loadLocal(name);
  if (!st) return undefined;
  const { project, history } = loadProject(st.files);
  const sources = new Map(Object.entries(st.sources));
  return { client: localSession(name, project, sources, actor, history, false), project, sources };
}
