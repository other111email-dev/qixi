/** The sign-in pages in Chinese (Qixi Q0560): the same page, its sentences exchanged and nothing else. */
import type { IncomingMessage } from "node:http";
import { expect, it } from "vitest";
import { answerFor, CHINESE, pageFor, toChinese, wantsChinese } from "./chinese.ts";
import { leftInEnglish, nonce, PAGES } from "./sample-pages.ts";

const req = (url: string, headers: Record<string, string>) => ({ url, headers }) as unknown as IncomingMessage;

it.each(Object.entries(PAGES))("%s: Chinese, with its scripts, its nonce and its addresses as they were", (_, page) => {
  const zh = toChinese(page);
  expect(zh).toContain('<html lang="zh-CN">');
  expect(zh.split(nonce).length).toBe(page.split(nonce).length);
  expect(zh.match(/(href|id|data-with)="[^"]*"/g)).toEqual(page.match(/(href|id|data-with)="[^"]*"/g));
  expect(zh.replace(/[^<>]/g, "")).toBe(page.replace(/[^<>]/g, ""));
  const scripts = [...zh.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
  // Reads it, runs nothing.
  for (const s of scripts) expect(() => new Function(`return async () => {${s}\n}`)).not.toThrow();
});

it("a sentence without Chinese stays English, and is listed (node scripts/words/list.ts --missing packages/server)", () => {
  const page = PAGES.link.replace("There are no passwords", "Something new stands here");
  expect(toChinese(page)).toContain("Something new stands here");
  expect(leftInEnglish(page)).toEqual(expect.arrayContaining([expect.stringContaining("Something new stands here")]));
});

it("who can't read the sign-in page finds the other language, in its own name; an English browser sees none of it", () => {
  const at = (h: Record<string, string>, page = PAGES.accounts) => pageFor(req("/sign-in", h), page);
  const zh = at({ "accept-language": "zh-CN,zh;q=0.9" }), en = at({ "accept-language": "zh-CN", cookie: "qixi-language=en" });
  expect(zh).toMatch(/<a id="language" [^>]*lang="en">English<\/a>/);
  expect(en).toMatch(/<a id="language" [^>]*lang="zh-CN">简体中文<\/a>/);
  expect(at({ "accept-language": "en-US,en;q=0.9" })).toBe(PAGES.accounts);
  // Only there: the other pages are the answer to something done once, and loading one again would spoil it.
  expect(at({ "accept-language": "zh-CN" }, PAGES.add)).not.toContain('id="language"');
  const scripts = [...zh.matchAll(/<script nonce="([^"]*)">([\s\S]*?)<\/script>/g)];
  expect(scripts.map((m) => m[1])).toEqual([nonce, nonce]);
  expect(() => new Function(scripts[1]![2]!)).not.toThrow();
});

it("a translation has the places of its English, and nothing that could end a string or begin a tag", () => {
  for (const [en, zh] of CHINESE) {
    const marks = (s: string, re: RegExp) => (s.match(re) ?? []).sort();
    expect([...new Set(marks(zh, /\{\d+\}/g))], en).toEqual([...new Set(marks(en, /\{\d+\}/g))]);
    expect(marks(zh, /["<>\\`$]/g), en).toEqual(marks(en, /["<>\\`$]/g));
    expect(zh, en).not.toContain("'");
  }
});

it("what the browser chose in Qixi, else what it asks for; Traditional Chinese gets English", () => {
  expect(wantsChinese(req("/", { "accept-language": "zh-CN,zh;q=0.9,en;q=0.8" }))).toBe(true);
  expect(wantsChinese(req("/", { "accept-language": "zh-TW,zh;q=0.9" }))).toBe(false);
  expect(wantsChinese(req("/", { "accept-language": "en-GB" }))).toBe(false);
  expect(wantsChinese(req("/", {}))).toBe(false);
  expect(wantsChinese(req("/", { "accept-language": "en", cookie: "a=1; qixi-language=zh-CN" }))).toBe(true);
  expect(wantsChinese(req("/", { "accept-language": "zh-CN", cookie: "qixi-language=en" }))).toBe(false);
});

it("English stays byte for byte; privacy, rules and deletion stay English for everybody", () => {
  const zh = { "accept-language": "zh-CN" };
  expect(pageFor(req("/", { "accept-language": "en" }), PAGES.link)).toBe(PAGES.link);
  expect(pageFor(req("/", zh), PAGES.link)).not.toBe(PAGES.link);
  for (const p of ["/privacy", "/terms", "/delete-account?x"]) expect(pageFor(req(p, zh), PAGES.link)).toBe(PAGES.link);
  expect(toChinese(PAGES.words)).toContain("Sign in to Qixi with this &#60;key&#62;");
});

it("only the sentences of an answer to the sign-in page change", () => {
  const zh = { "accept-language": "zh-CN" }, body = { ok: false, error: "This Qixi answers only its own computer.", person: "You are in", to: "/?go=You are in" };
  expect(answerFor(req("/sign-in", zh), body)).toEqual({ ...body, error: "这个 Qixi 只响应它自己的电脑。" });
  expect(answerFor(req("/sign-in", {}), body)).toBe(body);
  expect(answerFor(req("/api/kbs", zh), body)).toBe(body);
  expect(answerFor(req("/sign-in", zh), { text: "Li can sign in with this Google account from now on." })).toEqual({ text: "从现在起，Li 可以用此 Google 账户登录。" });
});
