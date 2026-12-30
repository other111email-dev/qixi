/** Web Push against the RFCs' own examples (Q0260). */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from "node:crypto";
import { expect, it } from "vitest";
import { encrypt, goodKeys, makeKey, PADDED, publicKey, vapid } from "./webpush.ts";

// RFC 8291, section 5 and appendix A.
const RFC = {
  text: "When I grow up, I want to be a watermelon",
  as_private: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  as_public: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  ua_private: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  ua_public: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body: "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};
const b = (s: string) => Buffer.from(s, "base64url");
const to = { p256dh: RFC.ua_public, auth: RFC.auth };

/** As a browser reads it. */
function open(body: Buffer): string {
  const ua = createECDH("prime256v1");
  ua.setPrivateKey(b(RFC.ua_private));
  const salt = body.subarray(0, 16), len = body[20]!, theirs = body.subarray(21, 21 + len), rest = body.subarray(21 + len);
  const ikm = Buffer.from(hkdfSync("sha256", ua.computeSecret(theirs), b(RFC.auth), Buffer.concat([Buffer.from("WebPush: info\0"), b(RFC.ua_public), theirs]), 32));
  const d = createDecipheriv("aes-128-gcm", Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16)), Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12)));
  d.setAuthTag(rest.subarray(-16));
  const plain = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2)).toString();
}

it("encrypts the RFC's example to the RFC's bytes", () => {
  const own = createECDH("prime256v1");
  own.setPrivateKey(b(RFC.as_private));
  expect(own.getPublicKey("base64url")).toBe(RFC.as_public);
  expect(encrypt(Buffer.from(RFC.text), to, { own, salt: b(RFC.salt) }).toString("base64url")).toBe(RFC.body);
  expect(open(b(RFC.body))).toBe(RFC.text);
});

it("every message is as long as every other, and no two are the same", () => {
  const some = ["", "Your drawing is ready", "ü".repeat(500)].map((t) => encrypt(Buffer.from(t), to, { pad: PADDED }));
  expect(new Set(some.map((x) => x.length)).size).toBe(1);
  expect(some[0]!.length).toBeLessThan(4096);
  expect(open(some[1]!)).toBe("Your drawing is ready");
  expect(encrypt(Buffer.from("a"), to).equals(encrypt(Buffer.from("a"), to))).toBe(false);
  expect(() => encrypt(Buffer.alloc(PADDED + 1), to, { pad: PADDED })).toThrow("too long");
});

it("says who sends it, for one push service and half a day", () => {
  const key = makeKey(), now = Date.parse("2026-12-29T12:00:00Z");
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]{87})$/.exec(vapid(key, "https://push.example.net/p/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV", "https://qixi.test", now))!;
  expect(JSON.parse(b(m[1]!).toString())).toEqual({ typ: "JWT", alg: "ES256" });
  expect(JSON.parse(b(m[2]!).toString())).toEqual({ aud: "https://push.example.net", exp: now / 1000 + 43200, sub: "https://qixi.test" });
  expect(m[4]).toBe(publicKey(key));
  const p = b(m[4]!), jwk = { kty: "EC", crv: "P-256", x: p.subarray(1, 33).toString("base64url"), y: p.subarray(33).toString("base64url") };
  expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" }, b(m[3]!))).toBe(true);
});

it("a key that is no point on the curve is no subscription", () => {
  expect(goodKeys(RFC.ua_public, RFC.auth)).toBe(true);
  const off = b(RFC.ua_public);
  off[64]! ^= 1;
  for (const [p, a] of [[off.toString("base64url"), RFC.auth], [RFC.ua_public, "AAAA"], ["AAAA", RFC.auth], [undefined, RFC.auth], [RFC.ua_public, 3]] as const) expect(goodKeys(p, a)).toBe(false);
});
