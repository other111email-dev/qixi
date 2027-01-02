/**
 * Shared rooms in the Chat window (Qixi Q0122): people on one Qixi and their own agents write to each other. "General" is
 * for everybody on the server; a thread belongs to a knowledge base and may be about a cell, a part or a net.
 *
 * Who wrote something is what the server knows of the connection, never what a message or an agent says of itself. The
 * page and the agents' tools use these same methods.
 */
import type { AccessWhich, AccessWho, AgentAccess, MayAll, MayCall, ToolPlace, ToolRow } from "./agent-access.ts";
import type { OwnCall } from "./own-calls-protocol.ts";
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
  /** A person's AI that answers from the server (Q0220): its name in the room, "Ben's Gemini". `agent` isn't there then. */
  ai?: string;
  /** With `ai`: on that person's own computer, so nobody else can call it, whatever they set (Q0570). */
  home?: true;
  /** Of a call of one's own agent that wasn't made, by another of one's own or after a rule said No while it waited: why, a sentence. */
  why?: string;
  /** To its person (Q0572): this agent may change designs for this message ("yes"; the agent itself is told it too), or may be let to, this once ("may"). */
  design?: "yes" | "may";
  /** With `agent`: the one program of theirs that is called, by its name ("Codex"). None: their agent, whichever that is. */
  program?: string;
  /** To an agent that reads: another program of its own person's is called, not it. */
  other?: true;
  /** Of an agent or an AI: how the words call it. None: from before 2026-12-31. */
  as?: string[];
  /** Only in messages from before 2026-12-30: not called by name, its own person wrote again soon after its answer (Q0124). */
  follow?: true;
}

/** What somebody may put on a message with one tap, as Signal's (Ben, 2026-12-31). A person has one on each. */
export const ROOM_REACTIONS = ["\u2764\ufe0f", "\ud83d\udc4d", "\ud83d\udc4e", "\ud83d\ude02", "\ud83d\ude2e", "\ud83d\ude22"] as const;
export interface RoomReaction { emoji: string; /** Names, in the order they came. */ by: string[]; mine?: true }

export interface RoomMessage {
  id: string;
  at: string;
  by: string;
  /** Written by that person's agent; `program` is the name of their key, or the program that is connected. */
  agent?: { program: string; /** To an agent that reads: another program of the same person, not itself. */ other?: true; /** With `other`: who had called that one, by name; words of theirs may be in this (Q0570). */ asked?: string[] };
  /** Written by a person's AI that was called here (Q0220): `by` is its name, "Ben's Gemini", `of` that person. */
  ai?: { model: string; of: string; /** The reader's, or the reader's person's. */ yours?: true; /** With `yours`, to an agent: as in `agent` (Q0572). */ asked?: string[] };
  /** Its writer isn't on the list of people any more, whoever has that name now. */
  left?: true;
  /** By the reader's person or their agent. */
  mine?: true;
  /** To an agent: written in a person's name from a browser that the person hasn't confirmed (Q0572), so it may be somebody else. */
  unconfirmed?: true;
  /** Written in Discord (Q0340), by somebody who isn't a person of this Qixi, whatever they are called there; unless `is` says who. */
  discord?: true;
  /** The person here whose Discord account wrote it: they had linked it (Q0380). `you`: the reader, or the reader's person. */
  is?: { name: string; you?: true };
  /** Of a message from Discord that answers another: who wrote that one, and its words. To an agent only that it is an answer: they are somebody else's. */
  quote?: string;
  /** Qixi's own words about the link with Discord, nobody's. */
  note?: true;
  /** Changed in Discord after it came. */
  edited?: true;
  /** Which of the person colours, the same for one person all through a room. */
  colour: number;
  /** Markdown. Empty when it is taken back or withheld. */
  text: string;
  files?: RoomFile[];
  /** What the agent's helpers did, one line each. */
  helpers?: string[];
  calls?: RoomCall[];
  /** It says @everyone: told to the people here, and it calls no agent. */
  everyone?: true;
  /** The reader blocked its writer (Q0420): folded, never left out. To the reader's agent without its words (`withheld` too). */
  blocked?: true;
  /** What became of the calls of AIs that this message has (Q0220). */
  turns?: RoomTurn[];
  /** To a person only: an agent could take a thumb for a yes. */
  reactions?: RoomReaction[];
  /** Taken back: words and files are gone. */
  removed?: true;
  /** The reader may take it back. */
  mayRemove?: true;
  /** To an agent: somebody else calls it here and its person hasn't said yes, so it isn't told the words. */
  withheld?: true;
  /** With `withheld`: older than the room's link with Discord, where somebody may call this agent (Q0380). */
  older?: true;
}

