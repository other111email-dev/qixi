/** What the chat loop needs from a model provider (D0025). */
import type { ChatEvent } from "@zhinu/core";
import type { ToolDef } from "../tools.ts";

export type { ChatEvent };

/** Why an answer isn't whole, as its person reads it (Qixi Q0250). */
const SHORT = {
  steps: (n: number) => `This answer isn't finished: Qixi stops the AI after ${n} steps for one message. Write "Go on" and it goes on from here.`,
  long: () => 'This answer isn\'t finished: it became longer than this AI may write at once. Write "Go on" and it goes on from here.',
  tokens: (n: number) => `This answer isn't finished: one answer may write at most ${n.toLocaleString("en")} tokens.`,
  declined: () => "The AI declined to answer this.",
};
export const cutShort = (why: keyof typeof SHORT, steps = 0): ChatEvent => ({ type: "info", text: SHORT[why](steps), short: true });

/** A permission prompt as the provider got it (Claude Code's `can_use_tool` control request). */
export interface PermissionAsk {
  tool: string;
  input: unknown;
  /** Claude Code's own words for it (`description`, `decision_reason`), when given. */
  reason?: string;
}

export type PermissionReply = { behavior: "allow" } | { behavior: "deny"; message: string };

/** An image shown to the model with a message (D0074): the view with the person's ink. */
export interface ChatImage {
  mediaType: "image/png" | "image/jpeg";
  /** base64, no data: prefix */
  data: string;
}

/** One thing about the surroundings of a chat that may change between messages. */
export interface ContextPart {
  /** What it is about, in words: "the unit on the bench". */
  about: string;
  text: string;
}

export interface TurnContext {
  system: string;
  /** The part of `system` that changes between messages (e.g. the unit on the bench, D0070), for providers with a fixed prompt. */
  context?: string;
  /** `context` and `addons` in parts, so that a provider can send again only what changed (Qixi Q0091). */
  parts?: { context: ContextPart[]; addons: ContextPart[] };
  /**
   * The add-on prompt sections in `system` (D0225), for providers with a fixed prompt of their own (Claude Code):
   * they must pass these on too, or an add-on's instructions never reach the model (batch 11 item 7, D0258).
   */
  addons?: string;
  tools: ToolDef[];
  runTool(name: string, args: unknown): Promise<{ text: string; isError: boolean; images?: ChatImage[] }>;
  emit(e: ChatEvent): void;
  signal: AbortSignal;
  /** Most model round trips per user message (tool loops stop here). */
  maxSteps: number;
  /** Most tokens that the model may write for this message, in all its steps together, its thinking among them (Qixi Q0572). Then there are no steps beyond `maxSteps` either. */
  tokens?: number;
  /**
   * A tool of the provider's own wants the person's yes (Claude Code's permission prompts, Qixi Q0015): the host shows a
   * card and resolves with the answer. `signal` aborts when the provider takes the question back. Absent: refused.
   */
  askPermission?(req: PermissionAsk, signal: AbortSignal): Promise<PermissionReply>;
  /** Tokens used by one model call, for providers that report them (session map, D0078). */
  usage?(u: { input: number; output: number }): void;
}

/** What is left of `TurnContext.tokens`; a service that doesn't say what an answer took counts by its length, rather too much than too little. */
export class WrittenTokens {
  left: number;
  constructor(most: number | undefined) {
    this.left = most ?? Number.POSITIVE_INFINITY;
  }
  wrote(said: number | undefined, answer: unknown): void {
    this.left -= said ?? Math.ceil((JSON.stringify(answer) ?? "").length / 3);
  }
}

/** A conversation with one model. Each provider keeps its own native history. */
/**
 * An AI's address that answers "ask over there instead" isn't followed: people said OK to where it is (Qixi Q0420), and an address on this
 * computer could pass their words on to the internet. Ask with `redirect: "manual"`.
 */
export function sentOn(status: number | undefined, to?: string | null, from?: string): Error | undefined {
  if (status === undefined || status < 300 || status >= 400) return undefined;
  let where = "";
  try {
    // The address alone: the rest may hold a key.
    if (to) where = ` (${new URL(to, from).origin})`;
  } catch {
    // not an address: without it
  }
  return new Error(`Nothing was answered: the address of this AI sends messages on to another one${where}, and Qixi doesn't follow it there. In the AI's settings, enter the address that it sends to`);
}

export interface ChatModel {
  /** The same conversation with another model of the same service; not there: a new one is begun. */
  goOnWith?(model: string, fetcher: typeof fetch | undefined): void;
  /**
   * Run one user message to completion (including any tool calls). `images`
   * go with it to models that can see them; a provider that can't sends the
   * text only and says so with an "info" event (D0074).
   */
  send(text: string, ctx: TurnContext, images?: ChatImage[]): Promise<void>;
  /**
   * Whether this model calls tools (false: its server refused them, so it answers in words only). Undefined: assumed
   * yes. The answer check (D0494) and its retry are skipped for a model that can't.
   */
  callsTools?(): boolean;
  /** Forget the conversation (and stop anything it keeps running). */
  reset(): void;
  /** Stop anything kept running between messages, keeping the conversation (a model used once, D0155). */
  close?(): void;
  /** The provider's own id for this conversation, for picking it up again after a restart (Claude Code, D0155). */
  conversationId?(): string | undefined;
  /** Continue the conversation with this id on the next message. */
  resume?(id: string): void;
}

/** Refused before it was sent, as too long to keep (the server's AIs): the message leaves the conversation again, or refused ones would fill the memory. */
export const takenBack = (e: unknown): boolean => (e as { unsent?: unknown } | undefined)?.unsent === true;
