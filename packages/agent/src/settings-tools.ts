/**
 * Settings for agents (batch 29 f3, Zhinü D0498): `set_preference` is the one entry point for every row of the Settings
 * page, in Zhinü and Niulang. Ben, 2026-12-08: "can you make it so that agents can also adjust settings when asked in
 * chat". In Zhinü's chat Claude Code said it couldn't turn on the grid while `set_preference` had `gridBackground`: the
 * bridge gives Claude Code deferred tools and one tool search didn't find it. So its description names every row in the
 * page's words, and called with no arguments it lists each setting, its value and the tool that changes it.
 *
 * Where each setting is kept decides how it changes:
 * - the person's (prefs.json on the server, D0035): `prefs.set`, as the Settings page does;
 * - the cell's (its symbol style, D0331): the `libraries.setStyle` command, one undo step with the agent's provenance,
 *   as the page's "Switch this cell" dispatches it;
 * - the browser's (theme, key strip): `view.setLocal`, a `local` event every window of the person applies (both apps);
 * - the knowledge base's (add-ons): request_feature, which the person allows or refuses (the admin rule, D0127);
 * - the computer's (chat model, images and voice): only a person, on Settings › Chat and models (it holds keys and
 *   chooses the agent itself); the agent opens that section with open_tab.
 */
import { COMPANION_DEFAULTS, librariesOf, overridesOf, PLOT_GESTURE_ACTIONS, PLOT_GESTURES, type PlotGesture, type PlotGestureAction, type Prefs, type SymbolStyle, TALK_WINDOWS, type TalkWindow } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** JIS (Japan) and GB (China) draw IEC 60617's symbols (symbol-style.ts), so they are stored as "iec". */
const Region = z.enum(["ansi", "iec", "jis", "gb"]);
/** The part kinds the generic library draws in more than one style (Settings' exceptions, SymbolStyleSettings.tsx). */
const STYLE_KINDS = ["resistor", "potentiometer", "capacitor"] as const;
type RegionWord = z.infer<typeof Region>;
const region = (r: RegionWord): "ansi" | "iec" => (r === "ansi" ? "ansi" : "iec");
const StyleArg = z.object({
  symbols: Region.optional().describe('"ansi" (US: zigzag resistors) or "iec" (Europe, Asia: boxes); "jis" and "gb" draw IEC\'s symbols'),
  rails: z.enum(["arrow", "bar"]).optional().describe("Supply rails drawn as an arrow or a bar"),
  parts: z
    .record(z.string(), z.enum(["ansi", "iec", "jis", "gb", "same"]))
    .refine((p) => Object.keys(p).every((k) => (STYLE_KINDS as readonly string[]).includes(k)), { message: `parts' kinds are ${STYLE_KINDS.join(", ")} (the ones the generic library draws in more than one style)` })
    .optional()
    .describe('Exceptions by part kind (resistor, potentiometer, capacitor): a style, or "same" to follow `symbols`'),
});
const hasStyle = (a: StyleWords) => !!(a.symbols || a.rails || (a.parts && Object.keys(a.parts).length));
type StyleWords = z.infer<typeof StyleArg>;

/** A style in the tool's words, over the one there is (a patch, as the page's chips are). */
function mergeStyle(cur: SymbolStyle, a: StyleWords): SymbolStyle {
  const out: SymbolStyle = { ...cur };
  if (a.symbols) out.symbols = region(a.symbols);
  if (a.rails) out.rails = a.rails;
  if (a.parts) {
    const parts = { ...(cur.parts ?? {}) };
    for (const [kind, v] of Object.entries(a.parts)) {
      if (v === "same") delete parts[kind];
      else parts[kind] = region(v);
    }
    out.parts = parts;
  }
  return out;
}

const styleText = (s: SymbolStyle | undefined) =>
  !s || !Object.keys(s).length ? "default (ANSI, arrow)" : [s.symbols?.toUpperCase() ?? "ANSI", s.rails ?? "arrow", ...Object.entries(s.parts ?? {}).map(([k, v]) => `${k}s ${v.toUpperCase()}`)].join(", ");

