/**
 * Which page of the Knowledge wiki (Qixi Q0043) a card's Knowledge link opens (Qixi Q0047, batch 38 b9). Pure: no DOM.
 * Page keys are the wiki's own (packages/kb/src/wiki.ts): `part:<symbol uuid>` (any unit's uuid; a pin is on its part's
 * page), `net:<name>` (the netlist's name, e.g. "/IN"). Undefined: the cell's Home, or no link.
 */
import type { Anchor } from "@zhinu/core";

/** The wiki page of an anchor, or undefined for the cell's Home. `netOf`: a wire's or label's net (the netlist's itemNets). */
export function wikiPageOf(a: Anchor, netOf?: (a: Anchor) => string | undefined): string | undefined {
  if (a.type === "symbol" || a.type === "pin") return `part:${a.id}`;
  if (a.type === "net") return `net:${a.name}`;
  const net = netOf?.(a);
  return net ? `net:${net}` : undefined;
}

/** What a card needs to say which page is its: InfoPanel's Info, in part. */
export interface CardSubject {
  kind: "symbol" | "net" | "sheet" | "other";
  title: string;
  ids: string[];
  net?: string;
  wikiPage?: string;
}

/** The card's Knowledge link: a part's page, a net's page, or the one given; none for anything else (a sheet, several items, a power symbol). */
export function wikiPageOfInfo(info: CardSubject): string | undefined {
  if (info.wikiPage) return info.wikiPage;
  if (info.kind === "symbol" && info.ids[0] && !info.title.startsWith("#")) return `part:${info.ids[0]}`;
  if (info.kind === "net" && info.net) return `net:${info.net}`;
  return undefined;
}
