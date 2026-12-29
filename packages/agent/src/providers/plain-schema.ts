import { CALL_TOOL, ChatTools, type WireTool } from "../tool-search.ts";
import { TOOLS } from "../tools.ts";

/**
 * A tool's arguments in the few words of JSON Schema that Google's page on function calling shows (Qixi Q0210;
 * https://aistudio.google.com/docs/function-calling, read 2026-12-29: type, properties, required, description, enum,
 * items; the page doesn't say what happens to others, and one refused word would refuse every message). `anyOf` and the bounds stay:
 * without them a tool couldn't be described (FITTED: not on that page). What is left out is said in the description
 * or checked by the tool itself, whose answer says what was wrong.
 */
type Schema = Record<string, unknown>;
const KEPT = new Set(["type", "required", "description", "minimum", "maximum", "minItems", "maxItems"]);

export function plainSchema(s: Schema): Schema {
  const out: Schema = {}, notes: string[] = [];
  for (const [k, v] of Object.entries(s)) if (KEPT.has(k)) out[k] = v;
  if (s["properties"]) out["properties"] = Object.fromEntries(Object.entries(s["properties"] as Record<string, Schema>).map(([name, x]) => [name, plainSchema(x)]));
  if (s["items"] && !Array.isArray(s["items"])) out["items"] = plainSchema(s["items"] as Schema);
  // Only words can be listed as an enum; numbers are said.
  const values = "const" in s ? [s["const"]] : (s["enum"] as unknown[] | undefined);
  if (values?.every((v) => typeof v === "string")) (out["type"] = "string"), (out["enum"] = values);
  else if (values) notes.push(`One of: ${values.map((v) => JSON.stringify(v)).join(", ")}.`);
  const either = (s["anyOf"] ?? s["oneOf"]) as Schema[] | undefined;
  if (either) {
    const all = either.map((x) => ("const" in x ? x["const"] : undefined)), type = either[0]?.["type"];
    if (all.every((v) => v !== undefined) && either.every((x) => x["type"] === type)) {
      out["type"] = type;
      if (type === "string") out["enum"] = all;
      else notes.push(`One of: ${all.map((v) => JSON.stringify(v)).join(", ")}.`);
    } else {
      // Beside a type of its own Google ignores the choices (https://aistudio.google.com/docs/structured-output, read in part).
      delete out["type"];
      out["anyOf"] = either.map(plainSchema);
    }
  }
  if (s["default"] !== undefined) notes.push(`Without it: ${JSON.stringify(s["default"])}.`);
  if (notes.length) out["description"] = [s["description"], ...notes].filter(Boolean).join(" ");
  return out;
}

/**
 * A tool as Google's service is told of it. No page says what it does with an object that names nothing in it: people report a
 * refusal ("should be non-empty for OBJECT type") or `{}` in place of what was meant (FITTED). So a tool without arguments
 * has no `parameters` (they are optional: https://aistudio.google.com/api-reference/caching, FunctionDeclaration), and
 * `call_tool`, which carries every tool that isn't always there, takes the other's arguments as JSON in words, which
 * `ChatTools.meant` reads.
 */
export function googleTool(t: WireTool): { type: "function"; function: { name: string; description: string; parameters?: Schema } } {
  const s = plainSchema(t.schema), given = (s["properties"] ?? {}) as Record<string, Schema>;
  if (t.name === CALL_TOOL) s["properties"] = { ...given, arguments: { type: "string", description: 'Its arguments as JSON, as its own schema says, such as {"id": "R1"}; {} for none' } };
  return { type: "function", function: { name: t.name, description: t.description, ...(Object.keys(given).length ? { parameters: s } : {}) } };
}

/** What every message of a chat with Google carries, for trying a key with it. */
export function toolsForGoogle(): unknown[] {
  const t = new ChatTools({ byCall: true });
  t.begin(TOOLS);
  return t.small.map(googleTool);
}
