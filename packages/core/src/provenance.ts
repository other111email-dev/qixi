/**
 * Provenance (D0016, PLAN §3.5): who made something, when, why, whether an
 * AI was involved, and whether a human has verified it.
 *
 * Rules enforced by the core (not just convention):
 * 1. Every change has an actor. Agents must say which model and provider they are.
 * 2. People and models verify (Qixi Q0040, superseding D0016's "only humans verify"): a node's verification is a
 *    list of verdicts, each saying who (a person's handle, or a model id and provider), when, the verdict and how.
 *    An agent never verifies its own work (a model whose id wrote or last changed the item). A person has the final
 *    say: a person's verdict settles the item over any model's, and the latest person wins between people
 *    (`settleVerification`). `acknowledged` (a bulk approval) stays a person's. An agent may also *record* the
 *    verdict of the person it acts for, with that person's words (D0031): that verdict is the person's.
 * 3. Verification history is append-only.
 */
import { z } from "zod";
import { Role } from "./roles.ts";

/** `role` (D0069): the role they acted in, set by the session; absent = engineer (older records). */
export const HumanActor = z.object({ kind: z.literal("human"), id: z.string().min(1), role: Role.optional() });
export const AgentActor = z.object({
  kind: z.literal("agent"),
  /** Session or connection id of this agent. */
  id: z.string().min(1),
  model: z.string().min(1),
  /** e.g. "ollama (local)", "anthropic (cloud)". */
  provider: z.string().min(1),
  /** The human who directed the agent, if known. */
  onBehalfOf: z.string().optional(),
  /** In a shared room (Qixi Q0572): who asked for it there, and the message that did. Set by the session alone. Additive. */
  askedBy: z.object({ name: z.string(), message: z.string().optional() }).optional(),
  /** The role of the person it acts for (D0069): an agent never has more rights than its person. */
  role: Role.optional(),
});
export const Actor = z.discriminatedUnion("kind", [HumanActor, AgentActor]);
export type Actor = z.infer<typeof Actor>;
export type HumanActor = z.infer<typeof HumanActor>;
export type AgentActor = z.infer<typeof AgentActor>;

export const VerificationLevel = z.enum(["unverified", "acknowledged", "verified", "disputed"]);
export type VerificationLevel = z.infer<typeof VerificationLevel>;

/** How a verdict was reached (Q0040). */
export const VerificationHow = z.enum(["reviewed", "simulation", "re-derived", "measured"]);
export type VerificationHow = z.infer<typeof VerificationHow>;

export const VerificationEvent = z.object({
  level: VerificationLevel,
  /** Whose verdict this is: a person's handle, or (`kind: "model"`) the model id. */
  by: z.string(),
  /** Q0040: "model" for a model's own verdict; absent = a person's (every verdict before Q0040 was). */
  kind: z.enum(["person", "model"]).optional(),
  /** A model's provider ("anthropic (cloud) via Zhinü chat"). */
  provider: z.string().optional(),
  /** A model's session or connection id (which agent it was). */
  session: z.string().optional(),
  /** How the verdict was reached (Q0040): reviewed by hand, checked by simulation, re-derived by another model, measured. */
  how: VerificationHow.optional(),
  at: z.string(),
  note: z.string().optional(),
  /** Set when an agent recorded the person's verdict from a conversation (D0031). */
  recordedBy: z.string().optional(),
  /** The person's own words, as evidence (required when recordedBy is set). */
  quote: z.string().optional(),
  /** The verdict came along in a project file (Q0063): whose file says it. Nobody here saw it given. Additive. */
  said: z.string().optional(),
});
export type VerificationEvent = z.infer<typeof VerificationEvent>;

export const Origin = z.enum([
  "human",
  "ai",
  "joint",
  /** Came from a file (e.g. a KiCad import); original authorship unknown. */
  "imported",
]);
export type Origin = z.infer<typeof Origin>;

export const SourceType = z.enum([
  "datasheet",
  "simulation",
  "measurement",
  "calculation",
  "human-judgement",
  "ai-inference",
  "import",
]);

