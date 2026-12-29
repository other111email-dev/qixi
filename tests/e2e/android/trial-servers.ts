/**
 * What the Qixi ChatGPT trial (apps/android/trial, Q0190) talks to in its checks: a throwaway Qixi as a phone reaches one, and
 * the made-up OpenAI (packages/server/src/ai/chatgpt-stub.ts) over https at other.test:7446, where the build for tests looks for it.
 */
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { join } from "node:path";
import { AccessStore } from "../../../packages/server/src/access/store.ts";
import { chatGptStub } from "../../../packages/server/src/ai/chatgpt-stub.ts";
import { setupMessage } from "../../../packages/workbench/src/chat/agent-forms.ts";
import { behindProxy } from "../qixi/behind-proxy.ts";

export const PORT = 7443, OPENAI = 7446;

export async function trialServers(tls: { key: string; cert: string }) {
  /** The keys that were shown to Qixi. */
  const keys = new Set<string>();
  const q = await behindProxy(PORT, {}, undefined, { tls, change: (h) => (h.authorization && keys.add(h.authorization.replace(/^Bearer /, "")), h) });
  const ai = await chatGptStub(), port = Number(new URL(ai.url).port);
  ai.url = `https://other.test:${OPENAI}`;
  /** The addresses asked for, with what follows the "?". */
  const asked: string[] = [];
  const front = createServer(tls, (req, res) => {
    asked.push(String(req.url));
    const up = request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((ok) => front.listen(OPENAI, "127.0.0.1", ok));
  return {
    q, ai, asked, keys,
    kb: join(q.config, "../kb"),
    /** What Copy setup message gives this person, who is signed in on a device. */
    setup(person: string): string {
      const f = JSON.parse(readFileSync(join(q.config, "access.json"), "utf8")) as { devices: { id: string; person: string; program?: boolean }[] };
      return setupMessage(`${q.base}/connect.md`, new AccessStore(q.config).setupCode(person, f.devices.find((d) => d.person === person && !d.program)!.id).code);
    },
    async stop() {
      front.close();
      front.closeAllConnections();
      ai.close();
      await q.stop();
    },
  };
}
