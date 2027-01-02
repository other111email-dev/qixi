/**
 * What the Discord bridge (Q0340) and a knowledge base's rooms say to each other. The bridge has the bot's token and is one
 * for the whole server: in the front where there are several knowledge bases, else in the one process. The rooms are in each
 * knowledge base's process. So these are plain messages, which may go over the line between the two.
 *
 * Neither the token nor a webhook's address is ever in one of them. What a process says is read in its form (`FORMS`): it may
 * be somebody else's by now (Q0144), and then speaks for its own rooms alone.
 */
import type { DiscordState, RoomDiscord } from "@zhinu/core";
import { z } from "zod";

/** Discord's ids: numbers of up to 64 bits, as text. */
export const Snowflake = z.string().regex(/^\d{1,20}$/);

/** What stands for the quote of a message that Qixi wrote there: it is in the room itself. */
export const ANSWERS_QIXI = "(an answer to a message from Qixi)";

/** A message as it goes into a room. */
export interface FromDiscord {
  id: string;
  /** Who wrote it there: their id at Discord and the name shown there. */
  user: string;
  name: string;
  at: string;
  edited?: string;
  text: string;
  /** What the writer typed, without names others chose: only here somebody is called (Q0380). */
  own?: string;
  /** Agents whose role the writer mentioned there themselves (Q0460), by their keys: the same as writing their names. Who may is asked here. */
  calls?: string[];
  /** What it answers, somebody else's words: shown to people, never given to an agent. */
  quote?: string;
  files?: DiscordFile[];
}
/** An agent that people on Discord may call in a room (Q0460). `key`: stays the same (`agentKey`); `name`: as `agentCall` says it, without the @; `person` and `ai`: the two names in it, no `ai` for the primary one. */
export interface OpenAgent { key: string; name: string; person: string; ai?: string | undefined }
/** `who`: a person's id here, or what stands for it; `ai`: which of their AIs, "" for the primary one. */
export const agentKey = (who: string, ai = ""): string => JSON.stringify([who, ai]);
/** `id`: the attachment's at Discord. Without `data` it is only there. */
export interface DiscordFile { id: string; name: string; size: number; data?: string }
/** An agent that was called from Discord and doesn't answer right now: it waits for its person's yes, or until it runs. Which message, by its id there. */
/** `ok`: whoever wrote it, a person here, hasn't said OK yet to what they write going to that agent (Q0420), so nobody was called. */
export interface CalledThere { id: string; name: string; is: "asked" | "later" | "ok" }
/** A message as the person who reports or blocks sees it (Q0420). `by.person`: a person of this Qixi; `discord`: the writer's number there. */
export type Reported = z.infer<typeof ReportedForm>;
export interface ShownLink extends RoomDiscord {
  room: string;
}

const ReportedForm = z.object({
  title: z.string().max(200), by: z.object({ name: z.string().max(200), person: z.string().max(100).optional() }), agent: z.string().max(200).optional(), discord: Snowflake.optional(), at: z.string().max(40), text: z.string().max(20_000),
  files: z.array(z.object({ id: z.string().max(60), name: z.string().max(300), size: z.number().nonnegative(), kind: z.enum(["markdown", "text", "image", "other"]) })).max(10),
});
const Out = z.object({
  /** The room's title now. */
  title: z.string().max(200),
  messages: z.array(z.object({ id: z.string().max(60), at: z.string().max(40), by: z.string().max(200), program: z.string().max(200).optional(), text: z.string().max(20_000), files: z.array(z.object({ id: z.string().max(60), name: z.string().max(300), size: z.number().nonnegative() })).max(10).optional() })).max(50),
  gone: z.array(z.object({ at: z.string().max(40), sent: z.array(Snowflake).max(50) })).max(500),
});
/** What was written and taken back in a room; undefined: there is no such room. */
export type OutOfRoom = z.infer<typeof Out>;
export type RoomOut = OutOfRoom["messages"][number];