export const Provenance = z.object({
  origin: Origin,
  createdBy: Actor,
  createdAt: z.string(),
  /** Last change to this object's content (moves, edits). */
  modifiedBy: Actor.optional(),
  modifiedAt: z.string().optional(),
  why: z.string().optional(),
  source: z
    .object({ type: SourceType, ref: z.string().optional(), designRev: z.string().optional() })
    .optional(),
  /** Transaction that created the object (links to the command log). */
  txn: z.number().int().optional(),
  verification: z.object({
    level: VerificationLevel,
    /** True if the content changed after the last verification. */
    stale: z.boolean(),
    history: z.array(VerificationEvent),
  }),
});
export type Provenance = z.infer<typeof Provenance>;

/**
 * The words an agent's model carries when its client didn't say which model it is (D0016; batch 33 c8): an MCP
 * client reports its own name and version, not the model, so the bridges record "<client> <version>, model not
 * reported" unless ZHINU_AGENT_MODEL names it. `kb check` lists the library entries an agent wrote that way
 * (`model-not-reported`).
 *
 * ANTHROPIC_MODEL is not read (batch 33 review H fix 3): it is a setting, not proof of the model, and may be an alias
 * (opus, sonnet[1m]), stale after /model, or a Bedrock ARN carrying an AWS account id, none of which belongs in shared
 * provenance; "model not reported" says honestly what is known.
 */
export const MODEL_NOT_REPORTED = "model not reported";

/** What a model id looks like (claude-opus-5-5, qwen3-coder:30b, gpt-5.1): a name, never an ARN or a sentence. */
const MODEL_ID = /^[a-z0-9][a-z0-9._:/-]{1,79}$/i;

/** The agent's model id from the environment a bridge was started with: ZHINU_AGENT_MODEL when it is id-shaped; else none. */
export function agentModelFromEnv(env: Record<string, string | undefined>): string | undefined {
  const m = env["ZHINU_AGENT_MODEL"]?.trim();
  return m && MODEL_ID.test(m) && !/^arn:/i.test(m) ? m : undefined;
}

/**
 * A model's display name, as a program that is shown no id knows itself ("Gemini Helium (High)", "GPT-5.1: Thinking"):
 * letters of any script, digits, spaces and `. _ - + / : ( ) [ ]`, 60 characters at most. A comma only inside brackets:
 * the one outside them is Qixi's own, in front of `AS_IT_CALLS_ITSELF`, so a name can't bring that mark or another
 * along. No link, no ARN (it carries an account's number), nothing invisible. Kept as said, never turned into an id (Q0121).
 */
const MODEL_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N}._+/:,()[\] -]|(?<=[\p{L}\p{M}])\p{M}){1,59}$/u;
/** What follows a display name wherever a model is written. No id can have it: ids have no comma and no space. */
export const AS_IT_CALLS_ITSELF = ", as it calls itself";
const NO_MODEL = /^(unknown|none|null|undefined|n\/?a)$/i;

/** The name an agent gives for its model, cleaned; undefined: not a name either. */
export function modelDisplayName(said: unknown): string | undefined {
  if (typeof said !== "string" || said.length > 200) return undefined;
  const n = said.normalize("NFC").trim().replace(/ +/g, " ");
  if (!MODEL_NAME.test(n) || !/\p{L}/u.test(n) || /\p{Default_Ignorable_Code_Point}|\p{M}{4}/u.test(n) || NO_MODEL.test(n)) return undefined;
  if (/\/\/|\barn:/i.test(n) || n.replace(/\([^()[\]]*\)|\[[^()[\]]*\]/g, "").includes(",")) return undefined;
  const plain = n.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").toLowerCase();
  return plain.includes(MODEL_NOT_REPORTED) || plain.includes("as it calls itself") ? undefined : n;
}

/** Whether what an agent says is its model is shaped as an id, and not only one word ("Gemini", "Opus"), which is a name. */
export function saidModelId(said: unknown): string | undefined {
  const id = typeof said === "string" ? agentModelFromEnv({ ZHINU_AGENT_MODEL: said }) : undefined;
  return id && /[\d._:/-]/.test(id) && !NO_MODEL.test(id) ? id : undefined;
}

