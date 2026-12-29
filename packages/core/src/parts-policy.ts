/**
 * The parts policy (D0238 §4, D0243): how a new part's symbol, footprint and
 * model are made when the library stack has no cell for it, as an ordered
 * list of sources per aspect, and which sources are cross-checks only.
 * Kept per workspace in `_kb/parts-policy.json`; this file's DEFAULT is
 * D0238's order (Ben, 2026-11-26: "let's use this as default for now").
 *
 * Existing library cells are used as the library stack says (D0206 prefer /
 * fallback / never); the policy decides only how a *new* cell is made.
 *
 * Portable (D0019).
 */
import { z } from "zod";

export const PARTS_POLICY_FILE = "_kb/parts-policy.json";
/** 2 (batch 22 H1, D0427): the `model3d` line, where a footprint's 3D model comes from; a v1 file gets the default line. */
export const PARTS_POLICY_SCHEMA_VERSION = 2;

/** Where a symbol can come from. */
export const SYMBOL_SOURCES = ["datasheet", "kicad", "generic", "distributor", "easyeda", "jlc"] as const;
/** Where a footprint can come from. */
export const FOOTPRINT_SOURCES = ["generated", "kicad", "distributor", "easyeda", "jlc"] as const;
/** Where a simulation model can come from. */
export const MODEL_SOURCES = ["fitted", "agent", "vendor", "generic"] as const;

/** Where a footprint's 3D model can come from (D0427; the record kinds of core model-records.ts). */
export const MODEL3D_SOURCES = ["manufacturer", "kicad", "zhinu-generator", "easyeda", "niulang-from-datasheet"] as const;

export type PartAspect = "symbol" | "footprint" | "model" | "model3d";
export const ASPECT_SOURCES: Record<PartAspect, readonly string[]> = { symbol: SYMBOL_SOURCES, footprint: FOOTPRINT_SOURCES, model: MODEL_SOURCES, model3d: MODEL3D_SOURCES };

/** What each source is, in words (the preferences page and the workspace AGENTS.md say these). */
export const SOURCE_WORDS: Record<string, string> = {
  datasheet: "drawn from the datasheet's pin table (D0135)",
  generated: "generated from the datasheet's package drawing, IPC-7351B (D0242)",
  fitted: "fitted to the datasheet's characteristics and curves (D0136, add-on sim-models)",
  agent: "written by an agent from the datasheet (D0122)",
  kicad: "KiCad's library (symbol by part, footprint by package, D0176)",
  generic: "a generic part or model (D0213, D0153)",
  vendor: "the maker's own SPICE model",
  distributor: "a distributor's download (DigiKey, Mouser; their terms first)",
  easyeda: "EasyEDA / LCSC's library (its terms first)",
  jlc: "JLC's assembly footprint (EasyEDA's; its terms first)",
  manufacturer: "the maker's own STEP model (their terms first)",
  "zhinu-generator": "Zhinü's generator for standard packages (chip parts, SOIC / QFN / QFP, headers, electrolytics), no AI",
  "niulang-from-datasheet": "built in Niulang from the datasheet's drawing, as a library cell's own 3D (Niulang 0229)",
};

/** A source's words for one aspect (KiCad's 3D library is its own thing). */
export const sourceWords = (a: PartAspect, s: string): string => (a === "model3d" && s === "kicad" ? "KiCad's 3D model library, fetched on demand when KiCad isn't installed (CC-BY-SA 4.0 with its design exception, D0426)" : a === "model3d" && s === "easyeda" ? "EasyEDA / LCSC's STEP (its licence is unclear: a guess, last)" : SOURCE_WORDS[s] ?? s);

const aspect = (sources: readonly string[]) => z.object({
  /** Tried in order for a new cell; the first that works is used, and why the earlier ones didn't is recorded. */
  order: z.array(z.enum(sources as [string, ...string[]])).min(1),
  /** Compared with what was used, never used silently (D0238 §2). */
  crossCheck: z.array(z.enum(sources as [string, ...string[]])).default([]),
});

