import { afterEach, describe, expect, it } from "vitest";
import { english, isLanguageChoice, language, languageCookie, languageOf, locale, said, t } from "./words.ts";

const page = globalThis as { __qixiWords?: unknown };
const chinese = (dict: Record<string, string>, server: string[] = []) => { page.__qixiWords = { lang: "zh-CN", dict, server }; };
afterEach(() => { delete page.__qixiWords; });

describe("the interface's words (Q0560)", () => {
  it("without a dictionary everything is the English of the source", () => {
    expect(t("Delete {0} parts", 3)).toBe("Delete 3 parts");
    expect(t("Open||packages/workbench/src/chat/")).toBe("Open");
    expect(said("Connection closed")).toBe("Connection closed");
    expect([language(), locale(), english("库")]).toEqual(["en", [], []]);
  });
  it("looks up, in the translation's own order, and falls back to English", () => {
    chinese({ "Move {0} to {1}": "把 {0} 移到 {1}", "{1} of {0}": "{0} 的 {1}", more: "更多" });
    expect(t("Move {0} to {1}", "R1", "B")).toBe("把 R1 移到 B");
    expect(t("{1} of {0}", "a", "b")).toBe("a 的 b");
    expect(t(" more")).toBe(" 更多");
    expect(t("Not there yet {0}", 1)).toBe("Not there yet 1");
    expect([language(), locale()]).toEqual(["zh-CN", ["zh-CN"]]);
  });
  it("a word may have another translation in one place", () => {
    chinese({ Open: "打开", "Open||packages/workbench/src/chat/": "未完成" });
    expect(t("Open")).toBe("打开");
    expect(t("Open||packages/workbench/src/chat/")).toBe("未完成");
    expect(t("Open||elsewhere/")).toBe("打开");
  });
  it("what somebody put in is never looked at: not translated, and its braces stay", () => {
    chinese({ "Cell {0}": "单元 {0}", Open: "打开" });
    expect(t("Cell {0}", "Open {0} $& {1}")).toBe("单元 Open {0} $& {1}");
  });
  it("a text of the server is found whole, or by its pattern", () => {
    chinese({ "No cell {0}": "没有单元 {0}", "{0} is in {1}.": "{0} 在 {1} 中。", Saved: "已保存" }, ["No cell {0}", "{0} is in {1}."]);
    expect(said("Saved")).toBe("已保存");
    expect(said("No cell a (b)*")).toBe("没有单元 a (b)*");
    expect(said("R1 is in amp.")).toBe("R1 在 amp 中。");
    expect(said("Something new")).toBe("Something new");
  });
  it("finds the English again, for an agent that names a button in English", () => {
    chinese({ Library: "库", "Open||x/": "未完成" });
    expect(english("库")).toEqual(["Library"]);
    expect(english("未完成")).toEqual(["Open"]);
  });
  it("Auto: Simplified Chinese for Chinese browsers, English for the Traditional ones and all others", () => {
    expect(["zh", "zh-CN", "zh-Hans-SG", "ZH-cn"].map(languageOf)).toEqual(["zh-CN", "zh-CN", "zh-CN", "zh-CN"]);
    expect(["zh-TW", "zh-Hant", "zh-HK", "en-US", "de", "", undefined].map(languageOf)).toEqual(Array(7).fill("en"));
    expect(["auto", "en", "zh-CN", "fr", null, "toString"].map(isLanguageChoice)).toEqual([true, true, true, false, false, false]);
    expect(languageCookie("auto")).toContain("Max-Age=0");
  });
});
