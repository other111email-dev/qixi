/** Linked accounts in Your account (Qixi Q0572, Q0380): the person's own account on Discord. It is no way to sign in. */
import type { AgentDoor } from "@zhinu/core";
import { useEffect, useState } from "react";
import { clockTime } from "../settings/clock.ts";
import type { SettingsClient } from "../settings/sections.tsx";
import { useDoor } from "./door.ts";

const LOOK_MS = 3000;
export function LinkedAccounts({ client }: { client: SettingsClient }) {
  const { door, look, busy, does, said, setSaid } = useDoor(client), [code, setCode] = useState<{ code: string; until: string }>();
  const there: AgentDoor["discord"] = door?.discord, asks = there?.asks, waits = !!code && !asks;
  // The code is typed on Discord: the page sees here that it was.
  useEffect(() => {
    if (!waits) return void setCode(undefined);
    const t = setInterval(() => (Date.now() > Date.parse(code!.until) ? setCode(undefined) : document.visibilityState === "visible" && void look()), LOOK_MS);
    return () => clearInterval(t);
  }, [waits, code, look]);
  if (!there || !(there.can || there.as)) return null;
  const typed = code && `/qixi-me link ${code.code}`, then = (run: () => Promise<unknown>) => does(async () => { await run(); await look(); });
  return (
    <section className="account-part" aria-label="Linked accounts" data-part="linked" tabIndex={-1}>
      <h4>Linked accounts</h4>
      <div className="account-door" role="group" aria-label="Discord">
        <span>Discord</span>
        {asks ? (
          <span className="account-door-code" role="alert">
            <span><b>{asks}</b> typed your code on Discord. Is that you? If it isn't, somebody else has seen it.</span>
            <span className="account-door-chips">
              <button type="button" className="mini primary" disabled={busy} onClick={() => then(() => client.call("rooms.discord.isMe", { name: asks, yes: true }))}>Yes, that's me</button>
              <button type="button" className="mini" disabled={busy} onClick={() => then(() => client.call("rooms.discord.isMe", { name: asks, yes: false }))}>No</button>
            </span>
          </span>
        ) : there.as ? (
          <span className="account-door-chips"><b>{there.as}</b><button type="button" className="mini" disabled={busy} title="Signing out of Qixi doesn't end this link" onClick={() => then(() => client.call("rooms.discord.notMe", {}))}>Unlink</button></span>
        ) : typed ? (
          <span className="account-door-code">
            <span>Type this on Discord, in a server that has the Qixi app: as a command, so that nobody else sees it. It works once, until {clockTime(code.until, { hour: "numeric", minute: "2-digit" })}.</span>
            <span className="account-door-chips"><code data-testid="discord-me">{typed}</code><button type="button" className="mini primary" onClick={() => void navigator.clipboard.writeText(typed).then(() => setSaid("Copied."), () => setSaid("The browser didn't copy it: select it and copy that."))}>Copy</button></span>
          </span>
        ) : (
          <span className="account-door-chips"><button type="button" className="mini primary" disabled={busy} onClick={() => does(async () => setCode(await client.call("rooms.discord.me", {})))}>Link Discord</button></span>
        )}
      </div>
      <p className="muted">Not a way to sign in. Whoever gets into that account can call your agents too.</p>
      {said && <p role="status">{said}</p>}
    </section>
  );
}