/** True when `model` names a model: not empty, not "unknown", not marked "model not reported". */
export function modelReported(model: unknown): boolean {
  if (typeof model !== "string") return false;
  const m = model.trim();
  return !!m && m.toLowerCase() !== "unknown" && !m.toLowerCase().includes(MODEL_NOT_REPORTED);
}

/** Content made by an agent is "ai" even when a human directed it; `onBehalfOf` records the direction. */
export function originOf(actor: Actor): Origin {
  return actor.kind === "human" ? "human" : "ai";
}

/** ", asked by George": somebody else called this agent in a shared room (Qixi Q0572). */
export const askedWords = (actor: Actor): string => (actor.kind === "agent" && actor.askedBy ? `, asked by ${actor.askedBy.name}` : "");
export function actorLabel(actor: Actor): string {
  return actor.kind === "human" ? actor.id : `${actor.model} via ${actor.provider} (${actor.id})${askedWords(actor)}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Verification by people and models (Qixi Q0040)

/** A verdict as Q0040 reads it: who, whether a person or a model, the level, when, how, why. */
export interface Verdict {
  level: VerificationLevel;
  by: string;
  kind: "person" | "model";
  at: string;
  provider?: string;
  session?: string;
  how?: VerificationHow;
  note?: string;
  quote?: string;
  recordedBy?: string;
  /** Whose project file says so (Q0063). */
  said?: string;
}

const LEVELS = new Set<string>(["unverified", "acknowledged", "verified", "disputed"]);
const str = (x: unknown): string | undefined => (typeof x === "string" && x ? x : undefined);

function eventToVerdict(e: Record<string, unknown>): Verdict | undefined {
  const level = str(e.level);
  if (!level || !LEVELS.has(level) || level === "unverified") return undefined;
  const how = str(e.how);
  return {
    level: level as VerificationLevel,
    by: str(e.by) ?? "?",
    kind: e.kind === "model" ? "model" : "person",
    at: str(e.at) ?? str(e.date) ?? "",
    ...(str(e.provider) ? { provider: str(e.provider)! } : {}),
    ...(str(e.session) ? { session: str(e.session)! } : {}),
    ...(how && VerificationHow.safeParse(how).success ? { how: how as VerificationHow } : {}),
    ...(str(e.note) ? { note: str(e.note)! } : {}),
    ...(str(e.quote) ? { quote: str(e.quote)! } : {}),
    ...(str(e.recordedBy) ? { recordedBy: str(e.recordedBy)! } : {}),
    ...(str(e.said) ? { said: str(e.said)! } : {}),
  };
}

/**
 * Every verdict on an item, oldest first, from any provenance shape Qixi has written (Q0040: migration in code on
 * read, no file rewritten): D0016's `{ level, stale, history: [...] }`; the knowledge engine's `{ level, by?, at?,
 * note? }` with no history, and a bare level string (`"verified"`), each read as one verdict (by "?" when it doesn't
 * say whose); events without `kind` are a person's, as every verdict before Q0040 was.
 */
export function verdictsOf(v: unknown): Verdict[] {
  if (typeof v === "string") return LEVELS.has(v) && v !== "unverified" ? [{ level: v as VerificationLevel, by: "?", kind: "person", at: "" }] : [];
  if (!v || typeof v !== "object" || Array.isArray(v)) return [];
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.history) && o.history.length) {
    return o.history.flatMap((e) => (e && typeof e === "object" && !Array.isArray(e) ? (eventToVerdict(e as Record<string, unknown>) ?? []) : []));
  }
  const one = eventToVerdict(o);
  return one ? [one] : [];
}

/** What the verdicts come to (Q0040). */
export interface SettledVerification {
  level: VerificationLevel;
  /** Who settled it: a person, the models (no person yet), or nobody. */
  settledBy: "person" | "models" | "none";
  /** The person whose verdict stands, when a person settled it. */
  person?: string;
  /** Models' latest verdicts, one per model id. */
  models: { by: string; level: VerificationLevel }[];
  /** "verified by Ben", "verified by claude-sonnet-5-5 (model)", "2 models agree, no person yet", "disputed by a model". */
  label: string;
}

/**
 * Settle an item's verdicts (Q0040): a person has the final say. The latest person's verdict stands over any model's
 * (a person's `verified` stands even when a model disputes; a person's `disputed` over models' `verified`). With no
 * person: any model disputing makes it disputed (a doubt waits for a person); else models verifying make it verified,
 * by models. Each model counts once (its latest verdict).
 *
 * A verdict that came in a project file (`said`, Q0063) is its sender's word: it is told, but doesn't verify anything
 * here; one that disputes does count while nobody here has said otherwise (a doubt waits for a person).
 */
export function settleVerification(v: unknown): SettledVerification {
  const every = verdictsOf(v), all = every.filter((x) => !x.said), told = every.filter((x) => x.said).at(-1);
  const latestModel = new Map<string, VerificationLevel>();
  for (const x of all) if (x.kind === "model") latestModel.set(x.by, x.level);
  const models = [...latestModel].map(([by, level]) => ({ by, level }));
  const person = [...all].reverse().find((x) => x.kind === "person");
  if (person) {
    const agree = models.filter((m) => m.level === person.level).length;
    const against = models.filter((m) => m.level !== person.level).length;
    const extra = agree ? `; ${agree} model${agree > 1 ? "s" : ""} agree` : against ? `; ${against} model${against > 1 ? "s" : ""} ${person.level === "verified" ? "dispute" : "verified"}` : "";
    const who = person.by === "?" ? "a person" : person.by;
    return { level: person.level, settledBy: "person", person: person.by, models, label: `${person.level} by ${who}${extra}` };
  }
  const disputing = models.filter((m) => m.level === "disputed");
  const verifying = models.filter((m) => m.level === "verified");
  if (disputing.length) {
    return { level: "disputed", settledBy: "models", models, label: disputing.length === 1 ? `disputed by a model (${disputing[0]!.by}), no person yet` : `disputed by ${disputing.length} models, no person yet` };
  }
  if (verifying.length) {
    return { level: "verified", settledBy: "models", models, label: verifying.length === 1 ? `verified by ${verifying[0]!.by} (model), no person yet` : `${verifying.length} models agree, no person yet` };
  }
  if (told) {
    const by = `${told.by === "?" ? "a person" : told.by}${told.kind === "model" ? " (model)" : ""}, says ${told.said}'s file`;
    return told.level === "disputed" ? { level: "disputed", settledBy: "none", models, label: `disputed by ${by}` } : { level: "unverified", settledBy: "none", models, label: `unverified here; ${told.level} by ${by}` };
  }
  return { level: "unverified", settledBy: "none", models, label: "unverified" };
}

