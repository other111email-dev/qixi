/** /privacy (Qixi Q0410): open to anybody, honest about who runs the server, and nothing of the server's in it. */
import { mkdtempSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Gate } from "./gate.ts";
import { METHOD_ACCESS } from "./methods.ts";
import { operatorOf } from "./operator.ts";
import { signInPage } from "./page.ts";
import { privacyPage } from "./privacy.ts";
import { DEFAULT_LIMITS, serverMode } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

const HOST = "q.example.com", ANN = { name: "Ann <b>Example</b>", contact: "privacy@example.com", note: "It stands in Bern & its log is kept 14 days." };
const open: { http: Server; gate: Gate }[] = [];
afterEach(() => { for (const o of open.splice(0)) o.gate.close(), o.http.close(); });

async function serve(operator?: typeof ANN) {
  const store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-privacy-")));
  store.invite({ person: "Mei Secretname", level: "owner", by: "x" });
  const gate = new Gate({ server: { origin: `https://${HOST}`, host: HOST, limits: DEFAULT_LIMITS, ...(operator ? { operator } : {}) }, store });
  const http = createServer((_, res) => res.end("behind the gate"));
  gate.guard(http);
  open.push({ http, gate });
  await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
  return (path: string, method = "GET", headers: Record<string, string> = {}) => new Promise<{ status: number; type: string; policy: string; body: string }>((ok, no) => {
    request({ host: "127.0.0.1", port: (http.address() as AddressInfo).port, path, method, headers: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9", ...headers } }, (r) => {
      let body = "";
      r.on("data", (d) => (body += d)).on("end", () => ok({ status: r.statusCode!, type: String(r.headers["content-type"]), policy: String(r.headers["content-security-policy"]), body }));
    }).on("error", no).end();
  });
}

describe("the page", () => {
  it("opens signed out and says that nobody has filled in who runs the server", async () => {
    const ask = await serve(), r = await ask("/privacy");
    expect(r).toMatchObject({ status: 200, type: "text/html; charset=utf-8" });
    expect(r.policy).toContain("default-src 'none'");
    expect(r.body).toContain("Nobody has filled in who runs this Qixi");
    // Not called one, and no promise in somebody's name.
    expect(r.body).not.toContain("<h1>Privacy policy");
    expect(r.body).not.toContain("mailto:");
    // Everything else still wants a sign-in.
    expect((await ask("/")).status).toBe(401);
    expect((await ask("/privacy/x")).status).toBe(401);
  });

  it("names who runs it, their address and their note, as text", async () => {
    const { body } = await (await serve(ANN))("/privacy");
    expect(body).toContain("<h1>Privacy policy</h1>");
    expect(body).toContain("<b>Ann &#60;b&#62;Example&#60;/b&#62;</b> runs it");
    expect(body).toContain('href="mailto:privacy@example.com"');
    expect(body).toContain("Bern &#38; its log");
    expect(body).not.toContain("Nobody has filled in");
  });

  it("has nothing private in it: no person, no setting, no folder, and no script", async () => {
    const { body } = await (await serve(ANN))("/privacy");
    for (const no of ["Secretname", tmpdir(), "<script", "203.0.113.9"]) expect(body, no).not.toContain(no);
  });

  it("answers HEAD, and is counted like every page for strangers", async () => {
    const ask = await serve();
    expect(await ask("/privacy", "HEAD")).toMatchObject({ status: 200, body: "" });
    const all = await Promise.all(Array.from({ length: 640 }, () => ask("/privacy", "HEAD")));
    expect(all.some((r) => r.status === 429)).toBe(true);
  });

  it("says where speech goes, as voice.ts does it: to the service the admin chose, else nowhere", async () => {
    const { body } = await (await serve())("/privacy");
    expect(body).toMatch(/<b>Speech:<\/b> where it is set up, everybody signed in can speak[^<]*turns it into words itself, unless its admin chose a service[^<]*only server admins can speak here[^<]*goes to that service/);
    expect(METHOD_ACCESS["voice.transcribe"]).toBe("viewer");
  });

  it("says what a report takes along", async () => {
    const { body } = await (await serve())("/privacy");
    expect(body).toMatch(/when it was written, the room's title and the knowledge base's name/);
    expect(body).toMatch(/your name and what you wrote go from the reports you sent/);
  });

  it("promises to delete an account by oneself only where that is there", () => {
    expect(privacyPage({ nonce: "n", deletes: false })).not.toContain("/delete-account");
    expect(privacyPage({ nonce: "n", deletes: true })).toContain('href="/delete-account"');
  });

  it("is linked from the sign-in page", () => {
    expect(signInPage({ nonce: "n", form: true })).toContain('<a href="/privacy">');
  });
});

