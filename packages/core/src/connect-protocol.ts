/**
 * What Qixi and "Qixi Connect" say to each other (Qixi Q0270): the small program on a person's own computer that starts
 * their own coding agent for a message they wrote in their own Qixi chat. This file is the contract. It imports nothing,
 * so the program can take it as it is.
 *
 * The program always asks, Qixi never calls: HTTPS POST with JSON both ways, to `<qixi>/computer/…`. `<qixi>` is the
 * address from the pairing line, with `/k/<id>` where a server has several knowledge bases. Never with an Origin header.
 *
 *   setup  GET, no credential, no secret in it  → the program itself, as one file that installs it (Q0330)
 *   who    no credential; a one-time code       → WhoReply: whose it is; the code can still be used
 *   pair   no credential; a one-time code       → PairReply
 *   next   Authorization: Bearer <link>          → NextReply, held open up to HOLD_MS while there is nothing
 *   tell   Authorization: Bearer <link>          → TellReply
 *   end    Authorization: Bearer <link>, `{ v }` → `{}`: the program forgets this Qixi (uninstalled)
 *
 * Anything but 200 is a `ConnectRefusal`, or (a proxy, a server that restarts) no JSON at all: then try again.
 */

export const CONNECT_VERSION = 1;
/** The program's own version, as this Qixi hands it out. */
export const CONNECT_PROGRAM = "0.6.0";
export const CONNECT_PATHS = { page: "/computer", setup: "/computer/setup", who: "/computer/who", pair: "/computer/pair", next: "/computer/next", tell: "/computer/tell", end: "/computer/end" } as const;

/** In Qixi's words when nobody knows how far a job came: the page then offers to go on, not to ask again (Q0250). */
export const PART_DONE = "Part of it may be done";

/** Numbers both sides keep to. Chosen, not measured. */
export const CONNECT_LIMITS = {
  /** `next` is answered within this. The program gives up on a request after 15 s more, and asks again. */
  holdMs: 25_000,
  /** Nothing heard for this long: Qixi says that the computer isn't connected. */
  awayMs: 40_000,
  /** The same while it works on something: what it did meanwhile isn't known, and the job is over. */
  lostMs: 90_000,
  /** A job that no program took by then is taken back; none starts it later. */
  takeMs: 30_000,
  /** The longest one job may take. */
  jobMinutes: 20,
  /** Letters of a person's message; of one block of text; of a whole answer. */
  message: 32_000, block: 16_000, answer: 400_000,
  /** One `tell`: bytes, and things said in it. */
  tellBytes: 128_000, tellSaid: 100,
  /** Requests of one link in a minute. */
  nextPerMinute: 60, tellPerMinute: 300,
  /** Jobs of one person at once (one for each chat), and in an hour. */
  jobsAtOnce: 2, jobsPerHour: 60,
  /** The same for answers in shared rooms (`ConnectJob.words`), counted apart, so that a room never takes the place of the person's own chat. */
  wordsAtOnce: 2, wordsPerHour: 30, wordsMinutes: 2,
  /** Computers of one person. */
  computers: 3,
} as const;

/** The coding agents it can start. */
export type ConnectAi = "codex" | "antigravity" | "claude";
export const CONNECT_AIS: Record<ConnectAi, string> = { codex: "Codex", antigravity: "Antigravity", claude: "Claude Code" };
/**
 * Those that came later (Q0470). A Qixi from before refuses a whole `next` with a name in it that it doesn't know, and another may not offer
 * it to this person: so the program looks for one of these, starts it and speaks of it only while `NextReply.more` names it.
 */
export const CONNECT_LATER: readonly ConnectAi[] = ["claude"];
/** Those that the program starts only after a yes on the computer itself, whatever Qixi says (Q0470, Q0571). */
export const CONNECT_YES: readonly ConnectAi[] = ["claude", "antigravity"];
/** Those that their person turns on and off in Your account (Q0571). On: once the yes was said. */
export const CONNECT_SWITCHED: readonly ConnectAi[] = ["antigravity"];

