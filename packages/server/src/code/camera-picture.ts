/**
 * The picture an ESP32-CAM's camera sees in a live run (Q0160). The emulator has the sensor (an OV2640) but no lens: at every
 * frame it asks for a picture of exactly the size the program has set. Without another source that is the test picture made
 * here: eight colour bars with the word TEST, the same at every moment. Whatever gives real or simulated pictures later is a
 * `CameraSource` too.
 *
 * A source must give the same picture for the same moment and size: a run that goes back asks again.
 */
export interface CameraPicture {
  /** Above 0, and another one for another picture: the same number again means that nothing is sent anew. */
  id: number;
  /** A baseline JPEG of w × h, or w × h × 4 bytes of RGBA where the program wants raw pixels. Asked for only when it is needed. */
  bytes(): Uint8Array;
}
/** `t`: seconds since the chip started. Undefined: no frame changes. */
export type CameraSource = (t: number, w: number, h: number, jpeg: boolean) => CameraPicture | undefined;

const BARS: [number, number, number][] = [[235, 235, 235], [235, 235, 16], [16, 235, 235], [16, 235, 16], [235, 16, 235], [235, 16, 16], [16, 16, 235], [16, 16, 16]];
/** TEST, five squares a letter and one between. */
const WORD = ["11111011111001111011111", "00100010000010000000100", "00100011110001110000100", "00100010000000001000100", "00100011111011110000100"];

/** The test picture as squares of 8 × 8 pixels. */
function square(x: number, y: number, across: number, down: number): [number, number, number] {
  const wide = WORD[0]!.length, k = Math.max(1, Math.floor((across * 0.7) / wide)), left = (across - wide * k) >> 1, top = (down - WORD.length * k) >> 1;
  const inWord = across >= wide + 4 && down >= WORD.length + 4 && x >= left - 1 && x < left + wide * k + 1 && y >= top - 1 && y < top + WORD.length * k + 1;
  if (inWord) return WORD[Math.floor((y - top) / k)]?.[Math.floor((x - left) / k)] === "1" ? [235, 235, 235] : [16, 16, 16];
  return BARS[Math.floor((x * 8) / across)]!;
}

export function testRgba(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4), across = Math.ceil(w / 8), down = Math.ceil(h / 8);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set([...square(x >> 3, y >> 3, across, down), 255], (y * w + x) * 4);
  return out;
}

/** Lengths and values of ITU-T T.81's table K.3 (DC, luminance); one code for all the rest, "end of block". */
const DC = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], AC = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const DC_CODES = (() => {
  const out: [code: number, bits: number][] = [];
  let code = 0;
  DC.forEach((n, i) => { for (let k = 0; k < n; k++) out.push([code++, i + 1]); code <<= 1; });
  return out;
})();

/** The test picture as a baseline JPEG (ITU-T T.81): every block of 8 × 8 has one colour, so only its mean is written. */
export function testJpeg(w: number, h: number): Uint8Array {
  const across = Math.ceil(w / 8), down = Math.ceil(h / 8), out: number[] = [0xff, 0xd8];
  const part = (marker: number, ...b: number[]) => out.push(0xff, marker, (b.length + 2) >> 8, (b.length + 2) & 255, ...b);
  part(0xe0, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0);
  // Steps of 8: a block's mean is then a whole number, the colour less 128.
  part(0xdb, 0, ...new Array<number>(64).fill(8));
  part(0xc0, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0);
  part(0xc4, 0x00, ...DC, ...DC_CODES.map((_, i) => i));
  part(0xc4, 0x10, ...AC, 0);
  part(0xda, 3, 1, 0, 2, 0, 3, 0, 0, 63, 0);
  let held = 0, bits = 0;
  const put = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) {
      held = (held << 1) | ((v >> i) & 1);
      if (++bits < 8) continue;
      out.push(held);
      if (held === 0xff) out.push(0);
      held = bits = 0;
    }
  };
  const was = [0, 0, 0];
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) {
    const [r, g, b] = square(x, y, across, down);
    // JFIF's Y, Cb and Cr, less 128.
    const is = [0.299 * r + 0.587 * g + 0.114 * b - 128, -0.1687 * r - 0.3313 * g + 0.5 * b, 0.5 * r - 0.4187 * g - 0.0813 * b].map((v) => Math.max(-128, Math.min(127, Math.round(v))));
    is.forEach((v, c) => {
      const d = v - was[c]!, size = 32 - Math.clz32(Math.abs(d));
      was[c] = v;
      put(...DC_CODES[size]!);
      put(d < 0 ? d + (1 << size) - 1 : d, size);
      put(0, 1);
    });
  }
  if (bits) put(0x7f, 8 - bits);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

let kept: { key: string; bytes: Uint8Array } | undefined;
/** The built-in source. */
export const testPicture: CameraSource = (_t, w, h, jpeg) => ({
  id: 1,
  bytes: () => {
    const key = `${w} ${h} ${jpeg}`;
    if (kept?.key !== key) kept = { key, bytes: jpeg ? testJpeg(w, h) : testRgba(w, h) };
    return kept.bytes;
  },
});
