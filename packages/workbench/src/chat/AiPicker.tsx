/**
 * Whose AI answers this chat (Q0080, batch 49 item 11), the same in both apps: the server's AIs that are open
 * to this person with what is left of today, their own key or address, their own coding agent, or none. Its name
 * stands under the chat's box, and a click there opens and closes the list over the chat; an owner's model settings are below it. The session decides
 * all of it (`ai.mine`); nothing is kept in the browser, a key least of all.
 */
import { AI_SPAN_NAMES, type AiChoice, aiFullText, type AiMine, type AiOwnKind, type AiProgram, type AiSpan, aiUntilText, type AiUse, type ChatStatus, type SessionClient, kbAddress } from "@zhinu/core";
import { type Dispatch, type FormEvent, type ReactNode, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { AGENTS, type AgentId, agentKeyName, agentSteps } from "./agent-forms.ts";
import { type AiFollower, followAi } from "./follow-ai.ts";
import { isOwner } from "./is-owner.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;

/** Whether somebody who isn't an owner has to look at the list: their chat has no AI, or theirs is used up. One's own agent answers elsewhere. */
const needsList = (mine: AiMine): boolean => (!mine.ready && mine.choice !== "program") || mine.server.some((s) => `server:${s.id}` === mine.choice && !!s.use.full);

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
    const f = (on.current = followAi(client, { status: setStatus, mine: (m) => (show(m), setMissing(undefined)), failed: (e) => fail.current?.(e), missing: (e) => setMissing(e.message) }));
    return f.stop;
  }, [client]);
  const setMine = useCallback((m: AiMine) => on.current?.set(m), []);
  const again = useCallback(() => on.current?.again(), []);
  // Opened when it becomes needed, and then left to the person: picking one doesn't close it before they are done.
  const needed = !isOwner(client) && (missing !== undefined || (!!mine && needsList(mine)));
  useEffect(() => {
    if (needed) setOpen(true);
  }, [needed]);
  return { status, setStatus, mine, setMine, missing, again, open, setOpen };
}

/** Whether this person's chat has an AI to ask now: what they chose from the server's or their own, or this computer's own setting. */
export async function chatHasAi(client: Pick<Client, "call">): Promise<boolean> {
  const mine = await client.call("ai.mine", {}).catch(() => undefined);
  if (mine && mine.choice !== "computer") return mine.ready;
  return client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false);
}

/** What the chat's first words add for someone whose AI isn't this computer's own setting: how to get one. undefined: they have one, or nobody knows yet. */
export function noAiWords(mine: AiMine | undefined): string | undefined {
  if (mine?.choice === "program") return `**You chat in your own coding agent, not here:** it works in this Qixi with you. This box needs ${mine.server.length ? "a server AI" : "an AI on this server"} or a key of your own. To choose one, or to connect your agent, click **${aiName(mine)}** under the message box.`;
  if (!mine || mine.ready || mine.choice === "computer") return undefined;
  return `**Your chat has no AI ${mine.gone === undefined ? "yet" : "now"}.** Choose one in the list at the top of this chat (**${CHOOSE}** under the message box opens and closes it): ${mine.server.length ? "one of this server's, " : ""}a key of your own, or a coding agent of your own (Claude Code, Codex…).${mine.computer || mine.server.length ? "" : " Or ask whoever invited you to open one of theirs to you."} Everything else works without one.`;
}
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
  c === "own:anthropic" ? "Your own Anthropic key" : c === "own:compat" ? "Your own model" : c === "program" ? "Your own coding agent" : c === "none" ? "No AI" : c === "computer" ? (mine.hosted ? "This server's own" : "This computer's own") : `Server AI: ${mine.server.find((s) => `server:${s.id}` === c)?.name ?? mine.gone ?? ""}`;
