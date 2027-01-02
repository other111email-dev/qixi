/**
 * Which tools a chat's model is given (Qixi Q0091). With every add-on on there are over 400, and their definitions
 * went out with every request: `say "hi"` cost $0.46. Now a request carries a small set that never changes during a
 * conversation (`ALWAYS`), one more tool, `find_tools`, whose description names all the others, and what the model
 * loaded with it.
 *
 * The same for every provider: which tools are always there, the search, and what may be called when. Only how a
 * loaded definition reaches the model differs, so that loading one never changes what was sent before it (a service's
 * or a local server's prompt cache starts over at the first difference, and the tools come first):
 * - Anthropic: `find_tools` answers with `tool_reference` blocks and the definition joins the end of `tools` with
 *   `defer_loading` (platform.claude.com, "Tool search tool", Custom tool search implementation; "Change tools or
 *   instructions", Tools with defer_loading: one nothing referred to yet may be added). `providers/anthropic.ts`.
 * - Any other: the definitions are the words `find_tools` answers with, and `call_tool` runs them. `providers/openai.ts`.
 *
 * A tool that isn't loaded isn't run, even if its name is right: its description says when to ask the person first.
 * One that is goes through `TurnContext.runTool` like any other: add-ons that are off, unknown arguments, permissions.
 */
import { resolveToolName } from "@zhinu/core";
import { z } from "zod";
import type { TurnContext } from "./providers/types.ts";
import { runTool, type ToolContext, type ToolDef, toolJsonSchema, TOOLS } from "./tools.ts";

export const FIND_TOOLS = "find_tools";
export const CALL_TOOL = "call_tool";

/**
 * Always loaded. How they were chosen is in Q0091: what the first steps of ordinary requests call, whatever cell is
 * open and whichever app the person is in, and what the chat itself asks for by name (the answer check's make_steps).
 * Core tools only, so the set is the same for everybody and add-ons turned on or off don't change it.
 */
export const ALWAYS: readonly string[] = [
  // Which cell, what is in it, what the person points at.
  "list_cells", "open_cell", "cell_summary", "get_part", "get_net", "get_selection",
  // Showing something.
  "highlight", "make_steps", "show_probe",
  // Drawing a circuit, whole or part by part, and checking it.
  "draw_circuit", "document_cell", "create_cell", "search_parts", "place_part", "connect", "add_label", "add_power", "set_field", "move_part", "check_cell",
  // A plain part in 3D (Q0210): one call, not a search first.
  "make_box",
];

/** Up to this many more than ALWAYS, all are simply loaded: a search would cost more than it saves. */
const FEW = 10;
/** Definitions one call loads: by name, and found by words. Choices; five is also the default of Anthropic's own search. */
const BY_NAME = 15;
const BY_WORDS = 5;
/** Steps of one message that only loaded tools and don't count towards its limit. */
export const FREE_STEPS = 4;

/** A tool as a model API is told of it. */
export interface WireTool {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}
const wire = (t: ToolDef): WireTool => ({ name: t.name, description: t.description, schema: toolJsonSchema(t) });

// ---- the search ----------------------------------------------------------------------------------------------------

/**
 * Why a call to a tool that isn't offered wasn't run. Models work from names: a made-up one, an old one or one with
 * another program's prefix isn't an add-on's. `before`: what was there earlier in the conversation.
 */
export function notOffered(asked: string, offered: readonly { name: string }[] = [], before: ReadonlySet<string> = new Set()): string {
  const name = meantName(asked);
  if (name !== asked && (offered.some((t) => t.name === name) || TOOLS.some((t) => t.name === name))) return `there is no tool named ${asked}; it is called ${name}.`;
  if (before.has(name) || TOOLS.some((t) => t.name === name)) return `${name} belongs to an add-on that is off (see list_features). If it was turned on just now, its tools come with the person's next message.`;
  return `There is no tool named ${name}.`;
}
/** Today's name for an old one, or for one written with the MCP bridge's prefix. */
const meantName = (asked: string) => resolveToolName(asked.trim().replace(/^mcp__zhinu__/, "")).name;

