/**
 * Which AI answers this chat (Q0080, Q0370), the same in both apps: a list of what is ready in "Your account", and nothing to set up here.
 * Both come from `account/ais.ts`. Its name stands under the chat's box, and a click there opens and closes the list over the chat. The
 * session decides all of it (`ai.mine`); nothing is kept in the browser.
 */
import { AI_SPAN_NAMES, type AiChoice, aiFullText, type AiMine, type AiProgram, type AiSpan, aiUntilText, type AiUse, type ChatStatus, type SessionClient } from "@zhinu/core";
import { type Dispatch, type ReactNode, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { type AiFollower, followAi } from "./follow-ai.ts";
import { openAccount } from "../account/account-open.ts";
import { type AiPick, chatAis } from "../account/ais.ts";
import { NO_CONNECTION, plainError } from "../plain-error.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { onChatStarts, openAddAi } from "../add-ai/open.ts";
import { isOwner } from "./is-owner.ts";
import { IF_NONE, whereToSayYes } from "../kbs/NewHere.tsx";
import { useKbs } from "../kbs/kbs.ts";
import { isMyComputer, myComputerName, NewBrowser, pickedThere } from "./MyComputer.tsx";
import { REFRESH_MS } from "./OwnProgram.tsx";
import { onOwnModelSaved, useOwnStatus } from "./own-status.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;

/** Whether somebody who isn't an owner has to look at the list: their chat has no AI, or theirs is used up. One's own agent answers elsewhere. */
const needsList = (mine: AiMine): boolean => (!mine.ready && mine.choice !== "program" && !(isMyComputer(mine.choice) && mine.connect?.has)) || mine.server.some((s) => `server:${s.id}` === mine.choice && !!s.use.full);

export interface ChatAi {
  status: ChatStatus | undefined;
  setStatus(s: ChatStatus): void;
  mine: AiMine | undefined;
  setMine(m: AiMine): void;
  /** `mine` can't be had: why. */
  missing: string | undefined;
  again(): void;
  /** The list over the chat is open: from the start for somebody without an AI, else after a click on the AI's name under the box. */
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  /** What is ready to be picked, and with `why` what can't answer now (Q0370). */
  picks: AiPick[];
  /** The same for a phone's button, each with what a press does. */
  short: AiShort[];
  /** While the chat can't answer: one of the server's AIs that could, to change to with the message in the box. */
  instead: AiShort | undefined;
  /** This chat goes on with another model of the person's Gemini key (Qixi Q0210), whose day isn't used up. */
  goOn(model: string): Promise<{ answers: boolean; why?: string }>;
}
export interface AiShort { label: string; on: boolean; /** Whether it can answer now; else why it wasn't chosen, for where it was asked for. */ pick(): Promise<{ answers: boolean; why?: string }> }

/** The chat's status and what this person may choose from and uses now, followed as they change. */
export function useChatAi(client: Client | undefined, failed?: (e: Error) => void): ChatAi {
  const kbs = useKbs();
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
  // Opened when it becomes needed, and then left to the person: picking one doesn't close it before they are done.
  const needed = !isOwner(client) && (missing !== undefined || (!!mine && needsList(mine)));
  useEffect(() => {
    if (needed) setOpen(true);
  }, [needed]);
  // Agents with a window of their own are in the person's list of programs only. One may connect while the list is open.
  const [programs, setPrograms] = useState<AiProgram[]>(), has = !!mine?.programs;
  useEffect(() => {
    if (!client || !has) return;
    let live = true;
    const look = () => document.visibilityState === "visible" && void client.call("ai.programs", {}).then((r) => live && setPrograms(r.programs), () => undefined);
    look();
    window.addEventListener("focus", look);
    const t = open ? setInterval(look, REFRESH_MS) : undefined;
    return () => ((live = false), window.removeEventListener("focus", look), clearInterval(t));
  }, [client, has, mine, open]);
  const one = (label: string, choice: AiChoice): AiShort => ({ label, on: !!mine && pickedThere(mine) === choice, pick: async () => (!client ? { answers: false } : client.call("ai.choose", { choice }).then((m) => (setMine(m), { answers: m.ready }), (e: Error) => {
      const why = plainError(e);
      return { answers: false, why: why === NO_CONNECTION ? `Not chosen. ${why}` : why };
    })) });
  const own = useOwnStatus(client, mine, open, true, status), picks = mine ? chatAis(mine, programs, own) : [];
  const short = !mine ? [] : [...picks.filter((p) => !p.why).map((p) => one(p.label.replace(/^Server AI: /, ""), p.choice)), ...(mine.connectNewHas ? [{ label: "My computer", on: isMyComputer(mine.choice), pick: async () => ({ answers: false, why: `My computer doesn't answer here yet: this browser is new. ${whereToSayYes(kbs)} ${kbs?.provenAt ? "Or sign in here with an account you added before: Your account shows how." : IF_NONE}` }) }] : []), one("No AI", "none")];
  const could = mine && !mine.ready ? mine.server.find((s) => !s.use.full) : undefined;
  const instead = could && one(could.name, `server:${could.id}`);
  const goOn: ChatAi["goOn"] = async (model) => (!client ? { answers: false, why: NO_CONNECTION } : client.call("ai.own.set", { kind: "gemini", model }).then((m) => (setMine(m), { answers: m.ready }), (e: Error) => ({ answers: false, why: plainError(e) })));
  return { goOn, status, setStatus, mine, setMine, missing, again, open, setOpen, picks, short, instead };
}

/** Whether this person's chat has an AI to ask now: what they chose from the server's or their own, or this computer's own setting. */
export async function chatHasAi(client: Pick<Client, "call">): Promise<boolean> {
  const mine = await client.call("ai.mine", {}).catch(() => undefined);
  if (mine && mine.choice !== "computer") return mine.ready;
  return client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false);
}

