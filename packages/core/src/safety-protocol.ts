/**
 * Reporting, blocking, and asking before a chat first goes to an AI service (Qixi Q0420).
 *
 * What a person said once (the rules, an AI service, whom they blocked) is theirs on the whole server, so where there are
 * several knowledge bases the front keeps it (front-methods.ts) and tells each process what it needs. Only a person in a
 * browser says any of it, never a program with a key.
 */
import type { RoomFile } from "./rooms-protocol.ts";

/** The page with the rules, open to anybody. */
export const TERMS_PATH = "/terms";
/** The rules as they are now (@qixi/words): whoever agreed to an older number is asked again before anything opens. Raise it when what is asked of people changes, not for a comma. */
export const RULES_VERSION = 2; // 2: 13 and over, at one's own risk (Q0590)

/** Whom a message goes to, that the person hasn't said OK to. `id`: "anthropic", "openai", "google", a host, or "agent:…" for somebody's agent in a room. */
export interface AiAsk {
  id: string;
  /** Who gets it, by name: "Anthropic", "Ben's agent". */
  name: string;
  /** How it gets there, where that isn't plain: "Codex on your computer". */
  way?: string;
}
/** What is missing before this can be done: an OK for that service. */
export type Asked = { ai: AiAsk };

const MARK = " [qixi-asks ";
/** An error's words with what is missing at the end: a program shows the words, a page asks and sends again. */
export const askingError = (words: string, a: Asked): Error => new Error(`${words}${MARK}${JSON.stringify(a)}]`);
/** What an error asks for, if it does. */
export function askedIn(message: string): Asked | undefined {
  const at = message.lastIndexOf(MARK);
  if (at < 0 || !message.endsWith("]")) return undefined;
  try {
    const a = JSON.parse(message.slice(at + MARK.length, -1)) as { ai?: Partial<AiAsk> };
    if (typeof a.ai?.id !== "string" || typeof a.ai.name !== "string") return undefined;
    return { ai: { id: a.ai.id, name: a.ai.name, ...(typeof a.ai.way === "string" ? { way: a.ai.way } : {}) } };
  } catch {
    return undefined;
  }
}
/** The same of an error as a page or program gets it: over the connection what is missing goes beside the words (client.ts), so a page from before Q0420 and an agent read words alone. */
export const askedOf = (e: unknown): Asked | undefined => (e as { asks?: Asked } | undefined)?.asks ?? askedIn(e instanceof Error ? e.message : "");
/** The words alone. */
export const withoutAsk = (message: string): string => (askedIn(message) ? message.slice(0, message.lastIndexOf(MARK)) : message);

export const needsAiOk = (a: AiAsk): Error => askingError(`Nothing was sent: this would go to ${a.name}${a.way ? ` (${a.way})` : ""} for the first time, and the person hasn't said OK to that. They do in Qixi: in the chat, or in Your account, under Who your chats go to.`, { ai: a });
/** For a person's agent that calls somebody's: nobody can ask on its way, so its words say who can, and where. */
export const needsAgentOk = (all: AiAsk[]): Error => {
  const names = all.map((a) => a.name).join(" and "), it = all.length > 1 ? "them" : "it";
  return askingError(`Nothing was written. What you write would go to ${names}, and your person hasn't said OK to that yet; only they can. Tell them: in Qixi, with this knowledge base open, "Your account", "Who your chats go to", "OK, it may". ${all.length > 1 ? "Each has" : "It has"} a line there now. Then write it again. Without calling ${it} you can write it now.`, { ai: all[0]! });
};
/** For a program of somebody who hasn't agreed to the rules as they are now: their browsers get nowhere before that (gate.ts), so only programs hear this. */
export const needsRules = (): Error => new Error(`Nothing was sent: your person hasn't agreed to this Qixi's rules yet (${TERMS_PATH}), and only they can. Tell them: open Qixi in a browser, read the rules and press Agree. Then write it again. Everything that isn't writing to others goes on working.`);

