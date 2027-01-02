/**
 * What qixi.app's parts page reads (Qixi Q0574): the files tools/page.mjs of the library makes, on its branch `page`.
 * Only read, and only when the page is open. Everything in them is shown as text, never run.
 */
import type { Footprint, LibraryCell, PartKind } from "@zhinu/core";
import type { OcctResult } from "@qixi/step";
import { KIND_NAME } from "../kind-names.ts";

export const PAGE_SCHEMA = 1;
export interface PartLine {
  name: string; kind?: string; about: string; maker?: string; mpn?: string; version: number;
  /** A person has verified it. */
  checked?: boolean;
  footprints?: string[]; model?: boolean; numbers?: number; gaps?: number; shape?: boolean; keywords?: string[];
}
export interface NumberLine { what: string; symbol?: string; min?: string; typ?: string; max?: string; unit?: string; conditions?: string; page?: number }
export interface PartFile {
  name: string; symbol?: LibraryCell["symbol"]; datasheet?: unknown; gaps?: string[]; numbers?: NumberLine[];
  table?: { columns: string[]; rows: string[][] };
  versions?: { version: number; note?: string; mistake?: string }[];
  model?: { method?: string; limits?: string; checks?: number; failing?: number };
}
export type Footprints = Record<string, Footprint>;
interface ShapeFile { unit: number; meshes: { colour: [number, number, number]; points: string; triangles: string; wide?: boolean }[] }

const json = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`The library couldn't be read (${r.status}).`);
  return r.json() as Promise<{ schemaVersion?: number }>;
};
/** A file this page knows how to read; a newer one isn't guessed at. */
const known = async <T>(url: string): Promise<T> => {
  const v = await json(url);
  if (v.schemaVersion !== PAGE_SCHEMA) throw new Error("The library has a newer format than this page.");
  return v as T;
};
const file = (from: string, folder: string, name: string, ext: string) => `${from}${folder}/${encodeURIComponent(name)}.${ext}`;
export const readList = async (from: string) => (await known<{ parts: PartLine[] }>(`${from}index.json`)).parts;
export const readPart = (from: string, name: string) => known<PartFile>(file(from, "parts", name, "json"));
export const readShape = (from: string, name: string) => known<ShapeFile>(file(from, "shapes", name, "json"));
export const pictureOf = (from: string, name: string) => file(from, "shapes", name, "png");

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
/** The light shape as the STEP reader would have given it, for the editor's own 3D code. */
export function shapeMeshes(s: ShapeFile): OcctResult {
  const meshes = s.meshes.map((m) => {
    const points = new Int16Array(bytes(m.points).buffer), tri = bytes(m.triangles).buffer;
    return { name: "", color: m.colour, attributes: { position: { array: Array.from(points, (v) => v * s.unit) } }, index: { array: Array.from(m.wide ? new Uint32Array(tri) : new Uint16Array(tri)) } };
  });
  return { success: true, root: { name: "", meshes: meshes.map((_, i) => i), children: [] }, meshes } as unknown as OcctResult;
}

export const kindName = (k: string | undefined) => (k ? KIND_NAME[k as PartKind] ?? k : "Other");
/** The parts a search finds: every word somewhere in the name, the maker, what it is or its keywords. */
export function found(parts: PartLine[], search: string): PartLine[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return parts;
  return parts.filter((p) => { const text = [p.name, p.mpn, p.maker, p.about, kindName(p.kind), ...(p.keywords ?? [])].join(" ").toLowerCase(); return words.every((w) => text.includes(w)); });
}
/** Only a web address becomes a link. */
export const webLink = (d: unknown): string | undefined => {
  const u = typeof d === "string" ? d : d && typeof d === "object" && "url" in d ? d.url : undefined;
  return typeof u === "string" && /^https?:\/\//i.test(u) ? u : undefined;
};
