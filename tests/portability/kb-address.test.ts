/** The knowledge base in an address (Q0112), and that no page asks for its data in another way. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { kbAddress, kbOfPath, kbPrefix, kbWindow } from "../../packages/core/src/kb-address.ts";

const REPO = join(import.meta.dirname, "../..");
const at = (pathname?: string) => Object.defineProperty(globalThis, "location", { configurable: true, value: pathname === undefined ? undefined : { pathname } });
afterEach(() => at());

describe("the address", () => {
  it("nothing changes where there is one knowledge base", () => {
    for (const p of [undefined, "/", "/niulang/item/x", "/k", "/kb-file/k/a", "/k/", "/k/UPPER/x", "/k/a.b/", "/x/k/abc/"]) {
      at(p);
      expect([kbPrefix(), kbAddress("/rpc"), kbWindow("qixi-zhinu")], p).toEqual(["", "/rpc", "qixi-zhinu"]);
    }
  });
  it("a page of one keeps to it", () => {
    for (const p of ["/k/abc2", "/k/abc2/", "/k/abc2/niulang/item/x"]) {
      at(p);
      expect([kbAddress("/rpc"), kbAddress("/"), kbWindow("qixi-zhinu")], p).toEqual(["/k/abc2/rpc", "/k/abc2/", "qixi-zhinu-k-abc2"]);
    }
    expect(kbOfPath("/k/a/k/b/rpc")).toEqual({ id: "a", prefix: "/k/a", rest: "/k/b/rpc" });
  });
});

describe("the pages", () => {
  const files = ["apps/zhinu/web/src", "apps/niulang/src", "packages/workbench/src", "packages/view3d/src", "packages/ui/src"].flatMap((d) =>
    readdirSync(join(REPO, d), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)).map((f) => join(d, f)));
  const code = (f: string) => readFileSync(join(REPO, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  // A test of an address, not a way to it.
  // Which knowledge bases somebody is in is the front's to say, outside all of them (Q0117).
  const only = [/fetch\("\/api\/kbs"/, /startsWith\("\/kb-file\/"\)/, /path: "\/niulang\/"/, /path: "\/" \}/];

  it("name data and pages of Qixi only through kbAddress", () => {
    expect(files.length).toBeGreaterThan(300);
    const forgot: string[] = [];
    for (const f of files)
      for (const line of code(f).split("\n")) {
        let l = line;
        for (const o of only) l = l.replace(o, "");
        l = l.replace(/kbAddress\((?:qixi\?\.\w+ \?\? )?["'`]\//g, "");
        if (/["'`}](\/(rpc|api|kb-file|niulang|mcp|popout\.html)\b|\/\?)/.test(l) || (/location\.origin\}\//.test(l))) forgot.push(`${f}: ${line.trim().slice(0, 160)}`);
      }
    expect(forgot).toEqual([]);
  });

  const script = (page: string) => /<script>\n([\s\S]*?)<\/script>/.exec(readFileSync(join(REPO, page), "utf8"))![1]!;
  it("both begin with the same script, which keeps what a browser stores apart", () => {
    const [a, b] = ["apps/zhinu/web/index.html", "apps/niulang/index.html"].map(script);
    expect(a).toBe(b);
    const shared = new Map<string, string>(), opened: unknown[][] = [];
    const page = (pathname: string) => {
      const asked: string[] = [];
      const store = { getItem: (k: string) => shared.get(k) ?? null, setItem: (k: string, v: string) => void shared.set(k, v), removeItem: (k: string) => void shared.delete(k) };
      class IDBFactory { open(...x: unknown[]) { opened.push(x); } }
      const w: Record<string, unknown> = { location: { pathname }, localStorage: store, sessionStorage: store, IDBFactory, addEventListener: () => undefined, fetch: (u: string) => (asked.push(u), Promise.resolve({ ok: false })) };
      w["window"] = w;
      runInNewContext(a!, w);
      new (w["IDBFactory"] as typeof IDBFactory)().open("zhinu", 2);
      return { asked, store: w["localStorage"] as typeof store, same: w["localStorage"] === store };
    };
    const one = page("/niulang/"), mine = page("/k/abc2/"), other = page("/k/xyz9/niulang/");
    expect([one.asked, one.same, mine.asked, other.asked]).toEqual([["/api/whoami"], true, ["/k/abc2/api/whoami"], ["/k/xyz9/api/whoami"]]);
    expect(opened).toEqual([["zhinu", 2], ["/k/abc2:zhinu", 2], ["/k/xyz9:zhinu", 2]]);
    mine.store.setItem("draft", "secret");
    expect([mine.store.getItem("draft"), other.store.getItem("draft"), one.store.getItem("draft")]).toEqual(["secret", null, null]);
    other.store.removeItem("draft");
    expect(mine.store.getItem("draft")).toBe("secret");
    mine.store.setItem("qixi-after-sign-in", "/k/abc2/"); // for the sign-in page
    expect(one.store.getItem("qixi-after-sign-in")).toBe("/k/abc2/");
    // What waits in a chat names its knowledge base itself: signing out in one takes it away in all (chat-kept.ts).
    mine.store.setItem("qixi.chat:zhinu/k/abc2:ben", "words");
    expect(other.store.getItem("qixi.chat:zhinu/k/abc2:ben")).toBe("words");
    other.store.removeItem("qixi.chat:zhinu/k/abc2:ben");
    expect(mine.store.getItem("qixi.chat:zhinu/k/abc2:ben")).toBeNull();
  });

  it("keep to the three calls that the script has", () => {
    for (const f of files) expect(code(f), f).not.toMatch(/\b(local|session)Storage\s*(\?\.|\.)\s*(length|key|clear)\b|\b(local|session)Storage\[/);
  });
});
