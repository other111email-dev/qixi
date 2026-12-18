/** The proposals card's wording and what a pending proposal shows (D0041, D0162). */
import type { Proposal } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { agentName, agentNames, changeGroups, countsText, deltaPrims, isBig, kindCountsText, pendingOf } from "./proposal-view.ts";

const lib = { libId: "Conn:H", pins: [], graphics: [] } as never;
const change = (seq: number, objects: Proposal["changes"][number]["objects"], status: "pending" | "accepted" = "pending") => ({ seq, summary: [`change ${seq}`], objects, junctions: [], decision: { status } });
const wire = (uuid: string, x: number) => ({ uuid, a: { x, y: 0 }, b: { x: x + 10, y: 0 } });

describe("pendingOf", () => {
  const proposals: Record<string, Proposal> = {
    p: {
      uuid: "p", title: "t", agent: "claude-code-ee2dafe1",
      changes: [
        change(1, [{ sheet: "r", kind: "symbol", uuid: "J7", before: { at: { x: 0, y: 0 }, libId: "Conn:H", annotations: [{ reference: "J7" }] }, after: null }]),
        change(2, [{ sheet: "r", kind: "wire", uuid: "w1", before: null, after: wire("w1", 0) }, { sheet: "r", kind: "wire", uuid: "w2", before: wire("w2", 0), after: wire("w2", 5) }]),
        change(3, [{ sheet: "r", kind: "wire", uuid: "w2", before: wire("w2", 5), after: wire("w2", 9) }]),
        change(4, [{ sheet: "r", kind: "wire", uuid: "w3", before: null, after: wire("w3", 0) }]),
        change(5, [{ sheet: "r", kind: "wire", uuid: "w3", before: wire("w3", 0), after: null }]),
        change(6, [{ sheet: "r", kind: "wire", uuid: "old", before: null, after: wire("old", 0) }], "accepted"),
      ],
    },
  };
  const p = pendingOf(proposals);
  it("counts changes and objects apart", () => {
    expect(p.count).toBe(5);
    expect([...p.added]).toEqual(["w1"]);
    expect([...p.changed.keys()]).toEqual(["w2"]);
    expect(p.removed.map((o) => o.uuid)).toEqual(["J7"]);
    expect(countsText(p)).toBe("5 changes: 1 added, 1 changed, 1 removed");
  });
  it("a thing changed twice ghosts where it first was", () => {
    expect((p.changed.get("w2")!.before as { a: { x: number } }).a.x).toBe(0);
  });
  it("lists each pending change with what it touches", () => {
    expect(p.items.map((i) => i.uuids)).toEqual([["J7"], ["w1", "w2"], ["w2"], ["w3"], ["w3"]]);
  });
});

describe("countsText", () => {
  it("leaves out what is zero", () => {
    expect(countsText({ count: 8, added: new Set(Array.from({ length: 10 }, (_, i) => String(i))), changed: new Map(), removed: [] })).toBe("8 changes: 10 added");
    expect(countsText({ count: 1, added: new Set(), changed: new Map(), removed: [] })).toBe("1 change");
  });
});

describe("agentName", () => {
  it("names the chat's Claude readably, not by session id", () => {
    const a = { kind: "agent" as const, id: "claude-code-ee2dafe1", model: "claude-opus-5-5", provider: "anthropic (cloud) via Claude Code, Zhinü chat" };
    expect(agentName(a.id, a)).toBe("Claude (chat)");
    const b = { ...a, id: "claude-code-b988e492" };
    expect(agentNames([a.id, b.id], new Map([[a.id, a], [b.id, b]]))).toBe("Claude (chat)");
  });
  it("other agents by their model, else the client", () => {
    expect(agentName("e2e-agent", { kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)" })).toBe("test-model");
    expect(agentName("x", { kind: "agent", id: "x", model: "qwen3-coder", provider: "http://localhost:11434 (local, OpenAI-compatible) via Zhinü chat" })).toBe("qwen3-coder (chat)");
    expect(agentName("claude-code-ee2dafe1")).toBe("Claude Code");
    expect(agentName("claude-code-ee2dafe1", { kind: "agent", id: "claude-code-ee2dafe1", model: "unknown", provider: "claude-code (model not reported)" })).toBe("Claude Code");
  });
});

describe("deltaPrims", () => {
  it("a removed wire is one line; a part without its library draws nothing", () => {
    const o = { sheet: "r", kind: "wire" as const, uuid: "w", before: wire("w", 0), after: null };
    expect(deltaPrims(o, o.before, undefined, false)).toHaveLength(1);
    const s = { sheet: "r", kind: "symbol" as const, uuid: "J", before: { at: { x: 0, y: 0 }, libId: "Missing" }, after: null };
    expect(deltaPrims(s, s.before, { libSymbols: { "Conn:H": lib } } as never, false)).toEqual([]);
  });
});

describe("a big proposal, grouped by kind (D0191)", () => {
  const part = (uuid: string, ref: string, value: string) => ({ sheet: "r", kind: "symbol" as const, uuid, before: null, after: { at: { x: 0, y: 0 }, libId: `Device:${value}`, fields: { Reference: ref, Value: value }, annotations: [{ reference: ref }] } });
  const objs = [
    ...Array.from({ length: 12 }, (_, i) => part(`s${i}`, `R${12 - i}`, "R")),
    part("bat", "BAT1", "Battery"),
    ...Array.from({ length: 7 }, (_, i) => ({ sheet: "r", kind: "wire" as const, uuid: `w${i}`, before: null, after: wire(`w${i}`, i) })),
    { sheet: "r", kind: "label" as const, uuid: "l", before: null, after: { at: { x: 0, y: 0 }, text: "VIN", kind: "global" } },
  ];
  const p = pendingOf({ p: { uuid: "p", title: "t", agent: "a", changes: [change(1, objs)] } });
  it("is big, and the header counts by kind", () => {
    expect(isBig(p)).toBe(true);
    expect(kindCountsText(p)).toBe("13 parts, 7 wires, 1 label");
  });
  it("one short line per object, parts in designator order, library id on hover", () => {
    const g = changeGroups(p);
    expect(g.map((x) => [x.name, x.lines.length])).toEqual([["Parts", 13], ["Wires", 7], ["Labels", 1]]);
    expect(g[0]!.lines.slice(0, 3).map((l) => l.text)).toEqual(["BAT1 Battery", "R1 R", "R2 R"]);
    expect(g[0]!.lines[0]!.title).toBe("Device:Battery");
    expect(g[0]!.lines[0]!.uuids).toEqual(["bat"]);
    expect(g[1]!.lines[0]!.text).toBe("(0, 0)→(10, 0)");
    expect(g[2]!.lines[0]).toMatchObject({ text: "VIN", title: "global label", mark: "+" });
    expect(g[0]!.uuids).toHaveLength(13);
  });
  it("names changes and removals apart", () => {
    const q = pendingOf({ p: { uuid: "p", title: "t", agent: "a", changes: [change(1, objs), change(2, [{ sheet: "r", kind: "wire", uuid: "x", before: wire("x", 0), after: null }])] } });
    expect(kindCountsText(q)).toBe("added 13 parts, 7 wires, 1 label · 1 removed");
    expect(changeGroups(q)[1]!.lines.at(-1)).toMatchObject({ mark: "−", uuids: ["x"] });
  });
  it("a few small changes stay as they are", () => {
    expect(isBig(pendingOf({ p: { uuid: "p", title: "t", agent: "a", changes: [change(1, objs.slice(0, 2)), change(2, objs.slice(13, 15))] } }))).toBe(false);
  });
});
