/**
 * Whose AI a Qixi server uses (Q0080, batch 49 item 11). Additive in zhinu/v5.
 *
 *  - The owner sets up AIs of the server, each a single model, and says per person which of them they may use and how
 *    much. Nobody may use any until the owner says so.
 *  - Everyone may bring their own AI, or use none; no setting takes that away.
 *
 * A key never leaves the server: these messages say that one is saved, its name and whether it works.
 * People only: an agent, whoever it works for, neither gives anyone an AI nor changes a limit or a key.
 */
import type { AccessLevel } from "./access-protocol.ts";
import type { ConnectAi, ConnectAiState } from "./connect-protocol.ts";

/** Where a model runs: Anthropic's API, another service with an OpenAI-compatible API, or a computer of the owner's. */
export type AiWhere = "anthropic" | "compat" | "local";

/** The times a limit can be for, shortest first. Days, weeks (from Monday) and months begin at midnight of the server's own time zone. */
export const AI_SPANS = ["h5", "day", "week", "month"] as const;
export type AiSpan = (typeof AI_SPANS)[number];
/** Column heads, and "in <…>". */
export const AI_SPAN_NAMES: Record<AiSpan, string> = { h5: "5 hours", day: "Day", week: "Week", month: "Month" };

/** What one person may use of one model, in the model's unit; absent: no limit. */
export type AiLimits = Partial<Record<AiSpan, number>>;

/** The owner's own entry, in $ for a million tokens; there is no built-in price. `cached`: read from the service's cache. */
export interface AiPrice {
  in: number;
  out: number;
  cached?: number;
}

/** A model the service offers. */
export interface AiOffered {
  id: string;
  name: string;
}

export interface AiKeyInfo {
  id: string;
  name: string;
  where: "anthropic" | "compat";
  /** The service's address (compat). */
  baseUrl?: string;
  works: boolean;
  /** Its service gives no way to check a key before it is used: nobody knows yet whether it works. */
  unchecked?: boolean;
  /** Since when it works, or doesn't. */
  since: string;
  /** Why it doesn't, in words, without the key. */
  why?: string;
  /** The names of the models that use it. */
  usedBy: string[];
}

export interface AiModelInfo {
  id: string;
  /** What people read after "Server AI:". */
  name: string;
  where: AiWhere;
  model: string;
  /** The saved key it uses, by id. */
  key?: string;
  /** Its address (local). */
  baseUrl?: string;
  price?: AiPrice;
  /** Limits and use are in dollars when the owner entered prices, else in tokens. */
  unit: "$" | "tokens";
  /** For each person who has none of their own for it. */
  limits: AiLimits;
  /** Everyone together, in a month. */
  everyone?: number;
  /** Used by everyone this month. */
  used: number;
  /** It doesn't answer: why, for the owner. */
  problem?: string;
}

/** A limit that is reached: which, and when it counts again. */
export interface AiFull {
  span: AiSpan | "everyone";
  until: string;
}

/** What a person has used of a model. */
export interface AiUse {
  unit: "$" | "tokens";
  /** Used in each span so far. */
  amount: Record<AiSpan, number>;
  /** Of the limit that is nearest to being reached: how much of it (0 to 1). Absent: no limits. */
  part?: { span: AiSpan; of: number };
  full?: AiFull;
}

export interface AiPersonInfo {
  name: string;
  level: AccessLevel;
  /** The models they may use, by id. An owner may use all and has no limits. */
  may: string[];
  /** Limits of their own, by model: these count instead of the model's. */
  own: Record<string, AiLimits>;
  use: Record<string, AiUse>;
  /** Models they reached a limit of and asked for more of. */
  asks?: string[];
  /** Models the owner picked for them whose "without a limit?" isn't answered: not theirs until it is. The question, as it is now. */
  waiting?: { model: string; ask: string }[];
}

export interface AiState {
  models: AiModelInfo[];
  keys: AiKeyInfo[];
  people: AiPersonInfo[];
  /** Turned off for everyone but the owners. */
  off: boolean;
  /** The settings file can't be read, so nobody but an owner's own AI answers: why. */
  broken?: string;
}

/** How a person's own AI is reached. */
/** `gemini`: Google's Gemini with a key of the person's Google account; Qixi knows its address and picks the model (Q0210). */
export type AiOwnKind = "anthropic" | "compat" | "gemini";

export interface AiOwn {
  kind: AiOwnKind;
  model: string;
  /** What the service offered when the key was checked. */
  models: AiOffered[];
  baseUrl?: string;
  /** The service gave no way to check the key, and it hasn't answered yet. */
  unchecked?: boolean;
  /** Gemini: today's free use of this model is over, until then. */
  over?: string;
  /** Saved on the server (else in memory until they sign out or the server restarts). */
  kept: boolean;
}

/**
 * What a chat uses: `server:<id>`, their own (`own:anthropic`, `own:compat`, `own:gemini`), `program` (their Claude Code or another
 * MCP program, which answers on their own computer), `none`, or (owners) `computer`: this computer's choice (chat.json).
 * `connect`: the coding agent on their own computer answers here (Q0270), whichever is ready there, or the one named.
 */