/** What the chat's first words add for someone whose AI isn't this computer's own setting: how to get one. undefined: they have one, or nobody knows yet. */
export function noAiWords(mine: AiMine | undefined): string | undefined {
  if (mine?.choice === "program") return `**You chat in your own coding agent, not here:** it works in this Qixi with you. This box needs ${mine.server.length ? "a server AI" : "an AI on this server"} or a key of your own. To choose another, ${phoneLayout() ? "tap the button beside the message box" : `click **${aiName(mine)}** under the message box`}.`;
  if (!mine || mine.ready || mine.choice === "computer") return undefined;
  if (isMyComputer(mine.choice) && mine.connect?.has) return `**${mine.connect.why ?? "Your computer isn't connected. Is it on and awake?"}** Or choose another AI: ${phoneLayout() ? "tap the button beside the message box" : `click **${aiName(mine)}** under the message box`}.`;
  if (isMyComputer(mine.choice) && mine.connectNew) return `**My computer doesn't answer here yet: this browser is new.** The list at the top of this chat says how to change that. Or choose another AI there.`;
  return `**Your chat has no AI ${mine.gone === undefined ? "yet" : "now"}.** Choose one in the list at the top of this chat (${phoneLayout() ? "or beside the message box" : `**${CHOOSE}** under the message box opens and closes it`}). **${SET_UP}** there adds one of your own: Gemini, ChatGPT, Claude, GitHub Copilot or another.${mine.computer || mine.server.length ? "" : " Or ask whoever invited you to open one of theirs to you."} Everything else works without one.`;
}
export const ADD_AI = "Add an AI…";
/** From the chat to where AIs are added, changed and ended (Q0370). */
export const SET_UP = "Set up AIs…";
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
  c === "own:anthropic" ? "Your own Anthropic key" : c === "own:compat" ? "Your own model" : c === "own:gemini" ? "Gemini" : c === "program" ? "Your own coding agent" : isMyComputer(c) ? "My computer" : c === "none" ? "No AI" : c === "computer" ? (mine.hosted ? "This server's own" : "This computer's own") : `Server AI: ${mine.server.find((s) => `server:${s.id}` === c)?.name ?? mine.gone ?? ""}`;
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
/** What an empty message box says while its chat can't answer; undefined: it can. `none`: commands that need no AI. */
export const cantAnswer = (mine: AiMine | undefined, ready: boolean, none: string): string | undefined =>
  mine?.choice === "program" ? `You chat in your own coding agent, not here: this box needs a server AI or a key. ${none} need none` : ready ? undefined : mine && isMyComputer(mine.choice) && mine.connect?.has ? `${mine.connect.why ?? "Your computer isn't connected."} ${none} need no AI` : `First choose an AI, under this box. ${none} need none`;

/** The list over the chat, or that it can't be had. */
export function AiChoiceList({ client, ai }: { client: Client; ai: ChatAi }) {
  if (ai.mine && ai.mine.computer && !ownerPicks(ai.mine)) return <JustAdd />;
  if (ai.mine) return <AiPicker client={client} mine={ai.mine} picks={ai.picks} set={ai.setMine} />;
  if (ai.missing === undefined) return null;
  return (
    <div className="chat-settings" role="group" aria-label="Which AI answers">
      <div className="chat-consent" role="alert">
        <strong>Which AIs you can use couldn't be loaded.</strong>
        <p>{ai.missing}</p>
        <div className="chat-actions"><button type="button" className="mini" onClick={ai.again}>Try again</button></div>
      </div>
    </div>
  );
}

