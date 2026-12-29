/**
 * Distributor adapters (D0101): Digi-Key Product Information v4, Mouser
 * Search API v1, Nexar (Octopart) supply GraphQL. Each turns the person's
 * search text into PartResults; nothing else about the design is sent.
 * Plain fetch, no SDKs (D0010). Base URLs can be pointed elsewhere (tests use
 * local mock servers; see ./providers.test.ts).
 *
 * Shapes come from the APIs' own documents (read 2026-11-18):
 * - Digi-Key: Swagger "ProductSearch Api" from developer.digikey.com
 *   (products/product-information-v4/productsearch/keywordsearch → Download
 *   Swagger File): POST https://api.digikey.com/products/v4/search/keyword,
 *   body KeywordRequest {Keywords, Limit, Offset}, headers X-DIGIKEY-Client-Id
 *   + Bearer token from POST https://api.digikey.com/v1/oauth2/token
 *   (client_credentials, "2 Legged Authorization" tutorial). Response
 *   KeywordResponse {Products: Product[]}; Product.ProductVariations[] carry
 *   DigiKeyProductNumber, StandardPricing [{BreakQuantity, UnitPrice}],
 *   MinimumOrderQuantity, QuantityAvailableforPackageType, PackageType.Name.
 * - Mouser: Swagger V1 from api.mouser.com/api/docs: POST
 *   /api/v1/search/keyword?apiKey=…, body {SearchByKeywordRequest: {keyword,
 *   records, startingRecord, searchOptions, searchWithYourSignUpLanguage}};
 *   response {Errors, SearchResults: {Parts: MouserPart[]}} with PriceBreaks
 *   [{Quantity, Price "$0.45", Currency}], Availability, Min, LifecycleStatus.
 *   Limits (mouser.com/api-search): 30 calls a minute, 1000 a day.
 * - Nexar: support.nexar.com "Authorization" + "Query Templates": token from
 *   https://identity.nexar.com/connect/token (client_credentials, scope
 *   supply.domain, valid 24 h), GraphQL POST https://api.nexar.com/graphql,
 *   supSearch(q, limit) { results { part { mpn manufacturer { name } … sellers
 *   { company { name } offers { … prices { quantity price currency } } } } } }.
 *   Every part returned counts against the app's part allowance.
 * - LCSC (D0179): "LCSC API Instruction", lcsc.com/docs/index.html (read 2026-11-22). Keys are given to
 *   LCSC partners after review (apply via support@lcsc.com; individuals aren't mentioned). Every request
 *   carries key, nonce (16 random characters), timestamp (seconds, within 60 s) and signature =
 *   sha1("key=…&nonce=…&secret=…&timestamp=…"); "Secret cannot be placed in request parameters".
 *   Envelope {success, code, message, result}; 429 = too many in a minute, 430 = daily quota, 4002 = key
 *   disabled or not found, 4005 = bad signature. FITTED (the reference behind LCSC's login wasn't
 *   readable): the four values go in the query string, the paths are /rest/wmsc2agent/search/product
 *   (keyword, limit, offset, currency) and /rest/wmsc2agent/product/info/{C-number}, and products carry
 *   the field names LCSC's own product pages use (productCode, productModel, brandNameEn,
 *   encapStandard, productIntroEn, stockNumber, minBuyNumber, pdfUrl, productPriceList [{ladder,
 *   usdPrice}], paramVOList [{paramNameEn, paramValueEn}]). LCSC's terms: no bulk data capture, don't
 *   host or pass on what it returns, name LCSC as the source; Zhinü only shows results to the person and
 *   keeps only parts they look at or use (D0101's cache), with the offer naming LCSC. The doc's own
 *   signature example doesn't hash to the value it prints; we follow the formula.
 */
import { type OnlineProviderId, type PartOffer, type PartProviderInfo, type PartResult, normLifecycle, parsePrice, parseStock, partKey } from "@zhinu/core";
import { createHash, randomBytes } from "node:crypto";
import type { Credentials } from "./keys.ts";

export interface Endpoints {
  digikey: string;
  mouser: string;
  nexar: string;
  nexarIdentity: string;
  lcsc: string;
}

