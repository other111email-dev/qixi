/** The AIs in a shared room (Qixi Q0220): which there are, whose, who may call them; and to add one of one's own. */
import type { RoomAiChoice, RoomMember } from "@zhinu/core";
import { useCallback, useEffect, useState } from "react";
import type { ChatRoomsHost } from "../../adapters.ts";
import { plainError } from "../../plain-error.ts";

const list = (l: readonly string[]) => [...new Set(l)].join(", ").replace(/, ([^,]*)$/, " and $1");
/** What calling these does, before the message is sent; undefined: it calls none of them. */
export function callsNote(called: readonly RoomMember[]): string | undefined {
  const can = called.filter((m) => !m.away && (m.mine || m.others)), not = called.filter((m) => !can.includes(m));
  if (!called.length) return undefined;
  return [
    ...(can.length ? [`${list(can.map((m) => m.name))} will answer: the newest messages here go to ${list(can.map((m) => m.goesTo))}.`] : []),
    ...not.map((m) => (m.away ? `${m.name} can't answer now.` : `Only ${m.by} can call ${m.name}.`)),
  ].join(" ");
}

export function RoomAis({ host, room, members, close, pickAi }: { host: ChatRoomsHost; room: string; members: readonly RoomMember[]; close(): void; pickAi?: (() => void) | undefined }) {
  const [ais, setAis] = useState<RoomAiChoice[]>();
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => void host.call("rooms.ais", { room }).then((r) => setAis(r.ais), (e: Error) => setErr(plainError(e))), [host, room]);
  useEffect(look, [look]);
  const act = (p: Promise<unknown>, then?: () => void) => {
    setBusy(true);
    void p.then(() => (setErr(undefined), then?.()), (e: Error) => setErr(plainError(e))).finally(() => setBusy(false));
  };
  return (
    <div className="chat-settings room-ais" role="group" aria-label="AIs in this room">
      <div className="chat-over-head"><b>AIs in this room</b><button type="button" className="mini" aria-label="Close the AIs in this room" onClick={close}>Close</button></div>
      {members.map((m) => (
        <div key={m.id} className="room-ai" role="group" aria-label={m.name}>
          <span className="room-name"><b>{m.name}</b><span className="muted room-ai-not">{m.mine ? "Yours" : `${m.by}'s`}{m.away ? " · can't answer now" : ` · ${m.model} · words go to ${m.goesTo}`}{!m.mine ? (m.others ? " · you may call it" : ` · only ${m.by} can call it`) : ""}</span></span>
          {m.mine && <button type="button" className={`chip${m.others ? " on" : ""}`} aria-pressed={!!m.others} disabled={busy} title={m.lent ? "Those who have this server AI too, each on their own share" : "Everybody who writes here, on your account: at most 20 answers an hour of all your AIs in rooms"} onClick={() => act(host.call("rooms.ai.set", { room, member: m.id, others: !m.others }))}>Others may call it</button>}
          {m.mayRemove && <button type="button" className="mini" disabled={busy} aria-label={`Take ${m.name} out`} onClick={() => act(host.call("rooms.ai.remove", { room, member: m.id }))}>Take out</button>}
        </div>
      ))}
      <p className="muted">An AI answers when you write @ and its name. The newest messages here then go to its service.</p>
      <b>Add an AI</b>
      {ais?.map((a) => (
        <div key={a.ai} className="room-ai">
          <span className="room-name"><b>{a.name}</b><span className="muted room-ai-not">{a.not ?? `${a.whose} · ${a.model} · words go to ${a.goesTo}`}</span></span>
          {!a.not && <button type="button" className="mini primary" disabled={busy} aria-label={`Add ${a.name}, ${a.whose}`} onClick={() => act(host.call("rooms.ai.add", { room, ai: a.ai }), close)}>Add</button>}
        </div>
      ))}
      {ais && !ais.some((a) => !a.not) && <p>{ais.length ? "" : members.some((m) => m.mine) ? "All of yours are here. " : "You have no AI in Qixi yet. "}{pickAi && <button type="button" className="mini primary" onClick={() => { close(); pickAi(); }}>Choose an AI</button>}</p>}
      {err && <div className="msg-error" role="alert">{err}</div>}
    </div>
  );
}
