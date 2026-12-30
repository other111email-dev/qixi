/**
 * Whose AI answers this chat (Q0080, batch 49 item 11), the same in both apps: the server's AIs that are open
 * to this person with what is left of today, their own key or address, their own coding agent, or none. Its name
 * stands under the chat's box, and a click there opens and closes the list over the chat; an owner's model settings are below it. The session decides
 * all of it (`ai.mine`); nothing is kept in the browser, a key least of all.
 */
import { AI_SPAN_NAMES, type AiChoice, aiFullText, type AiMine, type AiOwnKind, type AiSpan, aiUntilText, type AiUse, type ChatStatus, type SessionClient } from "@zhinu/core";
import { type Dispatch, type FormEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { type AiFollower, followAi } from "./follow-ai.ts";
import { onAiList } from "../account/account-open.ts";
import { NO_CONNECTION, plainError } from "../plain-error.ts";
import { phoneLayout } from "../shell/narrow.ts";
import { phoneSide } from "../shell/phone-side.ts";
import { onChatStarts, openAddAi } from "../add-ai/open.ts";
import { Gemini, GEMINI_FREE } from "./Gemini.tsx";
import { geminiAway } from "./gemini-away.ts";
import { isOwner } from "./is-owner.ts";
import { IF_NONE, whereToSayYes } from "../kbs/NewHere.tsx";
import { useKbs } from "../kbs/kbs.ts";
import { isMyComputer, MyComputer, myComputerBrief, myComputerName, NewBrowser } from "./MyComputer.tsx";
import { OwnProgram } from "./OwnProgram.tsx";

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
  /** The short list, for a phone: the server's AIs, Gemini where it is set up or was begun (Q0210), and one's own agent for whoever has chosen it (it is set up on a computer). Another key of one's own needs the whole list. */
  short: AiShort[];
  /** While the chat can't answer: one of the server's AIs that could, to change to with the message in the box. */
  instead: AiShort | undefined;
  /** This chat goes on with another model of the person's Gemini key (Qixi Q0210), whose day isn't used up. */
  goOn(model: string): Promise<{ answers: boolean; why?: string }>;
}
export interface AiShort { label: string; /** In a few letters, beside a phone's box. */ brief?: string; on: boolean; /** Whether it can answer now; else why it wasn't chosen, for where it was asked for, or that the whole list is where it goes on. */ pick(): Promise<{ answers: boolean; why?: string; setUp?: boolean }> }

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
  useEffect(() => onChatStarts(() => setOpen(false)), []);
  // Opened when it becomes needed, and then left to the person: picking one doesn't close it before they are done.
  const needed = (!isOwner(client) && (missing !== undefined || (!!mine && needsList(mine)))) || (mine?.choice === "own:gemini" && !mine.ready);
  useEffect(() => {
    if (needed) setOpen(true);
  }, [needed]);
  // Asked for from somewhere else (Your account, "Add an AI…").
  useEffect(() => onAiList(() => setOpen(true)), []);
  // Back from Google's page on a phone that has loaded Qixi anew: the steps stand in the Chat window, which is another one then.
  const half = mine ? mine.choice === "own:gemini" && !mine.ready : undefined;
  useEffect(() => {
    if (half && phoneLayout() && geminiAway.out()) phoneSide.set({ chat: true });
    if (half === false) geminiAway.done();
  }, [half]);
  // Closed by the person, the chat or the list: then they aren't on their way any more, and it doesn't open by itself again.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (half && wasOpen.current && !open) geminiAway.done();
    wasOpen.current = open;
  }, [open, half]);
  useEffect(() => {
    if (!half) return;
    let was = phoneSide.get().chat;
    return phoneSide.subscribe(() => {
      const is = phoneSide.get().chat;
      if (was && !is) geminiAway.done();
      was = is;
    });
  }, [half]);
  const one = (label: string, choice: AiChoice): AiShort => ({ label, on: mine?.choice === choice, pick: async () => (!client ? { answers: false } : client.call("ai.choose", { choice }).then((m) => (setMine(m), { answers: m.ready, ...(choice === "own:gemini" && !m.ready ? { setUp: true } : {}) }), (e: Error) => {
      const why = plainError(e);
      return { answers: false, why: why === NO_CONNECTION ? `Not chosen. ${why}` : why };
    })) });
  const short = !mine ? [] : [...mine.server.map((s) => one(`${s.name}${s.use.full ? " (used up)" : ""}`, `server:${s.id}`)), ...(mine.own.gemini || mine.choice === "own:gemini" ? [one(mine.own.gemini ? "Gemini" : GEMINI_FREE, "own:gemini")] : []), ...(mine.connect?.has ? [{ ...one(myComputerName({ ...mine, choice: isMyComputer(mine.choice) ? mine.choice : "connect", ready: true }), isMyComputer(mine.choice) ? mine.choice : "connect"), brief: myComputerBrief(mine) }] : []), ...(mine.connectNew ? [{ label: "My computer", on: isMyComputer(mine.choice), pick: async () => ({ answers: false, why: `My computer doesn't answer here yet: this browser is new. ${whereToSayYes(kbs)} ${kbs?.provenAt ? "Or sign in here with an account you added before: Manage AIs… shows how." : IF_NONE}` }) }] : []), ...(mine.choice === "program" ? [one("My own coding agent", "program")] : [])];
  const could = mine && !mine.ready ? mine.server.find((s) => !s.use.full) : undefined;
  const instead = could && one(could.name, `server:${could.id}`);
  const goOn: ChatAi["goOn"] = async (model) => (!client ? { answers: false, why: NO_CONNECTION } : client.call("ai.own.set", { kind: "gemini", model }).then((m) => (setMine(m), { answers: m.ready }), (e: Error) => ({ answers: false, why: plainError(e) })));
  return { goOn, status, setStatus, mine, setMine, missing, again, open, setOpen, short, instead };
}

