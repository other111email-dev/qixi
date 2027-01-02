// Types for rules.mjs, the exact copy of the shared parts library's rules (Q0057).

/** One item of a library folder; paths relative to the folder with `/`. */
export interface LibraryEntry { path: string; type: "file" | "dir" | "link" | "other"; executable?: boolean; size: number; read(): Uint8Array }
export interface LibraryFinding { path: string; message: string }
export interface LibraryProblem extends LibraryFinding { rule: string }
export interface CheckedLibrary {
  library?: unknown;
  /** Empty: the rules found nothing wrong. They can't tell whether a number is right. */
  problems: LibraryProblem[];
  /** True but worth showing, such as recorded failing checks. */
  notes: LibraryFinding[];
  parts: { name: string; id?: string; models: unknown[] }[];
}
export const LIBRARY_FORMAT: number;
/** The one name a shared library has ("shared"). */
export const LIBRARY_NAME: string;
export const LIMITS: Readonly<Record<string, number>>;
/**
 * Checks files as data; runs nothing. Copied KiCad drawings are looked for only in the library's pull requests: Qixi
 * doesn't carry the list of fingerprints that needs. The caller lists links and executables itself (never follows a link).
 *
 * `released`: the parts are out already (Qixi reading the public library), so the format before this one is read too, and
 * a word a newer list has is a note instead of a refusal.
 */
export function checkLibrary(entries: LibraryEntry[], opts?: { released?: boolean }): CheckedLibrary;
/** Qixi's own lists (packages/core: quantities.ts, categories.ts), written in by scripts/shared-library-words.mjs. */
export const WORDS: Readonly<{ version: string; quantities: ReadonlySet<string>; conditions: ReadonlySet<string>; units: ReadonlySet<string>; values: Readonly<Record<string, readonly string[]>>; categories: ReadonlySet<string> }>;
/** A README's front matter and the text after it; throws for YAML beyond one-line values, lists and maps. */
export function frontMatter(text: string): { fm: Record<string, unknown>; body: string };
/** What is unsafe or not allowed in SPICE text, a check's bench or (`model`) a part's model; undefined: nothing found. */
export function spiceProblem(text: string, opts?: { model?: boolean }): string | undefined;
/** What a model's recorded results are for: its text, its entry and its checks. */
export function modelHash(doc: unknown, text: string): string;
