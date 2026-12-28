/**
 * The knowledge bases somebody is in, in a page (Qixi Q0117): asked of the server's front, never of the knowledge base the page
 * is in. Only on a server with several: elsewhere the page's address names none, and nothing here asks or shows anything.
 */
import { useEffect, useSyncExternalStore } from "react";
import { type KbMine, type KbsAnswer, type KbsAsk, type KbsError, type KbsMine, kbOfPath, kbPrefix } from "@zhinu/core";

let mine: KbsMine | undefined, asked = false;
const fns = new Set<() => void>();
const set = (m: KbsMine) => {
  mine = { person: m.person, kbs: m.kbs, deleted: m.deleted, ...(m.newDevices ? { newDevices: m.newDevices } : {}), ...(m.newHere ? { newHere: m.newHere } : {}) };
  for (const f of fns) f();
};

/** Asks, or does what `a` says; throws why not, in words for the person. */
export async function askKbs(a?: KbsAsk): Promise<KbsAnswer> {
  const r = await fetch("/api/kbs", a ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) } : {}).catch(() => {
    throw new Error("Qixi didn't answer. Try again");
  });
  const got = (await r.json().catch(() => ({ error: "Qixi didn't answer. Try again" }))) as KbsAnswer | KbsError;
  if ("error" in got) throw new Error(got.error);
  if (!r.ok) throw new Error("Qixi didn't answer. Try again");
  set(got);
  return got;
}
const look = () => void askKbs().catch(() => undefined); // not told: the row stays as it was, or away

/** @internal */
export const watchKbs = (f: () => void) => {
  fns.add(f);
  if (kbPrefix() && !asked) {
    asked = true;
    look();
    // Somebody was let in or out meanwhile: seen when they come back to the page.
    window.addEventListener("focus", look);
  }
  return () => void fns.delete(f);
};
export const useKbs = (): KbsMine | undefined => useSyncExternalStore(watchKbs, () => mine, () => undefined);

/** The one the page is in. */
export const kbIdHere = (): string | undefined => kbOfPath(location.pathname)?.id;
/** The one the page is in, for somebody who is in more than one: only then its name is shown. */
export function useKbHere(): KbMine | undefined {
  const m = useKbs();
  return m && m.kbs.length > 1 ? m.kbs.find((k) => k.id === kbIdHere()) : undefined;
}

/** The same app over another one. */
export const kbPage = (id: string, pathname = location.pathname): string => `/k/${id}/${/^\/niulang(\/|$)/.test(kbOfPath(pathname)?.rest ?? "") ? "niulang/" : ""}`;

const people = (n: number) => (n === 1 ? "only you" : `${n} people`);
const names = (k: KbMine) => (k.kind === "together" && k.others && k.others.length <= 2 && k.others.length > 0 ? `${k.others.length === 1 ? "you" : `you, ${k.others[0]}`} and ${k.others.at(-1)}` : undefined);
/** Beside its name: who is in it. */
export const whoIsIn = (k: KbMine): string => names(k) ?? people(k.count);
/** Under its name in the menu: also whose it is, and that one may only look. */
export function aboutKb(k: KbMine): string {
  const owns = k.kind === "own" ? "" : k.keeps ? (k.count > 1 ? ", you own it" : "") : k.keeper ? (k.others?.length === 1 ? ", who owns it" : `, ${k.keeper} owns it`) : "";
  return `${whoIsIn(k)}${owns}${k.level === "viewer" ? ", you may look" : ""}`;
}

/** What a window about them shows. */
export type KbWindowAsk = { about: string } | { make: true } | { carry: { project: string; move: boolean } };
const EVENT = "qixi-kb-window";
export const openKbWindow = (detail: KbWindowAsk) => window.dispatchEvent(new CustomEvent(EVENT, { detail }));
export function useKbWindow(fn: (a: KbWindowAsk) => void): void {
  useEffect(() => {
    const on = (e: Event) => fn((e as CustomEvent<KbWindowAsk>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
}

/** Where a project of the one the page is in may go. */
export const mayGoTo = (m: KbsMine | undefined, here: string | undefined): KbMine[] => (m?.kbs.some((k) => k.id === here && k.level !== "viewer") ? m.kbs.filter((k) => k.id !== here && k.level !== "viewer") : []);
/** What a project's right-click menu in Files has more; the words say whether there will be one or two. */
export function projectMenu(m: KbsMine | undefined, here: string | undefined, folder: { group: string; path: string }): { label: string; note: string; run(): void }[] {
  const project = folder.group === "kb" ? /^projects\/([^/]+)$/.exec(folder.path)?.[1] : undefined, kb = m?.kbs.find((k) => k.id === here);
  if (!project || !kb || !mayGoTo(m, here).length) return [];
  return [
    ...(kb.keeps ? [{ label: "Move to…", note: `It leaves ${kb.name}`, run: () => openKbWindow({ carry: { project, move: true } }) }] : []),
    { label: "Copy to…", note: "Then there are two", run: () => openKbWindow({ carry: { project, move: false } }) },
  ];
}
