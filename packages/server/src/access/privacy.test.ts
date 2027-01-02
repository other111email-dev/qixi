/** /privacy (Qixi Q0410): open to anybody, honest about who runs the server, and nothing of the server's in it. */
import { mkdtempSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Gate } from "./gate.ts";
import { type Operator, operatorOf } from "./operator.ts";
import { signInPage } from "./page.ts";
import { privacyPage } from "./privacy.ts";
import { DEFAULT_LIMITS, serverMode } from "./server-mode.ts";
import { AccessStore } from "./store.ts";
import { agreePage } from "./terms.ts";

const HOST = "q.example.com", ANN: Operator = { name: "Ann <b>Example</b>", contact: "privacy@example.com", note: "It stands in Bern & its log is kept 14 days." };
const open: { http: Server; gate: Gate }[] = [];
afterEach(() => { for (const o of open.splice(0)) o.gate.close(), o.http.close(); });

async function serve(operator?: Operator) {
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
    expect(body).toContain("Run by <b>Ann &#60;b&#62;Example&#60;/b&#62;</b>");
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

  it("says it in the words that Ben approved, 2027-01-01", () => {
    const body = privacyPage({ nonce: "n", operator: ANN, deletes: true, host: HOST });
    for (const x of ["that account's number, with its e-mail address (Google) or its user name and picture (GitHub). Never a password.", "<li>What you agreed to, whom you blocked, how much you use the server's AIs, and a log of errors.</li>", "<li>People you share a knowledge base or room with.</li>", "<li>The AI service you choose, when you ask it something. Qixi asks you first, and you can take it back in Your account.</li>", "<li>Discord, in rooms that are linked with it.</li><li>Google or GitHub if you sign in with them, a speech service if you speak to Qixi, part shops when you look up parts, and AIs that other people in your rooms have connected.</li>", "<li>The company whose computer this server runs on, and your browser's maker if you turn on notifications there.</li>", "<li>Backups keep a copy until newer ones replace them, or whoever runs the server deletes them.</li>", "You have 7 days to change your mind.</li>", "and the phone asks you first where it can."]) expect(body, x).toContain(x);
  });

  it("without an address: one is coming, and until then a room here", async () => {
    const ask = await serve({ name: "Ann <i>" }), pages = [(await ask("/privacy")).body, (await ask("/terms")).body, agreePage({ nonce: "n", person: "Mei", operator: { name: "Ann <i>" } })];
    for (const body of pages) {
      expect(body).toContain("Run by <b>Ann &#60;i&#62;</b>. A contact address is coming soon. Until then, write to Ann &#60;i&#62; in a room here.");
      expect(body).not.toMatch(/Nobody has filled in|mailto:|undefined/);
    }
    expect(pages[0]).toContain("<h1>Privacy policy</h1>");
  });

  it("promises to delete an account by oneself, and the 30 days, only where that is there", () => {
    const one = privacyPage({ nonce: "n", deletes: false }), several = privacyPage({ nonce: "n", deletes: true, host: HOST });
    expect(one).not.toContain("/delete-account");
    expect(one).not.toMatch(/erased after/);
    expect(one).toContain("stay there until whoever runs the server removes it");
    expect(several).toContain(`href="/delete-account">${HOST}/delete-account</a>. You have 7 days`);
    expect(several).toContain("<li>What you delete in a private knowledge base is erased after 30 days, unless something there still uses it. A whole knowledge base that you delete is kept until you delete your account.</li>");
    expect(several).toContain("What you shared may stay");
  });

  it("the rules: 13 and over, at one's own risk in Ben's words, and who runs the server as text", async () => {
    const { status, body } = await (await serve(ANN))("/terms");
    expect(status).toBe(200);
    expect(body).toContain("You must be at least 13.");
    expect(body).toContain("<li>Whoever makes Qixi and runs this server isn&#39;t liable for any damage from using it.</li>");
    expect(body).toContain("Run by <b>Ann &#60;b&#62;Example&#60;/b&#62;</b>");
    const nobody = (await (await serve())("/terms")).body;
    expect(nobody).toContain("Nobody has filled in who runs this Qixi");
    expect(nobody).not.toContain("mailto:");
  });

  it("is linked from the sign-in page", () => {
    expect(signInPage({ nonce: "n", form: true })).toContain('<a href="/privacy">');
  });
});

describe("the settings", () => {
  it("a name, and if there is an address, one that somebody can write to", () => {
    expect(operatorOf({})).toEqual({ wrong: [] });
    expect(operatorOf({ QIXI_OPERATOR: " Ann ", QIXI_OPERATOR_CONTACT: "https://example.com/contact" })).toEqual({ wrong: [], operator: { name: "Ann", contact: "https://example.com/contact" } });
    const wrong = (contact: string) => operatorOf({ QIXI_OPERATOR: "Ann", QIXI_OPERATOR_CONTACT: contact });
    for (const c of ["ann", "http://example.com", "javascript:alert(1)", "https://a:b@example.com", 'a@b.c"x']) expect(wrong(c), c).toMatchObject({ wrong: [expect.stringMatching(/QIXI_OPERATOR_CONTACT/)] });
    expect(operatorOf({ QIXI_OPERATOR_CONTACT: "a@example.com" }).wrong).toEqual([expect.stringMatching(/QIXI_OPERATOR is missing/)]);
    expect(wrong(" ")).toEqual({ wrong: [], operator: { name: "Ann" } });
  });

  it("reach the server's settings", () => {
    const env = { QIXI_SERVER: "1", QIXI_PUBLIC_URL: `https://${HOST}`, ZHINU_KB: mkdtempSync(join(tmpdir(), "qixi-pkb-")), ZHINU_CONFIG_DIR: mkdtempSync(join(tmpdir(), "qixi-pcfg-")), QIXI_OPERATOR: "Ann", QIXI_OPERATOR_CONTACT: "a@example.com" };
    expect(serverMode(env, { uid: 1000 })!.operator).toEqual({ name: "Ann", contact: "a@example.com" });
    expect(serverMode({ ...env, QIXI_OPERATOR_CONTACT: "" }, { uid: 1000 })!.operator).toEqual({ name: "Ann" });
    expect(() => serverMode({ ...env, QIXI_OPERATOR_CONTACT: "nowhere" }, { uid: 1000 })).toThrow(/QIXI_OPERATOR_CONTACT/);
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