/** Whether this person's chat has an AI to ask now: what they chose from the server's or their own, or this computer's own setting. */
export async function chatHasAi(client: Pick<Client, "call">): Promise<boolean> {
  const mine = await client.call("ai.mine", {}).catch(() => undefined);
  if (mine && mine.choice !== "computer") return mine.ready;
  return client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false);
}

/** What the chat's first words add for someone whose AI isn't this computer's own setting: how to get one. undefined: they have one, or nobody knows yet. */
export function noAiWords(mine: AiMine | undefined): string | undefined {
  if (mine?.choice === "program") return `**You chat in your own coding agent, not here:** it works in this Qixi with you. This box needs ${mine.server.length ? "a server AI" : "an AI on this server"} or a key of your own. To choose or add one, ${phoneLayout() ? "tap the button beside the message box" : `click **${aiName(mine)}** under the message box`}.`;
  if (!mine || mine.ready || mine.choice === "computer") return undefined;
  if (isMyComputer(mine.choice) && mine.connect?.has) return `**${mine.connect.why ?? "Your computer isn't connected. Is it on and awake?"}** Or choose another AI: ${phoneLayout() ? "tap the button beside the message box" : `click **${aiName(mine)}** under the message box`}.`;
  if (isMyComputer(mine.choice) && mine.connectNew) return `**My computer doesn't answer here yet: this browser is new.** The list at the top of this chat says how to change that. Or choose another AI there.`;
  return `**Your chat has no AI ${mine.gone === undefined ? "yet" : "now"}.** Choose one in the list at the top of this chat (${phoneLayout() ? "or beside the message box" : `**${CHOOSE}** under the message box opens and closes it`}): ${mine.server.length ? "one of this server's, or " : ""}**${ADD_AI}** for one of your own: Gemini, ChatGPT, Claude, GitHub Copilot or another.${mine.computer || mine.server.length ? "" : " Or ask whoever invited you to open one of theirs to you."} Everything else works without one.`;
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
export function AiChoiceList({ client, ai, first }: { client: Client; ai: ChatAi; /** A first thing to ask, for somebody whose Gemini has just been set up. */ first?: string }) {
  if (ai.mine && ai.mine.computer && !ownerPicks(ai.mine)) return <JustAdd />;
  if (ai.mine) return <AiPicker client={client} mine={ai.mine} set={ai.setMine} first={first} close={() => ai.setOpen(false)} />;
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

function AiPicker({ client, mine, set, first, close }: { client: Client; mine: AiMine; set(m: AiMine): void; first?: string | undefined; close(): void }) {
  const [error, setError] = useState("");
  const act = (p: Promise<AiMine>) => void p.then((m) => (set(m), setError("")), (e: Error) => setError(plainError(e)));
  // Chosen in a browser that is new, it says what to do, and the choice stays: it holds for the person's other browsers too.
  const [asked, setAsked] = useState(false), isNew = !!mine.connectNew && (asked || isMyComputer(mine.choice));
  const go = (choice: AiChoice) => {
    setAsked(choice === "connect" && !!mine.connectNew);
    if (choice !== "connect" || !mine.connectNew) act(client.call("ai.choose", { choice }));
  };
  const now = mine.server.find((s) => `server:${s.id}` === mine.choice);
  const other = mine.server.find((s) => s !== now && !s.use.full);
  const by = now?.by ?? mine.server[0]?.by;
  // One of their own that is set up, or was begun here; the others are behind "Add an AI…" (Q0320).
  const has = (k: AiOwnKind) => !!mine.own[k] || mine.choice === `own:${k}`;
  const owner = mine.computer, whose = by && by === client.hello.access?.person ? "your" : `${by ?? "the server admin"}'s`;
  return (
    <div className="chat-settings" role="group" aria-label="Which AI answers">
      <label>
        AI
        <select data-kept aria-label="AI" value={isNew || isMyComputer(mine.choice) ? "connect" : mine.choice} onChange={(e) => (e.target.value === "add" ? openAddAi() : go(e.target.value as AiChoice))}>
          {(mine.server.length > 0 || mine.gone !== undefined) && (
            <optgroup label="From this server">
              {mine.server.map((s) => <option key={s.id} value={`server:${s.id}`}>Server AI: {s.name}</option>)}
              {mine.gone !== undefined && <option value={mine.choice} disabled>Server AI: {mine.gone} (not open to you now)</option>}
            </optgroup>
          )}
          <optgroup label="Your own">
            {has("gemini") && <option value="own:gemini">{mine.own.gemini ? "Gemini, my key" : GEMINI_FREE}</option>}
            {mine.computer && <option value="computer">{mine.hosted ? "This server's own" : "This computer's own"}, as set below</option>}
            {has("anthropic") && <option value="own:anthropic">Anthropic API, my key</option>}
            {has("compat") && <option value="own:compat">OpenAI-compatible, my key</option>}
            {(mine.connect?.has || mine.connectNewHas || isMyComputer(mine.choice)) && <option value="connect">My computer (Codex, Antigravity)</option>}
            {(!owner || mine.programs || mine.choice === "program") && <option value="program">My own coding agent (Claude Code, Codex…)</option>}
          </optgroup>
          <option value="none">No AI</option>
          <option value="add">{ADD_AI}</option>
        </select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {asked && isNew && !isMyComputer(mine.choice) && <NewBrowser />}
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
            <button type="button" className="mini" onClick={() => openAddAi()}>Use my own…</button>
            {now.asked ? <span className="muted" role="status">{by ?? "The server admin"} has been asked.</span> : <button type="button" className="mini" onClick={() => act(client.call("ai.ask", { model: now.id }))}>Ask {by ?? "the server admin"} for more</button>}
          </div>
        </Note>
      )}
      {mine.gone !== undefined && <Note title="This server AI isn't open to you now.">Choose another above, or use your own. Everything else in Qixi works as before.</Note>}
      {(mine.choice === "own:anthropic" || mine.choice === "own:compat") && <OwnKey key={mine.choice} kind={mine.choice === "own:compat" ? "compat" : "anthropic"} client={client} mine={mine} set={set} />}
      {mine.choice === "own:gemini" && <Gemini client={client} mine={mine} set={set} first={first} close={close} />}
      {isMyComputer(mine.choice) && <MyComputer client={client} mine={mine} set={set} />}
      {mine.choice === "program" && <OwnProgram client={client} owner={owner} others={owner || mine.server.length > 0} />}
      {mine.choice === "none" && (
        <>
          <p className="muted">Drawing, simulating and everything else works as before.</p>
          <div className="chat-actions">
            <button type="button" className="primary" onClick={() => openAddAi()}>{ADD_AI}</button>
          </div>
        </>
      )}
    </div>
  );
}

