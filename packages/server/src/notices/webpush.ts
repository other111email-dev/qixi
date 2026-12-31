/**
 * Web Push with Node's own crypto (Q0260): the message is encrypted for one browser (RFC 8291, aes128gcm of RFC 8188), and the
 * request says who sends it with a key of this server's (VAPID, RFC 8292). A push service sees when, where to, how long
 * (always the same) and this server's address; never the text.
 */
import { createCipheriv, createECDH, createPrivateKey, createPublicKey, type ECDH, generateKeyPairSync, hkdfSync, type JsonWebKey, randomBytes, sign } from "node:crypto";

/** What a browser gives for its messages: where to send them, its key and its secret (base64url). */
export interface PushTo { endpoint: string; p256dh: string; auth: string }

/** Every message has this many bytes before encryption, so its length says nothing. A push service takes 4096 in all (RFC 8030, 7.2). Chosen. */
export const PADDED = 2048;
const RECORD = 4096;
const bytes = (s: string) => Buffer.from(s, "base64url");

/** This server's key for Web Push, as it is kept. */
export const makeKey = (): JsonWebKey => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
/** The public half as a browser wants it (applicationServerKey): the uncompressed point, base64url. */
export function publicKey(jwk: JsonWebKey): string {
  const pub = createPublicKey(createPrivateKey({ key: jwk, format: "jwk" })).export({ format: "jwk" });
  return Buffer.concat([Buffer.from([4]), bytes(pub.x!), bytes(pub.y!)]).toString("base64url");
}

/** A browser's key is a point on the curve, its secret 16 bytes. Anything else is no subscription. */
export function goodKeys(p256dh: unknown, auth: unknown): boolean {
  if (typeof p256dh !== "string" || typeof auth !== "string" || !/^[\w-]{86,88}={0,2}$/.test(p256dh) || !/^[\w-]{21,24}={0,2}$/.test(auth)) return false;
  const p = bytes(p256dh);
  if (p.length !== 65 || p[0] !== 4 || bytes(auth).length !== 16) return false;
  try {
    const own = createECDH("prime256v1");
    own.generateKeys();
    own.computeSecret(p);
    return true;
  } catch {
    return false;
  }
}

/** RFC 8291, 3.4. `own` and `salt` are new for every message; a test gives those of the RFC's example. `pad`: 0 for none. */
export function encrypt(text: Buffer, to: Pick<PushTo, "p256dh" | "auth">, o: { own?: ECDH; salt?: Buffer; pad?: number } = {}): Buffer {
  const own = o.own ?? createECDH("prime256v1");
  if (!o.own) own.generateKeys();
  const salt = o.salt ?? randomBytes(16), theirs = bytes(to.p256dh), mine = own.getPublicKey();
  const ikm = Buffer.from(hkdfSync("sha256", own.computeSecret(theirs), bytes(to.auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine]), 32));
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16)), nonce = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12));
  if (text.length > (o.pad ?? RECORD - 17)) throw new Error("That is too long for a notification");
  // One record, the last: the text, a 2, then zeros (RFC 8188, 2).
  const plain = Buffer.concat([text, Buffer.from([2]), Buffer.alloc(o.pad ? o.pad - text.length : 0)]);
  const c = createCipheriv("aes-128-gcm", key, nonce), size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, c.update(plain), c.final(), c.getAuthTag()]);
}

/** RFC 8292: who sends this, for this push service alone, good for 12 hours (24 are the most). `sub`: where the server's admin can be found; an address of this server, no person. */
export function vapid(jwk: JsonWebKey, endpoint: string, sub: string, now = Date.now()): string {
  const part = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const said = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub })}`;
  const by = sign("sha256", Buffer.from(said), { key: createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" });
  return `vapid t=${said}.${by.toString("base64url")}, k=${publicKey(jwk)}`;
}
