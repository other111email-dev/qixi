/**
 * Whose AI answers this chat (Q0080, batch 49 item 11), the same in both apps: the server's AIs that are open
 * to this person with what is left of today, their own key or address, their own Claude Code, or none. Everyone who
 * isn't an owner has it over the chat; an owner in the model settings, once the server has AIs. The session decides
 * all of it (`ai.mine`); nothing is kept in the browser, a key least of all.
 */
import { AI_SPAN_NAMES, type AiChoice, aiFullText, type AiMine, type AiOwnKind, type AiProgram, type AiSpan, aiUntilText, type AiUse, type ChatStatus, type SessionClient, kbAddress } from "@zhinu/core";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type AiFollower, followAi } from "./follow-ai.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;

/** The chat's status and what this person may choose from and uses now, followed as they change. */
export function useChatAi(client: Client | undefined, failed?: (e: Error) => void): { status: ChatStatus | undefined; setStatus(s: ChatStatus): void; mine: AiMine | undefined; setMine(m: AiMine): void } {
  const [status, setStatus] = useState<ChatStatus>();
  const [mine, show] = useState<AiMine>();
  const on = useRef<AiFollower>(undefined), fail = useRef(failed);
  fail.current = failed;
  useEffect(() => {
    if (!client) return;
    const f = (on.current = followAi(client, { status: setStatus, mine: show, failed: (e) => fail.current?.(e) }));
    return f.stop;
  }, [client]);
  const setMine = useCallback((m: AiMine) => on.current?.set(m), []);
  return { status, setStatus, mine, setMine };
}

/** Whether this person's chat has an AI to ask now: what they chose from the server's or their own, or this computer's own setting. */
export async function chatHasAi(client: Pick<Client, "call">): Promise<boolean> {
  const mine = await client.call("ai.mine", {}).catch(() => undefined);
  if (mine && mine.choice !== "computer") return mine.ready;
  return client.call("chat.status", {}).then((s) => !!s.config.model || s.config.provider !== "openai-compatible", () => false);
}

/** What the chat's first words add for someone whose AI isn't this computer's own setting: how to get one. undefined: they have one, or nobody knows yet. */
export function noAiWords(mine: AiMine | undefined): string | undefined {
  if (!mine || mine.ready || mine.choice === "computer" || mine.choice === "program") return undefined;
  return `**Your chat has no AI ${mine.gone === undefined ? "yet" : "now"}.** Choose one above: ${mine.server.length ? "one of this server's, " : ""}a key of your own, or Claude Code on your own computer.${mine.computer || mine.server.length ? "" : " Or ask whoever invited you to open one of theirs to you."} Everything else works without one.`;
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
  c === "own:anthropic" ? "Your own Anthropic key" : c === "own:compat" ? "Your own model" : c === "program" ? "Claude Code on your computer" : c === "none" ? "No AI" : c === "computer" ? "This computer's own" : `Server AI: ${mine.server.find((s) => `server:${s.id}` === c)?.name ?? mine.gone ?? ""}`;
/** The chosen AI's name, for the line under the chat's box. */
export const aiName = (mine: AiMine): string => nameOf(mine.choice, mine);

export function AiPicker({ client, mine, set }: { client: Client; mine: AiMine; set(m: AiMine): void }) {
  const [error, setError] = useState("");
  const act = (p: Promise<AiMine>) => void p.then((m) => (set(m), setError("")), (e: Error) => setError(e.message));
  const go = (choice: AiChoice) => act(client.call("ai.choose", { choice }));
  const now = mine.server.find((s) => `server:${s.id}` === mine.choice);
  const other = mine.server.find((s) => s !== now && !s.use.full);
  const by = now?.by ?? mine.server[0]?.by;
  const owner = mine.computer;
  return (
    <div className="chat-settings" role="group" aria-label="Which AI answers">
      <label>
        AI
        <select aria-label="AI" value={mine.choice} onChange={(e) => go(e.target.value as AiChoice)}>
          {mine.computer && <option value="computer">This computer's own, as set below</option>}
          {(mine.server.length > 0 || mine.gone !== undefined) && (
            <optgroup label="From this server">
              {mine.server.map((s) => <option key={s.id} value={`server:${s.id}`}>Server AI: {s.name}</option>)}
              {mine.gone !== undefined && <option value={mine.choice} disabled>Server AI: {mine.gone} (not open to you now)</option>}
            </optgroup>
          )}
          <optgroup label="Your own">
            <option value="own:anthropic">Anthropic API, my key</option>
            <option value="own:compat">OpenAI-compatible, my key</option>
            {!owner && <option value="program">Claude Code (on my computer)</option>}
          </optgroup>
          <option value="none">No AI</option>
        </select>
      </label>
      {now && <UseBar use={now.use} words />}
      {now && !owner && (
        <p className="muted">
          {now.goesTo ? `Your words go to ${now.goesTo}, on ${by ?? "the owner"}'s key.` : `Your words stay on ${by ?? "the owner"}'s machines.`} {by ?? "The owner"} sees how much you use. Chats are kept on this server, so whoever runs it could read them.
        </p>
      )}
      {now?.use.full && (
        <Note title={`${aiFullText(now.use.full, now.name).replace("You have", "You've")}.`}>
          <p>{now.use.full.span === "everyone" ? "It" : "Yours"} can be used again {aiUntilText(now.use.full)}.</p>
          <div className="chat-actions">
            {other && <button type="button" className="mini" onClick={() => go(`server:${other.id}`)}>Use Server AI: {other.name}</button>}
            <button type="button" className="mini" onClick={() => go("own:anthropic")}>Use my own…</button>
            {now.asked ? <span className="muted" role="status">{by ?? "The owner"} has been asked.</span> : <button type="button" className="mini" onClick={() => act(client.call("ai.ask", { model: now.id }))}>Ask {by ?? "the owner"} for more</button>}
          </div>
        </Note>
      )}
      {mine.gone !== undefined && <Note title="This server AI isn't open to you now.">Choose another above, or use your own. Everything else in Qixi works as before.</Note>}
      {(mine.choice === "own:anthropic" || mine.choice === "own:compat") && <OwnKey key={mine.choice} kind={mine.choice === "own:compat" ? "compat" : "anthropic"} client={client} mine={mine} set={set} />}
      {mine.choice === "program" && <OwnProgram client={client} />}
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

const quote = (s: string) => `"${s.replace(/(["\\$`])/g, "\\$1")}"`;

