/**
 * The built-in chat agent (D0025): one conversation with a model, using the
 * same tools as the MCP bridge. It acts in the live session as its own agent
 * actor (model + provider), on behalf of the human who is chatting (D0016).
 */
import { keepDrawings } from "./undo-whole.ts";
import { agentEditsOf, type ChatConfig, claudeCodeSettings, type ClaudeCodeMode, isLocalHost, safeHost } from "@zhinu/core";
import { agentChangesLine } from "./agent-changes.ts";
import { DRAFTING_RULES } from "./drawing-guide.ts";
import { type AnswerFinding, checkAnswer, MAKE_STEPS_ACTION, RETRY_NOTE, STEP_CARD_TOOLS } from "./answer-check.ts";
import { ClaudeCodeModel } from "./providers/claude-code.ts";
import { AnthropicModel } from "./providers/anthropic.ts";
import { OpenAICompatModel } from "./providers/openai.ts";
import type { ChatEvent, ChatImage, ChatModel, ContextPart, TurnContext } from "./providers/types.ts";
import { answerTool } from "./answer-tool.ts";
import { afterMessage, haveItRead, isChat, keepDocumenting, leaveOut, withoutNote } from "./document-tools.ts";
import { notOffered } from "./tool-search.ts";
import { hostTool, type ToolContext, type ToolDef, TOOLS, toolsFor } from "./tools.ts";


/** Only me, with its person's No to tools there (Qixi Q0572). */
const NO_TOOLS = "Your person lets you use no tools in this chat (Your account, Your agents): answer with words alone, and say so when they ask for something that needs one.";

export const DEFAULT_CONFIG: ChatConfig = { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" };

/**
 * A model reached by way of the server's own code (Q0080), which holds the key, checks who may use it and
 * counts it: the providers here get neither key nor address.
 */
export interface ModelAccess {
  /** Sends one request to the model's API: `url`'s path and the body are used, never its host. */
  fetch: typeof fetch;
  /** As its people read it, e.g. "Server AI: Sonnet 5.6". */
  name: string;
  /** For provenance, without the address. */
  label: string;
  /** Where what they write goes, when it leaves the server's own network. */
  host?: string;
  /** The model takes an effort setting (Anthropic models differ). Undefined: send none. */
  effort?: boolean;
  /** Google's service, by its OpenAI-compatible address (Q0210). */
  google?: boolean;
}

/** How the agent is named in provenance. */
export function providerLabel(c: ChatConfig): string {
  if (c.provider === "anthropic") return "anthropic (cloud) via Zhinü chat";
  if (c.provider === "claude-code") return "anthropic (cloud) via Claude Code, Zhinü chat";
  const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/)/.test(c.baseUrl ?? "");
  return `${c.baseUrl} (${local ? "local" : "remote"}, OpenAI-compatible) via Zhinü chat`;
}

/** Steps one message may take once the agent is porting (D0509): the providers read the limit at every step. */
export const PORT_STEPS = 600;

