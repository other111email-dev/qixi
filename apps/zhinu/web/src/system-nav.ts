/**
 * Moving around a system (D0120): double-click a block to open its board,
 * a breadcrumb back (with the block selected again), the nets selected on one
 * layer lit up on the other, and blocks whose board's connectors changed.
 *
 * The session has one open design, so "descending" is opening the item's
 * design through the ordinary `cell.open` path; this store only remembers the
 * way back and what to highlight when we arrive.
 */
import { onCellRenamed } from "./cell-renames.ts";
import { type Project, type SystemNetlist, systemBlocks } from "@zhinu/core";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Zhinu } from "./context.tsx";

/** One step down: from a system's block into the board it places. */
export interface NavFrame {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  /** The block's designator on the system it was opened from ("A3"). */
  ref: string;
  /** Instance path from the top system ("A1/A3"). */
  path: string;
  uuid: string;
}

/** Nets (and blocks) to light up in one design, until the next click. */
export interface NavFocus {
  designId: string;
  nets: string[];
  blockRefs: string[];
  label?: string;
}

interface NavState {
  stack: NavFrame[];
  /** Select this block when its system is shown again. */
  reselect?: { designId: string; uuid: string };
  focus?: NavFocus;
}

let state: NavState = { stack: [] };
const listeners = new Set<() => void>();
const set = (patch: Partial<NavState>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
export const nav = {
  get: () => state,
  set,
  reset: () => set({ stack: [], focus: undefined, reselect: undefined }),
};
// A cell of the trail under its new id (Qixi Q0084): the trail and what is lit up stay.
onCellRenamed(({ from, to }) => {
  const now = (id: string) => (id === from ? to : id);
  set({
    stack: state.stack.map((f) => ({ ...f, fromId: now(f.fromId), toId: now(f.toId) })),
    ...(state.focus ? { focus: { ...state.focus, designId: now(state.focus.designId) } } : {}),
    ...(state.reselect ? { reselect: { ...state.reselect, designId: now(state.reselect.designId) } } : {}),
  });
});
export const useNav = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);

const toast = (text: string): void => void window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
const bare = (n: string) => n.replace(/^\//, "");

/** The system netlist of the open design, kept current while it has blocks. */
export function useSystemView(project: Project | undefined, client: Zhinu["src"]["client"], designId: string) {
  const blocks = useMemo(() => (project ? systemBlocks(project) : []), [project?.sheets]);
  const [sn, setSn] = useState<SystemNetlist>();
  // A different design: the last one's netlist says nothing about this one's blocks (refs like A1 repeat).
  useEffect(() => setSn(undefined), [designId]);
  useEffect(() => {
    if (!client || !project || !blocks.length) return setSn(undefined);
    let live = true;
    const t = setTimeout(() => client.call("system.netlist", {}).then((r) => live && setSn(r.netlist), () => live && setSn(undefined)), 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [client, project?.sheets, blocks.length]);
  /** Blocks (by uuid) whose board's connectors changed since they were made. */
  const stale = useMemo(() => {
    const out = new Map<string, string>();
    for (const p of sn?.problems ?? []) {
      if ((p.code !== "block-stale" && p.code !== "pin-not-on-block") || p.path.includes("/")) continue;
      const b = blocks.find((x) => x.ref === p.path);
      if (b && !out.has(b.uuid)) out.set(b.uuid, p.message);
    }
    return out;
  }, [sn, blocks]);
  return { blocks, sn, stale };
}
export type SystemView = ReturnType<typeof useSystemView>;

/**
 * Open a block's cell (like descending into a hierarchical sheet): a board, a cable or an assembly. `nets`: nets
 * selected on this layer, lit in the cell. Ben, 2026-12-11 (b14, D0513): "Open cell", not "Open board".
 */
export async function openCell(z: Zhinu, blockUuid: string, sn: SystemNetlist | undefined, nets: string[] = []): Promise<void> {
  const client = z.src.client;
  if (!client || !z.project) return;
  const b = systemBlocks(z.project).find((x) => x.uuid === blockUuid);
  if (!b) return;
  const items = await client.call("system.items", {}).catch((e: Error) => (toast(e.message), undefined));
  if (!items) return;
  // A block links its cell by id (Qixi Q0007), or by folder (older blocks, or an id two cells share).
  const it = items.find((i) => i.item === b.item || i.link === b.item);
  if (!it?.id) return toast(`${b.ref}: no cell at ${b.item} in the knowledge base, so there is no cell to open.`);
  const cur = state.stack.length && state.stack[state.stack.length - 1]!.toId === z.src.designId ? state.stack : [];
  const path = cur.length ? `${cur[cur.length - 1]!.path}/${b.ref}` : b.ref;
  // The board nets that the selected system nets join, so they show up when we arrive.
  const want = new Set(nets.map(bare));
  const boardNets = (sn?.nets ?? []).filter((n) => n.members.some((m) => m.path === "" && want.has(bare(m.net)))).flatMap((n) => n.members.filter((m) => m.path === b.ref).map((m) => m.net));
  set({
    stack: [...cur, { fromId: z.src.designId, fromName: z.project.name, toId: it.id, toName: it.name, ref: b.ref, path, uuid: b.uuid }],
    focus: boardNets.length ? { designId: it.id, nets: [...new Set(boardNets)], blockRefs: [], label: `${nets.map(bare).join(", ")} on ${b.ref}` } : undefined,
    reselect: undefined,
  });
  z.src.open(it.id);
}

/** The old name (D0120), kept for callers. */
export const openBoard = openCell;

/** Back up to the system a board was opened from (frame `index` of the stack), with its block selected again. */
export function ascendTo(z: Zhinu, index: number): void {
  const f = state.stack[index];
  if (!f) return;
  set({ stack: state.stack.slice(0, index), reselect: { designId: f.fromId, uuid: f.uuid }, focus: undefined });
  z.src.open(f.fromId);
}

/** Open the system a board is in, lighting the nets and boards the selected net joins. */
export function showInSystem(z: Zhinu, systemId: string, nets: string[], blockRefs: string[], label: string): void {
  const top = state.stack[state.stack.length - 1];
  if (top && top.toId === z.src.designId && top.fromId === systemId) {
    set({ stack: state.stack.slice(0, -1), reselect: undefined, focus: { designId: systemId, nets, blockRefs, label } });
  } else {
    set({ stack: [], reselect: undefined, focus: { designId: systemId, nets, blockRefs, label } });
  }
  z.src.open(systemId);
}
