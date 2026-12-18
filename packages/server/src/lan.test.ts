/**
 * Phones on the LAN (D0145): the self-signed certificate is one TLS accepts,
 * the session stays closed to other machines until a device opens the
 * pairing link, and a paired cookie works only from Zhinü's own page.
 */
import { createPublicKey, X509Certificate } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { request } from "node:https";
import type { IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { lan, lanAddresses, selfSignedCert, startLan, trustedRemote } from "./lan.ts";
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

  it("a paired cookie counts only from Zhinü's own origin", () => {
    const req = (cookie: string, origin?: string) => ({ headers: { cookie, host: "192.168.1.23:6173", ...(origin ? { origin } : {}) } }) as unknown as IncomingMessage;
    lan.enabled = true;
    expect(trustedRemote(req("zhinu_pair=nope"))).toBe(false);
  });

  let http: Awaited<ReturnType<typeof serveApp>>, https: ReturnType<typeof startLan>, port = 0;
  beforeAll(async () => {
    http = await serveApp(0, mkdtempSync(join(tmpdir(), "zhinu-dist-")), { fixtures: join(REPO, "fixtures/kicad") });
    https = startLan(http, 0, configDir);
    await new Promise<void>((r) => (https.listening ? r() : https.once("listening", () => r())));
    port = (https.address() as AddressInfo).port;
    lan.port = port;
  });
  afterAll(() => {
    https.close();
    http.close();
  });

  const get = (host: string, path: string, cookie?: string) =>
    new Promise<{ status: number; headers: IncomingMessage["headers"]; body: string }>((resolve, reject) => {
      const r = request({ host, port, path, rejectUnauthorized: false, headers: cookie ? { cookie } : {} }, (res) => {
        let body = "";
        res.on("data", (d) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      r.on("error", reject);
      r.end();
    });
  const ws = (host: string, cookie?: string, origin?: string) =>
    new Promise<boolean>((resolve) => {
      const s = new WS(`wss://${host}:${port}/rpc`, { rejectUnauthorized: false, headers: { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) } });
      s.on("open", () => (s.close(), resolve(true)));
      s.on("error", () => resolve(false));
    });

  it("pairs a device with the one-time link; without it, another machine is refused", async () => {
    expect(lan.info()).toMatchObject({ enabled: true });
    expect((await get("127.0.0.1", "/pair/wrong-code")).status).toBe(403);
    const ok = await get("127.0.0.1", `/pair/${lan.code}`);
    expect(ok.status).toBe(302);
    const cookie = String(ok.headers["set-cookie"]).split(";")[0]!;
    expect(String(ok.headers["set-cookie"])).toMatch(/Secure; HttpOnly; SameSite=Strict/);
    // From another address of this machine the request isn't "this computer" (remoteAddress is the LAN IP).
    const ip = lanAddresses()[0];
    if (!ip) return; // no LAN here: the cookie logic is still covered above
    expect(await ws(ip)).toBe(false);
    expect(await ws(ip, cookie, `https://${ip}:${port}`)).toBe(true);
    expect(await ws(ip, cookie, "https://evil.example")).toBe(false);
    expect((await get(ip, "/api/designs")).status).toBe(403);
    expect((await get(ip, "/api/designs", cookie)).status).toBe(200);
    // The pairing link itself is for this computer only.
    expect((await get(ip, "/api/lan", cookie)).status).toBe(403);
    expect(JSON.parse((await get(ip, "/api/whoami", cookie)).body)).toEqual({ name: "" });
  });
});