/** Whether an owner's model settings begin with this list: elsewhere the form below it is all there is to choose. */
export const ownerPicks = (mine: AiMine): boolean => !!mine.hosted || !!mine.programs || mine.server.length > 0 || mine.choice !== "computer";
/** What stands under the box while there is no AI. */
export const CHOOSE = "Choose an AI";
/** The chosen AI's name, for the line under the chat's box, with how much of a limit is used; none, or not usable: that there is one to choose. */
export function aiName(mine: AiMine): string {
  if (!mine.ready && mine.choice !== "program") return CHOOSE;
  const use = mine.server.find((s) => `server:${s.id}` === mine.choice)?.use;
  return `${nameOf(mine.choice, mine)}${use?.full ? " · used up" : use?.part ? ` · ${Math.min(99, Math.floor(use.part.of * 100))}% used` : ""}`;
}
/** What an empty message box says while its chat can't answer; undefined: it can. `none`: commands that need no AI. */
export const cantAnswer = (mine: AiMine | undefined, ready: boolean, none: string): string | undefined =>
  mine?.choice === "program" ? `You chat in your own coding agent, not here: this box needs a server AI or a key. ${none} need none` : ready ? undefined : `First choose an AI, under this box. ${none} need none`;

/** The list over the chat, or that it can't be had. */
export function AiChoiceList({ client, ai }: { client: Client; ai: ChatAi }) {
  if (ai.mine) return <AiPicker client={client} mine={ai.mine} set={ai.setMine} />;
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

function AiPicker({ client, mine, set }: { client: Client; mine: AiMine; set(m: AiMine): void }) {
  const [error, setError] = useState("");
  const act = (p: Promise<AiMine>) => void p.then((m) => (set(m), setError("")), (e: Error) => setError(e.message));
  const go = (choice: AiChoice) => act(client.call("ai.choose", { choice }));
  const now = mine.server.find((s) => `server:${s.id}` === mine.choice);
  const other = mine.server.find((s) => s !== now && !s.use.full);
  const by = now?.by ?? mine.server[0]?.by;
  const owner = mine.computer, whose = by && by === client.hello.access?.person ? "your" : `${by ?? "the server admin"}'s`;
  return (
    <div className="chat-settings" role="group" aria-label="Which AI answers">
      <label>
        AI
        <select aria-label="AI" value={mine.choice} onChange={(e) => go(e.target.value as AiChoice)}>
          {(mine.server.length > 0 || mine.gone !== undefined) && (
            <optgroup label="From this server">
              {mine.server.map((s) => <option key={s.id} value={`server:${s.id}`}>Server AI: {s.name}</option>)}
              {mine.gone !== undefined && <option value={mine.choice} disabled>Server AI: {mine.gone} (not open to you now)</option>}
            </optgroup>
          )}
          <optgroup label="Your own">
            {mine.computer && <option value="computer">{mine.hosted ? "This server's own" : "This computer's own"}, as set below</option>}
            <option value="own:anthropic">Anthropic API, my key</option>
            <option value="own:compat">OpenAI-compatible, my key</option>
            {(!owner || mine.programs || mine.choice === "program") && <option value="program">My own coding agent (Claude Code, Codex…)</option>}
          </optgroup>
          <option value="none">No AI</option>
        </select>
      </label>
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
            <button type="button" className="mini" onClick={() => go("own:anthropic")}>Use my own…</button>
            {now.asked ? <span className="muted" role="status">{by ?? "The server admin"} has been asked.</span> : <button type="button" className="mini" onClick={() => act(client.call("ai.ask", { model: now.id }))}>Ask {by ?? "the server admin"} for more</button>}
          </div>
        </Note>
      )}
      {mine.gone !== undefined && <Note title="This server AI isn't open to you now.">Choose another above, or use your own. Everything else in Qixi works as before.</Note>}
      {(mine.choice === "own:anthropic" || mine.choice === "own:compat") && <OwnKey key={mine.choice} kind={mine.choice === "own:compat" ? "compat" : "anthropic"} client={client} mine={mine} set={set} />}
      {mine.choice === "program" && <OwnProgram client={client} owner={owner} />}
      {mine.choice === "none" && <Note title="No AI.">Drawing, simulating and everything else works as before.</Note>}
      {error && <p className="error" role="alert">{error}</p>}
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
      setError(e.message);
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
            <select aria-label="Model" value={own.model} disabled={busy} onChange={(e) => send(client.call("ai.own.set", { kind, model: e.target.value }))}>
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
        For your chats only, and {(changing ? keep : own?.kept) ? "kept on this server until you remove it or sign out everywhere: a full backup of the server holds it too" : "forgotten when you sign out"}. Whoever runs this server could read it.
        {kind === "anthropic" && mine.anthropicAt ? ` This server sends it to ${mine.anthropicAt}, not to Anthropic itself: its owner set that.` : ""}
        {kind === "compat" ? " An address on this server or on its home network can't be used." : ""}
      </p>
    </div>
  );
}

