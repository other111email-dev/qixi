/**
 * Opening board files picked in the page (D0066): read them into bytes and
 * import them the same way the server does (`importBoardFiles`, D0071).
 */
import type { Board } from "@zhinu/board";

export interface Opened {
  board?: Board;
  step?: { name: string; data: Uint8Array };
}

export const readFiles = (files: File[]): Promise<{ name: string; data: Uint8Array }[]> =>
  Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));

export async function readBoardFiles(files: File[]): Promise<Opened> {
  // The KiCad readers load with the first board opened (batch 41 p2, F20).
  const { importBoardFiles } = await import("@zhinu/kicad-io/board-files");
  return importBoardFiles(await readFiles(files));
}

export function toBase64(data: Uint8Array): string {
  let s = "";
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