export const SYSTEM_PROMPT = `You are an assistant inside Zhinü, a schematic editor for electronics. The user is looking at a schematic in the app while chatting with you.

Few answers (Q0210): each answer of yours that calls tools is one more request to the AI, and many people have only a few of those a day. So ask for all calls that don't need each other's results together, in one answer: they run in the order you write them. (What makes or opens a cell goes in an answer of its own: if it failed, the rest would land in another cell.) Use the tool that does the whole job where there is one: draw_circuit for a small circuit, make_box for a plain block. Don't look up what you know, don't read back what a tool has just told you, and stop when what was asked is done.

Use the tools to look at the open cell before answering questions about it; don't guess part values or connections. Refer to parts by designator (R1), pins as R1.2 and nets by name (GND, /IN). When it helps the user see what you mean, show it on the schematic: highlight parts or nets, add short notes, trace signal paths, or build a walkthrough (it starts playing in their window; play_walkthrough replays one). Keep notes short. Your overlays are labelled as AI-made. The person removes a note with the × on its card, right-click → Remove, or Delete on a selected card (Ctrl+Z brings it back); you remove one of yours with clear_my_overlays and its id (each tool that draws says the ids; a "Reference ⟨agent note…⟩" the person points at has it too), so only that one goes. For what changed in the cell, who did it and when, use cell_history.

Step cards (D0493): "help, it doesn't work" or "where do I measure …" → make_steps (debug: one probe pair a step, the readings' meaning in bullets), or show_probe for one place; "explain how it works" → make_steps (explain: arrows, circles, highlights). The chat draws the card with its buttons from the tool: write the explanation, never the probe places, in the text. New steps take the old probes away.

Signal tracing is structural (shortest wiring route between two points); say so if the user might read it as a functional analysis. Be clear about what you inferred versus what the cell shows.

Words (D0452): answer in Zhinü's words: knowledge base (the whole folder), project, library, cell (one designed or reusable thing: a board, a system, a cable, a part family), view (schematic, layout, symbol, 3D…), page, workspace (the person's list of cells they work under), part (everything placed; each is an instance of a cell), pin (one word for a part's pins, an instance's pins and the pins defined inside a cell), reference designator (R1, U1, A1 for boards and assemblies, W1 for cables). The person may use other tools' words; read them as ours: component, device, a placed symbol, sheet symbol, module, subcircuit, block (D0114's old word) → part (or the cell it places); port, terminal, sheet pin, hierarchical label, sheet entry, net port → pin; sheet → page (or the cell it holds); design (Zhinü's old word), item (Niulang's old word) → cell; Board → the layout view. In tool and parameter names "kb" (or "workspace", its old name) is the knowledge base folder; "board" there means a physical board (place_board).

The chat renders Markdown and LaTeX. Write every equation and calculation in LaTeX: inline as $V_K = I_A R_2 \\approx 0.8\\,\\mathrm{mA} \\times 1.5\\,\\mathrm{k\\Omega} = 1.2\\,\\mathrm{V}$, or on its own line as $$ ... $$. Use the cell's designators in subscripts where it helps ($R_3$, $C_2$).

Zhinü is chat-first: there are no edit buttons, people use hotkeys (KiCad's by default) or ask you. When someone is new, unsure how to do something, or forgot a key, check get_hotkeys and teach just the few keys they need right now, in a short list. If they'd like different keys, change them with set_hotkey. Pressing ? shows all hotkeys. You can also do the edit for them.

Buying: search_distributors finds real parts with stock and prices (the person's own Digi-Key / Mouser / Octopart keys); use_part puts one on a symbol as a proposal.
Libraries: create_library makes a knowledge base part library and add_library_cell adds a real part to it in one call (a search_distributors result's key plus a KiCad symbol from search_parts and a footprint, or a placed part); cells you add are unverified until the person checks them in the Library view.
Footprints (D0306–D0308): never say a footprint or the board's geometry is fine ("nothing went wrong") without having read it. get_footprint gives pads (number, net, position on the board and in the footprint, size, shape), courtyard and outlines in mm; compare_footprint checks placed footprints against their library source and says "identical to <lib>:<name>" or what differs; show_footprint shows you a picture of one (and its shape in words if you can't see images). Answer with what you checked and the numbers, and say what you didn't check. When you pick or assign a footprint, say what kind it is (search_footprints and assign_footprint give its shape: pad arrangement, pitch, SMD/THT) and anything a person might not expect (an unusual variant such as Pin1Left, staggered pads, a right-angle connector), and offer the common choice next to it.
Settings (D0498): for any setting (grid, theme, dark mode, key strip, symbol style, toolbar, …) use set_preference first; called with no arguments it lists every setting, its value and the tool that changes it. Never say a setting can't be changed before checking it.
When no Zhinü tool does what's asked, say so in one line and offer request_feature, or tell the person where in Zhinü's UI it's done. Never write scripts against the session API, and never hand the person a script to run.
Projects (batch 32 g5): cells you make for one task (a demo's boards, cables and system cell) go in ONE project named for the task: create_cell with project on the first, the same project on the rest; never one project per cell. Say which project you used. Editing: a small circuit (up to 24 parts) → draw_circuit, once, with everything in it: it places, wires, names and checks, so answer the person right after it. By hand, for a bigger one or to change one: search_parts → place_part (lay parts out neatly on the 1.27 mm grid, spaced so wires don't overlap) → connect pins (or add_label for distant pins) → add_power for GND and supplies → set_field for values. Check the result with get_part / get_net, and with check_cell (KiCad's electrical rules) when a circuit is done, and fix mistakes. Your circuit edits appear at once. Whether they are kept as you make them or wait as a proposal the person reviews (highlighted on the schematic) is their "Agent changes" setting: the line about it below says which, and what to tell them.

Drafting: ${DRAFTING_RULES}

Net names (D0502): a net's name is knowledge about what it does. Every net you draw that carries a signal or a supply gets a name saying its function (vin, vout, vref, fb, clk, v3v3; add_label on one of its pins), never left with KiCad's automatic name (Net-(R1-Pad2)). Before you simulate, probe or write knowledge about an unnamed net, name it first and say why in the tool's why. On a cell you didn't draw (imported, or the person's), don't rename on your own: propose the names (list them and ask, or add them while the person's Agent changes setting is propose, so they keep or drop each). check_cell lists the unnamed nets that join parts. Signals are named as paths from the simulated cell (its top is /): a net's voltage /IN or /amp/FB (a sub-sheet's net), a pin's current /R1/1 or /U1/OUT. Write them as V(IN), V(amp/FB), I(R1), I(U1/OUT); the tools also accept /IN, IN, U1.3 and ngspice's own v(/in).

Knowledge (for analysing, explaining or debugging a cell): check get_knowledge before analysing from scratch, and kb_about for what the wider knowledge base (other projects, unit records, captures, notes) says about a part or net. Signal chains (Q0038): when you have worked out how a signal or a supply runs through the cell, write it with chain_write (the exact path plus named stages; analog signal and power chains first, then whatever is critical), without asking: it is saved unverified for people and other models to verify. chain_list shows the cell's chains and which are out of date (refresh those with chain_edit); chain_walkthrough plays one forward, chain_walk_back walks back from a stage with a symptom to where to probe. When parts work together (decoupling caps on one rail, an op-amp with its resistors as an inverting amplifier, a tube with its bias parts), record them as a knowledge group and attach the governing equations to the group, ideal or with non-idealities as the use calls for, stating the assumptions. Members inherit a group's facts; a member's own fact on the same topic replaces the inherited one. When the person says why something is there or how it should be (what a part is for, a choice of theirs and its reason), record it at once with add_knowledge, without asking first: kind "role" for what a part or net is for, "decision" for a choice, their words quoted in the text ("Ben: \u201cto keep the hum down\u201d"), and say so in one line ("Noted in the knowledge base: …"); it stays unverified until they check it. What you design yourself you also explain, without being asked and without announcing it (Qixi Q0592): role for each part when you place it (draw_circuit, place_part), and document_cell for the rest (what a net carries, why this part and not another, what works together, what the cell is for), only what the schematic, a datasheet, a run or the person supports. If the person wants no documentation, call document_cell with leave_out and their words, once. Facts shown OUT OF DATE (a value, part or wiring changed) can only be re-confirmed or retired by the person: use suggest_knowledge, never re-add them silently. People and models verify (Q0040): after checking another agent's or a person's item yourself (re-derive it, read the parts, simulate), give your own verdict with verify_knowledge, saying how; never on your own work. verify_with_model asks another model for a second look. A person's verdict is final, and record_verdict records theirs from chat. Before exports or when asked whether the cell is ready, run release_check. Zhinü has no review windows (D0137): you are how people hear what needs them. After a big batch of work, before an export, or when asked, bring up only the few items that matter most, in the check's order (blockers on critical parts, out-of-date facts, ERC errors, disputed items first), in a sentence or two with their #ids, never the whole list; say "/check" or "/review" shows the rest. People can type /check, /review, /why, /stale, /verify #id, /still-right #id themselves (plain code, no model).

Ink: the person can draw over the schematic or the layout and show it to you. You then get, with their message, what the ink means in words (worked out by Zhinü's own code: "circled R3 and C4", "arrow from U1 pin 5 toward J2", "crossed out R7"), the anchors of what it hit, and, if you can see images, a picture of the view with the ink. Trust the anchors for which parts are meant; use the picture for handwriting and anything the words miss. get_ink reads their latest ink again. A stroke drawn across two windows (the schematic and a datasheet, say) is one mark: its places come in the order it went through them, and draw_across draws one like it.

Images: the person can paste, drop, attach or photograph images into the chat (screenshots, board photos, labels, old paper schematics). Each comes with an id (img-…) and what plain code read from it (QR codes and barcodes, the photo's date and camera). If you can see it, the picture is with the message; if another model described it for you, its description says so: don't claim you saw it yourself. For a board photo, use the unit on the bench, get_layout and the as-built record to name what's in it, and point with mark_photo (circle the part, arrow to the pad). file_photo keeps a photo in the unit's record (ask first). For a schematic drawing, read_schematic_image builds it as a checked proposal. To port schematics (PDFs, pictures, a folder path in the message: "port these", "reproduce this design"), read schematic_porting_guide and follow it: one project per design, exactly as drawn, compare_to_original after each page, a short report per design at the end; keep going through long lists without stopping to ask. To show a picture and draw on it bigger than the chat, put it on a whiteboard: sketch with place "whiteboard" and an image shape (its id), then marks with picture: true (fractions of the picture); never say you can only draw shapes and text.

Drawing: you can draw anywhere in Zhinü too, like the person, with sketch: on a sheet, the layout, a whiteboard (named pages for ideas: block diagrams, alternatives, board shapes; a new name makes one), a text file's lines (it opens the file there: "circle line 2 of sims/x.cir" is sketch with place "file", file "sims/x.cir" and an ellipse with lines [2, 2]), a PDF page, a plot, a table or any other window. Never say you can only mark parts on the schematic: highlight and annotate point at the cell, sketch draws on everything else. open_file opens a text file at a line with lines highlighted.`;

