/** Files of the shared rooms in the browser (Qixi Q0122): read to send, kept for the person. Never opened as a page. */
import { ROOM_LIMITS, roomFileSize } from "@zhinu/core";
import { toCanvas } from "../images.ts";

/** The longest side of a photo that is sent, in pixels (a choice, Q0122). */
const PHOTO_SIDE = 2048;
/** Files of a camera that can't be made anew here. */
const CAMERA = /\.(tiff?|dng|cr[23]|nef|arw|raf|orf|rw2|mov|mp4|m4v|3gp|webm|avi)$/i;
const PHOTO = /\.(jpe?g|webp|heic|heif|avif|bmp)$/i;
const renamed = (n: string) => `${n.replace(/\.[^.]+$/, "") || "photo"}.jpg`;

/**
 * A picture as it is sent. A photo is always drawn anew as a JPEG: smaller, and without what the camera wrote in it, such as
 * where it was taken. A PNG (a screenshot) stays as it is unless it is too large; a GIF may move, so it stays too.
 */
async function pictured(f: File): Promise<{ name: string; blob: Blob; note?: string }> {
  // By its first bytes, not its name: a photo called .png is a photo.
  const b = new Uint8Array(await f.slice(0, 12).arrayBuffer()), is = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  const png = b[0] === 0x89 && is(1, "PNG");
  const photo = !png && ((b[0] === 0xff && b[1] === 0xd8) || (is(0, "RIFF") && is(8, "WEBP")) || PHOTO.test(f.name) || /^image\/(jpeg|webp|heic|heif|avif|bmp)$/.test(f.type));
  const name = f.name || (photo ? "photo.jpg" : "picture.png");
  if (!photo && !(png && f.size > ROOM_LIMITS.fileBytes)) {
    if (png) return { name, blob: new Blob([barePng(new Uint8Array(await f.arrayBuffer())) as Uint8Array<ArrayBuffer>], { type: "image/png" }) };
    return { name, blob: f, ...(CAMERA.test(name) ? { note: "Goes as it is, with what the camera wrote in it: that can be where it was taken" } : {}) };
  }
  try {
    const c = await toCanvas(f, PHOTO_SIDE), x = c.getContext("2d")!;
    // JPEG has nothing see-through: white behind it, not black.
    x.globalCompositeOperation = "destination-over";
    x.fillStyle = "#fff";
    x.fillRect(0, 0, c.width, c.height);
    for (const q of [0.85, 0.7, 0.5]) {
      const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", q));
      if (b && b.size <= ROOM_LIMITS.fileBytes) return { name: renamed(name), blob: b };
    }
  } catch { /* this browser can't read it: below */ }
  return { name, blob: f, note: "This browser can't read it as a picture, so it goes as it is, with what the camera wrote in it: that can be where it was taken" };
}

/** A PNG without its words and camera data (tEXt, zTXt, iTXt, eXIf, tIME); the picture itself is untouched. */
export function barePng(b: Uint8Array): Uint8Array {
  const parts = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const n = new DataView(b.buffer, b.byteOffset + i, 4).getUint32(0) + 12;
    if (i + n > b.length) break;
    if (!/^(tEXt|zTXt|iTXt|eXIf|tIME)$/.test(String.fromCharCode(...b.subarray(i + 4, i + 8)))) parts.push(b.subarray(i, i + n));
    i += n;
  }
  // Cut short or not as a PNG should be: the rest isn't guessed at.
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
}

/** `note`: what the person should know before it goes. */
export interface Attached { name: string; size: number; data: string; note?: string }

/** Files made ready to go with a message, and what is wrong with them. `there`: how many go with it already. */
export async function attach(files: readonly File[], there: () => number): Promise<{ list: Attached[]; error?: string }> {
  const list: Attached[] = [];
  let error: string | undefined;
  for (const given of files) {
    if (there() + list.length >= ROOM_LIMITS.files) {
      error = `At most ${ROOM_LIMITS.files} files go with one message`;
      break;
    }
    const { name, blob: f, note } = await pictured(given);
    if (f.size > ROOM_LIMITS.fileBytes) error = `${name} is ${roomFileSize(f.size)}: a file here may have ${roomFileSize(ROOM_LIMITS.fileBytes)}`;
    else {
      list.push({ name, size: f.size, data: toBase64(new Uint8Array(await f.arrayBuffer())), ...(note ? { note } : {}) });
    }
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