/** The first program that knows `ConnectJob.words`. */
export const CONNECT_WORDS_FROM = [0, 5, 0] as const;
/** The first that knows `NextRequest.asks` and `NextReply.off`. */
export const CONNECT_SWITCH_FROM = [0, 6, 0] as const;

/** Every credential of a link looks so. It is good for next, tell and end, and for nothing else in Qixi. */
export const CONNECT_LINK = /^qixi-computer-[\w-]{43}$/;

/** What a person copies in Qixi and gives to the program: `<qixi>/computer#<code>`. The code works once, for 15 minutes. */
export function pairingLine(qixi: string, code: string): string {
  return `${qixi}${CONNECT_PATHS.page}#${code}`;
}
export function readPairingLine(line: string): { qixi: string; code: string } | undefined {
  const m = /^\s*(https?:\/\/[^\s#?]+)\/computer#([a-z0-9-]{10,60})\s*$/i.exec(line);
  return m ? { qixi: m[1]!, code: m[2]! } : undefined;
}

/** Where the line puts the file; it takes itself away again. */
const SETUP_AT = ".qixi-connect-setup";
/**
 * The one line that a person pastes into a terminal (Q0330): fetches the program, checks that it is the one the page means, and starts it with the
 * pairing line. Nothing runs before all of it is there and checked. The code is a variable of that one start, so that it stands in no list
 * of processes; in the shell's history it is worth nothing once used, or after 15 minutes. For bash, zsh, dash and fish on Linux.
 * Undefined for an address or a hash that isn't plain: a shell would read more into it.
 */
export function setupLine(qixi: string, code: string, sha256: string): string | undefined {
  if (!/^https?:\/\/[\w.:/~[\]-]+$/.test(qixi) || !/^[a-z0-9-]{10,60}$/i.test(code) || !/^[0-9a-f]{64}$/.test(sha256)) return undefined;
  return `curl -fsSo ~/${SETUP_AT} '${qixi}${CONNECT_PATHS.setup}' && echo "${sha256}  $HOME/${SETUP_AT}" | sha256sum -c --quiet && QIXI_CONNECT_LINE='${pairingLine(qixi, code)}' sh ~/${SETUP_AT}`;
}

export interface WhoRequest {
  v: number;
  code: string;
}
export interface WhoReply {
  v: number;
  person: string;
  level: "edit" | "look";
}
export interface PairRequest {
  v: number;
  code: string;
  /** What the person knows this computer by, for their list. */
  name: string;
  /**
   * The `link` that this computer has for this Qixi (Q0571). Of the same person's it goes on, with its `key` and what was off, and the reply says
   * `goesOn`. Of one that Qixi doesn't find nothing is known: this is a new one, and all that can be off is off.
   */
  replaces?: string;
  /** To be off from the start: what a yes is kept for on the computer though its connection is gone, and with it what its person had set. */
  off?: ConnectAi[];
}
export interface PairReply {
  v: number;
  /** For next, tell and end. */
  link: string;
  /** For the AI's work in Qixi: the bearer key of `mcp`, like any coding agent's (Q0127). Never sent to next, tell or end. */
  key: string;
  mcp: string;
  /** Whose Qixi it is and what they may do there, to be shown: "Connected as Ben". */
  person: string;
  level: "edit" | "look";
  /** As in `NextReply`. */
  more?: ConnectAi[];
  off?: ConnectAi[];
}
/** The connection that `PairRequest.replaces` names goes on: the computer keeps its `link` and `key`. */
export type PairGoesOn = Omit<PairReply, "link" | "key"> & { goesOn: true };

export interface NextRequest {
  v: number;
  /** Random, new each time the program starts. Qixi gives a job to one run only. */
  run: string;
  /** The program's own version. */
  program: string;
  /** What is on the computer now. */
  ais: { ai: ConnectAi; state: ConnectAiState; /** The model it will use, if the AI's own program says so. */ model?: string }[];
  /** On the computer, and not started before its person says yes there (`CONNECT_YES`). Optional; an older Qixi passes over it. */
  asks?: ConnectAi[];
  /** The jobs it works on. */
  jobs: string[];
}
export type ConnectAiState = "ready" | "missing" | "signedOut";

export interface ConnectJob {
  id: string;
  /** The same for every message of one chat; says nothing else. */
  chat: string;
  ai: ConnectAi;
  /** Exactly what the person wrote: nothing of the design, the chat before it or anybody else is in it. */
  text: string;
  /** The AI's own id of the conversation to go on with, as this computer said it before. Gone there: begin a new one. */
  conversation?: string;
  /** The program ends the AI after this many minutes and says `tooLong`. */
  minutes: number;
  /**
   * An answer for a shared room (Qixi Q0570): `text` has words of others, strangers among them. The AI gets no Qixi, no key, no tool and no
   * conversation; it answers in words, and nothing of it is kept. Only for a program from `CONNECT_WORDS_FROM` on: one before
   * would start it as for the person's own chat.
   */
  words?: true;
}
export interface NextReply {
  v: number;
  /** Take each with a `tell` before anything is started. One may come again until it was taken: the id says so. */
  jobs: ConnectJob[];
  /** End these now, whether taken or not. */
  stop: string[];
  /** Which of `CONNECT_LATER` this Qixi offers to this person, in every reply. Without it: none. */
  more?: ConnectAi[];
  /** Which their person turned off for this computer in Your account, in every reply: not looked for, not started. Without it: none. It never turns one on. */
  off?: ConnectAi[];
}

/**
 * What a program says of a job. `n` counts its tells of that job from 1. A tell without an answer is sent again with the
 * same `n` and the same things in it: Qixi counts it once. One at a time for each job.
 *
 * The first is `taken`, alone. ONLY when Qixi has answered it with 200 may the AI be started, and only once. So a job runs
 * once or not at all, whatever breaks on the way.
 */
export interface TellRequest {
  v: number;
  run: string;
  job: string;
  n: number;
  said: ConnectSaid[];
}
export type ConnectSaid =
  | { type: "taken" }
  | { type: "starting" }
  | { type: "working" }
  /** As the AI's own program names it; may come at any time. */
  | { type: "model"; model: string }
  /** Kept for the next message of this chat. */
  | { type: "conversation"; id: string }
  /** A Qixi tool began (its plain name, like `place_part`), and ended. */
  | { type: "tool"; id: string; name: string }
  | { type: "toolDone"; id: string; ok: boolean }
  /** One whole paragraph or more, in Markdown: Qixi puts an empty line between two. */
  | { type: "text"; text: string }
  /** The last thing said of a job: one of these two. */
  | { type: "done" }
  | { type: "error"; kind: ConnectFault; /** The AI's own words, short: when a limit ends, say. */ says?: string };

export type ConnectFault =
  | "notInstalled" | "notSignedIn" | "limit" | "tooLong" | "stopped"
  /** The AI ended without an answer, or anything else. */
  | "failed";

export interface TellReply {
  /** The person pressed Stop: end the AI, then say `error: stopped`. Also in the 200 to a `taken` that was sent again: then the AI isn't started at all. */
  stop?: true;
}

/**
 * bad 400: not as written here. ended 401: this link is over; stop every job, forget link and key, say so to the person. code 404: the code
 * was used or is too old. off 403: this Qixi doesn't offer it (to them); ask again in an hour. newer 409: this program was started again elsewhere
 * with the same link; stop the jobs and end. gone 410: that job is over here; stop it, say no more of it. large 413. version 426: get a newer
 * program (also when Qixi works no more with one this old, by `program` in `next`, Q0330). slow 429: wait as `retry-after` says.
 */
export type ConnectRefusalKind = "bad" | "ended" | "code" | "off" | "newer" | "gone" | "large" | "version" | "slow";
export const CONNECT_STATUS: Record<ConnectRefusalKind, number> = { bad: 400, ended: 401, off: 403, code: 404, newer: 409, gone: 410, large: 413, version: 426, slow: 429 };
export interface ConnectRefusal {
  error: ConnectRefusalKind;
  /** For the person, in words. */
  says: string;
}