export const DEFAULT_ENDPOINTS: Endpoints = {
  digikey: "https://api.digikey.com",
  mouser: "https://api.mouser.com",
  nexar: "https://api.nexar.com",
  nexarIdentity: "https://identity.nexar.com",
  lcsc: "https://ips.lcsc.com",
};

export interface AdapterContext {
  endpoints: Endpoints;
  fetch: typeof fetch;
  now: () => string;
  /** Tokens by provider (OAuth), kept in memory only. */
  tokens: Map<string, { token: string; until: number }>;
}

export class ProviderError extends Error {
  /** HTTP status, if the distributor answered. */
  status?: number;
  /** Seconds to wait (429 Retry-After). */
  retryAfter?: number;
  /** The key itself was refused. */
  badKey?: boolean;
  constructor(message: string, opts: { status?: number; retryAfter?: number; badKey?: boolean } = {}) {
    super(message);
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.retryAfter !== undefined) this.retryAfter = opts.retryAfter;
    if (opts.badKey) this.badKey = true;
  }
}

export interface Adapter {
  info: Omit<PartProviderInfo, "configured" | "storage" | "addedAt" | "lastError">;
  /** What we allow ourselves, under the distributor's own limits. */
  limits: { perMinute: number; perDay: number };
  /** Most results asked for per search (Nexar counts every part returned). */
  maxResults: number;
  search(query: string, creds: Credentials, limit: number, ctx: AdapterContext): Promise<PartResult[]>;
}

const TIMEOUT_MS = 15_000;

/** A request; errors never carry the URL (Mouser's has the key in it) or the body we sent. */
async function call(ctx: AdapterContext, label: string, url: string, init: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await ctx.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    const name = (e as Error).name;
    throw new ProviderError(name === "TimeoutError" ? `${label} didn't answer in ${TIMEOUT_MS / 1000} s` : `Couldn't reach ${label} (offline?)`);
  }
  const text = await res.text().catch(() => "");
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  if (!res.ok) {
    const b = body as Record<string, unknown> | undefined;
    const detail = String(b?.["detail"] ?? b?.["ErrorMessage"] ?? b?.["error_description"] ?? b?.["message"] ?? b?.["title"] ?? "").slice(0, 160);
    const retry = Number(res.headers.get("retry-after"));
    throw new ProviderError(`${label} answered ${res.status}${detail ? `: ${detail}` : ""}`, {
      status: res.status,
      ...(res.status === 429 ? { retryAfter: Number.isFinite(retry) && retry > 0 ? retry : 60 } : {}),
      ...(res.status === 401 || res.status === 403 ? { badKey: true } : {}),
    });
  }
  return body;
}

/** OAuth2 client credentials (Digi-Key, Nexar): a token, cached until shortly before it expires. */
async function token(ctx: AdapterContext, id: string, label: string, url: string, form: Record<string, string>): Promise<string> {
  // By the whole credentials (in memory only): a token got with an old secret never vouches for a new one.
  const cacheKey = `${id}|${form["client_id"]}|${form["client_secret"]}`;
  const had = ctx.tokens.get(cacheKey);
  if (had && had.until > Date.now()) return had.token;
  let body: { access_token?: string; expires_in?: number };
  try {
    body = (await call(ctx, label, url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body: new URLSearchParams(form).toString() })) as typeof body;
  } catch (e) {
    const pe = e as ProviderError;
    if (pe.status === 400 || pe.status === 401) throw new ProviderError(`${label} refused the client id / secret`, { status: pe.status, badKey: true });
    throw e;
  }
  if (!body?.access_token) throw new ProviderError(`${label} sent no access token`, { badKey: true });
  ctx.tokens.set(cacheKey, { token: body.access_token, until: Date.now() + Math.max(30, (body.expires_in ?? 600) - 30) * 1000 });
  return body.access_token;
}

