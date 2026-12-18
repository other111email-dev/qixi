/** Small portable helpers: POSIX-style paths and a fast string hash. */

export function dirname(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Join and normalise ("a/b", "../c" → "a/c"). Returns null if it climbs above the root. */
export function joinPath(base: string, rel: string): string | null {
  const parts = rel.startsWith("/") ? [] : base.split("/").filter(Boolean);
  for (const seg of rel.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

/** All ancestor folders of a path, nearest first ("a/b/c.md" → ["a/b", "a", ""]). */
export function ancestors(path: string): string[] {
  const out: string[] = [];
  let d = dirname(path);
  for (;;) {
    out.push(d);
    if (!d) break;
    d = dirname(d);
  }
  return out;
}

/** cyrb53: fast 53-bit string hash, as hex. Not cryptographic; detects changes. */
export function hashText(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** Word-like tokens for mention matching: keeps - _ . : / + # inside tokens, trims trailing punctuation. */
export function tokenize(text: string, into: Set<string>): void {
  for (const raw of text.split(/[\s,;()[\]{}<>"'`|!?*=~^$\\]+/)) {
    const t = raw.replace(/^[.:/#+_-]+|[.:/#+_-]+$/g, "");
    if (t.length >= 2 && t.length <= 120) into.add(t);
  }
}

/** Relative path from a folder to a file ("a/b", "a/c/d.md" → "../c/d.md"). */
export function relativePath(fromDir: string, to: string): string {
  const a = fromDir.split("/").filter(Boolean), b = to.split("/").filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/") || ".";
}

/** A record lookup that ignores inherited properties ("constructor", "__proto__" are ordinary words in prose). */
export function own<T>(rec: Record<string, T>, key: string | undefined): T | undefined {
  return key !== undefined && Object.hasOwn(rec, key) ? rec[key] : undefined;
}

/** An empty record with no prototype, safe for arbitrary keys. */
export function dict<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * Whether a string is a machine path: one under a filesystem root (`/usr/…`, `/home/…`, `/Users/…`, `/opt/…`, …),
 * a drive (`C:\\…`), `~/…` or `file://`. A KiCad sheet path (`/0e84a403-…/…`) or a net name (`/SIG_OUT`) is not one.
 * Shared files must not hold one (Qixi Q0005).
 */
export const isAbsolutePath = (s: string) =>
  /^\/(usr|home|Users|opt|tmp|var|etc|mnt|media|Volumes|srv|root|snap|nix|private|Applications|Library|run)\//.test(s) || /^[A-Za-z]:[\\/]/.test(s) || /^~\//.test(s) || /^file:\/\//.test(s);

export function absolutePathsIn(v: unknown, at = ""): { at: string; path: string }[] {
  if (typeof v === "string") return isAbsolutePath(v) && v.length < 1024 ? [{ at, path: v }] : [];
  if (Array.isArray(v)) return v.flatMap((x, i) => absolutePathsIn(x, `${at}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => absolutePathsIn(x, at ? `${at}.${k}` : k));
  return [];
}

