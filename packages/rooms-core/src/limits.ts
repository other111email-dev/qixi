/** Limits of AI members (Q0220), each in this one place. Defaults that an agent chose; nobody has decided or measured them. */
export const MEMBER_LIMITS = {
  /** AI answers in a room, given or being written, since a person last wrote there. */
  inARow: 3,
  /** Answers in an hour of all the members one person added, in all rooms. */
  perHour: 20,
  /** Members in one room, and those of them that one person added. */
  perRoom: 12,
  perPerson: 6,
  /** The room's newest messages that go with a call, and their characters together. */
  messages: 30,
  characters: 24_000,
  /** What a model may write, its own thinking among it, and what of it goes into the room. */
  tokens: 8000,
  answer: 6000,
  /** An answer that takes longer is given up. */
  seconds: 120,
  /** After a restart, a call that is older isn't answered any more. */
  againSeconds: 120,
  /** How often one call may be sent to a model, restarts counted. */
  tries: 2,
  /** Calls of a room whose outcome is kept. */
  turns: 200,
} as const;
