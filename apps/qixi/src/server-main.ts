/**
 * The Qixi server program (Zhinü D0251), started by main.ts (node-start.ts: compile cache, pre-built bundle, Q0053).
 * QIXI_PORT (default 5173), ZHINU_KB (default Zhinü's workspace, D0040), QIXI_NO_PAGES=1 for the session only,
 * QIXI_PAGES=built for both apps' built pages (`dist/`, as the installed Qixi) instead of Vite's dev servers
 * (scripts/qixi-server.sh sets it unless QIXI_DEV=1, batch 41 d1), QIXI_DIST_ZHINU / QIXI_DIST_NIULANG other build folders.
 *
 * Listen first (qixi-listen.ts): the port answers before the server's code is loaded; requests wait until it's ready.
 */
import { listenEarly } from "./qixi-listen.ts";

const early = await listenEarly({ port: Number(process.env["QIXI_PORT"] ?? 5173) });
const { NIULANG_BASE, startQixiServer } = await import("./qixi-server.ts");
const pages = process.env["QIXI_NO_PAGES"] === "1" ? false : process.env["QIXI_PAGES"] === "built" ? "built" : true;
// QIXI_DIST_ZHINU / QIXI_DIST_NIULANG: other build folders (scripts/qixi-server.sh's tests use a stand-in dist).
const dist = { ...(process.env["QIXI_DIST_ZHINU"] ? { zhinu: process.env["QIXI_DIST_ZHINU"] } : {}), ...(process.env["QIXI_DIST_NIULANG"] ? { niulang: process.env["QIXI_DIST_NIULANG"] } : {}) };
const s = await startQixiServer({ pages, early, dist });
const base = `http://localhost:${s.port}`;
console.log(`Qixi server on ${base}: Zhinü at ${base}/, Niulang at ${base}${NIULANG_BASE}, the session at ws://localhost:${s.port}/rpc, over ${s.workspace} (pages: ${s.pages === "built" ? "built, dist/" : s.pages === "dev" ? "Vite dev mode" : "none"})`);