const DESCRIPTION =
  "Settings (the Settings page, Zhinü and Niulang): the one tool for any setting the person asks to change. Never say a setting can't be changed before calling this with no arguments: it lists every setting, its value and the tool that changes it. " +
  "It changes: grid background / grid / dots behind the schematic or the 2D layout (gridBackground); drag selects with a lasso or a box (selectShape); page infinite or bounded to the paper (page); pin ends show squares (pinMarks); Markdown files open as preview or source (markdownView); the Knowledge wiki's indexes as a list or tiles (wikiIndexes); simulation runs that keep their raw results (simKeepRaw); the edit toolbar (toolbar); agent changes Auto / Manual (agentEdits); agents' drawings: rough, live or instant, hidden (agentInk); talking while drawing: send at once or review first (talkSend); the microphone beside the message box on a phone too (phoneMic); the windows that show through the chat lying over them on a phone (clearTalk); the Plot window's mouse: what the wheel, Shift/Ctrl/Alt+wheel and each drag do (plotMouse, Settings › Plot); symbol style ANSI / IEC / JIS / GB, supply rails drawn as arrow or bar, per-kind exceptions (symbolStyle, the person's); this cell's style (cellSymbolStyle: one undoable change to the open cell, its parts redrawn); theme / dark mode / light mode (theme), the interface's language (language) and the key strip / key hints (keyStrip), kept in each browser and sent to every window of the person in both apps. " +
  "Elsewhere: keys → set_hotkey / reset_hotkeys; breaks, night, scene (the companion) → companion_settings; an add-on on or off → request_feature (the person allows it); chat model, images and voice → only the person, open_tab settings section \"chat\"; which Python runs computed traces, how agents' scripts are contained, downloads for it → only the person, open_tab settings section \"python\" (D0503); whether agents ask before adding an Arduino library → only the person, open_tab settings section \"agents\". " +
  "Only change what the person asked for.";

