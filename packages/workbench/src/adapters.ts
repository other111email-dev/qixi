/**
 * What each app supplies to the shared workbench (batch 9 contract, D0224 §4; as built, D0227). The shared
 * panels never touch a design, a session or a knowledge base directly: Zhinü's adapters go through its
 * design (`project.overlays`, `dispatch`, the design's whiteboards and chat), Niulang's through the
 * session's `kb.ink.*`, `kb.whiteboard.*` and chat methods. Both go through the one command API (hard rule 3).
 *
 * Changed from the contract by S2 (D0227): `InkMark.at`; `InkStore.change`, `shown`, `editText`,
 * `undoOther`; `InkStore.describe` is synchronous and gets the place and its view; `WhiteboardStore`
 * gets `marks` for the drawing on a board; `SlashCommand.run` gets a context; `ChatHost.attachInk` takes the
 * attachments the ink layer made (pictures and words), and `history` entries may carry attachments.
 */
import type { SafetyClient } from "./safety/safety-host.ts";
import type { AiChoice, ChatAgentState, ClaudeCodeMode, FromProgram, ToProgram, PermissionAnswer, RoomAbout, RoomsMethods, TasksMethods } from "@zhinu/core";
import type { ChatAttachment, ChatEvent, ChatFocus, ChatList, InkAcross, InkDescription, InkInfo, InkSpace, KbWhiteboard, SavedAttachment, Stroke } from "@zhinu/core";
import type { DrawTarget } from "./ink/draw-mode.ts";
import type { ChatItem } from "./chat/chat-store.ts";

/** Where ink can be: Zhinü's spaces and a 3D view (`InkSpace` includes `view` since D0227). */
export type AnyInkSpace = InkSpace;

/** One ink mark as the ink layer shows it. */
export interface InkMark {
  id: string;
  space: AnyInkSpace;
  strokes: Stroke[];
  /** "human" or an agent's model id; agent ink plays back (D0107). For a person, their id. */
  by: string;
  origin: "human" | "ai";
  /** Kept (saved) or only for this session. */
  kept: boolean;
  /** When it was drawn (ISO time): "Show the chat" sends what's new in the order it was drawn. */
  at?: string;
}

/** Ink to add: one mark's strokes in one place. */
export type NewInk = Pick<InkInfo, "strokes"> & {
  space: AnyInkSpace;
  /** On a 3D view, kept flat at its camera, not read into the model: drawn so, or started in another window (Qixi Q0088). */
  flat?: boolean;
  /** One stroke that is there already, or was, as it is kept: put back or with another look, it isn't read into the model again (Niulang 0269). */
  kept?: InkAsKept;
  /** With `kept`: dragged to where `strokes` has it. It stays on the part it is on. */
  dragged?: boolean;
  /** The draw target it was drawn on (its id): that window's view reads it. */
  from?: string;
};

/** A stroke as the store keeps it, not as a view shows it now (on a part moved for show, Niulang 0269). `reading`: the store's own. */
export interface InkAsKept { space: AnyInkSpace; stroke: Stroke; flat?: boolean; reading?: unknown }

