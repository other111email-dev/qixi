/**
 * Shared rooms in the Chat window (Qixi Q0122): people on one Qixi and their own agents write to each other. "General" is
 * for everybody on the server; a thread belongs to a knowledge base and may be about a cell, a part or a net.
 *
 * Who wrote something is what the server knows of the connection, never what a message or an agent says of itself. The
 * page and the agents' tools use these same methods.
 */
import { type PictureType, pictureSize } from "./image-size.ts";

/** The server's one room for everybody; every other id is a thread's. */
export const GENERAL_ROOM = "general";

/** What a thread is about, for the button that shows it. */
export interface RoomAbout {
  /** "" for a task that is about no cell. */
  cell: string;
  /** The cell's name when the thread was made. */
  label: string;
  part?: string;
  net?: string;
  /** A task of the shared list (Q0125). */
  task?: string;
}

/** How a file may be shown: Markdown and text in place, a picture in place, everything else (HTML and SVG too) only as a download. */
export type RoomFileKind = "markdown" | "text" | "image" | "other";
export interface RoomFile {
  id: string;
  name: string;
  size: number;
  kind: RoomFileKind;
}

/** What a person said about others calling their agent. */
export type WhenCalled = "ask" | "itself" | "off";
/** Of a call to an agent: waits for its person; may answer; its person said no; its person lets nobody call it. */
export type RoomCallState = "waiting" | "yes" | "no" | "off";
export interface RoomCall {
  name: string;
  agent?: true;
  /** The reader, or the reader's agent. */
  you?: true;
  state?: RoomCallState;
  /** Not called by name: its own person wrote again soon after its answer (Q0124). */
  follow?: true;
}

export interface RoomMessage {
  id: string;
  at: string;
  by: string;
  /** Written by that person's agent; `program` is the name of their key, or the program that is connected. */
  agent?: { program: string; /** To an agent that reads: another program of the same person, not itself. */ other?: true };
  /** Written by an AI in the room (Q0220): `by` is its name there, `of` the person who added it. */
  ai?: { model: string; of: string };
  /** Its writer isn't on the list of people any more, whoever has that name now. */
  left?: true;
  /** By the reader's person or their agent. */
  mine?: true;
  /** Which of the person colours, the same for one person all through a room. */
  colour: number;
  /** Markdown. Empty when it is taken back or withheld. */
  text: string;
  files?: RoomFile[];
  /** What the agent's helpers did, one line each. */
  helpers?: string[];
  calls?: RoomCall[];
  /** What became of the calls of AIs in the room that this message has (Q0220). */
  turns?: RoomTurn[];
  /** Taken back: words and files are gone. */
  removed?: true;
  /** The reader may take it back. */
  mayRemove?: true;
  /** To an agent: somebody else calls it here and its person hasn't said yes, so it isn't told the words. */
  withheld?: true;
}

/** An AI in a room (Q0220): it answers there when its name is called. */
export interface RoomMember {
  id: string;
  name: string;
  /** Which model answers now; "": its person doesn't have that AI any more. */
  model: string;
  /** Where the room's newest messages go when it is called: "Anthropic", a service's address. */
  goesTo: string;
  /** Who added it. */
  by: string;
  mine?: true;
  /** Others than its person may call it. */
  others?: true;
  /** An AI of the server: it answers those who have it too, each on their own share. */
  lent?: true;
  /** It can't answer now: its person can't write here, or doesn't have the AI. */
  away?: true;
  mayRemove?: true;
}
export interface RoomTurn {
  member: string;
  name: string;
  state: "writing" | "answered" | "stopped";
  /** Why it was stopped. */
  why?: string;
}
/** An AI that a person has in Qixi, to add to a room. */
export interface RoomAiChoice {
  ai: string;
  /** Its plain name: "Claude", "Gemini". */
  name: string;
  /** Whose: the server's, or the person's own. */
  whose: string;
  model: string;
  goesTo: string;
  /** Why it can't be added as it is. */
  not?: string;
}

export interface RoomSummary {
  id: string;
  kind: "general" | "thread";
  title: string;
  by?: string;
  last?: string;
  count: number;
  /** Not read yet, written by others. */
  fresh: number;
  about?: RoomAbout;
  finished?: true;
  /** To an agent: title and what it is about aren't given (""), since they may have the words of a call its person hasn't said yes to. */
  withheld?: true;
  mayWrite: boolean;
  mayFile: boolean;
  /** A thread the reader may delete: they or their agent started it, or they own the server. */
  mayDelete?: true;
  /** Whose oldest messages here go, or are about to, to make room: the reader's or their agent's. Said until they answer (`rooms.mine` `knows`). */
  makesRoom?: ("you" | "agent")[];
}

export interface RoomPerson {
  name: string;
  you?: true;
  /** A window of theirs is open now. */
  here: boolean;
  /** Undefined: none was ever seen here. */
  agent?: { program?: string; state: "running" | "later" | "off" };
}

