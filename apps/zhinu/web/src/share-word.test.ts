import { SHARE_KEPT_MS } from "@zhinu/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let store: Map<string, string>;
/** The page loads (again) at this address: the module begins anew, what the tab keeps stays. */
async function page(search = "") {
  vi.resetModules();
  const at = { pathname: "/", search, hash: "" };
  vi.stubGlobal("location", at);
  vi.stubGlobal("history", { state: null, replaceState: (_s: unknown, _t: string, url: string) => void (at.search = new URL(url, "http://q").search) });
  const m = await import("./share-word.ts");
  m.noteShare();
  return { ...m, at };
}
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });
});
afterEach(() => (vi.useRealTimers(), vi.unstubAllGlobals()));

it("takes the word out of the address and leaves the rest", async () => {
  const p = await page("?chat=a&share=app&n=2&kind=file");
  expect(p.at.search).toBe("?chat=a");
  expect(p.shareWord("mei")!.get("n")).toBe("2");
});

it("asks again when the page loads itself again, until it is answered", async () => {
  await page("?share=app&n=1&kind=file");
  expect((await page()).shareWord("mei")!.get("share")).toBe("app");
  const p = await page();
  expect(p.shareWord("mei")!.get("share")).toBe("app");
  p.forgetShare();
  expect(p.shareWord("mei")).toBeUndefined();
  expect((await page()).shareWord("mei")).toBeUndefined();
});

it("asks nobody else, and not half an hour later", async () => {
  (await page("?share=app&n=1&kind=file")).shareWord("mei");
  expect((await page()).shareWord("gus")).toBeUndefined();
  expect((await page()).shareWord("mei")).toBeUndefined();
  await page("?share=app&n=1&kind=file");
  vi.useFakeTimers({ now: Date.now() + SHARE_KEPT_MS + 1 });
  expect((await page()).shareWord("mei")).toBeUndefined();
});

it("keeps no word that the browser's own store answers, and works without a store", async () => {
  await page("?share=web");
  expect(store.size).toBe(0);
  vi.stubGlobal("sessionStorage", { getItem: () => { throw new Error("closed"); }, setItem: () => { throw new Error("closed"); }, removeItem: () => { throw new Error("closed"); } });
  expect((await page("?share=app&n=1&kind=file")).shareWord("mei")!.get("n")).toBe("1");
});

it("forgets an older one once something newer is shared, a link too", async () => {
  for (const newer of ["?share=big", "?share-url=https%3A%2F%2Fexample.com"]) {
    (await page("?share=app&n=2&kind=image")).shareWord("mei");
    expect((await page(newer)).shareWord("gus")?.get("share")).toBe(newer === "?share=big" ? "big" : undefined);
    expect((await page()).shareWord("mei")).toBeUndefined();
  }
});
