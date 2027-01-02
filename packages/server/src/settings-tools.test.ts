/**
 * Agents change any setting when asked (batch 29 f3, Zhinü D0498), through the tool on a real session:
 * set_preference with no arguments lists every Settings row; talkSend and symbolStyle change the person's prefs;
 * cellSymbolStyle is one undoable command with the agent's provenance; theme and keyStrip go as a `local` event to
 * every window of the person the agent acts for, and to nobody else's; and the "turn on the grid" eval.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, librariesOf, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const ann: Actor = { kind: "human", id: "Ann" };
const agent: Actor = { kind: "agent", id: "settings-agent", model: "claude-opus-5-5", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });
const run = async (c: SessionClient, args: unknown) => {
  const r = await runTool("set_preference", args, ctxOf(c));
  if (r.isError) throw new Error(r.text);
  return r.text;
};

describe("set_preference, the one entry point for settings (D0498)", () => {
  it("with no arguments lists every Settings row, its value and the tool that changes it", async () => {
    const person = await connect(ben);
    const bot = await connect(agent);
    await person.call("prefs.set", { prefs: { gridBackground: { layout: true } } });
    const list = await run(bot, {});
    for (const row of ["Drag on empty space selects", "Grid background: schematic off, layout on", "Page", "Pin ends", "Markdown", "Simulation runs", "Symbol style", "This cell's style", "Agent changes", "Agents' drawings", "Talking while drawing", "Theme", "Key strip", "Keys", "Breaks", "Every add-on", "Chat model, images and voice", "Knowledge base, Who you are"]) expect(list).toContain(row);
    for (const tool of ["set_hotkey", "companion_settings", "request_feature", 'open_tab tab "settings" section "chat"']) expect(list).toContain(tool);
    bot.close();
    person.close();
  });

  it("its description names the rows in the page's words", async () => {
    const { TOOLS } = await import("@zhinu/agent");
    const d = TOOLS.find((t) => t.name === "set_preference")!.description;
    expect(d).toMatch(/^Settings \(the Settings page/);
    for (const w of ["grid", "theme", "dark mode", "key strip", "symbol style", "this cell's style", "talking while drawing", "request_feature", "companion_settings", "set_hotkey"]) expect(d.toLowerCase()).toContain(w);
  });

  it("talkSend and symbolStyle change the person's prefs; JIS and GB are stored as IEC; a style patch keeps the rest", async () => {
    const bot = await connect(agent);
    await run(bot, { talkSend: "review" });
    expect((await bot.call("prefs.get", {})).talkSend).toBe("review");
    // See-through chat on a phone, window by window; a name that isn't one is refused.
    await run(bot, { clearTalk: ["3d", "schematic"], phoneMic: true });
    expect(await bot.call("prefs.get", {})).toMatchObject({ clearTalk: ["schematic", "3d"], phoneMic: true });
    await expect(bot.call("prefs.set", { prefs: { clearTalk: ["walls"] as never } })).rejects.toThrow(/clearTalk is a list of: schematic/);
    await run(bot, { clearTalk: [] });
    expect((await bot.call("prefs.get", {})).clearTalk).toEqual([]);
    await run(bot, { symbolStyle: { rails: "bar" } });
    expect(await run(bot, { symbolStyle: { symbols: "jis", parts: { resistor: "ansi" } } })).toMatch(/symbolStyle = IEC, bar, resistors ANSI/);
    expect((await bot.call("prefs.get", {})).symbolStyle).toEqual({ rails: "bar", symbols: "iec", parts: { resistor: "ansi" } });
    await run(bot, { symbolStyle: { parts: { resistor: "same" } } });
    expect((await bot.call("prefs.get", {})).symbolStyle).toEqual({ rails: "bar", symbols: "iec", parts: {} });
    // The grid, as Ben asked in chat (2026-12-08): both views.
    await run(bot, { gridBackground: { schematic: true, layout: true } });
    expect((await bot.call("prefs.get", {})).gridBackground).toEqual({ schematic: true, layout: true });
    bot.close();
  });

  it("cellSymbolStyle is one undoable command on the open cell, marked as the agent's", async () => {
    const person = await connect(ben);
    await person.call("cell.open", { id: "fixture/rc_filter" });
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "fixture/rc_filter" });
    const txns: { actor: Actor; kind: string }[] = [];
    person.on("txn", (t) => txns.push(t));
    expect(await run(bot, { cellSymbolStyle: { symbols: "gb" } })).toMatch(/this cell's style \(.*\) = IEC.*one undo step/);
    const style = async () => librariesOf((await bot.call("state.get", {}))!.project).style;
    expect(await style()).toEqual({ symbols: "iec" });
    await expect.poll(() => txns.length).toBeGreaterThan(0);
    expect(txns.at(-1)!.actor).toMatchObject({ kind: "agent", model: "claude-opus-5-5" });
    await bot.call("undo", {});
    expect(await style()).toBeUndefined();
    // Nothing to set is refused (it used to switch and adopt with an empty style); so is an unknown part kind.
    await expect(run(bot, { cellSymbolStyle: {} })).rejects.toThrow(/needs symbols, rails or parts/);
    await expect(run(bot, { cellSymbolStyle: { parts: { diode: "iec" } } })).rejects.toThrow(/resistor, potentiometer, capacitor/);
    // Review b29: dropping the cell's own style redraws its parts in the asking person's own style (Ben: IEC), not
    // the default ANSI, in one undo step.
    const resistors = async () => Object.values((await bot.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols.map((x) => x.libId)).filter((l) => /^Zhinu_Generic:R(_|$)/.test(l));
    await bot.call("prefs.set", { prefs: { symbolStyle: { symbols: "iec" } } });
    await run(bot, { cellSymbolStyle: { symbols: "ansi" } });
    expect(await style()).toEqual({ symbols: "ansi" });
    expect((await resistors()).length).toBeGreaterThan(0);
    expect(new Set(await resistors())).toEqual(new Set(["Zhinu_Generic:R"]));
    expect(await run(bot, { cellSymbolStyle: { clear: true } })).toMatch(/each person's own; its parts redrawn in the person's \(IEC/);
    expect(await style()).toBeUndefined();
    expect(new Set(await resistors())).toEqual(new Set(["Zhinu_Generic:R_IEC"]));
    await bot.call("undo", {});
    expect(await style()).toEqual({ symbols: "ansi" });
    expect(new Set(await resistors())).toEqual(new Set(["Zhinu_Generic:R"]));
    await bot.call("prefs.set", { prefs: { symbolStyle: {} } });
    bot.close();
    person.close();
  });

  it("theme and keyStrip reach every window of the person the agent acts for, not anyone else's", async () => {
    const w1 = await connect(ben);
    const w2 = await connect(ben); // a second window (or Niulang), on no cell
    await w1.call("cell.open", { id: "fixture/rc_filter" });
    const other = await connect(ann);
    const got: Record<string, unknown[]> = { w1: [], w2: [], other: [] };
    w1.on("local", (d) => got.w1!.push(d));
    w2.on("local", (d) => got.w2!.push(d));
    other.on("local", (d) => got.other!.push(d));
    const bot = await connect(agent);
    expect(await run(bot, { theme: "dark", keyStrip: "hidden", clock: "24" })).toMatch(/theme = dark, key strip hidden, clock = 24 \(sent to 2 windows/);
    await expect.poll(() => got.w1!.length + got.w2!.length).toBe(2);
    expect(got.w1![0]).toMatchObject({ theme: "dark", keyStrip: false, clock: "24", by: { kind: "agent", model: "claude-opus-5-5" } });
    expect(got.w2![0]).toMatchObject({ theme: "dark", keyStrip: false });
    expect(got.other).toEqual([]);
    // The view cube, per kind of screen (batch 50 item 16).
    expect(await run(bot, { viewCube: ["hidden on phones", "shown on computers"] })).toMatch(/view cube hidden on phones, shown on computers \(sent to 2 windows/);
    await expect.poll(() => got.w1!.at(-1)).toMatchObject({ viewCube: { phone: false, computer: true } });
    await expect(bot.call("view.setLocal", { viewCube: { tablet: true } } as never)).rejects.toThrow(/viewCube is/);
    // An agent acting for nobody reaches nobody's windows (not everyone's): refused, as its prefs are.
    const nobodys = await connect({ kind: "agent", id: "loose-agent", model: "test-model", provider: "vitest (not an AI)" } as Actor);
    // The language of the interface (Qixi Q0560) goes the same way.
    expect(await run(bot, { language: "zh-CN" })).toMatch(/language = zh-CN \(sent to 2 windows/);
    expect(got.w1!.at(-1)).toMatchObject({ language: "zh-CN" });
    await expect(bot.call("view.setLocal", { language: "de" } as never)).rejects.toThrow(/language is/);
    await expect(nobodys.call("view.setLocal", { theme: "dark" })).rejects.toThrow(/no preferences/);
    nobodys.close();
    // Checked like any request from an untrusted client.
    await expect(bot.call("view.setLocal", { theme: "purple" } as never)).rejects.toThrow(/theme is/);
    await expect(bot.call("view.setLocal", {} as never)).rejects.toThrow(/needs theme/);
    // Nobody of Ben's open: said, not claimed.
    w1.close();
    w2.close();
    await expect.poll(async () => (await bot.call("view.setLocal", { theme: "light" })).delivered).toBe(0);
    expect(await run(bot, { theme: "light" })).toMatch(/not applied, no window of the person is open/);
    bot.close();
    other.close();
  });
});

describe("the settings eval (D0498)", () => {
  it("'turn on the grid' passes with set_preference and fails with an answer that says it can't", async () => {
    const { readCases, recordedModel, runEvals } = await import("./agent-eval.ts");
    const cases = readCases().filter((c) => c.id === "turn-on-grid");
    expect(cases).toHaveLength(1);
    const actor: Actor = { kind: "agent", id: "eval-recorded", model: "recorded reply", provider: "fixtures (not an AI)", onBehalfOf: "eval" };
    const good = await runEvals({ cases, model: recordedModel(), actor });
    expect(good[0]).toMatchObject({ pass: true, misses: [], tools: ["set_preference"] });
    const bad = await runEvals({ cases, model: recordedModel({ "turn-on-grid": [[{ text: "Sorry, I can't turn on the grid: there's no setting for it in my tools." }]] }), actor });
    expect(bad[0]!.pass).toBe(false);
    expect(bad[0]!.misses.join("; ")).toMatch(/set_preference not called.*says it can't/);
    // Listing the settings and saying "done" isn't turning the grid on; nor is one view of the two.
    const listed = await runEvals({ cases, model: recordedModel({ "turn-on-grid": [[{ tool: "set_preference", args: {} }, { text: "Done." }]] }), actor });
    expect(listed[0]!.misses.join("; ")).toMatch(/set_preference not called with \{"gridBackground"/);
    const one = await runEvals({ cases, model: recordedModel({ "turn-on-grid": [[{ tool: "set_preference", args: { gridBackground: { schematic: true } } }, { text: "Done." }]] }), actor });
    expect(one[0]!.pass).toBe(false);
    // The other ways of giving up.
    const { scoreEval } = await import("@zhinu/agent");
    for (const text of ["That's not possible from here.", "I don't have a way to change that.", "The grid isn't supported.", "I can not do that."]) expect(scoreEval(cases[0]!, { text, tools: [] }).misses).toContain("the text says it can't");
  }, 120_000);
});
