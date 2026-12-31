/**
 * Which AIs a person's chat has (Q0080), the same in both apps: each is called with an @ (Q0450, at-call.ts), and "Your account" has the one
 * that the box fills in. Its name stands under the chat's box; a click there opens that page. The session decides all of it (`ai.mine`);
 * nothing is kept in the browser.
 */
import { AI_SPAN_NAMES, type AiChoice, aiFullText, type AiMine, type AiSpan, aiUntilText, type AiUse, type ChatStatus, type SessionClient } from "@zhinu/core";
import { type Dispatch, type ReactNode, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AiFollower, followAi } from "./follow-ai.ts";
import { chatAis, ownAiName } from "../account/ais.ts";
import { NO_CONNECTION, plainError } from "../plain-error.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { onChatStarts, openAddAi } from "../add-ai/open.ts";
import { type ChatCalls, chatCalls } from "./at-call.ts";
import { isMyComputer, myComputerName, NewBrowser } from "./MyComputer.tsx";
import { useOwnPrograms, usePrograms } from "./programs.ts";
import { onOwnModelSaved, useOwnStatus } from "./own-status.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;

export interface ChatAi {
  status: ChatStatus | undefined;
  setStatus(s: ChatStatus): void;
  mine: AiMine | undefined;
  setMine(m: AiMine): void;
  /** `mine` can't be had: why. */
  missing: string | undefined;
  again(): void;
  /** The settings of this computer's own AI are open over the chat, for whoever has only that (`ownerPicks`). */
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  /** Who can be called with an @. */
  calls: ChatCalls;
  client: Client | undefined;
  /** This chat goes on with another model of the person's Gemini key (Qixi Q0210), whose day isn't used up. */
  goOn(model: string): Promise<{ answers: boolean; why?: string }>;
}

/** The chat's status and what this person may choose from and uses now, followed as they change. */
export function useChatAi(client: Client | undefined, failed?: (e: Error) => void): ChatAi {
  const [missing, setMissing] = useState<string>();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<ChatStatus>();
  const [mine, show] = useState<AiMine>();
  const on = useRef<AiFollower>(undefined), fail = useRef(failed);
  fail.current = failed;
  useEffect(() => {
    if (!client) return;
    setMissing(undefined);
    const f = (on.current = followAi(client, { status: setStatus, mine: (m) => (show(m), setMissing(undefined)), failed: (e) => fail.current?.(e), missing: (e) => setMissing(plainError(e)) }));
    return f.stop;
  }, [client]);
  const setMine = useCallback((m: AiMine) => on.current?.set(m), []);
  const again = useCallback(() => on.current?.again(), []);
  // Its settings are in another window than the chat (Q0370).
  useEffect(() => onOwnModelSaved(again), [again]);
  useEffect(() => onChatStarts(() => setOpen(false)), []);
  // Agents with a window of their own are in the person's list of programs only. One may connect while the list is open.
  const [programs] = usePrograms(client, mine, open);
  const own = useOwnStatus(client, mine, open, true, status), theirs = useOwnPrograms(client, programs), calls = useMemo(() => chatCalls(mine, mine ? chatAis(mine, programs, own) : [], own, theirs), [mine, programs, own, theirs]);
  // Whether it can answer, whichever is the chosen one.
  const goOn: ChatAi["goOn"] = async (model) => (!client ? { answers: false, why: NO_CONNECTION } : client.call("ai.own.set", { kind: "gemini", model }).then((m) => (setMine(m), { answers: !!m.own.gemini && !m.own.gemini.over }), (e: Error) => ({ answers: false, why: plainError(e) })));
  return { goOn, status, setStatus, mine, setMine, missing, again, open, setOpen, calls, client };
}

/** Whether this person's chat has an AI to ask now: what they chose from the server's or their own, or this computer's own setting. */
export async function chatHasAi(client: Pick<Client, "call">): Promise<boolean> {
  const mine = await client.call("ai.mine", {}).catch(() => undefined);
  if (mine && mine.choice !== "computer") return mine.ready;
  return client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false);
}

/** What the chat's first words add for someone whose AI isn't this computer's own setting: how to get one. undefined: they have one, or nobody knows yet. */
export function noAiWords(mine: AiMine | undefined): string | undefined {
  const account = phoneLayout() ? "☰, then **Your account**" : "**Your account**";
  if (mine?.choice === "program") return `**Your coding agent works in its own window,** in this Qixi with you. Call it here with @ and its name, and its answer comes into this chat. What you write without an @ stays a note to yourself. To have another AI answer here, pick it in ${account}.`;
  if (!mine || mine.ready || mine.choice === "computer") return undefined;
  if (isMyComputer(mine.choice) && mine.connect?.has) return `**${mine.connect.why ?? "Your computer isn't connected. Is it on and awake?"}** Or call another AI with @, or pick another in ${account}.`;
  if (isMyComputer(mine.choice) && mine.connectNew) return `**My computer doesn't answer here yet: this browser is new.** How to change that is in ${account}. Another AI can be picked there too.`;
  if (mine.server.length) return `**No AI is picked for your chat${mine.gone === undefined ? "" : " now"}.** Call one with @, or pick in ${account} which one answers. Everything else works without one.`;
  return `**Your chat has no AI ${mine.gone === undefined ? "yet" : "now"}.** **${ADD_AI}** adds one of your own: Gemini, ChatGPT, Claude, GitHub Copilot or another.${mine.computer ? "" : " Or ask whoever invited you to open one of theirs to you."} Everything else works without one.`;
}
export const ADD_AI = "Add an AI…";
/** Somebody who may look and not change: the first words offer them no edits. */
export const looksOnly = (client: Pick<Client, "hello"> | undefined): boolean => client?.hello.access?.level === "viewer";

