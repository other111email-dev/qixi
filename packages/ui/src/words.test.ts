/** The build's part of the interface's languages (Qixi Q0560): what it wraps, what it leaves alone, and the dictionaries it reads. */
import { createElement, Fragment, isValidElement, type ReactNode } from "react";
import { runInNewContext } from "node:vm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { languageOf } from "../../core/src/words.ts";
import { keyIn, placesOf, readDictionary, shown, ROOT } from "../../../scripts/words/files.ts";
import { parser, readSource, translated, wrongPieces } from "../../../scripts/words/list.ts";
import { firstScript } from "../../../scripts/words/plugin.ts";
import { type Node, transformWords } from "../../../scripts/words/transform.ts";
import { __x } from "./words-jsx.ts";

/** Enough of React's drawing for a test, without React DOM. */
function renderToStaticMarkup(n: ReactNode): string {
  if (Array.isArray(n)) return n.map(renderToStaticMarkup).join("");
  if (!isValidElement<{ children?: ReactNode }>(n)) return n === null || n === undefined || typeof n === "boolean" ? "" : String(n);
  const inner = renderToStaticMarkup(n.props.children);
  return n.type === Fragment ? inner : `<${n.type as string}>${inner}</${n.type as string}>`;
}
renderToStaticMarkup.element = (tag: string, ...c: ReactNode[]) => createElement(tag, null, ...c);

let parse: Awaited<ReturnType<typeof parser>>;
beforeAll(async () => { parse = await parser(); });
const made = (code: string, o: Parameters<typeof transformWords>[2] = {}) => {
  const r = transformWords(code, parse("a.tsx", code).program as Node, o);
  if (r.code) expect(parse("a.tsx", r.code).errors, r.code).toEqual([]);
  return { code: r.code, texts: r.found.map((f) => f.text) };
};

describe("what the build wraps", () => {
  it("words between tags, with what stands among them", () => {
    expect(made("<p>Delete {n} parts</p>").code).toBe('<p>{__x("Delete {0} parts", (n))}</p>');
    expect(made("<p>Kept in <code>{f}</code>, one file</p>").texts).toEqual(["Kept in {0}, one file"]);
    expect(made("<p>\n  Two lines &amp; a\n  break\n</p>").texts).toEqual(["Two lines & a break"]);
    expect(made("<b>Rotate{n > 0 && <sup>{n}</sup>}</b>").texts).toEqual(["Rotate"]);
    expect(made('<p>{/* why */}{on ? "Hide" : "Show"} it</p>').texts).toEqual(["Hide", "Show", "{0} it"]);
    expect(made("<code>zhinu features list</code>").code).toBeUndefined();
  });
  it("titles, labels and toasts; also inside ?:, &&, `${}` and joins", () => {
    expect(made('<b title="Close" className="Big Bar" aria-label={`Close ${name}`} />').texts).toEqual(["Close", "Close {0}"]);
    expect(made('toast(ok ? "Saved" : `Not saved: ${why}`)').texts).toEqual(["Saved", "Not saved: {0}"]);
    expect(made('<b title={[a && "Locked", "Shared"].filter(Boolean).join(" · ")} />').texts).toEqual(["Locked", "Shared"]);
    expect(made('const LABEL: Record<Kind, string> = { a: "Fields" };').texts).toEqual(["Fields"]);
  });
  it("emoji and Chinese before a place don't move it", () => {
    expect(made('const a = "📷 织女"; const b = <i title="Take a photo">Now</i>;').code).toBe('const a = "📷 织女"; const b = <i title={__s("Take a photo")}>{__s("Now")}</i>;');
  });
  it("leaves alone what is a code, is sent to the server, or is compared", () => {
    expect(made('const x = { id: "Open", where: "kb", words: ["Zoom all"], run };').code).toBeUndefined();
    expect(made('client.call("dispatch", { title: "New sketch", why: "Made by hand" })').code).toBeUndefined();
    expect(made('if (label === "Open") go();', { picked: new Set(["Open"]) }).code).toBeUndefined();
  });
  it("never what something is kept under, though the same word is shown beside it", () => {
    const picked = new Set(["Value", "Files"]);
    expect(made('const v = s.fields["Value"] ?? ""; const w = m.get("Value"); const x = types.includes("Files");', { picked }).code).toBeUndefined();
    expect(made('const v = s.fields["Value"], n = [s.ref, "Value"];', { picked }).code).toBe('const v = s.fields["Value"], n = [s.ref, __s("Value")];');
    expect(made('for (const k of ["Value", "Files"] as const) if (!["Value"].includes(k)) go(k);', { picked }).code).toBeUndefined();
  });
  it("takes a picked text, and gives a place its own key", () => {
    expect(made('return "On its side";', {}).code).toBeUndefined();
    expect(made('const f = () => "On its side";', { picked: new Set(["On its side"]) }).code).toBe('const f = () => __s("On its side");');
    expect(made('<Row who="On my side" />', { picked: new Set(["On my side"]) }).code).toBe('<Row who={__s("On my side")} />');
    const key = keyIn("packages/workbench/src/chat/rooms/TaskPane.tsx", placesOf([{ dict: { "Open||packages/workbench/src/chat/": "未完成" }, server: [], files: [] }]));
    expect([key("Open"), key("Close")]).toEqual(["Open||packages/workbench/src/chat/", "Close"]);
  });
  it("dates and numbers follow the page's language", () => {
    expect(made("d.toLocaleString()").code).toBe("d.toLocaleString(__l())");
    expect(made("d.toLocaleDateString(undefined, { day })").code).toBe("d.toLocaleDateString(__l(), { day })");
    expect(made('d.toLocaleDateString("sv-SE")').code).toBeUndefined();
  });
  it("only the source of what is seen: no tests, no code the server runs", () => {
    const of = (f: string) => shown(`${ROOT}/${f}`);
    expect(of("packages/workbench/src/chat/Chat.tsx")).toBe("packages/workbench/src/chat/Chat.tsx");
    for (const f of ["packages/core/src/words.ts", "packages/workbench/src/boxes.test.ts", "packages/server/src/session.ts", "packages/ui/src/words-jsx.ts"]) expect(of(f), f).toBeUndefined();
  });
});