describe("the settings", () => {
  it("both or neither, and an address that somebody can write to", () => {
    expect(operatorOf({})).toEqual({ wrong: [] });
    expect(operatorOf({ QIXI_OPERATOR: " Ann ", QIXI_OPERATOR_CONTACT: "https://example.com/contact" })).toEqual({ wrong: [], operator: { name: "Ann", contact: "https://example.com/contact" } });
    const wrong = (contact: string) => operatorOf({ QIXI_OPERATOR: "Ann", QIXI_OPERATOR_CONTACT: contact });
    for (const c of ["", "ann", "http://example.com", "javascript:alert(1)", "https://a:b@example.com", 'a@b.c"x']) expect(wrong(c), c).toMatchObject({ wrong: [expect.stringMatching(/QIXI_OPERATOR_CONTACT/)] });
    expect(operatorOf({ QIXI_OPERATOR_CONTACT: "a@example.com" }).wrong).toEqual([expect.stringMatching(/QIXI_OPERATOR is missing/)]);
  });

  it("reach the server's settings", () => {
    const env = { QIXI_SERVER: "1", QIXI_PUBLIC_URL: `https://${HOST}`, ZHINU_KB: mkdtempSync(join(tmpdir(), "qixi-pkb-")), ZHINU_CONFIG_DIR: mkdtempSync(join(tmpdir(), "qixi-pcfg-")), QIXI_OPERATOR: "Ann", QIXI_OPERATOR_CONTACT: "a@example.com" };
    expect(serverMode(env, { uid: 1000 })!.operator).toEqual({ name: "Ann", contact: "a@example.com" });
    expect(() => serverMode({ ...env, QIXI_OPERATOR_CONTACT: "" }, { uid: 1000 })).toThrow(/QIXI_OPERATOR_CONTACT/);
  });
});

describe("QIXI_RULES=later: whoever runs the server hasn't read the pages yet", () => {
  it("shows neither page and no link to them", async () => {
    const store = new AccessStore(mkdtempSync(join(tmpdir(), "qixi-later-"))), gate = new Gate({ server: { origin: `https://${HOST}`, host: HOST, limits: DEFAULT_LIMITS, rulesLater: true }, store });
    const http = createServer((_, res) => res.end("behind the gate"));
    gate.guard(http);
    open.push({ http, gate });
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
    const ask = (path: string) => new Promise<{ status: number; body: string }>((ok, no) => {
      request({ host: "127.0.0.1", port: (http.address() as AddressInfo).port, path, headers: { host: HOST, "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.9" } }, (r) => {
        let body = "";
        r.on("data", (d) => (body += d)).on("end", () => ok({ status: r.statusCode!, body }));
      }).on("error", no).end();
    });
    for (const p of ["/privacy", "/terms", "/"]) {
      const r = await ask(p);
      expect(r.status, p).toBe(401);
      expect(r.body, p).not.toMatch(/href="\/(privacy|terms)"|What Qixi keeps/);
    }
  });
  it("is a setting with one word, and not beside who runs it", () => {
    const env = { QIXI_SERVER: "1", QIXI_PUBLIC_URL: `https://${HOST}`, ZHINU_KB: mkdtempSync(join(tmpdir(), "qixi-lkb-")), ZHINU_CONFIG_DIR: mkdtempSync(join(tmpdir(), "qixi-lcf-")) };
    expect(serverMode({ ...env, QIXI_RULES: "later" })).toMatchObject({ rulesLater: true });
    expect(serverMode(env)).not.toHaveProperty("rulesLater");
    expect(() => serverMode({ ...env, QIXI_RULES: "off" })).toThrow(/QIXI_RULES is "later" or not set/);
    expect(() => serverMode({ ...env, QIXI_RULES: "later", QIXI_OPERATOR: "Ann", QIXI_OPERATOR_CONTACT: "a@example.com" })).toThrow(/goes without QIXI_OPERATOR/);
  });
});
