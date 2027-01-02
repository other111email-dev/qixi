/**
 * When what was deleted in somebody's private knowledge base is erased for good (Q0590). The front only says when: it can't open those folders
 * (Q0144), so the knowledge base's own process erases (packages/server/src/trash-days.ts) and says when there is something to do again.
 *
 *  - Private is one that was made as somebody's own (Q0117): nobody else is in it, was in it or can come. Any other isn't asked, also when only
 *    one person is left in it: somebody who was there may have built on what is in its trash.
 *  - One that is paused or deleted isn't asked either: its person couldn't bring anything back.
 *  - Each is asked at least every 30 days, so nothing that is deleted meanwhile can be due before. That wakes a process about once a month.
 *  - A clock can be wrong. A running Qixi notes when it last looked; where that is more than a day away from now, nothing is erased for one more
 *    day, as with accounts (Q0400, access/leaving.ts).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TRASH_DAYS } from "@zhinu/core";
import { writeSecret } from "@zhinu/server/accounts";
import type { KbEntry, KbList } from "./kbs.ts";

export const isPrivate = (kb: KbEntry): boolean => !!kb.own && !!kb.by && !!kb.people?.every((p) => p.id === kb.by);

/** Beside the list of knowledge bases, under a name that every version leaves with the front's own files (own-settings.ts). */
export const TRASH_FILE = "knowledge-bases.json.trash-days";
const DAY_MS = 86_400_000, SEEN_MS = 600_000;
/** One that couldn't is asked again after an hour. Chosen. */
const LATER_MS = 3600_000;

interface Kept { schemaVersion: 1; /** The last look. */ seen: number; /** Nothing is erased before. */ wait: number; /** When to ask each one next. */ next: Record<string, number> }

export interface TrashDaysOptions {
  kbs: Pick<KbList, "list">;
  dir: string;
  erase(kb: KbEntry, now: Date): Promise<{ erased: number; next?: number }>;
  log(line: string): void;
  now?: () => number;
}

/** One look: at most one knowledge base is asked, so that a start of the server doesn't wake all of them at once. */
export function trashDays(o: TrashDaysOptions): () => Promise<void> {
  const file = join(o.dir, TRASH_FILE), said = new Map<string, string>();
  let kept: Kept | undefined;
  const read = (): Kept => {
    try {
      const k = JSON.parse(readFileSync(file, "utf8")) as Partial<Kept>;
      if (k.schemaVersion === 1 && Number.isFinite(k.seen) && Number.isFinite(k.wait) && k.next && typeof k.next === "object" && Object.values(k.next).every(Number.isFinite)) return k as Kept;
    } catch {
      /* none yet, or not to be read: as if nobody had looked before, so it waits a day */
    }
    return { schemaVersion: 1, seen: NaN, wait: 0, next: {} };
  };
  const write = (k: Kept) => (writeSecret(file, k), void (kept = k));
  const once = async () => {
    const now = (o.now ?? Date.now)(), was = (kept ??= read()), since = now - was.seen;
    const there = o.kbs.list().filter((kb) => isPrivate(kb) && !kb.paused);
    if (!(Math.abs(since) <= DAY_MS)) return write({ ...was, seen: now, wait: now + DAY_MS });
    if (since < 0 || since >= SEEN_MS) write({ ...was, seen: now });
    if (now < was.wait) return;
    // A date further away than any can be was written with a wrong clock.
    const when = (kb: KbEntry) => ((t) => (t === undefined || t > now + TRASH_DAYS * DAY_MS ? 0 : t))(was.next[kb.id]);
    const kb = there.filter((k) => when(k) <= now).sort((a, b) => when(a) - when(b))[0];
    if (!kb) return;
    let next = now + LATER_MS;
    try {
      const r = await o.erase(kb, new Date(now));
      // Never sooner than in an hour, whatever it says.
      next = Math.max(now + LATER_MS, Math.min(r.next ?? Infinity, now + TRASH_DAYS * DAY_MS));
      said.delete(kb.id);
      // How many, never what.
      if (r.erased) o.log(`Qixi: ${kb.id}: ${r.erased} deleted more than ${TRASH_DAYS} days ago erased`);
    } catch (e) {
      const why = (e as Error).message;
      if (said.get(kb.id) !== why) o.log(`Qixi: ${kb.id}: what was deleted long ago couldn't be erased: ${why}. It is tried again`);
      said.set(kb.id, why);
    }
    const ids = new Set(o.kbs.list().map((k) => k.id));
    write({ ...kept, next: { ...Object.fromEntries(Object.entries(kept.next).filter(([id]) => ids.has(id))), [kb.id]: next } });
  };
  return () => once().catch((e: Error) => o.log(`Qixi: erasing what was deleted long ago: ${e.message}`));
}
