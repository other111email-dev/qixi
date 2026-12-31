/**
 * Who is at this computer, asked by the page's HTML before its code has loaded (batch 41 p2, F20): index.html starts
 * `fetch("/api/whoami")` in a small inline script, so the answer is there when the code connects and the first RPC
 * (`hello`) goes out one round trip sooner. The first connection takes that answer; later ones ask again.
 */
import { kbAddress } from "@zhinu/core/kb-address";

type Who = { name?: string } | undefined;

export function whoami(): Promise<Who> {
  const w = globalThis as { __qixiWho?: Promise<Who> };
  const early = w.__qixiWho;
  if (early) {
    delete w.__qixiWho;
    return early.catch(() => undefined);
  }
  return fetch(kbAddress("/api/whoami")).then((r) => (r.ok ? (r.json() as Promise<{ name?: string }>) : undefined)).catch(() => undefined);
}