/** People's words (and other tools') for what the tools call otherwise, beside the words of the system prompt (D0452). */
const SAME: Record<string, string[]> = {
  component: ["part"], device: ["part"], module: ["part"], resistor: ["part"], capacitor: ["part"],
  design: ["cell"], item: ["cell"], schematic: ["cell"], pcb: ["layout", "board"], board: ["layout"],
  wire: ["connect", "wire"], join: ["connect"], port: ["pin"], terminal: ["pin"],
  dark: ["theme"], colour: ["color"], color: ["colour"], shortcut: ["hotkey"], key: ["hotkey"], setting: ["preference"], option: ["preference"], grid: ["preference"], language: ["preference"], chinese: ["preference", "language"], 中文: ["preference", "language"], 简体中文: ["preference", "language"],
  sim: ["simulate"], simulation: ["simulate"], spice: ["simulate"], waveform: ["plot", "simulate"], graph: ["plot"], chart: ["plot"],
  bill: ["bom"], gerber: ["fab"], manufacture: ["fab"], buy: ["distributor"], buying: ["distributor"], price: ["distributor"], stock: ["distributor"],
  cheap: ["distributor"], cheaper: ["distributor"], cheapest: ["distributor"], cost: ["distributor"], supplier: ["distributor"], digikey: ["distributor"], mouser: ["distributor"],
  draw: ["sketch"], circle: ["sketch", "ink"], circled: ["ink"], drew: ["ink"], doodle: ["sketch"], point: ["sketch"], big: ["whiteboard"], bigger: ["whiteboard"], enlarge: ["whiteboard"],
  erase: ["delete"], remove: ["delete", "remove"], undo: ["undo"], revert: ["undo"],
  cad: ["niulang"], mechanical: ["niulang"], solid: ["niulang"], extrude: ["pad", "feature"], hole: ["feature"], chamfer: ["feature"], fillet: ["feature"],
  stl: ["niulang", "export"], photo: ["image", "photo"], picture: ["image"], oscilloscope: ["scope"], multimeter: ["lab"], strong: ["strength"], stress: ["strength"], heavy: ["mass"], weigh: ["mass"], weight: ["mass"], reason: ["why"],
};
const STOP = new Set("a an the of to in on for and or with my me i it its is are be this that these those from by at as can you please do does how what which want need some all any has have there here list into onto not no so then than when if use used using tool tools".split(" "));

/** A word without its ending, enough that "wiring", "wires" and "wire" meet. */
function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 5 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return w.length > 4 && w.endsWith("e") ? w.slice(0, -1) : w;
}
const words = (s: string): string[] => (s.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w)).map(stem);

/** The names and descriptions of a schema's arguments, at any depth. */
function argText(s: unknown, out: string[] = []): string[] {
  if (Array.isArray(s)) for (const x of s) argText(x, out);
  else if (s && typeof s === "object") {
    for (const [k, v] of Object.entries(s)) {
      if (k === "description" && typeof v === "string") out.push(v);
      else if (k === "properties" && v && typeof v === "object") out.push(...Object.keys(v));
      argText(v, out);
    }
  }
  return out;
}

interface Indexed {
  /** word → how much of it: a name's word counts most, then the description's, then the arguments'. */
  tf: Map<string, number>;
  size: number;
  /** The name's words. */
  name: string[];
}
const indexed = new WeakMap<ToolDef, Indexed>();
function indexOf(t: ToolDef): Indexed {
  const had = indexed.get(t);
  if (had) return had;
  const tf = new Map<string, number>();
  const add = (s: string, w: number) => {
    for (const x of words(s)) tf.set(x, (tf.get(x) ?? 0) + w);
  };
  add(t.name, 6);
  if (t.module) add(t.module, 1);
  // What a tool is for comes first in its description.
  const [first = ""] = t.description.split(/(?<=[.:])\s/, 1);
  add(first, 2);
  add(t.description.slice(first.length), 1);
  add(argText(toolJsonSchema(t)).join(" "), 0.5);
  const x = { tf, size: [...tf.values()].reduce((a, b) => a + b, 0), name: [...new Set(words(t.name))] };
  indexed.set(t, x);
  return x;
}

/**
 * The tools whose names, descriptions and arguments fit these words best, best first. Plain code, no model: BM25, plus
 * how much of a tool's name was asked for, so that a long description doesn't hide a tool called what one says.
 */
export function searchTools(query: string, tools: readonly ToolDef[], limit = BY_WORDS): ToolDef[] {
  const docs = tools.map((t) => ({ t, x: indexOf(t) }));
  const mean = docs.reduce((a, d) => a + d.x.size, 0) / (docs.length || 1);
  const having = (w: string) => docs.filter((d) => d.x.tf.has(w)).length;
  // Each word as said, and as the tools say it: at half its weight, or in full when no tool has the word itself.
  const want = new Map<string, number>();
  for (const raw of query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (STOP.has(raw)) continue;
    const said = stem(raw), known = having(said) > 0;
    want.set(said, 1);
    for (const same of (SAME[raw] ?? SAME[raw.replace(/s$/, "")] ?? []).map(stem)) want.set(same, Math.max(want.get(same) ?? 0, known ? 0.5 : 1));
  }
  const terms = [...want].map(([w, weight]) => {
    const n = having(w);
    return { w, worth: weight * Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) };
  });
  const score = (x: Indexed) => {
    let sum = 0, named = 0;
    for (const { w, worth } of terms) {
      const f = x.tf.get(w) ?? 0;
      sum += (worth * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * x.size) / mean));
      if (x.name.includes(w)) named += worth;
    }
    return sum + named / (x.name.length || 1);
  };
  return docs
    .map(({ t, x }) => ({ t, score: score(x) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.t.name.localeCompare(b.t.name))
    .slice(0, limit)
    .map((r) => r.t);
}

// ---- one conversation's tools --------------------------------------------------------------------------------------

/** The other tools by name, those of an add-on together, so that a model can load what it needs without a search. */
function listed(tools: readonly ToolDef[]): string {
  const by = new Map<string, string[]>();
  for (const t of tools) by.set(t.module ?? "", [...(by.get(t.module ?? "") ?? []), t.name]);
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([m, names]) => `${m ? `Add-on ${m}` : "Core"}: ${names.sort().join(", ")}`).join("\n");
}

