/**
 * "My computer" in the chat's AI list (Qixi Q0270): the person's own Codex or Antigravity, on their own computer, answers in this chat.
 * Connected once, on that computer, with a line to copy; from then on this says in words whether it is there.
 */
import { type AiChoice, type AiMine, type AiProgram, CONNECT_AIS, type ConnectMine, kbAddress, pairingLine, type SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { NewHere } from "../kbs/NewHere.tsx";
import { useKbs } from "../kbs/kbs.ts";
import { plainError } from "../plain-error.ts";
import { touchOnly } from "../shell/narrow.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;
const REFRESH_MS = 5000;

export const isMyComputer = (c: AiChoice): boolean => c === "connect" || c.startsWith("connect:");
/** The AI that answers there, or the one that would. */
const chosenAi = (choice: AiChoice, c: ConnectMine) => (choice === "connect" ? (c.ais.find((a) => a.state === "ready") ?? c.ais.find((a) => a.state === "signedOut"))?.ai : c.ais.find((a) => `connect:${a.ai}` === choice)?.ai);
/** Under the chat's box. */
export function myComputerName(mine: AiMine): string {
  const c = mine.connect, ai = c && chosenAi(mine.choice, c);
  if (!c?.has) return "My computer";
  return !c.connected ? "My computer · not connected" : ai ? `${CONNECT_AIS[ai]} on my computer${mine.ready ? "" : " · not ready"}` : "My computer · not ready";
}
const STATE = { ready: "ready", signedOut: "not signed in", missing: "not installed" };

/** In a browser that is new: said, not left out. */
export function NewBrowser() {
  const kbs = useKbs();
  return (
    <div className="chat-consent" role="note" aria-label="My computer">
      <strong>My computer doesn't answer here yet: this browser is new.</strong>
      <NewHere kbs={kbs} />
      <p className="muted">Somebody else could have signed in as you, so nothing is sent to your computer from here before that.</p>
    </div>
  );
}

export function MyComputer({ client, mine, set }: { client: Client; mine: AiMine; set(m: AiMine): void }) {
  const c = mine.connect;
  const [list, setList] = useState<AiProgram[]>();
  const [line, setLine] = useState<{ id: string; text: string }>();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [here, setHere] = useState(() => !touchOnly());
  const load = useCallback(() => client.call("ai.programs", {}).then((r) => setList(r.programs.filter((p) => p.computer)), (e: Error) => setError(plainError(e))), [client]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  if (!c && mine.connectNew) return <NewBrowser />;
  if (!c) return <div className="chat-consent" role="note"><strong>My computer</strong><p>This Qixi doesn't offer it to you now: choose another AI above.</p></div>;
  const has = !!list?.length, paired = !!line && !!list?.some((p) => p.id === line.id);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setError("")), () => setError("The browser didn't copy it: select the line and copy that"));
  const make = () => void client.call("ai.program.code", { computer: true }).then((r) => {
    const text = pairingLine(r.url ? r.url.replace(/\/mcp$/, "") : `${location.origin}${kbAddress("/")}`.replace(/\/$/, ""), r.code);
    setLine({ id: r.id, text });
    setCopied(false);
    copy(text);
  }, (e: Error) => setError(plainError(e)));
  const end = (id: string) => void client.call("ai.program.end", { id }).then((r) => (setList(r.programs.filter((p) => p.computer)), line?.id === id && setLine(undefined)), (e: Error) => setError(plainError(e)));
  const ais = c.ais.filter((a) => a.state !== "missing"), now = chosenAi(mine.choice, c);
  return (
    <div className="chat-consent" role="group" aria-label="My computer">
      <strong>My computer</strong>
      {has ? (
        <p role="status">{c.connected ? (mine.ready ? `Connected ✓ ${now ? `${CONNECT_AIS[now]} on your computer answers here.` : ""}` : c.why) : (c.why ?? "Your computer isn't connected. Is it on and awake?")}</p>
      ) : (
        <p>Codex or Antigravity on your computer can answer here, on your phone too. You connect it once. It has to be on and awake.</p>
      )}
      {has && ais.length > 1 && (
        <div className="chat-actions" role="group" aria-label="Which AI">
          {ais.map((a) => (
            <button key={a.ai} type="button" className={`chip${now === a.ai ? " on" : ""}`} aria-pressed={now === a.ai} onClick={() => void client.call("ai.choose", { choice: `connect:${a.ai}` }).then(set, (e: Error) => setError(plainError(e)))}>
              {CONNECT_AIS[a.ai]}{a.state === "ready" ? "" : ` (${STATE[a.state]})`}
            </button>
          ))}
        </div>
      )}
      {!has && !here && (
        <>
          <p>Open {location.host} on that computer and choose My computer there.</p>
          <div className="chat-actions"><button type="button" className="mini" onClick={() => setHere(true)}>Show the setup here anyway</button></div>
        </>
      )}
      {here && !paired && (
        <div className="chat-actions"><button type="button" className={has ? "mini" : "primary"} onClick={make}>{has ? "Connect another computer" : "Connect this computer"}</button></div>
      )}
      {line && !paired && (
        <div className="agent-step">
          <p role="status"><strong>Waiting for your computer…</strong> {copied ? "The line is copied. " : ""}Paste it into Qixi Connect there. It works once, for 15 minutes.</p>
          <div className="agent-copy">
            <input readOnly value={line.text} aria-label="The line for Qixi Connect" spellCheck={false} onFocus={(e) => e.target.select()} />
            <button type="button" className="mini" onClick={() => copy(line.text)}>{copied ? "Copied" : "Copy"}</button>
          </div>
          <p className="muted">Give it to nobody: it lets a computer work here as you.</p>
        </div>
      )}
      {has && (
        <ul className="people-list" aria-label="Your computers">
          {list.map((p) => (
            <li key={p.id} className="chat-actions"><span>{p.name}</span><button type="button" className="mini" onClick={() => end(p.id)}>End</button></li>
          ))}
        </ul>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted">Your words go to your computer, and from there to the AI's maker. Its sign-in stays on your computer. Whoever runs this server could send work to your computer too.</p>
    </div>
  );
}
