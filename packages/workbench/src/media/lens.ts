/**
 * What a camera is asked for and can do (Qixi Q0390), apart from its window: which way it looks, zoom, light, focus, reading a
 * code and recording. No React here.
 *
 * Constraints and capabilities: W3C "Media Capture and Streams" (facingMode, deviceId) and "MediaStream Image Capture" (torch,
 * zoom, focusMode, pointsOfInterest). A browser leaves out what it can't do, so each is only used where it says that it is there.
 */
import type { Symbology } from "@zhinu/core";
import { BARCODE_FORMATS, type DetectorCtor, zxingDecode } from "../chat/images.ts";

export type Side = "environment" | "user";
interface Caps { torch?: boolean; zoom?: { min: number; max: number; step?: number }; focusMode?: string[]; facingMode?: string[] }
export const capsOf = (t: MediaStreamTrack | undefined): Caps => (t?.getCapabilities?.() ?? {}) as Caps;
const stopAll = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());
export const stopStream = stopAll;

const SIZE = { width: { ideal: 1920 }, height: { ideal: 1080 } };
/**
 * The camera on that side of the phone. Asked for with `exact` first: as a wish only ("ideal"), a phone gave its front camera
 * although it has one at the back (Ben, 2026-12-30). A computer's camera has no side, so then any will do.
 */
