/** Points of a mesh that lie nearly on each other, made one: for mending (mesh-mend.ts) and for a body placed far off (mesh-worker.ts). */
/** The points nearer than `tol` to an earlier one, taken as that one (only those `on` says). */
export function joinNear(P: Float64Array, on: (i: number) => boolean, tol: number): { of: Uint32Array; joined: number; moved: number } {
  const n = P.length / 3, of = Uint32Array.from({ length: n }, (_, i) => i), cells = new Map<string, number[]>(), cell = Math.max(tol, 1e-9);
  let joined = 0, moved = 0;
  for (let i = 0; i < n; i++) {
    if (!on(i)) continue;
    const c = [0, 1, 2].map((k) => Math.floor(P[3 * i + k]! / cell));
    let best = -1, near = tol;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const j of cells.get(`${c[0]! + x},${c[1]! + y},${c[2]! + z}`) ?? []) {
      const d = Math.hypot(P[3 * j]! - P[3 * i]!, P[3 * j + 1]! - P[3 * i + 1]!, P[3 * j + 2]! - P[3 * i + 2]!);
      if (d <= near) { near = d; best = j; }
    }
    if (best >= 0) { of[i] = best; joined++; moved = Math.max(moved, near); continue; }
    const key = c.join();
    const l = cells.get(key);
    if (l) l.push(i); else cells.set(key, [i]);
  }
  return { of, joined, moved };
}