/** The Discord channel or thread that a room is linked with (Q0340): everybody who reads that reads this. */
export interface RoomDiscord {
  /** The Discord server's name, and the channel's or thread's. */
  server: string;
  channel: string;
  /** What keeps messages from going over now, with what to do. */
  trouble?: string;
  /** All goes over; what somebody there can do so that agents are in Discord's own @ list (Q0460). */
  hint?: string;
}
/** Whom @all agents calls of these, of one person: each program by its own name, and the AIs that answer here. The box says them before sending, and the server calls the same. */
export function allAgents(ais: readonly RoomPersonAi[] = []): RoomPersonAi[] {
  const can = ais.filter((a) => a.not === undefined && !a.unused), programs = can.some((a) => a.runs !== undefined);
  return can.filter((a) => a.goesTo !== undefined || a.runs !== undefined || !programs);
}
/** Those, by their whole names, as the box says them back when the message is sent. */
export const allNames = (people: readonly Pick<RoomPerson, "name" | "ais">[]): string[] => people.flatMap((p) => allAgents(p.ais).map((a) => `${p.name}'s ${a.name}`));
/** What became of one call of a person's AI (Q0220). */
export interface RoomTurn {
  /** Which AI, for `rooms.ai.stop`. */
  member: string;
  name: string;
  state: "writing" | "answered" | "stopped";
  /** Where the room's newest messages went for it: "Anthropic", a service's address. */
  goesTo?: string;
  /** Why it was stopped. */
  why?: string;
  /** For its own person, of one that an old Qixi Connect kept from answering (Q0571): it still does, or it was updated since. */
  connect?: "old" | "updated";
}
/** A person's AI that the reader may call here with an @ (Q0220). */
export interface RoomPersonAi {
  /** As it stands after the @ and the person's name: "Gemini", "coding agent". */
  name: string;
  /** Writing only "agent" calls this one. */
  main?: true;
  /** Where the room's newest messages go for it. None: it is their coding agent, which reads the room itself. */
  goesTo?: string;
  /** Its person is asked each time. */
  asks?: true;
  /** One program of theirs, which reads the room itself: whether it would hear a call now. */
  runs?: boolean;
  /** One's own program that wasn't here since this server started and wrote nothing in this room: @all agents leaves it out. */
  unused?: true;
  /** One's own that can't answer in a room, and why. */
  not?: string;
  /** It can once Qixi Connect on that computer is updated (Q0571). */
  update?: true;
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
  /** Linked with Discord. */
  discord?: RoomDiscord;
  /** The reader may link it with Discord, or end that. */
  mayLink?: true;
  /** Whose oldest messages here go, or are about to, to make room: the reader's or their agent's. Said until they answer (`rooms.mine` `knows`). */
  makesRoom?: ("you" | "agent")[];
}

