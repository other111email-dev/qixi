/**
 * Over the message box: what isn't plain from the @ in it (Qixi Q0450). That a message is a note, that the called AI can't answer now and why,
 * that a second @ calls nobody, and how to get an AI for whoever has none. Nothing while all is as usual.
 */
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { openAccount } from "../account/account-open.ts";
import { openAddAi } from "../add-ai/open.ts";
import { plainError } from "../plain-error.ts";
import { usePhoneLayout } from "../shell/narrow.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { ADD_AI, type ChatAi } from "./AiPicker.tsx";
import { type Called, type ChatCalls, whoIsCalled } from "./at-call.ts";
import { boxText } from "./box-text.ts";
import { isChatCommand } from "./commands.ts";

const Say = ({ children, buttons }: { children: ReactNode; buttons?: ReactNode }) => (
  <div className="chat-consent chat-call" role="note" aria-label="Who answers">
    <p>{children}</p>
    {buttons && <div className="chat-actions">{buttons}</div>}
  </div>
);

interface Read { empty: boolean; command: boolean; c: Called }
/** What the words mean for this line, the same object until that is something else: a key that changes nothing here draws nothing here. */
function useRead(calls: ChatCalls): Read {
  const was = useRef<{ key: string; read: Read }>(undefined);
  return useSyncExternalStore(boxText.subscribe, () => {
    const text = boxText.get(), c = whoIsCalled(text, boxText.plain(), calls), read = { empty: !text.trim(), command: isChatCommand(c.words), c };
    const key = JSON.stringify([read.empty, read.command, c.note, c.ai, c.not, c.missing]);
    return was.current?.key === key ? was.current.read : (was.current = { key, read }).read;
  });
}

/** `settings`: opens the settings of this computer's own AI, for whoever has nothing else to choose. */
export function CallLine({ ai, settings }: { ai: ChatAi; settings?: (() => void) | undefined }) {
  // A phone's box is there while the chat isn't: only what is about the words stands over the drawing.
  const phone = usePhoneLayout(), seen = useSyncExternalStore(phoneSide.subscribe, () => phoneSide.get().chat);
  const [error, setError] = useState("");
  const { calls, mine, client } = ai, { empty, command, c } = useRead(calls);
  if (empty && phone && !seen) return null;
  if (!calls.known)
    return ai.missing === undefined ? null : <Say buttons={<button type="button" className="mini" onClick={ai.again}>Try again</button>}><strong>Which AIs you can use couldn't be loaded.</strong> {ai.missing}</Say>;
  const account = <button type="button" className="mini" onClick={() => openAccount("ais")}>Your account</button>;
  if (!command) {
    if (c.ai?.why !== undefined) {
      const s = mine?.server.find((x) => `server:${x.id}` === c.ai!.id), by = s?.by ?? "the server admin";
      return (
        <Say buttons={<>
          {account}
          {s?.use.full && !s.asked && client && <button type="button" className="mini" onClick={() => void client.call("ai.ask", { model: s.id }).then((m) => (ai.setMine(m), setError("")), (e: Error) => setError(plainError(e)))}>Ask {by} for more</button>}
          {s?.asked && <span className="muted" role="status">{by} has been asked.</span>}
        </>}>
          <strong>{c.ai.name} can't answer now:</strong> {c.ai.why.replace(/([^.?!])$/, "$1.")} {calls.ais.some((a) => !a.why) && "Another AI can: call it with @."}
          {error && <span className="error" role="alert"> {error}</span>}
        </Say>
      );
    }
    if (c.not !== undefined) return <Say>Only <strong>{c.ai!.name}</strong> gets this: a message goes to the first AI you call. {c.not} gets nothing.</Say>;
    if (c.missing !== undefined) return <Say><strong>{c.missing} can't be called here.</strong> So this is a note to yourself: no AI gets it.{calls.ais.length ? " Type @ to call one of yours." : ""}</Say>;
    if (c.note && !empty) return <Say><strong>A note to yourself.</strong> No AI gets it.{calls.ais.length ? " Type @ to call one." : ""}</Say>;
  }
  if (calls.primary || !empty) return null;
  if (!calls.ais.length)
    return (
      <Say buttons={<>
        <button type="button" className="primary" onClick={() => openAddAi()}>{ADD_AI}</button>
        {settings && <button type="button" className="mini" onClick={settings}>Model settings</button>}
      </>}>
        <strong>No AI yet.</strong> What you write here stays a note to yourself.
      </Say>
    );
  return <Say buttons={account}>{mine?.choice === "program" ? <><strong>Your coding agent answers in its own window, not here.</strong> </> : <><strong>No AI is picked for your chat.</strong> </>}Call one with @, or pick in Your account which one answers.</Say>;
}
