/**
 * ZXing (`@zxing/library`, Apache-2.0; the fallback of D0070 when the browser has no BarcodeDetector), in its own
 * module so the page loads it only when it reads a code (batch 41 p2, F20). Called through `zxingDecode` in images.ts.
 */
import { BarcodeFormat, BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from "@zxing/library";
import type { Symbology } from "@zhinu/core";

const ZX: Partial<Record<BarcodeFormat, Symbology>> = {
  [BarcodeFormat.QR_CODE]: "qr", [BarcodeFormat.CODE_128]: "code128", [BarcodeFormat.CODE_39]: "code39", [BarcodeFormat.DATA_MATRIX]: "datamatrix",
  [BarcodeFormat.EAN_13]: "ean13", [BarcodeFormat.PDF_417]: "pdf417", [BarcodeFormat.AZTEC]: "aztec",
};

/** ZXing on raw pixels (one code; tried as is and inverted for light-on-dark labels). */
export function zxingDecode(img: ImageData): { text: string; symbology?: Symbology } | null {
  const { width: w, height: h, data } = img;
  const lum = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = (data[i]! * 299 + data[i + 1]! * 587 + data[i + 2]! * 114) / 1000;
  const reader = new MultiFormatReader();
  const hints = new Map<DecodeHintType, unknown>([[DecodeHintType.TRY_HARDER, true], [DecodeHintType.POSSIBLE_FORMATS, Object.keys(ZX).map(Number)]]);
  reader.setHints(hints);
  for (const source of [lum, lum.map((x) => 255 - x)]) {
    try {
      const r = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(source, w, h))));
      return { text: r.getText(), ...(ZX[r.getBarcodeFormat()] ? { symbology: ZX[r.getBarcodeFormat()]! } : {}) };
    } catch {
      /* not found this way */
    }
  }
  return null;
}

