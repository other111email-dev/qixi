/**
 * The few tools an AI on a person's own computer is shown (Qixi Q0360): the built-in chat's small set (Q0091), a search for the
 * rest and a way to call what it found. With over 400 definitions at once a small model picks the wrong one or says that something
 * can't be done (Ben with gpt-6-luna, 2026-12-30: "make simple cube with hole" ended without `make_box` being tried).
 *
 * Only what is listed is less. Every tool may still be called by its own name, and every call goes the same way as before, with the
 * same checks: `call_tool` becomes a plain tools/call here. Which tools there are comes from the server's own list, so add-ons
 * turned on or off are followed.
 */
import { ALWAYS, CALL_TOOL, definitionsText, FIND_TOOLS, searchTools, type ToolDef } from "@zhinu/agent";
import { resolveToolName } from "@zhinu/core";
import { z } from "zod";

/** What Qixi is and how work goes in it, short enough for a small model: its instructions, and once more with its first answer. */
export const FEW_INSTRUCTIONS = `Qixi is where a person designs electronics and mechanical parts. How it works:
- A knowledge base holds projects, a project holds cells. A cell is one thing being designed. Cells have NO type: any cell can have a schematic, a circuit board layout, a 3D view, programs and simulations. Never say that a cell is the wrong kind, and never ask the person to make a cell: make it yourself.
- You see a few tools. There are hundreds more: ${FIND_TOOLS} finds them by what you want to do, ${CALL_TOOL} runs what it found. Never say that something can't be done before you have looked with ${FIND_TOOLS}.
- A solid block or plate, with or without holes: make_box, one call (cell: puts it in a cell that is there). Other 3D shapes and changes to them: ${FIND_TOOLS} "sketch pad pocket hole fillet".
- A circuit: draw_circuit, then check_cell. A simulation: ${FIND_TOOLS} "simulate"; it needs a source in the circuit, such as Simulation_SPICE:VSIN or VDC (place_part). What there is: list_cells, then cell_summary.
- Do the whole job before you answer. If a tool refuses, read why, mend it or take another way; ask the person only for what nobody but they can know.
- What the person left open (a size, a name) you may choose: say what you chose. Never make up a measurement, a rating, a price or a part number.
- Give role for each part you draw: what it does there. When an answer lists what isn't written down yet, call document_cell.
- Say only what a tool's answer says was done. They see your work in Qixi in their browser.`;

const FIND = {
  name: FIND_TOOLS,
  description: "Finds more tools by what you want to do, and says how each is called. There are hundreds besides the ones you see: 3D parts and assemblies, drawings, circuit boards, simulation, buying parts, programs for Arduino and others, notes, files, settings. Use it before you say that something can't be done.",
  inputSchema: { type: "object", properties: { query: { type: "string", description: 'What you want to do, in plain English words: "round the edges of a part"' }, names: { type: "array", items: { type: "string" }, description: "Or tools by their exact names" } } },
};
const CALL = {
  name: CALL_TOOL,
  description: `Runs a tool that ${FIND_TOOLS} found.`,
  inputSchema: { type: "object", properties: { name: { type: "string", description: "The tool's name" }, arguments: { type: "object", description: "Its arguments, as its own schema says", additionalProperties: true } }, required: ["name"] },
};
/** Definitions one search answers with: more is a wall of text again. */
const FOUND = 4, BY_NAME = 8;

interface Listed { name: string; description?: string; inputSchema: Record<string, unknown> }
interface Msg { jsonrpc?: string; id?: string | number; method?: string; params?: unknown; result?: unknown; error?: unknown }
interface Transport { onmessage?: ((m: never, extra?: never) => void) | undefined; send(m: never, options?: never): Promise<void> }

const asDef = (t: Listed): ToolDef => ({ name: t.name, description: t.description ?? "", input: z.object({}), schema: t.inputSchema, run: async () => "" }) as unknown as ToolDef;

