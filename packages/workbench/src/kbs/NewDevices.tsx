/**
 * Another browser signed in as this person (Qixi Q0117, Q0290). One that came by their own Google or GitHub account is only said. About any other
 * they are asked, since on a server somebody else can make a link in anybody's name. "It wasn't me" first says all that ends with it. A browser
 * that is new itself only says it. In Your account and nowhere else (Ben, 2026-12-30).
 */
import { clockTime } from "../settings/clock.ts";
import { type KbsAsk, type KbsMine, SERVICE_NAME } from "@zhinu/core";
import { useState } from "react";
import { askKbs, lookAtKbs, useKbs } from "./kbs.ts";
import { NewHere } from "./NewHere.tsx";

type Device = NonNullable<KbsMine["newDevices"]>[number];
const time = (iso: string) => clockTime(iso, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const and = (all: readonly string[]) => (all.length < 2 ? (all[0] ?? "") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`);

/** What ends when it wasn't them, before they say so. */
export function whatEnds(d: Pick<Device, "label" | "ends">): string {
  const e = d.ends, names = e?.accounts.map((a) => `${SERVICE_NAME[a.service]}${a.name ? ` (${a.name})` : ""}`) ?? [], services = and([...new Set(e?.accounts.map((a) => SERVICE_NAME[a.service]))]);
  return [
    `This signs out ${d.label}.`,
    e?.browsers.length ? `It signs out ${and(e.browsers)} too.` : "",
    names.length ? `It unlinks ${and(names)}, because whoever was in that browser may be able to use it. Link it again in Your account; if somebody else got into it, change its password at ${services} first.` : "",
    e?.programs ? `${e.programs === 1 ? "A program's key ends" : `The keys of ${e.programs} programs end`}.` : "",
    e?.links ? `${e.links === 1 ? "An unused link" : `${e.links} unused links`} made there ${e.links === 1 ? "ends" : "end"}.` : "",
    "This browser stays signed in. If that browser was yours after all, choose Cancel.",
  ].filter(Boolean).join(" ");
}

function One({ d, answers, say }: { d: Device; answers: boolean; say(a: Omit<Extract<KbsAsk, { do: "device" }>, "do" | "id">): void }) {
  const [sure, setSure] = useState<boolean>(), idle = d.idle ? ", and wasn't used for a while" : "";
  return (
    <div className={`server-look${d.by ? " told" : ""}`} role={d.by ? "group" : "alertdialog"} aria-label="Another browser is signed in as you" onKeyDown={(e) => sure && e.key === "Escape" && (e.stopPropagation(), setSure(false))}>
      {sure ? <span>{whatEnds(d)}</span>
        : d.by ? <span><strong>New sign-in</strong> with your {SERVICE_NAME[d.by]} account: {d.label}, {time(d.at)}{idle}.</span>
        : <span><strong>Is this you?</strong> {d.label} signed in as you, {time(d.at)}{idle}.</span>}
      {answers && <span className="chat-actions">
        {sure ? <>
          <button type="button" className="mini" onClick={() => say({ mine: false, sure: d.ends?.key ?? "" })}>It wasn't me: end all this</button>
          <button type="button" className="mini" autoFocus onClick={() => setSure(false)}>Cancel</button>
        </> : <>
          <button type="button" className="mini" onClick={() => say({ mine: true })}>{d.by ? "OK, that was me" : "Yes, mine"}</button>
          {!d.by && <button type="button" className="mini" title="Nothing is unlinked" onClick={() => say({ mine: true, out: true })}>Mine, but sign it out</button>}
          <button type="button" className="mini" autoFocus={sure === false} onClick={() => (setSure(true), lookAtKbs())}>This wasn't me…</button>
        </>}
      </span>}
    </div>
  );
}

export function NewDevices() {
  // One that came by their own account and is idle signs nobody in now: nothing to say about it.
  const kbs = useKbs(), devices = (kbs?.newDevices ?? []).filter((d) => !(d.by && d.idle)), [error, setError] = useState("");
  return (
    <>
      {devices.map((d) => <One key={d.id} d={d} answers={!kbs?.newHere} say={(a) => void askKbs({ do: "device", id: d.id, ...a }).then(() => setError(""), (e: Error) => (setError(e.message), lookAtKbs()))} />)}
      {kbs?.newHere && (
        <div className="server-look" role="note">
          <span>{devices.length ? "This browser is new too, so you can't answer here yet." : "This browser is new."}</span>
          <NewHere kbs={kbs} />
          {devices.length > 0 && <span className="muted">If you don't know the one above, ask the server admin to sign you out everywhere and to send you a new link.</span>}
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
