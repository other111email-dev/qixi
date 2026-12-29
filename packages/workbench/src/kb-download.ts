import { kbAddress } from "@zhinu/core/kb-address";

/** A file of the knowledge base into the person's own downloads, by the browser: the same on a phone, or with Qixi on a server. */
export function downloadFromKb(path: string): void {
  const a = document.createElement("a");
  a.href = kbAddress(`/kb-file/${path.split("/").map(encodeURIComponent).join("/")}`);
  a.download = path.split("/").pop() ?? "file";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const KEY = "qixi-downloaded";
/** True the first time it is asked about `id`, in any of this browser's windows: a chat open in two must not download a file twice. */
export function firstTime(id: string, store: Pick<Storage, "getItem" | "setItem"> = localStorage): boolean {
  try {
    const had = JSON.parse(store.getItem(KEY) ?? "[]") as string[];
    if (had.includes(id)) return false;
    store.setItem(KEY, JSON.stringify([...had, id].slice(-50)));
    return true;
  } catch { return false; }
}
