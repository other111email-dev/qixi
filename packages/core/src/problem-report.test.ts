/** "Report a problem" (batch 43 a4): an error is cleaned of the person's own words, and fits GitHub's form. No network. */
import { describe, expect, it } from "vitest";
import { BUG_FORM, bugFormUrl, capErrorText, cleanErrorText, ERROR_TEXT_MAX, ISSUE_URL_MAX, type KnownNames } from "./problem-report.ts";

// In every host that runs these tests; the portable core loads no types for them (D0019).
declare const performance: { now(): number };
declare const URL: new (url: string) => { origin: string; pathname: string; searchParams: { get(k: string): string | null; has(k: string): boolean } & Iterable<[string, string]> };

const names: KnownNames = {
  designs: ["rc_filter", "Secret Amplifier", "ecc83-pp", "Qixi"],
  exact: ["VOUT_HV", "in"],
  people: ["Jane Doe", "jdoe", "janes-laptop"],
};
const clean = (s: string) => cleanErrorText(s, names);

describe("cleanErrorText", () => {
  it("takes out a path, a cell's name and a person's name", () => {
    const t = clean("cell.export: Couldn't write /home/jdoe/Documents/Qixi/projects/secret-amplifier/out.kicad_sch: no space. rc_filter by Jane Doe (jdoe) isn't saved");
    expect(t).toBe("cell.export: Couldn't write [path] : no space. [name] by [person] ([person]) isn't saved");
  });

  it.each([
    ["ENOENT: no such file or directory, open '/home/jdoe/My Amps/amp v2/x.json'", "ENOENT: no such file or directory, open [name]"],
    ["No folder /home/someone/My Designs, old/amp v2/x.json", "No folder [path]"],
    ["No folder C:\\Users\\Someone Else\\Documents\\amp.json", "No folder [path]"],
    ["No folder \\\\server\\share\\Someone\\amp", "No folder [path]"],
    ["Can't read ~/amps/one.md", "Can't read [path]"],
    ["projects/hidden/My Amp.kicad_sch is broken", "[path] [file].kicad_sch is broken"],
    ["See file:///home/x/y.json or https://intra.example/amp?key=1", "See [link] or [link]"],
    ["No cell SECRET AMPLIFIER here", "No cell [name] here"],
    ["No cell secret_amplifier_v2 here", "No cell [name]_v2 here"],
    ["ask doe@example.org", "ask [email]"],
    ["Jane's cell", "[person]'s cell"],
    ["VOUT_HV in cell", "[name] [name] cell"],
    ["In cell", "In cell"],
    ["my_amp.kicad_sch has no root", "[file].kicad_sch has no root"],
    ["Unexpected token '<', \"<!doctype my private\"... is not valid JSON", "Unexpected token [name], [name]... is not valid JSON"],
    ["No part \"never closed", "No part [name]"],
    ["No cell “Hidden Thing” here", "No cell [name] here"],
    ["bad key sk-ant-abc123def456ghi789 from 192.168.1.20:5173", "bad key [id] from [address]"],
  ])("%s", (raw, want) => expect(clean(raw)).toBe(want));

  it.each([
    // Scripts without spaces between words, and names of one letter.
    ["单元放大器不存在", "单元[name]不存在"],
    ["王伟的单元", "[person]的单元"],
    ["앰프를 찾을 수 없습니다", "[name]를 찾을 수 없습니다"],
    ["No cell 钟 here", "No cell [name] here"],
    ["No cell Q here, quit", "No cell [name] here, quit"],
    ["Нет ячейки УСИЛИТЕЛЬ тут", "Нет ячейки [name] тут"],
    ["no علی\u200cرضا here", "no [person] here"], // written with a hidden joiner
    ["cell SecretAmplifier by janedoe", "cell [name] by [person]"],
    ["单元\"隐藏名\"不存在", "单元[name]不存在"],
    ["»Geheim« fehlt, „Geheim“ und ‹Geheim› auch, 「秘密」", "[name] fehlt, [name] und [name] auch, [name]"],
    ["a \"Secret\u2028Plan\" b", "a [name] b"],
    // Computers and network addresses.
    ["getaddrinfo ENOTFOUND ollama.acme-corp.example", "getaddrinfo ENOTFOUND [address]"],
    ["connect ECONNREFUSED fe80::1ff:fe23:4567:890a:5173", "connect ECONNREFUSED [address]"],
    ["from [2001:db8::1]:80 and ::ffff:192.168.1.2, card aa:bb:cc:dd:ee:ff", "from [address] and [address], card [address]"],
    ["request to nas.acme.example:11434 failed, nas.lan too", "request to [address] failed, [address] too"],
    ["jane.roe@acme.example/x.js:1:2", "[email]"],
    ["at 12:34:56, session.ts:12:3 and cell.export stay", "at 12:34:56, session.ts:12:3 and cell.export stay"],
    // Keys, however short.
    ["Authorization: Bearer abcdefghijkl", "Authorization: [id] [id]"],
    ["password=hunter2, api_key: short1 and token: 'x y'", "password=[id], api_key: [id] and token: [name]"],
    ["bad eyJhbGciOiJub25l.eyJzdWIi.c2ln", "bad [id]"],
    // Paths.
    ["No folder C:/Users/Someone Else/f.json: no", "No folder [path] : no"],
    ["No folder \\\\?\\C:\\Users\\Someone\\amp", "No folder [path]"],
    ["No folder /home/someone/Jane's own things", "No folder [path]"],
    ["राम.json and plan.docx are gone", "[file].json and [file].docx are gone"],
  ])("%s", (raw, want) => expect(cleanErrorText(raw, {
    designs: ["放大器", "앰프", "钟", "Q", "Усилитель", "Secret Amplifier", "--", "1"],
    people: ["王伟", "علی\u200cرضا", "Jane Doe"],
  })).toBe(want));

  it("a file's content in a JSON error goes, line ends and all", () => {
    expect(clean(`Unexpected token 'x', ..."gain: 5\n moonshot x "... is not valid JSON\nnext`)).toBe("Unexpected token [name], ...[name]... is not valid JSON\nnext");
  });

  it("a cell called 12 doesn't take a line number", () => {
    expect(cleanErrorText("    at f (/x/a.ts:12:3)", { designs: ["12"], people: [] })).toBe("at f (a.ts:12:3)");
  });

  it("keeps what helps: the kind of error, Qixi's functions and places in its own code", () => {
    expect(clean([
      "TypeError: Cannot read properties of undefined (reading 'pins')",
      "    at drawPart (http://localhost:5173/assets/index-Bx1.js:12:345)",
      "    at async Object.run (/home/jdoe/Secret Amplifier/qixi/packages/server/src/session.ts:1229:7)",
      "    at C:\\Users\\Jane Doe\\qixi\\main.mjs:3:4",
      "render@http://localhost:5173/src/App.tsx?t=17:1:2",
    ].join("\n"))).toBe([
      "TypeError: Cannot read properties of undefined (reading pins)",
      "  at drawPart (index-Bx1.js:12:345)",
      "  at Object.run (session.ts:1229:7)",
      "  at (main.mjs:3:4)",
      "  at render (App.tsx:1:2)",
    ].join("\n"));
    expect(clean("Zhinü isn't connected to Qixi")).toBe("Zhinü isn't connected to Qixi");
  });

  it("drops hidden characters, so what is sent is what is read", () => {
    expect(clean("a\u202Eb\u200Bc\u0007")).toBe("abc");
    expect(clean("rc\u200B_filter")).not.toContain("filter"); // hidden characters can't split a name either
  });

  it("never cuts a name in half: a long error loses whole lines", () => {
    const line = "x".repeat(ERROR_TEXT_MAX - 5);
    expect(capErrorText(`${line}\nSecret Amplifier`)).toBe(line);
    expect(capErrorText("y".repeat(ERROR_TEXT_MAX + 1))).toBe("(an error message too long to include)");
  });

  it("is quick on hostile text", () => {
    for (const s of ["/a ".repeat(2600), "'a".repeat(3900), "@a.".repeat(2600), "a.".repeat(3900), "a:".repeat(3900), "token".repeat(1500), "a@b:".repeat(1900), "»a".repeat(3900), "\"".repeat(7800), "at /".repeat(1900), "a/".repeat(3900), "a-".repeat(3900), "at @".repeat(1900)]) {
      const t = performance.now();
      clean(s);
      expect(performance.now() - t).toBeLessThan(500);
    }
    // And with a big knowledge base's names.
    const many = { designs: Array.from({ length: 5000 }, (_, i) => `amp stage ${i}`), exact: Array.from({ length: 5000 }, (_, i) => `NET_${i}`), people: ["Jane Doe"] };
    const t = performance.now();
    cleanErrorText("amp stage x ".repeat(660), many);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});

describe("bugFormUrl", () => {
  const base = { repo: "https://github.com/someone/qixi", app: "zhinu", system: "Linux, x64", version: "0.2.0-beta.1" } as const;
  it("fills GitHub's bug form", () => {
    const { url, cut } = bugFormUrl({ ...base, error: "cell.open: a & b\nline 2" });
    const u = new URL(url);
    expect(cut).toBe(false);
    expect(u.origin + u.pathname).toBe("https://github.com/someone/qixi/issues/new");
    expect(Object.fromEntries(u.searchParams)).toEqual({ template: "bug.yml", app: BUG_FORM.app.zhinu, system: "Linux, x64", version: "0.2.0-beta.1", logs: "cell.open: a & b\nline 2" });
    expect(new URL(bugFormUrl({ ...base, error: "half \uD83D" }).url).searchParams.get("logs")).toBe("half \uFFFD"); // half a character can't be put in an address
    expect(new URL(bugFormUrl({ ...base, error: " " }).url).searchParams.has("logs")).toBe(false);
  });
  it("keeps the address within its bound, whole characters only", () => {
    const { url, cut } = bugFormUrl({ ...base, error: "织😀".repeat(3000) });
    expect(cut).toBe(true);
    expect(url.length).toBeLessThanOrEqual(ISSUE_URL_MAX);
    expect(url.length).toBeGreaterThan(ISSUE_URL_MAX - 20);
    expect(new URL(url).searchParams.get("logs")).toMatch(/^(织😀)+织?$/u);
  });
});