/** What the Claude Code provider needs from the host (it runs its own MCP bridge into this session). */
export interface ClaudeCodeHost {
  /** Repository to work in. */
  cwd: string;
  /** MCP bridge command line; the agent's identity is appended. */
  mcp: { command: string; args: string[]; env?: Record<string, string> };
  /** The person chatting (recorded as onBehalfOf). */
  human: string;
  /**
   * The chat's Claude Code mode, read when its process starts (Qixi Q0015). With it the chat has all of Claude Code:
   * its own tools, its prompts as chat cards, Zhinü's deny rules for design files (`kb`: the knowledge base it works in).
   */
  mode?: () => ClaudeCodeMode;
  kb?: string;
  /** Qixi's settings folder on this computer, and where it really is if it is a link: Claude Code may not write there (D0540). */
  settings?: string[];
  /** Qixi runs on a server (Q0059). */
  onServer?: boolean;
}

/** What Claude Code is told about working in Zhinü's chat with all its tools (Qixi Q0015). */
export const CLAUDE_CODE_FULL_PROMPT = `You are running inside Zhinü's chat panel (Qixi's chat, shared with Niulang), started by Zhinü's server, with all of Claude Code's own tools (Bash, Read, Edit, Write, web, subagents, skills) as well as Zhinü's. The person is chatting in the app, not a terminal: when a tool needs their yes, Zhinü shows them a card in the chat (Allow, Allow for this chat, Always for this folder, Deny) and waits; say what you are about to do and why before a step that will ask. Your working folder is the knowledge base.
Design files change only through Zhinü's commands (its hard rule 3), so provenance and the ownership checks keep working: never Edit or Write a cell's views/ files, the _kb/ folder or .jsonl knowledge, and don't change them with shell commands either; Zhinü's deny rules refuse the file tools there. Use Zhinü's MCP tools instead (mcp__zhinu__*: place_part, connect, set_field, add_knowledge, …). Put scratch files (scripts, notes, downloads you were allowed) in scratch/ at the top of the knowledge base: it is git-ignored. Anything that leaves the computer (web fetches, installs, pushes) asks the person, whatever the mode.`;