const REFRESH_MS = 5000;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** A person's own coding agent on their own computer: pick which, a key for it, and how that one is told; the key is shown once. */
function OwnProgram({ client, owner }: { client: Client; owner: boolean }) {
  const [list, setList] = useState<AiProgram[]>();
  const [agent, setAgent] = useState<AgentId>("claude");
  /** Why the list couldn't be asked; gone with the next answer. */
  const [lost, setLost] = useState("");
  const [made, setMade] = useState<{ id: string; key: string; url: string }>();
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const load = useCallback(() => client.call("ai.programs", {}).then((r) => (setList(r.programs), setLost("")), (e: Error) => setLost(e.message)), [client]);
  // Asked again while it can be seen: whether a program just connected is what somebody waits for here.
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  const connect = () => void client.call("ai.program.add", { name: agentKeyName(agent) }).then((r) => {
    setMade({ id: r.program.id, key: r.key, url: r.url ?? `${location.origin}${kbAddress("/mcp")}` });
    setCopied("");
    setError("");
    return load();
  }, (e: Error) => setError(e.message));
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(text), setError("")), () => setError("The browser didn't allow copying: select the text and copy it"));
  return (
    <div className="chat-consent" role="group" aria-label="Your own coding agent">
      <strong>Your own coding agent</strong>
      <p>You chat in that program, not in Qixi's box, and it works in this Qixi with you. It has to run on your own computer: its maker's cloud can't reach a Qixi at a private address.</p>
      <div className="chat-actions" role="group" aria-label="Which agent">
        {AGENTS.map((a) => <button key={a.id} type="button" className={`chip${agent === a.id ? " on" : ""}`} aria-pressed={agent === a.id} onClick={() => (setAgent(a.id), setCopied(""))}>{a.name}</button>)}
      </div>
      {made ? (
        <>
          {agentSteps(agent, made.url, made.key).map((s) => (
            <div key={s.say} className="agent-step">
              <p>{s.say}</p>
              {s.copy.map((c) => (
                <div key={c.label} className="agent-copy">
                  {c.lines ? <textarea readOnly rows={c.lines} wrap="off" value={c.text} aria-label={c.label} spellCheck={false} onFocus={(e) => e.target.select()} /> : <input readOnly value={c.text} aria-label={c.label} onFocus={(e) => e.target.select()} />}
                  <button type="button" className="mini" aria-label={`Copy: ${c.label}`} onClick={() => copy(c.text)}>{copied === c.text ? "Copied" : "Copy"}</button>
                </div>
              ))}
            </div>
          ))}
          <p>It is shown only now: the key in it lets a program work here as you, so give it to nobody.</p>
          <div className="chat-actions"><button type="button" className="mini" onClick={() => setMade(undefined)}>Done</button></div>
        </>
      ) : (
        <div className="chat-actions"><button type="button" className="primary" onClick={connect}>Make a key and show me how</button></div>
      )}
      {!!list?.length && (
        <ul className="people-list" aria-label="Your connected programs">
          {list.map((p) => (
            <li key={p.id} className="chat-actions">
              <span>{p.name} <span className="muted">{p.lastSeen ? `Last heard from ${when(p.lastSeen)}` : `Not heard from yet, made ${when(p.at)}`}</span></span>
              <button type="button" className="mini" onClick={() => void client.call("ai.program.end", { id: p.id }).then((r) => (setList(r.programs), setError(""), made?.id === p.id && setMade(undefined)), (e: Error) => setError(e.message))}>End</button>
            </li>
          ))}
        </ul>
      )}
      {(error || lost) && <p className="error" role="alert">{error || lost}</p>}
      <p className="muted">Its sign-in stays on your computer. {owner ? "You are the server admin, but it may do here only what an editor may: no settings, people or terminal, and not the instruments at the server." : "It may do here what you may."}</p>
    </div>
  );
}
