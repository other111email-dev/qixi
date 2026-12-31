/**
 * A person's own agent, in a program with a window of its own, called with an @ in their own chat (Qixi Q0490). It is the program that an @ in a
 * shared room calls (Q0220), it hears of it the same way (Q0124), and it gets that message and what they wrote to it in that chat before.
 */
export interface OwnProgram {
  /** As in the rooms: `program:…`. */
  id: string;
  name: string;
  /** It holds a line open now, so a call reaches it at once. */
  listens?: true;
}
/** `waits`: it hasn't been given the words. `held`: nor is it, until the person says OK to it again (Q0420). `has`: it has, and hasn't answered. `gone`: it may not connect any more. `none`: it never answered. `back`: the person took it back, and the others that the message called keep it. */
export type OwnCallState = "waits" | "held" | "has" | "answered" | "gone" | "none" | "back";
/** In a saved chat, on a note (`ChatExchange.note`) that went to a program. `state` is said as it is read, and not kept. */
export interface ToProgram {
  call: string; id: string; name: string; state?: OwnCallState;
  /** Who else the message called, by their names (Qixi Q0510; this and the rest optional, additive). */
  with?: string[];
  /** The message stands in the chat already, so this is shown as one line: with the note before it, or with the question of the AI that answers here, which is saved after it. */
  beside?: "note" | "question";
  /** So many pictures and files went with it to the AIs that answer here, and not to this program. */
  without?: number;
  /** Taken back. A message that called nobody else becomes a note to oneself instead. */
  back?: true;
}
/** The same on its answer, which is kept as a note too: so no other AI is told of either. */
export interface FromProgram { call: string; name: string }
/** For the program. */
export interface OwnCall {
  call: string;
  at: string;
  text: string;
  /** What the person wrote to it in that chat before, the oldest first; the oldest of all may be left out. */
  before: string[];
  /** Who else was called in the same message, by their names. */
  with?: string[];
  /** So many pictures and files went to others with it. */
  without?: number;
}
export interface OwnCallsMethods {
  /** The person's programs that an @ in their chat can call. */
  "rooms.own.programs": { params: Record<string, never>; result: { programs: OwnProgram[] } };
  /** The person takes a message back that its program hasn't been given: it stays in the chat, as a note to themselves. */
  "rooms.own.back": { params: { call: string }; result: null };
  /** The program answers: once for each call. */
  "rooms.own.answer": { params: { call: string; text: string }; result: null };
}