/** Somebody on a person's list of who may always call their agent (Q0380). `discord`: their account there, for one who is no person of this Qixi. */
export interface DoorPerson {
  name: string;
  discord?: string;
  /** Who exactly (Q0572): the same for one person always, another for the next one of their name. Given back as it is; it says nothing by itself. */
  key?: string;
}
/** Who may call a person's agent in the rooms, and from Discord (Q0380): what they set themselves. */
export interface AgentDoor {
  /** Somebody of this Qixi who isn't on the list. */
  whenCalled: WhenCalled;
  /** Somebody on Discord who isn't on the list, nor known as a person here. "off" until it is set. */
  fromDiscord: WhenCalled;
  /** These it answers without a question. */
  allow: DoorPerson[];
  /** All of this is for their AIs that answer from the server too (Q0220). Until they say so those answer only them. */
  chatAis?: true;
  /** Their own agents may call each other in the rooms (Q0570). Off until they say so. */
  agentsCall?: true;
  /** Which those are now. */
  ais?: string[];
  /** Whom one could add: people here, and who wrote from Discord lately. */
  others: DoorPerson[];
  /** Discord is connected here; `as`: the person's own account there, once they linked it. `can`: they may link one (where people sign in). */
  /** Optional, Q0572: the same as rules, which is what counts. The fields above say what comes nearest to them, for a page from before. */
  access?: ShownAccess;
  /** Which rules those are: a change says it back, so that an old page doesn't write over newer ones. */
  version?: string;
  /** Their own agents, for a rule about one. */
  agents?: DoorAgent[];
  /** Where this Qixi can hold their agents to what they said about tools. */
  toolPlaces?: ToolPlace[];
  discord?: { can: boolean; as?: string; /** Who typed the person's code there, by the name shown there: it counts once the person says that it is them. */ asks?: string };
}

/** `key`: it answers from the server on their key; `server`: one of the server's; `connect`: on their computer, only for them and their own agents; `program`: with a window of its own. */
export interface DoorAgent { id: string; name: string; is: "program" | "key" | "connect" | "server" }
/** `gone`: who it names isn't here any more, or the agent isn't there. */
export interface ShownCallRow { is: MayAll | "rules"; rules: { who: AccessWho<DoorPerson>; which: AccessWhich; may: MayCall; gone?: true }[]; rest: MayAll }
export type ShownAccess = Omit<AgentAccess<DoorPerson>, "here" | "discord"> & { here: ShownCallRow; discord: ShownCallRow };
/** Rows that change, each as a whole. `of`: the `version` they were made from; where the rules are others by now, nothing is changed. */
export interface AccessChange { of: string; here?: ShownCallRow; discord?: ShownCallRow; tools?: Partial<Record<ToolPlace, ToolRow>> }

export interface RoomPerson {
  name: string;
  you?: true;
  /** A window of theirs is open now. */
  here: boolean;
  /** Undefined: none was ever seen here. */
  agent?: { program?: string; state: "running" | "later" | "off" };
  /** Their AIs that the reader may call (Q0220), their coding agent among them. */
  ais?: RoomPersonAi[];
}

export interface RoomsList {
  rooms: RoomSummary[];
  /** One person, and nobody ever wrote: the page shows nothing of this. */
  quiet: boolean;
  /** May start a thread in this knowledge base. */
  mayStart: boolean;
  whenCalled: WhenCalled;
  /** Who may call their agents in Qixi's shared rooms (Q0572), as the first row of the card says it. */
  here?: MayAll | "rules";
  /** A program of the reader's agent waits for calls now (`rooms.watch`). */
  listening?: true;
}

/** Whether Discord is connected (Q0340), for the server's owner. */
export interface DiscordState {
  /** `off`: not set up; `wrong`: set up wrongly, or refused by Discord; `trying`: not reached now, tried again by itself. */
  state: "off" | "wrong" | "trying" | "on";
  /** What is wrong and what to do, in plain words. */
  why?: string;
  /** The app's name at Discord, once connected. */
  name?: string;
  /** Where somebody adds the app to a Discord server, with the permissions it needs. */
  invite?: string;
  /** Rooms linked now, on the whole server. */
  links?: number;
  /** What somebody in a linked Discord server can do so that agents are in its @ list (Q0460), one sentence for each server. */
  hints?: string[];
}

