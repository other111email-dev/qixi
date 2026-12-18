/**
 * The dev stand-in for Niulang's server (Niulang D0008 transport: `POST /rpc`, `GET /kb-file/<path>`), on
 * NIULANG_PORT (default 5184) over NIULANG_KB (default the app's test fixture). Replaced by S1's
 * `packages/kb-niulang/src/server.ts` at merge (apps/niulang/README.md).
 */
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { kbFile, stubHandlers } from "./stub.ts";

const root = resolve(process.env.NIULANG_KB ?? join(dirname(fileURLToPath(import.meta.url)), "../test/fixture-kb"));
const port = Number(process.env.NIULANG_PORT ?? 5184);
const handlers = stubHandlers(root) as unknown as Record<string, (p: unknown) => Promise<unknown>>;

createServer(async (req, res) => {
  try {
    if (req.method === "POST" && req.url === "/rpc") {
      let body = "";
      for await (const c of req) body += c;
      const { method, params } = JSON.parse(body) as { method: string; params: unknown };
      const h = handlers[method];
      if (!h) throw new Error(`Unknown method ${method}.`);
      const result = await h(params ?? {});
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result }));
    } else if (req.method === "GET" && req.url?.startsWith("/kb-file/")) {
      const data = kbFile(root, decodeURIComponent(req.url.slice("/kb-file/".length)));
      res.writeHead(200, { "content-type": "application/octet-stream" }).end(data);
    } else res.writeHead(404).end("not found");
  } catch (e) {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: e instanceof Error ? e.message : String(e) } }));
  }
}).listen(port, () => console.log(`niulang stub server on http://127.0.0.1:${port} (kb ${root})`));
