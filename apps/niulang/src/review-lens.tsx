/**
 * The review lens (batch 22 item B, Niulang D0192–D0194). Ben, 2026-12-01: "ai do most of the cad drafting, humans
 * mostly reviewing". After an agent changed the open item, **Review (I)** shows up on the strip; I tints the faces
 * its new and changed features made (in the agents' ink) and the strip says what it did in words; **Before (Shift+I)**
 * shows the bodies as they were before its run (and, in an assembly, its moved parts where they were, its new parts
 * hidden); I again or Esc leaves. An assembly whose last clash check or sweep by an agent found clashes has those
 * parts lit red as it opens, with a line on its card, while the parts are still as they were then.
 *
 * Everything comes from `niulang.review.last` (the server's undo journal, kb-niulang/src/review.ts); nothing is
 * written. The lens only looks: Keep / Drop of proposals, undo and the rest stay where they are.
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ReviewAnswer } from "@niulang/core";
import { type OcctResult, readStep } from "@qixi/step";
import { type CommandDef, commandsChanged, registerCommands } from "@qixi/workbench";
import { useKeymap } from "./keys.tsx";
import { useNiulang } from "./state.tsx";
import type { Highlight, Viewer } from "@qixi/view3d/viewer";

type S = ReturnType<typeof useNiulang>;

interface LensState {
  /** The open item's answer (its agent run and kept clash answer); none while nothing is open. */
  answer?: ReviewAnswer;
  on: boolean;
  before: boolean;
}

let st: LensState = { on: false, before: false };
const subs = new Set<() => void>();
const set = (patch: Partial<LensState>) => {
  st = { ...st, ...patch };
  for (const f of subs) f();
  commandsChanged(); // the strip's Review entry shows / hides, Before / After
};
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useLens = () => useSyncExternalStore(subscribe, () => st);
export const lensState = () => st;

const who = (by: string) => (/^claude/i.test(by) ? "Claude" : by);
/** Something to review: an agent's changes, or its clash answer that found clashes. */
const hasChanges = () => !!st.answer?.changes.length;
const hasClash = () => !!st.answer?.clash?.clashes.length;

/** I: the lens on or off. */
export function toggleReview(s: S): void {
  if (!s.model) return s.setError("Open a cell first, then I shows what the agent just did to it");
  if (st.on) return set({ on: false, before: false });
  if (!hasChanges() && !hasClash()) return s.setError(`Nothing to review: no agent changed ${s.model.title} since you last did (or since the server started)`);
  set({ on: true, before: false });
}

/** Shift+I: Before / After (turns the lens on). */
export function toggleBefore(s: S): void {
  if (!st.on) toggleReview(s);
  if (!st.on) return;
  if (!canBefore()) return s.setError("Nothing changed shape or place: only the tint shows what the agent did");
  set({ before: !st.before });
}

const canBefore = () => !!(st.answer?.bodies.length || st.answer?.instances.length);

/** Esc: leave the lens (Before first goes back to After). True when it did something. */
export function cancelReview(): boolean {
  if (!st.on) return false;
  if (st.before) set({ before: false });
  else set({ on: false });
  return true;
}

/** The strip's words while the lens is on. */
export function reviewLabel(): string {
  const a = st.answer;
  if (!a) return "Review";
  const c = a.changes;
  const what = c.length ? `${who(c[c.length - 1]!.by)} ${c.length === 1 ? c[0]!.label : `${c[c.length - 1]!.label} (${c.length} changes)`}` : a.clash ? `${who(a.clash.by)}'s clash ${a.clash.kind}` : "nothing";
  return `${st.before ? "Before" : "Review"}: ${what}`;
}

/** The card's line for an agent's clash answer on the open assembly (cards.tsx `problems`). */
export function lensProblems(s: S): string[] {
  const a = st.answer, c = a?.clash;
  if (!c?.clashes.length || s.model?.kind !== "assembly" || a!.item !== s.model.id) return [];
  const pairs = c.clashes.map((x) => `${x.aAlias} and ${x.bAlias}`).join("; ");
  return [`✕ ${who(c.by)}'s clash ${c.kind}: ${pairs}${c.kind === "sweep" ? " (in the motion)" : ""}`];
}

