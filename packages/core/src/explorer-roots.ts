/**
 * The explorer's root folders (D0139), chosen by the person, VS Code style:
 * a list they add to, remove from, reorder and rename. Saved per workspace in
 * `_kb/explorer.json` so a team shares it, with a per-person override kept by
 * the session server in the person's config folder.
 *
 * Roots:
 *   product     the open design's product folder (`products/<name>/`: hardware,
 *               knowledge, firmware, …), named after it, with its units as a
 *               derived Units folder; follows the open design (D0156)
 *   kb          the knowledge base (the whole folder, D0108; "workspace" before D0467), shown as
 *               "Knowledge base" (D0448), the only root by default; collapsed
 *               when the product root is shown; otherwise the open design is
 *               revealed inside it rather than shown twice (D0139)
 *   source      the KiCad original (read-only, Link / Unlink, D0058); shown only
 *               when the open design has one outside the knowledge base
 *   design      the open design's own folder as a root of its own (what the
 *               explorer showed before D0139; `showDesignRoot` puts it first)
 *   folder      any folder on this machine (D0072's Open folder), read-only
 *
 * Portable (D0019). Versioned (D0013): `schemaVersion` 3 (D0467 renamed the
 * knowledge base's root from "workspace" to "kb"; 2: D0156 added the product
 * root). `readExplorerRoots` migrates version 1 by putting the product root
 * first, as D0156's default did, and version 2's "workspace" root to "kb".
 * Version 4 (batch 26 d8, D0471): a saved list that is just D0156's old default
 * (open project, knowledge base, KiCad original, none renamed, in any order, no
 * `showDesignRoot`) becomes today's default, the knowledge base alone. It was
 * written out by an older Zhinü, not chosen, and it folded the knowledge base
 * under the project root (Ben, 2026-12-04: "make sure files shows just knowledge
 * base only by default"). Any other list (a folder added, a root renamed or
 * removed) is the person's and carries over as it is.
 */
import { z } from "zod";

export const EXPLORER_ROOTS_FILE = "_kb/explorer.json";
export const EXPLORER_ROOTS_VERSION = 4;

const label = z.string().trim().min(1).max(80).optional();
export const ExplorerRoot = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("product"), label }),
  z.object({ kind: z.literal("kb"), label }),
  z.object({ kind: z.literal("source"), label }),
  z.object({ kind: z.literal("design"), label }),
  z.object({ kind: z.literal("folder"), dir: z.string().min(1).max(4096), label }),
]);
export type ExplorerRoot = z.infer<typeof ExplorerRoot>;

export const ExplorerRoots = z.object({
  schemaVersion: z.literal(EXPLORER_ROOTS_VERSION),
  roots: z.array(ExplorerRoot).max(40),
  /** Show the open design as its own root (first), as before D0139. */
  showDesignRoot: z.boolean().optional(),
});
export type ExplorerRoots = z.infer<typeof ExplorerRoots>;

/**
 * The default (D0448, was D0156's product + workspace + KiCad original): just the knowledge base, as in
 * Niulang. The Items tab shows the open design's parts of a project, and a KiCad original is opened with
 * the system's file manager; both roots stay one right-click away (empty space in Files), and a saved
 * list, the person's or the workspace's, wins over this default.
 */
export const defaultExplorerRoots = (): ExplorerRoots => ({ schemaVersion: EXPLORER_ROOTS_VERSION, roots: [{ kind: "kb" }] });

/** D0156's default list (product, knowledge base, KiCad original), none renamed, in any order. */
function isOldDefault(roots: unknown): boolean {
  if (!Array.isArray(roots)) return false;
  const kinds = roots.map((r) => (r && typeof r === "object" && !("label" in r) ? (r as { kind?: unknown }).kind : undefined));
  const set = new Set(kinds);
  return kinds.length === 3 && set.size === 3 && set.has("product") && set.has("kb") && set.has("source");
}

/** A root's identity in the list (one of each kind; folders by path). */
export const rootKey = (r: ExplorerRoot): string => (r.kind === "folder" ? `folder:${r.dir}` : r.kind);

/** Read a stored roots file (any version this build knows), checked; throws with a plain reason otherwise. */
export function readExplorerRoots(raw: unknown): ExplorerRoots {
  const v = (raw as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof v === "number" && v > EXPLORER_ROOTS_VERSION) throw new Error(`explorer roots file is schemaVersion ${v}, newer than this Zhinü (${EXPLORER_ROOTS_VERSION}): update Zhinü`);
  // Version 1 (D0139) had no product root: it goes first, as in the new default (D0156); the person can remove it.
  if (v === 1 && raw && typeof raw === "object") {
    const old = raw as { roots?: unknown };
    raw = { ...old, schemaVersion: 2, roots: [{ kind: "product" }, ...(Array.isArray(old.roots) ? old.roots : [])] };
  }
  // Version 2: the knowledge base's root was "workspace" (D0467: "kb", D0452's words).
  if ((v === 1 || v === 2) && raw && typeof raw === "object") {
    const old = raw as { roots?: unknown };
    const roots = Array.isArray(old.roots) ? old.roots.map((x) => (x && typeof x === "object" && (x as { kind?: unknown }).kind === "workspace" ? { ...(x as object), kind: "kb" } : x)) : old.roots;
    raw = { ...old, schemaVersion: 3, roots };
  }
  // Version 3: D0156's old default, as saved, becomes today's (D0471); anything else carries over as it is.
  if ((raw as { schemaVersion?: unknown } | null)?.schemaVersion === 3 && raw && typeof raw === "object") {
    const old = raw as { roots?: unknown; showDesignRoot?: unknown };
    raw = isOldDefault(old.roots) && !old.showDesignRoot ? defaultExplorerRoots() : { ...old, schemaVersion: EXPLORER_ROOTS_VERSION };
  }
  const r = ExplorerRoots.safeParse(raw);
  if (!r.success) throw new Error(`explorer roots file isn't valid: ${r.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`).join("; ")}`);
  return dedupeRoots(r.data);
}

/** The same root twice keeps its first place. */
export function dedupeRoots(r: ExplorerRoots): ExplorerRoots {
  const seen = new Set<string>();
  return { ...r, roots: r.roots.filter((x) => (seen.has(rootKey(x)) ? false : (seen.add(rootKey(x)), true))) };
}

/** Which roots apply: the person's own, else the knowledge base's shared ones, else the default. */
export function effectiveRoots(team: ExplorerRoots | null | undefined, person: ExplorerRoots | null | undefined): { roots: ExplorerRoots; from: "person" | "team" | "default" } {
  if (person) return { roots: person, from: "person" };
  if (team) return { roots: team, from: "team" };
  return { roots: defaultExplorerRoots(), from: "default" };
}

/** Move a root to another place in the list (drag to reorder). */
export function moveRoot(r: ExplorerRoots, key: string, to: number): ExplorerRoots {
  const i = r.roots.findIndex((x) => rootKey(x) === key);
  if (i < 0) return r;
  const roots = [...r.roots];
  const [x] = roots.splice(i, 1);
  roots.splice(Math.max(0, Math.min(roots.length, to > i ? to - 1 : to)), 0, x!);
  return { ...r, roots };
}
