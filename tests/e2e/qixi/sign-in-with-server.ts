/** A Qixi server for b51-i-sign-in-with.spec.ts: as main.ts starts one, but it asks made-up services (B51_ENDPOINTS), never Google or GitHub. */
import { startQixiServer } from "../../../apps/qixi/src/qixi-server.ts";
import { Gate } from "../../../packages/server/src/access/gate.ts";
import { serverMode } from "../../../packages/server/src/access/server-mode.ts";

const server = serverMode()!;
await startQixiServer({ pages: "built", server, signIn: true, host: { gate: new Gate({ server, endpoints: JSON.parse(process.env.B51_ENDPOINTS!) }) } });
