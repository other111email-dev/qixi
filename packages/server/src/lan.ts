/**
 * Phones on the LAN (D0145): browsers allow the camera (and the microphone)
 * only on https or localhost, and the session refuses other machines
 * (D0076). With `ZHINU_LAN=1` the server also listens on HTTPS on the LAN
 * (port `$ZHINU_LAN_PORT`, default the web port + 1000) with a self-signed
 * certificate made here (Node's crypto, no dependency, no openssl), and lets
 * in only devices paired with a one-time link shown on this computer:
 *
 *   https://<this computer's LAN address>:<port>/pair/<code>
 *
 * Opening it (the QR code from `/phone` in the chat) sets a pairing cookie
 * on the phone; from then on that phone is a live client like this
 * computer's browser. Off by default; nothing changes without ZHINU_LAN.
 *
 * Certificate: ECDSA P-256, valid 397 days, subjectAltName = every LAN IPv4
 * address and the host name; kept in <config>/lan/ and remade when the
 * addresses change. The phone shows a certificate warning once (accept it,
 * or install lan/zhinu-lan.crt on the phone to trust it).
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttps, type Server as HttpsServer } from "node:https";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { homedir, hostname, networkInterfaces } from "node:os";
import { join } from "node:path";

// ── A minimal DER writer: just what a self-signed server certificate needs ──
const len = (n: number): Buffer => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const tlv = (tag: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items));
const int = (b: Buffer) => tlv(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const oid = (s: string): Buffer => {
  const p = s.split(".").map(Number);
  const out = [40 * p[0]! + p[1]!];
  for (const v of p.slice(2)) {
    const bytes = [v & 0x7f];
    for (let x = v >> 7; x > 0; x >>= 7) bytes.unshift((x & 0x7f) | 0x80);
    out.push(...bytes);
  }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const time = (d: Date) => {
  const s = d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${s.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${s}Z`));
};
const bits = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const octets = (b: Buffer) => tlv(0x04, b);
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), octets(value));
const ipBytes = (ip: string) => Buffer.from(ip.split(".").map(Number));

/** A self-signed ECDSA P-256 certificate for these host names and IPv4 addresses (PEM). */
export function selfSignedCert(names: string[], ips: string[], now = new Date()): { key: string; cert: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = seq(oid("1.2.840.10045.4.3.2"));
  const name = seq(set(seq(oid("2.5.4.3"), utf8(`Zhinü on ${hostname()}`.slice(0, 64)))));
  const until = new Date(now.getTime() + 397 * 86400_000);
  const san = seq(...names.map((n) => tlv(0x82, Buffer.from(n))), ...ips.map((ip) => tlv(0x87, ipBytes(ip))));
  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))), // v3
    int(randomBytes(16)),
    ecdsaSha256,
    name,
    seq(time(new Date(now.getTime() - 3600_000)), time(until)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, seq(
      ext("2.5.29.19", true, seq()), // basicConstraints: not a CA
      ext("2.5.29.15", true, bits(Buffer.from([0x80]))), // keyUsage: digitalSignature
      ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))), // extKeyUsage: serverAuth
      ext("2.5.29.17", false, san),
    )),
  );
  const sig = sign("sha256", tbs, { key: privateKey, dsaEncoding: "der" });
  const der = seq(tbs, ecdsaSha256, bits(sig));
  const pem = (label: string, b: Buffer) => `-----BEGIN ${label}-----\n${b.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n?$/, "\n")}-----END ${label}-----\n`;
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, cert: pem("CERTIFICATE", der) };
}

/** This computer's LAN IPv4 addresses (no loopback, no link-local). */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")).map((a) => a.address);
}

/** Pairing: one link to show on this computer, cookies for the phones that opened it. */
export class LanAccess {
  readonly code = randomBytes(12).toString("base64url");
  private tokens = new Set<string>();
  enabled = false;
  port = 0;

  /** A paired device's request (its cookie), for the session's and the API's "this computer only" check. */
  paired(req: IncomingMessage): boolean {
    if (!this.enabled) return false;
    const m = /(?:^|;\s*)zhinu_pair=([\w-]+)/.exec(String(req.headers.cookie ?? ""));
    if (!m) return false;
    const got = Buffer.from(m[1]!);
    return [...this.tokens].some((t) => t.length === got.length && timingSafeEqual(Buffer.from(t), got));
  }

