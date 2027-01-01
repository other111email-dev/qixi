import { expect, it } from "vitest";
import { boxQuote, quoted, quoteOf } from "./quote.tsx";

it("answers with the words quoted, short, and a quote's own quote left out; read back in its two parts", () => {
  expect(quoted("Mei", "Which pin?\n\nThe blue one")).toBe("> Mei: Which pin?\n> The blue one\n\n");
  expect(quoted("Mei", "> Ben: old words\n\n@Gemini new")).toBe("> Mei: @Gemini new\n\n");
  expect(quoted("Mei", "x".repeat(900)).length).toBeLessThan(330);
  expect(quoteOf(`${quoted("Mei", "a\nb")}yes`)).toEqual({ quote: "Mei: a\nb", rest: "yes" });
  const q = quoted("Mei", "a\nb");
  expect(boxQuote(`${q}yes\n> no`)).toEqual({ quote: q, body: "yes\n> no" });
  for (const who of ["qwen3:8b", "Kai :)", "", "x".repeat(200)]) expect(boxQuote(`${quoted(who, "a")}b`).body, who).toBe("b");
  expect(boxQuote(q)).toEqual({ quote: q, body: "" });
  expect(boxQuote("> typed by hand")).toEqual({ quote: "", body: "> typed by hand" });
  expect(quoteOf("plain\n> not at its start")).toEqual({ rest: "plain\n> not at its start" });
});
