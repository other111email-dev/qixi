/**
 * What a visit shows when Qixi can't be reached (Q0180): one plain sentence and "Try again", in place of the browser's own
 * error page. In the installed app that would be the end: there is no address bar and no reload there. No page of a
 * knowledge base is kept for it.
 *
 * Both functions run in a service worker as they stand here (Workbox writes them into Zhinü's, vite.config.ts; the front
 * writes them into AWAY_WORKER), so each uses only what a worker has and nothing from outside itself.
 */
import { SHARE_CACHE } from "@zhinu/core";

interface Visit { request: Request }

/** A server with one knowledge base: the pages that Zhinü's worker has no kept page for (page-visits.ts). */
export const isOtherVisit = ({ request, url, sameOrigin }: Visit & { url: URL; sameOrigin: boolean }): boolean =>
  sameOrigin && request.mode === "navigate" && /^\/(niulang(\/|$)|sign-in(\/|$))/.test(url.pathname);

/**
 * The server's answer as it is. The sentence without one in 15 seconds, or with a proxy's word that Qixi isn't there.
 * Coming back from Google or GitHub has no such limit: the server asks them first, and the code in the address works once.
 * The page comes back by itself: at the browser's word that there is a connection again, and by asking every five seconds,
 * since that word can come while the page is still loading, and never comes when it was the server that was away.
 * It loads again once: a second time would cut the first off, and with it a code from Google that works once.
 */
export const answerOrAway = async ({ request }: Visit): Promise<Response> => {
  const asked = fetch(request).catch(() => undefined);
  const answer = await (/^\/sign-in\/./.test(new URL(request.url).pathname) ? asked : Promise.race([asked, new Promise<undefined>((r) => setTimeout(r, 15_000))]));
  if (answer && (answer.status < 502 || answer.status > 504 || answer.headers.has("x-qixi-server"))) return answer;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#fafafa"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1e1e1e"><title>Qixi can't be reached</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;display:grid;place-content:center;justify-items:center;gap:12px;min-height:100vh;min-height:100dvh;box-sizing:border-box;margin:0;padding:24px;text-align:center;color:#333;background:#fafafa}p{margin:0;max-width:360px}button{font:inherit;padding:10px 20px;border:0;border-radius:999px;background:#3a6ea5;color:#fff}@media (prefers-color-scheme:dark){body{color:#ddd;background:#1e1e1e}}</style></head>
<body><p role="status">Qixi can't be reached just now. Your internet connection may be off, or the server is away for a moment.</p><button onclick="again()">Try again</button><script>
let gone = false, asking = false;
const again = () => { gone = true; location.reload(); }, once = () => gone || again();
addEventListener("online", once);
setInterval(async () => {
  if (gone || asking || document.hidden) return;
  asking = true;
  const r = await fetch("/api/whoami", { cache: "no-store", signal: AbortSignal.timeout(10000) }).catch(() => undefined);
  asking = false;
  if (r && (r.status < 502 || r.status > 504)) once();
}, 5000);
</script></body></html>`;
  return new Response(page, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
};

/**
 * The worker of a server with several knowledge bases (the front, Q0112). It keeps nothing. One from before there were
 * several kept pages of one of them: those go, and the pages open then load again from the server.
 */
export const AWAY_WORKER = `// Qixi: says so when the server can't be reached. Keeps no page and no data.
const answerOrAway = ${answerOrAway.toString()};
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  const old = (await caches.keys()).filter((k) => k !== "${SHARE_CACHE}"); // a file somebody shared waits there (Q0260)
  for (const k of old) await caches.delete(k);
  await self.clients.claim();
  if (old.length) for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url);
})()));
self.addEventListener("fetch", (e) => {
  if (e.request.mode === "navigate" && !/\\/(api|kb-file|rpc|mcp)(\\/|$)/.test(new URL(e.request.url).pathname)) e.respondWith(answerOrAway({ request: e.request }));
});
`;
export const AWAY_REGISTER = `if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);\n`;
