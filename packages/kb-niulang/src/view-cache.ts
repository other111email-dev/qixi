/**
 * The views' lines kept by the drawing commands (Niulang 0245; the cache rule, batch 43): by the part's STEP hashes,
 * hidden lines or not, and what the view is (its frame and cuts), so moving a section makes that view again and no other.
 *
 * - **Bound**: VIEWS_KEPT views, the least recently used dropped first. Measured 2026-12-22 as JSON, five views each of five
 *   parts: 0.8 KB (a cube pyramid's front) to 402 KB (a maker's 4.4 MB STEP of a power supply, isometric), so 64 of the
 *   largest are about 25 MB, and a drawing of six views stays whole while nine others are looked at. Making the five
 *   views of that supply again took 5.8 s, of the floss pick 4.6 s, which is what keeping them saves.
 * - **Cleanup**: none needed; it is in memory only and goes with the server.
 * - **Safe to delete** at any time: a missing view is made again from the STEP.
 */
import type { HlrView } from "@niulang/core";

export const VIEWS_KEPT = 64;

export class ViewCache {
  private readonly kept = new Map<string, HlrView>();
  get size() { return this.kept.size; }
  get(key: string): HlrView | undefined {
    const v = this.kept.get(key);
    if (v) { // used now: the newest again
      this.kept.delete(key);
      this.kept.set(key, v);
    }
    return v;
  }
  set(key: string, v: HlrView): void {
    this.kept.delete(key);
    this.kept.set(key, v);
    while (this.kept.size > VIEWS_KEPT) this.kept.delete(this.kept.keys().next().value!);
  }
}
