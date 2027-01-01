/**
 * An order number that was given for another value (Zhinü D0557). Where no library says which number fits (a part with
 * no library record, a number typed by hand), a new value leaves the number as it is. Which value it was given for is
 * kept with the design (`libraries.orderFor`), so the parts list, the release check and the order package go on saying
 * it until somebody has checked: the number entered again, or another one.
 *
 * What is kept counts only while the part still has that number and another value, so nothing has to be tidied.
 * Portable (D0019).
 */
import { buyKind, sameWritten } from "./bought-as.ts";
import { sameValue } from "./library.ts";
import type { NumberFor } from "./library-stack.ts";
import type { LibSymbol, Project, SymbolInstance } from "./model.ts";

type Fields = Readonly<Record<string, string>>;
type Kept = Readonly<Record<string, NumberFor>>;

const same = (a: string, b: string) => sameValue(a, b) || sameWritten(a, b);
/** The fields that say which part is ordered, under whatever name. */
const numbersIn = (f: Fields) => Object.keys(f).filter((k) => f[k]!.trim() && ["lcsc", "mpn"].includes(buyKind(k) ?? ""));
const holds = (fields: Fields, f: string, k: NumberFor) => fields[f] === k.number && !same(k.value, fields["Value"] ?? "");

/**
 * What is kept for a part after a change: `null`, nothing any more; undefined: as it was. `given`: the fields the change
 * writes (a number among them was looked at). `left`: the numbers nobody can say still fit; default all it has. `unset`: it had no value
 * yet (`noValueYet`), so its first one is no change.
 */
export function numbersFor(o: { had?: Kept | undefined; before: Fields; after: Fields; given: ReadonlySet<string>; left?: readonly string[]; unset?: boolean }): Record<string, NumberFor> | null | undefined {
  const { before, after } = o, value = after["Value"] ?? "", was = before["Value"]?.trim() ?? "";
  const kept = Object.fromEntries(Object.entries(o.had ?? {}).filter(([f, k]) => !o.given.has(f) && holds(after, f, k)));
  if (was && !o.unset && !same(was, value)) for (const f of o.left ?? numbersIn(after)) {
    const had = o.had?.[f], back = had?.number === after[f] && same(had!.value, value); // the value it was given for, again
    if (!o.given.has(f) && !kept[f] && !back && after[f]!.trim().toLowerCase() !== value.trim().toLowerCase()) kept[f] = { number: after[f]!, value: was };
  }
  if (!Object.keys(kept).length) return o.had && Object.keys(o.had).length ? null : undefined;
  return JSON.stringify(kept) === JSON.stringify(o.had) ? undefined : kept;
}

/** The sentence for a part's numbers that were given for another value; undefined: none. */
export function numbersText(reference: string, fields: Fields, kept: Kept | undefined): string | undefined {
  const now = Object.entries(kept ?? {}).filter(([f, k]) => holds(fields, f, k)).sort(([a], [b]) => Number(buyKind(a) !== "lcsc") - Number(buyKind(b) !== "lcsc") || (a < b ? -1 : 1));
  if (!now.length) return undefined;
  const name = (f: string) => (buyKind(f) === "lcsc" ? "LCSC number" : "part number"), many = now.length > 1, values = [...new Set(now.map(([, k]) => k.value))];
  const list = now.map(([f, k]) => `${name(f)} ${k.number}${values.length > 1 ? ` (for ${k.value})` : ""}`);
  return `${reference}'s ${many ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]} ${many ? "were" : "was"} given for ${values.length > 1 ? "other values" : values[0]}, and it is ${fields["Value"] || "without a value"} now: check ${many ? "them" : "it"}, then enter ${many ? "them again or the right ones" : "it again or the right one"}.`;
}

/** A placed part's numbers that were given for another value: their fields, and the sentence. */
export function partDoubt(p: Pick<Project, "libraries">, s: Pick<SymbolInstance, "uuid" | "fields">, reference: string): { fields: string[]; text: string } | undefined {
  const kept = Object.fromEntries(Object.entries(p.libraries?.orderFor?.[s.uuid] ?? {}).filter(([f, k]) => holds(s.fields, f, k)));
  const text = numbersText(reference, s.fields, kept);
  return text === undefined ? undefined : { fields: Object.keys(kept), text };
}

/** Symbol libraries whose names say a kind of part, never one to order. */
const KINDS = /^(Device|Connector_Generic|Zhinu_Generic):/;

/** Its Value isn't one yet: blank, or what the symbol came with ("R" of Device:R). AMS1117-3.3 of its own symbol is one. */
export function noValueYet(s: Pick<SymbolInstance, "libId" | "fields">, lib: Pick<LibSymbol, "fields"> | undefined): boolean {
  const v = s.fields["Value"]?.trim() ?? "", word = !/\d/.test(v);
  return !v || v === "~" || (v === s.libId.split(":").pop() && (word || KINDS.test(s.libId))) || (word && v === lib?.fields["Value"]?.trim());
}

/** Every part of a design whose number was given for another value, in words; a part of several units once. Not those marked "do not populate": nothing is ordered for them. */
export function numberDoubts(p: Pick<Project, "libraries" | "sheets">): { uuid: string; refs: string[]; text: string }[] {
  const out = new Map<string, { uuid: string; refs: string[]; text: string }>();
  if (!Object.keys(p.libraries?.orderFor ?? {}).length) return [];
  for (const s of Object.values(p.sheets).flatMap((d) => d.symbols)) {
    const refs = s.annotations.length ? [...new Set(s.annotations.map((a) => a.reference))] : [s.fields["Reference"] ?? "This part"], doubt = s.inBom && !s.dnp ? partDoubt(p, s, refs.join(", ")) : undefined;
    if (doubt && !out.has(doubt.text)) out.set(doubt.text, { uuid: s.uuid, refs, text: doubt.text });
  }
  return [...out.values()];
}
