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
 *  - `anyone`: for a throwaway server, whoever has an account comes in without a yes, until a time or a number is reached.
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
/**
 * Requests waiting at once. When the list is full, one that waited ASK_KEPT_MS makes room, so nobody is pushed out within
 * their first day. It doesn't keep a place for anybody: many accounts that try all the time take each one that comes free,
 * and a new person may not get on the list while that goes on. Links work, and an owner can empty the list.
 */
export const MAX_ASKS = 50;
export const ASK_KEPT_MS = 86400_000;
/** "Let anyone in" (Q0110, point 11) ends by itself after this, and lets in no more than a list of people can hold beside the owners. */
export const ANYONE_HOURS = 24;
export const ANYONE_MOST = 100;
/** Of answers and ended accounts: then the oldest goes. */
const MAX_KEPT = 500;

const Account = { service: z.enum(SIGN_IN_SERVICES), sub: z.string().min(1).max(255) };
const Asks = z.object({
  schemaVersion: z.literal(1),
  on: z.boolean(),
  anyone: z.object({ level: z.enum(["viewer", "editor"]), most: z.number().int(), came: z.number().int(), at: z.string(), until: z.string(), by: z.string() }).optional(),
  waiting: z.array(z.object({ id: z.string(), ...Account, name: z.string(), at: z.string(), expires: z.string() })),
  refused: z.array(z.object({ id: z.string(), ...Account, name: z.string(), at: z.string(), by: z.string() })),
  joined: z.array(z.object({ id: z.string(), ...Account, name: z.string(), person: z.string(), level: z.string(), at: z.string(), by: z.string() })),
  /** `id`: that person's. `own`: it proved who they are when it ended (Q0290); without it, it may be a stranger's. */
  ended: z.array(z.object({ ...Account, person: z.string(), at: z.string(), id: z.string().optional(), own: z.literal(true).optional() })),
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

/** Letters that look like another one: common ones of Greek, Cyrillic and Armenian, small capitals, and the digits people swap for letters. */
const TWIN: Record<string, string> = {
  а: "a", в: "b", е: "e", ѕ: "s", і: "l", ј: "j", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ӏ: "l", ԁ: "d", ԝ: "w", г: "r", һ: "h", ԛ: "q", п: "n",
  α: "a", β: "b", ε: "e", η: "n", ι: "l", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x", ϲ: "c", ϳ: "j", ı: "l", ß: "b",
  ո: "n", ս: "u", օ: "o", հ: "h", ց: "g", զ: "q", յ: "j", ք: "p", ւ: "l",
  ɡ: "g", ɑ: "a", ɩ: "l", ɪ: "l", ʀ: "r", ʏ: "y", ʙ: "b", ʜ: "h", ʟ: "l", ɴ: "n", ɢ: "g", ᴀ: "a", ᴄ: "c", ᴅ: "d", ᴇ: "e", ᴊ: "j", ᴋ: "k", ᴍ: "m", ᴏ: "o", ᴘ: "p", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ᴢ: "z",
  "0": "o", "1": "l", i: "l", "3": "e", "5": "s", "8": "b", "|": "l", "!": "l", "@": "a", $: "s",
};
/** Greek capitals look like other letters than their small ones do: looked at before a name is made small. */
const CAPITAL: Record<string, string> = { Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "l", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x" };
const twin = (c: string) => {
  const small = CAPITAL[c] ?? c.toLowerCase();
  return TWIN[small] ?? small;
};
const looks = (name: string) => [...name.normalize("NFKD").replace(/\p{Default_Ignorable_Code_Point}/gu, "")].map(twin).join("").replace(/[^\p{L}\p{N}]/gu, "").replace(/rn/g, "m").replace(/vv/g, "w");
/** Whether two names could be taken for each other. Rough on purpose, and only ever a reason to choose another name. */
export const looksLike = (a: string, b: string): boolean => looks(a) === looks(b) && looks(a) !== "";
/** Names nobody gets without an owner having looked at them. */
const NOT_A_GUEST = ["qixi", "zhinu", "niulang", "owner", "admin", "administrator", "root", "system", "support", "claude", "codex", "agent"].map(looks);
/** Stricter, where no owner looks at the name: other letters than a to z (no list of twins is complete), one name in the other, or a name of the house. */
export const couldPassFor = (name: string, people: readonly string[]): boolean => {
  const a = looks(name);
  return !a || /[^\x20-\x7e]/.test(name) || NOT_A_GUEST.some((x) => a.includes(x)) || people.some((p) => {
    const b = looks(p);
    return a === b || (Math.min(a.length, b.length) > 1 && (a.includes(b) || b.includes(a)));
  });
};
