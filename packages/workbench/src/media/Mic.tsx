/**
 * The chat's microphone (Zhinü D0036, D0145): the 🎤 button beside 📎 and the talk key (hold to talk, outside
 * text fields). Shared by Zhinü's and Niulang's chats (batch 10, D0234): the same button, the same title, the
 * same key; the app says what starting and finishing do.
 */
import { comboOf, type VoiceStatus } from "@zhinu/core";
import { useEffect, useRef } from "react";
import { type DictationDevice, noSpeechButton } from "./no-speech.ts";
import type { VoiceState } from "./voice.ts";
import { fingerFirst } from "../shell/narrow.ts";

/** The drawing shows through the talk over it on a phone (pref `clearTalk`): said on the page, for the styles. */
export function useClearTalk(on: boolean | undefined): void {
  useEffect(() => {
    document.documentElement.toggleAttribute("data-clear-talk", !!on);
    return () => document.documentElement.removeAttribute("data-clear-talk");
  }, [on]);
}

/** A phone, not a tablet or a small window on a computer: used with a finger, and narrow whichever way it is held. */
const phone = (): boolean => fingerFirst() && Math.min(screen.width, screen.height) < 600;

/** `dictation`: Qixi writes no speech down here, the button leads to this device's own (NoSpeech.tsx). */
export function MicButton({ onPhone, state, status, dictation, talkKeys, onStart, onFinish }: { /** The person wants it on a phone too (pref `phoneMic`). */ onPhone?: boolean | undefined; state: VoiceState; status: VoiceStatus | undefined; dictation?: DictationDevice | undefined; talkKeys: string; onStart: () => void; onFinish: () => void }) {
  const own = dictation && noSpeechButton(dictation);
  if (!own && !status) return null;
  if (!onPhone && state === "idle" && phone()) return null;
  return (
    <button
      type="button"
      className={`mini icon-round mic mic-${state}`}
      onClick={() => void (state === "listening" ? onFinish() : state === "idle" ? onStart() : undefined)}
      title={own ? own.title : !status!.available ? `${status!.error ?? "Voice is off."} ${status!.hint ?? ""}` : state === "listening" ? "Listening… click (or release the key) to stop" : `Talk: hold ${talkKeys || "(no key)"} or click (${status!.route.where === "cloud" ? `speech goes to ${status!.route.label}` : "speech is transcribed on this machine"})`}
      aria-label={own ? own.label : "Dictate"}
      aria-pressed={own ? undefined : state === "listening"}
      data-off={(!own && !status!.available) || undefined}
    >
      {/* The one symbol kept as a button label (Ben: "it's cute and understandable enough"). */}
      {state === "listening" ? "🟥" : state === "transcribing" ? "…" : "🎤"}
    </button>
  );
}

/**
 * Hold a talk key (Space by default) to talk, outside text fields; no page scroll on it.
 *
 * Bound once, reading the newest arguments from a ref (batch 38 fixE2E). It used to re-bind on every render, and
 * a render during the key's own dispatch (another window listener's state change, flushed between listeners) took
 * the old listener off before it ran and put a new one on too late for that event (the DOM calls neither): the key
 * was lost, the talk didn't start. The e2e saw it now and then since batch 31 (ask-about's talking tests).
 */
export function useTalkKey(enabled: boolean, keys: readonly string[], start: () => void, finish: () => void): void {
  const now = useRef({ enabled, keys, start, finish });
  now.current = { enabled, keys, start, finish };
  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    };
    const isTalk = (e: KeyboardEvent) => now.current.enabled && now.current.keys.includes(comboOf(e));
    const down = (e: KeyboardEvent) => {
      if (typing(e) || !isTalk(e)) return;
      e.preventDefault(); // no page scroll on Space
      if (!e.repeat) now.current.start();
    };
    const up = (e: KeyboardEvent) => {
      if (typing(e) || !isTalk(e)) return;
      e.preventDefault();
      now.current.finish();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);
}
