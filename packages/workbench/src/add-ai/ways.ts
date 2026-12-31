/**
 * What "Add an AI" offers to whom (Qixi Q0320): the AIs by the names people know, the ways to each, and what each way can do.
 * From what the server says of this person (`ai.mine`) alone, so that nothing is offered here that it would refuse. No React.
 */
import { type AiMine, type AiOwnKind, CONNECT_AIS, type ConnectAi } from "@zhinu/core";

export type MakerId = "gemini" | "chatgpt" | "claude" | "copilot" | "another";
export type System = "linux" | "windows" | "mac";
export const SYSTEMS: readonly { id: System; name: string }[] = [{ id: "windows", name: "Windows" }, { id: "mac", name: "Mac" }, { id: "linux", name: "Linux" }];
/** Where Qixi Connect runs (Q0271; apps/connect/src/wall.ts, `wallWorks`). On the others a program works in its own window. The one place to change once it runs there. */
export const CONNECT_RUNS_ON: readonly System[] = ["linux"];

/** Said in words and with ✓ or ✗. `more`: goes on after the words. */
export interface Mark { yes: boolean; more?: string }
export type KeyOf = "gemini" | "openai" | "anthropic" | "service";
export interface Way {
  id: string;
  title: string;
  words: string;
  /** In the first list's line. */
  short: string;
  does: { key: KeyOf } | { program: string; /** "Step 2, in …" */ inside: string } | { connect: ConnectAi } | { local: true };
  phone?: Mark;
  off?: Mark;
  /** Why it can't be had now: shown, and not to be pressed. */
  not?: string;
  recommended?: true;
}
export interface Maker { id: MakerId; name: string; line: string; ways: Way[] }

/** Its service, as Qixi reaches it: https://platform.openai.com/docs/api-reference (the base of every address there). */
export const OPENAI = "https://api.openai.com/v1";
export const isOpenAi = (baseUrl: string | undefined): boolean => baseUrl?.replace(/\/+$/, "") === OPENAI;
export const ownKind = (k: KeyOf): AiOwnKind => (k === "gemini" ? "gemini" : k === "anthropic" ? "anthropic" : "compat");

/** Anthropic documents it (https://code.claude.com/docs/en/remote-control); nobody has tried it with Qixi. All that is said of it is in these two lines. */
export const CLAUDE_PHONE = ", in the Claude app";
export const CLAUDE_PHONE_HOW = "For your phone, type /remote-control there once, then open the Claude app.";
/** Google documents it (https://antigravity.google/docs/remote-control/, read 2026-12-30), for the command-line program and the app; nobody has tried it with Qixi. Of Codex's window nothing is said about a phone: that needs OpenAI's desktop app on a Mac or Windows, and whether Qixi's tools work there isn't documented. */
const ANTIGRAVITY_PHONE = ", in Google's Antigravity app";

/** A Qixi that runs on the computer its person sits at, for them alone: no phone, no "computer off", no programs with a key. */
export const isLocal = (m: Pick<AiMine, "computer" | "hosted" | "programs">): boolean => m.computer && !m.hosted && !m.programs;

const YES: Mark = { yes: true }, NO: Mark = { yes: false };
const program = (id: string, title: string, name: string, inside: string, short: string, what: string): Way => ({
  id, title, short, words: `${what} You chat in its own window, and it draws in Qixi.`, does: { program: name, inside }, phone: NO, off: NO,
});
const key = (id: string, title: string, of: KeyOf, short: string, words: string): Way => ({ id, title, short, words, does: { key: of }, phone: YES, off: YES });

/** The three that can be had both ways, in the same words (Ben, 2026-12-30): answering in Qixi's chat through Qixi Connect, or worked with in their own window. */
const BOTH: Record<ConnectAi, { with: string; is: string; short: string; own: string; ownPhone?: Mark }> = {
  codex: { with: "With my ChatGPT plan", is: "Codex is OpenAI's program for your computer.", short: "your plan through Codex", own: "codex-window" },
  claude: { with: "With my Claude plan", is: "Claude Code is Anthropic's program for your computer.", short: "your plan through Claude Code", own: "claude-code", ownPhone: { yes: true, more: CLAUDE_PHONE } },
  antigravity: { with: "With my Google account", is: "Antigravity is Google's program for your computer.", short: "Antigravity on your computer", own: "antigravity", ownPhone: { yes: true, more: ANTIGRAVITY_PHONE } },
};
const CONNECT_ID: Record<ConnectAi, string> = { codex: "codex", claude: "claude-connect", antigravity: "antigravity-connect" };
export const CONNECT_SYSTEMS = SYSTEMS.filter((s) => CONNECT_RUNS_ON.includes(s.id)).map((s) => s.name).join(" or ");

/** Whether Connect can bring it to this person here: one that answers already does, whatever computer the page is on. */
const answers = (mine: AiMine, ai: ConnectAi) => !!mine.connect?.ais.some((a) => a.ai === ai && a.state !== "missing");
/**
 * In Qixi's chat, where the server offers it to this person. Codex is the one that is recommended: Claude Code isn't while its maker's rules for this
 * are unclear (Q0470), and Antigravity can't be held to Qixi's tools yet, so Connect leaves it out unless its person says otherwise (Q0271).
 */
