/**
 * A stand-in for the Digi-Key, Mouser and Nexar APIs (D0101), for tests only:
 * no real keys, nothing leaves this computer. Responses are synthetic but
 * shaped like the real ones (field names from Digi-Key's "ProductSearch Api"
 * Swagger, Mouser's V1 Swagger at api.mouser.com/api/docs, and Nexar's
 * supSearch query templates at support.nexar.com). One server answers all
 * three: point every endpoint at it.
 *
 * Test keys: Digi-Key dk-test-id / dk-test-secret, Mouser mouser-test-key,
 * Nexar nx-test-id / nx-test-secret. Searching "ratelimit" gets a 429.
 *
 *   node packages/server/src/parts/mock-distributors.ts 5228   # for the e2e test
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const MOCK_KEYS = {
  digikey: { clientId: "dk-test-id", clientSecret: "dk-test-secret" },
  mouser: { apiKey: "mouser-test-key" },
  nexar: { clientId: "nx-test-id", clientSecret: "nx-test-secret" },
};

export interface MockRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
}

const TI = "Texas Instruments";

/** Digi-Key Product (KeywordResponse.Products[]). */
const dkProducts = [
  {
    Description: { ProductDescription: "IC OPAMP GP 2 CIRCUIT 8SOIC", DetailedDescription: "General Purpose Amplifier 2 Circuit 8-SOIC" },
    Manufacturer: { Id: 296, Name: TI },
    ManufacturerProductNumber: "LM358DR",
    UnitPrice: 0.45,
    ProductUrl: "https://www.digikey.com/en/products/detail/texas-instruments/LM358DR/555995",
    DatasheetUrl: "https://www.ti.com/lit/ds/symlink/lm358.pdf",
    QuantityAvailable: 45000,
    ProductStatus: { Id: 0, Status: "Active" },
    Discontinued: false,
    EndOfLife: false,
    Parameters: [
      { ParameterId: 2093, ParameterText: "Number of Circuits", ParameterType: "String", ValueId: "2", ValueText: "2" },
      { ParameterId: 16, ParameterText: "Package / Case", ParameterType: "String", ValueId: "1", ValueText: "8-SOIC (0.154\", 3.90mm Width)" },
      { ParameterId: 1291, ParameterText: "Supplier Device Package", ParameterType: "String", ValueId: "2", ValueText: "8-SOIC" },
      { ParameterId: 2079, ParameterText: "Gain Bandwidth Product", ParameterType: "String", ValueId: "3", ValueText: "700 kHz" },
    ],
    ProductVariations: [
      {
        DigiKeyProductNumber: "296-1395-1-ND", PackageType: { Id: 2, Name: "Cut Tape (CT)" }, MarketPlace: false,
        StandardPricing: [{ BreakQuantity: 1, UnitPrice: 0.45, TotalPrice: 0.45 }, { BreakQuantity: 10, UnitPrice: 0.32, TotalPrice: 3.2 }, { BreakQuantity: 100, UnitPrice: 0.2, TotalPrice: 20 }],
        QuantityAvailableforPackageType: 15000, MinimumOrderQuantity: 1, StandardPackage: 1,
      },
      {
        DigiKeyProductNumber: "296-1395-2-ND", PackageType: { Id: 1, Name: "Tape & Reel (TR)" }, MarketPlace: false,
        StandardPricing: [{ BreakQuantity: 2500, UnitPrice: 0.09, TotalPrice: 225 }],
        QuantityAvailableforPackageType: 30000, MinimumOrderQuantity: 2500, StandardPackage: 2500,
      },
    ],
  },
  {
    Description: { ProductDescription: "IC OPAMP GP 2 CIRCUIT 8DIP", DetailedDescription: "General Purpose Amplifier 2 Circuit 8-PDIP" },
    Manufacturer: { Id: 296, Name: TI },
    ManufacturerProductNumber: "LM358P",
    ProductUrl: "https://www.digikey.com/en/products/detail/texas-instruments/LM358P/277042",
    DatasheetUrl: "//www.ti.com/lit/ds/symlink/lm358.pdf",
    QuantityAvailable: 0,
    ProductStatus: { Id: 4, Status: "Obsolete" },
    Parameters: [{ ParameterId: 1291, ParameterText: "Supplier Device Package", ParameterType: "String", ValueId: "9", ValueText: "8-PDIP" }],
    ProductVariations: [{ DigiKeyProductNumber: "296-1395-5-ND", PackageType: { Id: 3, Name: "Tube" }, StandardPricing: [{ BreakQuantity: 1, UnitPrice: 0.61, TotalPrice: 0.61 }], QuantityAvailableforPackageType: 0, MinimumOrderQuantity: 1 }],
  },
];

