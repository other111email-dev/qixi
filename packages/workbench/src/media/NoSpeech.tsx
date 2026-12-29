/** 🎤 and the talk key where Qixi itself can't write down speech (Qixi Q0240), for both apps' chats. */
import { comboOf, type SessionClient, type VoiceStatus } from "@zhinu/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { isOwner } from "../chat/is-owner.ts";
import { typingIn } from "../shell/keys.ts";
import { touchOnly } from "../shell/narrow.ts";
import { type DictationDevice, dictationDevice, noSpeech, noSpeechWords } from "./no-speech.ts";

/** How long the talk key is held before it means talking, and how long the line stays. */
const HELD_MS = 500, SHOWN_MS = 15_000;
/** Where Space already does something of its own. */
const CONTROL = "button, a, summary, dialog, [role=dialog], [role=button], [role=tab], [role^=menuitem], [role=option], [role=checkbox], [role=switch], [role=treeitem]";

export interface NoSpeech {
  /** The device whose dictation is meant; undefined: Qixi writes speech down itself (or it isn't known yet). */
  device: DictationDevice | undefined;
  /** 🎤 was tapped. Call it inside the tap itself, or a phone doesn't show its keyboard. */
  tell(): void;
  /** The line, for right above the message box (`Chat`'s aboveInput). */
  note: ReactNode;
}

/** `status`: undefined until it is known. Only the server's admin may ask for it or be heard by the server, so for the others there is no speech. */
export function useNoSpeech(client: Pick<SessionClient, "hello"> | undefined, status: VoiceStatus | undefined, keys: readonly string[]): NoSpeech {
  const admin = isOwner(client), off = status ? noSpeech(status) : !!client && !admin;
  const device = off ? dictationDevice({ fingers: touchOnly(), userAgent: navigator.userAgent, touchPoints: navigator.maxTouchPoints }) : undefined;
  const at = useRef<HTMLDivElement>(null), [shown, setShown] = useState(0);
  /** The message box, while it can be seen: not behind a room or another window's tab. */
  const box = () => {
    const el = at.current?.closest(".chat")?.querySelector<HTMLTextAreaElement>(".chat-input textarea");
    return el?.getClientRects().length ? el : undefined;
  };
  const say = () => setShown((n) => n + 1), hide = () => setShown(0);
  const tell = () => {
    box()?.focus();
    say();
  };

  useEffect(() => {
    if (!shown) return;
    const el = box(), t = setTimeout(hide, SHOWN_MS);
    // After the event: drawn again before React's own listener ran, the box got its old words back and what was just written was lost.
    const typed = () => void setTimeout(hide);
    el?.addEventListener("input", typed);
    return () => (clearTimeout(t), el?.removeEventListener("input", typed));
  }, [shown]);
  useEffect(() => { if (!off) hide(); }, [off]);

  // The talk key: held, it says the same; let go, the cursor is in the box (sooner, the held key would write there). A press
  // of the mouse meanwhile is another use of Space, dragging the page.
  const now = useRef({ keys, box, say, hide });
  now.current = { keys, box, say, hide };
  useEffect(() => {
    if (!off) return;
    let wait: ReturnType<typeof setTimeout> | undefined, held = false;
    const end = () => (clearTimeout(wait), (wait = undefined), (held = false));
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || typingIn(e.target) || (e.target as Element | null)?.closest?.(CONTROL) || !now.current.keys.includes(comboOf(e))) return;
      end();
      wait = setTimeout(() => {
        if (!now.current.box()) return;
        held = true;
        now.current.say();
      }, HELD_MS);
    };
    const up = (e: KeyboardEvent) => {
      if (held && now.current.keys.includes(comboOf(e))) {
        e.preventDefault();
        now.current.box()?.focus();
      }
      end();
    };
    const press = () => {
      if (held) now.current.hide();
      end();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("blur", end);
    return () => {
      end();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("blur", end);
    };
  }, [off]);

  // The empty box is there from the start: a screen reader reads out what comes into it. A new key: read again when asked again.
  const note = off && (
    <div ref={at} role="status" className="mic-note-at">
      {shown > 0 && <div key={shown} className="mic-note">{noSpeechWords(device!, admin).join(" ")}</div>}
    </div>
  );
  return { device, tell, note };
}