const FindArgs = {
  names: z.array(z.string()).max(BY_NAME).optional().describe("Exact names from the list; several at once"),
  query: z.string().max(500).optional().describe('What you want to do, in plain words ("export gerbers"), when no name fits'),
};

export type ToolAnswer = Awaited<ReturnType<TurnContext["runTool"]>> & {
  /** `find_tools`: what this call loaded; the model has to be told their definitions. */
  loaded?: WireTool[];
};

/** The tools of one conversation, kept by its provider beside the history and forgotten with it. */
export class ChatTools {
  /** Sent with every request, the same each time. */
  private fixed: WireTool[] | undefined;
  /** Loaded, in order; a definition stays as it was sent. */
  private readonly more = new Map<string, WireTool>();
  /** Loaded in the step that is running: the model hasn't read them yet, so they can't be called before the next. */
  private fresh: WireTool[] = [];
  /** The names the model knows of: those in the list, then those told of since. */
  private known: ReadonlySet<string> = new Set();
  /** Every name there has been in this conversation: one that is gone belongs to an add-on turned off. */
  private readonly ever = new Set<string>();
  /** Where a tool's description may not be long: the list of names, for the instructions. */
  private list = "";
  /** `call_tool` runs what was loaded (a service without tool references). */
  private readonly byCall: boolean;

  constructor(o: { byCall: boolean }) {
    this.byCall = o.byCall;
  }

  reset() {
    this.fixed = undefined;
    this.more.clear();
    this.fresh = [];
    this.known = new Set();
    this.ever.clear();
    this.list = "";
  }

  /** For putting it back when a message is taken out of the conversation again (before anything was loaded in it). */
  mark(): () => void {
    const { fixed, known, list } = this;
    return () => Object.assign(this, { fixed, known, list });
  }

  /**
   * Before each message. The first one of a conversation says which tools are always there and what else there is; the
   * list stays as it was sent, so for a later one this gives the words that name what an add-on turned on since brings.
   */
  begin(tools: readonly ToolDef[]): string {
    this.settle(); // a step that was stopped
    const added = tools.filter((t) => !this.known.has(t.name));
    this.known = new Set(tools.map((t) => t.name));
    for (const n of this.known) this.ever.add(n);
    if (this.fixed) return added.length && this.searches ? `Tools that are there now too, to load with ${FIND_TOOLS} like those in its list:\n${listed(added)}` : "";
    const always = new Set(ALWAYS), rest = tools.filter((t) => !always.has(t.name));
    if (rest.length <= FEW) {
      this.fixed = tools.map(wire);
      return "";
    }
    // OpenAI's own service is reported to refuse a tool's description over 1,024 characters: the list goes elsewhere there.
    if (this.byCall) this.list = `Your other tools, to load with ${FIND_TOOLS}:\n${listed(rest)}`;
    const find: WireTool = {
      name: FIND_TOOLS,
      description:
        `Loads more of your tools. You have many; only the ones defined here are loaded, the others are named ${this.byCall ? "in your instructions" : "below"}. Before a step that needs one, load it: \`names\` for all the ones the job will need, in one call, or \`query\` when no name fits. ${this.byCall ? `The answer gives their descriptions and arguments; run them with ${CALL_TOOL}.` : "Then call them as usual."} They stay loaded for this conversation. ` +
        `Never say that something can't be done before looking here. Answer directly when no tool is needed.${this.byCall ? "" : `\n${listed(rest)}`}`,
      schema: z.toJSONSchema(z.object(FindArgs), { io: "input" }) as Record<string, unknown>,
    };
    const call: WireTool = {
      name: CALL_TOOL,
      description: `Runs a tool that ${FIND_TOOLS} loaded.`,
      schema: { type: "object", properties: { name: { type: "string", description: "The tool's name" }, arguments: { type: "object", description: "Its arguments, as its own schema says" } }, required: ["name", "arguments"] },
    };
    this.fixed = [...tools.filter((t) => always.has(t.name)).map(wire), find, ...(this.byCall ? [call] : [])];
    return "";
  }

