/** The small list on typing @ in a shared room (Qixi Q0122, Q0220): who can be called, and what comes of it. */
import { agentCall, agentsNamed, ALL_AGENTS, allAgents, allNames, EVERYONE, ROOM_LIMITS, saysAll, type RoomMessage, type RoomPerson, type RoomPersonAi } from "@zhinu/core";
import { ownWords } from "@zhinu/rooms-core";

export interface CallChoice { say: string; note: string; /** A coding agent, which answers when it runs. */ program?: true }

/** What stands after the last @ up to the cursor, if a name is being typed there. */
export function typedCall(before: string): string | undefined {
  return /(?:^|[^\p{L}\p{N}_.])@([^@\n]{0,60})$/u.exec(before)?.[1];
}

const say = (p: RoomPerson, name?: string): string => agentCall(p.you ? "me" : p, name === undefined ? undefined : { name }).slice(1);
/** What comes of calling this one: for a coding agent whether it runs, else that it answers here and where the words go. */
function note(p: RoomPerson, ai: RoomPersonAi): string {
  if (ai.update) return "can't answer in rooms yet: update Connect";
  if (ai.not !== undefined) return ai.not;
  const asks = ai.asks ? `asks ${p.name} first` : undefined;
  if (ai.goesTo !== undefined) return [asks ?? "answers here", `words go to ${ai.goesTo}`].join(" · ");
  const a = p.agent, on = ai.runs ?? (!a || a.state === "off" ? undefined : a.state === "running"), state = on === undefined ? undefined : on ? "running" : "not running, reads it later";
  return [...(p.you ? ["yours"] : ai.runs === undefined && a?.program ? [a.program] : []), ...(state ? [state] : []), ...(asks ? [asks] : [])].join(" · ");
}
export function callChoices(people: readonly RoomPerson[], typed: string): CallChoice[] {
  const q = typed.toLowerCase(), fits = (s: string) => s.toLowerCase().includes(q), out: CallChoice[] = [];
  for (const p of people) {
    if (!p.you && fits(p.name)) out.push({ say: p.name, note: p.here ? "here now" : "not here now, reads it later" });
    if (p.agent?.state === "off" && fits(say(p))) out.push({ say: say(p), note: "not now: its person lets nobody call it" });
    const programs = (p.ais ?? []).filter((a) => a.runs !== undefined).length;
    for (const ai of p.ais ?? []) {
      const coding = ai.goesTo === undefined && ai.not === undefined && ai.runs === undefined;
      // Their programs are offered by their own names, so "coding agent" says nothing more; one alone is what "agent" means already.
      if (coding && !ai.main && programs) continue;
      if (ai.runs !== undefined && programs === 1 && p.ais!.some((a) => a.main && a.goesTo === undefined && a.not === undefined) && fits(say(p))) continue;
      const program = ai.goesTo === undefined && ai.not === undefined ? { program: true as const } : {}, name = say(p, ai.name);
      // The one that "agent" means is offered as that, and by its name to whoever types its name.
      if (ai.main && p.agent?.state !== "off" && fits(say(p))) out.push({ say: say(p), note: program.program ? note(p, ai) : `${ai.name} · ${note(p, ai)}`, ...program });
      else if (fits(name)) out.push({ say: name, note: note(p, ai), ...program });
    }
  }
  // Last, so that nobody calls everybody by pressing Enter too soon.
  const n = everyAgent(people).length, all = [
    ...(people.some((p) => !p.you) ? [{ say: EVERYONE.slice(1), note: "the people here are told, no agent is called" }] : []),
    ...(n > 1 ? [{ say: ALL_AGENTS.slice(1), note: `${n} agents, named before you send` }] : []),
  ].filter((c) => fits(c.say));
  return [...out.slice(0, 8), ...all];
}
const everyAgent = (people: readonly RoomPerson[]) => people.flatMap((p) => allAgents(p.ais).map((ai) => ({ p, ai, name: p.you ? `your ${ai.name}` : `${p.name}'s ${ai.name}` })));

const owners = (people: readonly RoomPerson[]) => people.map((who) => ({ who, name: who.name, ais: (who.ais ?? []).map((a) => ({ id: a.name, name: a.name })) }));
const named = (text: string, people: readonly RoomPerson[]) => agentsNamed(text, owners(people), { ais: owners(people.filter((p) => p.you)).flatMap((o) => o.ais) });
/** Without the agents it calls: a thread's title is read by those whom nobody called too. */
export const withoutCalls = (text: string, people: readonly RoomPerson[]): string => [...named(text, people), ...saysAll(text)].sort((a, b) => a.at - b.at).reduceRight((t, c) => t.slice(0, c.at) + t.slice(c.end), text);

