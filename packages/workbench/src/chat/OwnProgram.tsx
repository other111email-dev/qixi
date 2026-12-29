/**
 * "My own coding agent" in the chat's AI list (Qixi Q0081, Q0127): one button copies a message, the person pastes it into their agent,
 * and that connects itself; here they see when it has. The steps by hand, for each agent, are behind a second button.
 */
import { type AiProgram, kbAddress, type SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { AGENTS, type AgentId, agentKeyName, agentSteps, setupMessage } from "./agent-forms.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;

const REFRESH_MS = 5000;
/** When to say what may be in the way; the code is over after CODE_MS (the server's SETUP_CODE_MINUTES). */
const HELP_MS = 2 * 60_000, CODE_MS = 15 * 60_000;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

interface Setup { id: string; text: string; at: number }
/** How far the agent is with a message: nothing yet, it has its key, or it called. Drawn again with the list, every few seconds. */
export type SetupStep = "waiting" | "slow" | "over" | "has the key" | "connected";
export const setupStep = (at: number, now: number, program: Pick<AiProgram, "lastSeen"> | undefined): SetupStep =>
  program?.lastSeen ? "connected" : program ? "has the key" : now - at >= CODE_MS ? "over" : now - at >= HELP_MS ? "slow" : "waiting";

function SetupState({ setup, program, copied, copy, end }: { setup: Setup; program: AiProgram | undefined; copied: boolean; copy(): void; end(): void }) {
  const step = setupStep(setup.at, Date.now(), program);
  return (
    <div className="agent-step">
      <p role="status">
        <strong>{step === "connected" ? "Connected ✓" : step === "has the key" ? "Your agent is nearly there." : step === "over" ? "This message is over." : "Waiting for your agent…"}</strong>{" "}
        {step === "connected" ? "If it hasn't begun to show you round, type there: Start the Qixi tour" : step === "has the key" ? "If it asks for a restart or a new chat, do that, then type there: Start the Qixi tour" : step === "over" ? "Its code worked for 15 minutes. Copy a new one." : copied ? "The message is copied. Paste it into your agent and send it." : ""}
      </p>
      {program && (
        <div className="chat-actions">
          <span>It calls itself {program.name}.</span>
          <button type="button" className="mini" onClick={end}>Not you? End it</button>
        </div>
      )}
      {step === "slow" && (
        <ul className="muted">
          <li>Does your agent wait for a yes? Look there.</li>
          <li>Did it stop? Tell it: try again.</li>
          <li>Does it say that it can't reach the address? It has to run on this computer or one that opens this page.</li>
          <li>Or copy a new message and paste it into a new chat.</li>
        </ul>
      )}
      {(step === "waiting" || step === "slow") && (
        <div className="agent-copy">
          <textarea readOnly rows={3} value={setup.text} aria-label="The setup message" spellCheck={false} onFocus={(e) => e.target.select()} />
          <button type="button" className="mini" aria-label="Copy the setup message again" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
        </div>
      )}
    </div>
  );
}

/** A person's own coding agent on their own computer: one message connects it (Q0127). By hand: pick which, a key for it, and how that one is told; the key is shown once. */
export function OwnProgram({ client, owner }: { client: Client; owner: boolean }) {
  const [list, setList] = useState<AiProgram[]>();
  const [agent, setAgent] = useState<AgentId>("claude");
  /** Why the list couldn't be asked; gone with the next answer. */
  const [lost, setLost] = useState("");
  const [made, setMade] = useState<{ id: string; key: string; url: string }>();
  const [copied, setCopied] = useState("");
  const [setup, setSetup] = useState<Setup>();
  const [byHand, setByHand] = useState(false);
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
  const end = (id: string) => void client.call("ai.program.end", { id }).then((r) => (setList(r.programs), setError(""), made?.id === id && setMade(undefined), setup?.id === id && setSetup(undefined)), (e: Error) => setError(e.message));
  // Safari copies only right at a click, not after the server's answer: Copy beside the text is there for that.
  const message = () => void client.call("ai.program.code", {}).then((r) => {
    const page = r.url ? r.url.replace(/\/mcp$/, "/connect.md") : `${location.origin}${kbAddress("/connect.md")}`;
    const text = setupMessage(page, r.code);
    setSetup({ id: r.id, text, at: Date.now() });
    copy(text);
  }, (e: Error) => setError(e.message));
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(text), setError("")), () => setError("The browser didn't copy it: press Copy beside it, or select the text and copy that"));
  return (
    <div className="chat-consent" role="group" aria-label="Your own coding agent">
      <strong>Your own coding agent</strong>
      <p>You chat in that program, not in Qixi's box, and it works in this Qixi with you. It has to run on your own computer: its maker's cloud can't reach a Qixi at a private address.</p>
      <p>Copy the message and paste it into your agent: Claude Code, Antigravity, Codex, Copilot or another. It connects itself and shows you round. On the way it asks you to allow: reading a page on {location.host}, a command or two that connect it, and a change to its own settings. Say no to anything else.</p>
      <div className="chat-actions">
        <button type="button" className="primary" onClick={message}>Copy setup message</button>
        <button type="button" className={`chip${byHand ? " on" : ""}`} aria-expanded={byHand} onClick={() => setByHand(!byHand)}>Set it up by hand</button>
      </div>
      <p className="muted">Only paste a message that you copied here yourself. Nobody from Qixi will send you one.</p>
      {setup && <SetupState setup={setup} program={list?.find((p) => p.id === setup.id)} copied={copied === setup.text} copy={() => copy(setup.text)} end={() => end(setup.id)} />}
      {byHand && (
        <>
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
        </>
      )}
      {!!list?.length && (
        <ul className="people-list" aria-label="Your connected programs">
          {list.map((p) => (
            <li key={p.id} className="chat-actions">
              <span>{p.name} <span className="muted">{p.lastSeen ? `Last heard from ${when(p.lastSeen)}` : `Not heard from yet, made ${when(p.at)}`}</span></span>
              <button type="button" className="mini" onClick={() => end(p.id)}>End</button>
            </li>
          ))}
        </ul>
      )}
      {(error || lost) && <p className="error" role="alert">{error || lost}</p>}
      <p className="muted">Its sign-in stays on your computer. {owner ? "You are the server admin, but it may do here only what an editor may: no settings, people or terminal, and not the instruments at the server." : "It may do here what you may."}</p>
    </div>
  );
}