export const PartsPolicy = z.object({
  partsPolicySchemaVersion: z.literal(PARTS_POLICY_SCHEMA_VERSION),
  symbol: aspect(SYMBOL_SOURCES),
  footprint: aspect(FOOTPRINT_SOURCES),
  model: aspect(MODEL_SOURCES),
  /** Where a footprint's 3D model comes from (v2, D0427): the agent follows it, or says why it differs. */
  model3d: aspect(MODEL3D_SOURCES),
  /** Footprint density for generated footprints (IPC-7351B level A/B/C). */
  density: z.enum(["least", "nominal", "most"]).default("nominal"),
  /** Who changed it last, when, and why (D0016). */
  updatedBy: z.string().optional(),
  updatedAt: z.string().optional(),
  note: z.string().optional(),
});
export type PartsPolicy = z.infer<typeof PartsPolicy>;

/** D0238's order: datasheet symbol → generated footprint → fitted models; KiCad, distributors, EasyEDA and JLC as cross-checks. */
export const DEFAULT_PARTS_POLICY: PartsPolicy = {
  partsPolicySchemaVersion: PARTS_POLICY_SCHEMA_VERSION,
  symbol: { order: ["datasheet", "kicad", "generic"], crossCheck: ["kicad", "distributor", "easyeda"] },
  footprint: { order: ["generated", "kicad"], crossCheck: ["kicad", "jlc", "easyeda", "distributor"] },
  model: { order: ["fitted", "agent", "generic"], crossCheck: ["vendor"] },
  // Ben, 2026-12-01 (batch 22 H): manufacturer, KiCad, generator, EasyEDA (a guess: EasyEDA's licence is unclear).
  model3d: { order: ["manufacturer", "kicad", "zhinu-generator", "easyeda"], crossCheck: [] },
  density: "nominal",
};

/** A stored policy (any version) → the current one; unknown → an error saying what's wrong. */
export function parsePartsPolicy(raw: unknown): PartsPolicy {
  const r = raw as Record<string, unknown>;
  const v = Number(r?.["partsPolicySchemaVersion"] ?? NaN);
  if (v > PARTS_POLICY_SCHEMA_VERSION) throw new Error(`parts-policy.json is schema ${v}, newer than this Zhinü (${PARTS_POLICY_SCHEMA_VERSION})`);
  // v1 → v2: no 3D model line yet; the default one (D0427).
  if (v === 1) return PartsPolicy.parse({ ...r, partsPolicySchemaVersion: PARTS_POLICY_SCHEMA_VERSION, model3d: r?.["model3d"] ?? DEFAULT_PARTS_POLICY.model3d });
  return PartsPolicy.parse(r);
}

/** One aspect's change (the command's params). */
const aspectChange = (sources: readonly string[]) => z.object({
  order: z.array(z.enum(sources as [string, ...string[]])).min(1).optional(),
  crossCheck: z.array(z.enum(sources as [string, ...string[]])).optional(),
});
export const PartsPolicyChange = z.object({
  symbol: aspectChange(SYMBOL_SOURCES).optional(),
  footprint: aspectChange(FOOTPRINT_SOURCES).optional(),
  model: aspectChange(MODEL_SOURCES).optional(),
  model3d: aspectChange(MODEL3D_SOURCES).optional(),
  density: z.enum(["least", "nominal", "most"]).optional(),
  /** Back to D0238's default. */
  reset: z.boolean().optional(),
  note: z.string().optional(),
});
export type PartsPolicyChange = z.input<typeof PartsPolicyChange>;

export function changePartsPolicy(cur: PartsPolicy, change: PartsPolicyChange, by: string, at = new Date().toISOString()): PartsPolicy {
  const c = PartsPolicyChange.parse(change);
  const base = c.reset ? DEFAULT_PARTS_POLICY : cur;
  const merge = <A extends PartAspect>(k: A) => ({ ...base[k], ...(c[k] ?? {}) });
  return PartsPolicy.parse({ ...base, symbol: merge("symbol"), footprint: merge("footprint"), model: merge("model"), model3d: merge("model3d"), ...(c.density ? { density: c.density } : {}), updatedBy: by, updatedAt: at, ...(c.note ? { note: c.note } : {}) });
}

