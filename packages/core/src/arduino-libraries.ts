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
  /** Downloads Arduino's list. */
  "arduino.getList": { params: Record<string, never>; result: { at: string; count: number } };
  /** Downloads one library and what it needs, checks each against the list, and puts them in the person's Arduino folder. Nothing that is there is written over. */
  "arduino.add": { params: { name: string; version: string }; result: { added: { name: string; version: string }[]; into: string } };
}

/** What a build's message says is missing (server code/build.ts writes it): the header, and the names of the libraries that would have it. */
export function missingLibrary(text: string): { header: string; needs: string[] } | undefined {
  const m = /^([\w./+-]{1,200}) isn't on this computer: /.exec(text);
  if (!m) return undefined;
  const needs = /\(it says it needs ([^()]{1,400})\)/.exec(text)?.[1]?.split(", ") ?? [];
  return { header: m[1]!, needs };
}
