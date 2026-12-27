/**
 * What is half done in a 3D window and would be lost with it (the review of batch 50's item 3): asked about before the
 * window closes, and a reason not to give the window to another cell.
 */
import { exactNow } from "./exact-form.tsx";
import { FORM_WORDS, featureFormState } from "./feature-tools.tsx";
import { openFormWords } from "./forms.tsx";
import type { NiulangState } from "./state.tsx";
import { toleranceNow } from "./tolerance-form.tsx";
import { toolState } from "./tools.tsx";

type S = { slot: { front: boolean }; mate: { draft?: unknown }; draw: { draft?: unknown } };

/** In words, or undefined. The forms and tools are the front window's; a drawn mate or shape is its own window's. */
export function unfinished(s: S | Pick<NiulangState, "slot" | "mate" | "draw">): string | undefined {
  if (s.mate.draft) return "A mate that isn't kept yet";
  if (s.draw.draft) return "A drawn shape that isn't kept yet";
  if (!s.slot.front) return undefined;
  const form = featureFormState().form, t = toolState();
  const words = form ? FORM_WORDS[form.kind] : openFormWords() ?? (toleranceNow() ? "Tolerance" : exactNow() ? "Make exact" : t.tool?.kind === "edges" && t.picks.length ? (t.tool.feature === "fillet" ? "Fillet" : "Chamfer") : undefined);
  return words && `The form ${words}`;
}
/** Whether it may be lost: asks the person when there is any. */
export const mayLoseIt = (what: string | undefined, win: Pick<Window, "confirm">): boolean => !what || win.confirm(`${what} is open and not applied. Close the window and lose it?`);
