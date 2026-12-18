/**
 * Where a referenced thing goes in Items (batch 16 item 18, Niulang D0111): nest where nesting tells the truth,
 * otherwise a home row plus links.
 *
 * A **referenced thing** has one home and users computed from what refers to it: a sketch (pads and pockets that
 * extrude it), and later datum planes, axes, points, parameters, layout sketches and geometry from another item.
 * The rule knows nothing of sketches:
 *  - used by exactly one feature (and not marked as built well before it): shown only nested under that feature;
 *  - used by several, by none yet, or built well before its user: a **home row** in build order, where it is
 *    actually built (just before its first user; at the end when nothing uses it yet; `homeAt` when the thing says
 *    where it is), and a **link row** under each feature that uses it;
 *  - `outside` (its home is another item or the Zhinü board): no home row here, a link under each user that names it.
 * Users that aren't referenced things (mates, measurements, facts) go in "Used by", never here.
 */

export interface Referenced {
  id: string;
  /** What it is, for the row's words and icon: "sketch", "plane", "axis", "parameter", … */
  kind: string;
  /** Features that use it, any order (ids). */
  users: string[];
  /** Built well before its first user (a layout sketch): always a home row. */
  early?: boolean;
  /** Where its home row goes: before this feature (null: at the end). Default: before its first user. */
  homeAt?: string | null;
  /** Its home is outside this list (another item, the board): links only. */
  outside?: boolean;
}

export interface TreeLayout {
  /** Under each feature (by id), in order: things nested there, and links to homes elsewhere. */
  under: Map<string, { nested: string[]; links: string[] }>;
  /** Home rows before each feature (by id); `end`: after the last feature. */
  homesBefore: Map<string, string[]>;
  end: string[];
  /** Where each thing's home row is (the feature it sits before, or null at the end); nested things aren't here. */
  homeOf: Map<string, string | null>;
}

export function layoutTree(features: readonly string[], things: readonly Referenced[]): TreeLayout {
  const at = new Map(features.map((f, i) => [f, i] as const));
  const under = new Map(features.map((f) => [f, { nested: [] as string[], links: [] as string[] }] as const));
  const homesBefore = new Map<string, string[]>();
  const end: string[] = [];
  const homeOf = new Map<string, string | null>();
  for (const t of things) {
    const users = [...new Set(t.users)].filter((u) => at.has(u)).sort((a, b) => at.get(a)! - at.get(b)!);
    if (!t.outside && users.length === 1 && !t.early && t.homeAt === undefined) {
      under.get(users[0]!)!.nested.push(t.id);
      continue;
    }
    for (const u of users) under.get(u)!.links.push(t.id);
    if (t.outside) continue;
    const before = t.homeAt !== undefined ? (t.homeAt !== null && at.has(t.homeAt) ? t.homeAt : null) : (users[0] ?? null);
    homeOf.set(t.id, before);
    if (before === null) end.push(t.id);
    else homesBefore.set(before, [...(homesBefore.get(before) ?? []), t.id]);
  }
  return { under, homesBefore, end, homeOf };
}

/**
 * One hop from a selected row (item 18): what it depends on and what uses it. Edges are "a uses b" (a feature uses
 * another's faces, a feature extrudes a sketch); nothing further than one hop.
 */
export function oneHop(selected: string | undefined, uses: readonly [string, string][]): { dependsOn: Set<string>; usedBy: Set<string> } {
  const dependsOn = new Set<string>(), usedBy = new Set<string>();
  if (!selected) return { dependsOn, usedBy };
  for (const [a, b] of uses) {
    if (a === selected && b !== selected) dependsOn.add(b);
    if (b === selected && a !== selected) usedBy.add(a);
  }
  return { dependsOn, usedBy };
}
