/**
 * What "Add an AI" offers to whom (Qixi Q0320): the AIs by the names people know, the ways to each, and what each way can do.
 * From what the server says of this person (`ai.mine`) alone, so that nothing is offered here that it would refuse. No React.
 */
import type { AiMine, AiOwnKind } from "@zhinu/core";

export type MakerId = "gemini" | "chatgpt" | "claude" | "copilot" | "another";
export type System = "linux" | "windows" | "mac";
export const SYSTEMS: readonly { id: System; name: string }[] = [{ id: "windows", name: "Windows" }, { id: "mac", name: "Mac" }, { id: "linux", name: "Linux" }];
/** Where Qixi Connect runs (Q0271; apps/connect/src/wall.ts, `wallWorks`). On the others Codex is told about Qixi by the setup message, as Claude Code is. The one place to change once it runs there. */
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
  does: { key: KeyOf } | { program: string; /** "Step 2, in …" */ inside: string } | { codex: true } | { claude: true } | { local: true };
  phone?: Mark;
  off?: Mark;
}
export interface Maker { id: MakerId; name: string; line: string; ways: Way[] }

/** Its service, as Qixi reaches it: https://platform.openai.com/docs/api-reference (the base of every address there). */
export const OPENAI = "https://api.openai.com/v1";
export const isOpenAi = (baseUrl: string | undefined): boolean => baseUrl?.replace(/\/+$/, "") === OPENAI;
export const ownKind = (k: KeyOf): AiOwnKind => (k === "gemini" ? "gemini" : k === "anthropic" ? "anthropic" : "compat");

/** Anthropic documents it (https://code.claude.com/docs/en/remote-control); nobody has tried it with Qixi. All that is said of it is in these three lines. */
export const CLAUDE_WORDS = "You chat in Claude Code's window, or in the Claude app on your phone, and it draws in Qixi.";
export const CLAUDE_PHONE = ", in the Claude app";
export const CLAUDE_PHONE_HOW = "For your phone, type /remote-control there once, then open the Claude app.";

/** A Qixi that runs on the computer its person sits at, for them alone: no phone, no "computer off", no programs with a key. */
export const isLocal = (m: Pick<AiMine, "computer" | "hosted" | "programs">): boolean => m.computer && !m.hosted && !m.programs;

const YES: Mark = { yes: true }, NO: Mark = { yes: false };
const program = (id: string, title: string, name: string, inside: string, short: string, what: string): Way => ({
  id, title, short, words: `${what} You chat in its own window, and it draws in Qixi.`, does: { program: name, inside }, phone: NO, off: NO,
});
const key = (id: string, title: string, of: KeyOf, short: string, words: string): Way => ({ id, title, short, words, does: { key: of }, phone: YES, off: YES });

/** With one's ChatGPT plan: in Qixi's chat where Qixi Connect runs, else as Claude Code. `on`: the computer it is for, once known. */
export function codexWay(on: System | undefined): Way {
  const connect = on !== undefined && CONNECT_RUNS_ON.includes(on), some = SYSTEMS.filter((s) => CONNECT_RUNS_ON.includes(s.id)).map((s) => s.name).join(" or ");
  return {
    id: "codex", title: "With my ChatGPT plan, through Codex", short: "your plan through Codex", does: { codex: true }, off: NO,
    words: `Codex is OpenAI's program for your computer. ${connect ? "You chat in Qixi, also from your phone, while the computer is on." : on ? "You chat in its own window, and it draws in Qixi." : `With ${some} you chat in Qixi, else in Codex's own window, and it draws in Qixi.`}`,
    phone: connect ? YES : on ? NO : { yes: true, more: `, if your computer has ${some}` },
  };
}

/** With one's Claude plan in Qixi's chat (Q0470): only where the server offers it to this person, and for a computer that Qixi Connect runs on. */
const claudeWay: Way = {
  id: "claude-connect", title: "With my Claude plan, in Qixi's chat", short: "your plan in Qixi's chat through Claude Code", does: { claude: true }, phone: { yes: true }, off: { yes: false },
  words: `Claude Code is Anthropic's program for your computer. You chat in Qixi, also from your phone, while the computer is on. For ${SYSTEMS.filter((s) => CONNECT_RUNS_ON.includes(s.id)).map((s) => s.name).join(" or ")}.`,
};

/** `phone`: the page is on one, so what needs no computer comes first. */
export function makers(mine: AiMine, o: { phone: boolean; system?: System | undefined }): Maker[] {
  const local = isLocal(mine), own = !!mine.programs;
  // Its owner may look from another device.
  const here = local ? "this computer" : "Qixi's own computer";
  const all: { id: MakerId; name: string; ways: (Way | false)[] }[] = [
    { id: "gemini", name: "Gemini", ways: [
      key("key", "With a free Google key", "gemini", "a free Google key", "Free, a small amount each day."),
      own && program("antigravity", "With Antigravity", "Antigravity", "Antigravity", "Antigravity on your computer", "Google's program for your computer."),
    ] },
    { id: "chatgpt", name: "ChatGPT", ways: [
      own && !!(mine.connect || mine.connectNew) && codexWay(o.system),
      key("key", "With an OpenAI key", "openai", "an OpenAI key", "You pay OpenAI for what you use."),
    ] },
    { id: "claude", name: "Claude", ways: [
      own && !!mine.connect?.claude && (!o.system || CONNECT_RUNS_ON.includes(o.system)) && claudeWay,
      own && {
        ...program("claude-code", "With my Claude plan, through Claude Code", "Claude Code", "Claude Code", "your plan through Claude Code", ""),
        words: `Claude Code is Anthropic's program for your computer. ${CLAUDE_WORDS}`,
        phone: { yes: true, more: CLAUDE_PHONE },
      },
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
    const line = w.map((x) => x.short).join(", or ");
    return [{ id, name, ways: w, line: line[0]!.toUpperCase() + line.slice(1) }];
  });
}

/** The computer a browser runs on, from what it says of itself; undefined: a phone, a tablet, or it can't be told. */
export function systemOf(n: { userAgent: string; platform?: string }, touch: boolean): System | undefined {
  if (touch || /Android|iPhone|iPad|CrOS/.test(n.userAgent)) return undefined;
  const s = `${n.platform ?? ""} ${n.userAgent}`;
  return /Win/.test(s) ? "windows" : /Mac/.test(s) ? "mac" : /Linux/.test(s) ? "linux" : undefined;
}