/** Claude Code, or another MCP program, on the person's own computer: a key for each, shown once. */
function OwnProgram({ client }: { client: Client }) {
  const [list, setList] = useState<AiProgram[]>();
  const [made, setMade] = useState<{ key: string; url: string }>();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => client.call("ai.programs", {}).then((r) => setList(r.programs), (e: Error) => setError(e.message)), [client]);
  useEffect(() => void load(), [load]);
  const connect = () => void client.call("ai.program.add", { name: "Claude Code" }).then((r) => {
    setMade({ key: r.key, url: r.url ?? `${location.origin}${kbAddress("/mcp")}` });
    setCopied(false);
    setError("");
    return load();
  }, (e: Error) => setError(e.message));
  const command = made && `claude mcp add --transport http qixi ${made.url} --header ${quote(`Authorization: Bearer ${made.key}`)}`;
  return (
    <div className="chat-consent" role="group" aria-label="Claude Code on your computer">
      <strong>Claude Code on your computer</strong>
      <p>You chat in Claude Code itself, and it works in this Qixi with you.</p>
      {command ? (
        <>
          <p>Run this in a terminal on your own computer, then start Claude Code. It is shown only now: the key in it lets a program work here as you, so give it to nobody.</p>
          <input readOnly value={command} aria-label="The command" onFocus={(e) => e.target.select()} />
          <div className="chat-actions">
            <button type="button" className="primary" onClick={() => void navigator.clipboard.writeText(command).then(() => setCopied(true), () => setError("The browser didn't allow copying: select the command and copy it"))}>{copied ? "Copied" : "Copy the command"}</button>
            <button type="button" className="mini" onClick={() => setMade(undefined)}>Done</button>
          </div>
          <p className="muted">Another MCP program: its address is {made!.url}, with the header Authorization: Bearer and the key.</p>
        </>
      ) : (
        <div className="chat-actions"><button type="button" className="primary" onClick={connect}>Show me how to connect it</button></div>
      )}
      {!!list?.length && (
        <ul className="people-list" aria-label="Your connected programs">
          {list.map((p) => (
            <li key={p.id} className="chat-actions">
              <span>{p.name} <span className="muted">since {new Date(p.at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span></span>
              <button type="button" className="mini" onClick={() => void client.call("ai.program.end", { id: p.id }).then((r) => setList(r.programs), (e: Error) => setError(e.message))}>End</button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted">Its sign-in stays on your computer. It may do here what you may. Another program that speaks MCP works too, also with a model on your computer.</p>
    </div>
  );
}