const https = (u: string | undefined) => (!u ? undefined : u.startsWith("//") ? `https:${u}` : /^https?:\/\//i.test(u) ? u : undefined);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

// ---------- Digi-Key ----------

interface DkProduct {
  Description?: { ProductDescription?: string; DetailedDescription?: string };
  Manufacturer?: { Name?: string };
  ManufacturerProductNumber?: string;
  ProductUrl?: string;
  DatasheetUrl?: string;
  QuantityAvailable?: number;
  ProductStatus?: { Status?: string };
  Parameters?: { ParameterText?: string; ValueText?: string }[];
  ProductVariations?: {
    DigiKeyProductNumber?: string;
    PackageType?: { Name?: string };
    StandardPricing?: { BreakQuantity?: number; UnitPrice?: number }[];
    QuantityAvailableforPackageType?: number;
    MinimumOrderQuantity?: number;
    MarketPlace?: boolean;
  }[];
}

const KEY_PARAMS = 12;

export const digikey: Adapter = {
  info: {
    id: "digikey",
    label: "Digi-Key",
    fields: [{ key: "clientId", label: "Client ID", secret: false }, { key: "clientSecret", label: "Client secret", secret: true }, { key: "currency", label: "Currency (optional, e.g. USD, EUR, GBP)", secret: false, optional: true }],
    signup: "https://developer.digikey.com/",
    note: "Create an organization and a production app with Product Information V4; copy its Client ID and Secret. Free: Digi-Key allows about 1000 searches a day per app.",
  },
  limits: { perMinute: 100, perDay: 1000 },
  maxResults: 25,
  async search(query, creds, limit, ctx) {
    const base = ctx.endpoints.digikey;
    const tok = await token(ctx, "digikey", "Digi-Key", `${base}/v1/oauth2/token`, { client_id: creds["clientId"] ?? "", client_secret: creds["clientSecret"] ?? "", grant_type: "client_credentials" });
    const currency = (creds["currency"] || "USD").toUpperCase();
    const body = (await call(ctx, "Digi-Key", `${base}/products/v4/search/keyword`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tok}`,
        "X-DIGIKEY-Client-Id": creds["clientId"] ?? "",
        "X-DIGIKEY-Locale-Site": "US",
        "X-DIGIKEY-Locale-Language": "en",
        "X-DIGIKEY-Locale-Currency": currency,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ Keywords: query, Limit: Math.min(limit, 50), Offset: 0 }),
    })) as { Products?: DkProduct[]; ExactMatches?: DkProduct[]; SearchLocaleUsed?: { Currency?: string } };
    const at = ctx.now();
    const cur = body?.SearchLocaleUsed?.Currency || currency;
    const seen = new Set<string>();
    const products = [...(body?.ExactMatches ?? []), ...(body?.Products ?? [])];
    return products.flatMap((p): PartResult[] => {
      const mpn = text(p.ManufacturerProductNumber);
      const mfr = text(p.Manufacturer?.Name);
      if (!mpn || seen.has(partKey(mpn, mfr))) return [];
      seen.add(partKey(mpn, mfr));
      const params = (p.Parameters ?? []).filter((x) => text(x.ParameterText) && text(x.ValueText) && x.ValueText !== "-").map((x) => ({ name: text(x.ParameterText), value: text(x.ValueText) }));
      const pkg = params.find((x) => x.name === "Supplier Device Package")?.value ?? params.find((x) => x.name === "Package / Case")?.value;
      const url = https(p.ProductUrl);
      const offers: PartOffer[] = (p.ProductVariations ?? []).filter((v) => v.DigiKeyProductNumber && !v.MarketPlace).map((v) => ({
        distributor: "Digi-Key",
        sku: v.DigiKeyProductNumber!,
        ...(v.QuantityAvailableforPackageType !== undefined ? { stock: v.QuantityAvailableforPackageType } : {}),
        ...(v.MinimumOrderQuantity ? { moq: v.MinimumOrderQuantity } : {}),
        ...(v.PackageType?.Name ? { packaging: v.PackageType.Name } : {}),
        currency: cur,
        prices: (v.StandardPricing ?? []).flatMap((b) => (b.BreakQuantity && typeof b.UnitPrice === "number" ? [{ qty: b.BreakQuantity, price: b.UnitPrice }] : [])),
        ...(url ? { url } : {}),
        via: "digikey" as const,
        fetchedAt: at,
      }));
      if (!offers.length && url) offers.push({ distributor: "Digi-Key", ...(p.QuantityAvailable !== undefined ? { stock: p.QuantityAvailable } : {}), prices: [], url, via: "digikey", fetchedAt: at });
      const status = text(p.ProductStatus?.Status);
      const ds = https(p.DatasheetUrl);
      const desc = text(p.Description?.DetailedDescription) || text(p.Description?.ProductDescription);
      return [{
        key: partKey(mpn, mfr), mpn, manufacturer: mfr,
        ...(desc ? { description: desc } : {}), ...(pkg ? { package: pkg } : {}), ...(ds ? { datasheet: ds } : {}),
        lifecycle: normLifecycle(status), ...(status ? { lifecycleText: status } : {}),
        parameters: params.slice(0, KEY_PARAMS), offers, sources: ["digikey"], fetchedAt: at,
      }];
    });
  },
};

// ---------- Mouser ----------

interface MouserPart {
  Availability?: string;
  AvailabilityInStock?: string | null;
  DataSheetUrl?: string;
  Description?: string;
  LifecycleStatus?: string | null;
  Manufacturer?: string;
  ManufacturerPartNumber?: string;
  Min?: string;
  MouserPartNumber?: string;
  ProductAttributes?: { AttributeName?: string; AttributeValue?: string }[];
  PriceBreaks?: { Quantity?: number; Price?: string; Currency?: string }[];
  ProductDetailUrl?: string;
}

export const mouser: Adapter = {
  info: {
    id: "mouser",
    label: "Mouser",
    fields: [{ key: "apiKey", label: "Search API key", secret: true }],
    signup: "https://www.mouser.com/api-search/",
    note: "Sign in at Mouser, open the Search API page and sign up; the key is shown in your account (My Account → APIs). Free: 30 searches a minute, 1000 a day.",
  },
  limits: { perMinute: 25, perDay: 1000 },
  maxResults: 25,
  async search(query, creds, limit, ctx) {
    const body = (await call(ctx, "Mouser", `${ctx.endpoints.mouser}/api/v1/search/keyword?apiKey=${encodeURIComponent(creds["apiKey"] ?? "")}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ SearchByKeywordRequest: { keyword: query, records: Math.min(limit, 50), startingRecord: 0, searchOptions: "None", searchWithYourSignUpLanguage: "false" } }),
    })) as { Errors?: { Code?: string; Message?: string }[]; SearchResults?: { Parts?: MouserPart[] } };
    const errs = body?.Errors ?? [];
    if (errs.length) {
      const m = errs.map((e) => e.Message ?? e.Code ?? "").filter(Boolean).join("; ");
      throw new ProviderError(`Mouser: ${m || "error"}`, /invalid|unauthori[sz]ed|key/i.test(m) ? { badKey: true } : /too many|limit/i.test(m) ? { retryAfter: 60 } : {});
    }
    const at = ctx.now();
    return (body?.SearchResults?.Parts ?? []).flatMap((p): PartResult[] => {
      const mpn = text(p.ManufacturerPartNumber);
      if (!mpn) return [];
      const mfr = text(p.Manufacturer);
      const attrs = (p.ProductAttributes ?? []).filter((a) => text(a.AttributeName) && text(a.AttributeValue));
      const packaging = attrs.find((a) => a.AttributeName === "Packaging")?.AttributeValue;
      const pkg = attrs.find((a) => /^package/i.test(a.AttributeName ?? ""))?.AttributeValue;
      const breaks = p.PriceBreaks ?? [];
      const url = https(p.ProductDetailUrl);
      const stock = parseStock(p.AvailabilityInStock ?? undefined) ?? (/in stock/i.test(p.Availability ?? "") ? parseStock(p.Availability) : 0);
      const status = text(p.LifecycleStatus ?? "");
      const ds = https(p.DataSheetUrl);
      return [{
        key: partKey(mpn, mfr), mpn, manufacturer: mfr,
        ...(text(p.Description) ? { description: text(p.Description) } : {}), ...(pkg ? { package: pkg } : {}), ...(ds ? { datasheet: ds } : {}),
        lifecycle: normLifecycle(status), ...(status ? { lifecycleText: status } : {}),
        parameters: attrs.filter((a) => a.AttributeName !== "Packaging" && a.AttributeName !== "Standard Pack Qty").slice(0, KEY_PARAMS).map((a) => ({ name: text(a.AttributeName), value: text(a.AttributeValue) })),
        offers: [{
          distributor: "Mouser",
          ...(text(p.MouserPartNumber) && p.MouserPartNumber !== "N/A" ? { sku: text(p.MouserPartNumber) } : {}),
          ...(stock !== undefined ? { stock } : {}),
          ...(parseStock(p.Min) ? { moq: parseStock(p.Min)! } : {}),
          ...(packaging ? { packaging } : {}),
          ...(breaks[0]?.Currency ? { currency: breaks[0].Currency } : {}),
          prices: breaks.flatMap((b) => { const price = parsePrice(b.Price); return b.Quantity && price !== undefined ? [{ qty: b.Quantity, price }] : []; }),
          ...(url ? { url } : {}),
          via: "mouser", fetchedAt: at,
        }],
        sources: ["mouser"], fetchedAt: at,
      }];
    });
  },
};

