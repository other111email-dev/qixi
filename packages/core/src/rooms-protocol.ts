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
  cell: string;
  /** The cell's name when the thread was made. */
  label: string;
  part?: string;
  net?: string;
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
}

export interface RoomMessage {
  id: string;
  at: string;
  by: string;
  /** Written by that person's agent; `program` is the name of their key, or the program that is connected. */
  agent?: { program: string };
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
  /** Taken back: words and files are gone. */
  removed?: true;
  /** The reader may take it back. */
  mayRemove?: true;
  /** To an agent: somebody else calls it here and its person hasn't said yes, so it isn't told the words. */
  withheld?: true;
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
  "rooms.read": { params: { room: string; before?: string; limit?: number; seen?: boolean }; result: { room: RoomSummary; messages: RoomMessage[]; more: boolean } };
  "rooms.write": { params: { room: string; text: string; files?: { name: string; data: string }[]; helpers?: string[] }; result: RoomMessage };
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
} as const;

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
