/**
 * Another browser signed in as this person (Qixi Q0117): on a server somebody else can make a link in anybody's name, so their
 * browsers say it of each other, until they answer. One that is new itself only says it. Above the Files window, and in Settings.
 */
import { useState } from "react";
import { askKbs, useKbs } from "./kbs.ts";
import { NewHere } from "./NewHere.tsx";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function NewDevices() {
  const kbs = useKbs(), devices = kbs?.newDevices ?? [], [error, setError] = useState("");
  const say = (id: string, mine: boolean) => void askKbs({ do: "device", id, mine }).then(() => setError(""), (e: Error) => setError(e.message));
  return (
    <>
      {devices.map((d) => (
        <div key={d.id} className="server-look" role="alertdialog" aria-label="Another browser is signed in as you">
          <span><strong>Is this you?</strong> {d.label} signed in as you, {time(d.at)}{d.idle ? ", and wasn't used for a while" : ""}.</span>
          {!kbs?.newHere && <span className="chat-actions">
            <button type="button" className="mini" onClick={() => say(d.id, true)}>Yes, mine</button>
            <button type="button" className="mini" title="Signs it out, and ends the keys and accounts that were added there. Then ask the server admin who made a link in your name" onClick={() => say(d.id, false)}>No, sign it out</button>
          </span>}
        </div>
      ))}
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
