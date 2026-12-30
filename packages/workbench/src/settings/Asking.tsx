/**
 * Asking to join (Q0110), on the Server page: who waits, with an answer for each, and whether people may ask at all. Only
 * where people can sign in with Google or GitHub.
 */
import { type AccessAsk, type AccessLevel, type AccessList, SERVICE_NAME } from "@zhinu/core";
import { useState } from "react";
import type { SettingsClient } from "./sections.tsx";

type Act = (p: Promise<unknown>) => Promise<boolean>;
type Level = Exclude<AccessLevel, "owner">;
/** So many are shown at first: a flood must not push the people off the page. */
const SHOWN = 5;
const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Asking({ me, asking, client, act, toast }: { /** Who answers. */ me: string | undefined; asking: NonNullable<AccessList["asking"]>; client: SettingsClient; act: Act; toast(text: string): void }) {
  const [all, setAll] = useState(false);
  const { on, waiting, anyone } = asking, shown = all ? waiting : waiting.slice(0, SHOWN);
  return (
    <>
      {anyone && (
        <div className="server-look" role="group" aria-label="Anyone can come in">
          <span><strong>Anyone can come in</strong> with an account, without your yes, {anyone.level === "editor" ? "to edit" : "to view"}, until {time(anyone.until)}. {anyone.came} of at most {anyone.most} came in.</span>
          <button type="button" className="mini" title="Nobody new comes in without your yes. Who is in stays" onClick={() => void act(client.call("access.stopAnyone", {}))}>End this</button>
        </div>
      )}
      {waiting.length > 0 && <p className="muted settings-hint">Anybody can choose any handle. If you aren't sure who it is, ask them another way first.</p>}
      {shown.map((a) => <Ask key={a.id} mine={!!me && !!a.was?.own && a.was.person === me} a={a} client={client} act={act} toast={toast} />)}
      {shown.length < waiting.length && <button type="button" className="mini" onClick={() => setAll(true)}>Show all {waiting.length} who ask</button>}
      <div className="chat-actions">
        <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={() => void act(client.call("access.asking", { on: !on }))}>Ask to join</button>
        <span className="muted">{on ? "On: who signs in with an account that nobody here has can ask, and you answer here. Turning it off ends the requests that wait." : "Off: only people with a link come in. Turned on, others can ask, and you answer here."}</span>
      </div>
    </>
  );
}

function Ask({ a, mine, client, act, toast }: { a: AccessAsk; /** It signed in whoever answers, before. */ mine: boolean; client: SettingsClient; act: Act; toast(text: string): void }) {
  const [name, setName] = useState(a.suggest);
  const [level, setLevel] = useState<Level>("viewer");
  const service = SERVICE_NAME[a.service], who = `${service} account ${a.name}`;
  const letIn = () => client.call("access.letIn", { id: a.id, person: name, level }).then((p) => toast(`${p.name} can sign in with ${service} now`));
  return (
    <form className="server-look" aria-label={`Asks to join: ${who}`} onSubmit={(e) => { e.preventDefault(); void act(letIn()); }}>
      <span className="server-name"><strong>Asks to join</strong> {who} <span className="muted">since {time(a.at)}</span></span>
      {mine && <span>This was your own account here until {time(a.was!.at)}. Linked again, whoever has it signs in here as you. <button type="button" className="mini" onClick={() => void act(client.call("access.linkAsked", { id: a.id }).then(() => toast(`${service} signs you in again`)))}>It's me: link it again</button></span>}
      {a.was && !mine && <span>This account signed in as {a.was.person} here until {time(a.was.at)}.{!a.was.own && ` That doesn't mean it is ${a.was.person}'s: nobody had said so, or it was ended as somebody else's.`}</span>}
      {a.like && <span>It is called like {a.like}, who is here already. That doesn't mean it is {a.like}.</span>}
      <span className="chat-actions">
        <input className="field-input" aria-label={`Name here for ${who}`} placeholder="Their name here" value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label={`Permissions for ${who}`} value={level} onChange={(e) => setLevel(e.target.value as Level)}><option value="viewer">Viewer</option><option value="editor">Editor</option></select>
        <button type="submit" className="primary" disabled={!name.trim()}>Let in</button>
        <button type="button" className="mini" title="This account can't ask again. A link from you still works" onClick={() => void act(client.call("access.refuse", { id: a.id }))}>No</button>
      </span>
    </form>
  );
}
