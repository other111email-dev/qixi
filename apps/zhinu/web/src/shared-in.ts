/**
 * A file shared to Qixi from another app (Q0260), as the page finds it: kept in this browser by the worker of the installed web app
 * (packages/server access/share-worker.ts), or still with the Android app, which gives it to a file input that a tap opens.
 */
import { SHARE_CACHE, SHARE_KEPT_MS, SHARE_PATH, type ShareKept } from "@zhinu/core";

export type SharedIn =
  | { from: "web"; files: File[]; text?: string; /** Nobody was signed in when it came. */ before?: true }
  /** Not here yet: `n` files, all of one kind or not. */
  | { from: "app"; n: number; kind: "image" | "pdf" | "file" }
  | { from: "nowhere"; why: string };

const LOST = "What you shared didn't arrive. Share it once more, or use + beside the message box.";
const BIG = "That was too much at once: 10 files and 40 MB together are the most. Share fewer, or use + beside the message box.";

/** What the address says of a share, taken out of it: loading the page again doesn't ask again. */
export function takeShareWord(): URLSearchParams | undefined {
  const q = new URLSearchParams(location.search);
  if (!q.has("share")) return undefined;
  const said = new URLSearchParams([...q].filter(([k]) => ["share", "n", "kind"].includes(k)));
  for (const k of ["share", "n", "kind"]) q.delete(k);
  history.replaceState(history.state, "", `${location.pathname}${q.size ? `?${q}` : ""}${location.hash}`);
  return said;
}

/** No longer kept in this browser. Who was signed in stays noted. */
export async function dropShared(): Promise<void> {
  const c = await caches.open(SHARE_CACHE);
  for (const k of await c.keys()) if (!k.url.endsWith("/who")) await c.delete(k);
}

/** `person`: who is signed in. What came while somebody else was goes, and what is too old. */
export async function lookShared(said: URLSearchParams | undefined, person: string | undefined, now = Date.now()): Promise<SharedIn | undefined> {
  const word = said?.get("share");
  if (word === "app") {
    const n = Number(said!.get("n")), kind = said!.get("kind");
    return { from: "app", n: Number.isInteger(n) && n > 0 && n < 100 ? n : 1, kind: kind === "image" || kind === "pdf" ? kind : "file" };
  }
  if (word === "big") return { from: "nowhere", why: BIG };
  const none: SharedIn | undefined = word ? { from: "nowhere", why: LOST } : undefined;
  if (!("caches" in globalThis) || !(await caches.has(SHARE_CACHE))) return none;
  const c = await caches.open(SHARE_CACHE), kept = (await (await c.match(`${SHARE_PATH}kept`))?.json()) as ShareKept | undefined;
  if (!kept) return none;
  if ((kept.for !== undefined && kept.for !== person) || !(now - kept.at < SHARE_KEPT_MS)) return (await dropShared(), none);
  const files: File[] = [];
  for (const [i, name] of kept.names.entries()) {
    const r = await c.match(`${SHARE_PATH}file/${i}`), b = await r?.blob();
    if (b) files.push(new File([b], name, { type: r!.headers.get("content-type") ?? b.type }));
  }
  return files.length ? { from: "web", files, ...(kept.text ? { text: kept.text } : {}), ...(kept.for === undefined ? { before: true as const } : {}) } : none;
}

export type Kind = "image" | "pdf" | "file";
/** As the message box takes them (workbench chat/images.ts). */
export const kindOf = (f: File): Kind => (/^image\/(png|jpe?g|webp|gif|bmp)$/.test(f.type) ? "image" : f.type === "application/pdf" || /\.pdf$/i.test(f.name) ? "pdf" : "file");
export const kindOfAll = (files: readonly File[]): Kind => (files.length && files.every((f) => kindOf(f) === kindOf(files[0]!)) ? kindOf(files[0]!) : "file");
