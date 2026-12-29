/**
 * Zhinü (织女) and Que the magpie (D0131, D0147): Zhinü's companion, as she was before the companion code
 * moved into @qixi/workbench (D0235). Her pixel art is in ../sprites.ts and her drawing in ../scene.ts, where
 * they always were; this gives her name and her lines.
 */
import type { Character } from "../character.ts";
import { drawZhinu, herChangesIn } from "../scene.ts";

export const ZHINU_CHARACTER: Character = {
  id: "zhinu",
  name: "Zhinü",
  label: (mood) => `Zhinü, your companion (${mood}): click her`,
  title: "Zhinü and Que the magpie: click her",
  /** What she says when clicked (our own lines). */
  pokes: [
    "Hello! I'm Zhinü. The magpie is Que.",
    "Wheee!",
    "I weave clouds; you weave circuits.",
    "Que says your wires look tidy.",
    "Need a hand? Ask in the chat.",
    "I'll keep an eye on the sky for you.",
    "Hehe, that tickles.",
  ],
  bubbles: {
    break: "You've been at it a while. Stretch with me?",
    late: "It's late. I'm going to sleep; the cell will keep till morning.",
    back: "Welcome back!",
  },
  breakLine: (left) => `Break: ${left} left. I'm resting too.`,
  called: "Here I am!",
  wanderTitle: "Off: she stays in her corner, and still goes to what the chat points at",
  settingsHint: "Nothing goes on the network. Five minutes away counts as a break. Turn her off in Settings → Add-ons; her other settings are in Settings → Companion too.",
  draw: drawZhinu,
  changesIn: herChangesIn,
};
