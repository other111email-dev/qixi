/**
 * Who asks to join (Qixi Q0110): `<config>/asks.json` (0600), beside `access.json` and written under its lock (store.ts).
 * Here only when an owner turned asking on once.
 *
 *  - `waiting`: accounts at a service (Google, GitHub) that asked and have no answer. They reach nothing here.
 *  - `refused`: an owner said no. Kept, so that the account can't ask again and again; an invitation undoes it.
 *  - `joined`: who said yes to whom, for the record.
 *  - `ended`: accounts that somebody here signed in with until it was ended or they were removed: an owner sees that when
 *    one of them asks.
 *
 * An account is the service's own id, as in accounts.ts; `name` is only for people to read. Strangers fill this file, so
 * each list has an end. A file of its own: an older Qixi leaves it alone, and one that can't be read stops asking and
 * nothing else.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SIGN_IN_SERVICES } from "@zhinu/core";
import { z } from "zod";
import { writeSecret } from "./accounts.ts";

/** Choices, not measurements: how long a request waits for an answer. */
export const ASK_DAYS = 14;
/** Requests waiting at once. When the list is full, one that waited ASK_KEPT_MS makes room: a flood shuts nobody out for longer than that, and pushes nobody out sooner. */
export const MAX_ASKS = 50;
export const ASK_KEPT_MS = 86400_000;
/** Of answers and ended accounts: then the oldest goes. */
const MAX_KEPT = 500;

const Account = { service: z.enum(SIGN_IN_SERVICES), sub: z.string().min(1).max(255) };
const Asks = z.object({
  schemaVersion: z.literal(1),
  on: z.boolean(),
  waiting: z.array(z.object({ id: z.string(), ...Account, name: z.string(), at: z.string(), expires: z.string() })),
  refused: z.array(z.object({ id: z.string(), ...Account, name: z.string(), at: z.string(), by: z.string() })),
  joined: z.array(z.object({ id: z.string(), ...Account, name: z.string(), person: z.string(), level: z.string(), at: z.string(), by: z.string() })),
  ended: z.array(z.object({ ...Account, person: z.string(), at: z.string() })),
});
export type Asks = z.infer<typeof Asks>;

const NONE: Asks = { schemaVersion: 1, on: false, waiting: [], refused: [], joined: [], ended: [] };

export class AsksFile {
  private readonly file: string;
  private stamp = "";
  private data: Asks = NONE;
  constructor(dir: string) {
    this.file = join(dir, "asks.json");
  }

  /** As it is now, not to be changed. Undefined: asking was never turned on here. */
  read(): Asks | undefined {
    let stamp: string;
    try {
      const s = statSync(this.file, { bigint: true });
      stamp = `${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.stamp = "";
      return undefined;
    }
    if (stamp === this.stamp) return this.data;
    try {
      this.data = Asks.parse(JSON.parse(readFileSync(this.file, "utf8")));
    } catch {
      this.stamp = "";
      // Never the parser's words: they can quote what a stranger is called.
      throw new Error(`${this.file} can't be read: nobody can ask to join until it is mended or removed`);
    }
    this.stamp = stamp;
    return this.data;
  }

  /** Only in the middle of a write of the store's. */
  change<T>(change: (a: Asks) => T): T {
    const a = structuredClone(this.read() ?? NONE), out = change(a);
    for (const k of ["refused", "joined", "ended"] as const) a[k].splice(0, Math.max(0, a[k].length - MAX_KEPT));
    writeSecret(this.file, a);
    this.stamp = "";
    return out;
  }
}

/** Letters that look like another one: the common ones of Cyrillic and Greek, and the digits people swap for letters. */
const TWIN: Record<string, string> = {
  а: "a", в: "b", е: "e", ѕ: "s", і: "l", ј: "j", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ӏ: "l", ԁ: "d", ԝ: "w", г: "r",
  α: "a", β: "b", ε: "e", η: "n", ι: "l", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x", ı: "l", ß: "b",
  "0": "o", "1": "l", i: "l", "3": "e", "5": "s", "|": "l", "!": "l", "@": "a", $: "s",
};
const looks = (name: string) => [...name.normalize("NFKD").toLowerCase()].map((c) => TWIN[c] ?? c).join("").replace(/[^\p{L}\p{N}]/gu, "").replace(/rn/g, "m").replace(/vv/g, "w");
/** Whether two names could be taken for each other. Rough on purpose, and only ever a reason to choose another name. */
export const looksLike = (a: string, b: string): boolean => looks(a) === looks(b) && looks(a) !== "";
