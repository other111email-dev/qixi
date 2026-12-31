#!/usr/bin/env node
/**
 * server-outside.mjs: what a stranger on the internet gets from a Qixi server (Q0104), and what somebody with a link gets
 * from the same address meanwhile. It asks the real address through the real proxy and sends no header of a proxy's.
 *
 *   node scripts/server-outside.mjs https://<name>                       a stranger only
 *   node scripts/server-outside.mjs https://<name> <sign-in link> [--flood] [--cells a,b]
 *
 * --flood: also a flood from this computer's address (Q0104's limit). Only on a server of your own: until about two
 * minutes later nobody new gets the page from that address. --cells: these must be there.
 * NODE_EXTRA_CA_CERTS=<file>: for a server whose proxy made its certificate itself.
 */
import { request } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";
import { connectSession } from "../packages/core/src/index.ts";

const [address, ...rest] = process.argv.slice(2);
if (!address?.startsWith("https://")) throw new Error("server-outside.mjs https://<name> [<sign-in link>] [--flood] [--cells a,b]");
const url = new URL(address), link = rest.find((x) => x.startsWith("https://")), flood = rest.includes("--flood");
const cells = rest.includes("--cells") ? rest[rest.indexOf("--cells") + 1].split(",") : [];
const ask = (path, headers = {}, body) => new Promise((ok, no) => {
  const r = request({ host: url.hostname, port: url.port || 443, path, method: body ? "POST" : "GET", headers }, (res) => {
    let text = "";
    res.on("data", (d) => (text += d));
    res.on("end", () => ok({ status: res.statusCode, text, headers: res.headers, cookie: String(res.headers["set-cookie"] ?? "").split(";")[0] }));
  });
  r.on("error", no);
  r.end(body && JSON.stringify(body));
});
const failed = [];
const check = (what, good, seen) => {
  console.log(`${good ? "ok    " : "FAILED"} ${what}: ${typeof seen === "string" ? seen : JSON.stringify(seen)}`);
  if (!good) failed.push(what);
};
const WS = createRequire(join(import.meta.dirname, "../packages/server/package.json"))("ws");
const socket = (headers) => new Promise((ok) => {
  const s = new WS(`wss://${url.host}/rpc`, { headers });
  s.on("open", () => (s.close(), ok("opened")));
  s.on("error", (e) => ok(e.message));
});

const page = await ask("/", { accept: "text/html" });
check("a stranger gets the sign-in page", page.status === 401 && /Sign in to Qixi/.test(page.text) && !/\/assets\//.test(page.text), `HTTP ${page.status}, ${page.text.length} characters`);
const got = {};
for (const path of ["/index.html", "/niulang/", "/assets/index.js", "/src/main.tsx", "/kb-file/_kb/kb.json", "/kb-file/README.md", "/api/whoami", "/api/designs", "/api/about", "/mcp", "/rpc", "/@fs/etc/passwd", "/.env", "/../../etc/passwd"]) got[path] = (await ask(path)).status;
check("and nothing else", Object.values(got).every((s) => s === 401 || s === 403), got);
const forged = { "x-forwarded-for": "127.0.0.1", "x-real-ip": "127.0.0.1", forwarded: "for=127.0.0.1", "x-forwarded-host": "localhost" };
check("headers that claim to be the server itself don't help", (await ask("/api/whoami", forged)).status === 403, "refused");
const ws = [await socket({}), await socket({ origin: url.origin }), await socket({ ...forged, origin: url.origin })];
check("no connection without signing in", ws.every((x) => x !== "opened"), ws);

if (link) {
  const code = new URL(link).hash.slice(1), call = (body) => ask("/sign-in", { origin: url.origin, "content-type": "application/json" }, body);
  const look = await call({ code, look: true }), signed = await call({ code });
  const cookie = signed.cookie;
  check("a link signs in", look.status === 200 && signed.status === 200 && cookie.startsWith("__Host-"), `HTTP ${look.status}, ${signed.status}`);
  check("a page of another site can't use the cookie", (await socket({ cookie, origin: "https://evil.example" })) !== "opened", "refused");
  const s = await connectSession(`wss://${url.host}/rpc`, { kind: "human", id: "x" }, class extends WS {
    constructor(to) {
      super(to, { headers: { origin: url.origin, cookie } });
    }
  }, 30_000);
  const { cells: there } = await s.call("kb.cells", {});
  const names = JSON.stringify(there);
  check("the session opens over wss", Array.isArray(there), `${there?.length} cells`);
  for (const c of cells) check(`the cell ${c} is there`, names.includes(c), c);
  if (flood) {
    const statuses = [];
    // Each request claims another address: only the proxy's own word may count.
    for (let i = 0; i < 1000; i += 40) statuses.push(...await Promise.all(Array.from({ length: 40 }, (_, j) => ask("/", { accept: "text/html", "x-forwarded-for": `198.51.100.${(i + j) % 250}` }).then((r) => r.status))));
    const n = statuses.filter((x) => x === 429).length;
    check("a flood from one address is refused, whatever it claims", n > 100 && statuses.slice(0, 400).every((x) => x === 401), `${n} of ${statuses.length} refused`);
    check("who is signed in there works on", (await ask("/", { cookie, accept: "text/html" })).status === 200 && Array.isArray((await s.call("kb.cells", {})).cells), "as before");
    check("and signing in still answers there", (await call({ code: "x".repeat(43), look: true })).status === 404, "a wrong link is a wrong link");
  }
  s.close();
}
console.log(failed.length ? `Failed: ${failed.join("; ")}` : "All as it should be.");
process.exit(failed.length ? 1 : 0);