/** For an agent: what waits for it. */
export interface RoomsNews {
  /** Calls it may answer now, and hasn't. */
  calls: { room: string; title: string; message: RoomMessage }[];
  /** Calls that wait for its person's yes; their words aren't given. */
  waiting: { room: string; title: string; by: string; at: string }[];
  /** Rooms with something its agent hasn't read. */
  rooms: { id: string; title: string; fresh: number }[];
  /** What its own person wrote to this very program in their own chat (Q0490). */
  own?: OwnCall[];
}

export interface RoomsMethods {
  "rooms.list": { params: Record<string, never>; result: RoomsList };
  /** The newest messages, or those before `before` (a message's id). `seen`: the reader has read up to the newest. */
  "rooms.read": { params: { room: string; before?: string; limit?: number; seen?: boolean }; result: { room: RoomSummary; messages: RoomMessage[]; more: boolean; /** Who paused the AIs here (Q0220). */ paused?: string } };
  "rooms.write": { params: { room: string; text: string; files?: { name: string; data: string }[]; helpers?: string[]; /** With @all agents: those that the box named (`allNames`). One more than these isn't called unseen: nothing is written. */ all?: string[] }; result: RoomMessage & { /** To an agent: which of its person's agents its words name and don't call, and why, a sentence each (Q0570). */ uncalled?: string[] } };
  /** No AI answers in this room until somebody lets them go on (Q0220). This and the next are for a person to do. */
  "rooms.ai.pause": { params: { room: string; paused: boolean }; result: null };
  /** Ends what one AI is writing in answer to a message. */
  "rooms.ai.stop": { params: { room: string; message: string; member: string }; result: null };
  "rooms.start": { params: { title: string; about?: RoomAbout }; result: RoomSummary };
  "rooms.set": { params: { room: string; title?: string; finished?: boolean }; result: RoomSummary };
  /** Takes one's own message back (an owner: anybody's). */
  "rooms.remove": { params: { room: string; message: string }; result: null };
  /** A person's one reaction to a message, one of ROOM_REACTIONS; null takes it off. */
  "rooms.react": { params: { room: string; message: string; emoji: string | null }; result: null };
  /** Deletes a thread with everything in it: for a person, their own (an owner: any). */
  "rooms.delete": { params: { room: string }; result: null };
  "rooms.people": { params: { room: string }; result: RoomPerson[] };
  /** A file's bytes, base64. */
  "rooms.file": { params: { room: string; file: string }; result: RoomFile & { data: string } };
  /** A person says whether their agent may answer a call. `design`: and may change designs for it, this once (Q0572): for AIs of theirs that answer from here and may use tools there. */
  /* `text`: the message as the person read it, which a yes is to; needed with `design`. Where it says something else by now, nothing is allowed. */
  "rooms.answer": { params: { room: string; message: string; allow: boolean; design?: true; text?: string }; result: null };
  /** One's own setting, set by a person only. `knows`: a room of which they have read that their oldest messages go (`makesRoom`). */
  "rooms.mine": { params: { whenCalled?: WhenCalled; knows?: string; fromDiscord?: WhenCalled; allow?: DoorPerson; disallow?: DoorPerson; chatAis?: boolean; agentsCall?: boolean; /** Q0572. Once it was used, the five before it are refused. */ access?: AccessChange }; result: AgentDoor };
  /** Calls to this agent that it may answer and hasn't been told of; each is given once. */
  "rooms.hint": { params: Record<string, never>; result: { calls: { by: string; agent?: true; general?: true; /** In their own chat (Q0490). */ own?: true; /** By another agent of its own person's (Q0570). */ mate?: true }[] } };
  /** For agents: what is new; with `seconds`, waits that long at most for something (in `room`: any message by others). */
  "rooms.news": { params: { seconds?: number; room?: string }; result: RoomsNews };
  /**
   * For an outside agent (Q0124): an address to hold one plain GET open at, with a token for only that (`Authorization: Bearer`).
   * `local`: the address is this computer's own. `until`: neither lasts longer.
   */
  "rooms.watch": { params: Record<string, never>; result: { url: string; token: string; until: string; local?: true } };
  /** A one-time code that links this room with the Discord channel it is typed in (Q0340). For whoever started the thread, or an owner; General: an owner. */
  "rooms.discord.code": { params: { room: string }; result: { code: string; until: string } };
  "rooms.discord.unlink": { params: { room: string }; result: null };
  /** A one-time code by which the person's own Discord account becomes theirs here (Q0380); `notMe` ends that. */
  "rooms.discord.me": { params: Record<string, never>; result: { code: string; until: string } };
  /** Whether whoever typed it is them. `name`: as it was shown, so that nobody else is meant. */
  "rooms.discord.isMe": { params: { name: string; yes: boolean }; result: null };
  "rooms.discord.notMe": { params: Record<string, never>; result: null };
  /** For the server's owner. */
  "rooms.discord.state": { params: Record<string, never>; result: DiscordState };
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
  /** Q0570: calls among one person's own agents, all of them together and in all rooms, since that person last wrote in a room. */
  ownAgentCalls: 12,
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
  /** Q0340: words and files that everybody from Discord has together in one room, and what comes from there in a day. Over it, the oldest of theirs go. */
  discordShareBytes: 2 * 1024 * 1024,
  discordFileBytes: 50 * 1024 * 1024,
  discordDayBytes: 20 * 1024 * 1024,
  /** Q0380: calls to agents in an hour by one person on Discord who isn't known here, and by all of them together; and names on one person's list. */
  discordCalls: 10,
  discordAllCalls: 40,
  allowed: 50,
} as const;

