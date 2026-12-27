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

type S = { slot: { front: boolean }; model?: { id: string } | undefined; mate: { draft?: unknown }; draw: { draft?: unknown } };

/** In words, or undefined. The forms and tools are the front window's; a drawn mate or shape is its own window's. */
export function unfinished(s: S | Pick<NiulangState, "slot" | "model" | "mate" | "draw">): string | undefined {
  if (s.mate.draft) return "A mate that isn't kept yet";
  if (s.draw.draft) return "A drawn shape that isn't kept yet";
  // A form or a fillet that picks goes on in another window (Q0105): it is the windows' that show its part.
  const f = featureFormState().form, form = f?.item === s.model?.id ? f : undefined, t = toolState();
  const own = form ? FORM_WORDS[form.kind] : t.tool?.kind === "edges" && t.picks.length && t.toolItem === s.model?.id ? (t.tool.feature === "fillet" ? "Fillet" : "Chamfer") : undefined;
  if (own) return `The form ${own}`;
  if (!s.slot.front) return undefined;
  const words = openFormWords() ?? (toleranceNow() ? "Tolerance" : exactNow() ? "Make exact" : undefined);
  return words && `The form ${words}`;
}
/** Whether it may be lost: asks the person when there is any. */
export const mayLoseIt = (what: string | undefined, win: Pick<Window, "confirm">): boolean => !what || win.confirm(`${what} is open and not applied. Close the window and lose it?`);
