/**
 * The worker for what reaches the installed web app from outside (Q0260): files shared from another app, and notifications.
 * Its scope is `/share/`, where there is no page, so it stands in no page's way and is the same for a server with one knowledge
 * base (whose `/sw.js` keeps an offline copy) and with several (whose `/sw.js` only says that it can't be reached). Anybody
 * gets it, also before signing in; there is nothing of this Qixi in it.
 *
 * A shared file stays in this browser until a page of whoever is signed in takes it: nothing is sent from here.
 */
import { NOTICES_PATH, SHARE_BYTES, SHARE_CACHE, SHARE_KEPT_MS, SHARE_MOST, SHARE_PATH } from "@zhinu/core";

export const SHARE_WORKER = `"use strict";
const NAME = ${JSON.stringify(SHARE_CACHE)}, AT = ${JSON.stringify(SHARE_PATH)};
const read = async (what) => { const r = await (await caches.open(NAME)).match(AT + what); return r ? r.json() : undefined; };
const clear = async () => { const c = await caches.open(NAME); for (const k of await c.keys()) if (!new URL(k.url).pathname.endsWith("/who")) await c.delete(k); };
const tidy = async () => { if (!(await caches.has(NAME))) return; const k = await read("kept"); if (!k || !(Date.now() - k.at < ${SHARE_KEPT_MS})) await clear(); };
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(tidy()));
const take = async (request) => {
  const who = await read("who").catch(() => undefined), home = /^\\/k\\/[a-z0-9]{1,32}$/.test(who?.prefix ?? "") ? who.prefix + "/" : "/";
  const go = (q) => Response.redirect(new URL(home + "?" + q, location.origin), 303);
  try {
    await clear();
    const form = await request.formData(), words = ["share-url", "share-text", "share-title"].map((k) => [k, form.get(k)]).filter(([, v]) => typeof v === "string" && v);
    const files = form.getAll("files").filter((f) => typeof f !== "string" && f.size);
    // A link goes the way it always went.
    if (!files.length) return go(words.length ? new URLSearchParams(words.map(([k, v]) => [k, v.slice(0, 2000)])).toString() : "share=lost");
    if (files.length > ${SHARE_MOST} || files.reduce((n, f) => n + f.size, 0) > ${SHARE_BYTES}) return go("share=big");
    const c = await caches.open(NAME);
    for (const [i, f] of files.entries()) await c.put(AT + "file/" + i, new Response(f, { headers: { "content-type": f.type || "application/octet-stream" } }));
    // Written last: without it the files beside it are nothing, and the next visit clears them.
    const text = words.map(([, v]) => v).join(" ").slice(0, 4000);
    await c.put(AT + "kept", Response.json({ at: Date.now(), ...(who?.person ? { for: who.person } : {}), names: files.map((f) => String(f.name || "file").slice(0, 200)), ...(text ? { text } : {}) }));
    return go("share=web");
  } catch {
    await clear().catch(() => undefined);
    return go("share=lost");
  }
};
self.addEventListener("fetch", (e) => {
  if (e.request.method === "POST" && new URL(e.request.url).pathname === AT) e.respondWith(take(e.request));
});
const safe = (to) => (typeof to === "string" && /^\\/(?![\\/\\\\])[^\\\\]*$/.test(to) ? to : "/");
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch { /* said in general words */ }
  // Always one: a browser takes the permission away from who is told something and shows nothing.
  e.waitUntil(Promise.all([tidy(), self.registration.showNotification(String(d.title || "Something new in Qixi"), { body: String(d.body || ""), icon: "/icon-192.png", data: { open: safe(d.open) }, ...(d.tag ? { tag: String(d.tag), renotify: true } : {}) })]));
});
const kbOf = (path) => (/^\\/k\\/[a-z0-9]{1,32}(?=\\/|$)/.exec(path) || [""])[0];
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const open = safe(e.notification.data?.open);
  e.waitUntil((async () => {
    const there = (await clients.matchAll({ type: "window", includeUncontrolled: true })).filter((w) => { const p = new URL(w.url).pathname; return kbOf(p) === kbOf(open) && !p.startsWith("/sign-in"); });
    const w = there.find((x) => x.focused) ?? there.find((x) => x.visibilityState === "visible") ?? there[0];
    if (w) try { await w.focus(); w.postMessage({ qixi: "open", open }); return; } catch { /* a window of its own, below */ }
    await clients.openWindow(open);
  })());
});
// The browser gave this Qixi another address for its messages: only where notifications are on, and only told to this server.
self.addEventListener("pushsubscriptionchange", (e) => e.waitUntil((async () => {
  const key = e.oldSubscription?.options?.applicationServerKey, s = e.newSubscription ?? (key && await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  if (!s) return;
  const j = s.toJSON();
  await fetch(${JSON.stringify(NOTICES_PATH)}, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "moved", to: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth } }) });
})()));
`;