describe("drawing it", () => {
  const page = globalThis as { __qixiWords?: unknown };
  afterEach(() => { delete page.__qixiWords; });
  it("one text where there is only text, as React writes it", () => {
    expect(__x("{0} files{1}", 3, false)).toBe("3 files");
    expect(__x("{0}: {1}", 0, undefined)).toBe("0: ");
  });
  it("pieces where there is an element, in the translation's order", () => {
    page.__qixiWords = { lang: "zh-CN", dict: { "Kept in {0}, one file": "一个文件，保存在 {0}" } };
    expect(renderToStaticMarkup(__x("Kept in {0}, one file", renderToStaticMarkup.element("code", "a.json")))).toBe("一个文件，保存在 <code>a.json</code>");
  });
});

describe("the page's first script", () => {
  const run = (kept: string | null, languages: string[]) => {
    const wrote: string[] = [];
    runInNewContext(firstScript({ "zh-CN": "/w.js" }), { localStorage: { getItem: () => kept }, navigator: { languages, language: languages[0] }, document: { write: (s: string) => wrote.push(s) } });
    return wrote.join("");
  };
  it("asks for the dictionary only for Chinese, by the same rule as languageOf", () => {
    for (const l of ["en-US", "zh-CN", "zh", "zh-TW", "zh-Hant-HK", "de", "zh-Hans"]) expect(run(null, [l]) !== "", l).toBe(languageOf(l) === "zh-CN");
    expect(run("zh-CN", ["en-US"])).toBe('<script src="/w.js"></script>');
    expect(run("en", ["zh-CN"])).toBe("");
    expect(run("nonsense", ["en-US"])).toBe("");
  });
});

/** A text without its Chinese fails nothing here: it stays English, on the page too. `node scripts/words/list.ts` says how many, `--missing ""` which. */
describe("the dictionaries", () => {
  // The whole source is parsed once for the two.
  const d = readDictionary("zh-CN");
  let read: ReturnType<typeof readSource> | undefined;
  const source = () => (read ??= readSource([d]));
  it("fit the source: every change parses, and no translation would show a wrong text", async () => {
    const r = await source();
    expect(r.broken).toEqual([]);
    expect(Object.entries(d.dict).filter(([k, v]) => !v.trim() || wrongPieces(k, v).length)).toEqual([]);
    // A word's own translation for one place ("Top||…/PhoneMenu.tsx"), where that file has gone: the general one would be shown there instead.
    const files = [...new Set(r.found.map((s) => s.file))];
    expect(Object.keys(d.dict).filter((k) => k.includes("||") && !files.some((f) => f.startsWith(k.split("||")[1]!)))).toEqual([]);
  }, 60_000);
  it("no text that is translated is also compared with, but for those seen to be something else", async () => {
    const r = await source();
    // Keys of the keyboard, a drag's "Files", and columns and fields by their key: none of these is what the build wraps (lists of codes: `as const`).
    const seen = /\b(e\.key|key|k|name|typing\.name|c\.key|s\.title) ?[=!]== ?"|dataTransfer|\["Footprint", "MPN", "Uses"\]\.includes|r === "Motion"|"AI"|startsWith\("(AI|Nothing|Error)"\)|g === "(Boards|Parts to make)"/;
    expect(r.compared.filter((c) => translated(d, c) && !seen.test(c.text)).map((c) => `${c.file}:${c.line} ${c.text}`)).toEqual([]);
  }, 60_000);
  it("a text without a translation is English on a page in Chinese", () => {
    const page = globalThis as { __qixiWords?: unknown };
    page.__qixiWords = { lang: "zh-CN", dict: {} };
    try {
      expect(__x("A new text with {0} in it", 3)).toBe("A new text with 3 in it");
      expect(renderToStaticMarkup(__x("Kept in {0}", renderToStaticMarkup.element("b", "x")))).toBe("Kept in <b>x</b>");
    } finally { delete page.__qixiWords; }
  });
});
