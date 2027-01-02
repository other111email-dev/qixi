/**
 * When somebody's account is deleted (Q0400): what goes, and doing it. The store (access/leaving.ts) has who asked and when their day is; this is
 * called with every look of the front, so a day that came while the server was off is seen at the next start.
 *
 * In this order, and each step may be done twice, so after a stop anywhere the next look goes on:
 *  1. Off the list of people: from here on there is no way back.
 *  2. Knowledge bases that nobody else is left in, each looked at again when it is its turn, since the one before may have taken minutes. It is marked as
 *     deleted by them in that same step, so from then on nobody gets in or brings it back, also after a stop. Then its folders go, and last its
 *     place on the list, which is what says that it is still to do.
 *  3. In every other one, deleted ones too, its own process takes away what is theirs alone (leave-for-good.ts). Any may have something: somebody
 *     may have been in it once.
 *  4. Their id in the lists of who is in one, and their entry.
 */
import { readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { type AccessStore, samePerson } from "@zhinu/server/access";
import type { LeftForGood } from "@zhinu/server/leave-for-good";
import { KB_ID_ENV } from "@zhinu/server/several";
import type { WhoBelongs } from "./belongs.ts";
import { type KbEntry, type KbList, SHARED } from "./kbs.ts";

type Here = readonly Pick<ReturnType<AccessStore["people"]>[number], "id" | "guest">[];
const all = (kbs: KbList) => [...kbs.list(), ...kbs.deleted()].filter((k) => k.id !== SHARED);

/** Whether somebody else who came to this server is in it, or was when it was deleted. */
export const othersIn = (kb: KbEntry, people: Here, id: string): boolean => !!kb.people?.some((m) => m.id !== id && people.some((p) => p.id === m.id && (!p.guest || p.guest.came)));
/**
 * What goes for good with a person: their private one, those they deleted, which only they could bring back, and those that nobody else is left in. Whoever was
 * invited and never came isn't counted. `people`: everybody on the server, the person or not.
 */
export function goesWith(kbs: KbList, people: Here, id: string): KbEntry[] {
  return all(kbs).filter((k) => (k.own && k.by === id) || k.deleted?.by === id
    || (!!k.people?.some((m) => m.id === id) && !othersIn(k, people, id)));
}

export interface LeavingOptions {
  kbs: KbList;
  store: AccessStore;
  who: WhoBelongs;
  /** Its process takes away what it has of them. */
  forget(kb: KbEntry, who: LeftForGood): Promise<void>;
  /** Its process ends and its folders go. */
  empty(kb: KbEntry): Promise<void>;
  log(line: string): void;
}
/** One that can't be opened isn't started again and again for this: after three times each pause is twice as long, up to an hour. Chosen. */
const pause = (failed: number) => (failed < 3 ? 0 : Math.min(60_000 * 2 ** (failed - 3), 3600_000));

/** Does all that is due now. Never at the same time as another one: the caller sees to that. */
export function leavings(o: LeavingOptions): () => Promise<void> {
  const failed = new Map<string, { n: number; at: number; why: string }>(), held = new Set<string>();
  /** Whether it is done; what couldn't be is said once, and tried again. */
  const did = async (key: string, what: string, act: () => Promise<void>): Promise<boolean> => {
    const was = failed.get(key);
    if (was && Date.now() - was.at < pause(was.n)) return false;
    try {
      await act();
      failed.delete(key);
      return true;
    } catch (e) {
      const why = (e as Error).message;
      if (was?.why !== why) o.log(`Qixi: an account is being deleted, and ${what}: ${why}. It is tried again`);
      failed.set(key, { n: (was?.n ?? 0) + 1, at: Date.now(), why });
      return false;
    }
  };
  const one = async (id: string): Promise<void> => {
    const { kbs, store } = o, is = store.startLeaving(id);
    if (is === "held" && !held.has(id)) held.add(id), o.log("Qixi: the only server admin who can sign in asked for their account to be deleted. It waits until there is another one");
    if (is !== "gone") return;
    const l = store.leaving().find((x) => x.id === id);
    if (!l) return;
    let whole = true;
    const tried = new Set<string>(), next = () => goesWith(kbs, store.people(), id).find((k) => !tried.has(k.id));
    for (let kb = next(); kb; kb = next()) {
      const it = kb;
      tried.add(it.id);
      whole = (await did(`${id} ${it.id}`, `${it.id} is still on the disk`, async () => {
        // No await before both are done: somebody whose link is used up to here is in it, and it stays; after that the link is no good any more.
        kbs.change(it.id, (k) => void (k.deleted = { at: k.deleted?.at ?? new Date().toISOString(), by: id }));
        // Whom they invited to it, who never came: a place on the list that would lead nowhere.
        for (const p of store.people()) if (p.guest && !p.guest.came && it.people?.some((m) => m.id === p.id) && !all(kbs).some((k) => k.id !== it.id && k.deleted?.by !== id && k.people?.some((m) => m.id === p.id))) store.removePerson(p.name);
        await o.empty(it);
        kbs.forget(it.id);
      })) && whole;
    }
    // Nobody gets their name before the entry is gone, but a version from before Q0400 ran meanwhile may have given it away. Then what is kept under the name
    // alone may be the new person's, and stays; the id for a name finds nothing of anybody's.
    const taken = store.people().some((p) => p.id !== id && samePerson(p.name, l.name));
    const who: LeftForGood = taken ? { id: l.id, name: l.id } : { id: l.id, name: l.name, ...(l.before ? { before: true } : {}), ...(l.all ? { all: true } : {}) };
    const going = new Set(goesWith(kbs, store.people(), id).map((k) => k.id));
    for (const kb of [...kbs.list(), ...kbs.deleted()]) {
      if (l.done.includes(kb.id) || going.has(kb.id)) continue;
      whole = (await did(`${id} ${kb.id}`, `what ${kb.id} has of them is still there`, async () => {
        await o.forget(kb, who);
        store.leftKb(id, kb.id);
      })) && whole;
    }
    // Somebody may have left another one meanwhile: it is looked at again.
    if (!whole || goesWith(kbs, store.people(), id).length) return;
    for (const kb of all(kbs)) if (kb.people?.some((m) => m.id === id)) {
      o.who(kb); // who owns it now is written down, while it still says that somebody did
      kbs.change(kb.id, (k) => void (k.people = k.people.filter((m) => m.id !== id)));
    }
    store.leftForGood(id);
    o.log("Qixi: an account was deleted, with what was its person's alone");
  };
  return async () => {
    for (const { id } of [...o.store.leaving()]) {
      try {
        await one(id);
      } catch (e) {
        o.log(`Qixi: deleting an account: ${(e as Error).message}`);
      }
    }
  };
}

/** What is in the folders of a process's own knowledge base, which it alone may open where each is a Linux user of its own (Q0144). The folders themselves are root's to take away. */
export function emptyOwn(env: NodeJS.ProcessEnv): void {
  const id = env[KB_ID_ENV];
  if (!id || id === SHARED) throw new Error("Only one that isn't Global is ever emptied");
  for (const dir of new Set(["ZHINU_KB", "ZHINU_CONFIG_DIR", "HOME", "ZHINU_CACHE_DIR"].map((k) => env[k]))) {
    // Each has its id for a name (qixi-kb@.service). Anything else is somebody's else.
    if (!dir || basename(dir) !== id) throw new Error(`${dir} isn't a folder of ${id} alone`);
    for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true });
  }
}
