/**
 * How the service worker answers a visit to a page (batch 49; D0020, D0045): the server is asked first, and the page
 * kept at the last visit opens only when it can't be reached. Answering from the cache first showed the page of before an
 * update, and that page's windows asked for code that the new worker had just cleared away.
 *
 * Workbox writes both functions into sw.js as they stand here (vite.config.ts), so each uses only what a worker has and
 * nothing from outside itself. Unit test: page-visits.test.ts; in a browser: tests/e2e/b49-d-page-visits.spec.ts.
 */
interface Visit { request: Request }

/** The pages it may answer for. Never the live session and the API, Niulang's pages and the workspace's files, which the
 *  Qixi server serves beside Zhinü's (Q0051), nor the sign-in page (Q0058): those go to the server without it. */
export const isPageVisit = ({ request, url, sameOrigin }: Visit & { url: URL; sameOrigin: boolean }): boolean =>
  sameOrigin && request.mode === "navigate" && !/^\/(api\/|rpc|niulang(\/|$)|kb-file\/|sign-in)/.test(url.pathname);

/** The server's answer as it is, never kept (it may be a way to the sign-in page). Without one in five seconds, or with a
 *  proxy's word that Qixi isn't there (502 to 504, and not Qixi's own "starting" page), the kept page. */
export const answerPageVisit = async ({ request }: Visit): Promise<Response> => {
  const asked = fetch(request).catch(() => undefined);
  const answer = await Promise.race([asked, new Promise<undefined>((r) => setTimeout(r, 5000))]);
  if (answer && (answer.status < 502 || answer.status > 504 || answer.headers.has("x-qixi-server"))) return answer;
  const kept = await caches.match("/index.html", { ignoreSearch: true });
  return kept ?? (await asked) ?? Response.error();
};
