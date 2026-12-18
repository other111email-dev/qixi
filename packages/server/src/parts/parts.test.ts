/**
 * Part search on the host (D0101), against a local mock of the Digi-Key,
 * Mouser and Nexar APIs (./mock-distributors.ts): no real keys. Then through
 * the session: keys only from people, Use this part as a command (undo,
 * source in the log), always a proposal from an agent, keys never leaking.
 */
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type PartResult, partSearchTable, usePartCommand } from "@zhinu/core";
import { runTool, SessionLink } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PartSearchHost } from "./host.ts";
import { KEY_FILE } from "./keys.ts";
import { MOCK_KEYS, mockEndpoints, startMockDistributors } from "./mock-distributors.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const SECRETS = [MOCK_KEYS.digikey.clientSecret, MOCK_KEYS.mouser.apiKey, MOCK_KEYS.nexar.clientSecret];
let mock: Awaited<ReturnType<typeof startMockDistributors>>;
beforeAll(async () => {
  mock = await startMockDistributors();
});
afterAll(() => mock.close());

const T = { t: Date.parse("2026-11-18T12:00:00.000Z") };
const now = () => new Date(T.t).toISOString();
const host = (configDir = mkdtempSync(join(tmpdir(), "zhinu-parts-")), box?: { encrypt(s: string): string; decrypt(s: string): string }) =>
  ({ dir: configDir, h: new PartSearchHost({ configDir, endpoints: mockEndpoints(mock.url), now, ...(box ? { secretBox: box } : {}) }) });

/** Nothing secret in these files (the key file itself aside). */
function expectNoSecrets(dir: string, except: string[] = [KEY_FILE]) {
  for (const f of readdirSync(dir)) {
    if (except.includes(f)) continue;
    const text = readFileSync(join(dir, f), "utf8");
    for (const s of SECRETS) expect(text, `${f} must not contain a key`).not.toContain(s);
  }
}