export interface SafetyBlock {
  /** What `safety.unblock` takes. */
  id: string;
  name: string;
  /** Somebody on Discord who is no person here. */
  discord?: true;
  at: string;
}
export interface SafetyMine {
  /** Whether the rules are asked for here (where people sign in), and when this person agreed. */
  rules?: { at?: string };
  ais: { id: string; name: string; at: string }[];
  blocks: SafetyBlock[];
  /** Whom one could block or report without a message of theirs at hand: people in this knowledge base. */
  others: string[];
  /** For a server admin: reports that nobody has done yet, but for those about them. */
  reports?: number;
  /** With it: another word whenever that list is another one, also when as many wait. */
  reportsAs?: string;
}

/** The reasons to choose from. */
export const REPORT_REASONS = [
  { id: "harassment", label: "Harassment, threats or hate" },
  { id: "sexual", label: "Sexual content" },
  { id: "child", label: "Harm to children" },
  { id: "violence", label: "Violence or danger" },
  { id: "private", label: "Somebody's private data" },
  { id: "spam", label: "Spam or fraud" },
  { id: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]["id"];
export const REPORT_LIMITS = {
  /** Characters of one's own words, and of an AI's answer or a question sent along. */
  words: 1000, answer: 20_000,
  /** Reports by one person in an hour and in a day. */
  hour: 10, day: 30,
  /** On one server together. */
  most: 1000,
  /** Bytes of files kept with one report; of more only the names. */
  fileBytes: 25_000_000,
  /** Days after a report is marked as done, and days after it came whatever happened with it: then it is deleted. */
  doneDays: 30, mostDays: 365,
} as const;

/** What is reported: a message in a room, a person here, or an answer in the person's own chat with exactly what they chose to send. */
export type ReportAbout = { message: { room: string; id: string } } | { person: string } | { answer: { ai: string; text: string; question?: string } };

/** What a report would send, and to whom: shown before it goes. */
export interface ReportPreview {
  /** How many server admins get it: not one it is about. 0: there is nobody, and it can't be sent. */
  admins: number;
  /** The person's own list is where it goes: they are an admin. */
  you?: true;
  /** It is about an admin, or their agent. */
  aboutAdmin?: true;
  /** Who runs the server, where its owner said so. */
  operator?: { name: string; contact?: string };
  /** Of a message: what goes along. */
  message?: { by: string; agent?: string; discord?: true; text: string; files: string[]; at: string; /** The room's title. */ title: string; /** The knowledge base's name, where the admins get it. */ kb?: string };
}

export interface ReportFile extends Pick<RoomFile, "name" | "size" | "kind"> {
  /** It is kept with the report: `report.file` gives it. */
  kept?: true;
}
export interface Report {
  id: string;
  at: string;
  /** Who sent it. */
  by: string;
  reason: ReportReason;
  words?: string;
  about:
    | { kind: "message"; /** The knowledge base, on a server with several. */ kb?: string; room: string; title: string; message: string; by: string; /** Still somebody here. */ here?: true; agent?: string; discord?: true; at: string; text: string; files: ReportFile[] }
    | { kind: "person"; name: string; here?: true }
    /** As the person sent it: Qixi doesn't look into their chat to compare. */
    | { kind: "answer"; ai: string; text: string; question?: string };
  /** An admin took the message back from here. */
  removed?: { at: string; by: string };
  done?: { at: string; by: string };
  /** The day it is deleted. */
  until: string;
}
export interface ReportList {
  reports: Report[];
  /** What `safety.mine` says in `reportsAs` as long as nothing changes. */
  as: string;
}

export interface SafetyMethods {
  "safety.mine": { params: Record<string, never>; result: SafetyMine };
  "safety.ai.ok": { params: AiAsk; result: SafetyMine };
  "safety.ai.withdraw": { params: { id: string }; result: SafetyMine };
  /** The writer of a message, or a person here by name. */
  "safety.block": { params: { message: { room: string; id: string } } | { person: string }; result: SafetyMine };
  "safety.unblock": { params: { id: string }; result: SafetyMine };
  "report.preview": { params: { about: ReportAbout }; result: ReportPreview };
  "report.send": { params: { about: ReportAbout; reason: ReportReason; words?: string }; result: { admins: number } };
  /** For the server admins. Never one about the admin who asks. */
  "report.list": { params: Record<string, never>; result: ReportList };
  "report.file": { params: { id: string; file: number }; result: ReportFile & { data: string } };
  "report.done": { params: { id: string; done: boolean }; result: ReportList };
  /** Takes the reported message back in its room, and in Discord where it went. */
  "report.remove": { params: { id: string }; result: ReportList };
}