export const SETTINGS_TOOLS: ToolDef[] = [
  tool(
    "set_preference",
    DESCRIPTION,
    {
      toolbar: z.boolean().optional().describe("Edit toolbar shown (true) or hidden (false, the default: hotkeys and chat instead); useful on touch screens"),
      selectShape: z.enum(["lasso", "box"]).optional().describe('Drag on empty space selects with a "box" (default; right-to-left also takes what it touches) or a free-form "lasso"'),
      page: z.enum(["infinite", "bounded"]).optional().describe('"infinite": draw anywhere; "bounded": keep everything on the paper, e.g. for printing'),
      agentEdits: z.enum(["propose", "direct"]).optional().describe('Agent changes (D0380, D0435): "direct" = Auto (the default): agents\' changes are kept as made, labelled AI and unverified, and can be undone; "propose" = Manual: agents propose, the person accepts. Only change when the person asks.'),
      documentTurn: z.boolean().optional().describe("After an answer that drew something and left it unexplained, Qixi's own chat asks its AI once more to write down what the parts are for, unseen (Qixi Q0592). On by default; it costs the person's AI a few calls, false turns it off. Only when they ask"),
      secondReader: z.string().optional().describe('A second AI reads what the person\'s agents write down about their designs and gives its verdict (Qixi Q0592): a model id of the chat\'s provider, another than the writer\'s; "" = off, the default. Every fact read is a model call the person pays for: only when they ask'),
      agentInk: z.object({ rough: z.boolean().optional(), playback: z.enum(["live", "instant"]).optional(), hidden: z.boolean().optional() }).optional().describe("Agents' drawings (D0128): rough = slightly hand-drawn look; playback live (drawn stroke by stroke) or instant; hidden = hide all agent ink"),
      pinMarks: z.enum(["off", "hover", "always"]).optional().describe('Squares on connected pin ends on the schematic (D0390): "off" (default, selected pins only), "hover" (the part under the pointer and selected parts), "always" (every part). Unconnected ends always show a small circle; pin types are on the pin card, not drawn.'),
      markdownView: z.enum(["preview", "source"]).optional().describe('How .md files open in the text viewer (D0157): "preview" (rendered, default) or "source" (the text with line numbers)'),
      wikiIndexes: z.enum(["list", "tiles"]).optional().describe('The Knowledge wiki\'s descriptive indexes (Parts, Nets, Groups, Chains, Equations, …; Qixi Q0043): "list" (default) or "tiles". Probes and FMEA are always tables.'),
      gridBackground: z.object({ schematic: z.boolean().optional(), layout: z.boolean().optional() }).optional().describe("A grid behind the schematic and/or the 2D layout (D0471); both off by default. The layout's mm grid while a board outline is drawn is always shown."),
      simKeepRaw: z.number().int().min(0).optional().describe("Simulation (D0158): each sim's newest N runs keep their raw results (out.raw, the big file); older runs keep deck.cir, log.txt and run.json. Default 5; 0 = keep all. A rerun with nothing changed replaces the last run anyway."),
      phoneMic: z.boolean().optional().describe("The microphone button beside the message box on a phone; by default where this Qixi writes speech down itself"),
      clearTalk: z.array(z.enum(TALK_WINDOWS.map((w) => w.id) as [TalkWindow, ...TalkWindow[]])).optional().describe("On a phone: the windows over which the chat's bubbles are see-through, the whole list; [] is none (the default)"),
      talkSend: z.enum(["auto", "review"]).optional().describe('Talking while drawing (D0356): "auto" (default): letting go of the talk key sends the words and the drawing at once; "review": the words go into the input to read first'),
      plotMouse: z.record(z.enum(Object.keys(PLOT_GESTURES) as [PlotGesture, ...PlotGesture[]]), z.enum(PLOT_GESTURE_ACTIONS as [PlotGestureAction, ...PlotGestureAction[]])).optional().describe(`The Plot window's mouse (D0501, Settings › Plot): gesture → action, merged over the person's own; {} resets to the defaults (wheel zoom, Shift+wheel zoomX, Ctrl+wheel zoomY, drag box, Shift+drag panX, Ctrl+drag panY, right-drag pan). "zoom", "pan" and "box" follow the window's Zoom / Pan buttons.`),
      symbolStyle: StyleArg.optional().describe("The person's symbol style for parts placed from the generic library (D0331), changed over what they have. A cell's own style wins over it."),
      cellSymbolStyle: StyleArg.extend({ clear: z.boolean().optional().describe("true: the cell has no style of its own (each person's own)") }).optional().describe("This cell's symbol style (the open cell): set, and its parts redrawn in it, in one undo step, as Settings' \"Switch this cell\". Wires stay on their pins. Only when the person asks to change the cell."),
      theme: z.enum(["light", "dark", "system"]).optional().describe('Theme: "dark" (dark mode), "light", or "system" (follow the computer). Kept in each browser; every window of the person changes, in Zhinü and Niulang.'),
      language: z.enum(["auto", "en", "zh-CN"]).optional().describe("zh-CN: 简体中文; auto: the browser's. Not the language you answer in."),
      keyStrip: z.enum(["shown", "hidden"]).optional().describe("The key strip (words and keys under the schematic, the layout and the 3D view). Kept in each browser; every window of the person changes."),
      clock: z.enum(["auto", "12", "24"]).optional().describe("12 or 24 hours"),
      viewCube: z.array(z.enum(["shown on phones", "hidden on phones", "shown on computers", "hidden on computers"])).min(1).optional().describe("The view cube with its axes in the corner of the 3D views. Off by default on a phone's narrow screen, on elsewhere; kept in each browser per kind of screen. Name the kind the person means; ask if it isn't clear."),
    },
    async (a, ctx) => {
      const { theme, keyStrip, clock, viewCube, language, symbolStyle, cellSymbolStyle, ...rest } = a;
      const { plotMouse, ...plain } = rest;
      const patch: Prefs = Object.fromEntries(Object.entries(plain).filter(([, v]) => v !== undefined));
      if (plotMouse) patch.plotMouse = Object.keys(plotMouse).length ? { ...(await ctx.call("prefs.get", {})).plotMouse, ...plotMouse } : {};
      const done: string[] = [];
      if (symbolStyle) {
        const cur = (await ctx.call("prefs.get", {})).symbolStyle ?? {};
        patch.symbolStyle = mergeStyle(cur, symbolStyle);
      }
      if (Object.keys(patch).length) {
        await ctx.call("prefs.set", { prefs: patch });
        done.push(...Object.entries(patch).map(([k, v]) => `${k} = ${k === "symbolStyle" ? styleText(v as SymbolStyle) : typeof v === "object" ? JSON.stringify(v) : String(v)}`));
      }
      if (cellSymbolStyle) {
        const project = await ctx.project();
        if (!project) throw new Error("No cell is open: open_cell first (cellSymbolStyle changes the open cell).");
        const { clear, ...words } = cellSymbolStyle;
        if (clear) {
          // Drop the cell's own style: its parts are redrawn in the asking person's own style (what new parts get from
          // now on), not in the default, and no KiCad part is adopted. Two commands in one dispatch: one undo step.
          const mine = (await ctx.call("prefs.get", {})).symbolStyle ?? {};
          await ctx.call("dispatch", { commands: [{ type: "libraries.setStyle", args: { style: mine, switch: true, adopt: false } }, { type: "libraries.setStyle", args: { style: {}, switch: false, adopt: false } }] as never, why: `dropped ${project.name}'s own symbol style; its parts redrawn in the person's own (${styleText(mine)}) (asked in chat)` });
          done.push(`this cell's style (${project.name}) = each person's own; its parts redrawn in the person's (${styleText(mine)}) (one undo step)`);
        } else {
          if (!hasStyle(words)) throw new Error("cellSymbolStyle needs symbols, rails or parts (or clear: true to drop the cell's own style)");
          const style = mergeStyle(librariesOf(project).style ?? {}, words);
          await ctx.call("dispatch", { commands: [{ type: "libraries.setStyle", args: { style, switch: true, adopt: true } }] as never, why: `switched ${project.name}'s symbols to ${styleText(style)} (asked in chat)` });
          done.push(`this cell's style (${project.name}) = ${styleText(style)}, its parts redrawn (one undo step)`);
        }
      }
      if (theme !== undefined || keyStrip !== undefined || clock !== undefined || viewCube || language) {
        const cube = viewCube && Object.fromEntries(viewCube.map((v) => [v.endsWith("phones") ? "phone" : "computer", v.startsWith("shown")]));
        const r = await ctx.call("view.setLocal", { ...(theme ? { theme } : {}), ...(keyStrip ? { keyStrip: keyStrip === "shown" } : {}), ...(clock ? { clock } : {}), ...(cube ? { viewCube: cube } : {}), ...(language ? { language } : {}) });
        const what = [theme ? `theme = ${theme}` : "", keyStrip ? `key strip ${keyStrip}` : "", clock ? `clock = ${clock}` : "", viewCube ? `view cube ${viewCube.join(", ")}` : "", language ? `language = ${language}` : ""].filter(Boolean).join(", ");
        done.push(r.delivered ? `${what} (sent to ${r.delivered} window${r.delivered === 1 ? "" : "s"} of the person; each browser keeps it)` : `${what}: not applied, no window of the person is open (it is kept in their browser, so it changes when they set it there)`);
      }
      return done.length ? `Updated: ${done.join("; ")}.` : await settingsList(ctx);
    },
  ),
];

