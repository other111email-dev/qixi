/**
 * "Your agent" in Your account (Qixi Q0380, Q0220): who else may call it in the shared rooms and from Discord, whether they may call the
 * person's AIs that answer from the server too, whether the person's own agents may call each other (Q0570), and which account on Discord is the person's own. Each says it for their own agent; the server asks this at every call.
 */
import { clockTime } from "../settings/clock.ts";
import { MEMBER_LIMITS } from "@zhinu/rooms-core";
import { type AgentDoor, type DoorPerson, ROOM_LIMITS, type WhenCalled } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import type { SettingsClient } from "../settings/sections.tsx";
import { plainError } from "../plain-error.ts";

const LOOK_MS = 3000;
const WHEN: { value: WhenCalled; label: string }[] = [{ value: "off", label: "Nobody" }, { value: "ask", label: "Ask me first" }, { value: "itself", label: "Everybody" }];
const shown = (p: DoorPerson) => (p.discord ? `${p.name} on Discord` : p.name), key = (p: DoorPerson) => p.discord ?? `name ${p.name}`;

function Who({ label, value, set, busy }: { label: string; value: WhenCalled; set(w: WhenCalled): void; busy: boolean }) {
  return (
    <div className="account-door" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <span className="account-door-chips">{WHEN.map((x) => <button key={x.value} type="button" role="radio" aria-checked={x.value === value} disabled={busy} className={x.value === value ? "chip on" : "chip"} onClick={() => x.value !== value && set(x.value)}>{x.label}</button>)}</span>
    </div>
  );
}

