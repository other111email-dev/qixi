/**
 * "My computer" in the chat's AI list (Qixi Q0270): the person's own Codex or Antigravity, on their own computer, answers in this chat.
 * Connected once, on that computer, with the line that "Add an AI" makes; from then on this says in words whether it is there.
 */
import { type AiChoice, type AiMine, type AiProgram, CONNECT_AIS, type ConnectMine, type SessionClient } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import { NewHere } from "../kbs/NewHere.tsx";
import { useKbs } from "../kbs/kbs.ts";
import { plainError } from "../plain-error.ts";
import { openAddAi } from "../add-ai/open.ts";

type Client = Pick<SessionClient, "call" | "on" | "hello">;
const REFRESH_MS = 5000;

export const isMyComputer = (c: AiChoice): boolean => c === "connect" || c.startsWith("connect:");
/** The AI that answers there, or the one that would. */
const chosenAi = (choice: AiChoice, c: ConnectMine) => (choice === "connect" ? (c.ais.find((a) => a.state === "ready") ?? c.ais.find((a) => a.state === "signedOut"))?.ai : c.ais.find((a) => `connect:${a.ai}` === choice)?.ai);
/** A model's name as its maker writes it, from the id its program gives: "gpt-6-luna" is GPT-6 Luna. What isn't known stays as it is. */
export const modelWords = (id: string): string => id.replace(/^gpt-(\d[\w.]*)(?:-([a-z]+))?$/, (_, n: string, w?: string) => `GPT-${n}${w ? ` ${w[0]!.toUpperCase()}${w.slice(1)}` : ""}`);
/** The model that answered there last, as its program said. */
const modelOf = (mine: AiMine): string | undefined => mine.connect?.ais.find((a) => a.ai === chosenAi(mine.choice, mine.connect!))?.model;
/** In a few letters, for the button beside a phone's box: the model's own name ("Luna"), else the program's. */
export function myComputerBrief(mine: AiMine): string {
  const c = mine.connect, ai = c && chosenAi(mine.choice, c), model = c && modelOf(mine);
  if (!c?.connected || !ai) return "My computer";
  return (model && (/^gpt-\d[\w.]*-([a-z]+)$/.test(model) ? modelWords(model).split(" ")[1] : /^gpt-\d[\w.]*$/.test(model) ? modelWords(model) : undefined)) || CONNECT_AIS[ai];
}
/** Under the chat's box. */
export function myComputerName(mine: AiMine): string {
  const c = mine.connect, ai = c && chosenAi(mine.choice, c), model = c && modelOf(mine);
  if (!c?.has) return "My computer";
  return !c.connected ? "My computer · not connected" : ai ? `${CONNECT_AIS[ai]}${model ? ` (${modelWords(model)})` : ""} on my computer${mine.ready ? "" : " · not ready"}` : "My computer · not ready";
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
  const [error, setError] = useState("");
  const load = useCallback(() => client.call("ai.programs", {}).then((r) => setList(r.programs.filter((p) => p.computer)), (e: Error) => setError(plainError(e))), [client]);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === "visible" && void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  if (!c && mine.connectNew) return <NewBrowser />;
  if (!c) return <div className="chat-consent" role="note"><strong>My computer</strong><p>This Qixi doesn't offer it to you now: choose another AI above.</p></div>;
  const has = !!list?.length;
  const end = (id: string) => void client.call("ai.program.end", { id }).then((r) => setList(r.programs.filter((p) => p.computer)), (e: Error) => setError(plainError(e)));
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
      {/* The whole line is made there: the short one alone would leave an old program on the computer (Q0320, Q0330). */}
      <div className="chat-actions"><button type="button" className={has && !c.old ? "mini" : "primary"} onClick={() => openAddAi({ maker: "chatgpt", way: "codex" })}>{c.old ? "Copy a new line" : has ? "Connect another computer" : "Connect this computer"}</button></div>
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