/** Whether a source can be used right now for this part, and if not, why. */
export type SourceAvailability = Partial<Record<string, { ok: boolean; why?: string }>>;

export interface AspectPlan {
  aspect: PartAspect;
  /** The source to use, or undefined when none in the order can. */
  source?: string;
  /** Earlier sources in the order and why they weren't used (recorded in the part's provenance). */
  skipped: { source: string; why: string }[];
  crossCheck: string[];
}

/** Walk one aspect's order: the first available source, with the reasons for the ones before it. */
export function planAspect(policy: PartsPolicy, a: PartAspect, avail: SourceAvailability): AspectPlan {
  const skipped: AspectPlan["skipped"] = [];
  for (const s of policy[a].order) {
    const v = avail[s];
    if (v?.ok) return { aspect: a, source: s, skipped, crossCheck: policy[a].crossCheck.filter((x) => x !== s) };
    skipped.push({ source: s, why: v?.why ?? notBuilt(s) });
  }
  return { aspect: a, skipped, crossCheck: policy[a].crossCheck };
}

/** Sources Zhinü can't fetch from (yet): their terms first (apps/zhinu/docs/research/part-sources-terms.md). */
const notBuilt = (s: string) => (["distributor", "easyeda", "jlc"].includes(s) ? `fetching from ${s} isn't built (its terms don't clearly allow fetching by a program, D0246); a person can bring its file for a cross-check` : `${s} isn't available here`);

/** The workspace AGENTS.md section that explains the policy (D0243), from the policy itself. */
export function partsPolicyAgentsNote(p: PartsPolicy): string {
  const list = (a: PartAspect) => p[a].order.map((s, i) => `${i + 1}. \`${s}\`: ${sourceWords(a, s)}`).join("\n");
  const cc = (a: PartAspect) => (p[a].crossCheck.length ? p[a].crossCheck.map((s) => `\`${s}\``).join(", ") : "none");
  return `## Parts: from the datasheet first (D0238)

This knowledge base's parts policy is in \`${PARTS_POLICY_FILE}\` (change it with \`zhinu parts policy set …\`, the Parts policy page in Preferences, or the \`set_parts_policy\` tool). When a part has no cell in the library stack yet, make its pieces in this order, falling back down the list only when a source can't be used, and record why in the part's provenance:

**Symbol**
${list("symbol")}

Cross-checks (compare, never use silently): ${cc("symbol")}.

**Footprint** (density: ${p.density})
${list("footprint")}

Cross-checks: ${cc("footprint")}.

**Model**
${list("model")}

Cross-checks: ${cc("model")}.

**3D model** (per footprint, records in \`common/models3d/\`, D0425–D0428)
${list("model3d")}

Pick the model per footprint (or per part) and record why (\`choose_model\`); when you differ from this order, say why. Every model carries its source, URL, fetch date and hash; code checks its box and pins against the footprint's pads and the datasheet's dimensions (\`check_model\`), and a model that fails is rejected with the reason written.

Every pin, pad dimension and model parameter keeps its datasheet (URL, revision, hash), page and box. Agent-made symbols, footprints and models stay unverified until a person checks them. A datasheet that is wrong gets a dispute (\`datasheet_edit\` op \`dispute\`) with its evidence, not a silent fix.
`;
}

/** Put (or replace) the policy section in a workspace AGENTS.md text. */
export function withPartsPolicyNote(agentsMd: string | undefined, p: PartsPolicy): string {
  const note = partsPolicyAgentsNote(p);
  const start = "<!-- zhinu:parts-policy -->", end = "<!-- /zhinu:parts-policy -->";
  const block = `${start}\n${note}${end}\n`;
  if (!agentsMd) return `# Workspace notes for agents\n\n${block}`;
  const i = agentsMd.indexOf(start), j = agentsMd.indexOf(end);
  if (i >= 0 && j > i) return `${agentsMd.slice(0, i)}${block}${agentsMd.slice(j + end.length).replace(/^\n/, "")}`;
  return `${agentsMd.replace(/\n*$/, "\n\n")}${block}`;
}