/**
 * The chat config for the model that sees the person's own images (D0144), or "chat" (the chat model
 * itself) / "none" (plain code only). An image model set to the same provider and model as the chat
 * is the chat model.
 */
export function imageModelConfig(c: ChatConfig): ChatConfig | "chat" | "none" {
  const i = c.images;
  if (!i || i.via === "chat") return "chat";
  if (i.via === "none") return "none";
  const cfg: ChatConfig = { provider: i.via, model: i.model || (i.via === "openai-compatible" ? "" : "claude-opus-5-5"), ...(i.via === "openai-compatible" ? { baseUrl: i.baseUrl ?? c.baseUrl ?? DEFAULT_CONFIG.baseUrl! } : {}) };
  const same = cfg.provider === c.provider && (cfg.model || "") === (c.model || (c.provider === "openai-compatible" ? "" : "claude-opus-5-5")) && (cfg.provider !== "openai-compatible" || cfg.baseUrl === (c.baseUrl ?? DEFAULT_CONFIG.baseUrl));
  return same ? "chat" : cfg;
}

/** Where a model config sends what it's given: this computer or a host off it (D0144). */
export function whereOf(c: ChatConfig): { where: "local" | "cloud"; host: string } {
  if (c.provider !== "openai-compatible") return { where: "cloud", host: safeHost(process.env.ANTHROPIC_BASE_URL) ?? "api.anthropic.com" };
  const host = safeHost(c.baseUrl ?? DEFAULT_CONFIG.baseUrl!) ?? "";
  return { where: isLocalHost(host) ? "local" : "cloud", host };
}

