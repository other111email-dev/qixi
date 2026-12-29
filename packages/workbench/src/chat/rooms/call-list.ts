/** The small list on typing @ in a shared room (Qixi Q0122): who can be called, and what comes of it. */
import type { RoomMember, RoomMessage, RoomPerson } from "@zhinu/core";

export interface CallChoice { say: string; note: string }

/** What stands after the last @ up to the cursor, if a name is being typed there. */
export function typedCall(before: string): string | undefined {
  return /(?:^|[^\p{L}\p{N}_.])@([^@\n]{0,60})$/u.exec(before)?.[1];
}

const note = (p: RoomPerson): string => {
  const a = p.agent!, state = a.state === "running" ? "running" : a.state === "off" ? "not now: its person lets nobody call it" : "not running, reads it later";
  return `${p.you ? "yours · " : a.program ? `${a.program} · ` : ""}${state}`;
};
export function callChoices(people: readonly RoomPerson[], typed: string, ais: readonly RoomMember[] = []): CallChoice[] {
  const q = typed.toLowerCase(), all: CallChoice[] = ais.map((m) => ({ say: m.name, note: `AI, ${m.mine ? "yours" : `${m.by}'s`} · ${m.away ? "can't answer now" : m.mine || m.others ? "answers here" : `only ${m.by} can call it`}` }));
  for (const p of people) {
    if (!p.you) all.push({ say: p.name, note: p.here ? "here now" : "not here now, reads it later" });
    if (p.agent) all.push({ say: `${p.name}'s agent`, note: note(p) });
  }
  return all.filter((c) => c.say.toLowerCase().includes(q)).slice(0, 8);
}

/** What to mark in a message: only the calls Qixi recorded, so nothing looks like a call that waits for nobody's yes. */
export const callNames = (m: Pick<RoomMessage, "by" | "calls" | "turns">): string[] =>
  [...(m.turns ?? []).map((t) => t.name), ...(m.calls ?? []).flatMap((c) => (c.agent ? [`${c.name}'s agent`, ...(c.name === m.by ? ["my agent"] : [])] : [c.name]))].sort((a, b) => b.length - a.length);