export type AiChoice = `server:${string}` | `own:${AiOwnKind}` | "program" | "none" | "computer" | "connect" | `connect:${ConnectAi}`;

/** The AIs on a person's own computer (Q0270), as their page shows it. */
export interface ConnectMine {
  /** They have connected one, whether or not it is on. */
  has: boolean;
  /** It asked for work within the last moments. */
  connected: boolean;
  /** Claude Code too is offered to them that way (Q0470). */
  claude?: true;
  /** What is on it, as it last said. */
  ais: { ai: ConnectAi; state: ConnectAiState; model?: string }[];
  /** Of each computer that is there now, by its program's id: what is on it. */
  computers?: ConnectComputer[];
  /** Why the one they chose can't answer now, in words. */
  why?: string;
  /** Computers whose Qixi Connect is too old to work here (Q0330), by their program's id, while none is there that isn't. */
  old?: string[];
}

export interface ConnectComputer {
  id: string;
  ais: ConnectMine["ais"];
  /** The switch for Antigravity (Q0571). `asks`: it is there, and its person hasn't said yes on that computer yet. Absent: none is there, or the program doesn't say. */
  antigravity?: "on" | "off" | "asks";
  /** Of its ready AIs, those this Qixi Connect is too old for in a shared room (the check that refuses the call): they aren't called available. */
  notInRooms?: ConnectAi[];
  /** Its Qixi Connect is older than the one this Qixi hands out, and these need the newer one, in words: "Antigravity". */
  newer?: string;
  /** Its Qixi Connect is from before the switch for Antigravity: nothing to install there helps. Said also where this Qixi has no newer one to hand out. */
  before?: true;
}

export interface AiMine {
  choice: AiChoice;
  /** The server's AIs this person may use now. `goesTo`: where their words go; absent: a computer of the owner's. `by`: whose key. */
  server: { id: string; name: string; goesTo?: string; by?: string; use: AiUse; asked?: boolean }[];
  /** The one they had chosen that they may not use any more, or that is turned off: its name. */
  gone?: string;
  own: Partial<Record<AiOwnKind, AiOwn>>;
  /** This window may use this computer's own choice (an owner's). */
  computer: boolean;
  /** This Qixi is a server (Q0059): "this computer" is the server's, not the one its owner sits at. */
  hosted?: true;
  /** This window's person may make keys for programs of their own (Q0081): signed in, and not Qixi's own window on its own computer. */
  programs?: true;
  /** Only where this Qixi offers it to them. */
  connect?: ConnectMine;
  /** Instead of `connect`: it is offered to them, but not in this browser, which is new (Q0117). */
  connectNew?: true;
  /** With `connectNew`: they have connected a computer. */
  connectNewHas?: true;
  /** A question sent now would go to a model. */
  ready: boolean;
  /** Where Anthropic keys are sent when the server sends them somewhere else than to Anthropic (ANTHROPIC_BASE_URL). */
  anthropicAt?: string;
  /** The same for Gemini keys (QIXI_GEMINI_URL). */
  geminiAt?: string;
}

/** A program of a person's own (Claude Code, another MCP program) that may connect as them. */
export interface AiProgram {
  id: string;
  name: string;
  at: string;
  /** When it last called; none: it never did. */
  lastSeen?: string;
  /** Its AI answers in this person's chat (Q0270). */
  computer?: true;
}

export interface AiMethods {
  /** Everything the owner sets up and sees about AIs. */
  "ai.state": { params: Record<string, never>; result: AiState };
  /** The models a saved key's service, or a local address, offers. An empty list: it answered, without one. */
  "ai.offered": { params: { key?: string; baseUrl?: string }; result: { models: AiOffered[]; /** The address that answered, when it is another than the one given (…/v1). */ baseUrl?: string } };
  /** Check a key with its service, and save it only when it is accepted. `replace`: the saved key it takes the place of. */
  "ai.key.save": { params: { name: string; where: "anthropic" | "compat"; key: string; baseUrl?: string; replace?: string }; result: { id: string; models: AiOffered[]; state: AiState } };
  "ai.key.remove": { params: { id: string }; result: AiState };
  /** Add a model, or change one (`id`). What is absent is taken away. */
  "ai.model.save": { params: { id?: string; name: string; where: AiWhere; model: string; key?: string; baseUrl?: string; price?: AiPrice }; result: AiState };
  "ai.model.remove": { params: { id: string }; result: AiState };
  /**
   * The limits of a model for each person, and for everyone together in a month. Taking the last one away from a paid
   * model that people may use answers `ask` and does nothing, until `sure`.
   */
  "ai.model.limits": { params: { id: string; limits: AiLimits; everyone?: number | null; sure?: boolean }; result: { ask?: string; state: AiState } };
  /**
   * What a person may use: `may` for one model, or their own limits for it (null: the model's again). Giving somebody a
   * model of a paid service that has no limit answers `ask` (a question to show) and does nothing, until `sure`.
   */
  "ai.person": { params: { person: string; model: string; may?: boolean; limits?: AiLimits | null; sure?: boolean }; result: { ask?: string; state: AiState } };
  /** Let a person who reached a limit of a model go on for today. */
  "ai.more": { params: { person: string; model: string }; result: AiState };
  /** Tell the owners that you'd like to go on with a model whose limit you reached: said on their Server page, once. */
  "ai.ask": { params: { model: string }; result: AiMine };
  /** Turn the server's AIs off (or on again) for everyone but the owners. */
  "ai.off": { params: { off: boolean }; result: AiState };

