/**
 * Releasing the talk key sends the words and the drawing at once (batch 16 item 7, D0356–D0357), in both
 * Zhinü and Niulang. Before, the words landed in the chat and the ink only went after a click on "Show the
 * chat"; Ben talks with Space and never reaches for the mouse while drawing.
 *
 * On release, with ink of the person's that the chat hasn't seen (drawn while talking, or drawn in this visit
 * with Draw still on), one message goes with: the transcript with each stroke's chip where it was said
 * (talk-ink.ts, D0165), and per place the ink's plain-code description, a picture cropped round it, and on a
 * 3D view the raw strokes with their camera (so Niulang's agent can call niulang_draw_read straight away).
 * Without such ink, release works as before (the app's own words path: Zhinü's spoken commands, a message).
 * What was tapped, dragged or circled meanwhile (talk-points.ts, Q0530) goes into the words the same way, without a picture.
 * The person can turn auto-send off (Settings → Chat and models, pref `talkSend: "review"`): the words then
 * go into the input and the ink waits as attachments, to read first and send with Enter.
 *
 * Plain code: no model, no network (hard rule 1). Voice needs the session's transcriber, but everything here
 * runs the same on typed or scripted words (the tests do that).
 */
import type { ChatAttachment, InkSpace, SpokenWord, Stroke } from "@zhinu/core";
import { drawMode } from "../ink/draw-mode.ts";
import { alignTalk, talkInk, type TimedStroke } from "./talk-ink.ts";
import { talkPoints } from "./talk-points.ts";

/** The person's ink the chat hasn't seen, ready to go: one attachment per place; `commit()` marks it seen. */
export interface InkForChat {
  attachments: ChatAttachment[];
  /** Mark these marks as shown to the chat (after the message went, or was put in the input). */
  commit(): void;
}

/** What the ink layer gives the chat on release. `since`: only ink kept at or after this ISO time (this visit). */
export type InkCollector = (o: { since?: string }) => Promise<InkForChat | undefined>;

let collector: InkCollector | undefined;
/** When this page started: "drawn in this visit" means kept since then. */
export const PAGE_START = new Date().toISOString();

/** The ink layer (UniversalInk) registers what it has; the chat asks on release. One ink layer per page. */
export const inkToChat = {
  register(c: InkCollector): () => void {
    collector = c;
    return () => {
      if (collector === c) collector = undefined;
    };
  },
  async collect(o: { since?: string } = {}): Promise<InkForChat | undefined> {
    const r = await collector?.(o).catch((e: unknown) => {
      console.warn("Talk: the ink couldn't be gathered for the chat", e);
      return undefined;
    });
    return r?.attachments.length ? r : undefined;
  },
};

/** What to do with a release. */
export type TalkRelease =
  /** Nothing heard, nothing drawn. */
  | { kind: "nothing" }
  /** Words only: the app's words path, as before (Zhinü: a spoken command or a message). */
  | { kind: "words"; text: string }
  /** Send one message now: the words with chips, the ink (if any) attached. `plain`: the words without what was only pointed at. */
  | { kind: "send"; text: string; refs: unknown[]; ink?: InkForChat; plain?: string }
  /** Put the words with chips into the input (and the ink, if any, as attachments) for the person to send. */
  | { kind: "review"; text: string; refs: unknown[]; ink?: InkForChat; plain?: string };

/**
 * The decision on release, plain code (unit-tested): `text`/`words` as transcribed, `strokes` drawn while
 * talking (talkInk.end()), `ink` the unseen ink to go, `auto` the person's setting (default on).
 */
export function planRelease(o: { text: string; words?: SpokenWord[] | undefined; strokes: TimedStroke[]; ink?: InkForChat | undefined; auto: boolean }): TalkRelease {
  const drawn = o.strokes.filter((s) => !s.point), plain = o.text.trim();
  // Pointing says nothing by itself: without words or a drawing it was just a tap.
  const strokes = plain || drawn.length ? o.strokes : [];
  const said = strokes.length ? alignTalk(o.text, o.words, strokes) : plain;
  const refs = strokes.flatMap((s) => (s.ref !== undefined ? [s.ref] : []));
  // Nothing drawn, so a spoken command ("undo") is still one: the app looks at the words alone.
  const alone = strokes.length && !drawn.length ? { plain } : {};
  if (!o.ink) {
    if (!said) return { kind: "nothing" };
    // Strokes but no picture to send (a board sketch, or the ink layer isn't there): chips into the input, as D0165.
    if (drawn.length) return { kind: "review", text: said, refs };
    return strokes.length ? { kind: o.auto ? "send" : "review", text: said, refs, ...alone } : { kind: "words", text: said };
  }
  // Ink with nothing said and nothing drawn while talking (a tap of the key): leave the ink waiting, send nothing.
  if (!said) return { kind: "review", text: "", refs, ink: o.ink };
  return { kind: o.auto ? "send" : "review", text: said, refs, ink: o.ink, ...alone };
}