/** Every Settings row: what it is, its value, and how it changes (set_preference with no arguments). */
async function settingsList(ctx: ToolContext): Promise<string> {
  const p = await ctx.call("prefs.get", {});
  const tryCall = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await f();
    } catch {
      return undefined;
    }
  };
  const project = await tryCall(() => ctx.project());
  const features = await tryCall(() => ctx.call("features.list", {}));
  const chat = await tryCall(() => ctx.call("chat.status", { computer: true }));
  const c = { ...COMPANION_DEFAULTS, ...p.companion };
  const g = p.gridBackground ?? {};
  const ink = p.agentInk ?? {};
  const keys = Object.keys(overridesOf(p, "zhinu")).length + Object.keys(overridesOf(p, "niulang")).length;
  const lines = [
    "Settings (the Settings page; the person's unless it says otherwise). Change with set_preference and the argument named, unless another tool is named:",
    `- Drag on empty space selects with a: ${p.selectShape ?? "box"} (selectShape)`,
    `- Grid background: schematic ${g.schematic ? "on" : "off"}, layout ${g.layout ? "on" : "off"} (gridBackground)`,
    `- Page: ${p.page ?? "infinite"} (page)`,
    `- Pin ends show squares: ${p.pinMarks === "selected" ? "hover" : (p.pinMarks ?? "off")} (pinMarks)`,
    `- Markdown files open as: ${p.markdownView ?? "preview"} (markdownView)`,
    `- Knowledge wiki indexes shown as: ${p.wikiIndexes ?? "list"} (wikiIndexes)`,
    `- Simulation runs that keep their raw results: ${p.simKeepRaw ?? 5} (simKeepRaw)`,
    `- Edit toolbar: ${p.toolbar ? "shown" : "hidden"} (toolbar)`,
    `- Symbol style, supply rails drawn as, exceptions per part kind: ${styleText(p.symbolStyle)} (symbolStyle)`,
    `- This cell's style (kept in the cell${project ? `, ${project.name}` : ", no cell open"}): ${project ? (librariesOf(project).style ? styleText(librariesOf(project).style) : "each person's own") : "–"} (cellSymbolStyle, one undo step)`,
    `- Agent changes: ${p.agentEdits === "propose" ? "Manual" : "Auto"} (agentEdits; only when the person asks)`,
    `- Adding Arduino libraries: ${p.agentLibraries === "go" ? "go ahead" : "ask the person first"} (only the person changes it: Settings → Agents, open_tab)`,
    `- The chat's AI is asked once more to explain what it drew: ${p.documentTurn === false ? "off" : "on"} (documentTurn; costs a few model calls, only when the person asks)`,
    `- A second AI reads what agents write down: ${p.secondReader || "off"} (secondReader; a model call each, only when the person asks)`,
    `- Agents' drawings: ${ink.hidden ? "hidden" : "shown"}, ${ink.rough === false ? "smooth" : "rough"}, ${ink.playback ?? "live"} (agentInk)`,
    `- Talking while drawing: ${p.talkSend === "review" ? "review first" : "send at once"} (talkSend)`,
    `- Microphone beside the message box on a phone: ${p.phoneMic === undefined ? "shown where this Qixi writes speech down itself" : p.phoneMic ? "shown" : "left out, the keyboard has one"} (phoneMic)`,
    `- Chat over the drawing on a phone: ${p.clearTalk?.length ? `see-through over ${p.clearTalk.join(", ")}` : "solid"} (clearTalk; the person has both under Your account, On your phone)`,
    `- Plot window mouse: ${p.plotMouse && Object.keys(p.plotMouse).length ? Object.entries(p.plotMouse).map(([g, a]) => `${g} ${a}`).join(", ") : "the defaults"} (plotMouse)`,
    "- Theme (light, dark, follow the system): kept in each browser, not readable here (theme; every window of the person, both apps)",
    "- Language of the interface (auto, en, zh-CN 简体中文): kept in each browser, not readable here (language; every window of the person, both apps)",
    "- Key strip: kept in each browser, not readable here (keyStrip; every window of the person, both apps)",
    "- Clock (12 or 24 hours, or auto): kept in each browser, not readable here (clock; every window of the person, both apps)",
    "- View cube in the 3D views: off on phones and on elsewhere unless changed; kept in each browser, not readable here (viewCube; the command \"View cube\" switches it too)",
    `- Keys: ${keys ? `${keys} changed from the defaults` : "the defaults"} (set_hotkey, reset_hotkeys; get_hotkeys lists them)`,
    `- Breaks: ${c.breakEvery ? `every ${c.breakEvery} min, ${c.breakLength} min long` : "off"}; Night: ${c.nightFrom}:00–${c.nightTo}:00; Scene: animation ${c.animate ? "on" : "off"}, wandering ${c.roam ? "on" : "off"} (companion_settings)`,
    `- Every add-on (kept in the knowledge base, an admin's): ${features ? (features.on.length ? `on: ${features.on.join(", ")}` : "none on") : "unknown"} (request_feature: the person allows or refuses it; list_features says what each does)`,
    `- Chat model, images and voice (kept on this computer, an admin's): ${chat ? `${chat.config.provider} ${chat.config.model}` : "unknown"} (only the person: open_tab tab "settings" section "chat"; it holds keys and chooses the agent itself)`,
    "- Parts policy (the knowledge base's): get_parts_policy reads it; the person changes it (open_tab settings section \"parts-policy\")",
    "- Agents ask: the person answers agents' requests there (open_tab settings section \"agents-ask\")",
    "- Knowledge base, Who you are, Chat commands you used: read-only rows (what they show, not settings)",
  ];
  return lines.join("\n");
}
