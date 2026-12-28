/** What goes with a person who is removed: their last cells and their folders in Files, so the next one of that name doesn't start on them. */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { ExplorerRootsStore } from "../explorer-roots.ts";
import { PrefsStore } from "../prefs.ts";
import { samePerson } from "./store.ts";

/** `where`: a running server's own stores (it keeps settings in memory); without it, the files as they are now. */
export function forgetPerson(person: string, where: { prefs: PrefsStore; explorerRoots: ExplorerRootsStore } = { prefs: new PrefsStore(), explorerRoots: new ExplorerRootsStore() }): void {
  where.prefs.forget((k) => samePerson(k, person));
  where.explorerRoots.forget((k) => samePerson(k, person));
}

/** Whom a knowledge base's settings folder has dropped already (Q0119). None, or damaged: undefined. */
export function forgottenIn(file: string): Set<string> | undefined {
  try {
    const { ids } = JSON.parse(readFileSync(file, "utf8")) as { ids?: unknown };
    return Array.isArray(ids) ? new Set(ids.map(String)) : undefined;
  } catch {
    return undefined;
  }
}
export function keepForgotten(file: string, ids: ReadonlySet<string>): void {
  writeFileSync(`${file}.tmp`, JSON.stringify({ schemaVersion: 1, ids: [...ids] }), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}