describe("distributor adapters (D0101), against a mock shaped like the real APIs", () => {
  it("no keys: says so and searches the cache, the design and the libraries only, sending nothing out", async () => {
    const { h } = host();
    const before = mock.requests.length;
    const r = await h.search("LM358", {}, () => []);
    expect(r.offline).toBe(true);
    expect(r.message).toMatch(/No distributor keys set up/);
    expect(r.results).toEqual([]);
    expect(mock.requests.length).toBe(before);
    expect(h.providers().map((p) => [p.id, p.configured, p.storage])).toEqual([["digikey", false, "config-file"], ["mouser", false, "config-file"], ["nexar", false, "config-file"], ["lcsc", false, "config-file"]]);
  });

  it("Digi-Key: client-credentials token, then the v4 keyword search; a wrong secret is refused before it's stored", async () => {
    const { h, dir } = host();
    await expect(h.setKey("digikey", { clientId: MOCK_KEYS.digikey.clientId, clientSecret: "wrong-secret-123" })).rejects.toThrow(/refused the client id \/ secret/);
    expect(h.providers()[0]!.configured).toBe(false);
    mock.requests.length = 0;
    await h.setKey("digikey", { ...MOCK_KEYS.digikey, currency: "eur" });
    const tokenReq = mock.requests.find((q) => q.path === "/v1/oauth2/token")!;
    expect(Object.fromEntries(new URLSearchParams(tokenReq.body))).toEqual({ client_id: "dk-test-id", client_secret: "dk-test-secret", grant_type: "client_credentials" });
    const r = await h.search("lm358", { qty: 10 });
    const search = mock.requests.filter((q) => q.path === "/products/v4/search/keyword").at(-1)!;
    expect(search.headers["x-digikey-client-id"]).toBe("dk-test-id");
    expect(search.headers["x-digikey-locale-currency"]).toBe("EUR");
    expect(JSON.parse(search.body)).toEqual({ Keywords: "lm358", Limit: 25, Offset: 0 }); // only the search text
    expect(mock.requests.filter((q) => q.path === "/v1/oauth2/token")).toHaveLength(1); // the token is reused
    expect(r.offline).toBe(false);
    const dr = r.results.find((x) => x.mpn === "LM358DR")!;
    expect(dr).toMatchObject({ manufacturer: "Texas Instruments", package: "8-SOIC", lifecycle: "active", datasheet: "https://www.ti.com/lit/ds/symlink/lm358.pdf", sources: ["digikey"] });
    expect(dr.offers.map((o) => [o.sku, o.stock, o.moq, o.packaging, o.currency])).toEqual([["296-1395-1-ND", 15000, 1, "Cut Tape (CT)", "EUR"], ["296-1395-2-ND", 30000, 2500, "Tape & Reel (TR)", "EUR"]]);
    expect(dr.offers[0]!.prices).toEqual([{ qty: 1, price: 0.45 }, { qty: 10, price: 0.32 }, { qty: 100, price: 0.2 }]);
    const p = r.results.find((x) => x.mpn === "LM358P")!;
    expect(p.lifecycle).toBe("obsolete");
    expect(p.datasheet).toBe("https://www.ti.com/lit/ds/symlink/lm358.pdf"); // protocol-relative made https
    // The key file: only this user can read it.
    // Windows has no Unix mode bits (Node reports 0666): only checked elsewhere (batch 40 q6).
    if (process.platform !== "win32") expect(statSync(join(dir, KEY_FILE)).mode & 0o777).toBe(0o600);
    expectNoSecrets(dir);
  });

  it("Mouser: key in the query string as Mouser wants, Errors turned into a plain message without the key", async () => {
    const { h } = host();
    await expect(h.setKey("mouser", { apiKey: "not-the-key-9999" })).rejects.toThrow(/^Mouser: Invalid unique identifier\.$/);
    await h.setKey("mouser", MOCK_KEYS.mouser);
    const r = await h.search("LM358DR");
    const req = mock.requests.filter((q) => q.path === "/api/v1/search/keyword").at(-1)!;
    expect(JSON.parse(req.body)).toEqual({ SearchByKeywordRequest: { keyword: "LM358DR", records: 25, startingRecord: 0, searchOptions: "None", searchWithYourSignUpLanguage: "false" } });
    expect(r.results[0]).toMatchObject({ mpn: "LM358DR", sources: ["mouser"], offers: [{ distributor: "Mouser", sku: "595-LM358DR", stock: 9012, moq: 1, currency: "USD", packaging: "Cut Tape", prices: [{ qty: 1, price: 0.42 }, { qty: 10, price: 0.3 }, { qty: 100, price: 0.19 }] }] });
    const ne = (await h.search("NE5532")).results[0]!;
    expect(ne.lifecycle).toBe("nrnd");
    expect(ne.datasheet).toBeUndefined();
  });

  it("Nexar: supply.domain token, GraphQL supSearch with only the text and a small limit; sellers become offers (incl. LCSC)", async () => {
    const { h } = host();
    await h.setKey("nexar", MOCK_KEYS.nexar);
    const r = await h.search("LM358DR", { limit: 50 });
    const gql = mock.requests.filter((q) => q.path === "/graphql").at(-1)!;
    expect(JSON.parse(gql.body).variables).toEqual({ q: "LM358DR", limit: 10 }); // Nexar counts every part returned
    const x = r.results[0]!;
    expect(x).toMatchObject({ mpn: "LM358DR", package: "SOIC-8", lifecycle: "active", sources: ["nexar"] });
    expect(x.offers.map((o) => [o.distributor, o.sku, o.stock])).toEqual([["Digi-Key", "296-1395-1-ND", 14800], ["LCSC", "C7950", 120000], ["Arrow Electronics", "LM358DR", undefined]]);
  });

  it("all three at once: one row per part, merged; a failing one is reported, the others still answer", async () => {
    const { h } = host();
    await h.setKey("digikey", MOCK_KEYS.digikey);
    await h.setKey("mouser", MOCK_KEYS.mouser);
    await h.setKey("nexar", MOCK_KEYS.nexar);
    const r = await h.search("LM358DR", { qty: 10 });
    const dr = r.results.filter((x) => x.mpn === "LM358DR");
    expect(dr).toHaveLength(1);
    expect(dr[0]!.sources).toEqual(["digikey", "mouser", "nexar"]);
    const row = partSearchTable(r.results, 10, now()).rows.find((x) => x.cells.MPN === "LM358DR")!.cells;
    expect(row).toMatchObject({ Best: "LCSC", Distributors: "Digi-Key, Mouser, LCSC, Arrow Electronics", Lifecycle: "Active" });
    // Digi-Key rate-limits us: reported, then not asked again until it said; Mouser still answers.
    const limited = await h.search("ratelimit");
    expect(limited.providers.find((p) => p.id === "digikey")).toMatchObject({ ok: false, message: "Digi-Key answered 429: Rate limit exceeded" });
    const calls = mock.requests.length;
    const again = await h.search("ratelimit lm358");
    expect(again.providers.find((p) => p.id === "digikey")!.message).toMatch(/asked us to wait: try again after 12:00 UTC/);
    expect(mock.requests.filter((q) => q.path === "/products/v4/search/keyword").length).toBe(mock.requests.slice(0, calls).filter((q) => q.path === "/products/v4/search/keyword").length);
    T.t += 31_000;
    expect((await h.search("LM358DR", { qty: 1, limit: 5 })).providers.find((p) => p.id === "digikey")!.ok).toBe(true);
    // The same search within minutes is answered from memory.
    const n = mock.requests.length;
    await h.search("LM358DR", { qty: 1, limit: 5 });
    expect(mock.requests.length).toBe(n);
  });

  it("offline: only the cache, with parts someone looked at or used, dated; stale after a week", async () => {
    const { h, dir } = host();
    await h.setKey("mouser", MOCK_KEYS.mouser);
    const r = await h.search("LM358DR");
    await h.search("NE5532"); // seen in a search, never looked at: not cached
    h.remember(r.results[0]!.key, true);
    expect(() => h.remember("NOPE|x")).toThrow(/isn't in a recent search/);
    const cache = JSON.parse(readFileSync(join(dir, "part-cache.json"), "utf8"));
    expect(Object.keys(cache.entries)).toEqual([r.results[0]!.key]);
    expect(cache.entries[r.results[0]!.key].usedAt).toBe(now());
    expectNoSecrets(dir);
    // A new host (Zhinü restarted), offline:
    const later = new PartSearchHost({ configDir: dir, endpoints: mockEndpoints("http://127.0.0.1:9"), now: () => "2026-11-30T00:00:00.000Z" });
    const off = await later.search("lm358");
    expect(off.offline).toBe(true);
    expect(off.message).toMatch(/Couldn't reach Mouser \(offline\?\)\. Meanwhile showing parts from your cache/);
    expect(off.results.map((x) => [x.mpn, x.sources])).toEqual([["LM358DR", ["cache"]]]);
    expect(partSearchTable(off.results, 1, "2026-11-30T00:00:00.000Z").rows[0]!.cells.Updated).toMatch(/^stale · 1[12] d ago$/);
    expect((await later.search("ne5532", { offline: true })).results).toEqual([]);
  });

  it("keys in the desktop app are sealed by the OS keychain; a server without it can't read them", async () => {
    const box = { encrypt: (s: string) => Buffer.from(s).toString("base64").split("").reverse().join(""), decrypt: (s: string) => Buffer.from(s.split("").reverse().join(""), "base64").toString() };
    const { h, dir } = host(undefined, box);
    await h.setKey("mouser", MOCK_KEYS.mouser);
    expect(h.providers()[1]).toMatchObject({ configured: true, storage: "keychain" });
    expect(readFileSync(join(dir, KEY_FILE), "utf8")).not.toContain(MOCK_KEYS.mouser.apiKey);
    expect((await h.search("LM358DR")).results).toHaveLength(1);
    const plain = new PartSearchHost({ configDir: dir, endpoints: mockEndpoints(mock.url), now });
    expect((await plain.search("LM358DR")).providers.find((p) => p.id === "mouser")).toMatchObject({ ok: false, message: "no key" });
    h.removeKey("mouser");
    expect(h.providers()[1]!.configured).toBe(false);
  });
});

describe("part search through the session (D0101)", () => {
  const ben: Actor = { kind: "human", id: "Ben" };
  const agent: Actor = { kind: "agent", id: "parts-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };
  let url = "";
  let http: Server;
  const cfg = mkdtempSync(join(tmpdir(), "zhinu-parts-cfg-"));
  beforeAll(async () => {
    process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-parts-ws-"));
    process.env.ZHINU_CONFIG_DIR = cfg;
    process.env.ZHINU_PART_ENDPOINTS = JSON.stringify(mockEndpoints(mock.url));
    process.env.KICAD_SYMBOL_DIR = join(tmpdir(), "zhinu-no-kicad-libs"); // indexing every KiCad library is slow and not what's tested here
    const { serve } = await import("../index.ts");
    http = await serve(0, { fixtures: join(import.meta.dirname, "../../../../fixtures/kicad") });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  });
  afterAll(() => http?.close());
  const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

  it("people add keys, agents can't; searches and Use this part go through commands; an agent's is a proposal", async () => {
    const human = await connect(ben);
    const bot = await connect(agent);
    await human.call("cell.open", { id: "fixture/rc_filter" });
    await expect(bot.call("parts.setKey", { provider: "mouser", credentials: MOCK_KEYS.mouser })).rejects.toThrow(/Only a person can add a distributor key/);
    await expect(bot.call("parts.testKey", { provider: "mouser", credentials: MOCK_KEYS.mouser })).rejects.toThrow(/Only a person/);
    expect((await human.call("parts.testKey", { provider: "mouser" })).message).toBe("Mouser has no key yet");
    expect((await human.call("parts.setKey", { provider: "mouser", credentials: MOCK_KEYS.mouser })).configured).toBe(true);
    const providers = await bot.call("parts.providers", {});
    expect(JSON.stringify(providers)).not.toContain(MOCK_KEYS.mouser.apiKey);

    const r = await human.call("parts.search", { query: "LM358DR", qty: 10 });
    const part = r.results.find((x) => x.mpn === "LM358DR")!;
    expect(part.sources).toEqual(["mouser"]);
    expect(await human.call("parts.get", { key: part.key })).toEqual(part);

    // A person uses it on C1 (any symbol will do): one undo step, source in the log.
    const state = (await human.call("state.get", {}))!;
    const sym = Object.values(state.project.sheets).flatMap((s) => s.symbols).find((s) => s.fields["Reference"] === "C1")!;
    await human.call("dispatch", { commands: [usePartCommand(state.project, sym.uuid, part)!], why: "Use this part" });
    await human.call("parts.remember", { key: part.key, used: true });
    const after = (await human.call("state.get", {}))!.project;
    const c1 = Object.values(after.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === sym.uuid)!;
    expect(c1.fields).toMatchObject({ MPN: "LM358DR", Manufacturer: "Texas Instruments", "Mouser_PN": "595-LM358DR", Datasheet: "https://www.mouser.com/datasheet/2/405/lm358-1.pdf" });
    const hist = await human.call("query.history", {});
    expect(JSON.stringify(hist)).toMatch(/C1 uses LM358DR \(MPN, Manufacturer, Datasheet, Mouser_PN\) from Mouser, fetched/);
    await human.call("undo", {});
    expect(Object.values((await human.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.uuid === sym.uuid)!.fields["MPN"]).toBeUndefined();

    // Offline, the part used is still found (from the cache), and parts with an MPN in the design too.
    expect((await human.call("parts.search", { query: "lm358", offline: true })).results.map((x) => x.sources)).toContainEqual(["cache"]);

    // The agent, in Manual mode: use_part becomes a proposal the person reviews (D0041; Auto keeps it, D0380).
    await human.call("prefs.set", { prefs: { agentEdits: "propose" } });
    const link = new SessionLink(() => connect(agent));
    const found = await runTool("search_distributors", { query: "LM358DR", qty: 10 }, link);
    expect(found.text).toMatch(/LM358DR · Texas Instruments/);
    expect(found.text).toMatch(/Mouser 595-LM358DR: 9012 in stock, 0.3 USD @ 10/);
    // An op amp's MPN on a capacitor is refused unless the agent means it, and then the proposal says so (D0209).
    const refused = await runTool("use_part", { ref: "C1", key: part.key }, link);
    expect(refused.isError).toBe(true);
    expect(refused.text).toMatch(/LM358DR is an IC, C1 is a capacitor/);
    const used = await runTool("use_part", { ref: "C1", key: part.key, different_kind: true }, link);
    expect(used.isError).toBeFalsy();
    expect(used.text).toMatch(/^Not the same kind of part: LM358DR is an IC, C1 is a capacitor\. Proposed/);
    const props = Object.values((await human.call("state.get", {}))!.project.proposals);
    expect(props.some((p) => p.agent === agent.id && p.changes.some((c) => c.summary.some((s) => /changed C1/.test(s))))).toBe(true);
    link.close();
    await human.call("prefs.set", { prefs: { agentEdits: "propose" } });

    // Nothing secret anywhere Zhinü writes, except the key file.
    expectNoSecrets(cfg);
    const ws = process.env.ZHINU_KB!;
    await new Promise((r) => setTimeout(r, 1200)); // autosave
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(ws)) for (const s of SECRETS) expect(readFileSync(f, "utf8"), f).not.toContain(s);
    human.close();
    bot.close();
  }, 30_000);
});

export type { PartResult };