  private get searches(): boolean {
    return !!this.fixed?.some((t) => t.name === FIND_TOOLS);
  }

  /** The names of the tools that can be loaded, for the instructions; "" where they are in `find_tools`' description. */
  get inWords(): string {
    return this.list;
  }

  /** What every request of this conversation carries. */
  get small(): readonly WireTool[] {
    return this.fixed ?? [];
  }

  /** What was loaded, in order (for a service that wants their definitions with each request). */
  get loaded(): readonly WireTool[] {
    return [...this.more.values()];
  }

  /** The step's results are in the history: what it loaded can be called now. */
  settle() {
    for (const t of this.fresh) this.more.set(t.name, t);
    this.fresh = [];
  }

  /** The tool a call means, and its arguments: `call_tool`'s inner ones. */
  meant(name: string, args: unknown): { name: string; args: unknown } {
    if (!this.byCall || name !== CALL_TOOL || !args || typeof args !== "object") return { name, args };
    const { name: inner, arguments: given, ...beside } = args as Record<string, unknown>;
    if (typeof inner !== "string") return { name, args };
    let a = given ?? beside; // some models write the arguments beside the name
    if (typeof a === "string") {
      try {
        a = JSON.parse(a || "{}");
      } catch {
        // Left as it is: the tool's own check says what is wrong with it.
      }
    }
    return { name: inner, args: a };
  }

  /** Runs one call: `find_tools` here, a loaded tool through the turn's own checks, one that isn't loaded not at all. */
  async run(name: string, args: unknown, ctx: TurnContext): Promise<ToolAnswer> {
    if (this.searches) {
      if (name === FIND_TOOLS) return this.find(args, ctx);
      if (name === CALL_TOOL && this.byCall) return { text: `Error: ${CALL_TOOL} needs a tool's name and its arguments`, isError: true };
      const has = this.small.some((x) => x.name === name) || this.more.has(name), t = ctx.tools.some((x) => x.name === name);
      if (!t) return { text: `Error: ${notOffered(name, ctx.tools, this.ever)} It wasn't run. ${FIND_TOOLS} finds the ones there are.`, isError: true };
      if (!has) return { text: `Error: ${name} isn't loaded, so it wasn't run. Load it with ${FIND_TOOLS} (names: ["${name}"]), read its description, then call it.`, isError: true };
    }
    return ctx.runTool(name, args);
  }

  private async find(args: unknown, ctx: TurnContext): Promise<ToolAnswer> {
    let loaded: WireTool[] = [];
    // As a tool of its own, so its arguments are checked as any tool's.
    const def: ToolDef = {
      name: FIND_TOOLS, description: "", input: z.object(FindArgs) as unknown as z.ZodObject<z.ZodRawShape>,
      run: (async ({ names = [], query = "" }: { names?: string[]; query?: string }) => {
        if (!names.length && !query.trim()) throw new Error("say which: `names` from the list, or a `query` in plain words");
        const found = new Map<string, ToolDef>(), notes: string[] = [];
        for (const asked of names) {
          const name = meantName(asked);
          const t = ctx.tools.find((x) => x.name === name);
          if (t) found.set(name, t);
          else notes.push(notOffered(name, ctx.tools, this.ever));
        }
        const hits = query.trim() ? searchTools(query, ctx.tools) : [];
        for (const t of hits) found.set(t.name, t);
        if (query.trim() && !hits.length) notes.push("Nothing fits these words: try others, or a name from the list. An add-on that is off may do it (see list_features).");
        const has = (n: string) => this.more.has(n) || this.fresh.some((t) => t.name === n) || this.small.some((t) => t.name === n);
        const had = [...found.keys()].filter(has);
        loaded = [...found.values()].filter((t) => !has(t.name)).map(wire);
        this.fresh.push(...loaded);
        if (had.length) notes.push(`Already loaded: ${had.join(", ")}.`);
        return [loaded.length ? `Loaded: ${loaded.map((t) => t.name).join(", ")}.` : "", ...notes].filter(Boolean).join(" ");
      }) as ToolDef["run"],
    };
    const r = await runTool(FIND_TOOLS, args, undefined as unknown as ToolContext, [def]);
    return { ...r, ...(loaded.length ? { loaded } : {}) };
  }
}

/** Loaded definitions in words, for a service that takes no tool references. */
export const definitionsText = (tools: readonly WireTool[]): string => tools.map((t) => `## ${t.name}\n${t.description}\nArguments (JSON Schema): ${JSON.stringify(t.schema)}`).join("\n\n");