export function YourAgent({ client }: { client: SettingsClient }) {
  const [door, setDoor] = useState<AgentDoor>(), [code, setCode] = useState<{ code: string; until: string }>(), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const does = (run: () => Promise<unknown>) => {
    setBusy(true);
    void run().then(() => setSaid(""), (e: Error) => setSaid(plainError(e))).finally(() => setBusy(false));
  };
  // Where the shared rooms are off, or closed to this person, there is nothing to say here.
  const look = useCallback(() => client.call("rooms.mine", {}).then(setDoor, () => undefined), [client]);
  useEffect(() => {
    void look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [look]);
  // The code is typed on Discord: the page sees here that it was.
  const asks = door?.discord?.asks, waits = !!code && !asks;
  useEffect(() => {
    if (!waits) return void setCode(undefined);
    const t = setInterval(() => (Date.now() > Date.parse(code!.until) ? setCode(undefined) : document.visibilityState === "visible" && void look()), LOOK_MS);
    return () => clearInterval(t);
  }, [waits, code, look]);
  if (!door) return null;
  const change = (p: { whenCalled?: WhenCalled; fromDiscord?: WhenCalled; allow?: DoorPerson; disallow?: DoorPerson; chatAis?: boolean; agentsCall?: boolean }) => does(async () => setDoor(await client.call("rooms.mine", p)));
  const there = door.discord, typed = code && `/qixi-me link ${code.code}`;
  return (
    <section className="account-part" aria-label="Your agent" data-part="agent" tabIndex={-1}>
      <h4>Your agent</h4>
      <p className="muted">Who else may call it in shared rooms{there ? " and on Discord" : ""}. You call it with “@my agent”.</p>
      <Who label="People here" value={door.whenCalled} busy={busy} set={(whenCalled) => change({ whenCalled })} />
      {there && <Who label="People on Discord" value={door.fromDiscord} busy={busy} set={(fromDiscord) => change({ fromDiscord })} />}
      {(door.whenCalled === "itself" || door.fromDiscord === "itself" || (there && door.fromDiscord !== "off")) && (
        <p className="muted" role="note">
          {(door.whenCalled === "itself" || door.fromDiscord === "itself") && "“Everybody” has it work without asking you, with your rights here and on your plan. "}
          {door.fromDiscord === "itself" && "On Discord that is anybody who can write in a linked channel. "}
          {there && door.fromDiscord !== "off" && "Linked Discord servers show its name with yours."}
        </p>
      )}
      <div className="account-door" role="group" aria-label="These always may">
        <span>Always</span>
        <span className="account-door-chips">
          {door.allow.map((p) => <button key={key(p)} type="button" className="chip on" disabled={busy} aria-label={`Take ${shown(p)} off the list`} title="Take off the list" onClick={() => change({ disallow: p })}>{shown(p)} ×</button>)}
          {door.others.length > 0 ? (
            <select aria-label="Add somebody" value="" disabled={busy} onChange={(e) => { const p = door.others.find((x) => key(x) === e.target.value); if (p) change({ allow: p }); }}>
              <option value="">Add somebody…</option>
              {door.others.map((p) => <option key={key(p)} value={key(p)}>{shown(p)}</option>)}
            </select>
          ) : !door.allow.length && <span className="muted">Nobody else is here yet</span>}
        </span>
      </div>
      {(door.ais?.length || door.chatAis) && (
        <>
          <div className="account-door" role="radiogroup" aria-label="What they may call">
            <span>They may call</span>
            <span className="account-door-chips">{[{ on: false, label: "Only my coding agent" }, { on: true, label: "My chat AIs too" }].map((x) => <button key={x.label} type="button" role="radio" aria-checked={x.on === !!door.chatAis} disabled={busy} className={x.on === !!door.chatAis ? "chip on" : "chip"} onClick={() => x.on !== !!door.chatAis && change({ chatAis: x.on })}>{x.label}</button>)}</span>
          </div>
          {door.chatAis && <p className="muted">{door.ais?.length ? `${door.ais.join(", ")} and any you add later answer` : "They answer"} on your keys, at most {MEMBER_LIMITS.perHour} times an hour. The room's newest messages go to their services.</p>}
        </>
      )}
      <div className="account-door" role="radiogroup" aria-label="My agents may call each other">
        <span>My agents may call each other</span>
        <span className="account-door-chips">{[false, true].map((on) => <button key={String(on)} type="button" role="radio" aria-checked={on === !!door.agentsCall} disabled={busy} className={on === !!door.agentsCall ? "chip on" : "chip"} onClick={() => on !== !!door.agentsCall && change({ agentsCall: on })}>{on ? "Yes" : "No"}</button>)}</span>
      </div>
      {door.agentsCall && <p className="muted">In shared rooms, on your plans and keys, at most {ROOM_LIMITS.ownAgentCalls} times until you write in a room again.</p>}
      {there && (
        <div className="account-door" role="group" aria-label="You on Discord">
          <span>You on Discord</span>
          {asks ? (
            <span className="account-door-code" role="alert">
              <span><b>{asks}</b> typed your code on Discord. Is that you? If it isn't, somebody else has seen it.</span>
              <span className="account-door-chips">
                <button type="button" className="mini primary" disabled={busy} onClick={() => does(async () => { await client.call("rooms.discord.isMe", { name: asks, yes: true }); await look(); })}>Yes, that's me</button>
                <button type="button" className="mini" disabled={busy} onClick={() => does(async () => { await client.call("rooms.discord.isMe", { name: asks, yes: false }); await look(); })}>No</button>
              </span>
            </span>
          ) : there.as ? (
            <span className="account-door-chips"><b>{there.as}</b><button type="button" className="mini" disabled={busy} title="Signing out of Qixi doesn't end this link" onClick={() => does(async () => { await client.call("rooms.discord.notMe", {}); await look(); })}>Unlink</button></span>
          ) : typed ? (
            <span className="account-door-code">
              <span>Type this on Discord, in a server that has the Qixi app: as a command, so that nobody else sees it. It works once, until {clockTime(code.until, { hour: "numeric", minute: "2-digit" })}.</span>
              <span className="account-door-chips"><code data-testid="discord-me">{typed}</code><button type="button" className="mini primary" onClick={() => void navigator.clipboard.writeText(typed).then(() => setSaid("Copied."), () => setSaid("The browser didn't copy it: select it and copy that."))}>Copy</button></span>
            </span>
          ) : there.can ? (
            <span className="account-door-chips"><button type="button" className="mini primary" disabled={busy} onClick={() => does(async () => setCode(await client.call("rooms.discord.me", {})))}>Link your account</button><span className="muted">Then “@my agent” works from there. Whoever gets into that account can use your agent too.</span></span>
          ) : <span className="muted">Only in a Qixi where people sign in</span>}
        </div>
      )}
      {said && <p role="status">{said}</p>}
    </section>
  );
}