/** Is auto-send on for this person (pref `talkSend`, default "auto"). */
export const talkAutoSend = (prefs: { talkSend?: "auto" | "review" } | undefined) => prefs?.talkSend !== "review";

/** Push-to-talk starts: what is drawn or pointed at from now on is timed for chips. */
export async function beginTalk(start: () => Promise<void>): Promise<void> {
  talkInk.begin();
  talkPoints.begin();
  try {
    await start();
    talkInk.zero();
  } catch (e) {
    talkPoints.end();
    talkInk.end();
    throw e;
  }
}

/**
 * Push-to-talk released: the words (with word times when something was drawn or pointed at), the strokes, and the unseen
 * ink of this visit, decided by `planRelease`. Ink is looked for only when strokes were drawn while talking
 * or Draw is on, so talking about something else after a drawing doesn't drag old ink along.
 */
export async function finishTalk(stop: (words: boolean) => Promise<{ text: string; words?: SpokenWord[] }>, o: { auto: boolean }): Promise<TalkRelease> {
  talkPoints.end();
  const drawing = talkInk.any || drawMode.on, mine = talkInk.release();
  let heard: { text: string; words?: SpokenWord[] };
  try {
    heard = await stop(drawing);
  } catch (e) {
    mine();
    throw e;
  }
  const strokes = mine();
  const ink = strokes.some((s) => !s.point) || drawMode.on ? await inkToChat.collect({ since: PAGE_START }) : undefined;
  return planRelease({ text: heard.text, words: heard.words, strokes, ink, auto: o.auto });
}

/** A chat that can take a release: attach ink to the next message, send a message, put words in the input. */
export interface TalkChat {
  attachInk(list: ChatAttachment[]): void;
  /** Send a message now; `refs` the chips in it stand for (Zhinü's reference chips). */
  send(text: string, refs: unknown[]): Promise<unknown> | undefined;
  /** Words (with chips) into the input; `refs` the chips stand for (Zhinü's reference chips). */
  review(text: string, refs: unknown[]): void;
  /** The words path for words alone. */
  words(text: string): void;
  say(text: string): void;
}

/** Carry out a release on a chat: the one place both apps' chats do it (D0356). */
export async function deliverRelease(r: TalkRelease, chat: TalkChat): Promise<void> {
  if (r.kind === "nothing") return chat.say("🎤 Didn't catch that.");
  if (r.kind === "words") return chat.words(r.text);
  if (r.ink) {
    chat.attachInk(r.ink.attachments);
    r.ink.commit();
  }
  if (r.kind === "send") {
    await chat.send(r.text, r.refs);
    return;
  }
  chat.review(r.text, r.refs);
}

/** At most `n` points of a stroke, evenly picked, first and last kept. */
function thin<T>(pts: T[], n: number): T[] {
  if (pts.length <= n) return pts;
  const step = (pts.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => pts[Math.round(i * step)]!);
}

/**
 * Ink on a 3D view in the form niulang_draw_read takes (Niulang D0043): item, camera, size, and each stroke's
 * points in px of the view as drawn (y down), to 0.1 px, at most 200 points a stroke. Undefined elsewhere.
 */
export function viewStrokesText(space: InkSpace, strokes: Stroke[]): string | undefined {
  if (space.type !== "view") return undefined;
  const r = (n: number) => Math.round(n * 10) / 10;
  const data = { item: space.item, camera: space.camera, size: space.size, strokes: strokes.filter((s) => s.points.length).map((s) => thin(s.points, 200).map((p) => ({ x: r(p.x), y: r(p.y) }))) };
  return `Raw strokes for niulang_draw_read (px of the view as drawn, y down): ${JSON.stringify(data)}`;
}

/** Words waiting to go into a chat's input (the review path, for a chat with no insert of its own: Niulang's). */
export function createTalkInsert(): { subscribe(f: () => void): () => void; version(): number; take(): string | undefined; put(text: string): void } {
  let text = "";
  let v = 0;
  const fns = new Set<() => void>();
  return {
    subscribe(f) {
      fns.add(f);
      return () => void fns.delete(f);
    },
    version: () => v,
    take() {
      const t = text;
      text = "";
      return t || undefined;
    },
    put(t) {
      text += (text ? " " : "") + t;
      v++;
      for (const f of fns) f();
    },
  };
}