export interface InkStore {
  /** Every mark the app has now; the ink layer filters by its targets' spaces. The same array until marks change. */
  marks(): InkMark[];
  /** Called when marks change (any source: this person, an agent, another window). */
  subscribe(fn: () => void): () => void;
  /**
   * The new mark's id once it is kept. A store that shows ink before it is kept rejects with `kept` on the error (the ids
   * of marks it still shows and tries again, Qixi Q0107): a caller that offers the ink again itself erases those.
   */
  add(ink: NewInk, opts: { keep: boolean }): Promise<string>;
  erase(ids: string[]): Promise<void>;
  /**
   * Marks erased and added as one change (one stroke across two places, a moved stroke): the ids of the
   * added marks, in order. Without it, the ink layer erases, then adds one by one.
   */
  change?(c: { erase: string[]; add: NewInk[] }): Promise<string[]>;
  /** Kept by this page alone, so a view that draws its own ink doesn't know it (Qixi Q0575). */
  onPage?(id: string): boolean;
  /** False: this person can't take this mark away (others' ink, for who may only look). */
  erasable?(id: string): boolean;
  /** A stroke as an undo step remembers it, before it goes: one that only this page has says so itself, so it comes back only here (Qixi Q0575). */
  asDrawn?(stroke: Stroke): Stroke;
  /** The ids of the strokes that are saved in this cell, asked now, not as this page last heard; undefined: another cell answered. */
  saved?(cell: string): Promise<ReadonlySet<string> | undefined>;
  /** The cell a change would go to now: another as soon as it is asked for, before this store is replaced. */
  openCell?(): string | undefined;
  /** Strokes shown though their saving was refused, and why (`maybe`: the answer was lost, so some may be saved); tried again, or let go. */
  refused?(): { count: number; why: string; maybe?: true } | undefined;
  saveAgain?(): Promise<void>;
  discard?(): void;
  /** How many strokes are on their way to where they are kept; `marks` may show them already (Qixi Q0107). What is sent to a chat waits for them. */
  saving?(): number;
  /** The strokes as shown now (Zhinü: sheet ink follows the part it's anchored to, D0128); default the mark's own.
   * `target`: as this draw target shows it (two windows may have a part turned differently). In px of the mark's space. */
  shown?(mark: InkMark, target?: string): Stroke[];
  /** This stroke as it is kept, for a change that doesn't draw (colour, words, erase and its undo); undefined: the store doesn't tell them apart. */
  asKept?(mark: InkMark, stroke: string): InkAsKept | undefined;
  /** Is this kept stroke flat on a 3D view (no place in the model)? It stays so when moved, recoloured or put back (Qixi Q0088). */
  flat?(mark: InkMark, stroke: string): boolean;
  /** Change the words of Draw text in place (D0175), on the app's undo; without it, the stroke is replaced. */
  editText?(mark: InkMark, stroke: Stroke, text: string): Promise<void>;
  /** False: this mark's words aren't changed by `editText` (ink kept elsewhere, over a 3D window in Zhinü, Qixi Q0089): the stroke is replaced. */
  editsText?(mark: InkMark): boolean;
  /** Undo or redo a step that isn't the ink's own (a sketch on a view, an edited text): the app's undo. */
  undoOther?(which: "undo" | "redo"): void;
  /** What the ink in a place marks, in words, for chat ("Ink on the lid, near Standoff 2"): the app's own describer. Default: core `describePlace` with the view's `info`. */
  describe?(space: AnyInkSpace, marks: InkMark[], target: DrawTarget | undefined): InkDescription;
}

/**
 * Strokes drawn across places, each kept once (Qixi Q0030): the session's `kb.ink.across.*`. `available` is false
 * with no knowledge base (a design folder on its own): then a stroke across windows is kept as one piece per place,
 * as before.
 */
