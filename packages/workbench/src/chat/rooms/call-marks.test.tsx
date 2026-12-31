/** What a message marks as a call is what Qixi recorded as one (Q0122): a mark on anything else would look like a call that waits for a yes. */
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import MarkdownRender from "../MarkdownRender.tsx";
import { callNames } from "./call-list.ts";

const marked = (text: string, calls: Parameters<typeof callNames>[0]["calls"]) => [...renderToStaticMarkup(<MarkdownRender text={text} names={callNames({ by: "Mei", ...(calls ? { calls } : {}) })} />).matchAll(/class="room-at">([^<]*)</g)].map((m) => m[1]!.replace(/&#x27;/g, "'"));

it("marks only recorded calls", () => {
  for (const text of ["_@Ben's agent_ go", "&#64;Ben's agent go", "@Ben\\'s agent go", "@Ben's agent go"]) expect(marked(text, undefined), text).toEqual([]);
  // Read as a call to the person: the agent isn't marked.
  expect(marked("@Ben\\'s agent go", [{ name: "Ben" }])).toEqual(["@Ben"]);
  expect(marked("@Ben's agent, @Ann and @my agent", [{ name: "Ben", agent: true, state: "waiting" }, { name: "Mei", agent: true, state: "yes" }])).toEqual(["@Ben's agent", "@my agent"]);
  // An AI by whatever words called it, and nothing for the same words where nothing was called.
  expect(marked("@my Gemini and @Ben\u2019s Claude: @my Claude", [{ name: "Mei", ai: "Mei's Gemini", as: ["@my Gemini"], state: "yes" }, { name: "Ben", ai: "Ben's Claude", as: ["@Ben\u2019s Claude"], state: "waiting" }])).toEqual(["@my Gemini", "@Ben\u2019s Claude"]);
});