/** Mouser MouserPart (SearchResponse.Parts[]). */
const mouserParts = [
  {
    Availability: "9012 In Stock", AvailabilityInStock: "9012", DataSheetUrl: "https://www.mouser.com/datasheet/2/405/lm358-1.pdf",
    Description: "Operational Amplifiers - Op Amps Dual Op Amp", Category: "Operational Amplifiers - Op Amps", LifecycleStatus: null,
    Manufacturer: "Texas Instruments", ManufacturerPartNumber: "LM358DR", Min: "1", Mult: "1", MouserPartNumber: "595-LM358DR",
    ProductAttributes: [{ AttributeName: "Packaging", AttributeValue: "Cut Tape" }, { AttributeName: "Standard Pack Qty", AttributeValue: "2500" }],
    PriceBreaks: [{ Quantity: 1, Price: "$0.42", Currency: "USD" }, { Quantity: 10, Price: "$0.30", Currency: "USD" }, { Quantity: 100, Price: "$0.19", Currency: "USD" }],
    ProductDetailUrl: "https://www.mouser.com/ProductDetail/Texas-Instruments/LM358DR?qs=abc", ROHSStatus: "RoHS Compliant",
  },
  {
    Availability: "120 In Stock", AvailabilityInStock: "120", DataSheetUrl: "", Description: "Operational Amplifiers - Op Amps Dual Low-Noise",
    LifecycleStatus: "Not Recommended for New Designs", Manufacturer: "Texas Instruments", ManufacturerPartNumber: "NE5532DR", Min: "1", Mult: "1",
    MouserPartNumber: "595-NE5532DR", ProductAttributes: [], PriceBreaks: [{ Quantity: 1, Price: "$0.89", Currency: "USD" }],
    ProductDetailUrl: "https://www.mouser.com/ProductDetail/595-NE5532DR",
  },
];

/** Nexar SupPart (supSearch.results[].part). */
const nexarParts = [
  {
    mpn: "LM358DR", manufacturer: { name: "Texas Instruments" }, shortDescription: "Dual Op Amp, 3-32 V, SOIC-8",
    bestDatasheet: { url: "https://www.ti.com/lit/ds/symlink/lm358.pdf" },
    specs: [
      { attribute: { name: "Case/Package", shortname: "case_package" }, displayValue: "SOIC-8" },
      { attribute: { name: "Lifecycle Status", shortname: "lifecyclestatus" }, displayValue: "Production (Last Updated: 1 month ago)" },
      { attribute: { name: "Number of Channels", shortname: "numberofchannels" }, displayValue: "2" },
    ],
    sellers: [
      { company: { name: "Digi-Key" }, offers: [{ sku: "296-1395-1-ND", inventoryLevel: 14800, moq: 1, packaging: "Cut Tape", clickUrl: "https://octopart.com/click/track?ct=offers&ai=1", prices: [{ quantity: 1, price: 0.46, currency: "USD" }] }] },
      { company: { name: "LCSC" }, offers: [{ sku: "C7950", inventoryLevel: 120000, moq: 5, packaging: "Cut Tape", clickUrl: "https://octopart.com/click/track?ct=offers&ai=2", prices: [{ quantity: 5, price: 0.071, currency: "USD" }, { quantity: 50, price: 0.058, currency: "USD" }] }] },
      { company: { name: "Arrow Electronics" }, offers: [{ sku: "LM358DR", inventoryLevel: -2, moq: 2500, packaging: "Reel", clickUrl: "https://octopart.com/click/track?ct=offers&ai=3", prices: [] }] },
    ],
  },
];

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const hit = (text: string, q: string) => words(q).every((w) => text.toLowerCase().includes(w));

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => resolve(b));
  });
}

