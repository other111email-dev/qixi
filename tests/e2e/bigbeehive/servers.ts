/**
 * What BigBeehive (apps/bigbeehive, Q0200) talks to in its checks: a throwaway Qixi as a phone reaches one, with several knowledge bases
 * as a public server has, and people who write in its rooms. Its pages are a stand-in: BigBeehive never opens one.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { Agent, request } from "node:https";
import { createRequire } from "node:module";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient, type SocketCtor } from "../../../packages/core/src/index.ts";
import { AccessStore } from "../../../packages/server/src/access/store.ts";
import { setupMessage } from "../../../packages/workbench/src/chat/agent-forms.ts";
import { behindProxy } from "../qixi/behind-proxy.ts";
import { e2eTmp } from "../run-tmp.ts";

/** The server's port; people and phones reach it at the next one. */
export const PORT = 7443;
const WebSocket = createRequire(new URL("../../../packages/server/package.json", import.meta.url))("ws") as new (url: string, o: object) => object;
const agent = new Agent({ rejectUnauthorized: false, lookup: (_h, o, done) => (typeof o === "object" && o.all ? (done as (e: null, a: object[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]) : (done as (e: null, a: string, f: number) => void)(null, "127.0.0.1", 4)) });

export async function hiveServers(tls: { key: string; cert: string }, port = PORT) {
  const pages = e2eTmp("pages-");
  mkdirSync(join(pages, "assets"), { recursive: true });
  writeFileSync(join(pages, "index.html"), "<!doctype html><title>Qixi</title>");
  /** The keys that were shown to Qixi, and the addresses asked for. */
  const keys = new Set<string>(), asked: string[] = [];
  const q = await behindProxy(port, { QIXI_SEVERAL_KBS: "1", QIXI_DIST_ZHINU: pages, QIXI_DIST_NIULANG: pages }, undefined, {
    tls, change: (h) => (h.authorization && keys.add(h.authorization.replace(/^Bearer /, "")), h),
  });
  q.front.on("request", (r) => asked.push(String(r.url)));
  q.front.on("upgrade", (r) => asked.push(String(r.url)));
  const at = `${q.base}/k/shared`, socket = `${at.replace("https:", "wss:")}/rpc`;
  const session = (actor: Actor, headers: Record<string, string>): Promise<SessionClient> =>
    connectSession(socket, actor, class extends WebSocket { constructor(url: string) { super(url, { agent, headers }); } } as unknown as SocketCtor, 30_000);
  return {
    q, keys, asked, session,
    /** Opens their invitation in a browser of theirs and connects as its page does. */
    async person(name: string, level: string): Promise<SessionClient> {
      const link = new URL(q.invite(name, level)), body = JSON.stringify({ code: link.hash.slice(1), confirm: true });
      const cookie = await new Promise<string>((ok, no) => request(new URL("/sign-in", q.base), { method: "POST", agent, headers: { origin: q.base, "content-type": "application/json", "content-length": Buffer.byteLength(body) } }, (r) => {
        let t = "";
        r.on("data", (d) => (t += d)).on("end", () => (r.statusCode === 200 ? ok(r.headers["set-cookie"]!.map((c) => c.split(";")[0]).join("; ")) : no(new Error(`sign-in: ${r.statusCode} ${t}`))));
      }).on("error", no).end(body));
      return session({ kind: "human", id: name }, { cookie, origin: q.base });
    },
    /** What Copy setup message gives this person, who is signed in on a device. */
    setup(person: string): string {
      const f = JSON.parse(readFileSync(join(q.config, "access.json"), "utf8")) as { devices: { id: string; person: string; program?: boolean }[] };
      return setupMessage(`${at}/connect.md`, new AccessStore(q.config).setupCode(person, f.devices.find((d) => d.person === person && !d.program)!.id).code);
    },
    /** As if a person ended all their programs' keys in Qixi. */
    endPrograms(person: string): void {
      const s = new AccessStore(q.config);
      for (const d of s.list().devices) if (d.person === person && (d as { program?: boolean }).program) s.removeDevice(d.id);
    },
    stop: () => q.stop(),
  };
}
