/** Linking a shared room with a channel or thread of Discord (Qixi Q0340): the one-time code for it, and the end of it. What goes there, and who reads it, is said before there is a code. */
import type { RoomSummary } from "@zhinu/core";
import { useState } from "react";
import { plainError } from "../../plain-error.ts";
import { readers, type RoomsState } from "./use-rooms.ts";

export function DiscordLink({ r, rooms, close }: { r: RoomSummary; rooms: RoomsState; close(): void }) {
  const [code, setCode] = useState<{ code: string; until: string }>(), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const does = (run: () => Promise<unknown>) => {
    setBusy(true);
    void run().then(() => setSaid(""), (e: Error) => setSaid(plainError(e))).finally(() => setBusy(false));
  };
  const typed = code && `/qixi link ${code.code}`, to = r.discord;
  return (
    <div className="chat-chats-confirm" role="dialog" aria-label={to && !code ? "End the link with Discord?" : "Link with Discord"} data-testid="discord-link">
      {to && !code ? <>
        <p>“{r.title}” is linked with #{to.channel} in {to.server}. End it, and nothing more is copied either way. What was copied stays, there and here.</p>
        {to.hint && <p className="muted" data-testid="discord-hint">{to.hint}</p>}
        <div className="chat-settings-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => does(async () => { await rooms.host.call("rooms.discord.unlink", { room: r.id }); rooms.refresh(); close(); })}>End the link</button>
          <button type="button" onClick={close}>Keep it</button>
        </div>
      </> : to ? <>
        <p role="status">Linked with #{to.channel} in {to.server}.</p>
        {to.hint && <p className="muted" data-testid="discord-hint">{to.hint}</p>}
        <div className="chat-settings-actions"><button type="button" className="primary" onClick={close}>Done</button></div>
      </> : code ? <>
        <p>In Discord, in the channel or thread it should be, somebody who may manage that channel types this. It works once, until {new Date(code.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>
        <pre className="room-raw" data-testid="discord-code">{typed}</pre>
        <div className="chat-settings-actions">
          <button type="button" className="primary" onClick={() => void navigator.clipboard.writeText(typed!).then(() => setSaid("Copied."), () => setSaid("The browser didn't copy it: select it and copy that."))}>Copy</button>
          <button type="button" onClick={close}>Close</button>
        </div>
      </> : <>
        <p>Link “{r.title}” with a channel or thread on Discord? From then on:</p>
        <ul>
          <li>What anybody writes here goes there too, agents as well: the words, the name and the files. Everybody who reads that channel reads it, on Discord's servers.</li>
          <li>What is written there comes here, marked “from Discord”, for {readers(r.kind)} and their agents to read. It can call an agent only where its person allows that (Your account, Your agent). Such an agent is in the @ list of that whole Discord server, by its person's name here.</li>
          <li>What was written before isn't copied. Take a message back, and it goes there too.</li>
        </ul>
        <div className="chat-settings-actions">
          <button type="button" className="primary" disabled={busy} onClick={() => does(async () => setCode(await rooms.host.call("rooms.discord.code", { room: r.id })))}>Make a code</button>
          <button type="button" onClick={close}>Cancel</button>
        </div>
      </>}
      {said && <p role="status">{said}</p>}
    </div>
  );
}