export interface AcrossStore {
  available(): boolean;
  /** Every stroke across places, oldest first; the same array until they change. */
  list(): InkAcross[];
  subscribe(fn: () => void): () => void;
  /** Keep one (a new one, or the same id again: redo, a new colour); shown at once, before the session answers. */
  put(a: Omit<InkAcross, "by" | "at" | "origin">): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export interface WhiteboardStore {
  /**
   * The whiteboards shown. `group`: kept elsewhere and shown under that heading (Niulang: the knowledge base's own,
   * beside an item's, Niulang D0080); none: the store's own (what "the first whiteboard" counts, Zhinü D0348).
   */
  list(): Promise<{ id: string; name: string; group?: string }[]>;
  /** What the whiteboards are with (a design, an item): the shared panel makes a first one once per home (Zhinü D0348). */
  home?: string;
  /** This store for the home it has now, whatever it moves to later: a change asked for in one cell is read and written there. None: the home never changes. */
  here?(): Pick<WhiteboardStore, "list" | "get" | "put" | "rename" | "remove">;
  get(id: string): Promise<KbWhiteboard>;
  /** Saves the whole whiteboard; the store decides how (design command or `kb.whiteboard.put`). */
  put(board: KbWhiteboard): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
  subscribe?(fn: () => void): () => void;
}

/** What a slash command can do besides answering: add items to the chat (a card, a picture). */
export interface SlashContext {
  /** The whole line as typed (with any reference chips). */
  typed: string;
  /** Said with the microphone. */
  spoken: boolean;
  say(...items: ChatItem[]): void;
}

/** A slash command that runs as plain code with no model (hard rule 1). */
export interface SlashCommand {
  /** Without the "/". `"*"`: any command no other plugin takes (the app's "unknown command" answer). */
  name: string;
  /** One line for `/help`. */
  help: string;
  run(args: string, ctx: SlashContext): Promise<{ text: string } | { error: string } | void>;
}

/** A saved exchange as the chat shows it: `design` / `item` / `place` say where it was asked (D0447; older ones don't). */
export interface SavedExchange {
  /** When the question was asked; older ones don't say. */
  askedAt?: string;
  question: string;
  answer: string;
  /** The model that answered. */
  model?: string;
  by: string;
  at: string;
  attachments?: SavedAttachment[];
  design?: string;
  item?: string;
  place?: string;
  /** Step cards the answer made (Zhinü batch 28 e9, D0493), drawn again under it after a reload. */
  cards?: { cell: string; walkthrough: string }[];
  /** Tools that ran for it, by name. */
  tools?: string[];
  /** Why the answer isn't whole (Qixi Q0250). */
  ended?: string;
  /** The AI that was called with an @, by its name (Qixi Q0450). */
  called?: string;
  /** Which AI that is. */
  calledAi?: AiChoice; /** How many answered the same message before (Q0450). */ follows?: number;
  /** A note to oneself: these words, and no question or answer. */
  note?: string;
  /** What was kept with the note. */
  noteAttachments?: SavedAttachment[];
  /** The note went to a program of the person's own, or is that one's answer (Qixi Q0490). */
  toProgram?: ToProgram;
  fromProgram?: FromProgram;
}

export interface ChatHost {
  /** Whether a model is set up; without one, only slash commands answer. */
  status(): { model?: string; ready: boolean; offline?: boolean };
  /** `focus`: where the person is (D0447), filled in by the chat. `ask`: the page's own name for the question (Qixi Q0250). */
  /** `to`: the AI that this message calls (Qixi Q0450); without one it is their chosen one's. */
  send(text: string, attachments: ChatAttachment[], focus?: ChatFocus, ask?: string, to?: { ai?: AiChoice; called?: string; programs?: { id: string; called: string }[] }): Promise<void>;
  /** A note to oneself, kept in the chat; no AI gets it. Answers with it as saved. */
  /** `programs`: it goes to these programs of the person's own, and to no other AI (Qixi Q0490, Q0510). */
  note?(text: string, attachments: ChatAttachment[], focus?: ChatFocus, ask?: string, programs?: { id: string; called: string }[]): Promise<SavedExchange & { beside?: ToProgram[] }>;
  /** Takes one back that its program hasn't been given. */
  takeBack?(call: string): Promise<void>;
  /** The connection behind it: the same one is the same conversation, also for a host made anew with the chat's window. */
  connection?: object;
  /** Streamed steps of the answer to this person's question. */
  onEvent(fn: (e: ChatEvent) => void): () => void;
  /** Saved transcript to show on open. `ask`: the last question this page sent, before it was loaded again. */
  history(ask?: string): Promise<SavedExchange[]>;
  /** After it (Qixi Q0250): an answer that goes on, or ended while the page was away, comes as a `resume` event; `arrived`: whether the question reached Qixi. */
  now?(ask?: string, have?: string): Promise<{ arrived?: boolean; goesOnMs?: number }>;
  slashCommands: SlashCommand[];
  /** Ink the person sends to chat ("what's this?"): pictures cropped round it and its words, one per place. False: not taken, and why was said. */
  attachInk?(list: ChatAttachment[]): boolean | ChatAttachment[] | void;
  /** Past chats (Zhinü D0315): with it, the chat has a ☰ list to reopen, rename and delete them. */
  chats?: ChatChatsHost;
  /** Claude Code in the chat (Qixi Q0015): its permission cards and its mode (`chat.permission`, `chat.agent`). */
  agent?: ChatAgentHost;
  /** Asking before a chat first goes somewhere, reporting and blocking (Qixi Q0420). */
  safety?: SafetyClient;
  /** Shared rooms (Qixi Q0122), while that add-on is on. */
  rooms?: ChatRoomsHost;
}

/** The session's shared rooms, and what the app knows of the thing a thread is about. */
export interface ChatRoomsHost {
  safety?: SafetyClient;
  call<M extends keyof (RoomsMethods & TasksMethods)>(method: M, params: (RoomsMethods & TasksMethods)[M]["params"]): Promise<(RoomsMethods & TasksMethods)[M]["result"]>;
  /** Something in this room changed. */
  on(fn: (room: string) => void): () => void;
  /** Something on the shared task list changed (Qixi Q0125); without it there is no list. */
  onTasks?(fn: () => void): () => void;
  /** Shows it; undefined: this app can't. */
  show?(a: RoomAbout): (() => void) | undefined;
  /** What is open or selected now, for a new thread. */
  here?(): RoomAbout | undefined;
}

/** The chat agent's own state (Qixi Q0015), as the chat and the session map use it. */
export interface ChatAgentHost {
  answer(id: string, answer: PermissionAnswer): Promise<void>;
  /** This window's agent: provider, Claude Code's mode, cards waiting; with `mode`, sets it for this chat. */
  state(mode?: ClaudeCodeMode): Promise<ChatAgentState>;
}

/** Shows a waiting card in the chat (the session map's "1 waiting", Qixi Q0015): scrolled into view and flashed. */
export const SHOW_PERMISSION_EVENT = "qixi-show-permission";

/** The session's folder of chats (D0315), as the ☰ list uses it: `chat.list`, `chat.open`, `chat.rename`, `chat.delete`, `chat.reset`. */
export interface ChatChatsHost {
  list(query?: string): Promise<ChatList>;
  /** Chats are named by id alone (Qixi Q0019: a chat belongs to no cell). */
  open(id: string): Promise<SavedExchange[]>;
  rename(id: string, title: string): Promise<unknown>;
  remove(id: string): Promise<unknown>;
  /** New chat: the old one stays in the list. */
  reset(): Promise<unknown>;
}