/** What the bridge asks of a knowledge base's rooms. */
export interface RoomsSide {
  /** What is linked in this knowledge base now, and whether Discord can be linked at all. Said anew at every change. */
  show(o: { on: boolean; links: ShownLink[] }): Promise<void>;
  /** Whether whoever made a code (`maker`: their id here, "" where nobody signs in) may still link this room. */
  may(o: { room: string; maker: string }): Promise<boolean>;
  /** It is linked from now on: where its messages stand, so that nothing earlier is ever copied. undefined: no such room. */
  linked(o: { room: string; by: string }): Promise<{ title: string; at: string } | undefined>;
  /** Messages written here after `after`, a few at a time, and those that went to Discord and were taken back after `gone`. */
  out(o: { room: string; after: string; gone: string }): Promise<OutOfRoom | undefined>;
  /** A piece of a file's bytes, base64: a line to the front takes 1 MB at most. */
  file(o: { room: string; file: string; from: number }): Promise<{ data: string; more: boolean } | undefined>;
  /** Where a message went. */
  sent(o: { room: string; id: string; to: string[] }): Promise<void>;
  /** Agents that people on Discord may call in this room now, or ask for (Q0380, Q0460). */
  open(o: { room: string }): Promise<OpenAgent[]>;
  /** Messages from Discord, the oldest first. One that is there already is left out. */
  put(o: { room: string; messages: FromDiscord[] }): Promise<CalledThere[] | undefined>;
  /** Somebody typed a code of `maker`'s on Discord: that account is theirs in this knowledge base's rooms from now on (Q0380). undefined: they aren't here. */
  me(o: { maker: string; user: string; name: string }): Promise<{ name: string } | undefined>;
  /** Who that account is here, if anybody; `end`: and isn't any more. */
  whoIs(o: { user: string; end?: boolean }): Promise<{ name: string } | undefined>;
  /** `files`: what is still with it there; another one goes here too. */
  edit(o: { room: string; id: string; text: string; edited: string; files?: DiscordFile[] }): Promise<void>;
  remove(o: { room: string; ids: string[] }): Promise<void>;
  /** What the room has from Discord, from this id on. */
  known(o: { room: string; from: string }): Promise<{ id: string; edited?: string }[]>;
  /** A line that Qixi itself says about the link; the same `key` once. */
  note(o: { room: string; key: string; text: string }): Promise<void>;
  /** The title of a cell of this knowledge base, by its exact id. */
  cell(o: { id: string }): Promise<{ title: string } | undefined>;
  /** For a report or a block (Q0420), not for Discord: a message, if this person may read it and it isn't taken back. */
  reported(o: { room: string; message: string; person: string }): Promise<Reported | undefined>;
  /** A server admin takes a reported message back; Discord hears of it as of any. false: it isn't there. */
  takeBack(o: { room: string; message: string; by: string }): Promise<boolean>;
}
export type SideWord = keyof RoomsSide;

const nothing = z.unknown().transform(() => undefined);
/** What a process answers, in its form. */
export const FORMS: { [W in SideWord]: z.ZodType<Awaited<ReturnType<RoomsSide[W]>>, any> } = {
  show: nothing, sent: nothing, edit: nothing, remove: nothing, note: nothing,
  may: z.boolean(),
  open: z.array(z.object({ key: z.string().min(1).max(400), name: z.string().min(1).max(300), person: z.string().min(1).max(300), ai: z.string().min(1).max(300).optional() })).max(200),
  put: z.array(z.object({ id: Snowflake, name: z.string().max(200), is: z.enum(["asked", "later", "ok"]) })).max(200).optional(),
  me: z.object({ name: z.string().max(200) }).optional(), whoIs: z.object({ name: z.string().max(200) }).optional(),
  linked: z.object({ title: z.string().max(200), at: z.string().max(40) }).optional(),
  out: Out.optional(),
  file: z.object({ data: z.string().max(800_000).regex(/^[A-Za-z0-9+/]*={0,2}$/), more: z.boolean() }).optional(),
  known: z.array(z.object({ id: Snowflake, edited: z.string().max(60).optional() })).max(5000) as z.ZodType<{ id: string; edited?: string }[], any>,
  cell: z.object({ title: z.string().max(300) }).optional(),
  reported: ReportedForm.optional(), takeBack: z.boolean(),
};
export const SIDE_WORDS = Object.keys(FORMS) as SideWord[];

/** What a knowledge base's rooms ask of the bridge: always about rooms of their own. */
export interface BridgeSide {
  code(o: { room: string; title: string; by: string; maker: string }): Promise<{ code: string; until: string }>;
  unlink(o: { room: string; by: string }): Promise<void>;
  /** A code for a person's own account there (Q0380). */
  me(o: { maker: string }): Promise<{ code: string; until: string }>;
  /** Something was written or taken back. */
  changed(o: { room: string }): Promise<void>;
  /** Whom people on Discord may call may have changed (Q0460). */
  agents(o: Record<string, never>): Promise<void>;
  /** The room was deleted. */
  gone(o: { room: string }): Promise<void>;
  state(o: Record<string, never>): Promise<DiscordState>;
}
export type BridgeWord = keyof BridgeSide;
const Room = z.string().min(1).max(60), By = z.string().max(200);
/** What a process asks, in its form. */
export const ASKED: { [W in BridgeWord]: z.ZodType<Parameters<BridgeSide[W]>[0], any> } = {
  code: z.object({ room: Room, title: z.string().max(200), by: By, maker: z.string().max(100) }), unlink: z.object({ room: Room, by: By }), me: z.object({ maker: z.string().min(1).max(100) }), changed: z.object({ room: Room }), gone: z.object({ room: Room }),
  agents: z.object({}) as unknown as z.ZodType<Record<string, never>, any>,
  state: z.object({}) as unknown as z.ZodType<Record<string, never>, any>,
};

/** One side over a line: every word is one call. */
export const overLine = <S extends object>(ask: (word: string, o: unknown) => Promise<unknown>): S => new Proxy({}, { get: (_t, word) => (typeof word === "string" && word !== "then" ? (o: unknown) => ask(word, o) : undefined) }) as S;
