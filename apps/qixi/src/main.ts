/**
 * Starts the Qixi server (Zhinü D0251): `node apps/qixi/src/main.ts` (what scripts/qixi-server.sh runs).
 * QIXI_PORT (default 5173), ZHINU_KB (default Zhinü's workspace, D0040), QIXI_NO_PAGES=1 for the session only.
 */
import { NIULANG_BASE, startQixiServer } from "./qixi-server.ts";

const s = await startQixiServer({ pages: process.env["QIXI_NO_PAGES"] !== "1" });
const base = `http://localhost:${s.port}`;
console.log(`Qixi server on ${base}: Zhinü at ${base}/, Niulang at ${base}${NIULANG_BASE}, the session at ws://localhost:${s.port}/rpc, over ${s.workspace}`);
