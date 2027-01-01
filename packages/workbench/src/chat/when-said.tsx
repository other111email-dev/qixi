/**
 * When a message was written: the hour in its bubble, the day between days, on this device's clock and in its language.
 * The hour is drawn by the stylesheet from `data-when`, as "You" is, so that it is never copied or quoted with the words.
 */
import type { ReactNode } from "react";
import { clockTime, useClockChoice } from "../settings/clock.ts";

const time = (at: string | undefined): Date | undefined => {
  const d = at === undefined ? undefined : new Date(at);
  return d && Number.isFinite(d.getTime()) ? d : undefined;
};

export function WhenSaid({ at }: { at: string | undefined }): ReactNode {
  const d = time(at);
  useClockChoice(); // drawn anew when it changes
  return d ? <time className="msg-when" dateTime={d.toISOString()} title={clockTime(d)} data-when={clockTime(d, { hour: "numeric", minute: "2-digit" })} /> : null;
}

/** "Today", "Yesterday", "Mon, 29 Dec"; the year where it is another one. */
export function dayWords(at: string, now = new Date()): string {
  const d = new Date(at), y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** The day of `list[i]`, where it isn't that of the one before it. Those without a time say nothing. */
export function newDay<T>(list: readonly T[], i: number, of: (x: T) => string | undefined): string | undefined {
  const at = of(list[i]!), d = time(at);
  if (!d) return undefined;
  for (let j = i - 1; j >= 0; j--) {
    const b = time(of(list[j]!));
    if (b) return b.toDateString() === d.toDateString() ? undefined : at;
  }
  return at;
}
export const DayLine = ({ at }: { at: string | undefined }): ReactNode => (at === undefined ? null : <div className="chat-divider chat-day" role="separator"><span>{dayWords(at)}</span></div>);
