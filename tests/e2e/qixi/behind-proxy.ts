/**
 * Qixi as a server (`QIXI_SERVER=1`, Q0059) for the browser specs, reached as people reach one: HTTPS and a proxy in
 * front (a small one here, adding what Caddy and `tailscale serve` add), and the server knowing only its public name.
 * It needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { type IncomingHttpHeaders, type IncomingMessage, request, type ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { join } from "node:path";
import { type Browser, chromium } from "@playwright/test";
import { selfSignedCert } from "../../../packages/server/src/lan.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const NAME = "qixi.test";
const REPO = join(import.meta.dirname, "../../..");
export const PAGES_BUILT = ["apps/zhinu/web/dist/index.html", "apps/niulang/dist/index.html"].every((f) => existsSync(join(REPO, f)));

export interface ServerBehindProxy {
  /** Its public address. */
  base: string;
  /** What it printed so far. */
  log(): string;
  /** Where its server.json is. */
  config: string;
  /** A browser that knows the public name. */
  browser: Browser;
  /** A sign-in link, as `sudo qixi-server invite` makes it. */
  invite(name: string, level: string): string;
  /** `sudo qixi-server people …`, with what is typed. */
  people(args: string[], typed?: string): string;
  /** Its server ends, `between` happens, and it starts again: an update, for the pages that are open. */
  restart(between?: () => void): Promise<void>;
  stop(): Promise<void>;
}

/** What a proxy sends on: the Host as asked, and who asked. */
const passOn = (req: IncomingMessage, change: (h: IncomingHttpHeaders) => IncomingHttpHeaders) => ({ ...change(req.headers), "x-forwarded-for": "203.0.113.9", "x-forwarded-proto": "https", "x-forwarded-host": String(req.headers.host) });

/** `behindProxy` with a browser that knows it. `workers`: it also takes a service worker from there, which Chromium doesn't with a certificate made here. */
export async function serverBehindProxy(port: number, extra: NodeJS.ProcessEnv = {}, program?: string, workers = false): Promise<ServerBehindProxy> {
  const s = await behindProxy(port, extra, program);
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${NAME} 127.0.0.1`, ...(workers ? ["--ignore-certificate-errors"] : [])] });
  return { ...s, browser, stop: async () => (await browser.close(), s.stop()) };
}

/**
 * Qixi on `port` over a throwaway copy of the knowledge base, the proxy on `port + 1`. `program`: another one than Qixi's own
 * start. Nobody is asked for the rules (Q0590) unless `extra` says who runs it, or QIXI_RULES: "". `tls`: a certificate for qixi.test; `change`: what the proxy does to what a browser sends; `answer`: true when it answered itself.
 */
export async function behindProxy(port: number, extra: NodeJS.ProcessEnv = {}, program = "apps/qixi/src/main.ts", o: { tls?: { key: string; cert: string }; change?: (h: IncomingHttpHeaders) => IncomingHttpHeaders; answer?: (req: IncomingMessage, res: ServerResponse) => boolean } = {}): Promise<Omit<ServerBehindProxy, "browser"> & { front: Server }> {
  const change = o.change ?? ((h) => h);
  const tmp = e2eTmp("server-"), ws = join(tmp, "kb");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  const base = `https://${NAME}:${port + 1}`, config = join(tmp, "config");
  const env: NodeJS.ProcessEnv = { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: config, ZHINU_FEATURES: "all", QIXI_PORT: String(port), QIXI_SERVER: "1", QIXI_PUBLIC_URL: base, QIXI_RULES: extra["QIXI_OPERATOR"] ? "" : "later", ...extra };
  let log = "";
  const sockets = new Set<import("node:stream").Duplex>();
  const status = () => new Promise<number>((ok) => request({ host: "127.0.0.1", port, path: "/api/whoami", headers: { host: `${NAME}:${port + 1}` } }, (r) => (r.resume(), ok(r.statusCode ?? 0))).on("error", () => ok(0)).end());
  const start = async () => {
    const s = spawn(process.execPath, [program], { cwd: REPO, env, stdio: ["ignore", "pipe", "pipe"] });
    for (const x of [s.stdout!, s.stderr!]) x.on("data", (d) => (log += d));
    for (const until = Date.now() + 90_000; (await status()) !== 403; await new Promise((ok) => setTimeout(ok, 200))) {
      if (s.exitCode === null && Date.now() < until) continue;
      s.kill();
      throw new Error(`The server didn't start:\n${log}`);
    }
    return s;
  };
  let server = await start();

  const { key, cert } = o.tls ?? selfSignedCert([NAME], ["127.0.0.1"]);
  const front = createServer({ key, cert }, (req, res) => {
    if (o.answer?.(req, res)) return;
    const up = request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers: passOn(req, change) }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  });
  front.on("upgrade", (req, socket, head) => {
    const up = request({ host: "127.0.0.1", port, path: req.url, headers: passOn(req, change) });
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket)).on("error", () => up.destroy());
    up.on("error", () => socket.destroy());
    up.on("response", (r) => socket.end(`HTTP/1.1 ${r.statusCode} no\r\n\r\n`));
    up.on("upgrade", (r, behind, first) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${r.rawHeaders.reduce((a, h, i) => a + h + (i % 2 ? "\r\n" : ": "), "")}\r\n`);
      socket.write(first);
      behind.write(head);
      behind.on("error", () => socket.destroy()).on("close", () => socket.destroy());
      socket.on("close", () => behind.destroy());
      behind.pipe(socket).pipe(behind);
    });
    up.end();
  });
  await new Promise<void>((ok) => front.listen(port + 1, "127.0.0.1", ok));
  return {
    base, config, front,
    log: () => log,
    invite: (name, level) => /https:\S+\/sign-in#[\w-]{43}/.exec(execFileSync(process.execPath, ["packages/cli/src/main.ts", "people", "invite", name, "--as", level, "--url", base], { cwd: REPO, env, encoding: "utf8" }))![0],
    people: (args, typed = "") => execFileSync(process.execPath, ["packages/cli/src/main.ts", "people", ...args], { cwd: REPO, env, encoding: "utf8", input: typed }),
    restart: async (between) => {
      await endServer(server);
      between?.();
      server = await start();
    },
    stop: async () => {
      for (const s of sockets) s.destroy();
      front.close();
      await endServer(server);
    },
  };
}