function Note({ title, children }: { title: string; children: ReactNode }) {
  return <div className="chat-consent" role="note"><strong>{title}</strong><div>{children}</div></div>;
}

/** A person's own key or address: typed once, checked, never shown again. */
function OwnKey({ kind, client, mine, set }: { kind: AiOwnKind; client: Client; mine: AiMine; set(m: AiMine): void }) {
  const own = mine.own[kind];
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(own?.baseUrl ?? "");
  const [model, setModel] = useState("");
  const [askModel, setAskModel] = useState(false);
  const [keep, setKeep] = useState(false);
  const [changing, setChanging] = useState(!own);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = (p: Promise<AiMine>, after?: () => void) => {
    setBusy(true);
    p.then((m) => (set(m), setError(""), after?.()), (e: Error) => {
      setError(plainError(e));
      if (/type the model's name/.test(e.message)) setAskModel(true);
    }).finally(() => setBusy(false));
  };
  const use = (e: FormEvent) => {
    e.preventDefault();
    send(client.call("ai.own.set", { kind, ...(key ? { key } : {}), ...(kind === "compat" ? { baseUrl: address } : {}), ...(model ? { model } : {}), keep }), () => (setKey(""), setChanging(false)));
  };
  return (
    <div className="chat-consent" role="group" aria-label={kind === "compat" ? "Your own model" : "Your own Anthropic key"}>
      <strong>{kind === "compat" ? "Your own model" : "Your own Anthropic key"}</strong>
      {own && (
        <label>
          Model
          {own.models.length ? (
            <select data-kept aria-label="Model" value={own.model} disabled={busy} onChange={(e) => send(client.call("ai.own.set", { kind, model: e.target.value }))}>
              {!own.models.some((m) => m.id === own.model) && <option value={own.model}>{own.model}</option>}
              {own.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          ) : <span>{own.model}</span>}
        </label>
      )}
      {changing ? (
        <form onSubmit={use}>
          {kind === "compat" && <input aria-label="Address of the model" placeholder="Its address, https://…" value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} />}
          <input type="password" autoComplete="off" aria-label="Your API key" placeholder="Your API key" value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} />
          {askModel && <input aria-label="The model's name" placeholder="The model's name" value={model} onChange={(e) => setModel(e.target.value)} spellCheck={false} />}
          <div className="chat-actions">
            <button type="button" className={`chip${keep ? "" : " on"}`} aria-pressed={!keep} onClick={() => setKeep(false)}>Until I sign out</button>
            <button type="button" className={`chip${keep ? " on" : ""}`} aria-pressed={keep} onClick={() => setKeep(true)}>Keep it on this server</button>
            <button type="submit" className="primary" disabled={busy || (kind === "compat" ? !address.trim() : !key.trim())}>{busy ? "Checking…" : "Use it"}</button>
            {own && <button type="button" className="mini" onClick={() => setChanging(false)}>Cancel</button>}
          </div>
        </form>
      ) : (
        <div className="chat-actions">
          <button type="button" className="mini" onClick={() => (setKeep(!!own?.kept), setChanging(true))}>Change…</button>
          <button type="button" className="mini" disabled={busy} onClick={() => send(client.call("ai.own.remove", { kind }), () => setChanging(true))}>Remove</button>
        </div>
      )}
      {own?.unchecked && !changing && <p className="muted" role="status">Whether this key works couldn't be checked: its service doesn't say. The first answer will show it.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted">
        For your chats only, and {(changing ? keep : own?.kept) ? "kept on this server until you remove it: a full backup of the server holds it too" : "forgotten when you sign out"}. Whoever runs this server could read it.
        {kind === "anthropic" && mine.anthropicAt ? ` This server sends it to ${mine.anthropicAt}, not to Anthropic itself: its owner set that.` : ""}
        {kind === "compat" ? " An address on this server or on its home network can't be used." : ""}
      </p>
    </div>
  );
}
