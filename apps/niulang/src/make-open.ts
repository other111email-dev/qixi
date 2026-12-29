/**
 * What other windows call of "Can it be made?" (make-panel.tsx, Niulang 0250): running the check, the found faces' light
 * and the clicked finding. Apart from the card's section, whose code loads when a part's card first shows it.
 */
import type { MakeReport } from "@niulang/core";
import type { NiulangState } from "./state.tsx";
import type { Highlight } from "@qixi/view3d/viewer";

export const rows = (r: MakeReport) => r.bodies.flatMap((b) => b.findings.map((f) => ({ ...f, body: b.body })));

/** The findings' faces: all of them, or the one clicked. */
export function makeHighlights(s: Pick<NiulangState, "make" | "makeOnly">): Highlight[] {
  if (!s.make) return [];
  return rows(s.make).filter((_f, i) => s.makeOnly === undefined || i === s.makeOnly).map((f) => ({ body: `self/${f.body}`, faces: f.faces, tone: f.level === "must" ? "fail" : "warn" }));
}

/** The finding that was clicked: the card shows only it, out of the part's way, until "Show all". */
export const pickedFinding = (s: Pick<NiulangState, "make" | "makeOnly">) => (s.make && s.makeOnly !== undefined ? rows(s.make)[s.makeOnly] : undefined);

/** Choices on their way to a part: how many, whose, how many so far, and the end of the last. Check waits for them. */
export const saves = { waiting: 0, item: "", made: 0, last: Promise.resolve() as Promise<unknown> };

/**
 * Asked just before `make.get`: says, when its answer comes, whether it may be shown. Not while a choice is on its way to
 * this part, nor when one was as it was asked or has been made since: the answer may be from before it (batch 46 item 1:
 * the limits chosen went back to none, and the next click saved that). The last save asks again.
 */
export function askNow(item: string): () => boolean {
  const pending = () => saves.waiting > 0 && saves.item === item, then = pending(), made = saves.made;
  return () => !then && made === saves.made && !pending();
}

export function runMakeCheck(s: NiulangState): void {
  const item = s.model?.kind === "item" ? s.model.id : undefined;
  if (!item) return;
  void s.run("Checking how it's made…", async () => { await saves.last; s.setMakeOnly(undefined); s.setMake(await s.call("make.check", { item })); });
}
