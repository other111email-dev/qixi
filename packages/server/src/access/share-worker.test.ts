/** The worker for shared files and notifications (Q0260), its text run as a browser runs it. */
import { runInNewContext } from "node:vm";
import { SHARE_BYTES, SHARE_KEPT_MS, type ShareKept } from "@zhinu/core";
import { expect, it } from "vitest";
import { SHARE_WORKER } from "./share-worker.ts";

const Q = "https://q.example";
type Win = { url: string; focused?: boolean; visibilityState?: string; focus(): Promise<void>; postMessage(m: unknown): void };
function worker(windows: Win[] = []) {
  const on: Record<string, (e: never) => void> = {}, kept = new Map<string, Response>(), shown: { title: string; data: { open: string }; body: string }[] = [], opened: string[] = [], sent: unknown[] = [];
  let there = false;
  const full = (k: string | { url: string }) => new URL(typeof k === "string" ? k : k.url, Q).href;
  const cache = { match: async (k: string) => kept.get(full(k))?.clone(), put: async (k: string, r: Response) => void kept.set(full(k), r), keys: async () => [...kept.keys()].map((url) => ({ url })), delete: async (k: { url: string }) => kept.delete(full(k)) };
  const caches = { open: async () => ((there = true), cache), has: async () => there };
  const clients = { matchAll: async () => windows, openWindow: async (u: string) => void opened.push(u) };
  const registration = { showNotification: async (title: string, o: object) => void shown.push({ title, ...(o as { data: { open: string }; body: string }) }) };
  runInNewContext(SHARE_WORKER, { self: { addEventListener: (n: string, f: (e: never) => void) => (on[n] = f), skipWaiting() {}, registration }, caches, clients, location: { origin: Q }, Response, URL, URLSearchParams, Date, fetch: async (u: string, i: { body: string }) => void sent.push([u, JSON.parse(i.body)]) });
  const wait = (name: string, e: object) => new Promise<unknown>((ok, no) => on[name]!({ ...e, waitUntil: (p: Promise<unknown>) => void p.then(ok, no) } as never));
  return {
    kept, shown, opened, sent, cache, caches, wait,
    share: async (form: FormData | (() => Promise<FormData>), path = "/share/", method = "POST") => {
      let r: Promise<Response> | undefined;
      const formData = typeof form === "function" ? form : async () => form;
      on["fetch"]!({ request: { method, url: `${Q}${path}`, formData }, respondWith: (a: Promise<Response>) => (r = a) } as never);
      const got = await r;
      return got && { status: got.status, to: got.headers.get("location") };
    },
    names: () => [...kept.keys()].map((k) => k.slice(Q.length)).sort(),
  };
}
const form = (files: File[], words: Record<string, string> = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(words)) f.set(k, v);
  for (const x of files) f.append("files", x);
  return f;
};
const photo = (name = "board.jpg", bytes = 3) => new File([new Uint8Array(bytes)], name, { type: "image/jpeg" });

