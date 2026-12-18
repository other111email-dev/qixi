/**
 * Recognising distributor product pages from their address (D0092, D0104).
 * Plain code on the URL: no network, no API, works offline and without AI.
 * Used by the browser tile's part bar, pasted / shared links, and part search.
 *
 * URL shapes (as the sites served them in 2026; FITTED from real product
 * links, the sites publish no spec):
 * - Digi-Key: `digikey.<tld>/<lang>/products/detail/<mfr-slug>/<MPN>/<product id>`;
 *   older `digikey.<tld>/product-detail/<lang>/<mfr-slug>/<MPN>/<Digi-Key PN>/<id>`,
 *   the only shape that carries the Digi-Key part number (e.g. 296-1395-5-ND).
 * - Mouser: `mouser.<tld>/ProductDetail/<Mouser PN>` (e.g. 595-NE5532P: a number,
 *   a dash, then usually the MPN) or `mouser.<tld>/ProductDetail/<Mfr>/<MPN>?qs=…`.
 * - LCSC: `lcsc.com/product-detail/<Category>_<Mfr>-<MPN>_C<n>.html` or
 *   `lcsc.com/product-detail/C<n>.html`; JLCPCB's parts library uses the same
 *   C-number: `jlcpcb.com/partdetail/<Mfr>-<MPN>/C<n>`.
 */

/** WHATWG URL: in every host (browsers, Node, Electron), but core's tsconfig has no DOM or Node types (D0019). */
interface ParsedUrl { protocol: string; hostname: string; pathname: string; href: string }
declare const URL: new (input: string) => ParsedUrl;

export type Distributor = "digikey" | "mouser" | "lcsc";

/** What a product page's address tells about the part. */
export interface ProductLink {
  distributor: Distributor;
  /** The distributor's own part number (Digi-Key PN, Mouser PN, LCSC C-number), when the address has it. */
  partNumber?: string;
  /** The manufacturer's part number, when the address has it. */
  mpn?: string;
  /** The address, as given. */
  url: string;
}

/** Display names. */
export const DISTRIBUTOR_NAMES: Record<Distributor, string> = { digikey: "Digi-Key", mouser: "Mouser", lcsc: "LCSC" };

/**
 * Symbol fields for distributor part numbers (D0104). `LCSC` is what JLCPCB's
 * KiCad tooling reads (kicad-jlcpcb-tools, Fabrication-Toolkit); `Digi-Key_PN`
 * is what Digi-Key's own KiCad library uses; `Mouser_PN` follows it; `MPN`
 * matches KiCad's Digi-Key library and BOM tools.
 */
export const DISTRIBUTOR_FIELDS: Record<Distributor, string> = { digikey: "Digi-Key_PN", mouser: "Mouser_PN", lcsc: "LCSC" };
export const MPN_FIELD = "MPN";

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " ")).trim();
  } catch {
    return s.trim();
  }
};
const hostIs = (host: string, name: string) => new RegExp(`(^|\\.)${name}\\.[a-z]{2,3}(\\.[a-z]{2})?$`).test(host);

/** A product page's address → what it says about the part; undefined for anything else (searches, home pages, other sites). */
export function recognizeProductUrl(text: string): ProductLink | undefined {
  let u: ParsedUrl;
  try {
    u = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  const host = u.hostname.toLowerCase();
  const seg = u.pathname.split("/").filter(Boolean);
  const url = u.href;

  if (hostIs(host, "digikey")) {
    // …/products/detail/<mfr>/<MPN>/<id>
    const d = seg.findIndex((s, i) => s.toLowerCase() === "detail" && seg[i - 1]?.toLowerCase() === "products");
    if (d >= 0 && seg.length >= d + 3) return { distributor: "digikey", mpn: decode(seg[d + 2]!), url };
    // …/product-detail/<lang>/<mfr>/<MPN>/<DK PN>/<id>
    const o = seg.findIndex((s) => s.toLowerCase() === "product-detail");
    if (o >= 0 && seg.length >= o + 5) {
      const pn = decode(seg[o + 4]!);
      return { distributor: "digikey", mpn: decode(seg[o + 3]!), ...(/-ND$/i.test(pn) ? { partNumber: pn } : {}), url };
    }
    return undefined;
  }

  if (hostIs(host, "mouser")) {
    const d = seg.findIndex((s) => s.toLowerCase() === "productdetail");
    if (d < 0 || seg.length <= d + 1) return undefined;
    const rest = seg.slice(d + 1).map(decode);
    if (rest.length === 1) {
      const pn = rest[0]!;
      // A Mouser number: "595-NE5532P" (prefix digits, dash). Otherwise the page was addressed by MPN alone.
      return /^\d{2,4}-\S+$/.test(pn) ? { distributor: "mouser", partNumber: pn, url } : { distributor: "mouser", mpn: pn, url };
    }
    return { distributor: "mouser", mpn: rest[1]!, url };
  }

  if (hostIs(host, "lcsc") || hostIs(host, "jlcpcb")) {
    const isLcsc = hostIs(host, "lcsc");
    const d = seg.findIndex((s) => s.toLowerCase() === (isLcsc ? "product-detail" : "partdetail"));
    if (d < 0) return undefined;
    const last = decode(seg[seg.length - 1]!);
    const m = isLcsc ? last.match(/(?:^|_)(C\d+)\.html$/i) : last.match(/^(C\d+)$/i);
    return m ? { distributor: "lcsc", partNumber: m[1]!.toUpperCase(), url } : undefined;
  }
  return undefined;
}

/** The first product link in pasted or shared text ("NE5532P – DigiKey https://…"). */
export function findProductLink(text: string): ProductLink | undefined {
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const link = recognizeProductUrl(m[0].replace(/[),.;]+$/, ""));
    if (link) return link;
  }
  return undefined;
}

/** The symbol fields a product link fills: the distributor's part number and/or the MPN. */
export function productFields(link: ProductLink): { name: string; value: string }[] {
  return [
    ...(link.partNumber ? [{ name: DISTRIBUTOR_FIELDS[link.distributor], value: link.partNumber }] : []),
    ...(link.mpn ? [{ name: MPN_FIELD, value: link.mpn }] : []),
  ];
}

/** Commands that put a product link's part numbers on a symbol: one dispatch, so one undo step. */
export function productFieldCommands(link: ProductLink, uuid: string): { type: "symbol.setField"; args: { uuid: string; name: string; value: string } }[] {
  return productFields(link).map((f) => ({ type: "symbol.setField", args: { uuid, name: f.name, value: f.value } }));
}

/** The provenance note for those commands: which page the numbers came from. */
export const productWhy = (link: ProductLink) => `From the ${DISTRIBUTOR_NAMES[link.distributor]} product page ${link.url}`;
