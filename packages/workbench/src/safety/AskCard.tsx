/**
 * Asked once before the first message to an AI service, and before one first writes in a shared room (Qixi Q0420). The message stands in the
 * box meanwhile: OK sends what is there then, Not now leaves it.
 */
import type { Asked } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import { plainError } from "../plain-error.ts";
import { isAgent, type SafetyClient, safetyChanged, sayOk } from "./safety-host.ts";

export function AskCard({ asked, safety, onOk, onNo }: { asked: Asked; safety: Pick<SafetyClient, "call" | "rulesLater">; onOk(): void; onNo(): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), card = useRef<HTMLDivElement>(null);
  useEffect(() => void card.current?.scrollIntoView?.({ block: "nearest" }), []);
  const ok = () => {
    setBusy(true);
    sayOk(safety, asked).then(() => (safetyChanged(), onOk()), (e: Error) => (setBusy(false), setError(plainError(e))));
  };
  const ai = "ai" in asked ? asked.ai : undefined, agent = !!ai && isAgent(ai), own = agent && ai.name.startsWith("your ");
  return (
    <div ref={card} className="chat-consent" role="group" aria-label={ai ? `Send to ${ai.name}?` : "Rules for writing to others"} data-testid="ask-card">
      {ai ? (
        <p>
          <strong>{agent ? `This would go to ${ai.name}` : `Your messages would go to ${ai.name}`}</strong>{ai.way ? ` (${ai.way})` : ""}. {agent
            ? `When you call ${own ? "it" : "them"} in a room, ${own ? "it gets" : "they get"} your message with its files, and may read what else is written there.${own ? " Called in your own chat, it gets only what you write to it there." : ""}`
            : "It gets what you write and attach, this chat so far, and what it looks up in your designs to answer."}{" "}
          Qixi asks this once. You can take it back in Your account.{!safety.rulesLater && <> <a href="/privacy" target="_blank" rel="noopener">Privacy</a></>}
        </p>
      ) : (
        <p>
          <strong>Before you write to others:</strong> no harassment, hate, sexual content, spam or other people's private data. Everybody in the room reads it, and so may their agents. Server admins act on reports. <a href="/terms" target="_blank" rel="noopener">All the rules</a>
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="chat-settings-actions">
        <button type="button" className="primary" disabled={busy} onClick={ok}>OK</button>
        <button type="button" disabled={busy} onClick={onNo}>Not now</button>
      </div>
    </div>
  );
}
