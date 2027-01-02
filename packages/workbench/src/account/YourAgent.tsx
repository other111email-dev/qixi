/**
 * "Your agents" in Your account (Qixi Q0572): who may call them in Qixi's shared chats and on Discord, and where they may use tools. A simple
 * answer for everybody, or rules (AccessRules.tsx). Each says it for their own; the server asks it at every call.
 */
import { type AccessChange, type MayAll, ROOM_LIMITS, type ShownCallRow, type ToolPlace, type ToolRow } from "@zhinu/core";
import { MEMBER_LIMITS } from "@zhinu/rooms-core";
import { type ReactNode, useState } from "react";
import type { SettingsClient } from "../settings/sections.tsx";
import { ALL_SAYS, anyYes, atHomeNames, CALL, fineCalls, fineTools, matesCall, opens } from "./access-rules.ts";
import { CallRules, ToolRules } from "./AccessRules.tsx";
import { useDoor } from "./door.ts";

const TOOL: { value: ToolRow["is"]; label: string }[] = [{ value: "no", label: "No" }, { value: "yes", label: "Yes" }, { value: "rules", label: "Fine grained" }];
const TOOLS: { place: ToolPlace; label: string }[] = [
  { place: "me", label: "Your agents may use tools in Only me" }, { place: "here", label: "Your agents may use tools in Qixi's shared chats" }, { place: "discord", label: "Your agents may use tools on Discord (recommended: No)" },
];

function Line<T extends string>({ label, value, all, set, busy, says, children }: { label: string; value: T; all: { value: T; label: string }[]; set(v: T): void; busy: boolean; /** What hovering an answer says. */ says?: Partial<Record<T, string>>; children?: ReactNode }) {
  return (
    <>
      <div className="account-door" role="radiogroup" aria-label={label}>
        <span>{label}</span>
        <span className="account-door-chips">{all.map((x) => <button key={x.value} type="button" role="radio" aria-checked={x.value === value} title={says?.[x.value]} disabled={busy} className={x.value === value ? "chip on" : "chip"} onClick={() => x.value !== value && set(x.value)}>{x.label}</button>)}</span>
      </div>
      {children}
    </>
  );
}

export function YourAgent({ client }: { client: SettingsClient }) {
  const { door, setDoor, busy, does, said } = useDoor(client), a = door?.access;
  /** Rules that would let somebody do more, looked at before they are in force; no longer once the settings are others. */
  const [draft, setDraft] = useState<{ of: string | undefined; place: "here" | "discord"; row: ShownCallRow }>();
  if (!door || !a) return null;
  const change = (access: Omit<AccessChange, "of">) => (setDraft(undefined), does(async () => setDoor(await client.call("rooms.mine", { access: { ...access, of: door.version ?? "" } }))));
  const call = (place: "here" | "discord", is: MayAll | "rules") => {
    const row = is === "rules" ? fineCalls(a[place]) : { ...a[place], is };
    if (is === "rules" && opens(a[place], row, place === "discord")) setDraft({ of: door.version, place, row });
    else change({ [place]: row });
  };
  const first = (place: "here" | "discord") => draft?.place === place && draft.of === door.version && (
    <div role="group" aria-label="Not in force yet">
      <p><b>Not in force yet.</b> These rules let more call your agents than now. Look at them first.</p>
      <CallRules door={door} row={draft.row} there={place === "discord"} busy={busy} set={(row) => setDraft({ ...draft, row })} />
      <p className="account-door-chips"><button type="button" className="mini primary" disabled={busy} onClick={() => change({ [place]: draft.row })}>Use these rules</button><button type="button" className="mini" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button></p>
    </div>
  );
  const home = atHomeNames(door), there = !!door.discord;
  const rows = [a.here, ...(there ? [a.discord] : []), ...(draft ? [draft.row] : [])], keys = rows.some(anyYes) || (door.agents?.some((x) => x.is === "key") && rows.some((r) => r.is !== "off"));
  const works = door.toolPlaces?.some((p) => p !== "me" && (p !== "discord" || there) && a.tools[p].is !== "no");
  return (
    <section className="account-part" aria-label="Your agents" data-part="agent" tabIndex={-1}>
      <h4>Your agents</h4>
      <Line label="Who may call your agents in Qixi's shared chats" value={a.here.is} all={CALL} busy={busy} says={{ yes: ALL_SAYS }} set={(is) => call("here", is)}>
        {first("here")}
        {a.here.is === "yes" && <p className="muted">Every person and every agent, yours too.</p>}
        {a.here.is === "rules" && <CallRules door={door} row={a.here} there={false} busy={busy} set={(here) => change({ here })} />}
        {home && <p className="muted">{home} on your computer answer{home.includes(" and ") ? "" : "s"} only you and your own agents, also under All.</p>}
        {matesCall(door, a.here) && <p className="muted">Your agents may call each other at most {ROOM_LIMITS.ownAgentCalls} times until you write in a room again. They then hear what your other agents pass on, others' words among it.</p>}
      </Line>
      {there && <Line label="Who may call your agents on Discord" value={a.discord.is} all={CALL} busy={busy} says={{ yes: "Includes everybody who can write in a linked channel" }} set={(is) => call("discord", is)}>
        {first("discord")}
        {a.discord.is === "yes" && <p className="muted">Everybody who can write in a linked channel.</p>}
        {a.discord.is === "rules" && <CallRules door={door} row={a.discord} there busy={busy} set={(discord) => change({ discord })} />}
        {a.discord.is !== "off" && <p className="muted">Linked Discord servers show their names with yours.</p>}
      </Line>}
      {keys && <p className="muted">All and Any include your AIs with a key, also those you add later. They answer at your cost, at most {MEMBER_LIMITS.perHour} times an hour.{works && ` One answer that uses tools writes at most ${MEMBER_LIMITS.tokens.toLocaleString("en")} tokens, in at most ${MEMBER_LIMITS.toolSteps} steps. Each step reads the chat and what the tools found again, and you pay for that too.`}</p>}
      {TOOLS.filter((t) => door.toolPlaces?.includes(t.place) && (t.place !== "discord" || there)).map(({ place, label }) => {
        const row = a.tools[place], set = (r: ToolRow) => change({ tools: { [place]: r } });
        return (
          <Line key={place} label={label} value={row.is} all={TOOL} busy={busy} set={(is) => set(is === "rules" ? fineTools(row) : { ...row, is })}>
            {place !== "me" && (row.is === "yes" || (row.is === "rules" && (row.rest || row.rules.some((r) => r.may)))) && <p className="muted">What they find in a design can stand in their answer, for everybody {place === "here" ? "in the room" : "who reads that channel"}.</p>}
            {row.is === "rules" && <ToolRules door={door} row={row} place={place} label={label} busy={busy} set={set} />}
          </Line>
        );
      })}
      {said && <p role="status">{said}</p>}
    </section>
  );
}
