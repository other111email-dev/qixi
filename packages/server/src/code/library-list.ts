/** Arduino's list of libraries (library_index.json) as library-add.ts uses it (D0540). */
import type { ArduinoRelease } from "@zhinu/core";

export const ARDUINO = "https://downloads.arduino.cc";
export interface Entry extends ArduinoRelease { text?: string; website?: string; url: string; sha256: string; needs: string[]; headers: string[]; kind: number }


/** Control characters, those that hide text or turn its direction (U+202E and the like), and blanks that aren't spaces. */
const NOT_SEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]+/gu;
/** Someone's free text for a line of a card: one line, and no run of blanks that would wrap into a line of its own. */
export const plain = (x: string): string => x.replace(NOT_SEEN, " ").replace(/\s+/g, " ").trim();
const words = (x: unknown, max: number): string | undefined => (typeof x === "string" ? plain(plain(x).replace(/\s*<[^<>\s]*@[^<>\s]*>/g, "")).slice(0, max) || undefined : undefined);
const release = (v: string) => v.split("+", 1)[0]!.split("-", 1)[0]!;
const early = (v: string) => v.split("+", 1)[0]!.slice(release(v).length + 1);
/** By semver's order (semver.org, 11): by the numbers; a pre-release (`2.0.0-beta.1`) comes before its release. */
export function newer(a: string, b: string): boolean {
  const order = (x: string, y: string) => x.localeCompare(y, "en", { numeric: true }), of = order(release(a), release(b)), x = early(a), y = early(b);
  return of ? of > 0 : x && y ? order(x, y) > 0 : !x && !!y;
}
const NAME = /^[\w][\w .,'+()&-]{0,99}$/;

/** The list as Qixi uses it: the newest release of each library that an AVR board can take. */
export function readList(text: string): Map<string, Entry> {
  const all = (JSON.parse(text) as { libraries?: unknown }).libraries;
  if (!Array.isArray(all)) throw new Error("that isn't Arduino's list of libraries");
  const out = new Map<string, Entry>();
  for (const x of all as Record<string, unknown>[]) {
    const name = x?.["name"], version = x?.["version"], url = x?.["url"], bytes = x?.["size"], sum = x?.["checksum"];
    if (typeof name !== "string" || !NAME.test(name) || typeof version !== "string" || !/^[\w.+-]{1,40}$/.test(version)) continue;
    if (typeof url !== "string" || !url.startsWith(`${ARDUINO}/libraries/`) || !Number.isSafeInteger(bytes) || (bytes as number) <= 0) continue;
    const sha256 = typeof sum === "string" ? /^SHA-256:([0-9a-f]{64})$/i.exec(sum)?.[1]?.toLowerCase() : undefined;
    const list = (k: string) => (Array.isArray(x[k]) ? (x[k] as unknown[]) : []);
    const types = list("types"), forChips = list("architectures");
    if (!sha256 || types.includes("Retired") || (forChips.length && !forChips.includes("*") && !forChips.includes("avr"))) continue;
    const had = out.get(name);
    // A pre-release is offered only where there is no release at all.
    if (had && (early(version) && !early(had.version) || (!!early(version) === !!early(had.version) && !newer(version, had.version)))) continue;
    const author = words(x["author"], 120), license = words(x["license"], 60), about = words(x["sentence"], 240), site = words(x["website"], 300);
    out.set(name, {
      name, version, bytes: bytes as number, url, sha256, ...(author ? { author } : {}), ...(license ? { license } : {}), ...(about ? { text: about } : {}), ...(site && /^https?:\/\//.test(site) ? { website: site } : {}),
      needs: list("dependencies").map((d) => (d as { name?: unknown })?.name).filter((n): n is string => typeof n === "string" && NAME.test(n)), headers: list("providesIncludes").filter((h) => typeof h === "string"), kind: types.includes("Arduino") ? 2 : types.includes("Recommended") ? 1 : 0,
    });
  }
  if (!out.size) throw new Error("that isn't Arduino's list of libraries");
  return out;
}
