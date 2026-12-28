/**
 * Takes away what removed people left in one settings folder while no Qixi runs over it (Q0119): their own keys at an AI service, and what
 * goes with them. The same as a running Qixi does (host.ts, `prune`), by the same code.
 */
import type { AccessStore } from "../access/store.ts";
import { AiHost } from "./host.ts";

export function forgetOwnKeys(configDir: string, store: Pick<AccessStore, "wasRemoved">): void {
  new AiHost({
    configDir, people: () => [], removed: (person, id) => store.wasRemoved(person, id),
    window: () => undefined, computer: () => undefined as never, changed: () => undefined,
  }).prune(() => false);
}