const SPAN_CREDITS: Record<AiSpan, string> = { h5: "these 5 hours'", day: "today's", week: "this week's", month: "this month's" };

/** How much of the nearest limit is used, as a bar and in words. */
export function UseBar({ use, words }: { use: AiUse; words?: boolean }) {
  if (!use.part && !use.full) return null;
  const n = use.full ? 100 : Math.min(99, Math.floor(use.part!.of * 100));
  const span = use.part?.span;
  return (
    <span className={`use-bar${use.full ? " full" : ""}`} title={span ? `${AI_SPAN_NAMES[span]}: ${n}% used` : `${n}% used`}>
      <span className="use-bar-track" aria-hidden="true"><i style={{ width: `${n}%` }} /></span>
      <span>{n}%{words ? (span ? ` of ${SPAN_CREDITS[span]} credits used` : " used") : ""}</span>
    </span>
  );
}

const nameOf = (c: AiChoice, mine: AiMine) =>
  c === "own:anthropic" ? "Your own Anthropic key" : c === "own:compat" ? "Your own model" : c === "own:gemini" ? "Gemini" : c === "program" ? "Your own coding agent" : isMyComputer(c) ? "My computer" : c === "none" ? "No AI" : c === "computer" ? ownAiName(mine) : `Server AI: ${mine.server.find((s) => `server:${s.id}` === c)?.name ?? mine.gone ?? ""}`;
/** Whether an owner's model settings begin with this list: elsewhere the form below it is all there is to choose. */
export const ownerPicks = (mine: AiMine): boolean => !!mine.hosted || !!mine.programs || mine.server.length > 0 || mine.choice !== "computer";
/** What stands under the box while there is no AI. */
export const CHOOSE = "Choose an AI";
/** The chosen AI's name, for the line under the chat's box, with how much of a limit is used; none, or not usable: that there is one to choose. */
export function aiName(mine: AiMine): string {
  if (isMyComputer(mine.choice) && mine.connect?.has) return myComputerName(mine);
  if (!mine.ready && mine.choice !== "program") return CHOOSE;
  const use = mine.server.find((s) => `server:${s.id}` === mine.choice)?.use;
  return `${nameOf(mine.choice, mine)}${use?.full ? " · used up" : use?.part ? ` · ${Math.min(99, Math.floor(use.part.of * 100))}% used` : ""}`;
}
/** What an empty message box says where it fills in no AI; undefined: it does. `none`: commands that need no AI. */
export const noteHint = (c: ChatCalls, none: string): string | undefined => (!c.known || c.primary ? undefined : `A note to yourself${c.ais.length ? ", or @ to call an AI" : ""}. ${none} need no AI`);

/** Over the settings of this computer's own AI, for whoever has only that. */
export function JustAdd() {
  return (
    <div className="chat-over-head" role="group" aria-label="Add an AI">
      <div className="chat-actions"><button type="button" className="mini" onClick={() => openAddAi()}>{ADD_AI}</button></div>
    </div>
  );
}

/** In "Your account", under which AI answers: what there is to know of that one, and to do. */
export function AboutChosen({ client, mine, set, busy }: { client: Pick<Client, "call" | "hello">; mine: AiMine; set(p: Promise<AiMine>): void; busy: boolean }) {
  const now = mine.server.find((s) => `server:${s.id}` === mine.choice), other = mine.server.find((s) => s !== now && !s.use.full);
  const by = now?.by ?? mine.server[0]?.by, whose = by && by === client.hello.access?.person ? "your" : `${by ?? "the server admin"}'s`;
  return (
    <>
      {now && <UseBar use={now.use} words />}
      {now && (
        <p className="muted">
          {now.goesTo ? `Your words go to ${now.goesTo}, on ${whose} key.` : `Your words stay on ${whose} machines.`}{!mine.computer && ` ${by ?? "The server admin"} sees how much you use. Chats are kept on this server, so whoever runs it could read them.`}
        </p>
      )}
      {now?.use.full && (
        <Note title={`${aiFullText(now.use.full, now.name).replace("You have", "You've")}.`}>
          <p>{now.use.full.span === "everyone" ? "It" : "Yours"} can be used again {aiUntilText(now.use.full)}.</p>
          <div className="chat-actions">
            {other && <button type="button" className="mini" disabled={busy} onClick={() => set(client.call("ai.choose", { choice: `server:${other.id}` }))}>Use Server AI: {other.name}</button>}
            {now.asked ? <span className="muted" role="status">{by ?? "The server admin"} has been asked.</span> : <button type="button" className="mini" disabled={busy} onClick={() => set(client.call("ai.ask", { model: now.id }))}>Ask {by ?? "the server admin"} for more</button>}
          </div>
        </Note>
      )}
      {mine.gone !== undefined && <Note title={`Server AI: ${mine.gone} isn't open to you now.`}>Pick another above. Everything else in Qixi works as before.</Note>}
      {isMyComputer(mine.choice) && (mine.connectNew ? <NewBrowser /> : !mine.ready && <p role="status">{mine.connect?.why ?? "Your computer isn't connected. Is it on and awake?"}</p>)}
      {mine.choice === "program" && <p className="muted">You chat with it in its own window. What it draws shows up here. You can also call it in Qixi's chat, with @ and its name; without an @, what you write there stays a note.</p>}
      {mine.choice === "none" && <p className="muted">What you write in the chat stays a note to yourself, until you call an AI with @. Drawing, simulating and everything else works as before.</p>}
    </>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return <div className="chat-consent" role="note"><strong>{title}</strong><div>{children}</div></div>;
}
