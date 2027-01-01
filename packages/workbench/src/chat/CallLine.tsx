/**
 * Over the message box: what isn't plain from the @ in it (Qixi Q0450). That a message is a note, that the called AI can't answer now and why,
 * who answers in which order when several are called, and how to get an AI for whoever has none. Nothing while all is as usual.
 */
import { type ReactNode, useRef, useState, useSyncExternalStore } from "react";
import { openAccount } from "../account/account-open.ts";
import { openAddAi } from "../add-ai/open.ts";
import { plainError } from "../plain-error.ts";
import { usePhoneLayout } from "../shell/narrow.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { ADD_AI, type ChatAi } from "./AiPicker.tsx";
import { type CallAi, type Called, calledKey, type ChatCalls, isHere, whoIsCalled } from "./at-call.ts";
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
    const key = `${read.empty} ${read.command} ${calledKey(c)}`;
    return was.current?.key === key ? was.current.read : (was.current = { key, read }).read;
  });
}

const names = (l: readonly CallAi[]): string => (l.length > 1 ? `${l.slice(0, -1).map((a) => a.name).join(", ")} and ${l.at(-1)!.name}` : l[0]!.name);
const whoListens = (l: readonly CallAi[]): string => {
  const later = l.filter((a) => !a.own!.listens);
  return !later.length ? (l.length > 1 ? "They listen now." : "It listens now.") : `${names(later)} do${later.length > 1 ? "n't" : "esn't"} listen now: it waits until ${later.length > 1 ? "they look" : "it looks"}.`;
};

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
    if (c.own) {
      const [one, more] = c.own;
      // The default one, and it listens: all is as usual.
      if (!more && one!.id === calls.primary?.id && (empty || one!.own!.listens)) return null;
      if (more) return <Say><strong>{names(c.own)}</strong> each get this in a window of their own, and are told who else got it. {whoListens(c.own)}</Say>;
      return <Say><strong>{one!.name}</strong> gets this in its own window, with what you wrote to it here before and nothing else from this chat. {one!.own!.listens ? "It listens now." : "It doesn't listen now: this waits here until it looks, and until then you can take it back."}</Say>;
    }
    if (c.cant) {
      const s = mine?.server.find((x) => `server:${x.id}` === c.cant!.id), by = s?.by ?? "the server admin";
      return (
        <Say buttons={<>
          {account}
          {s?.use.full && !s.asked && client && <button type="button" className="mini" onClick={() => void client.call("ai.ask", { model: s.id }).then((m) => (ai.setMine(m), setError("")), (e: Error) => setError(plainError(e)))}>Ask {by} for more</button>}
          {s?.asked && <span className="muted" role="status">{by} has been asked.</span>}
        </>}>
          <strong>{c.cant.name} can't answer now:</strong> {c.cant.why!.replace(/([^.?!])$/, "$1.")} {calls.ais.some((a) => !a.why && !a.own) && "Another AI can: call it with @."}
          {error && <span className="error" role="alert"> {error}</span>}
        </Say>
      );
    }
    const not = c.not !== undefined && <> {c.not} can't be called here and gets nothing.</>;
    const here = c.ais.filter(isHere), own = c.ais.filter((a) => a.own);
    if (own.length)
      return <Say><strong>{here.map((a) => a.name).join(", then ")}</strong> answer{here.length > 1 ? " here in this order" : "s here"}. <strong>{names(own)}</strong> get{own.length > 1 ? "" : "s"} it at the same time, in {own.length > 1 ? "windows of their" : "a window of its"} own: your words, and no pictures. Each is told who else got it. {whoListens(own)}{not}</Say>;
    if (c.ais.length > 1) {
      // An AI on their own computer is told nothing that others said.
      const alone = c.ais.slice(1).filter((a) => a.id.startsWith("connect"));
      return <Say><strong>{c.ais.map((a) => a.name).join(", then ")}</strong> answer in this order. Each sees the answers before its own{alone.length ? `, but not ${alone.map((a) => a.name).join(" and ")}: only your words go to your computer` : ""}.{not}</Say>;
    }
    if (not) return <Say>Only <strong>{c.ais[0]!.name}</strong> gets this.{not}</Say>;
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
  // One that they can call, only none answers by itself: the box and the chat's first words say so already (Ben, 2026-12-31).
  return null;
}
