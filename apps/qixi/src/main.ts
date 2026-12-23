/**
 * Starts the Qixi server (Zhinü D0251): `node apps/qixi/src/main.ts` (what scripts/qixi-server.sh runs). The server
 * itself is server-main.ts; this file only turns on the compile cache and picks the pre-built bundle or the source
 * (node-start.ts, Q0053). QIXI_PORT (default 5173), ZHINU_KB (default Zhinü's workspace, D0040), QIXI_NO_PAGES=1 for
 * the session only, QIXI_PAGES=built for the built pages.
 */
import { startNode } from "./node-start.ts";

await startNode("server", new URL("./server-main.ts", import.meta.url));
