/**
 * The layers of a slice, as the 3D window draws them (Qixi Q0094): where the slicer's G-code lays plastic down, and
 * what each line is for. Compact, since a part has some hundred thousand lines: whole steps of `unit` mm, two bytes each.
 */
import type { SlicerBed } from "./api.ts";
import type { Vec3 } from "./format.ts";

/** What a line is for; a line says its place in this list. */
export const SLICE_KINDS = ["outer wall", "inner wall", "top and bottom", "infill", "support", "raft, brim or skirt"] as const;

export interface SliceLayers {
  /** Bottom first, a raft's before the part's. `z`: its top above the bed, mm. `runs`: kind, width in mm, points, … for each unbroken line, in the order they are laid. `until`: seconds from the print's start to its end. */
  layers: { z: number; height: number; runs: number[]; until: number }[];
  /** How many of them are a raft's. */
  raft: number;
  unit: number;
  /** Base64 of 16-bit signed little-endian x, y, … of every run in turn, in steps of `unit` on the bed. */
  points: string;
  /** Base64 of 16-bit unsigned little-endian numbers, one for each point: when the nozzle is there, 0 to 65535 of its layer's time. */
  times: string;
  /** Added to a point on the bed: a part made as it was drawn stands where it was drawn. */
  at: Vec3;
  bed: SlicerBed;
}

/** No atob here: this package knows neither Node nor a browser. */
function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const n = s.replace(/=+$/, "").length, out = new Uint8Array(Math.floor((n * 3) / 4));
  let bits = 0, held = 0, o = 0;
  for (let i = 0; i < n; i++) {
    const c = s.charCodeAt(i), v = c >= 97 ? c - 71 : c >= 65 ? c - 65 : c >= 48 ? c + 4 : c === 43 ? 62 : 63;
    held = ((held << 6) | v) & 0xffff;
    if ((bits += 6) >= 8) out[o++] = (held >> (bits -= 8)) & 255;
  }
  return out;
}

/** Every stretch: x0, y0, x1, y1, z (its middle), height, width, kind; on the bed plus `at`. `ends`: how many there are up to each layer. `times`: from when to when each is laid, 0 to 1 of its layer's time. */
export const SEGMENT = 8;
export function sliceSegments(s: SliceLayers): { data: Float32Array; ends: number[]; times: Float32Array } {
  const xy = new DataView(fromBase64(s.points).buffer), when = new DataView(fromBase64(s.times).buffer), time = (i: number) => when.getUint16(2 * i, true) / 65535;
  let total = 0;
  for (const l of s.layers) for (let i = 2; i < l.runs.length; i += 3) total += l.runs[i]! - 1;
  const data = new Float32Array(total * SEGMENT), times = new Float32Array(2 * total), ends: number[] = [];
  let p = 0, o = 0;
  const at = (i: number, k: 0 | 1) => xy.getInt16(4 * i + 2 * k, true) * s.unit + s.at[k];
  for (const l of s.layers) {
    const z = l.z - l.height / 2 + s.at[2];
    for (let i = 0; i < l.runs.length; i += 3) {
      const n = l.runs[i + 2]!;
      for (let k = 1; k < n; k++, o += SEGMENT) {
        times[(2 * o) / SEGMENT] = time(p + k - 1); times[(2 * o) / SEGMENT + 1] = time(p + k);
        data.set([at(p + k - 1, 0), at(p + k - 1, 1), at(p + k, 0), at(p + k, 1), z, l.height, l.runs[i + 1]!, l.runs[i]!], o);
      }
      p += n;
    }
    ends.push(o / SEGMENT);
  }
  return { data, ends, times };
}
