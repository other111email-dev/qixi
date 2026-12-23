/**
 * "Is there a newer Qixi?" (batch 43 a3): asks GitHub for the list of Qixi's releases and says what it found, in plain
 * words. Runs only on a person's click (Settings → About, and Setup's Install page): nothing asks by itself, and
 * nothing is downloaded or installed; the page only offers the release page to open. The request carries nothing about
 * the person or their designs.
 *
 * The list, not `/releases/latest`: that one leaves out pre-releases, and Qixi's betas are pre-releases
 * (GitHub REST API, "Get the latest release": "the most recent non-prerelease, non-draft release").
 *
 * This file is also `apps/setup/src/core/newer-release.ts`, byte for byte: Setup is packed with its own files only, and
 * Node doesn't strip types inside node_modules, so it can't import this package. apps/setup's newer-release.test.ts
 * fails when the two differ. So: no imports here.
 */

/** The parts of the standard fetch used here (portable: the core has no DOM types, D0019). */
export type FetchLike = (url: string, init: { headers: Record<string, string>; signal?: never }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<unknown> } } | null;
}>;
// In every host (browsers, Node, Electron); the portable core loads no types for it.
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

/**
 * The most of an answer that is read, in bytes; a longer one is refused, so an address that never stops sending can't
 * fill the memory. 100 releases (one page) with GitHub's longest notes, 125,000 characters each, are 12.5 million
 * characters; 16 MiB holds that. (GitHub's limit is from memory, not read again.)
 */
export const ANSWER_MAX = 16 * 1024 * 1024;
/** The longest tag taken for a version: a tag is a file name in git, and those hold 255 bytes. */
const TAG_MAX = 255;

export interface NewerRelease {
  /**
   * newer: there is one. current: this is the newest. ahead: this is newer than any release. unversioned: this copy
   * has no version (it runs from source). none: no release found. offline, limit, error: GitHub didn't say.
   */
  state: "newer" | "current" | "ahead" | "unversioned" | "none" | "offline" | "limit" | "error";
  /** What to show, one or two plain sentences. */
  message: string;
  /** The version compared with; null when running from source. */
  current: string | null;
  /** The newest release's version, when GitHub said. */
  newest?: string;
  /** The page to open, on github.com: the newest release's, else the list of releases; "" when this copy names no GitHub repository. */
  page: string;
}

interface Version { nums: [number, number, number]; pre: string[] }

/** A semantic version (`0.2.0-beta.1`, with or without the tag's `v`); undefined for any other text. */
export function parseVersion(text: string): Version | undefined {
  const m = /^v?(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text);
  return m ? { nums: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split(".") : [] } : undefined;
}

/** Semantic Versioning 2.0.0 §11: below 0 when a comes before b. */
export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a.nums[i] !== b.nums[i]) return a.nums[i]! - b.nums[i]!;
  // A pre-release comes before its release.
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]!, y = b.pre[i]!;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (!nx) return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

/** The newest release in GitHub's answer. Someone on a finished version isn't offered a beta. */
function newestOf(list: unknown[], current: Version | undefined): { version: string; tag: string; date?: string } | undefined {
  let best: { v: Version; tag: string; date?: string } | undefined;
  for (const x of list) {
    const r = x as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; published_at?: unknown } | null;
    if (!r || typeof r.tag_name !== "string" || r.tag_name.length > TAG_MAX || r.draft === true) continue;
    const v = parseVersion(r.tag_name);
    if (!v) continue;
    if (current && !current.pre.length && (r.prerelease === true || v.pre.length)) continue;
    const date = typeof r.published_at === "string" ? /^\d{4}-\d{2}-\d{2}/.exec(r.published_at)?.[0] : undefined;
    if (!best || compareVersions(v, best.v) > 0) best = { v, tag: r.tag_name, ...(date ? { date } : {}) };
  }
  return best && { version: best.tag.replace(/^v/, ""), tag: best.tag, ...(best.date ? { date: best.date } : {}) };
}