export async function openCamera(want: { side: Side } | { device: string }): Promise<MediaStream> {
  const get = (video: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ video: { ...SIZE, ...video }, audio: false });
  if ("device" in want) return get({ deviceId: { exact: want.device } });
  try {
    return await get({ facingMode: { exact: want.side } });
  } catch (e) {
    if ((e as Error).name !== "OverconstrainedError" && (e as Error).name !== "NotFoundError") throw e;
    return get({ facingMode: want.side });
  }
}
/** Which side a running camera looks to; undefined where it doesn't say. */
export function sideOf(s: MediaStream): Side | undefined {
  const t = s.getVideoTracks()[0], f = t?.getSettings?.().facingMode ?? capsOf(t).facingMode?.[0];
  return f === "environment" || f === "user" ? f : undefined;
}
/** The camera after this one: a phone's other side, else the computer's next camera. Undefined: there is no other. */
export async function nextCamera(s: MediaStream): Promise<{ side: Side } | { device: string } | undefined> {
  const all = (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter((d) => d.kind === "videoinput");
  if (all.length < 2) return undefined;
  const side = sideOf(s);
  if (side) return { side: side === "environment" ? "user" : "environment" };
  const at = all.findIndex((d) => d.deviceId === s.getVideoTracks()[0]?.getSettings?.().deviceId);
  return { device: all[(at + 1) % all.length]!.deviceId };
}

/** How far it zooms: the lens where the browser can move it, else the picture is cut. */
export interface Zoom { min: number; max: number; lens: boolean }
export function zoomOf(t: MediaStreamTrack | undefined): Zoom {
  const z = capsOf(t).zoom;
  return z && z.max > z.min ? { min: z.min, max: Math.min(z.max, z.min * 10), lens: true } : { min: 1, max: 4, lens: false };
}
const apply = (t: MediaStreamTrack, c: object) => t.applyConstraints({ advanced: [c as MediaTrackConstraintSet] });
export const setLensZoom = (t: MediaStreamTrack, zoom: number) => apply(t, { zoom });
export const setTorch = (t: MediaStreamTrack, torch: boolean) => apply(t, { torch });
export const canFocus = (t: MediaStreamTrack | undefined): boolean =>
  !!(navigator.mediaDevices.getSupportedConstraints?.() as { pointsOfInterest?: boolean } | undefined)?.pointsOfInterest && !!capsOf(t).focusMode?.includes("single-shot");
/** Sharp at that point (0 to 1 from the top left), then by itself again. */
const FOCUS_MS = 5000;
let refocus: ReturnType<typeof setTimeout> | undefined;
export async function focusAt(t: MediaStreamTrack, x: number, y: number): Promise<void> {
  clearTimeout(refocus);
  await apply(t, { pointsOfInterest: [{ x, y }], focusMode: "single-shot" });
  if (capsOf(t).focusMode?.includes("continuous")) refocus = setTimeout(() => void apply(t, { focusMode: "continuous" }).catch(() => undefined), FOCUS_MS);
}

/** The part of a picture that is shown when it is cut to `zoom`, its middle. */
export function cut(w: number, h: number, zoom: number): { x: number; y: number; w: number; h: number } {
  const cw = Math.round(w / zoom), ch = Math.round(h / zoom);
  return { x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch };
}
/** What the video shows now, as a picture of at most `side` pixels. */
export function frame(v: HTMLVideoElement, zoom: number, side = Infinity, into = document.createElement("canvas")): HTMLCanvasElement {
  const c = cut(v.videoWidth, v.videoHeight, zoom), k = Math.min(1, side / Math.max(c.w, c.h)), w = Math.max(1, Math.round(c.w * k)), h = Math.max(1, Math.round(c.h * k));
  if (into.width !== w || into.height !== h) Object.assign(into, { width: w, height: h });
  into.getContext("2d", { willReadFrequently: true })!.drawImage(v, c.x, c.y, c.w, c.h, 0, 0, w, h);
  return into;
}

// ---- Reading a code ---------------------------------------------------------------------------------------------------

/** The box to hold a code in, as a part of the shorter side; what is read is a little more than it shows. */
export const SCAN_BOX = 0.72;
const READ_BOX = 0.9, SCAN_MS = 150, SCAN_SIDE = 1000;
/** Our own reader misses a sharp code at one size and reads it at another: each look takes the next of these. */
export const READ_SIZES = [1, 0.8, 0.6];
/** Looks for a code in the box until there is one. Returns what stops it. */
export function scanCodes(v: HTMLVideoElement, zoom: () => number, found: (text: string, symbology?: Symbology) => void): () => void {
  const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  // The browser's own reader; one that is there and doesn't work (it is a service of the phone's) leaves it to ours.
  let own: InstanceType<DetectorCtor> | undefined;
  try { own = Ctor && new Ctor({ formats: Object.keys(BARCODE_FORMATS) }); } catch { /* ours */ }
  const canvas = document.createElement("canvas");
  let stopped = false, nth = 0, t: ReturnType<typeof setTimeout> | undefined;
  const look = async () => {
    try {
      if (v.videoWidth) {
        const c = cut(v.videoWidth, v.videoHeight, zoom()), side = Math.min(c.w, c.h) * READ_BOX, k = Math.min(1, SCAN_SIDE / side) * (own ? 1 : READ_SIZES[nth++ % READ_SIZES.length]!);
        canvas.width = canvas.height = Math.round(side * k);
        const x = canvas.getContext("2d", { willReadFrequently: true })!;
        x.drawImage(v, c.x + (c.w - side) / 2, c.y + (c.h - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
        const theirs = await own?.detect(canvas).catch(() => void (own = undefined));
        const hit = theirs ? theirs.map((h) => ({ text: h.rawValue, symbology: BARCODE_FORMATS[h.format] })).find((h) => h.text)
          : await zxingDecode(x.getImageData(0, 0, canvas.width, canvas.height));
        if (hit && !stopped) return (stopped = true), found(hit.text, hit.symbology);
      }
    } catch { /* a frame that couldn't be read: the next one */ }
    if (!stopped) t = setTimeout(() => void look(), SCAN_MS);
  };
  void look();
  return () => ((stopped = true), clearTimeout(t));
}

// ---- Video ------------------------------------------------------------------------------------------------------------

/** mp4 first: every phone and computer plays it. */
const TYPES = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];
export const videoType = (): string | undefined => (typeof MediaRecorder === "undefined" ? undefined : TYPES.find((t) => MediaRecorder.isTypeSupported(t)));
/** What a video may be: `bytes` as the place it goes to takes, a minute at most. */
export const VIDEO_SECONDS = 60, VIDEO_BYTES = 9_000_000;
const BITS = 1_100_000, SOUND_BITS = 48_000, VIDEO_SIDE = 1280;
/** Pictures of it for whoever can't play it, an AI above all: so many at most, on one sheet. */
const STILLS = 9, STILL_SIDE = 520;

export interface Video { blob: Blob; type: "video/mp4" | "video/webm"; seconds: number; sheet: Blob; stills: number; sound: boolean }
export interface Recording { stop(): void; done: Promise<Video> }

/** Records what `v` shows. It ends at `stop()`, after a minute, or when `most` bytes are full. */
export async function record(v: HTMLVideoElement, stream: MediaStream, o: { zoom: () => number; cutting: boolean; sound: boolean; most: number }): Promise<Recording> {
  const type = videoType();
  if (!type) throw new Error("This browser can't record video");
  // Without a yes for the microphone it goes on without sound, which the person sees.
  const mic = o.sound ? await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => undefined) : undefined;
  let track = stream.getVideoTracks()[0]!, draw: ReturnType<typeof setInterval> | undefined, tick: ReturnType<typeof setInterval> | undefined;
  const over = () => { clearInterval(tick); clearInterval(draw); if (track !== stream.getVideoTracks()[0]) track.stop(); if (mic) stopAll(mic); };
  try {
  // The lens can't zoom, so each picture is cut.
  if (o.cutting) {
    const c = frame(v, o.zoom(), VIDEO_SIDE);
    const { width: w, height: h } = c;
    draw = setInterval(() => { const p = cut(v.videoWidth, v.videoHeight, o.zoom()); c.getContext("2d")!.drawImage(v, p.x, p.y, p.w, p.h, 0, 0, w, h); }, 1000 / 30);
    track = c.captureStream(30).getVideoTracks()[0]!;
  }
  const rec = new MediaRecorder(new MediaStream([track, ...(mic?.getAudioTracks() ?? [])]), { mimeType: type, videoBitsPerSecond: Math.min(BITS, Math.round((o.most * 8 * 0.9) / 10)), audioBitsPerSecond: SOUND_BITS });
  const parts: Blob[] = [], from = performance.now();
  let size = 0, stills: { at: number; c: HTMLCanvasElement }[] = [], every = 0.5, last = -Infinity;
  const at = () => (performance.now() - from) / 1000;
  const end = () => rec.state !== "inactive" && rec.stop();
  const still = () => {
    if (at() - last < every || !v.videoWidth) return;
    stills.push({ at: (last = at()), c: frame(v, o.zoom(), STILL_SIDE) });
    // Twice as many as there is room for: every other one goes, and they are taken half as often.
    if (stills.length >= 2 * STILLS) (stills = stills.filter((_s, i) => i % 2 === 0)), (every *= 2);
  };
  tick = setInterval(() => (still(), at() >= VIDEO_SECONDS && end()), 100);
  const done = new Promise<Video>((ok, no) => {
    rec.ondataavailable = (e) => {
      parts.push(e.data);
      // The next second must have room too.
      if ((size += e.data.size) > o.most - (2 * (BITS + SOUND_BITS)) / 8 && size > o.most * 0.8) end();
    };
    rec.onerror = () => (over(), no(new Error("The recording stopped by itself")));
    rec.onstop = () => {
      const seconds = at();
      over();
      const kind = type.startsWith("video/mp4") ? "video/mp4" as const : "video/webm" as const, blob = new Blob(parts, { type: kind });
      if (!blob.size) return no(new Error("Nothing was recorded"));
      if (blob.size > o.most) return no(new Error("The video is too large to send: a shorter one goes"));
      if (!stills.length) stills.push({ at: 0, c: frame(v, o.zoom(), STILL_SIDE) });
      const some = pick(stills, STILLS);
      sheetOf(some).toBlob((sheet) => (sheet ? ok({ blob, type: kind, seconds, sheet, stills: some.length, sound: !!mic }) : no(new Error("The video's pictures couldn't be made"))), "image/jpeg", 0.85);
    };
  });
  done.catch(() => undefined);
  rec.start(500);
  return { stop: end, done };
  } catch (e) {
    // Nothing stays on after a recorder that didn't start.
    over();
    throw e;
  }
}
/** How long a video of so many bytes gets. */
export const videoSeconds = (most: number): number => Math.min(VIDEO_SECONDS, Math.floor((most * 8) / (BITS + SOUND_BITS) - 2));
/** `n` of them, evenly, with the first and the last. */
export const pick = <T>(l: readonly T[], n: number): T[] => (l.length <= n ? [...l] : Array.from({ length: n }, (_x, i) => l[Math.round((i * (l.length - 1)) / (n - 1))]!));
export const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function sheetOf(l: { at: number; c: HTMLCanvasElement }[]): HTMLCanvasElement {
  const across = l.length < 2 ? 1 : l.length < 5 ? 2 : 3, w = Math.max(...l.map((x) => x.c.width)), h = Math.max(...l.map((x) => x.c.height)), out = document.createElement("canvas");
  out.width = across * w;
  out.height = Math.ceil(l.length / across) * h;
  const x = out.getContext("2d")!;
  x.fillStyle = "#000";
  x.fillRect(0, 0, out.width, out.height);
  x.font = "bold 22px sans-serif";
  l.forEach((s, i) => {
    const left = (i % across) * w, top = Math.floor(i / across) * h, words = `${s.at.toFixed(1)} s`;
    x.drawImage(s.c, left, top);
    x.fillStyle = "rgba(0,0,0,0.65)";
    x.fillRect(left, top, x.measureText(words).width + 16, 32);
    x.fillStyle = "#fff";
    x.fillText(words, left + 8, top + 24);
  });
  return out;
}