  /** What the person who asks may choose from, and what they use now. */
  "ai.mine": { params: Record<string, never>; result: AiMine };
  "ai.choose": { params: { choice: AiChoice }; result: AiMine };
  /** Their own key or address: checked, then used for their chats only. `keep`: save it on the server, else only until they sign out. */
  "ai.own.set": { params: { kind: AiOwnKind; key?: string; baseUrl?: string; model?: string; keep?: boolean }; result: AiMine };
  "ai.own.remove": { params: { kind: AiOwnKind }; result: AiMine };
}

export interface AiProgramMethods {
  /** Programs of the person's own that may connect as them. */
  "ai.programs": { params: Record<string, never>; result: { programs: AiProgram[]; url?: string; /** The person's newest one-time code, by its id: any earlier one is dead. None: not known (none made since this Qixi started). */ code?: string } };
  /** A key for one: said once, for what connects it. */
  "ai.program.add": { params: { name: string }; result: { program: AiProgram; key: string; url?: string } };
  /**
   * A one-time code for a message that the person's agent sets itself up from (Q0127): it gets a key for it at `/connect`. The key's
   * `id` in the list is the code's then. `url`: as in the others, without it the page's own address.
   */
  "ai.program.code": { params: { /** For Qixi Connect (Q0270), exchanged at `/computer/pair`. */ computer?: true }; result: { id: string; code: string; expires: string; url?: string; /** The SHA-256 of the program that this Qixi hands out, for `setupLine` (Q0330); none: it has none to hand out. */ setup?: string } };
  /** Antigravity on or off on a computer of the person's own (Q0571). On starts nothing that wasn't said yes to there. */
  "ai.program.antigravity": { params: { id: string; on: boolean }; result: { programs: AiProgram[]; url?: string } };
  "ai.program.end": { params: { id: string }; result: { programs: AiProgram[]; url?: string } };
}

/** An amount as people read it: "$1.20", "0.4 M", "350 k". */
export function aiAmount(n: number, unit: "$" | "tokens"): string {
  if (unit === "$") return n > 0 && n < 0.01 ? "under $0.01" : `$${n >= 100 ? Math.round(n) : n.toFixed(2)}`;
  if (n >= 1e6) return `${trim(n / 1e6)} M`;
  if (n >= 1e3) return `${trim(n / 1e3)} k`;
  return String(Math.round(n));
}
const trim = (n: number) => (n >= 100 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

/** What somebody typed as a limit: "$5", "1.50", "500k", "2 M", "500,000". undefined: empty (no limit); NaN: not a number. */
export function parseAiAmount(text: string, unit: "$" | "tokens"): number | undefined {
  let t = text.trim();
  if (!t) return undefined;
  // "500,000" and "1 000 000" are thousands, as the page writes numbers; "0,50" is a half.
  if (/^\$?\s*[1-9]\d{0,2}([, ]\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/[, ]/g, "");
  // "1.000" is a thousand to some and one to others, and "1,500k" is no way to write either: not guessed.
  if (/^\$?\s*[1-9]\d{0,2}[.,]\d{3}(?!\d)/.test(t)) return NaN;
  const m = /^\$?\s*(\d+(?:[.,]\d+)?)\s*([kKmM])?$/.exec(t);
  if (!m || (unit === "$" && m[2])) return NaN;
  // A part of a token is nothing: "500.000" was meant as something else, so it isn't guessed.
  if (unit === "tokens" && !m[2] && /[.,]/.test(m[1]!)) return NaN;
  return Number(m[1]!.replace(",", ".")) * (m[2] ? (/k/i.test(m[2]) ? 1e3 : 1e6) : 1);
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** When a limit counts again, on the clock of whoever reads it (call it in the page, not on the server): "at 14:20", "on Monday at 00:00", "on 1 January at 00:00". */
export function aiUntilText(full: AiFull): string {
  const d = new Date(full.until);
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (full.span === "h5" || full.span === "day") return `at ${hm}`;
  return full.span === "week" ? `on ${DAYS[d.getDay()]} at ${hm}` : `on ${d.getDate()} ${MONTHS[d.getMonth()]} at ${hm}`;
}

const USED_UP: Record<AiSpan, string> = { h5: "these 5 hours'", day: "today's", week: "this week's", month: "this month's" };

/** "You have used up today's AI credits for Sonnet 5.6", or about someone: "Mei has used up …". */
export function aiFullText(full: AiFull, model: string, who?: string): string {
  if (full.span === "everyone") return `${model} is used up for this month, by everyone together`;
  return `${who ? `${who} has` : "You have"} used up ${USED_UP[full.span]} AI credits for ${model}`;
}
