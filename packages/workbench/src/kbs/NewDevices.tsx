/**
 * Another browser signed in as this person (Qixi Q0117): on a server somebody else can make a link in anybody's name, so their other
 * browsers say it, until they answer. Above the Files window, and in Settings.
 */
import { useState } from "react";
import { askKbs, useKbs } from "./kbs.ts";

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function NewDevices() {
  const devices = useKbs()?.newDevices ?? [], [error, setError] = useState("");
  const say = (id: string, mine: boolean) => void askKbs({ do: "device", id, mine }).then(() => setError(""), (e: Error) => setError(e.message));
  return (
    <>
      {devices.map((d) => (
        <div key={d.id} className="server-look" role="alertdialog" aria-label="Another browser is signed in as you">
          <span><strong>Is this you?</strong> {d.label} signed in as you, {time(d.at)}.</span>
          <span className="chat-actions">
            <button type="button" className="mini" onClick={() => say(d.id, true)}>Yes, mine</button>
            <button type="button" className="mini" title="Signs it out. Then ask the owner of this Qixi who made a link in your name" onClick={() => say(d.id, false)}>No, sign it out</button>
          </span>
        </div>
      ))}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
