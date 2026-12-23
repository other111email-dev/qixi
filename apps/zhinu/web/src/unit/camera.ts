/**
 * Camera scanning (D0070) with the browser's BarcodeDetector (Chromium on
 * Android, macOS and ChromeOS; also Electron there). Code 128, Code 39, QR,
 * Data Matrix, PDF417, Aztec, EAN-13.
 *
 * Where the browser has no BarcodeDetector (desktop Linux and Windows
 * Chromium, Firefox, Safari), ZXing (`@zxing/library`, Apache-2.0) reads the
 * frames instead: the fallback D0070 planned, added with D0144.
 * Keyboard-wedge scanners work everywhere regardless.
 */
import type { Symbology } from "@zhinu/core";
import { cameraBlockedWhy, zxingDecode } from "@qixi/workbench";

export { cameraBlockedWhy };

interface DetectedBarcode {
  rawValue: string;
  format: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type DetectorCtor = new (opts: { formats: string[] }) => BarcodeDetectorLike;

const FORMATS: Record<string, Symbology> = {
  code_128: "code128", code_39: "code39", qr_code: "qr", data_matrix: "datamatrix", ean_13: "ean13", pdf417: "pdf417", aztec: "aztec",
};

/** A decoder for browsers without BarcodeDetector: ZXing on the current frame. */
export let fallback: ((video: HTMLVideoElement) => Promise<{ text: string; symbology?: Symbology } | null>) | undefined = async (video) => {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h) return null;
  const k = Math.min(1, 1280 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, c.width, c.height);
  return await zxingDecode(ctx.getImageData(0, 0, c.width, c.height));
};
export function setFallback(f: typeof fallback) {
  fallback = f;
}

export function cameraSupport(): { ok: boolean; why?: string } {
  if (!navigator.mediaDevices?.getUserMedia) return { ok: false, why: cameraBlockedWhy() };
  if ((globalThis as { BarcodeDetector?: unknown }).BarcodeDetector || fallback) return { ok: true };
  return { ok: false, why: "This browser has no barcode reader (BarcodeDetector). A USB or Bluetooth scanner works, or type the code." };
}

/**
 * Start the camera into `video` and call `onScan` once with the first code
 * seen. Returns a function that stops the camera.
 */
export async function scanWithCamera(video: HTMLVideoElement, onScan: (text: string, symbology?: Symbology) => void): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const Ctor = (globalThis as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  const detector = Ctor ? new Ctor({ formats: Object.keys(FORMATS) }) : undefined;
  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };
  const tick = async () => {
    if (stopped) return;
    try {
      if (detector) {
        const [hit] = await detector.detect(video);
        if (hit?.rawValue) {
          stop();
          return onScan(hit.rawValue, FORMATS[hit.format] ?? "unknown");
        }
      } else if (fallback) {
        const hit = await fallback(video);
        if (hit) {
          stop();
          return onScan(hit.text, hit.symbology);
        }
      }
    } catch {
      // a frame that couldn't be read: try the next one
    }
    setTimeout(() => void tick(), 150);
  };
  void tick();
  return stop;
}
