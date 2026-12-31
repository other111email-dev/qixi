/**
 * A Qixi server for the tests of signing in with Google or GitHub: as main.ts starts one, but it asks made-up services (B51_ENDPOINTS), never Google
 * or GitHub. With QIXI_SEVERAL_KBS=1 the front, whose knowledge bases are Qixi's own program.
 */
import { startQixiServer } from "../../../apps/qixi/src/qixi-server.ts";
import { Gate } from "../../../packages/server/src/access/gate.ts";
import { serverMode } from "../../../packages/server/src/access/server-mode.ts";

const server = serverMode()!, endpoints = JSON.parse(process.env.B51_ENDPOINTS!);
if (process.env.QIXI_SEVERAL_KBS === "1") await (await import("../../../apps/qixi/src/front/front-main.ts")).runFront(server, { endpoints });
else await startQixiServer({ pages: "built", server, signIn: true, host: { gate: new Gate({ server, endpoints }) } });