export const list = (l: readonly string[]) => {
  const all = [...new Set(l)];
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)!}` : all[0] ?? "";
};
/** Of one's own that the words call, those that an old Qixi Connect keeps from answering here (Q0571): said before sending, with the button for it. */
export function callsOld(text: string, people: readonly RoomPerson[]): string[] {
  const own = people.find((p) => p.you)?.ais ?? [], all = saysAll(text).some((x) => x.all === ALL_AGENTS);
  const hit = named(ownWords(text), people).flatMap((c) => (!c.who || c.who.you ? own.filter((a) => (c.ai ? a.name === c.ai.id : a.main)) : []));
  return own.filter((a) => a.update && (all || hit.includes(a))).map((a) => a.name);
}
/** What calling AIs does, before the message is sent (Q0220): who answers and where the words go. undefined: it calls none that answers from the server. */
export function callsNote(text: string, people: readonly RoomPerson[]): string | undefined {
  const called = new Map<string, { p: RoomPerson; ai: RoomPersonAi; name: string }>();
  for (const c of named(ownWords(text), people)) {
    const p = c.who ?? people.find((x) => x.you), ai = p?.ais?.find((a) => (c.ai ? a.name === c.ai.id : a.main));
    if (p && ai && !ai.update && (ai.goesTo !== undefined || ai.not !== undefined)) called.set(`${p.name}\n${ai.name}`, { p, ai, name: p.you ? `your ${ai.name}` : `${p.name}'s ${ai.name}` });
  }
  const says = saysAll(text), every = says.some((x) => x.all === ALL_AGENTS) ? everyAgent(people) : [];
  for (const x of every) if (x.ai.goesTo !== undefined) called.set(`${x.p.name}\n${x.ai.name}`, x);
  const many = every.length > ROOM_LIMITS.calls;
  const before = [
    ...(says.some((x) => x.all === EVERYONE) ? ["Everybody here is told. @everyone calls no agent."] : []),
    ...(!says.some((x) => x.all === ALL_AGENTS) ? [] : !every.length ? ["There is no agent here that you may call."]
      : [`${ALL_AGENTS} calls ${every.length}: ${list(every.map((x) => x.name))}.${many ? ` That is more than the ${ROOM_LIMITS.calls} one message may call, so it isn't sent: write the names of those you mean.` : every.some((x) => x.ai.goesTo === undefined) ? " Each uses its person's own plan." : ""}`]),
  ];
  if (many) return before.join(" ");
  const all = [...called.values()], now = all.filter((x) => !x.ai.not && !x.ai.asks), first = (s: string) => s[0]!.toUpperCase() + s.slice(1);
  return all.length || before.length ? [
    ...before,
    ...(now.length ? [`${first(list(now.map((x) => x.name)))} will answer: the newest messages here go to ${list(now.map((x) => x.ai.goesTo!))}.`] : []),
    ...all.filter((x) => x.ai.asks && !x.ai.not).map((x) => `${first(x.name)} answers only if ${x.p.name} says yes: the newest messages here then go to ${x.ai.goesTo!}.`),
    ...all.filter((x) => x.ai.not).map((x) => `${first(x.name)} can't answer here. ${x.ai.not!}.`),
  ].join(" ") : undefined;
}

/** Whom the box named for @all agents, to send along with the words. */
export const allOf = (text: string, people: readonly RoomPerson[]): { all?: string[] } => (saysAll(text).some((x) => x.all === ALL_AGENTS) ? { all: allNames(people) } : {});
/** What to mark in a message: only the calls Qixi recorded, so nothing looks like a call that waits for nobody's yes. */
export const callNames = (m: Pick<RoomMessage, "by" | "calls"> & Partial<Pick<RoomMessage, "ai" | "turns" | "everyone">>): string[] =>
  [
    ...(m.ai ? (m.turns ?? []).map((t) => t.name) : []),
    ...(m.everyone ? [EVERYONE.slice(1)] : []),
    ...(m.calls ?? []).flatMap((c) => c.as?.map((a) => a.slice(1)) ?? (c.agent ? [`${c.name}'s agent`, ...(c.name === m.by ? ["my agent"] : [])] : c.ai ? [c.ai] : [c.name])),
  ].sort((a, b) => b.length - a.length);
