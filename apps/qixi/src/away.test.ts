import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { AWAY_WORKER, isOtherVisit } from "./away.ts";

/** The worker's text as a browser runs it, with nothing but what a worker has. */
function worker(fetched: () => Promise<Response>, kept: string[] = [], timer: unknown = setTimeout) {
  const on: Record<string, (e: unknown) => void> = {}, went: string[] = [];
  const self = { addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f), skipWaiting() {}, clients: { claim: async () => undefined, matchAll: async () => [{ url: "https://q/k/a/", navigate: (u: string) => went.push(u) }] } };
  runInNewContext(AWAY_WORKER, { self, fetch: fetched, Response, URL, setTimeout: timer, caches: { keys: async () => [...kept], delete: async (k: string) => kept.splice(kept.indexOf(k), 1) } });
  return {
    kept, went,
    visit: async (url: string, mode = "navigate") => {
      let answer: Promise<Response> | undefined;
      on["fetch"]!({ request: { url, mode }, respondWith: (a: Promise<Response>) => (answer = a) });
      return answer;
    },
    activate: () => new Promise<void>((ok) => on["activate"]!({ waitUntil: (p: Promise<void>) => void p.then(ok) })),
  };
}
const away = () => Promise.reject(new TypeError("Failed to fetch"));

it("says that Qixi can't be reached, with a way to try again; what isn't a page goes past it", async () => {
  const w = worker(away);
  const said = await (await w.visit("https://q/k/a/"))!.text();
  expect(said).toContain("Qixi can't be reached just now");
  expect(said).toContain("Try again");
  expect(await w.visit("https://q/k/a/", "cors")).toBeUndefined();
  for (const path of ["k/a/api/backup", "k/a/kb-file/a.step", "api/kbs"]) expect(await w.visit(`https://q/${path}`), path).toBeUndefined();
  expect((await worker(async () => new Response("", { status: 502 })).visit("https://q/"))!.status).toBe(503);
});
it("is out of the way of every answer of Qixi's own", async () => {
  for (const status of [200, 401, 404, 503]) expect(await (await worker(async () => new Response("hers", { status, headers: { "x-qixi-server": "1" } })).visit("https://q/"))!.text()).toBe("hers");
});
it("waits 15 seconds for a page, and as long as it takes for the way back from Google", async () => {
  const late = () => new Promise<Response>((ok) => setTimeout(() => ok(new Response("hers")), 30));
  const w = worker(late, [], (f: () => void) => f()); // the 15 seconds are over at once
  expect((await w.visit("https://q/"))!.status).toBe(503);
  expect(await (await w.visit("https://q/sign-in/google?code=x"))!.text()).toBe("hers");
});
it("clears the pages kept from before there were several knowledge bases, and only then loads again", async () => {
  const old = worker(away, ["workbox"]);
  await old.activate();
  expect([old.kept, old.went]).toEqual([[], ["https://q/k/a/"]]);
  const none = worker(away);
  await none.activate();
  expect(none.went).toEqual([]);
});
it("on a server with one: the pages that have no kept page", () => {
  const is = (path: string) => isOtherVisit({ request: { mode: "navigate" } as Request, url: new URL(path, "https://q"), sameOrigin: true });
  expect(["/niulang/", "/niulang/item/x", "/sign-in", "/sign-in/google"].map(is)).toEqual([true, true, true, true]);
  expect(["/", "/api/about", "/kb-file/a", "/sign-into"].map(is)).toEqual([false, false, false, false]);
});
/** The page's own script, with its clock and its server in the test's hand. */
async function page() {
  const text = await (await worker(away).visit("https://q/k/a/"))!.text(), script = /<script>(.*?)<\/script>/s.exec(text)![1]!;
  const on: Record<string, () => void> = {}, waiting: ((status: number) => void)[] = [], document = { hidden: false };
  const is = { loads: 0, tick: () => undefined as unknown };
  runInNewContext(script, {
    document, AbortSignal, addEventListener: (n: string, f: () => void) => (on[n] = f), location: { reload: () => is.loads++ }, setInterval: (f: () => unknown) => (is.tick = f),
    fetch: () => new Promise((ok, no) => waiting.push((status) => (status ? ok({ status }) : no(new TypeError("Failed to fetch"))))),
  });
  const answer = async (status: number) => { waiting.shift()!(status); await new Promise((r) => setTimeout(r)); };
  return { is, on, waiting, document, answer };
}
it("comes back by itself: asks while it is in sight, and loads again at an answer that is Qixi's", async () => {
  const p = await page();
  for (const status of [0, 502, 504]) {
    p.is.tick();
    await p.answer(status);
    expect(p.is.loads, String(status)).toBe(0);
  }
  p.document.hidden = true;
  p.is.tick();
  expect(p.waiting.length).toBe(0);
  p.document.hidden = false;
  p.is.tick();
  await p.answer(401);
  expect(p.is.loads).toBe(1);
});
it("loads again once: neither a slow answer nor the browser's word cuts the first off", async () => {
  const p = await page();
  for (let i = 0; i < 4; i++) p.is.tick();
  expect(p.waiting.length).toBe(1); // one question at a time
  await p.answer(200);
  for (let i = 0; i < 3; i++) p.is.tick();
  p.on["online"]!();
  expect([p.waiting.length, p.is.loads]).toEqual([0, 1]);
  const q = await page();
  q.is.tick();
  q.on["online"]!();
  await q.answer(200);
  expect(q.is.loads).toBe(1);
});
