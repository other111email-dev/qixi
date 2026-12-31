/** What "Add an AI" offers to whom (Q0320). */
import type { AiMine } from "@zhinu/core";
import { expect, it } from "vitest";
import { connectStep } from "./connect-line.ts";
import { CONNECT_RUNS_ON, isOpenAi, makers, systemOf } from "./ways.ts";

const CONNECT = { has: false, connected: false, ais: [] };
/** Somebody signed in to a server, who isn't its admin. */
const guest = (o: Partial<AiMine> = {}): AiMine => ({ choice: "none", server: [], own: {}, computer: false, hosted: true, programs: true, ready: false, ...o });
const local: AiMine = { choice: "computer", server: [], own: {}, computer: true, ready: false };
const lines = (m: AiMine, o: Parameters<typeof makers>[1] = { phone: false }) => Object.fromEntries(makers(m, o).map((x) => [x.name, x.line]));
const ways = (m: AiMine, id: string, o: Parameters<typeof makers>[1] = { phone: false }) => makers(m, o).find((x) => x.id === id)!.ways;
const marks = (w: { phone?: { yes: boolean; more?: string }; off?: { yes: boolean } }) => [w.phone?.yes, w.off?.yes, w.phone?.more ?? ""];

it("the names people know, with what each means", () => {
  expect(lines(guest({ connect: CONNECT }))).toEqual({
    Gemini: "A free Google key, or Antigravity on your computer",
    ChatGPT: "Your plan through Codex, or an OpenAI key",
    Claude: "Your plan through Claude Code, or an Anthropic key",
    "GitHub Copilot": "Copilot on your computer",
    "Another AI": "Another program on your computer, or a service with a key",
  });
});

it("where the server doesn't offer Connect, ChatGPT is the key alone; in a new browser it is still there", () => {
  expect(lines(guest())["ChatGPT"]).toBe("An OpenAI key");
  expect(ways(guest(), "chatgpt").map((w) => w.id)).toEqual(["key"]);
  expect(ways(guest({ connectNew: true }), "chatgpt").map((w) => w.id)).toEqual(["codex", "key"]);
});

it("the marks say what each way can do", () => {
  const m = guest({ connect: CONNECT });
  expect(ways(m, "gemini").map(marks)).toEqual([[true, true, ""], [false, false, ""]]);
  expect(ways(m, "claude").map(marks)).toEqual([[true, false, ", in the Claude app"], [true, true, ""]]);
  expect(ways(m, "copilot").map(marks)).toEqual([[false, false, ""]]);
  expect(ways(m, "another").map(marks)).toEqual([[false, false, ""], [true, true, ""]]);
});

it("Codex: in Qixi's chat where Connect runs, else in its own window", () => {
  const codex = (system?: "linux" | "windows" | "mac") => ways(guest({ connect: CONNECT }), "chatgpt", { phone: false, system })[0]!;
  expect(CONNECT_RUNS_ON).toEqual(["linux"]);
  expect(marks(codex("linux"))).toEqual([true, false, ""]);
  expect(codex("linux").words).toContain("You chat in Qixi, also from your phone");
  for (const s of ["windows", "mac"] as const) {
    expect(marks(codex(s))).toEqual([false, false, ""]);
    expect(codex(s).words).toContain("in its own window");
  }
  expect(marks(codex())).toEqual([true, false, ", if your computer has Linux"]);
});

it("Claude Code in Qixi's chat only where the server offers it to this person, and where Connect runs (Q0470)", () => {
  const ids = (m: AiMine, system?: "linux" | "windows" | "mac") => ways(m, "claude", { phone: false, system }).map((w) => w.id), offered = guest({ connect: { ...CONNECT, claude: true } });
  expect(ids(guest({ connect: CONNECT }), "linux")).toEqual(["claude-code", "key"]);
  expect([ids(offered, "linux"), ids(offered)]).toEqual([["claude-connect", "claude-code", "key"], ["claude-connect", "claude-code", "key"]]);
  expect([ids(offered, "windows"), ids(offered, "mac")]).toEqual([["claude-code", "key"], ["claude-code", "key"]]);
  expect(marks(ways(offered, "claude", { phone: false, system: "linux" })[0]!)).toEqual([true, false, ""]);
});

it("on a phone what needs no computer comes first", () => {
  const m = guest({ connect: CONNECT });
  expect(ways(m, "claude", { phone: true }).map((w) => w.id)).toEqual(["key", "claude-code"]);
  expect(ways(m, "chatgpt", { phone: true }).map((w) => w.id)).toEqual(["key", "codex"]);
  expect(ways(m, "another", { phone: true }).map((w) => w.id)).toEqual(["service", "program"]);
});

it("a Qixi on one's own computer: keys and its own models, no programs with a code, and no marks about another computer", () => {
  expect(lines(local)).toEqual({ Gemini: "A free Google key", ChatGPT: "An OpenAI key", Claude: "An Anthropic key", "Another AI": "A model on this computer, or a service with a key" });
  expect(makers(local, { phone: false }).flatMap((m) => m.ways).some((w) => w.phone || w.off)).toBe(false);
  // The admin of a server isn't at its computer.
  expect(ways(guest({ computer: true }), "another").map((w) => w.title)).toEqual(["Local AI on server", "Another program on my computer", "A service with a key"]);
  // Nobody else can set one up there.
  expect(ways(guest(), "another").map((w) => w.id)).toEqual(["program", "service"]);
});

it("which computer a browser is on, or that it has to be asked", () => {
  const ua = (s: string) => `Mozilla/5.0 (${s}) AppleWebKit/537.36`;
  expect(systemOf({ userAgent: ua("X11; Linux x86_64"), platform: "Linux x86_64" }, false)).toBe("linux");
  expect(systemOf({ userAgent: ua("Windows NT 10.0; Win64; x64"), platform: "Win32" }, false)).toBe("windows");
  expect(systemOf({ userAgent: ua("Macintosh; Intel Mac OS X 10_15_7"), platform: "MacIntel" }, false)).toBe("mac");
  expect(systemOf({ userAgent: ua("Macintosh; Intel Mac OS X 10_15_7"), platform: "MacIntel" }, true)).toBeUndefined(); // an iPad says so too
  expect(systemOf({ userAgent: ua("Linux; Android 16; Pixel 9"), platform: "Linux armv8l" }, false)).toBeUndefined();
  expect(systemOf({ userAgent: ua("X11; CrOS x86_64 1"), platform: "Linux x86_64" }, false)).toBeUndefined();
});

it("an OpenAI key is known by its address, and a line for the terminal is whole or not there", () => {
  expect([isOpenAi("https://api.openai.com/v1/"), isOpenAi("https://api.openai.com.evil.example/v1"), isOpenAi(undefined)]).toEqual([true, false, false]);
  const at = "https://qixi.example/k/ab", hash = "a".repeat(64), have = `${at}/computer#abcde-fghjk`;
  expect(connectStep(at, "abcde-fghjk", undefined)).toEqual({ line: undefined, have });
  expect(connectStep(at, "abcde-fghjk", hash).line).toContain(`QIXI_CONNECT_LINE='${have}'`);
  expect(connectStep("https://qixi.example/a'b", "abcde-fghjk", hash).line).toBeUndefined();
});