/** What `find_tools` answers. */
export function findAnswer(args: unknown, tools: readonly ToolDef[]): { text: string; isError?: true } {
  const a = (args && typeof args === "object" ? args : {}) as { query?: unknown; names?: unknown };
  const query = typeof a.query === "string" ? a.query.slice(0, 500) : "", names = (Array.isArray(a.names) ? a.names : typeof a.names === "string" ? [a.names] : []).filter((n): n is string => typeof n === "string").slice(0, BY_NAME);
  if (!query.trim() && !names.length) return { text: 'Say what you want to do: {"query": "round the edges of a part"}', isError: true };
  const found = new Map<string, ToolDef>(), missing: string[] = [];
  for (const n of names) {
    const name = resolveToolName(n.trim()).name, t = tools.find((x) => x.name === name);
    if (t) found.set(t.name, t);
    else missing.push(n);
  }
  // A name that isn't there is still words.
  for (const t of searchTools([query, ...missing.map((m) => m.replace(/_/g, " "))].join(" "), tools, FOUND)) found.set(t.name, t);
  if (!found.size) return { text: "Nothing fits these words. Try others, in English, or shorter; list_features shows what is turned off.", isError: true };
  const wires = [...found.values()].map((t) => ({ name: t.name, description: t.description, schema: t.schema ?? {} }));
  return { text: `${missing.length ? `There is no tool named ${missing.join(", ")}. ` : ""}Call one with ${CALL_TOOL}, such as {"name": "${wires[0]!.name}", "arguments": {…}}.\n\n${definitionsText(wires)}` };
}

/** Shows the few on this transport. Set last, when a server is connected to it and the other wrappers are on. */
export function fewTools(transport: Transport): void {
  const handle = transport.onmessage!, send = transport.send.bind(transport);
  const lists = new Map<string | number, (tools: Listed[] | undefined) => void>();
  /** The tool a call went to, for a word on its arguments when they don't fit. */
  const called = new Map<string | number, string>();
  let n = 0;
  /** Kept until the tools change: making the list and its index anew takes the one thread a fifth of a second. */
  let kept: ToolDef[] | undefined;
  const all = () => kept ? Promise.resolve(kept) : new Promise<ToolDef[]>((done) => {
    const id = `few-${++n}`;
    lists.set(id, (l) => done(l ? (kept = l.map(asDef)) : []));
    handle({ jsonrpc: "2.0", id, method: "tools/list", params: {} } as never);
  });
  transport.send = ((message: never, options?: never) => {
    const m = message as Msg, own = m.id !== undefined && !m.method ? lists.get(m.id) : undefined;
    if (own) {
      lists.delete(m.id!);
      own((m.result as { tools?: Listed[] } | undefined)?.tools);
      return Promise.resolve();
    }
    if (m.method === "notifications/tools/list_changed") kept = undefined;
    const listed = !m.method && (m.result as { tools?: Listed[] } | undefined)?.tools;
    if (Array.isArray(listed)) {
      const few = ALWAYS.flatMap((name) => listed.find((t) => t.name === name) ?? []);
      return send({ ...m, result: { ...(m.result as object), tools: [...few, FIND, CALL] } } as never, options);
    }
    const to = m.id !== undefined && !m.method ? called.get(m.id) : undefined;
    if (to !== undefined) called.delete(m.id!);
    const r = m.result as { content?: { type: string; text?: string }[]; isError?: boolean } | undefined;
    if (to !== undefined && r?.isError && r.content?.some((c) => /Input validation error|\bTool \S+ not found/.test(c.text ?? ""))) {
      return all().then((tools) => {
        const t = tools.find((x) => x.name === resolveToolName(to).name), more = t ? findAnswer({ names: [t.name] }, [t]) : findAnswer({ names: [to] }, tools);
        return send({ ...m, result: { ...r, content: [...r.content!, { type: "text", text: more.text }] } } as never, options);
      });
    }
    return send(message, options);
  }) as Transport["send"];
  transport.onmessage = (msg: never, extra?: never) => {
    const m = msg as Msg, p = m.params as { name?: unknown; arguments?: unknown } | undefined;
    if (m.method !== "tools/call" || m.id === undefined || typeof p?.name !== "string") return handle(msg, extra);
    if (p.name === FIND_TOOLS) {
      return void all().then((tools) => {
        const a = findAnswer(p.arguments, tools);
        return send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: a.text }], ...(a.isError ? { isError: true } : {}) } } as never, { relatedRequestId: m.id } as never);
      }).catch(() => undefined);
    }
    let name = p.name, args = p.arguments;
    if (name === CALL_TOOL) {
      const { name: inner, arguments: given, ...beside } = (args ?? {}) as Record<string, unknown>;
      name = typeof inner === "string" ? inner.trim() : "";
      args = given ?? beside; // some models write the arguments beside the name
      if (typeof args === "string") try { args = JSON.parse(args || "{}"); } catch { /* the tool's own check says what is wrong */ }
      if (!name || name === CALL_TOOL || name === FIND_TOOLS) return void send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: `${CALL_TOOL} needs the name of a tool that ${FIND_TOOLS} found, and its arguments: {"name": "make_box", "arguments": {…}}` }], isError: true } } as never, { relatedRequestId: m.id } as never).catch(() => undefined);
    }
    called.set(m.id, name);
    handle({ ...m, params: { ...p, name, arguments: args ?? {} } } as never, extra);
  };
}
