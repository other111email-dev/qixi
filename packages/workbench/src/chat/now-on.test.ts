import { describe, expect, it } from "vitest";
import { PART_DONE } from "@zhinu/core";
import { savedItems } from "./Chat.tsx";
import { PART_DONE as here } from "./chat-store.ts";

const x = (q: string, where: { design?: string; item?: string; place?: string } = {}) => ({ question: q, answer: `re ${q}`, at: "2026-12-03T00:00:00Z", model: "m", tools: [], ...where }) as never;

describe("no \"Now on:\" line (batch 25 L7, Zhinü D0456, amending D0447)", () => {
  it("a saved chat that moved between cells shows its messages only", () => {
    const items = savedItems([x("a", { design: "clock", place: "test clock amp" }), x("b", { design: "clock" }), x("c", { design: "deep", place: "deep hierarchy demo" })]);
    expect(items.map((i) => i.kind)).toEqual(["user", "text", "user", "text", "user", "text"]);
    expect(items.some((i) => i.kind === "divider")).toBe(false);
  });
});

it("a saved answer that isn't whole says why and can be asked again; an empty one of before says so too (Q0250)", () => {
  const x = (o: object) => ({ at: "2026-12-29T00:00:00Z", by: "Ben", model: "m", question: "box", answer: "", tools: [], ...o });
  const of = (o: object) => savedItems([x(o)] as never).filter((i) => i.kind !== "user" && i.kind !== "tool");
  expect(of({ ended: "Cut off", answer: "Half" })).toMatchObject([{ kind: "text", text: "Half" }, { kind: "error", text: "Cut off", again: { text: "box" } }]);
  expect(of({ tools: ["find_tools"] }).at(-1)).toMatchObject({ kind: "error", text: "This question has no answer." });
  expect(of({ ended: "Steps", tools: ["place_part"] }).at(-1)).toMatchObject({ again: { text: "box", begun: true } });
  expect(of({ ended: "Cut off" }).at(-1)).not.toHaveProperty("again.begun");
  expect(of({ answer: "Whole" }).map((i) => i.kind)).toEqual(["text"]);
});

it("knows Qixi's words for work that nobody saw the end of (Q0270)", () => expect(here).toBe(PART_DONE));

it("Ask again keeps which AI was called, not its name alone, and a note shows what is kept with it (Qixi Q0450)", () => {
  const x = { by: "Ben", at: "2026-12-30T00:00:00Z" };
  const items = savedItems([
    { ...x, question: "why", answer: "", called: "Codex 2", calledAi: "own:compat", ended: "It stopped." },
    { ...x, question: "", answer: "(a note)", note: "mine", noteAttachments: [{ title: "R1" }] },
  ]);
  expect(items).toMatchObject([{ kind: "user", called: "Codex 2", ai: "own:compat" }, { kind: "error", again: { text: "why", called: "Codex 2", ai: "own:compat" } }, { kind: "note", text: "mine", attachments: [{ title: "R1" }] }]);
});

it("a message that called several shows its question once, and each answer under whose it is (Qixi Q0450)", () => {
  const x = { by: "Ben", at: "2026-12-30T00:00:00Z", question: "compare @Codex" };
  const items = savedItems([
    { ...x, model: "a", answer: "one", called: "Gemini", calledAi: "own:gemini", attachments: [{ title: "R1" }] },
    { ...x, model: "b", answer: "", ended: "It stopped.", called: "Codex", calledAi: "connect:codex", follows: 1 },
  ]);
  expect(items).toMatchObject([
    { kind: "user", text: "compare @Codex", called: "Gemini" }, { kind: "text", text: "one", by: "a" },
    { kind: "user", follows: true, called: "Codex" }, { kind: "error", again: { ai: "connect:codex", files: true } },
  ]);
  expect(items[0]).not.toHaveProperty("follows");
});