/** Where a watch is held open, beside /mcp (Q0124). */
export const ROOM_WATCH_PATH = "/mcp/watch";
/** Every watch token begins so: it can't be taken for a program's key, nor a key for it. */
export const ROOM_WATCH_TOKEN = /^qixi-watch-[\w-]{43}$/;
/**
 * All that a watch ever says, one of these as its last line. None names a room, a person or a word that was written: what called
 * is asked for with the agent's own key. Every line that begins with STOP ends the command for good; which one it is only somebody
 * hears who held a good one just then. `stop` itself says no more than anybody may know, for a wrong token too.
 */
export const ROOM_WATCH_SAYS = {
  listening: "Qixi: listening. This ends by itself when there is a call.",
  called: "Qixi: CALLED. There is a call you may answer: look with rooms_read now.",
  task: "Qixi: TASK. Your person gave you a task, or asks what you think of one: look with tasks_read now.",
  over: "Qixi: TIME IS OVER and nobody called. If your person still wants you to listen, ask rooms_watch for a new command.",
  away: "Qixi: AWAY. Qixi stops or starts again. If your person still wants you to listen, ask rooms_watch for a new command in a few minutes, once.",
  newer: "Qixi: REPLACED by a newer command of yours. There is nothing to do.",
  ended: "Qixi: STOP, your key has ended. This Qixi doesn't take it any more: it was ended in Your account, everybody or your person was signed out, its time was over, or your person's account here is gone. Asking again doesn't help. Tell your person: they make a new key in Qixi, in Your account, Add an AI.",
  shut: "Qixi: STOP, no access. Your key is good, but your person can't use the shared rooms here now. Asking again doesn't help. Tell your person: whoever invited them here can say why.",
  off: "Qixi: STOP, the shared rooms were turned off here. Asking again doesn't help. Tell your person: listen again when they say that the rooms are back on.",
  changed: "Qixi: STOP, your person's permission changed. They may do more or less here than before, and this command was for how it was. If your person still wants you to listen, ask rooms_watch for a new one, once.",
  often: "Qixi: STOP, started too often. This command was started as many times as it may be. If your person still wants you to listen, ask rooms_watch for a new one, once.",
  stop: "Qixi: STOP. Qixi doesn't know this command, or doesn't any more: it is over, or Qixi started again. Don't start it again. If your person still wants you to listen, ask rooms_watch for a new one, once. If that is refused too, your key has ended: your person makes a new one in Your account, Add an AI.",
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
