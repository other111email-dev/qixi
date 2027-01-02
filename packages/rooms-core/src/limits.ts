/** Limits of AIs in rooms (Q0220), each in this one place. Defaults that an agent chose; nobody has decided or measured them. */
export const MEMBER_LIMITS = {
  /** AI answers in a room, given or being written, since a person last wrote there. */
  inARow: 3,
  /** AI answers that one message of a person or their program leads to, whoever writes meanwhile. */
  perMessage: 3,
  /** Answers in an hour of all of one person's AIs, in all rooms, whoever calls them. */
  perHour: 20,
  /** The room's newest messages that go with a call, and their characters together. */
  messages: 30,
  characters: 24_000,
  /** What a model may write for one answer, its own thinking among it and in all steps together, and what of it goes into the room. */
  tokens: 8000,
  answer: 6000,
  /** An answer that takes longer is given up. */
  seconds: 120,
  /** The same where it may use tools (Q0572): it changes a design first and answers then. */
  toolSeconds: 1200,
  /** And the times that it is asked there at most: again after each of its tools' results. Chosen: a circuit takes some tens, and its person pays for each. */
  toolSteps: 60,
  /** After a restart, a call that is older isn't answered any more. */
  againSeconds: 120,
  /** How often one call may be sent to a model, restarts counted. */
  tries: 2,
  /** Calls of a room whose outcome is kept. */
  turns: 200,
} as const;
