/**
 * Which ink goes to the chat with a message (D0375, batch 17 item 12). Plain code, unit-tested
 * (chat-ink.test.ts).
 *
 * Ben, 2026-11-28 (Niulang, cube pyramid): "i drew a line between two vertices and asked chat to place
 * measurement / it did, but on the wrong two vertieces / also noticed in chat a lot of things got pasted,
 * including whiteboard stuff i wasn't meaning to show chat for this simple thing?". The message carried eight
 * places of ink, from another item and a whiteboard, drawn up to days before, and not the line: "Show the
 * chat" took every mark of the person's the chat had never been shown (per device, ever), and it didn't wait
 * for the stroke still being saved (the line's file was written ~0.9 s after the pen lifted).
 *
 * Now: only the person's ink in the places this window shows or holds (an app's open item: Niulang's 3D view
 * at every camera of the item, the whiteboards open beside it; Zhinü's sheets and views shown), kept since
 * the last message, not shown to the chat yet. "Part of one drawing" only joins places drawn close together.
 */
import { t } from "@zhinu/core/words";
import type { InkMark } from "../adapters.ts";

/** Places drawn within this long of each other count as one drawing ("Part of one drawing in N places"). FITTED. */
export const SAME_DRAWING_MS = 10_000;

/** When the chat last sent a message from this page: ink kept before it isn't sent again unasked. */
let lastMessage: string | undefined;
export const chatClock = {
  /** The last message's time (ISO), or `fallback` (the page's start) before the first one. */
  since(fallback: string): string {
    return lastMessage && lastMessage > fallback ? lastMessage : fallback;
  },
  /** A message went (the chat calls this as it sends). */
  sent(at = new Date().toISOString()) {
    lastMessage = at;
  },
  /** Tests only. */
  reset() {
    lastMessage = undefined;
  },
};

/**
 * The person's marks for the next message, oldest first: human, theirs (`me`), not shown yet (`shown` by
 * `shownId`), kept at or after `since`, in a place `inScope` says belongs to what's open. A mark without a
 * time (an older store) counts as new only when no `since` is given.
 */
export function inkForMessage(ink: InkMark[], o: { me?: string | undefined; shown: Set<string>; shownId: (m: InkMark) => string; since?: string | undefined; inScope?: ((m: InkMark) => boolean) | undefined }): InkMark[] {
  const at = (m: InkMark) => m.at ?? "";
  return ink
    .filter((m) => m.origin === "human" && (!o.me || m.by === o.me) && !o.shown.has(o.shownId(m)) && (!o.since || (m.at !== undefined && m.at >= o.since)) && (!o.inScope || o.inScope(m)))
    .sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

/**
 * Places drawn as one drawing: each place's marks give it a span of times; places whose spans come within
 * `gap` ms of each other are joined (single linkage, in time order). Places with no times stand alone.
 * Returns, per place key, the keys of its drawing (itself included).
 */
export function sameDrawing(places: { key: string; times: string[] }[], gap = SAME_DRAWING_MS): Map<string, string[]> {
  const spans = places
    .map((p) => {
      const t = p.times.map((x) => Date.parse(x)).filter((n) => Number.isFinite(n));
      return { key: p.key, lo: t.length ? Math.min(...t) : NaN, hi: t.length ? Math.max(...t) : NaN };
    });
  const timed = spans.filter((s) => Number.isFinite(s.lo)).sort((a, b) => a.lo - b.lo);
  const out = new Map<string, string[]>();
  let group: string[] = [], end = -Infinity;
  const flush = () => {
    for (const k of group) out.set(k, group);
    group = [];
  };
  for (const s of timed) {
    if (group.length && s.lo - end > gap) flush();
    group.push(s.key);
    end = Math.max(end, s.hi);
  }
  flush();
  for (const s of spans) if (!out.has(s.key)) out.set(s.key, [s.key]);
  return out;
}

/** The raw strokes' part of an ink attachment's words (for niulang_draw_read): kept for the agent, never shown. */
const RAW = /\s*Raw strokes for niulang_draw_read[\s\S]*$/;
/** An attachment's words as the person sees them: without the raw strokes. */
export const shownInkText = (text: string | undefined) => text?.replace(RAW, "").trim();

/** Is this attachment ink drawn for the chat (its title, as the ink layer gives it: "Ink on …"). */
export const isInkAttachment = (a: { title?: string | undefined }) => /^Ink\b/.test(a.title ?? "") || !!a.title?.startsWith(t("Ink"));

/**
 * The one row a folded ink attachment shows: "✎ Ink: line on the 3D view of Cube pyramid" (the first thing
 * the words say was drawn, where; "+ 2 more" when more was drawn there).
 */
export function inkRow(a: { title?: string | undefined; text?: string | undefined }): string {
  const where = (a.title ?? "Ink").replace(/^Ink\s*/, "");
  const said = shownInkText(a.text) ?? "";
  const first = /:\s*([^;.]+)/.exec(said)?.[1]?.trim();
  const what = first?.replace(/^(drew|circled|wrote|marked)\s+/, "").replace(/^(an?|the)\s+/, "");
  const more = first ? (said.split(".")[0]!.split(";").length - 1) : 0;
  const thing = first?.startsWith("circled") ? "circle" : what;
  return `✎ Ink: ${thing ? `${thing} ` : ""}${where}${more > 0 ? ` + ${more} more` : ""}`.trim();
}
