// A throwaway Qixi server for the benchmark (batch 41 b1, Q0052): the checkout given by --repo, its built pages
// (`apps/zhinu/web/dist`, `apps/niulang/dist`, as the installed Qixi serves them, Q0051), on --port. The caller
// (run.mjs) sets ZHINU_KB to a copy of a knowledge base and every config folder to a throwaway one; this file
// refuses to start without them, so it can never open Ben's real folder or write his settings.
//
//   node scripts/bench/qixi-server.mjs --repo <checkout> --port <n>
//
// Prints `BENCH-LISTENING <port>` once the port answers. With BENCH_RPC_LOG=<file>, one JSON line per handled
// RPC (method, wall ms, process CPU ms), as the open breakdown's launcher did.
import { appendFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { repo: { type: "string" }, port: { type: "string" }, pages: { type: "string", default: "built" } } });
// Never Ben's own server's port (batch 41 ra): a bench server is always a throwaway one beside it.
if (Number(values.port) === 5173) throw new Error("bench server: refusing port 5173 (Ben's own Qixi server): use a spare port");
const repo = resolve(values.repo ?? ".");
for (const v of ["ZHINU_KB", "ZHINU_CONFIG_DIR", "XDG_CONFIG_HOME", "KICAD_CONFIG_HOME"])
  if (!process.env[v]) throw new Error(`bench server: ${v} must be set to a throwaway folder (run.mjs does it)`);
const real = resolve(process.env.HOME ?? "/", "Desktop/Qixi");
if (resolve(process.env.ZHINU_KB).startsWith(real)) throw new Error(`bench server: refusing to open ${process.env.ZHINU_KB}: copies only`);
const pages = values.pages === "dev" ? true : values.pages === "none" ? false : "built";
if (pages === "built")
  for (const d of ["apps/zhinu/web/dist/index.html", "apps/niulang/dist/index.html"])
    if (!existsSync(resolve(repo, d))) throw new Error(`bench server: no ${d} in ${repo}; build the pages first (run.mjs --build)`);

const log = process.env.BENCH_RPC_LOG;
if (log) {
  // Wrap each handler the session looks up, if this checkout's Session has the hook the breakdown used.
  try {
    const { Session } = await import(pathToFileURL(resolve(repo, "packages/server/src/session.ts")).href);
    const orig = Session?.prototype?.handlerFor;
    if (typeof orig === "function")
      Session.prototype.handlerFor = function (client, method, ...rest) {
        const h = orig.call(this, client, method, ...rest);
        if (typeof h !== "function") return h;
        return async function (...args) {
          const t0 = performance.now(), c0 = process.cpuUsage();
          let ok = true;
          try {
            return await h.apply(this, args);
          } catch (e) {
            ok = false;
            throw e;
          } finally {
            const c = process.cpuUsage(c0);
            appendFileSync(log, JSON.stringify({ m: method, start: Date.now(), ms: +(performance.now() - t0).toFixed(1), procCpuMs: Math.round((c.user + c.system) / 1000), ok }) + "\n");
          }
        };
      };
  } catch (e) {
    console.error(`bench server: no RPC log (${e.message})`);
  }
}

const { startQixiServer } = await import(pathToFileURL(resolve(repo, "apps/qixi/src/qixi-server.ts")).href);
const s = await startQixiServer({ port: Number(values.port ?? 0), pages, workspace: process.env.ZHINU_KB });
console.log(`BENCH-LISTENING ${s.port}`);
const stop = () => s.close().finally(() => process.exit(0));
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
