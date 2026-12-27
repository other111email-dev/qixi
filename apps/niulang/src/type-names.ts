/**
 * A feature's type name, "Pocket 2" (batch 16 item 18, Niulang D0110): numbered per type per body in build order,
 * like R1 in a schematic, shown quiet beside the purpose name ("Slot · Pocket 2").
 *
 * The stable, stored name is `feature.typeName` (feature format v3, from the `intent-kb` session, Niulang D0100):
 * once that is merged every loaded feature has it and `typeNameOf` just returns it. Until then (or for a feature
 * an older session sent) it is derived here with the same rule: the words below plus a number per type per body,
 * in body order. Deleted features keep their numbers only in the stored version, so a derived name can shift when
 * one is deleted; the stored one never does. This is the one function the coordinator swaps at merge, if needed.
 */
import type { BodyTreeView, Feature } from "@niulang/core";

/** The type words (as intent-kb's TYPE_NAME_WORDS). */
export const TYPE_WORDS: Record<Feature["feature"], string> = { frame: "Frame", pad: "Pad", pocket: "Pocket", fillet: "Fillet", chamfer: "Chamfer", direct: "Direct edit", imported: "Imported STEP", revolve: "Revolve", groove: "Groove", shell: "Shell", loft: "Loft", pattern: "Pattern", sweep: "Sweep", draft: "Draft", boolean: "Boolean", hole: "Hole", split: "Split", "face-fillet": "Face fillet", rib: "Rib", thicken: "Thicken", "surface-extrude": "Surface extrude", "surface-revolve": "Surface revolve", fill: "Fill", ruled: "Ruled", boundary: "Boundary", trim: "Trim", knit: "Knit", "base-flange": "Base flange", "edge-flange": "Edge flange", hem: "Hem", jog: "Jog", "snap-clip": "Snap clip", "snap-catch": "Snap catch"};

/** Every feature's type name in a body, by feature id. */
export function typeNames(features: readonly Feature[]): Map<string, string> {
  const out = new Map<string, string>();
  const n: Partial<Record<Feature["feature"], number>> = {};
  for (const f of features) {
    const stored = (f as { typeName?: unknown }).typeName;
    const k = (n[f.feature] = (n[f.feature] ?? 0) + 1);
    out.set(f.id, typeof stored === "string" && stored ? stored : `${TYPE_WORDS[f.feature]} ${k}`);
  }
  return out;
}

/** One feature's type name, from its body's tree. */
export function typeNameOf(t: Pick<BodyTreeView, "features">, id: string): string | undefined {
  return typeNames(t.features.map((f) => f.feature)).get(id);
}

/** A direct edit's type name says which edit: "Direct edit 1: push/pull" (item 18: "Lens fit · Direct edit: push/pull · +0.3 mm"). */
export function typeLabel(f: Feature, typeName: string): string {
  if (f.feature !== "direct") return typeName;
  const op = { "push-pull": "push/pull", move: "move", rotate: "rotate", "delete-faces": "delete faces" }[f.op as string] ?? f.op;
  return `${typeName}: ${op}`;
}

/** The purpose name, or nothing when the title only repeats the type name ("Fillet 1"). */
export function purposeOf(f: Feature, typeName: string): string | undefined {
  const t = f.title.trim();
  const plain = (x: string) => x.toLowerCase().replace(/\s+\d+$/, "");
  // "Fillet 1", or just the type's word ("Imported STEP"): no purpose name of its own.
  return !t || t.toLowerCase() === typeName.toLowerCase() || t.toLowerCase() === plain(typeName) ? undefined : t;
}
