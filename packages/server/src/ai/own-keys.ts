/**
 * Takes away what removed people left in one settings folder while no Qixi runs over it (Q0119): their own keys at an AI service, and what
 * goes with them. The same as a running Qixi does (host.ts, `prune`), by the same code. Throws when a file can't be read: whose a key is,
 * is then not known, and it is still there.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AccessStore } from "../access/store.ts";
import { AiHost } from "./host.ts";

export function forgetOwnKeys(configDir: string, store: Pick<AccessStore, "wasRemoved">): void {
  const keys = join(configDir, "ai-own-keys.json");
  if (!existsSync(keys)) return;
  const host = new AiHost({
    configDir, people: () => [], removed: (person, id) => store.wasRemoved(person, id),
    window: () => undefined, computer: () => undefined as never, changed: () => undefined,
  });
  if (host.unreadable) throw new Error(`${join(configDir, "ai.json")} can't be read: mend it, or remove it together with ${keys}`);
  try {
    if (typeof (JSON.parse(readFileSync(keys, "utf8")) as { keys?: unknown }).keys !== "object") throw new Error();
  } catch {
    throw new Error(`${keys} can't be read: remove it, and people enter their keys again`);
  }
  host.prune(() => false);
}
