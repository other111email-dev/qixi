/**
 * Qixi Connect as the server hands it out, built from this source before any spec starts. Without it a server offers no update (Q0571), and a
 * checkout has none until something builds it: a spec then passes on one computer and fails on the next.
 */
import { join } from "node:path";
import { buildConnect, CONNECT_FILE } from "../../../apps/qixi/src/build-connect.ts";

export default async function connectFile(): Promise<void> {
  const root = join(import.meta.dirname, "../../..");
  await buildConnect(root, join(root, "apps/qixi/dist/node", CONNECT_FILE));
}
