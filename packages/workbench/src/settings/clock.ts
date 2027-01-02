/**
 * The clock's look on this device: 12 or 24 hours, or as the browser's language has it ("auto"; Ben, 2026-12-31: "can we also have option
 * for 24hr time?"). A page can't read the system's own switch for it. Every time of day that a person reads is written by `clockTime`.
 */
import { useSyncExternalStore } from "react";

export type ClockChoice = "auto" | "12" | "24";
export const CLOCKS: readonly ClockChoice[] = ["auto", "12", "24"];
export const clockWords = (c: ClockChoice): string => (c === "auto" ? "Auto" : `${c}-hour`);
const KEY = "qixi.clock";
let choice: ClockChoice | undefined;
const listeners = new Set<() => void>();

export function clockChoice(): ClockChoice {
  if (choice === undefined) {
    let v: string | null = null;
    try {
      v = globalThis.localStorage?.getItem(KEY) ?? null;
    } catch { /* a private window: Auto */ }
    choice = v === "12" || v === "24" ? v : "auto";
  }
  return choice;
}
export function setClockChoice(c: ClockChoice): void {
  choice = c;
  try {
    globalThis.localStorage?.setItem(KEY, c);
  } catch { /* a private window: for this page only */ }
  for (const l of listeners) l();
}
export const useClockChoice = (): ClockChoice => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), clockChoice);

/** A moment in this device's language, as `toLocaleString` writes it, with the clock chosen here. */
export function clockTime(at: string | number | Date, o: Intl.DateTimeFormatOptions = {}): string {
  const c = clockChoice();
  return new Date(at).toLocaleString(undefined, { ...o, ...(c === "auto" ? {} : { hourCycle: c === "24" ? "h23" : "h12" }) });
}