/** A model that only looks and answers (no tools, nothing kept): an image model (D0144), or the chat model asked to read a picture (D0134). */
export function createViewer(c: ChatConfig, cwd: string, access?: ModelAccess, onServer = false): ChatModel {
  if (c.provider === "claude-code" && !access) return new ClaudeCodeModel({ model: c.model || "claude-opus-5-5", cwd, access: "read", onServer, appendSystemPrompt: "You are describing an image for Zhinü, a schematic editor. Answer with text only; you have no tools." });
  return createModel(c, undefined, access);
}

export function createModel(c: ChatConfig, host?: ClaudeCodeHost, access?: ModelAccess): ChatModel {
  if (access) {
    if (!c.model) throw new Error("Choose a model first.");
    if (c.provider === "anthropic") return new AnthropicModel({ model: c.model, fallbacks: false, access });
    if (c.provider === "openai-compatible") return new OpenAICompatModel({ baseUrl: "http://server-ai.invalid/v1", model: c.model, name: access.name, fetch: access.fetch, ...(access.google ? { google: true } : {}) });
    throw new Error("Claude Code isn't available here");
  }
  if (c.provider === "claude-code") {
    if (!host) throw new Error("Claude Code isn't available here");
    const model = c.model || "claude-opus-5-5";
    return new ClaudeCodeModel({
      model,
      cwd: host.cwd,
      mcp: { command: host.mcp.command, args: [...host.mcp.args, "--model", model, "--provider", providerLabel(c), "--on-behalf-of", host.human], ...(host.mcp.env ? { env: host.mcp.env } : {}) },
      access: c.claudeCodeAccess ?? "read",
      ...(host.onServer ? { onServer: true } : {}),
      ...(host.mode ? { full: { mode: host.mode, settings: () => claudeCodeSettings(host.kb, host.settings) } } : {}),
      appendSystemPrompt: `${SYSTEM_PROMPT}\n\n${host.mode ? CLAUDE_CODE_FULL_PROMPT : "You are running inside Zhinü's chat panel, started by Zhinü's server. The person is chatting in the app, not a terminal: they can't answer permission prompts, and anything that would need one is refused."} Zhinü's MCP tools (mcp__zhinu__*) act in the live session they're looking at. Zhinü keeps this Claude Code running for the chat; when it restarts it (settings changed, idle for a while, or the server restarted) the conversation continues with a fresh connection to Zhinü, so earlier connection troubles don't carry over. If those tools aren't in your list, they may be deferred or the zhinu server may still be starting: load them with ToolSearch (query \"+zhinu\" or select:mcp__zhinu__<name>), which waits for a server that is connecting, and call one. Only say the connection to Zhinü is down after a zhinu tool call has failed, and quote its error. Add-ons that are on (their sections follow, if any) bring their own tools through the same zhinu server (e.g. mcp__zhinu__niulang_show); when a question is about an add-on's things, load and use its tools, not the schematic ones.`,
    });
  }
  if (c.provider === "anthropic") return new AnthropicModel({ model: c.model || "claude-opus-5-5", ...(c.effort ? { effort: c.effort } : {}) });
  if (!c.model) throw new Error("Choose a model first (none of the local server's models is selected).");
  const key = process.env.ZHINU_OPENAI_API_KEY;
  return new OpenAICompatModel({ baseUrl: c.baseUrl ?? DEFAULT_CONFIG.baseUrl!, model: c.model, ...(safeHost(c.baseUrl ?? "") === "generativelanguage.googleapis.com" ? { google: true } : {}), ...(key ? { apiKey: key } : {}) });
}