export interface AskOptions {
  /** This copy's version; null when it has none (running from source). */
  current: string | null;
  /** The repository's page, `https://github.com/<owner>/<name>`. */
  repo: string;
  fetch: FetchLike;
  /** Ends the wait (an AbortSignal). */
  signal?: unknown;
  /** GitHub's API; tests point it at a local stand-in. */
  api?: string;
  now?: () => number;
}

/** The answer's JSON; undefined when it is longer than ANSWER_MAX, isn't JSON or breaks off. */
async function readAnswer(body: Awaited<ReturnType<FetchLike>>["body"]): Promise<unknown> {
  const reader = body?.getReader();
  if (!reader) return undefined;
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      if (!r.value) continue;
      size += r.value.length;
      if (size > ANSWER_MAX) {
        void reader.cancel().catch(() => undefined);
        return undefined;
      }
      parts.push(r.value);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    return JSON.parse(new TextDecoder().decode(all));
  } catch {
    return undefined;
  }
}

/** Ask once. Never throws: a failure is an answer too. */
export async function askNewerRelease(o: AskOptions): Promise<NewerRelease> {
  const own = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)$/.exec(o.repo);
  const releases = own ? `${o.repo}/releases` : ""; // never a link to another site
  const answer = (state: NewerRelease["state"], message: string, more: Partial<NewerRelease> = {}): NewerRelease => ({ state, message, current: o.current, page: releases, ...more });
  if (!own) return answer("error", "This copy doesn't say where Qixi's releases are.");
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await o.fetch(`${o.api ?? "https://api.github.com"}/repos/${own[1]}/${own[2]}/releases?per_page=100`, {
      // GitHub refuses a request without a User-Agent; this one names the program and nothing else. The language
      // is named too, or Electron's fetch would send the person's own.
      headers: { "accept-language": "en", accept: "application/vnd.github+json", "user-agent": "Qixi", "x-github-api-version": "2022-11-28" },
      ...(o.signal ? { signal: o.signal as never } : {}),
    });
  } catch {
    return answer("offline", "Couldn't reach GitHub. Check the internet connection and try again. Qixi itself works without one.");
  }
  // GitHub's limit for requests without an account is per internet address and hour; it answers 403 or 429
  // (REST API, "Rate limits": x-ratelimit-remaining is 0, x-ratelimit-reset is when it ends, in epoch seconds).
  if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || res.headers.get("retry-after")))) {
    const after = Number(res.headers.get("retry-after") ?? NaN);
    const reset = Number(res.headers.get("x-ratelimit-reset") ?? NaN);
    const secs = after > 0 ? after : reset > 0 ? reset - (o.now ?? Date.now)() / 1000 : NaN;
    const mins = Math.ceil(secs / 60);
    // The limit is by the hour; an answer that says longer isn't believed.
    const when = mins > 0 && mins <= 60 ? ` Try again in ${mins === 1 ? "a minute" : `${mins} minutes`}, or open the release page.` : " Try again later, or open the release page.";
    return answer("limit", `GitHub has answered as many questions from this network as it allows for now.${when}`);
  }
  if (res.status !== 200) return answer("error", `GitHub didn't give the list of releases (it answered ${res.status}). Try again later, or open the release page.`);
  const list = await readAnswer(res.body);
  if (!Array.isArray(list)) return answer("error", "GitHub's answer couldn't be read. Try again later, or open the release page.");
  const cur = o.current === null ? undefined : parseVersion(o.current);
  const best = newestOf(list, cur);
  if (!best) return answer("none", "GitHub lists no Qixi release to compare with.");
  const found = { newest: best.version, page: `${releases}/tag/${encodeURIComponent(best.tag)}` };
  const dated = best.date ? `${best.version} (${best.date})` : best.version;
  if (!cur) return answer("unversioned", `The newest release is Qixi ${dated}. This copy runs from source and has no version, so Qixi can't say which is newer.`, found);
  const d = compareVersions(parseVersion(best.version)!, cur);
  if (d > 0) return answer("newer", `There is a newer Qixi: ${dated}. This one is ${o.current}. To upgrade, download the new Setup from the release page and run it.`, found);
  if (d < 0) return answer("ahead", `This Qixi, ${o.current}, is newer than the newest release, ${dated}.`, found);
  return answer("current", `This is the newest Qixi, ${dated}.`, found);
}