/** Over the model settings of whoever has a Qixi to themselves: that is all there is to choose there. */
function JustAdd() {
  return (
    <div className="chat-over-head" role="group" aria-label="Add an AI">
      <div className="chat-actions"><button type="button" className="mini" onClick={() => openAddAi()}>{ADD_AI}</button></div>
    </div>
  );
}

function AiPicker({ client, mine, picks, set }: { client: Client; mine: AiMine; picks: AiPick[]; set(m: AiMine): void }) {
  const [error, setError] = useState("");
  const act = (p: Promise<AiMine>) => void p.then((m) => (set(m), setError("")), (e: Error) => setError(plainError(e)));
  const go = (choice: AiChoice) => act(client.call("ai.choose", { choice }));
  const now = mine.server.find((s) => `server:${s.id}` === mine.choice), other = mine.server.find((s) => s !== now && !s.use.full);
  const by = now?.by ?? mine.server[0]?.by, owner = mine.computer, whose = by && by === client.hello.access?.person ? "your" : `${by ?? "the server admin"}'s`;
  // The one that is chosen stays in the list when it can't answer now, with that said; one that isn't there any more is no choice.
  const at = pickedThere(mine), ready = picks.filter((p) => !p.why), there = at === "none" || ready.some((p) => p.choice === at), known = picks.find((p) => p.choice === at);
  const away = there ? undefined : mine.gone !== undefined ? `Server AI: ${mine.gone} (not open to you now)` : known ? `${known.label} (${known.why})`
    : isMyComputer(at) ? (mine.connectNew ? "My computer (this browser is new)" : mine.connect?.has ? myComputerName(mine) : undefined) : undefined;
  return (
    <div className="chat-settings" role="group" aria-label="Which AI answers">
      <label>
        AI
        <select data-kept aria-label="AI" value={there || away ? at : ""} onChange={(e) => go(e.target.value as AiChoice)}>
          {!there && <option value={away ? at : ""} disabled>{away ?? CHOOSE}</option>}
          {ready.map((p) => <option key={p.choice} value={p.choice}>{p.label}</option>)}
          <option value="none">No AI</option>
        </select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {now && <UseBar use={now.use} words />}
      {now && (
        <p className="muted">
          {now.goesTo ? `Your words go to ${now.goesTo}, on ${whose} key.` : `Your words stay on ${whose} machines.`}{!owner && ` ${by ?? "The server admin"} sees how much you use. Chats are kept on this server, so whoever runs it could read them.`}
        </p>
      )}
      {now?.use.full && (
        <Note title={`${aiFullText(now.use.full, now.name).replace("You have", "You've")}.`}>
          <p>{now.use.full.span === "everyone" ? "It" : "Yours"} can be used again {aiUntilText(now.use.full)}.</p>
          <div className="chat-actions">
            {other && <button type="button" className="mini" onClick={() => go(`server:${other.id}`)}>Use Server AI: {other.name}</button>}
            {now.asked ? <span className="muted" role="status">{by ?? "The server admin"} has been asked.</span> : <button type="button" className="mini" onClick={() => act(client.call("ai.ask", { model: now.id }))}>Ask {by ?? "the server admin"} for more</button>}
          </div>
        </Note>
      )}
      {mine.gone !== undefined && <Note title="This server AI isn't open to you now.">Choose another above. Everything else in Qixi works as before.</Note>}
      {isMyComputer(mine.choice) && (mine.connectNew ? <NewBrowser /> : !mine.ready && <p role="status">{mine.connect?.why ?? "Your computer isn't connected. Is it on and awake?"}</p>)}
      {mine.connectNewHas && !isMyComputer(mine.choice) && <p className="muted">The AI on your computer isn't in this list yet: this browser is new. Your account says what to do.</p>}
      {mine.choice === "program" && there && <p className="muted">You chat with it in its own window. What it draws shows up here.</p>}
      {mine.choice === "none" && <p className="muted">Drawing, simulating and everything else works as before.</p>}
      <div className="chat-actions"><button type="button" className={ready.length ? "mini" : "primary"} onClick={() => openAccount("ais")}>{SET_UP}</button></div>
    </div>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return <div className="chat-consent" role="note"><strong>{title}</strong><div>{children}</div></div>;
}