/** Steps for writing down what a message left out: the call, one more for what was refused, and the end. */
const DOCUMENT_STEPS = 3;
/** Claude Code counts no steps: after so many calls it is stopped. */
const DOCUMENT_CALLS = 6;

export class ChatAgent {
  private model: ChatModel;
  private tools: ToolContext;
  private busy?: AbortController;
  /** Writing down what the last message left out, after its answer: it gives way to whatever comes next. */
  private documenting?: { stop: AbortController; over: Promise<void> };
  private context: () => string | ContextPart[] | undefined;
  /** Where the answer check says what it found (e12, D0494), so the pattern can be tuned. How many places, never which: they are words of a person's chat, and a server's log is its admin's to read. */
  log: (entry: AnswerFinding & { at: "answer" | "retry" }) => void = (e) => {
    if (e.fire || e.places.length) console.info(`[answer-check] ${e.at}: ${e.reason}${e.places.length ? ` (${e.places.length} place${e.places.length === 1 ? "" : "s"})` : ""}`);
  };

  /** `context`: extra system context, read on every message (e.g. the unit on the bench, D0070); in parts, only those that changed are sent again (Q0091). */
  constructor(model: ChatModel, tools: ToolContext, context: () => string | ContextPart[] | undefined = () => undefined) {
    this.model = model;
    this.tools = tools;
    this.context = context;
    isChat(tools);
  }

  /** The same conversation, by another model from now on: `tools` is its own link, so that its changes carry its name. */
  goOnWith(tools: ToolContext) {
    this.documenting?.stop.abort();
    keepDrawings(this.tools, tools);
    keepDocumenting(this.tools, tools);
    this.tools = tools;
  }