export interface RoomsList {
  rooms: RoomSummary[];
  /** One person, and nobody ever wrote: the page shows nothing of this. */
  quiet: boolean;
  /** May start a thread in this knowledge base. */
  mayStart: boolean;
  whenCalled: WhenCalled;
  /** A program of the reader's agent waits for calls now (`rooms.watch`). */
  listening?: true;
}

/** For an agent: what waits for it. */
export interface RoomsNews {
  /** Calls it may answer now, and hasn't. */
  calls: { room: string; title: string; message: RoomMessage }[];
  /** Calls that wait for its person's yes; their words aren't given. */
  waiting: { room: string; title: string; by: string; at: string }[];
  /** Rooms with something its agent hasn't read. */
  rooms: { id: string; title: string; fresh: number }[];
}

export interface RoomsMethods {
  "rooms.list": { params: Record<string, never>; result: RoomsList };
  /** The newest messages, or those before `before` (a message's id). `seen`: the reader has read up to the newest. */
  "rooms.read": { params: { room: string; before?: string; limit?: number; seen?: boolean }; result: { room: RoomSummary; messages: RoomMessage[]; more: boolean; /** The AIs in it (Q0220). */ members?: RoomMember[]; /** Who paused them. */ paused?: string } };
  "rooms.write": { params: { room: string; text: string; files?: { name: string; data: string }[]; helpers?: string[] }; result: RoomMessage };
  /** AIs in rooms (Q0220), all for a person to do: which of theirs they may add; add one, let others call it, take it out. */
  "rooms.ais": { params: { room: string }; result: { ais: RoomAiChoice[] } };
  "rooms.ai.add": { params: { room: string; ai: string; name?: string }; result: RoomMember };
  "rooms.ai.set": { params: { room: string; member: string; others: boolean }; result: RoomMember };
  "rooms.ai.remove": { params: { room: string; member: string }; result: null };
  /** No AI answers in this room until somebody lets them go on. */
  "rooms.ai.pause": { params: { room: string; paused: boolean }; result: null };
  /** Ends what one AI is writing in answer to a message. */
  "rooms.ai.stop": { params: { room: string; message: string; member: string }; result: null };
  "rooms.start": { params: { title: string; about?: RoomAbout }; result: RoomSummary };
  "rooms.set": { params: { room: string; title?: string; finished?: boolean }; result: RoomSummary };
  /** Takes one's own message back (an owner: anybody's). */
  "rooms.remove": { params: { room: string; message: string }; result: null };
  /** Deletes a thread with everything in it: for a person, their own (an owner: any). */
  "rooms.delete": { params: { room: string }; result: null };
  "rooms.people": { params: { room: string }; result: RoomPerson[] };
  /** A file's bytes, base64. */
  "rooms.file": { params: { room: string; file: string }; result: RoomFile & { data: string } };
  /** A person says whether their agent may answer a call. */
  "rooms.answer": { params: { room: string; message: string; allow: boolean }; result: null };
  /** One's own setting, set by a person only. `knows`: a room of which they have read that their oldest messages go (`makesRoom`). */
  "rooms.mine": { params: { whenCalled?: WhenCalled; knows?: string }; result: { whenCalled: WhenCalled } };
  /** Calls to this agent that it may answer and hasn't been told of; each is given once. */
  "rooms.hint": { params: Record<string, never>; result: { calls: { by: string; agent?: true; general?: true }[] } };
  /** For agents: what is new; with `seconds`, waits that long at most for something (in `room`: any message by others). */
  "rooms.news": { params: { seconds?: number; room?: string }; result: RoomsNews };
  /**
   * For an outside agent (Q0124): an address to hold one plain GET open at, with a token for only that (`Authorization: Bearer`).
   * `local`: the address is this computer's own. `until`: neither lasts longer.
   */
  "rooms.watch": { params: Record<string, never>; result: { url: string; token: string; until: string; local?: true } };
}

