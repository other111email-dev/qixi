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

it("where the server doesn't offer Connect, Codex has its own window; in a new browser both are there", () => {
  expect(ways(guest(), "chatgpt").map((w) => w.id)).toEqual(["codex-window", "key"]);
  expect(ways(guest({ connectNew: true }), "chatgpt").map((w) => w.id)).toEqual(["codex", "codex-window", "key"]);
});

it("the marks say what each way can do", () => {
  const m = guest({ connect: CONNECT });
  expect(ways(m, "gemini").map(marks)).toEqual([[true, true, ""], [true, false, ", in Google's Antigravity app"], [undefined, undefined, ""]]);
  expect(ways(m, "claude").map(marks)).toEqual([[true, false, ", in the Claude app"], [true, true, ""]]);
  expect(ways(m, "copilot").map(marks)).toEqual([[false, false, ""]]);
  expect(ways(m, "another").map(marks)).toEqual([[false, false, ""], [true, true, ""]]);
});

it("the three programs are offered both ways, in the same words", () => {
  const m = guest({ connect: { ...CONNECT, claude: true } }), of = (id: string) => ways(m, id, { phone: false, system: "linux" }).filter((w) => !("key" in w.does));
  expect(["chatgpt", "claude", "gemini"].map((id) => of(id).map((w) => w.title))).toEqual([
    ["With my ChatGPT plan, in Qixi's chat", "With my ChatGPT plan, in Codex's window"],
    ["With my Claude plan, in Qixi's chat", "With my Claude plan, in Claude Code's window"],
    ["With my Google account, in Antigravity's window", "With my Google account, in Qixi's chat"],
  ]);
  const said = (id: string, k: number) => of(id)[k]!.words.replace(/^.*? is \w+'s program for your computer\. /, "");
  expect(said("chatgpt", 0)).toBe(said("claude", 0));
  expect([said("chatgpt", 1), said("claude", 1), said("gemini", 0)]).toEqual(Array(3).fill("You chat there, and it works in Qixi."));
  // Nothing is said of a phone and Codex's window: it isn't settled.
  expect([of("chatgpt")[1]!, of("claude")[1]!, of("gemini")[0]!].map(marks)).toEqual([[undefined, false, ""], [true, false, ", in the Claude app"], [true, false, ", in Google's Antigravity app"]]);
});

it("Connect comes first and is recommended where it runs; elsewhere the own window comes first and the other says why", () => {
  const codex = (system?: "linux" | "windows" | "mac", c: Partial<NonNullable<AiMine["connect"]>> = {}) => ways(guest({ connect: { ...CONNECT, ...c } }), "chatgpt", { phone: false, system });
  const short = (l: ReturnType<typeof codex>) => l.map((w) => [w.id, !!w.recommended]);
  expect(CONNECT_RUNS_ON).toEqual(["linux"]);
  expect(short(codex("linux"))).toEqual([["codex", true], ["codex-window", false], ["key", false]]);
  for (const s of ["windows", "mac"] as const) {
    expect(short(codex(s))).toEqual([["codex-window", false], ["codex", false], ["key", false]]);
    expect(codex(s)[1]!.words).toContain("Only for Linux for now");
  }
  expect(short(codex())).toEqual([["codex", false], ["codex-window", false], ["key", false]]); // Which computer isn't known.
  // The page is on another computer than the one that answers.
  expect(short(codex("windows", { has: true, connected: true, ais: [{ ai: "codex", state: "ready" }] }))[0]).toEqual(["codex", true]);
});

it("Claude Code in Qixi's chat only where the server offers it to this person, and recommended to nobody (Q0470)", () => {
  const ids = (m: AiMine, system?: "linux" | "windows" | "mac") => ways(m, "claude", { phone: false, system }).map((w) => w.id), offered = guest({ connect: { ...CONNECT, claude: true } });
  for (const m of [guest(), guest({ connect: CONNECT }), guest({ connectNew: true })]) expect(ids(m, "linux")).toEqual(["claude-code", "key"]);
  expect([ids(offered, "linux"), ids(offered)]).toEqual([["claude-connect", "claude-code", "key"], ["claude-connect", "claude-code", "key"]]);
  expect(ids(offered, "windows")).toEqual(["claude-code", "claude-connect", "key"]);
  expect(marks(ways(offered, "claude", { phone: false, system: "linux" })[0]!)).toEqual([true, false, ""]);
  const there = guest({ connect: { has: true, connected: true, claude: true, ais: [{ ai: "claude", state: "ready" }] } });
  expect([offered, there].flatMap((m) => ways(m, "claude", { phone: false, system: "linux" })).some((w) => w.recommended)).toBe(false);
});

it("Antigravity in Qixi's chat says why not, until a computer of theirs answers with it", () => {
  const chat = (m: AiMine) => ways(m, "gemini", { phone: false, system: "linux" }).find((w) => w.id === "antigravity-connect");
  expect(chat(guest())).toBeUndefined();
  expect(chat(guest({ connect: CONNECT }))).toMatchObject({ not: expect.stringContaining("Not yet") });
  const on = chat(guest({ connect: { has: true, connected: true, ais: [{ ai: "antigravity", state: "ready" }] } }))!;
  expect([on.not, on.recommended, on.phone?.yes]).toEqual([undefined, undefined, true]);
});

it("on a phone what needs no computer comes first", () => {
  const m = guest({ connect: CONNECT });
  expect(ways(m, "claude", { phone: true }).map((w) => w.id)).toEqual(["key", "claude-code"]);
  expect(ways(m, "chatgpt", { phone: true }).map((w) => w.id)).toEqual(["key", "codex", "codex-window"]);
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
  // Until Connect runs on Windows and Mac the line is Linux's there too (Q0480): "Show the setup here anyway" is for another computer.
  for (const on of ["windows", "mac"] as const) expect(connectStep(at, "abcde-fghjk", hash, on, "f".repeat(64)).line).toBe(connectStep(at, "abcde-fghjk", hash).line);
});