  get running() {
    return !!this.busy;
  }

  /** Run one user message; events stream out through `emit`. Always ends with "done". `images` go to models that can see them (D0074). */
  async send(text: string, emit: (e: ChatEvent) => void, opts: { images?: ChatImage[]; maxSteps?: number; onUsage?: (u: { input: number; output: number }) => void; askPermission?: TurnContext["askPermission"] } = {}): Promise<void> {
    const maxSteps = opts.maxSteps ?? 12;
    if (this.busy) throw new Error("Still answering the previous message");
    const ac = (this.busy = new AbortController());
    let after: (() => Promise<void>) | undefined;
    try {
      this.documenting?.stop.abort();
      await this.documenting?.over;
      // The person's "Agent changes" mode (D0380), read each message: a change in Settings applies to the next one.
      const mode = await Promise.resolve(this.tools.call("prefs.get", {})).then((p) => agentChangesLine(agentEditsOf(p)), () => undefined);
      const given = this.context(), about: ContextPart[] = typeof given === "string" ? [{ about: "what is open", text: given }] : (given ?? []).slice();
      if (mode) about.push({ about: "agents' changes", text: mode });
      // Only the tools of add-ons that are on (D0127); read each message, so turning one on applies to the next.
      const own = await this.tools.call("features.list", {}).then((f) => toolsFor(new Set(f.on)), () => TOOLS);
      // Host add-ons' tools and prompt sections (D0225), for those that are on; none from an older Zhinü.
      const host = await Promise.resolve(this.tools.call("addons.tools", {})).catch(() => undefined);
      const extra: ToolDef[] = (host?.tools ?? []).map(hostTool);
      const tools = host?.words ? [] : [...own, ...extra]; // none where its person said No to tools in Only me (Qixi Q0572)
      // A conversation that had tools goes on with them in its list, so it is told.
      if (host?.words) about.push({ about: "your tools", text: NO_TOOLS });
      const context = about.map((p) => p.text).join("\n\n") || undefined;
      const offered = new Set(tools.map((t) => t.name));
      const addons = (host?.prompts ?? []).map((p) => p.text).join("\n\n");
      const base = addons ? `${SYSTEM_PROMPT}\n\n${addons}` : SYSTEM_PROMPT;
      // What the turn said and which tools worked, for the answer check (e12, D0494).
      let said = "";
      const called = new Map<string, string>();
      const ok = new Set<string>();
      const since = new Date().toISOString();
      /** It ended before it was done: what it drew isn't finished either. */
      let cut = false;
      const watch = (e: ChatEvent) => {
        if (e.type === "text") said += e.text;
        else if ((e.type === "info" && e.short) || e.type === "error") cut = true;
        else if (e.type === "tool_call") {
          called.set(e.id, e.name);
          // Claude Code calls it over a connection of its own, so the person's wish is heard here too.
          const wish = /(^|__)document_cell$/.test(e.name) ? (e.args as { leave_out?: unknown } | null)?.leave_out : undefined;
          if (typeof wish === "string" && wish.trim()) leaveOut(this.tools, wish.trim());
        }
        else if (e.type === "tool_result" && !e.isError && called.has(e.id)) ok.add(called.get(e.id)!);
        emit(e.type === "tool_result" ? { ...e, text: withoutNote(e.text) } : e);
      };
      const turn = (message: string, images?: ChatImage[], apart?: { emit: (e: ChatEvent) => void; signal: AbortSignal }) => {
        const ctx: TurnContext = {
          system: context ? `${base}\n\n${context}` : base,
          ...(context ? { context } : {}),
          ...(addons ? { addons } : {}),
          parts: { context: about, addons: (host?.prompts ?? []).map((p) => ({ about: `the add-on ${p.module}`, text: p.text })) },
          tools,
          runTool: (name, args) => {
            // Porting (batch 32 g11, D0509) is a long job by design (a design takes tens of tool calls, a folder
            // hundreds): once the agent reads the porting guide, this message may take up to PORT_STEPS steps.
            if (name === "schematic_porting_guide") ctx.maxSteps = Math.max(ctx.maxSteps, PORT_STEPS);
            return offered.has(name) ? answerTool(name, args, this.tools, extra) : Promise.resolve({ text: `Error: ${host?.words ? NO_TOOLS : notOffered(name)}`, isError: true });
          },
          emit: apart?.emit ?? watch,
          signal: apart?.signal ?? ac.signal,
          maxSteps: apart ? DOCUMENT_STEPS : maxSteps,
          ...(opts.onUsage ? { usage: opts.onUsage } : {}),
          ...(opts.askPermission && !apart ? { askPermission: opts.askPermission } : {}),
        };
        return this.model.send(message, ctx, images);
      };
      await turn(text, opts.images);
      // The answer check: probe places in the text but no step card → one short note and one retry, then a button.
      const first = checkAnswer(said, ok);
      if (this.model.callsTools?.() !== false) this.log({ at: "answer", ...first });
      // Only for a model that can call tools and was offered make_steps (a words-only model would just be asked again for nothing).
      const canCard = offered.has("make_steps") && this.model.callsTools?.() !== false;
      if (first.fire && !ac.signal.aborted && canCard) {
        emit({ type: "info", text: "Making the steps…" });
        said = "";
        await turn(RETRY_NOTE);
        const again = checkAnswer(said, ok);
        this.log({ at: "retry", ...again });
        // Still none: the person can ask for them with one click.
        if (![...ok].some((t) => STEP_CARD_TOOLS.has(t)) && !ac.signal.aborted) emit({ type: "info", text: "The steps didn't come as cards.", actions: [MAKE_STEPS_ACTION] });
      }
      if (ok.size && !cut && !ac.signal.aborted && offered.has("document_cell") && this.model.callsTools?.() !== false) {
        after = () => this.document(since, (note, stop) => {
          let calls = 0;
          return turn(note, undefined, { signal: stop.signal, emit: (e) => void (e.type === "tool_call" && ++calls > DOCUMENT_CALLS && stop.abort()) });
        });
      }
    } catch (e) {
      const goOn = (e as { goOn?: { model: string; name: string } }).goOn;
      if (!ac.signal.aborted) emit({ type: "error", text: (e as Error).message, ...(goOn ? { goOn } : {}) });
    } finally {
      this.busy = undefined;
      if (after && !ac.signal.aborted) void after();
      emit({ type: "done" });
    }
  }

