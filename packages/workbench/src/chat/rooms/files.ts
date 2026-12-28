/** Files of the shared rooms in the browser (Qixi Q0122): read to send, kept for the person. Never opened as a page. */
import { ROOM_LIMITS, roomFileSize } from "@zhinu/core";

export interface Attached { name: string; size: number; data: string }

/** The files to send with a message, or what is wrong with them. */
export async function attach(have: readonly Attached[], files: readonly File[]): Promise<{ list: Attached[]; error?: string }> {
  const list = [...have];
  let error: string | undefined;
  for (const f of files) {
    if (list.length >= ROOM_LIMITS.files) error = `At most ${ROOM_LIMITS.files} files go with one message`;
    else if (f.size > ROOM_LIMITS.fileBytes) error = `${f.name} is ${roomFileSize(f.size)}: a file here may have ${roomFileSize(ROOM_LIMITS.fileBytes)}`;
    else list.push({ name: f.name || "picture.png", size: f.size, data: toBase64(new Uint8Array(await f.arrayBuffer())) });
  }
  return { list, ...(error ? { error } : {}) };
}
function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s);
}
export const bytesOf = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** Keeps a file for the person. As plain bytes, whatever its name says: a browser has nothing to show or run. */
export function save(name: string, data: string, doc: Document): void {
  const url = URL.createObjectURL(new Blob([bytesOf(data)], { type: "application/octet-stream" })), a = doc.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
