/**
 * The person's own images for the chat (D0144): pasted, dropped, attached or
 * taken with the camera. Everything here is plain code in the page, so it
 * works with no model (D0009):
 *  - big photos are scaled down (long side 1600 px) and re-encoded, which also
 *    drops all EXIF, location included; the date and camera are kept as words,
 *    the location only if the person keeps it;
 *  - QR codes and barcodes are read: the browser's BarcodeDetector where there
 *    is one, else ZXing (`@zxing/library`, Apache-2.0; the fallback D0070
 *    planned), and their text goes with the message.
 */
import type { ChatAttachment, Symbology } from "@zhinu/core";
import { clock, type Video } from "../media/lens.ts";

export const MAX_SIDE = 1600;

export interface Exif {
  taken?: string;
  camera?: string;
  /** Degrees, when the photo has a location. */
  gps?: { lat: number; lon: number };
}

/** The few EXIF fields we keep as words (JPEG APP1 only; anything else: none). */
export function readExif(buf: ArrayBuffer): Exif {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {};
  let off = 2;
  while (off + 4 < v.byteLength) {
    const marker = v.getUint16(off);
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10);
    if ((marker & 0xff00) !== 0xff00 || len < 2) break;
    off += 2 + len;
  }
  return {};
}

function parseTiff(v: DataView, start: number): Exif {
  const le = v.getUint16(start) === 0x4949;
  const u16 = (o: number) => v.getUint16(start + o, le);
  const u32 = (o: number) => v.getUint32(start + o, le);
  const out: Exif = {};
  const ascii = (o: number, n: number) => {
    let s = "";
    for (let i = 0; i < n; i++) {
      const c = v.getUint8(start + o + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  };
  const tags = (ifd: number): Map<number, { type: number; count: number; value: number }> => {
    const m = new Map<number, { type: number; count: number; value: number }>();
    if (ifd <= 0 || start + ifd + 2 > v.byteLength) return m;
    const n = u16(ifd);
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (start + e + 12 > v.byteLength) break;
      const type = u16(e + 2), count = u32(e + 4);
      const inline = (type === 2 && count <= 4) || (type === 3 && count <= 2) || (type === 4 && count === 1);
      m.set(u16(e), { type, count, value: inline ? (type === 3 ? u16(e + 8) : e + 8) : u32(e + 8) });
    }
    return m;
  };
  const str = (t?: { type: number; count: number; value: number }) => (t && t.type === 2 ? ascii(t.value, t.count) : undefined);
  const rational = (o: number) => u32(o) / (u32(o + 4) || 1);
  try {
    const ifd0 = tags(u32(4));
    const make = str(ifd0.get(0x010f)), model = str(ifd0.get(0x0110));
    if (make || model) out.camera = model?.startsWith(make ?? "\u0000") ? model : [make, model].filter(Boolean).join(" ");
    const exif = tags(ifd0.get(0x8769)?.value ?? 0);
    const date = str(exif.get(0x9003)) ?? str(ifd0.get(0x0132));
    if (date) out.taken = date.replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3 ");
    const gps = tags(ifd0.get(0x8825)?.value ?? 0);
    const lat = gps.get(2), lon = gps.get(4);
    if (lat && lon && lat.count === 3 && lon.count === 3) {
      const deg = (o: number) => rational(o) + rational(o + 8) / 60 + rational(o + 16) / 3600;
      const ns = str(gps.get(1)), ew = str(gps.get(3));
      out.gps = { lat: Math.round(deg(lat.value) * (ns === "S" ? -1 : 1) * 1e5) / 1e5, lon: Math.round(deg(lon.value) * (ew === "W" ? -1 : 1) * 1e5) / 1e5 };
    }
  } catch {
    /* a broken EXIF block: keep what was read */
  }
  return out;
}

interface DetectedBarcode {
  rawValue: string;
  format: string;
}
export type DetectorCtor = new (opts: { formats: string[] }) => { detect(source: CanvasImageSource): Promise<DetectedBarcode[]> };
export const BARCODE_FORMATS: Record<string, Symbology> = { code_128: "code128", code_39: "code39", qr_code: "qr", data_matrix: "datamatrix", ean_13: "ean13", pdf417: "pdf417", aztec: "aztec" };
/**
 * ZXing on raw pixels (one code; tried as is and inverted for light-on-dark labels). ZXing (~870 KiB) is its own
 * chunk, loaded the first time a code is read without BarcodeDetector (batch 41 p2, F20).
 */
export async function zxingDecode(img: ImageData): Promise<{ text: string; symbology?: Symbology } | null> {
  return (await import("./zxing.ts")).zxingDecode(img);
}

/** Every code BarcodeDetector sees, else the one ZXing finds. */
export async function readCodes(canvas: HTMLCanvasElement): Promise<{ text: string; symbology?: string }[]> {
  const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (Ctor) {
    try {
      const hits = await new Ctor({ formats: Object.keys(BARCODE_FORMATS) }).detect(canvas);
      if (hits.length) return [...new Map(hits.map((h) => [h.rawValue, { text: h.rawValue, symbology: BARCODE_FORMATS[h.format] ?? h.format }])).values()];
    } catch {
      /* fall through to ZXing */
    }
  }
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  const hit = await zxingDecode(ctx.getImageData(0, 0, canvas.width, canvas.height));
  return hit ? [{ text: hit.text, ...(hit.symbology ? { symbology: hit.symbology } : {}) }] : [];
}

let seq = 0;
const newId = () => `img-${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}`;

/** A canvas with the image, scaled so its long side is at most `max`. */
export async function toCanvas(blob: Blob, max = MAX_SIDE): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

/** base64 of a canvas: PNG for screenshots that stay small, JPEG otherwise. */
export function encode(c: HTMLCanvasElement, preferPng: boolean): { mediaType: "image/png" | "image/jpeg"; data: string } {
  if (preferPng) {
    const png = c.toDataURL("image/png");
    if (png.length < 2_000_000) return { mediaType: "image/png", data: png.slice(png.indexOf(",") + 1) };
  }
  const jpg = c.toDataURL("image/jpeg", 0.85);
  return { mediaType: "image/jpeg", data: jpg.slice(jpg.indexOf(",") + 1) };
}

export interface Prepared {
  attachment: ChatAttachment;
  /** The location the photo had, removed from what's sent unless the person keeps it. */
  gps?: { lat: number; lon: number };
}

/** One image ready for the chat: scaled, re-encoded (no EXIF), its codes and photo facts in words. */
export async function prepareImage(blob: Blob, source: NonNullable<ChatAttachment["source"]>, name?: string): Promise<Prepared> {
  const exif = blob.type === "image/jpeg" || /\.jpe?g$/i.test(name ?? "") ? readExif(await blob.arrayBuffer()) : {};
  const canvas = await toCanvas(blob);
  // Codes are read on a larger copy, so a small label in a big photo isn't blurred away.
  const codes = await toCanvas(blob, 2400).then(readCodes).catch(() => []);
  const image = encode(canvas, blob.type === "image/png" && source !== "camera");
  const words: string[] = [];
  for (const c of codes) words.push(`Read by plain code: ${c.symbology ?? "barcode"} "${c.text}"`);
  if (exif.taken || exif.camera) words.push(`Photo${exif.taken ? ` taken ${exif.taken}` : ""}${exif.camera ? ` with ${exif.camera}` : ""}.`);
  if (source === "camera") words.push(`Taken just now with the camera (${new Date().toLocaleString()}).`);
  const title = source === "camera" ? "Camera photo" : name ? name.slice(0, 120) : source === "paste" ? "Pasted image" : "Image";
  return {
    attachment: { kind: "image", id: newId(), source, title, image, ...(words.length ? { text: words.join("\n") } : {}), ...(codes.length ? { codes } : {}) },
    ...(exif.gps ? { gps: exif.gps } : {}),
  };
}

/** base64 of any bytes. */
const base64 = (b: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
};
/** What a data: address holds. */
export function blobOf(url: string): Blob {
  const at = url.indexOf(","), bin = atob(url.slice(at + 1));
  // A plain loop: a minute of video this way is no wait.
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return new Blob([b], { type: url.slice(5, at).replace(/;base64$/, "") });
}
/** A video for the chat (Q0390): no AI here is sent the video, so what goes to it is the sheet of its pictures, and that is said. */
export async function prepareVideo(v: Video): Promise<ChatAttachment> {
  const bytes = async (b: Blob) => base64(new Uint8Array(await b.arrayBuffer()));
  const text = `A video of ${v.seconds.toFixed(1)} s, taken just now with the camera (${new Date().toLocaleString()}). The picture has ${v.stills} still${v.stills === 1 ? "" : "s from it, left to right and down"}, each with its time; the video${v.sound ? " and its sound are" : " is"} kept with the chat for the person.`;
  return { kind: "image", id: newId(), source: "camera", title: `Camera video, ${clock(v.seconds)}`, image: { mediaType: "image/jpeg", data: await bytes(v.sheet) }, video: { mediaType: v.type, data: await bytes(v.blob) }, text };
}

/** PDFs among dropped or attached things (batch 32 g11, D0509: schematics to port). */
export const pdfFiles = (list: FileList | null | undefined): File[] => Array.from(list ?? []).filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));

/** The biggest PDF the chat takes (it goes to the local server, which keeps it until it restarts). */
export const PDF_MAX = 40_000_000;

/** A PDF ready for the chat: its bytes as they are, an id the agent reads it by (look_at_original). */
export async function preparePdf(file: File, source: NonNullable<ChatAttachment["source"]>): Promise<Prepared> {
  if (file.size > PDF_MAX) throw new Error(`${file.name} is over ${PDF_MAX / 1e6} MB: give the agent its path instead`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name.slice(0, 160) || "document.pdf";
  return { attachment: { kind: "file", id: `pdf-${newId().replace(/^img-/, "")}`, source, title: `PDF: ${name}`, file: { name, mediaType: "application/pdf", data: base64(bytes) } } };
}

/** Image files among dropped or pasted things. */
export const imageFiles = (list: FileList | DataTransferItemList | null | undefined): File[] => {
  if (!list) return [];
  const out: File[] = [];
  for (const it of Array.from(list as ArrayLike<File | DataTransferItem>)) {
    const f = "getAsFile" in it ? (it.kind === "file" ? it.getAsFile() : null) : it;
    if (f && /^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type)) out.push(f);
  }
  return out;
};
