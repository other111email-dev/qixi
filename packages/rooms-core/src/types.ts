/** What AI members of a room need from the program they are in (Q0220): the rooms, the AIs, a store and a clock. */

/** A person, by an id that stays theirs and is never given to somebody else. */
export interface Who { id: string; name: string }

/** Who started a chain of calls. `agent`: a program of that person's. */
export interface Caller extends Who { kind: "person" | "agent" }

/** A person's AI in a room. Nobody adds it: it is there for whoever may call it, as long as its person has it and may write there. */
export interface Member {
  /** The same for this person and AI in every room, and nobody else's. */
  id: string;
  /** With its person's: "Ben's Gemini". */
  name: string;
  /** Which AI, in the words of whoever gives the AIs. */
  ai: string;
  /** Whose it is. */
  by: Who;
}

/** A message, as far as members need it. */
export interface Said {
  id: string;
  at: string;
  /** A member's id for a member; `agent`: a program of the person's with that id. */
  by: Who & { kind: "person" | "agent" | "member" };
  text: string;
  /** Whom it calls, by their names in the room. */
  calls?: string[];
  /** Names of files that came with it. */
  files?: string[];
  removed?: true;
  /** Kept from the AI this is read for: it counts among the newest ones and isn't given. */
  hidden?: true;
  /** With `hidden`: only since this answer may change designs, and whoever is behind the words may not have that from it (Q0572). Counted for it. */
  wordsOnly?: true;
  /** Of a member's answer: the message that called it. */
  to?: string;
  /** Whose words these are to the AI they are read for (Q0572), as the host knows it and never by the text. None: nothing is known, and they are information. */
  whose?: Whose;
}
/** From the most trusted to the least: its person's own, another AI or program of that person's, others' of this host (`unsure`: in its person's name, from a browser that isn't confirmed), and from outside. */
export type Whose = "person" | "mate" | "unsure" | "here" | "outside";

export interface Rooms {
  title(room: string): string;
  /** The newest messages, oldest first; undefined: there is no such room, or it isn't open now. `me`: as this AI may have them, called by `from`; `root`: the message that began it, by which a room may tell who will read the answer; `tools`: for an answer that may change designs. */
  read(room: string, most: number, me?: Member, from?: Who, root?: string, tools?: boolean): readonly Said[] | undefined;
  /**
   * Whether the answer to this call may use tools and change designs (Q0572, section 3); undefined: words alone. Asked before the call goes out,
   * and again before its answer is written. `title`: the room's, where that is from somebody whose words it may have.
   */
  tools?(m: Member, call: { room: string; message: string; root: string }): { title: string } | undefined;
  /** Whether this person may write in this room now. Asked before each call and again before its answer is written. */
  mayWrite(room: string, person: Who): boolean;
  /** The members that a message calls by name, each once. One whose person is asked first isn't among them until they say yes (`Members.allowed`). */
  called(room: string, m: Said): readonly Member[];
  /**
   * Asked once, before a call: whether it is one among a single person's own agents, which this host counts itself. `row`: then the rule of so
   * many answers in a row isn't for it. `not`: that count is reached. Without it, or undefined: the limits here alone.
   */
  among?(m: Member, call: { room: string; message: string; root: string }): { row?: true; not?: string } | undefined;
  /**
   * Whether this caller may call it: its person always may, others as its person says. "ask": its person is asked each time.
   * `not`: another reason against it, for the room. `call`: the message that calls it, and the one that began it all: they differ where
   * another AI's answer calls it for `by`.
   */
  may(m: Member, by: Caller, call: { room: string; message: string; root: string }): "yes" | "ask" | "no" | { not: string };
  /** Writes a member's answer. It doesn't come back through `listen`. */
  write(room: string, answer: { member: Member; model: string; text: string; to: string; }): Said;
  /** From now on, every new message that no member of these wrote. */
  listen(heard: (room: string, m: Said) => void): void;
  /** Members, or what became of a call, changed: whoever looks at the room looks again. */
  changed(room: string): void;
}

/** Why an AI doesn't answer, in words that everybody in the room may read. Any other error's words stay out of it. */
export class Told extends Error {}

/** Says when an answer isn't wanted any more. */
export interface Stop {
  /** Why; undefined: go on. */
  readonly why: string | undefined;
  /** Runs once it stops. */
  on(run: () => void): void;
}
export interface AiFacts {
  model: string;
  /** Where the words go, for the room. */
  goesTo: string;
  /** Why it can't answer in a room though its person has it, for the room. */
  not?: string;
  /** Not its person's own but lent to people one by one: a caller must be one of them, and pays with their own share. */
  lent: boolean;
}
export interface Ais {
  /** What `ai` is for this person now; undefined: they don't have it, or not any more. */
  of(person: Who, ai: string): AiFacts | undefined;
  /**
   * One answer, on this person's account and within its limits. It throws `Told` where the room may know why, and it ends
   * when `stop` says so.
   */
  ask(q: { ai: string; payer: Who; system: string; text: string; tokens: number; stop: Stop; /** It may use tools, for this call. */ work?: { member: Member; room: string; message: string; root: string } }): Promise<{ text: string; model: string; cut?: boolean }>;
}

export type TurnState = "writing" | "answered" | "stopped";
/** What became of one call of one member. */
export interface Turn {
  room: string;
  /** The message that called. */
  message: string;
  member: string;
  /** Its name then, whose it is and which AI. */
  name: string;
  by: Who;
  ai: string;
  /** Where the words go, while it writes and once it answered. */
  goesTo?: string;
  /** Its person said yes to this very call. */
  allowed?: true;
  /** It may use tools and change designs (Q0572). */
  tools?: true;
  /** The same message called it before, and its person said since that it may change designs for that: only an answer from now on counts. */
  again?: true;
  state: TurnState;
  /** Why it was stopped, for the room. */
  why?: string;
  at: number;
  /** Who began it all: the person or program whose message led here, however many members are between. */
  from: Caller;
  /** That message, and how many answers of AIs it had led to before this call. */
  root: string;
  after: number;
  tries: number;
  /** The run of the program that writes it. */
  run: string;
  /** Handed over by a program that ended in order: the next one may ask again at once. */
  open?: true;
}
export interface State {
  /** By room: who paused all members there. */
  paused: Record<string, { by: string; at: string }>;
  turns: Turn[];
  /** By a person's id: when their AIs' answers began (ms). */
  answers: Record<string, number[]>;
}
export const emptyState = (): State => ({ paused: {}, turns: [], answers: {} });

export interface Store {
  get(): Readonly<State>;
  /** The change is on the disk when this returns, made on what is there now. */
  change<T>(run: (s: State) => T): T;
}
export interface Clock {
  now(): number;
  /** Runs it later; what it gives back takes that back. */
  after(ms: number, run: () => void): () => void;
}