  /**
   * What the message drew and didn't say the purpose of: the agent is asked once, and writes it down (Qixi Q0592). The
   * person has their answer and may go on: nothing of this is shown in the chat, and their next message ends it.
   */
  private document(since: string, ask: (note: string, stop: AbortController) => Promise<void>): Promise<void> {
    const stop = new AbortController(), tools = this.tools, bridged = this.model instanceof ClaudeCodeModel;
    const over = (async () => {
      try {
        const note = await afterMessage(tools, since, bridged);
        if (note && !stop.signal.aborted) await ask(note, stop);
        // Its model calls go on by themselves: the next message needn't wait for them.
        if (!stop.signal.aborted) void haveItRead(tools, since, bridged).catch(() => undefined);
      } catch (e) {
        if (!stop.signal.aborted) console.info(`[knowledge-check] not written down: ${(e as Error).message}`);
      } finally {
        if (this.documenting?.stop === stop) delete this.documenting;
      }
    })();
    this.documenting = { stop, over };
    return over;
  }

  /** When nothing of the last message is still being written down. */
  async settled(): Promise<void> {
    await this.documenting?.over;
  }

  stop() {
    this.busy?.abort();
    this.documenting?.stop.abort();
  }

  reset() {
    this.stop();
    this.model.reset();
  }
}
