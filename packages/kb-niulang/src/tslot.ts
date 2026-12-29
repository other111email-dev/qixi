/**
 * T-slot bars and the numbers read off them (Niulang 0254). A maker's catalogue gives a T-slot's slots and bore but not
 * its webs or hollow corners, so its drawn section is simplified. No number people read may come from that shape: mass comes
 * from the published cross-section or isn't given, and a strength simulation doesn't run.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildPlan, cellFilePath, type LibraryPin } from "@niulang/core";
import { type FrameSection, frameProfile, sectionArea, sizeWords } from "@zhinu/core";
import type { NiulangData } from "./kb.ts";

/** Where a part made from a library cell came from, or nothing. */
export function pinOf(d: NiulangData, item: string): LibraryPin | undefined {
  const dir = d.items.get(item)?.dir;
  if (dir === undefined) return undefined;
  // The 3D view's pin (kbSchemaVersion 6), else the old mechanical/ one (one-version fallback).
  const f = [join(d.root, cellFilePath(dir, "library.json")), join(d.root, dir, "mechanical", "library.json")].find((x) => existsSync(x));
  if (!f) return undefined;
  try {
    const raw = JSON.parse(readFileSync(f, "utf8")) as LibraryPin & { kind?: string };
    return raw.kind === "library-pin" ? raw : undefined;
  } catch {
    return undefined;
  }
}

export interface TSlotBody {
  /** The real cross-section over the drawn one, when the body is nothing but bars of one size whose area is published. */
  scale?: number;
  /** Where the mass comes from, or why there is none. */
  words: string;
}

type Bar = { size: string; section: FrameSection; area?: number | undefined };

/** The T-slot bars in a body, its own or brought in by a boolean or a split; undefined when there are none. */
export function tslotBody(d: NiulangData, body: string, seen = new Set<string>()): TSlotBody | undefined {
  if (seen.has(body)) return undefined;
  seen.add(body);
  const tree = d.trees.get(body), t = tree?.value;
  if (!t) return undefined;
  const plan = buildPlan(t, new Map([...d.features.values()].filter((x) => x.value.body === body).map((x) => [x.value.id, x.value] as const))).filter((p) => !p.skip).map((p) => p.feature);
  const bars: Bar[] = plan.flatMap((f) => (f.feature === "frame" && f.profile.section.kind === "t-slot" ? [f.profile] : []));
  let plain = plan.every((f) => f.feature === "frame" && f.profile.section.kind === "t-slot");
  const pin = bars.length ? undefined : pinOf(d, d.bodies.get(body)?.item ?? tree?.item ?? "");
  if (pin?.cell === "TSlotProfile") {
    try { bars.push(frameProfile(pin.cell, pin.inputs["size"]).row); plain = plan.length === 1 && plan[0]!.feature === "pad"; } catch { /* a size the table no longer has */ }
  }
  const others = plan.flatMap((f) => (f.feature === "boolean" ? f.bodies : f.feature === "split" && f.of ? [f.of.body] : []));
  if (!bars.length) return others.some((o) => tslotBody(d, o, seen)) ? { words: "it holds T-slot bars from another body, and their webs and corners are drawn simplified" } : undefined;
  const sizes = [...new Set(bars.map((b) => b.size))], b = bars[0]!, name = `T-slot ${sizes.map(sizeWords).join(" and ")}`;
  if (!plain) return { words: `other features change its ${name} bars, whose webs and corners are drawn simplified, so what they take or add can't be weighed` };
  if (sizes.length > 1) return { words: `it has bars of more than one T-slot size (${sizes.map(sizeWords).join(", ")}): put each size in its own body` };
  if (!b.area) return { words: `the maker's catalogue gives no cross-section for ${name}, and its webs and corners are drawn simplified` };
  return { scale: b.area / (sectionArea(b.section) / 100), words: `from the maker's cross-section, ${b.area} cm², as the webs and corners of ${name} are drawn simplified` };
}