it("keeps the files in the browser, for whoever was signed in, and leads to their knowledge base", async () => {
  const w = worker();
  await (await w.caches.open()).put("/share/who", Response.json({ person: "p1", prefix: "/k/abc" }));
  expect(await w.share(form([photo(), photo("b.jpg")], { "share-title": "Look" }))).toEqual({ status: 303, to: `${Q}/k/abc/?share=web` });
  expect(w.names()).toEqual(["/share/file/0", "/share/file/1", "/share/kept", "/share/who"]);
  const kept = (await (await w.cache.match("/share/kept"))!.json()) as ShareKept;
  expect(kept).toMatchObject({ for: "p1", names: ["board.jpg", "b.jpg"], text: "Look" });
  expect((await w.cache.match("/share/file/0"))!.headers.get("content-type")).toBe("image/jpeg");
  // The next one takes its place.
  await w.share(form([photo("c.jpg")]));
  expect(w.names()).toEqual(["/share/file/0", "/share/kept", "/share/who"]);
  expect(w.sent).toEqual([]);
});
it("nobody signed in: it waits for whoever does; a prefix that isn't one isn't followed", async () => {
  const w = worker();
  expect((await w.share(form([photo()])))!.to).toBe(`${Q}/?share=web`);
  expect(await (await w.cache.match("/share/kept"))!.json()).not.toHaveProperty("for");
  await w.cache.put("/share/who", Response.json({ prefix: "//evil.example" }));
  expect((await w.share(form([photo()])))!.to).toBe(`${Q}/?share=web`);
});
it("a link goes the way links went", async () => {
  expect((await worker().share(form([], { "share-url": "https://a.example/x?y=1" })))!.to).toBe(`${Q}/?share-url=https%3A%2F%2Fa.example%2Fx%3Fy%3D1`);
});
it("too much, nothing at all, or unreadable: said, and nothing kept", async () => {
  const w = worker();
  expect((await w.share(form(Array.from({ length: 11 }, () => photo()))))!.to).toBe(`${Q}/?share=big`);
  expect((await w.share(form([photo("big.jpg", SHARE_BYTES + 1)])))!.to).toBe(`${Q}/?share=big`);
  expect((await w.share(form([])))!.to).toBe(`${Q}/?share=lost`);
  expect((await w.share(async () => { throw new TypeError("no form"); }))!.to).toBe(`${Q}/?share=lost`);
  expect(w.names()).toEqual([]);
});
it("stands in the way of nothing else", async () => {
  const w = worker();
  expect(await w.share(form([]), "/share/", "GET")).toBeUndefined();
  expect(await w.share(form([]), "/share/worker.js")).toBeUndefined();
});
it("what waited too long goes when the worker runs next", async () => {
  const w = worker();
  await w.share(form([photo()]));
  await w.cache.put("/share/kept", Response.json({ at: Date.now() - SHARE_KEPT_MS - 1, names: ["x"] }));
  await w.wait("push", { data: { json: () => ({ title: "t" }) } });
  expect(w.names()).toEqual([]);
});
it("shows what was sent; an address that isn't of this Qixi leads to its start", async () => {
  const w = worker();
  await w.wait("push", { data: { json: () => ({ title: "Your drawing is ready", open: "/k/abc/?chat=c1" }) } });
  for (const open of ["https://evil.example/", "//evil.example", "/\\evil.example", 5]) await w.wait("push", { data: { json: () => ({ title: "t", open }) } });
  await w.wait("push", { data: null });
  expect(w.shown.map((s) => s.data.open)).toEqual(["/k/abc/?chat=c1", "/", "/", "/", "/", "/"]);
  expect([w.shown[0]!.title, w.shown[5]!.title]).toEqual(["Your drawing is ready", "Something new in Qixi"]);
});
it("a tap goes to the window with that knowledge base, else to a new one", async () => {
  const got: unknown[] = [], win = (url: string): Win => ({ url: `${Q}${url}`, focus: async () => void got.push(url), postMessage: (m) => got.push(m) });
  const tap = (w: ReturnType<typeof worker>, open: string) => w.wait("notificationclick", { notification: { close() {}, data: { open } } });
  const w = worker([win("/k/other/"), win("/k/abc/niulang/")]);
  await tap(w, "/k/abc/?room=r");
  expect(got).toEqual(["/k/abc/niulang/", { qixi: "open", open: "/k/abc/?room=r" }]);
  expect(w.opened).toEqual([]);
  await tap(w, "/k/third/?chat=c");
  expect(w.opened).toEqual(["/k/third/?chat=c"]);
});
it("a new address from the browser goes to this server and nowhere else", async () => {
  const w = worker();
  await w.wait("pushsubscriptionchange", { newSubscription: { toJSON: () => ({ endpoint: "https://p.example/1", keys: { p256dh: "a", auth: "b" } }) } });
  expect(w.sent).toEqual([["/api/notices", { do: "moved", to: { endpoint: "https://p.example/1", p256dh: "a", auth: "b" } }]]);
});
