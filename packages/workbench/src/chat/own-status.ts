/**
 * How this computer's own AI is (chat.json), for whoever may use it: apart from the AI that is chosen now, whose words `chat.status`
 * has otherwise (Q0370). While it is the chosen one, `known` says it already: no question more when a page opens (batch 41 v1), only
 * when the list does. Asked again when something about the AIs changed, when its settings were saved, and when the page is seen again.
 */
import type { AiMine, ChatStatus, SessionClient } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";

const SAVED = "qixi-own-model-saved", CHECK_MS = 1500;
export const ownModelSaved = (): void => void window.dispatchEvent(new Event(SAVED));
export const onOwnModelSaved = (f: () => void): (() => void) => (window.addEventListener(SAVED, f), () => window.removeEventListener(SAVED, f));

/** `follows`: whoever asks has the chosen AI's status too (`known`, once it is there). */
export function useOwnStatus(client: Pick<SessionClient, "call"> | undefined, mine: AiMine | undefined, open = false, follows = false, known?: ChatStatus): ChatStatus | undefined {
  const [status, setStatus] = useState<ChatStatus>(), has = !!mine?.computer, asked = useRef(false), saysSo = follows && mine?.choice === "computer";
  useEffect(() => {
    if (!client || !has || (saysSo && !open && !asked.current)) return;
    asked.current = true;
    let live = true, t: ReturnType<typeof setTimeout> | undefined;
    const look = () => void client.call("chat.status", { computer: true }).then((s) => {
      if (!live) return;
      setStatus(s);
      clearTimeout(t);
      // It answers at once and looks for Claude Code meanwhile (Q0054).
      if (s.claudeCode.checking) t = setTimeout(look, CHECK_MS);
    }, () => undefined);
    look();
    window.addEventListener("focus", look);
    window.addEventListener(SAVED, look);
    return () => ((live = false), clearTimeout(t), window.removeEventListener("focus", look), window.removeEventListener(SAVED, look));
  }, [client, has, mine, open, saysSo]);
  return has ? status ?? (saysSo ? known : undefined) : undefined;
}
