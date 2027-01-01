/**
 * Who belongs where (Q0112, Q0117): the one place that is asked, by the front process, for every request and for every
 * open page again. It answers with everybody who is in a knowledge base and what they may do there. Who isn't in the
 * answer is refused, and when it throws, nobody is let in.
 *
 *  - Shared: everybody on the server's list but its guests, with the level they have there. Its owners keep it.
 *  - Any other: whom its own list names (kbs.ts), as long as they are on the server's list. The server's owners aren't in
 *    it unless they are named.
 *  - When the server admin said so (Q0142), everybody on the server looks at Shared too: `looks`, as no member of it.
 *  - One that is paused (Q0141): the same people, and all of them only look, its owner and the server admin too.
 */
import type { AccessStore } from "@zhinu/server/access";
import type { KbMember } from "@zhinu/server/behind-front";
import { type KbEntry, type KbList, type KbPersonHere, SHARED } from "./kbs.ts";

export type WhoBelongs = (kb: KbEntry) => readonly KbMember[];
/** Who keeps one whose keeper was removed from the server: of those who opened it once, the one who is in it longest, somebody who edits before somebody who only looks. */
export function heirOf(here: readonly KbPersonHere[]): string | undefined {
  const been = here.filter((m) => m.been);
  return (been.find((m) => m.level === "editor") ?? been[0])?.id;
}

/** The store reads its file again only when that changed. What was handed in may be old: only its id counts. */
export const whoBelongs = (store: AccessStore, kbs: KbList): WhoBelongs => (old) => {
  const kb = kbs.get(old.id);
  if (!kb) return [];
  const all = store.people();
  if (kb.id === SHARED) return all.flatMap((p): KbMember[] => (!p.guest ? [{ id: p.id, level: p.level, ...(p.level === "owner" ? { keeps: true } : {}) }] : kbs.settings.everybodyLooks ? [{ id: p.id, level: "viewer", looks: true }] : []));
  const here = (kb.people ?? []).flatMap((m) => {
    const p = all.find((x) => x.id === m.id);
    return p ? [{ m }] : [];
  });
  // Its keeper was removed from the server: `heirOf`. Not one who was only invited, and may not know of it. A private one has nobody then.
  // Written down at once, so that it stays so when others come.
  const heir = kb.own || here.some(({ m }) => m.keeps) ? undefined : heirOf(here.map(({ m }) => m));
  if (heir !== undefined) {
    try {
      kbs.inherited(kb.id, heir);
    } catch (e) {
      console.error(`Qixi: ${kb.id}: who keeps it now couldn't be written: ${(e as Error).message}`);
    }
  }
  return here.map(({ m }): KbMember => {
    const keeps = !!m.keeps || m.id === heir;
    // The server admin is one in Shared only. Anywhere else others may have written what a terminal or Python would then run, and anybody
    // can make them an owner of theirs without asking: there they have an owner's rights at most, like everybody.
    return { id: m.id, level: kb.paused ? "viewer" : keeps ? "editor" : m.level, ...(keeps ? { keeps } : {}), ...(kb.paused ? { paused: true as const } : {}) };
  });
};
