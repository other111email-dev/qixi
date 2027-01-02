/**
 * Whose account is being deleted (Q0400): `<config>/leaving.json` (0600), beside `access.json` and written under its lock (store.ts).
 *
 *  - An entry comes when a person asks for it, and says from when on (`until`). Until then they can take it back, and it is all there is of it:
 *    nothing else was thrown away.
 *  - A date alone deletes nobody: a clock can be wrong, and the file can come from a copy made before they took it back. So a running Qixi
 *    notes when it last saw the entry (`seen`). Where that is more than a day away from now, the entry waits one more day (`wait`), and the
 *    page says that day. scripts/server-setup.sh gives everybody all their days again in what it puts back.
 *  - From then on, or when a server admin removes them before, they are `gone`: off the list of people, and what they left is taken away, one
 *    knowledge base after the other (`done`). The entry stays until all of it is, so a server that was off or was cut off in the middle goes
 *    on where it was. As long as it stays, nobody else gets their name: what is kept under a name alone would be taken for the wrong person's.
 *
 * It goes by the person's id. A file that can't be read deletes nobody, keeps nobody out, and is never written over.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { writeSecret } from "./accounts.ts";

const Entry = z.object({
  id: z.string().min(1), name: z.string(),
  /** As on the list of people (store.ts), which doesn't have them any more when it is needed. */
  before: z.boolean().optional(), all: z.boolean().optional(),
  at: z.string(), until: z.string(),
  /** When a running Qixi last looked at it, to ten minutes; and until when it waits because that was too long ago. */
  seen: z.string().optional(), wait: z.string().optional(),
  gone: z.literal(true).optional(),
  /** The knowledge bases that have nothing of theirs any more. */
  done: z.array(z.string()),
});
const File = z.object({ schemaVersion: z.literal(1), leaving: z.array(Entry) });
export type Leaving = z.infer<typeof Entry>;

/** Chosen. Not less than a day: a computer that is off every night would then put it off every morning. */
const LATE_MS = 86_400_000, SEEN_MS = 600_000;
/** The day it happens, for the page too. */
export const dayOf = (l: Leaving): string => (l.wait && Date.parse(l.wait) > Date.parse(l.until) ? l.wait : l.until);
/** What to write down of a look at `now`; undefined: nothing. */
export function lookAt(l: Leaving, now: number): { seen: string; wait?: string } | undefined {
  const since = now - Date.parse(l.seen ?? ""), at = (ms: number) => new Date(ms).toISOString();
  if (!(Math.abs(since) <= LATE_MS)) return { seen: at(now), wait: at(now + LATE_MS) };
  return since < 0 || since >= SEEN_MS ? { seen: at(now) } : undefined;
}

export class LeavingFile {
  private readonly file: string;
  private stamp = "";
  private data: readonly Leaving[] = [];
  constructor(dir: string) {
    this.file = join(dir, "leaving.json");
  }
  /** As it is now, not to be changed. Throws when it can't be read. */
  read(): readonly Leaving[] {
    let stamp: string;
    try {
      const s = statSync(this.file, { bigint: true });
      stamp = `${s.ino} ${s.size} ${s.mtimeNs} ${s.ctimeNs}`;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      this.stamp = "";
      return (this.data = []);
    }
    if (stamp === this.stamp) return this.data;
    try {
      this.data = File.parse(JSON.parse(readFileSync(this.file, "utf8"))).leaving;
    } catch {
      this.stamp = "";
      throw new Error(`${this.file} can't be read, or a newer Qixi wrote it: no account is deleted until it is mended or removed (removed, whoever asked for it has to ask again)`);
    }
    this.stamp = stamp;
    return this.data;
  }
  /** Only in the middle of a write of the store's. */
  change<T>(change: (all: Leaving[]) => T): T {
    const all = structuredClone(this.read()) as Leaving[], out = change(all);
    writeSecret(this.file, { schemaVersion: 1, leaving: all });
    this.stamp = "";
    return out;
  }
}
