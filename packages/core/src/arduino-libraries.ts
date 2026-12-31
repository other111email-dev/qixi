/** Arduino libraries that aren't on this computer yet (D0540): looked up in Arduino's list, added to the person's own Arduino folder. */

export interface ArduinoRelease {
  name: string;
  version: string;
  author?: string;
  /** As the list says it. Most entries say none, and none is guessed. */
  license?: string;
  /** Of the download. */
  bytes: number;
}
const size = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
/**
 * What a person reads before they say yes, a line for each fact: all but the size is its author's free text, and on one
 * line an author called "Arduino, licence MIT, 12 KB" would pass for all three.
 */
export const arduinoFacts = (r: ArduinoRelease): string[] => [`Author: ${r.author ?? "not said"}`, `Licence: ${r.license ?? "not said in the list"}`, `Size: ${size(r.bytes)}`];

export interface ArduinoLibraryRow extends ArduinoRelease {
  text?: string;
  website?: string;
  /** What it needs and isn't here: downloaded with it. */
  needs: ArduinoRelease[];
  /** Named as needed, but not in the list. */
  unknown: string[];
  /** The version the person's Arduino folder has already; then it isn't added again. */
  have?: string;
}
export interface ArduinoFound {
  /** The list on this computer; absent: there is none yet, and `rows` is empty. */
  list?: { /** When it was fetched (ISO). */ at: string; count: number };
  rows: ArduinoLibraryRow[];
  /** The folder they go to. */
  into: string;
  /** Where the list and the libraries come from. */
  from: string;
}

export interface ArduinoMethods {
  /** Looks in the list on this computer; uses no network. `header`: libraries that may have it; `name`: by its exact name. */
  "arduino.find": { params: { query?: string; header?: string; name?: string }; result: ArduinoFound };
  /** Downloads Arduino's list. An agent's request waits for its person's answer (`why`, on the card), unless they chose "Go ahead". */
  "arduino.getList": { params: { why?: string }; result: { at: string; count: number } };
  /** Downloads one library and what it needs, checks each against the list, and puts them in the person's Arduino folder. Nothing that is there is written over. An agent's request waits as for the list, and must say `why`. */
  "arduino.add": { params: { name: string; version: string; why?: string }; result: { added: { name: string; version: string }[]; into: string } };
}

/** What a build's message says is missing (server code/build.ts writes it): the header, and the names of the libraries that would have it. */
export function missingLibrary(text: string): { header: string; needs: string[] } | undefined {
  const m = /^([\w./+-]{1,200}) isn't on this computer: /.exec(text);
  if (!m) return undefined;
  const needs = /\(it says it needs ([^()]{1,400})\)/.exec(text)?.[1]?.split(", ") ?? [];
  return { header: m[1]!, needs };
}
