/** What to know before signing browsers out (Qixi Q0290, Q0300): the menu of the round button and Your account say it in the same words. */
import { type AccessAccount, type AccessMe, type OwnDevice, SERVICE_NAME } from "@zhinu/core";
import { plainError } from "../plain-error.ts";

/** The accounts that sign this person in now: not one of a service that the server has turned off. */
export const waysIn = (me: AccessMe | undefined): AccessAccount[] => (me?.accounts ?? []).filter((a) => me!.services?.includes(a.service));
/** "a new link from the server admin", for one of them in their words. */
export const newLink = (me: AccessMe | undefined): string => `a new link${(me?.level ?? "owner") === "owner" ? ", made on the server or by another admin" : " from the server admin"}`;
/** Why signing out here needs a thought: nothing else lets them back in. */
export const comeBack = (me: AccessMe | undefined): string | undefined => (waysIn(me).length ? undefined : `To come back you need ${newLink(me)}`);

/** The linked accounts that end when these browsers are signed out. */
export function endsToo(devices: readonly OwnDevice[]): string | undefined {
  const names = [...new Set(devices.flatMap((d) => d.ends ?? []))].map((s) => SERVICE_NAME[s]);
  return names.length ? `${names.join(" and ")} was linked in a browser that nobody has said is yours, so signing it out ends ${names.join(" and ")} too: you can't sign in with ${names.length > 1 ? "them" : "it"} then. To keep ${names.length > 1 ? "them" : "it"}, first say that the browser is yours.` : undefined;
}

/**
 * One after the other: one that can't be signed out doesn't keep the rest in; why not, or "". One can end another, so after each the list is
 * asked for again, and one that is gone by then isn't asked about.
 */
export async function signOutOthers(ids: readonly string[], out: (id: string) => Promise<unknown>, left: () => Promise<readonly OwnDevice[]>): Promise<string> {
  let why = "", still = new Set(ids);
  for (const id of ids) {
    if (!still.has(id)) continue;
    const no = await out(id).then(() => undefined, (e: Error) => e);
    still = await left().then((l) => new Set(l.map((d) => d.id)), () => still);
    if (no && still.has(id)) why = plainError(no);
  }
  return why;
}