function inChat(mine: AiMine, ai: ConnectAi, on: System | undefined): Way | false {
  if (!mine.programs || !(mine.connect || (ai !== "claude" && mine.connectNew)) || (ai === "claude" && !mine.connect?.claude)) return false;
  const b = BOTH[ai], there = answers(mine, ai), runs = there || !on || CONNECT_RUNS_ON.includes(on);
  const not = ai === "antigravity" && !there ? "Not yet: Qixi Connect can't hold Antigravity to Qixi's tools alone." : undefined;
  return {
    id: CONNECT_ID[ai], title: `${b.with}, in Qixi's chat`, short: b.short, does: { connect: ai }, ...(not ? { not } : { phone: YES, off: NO }),
    ...(ai === "codex" && runs && (on || there) ? { recommended: true as const } : {}),
    words: not ?? `${b.is} Through Qixi Connect you chat in Qixi, also from your phone, while the computer is on.${there ? "" : runs ? ` For ${CONNECT_SYSTEMS}.` : ` Only for ${CONNECT_SYSTEMS} for now.`}`,
  };
}
const ownWindow = (ai: ConnectAi): Way => {
  const b = BOTH[ai], name = CONNECT_AIS[ai];
  return { id: b.own, title: `${b.with}, in ${name}'s window`, short: b.short, words: `${b.is} You chat there, and it works in Qixi.`, does: { program: name, inside: name }, ...(b.ownPhone ? { phone: b.ownPhone } : {}), off: NO };
};
/** Both, with Connect first where it runs. */
function both(mine: AiMine, ai: ConnectAi, on: System | undefined): Way[] {
  if (!mine.programs) return [];
  const chat = inChat(mine, ai, on), own = ownWindow(ai);
  return !chat ? [own] : chat.not || (on && !CONNECT_RUNS_ON.includes(on) && !answers(mine, ai)) ? [own, chat] : [chat, own];
}

/** `phone`: the page is on one, so what needs no computer comes first. */
export function makers(mine: AiMine, o: { phone: boolean; system?: System | undefined }): Maker[] {
  const local = isLocal(mine), own = !!mine.programs;
  // Its owner may look from another device.
  const here = local ? "this computer" : "Qixi's own computer";
  const all: { id: MakerId; name: string; ways: (Way | false)[] }[] = [
    { id: "gemini", name: "Gemini", ways: [
      key("key", "With a free Google key", "gemini", "a free Google key", "Free, a small amount each day."),
      ...both(mine, "antigravity", o.system),
    ] },
    { id: "chatgpt", name: "ChatGPT", ways: [
      ...both(mine, "codex", o.system),
      key("key", "With an OpenAI key", "openai", "an OpenAI key", "You pay OpenAI for what you use."),
    ] },
    { id: "claude", name: "Claude", ways: [
      ...both(mine, "claude", o.system),
      key("key", "With an Anthropic key", "anthropic", "an Anthropic key", "You pay Anthropic for what you use."),
    ] },
    { id: "copilot", name: "GitHub Copilot", ways: [own && program("copilot", "With Copilot on my computer", "GitHub Copilot", "Copilot", "Copilot on your computer", "GitHub's program for your computer.")] },
    { id: "another", name: "Another AI", ways: [
      mine.computer && !mine.hosted && { id: "local", title: `A model on ${here}`, short: `a model on ${here}`, words: "Ollama, llama.cpp, LM Studio and others. Nothing you write leaves that computer.", does: { local: true }, phone: YES, off: { yes: false, more: ": it is Qixi's" } },
      mine.computer && !!mine.hosted && { id: "local", title: "Local AI on server", short: "a local AI on the server", words: "Ollama, llama.cpp and others, running on the server itself. Only a server admin can set it up; others can use it once you open it to them.", does: { local: true }, phone: YES, off: YES },
      own && program("program", "Another program on my computer", "Your program", "the program", "another program on your computer", "Any agent that can use tools (MCP)."),
      key("service", "A service with a key", "service", "a service with a key", "Any service that works the way OpenAI's does."),
    ] },
  ];
  return all.flatMap(({ id, name, ways }) => {
    // The marks say something only where Qixi is another computer than the person's.
    const w = ways.filter((x) => x !== false).map(({ phone, off, ...x }): Way => (local ? x : { ...x, ...(phone ? { phone } : {}), ...(off ? { off } : {}) }));
    if (!w.length) return [];
    if (o.phone) w.sort((a, b) => Number("key" in b.does) - Number("key" in a.does));
    const line = [...new Set(w.map((x) => x.short))].join(", or "); // The two ways of one program are one there.
    return [{ id, name, ways: w, line: line[0]!.toUpperCase() + line.slice(1) }];
  });
}

/** The computer a browser runs on, from what it says of itself; undefined: a phone, a tablet, or it can't be told. */
export function systemOf(n: { userAgent: string; platform?: string }, touch: boolean): System | undefined {
  if (touch || /Android|iPhone|iPad|CrOS/.test(n.userAgent)) return undefined;
  const s = `${n.platform ?? ""} ${n.userAgent}`;
  return /Win/.test(s) ? "windows" : /Mac/.test(s) ? "mac" : /Linux/.test(s) ? "linux" : undefined;
}