/** Start the mock on a port (0: any free one). `requests` records what was asked, for tests. */
export async function startMockDistributors(port = 0): Promise<{ url: string; server: Server; requests: MockRequest[]; close(): Promise<void> }> {
  const requests: MockRequest[] = [];
  const server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://mock");
    const body = await read(req);
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)]));
    requests.push({ method: req.method ?? "", path: u.pathname, query: Object.fromEntries(u.searchParams), headers, body });
    const json = (status: number, data: unknown, extra: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...extra }).end(JSON.stringify(data));
    const form = new URLSearchParams(body);
    switch (u.pathname) {
      case "/":
        return json(200, { mock: "Digi-Key, Mouser and Nexar stand-ins for Zhinü's tests" });
      // Digi-Key: 2-legged OAuth, then the v4 keyword search.
      case "/v1/oauth2/token":
        if (form.get("grant_type") !== "client_credentials" || form.get("client_id") !== MOCK_KEYS.digikey.clientId || form.get("client_secret") !== MOCK_KEYS.digikey.clientSecret)
          return json(401, { ErrorResponseVersion: "3.0.0.0", StatusCode: 401, ErrorMessage: "The client_id or client_secret is invalid", ErrorDetails: "" });
        return json(200, { access_token: "dk-token-1", expires_in: 599, token_type: "Bearer" });
      case "/products/v4/search/keyword": {
        if (headers["authorization"] !== "Bearer dk-token-1" || headers["x-digikey-client-id"] !== MOCK_KEYS.digikey.clientId) return json(401, { ErrorMessage: "Bearer token invalid" });
        const q = (JSON.parse(body || "{}") as { Keywords?: string; Limit?: number });
        if (q.Keywords === "ratelimit") return json(429, { ErrorMessage: "Rate limit exceeded" }, { "retry-after": "30" });
        const products = dkProducts.filter((p) => hit(`${p.ManufacturerProductNumber} ${p.Manufacturer.Name} ${p.Description.DetailedDescription}`, q.Keywords ?? "")).slice(0, q.Limit ?? 10);
        return json(200, { Products: products, ProductsCount: products.length, ExactMatches: [], FilterOptions: {}, SearchLocaleUsed: { Site: "US", Language: "en", Currency: headers["x-digikey-locale-currency"] ?? "USD" } });
      }
      // Mouser: key in the query string; errors come back as 200 + Errors.
      case "/api/v1/search/keyword": {
        if (u.searchParams.get("apiKey") !== MOCK_KEYS.mouser.apiKey) return json(200, { Errors: [{ Id: 0, Code: "Invalid", Message: "Invalid unique identifier.", ResourceKey: "InvalidIdentifier", PropertyName: "API Key" }], SearchResults: null });
        const r = (JSON.parse(body || "{}") as { SearchByKeywordRequest?: { keyword?: string; records?: number } }).SearchByKeywordRequest ?? {};
        const parts = mouserParts.filter((p) => hit(`${p.ManufacturerPartNumber} ${p.Manufacturer} ${p.Description}`, r.keyword ?? "")).slice(0, r.records ?? 10);
        return json(200, { Errors: [], SearchResults: { NumberOfResult: parts.length, Parts: parts } });
      }
      // Nexar: identity server, then GraphQL.
      case "/connect/token":
        if (form.get("grant_type") !== "client_credentials" || form.get("scope") !== "supply.domain" || form.get("client_id") !== MOCK_KEYS.nexar.clientId || form.get("client_secret") !== MOCK_KEYS.nexar.clientSecret)
          return json(400, { error: "invalid_client" });
        return json(200, { access_token: "nx-token-1", expires_in: 86400, token_type: "Bearer", scope: "supply.domain" });
      case "/graphql": {
        if (headers["authorization"] !== "Bearer nx-token-1") return json(401, { errors: [{ message: "The current user is not authorized to access this resource." }] });
        const g = JSON.parse(body || "{}") as { query?: string; variables?: { q?: string; limit?: number } };
        if (!g.query?.includes("supSearch")) return json(400, { errors: [{ message: "Unknown query" }] });
        const parts = nexarParts.filter((p) => hit(`${p.mpn} ${p.manufacturer.name} ${p.shortDescription}`, g.variables?.q ?? "")).slice(0, g.variables?.limit ?? 10);
        return json(200, { data: { supSearch: { results: parts.map((part) => ({ part })) } } });
      }
    }
    json(404, { message: "not found" });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, server, requests, close: () => new Promise((r) => server.close(() => r())) };
}

/** Every endpoint at the mock. */
export const mockEndpoints = (url: string) => ({ digikey: url, mouser: url, nexar: url, nexarIdentity: url });

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const m = await startMockDistributors(Number(process.argv[2] ?? 0));
  console.log(`Mock distributors at ${m.url}`);
}