  /** /pair/<code>: set the cookie and go to the app. True when handled. */
  handlePair(req: IncomingMessage, res: ServerResponse): boolean {
    const url = new URL(req.url ?? "/", "https://x");
    if (!url.pathname.startsWith("/pair/")) return false;
    const code = url.pathname.slice(6);
    if (!this.enabled || code.length !== this.code.length || !timingSafeEqual(Buffer.from(code), Buffer.from(this.code))) {
      res.statusCode = 403;
      res.setHeader("content-type", "text/plain; charset=utf-8");
      res.end("This pairing link isn't valid (Zhinü was restarted?). Type /phone in the chat on the computer for a new one.\n");
      return true;
    }
    const token = randomBytes(24).toString("base64url");
    this.tokens.add(token);
    res.statusCode = 302;
    res.setHeader("set-cookie", `zhinu_pair=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=31536000`);
    res.setHeader("location", "/");
    res.end();
    return true;
  }

  /** What /phone shows on this computer: the addresses to open, with the code. */
  info(): { enabled: boolean; urls: string[]; pairUrl?: string; fingerprint?: string; hint?: string } {
    if (!this.enabled) return { enabled: false, urls: [], hint: "Phones on the Wi-Fi: start Zhinü with ZHINU_LAN=1 (e.g. ZHINU_LAN=1 pnpm --filter @zhinu/web dev), then type /phone again." };
    const urls = lanAddresses().map((ip) => `https://${ip}:${this.port}`);
    return { enabled: true, urls, ...(urls[0] ? { pairUrl: `${urls[0]}/pair/${this.code}` } : {}), ...(this.fingerprint ? { fingerprint: this.fingerprint } : {}) };
  }
  fingerprint?: string;
}

/** The one pairing state for this process (the session's upgrade check and the API read it). */
export const lan = new LanAccess();

/** Is this request from a device that may use the session: this computer, or a paired phone on the LAN? */
export function trustedRemote(req: IncomingMessage): boolean {
  if (!lan.paired(req)) return false;
  // A paired cookie is only good from Zhinü's own page (no cross-site WebSocket).
  const origin = req.headers.origin;
  return !origin || origin === `https://${req.headers.host}`;
}

/**
 * Listen on HTTPS on the LAN, handing every request and upgrade to `http` (the dev server or the desktop app's
 * server), so the page, its API and the session are the same ones. Returns the HTTPS server.
 */
export function startLan(http: Server, port: number, configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")): HttpsServer {
  const dir = join(configDir, "lan");
  mkdirSync(dir, { recursive: true });
  const ips = lanAddresses();
  const names = ["localhost", hostname(), `${hostname()}.local`];
  const certFile = join(dir, "zhinu-lan.crt"), keyFile = join(dir, "zhinu-lan.key");
  let key = existsSync(keyFile) ? readFileSync(keyFile, "utf8") : "", cert = existsSync(certFile) ? readFileSync(certFile, "utf8") : "";
  try {
    const x = cert && new X509Certificate(cert);
    const fresh = x && new Date(x.validTo).getTime() > Date.now() + 7 * 86400_000 && ips.every((ip) => x.subjectAltName?.includes(`IP Address:${ip}`)) && createPublicKey(createPrivateKey(key)).export({ type: "spki", format: "der" }).equals(x.publicKey.export({ type: "spki", format: "der" }));
    if (!fresh) throw new Error("remake");
  } catch {
    ({ key, cert } = selfSignedCert(names, ips));
    writeFileSync(keyFile, key, { mode: 0o600 });
    writeFileSync(certFile, cert);
  }
  lan.fingerprint = createHash("sha256").update(new X509Certificate(cert).raw).digest("hex").toUpperCase().match(/../g)!.join(":");
  const https = createHttps({ key, cert }, (req, res) => {
    if (lan.handlePair(req, res)) return;
    http.emit("request", req, res);
  });
  https.on("upgrade", (req, socket, head) => http.emit("upgrade", req, socket, head));
  https.listen(port, "0.0.0.0");
  lan.enabled = true;
  lan.port = port;
  const i = lan.info();
  console.log(`Zhinü: phones on this Wi-Fi can open ${i.pairUrl ?? `https://<this computer>:${port}/pair/${lan.code}`} (accept the certificate warning once; type /phone in the chat for a QR code).`);
  return https;
}