/** What the lens lights: the agent's faces (lens on, After), and an agent's clashing parts (always, in their assembly). */
export function lensHighlights(v: Viewer, s: S): Highlight[] {
  const a = st.answer;
  if (!a || a.item !== s.model?.id) return [];
  const out: Highlight[] = [];
  if (st.on && !st.before) for (const r of a.refs) for (const f of v.facesOfRef(r)) out.push({ ...f, tone: "review" });
  if (st.on && !st.before && s.model.kind === "assembly") for (const x of a.instances) if (x.action !== "removed") for (const f of v.facesOfInstance(x.instance)) out.push({ ...f, tone: "review" });
  if (a.clash?.clashes.length && s.model.kind === "assembly" && !st.before) {
    for (const inst of new Set(a.clash.clashes.flatMap((c) => [c.a, c.b]))) for (const f of v.facesOfInstance(inst)) out.push({ ...f, tone: "clash" });
  }
  return out;
}

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** Before shapes read once per agent run and body. */
const shapes = new Map<string, Promise<OcctResult | null>>();

/**
 * The lens in the 3D view: reads the open item's answer when it opens and whenever its files change (an agent's
 * next change, a person's that ends the run), registers Review / Before / Done, and draws Before.
 */
export function useReviewLens(): LensState {
  const s = useNiulang();
  const t = useLens();
  const keys = useKeymap();
  const id = s.model?.id;
  const sNow = useRef(s);
  sNow.current = s;

  // Another item: the lens goes off.
  useEffect(() => set({ on: false, before: false, answer: undefined }), [id]);
  useEffect(() => {
    if (!id) return;
    let live = true;
    s.call("review.last", { item: id }).then(
      (a) => { if (live) set({ answer: a, ...(a.changes.length || a.clash?.clashes.length ? {} : { on: false, before: false }) }); },
      () => { if (live) set({ answer: undefined }); },
    );
    return () => { live = false; };
  }, [id, s.rev, s.loaded]);

  // Before: the bodies as they were, the parts where they were (viewer.setBefore); After: back to now.
  useEffect(() => {
    const v = s.viewer.current, a = t.answer;
    if (!v) return;
    if (!t.on || !t.before || !a) { v.setBefore(undefined); return; }
    let live = true;
    const run = a.changes.map((c) => c.seq).join(",");
    void (async () => {
      const map = new Map<string, OcctResult | null>();
      for (const b of a.bodies) {
        const keysOf = s.bodies.filter((x) => x.view.body.id === b.body).map((x) => x.key);
        if (!keysOf.length) continue;
        const k = `${a.item}|${run}|${b.body}`;
        let p = shapes.get(k);
        if (!p) {
          p = b.before === "new" ? Promise.resolve(null) : s.call("review.before", { item: a.item, body: b.body }).then((r) => (r.step ? readStep(fromBase64(r.step)) : null));
          shapes.set(k, p);
          p.catch(() => shapes.delete(k));
        }
        const shape = await p;
        if (shape || b.before === "new") for (const key of keysOf) map.set(key, shape);
      }
      const places = Object.fromEntries(a.instances.flatMap((x) => (x.before ? [[x.instance, x.before] as const] : [])));
      if (live) v.setBefore(map, places, a.instances.filter((x) => x.action === "added").map((x) => x.instance));
    })().catch((e: unknown) => s.setError(`Couldn't show before: ${(e as Error).message}`));
    return () => { live = false; };
  }, [t.on, t.before, t.answer, s.loaded, s.bodies]);
  useEffect(() => () => s.viewer.current?.setBefore(undefined), []);

  const k = (a: "review" | "reviewBefore") => keys[a]?.[0];
  // Only the 3D window in front registers (batch 26 N3).
  const front = sNow.current.slot.front;
  useEffect(() => {
    if (!front) return;
    const S = () => sNow.current;
    const defs: CommandDef[] = [
      { id: "view.review", title: "What did the agent just do: its new and changed faces tinted, in words on the strip", short: "Review", notOnPhone: true, where: "3D view", kind: "view", words: ["review", "agent", "changes", "what changed", "diff", "inspect", "claude"], ...(k("review") ? { key: k("review") } : {}), strip: ["niulang.idle", "niulang.assembly"], hidden: () => !hasChanges() && !hasClash(), active: () => st.on, run: () => toggleReview(S()) },
      { id: "view.reviewBefore", again: true, title: "Review: before / after the agent's changes", get short() { return st.before ? "After" : "Before"; }, where: "3D view", kind: "view", words: ["before", "after", "compare", "diff"], ...(k("reviewBefore") ? { key: k("reviewBefore") } : {}), strip: ["niulang.review"], disabled: () => (canBefore() ? false : "Nothing changed shape or place"), active: () => st.before, run: () => toggleBefore(S()) },
      { id: "view.reviewDone", title: "Done: leave the review", short: "Done", where: "3D view", kind: "view", key: "escape", strip: ["niulang.review"], run: () => set({ on: false, before: false }) },
    ];
    return registerCommands(defs);
  }, [keys, front]);
  return t;
}
