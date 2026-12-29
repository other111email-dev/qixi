/** What AI members of a room need from the program they are in (Q0220): the rooms, the AIs, a store and a clock. */

/** A person, by an id that stays theirs and is never given to somebody else. */
export interface Who { id: string; name: string }

/** Who started a chain of calls. */
export interface Caller extends Who { kind: "person" | "agent" }

export interface Member {
  id: string;
  room: string;
  name: string;
  /** Which AI, in the words of whoever gives the AIs. */
  ai: string;
  /** Who added it. It is theirs. */
  by: Who;
  at: string;
  /** Others in the room may call it too. */
  others?: true;
}

/** A message, as far as members need it. */
export interface Said {
  id: string;
  at: string;
  /** A member's id for a member; `agent`: a program of the person's with that id. */
  by: Who & { kind: "person" | "agent" | "member" };
  text: string;
  /** Names of files that came with it. */
  files?: string[];
  removed?: true;
  /** Of a member's answer: the message that called it. */
  to?: string;
}

export interface Rooms {
  title(room: string): string;
  /** The newest messages, oldest first; undefined: there is no such room, or it isn't open now. */
  read(room: string, most: number): readonly Said[] | undefined;
  /** Whether this person may write in this room now. Asked before each call and again before its answer is written. */
  mayWrite(room: string, person: Who): boolean;
  /** Names that somebody else than a member has here. */
  names(room: string): readonly string[];
  /** Writes a member's answer. It doesn't come back through `listen`. */
  write(room: string, answer: { member: Member; model: string; text: string; to: string }): Said;
  /** From now on, every new message that no member of these wrote. */
  listen(heard: (room: string, m: Said) => void): void;
  /** Members, or what became of a call, changed: whoever looks at the room looks again. */
  changed(room: string): void;
}

/** Says when an answer isn't wanted any more. */
export interface Stop {
  /** Why; undefined: go on. */
  readonly why: string | undefined;
  /** Runs once it stops. */
  on(run: () => void): void;
}
export interface AiFacts {
  model: string;
  /** Not the adder's own but lent to people one by one: a caller must be one of them, and pays with their own share. */
  lent: boolean;
}
export interface Ais {
  /** What `ai` is for this person now; undefined: they don't have it, or not any more. */
  of(person: Who, ai: string): AiFacts | undefined;
  /**
   * One answer, on this person's account and within its limits. It throws in words that may stand in the room, and it ends
   * when `stop` says so.
   */
  ask(q: { ai: string; payer: Who; system: string; text: string; tokens: number; stop: Stop }): Promise<{ text: string; model: string; cut?: boolean }>;
}

export type TurnState = "writing" | "answered" | "stopped";
/** What became of one call of one member. */
export interface Turn {
  room: string;
  /** The message that called. */
  message: string;
  member: string;
  /** The member's name then. */
  name: string;
  state: TurnState;
  /** Why it was stopped, for the room. */
  why?: string;
  at: number;
  /** Who began it all: the person or program whose message led here, however many members are between. */
  from: Caller;
  tries: number;
  /** The run of the program that writes it. */
  run: string;
  /** Handed over by a program that ended in order: the next one may ask again at once. */
  open?: true;
}
export interface State {
  members: Member[];
  /** By room: who paused all members there. */
  paused: Record<string, { by: string; at: string }>;
  turns: Turn[];
  /** By a person's id: when their members' answers began (ms). */
  answers: Record<string, number[]>;
}
export const emptyState = (): State => ({ members: [], paused: {}, turns: [], answers: {} });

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
