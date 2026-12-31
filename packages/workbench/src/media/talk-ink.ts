/**
 * Speak while drawing (D0165, item 28): while push-to-talk is held with Draw
 * on, each stroke's time and its plain-code description (describeInk:
 * "circled R4") are kept; when the words come back with their times
 * (faster-whisper word timestamps, or a cloud provider that gives them), each
 * stroke's description goes into the transcript as a chip where it was said:
 * "this ⟨circled R4⟩ should be 10k". All plain code, no model, no picture.
 *
 * Shared by Zhinü and Niulang since batch 16 (D0356): moved here from Zhinü's web app; what happens on
 * release (send at once with the ink) is talk-send.ts.
 */
import type { SpokenWord } from "@zhinu/core";

/**
 * How far (seconds) a word may be from a stroke and still be about it. FITTED: a guess at how far
 * speech runs ahead of or behind the hand; tune on real recordings of Ben.
 */
export const TALK_SLACK_S = 1;

/** A stroke drawn while talking: seconds from the start of the recording, and its chip. */
export interface TimedStroke<R = unknown> {
  start: number;
  end: number;
  /** The chip's words ("circled R4"). */
  chip: string;
  ref?: R;
  /** Pointed at, not drawn (talk-points.ts, Q0530). */
  point?: true;
}

/**
 * Where each stroke's chip goes among the words: the index of the word it follows (0 = before the
 * first word), or undefined when no word is near it (it then goes at the end, in drawing order).
 *
 * - A word said while the stroke was drawn: the chip goes after the first such word ("this ⟨…⟩").
 * - Else the nearest word within `slack`: after it when it was said before the stroke, before it when after.
 */
export function placeStrokes(words: SpokenWord[], strokes: Pick<TimedStroke, "start" | "end">[], slack = TALK_SLACK_S): (number | undefined)[] {
  return strokes.map((s) => {
    const during = words.findIndex((w) => w.start < s.end && w.end > s.start);
    if (during >= 0) return during + 1;
    let best: { i: number; gap: number; before: boolean } | undefined;
    words.forEach((w, i) => {
      const before = w.end <= s.start;
      const gap = before ? s.start - w.end : w.start - s.end;
      if (gap <= slack && (!best || gap < best.gap)) best = { i, gap, before };
    });
    return best ? (best.before ? best.i + 1 : best.i) : undefined;
  });
}

/**
 * The transcript with each stroke's chip in it. Without word times (`words` empty or missing), the
 * strokes are listed after the text in the order drawn. Chips are ⟨…⟩, like Ask about this's.
 */
export function alignTalk(text: string, words: SpokenWord[] | undefined, strokes: TimedStroke[], slack = TALK_SLACK_S): string {
  const chip = (s: TimedStroke) => `⟨${s.chip}⟩`;
  const ordered = [...strokes].sort((a, b) => a.start - b.start);
  if (!words?.length) return [text.trim(), ...ordered.map(chip)].filter(Boolean).join(" ");
  const at = placeStrokes(words, ordered, slack);
  const out: string[] = [];
  const put = (k: number) => ordered.forEach((s, j) => at[j] === k && (out.at(-1) !== chip(s) ? out.push(chip(s)) : undefined));
  put(0);
  words.forEach((w, i) => {
    const t = w.word.trim();
    if (t) out.push(t);
    put(i + 1);
  });
  for (const [j, s] of ordered.entries()) if (at[j] === undefined) out.push(chip(s));
  return out.join(" ").replace(/ ([,.;:!?])/g, "$1");
}

// ---------- Strokes drawn while the talk key is held ----------

/** Strokes kept with performance.now() times until the recording's start is known. */
let session: { t0: number; strokes: { start: number; end: number; chip: string; ref?: unknown; point?: true }[] } | undefined;

const seconds = (s: typeof session): TimedStroke[] => (s ? s.strokes.map((x) => ({ ...x, start: Math.max(0, (x.start - s.t0) / 1000), end: Math.max(0, (x.end - s.t0) / 1000) })) : []);

export const talkInk = {
  /** Push-to-talk started. */
  begin(now = performance.now()) {
    session = { t0: now, strokes: [] };
  },
  /** The microphone is recording now: word times count from here. */
  zero(now = performance.now()) {
    if (session) session.t0 = now;
  },
  get active() {
    return !!session;
  },
  /** Something was drawn or pointed at so far: only then the words' times are needed. */
  get any() {
    return !!session?.strokes.length;
  },
  /** Something was tapped, dragged or circled (performance.now() times). */
  point(start: number, end: number, chip: string) {
    session?.strokes.push({ start, end, chip, point: true });
  },
  /** A stroke drawn (performance.now() times); its chip and what it stands for. */
  add<R>(start: number, end: number, chip: string, ref?: R) {
    session?.strokes.push({ start, end, chip, ...(ref !== undefined ? { ref } : {}) });
  },
  /** Push-to-talk released: this talk's own strokes, to be taken once its words are there; one begun meanwhile has its own. */
  release(): () => TimedStroke[] {
    const s = session;
    return () => {
      if (session === s) session = undefined;
      return seconds(s);
    };
  },
  /** Push-to-talk released: the strokes drawn meanwhile, in seconds from the recording's start (none if it wasn't on). */
  end(): TimedStroke[] {
    const s = session;
    session = undefined;
    return seconds(s);
  },
};
