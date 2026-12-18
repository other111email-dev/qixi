/**
 * LCSC adapter and the JLC parts list (D0179). No network: fetch is stubbed with the answers in
 * ./recorded (synthetic, shaped like LCSC's documents; see their _note).
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { jlcOf, partSearchTable } from "@zhinu/core";
import { PartSearchHost } from "./host.ts";
import { parseCsv, parseJlcList } from "./jlc-list.ts";
import { type AdapterContext, DEFAULT_ENDPOINTS, lcsc, lcscSignature } from "./providers.ts";

const REC = join(import.meta.dirname, "recorded");
const rec = (f: string) => readFileSync(join(REC, f), "utf8");
const NOW = "2026-11-22T12:00:00.000Z";
const creds = { apiKey: "KEY123", apiSecret: "SECRET456" };

function stub(answers: Record<string, { status?: number; body: string }>) {
  const calls: URL[] = [];
  const f = (async (input: string | URL) => {
    const u = new URL(String(input));
    calls.push(u);
    const hit = Object.entries(answers).find(([path]) => u.pathname.startsWith(path));
    if (!hit) return new Response("{}", { status: 404 });
    return new Response(hit[1].body, { status: hit[1].status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const ctx = (f: typeof fetch): AdapterContext => ({ endpoints: { ...DEFAULT_ENDPOINTS, lcsc: "http://lcsc.test" }, fetch: f, now: () => NOW, tokens: new Map() });

describe("LCSC adapter", () => {
  it("signs with sha1 of key, nonce, secret, timestamp in that order; the secret is never sent", async () => {
    // sha1("key=k&nonce=n&secret=s&timestamp=1"), computed independently.
    expect(lcscSignature("k", "s", "n", "1")).toBe("0fd76ff4a41bae4c5249e74d8f4a2e29e836ac7f");
    const { f, calls } = stub({ "/rest/wmsc2agent/product/info/": { body: rec("lcsc-product-C7950.json") } });
    await lcsc.search("c7950", creds, 5, ctx(f));
    const u = calls[0]!;
    expect(u.pathname).toBe("/rest/wmsc2agent/product/info/C7950");
    const q = u.searchParams;
    expect(q.get("key")).toBe("KEY123");
    expect(q.get("timestamp")).toBe(String(Date.parse(NOW) / 1000));
    expect(q.get("nonce")).toMatch(/^[0-9a-f]{16}$/);
    expect(q.get("signature")).toBe(lcscSignature("KEY123", "SECRET456", q.get("nonce")!, q.get("timestamp")!));
    expect(u.toString()).not.toContain("SECRET456");
  });

  it("looks up a part by its LCSC number: stock, price ladder, MPN, datasheet", async () => {
    const { f } = stub({ "/rest/wmsc2agent/product/info/": { body: rec("lcsc-product-C7950.json") } });
    const [r] = await lcsc.search("C7950", creds, 5, ctx(f));
    expect(r).toMatchObject({ mpn: "LM358DR2G", manufacturer: "onsemi", package: "SOIC-8", sources: ["lcsc"] });
    expect(r!.offers[0]).toMatchObject({ distributor: "LCSC", sku: "C7950", stock: 123456, moq: 5, currency: "USD", via: "lcsc" });
    expect(r!.offers[0]!.prices).toEqual([{ qty: 5, price: 0.0712 }, { qty: 50, price: 0.0561 }, { qty: 500, price: 0.0486 }]);
    expect(r!.parameters.map((p) => p.name)).toEqual(["Number of Channels", "Gain Bandwidth Product"]);
  });

  it("searches by keyword and skips rows without an LCSC number", async () => {
    const { f, calls } = stub({ "/rest/wmsc2agent/search/product": { body: rec("lcsc-search-10k-0603.json") } });
    const rs = await lcsc.search("10k 0603", creds, 50, ctx(f));
    expect(rs.map((r) => r.offers[0]!.sku)).toEqual(["C25804", "C98220"]);
    expect(calls[0]!.searchParams.get("keyword")).toBe("10k 0603");
    expect(calls[0]!.searchParams.get("limit")).toBe("20");
  });

  it("turns LCSC's error codes into plain messages; a refused signature marks the key bad", async () => {
    const { f } = stub({ "/rest/": { body: rec("lcsc-error-4005.json") } });
    await expect(lcsc.search("C1", creds, 1, ctx(f))).rejects.toMatchObject({ message: "LCSC: the signature was refused (check the secret)", badKey: true });
    const busy = stub({ "/rest/": { status: 429, body: "{}" } });
    await expect(lcsc.search("C1", creds, 1, ctx(busy.f))).rejects.toMatchObject({ retryAfter: 60 });
  });
});

describe("JLC parts list", () => {
  it("reads JLC's parts-library columns: library type, stock, first price of a ladder", () => {
    const { list, warnings } = parseJlcList(rec("jlc-parts-sample.csv"), "jlc.csv", NOW);
    expect(list.rows.map((r) => [r.c, r.lib, r.stock, r.price])).toEqual([
      ["C25804", "basic", 8754123, 0.004],
      ["C14663", "basic", 6200000, 0.0021],
      ["C7950", "extended", 4100, 0.0712],
      ["C20526", "preferred", 0, 0.012],
    ]);
    expect(warnings).toEqual(["jlc.csv: 1 row(s) without an LCSC number (C followed by digits) skipped"]);
  });

  it("finds the header under a title line, and JLC's BOM header names", () => {
    const { list, warnings } = parseJlcList("My JLC parts\nComment,Designator,Footprint,JLCPCB Part #（optional）\n100nF,C1,0603,C14663\n", "mine.csv", NOW);
    expect(list.rows).toEqual([{ c: "C14663", desc: "100nF", pkg: "0603" }]);
    expect(warnings[0]).toMatch(/no "Library Type" column/);
    expect(() => parseJlcList("a,b\n1,2\n", "x.csv", NOW)).toThrow(/no LCSC number column/);
  });

  it("parses quoted CSV cells", () => {
    expect(parseCsv('a,"b,c","d ""e"""\r\n1,2,3')).toEqual([["a", "b,c", 'd "e"'], ["1", "2", "3"]]);
  });

  it("answers offline in part search, and marks LCSC offers from any source basic / extended", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zhinu-jlc-"));
    const host = new PartSearchHost({ configDir: dir, now: () => NOW, fetch: (async () => { throw new Error("no network in tests"); }) as typeof fetch });
    expect(host.jlc.status()).toEqual({ imported: false });
    host.jlc.import(rec("jlc-parts-sample.csv"), "jlc.csv", NOW);
    expect(host.jlc.status()).toMatchObject({ imported: true, parts: 4, basic: 2, preferred: 1, extended: 1 });

    const byCode = await host.search("C7950", { offline: true });
    expect(byCode.results).toHaveLength(1);
    expect(jlcOf(byCode.results[0]!)).toEqual({ library: "extended", stock: 4100, asOf: NOW });
    expect(byCode.providers.find((p) => p.id === "jlc")).toMatchObject({ ok: true, count: 1 });
    const row = partSearchTable(byCode.results, 1, NOW).rows[0]!.cells;
    expect(row["JLC"]).toBe("extended");

    const byMpn = await host.search("MMBT3904", { offline: true });
    expect(jlcOf(byMpn.results[0]!)?.library).toBe("preferred");

    // An LCSC offer found elsewhere (here: built by hand as if from Octopart) gets the list's info.
    const r = { key: "x", mpn: "0603WAF1002T5E", manufacturer: "", lifecycle: "unknown" as const, parameters: [], sources: ["nexar" as const], fetchedAt: NOW, offers: [{ distributor: "LCSC", sku: "C25804", prices: [], via: "nexar" as const, fetchedAt: NOW }] };
    host.jlc.annotate([r]);
    expect(r.offers[0]).toMatchObject({ jlc: { library: "basic" } });
  });

  it("LCSC is listed as a provider with its two fields", () => {
    const host = new PartSearchHost({ configDir: mkdtempSync(join(tmpdir(), "zhinu-jlc-")) });
    const p = host.providers().find((x) => x.id === "lcsc")!;
    expect(p.fields.map((f) => f.key)).toEqual(["apiKey", "apiSecret"]);
    expect(p.configured).toBe(false);
  });
});
