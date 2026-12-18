/**
 * Strokes across places through the session (`kb.ink.across.*`, Qixi Q0030), for both apps: read once, read again
 * when the session says one changed (`kbInk` with `across`: an agent's stroke, another window), and shown at once
 * when this page keeps or removes one, before the session answers (a failed write puts it back).
 */
import type { InkAcross, KbInkMethods } from "@zhinu/core";
import type { AcrossStore } from "../adapters.ts";

type Call = <M extends "kb.ink.across.list" | "kb.ink.across.put" | "kb.ink.across.remove">(method: M, params: KbInkMethods[M]["params"]) => Promise<KbInkMethods[M]["result"]>;
type Events = (fn: (e: { across?: string }) => void) => () => void;

export function sessionAcrossStore(call: Call, events: Events | undefined, me: () => string | undefined = () => undefined): AcrossStore & { load(): Promise<void> } {
  let saved: InkAcross[] = [];
  /** Kept or removed here, not back from the session yet (by id; undefined: removed). */
  const local = new Map<string, InkAcross | undefined>();
  let list: InkAcross[] = [];
  let ok = false;
  const fns = new Set<() => void>();
  const changed = () => {
    const out = [...saved.filter((a) => !local.has(a.id)), ...[...local.values()].filter((a): a is InkAcross => !!a)];
    list = out.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    for (const f of fns) f();
  };
  const load = async () => {
    try {
      saved = (await call("kb.ink.across.list", {})).across;
      ok = true;
    } catch {
      // No knowledge base (or an older session): strokes across windows are kept per place, as before.
      saved = [];
      ok = false;
    }
    changed();
  };
  events?.((e) => {
    if (e.across !== undefined) void load();
  });
  return {
    load,
    available: () => ok,
    list: () => list,
    subscribe(fn) {
      fns.add(fn);
      return () => void fns.delete(fn);
    },
    async put(a) {
      const was = saved.find((x) => x.id === a.id);
      local.set(a.id, { ...a, by: was?.by ?? me() ?? "human", at: was?.at ?? new Date().toISOString(), origin: was?.origin ?? "human" } as InkAcross);
      changed();
      try {
        await call("kb.ink.across.put", { across: a });
        await load();
      } finally {
        local.delete(a.id);
        changed();
      }
    },
    async remove(ids) {
      for (const id of ids) local.set(id, undefined);
      changed();
      try {
        await call("kb.ink.across.remove", { ids });
        await load();
      } finally {
        for (const id of ids) local.delete(id);
        changed();
      }
    },
  };
}
