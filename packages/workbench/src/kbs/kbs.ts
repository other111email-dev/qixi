/**
 * The knowledge bases somebody is in, in a page (Qixi Q0117): asked of the server's front, never of the knowledge base the page
 * is in. Only on a server with several: elsewhere the page's address names none, and nothing here asks or shows anything.
 */
import { useEffect, useSyncExternalStore } from "react";
import { type KbMine, type KbsAnswer, type KbsAsk, type KbsError, type KbsMine, kbOfPath, kbPrefix } from "@zhinu/core";

let mine: KbsMine | undefined, asked = false;
const fns = new Set<() => void>();
const set = (m: KbsMine) => {
  mine = { person: m.person, kbs: m.kbs, deleted: m.deleted, ...(m.newDevices ? { newDevices: m.newDevices } : {}), ...(m.newHere ? { newHere: m.newHere } : {}), ...(m.provenAt ? { provenAt: m.provenAt } : {}) };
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
/** Asks again: somebody may have been let in or out since. Not told when it fails: what is shown stays as it was, or away. */
export const lookAtKbs = () => void askKbs().catch(() => undefined);

/** @internal */
export const watchKbs = (f: () => void) => {
  fns.add(f);
  if (kbPrefix() && !asked) {
    asked = true;
    lookAtKbs();
    // Somebody was let in or out meanwhile: seen when they come back to the page.
    window.addEventListener("focus", lookAtKbs);
  }
  return () => void fns.delete(f);
};
export const useKbs = (): KbsMine | undefined => useSyncExternalStore(watchKbs, () => mine, () => undefined);

/** The one the page is in. */
export const kbIdHere = (): string | undefined => kbOfPath(location.pathname)?.id;
/** The one the page is in, for somebody who is in more than one, or when it is paused: only then its name is shown. */
export function useKbHere(): KbMine | undefined {
  const m = useKbs();
  const here = m?.kbs.find((k) => k.id === kbIdHere());
  return here && (m!.kbs.length > 1 || here.paused) ? here : undefined;
}

/** The same app over another one. */
export const kbPage = (id: string, pathname = location.pathname): string => `/k/${id}/${/^\/niulang(\/|$)/.test(kbOfPath(pathname)?.rest ?? "") ? "niulang/" : ""}`;

const people = (n: number) => (n === 1 ? "only you" : `${n} people`);
const names = (k: KbMine) => (k.kind === "together" && k.others && k.others.length <= 2 && k.others.length > 0 ? `${k.others.length === 1 ? "you" : `you, ${k.others[0]}`} and ${k.others.at(-1)}` : undefined);
/** Beside its name: who is in it. */
export const whoIsIn = (k: KbMine): string => names(k) ?? people(k.count);
/** The same as a sentence, for one's account page (Q0300). */
export function whoSees(k: KbMine): string {
  if (k.kind !== "shared") return k.kind === "own" || k.count === 1 ? "Only you" : capital(whoIsIn(k));
  const edit = `${!k.editors ? "Nobody" : k.editors === 1 ? "1 person" : `${k.editors} people`} can edit`;
  return k.everybody ? `Everyone on this Qixi can see it. ${edit}` : `${capital(whoIsIn(k))} can see it. ${edit}`;
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** What a paused one says to its people (Q0141). */
export const PAUSED = "The server admin paused this knowledge base. You can look at everything in it, and whoever edited it can copy a project out of it: right-click it in Files, Copy to… Nothing in it changes until they resume it.";
/** Under its name in the menu: also whose it is, and that one may only look. */
export function aboutKb(k: KbMine): string {
  const owns = k.kind === "own" ? "" : k.keeps ? (k.count > 1 ? ", you own it" : "") : k.keeper ? (k.others?.length === 1 ? ", who owns it" : `, ${k.keeper} owns it`) : "";
  if (k.looks) return "everybody here may look";
  return `${whoIsIn(k)}${owns}${k.paused ? ", paused" : k.level === "viewer" ? ", you may look" : ""}`;
}

/** What a window about them shows. */
export type KbWindowAsk = { about: string } | { make: true } | { carry: { project: string; move: boolean; /** Into their own one, at once. */ own?: boolean } };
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
export const mayGoTo = (m: KbsMine | undefined, here: string | undefined): KbMine[] => (m?.kbs.some((k) => k.id === here && (k.copies ?? k.level !== "viewer")) ? m.kbs.filter((k) => k.id !== here && k.level !== "viewer") : []);
/** What a project's (or a cell's that stands by itself, Qixi Q0577) right-click menu in Files has more; the words say whether there will be one or two. */
export function projectMenu(m: KbsMine | undefined, here: string | undefined, folder: { group: string; path: string }): { label: string; note: string; run(): void }[] {
  const project = folder.group === "kb" ? /^projects\/([^/]+)$/.exec(folder.path)?.[1] : undefined, kb = m?.kbs.find((k) => k.id === here);
  if (!project || !kb || !(kb.copies ?? kb.level !== "viewer")) return [];
  const some = mayGoTo(m, here).length > 0, own = m!.kbs.find((k) => k.kind === "own");
  return [
    // Out of one they only look at, in one step: into their own, which is made when there is none.
    ...(kb.level === "viewer" && kb.id !== own?.id && !own?.paused ? [{ label: "Copy to my own", note: "Then there are two; yours is yours to change", run: () => openKbWindow({ carry: { project, move: false, own: true } }) }] : []),
    ...(some && kb.keeps && !kb.paused ? [{ label: "Move to…", note: `It leaves ${kb.name}`, run: () => openKbWindow({ carry: { project, move: true } }) }] : []),
    ...(some ? [{ label: "Copy to…", note: "Then there are two", run: () => openKbWindow({ carry: { project, move: false } }) }] : []),
  ];
}
