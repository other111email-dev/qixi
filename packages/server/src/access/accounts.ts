/**
 * Accounts at a service (Google, GitHub) that people here sign in with (Q0106): `<config>/accounts.json` (0600), beside
 * `access.json` and written under its lock (store.ts).
 *
 * An account is the service's own id for it, never an e-mail address or a name; `name` is only for people to read. It
 * belongs to a person's id, not to their name: who is removed and invited again is another person (Q0082), so what a
 * removed person linked opens nothing even if this file still had it. `devices` are the browsers it signed in: they end
 * with it.
 *
 * A file of its own, so an older Qixi (`qixi-server back`) leaves it alone, and one that can't be read stops signing in with
 * an account and nothing else.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type SignInService, SIGN_IN_SERVICES } from "@zhinu/core";
import { z } from "zod";
import { tidyPictures } from "./pictures.ts";

/** What a service said about who is there. `name`: an address or a handle, to read. */
export interface ServiceAccount {
  service: SignInService;
  sub: string;
  name?: string;
  /** Where its picture is, said by the service just now (pictures.ts); never written down. */
  picture?: string;
}

const Accounts = z.object({
  schemaVersion: z.literal(1),
  accounts: z.array(z.object({ id: z.string(), service: z.enum(SIGN_IN_SERVICES), sub: z.string().min(1).max(255), name: z.string().optional(), person: z.string(), at: z.string(), devices: z.array(z.string()), /** The browser that added it (Q0117). */ via: z.string().optional(), /** That one could answer for the person when it went (Q0290). */ sure: z.literal(true).optional(), /** Added while that one was new, and then the person signed in there with another: nobody has said that this is theirs. */ unsure: z.literal(true).optional() })),
});
export type Accounts = z.infer<typeof Accounts>;
export type Account = Accounts["accounts"][number];

/** The whole file, or the old one: never half of it. Readable by its owner alone. */
export function writeSecret(file: string, data: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}

const at = (dir: string) => join(dir, "accounts.json");

export function readAccounts(dir: string): Accounts {
  let text: string;
  try {
    text = readFileSync(at(dir), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { schemaVersion: 1, accounts: [] };
    throw e;
  }
  try {
    return Accounts.parse(JSON.parse(text));
  } catch {
    throw new Error(`${at(dir)} can't be read: nobody signs in with an account until it is mended or removed (links work)`);
  }
}

/** An account's picture goes with it, however that went. */
export function writeAccounts(dir: string, a: Accounts): void {
  writeSecret(at(dir), a);
  tidyPictures(dir, new Set(a.accounts.map((x) => x.id)));
}
