/**
 * Design intent in the knowledge base (Niulang D0099): why a feature, a face or a part is there, recorded when
 * it is said, not when someone asks. Two kinds of fact, both ordinary knowledge base nodes (Zhinü D0108) in an
 * item's `knowledge/intent.json`, `about` the subjects they explain (Niulang D0008: `feature:`, `ref:`,
 * `sketch:`, `body:`, `item:`), so `kb_about` and the knowledge base engine find them like any other fact:
 *
 *   intent     the person's purpose, in their words ("to save material", "the floss goes through here"):
 *              `words` quoted, `origin: "human"`, `saidBy` the person, even when an agent wrote it down
 *   decision   a choice: the person's (origin human) or an agent's own (origin ai, `status: "proposed"`)
 *
 * Who wrote the node is its `provenance` (stamped by the knowledge base write, Zhinü D0016); every fact starts
 * unverified, and only a person verifies.
 *
 * Portable (Zhinü D0019).
 */
import { localDay } from "@zhinu/core";
import { z } from "zod";

/** The intent node's own version, written on lines before batch 28 (the file's header line carries it now, Qixi Q0013). */
export const INTENT_SCHEMA_VERSION = 1;

export const IntentKind = z.enum(["intent", "decision"]);
export type IntentKind = z.infer<typeof IntentKind>;

/** What one statement says about one of its subjects (Qixi Q0013): `{ subject: "feature:cube-pyramid-pad-4", value: "red" }`. */
export const IntentPart = z.object({ subject: z.string(), value: z.string() });
export type IntentPart = z.infer<typeof IntentPart>;

/**
 * One statement, one node (Qixi Q0013, batch 28 e1): what the person said at one time about one thing is one fact,
 * `about` every subject, `text` the whole statement, `parts` what differs per subject; a later change to one part is a
 * new fact that `amends` the old one (a link). No stored copies: `title` is built from the aliases when left out,
 * `at` is `provenance.date` (older lines carry both, and `schemaVersion` on the line; they read as they are).
 */
export const IntentFact = z.object({
  id: z.string(),
  kind: IntentKind,
  /** Lines before batch 28 carry it; new ones leave it to the file's header line. */
  schemaVersion: z.literal(INTENT_SCHEMA_VERSION).optional(),
  /** Short, for lists ("Lightening holes: to save material"); left out on new lines (built from the aliases). */
  title: z.string().optional(),
  /** The fact in words: the whole statement. */
  text: z.string(),
  /** The person's own words, quoted exactly, when they said it. */
  words: z.string().optional(),
  /** Whose idea it is: "human" (the person said or chose it) or "ai" (the agent's own choice). */
  origin: z.enum(["human", "ai"]),
  /** The person who said it (origin human). */
  saidBy: z.string().optional(),
  /** An agent's own decision waits for the person (Zhinü D0016): "proposed". */
  status: z.enum(["proposed", "accepted", "rejected"]).optional(),
  /** When it was said: lines before batch 28 only; new lines have it once, as `provenance.date`. */
  at: z.string().optional(),
  about: z.array(z.object({ subject: z.string(), alias: z.string().optional() })).min(1),
  /** Per-subject values when they differ (the four colours of a cube pyramid in one fact). */
  parts: z.array(IntentPart).optional(),
  /** `{ rel: "amends", to }`: the fact this one changes for the subjects in its `parts` (Qixi Q0013). */
  links: z.array(z.object({ rel: z.string(), to: z.string() })).optional(),
  provenance: z.record(z.string(), z.unknown()).optional(),
});
export type IntentFact = z.infer<typeof IntentFact>;

/** One fact as an answer gives it: with who wrote it down and how verified (from its provenance), its title and time filled in. */
export interface IntentFactView extends Omit<IntentFact, "title" | "at"> {
  title: string;
  /** When it was written (UTC ISO; `provenance.date`, or the old line's `at`). */
  at: string;
  /** The file it is in, relative to the knowledge base root. */
  file: string;
  /** Who wrote the node (person or model id), and its verification level. */
  writtenBy?: string;
  level: string;
  /** For an answer about one subject: what this fact says about it (its part), when the fact has parts. */
  part?: string;
  /** Later facts that change this one for the asked subject (they `amend` it). */
  amendedBy?: string[];
  /** The fact this one amends, when it does. */
  amends?: string;
  /** "Why: to save material (Ben, 2026-11-27, unverified)". */
  line: string;
}
export interface IntentAdded {
  fact: IntentFactView;
  /** The subjects it is about, by name ("Hole 1 (feature)"). */
  aboutNames: string[];
  /** One line to repeat to the person: "Noted in the knowledge base: …". */
  text: string;
}

export interface IntentAbout {
  subject: string;
  title: string;
  /** Intent and decision facts about it, oldest first. */
  facts: IntentFactView[];
  /** The feature's own reasons (its history, Niulang D0098), when it is a feature. */
  reasons: { text: string; by: string; at: string; action: string; proposed?: boolean }[];
  /** Other knowledge base nodes about it (notes, interfaces, mates …), by title and kind. */
  others: { id: string; title: string; kind: string; path: string }[];
  /** The answer in words. */
  text: string;
}

/** The title a fact shows: its own, or its subjects' aliases and its text (no stored copy, Qixi Q0013). */
export function intentTitle(f: Pick<IntentFact, "title" | "about" | "text">, max = 80): string {
  if (f.title) return f.title;
  const names = [...new Set(f.about.map((a) => a.alias).filter((x): x is string => !!x))];
  const t = names.length ? `${names.join(", ")}: ${f.text}` : f.text;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** When a fact was written: the old line's `at`, else its provenance's date (UTC ISO). */
export function intentAt(f: Pick<IntentFact, "at" | "provenance">): string {
  const p = (f.provenance ?? {}) as { date?: unknown; at?: unknown };
  return f.at ?? (typeof p.date === "string" ? p.date : typeof p.at === "string" ? p.at : "");
}

/** The fact this one amends (its `amends` link), if any. */
export const amendsOf = (f: Pick<IntentFact, "links">) => f.links?.find((l) => l.rel === "amends")?.to;

/**
 * A fact in one line: "Why: to save material (Ben, 2026-11-27, unverified)"; an agent's decision says it is proposed.
 * The date is the local day (batch 28 e2). With `part` (an answer about one subject of a fact with parts) the line
 * says that subject's value first: "Why: red (of: top to bottom red, green, blue, white) (…)".
 */
export function intentLine(f: Pick<IntentFact, "kind" | "text" | "words" | "origin" | "saidBy" | "status"> & { at?: string }, writtenBy: string | undefined, level: string, more: { part?: string; amends?: string; amendedBy?: string[] } = {}): string {
  const head = f.kind === "intent" ? "Why" : f.origin === "ai" ? "Decision (proposed by the agent)" : "Decision";
  const who = f.origin === "human" ? (f.saidBy ?? writtenBy ?? "the person") : (writtenBy ?? "the agent");
  const quote = f.words && f.words !== f.text ? ` ("${f.words}")` : "";
  const what = more.part !== undefined ? `${more.part} (of: ${f.text})` : f.text;
  const amends = more.amends ? `, amends ${more.amends}` : "";
  const amended = more.amendedBy?.length ? `; amended by ${more.amendedBy.join(", ")}` : "";
  return `${head}: ${what}${quote} (${who}, ${localDay(f.at)}, ${level}${amends}${amended})`;
}
