/**
 * Phones on the LAN (D0145): the self-signed certificate is one TLS accepts,
 * the session stays closed to other machines until a device signs in with
 * a one-time link (Q0058), and its cookie works only from Zhinü's own page.
 */
import { createPublicKey, X509Certificate } from "node:crypto";
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { request } from "node:https";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { lanAddresses, selfSignedCert } from "./lan.ts";
import { AccessStore } from "./access/store.ts";
import { serveApp } from "./http.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
const configDir = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CONFIG_DIR = configDir;
const REPO = join(import.meta.dirname, "../../..");

describe("phones on the LAN (D0145)", () => {
  it("makes a certificate Node's X.509 reads and verifies: P-256, names and addresses, ~13 months", () => {
    const { key, cert } = selfSignedCert(["localhost", "bench-pc.local"], ["192.168.1.23", "10.0.0.5"], new Date("2026-11-21T00:00:00Z"));
    const x = new X509Certificate(cert);
    expect(x.verify(createPublicKey(key))).toBe(true);
    expect(x.subjectAltName).toBe("DNS:localhost, DNS:bench-pc.local, IP Address:192.168.1.23, IP Address:10.0.0.5");
    expect(x.ca).toBe(false);
    expect(x.publicKey.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
    expect(new Date(x.validTo).getTime() - new Date("2026-11-21T00:00:00Z").getTime()).toBe(397 * 86400_000);
    expect(x.checkHost("bench-pc.local")).toBe("bench-pc.local");
    expect(x.checkIP("192.168.1.23")).toBe("192.168.1.23");
  });

  // One random serial number in 512 begins like the first two: the certificate couldn't be read, and no phone got in.
  it.each(["007f" + "11".repeat(14), "0000" + "22".repeat(14), "0080" + "33".repeat(14), "ff".repeat(16), "01".repeat(16)])("reads one with the serial number %s", (hex) => {
    const { key, cert } = selfSignedCert(["localhost"], [], new Date("2026-11-21T00:00:00Z"), Buffer.from(hex, "hex"));
    const x = new X509Certificate(cert);
    expect(x.verify(createPublicKey(key))).toBe(true);
    expect(BigInt(`0x${x.serialNumber}`)).toBe(BigInt(`0x${hex}`));
  });

  let http: Awaited<ReturnType<typeof serveApp>>, port = 0;
  beforeAll(async () => {
    // A free port first (ZHINU_LAN_PORT=0 would be taken as "unset").
    const probe = createServer();
    await new Promise<void>((r) => probe.listen(0, r));
    port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    process.env.ZHINU_LAN = "1";
    process.env.ZHINU_LAN_PORT = String(port);
    http = await serveApp(0, mkdtempSync(join(tmpdir(), "zhinu-dist-")), { fixtures: join(REPO, "fixtures/kicad") });
    delete process.env.ZHINU_LAN;
    delete process.env.ZHINU_LAN_PORT;
    for (let i = 0; i < 100 && !(await get("127.0.0.1", "/sign-in").catch(() => undefined)); i++) await new Promise((r) => setTimeout(r, 50));
  });
  afterAll(() => void http.close());

  const get = (host: string, path: string, cookie?: string, post?: { body: unknown; origin?: string }) =>
    new Promise<{ status: number; headers: IncomingMessage["headers"]; body: string }>((resolve, reject) => {
      const r = request({ host, port, path, rejectUnauthorized: false, method: post ? "POST" : "GET", headers: { ...(cookie ? { cookie } : {}), ...(post ? { "content-type": "application/json", origin: post.origin ?? `https://${host}:${port}` } : {}) } }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      r.on("error", reject);
      r.end(post ? JSON.stringify(post.body) : undefined);
    });
  const ws = (host: string, cookie?: string, origin?: string) =>
    new Promise<boolean>((resolve) => {
      const s = new WS(`wss://${host}:${port}/rpc`, { rejectUnauthorized: false, headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) } });
      s.on("open", () => (s.close(), resolve(true)));
      s.on("error", () => resolve(false));
    });

  it("signs a device in with a one-time link; without it, another machine gets only the sign-in page", async () => {
    // From another address of this machine the request isn't "this computer" (remoteAddress is the LAN IP).
    const ip = lanAddresses()[0];
    if (!ip) return; // no LAN here: access/gate.test.ts covers the rest
    expect((await get(ip, "/api/designs")).status).toBe(403);
    expect((await get(ip, "/index.html")).status).toBe(401);
    expect(await ws(ip)).toBe(false);
    const { code } = new AccessStore(configDir).invite({ person: "Ben", level: "owner", by: "Ben" });
    expect((await get(ip, "/sign-in", undefined, { body: { code: "wrong" } })).status).toBe(404);
    expect((await get(ip, "/sign-in", undefined, { body: { code }, origin: "https://evil.example" })).status).toBe(403);
    const ok = await get(ip, "/sign-in", undefined, { body: { code } });
    expect(ok.status).toBe(200);
    expect(String(ok.headers["set-cookie"])).toMatch(/^__Host-qixi_device_\d+=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    const cookie = String(ok.headers["set-cookie"]).split(";")[0]!;
    expect(await ws(ip, cookie, `https://${ip}:${port}`)).toBe(true);
    expect(await ws(ip, cookie, "https://evil.example")).toBe(false);
    expect((await get(ip, "/api/designs", cookie)).status).toBe(200);
    expect(JSON.parse((await get(ip, "/api/whoami", cookie)).body)).toMatchObject({ name: "Ben", level: "owner" });
    // Once only.
    expect((await get(ip, "/sign-in", undefined, { body: { code } })).status).toBe(404);
  });
});
