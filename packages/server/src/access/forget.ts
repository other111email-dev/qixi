/** What goes with a person who is removed: their last cells and their folders in Files, so the next one of that name doesn't start on them. */
import { ExplorerRootsStore } from "../explorer-roots.ts";
import { PrefsStore } from "../prefs.ts";
import { samePerson } from "./store.ts";

/** `where`: a running server's own stores (it keeps settings in memory); without it, the files as they are now. */
export function forgetPerson(person: string, where: { prefs: PrefsStore; explorerRoots: ExplorerRootsStore } = { prefs: new PrefsStore(), explorerRoots: new ExplorerRootsStore() }): void {
  where.prefs.forget((k) => samePerson(k, person));
  where.explorerRoots.forget((k) => samePerson(k, person));
}
