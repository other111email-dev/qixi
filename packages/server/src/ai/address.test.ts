/** An address a person gives always ends in an answer or an error: a call that never ends would hold their place in the queue (Q0080). */
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as httpServer, type Server as HttpServer } from "node:http";
import { createServer as httpsServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
import { ANSWER_MAX, guardedFetch, OWN_UNKNOWN, plainFetch } from "./address.ts";

let s: Server | undefined;
afterEach(() => void s?.close());

it.each([
  ["switches to another protocol", "HTTP/1.1 101 Switching Protocols\r\nUpgrade: x\r\nConnection: Upgrade\r\n\r\n"],
  ["closes without a word", ""],
  ["stops in the middle", "HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nshort"],
])("one that %s", async (_what, said) => {
  s = createServer((c) => {
    c.on("error", () => undefined);
    c.once("data", () => (said.includes("101") ? c.write(said) : c.end(said)));
  });
  await new Promise<void>((ok) => s!.listen(0, "127.0.0.1", ok));
  const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const r = await Promise.race([guardedFetch({ allowed: [at] })(`${at}/v1/models`).then(() => "answered", () => "error"), new Promise((ok) => setTimeout(ok, 3000, "never ended"))]);
  expect(r).toBe("error");
});

it("an error says whether the service had the question: it may have charged for it", async () => {
  s = createServer((c) => void c.on("error", () => undefined).once("data", () => c.destroy()));
  await new Promise<void>((ok) => s!.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port, ask = () => plainFetch(`http://127.0.0.1:${port}/`, { method: "POST", body: "a question" }).then(() => undefined, (e: { sent?: boolean }) => e.sent);
  expect(await ask()).toBe(true);
  await new Promise((ok) => s!.close(ok));
  expect(await ask()).toBe(false);
});

it("nothing is asked while this server's own address can't be looked up", async () => {
  await expect(guardedFetch({ allowed: [], own: "no-such-name.invalid" })("https://example.com/v1/models")).rejects.toThrow(OWN_UNKNOWN);
});

const listening = async (h: HttpServer | ReturnType<typeof httpsServer>) => {
  s = h as unknown as Server;
  await new Promise<void>((ok) => h.listen(0, "127.0.0.1", ok));
  return (h.address() as AddressInfo).port;
};

it("an answer packed although it was asked not to is read, up to the same length", async () => {
  const said = JSON.stringify({ data: [{ id: "big-model" }] });
  const kinds: Record<string, [string, Buffer]> = {
    "/gzip": ["gzip", gzipSync(said)], "/deflate": ["deflate", deflateSync(said)], "/br": ["br", brotliCompressSync(said)],
    "/bomb": ["gzip", gzipSync(Buffer.alloc(ANSWER_MAX + 1, 97))], "/broken": ["gzip", Buffer.from(said)], "/odd": ["zstd", Buffer.from(said)],
  };
  const port = await listening(httpServer((q, r) => {
    const [how, body] = kinds[q.url!]!;
    r.writeHead(200, { "content-type": "application/json", "content-encoding": how });
    r.end(body);
  }));
  const get = async (path: string) => (await plainFetch(`http://127.0.0.1:${port}${path}`)).text();
  for (const path of ["/gzip", "/deflate", "/br"]) expect(await get(path), path).toBe(said);
  await expect(get("/bomb")).rejects.toThrow("too long");
  await expect(get("/broken")).rejects.toThrow("damaged");
  await expect(get("/odd")).rejects.toThrow("doesn't read");
});

it("a certificate nobody vouches for is refused, before anything is sent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-cert-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem")], { stdio: "ignore" });
  let asked = 0;
  const port = await listening(httpsServer({ key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) }, (_q, r) => (asked++, r.end("{}"))));
  const at = `https://127.0.0.1:${port}`;
  for (const f of [guardedFetch({ allowed: [at] }), plainFetch]) await expect(f(`${at}/v1/models`)).rejects.toMatchObject({ code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
  expect(asked).toBe(0);
});