/** The level a person gave (the latest person's verdict), or "unverified": what gates that need a person read (Q0040). */
export function personLevel(v: unknown): VerificationLevel {
  const s = settleVerification(v);
  return s.settledBy === "person" ? s.level : "unverified";
}

/**
 * Whether this agent would be verifying its own work (Q0040): the item was made or last changed by an agent with the
 * same model id (any session: a second look must come from another model), or by this very session.
 */
export function isOwnWork(p: Pick<Provenance, "createdBy" | "modifiedBy">, agent: AgentActor): boolean {
  const same = (a: Actor | undefined) => a?.kind === "agent" && (a.model === agent.model || a.id === agent.id);
  return same(p.createdBy) || same(p.modifiedBy);
}

/** One verdict event for the history (Q0040): a person's, or a model's with its provider and session. */
export function verdictEvent(actor: Actor, level: Exclude<VerificationLevel, "unverified">, at: string, extra: { note?: string | undefined; how?: VerificationHow | undefined } = {}): VerificationEvent {
  const base = { level, at, ...(extra.note ? { note: extra.note } : {}), ...(extra.how ? { how: extra.how } : {}) };
  return actor.kind === "human" ? { ...base, by: actor.id } : { ...base, by: actor.model, kind: "model", provider: actor.provider, session: actor.id };
}
