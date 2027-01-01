/** What the rules in Your account (Qixi Q0572) offer to choose, and how each is called there. */
import { type AccessWhich, type AgentDoor, type CallRow, type DoorAgent, type DoorPerson, mayCall, type MayCall, opensRow, type ShownCallRow, type ToolPlace, type ToolRow } from "@zhinu/core";

export type Who = ShownCallRow["rules"][number]["who"];
export interface Choice<T> { value: T; label: string }
export const MAY: Choice<MayCall>[] = [{ value: "off", label: "No" }, { value: "ask", label: "Ask me first" }, { value: "yes", label: "Yes" }];
/** The simple answers, in the words of the card and of the room's own menu. */
export const CALL: Choice<MayCall | "rules">[] = [{ value: "off", label: "Nobody" }, { value: "ask", label: "Ask me first" }, { value: "yes", label: "All" }, { value: "rules", label: "Fine grained" }];
export const ALL_SAYS = "Includes all people and all agents";
export const personKey = (p: DoorPerson): string => p.key ?? p.discord ?? `name ${p.name}`;
export const whoKey = (w: Who): string => ("who" in w ? `${w.kind} ${personKey(w.who)}` : w.kind);
export const whichKey = (w: AccessWhich): string => (typeof w === "object" ? `one ${w.one}` : w);

const WHO: Record<string, string> = { myAgents: "My own agents", people: "All people", agents: "All agents" };
export const whoLabel = (w: Who, there = false): string => ("who" in w ? (w.kind === "person" ? w.who.name : `${w.who.name}'s agents`) : there ? "All people there" : WHO[w.kind]!);

export function whoChoices(door: AgentDoor, there: boolean): Choice<Who>[] {
  const all: Who[] = there
    ? [...people(door, true).map((who): Who => ({ kind: "person", who })), { kind: "people" }]
    : [...people(door, false).flatMap((who): Who[] => [{ kind: "person", who }, { kind: "personsAgents", who }]), { kind: "myAgents" }, { kind: "people" }, { kind: "agents" }];
  // Anybody may take any name on Discord: two of one name are told apart by the end of their number there.
  const names = all.map((w) => whoLabel(w, there));
  return all.map((value, i) => ({ value, label: names.filter((n) => n === names[i]).length > 1 && "who" in value && value.who.discord ? `${names[i]} (…${value.who.discord.slice(-4)})` : names[i]! }));
}
const people = (door: AgentDoor, there: boolean) => [...door.others, ...door.allow].filter((p, i, all) => !!p.discord === there && all.findIndex((x) => personKey(x) === personKey(p)) === i);

/** An agent on the person's computer is offered only where a rule can open it: to their own agents. */
export function whichChoices(door: AgentDoor, who: Who): Choice<AccessWhich>[] {
  const its = (door.agents ?? []).filter((a) => a.is === "program" || a.is === "key" || (a.is === "connect" && who.kind === "myAgents" && a.id !== CLAUDE_HOME));
  return [{ value: "any", label: "Any" }, { value: "keys", label: "My AIs with a key" }, ...its.map((a) => ({ value: { one: a.id }, label: a.name }))];
}
const CLAUDE_HOME = "connect:claude";

/** Those that the server can hold to it there: a program with a window of its own never, and Claude Code through Connect answers in no room. */
export const toolAgents = (door: AgentDoor, place: ToolPlace): DoorAgent[] => (door.agents ?? []).filter((a) => a.is === "key" || (a.is === "connect" && (place === "me" || a.id !== CLAUDE_HOME)) || (a.is === "server" && place === "me"));
/** Which of theirs aren't among them, by name. */
export const notHeld = (door: AgentDoor, place: ToolPlace): string[] => (door.agents ?? []).filter((a) => a.is === "program" || (place !== "me" && a.id === CLAUDE_HOME)).map((a) => a.name);

/** Fine grained for the first time begins with what the simple answer meant. */
export const fineCalls = (r: ShownCallRow): ShownCallRow => ({ ...r, is: "rules", ...(r.rules.length || r.is === "rules" ? {} : { rest: r.is }) });
export const fineTools = (r: ToolRow): ToolRow => ({ ...r, is: "rules", ...(r.rules.length || r.is === "rules" ? {} : { rest: r.is === "yes" }) });

/** As the server asks it, where a person is known by more than the name. */
const asked = (r: ShownCallRow): CallRow => ({ ...r, rules: r.rules.map((x) => ({ which: x.which, may: x.may, who: "who" in x.who ? { kind: x.who.kind, who: { name: x.who.who.name, person: `${x.who.who.discord ? "discord:" : ""}${personKey(x.who.who)}` } } : x.who })) });
/** Whether their own agents call each other by this, at least after a yes: none of the server's, which no agent calls. */
export const matesCall = (door: AgentDoor, r: ShownCallRow): boolean => (door.agents ?? []).some((a) => a.is !== "server" && mayCall(asked(r), { agents: true, own: true }, a.id) !== "off");
/** Whether one click from the first to the second would let somebody do more: then it is shown before it is in force. */
export const opens = (was: ShownCallRow, now: ShownCallRow, there: boolean): boolean => opensRow(asked(was), asked(now), there);
/** Some Yes for whichever agent, so for those with a key too, also one that is added later. */
export const anyYes = (r: ShownCallRow): boolean => (r.is !== "rules" ? r.is === "yes" : r.rest === "yes" || r.rules.some((x) => x.which === "any" && x.may === "yes" && !x.gone));
/** "Codex and Antigravity": those on the person's computer that answer in rooms. */
export const atHomeNames = (door: AgentDoor): string => (door.agents ?? []).filter((a) => a.is === "connect" && a.id !== CLAUDE_HOME).map((a) => a.name).join(" and ");
/**
 * Whom a Yes in the rules lets use an AI with a key, and so whose cost it is, in the words of the rule itself: of a rule for Any, or of "Everyone else"
 * (`i` undefined), only where no stricter rule keeps those AIs out, also one that is added later.
 */
export function paysFor(door: AgentDoor, r: ShownCallRow, i?: number): string | undefined {
  const row = asked(r), rule = i === undefined ? undefined : row.rules[i], isKey = (id: string) => id === LATER || !!door.agents?.some((a) => a.id === id && a.is === "key");
  if (!(rule ? rule.may === "yes" && !r.rules[i!]!.gone : r.rest === "yes")) return undefined;
  const which = rule?.which ?? "any", ids = typeof which === "object" ? [which.one].filter(isKey) : [LATER, ...(door.agents ?? []).filter((a) => a.is === "key").map((a) => a.id)];
  const who = rule?.who, callers = !who ? [{ agents: false, own: false }, { agents: true, own: false }] : [{ ...("who" in who ? { who: who.who } : {}), agents: who.kind !== "person" && who.kind !== "people", own: who.kind === "myAgents" }];
  if (!callers.some((c) => ids.some((id) => mayCall(row, c, id) === "yes"))) return undefined;
  return which === "any" ? "Also my AIs with a key: I pay" : "I pay";
}
/** One with a key that the person may add later. */
const LATER = "own:later";
