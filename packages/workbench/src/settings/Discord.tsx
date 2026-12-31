/** Settings, Server: whether this Qixi is connected to Discord (Q0340), and what to do if not. Nothing where the shared rooms are off. */
import type { DiscordState } from "@zhinu/core";
import { useEffect, useState } from "react";
import type { SettingsClient } from "./sections.tsx";

export function DiscordHere({ client }: { client: SettingsClient }) {
  const [s, setS] = useState<DiscordState>();
  useEffect(() => {
    let live = true;
    const look = () => document.visibilityState === "visible" && void client.call("rooms.discord.state", {}).then((x) => live && setS(x), () => undefined);
    look();
    const t = setInterval(look, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [client]);
  if (!s) return null;
  return (
    <section aria-label="Discord">
      <h4>Discord</h4>
      {s.state === "off" ? <p className="muted">Not set up. With it, a shared room can be linked with a channel on Discord. How: the Discord setup guide, which comes with Qixi.</p>
        : s.state === "on" ? <p>Connected{s.name ? ` as ${s.name}` : ""}. {s.links ? `${s.links} room${s.links === 1 ? " is" : "s are"} linked.` : "No room is linked yet: a shared room's ⋯, Link with Discord."}</p>
        : <p className={s.state === "wrong" ? "error" : undefined} role="status">{s.state === "wrong" ? "Not connected. " : "Connecting. "}{s.why}{/[.)]$/.test(s.why ?? ".") ? "" : "."}</p>}
      {s.state === "on" && s.hints?.map((h) => <p key={h} role="status">{h}</p>)}
      {s.invite && s.state === "on" && <p><a href={s.invite} target="_blank" rel="noopener noreferrer">Add the Qixi app to a Discord server</a></p>}
    </section>
  );
}