/** Limits (choices, not measurements; Q0122). */
export const ROOM_LIMITS = {
  /** Characters in one message: longer belongs in a file. */
  text: 8000,
  title: 80,
  fileBytes: 2 * 1024 * 1024,
  files: 5,
  /** Files of General, and of one knowledge base's threads. */
  totalBytes: 200 * 1024 * 1024,
  /** Of those, one person's; their agent's are counted apart, so it can't use up its person's. */
  personFileBytes: 50 * 1024 * 1024,
  agentFileBytes: 10 * 1024 * 1024,
  /** Words of one room. Over it, agents' oldest go first, then those of whoever has most there. */
  roomBytes: 10 * 1024 * 1024,
  /** One person's own words in a room. Over it, their own oldest go. */
  shareBytes: 2 * 1024 * 1024,
  /** The same for their agent's. */
  agentShareBytes: 1024 * 1024,
  /** One person's own words in all threads of a knowledge base, and their agent's. */
  personBytes: 20 * 1024 * 1024,
  agentBytes: 5 * 1024 * 1024,
  /** Threads that aren't finished: all, those one person started, those their agent did. */
  threads: 500,
  personThreads: 100,
  agentThreads: 10,
  /** With the finished ones. */
  allThreads: 2000,
  personAllThreads: 400,
  /** People and agents called in one message. */
  calls: 10,
  personPerMinute: 20,
  agentPerMinute: 5,
  agentPerHour: 40,
  /** Files one person may add in a day, and their agent. */
  dayBytes: 20 * 1024 * 1024,
  agentDayBytes: 5 * 1024 * 1024,
  /** Renames, answers, settings and messages taken back; an agent has `agentPerMinute`. */
  changesPerMinute: 30,
  /** Calls between two people's agents, in all rooms, with neither person in between (D0293's first value). */
  agentRounds: 3,
  /** An agent's calls to any others, in all rooms, since its own person last wrote. */
  agentCalls: 6,
  /** Well inside the 60 s after which many MCP clients give up on a call. */
  waitSeconds: 45,
  helpers: 20,
  /** Q0124: how long one `rooms.watch` lasts, its token with it. */
  watchMinutes: 180,
  /** Watches of one person's agents at once, and of everybody's in this Qixi process. */
  watches: 3,
  allWatches: 200,
  /** How often one token may be used: a line that breaks may be tried again, a program that starts it over and over may not. */
  watchStarts: 60,
  /** How often one call may end a watch while its agent hasn't read it: a line may get lost, and a program that never reads mustn't start over without end. */
  tellings: 5,
  /** How often other agents may wake one agent in an hour. A person's call, and one its person said yes to, isn't counted. */
  wakesByAgents: 6,
  /** So long after an agent answered its own person in a room, what that person writes there next is meant for it too. */
  followMinutes: 5,
} as const;

/** Where a watch is held open, beside /mcp (Q0124). */
export const ROOM_WATCH_PATH = "/mcp/watch";
/** Every watch token begins so: it can't be taken for a program's key, nor a key for it. */
export const ROOM_WATCH_TOKEN = /^qixi-watch-[\w-]{43}$/;
/**
 * All that a watch ever says, one of these as its last line. None names a room, a person or a word that was written: what called
 * is asked for with the agent's own key.
 */
export const ROOM_WATCH_SAYS = {
  listening: "Qixi: listening. This ends by itself when there is a call.",
  called: "Qixi: CALLED. There is a call you may answer: look with rooms_read now.",
  over: "Qixi: TIME IS OVER and nobody called. If your person still wants you to listen, ask rooms_watch for a new command.",
  away: "Qixi: AWAY. Qixi stops or starts again. If your person still wants you to listen, ask rooms_watch for a new command in a few minutes, once.",
  newer: "Qixi: REPLACED by a newer command of yours. There is nothing to do.",
  stop: "Qixi: STOP. This command doesn't work any more, so don't start it again. If your person still wants you to listen, ask rooms_watch for a new one, once.",
  busy: "Qixi: BUSY. Too much is asked at once. Try this command again in a few minutes, once.",
} as const;
/** No proxy keeps the answer back or changes it (nginx reads `x-accel-buffering`), and nothing keeps it. */
export const ROOM_WATCH_HEAD = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no", "x-content-type-options": "nosniff", connection: "close" };
export type RoomWatchSays = keyof typeof ROOM_WATCH_SAYS;

const MARKDOWN = /\.(md|markdown)$/i;
const TEXT = /\.(txt|text|log|csv|tsv|json|jsonl|ya?ml|toml|ini|cfg|conf|c|cc|cpp|h|hpp|ino|py|js|ts|tsx|jsx|css|rs|go|java|sh|bat|ps1|v|sv|vh|va|cir|sp|spi|net|lib|mod|asc|diff|patch|kicad_(sch|sym|pcb|mod|pro))$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
/** By its name only; the server also looks at what is in it. */
export const roomFileKind = (name: string): RoomFileKind => (MARKDOWN.test(name) ? "markdown" : TEXT.test(name) ? "text" : IMAGE.test(name) ? "image" : "other");
/** The most pixels of a picture that a page shows by itself: a small file can hold one that takes all of a phone's memory. */
export const ROOM_PICTURE_PIXELS = 40_000_000;
/** The type of a file that may be shown as a picture: its name and its first bytes agree, and it isn't too large to draw. */
export function roomPicture(name: string, b: Uint8Array): PictureType | undefined {
  const s = roomFileKind(name) === "image" ? pictureSize(b) : undefined, e = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  return s && s.w * s.h <= ROOM_PICTURE_PIXELS && s.type === `image/${e === "jpg" ? "jpeg" : e}` ? s.type : undefined;
}
/** "2 KB", "1.4 MB". */
export const roomFileSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
