import { describe, expect, it } from "vitest";
import { savedItems } from "./Chat.tsx";

const x = (q: string, where: { design?: string; item?: string; place?: string } = {}) => ({ question: q, answer: `re ${q}`, at: "2026-12-03T00:00:00Z", model: "m", tools: [], ...where }) as never;

describe("no \"Now on:\" line (batch 25 L7, Zhinü D0456, amending D0447)", () => {
  it("a saved chat that moved between cells shows its messages only", () => {
    const items = savedItems([x("a", { design: "clock", place: "test clock amp" }), x("b", { design: "clock" }), x("c", { design: "deep", place: "deep hierarchy demo" })]);
    expect(items.map((i) => i.kind)).toEqual(["user", "text", "user", "text", "user", "text"]);
    expect(items.some((i) => i.kind === "divider")).toBe(false);
  });
});