// ---------- Nexar (Octopart) ----------

const NEXAR_QUERY = `query ZhinuPartSearch($q: String!, $limit: Int!) {
  supSearch(q: $q, limit: $limit) {
    results {
      part {
        mpn
        manufacturer { name }
        shortDescription
        bestDatasheet { url }
        specs { attribute { name shortname } displayValue }
        sellers(authorizedOnly: true) {
          company { name }
          offers { sku inventoryLevel moq packaging clickUrl prices { quantity price currency } }
        }
      }
    }
  }
}`;

interface NexarPart {
  mpn?: string;
  manufacturer?: { name?: string };
  shortDescription?: string;
  bestDatasheet?: { url?: string } | null;
  specs?: { attribute?: { name?: string; shortname?: string }; displayValue?: string }[];
  sellers?: { company?: { name?: string }; offers?: { sku?: string; inventoryLevel?: number; moq?: number | null; packaging?: string | null; clickUrl?: string; prices?: { quantity?: number; price?: number; currency?: string }[] }[] }[];
}

export const nexar: Adapter = {
  info: {
    id: "nexar",
    label: "Octopart (Nexar)",
    fields: [{ key: "clientId", label: "Client ID", secret: false }, { key: "clientSecret", label: "Client secret", secret: true }],
    signup: "https://portal.nexar.com/",
    note: "One search shows many distributors (also LCSC, Farnell, Arrow…). Create an app with the Supply scope. The free plan has a small allowance of parts (Nexar counts every part returned), so Zhinü asks for 10 at a time.",
  },
  limits: { perMinute: 30, perDay: 500 },
  maxResults: 10,
  async search(query, creds, limit, ctx) {
    const tok = await token(ctx, "nexar", "Nexar", `${ctx.endpoints.nexarIdentity}/connect/token`, { grant_type: "client_credentials", client_id: creds["clientId"] ?? "", client_secret: creds["clientSecret"] ?? "", scope: "supply.domain" });
    const body = (await call(ctx, "Nexar", `${ctx.endpoints.nexar}/graphql`, {
      method: "POST",
      headers: { authorization: `Bearer ${tok}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ query: NEXAR_QUERY, variables: { q: query, limit: Math.min(limit, 10) } }),
    })) as { data?: { supSearch?: { results?: { part?: NexarPart }[] | null } }; errors?: { message?: string }[] };
    if (body?.errors?.length && !body.data?.supSearch) {
      const m = body.errors.map((e) => e.message ?? "").join("; ");
      throw new ProviderError(`Nexar: ${m.slice(0, 200)}`, /limit|quota|exceeded/i.test(m) ? { retryAfter: 3600 } : /auth/i.test(m) ? { badKey: true } : {});
    }
    const at = ctx.now();
    return (body?.data?.supSearch?.results ?? []).flatMap((r): PartResult[] => {
      const p = r.part;
      const mpn = text(p?.mpn);
      if (!p || !mpn) return [];
      const mfr = text(p.manufacturer?.name);
      const specs = (p.specs ?? []).filter((s) => text(s.attribute?.name) && text(s.displayValue));
      const spec = (short: string) => specs.find((s) => s.attribute?.shortname === short)?.displayValue;
      const status = text(spec("lifecyclestatus"));
      const pkg = spec("case_package");
      const ds = https(p.bestDatasheet?.url);
      const offers: PartOffer[] = (p.sellers ?? []).flatMap((s) =>
        (s.offers ?? []).map((o) => {
          const prices = (o.prices ?? []).filter((x) => x.quantity && typeof x.price === "number");
          const url = https(o.clickUrl);
          return {
            distributor: text(s.company?.name) || "?",
            ...(text(o.sku) ? { sku: text(o.sku) } : {}),
            ...(typeof o.inventoryLevel === "number" && o.inventoryLevel >= 0 ? { stock: o.inventoryLevel } : {}),
            ...(o.moq ? { moq: o.moq } : {}),
            ...(o.packaging ? { packaging: o.packaging } : {}),
            ...(prices[0]?.currency ? { currency: prices[0].currency } : {}),
            prices: prices.map((x) => ({ qty: x.quantity!, price: x.price! })),
            ...(url ? { url } : {}),
            via: "nexar" as const,
            fetchedAt: at,
          };
        }),
      );
      return [{
        key: partKey(mpn, mfr), mpn, manufacturer: mfr,
        ...(text(p.shortDescription) ? { description: text(p.shortDescription) } : {}), ...(pkg ? { package: pkg } : {}), ...(ds ? { datasheet: ds } : {}),
        lifecycle: normLifecycle(status), ...(status ? { lifecycleText: status } : {}),
        parameters: specs.filter((s) => !["lifecyclestatus", "case_package"].includes(s.attribute?.shortname ?? "")).slice(0, KEY_PARAMS).map((s) => ({ name: text(s.attribute!.name), value: text(s.displayValue) })),
        offers, sources: ["nexar"], fetchedAt: at,
      }];
    });
  },
};

// ---------- LCSC ----------

/** LCSC's signature (lcsc.com/docs): sha1 of the four values in alphabetical order; the secret never leaves this computer. */
export function lcscSignature(key: string, secret: string, nonce: string, timestamp: string): string {
  return createHash("sha1").update(`key=${key}&nonce=${nonce}&secret=${secret}&timestamp=${timestamp}`).digest("hex");
}

interface LcscProduct {
  productCode?: string;
  productModel?: string;
  brandNameEn?: string;
  encapStandard?: string;
  productIntroEn?: string;
  productDescEn?: string;
  stockNumber?: number;
  minBuyNumber?: number;
  pdfUrl?: string;
  productUrl?: string;
  productPriceList?: { ladder?: number; usdPrice?: number; productPrice?: number; currencySymbol?: string }[];
  paramVOList?: { paramNameEn?: string; paramValueEn?: string }[];
}

const LCSC_ERRORS: Record<number, { message: string; badKey?: boolean; retryAfter?: number }> = {
  429: { message: "too many requests this minute", retryAfter: 60 },
  430: { message: "today's request quota is used up", retryAfter: 3600 },
  4002: { message: "the API key is disabled or not found", badKey: true },
  4003: { message: "the request timestamp expired (is this computer's clock right?)" },
  4005: { message: "the signature was refused (check the secret)", badKey: true },
  5003: { message: "API access isn't enabled for this key yet", badKey: true },
  403: { message: "this computer's IP address isn't on the key's allow list", badKey: true },
};

export const LCSC_CODE = /^C\d{1,9}$/i;

export const lcsc: Adapter = {
  info: {
    id: "lcsc",
    label: "LCSC",
    fields: [{ key: "apiKey", label: "API key", secret: false }, { key: "apiSecret", label: "API secret", secret: true }],
    signup: "https://www.lcsc.com/agent",
    note: "LCSC's own API: stock, prices and LCSC numbers (the numbers JLCPCB assembly uses). LCSC gives keys after reviewing an application (support@lcsc.com); it isn't plainly open to individuals. Without a key, LCSC offers still come through Octopart, and basic / extended comes from a JLC parts list you import.",
  },
  limits: { perMinute: 20, perDay: 500 },
  maxResults: 20,
  async search(query, creds, limit, ctx) {
    const key = creds["apiKey"] ?? "", secret = creds["apiSecret"] ?? "";
    const nonce = randomBytes(8).toString("hex");
    const timestamp = String(Math.floor(Date.parse(ctx.now()) / 1000));
    const auth = new URLSearchParams({ key, nonce, timestamp, signature: lcscSignature(key, secret, nonce, timestamp) });
    const q = query.trim();
    const byCode = LCSC_CODE.test(q);
    const url = byCode
      ? `${ctx.endpoints.lcsc}/rest/wmsc2agent/product/info/${encodeURIComponent(q.toUpperCase())}?${auth}`
      : `${ctx.endpoints.lcsc}/rest/wmsc2agent/search/product?${new URLSearchParams({ keyword: q, limit: String(Math.min(limit, 20)), offset: "0", currency: "USD" })}&${auth}`;
    let body: { success?: boolean; code?: number; message?: string; result?: unknown };
    try {
      body = (await call(ctx, "LCSC", url, { method: "GET", headers: { accept: "application/json" } })) as typeof body;
    } catch (e) {
      const pe = e as ProviderError;
      const known = pe.status !== undefined ? LCSC_ERRORS[pe.status] : undefined;
      if (known) throw new ProviderError(`LCSC: ${known.message}`, { ...(pe.status !== undefined ? { status: pe.status } : {}), ...(known.retryAfter ? { retryAfter: known.retryAfter } : {}), ...(known.badKey ? { badKey: true } : {}) });
      throw e;
    }
    if (!body || body.success === false || (body.code !== undefined && body.code !== 200)) {
      const known = body?.code !== undefined ? LCSC_ERRORS[body.code] : undefined;
      if (byCode && body?.code === 404) return [];
      throw new ProviderError(`LCSC: ${known?.message ?? (text(body?.message) || `error ${body?.code ?? "?"}`)}`.slice(0, 200), { ...(known?.retryAfter ? { retryAfter: known.retryAfter } : {}), ...(known?.badKey ? { badKey: true } : {}) });
    }
    const res = body.result as LcscProduct | { productList?: LcscProduct[]; product_list?: LcscProduct[] } | LcscProduct[] | undefined;
    const products: LcscProduct[] = Array.isArray(res) ? res : res && ("productList" in res || "product_list" in res) ? ((res as { productList?: LcscProduct[] }).productList ?? (res as { product_list?: LcscProduct[] }).product_list ?? []) : res && (res as LcscProduct).productCode ? [res as LcscProduct] : [];
    const at = ctx.now();
    return products.flatMap((p): PartResult[] => {
      const mpn = text(p.productModel);
      const code = text(p.productCode).toUpperCase();
      if (!mpn || !LCSC_CODE.test(code)) return [];
      const mfr = text(p.brandNameEn);
      const ds = https(p.pdfUrl);
      const url = https(p.productUrl) ?? `https://www.lcsc.com/product-detail/${code}.html`;
      const desc = text(p.productIntroEn) || text(p.productDescEn);
      return [{
        key: partKey(mpn, mfr), mpn, manufacturer: mfr,
        ...(desc ? { description: desc } : {}), ...(text(p.encapStandard) ? { package: text(p.encapStandard) } : {}), ...(ds ? { datasheet: ds } : {}),
        lifecycle: "unknown",
        parameters: (p.paramVOList ?? []).filter((x) => text(x.paramNameEn) && text(x.paramValueEn) && x.paramValueEn !== "-").slice(0, KEY_PARAMS).map((x) => ({ name: text(x.paramNameEn), value: text(x.paramValueEn) })),
        offers: [{
          distributor: "LCSC", sku: code,
          ...(typeof p.stockNumber === "number" ? { stock: p.stockNumber } : {}),
          ...(p.minBuyNumber ? { moq: p.minBuyNumber } : {}),
          currency: "USD",
          prices: (p.productPriceList ?? []).flatMap((b) => { const price = b.usdPrice ?? b.productPrice; return b.ladder && typeof price === "number" ? [{ qty: b.ladder, price }] : []; }),
          url, via: "lcsc", fetchedAt: at,
        }],
        sources: ["lcsc"], fetchedAt: at,
      }];
    });
  },
};

export const ADAPTERS: Record<OnlineProviderId, Adapter> = { digikey, mouser, nexar, lcsc };
