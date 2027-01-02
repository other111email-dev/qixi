/**
 * A published project that uses a part or a cell (Qixi Q0597), kind `used-in` in knowledge/notes.jsonl, one a line:
 *
 *   {"id":"u1","kind":"used-in","project":"A made-up synthesizer","url":"https://example.org/a/b","what":"A two-voice synthesizer",
 *    "role":"Buffers the pitch voltage","schematic":"https://example.org/a/b/blob/<commit>/x.kicad_sch","opened":"2027-01-01","prov":{…}}
 *
 * About the cell it is kept in, or about what `about` names. `role` is what the schematic or the project's own text says it does
 * there; not known: left out, never guessed from a net's name. `schematic` is fixed to a commit, so that the line still shows
 * what was read when the project changes; none: the page says that it wasn't seen in a schematic. Portable (D0019).
 */
export const USED_IN_KIND = "used-in";
export interface UsedIn {
  id: string;
  kind: typeof USED_IN_KIND;
  project: string;
  url: string;
  what: string;
  role?: string;
  schematic?: string;
  /** The day whoever wrote this opened it. */
  opened: string;
}
const WEB = /^https?:\/\/\S+$/i;
/** An address with a whole commit id in its path: what stands there never changes. */
export const isFixedLink = (url: string): boolean => WEB.test(url) && /\/(?:[0-9a-f]{40}|[0-9a-f]{64})(?:\/|$)/i.test(url.split(/[?#]/)[0]!);

/** Why it isn't such a record; undefined: it is one. */
export function usedInProblem(o: unknown): string | undefined {
  if (typeof o !== "object" || o === null || Array.isArray(o)) return "not a JSON object";
  const u = o as Record<string, unknown>, text = (k: string) => typeof u[k] === "string" && !!(u[k] as string).trim();
  if (u.kind !== USED_IN_KIND || !text("id")) return "a project that uses a part has kind used-in and an id";
  for (const [k, says] of [["project", "the project's name"], ["what", "what the project is"]] as const) if (!text(k)) return `${String(u.id)}: ${k} says ${says}`;
  if (!text("url") || !WEB.test(String(u.url))) return `${String(u.id)}: url is the project's public page (https)`;
  if (!/^\d{4}-\d\d-\d\d$/.test(String(u.opened))) return `${String(u.id)}: opened is the day it was read (2027-01-01)`;
  if (u.role !== undefined && !text("role")) return `${String(u.id)}: role says what it does there, from the schematic or the project's own text; leave it out when that isn't known`;
  if (u.schematic !== undefined && !(text("schematic") && isFixedLink(String(u.schematic)))) return `${String(u.id)}: schematic is a link to one commit (its whole id in the address), not to a branch; leave it out when it wasn't seen in a schematic`;
  return undefined;
}
