/**
 * The windows as they were before the page became as narrow as a phone, for when it is wide again (Qixi Q0126): in between
 * they lay behind each other. A window closed meanwhile stays closed, one opened meanwhile comes into the window that was
 * in front. Plain data (the dock's own JSON), so it is tested without a dock.
 */
interface Leaf { type: "leaf"; data: { id: string; views: string[]; activeView?: string }; size?: number }
interface Branch { type: "branch"; data: Node[]; size?: number }
type Node = Leaf | Branch;
export interface LayoutJson {
  grid: { root: Node; [k: string]: unknown };
  panels: Record<string, unknown>;
  activeGroup?: string;
}

/**
 * Undefined when nothing of the old arrangement is left: the windows then stay as they are. `aside`: windows that were not in
 * the dock on the phone (the chat and the files are at its sides there), back where they were.
 */
export function backToWide(was: LayoutJson, now: LayoutJson, aside: readonly string[] = []): LayoutJson | undefined {
  const panels: Record<string, unknown> = { ...Object.fromEntries(aside.filter((id) => was.panels[id]).map((id) => [id, was.panels[id]])), ...now.panels };
  const open = new Set(Object.keys(panels)), placed = new Set<string>();
  const prune = (n: Node): Node | undefined => {
    if (n.type === "branch") {
      const kids = n.data.map(prune).filter((k): k is Node => !!k);
      return kids.length ? { ...n, data: kids } : undefined;
    }
    const views = n.data.views.filter((v) => open.has(v));
    if (!views.length) return undefined;
    views.forEach((v) => placed.add(v));
    return { ...n, data: { ...n.data, views, activeView: n.data.activeView && views.includes(n.data.activeView) ? n.data.activeView : views[0]! } };
  };
  const root = prune(was.grid.root);
  if (!root || root.type !== "branch") return undefined;
  const leaves = (n: Node): Leaf[] => (n.type === "leaf" ? [n] : n.data.flatMap(leaves));
  const all = leaves(root), front = all.find((l) => l.data.id === was.activeGroup) ?? all[0]!;
  const added = [...open].filter((id) => !placed.has(id));
  if (added.length) front.data = { ...front.data, views: [...front.data.views, ...added], activeView: added.at(-1)! };
  // Each window as it is now (its cell, its page), not as it was.
  return { ...was, grid: { ...was.grid, root }, panels: Object.fromEntries([...open].map((id) => [id, panels[id]])), activeGroup: front.data.id };
}

/** The space between windows (both apps' dock themes: the spaced themes with `gap: 10`). */
export const DOCK_GAP = 10;
/**
 * For `fromJSON`: dockview writes each window's size down without its share of the gaps and reads it as if it had it, so the
 * windows came back a few px off, a few more each time.
 */
export function withGaps(l: LayoutJson): LayoutJson {
  const walk = (n: Node, share: number): Node => {
    const sized = { ...n, ...(n.size === undefined ? {} : { size: n.size + share }) };
    return sized.type === "leaf" ? sized : { ...sized, data: sized.data.map((k) => walk(k, (DOCK_GAP * (sized.data.length - 1)) / sized.data.length)) };
  };
  return { ...l, grid: { ...l.grid, root: walk(l.grid.root, 0) } };
}
