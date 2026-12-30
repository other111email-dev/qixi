/**
 * A person's own coding agent (Qixi Q0081, Q0127), as "Add an AI" sets it up: how far it is with the message that was pasted into it,
 * and the way by hand, with a key that is shown once.
 */
import { type AiProgram, kbAddress, type SessionClient } from "@zhinu/core";
import { useState } from "react";
import { plainError } from "../plain-error.ts";
import { AGENTS, type AgentId, agentKeyName, agentSteps } from "./agent-forms.ts";

export const REFRESH_MS = 5000;
/** When to say what may be in the way; the code is over after CODE_MS (the server's SETUP_CODE_MINUTES). */
const HELP_MS = 2 * 60_000, CODE_MS = 15 * 60_000;

export interface Setup { id: string; text: string; at: number }
/** How far the agent is with a message: nothing yet, it has its key, or it called. Drawn again with the list, every few seconds. */
export type SetupStep = "waiting" | "slow" | "over" | "has the key" | "connected";
export const setupStep = (at: number, now: number, program: Pick<AiProgram, "lastSeen"> | undefined): SetupStep =>
  program?.lastSeen ? "connected" : program ? "has the key" : now - at >= CODE_MS ? "over" : now - at >= HELP_MS ? "slow" : "waiting";

/** How far it is, and what may be in the way. */
export function SetupState({ setup, program, copied, copy, end }: { setup: Setup; program: AiProgram | undefined; copied: boolean; copy(): void; end(): void }) {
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

/** Pick which agent, make a key for it, and how that one is told. `made`: the person's list has changed. */
export function ByHand({ client, first, admin, made: changed }: { client: Pick<SessionClient, "call">; first: AgentId; /** The server admin's: it may do less than they. */ admin: boolean; made(): void }) {
  const [agent, setAgent] = useState<AgentId>(first), [made, setMade] = useState<{ key: string; url: string }>(), [copied, setCopied] = useState(""), [error, setError] = useState("");
  const connect = () => void client.call("ai.program.add", { name: agentKeyName(agent) }).then((r) => {
    setMade({ key: r.key, url: r.url ?? `${location.origin}${kbAddress("/mcp")}` });
    setCopied("");
    setError("");
    changed();
  }, (e: Error) => setError(plainError(e)));
  const copy = (text: string) => void Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => (setCopied(text), setError("")), () => setError("The browser didn't copy it: select the text and copy that"));
  return (
    <div role="group" aria-label="Set it up by hand">
      <p className="muted">{admin ? "You are the server admin, but it may do here only what an editor may: no settings, people or terminal, and not the instruments at the server." : "It may do here what you may."}</p>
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
          <p>It is shown only now: the key in it lets a program work here as you, so give it to nobody. If you close this before you used it, end it in Your account, under Your AIs, and make another.</p>
          <div className="chat-actions"><button type="button" className="mini" onClick={() => setMade(undefined)}>Done</button></div>
        </>
      ) : (
        <div className="chat-actions"><button type="button" className="mini" onClick={connect}>Make a key and show me how</button></div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
