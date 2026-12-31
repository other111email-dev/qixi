/** An opening chat asks once whose AI answers and what it says; again only when it is another one. */
import type { AiMine, ChatStatus } from "@zhinu/core";
import { expect, it } from "vitest";
import { followAi } from "./follow-ai.ts";

const mine = (choice: string, ready = true) => ({ choice, ready, server: [], own: {}, computer: false }) as unknown as AiMine;
/** A server whose answers the test gives, in the order it likes. */
function fake() {
  const sent: string[] = [], waiting: { ok: (v: unknown) => void; no: (e: Error) => void }[] = [], heard: string[] = [];
  let ai!: () => void;
  const client = { call: (m: string) => (sent.push(m), new Promise((ok, no) => waiting.push({ ok, no }))), on: (_: string, f: () => void) => ((ai = f), () => undefined) };
  const f = followAi(client as never, { status: (s) => heard.push(`status ${s.config.model}`), mine: (m) => heard.push(`mine ${m.choice}`), failed: (e) => heard.push(e.message), missing: (e) => heard.push(`missing ${e.message}`) });
  const settle = () => new Promise((r) => setTimeout(r));
  return { f, sent, heard, ai: () => ai(), answer: async (n: number, v: unknown) => (waiting[n]!.ok(v), settle()), refuse: async (n: number) => (waiting[n]!.no(new Error("no")), settle()) };
}
const status = (model: string, m?: AiMine) => ({ config: { model }, ...(m ? { mine: m } : {}) }) as unknown as ChatStatus;

it("asks once as it opens; use that changed asks no status, another AI does", async () => {
  const s = fake();
  await s.answer(0, status("a", mine("server:a")));
  expect(s.sent).toEqual(["chat.status"]);
  expect(s.heard).toEqual(["status a", "mine server:a"]);
  s.ai();
  await s.answer(1, mine("server:a"));
  expect(s.sent).toEqual(["chat.status", "ai.mine"]);
  s.f.set(mine("own:anthropic"));
  expect(s.sent.slice(2)).toEqual(["chat.status"]);
  await s.answer(2, status("b", mine("own:anthropic")));
  s.ai();
  await s.answer(3, mine("own:anthropic", false)); // the same one, not ready any more
  expect(s.sent.slice(3)).toEqual(["ai.mine", "chat.status"]);
});

it("this computer's own AI may be another one with the same choice: its status is asked again", async () => {
  const s = fake();
  await s.answer(0, status("", mine("computer")));
  s.ai(); // set up from another page
  await s.answer(1, mine("computer"));
  await s.answer(2, status("qwen", mine("computer")));
  expect(s.sent).toEqual(["chat.status", "ai.mine", "chat.status"]);
  expect(s.heard).toContain("status qwen");
});

it("an answer from before a change never wins over it", async () => {
  const s = fake();
  s.f.set(mine("server:b"));
  await s.answer(1, status("b", mine("server:b")));
  await s.answer(0, status("a", mine("server:a")));
  expect(s.heard).toEqual(["mine server:b", "status b", "mine server:b"]);
});

it("an older server without the field, or one that can't say the status, is asked for ai.mine", async () => {
  const old = fake();
  await old.answer(0, status("a"));
  await old.answer(1, mine("server:a"));
  expect(old.sent).toEqual(["chat.status", "ai.mine", "chat.status"]);
  await old.answer(2, status("a"));
  expect(old.sent).toHaveLength(3);
  const bad = fake();
  await bad.refuse(0);
  expect(bad.sent).toEqual(["chat.status", "ai.mine"]);
  expect(bad.heard).toEqual(["no"]);
});

it("says when whose AI answers can't be had, and asks again when told to; a later failure keeps what is known", async () => {
  const s = fake();
  await s.refuse(0);
  await s.refuse(1);
  expect(s.heard).toEqual(["no", "missing no"]);
  s.f.again();
  await s.answer(2, status("a", mine("none", false)));
  expect(s.heard.slice(2)).toEqual(["status a", "mine none"]);
  s.ai();
  await s.refuse(3);
  expect(s.heard).toHaveLength(4);
});

it("says nothing after it stopped", async () => {
  const s = fake();
  s.f.stop();
  await s.answer(0, status("a", mine("server:a")));
  expect(s.heard).toEqual([]);
});
